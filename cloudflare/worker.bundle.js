// ═══════════════════════════════════════════════════════════════════════
// LINE Webhook Proxy — ไฟล์เดียวจบ (วางใน Cloudflare Dashboard ได้เลย)
//
// วิธี deploy (ไม่ต้องใช้คำสั่ง)
//   1) Cloudflare → Workers & Pages → Create → Worker → ตั้งชื่อ line-webhook
//   2) Edit code → ลบของเดิม → วางไฟล์นี้ทั้งไฟล์ → Deploy
//   3) Settings → Variables and Secrets เพิ่ม
//        MASTER_KEY                 (Secret)  คีย์ถอดรหัส OA — ต้องตรงกับที่ตั้งใน Vercel
//        SUPABASE_URL               (Text)    https://<project>.supabase.co
//        SUPABASE_SERVICE_ROLE_KEY  (Secret)
//        LEGACY_WEBHOOK_DEFAULT     (Text)    URL webhook ระบบแชทเดิม (ถ้าใช้ค่าเดียวกันทุก OA)
//   4) เอา URL ของ Worker ไปใส่ใน LINE Developers:  https://<worker>/webhook/<slug>
//
// ไม่ต้องเปิด compatibility flag (ใช้ WebCrypto ล้วน)
// ═══════════════════════════════════════════════════════════════════════

const CACHE_TTL_MS = 60_000;
const cache = new Map();
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

/* ---------- ตรวจลายเซ็น LINE (HMAC-SHA256 base64) ---------- */
async function verifySignature(rawBody, channelSecret, signature) {
  if (!rawBody || !channelSecret || !signature) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(channelSecret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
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

/* ---------- ถอดรหัสความลับ OA (AES-256-GCM · iv12|tag16|cipher) ---------- */
async function decryptSecret(payloadB64, masterKey) {
  if (!payloadB64 || !masterKey) return null;
  const raw = Uint8Array.from(atob(String(payloadB64)), (c) => c.charCodeAt(0));
  const iv = raw.slice(0, 12), tag = raw.slice(12, 28), data = raw.slice(28);
  const masterHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(masterKey)));
  const key = await crypto.subtle.importKey('raw', masterHash, 'AES-GCM', false, ['decrypt']);
  const merged = new Uint8Array(data.length + tag.length);
  merged.set(data, 0); merged.set(tag, data.length);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, merged);
  return new TextDecoder().decode(plain);
}

/* ---------- แปลง event LINE → งานที่ต้องทำ ---------- */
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

/* ---------- เรียก Supabase ด้วย service role ---------- */
function svc(env, path, init = {}) {
  return fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
      ...(init.headers || {}),
    },
  });
}

function slugFromPath(pathname) {
  const m = pathname.match(/^\/webhook\/([a-z0-9_-]+)$/i);
  return m ? m[1].toLowerCase() : null;
}

async function loadOa(env, slug) {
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
    try { secret = await decryptSecret(enc, env.MASTER_KEY); } catch { secret = null; }
  }
  if (!secret) secret = env[`OA_${slug.toUpperCase()}_SECRET`] || null;
  const full = { ...oa, secret };
  cache.set(slug, { at: Date.now(), oa: full });
  return full;
}

async function storeEvents(env, oa, events, at) {
  const iso = new Date(at).toISOString();
  for (const ev of events) {
    const job = parseEvent(ev);
    if (!job || !job.lineUserId) continue;
    if (job.kind === 'message') {
      await svc(env, 'crm_contacts?on_conflict=line_user_id', {
        method: 'POST',
        body: JSON.stringify([{ line_user_id: job.lineUserId, brand: oa.slug, last_inbound_at: iso, updated_at: iso }]),
      }).catch(() => {});
      await svc(env, 'crm_messages', {
        method: 'POST',
        body: JSON.stringify([{ line_user_id: job.lineUserId, direction: 'in', message_type: job.messageType || 'text',
          text: job.text || null, raw: ev, sent_at: iso }]),
      }).catch(() => {});
    } else if (job.kind === 'follow' || job.kind === 'unfollow') {
      await svc(env, 'crm_contacts?on_conflict=line_user_id', {
        method: 'POST',
        body: JSON.stringify([{ line_user_id: job.lineUserId, brand: oa.slug, blocked: job.kind === 'unfollow', updated_at: iso }]),
      }).catch(() => {});
    }
  }
  await svc(env, `crm_oas?id=eq.${oa.id}`, { method: 'PATCH', body: JSON.stringify({ last_event_at: iso }) }).catch(() => {});
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      const r = await svc(env, 'crm_oas?select=slug,status&order=created_at').catch(() => null);
      const oas = r && r.ok ? await r.json() : [];
      return json({ ok: true, worker: 'line-webhook-proxy', oas });
    }
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);

    const slug = slugFromPath(url.pathname);
    if (!slug) return json({ error: 'unknown endpoint', hint: 'ใช้ /webhook/<slug>' }, 404);

    const oa = await loadOa(env, slug);
    if (!oa) return json({ error: 'oa not found or paused', slug }, 404);
    if (!oa.secret) return json({ error: 'oa has no secret configured', slug }, 503);

    const raw = await request.text();
    const sig = request.headers.get('x-line-signature');
    if (!(await verifySignature(raw, oa.secret, sig))) return json({ error: 'bad signature' }, 401);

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
