// api/oa.mjs — จัดการ OA จากหน้า Dash
// ใช้ JWT ของผู้ใช้ที่ล็อกอิน + anon key สาธารณะเท่านั้น (ไม่ต้องตั้งค่า env)
// การเข้ารหัสความลับทำในฐานข้อมูล (SECURITY DEFINER) — กุญแจไม่ออกจาก DB

const URL_BASE = 'https://xaokelstdqgowfgqmrzd.supabase.co';
const ANON = 'sb_publishable_SCOtZysGOrneVX_H-7B2Iw_obAoYY6I';

const SB = () => URL_BASE;
const anonKey = () => process.env.SUPABASE_ANON_KEY || ANON;

async function authUser(req) {
  const t = (req.headers.authorization || '').replace(/^Bearer /i, '');
  if (!t) return null;
  const r = await fetch(`${SB()}/auth/v1/user`, { headers: { apikey: anonKey(), Authorization: `Bearer ${t}` } });
  if (!r.ok) return null;
  const u = await r.json();
  return { ...u, token: t };
}

function call(path, token, init = {}) {
  return fetch(`${SB()}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: anonKey(),
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
}

const SLUG = /^[a-z0-9][a-z0-9_-]{1,30}$/;

export default async function handler(req, res) {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'unauthorized' });

  if (req.method === 'GET') {
    const r = await call('crm_oas?select=id,slug,name,brand,legacy_webhook,status,notes,last_event_at,last_error,created_at&order=created_at', user.token);
    const oas = r.ok ? await r.json() : [];
    const t = await call('rpc/crm_oa_tails', user.token, { method: 'POST', body: '{}' });
    const tails = t.ok ? await t.json() : [];
    const map = new Map((tails || []).map((x) => [x.oa_id, x]));
    return res.status(200).json({
      oas: (oas || []).map((o) => ({
        ...o,
        has_secret: !!map.get(o.id)?.secret_tail,
        has_token: !!map.get(o.id)?.token_tail,
        secret_tail: map.get(o.id)?.secret_tail || null,
        token_tail: map.get(o.id)?.token_tail || null,
        webhook_path: `/webhook/${o.slug}`,
      })),
    });
  }

  if (req.method === 'POST') {
    const b = req.body || {};
    if (!b.slug || !SLUG.test(String(b.slug).toLowerCase())) return res.status(400).json({ error: 'slug ต้องเป็น a-z0-9_- ความยาว 2–31' });
    if (!b.name) return res.status(400).json({ error: 'ต้องมีชื่อ OA' });
    if (!b.channel_secret && !b.channel_access_token) return res.status(400).json({ error: 'ต้องมี secret หรือ token อย่างน้อย 1 อย่าง' });

    const r = await call('rpc/crm_oa_upsert', user.token, { method: 'POST', body: JSON.stringify({ p: b }) });
    if (!r.ok) return res.status(502).json({ error: 'บันทึก OA ไม่สำเร็จ', detail: (await r.text()).slice(0, 200) });
    const out = await r.json();
    return res.status(200).json({ ok: true, oa: { ...out, webhook_path: `/webhook/${out.slug}`, status: b.status || 'active' } });
  }

  if (req.method === 'PATCH') {
    const { id, status, name, brand, legacy_webhook } = req.body || {};
    if (!id) return res.status(400).json({ error: 'ต้องมี id' });
    if (status && !['active', 'paused', 'disabled'].includes(status)) return res.status(400).json({ error: 'status ไม่ถูกต้อง' });
    const body = { updated_at: new Date().toISOString() };
    if (status) body.status = status;
    if (name) body.name = name;
    if (brand !== undefined) body.brand = brand;
    if (legacy_webhook !== undefined) body.legacy_webhook = legacy_webhook;
    const r = await call(`crm_oas?id=eq.${id}`, user.token, { method: 'PATCH', body: JSON.stringify(body) });
    if (!r.ok) return res.status(502).json({ error: 'แก้ไม่สำเร็จ' });
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'method not allowed' });
}
