// api/push.mjs — ยิง LINE push ตามแคมเปญ
// ใช้ JWT ของผู้ใช้ที่ล็อกอิน (RLS ตรวจสิทธิ์) · ไม่เก็บความลับใน env ของ Vercel
// token ของ OA ถูกถอดรหัสในฐานข้อมูลผ่าน rpc crm_oa_token()

const URL_BASE = 'https://xaokelstdqgowfgqmrzd.supabase.co';
const ANON = 'sb_publishable_SCOtZysGOrneVX_H-7B2Iw_obAoYY6I';
const LINE_PUSH = 'https://api.line.me/v2/bot/message/push';

const anonKey = () => process.env.SUPABASE_ANON_KEY || ANON;

async function authUser(req) {
  const t = (req.headers.authorization || '').replace(/^Bearer /i, '');
  if (!t) return null;
  const r = await fetch(`${URL_BASE}/auth/v1/user`, { headers: { apikey: anonKey(), Authorization: `Bearer ${t}` } });
  if (!r.ok) return null;
  const u = await r.json();
  return { ...u, token: t };
}

function call(path, token, init = {}) {
  return fetch(`${URL_BASE}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: anonKey(),
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: init.prefer || 'return=representation',
      ...(init.headers || {}),
    },
  });
}

async function loadRecipients(token, segment = {}, limit = 500) {
  const r = await call('rpc/crm_audience', token, {
    method: 'POST',
    body: JSON.stringify({ p: { ...segment, limit } }),
  });
  if (!r.ok) throw new Error('เลือกกลุ่มไม่สำเร็จ ' + r.status);
  const rows = await r.json();
  return (Array.isArray(rows) ? rows : []).map((x) => ({ line_user_id: x.line_user_id }));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'unauthorized' });

  const { campaign_id: id, confirm, dry_run: dryRun, limit: rawLimit } = req.body || {};
  if (!id) return res.status(400).json({ error: 'ต้องมี campaign_id' });
  const limit = Math.min(Math.max(Number(rawLimit) || 100, 1), 500);

  const cr = await call(`crm_campaigns?id=eq.${id}&select=*`, user.token);
  const rows = cr.ok ? await cr.json() : [];
  const camp = Array.isArray(rows) ? rows[0] : null;
  if (!camp) return res.status(404).json({ error: 'ไม่พบแคมเปญ' });
  if (camp.status === 'sent') return res.status(409).json({ error: 'แคมเปญนี้ส่งแล้ว' });

  const recipients = await loadRecipients(user.token, camp.segment || {}, limit);

  if (dryRun) {
    await call(`crm_campaigns?id=eq.${id}`, user.token, {
      method: 'PATCH', body: JSON.stringify({ dry_run_at: new Date().toISOString(), preview_count: recipients.length }),
    });
    return res.status(200).json({ ok: true, dry_run: true, would_send: recipients.length, sample: recipients.slice(0, 3).map((r) => r.line_user_id.slice(0, 6) + '…') });
  }

  if (String(confirm || '').toUpperCase() !== 'SEND') {
    return res.status(400).json({ error: "ต้องยืนยันด้วย confirm='SEND'", would_send: recipients.length });
  }

  // หา token ของ OA: ใช้ OA ที่เลือกในกลุ่มก่อน ถ้าไม่มีใช้ OA ที่ใช้งานตัวแรก
  const slug = camp.segment?.oa || null;
  let lineToken = null;
  if (slug) {
    const t = await call('rpc/crm_oa_token', user.token, { method: 'POST', body: JSON.stringify({ p_slug: slug }) });
    lineToken = t.ok ? await t.text() : null;
    lineToken = lineToken ? JSON.parse(lineToken) : null;
  } else {
    const oasRes = await call('crm_oas?select=slug&status=eq.active&order=created_at&limit=1', user.token);
    const oas = oasRes.ok ? await oasRes.json() : [];
    if (oas?.[0]?.slug) {
      const t = await call('rpc/crm_oa_token', user.token, { method: 'POST', body: JSON.stringify({ p_slug: oas[0].slug }) });
      lineToken = t.ok ? JSON.parse(await t.text()) : null;
    }
  }
  if (!lineToken) return res.status(503).json({ error: 'ยังไม่มี Channel access token ของ OA — เพิ่มที่แท็บ OA ก่อน' });

  await call(`crm_campaigns?id=eq.${id}`, user.token, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'sending', approved_by: user.email || 'owner', approved_at: new Date().toISOString() }),
  });

  const message = camp.flex
    ? { type: 'flex', altText: String(camp.flex.altText || camp.title || '').slice(0, 400), contents: camp.flex.contents }
    : { type: 'text', text: camp.body };

  const result = { sent: 0, failed: 0, errors: [] };
  for (const c of recipients) {
    try {
      const r = await fetch(LINE_PUSH, {
        method: 'POST',
        headers: { Authorization: `Bearer ${lineToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: c.line_user_id, messages: [message] }),
      });
      const body = await r.text();
      if (r.ok) result.sent++; else { result.failed++; if (result.errors.length < 5) result.errors.push(`${r.status} ${body.slice(0, 120)}`); }
      await call('crm_sends', user.token, {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: JSON.stringify([{ campaign_id: Number(id), line_user_id: c.line_user_id, status: r.ok ? 'sent' : 'failed', http_status: r.status, error: r.ok ? null : body.slice(0, 200), sent_at: new Date().toISOString() }]),
      }).catch(() => {});
      await sleep(40);
    } catch (e) {
      result.failed++;
      if (result.errors.length < 5) result.errors.push(String(e.message).slice(0, 120));
    }
  }

  const status = result.sent > 0 ? 'sent' : 'failed';
  await call(`crm_campaigns?id=eq.${id}`, user.token, {
    method: 'PATCH', body: JSON.stringify({ status, sent_at: new Date().toISOString(), result }),
  });

  return res.status(200).json({ ok: true, ...result, recipients: recipients.length });
}
