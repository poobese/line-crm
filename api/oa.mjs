// api/oa.mjs — จัดการ OA จากหน้า Dash (เพิ่ม/แก้/เปิด-ปิด) · ความลับเข้ารหัสก่อนเก็บ
import { encrypt, tail } from '../lib/crypto.mjs';

async function authUser(req) {
  const t = (req.headers.authorization || '').replace(/^Bearer /i, '');
  if (!t) return null;
  const r = await fetch(`${process.env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${t}` },
  });
  return r.ok ? r.json() : null;
}

function sb(path, init = {}) {
  const k = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: k, Authorization: `Bearer ${k}`, 'Content-Type': 'application/json',
      Prefer: 'return=representation,resolution=merge-duplicates', ...(init.headers || {}),
    },
  });
}

const SLUG = /^[a-z0-9][a-z0-9_-]{1,30}$/;

export default async function handler(req, res) {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'unauthorized' });

  if (req.method === 'GET') {
    const r = await sb('crm_oas?select=id,slug,name,brand,legacy_webhook,status,notes,last_event_at,last_error,created_at&order=created_at');
    const oas = await r.json();
    const s = await sb('crm_oa_secrets?select=oa_id,secret_tail,token_tail,updated_at');
    const secs = await s.json();
    const map = new Map((secs || []).map((x) => [x.oa_id, x]));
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
    const { slug, name, brand, legacy_webhook, channel_secret, channel_access_token, status } = req.body || {};
    if (!slug || !SLUG.test(String(slug).toLowerCase())) return res.status(400).json({ error: 'slug ต้องเป็น a-z0-9_- ความยาว 2–31' });
    if (!name) return res.status(400).json({ error: 'ต้องมีชื่อ OA' });
    if (!channel_secret && !channel_access_token) return res.status(400).json({ error: 'ต้องมี secret หรือ token อย่างน้อย 1 อย่าง' });
    if (!process.env.MASTER_KEY) return res.status(503).json({ error: 'ยังไม่ได้ตั้ง MASTER_KEY (ใช้เข้ารหัสความลับ)' });

    const up = await sb('crm_oas?on_conflict=slug', {
      method: 'POST',
      body: JSON.stringify([{ slug: String(slug).toLowerCase(), name, brand: brand || null, legacy_webhook: legacy_webhook || null,
        status: status || 'active', updated_at: new Date().toISOString() }]),
    });
    if (!up.ok) return res.status(502).json({ error: 'บันทึก OA ไม่สำเร็จ', detail: (await up.text()).slice(0, 200) });
    const [oa] = await up.json();

    const patch = { oa_id: oa.id, updated_at: new Date().toISOString() };
    if (channel_secret) { patch.secret_enc = encrypt(channel_secret, process.env.MASTER_KEY); patch.secret_tail = tail(channel_secret); }
    if (channel_access_token) { patch.token_enc = encrypt(channel_access_token, process.env.MASTER_KEY); patch.token_tail = tail(channel_access_token); }
    const sp = await sb('crm_oa_secrets?on_conflict=oa_id', { method: 'POST', body: JSON.stringify([patch]) });
    if (!sp.ok) return res.status(502).json({ error: 'บันทึกความลับไม่สำเร็จ' });

    return res.status(200).json({ ok: true, oa: { id: oa.id, slug: oa.slug, webhook_path: `/webhook/${oa.slug}`, status: oa.status } });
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
    const r = await sb(`crm_oas?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(body) });
    if (!r.ok) return res.status(502).json({ error: 'แก้ไม่สำเร็จ' });
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'method not allowed' });
}
