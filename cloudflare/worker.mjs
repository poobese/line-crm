/**
 * Cloudflare Worker — LINE Webhook Proxy (fan-out) · ตั้งค่า OA จากฐานข้อมูล
 *   1) หา OA จาก slug ใน crm_oas (cache 60 วิ) → ต้อง status=active
 *   2) ตรวจลายเซ็นด้วย secret ที่ถอดรหัสจาก crm_oa_secrets
 *   3) ส่งสำเนาดิบ (body + signature เดิม) เข้า "ระบบแชทเดิม"
 *   4) เขียน CRM ลง Supabase
 * ตอบ 200 เร็วเสมอ (LINE ไม่ retry)
 *
 * env (Worker secrets): MASTER_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 *                       LEGACY_WEBHOOK_DEFAULT (ถ้าตั้งกลาง), OA_<SLUG>_SECRET (fallback กรณี bootstrap)
 */
import { verifySignature, parseEvent } from './line.mjs';
import { decrypt } from './crypto.mjs';

const CACHE_TTL_MS = 60_000;
const cache = new Map();

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8' },
});

export function clearCache() { cache.clear(); }

export function slugFromPath(pathname) {
  const m = pathname.match(/^\/webhook\/([a-z0-9_-]+)$/i);
  return m ? m[1].toLowerCase() : null;
}

function svc(env, path) {
  return fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
  });
}

/** ดึง config ของ OA (metadata + secret) พร้อม cache */
export async function loadOa(env, slug) {
  const hit = cache.get(slug);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.oa;

  const r = await svc(env, `crm_oas?slug=eq.${encodeURIComponent(slug)}&select=id,slug,name,status,legacy_webhook`);
  if (!r.ok) return null;
  const rows = await r.json();
  const oa = Array.isArray(rows) ? rows[0] : null;
  if (!oa || oa.status !== 'active') { cache.set(slug, { at: Date.now(), oa: null }); return null; }

  const s = await svc(env, `crm_oa_secrets?oa_id=eq.${oa.id}&select=secret_enc`);
  const srows = s.ok ? await s.json() : [];
  const enc = Array.isArray(srows) ? srows[0]?.secret_enc : null;

  let secret = null;
  if (enc && env.MASTER_KEY) {
    try { secret = decrypt(enc, env.MASTER_KEY); } catch { secret = null; }
  }
  if (!secret) secret = env[`OA_${slug.toUpperCase()}_SECRET`] || null;

  const full = { ...oa, secret };
  cache.set(slug, { at: Date.now(), oa: full });
  return full;
}

async function crmWrite(env, path, rows) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(rows),
  });
  if (!r.ok) throw new Error(`crm ${r.status}`);
}

async function storeEvents(env, oa, events, at) {
  const iso = new Date(at).toISOString();
  for (const ev of events) {
    const job = parseEvent(ev);
    if (!job || !job.lineUserId) continue;
    if (job.kind === 'message') {
      await crmWrite(env, 'crm_contacts?on_conflict=line_user_id',
        [{ line_user_id: job.lineUserId, brand: oa.slug, last_inbound_at: iso, updated_at: iso }]).catch(() => {});
      await crmWrite(env, 'crm_messages', [{
        line_user_id: job.lineUserId, direction: 'in', message_type: job.messageType || 'text',
        text: job.text || null, raw: ev, sent_at: iso,
      }]).catch(() => {});
    } else if (job.kind === 'follow' || job.kind === 'unfollow') {
      await crmWrite(env, 'crm_contacts?on_conflict=line_user_id',
        [{ line_user_id: job.lineUserId, brand: oa.slug, blocked: job.kind === 'unfollow', updated_at: iso }]).catch(() => {});
    }
  }
  await fetch(`${env.SUPABASE_URL}/rest/v1/crm_oas?id=eq.${oa.id}`, {
    method: 'PATCH',
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json', Prefer: 'return=minimal',
    },
    body: JSON.stringify({ last_event_at: iso }),
  }).catch(() => {});
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      const r = await svc(env, 'crm_oas?select=slug,status&order=created_at').catch(() => null);
      const oas = r && r.ok ? await r.json() : [];
      return json({ ok: true, oas });
    }
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);

    const slug = slugFromPath(url.pathname);
    if (!slug) return json({ error: 'unknown endpoint' }, 404);

    const oa = await loadOa(env, slug);
    if (!oa) return json({ error: 'oa not found or paused', slug }, 404);
    if (!oa.secret) return json({ error: 'oa has no secret configured', slug }, 503);

    const raw = await request.text();
    const sig = request.headers.get('x-line-signature');
    if (!verifySignature(raw, oa.secret, sig)) return json({ error: 'bad signature' }, 401);

    let body;
    try { body = JSON.parse(raw); } catch { return json({ ok: false, error: 'bad json' }, 400); }
    const now = Date.now();

    const legacy = oa.legacy_webhook || env.LEGACY_WEBHOOK_DEFAULT;
    if (legacy) {
      const p = fetch(legacy, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-line-signature': sig || '', 'x-line-oa': slug },
        body: raw,
      }).then((r) => r.ok).catch(() => false);
      if (ctx?.waitUntil) ctx.waitUntil(p); else await p;
    }

    const store = storeEvents(env, oa, body.events || [], now).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(store); else await store;

    return json({ ok: true, oa: slug, events: (body.events || []).length, forwarded: !!legacy });
  },
};
