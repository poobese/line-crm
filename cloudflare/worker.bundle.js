// ═══════════════════════════════════════════════════════════════════════
// LINE Webhook Proxy — ไฟล์เดียวจบ (วางใน Cloudflare Worker ได้เลย)
//
// ต้องตั้งค่า (Settings → Variables and Secrets):
//   SUPABASE_URL        (Text)    https://<project>.supabase.co
//   SUPABASE_ANON_KEY   (Text)    คีย์ anon (ค่าสาธารณะ)
//   DB_EMAIL            (Secret)  อีเมลบัญชีผู้ใช้ระบบ
//   DB_PASSWORD         (Secret)  รหัสผ่านบัญชีนั้น
//   LEGACY_WEBHOOK_DEFAULT (Text, ไม่บังคับ) ที่อยู่รับข้อความของระบบแชทเดิม
//
// เส้นทาง:  /webhook/<slug ของ OA>     ตรวจสุขภาพ:  /health
// ไม่ต้องมีกุญแจฐานข้อมูลใน Worker — secret ของ OA ถูกถอดรหัสในฐานข้อมูล
// ═══════════════════════════════════════════════════════════════════════

const CACHE_TTL_MS = 60_000;
const cache = new Map();
let session = { token: null, exp: 0 };

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

/* ---------- ล็อกอินบัญชีระบบ (เก็บ token ไว้ใช้ซ้ำ) ---------- */
async function getToken(env) {
  if (session.token && Date.now() < session.exp) return session.token;
  const r = await fetch(`${env.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: env.DB_EMAIL, password: env.DB_PASSWORD }),
  });
  if (!r.ok) return null;
  const d = await r.json();
  session = { token: d.access_token, exp: Date.now() + 45 * 60 * 1000 };
  return session.token;
}

function rest(env, path, token, init = {}) {
  return fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
      ...(init.headers || {}),
    },
  });
}

/* ---------- ตรวจลายเซ็น LINE (HMAC-SHA256 base64) ---------- */
async function verifySignature(rawBody, channelSecret, signature) {
  if (!rawBody || !channelSecret || !signature) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(channelSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(rawBody)));
  let bin = '';
  for (const b of mac) bin += String.fromCharCode(b);
  const expected = btoa(bin);
  const a = enc.encode(expected), b = enc.encode(String(signature));
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function parseEvent(ev) {
  if (!ev || !ev.type) return null;
  const uid = ev.source?.userId || null;
  const at = ev.timestamp ? new Date(ev.timestamp) : new Date();
  switch (ev.type) {
    case 'follow':   return { kind: 'follow', lineUserId: uid, at };
    case 'unfollow': return { kind: 'unfollow', lineUserId: uid, at };
    case 'message':  return { kind: 'message', lineUserId: uid, at, messageType: ev.message?.type || 'text',
                              text: ev.message?.type === 'text' ? (ev.message.text || '') : `[${ev.message?.type}]` };
    case 'postback': return { kind: 'postback', lineUserId: uid, at, text: ev.postback?.data };
    default:         return { kind: 'other', lineUserId: uid, at };
  }
}

function slugFromPath(pathname) {
  const m = pathname.match(/^\/webhook\/([a-z0-9_-]+)$/i);
  return m ? m[1].toLowerCase() : null;
}

async function loadOa(env, slug) {
  const hit = cache.get(slug);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.oa;
  const token = await getToken(env);
  if (!token) return null;

  const r = await rest(env, `crm_oas?slug=eq.${encodeURIComponent(slug)}&select=id,slug,name,status,legacy_webhook`, token);
  if (!r.ok) return null;
  const rows = await r.json();
  const oa = Array.isArray(rows) ? rows[0] : null;
  if (!oa || oa.status !== 'active') { cache.set(slug, { at: Date.now(), oa: null }); return null; }

  const s = await rest(env, 'rpc/crm_webhook_secret', token, { method: 'POST', body: JSON.stringify({ p_slug: slug }) });
  const secret = s.ok ? JSON.parse(await s.text()) : null;

  const full = { ...oa, secret };
  cache.set(slug, { at: Date.now(), oa: full });
  return full;
}

async function storeEvents(env, oa, events, at) {
  const token = await getToken(env);
  if (!token) return;
  const iso = new Date(at).toISOString();
  for (const ev of events) {
    const job = parseEvent(ev);
    if (!job || !job.lineUserId) continue;
    if (job.kind === 'message') {
      await rest(env, 'crm_contacts?on_conflict=line_user_id', token, {
        method: 'POST',
        body: JSON.stringify([{ line_user_id: job.lineUserId, brand: oa.slug, last_inbound_at: iso, updated_at: iso }]),
      }).catch(() => {});
      await rest(env, 'crm_messages', token, {
        method: 'POST',
        body: JSON.stringify([{ line_user_id: job.lineUserId, direction: 'in', message_type: job.messageType || 'text',
          text: job.text || null, raw: ev, sent_at: iso }]),
      }).catch(() => {});
    } else if (job.kind === 'follow' || job.kind === 'unfollow') {
      await rest(env, 'crm_contacts?on_conflict=line_user_id', token, {
        method: 'POST',
        body: JSON.stringify([{ line_user_id: job.lineUserId, brand: oa.slug, blocked: job.kind === 'unfollow', updated_at: iso }]),
      }).catch(() => {});
    }
  }
  await rest(env, `crm_oas?id=eq.${oa.id}`, token, { method: 'PATCH', body: JSON.stringify({ last_event_at: iso }) }).catch(() => {});
}

export function __resetSession() { session = { token: null, exp: 0 }; cache.clear(); }

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      const token = await getToken(env);
      if (!token) return json({ ok: false, error: 'login failed (ตรวจ DB_EMAIL / DB_PASSWORD / SUPABASE_ANON_KEY)' }, 500);
      const r = await rest(env, 'crm_oas?select=slug,status&order=created_at', token);
      const oas = r.ok ? await r.json() : [];
      return json({ ok: true, worker: 'line-webhook-proxy', oas });
    }
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);

    const slug = slugFromPath(url.pathname);
    if (!slug) return json({ error: 'unknown endpoint', hint: 'ใช้ /webhook/<slug>' }, 404);

    const oa = await loadOa(env, slug);
    if (!oa) return json({ error: 'oa not found or paused', slug }, 404);
    if (!oa.secret) return json({ error: 'oa has no channel secret', slug }, 503);

    const raw = await request.text();
    const sig = request.headers.get('x-line-signature');
    if (!(await verifySignature(raw, oa.secret, sig))) return json({ error: 'bad signature' }, 401);

    let body;
    try { body = JSON.parse(raw); } catch { return json({ ok: false, error: 'bad json' }, 400); }

    const legacy = oa.legacy_webhook || env.LEGACY_WEBHOOK_DEFAULT;
    if (legacy) {
      const p = fetch(legacy, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-line-signature': sig || '', 'x-line-oa': slug },
        body: raw,
      }).then((r) => r.ok).catch(() => false);
      if (ctx?.waitUntil) ctx.waitUntil(p); else await p;
    }

    const store = storeEvents(env, oa, body.events || [], Date.now()).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(store); else await store;

    return json({ ok: true, oa: slug, events: (body.events || []).length, forwarded: !!legacy });
  },
};
