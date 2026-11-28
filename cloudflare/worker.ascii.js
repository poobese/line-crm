// \u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550
// LINE CRM \u2014 Cloudflare Worker \u0e15\u0e31\u0e27\u0e40\u0e14\u0e35\u0e22\u0e27\u0e08\u0e1a (\u0e23\u0e31\u0e1a\u0e02\u0e49\u0e2d\u0e04\u0e27\u0e32\u0e21 + API \u0e02\u0e2d\u0e07\u0e2b\u0e19\u0e49\u0e32\u0e08\u0e2d)
//
// \u0e15\u0e31\u0e49\u0e07\u0e04\u0e48\u0e32 (Settings \u2192 Variables and Secrets):
//   SUPABASE_URL, SUPABASE_ANON_KEY        (Text)
//   DB_EMAIL, DB_PASSWORD                  (Secret) \u0e1a\u0e31\u0e0d\u0e0a\u0e35\u0e1c\u0e39\u0e49\u0e43\u0e0a\u0e49\u0e23\u0e30\u0e1a\u0e1a
//   LEGACY_WEBHOOK_DEFAULT                 (Text, \u0e44\u0e21\u0e48\u0e1a\u0e31\u0e07\u0e04\u0e31\u0e1a)
//
// \u0e40\u0e2a\u0e49\u0e19\u0e17\u0e32\u0e07: /webhook/<slug> \u00b7 /api/oa \u00b7 /api/push \u00b7 /health
// \u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2550

const SB = (env) => env.SUPABASE_URL;
const CACHE_TTL_MS = 60_000;
const cache = new Map();
let session = { token: null, exp: 0 };

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, apikey',
  'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
};
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...CORS } });

/* ---------- \u0e1a\u0e31\u0e0d\u0e0a\u0e35\u0e1c\u0e39\u0e49\u0e43\u0e0a\u0e49\u0e23\u0e30\u0e1a\u0e1a (\u0e2a\u0e33\u0e2b\u0e23\u0e31\u0e1a webhook) ---------- */
async function serviceToken(env) {
  if (session.token && Date.now() < session.exp) return session.token;
  const r = await fetch(`${SB(env)}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: env.DB_EMAIL, password: env.DB_PASSWORD }),
  });
  if (!r.ok) return null;
  const d = await r.json();
  session = { token: d.access_token, exp: Date.now() + 45 * 60 * 1000 };
  return session.token;
}

async function userFromReq(env, request) {
  const t = (request.headers.get('authorization') || '').replace(/^Bearer /i, '');
  if (!t) return null;
  const r = await fetch(`${SB(env)}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${t}` } });
  if (!r.ok) return null;
  const u = await r.json();
  return { ...u, token: t };
}

function rest(env, path, token, init = {}) {
  return fetch(`${SB(env)}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: init.prefer || 'return=representation',
      ...(init.headers || {}),
    },
  });
}

/* ---------- \u0e15\u0e23\u0e27\u0e08\u0e25\u0e32\u0e22\u0e40\u0e0b\u0e47\u0e19 LINE ---------- */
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

const slugFromPath = (p) => { const m = p.match(/^\/webhook\/([a-z0-9_-]+)$/i); return m ? m[1].toLowerCase() : null; };
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,30}$/;

async function loadOa(env, slug) {
  const hit = cache.get(slug);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.oa;
  const token = await serviceToken(env);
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
  const token = await serviceToken(env);
  if (!token) return;
  const iso = new Date(at).toISOString();
  for (const ev of events) {
    const job = parseEvent(ev);
    if (!job || !job.lineUserId) continue;
    if (job.kind === 'message') {
      await rest(env, 'crm_contacts?on_conflict=line_user_id', token, {
        method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
        body: JSON.stringify([{ line_user_id: job.lineUserId, brand: oa.slug, last_inbound_at: iso, updated_at: iso }]),
      }).catch(() => {});
      await rest(env, 'crm_messages', token, {
        method: 'POST', prefer: 'return=minimal',
        body: JSON.stringify([{ line_user_id: job.lineUserId, direction: 'in', message_type: job.messageType || 'text',
          text: job.text || null, raw: ev, sent_at: iso }]),
      }).catch(() => {});
    } else if (job.kind === 'follow' || job.kind === 'unfollow') {
      await rest(env, 'crm_contacts?on_conflict=line_user_id', token, {
        method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
        body: JSON.stringify([{ line_user_id: job.lineUserId, brand: oa.slug, blocked: job.kind === 'unfollow', updated_at: iso }]),
      }).catch(() => {});
    }
  }
  await rest(env, `crm_oas?id=eq.${oa.id}`, token, { method: 'PATCH', prefer: 'return=minimal', body: JSON.stringify({ last_event_at: iso }) }).catch(() => {});
}

/* ---------- /api/oa ---------- */
async function handleOa(env, request, user) {
  if (request.method === 'GET') {
    const r = await rest(env, 'crm_oas?select=id,slug,name,brand,legacy_webhook,status,notes,last_event_at,last_error,created_at&order=created_at', user.token);
    const oas = r.ok ? await r.json() : [];
    const t = await rest(env, 'rpc/crm_oa_tails', user.token, { method: 'POST', body: '{}' });
    const tails = t.ok ? await t.json() : [];
    const map = new Map((tails || []).map((x) => [x.oa_id, x]));
    return json({ oas: (oas || []).map((o) => ({ ...o,
      has_secret: !!map.get(o.id)?.secret_tail, has_token: !!map.get(o.id)?.token_tail,
      secret_tail: map.get(o.id)?.secret_tail || null, token_tail: map.get(o.id)?.token_tail || null,
      webhook_path: `/webhook/${o.slug}` })) });
  }
  if (request.method === 'POST') {
    const b = await request.json().catch(() => ({}));
    if (!b.slug || !SLUG_RE.test(String(b.slug).toLowerCase())) return json({ error: 'slug \u0e15\u0e49\u0e2d\u0e07\u0e40\u0e1b\u0e47\u0e19 a-z0-9_- \u0e04\u0e27\u0e32\u0e21\u0e22\u0e32\u0e27 2\u201331' }, 400);
    if (!b.name) return json({ error: '\u0e15\u0e49\u0e2d\u0e07\u0e21\u0e35\u0e0a\u0e37\u0e48\u0e2d OA' }, 400);
    if (!b.channel_secret && !b.channel_access_token) return json({ error: '\u0e15\u0e49\u0e2d\u0e07\u0e21\u0e35 secret \u0e2b\u0e23\u0e37\u0e2d token \u0e2d\u0e22\u0e48\u0e32\u0e07\u0e19\u0e49\u0e2d\u0e22 1 \u0e2d\u0e22\u0e48\u0e32\u0e07' }, 400);
    const r = await rest(env, 'rpc/crm_oa_upsert', user.token, { method: 'POST', body: JSON.stringify({ p: b }) });
    if (!r.ok) return json({ error: '\u0e1a\u0e31\u0e19\u0e17\u0e36\u0e01 OA \u0e44\u0e21\u0e48\u0e2a\u0e33\u0e40\u0e23\u0e47\u0e08', detail: (await r.text()).slice(0, 200) }, 502);
    const out = await r.json();
    cache.delete(String(b.slug).toLowerCase());
    return json({ ok: true, oa: { ...out, webhook_path: `/webhook/${out.slug}`, status: b.status || 'active' } });
  }
  if (request.method === 'PATCH') {
    const { id, status, name, brand, legacy_webhook } = await request.json().catch(() => ({}));
    if (!id) return json({ error: '\u0e15\u0e49\u0e2d\u0e07\u0e21\u0e35 id' }, 400);
    if (status && !['active', 'paused', 'disabled'].includes(status)) return json({ error: 'status \u0e44\u0e21\u0e48\u0e16\u0e39\u0e01\u0e15\u0e49\u0e2d\u0e07' }, 400);
    const body = { updated_at: new Date().toISOString() };
    if (status) body.status = status;
    if (name) body.name = name;
    if (brand !== undefined) body.brand = brand;
    if (legacy_webhook !== undefined) body.legacy_webhook = legacy_webhook;
    const r = await rest(env, `crm_oas?id=eq.${id}`, user.token, { method: 'PATCH', prefer: 'return=minimal', body: JSON.stringify(body) });
    if (!r.ok) return json({ error: '\u0e41\u0e01\u0e49\u0e44\u0e21\u0e48\u0e2a\u0e33\u0e40\u0e23\u0e47\u0e08' }, 502);
    cache.clear();
    return json({ ok: true });
  }
  return json({ error: 'method not allowed' }, 405);
}

/* ---------- /api/push ---------- */
async function handlePush(env, request, user) {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const { campaign_id: id, confirm, dry_run: dryRun, limit: rawLimit } = await request.json().catch(() => ({}));
  if (!id) return json({ error: '\u0e15\u0e49\u0e2d\u0e07\u0e21\u0e35 campaign_id' }, 400);
  const limit = Math.min(Math.max(Number(rawLimit) || 100, 1), 500);

  const cr = await rest(env, `crm_campaigns?id=eq.${id}&select=*`, user.token);
  const rows = cr.ok ? await cr.json() : [];
  const camp = Array.isArray(rows) ? rows[0] : null;
  if (!camp) return json({ error: '\u0e44\u0e21\u0e48\u0e1e\u0e1a\u0e41\u0e04\u0e21\u0e40\u0e1b\u0e0d' }, 404);
  if (camp.status === 'sent') return json({ error: '\u0e41\u0e04\u0e21\u0e40\u0e1b\u0e0d\u0e19\u0e35\u0e49\u0e2a\u0e48\u0e07\u0e41\u0e25\u0e49\u0e27' }, 409);

  const ar = await rest(env, 'rpc/crm_audience', user.token, {
    method: 'POST', body: JSON.stringify({ p: { ...(camp.segment || {}), limit } }),
  });
  const audience = ar.ok ? await ar.json() : [];
  const recipients = (Array.isArray(audience) ? audience : []).map((x) => x.line_user_id);

  if (dryRun) {
    await rest(env, `crm_campaigns?id=eq.${id}`, user.token, {
      method: 'PATCH', prefer: 'return=minimal',
      body: JSON.stringify({ dry_run_at: new Date().toISOString(), preview_count: recipients.length }),
    });
    return json({ ok: true, dry_run: true, would_send: recipients.length, sample: recipients.slice(0, 3).map((u) => u.slice(0, 6) + '\u2026') });
  }
  if (String(confirm || '').toUpperCase() !== 'SEND') return json({ error: "\u0e15\u0e49\u0e2d\u0e07\u0e22\u0e37\u0e19\u0e22\u0e31\u0e19\u0e14\u0e49\u0e27\u0e22 confirm='SEND'", would_send: recipients.length }, 400);

  let slug = camp.segment?.oa || null;
  if (!slug) {
    const oasRes = await rest(env, 'crm_oas?select=slug&status=eq.active&order=created_at&limit=1', user.token);
    const oas = oasRes.ok ? await oasRes.json() : [];
    slug = oas?.[0]?.slug || null;
  }
  let lineToken = null;
  if (slug) {
    const t = await rest(env, 'rpc/crm_oa_token', user.token, { method: 'POST', body: JSON.stringify({ p_slug: slug }) });
    lineToken = t.ok ? JSON.parse(await t.text()) : null;
  }
  if (!lineToken) return json({ error: '\u0e22\u0e31\u0e07\u0e44\u0e21\u0e48\u0e21\u0e35 Channel access token \u0e02\u0e2d\u0e07 OA \u2014 \u0e40\u0e1e\u0e34\u0e48\u0e21\u0e17\u0e35\u0e48\u0e41\u0e17\u0e47\u0e1a OA \u0e01\u0e48\u0e2d\u0e19' }, 503);

  await rest(env, `crm_campaigns?id=eq.${id}`, user.token, {
    method: 'PATCH', prefer: 'return=minimal',
    body: JSON.stringify({ status: 'sending', approved_by: user.email || 'owner', approved_at: new Date().toISOString() }),
  });

  const message = camp.flex
    ? { type: 'flex', altText: String(camp.flex.altText || camp.title || '').slice(0, 400), contents: camp.flex.contents }
    : { type: 'text', text: camp.body };

  const result = { sent: 0, failed: 0, errors: [] };
  for (const uid of recipients) {
    try {
      const r = await fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: { Authorization: `Bearer ${lineToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: uid, messages: [message] }),
      });
      const body = r.ok ? '' : (await r.text()).slice(0, 200);
      if (r.ok) result.sent++; else { result.failed++; if (result.errors.length < 5) result.errors.push(`${r.status} ${body.slice(0, 120)}`); }
      await rest(env, 'crm_sends', user.token, {
        method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
        body: JSON.stringify([{ campaign_id: Number(id), line_user_id: uid, status: r.ok ? 'sent' : 'failed', http_status: r.status, error: r.ok ? null : body, sent_at: new Date().toISOString() }]),
      }).catch(() => {});
      await new Promise((res) => setTimeout(res, 40));
    } catch (e) {
      result.failed++;
      if (result.errors.length < 5) result.errors.push(String(e.message).slice(0, 120));
    }
  }

  const status = result.sent > 0 ? 'sent' : 'failed';
  await rest(env, `crm_campaigns?id=eq.${id}`, user.token, {
    method: 'PATCH', prefer: 'return=minimal',
    body: JSON.stringify({ status, sent_at: new Date().toISOString(), result }),
  });
  return json({ ok: true, ...result, recipients: recipients.length });
}

export function __resetSession() { session = { token: null, exp: 0 }; cache.clear(); }

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === '/health') {
      const token = await serviceToken(env);
      if (!token) return json({ ok: false, error: 'login failed (\u0e15\u0e23\u0e27\u0e08 DB_EMAIL / DB_PASSWORD)' }, 500);
      const r = await rest(env, 'crm_oas?select=slug,status&order=created_at', token);
      const oas = r.ok ? await r.json() : [];
      return json({ ok: true, worker: 'line-crm', oas });
    }

    if (url.pathname.startsWith('/api/')) {
      const user = await userFromReq(env, request);
      if (!user) return json({ error: 'unauthorized' }, 401);
      if (url.pathname === '/api/oa') return handleOa(env, request, user);
      if (url.pathname === '/api/push') return handlePush(env, request, user);
      return json({ error: 'unknown api' }, 404);
    }

    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    const slug = slugFromPath(url.pathname);
    if (!slug) return json({ error: 'unknown endpoint', hint: '\u0e43\u0e0a\u0e49 /webhook/<slug>' }, 404);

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
      const p = fetch(legacy, { method: 'POST', headers: { 'content-type': 'application/json', 'x-line-signature': sig || '', 'x-line-oa': slug }, body: raw })
        .then((r) => r.ok).catch(() => false);
      if (ctx?.waitUntil) ctx.waitUntil(p); else await p;
    }
    const store = storeEvents(env, oa, body.events || [], Date.now()).catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(store); else await store;

    return json({ ok: true, oa: slug, events: (body.events || []).length, forwarded: !!legacy });
  },
};
