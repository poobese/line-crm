// api/push.mjs — ยิง LINE push ตามแคมเปญ (ต้องล็อกอิน · ต้องยืนยัน · มี dry-run)
const LINE_PUSH = 'https://api.line.me/v2/bot/message/push';

async function authUser(req) {
  const t = (req.headers.authorization || '').replace(/^Bearer /i, '');
  if (!t) return null;
  const r = await fetch(`${process.env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${t}` },
  });
  return r.ok ? r.json() : null;
}

function sb(path, init = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key, Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(init.headers || {}),
    },
  });
}

/** เลือกผู้รับฝั่งเซิร์ฟเวอร์ (กรองที่ฐานข้อมูล ไม่โหลดทั้งหมด) */
async function loadRecipients(segment = {}, limit = 500) {
  // กลุ่มสำเร็จรูปจาก dropdown → ให้ฐานข้อมูลคัดให้ (แม่นและไม่ดึงข้อมูลเกินจำเป็น)
  if (segment && segment.preset) {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/crm_audience`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p: { ...segment, limit } }),
    });
    if (!r.ok) throw new Error('เลือกกลุ่มไม่สำเร็จ ' + r.status);
    const rows = await r.json();
    return (Array.isArray(rows) ? rows : []).map((x) => ({ line_user_id: x.line_user_id }));
  }
  const qs = new URLSearchParams();
  qs.set('select', 'line_user_id,tags,brand,consent,blocked');
  qs.set('line_user_id', 'not.is.null');
  qs.set('blocked', 'is.false');
  if (segment.consent_only) qs.set('consent', 'is.true');
  if (segment.brand) qs.set('brand', `eq.${segment.brand}`);
  if (Array.isArray(segment.tags) && segment.tags.length) qs.set('tags', `cs.{${segment.tags.join(',')}}`);
  qs.set('limit', String(limit));
  const r = await sb(`crm_contacts?${qs}`);
  if (!r.ok) throw new Error('โหลดรายชื่อไม่สำเร็จ ' + r.status);
  return r.json();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'unauthorized' });

  const { campaign_id: id, confirm, dry_run: dryRun, limit: rawLimit } = req.body || {};
  if (!id) return res.status(400).json({ error: 'ต้องมี campaign_id' });
  const limit = Math.min(Math.max(Number(rawLimit) || 100, 1), 500);

  const cr = await sb(`crm_campaigns?id=eq.${id}&select=*`);
  const rows = await cr.json();
  const camp = Array.isArray(rows) ? rows[0] : null;
  if (!camp) return res.status(404).json({ error: 'ไม่พบแคมเปญ' });
  if (camp.status === 'sent') return res.status(409).json({ error: 'แคมเปญนี้ส่งแล้ว' });

  const recipients = await loadRecipients(camp.segment || {}, limit);

  // โหมดทดลอง: ไม่ส่งจริง ไม่เรียก LINE
  if (dryRun) {
    await sb(`crm_campaigns?id=eq.${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ dry_run_at: new Date().toISOString(), preview_count: recipients.length }),
    });
    return res.status(200).json({ ok: true, dry_run: true, would_send: recipients.length, sample: recipients.slice(0, 3).map((r) => r.line_user_id.slice(0, 6) + '…') });
  }

  // ส่งจริงต้องพิมพ์ยืนยัน
  if (String(confirm || '').toUpperCase() !== 'SEND') {
    return res.status(400).json({ error: "ต้องยืนยันด้วย confirm='SEND'", would_send: recipients.length });
  }
  if (!process.env.LINE_CHANNEL_ACCESS_TOKEN) {
    return res.status(503).json({ error: 'ยังไม่ได้ตั้ง LINE_CHANNEL_ACCESS_TOKEN' });
  }

  await sb(`crm_campaigns?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'sending', approved_by: user.email || 'owner', approved_at: new Date().toISOString() }) });

  // สร้างข้อความ: flex ถ้ามี (builder) ไม่งั้นส่งข้อความธรรมดา
  const message = camp.flex
    ? { type: 'flex', altText: String(camp.flex.altText || camp.title || '').slice(0, 400), contents: camp.flex.contents }
    : { type: 'text', text: camp.body };

  const result = { sent: 0, failed: 0, errors: [] };
  for (const c of recipients) {
    try {
      const r = await fetch(LINE_PUSH, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.LINE_CHANNEL_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: c.line_user_id, messages: [message] }),
      });
      const body = await r.text();
      if (r.ok) result.sent++; else { result.failed++; if (result.errors.length < 5) result.errors.push(`${r.status} ${body.slice(0, 120)}`); }
      await sb('crm_sends', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify([{ campaign_id: Number(id), line_user_id: c.line_user_id, status: r.ok ? 'sent' : 'failed', http_status: r.status, error: r.ok ? null : body.slice(0, 200), sent_at: new Date().toISOString() }]),
      }).catch(() => {});
      await sleep(40);                                  // ~25 ข้อความ/วินาที (ต่ำกว่าลิมิต LINE)
    } catch (e) {
      result.failed++;
      if (result.errors.length < 5) result.errors.push(String(e.message).slice(0, 120));
    }
  }

  const status = result.failed === 0 ? 'sent' : (result.sent > 0 ? 'sent' : 'failed');
  await sb(`crm_campaigns?id=eq.${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status, sent_at: new Date().toISOString(), result }),
  });

  return res.status(200).json({ ok: true, ...result, recipients: recipients.length });
}
