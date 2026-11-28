import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const { default: worker, __resetSession } = await import('../cloudflare/worker.bundle.js');

const SECRET = 'bundle_secret_abc';
const env = {
  SUPABASE_URL: 'https://sb.example',
  SUPABASE_ANON_KEY: 'anon',
  DB_EMAIL: 'svc@example.com',
  DB_PASSWORD: 'pass',
  LEGACY_WEBHOOK_DEFAULT: 'https://legacy.example/hook',
};
const sign = (b) => crypto.createHmac('sha256', SECRET).update(b, 'utf8').digest('base64');
const req = (path, body, sig, method = 'POST') => new Request('https://w.example' + path, {
  method, headers: sig ? { 'x-line-signature': sig } : {}, body: method === 'POST' ? body : undefined,
});

function mock({ slug = 'lvup345', status = 'active', secret = SECRET, loginOk = true } = {}) {
  const calls = { legacy: 0, writes: 0, login: 0 };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/auth/v1/token')) { calls.login++; return loginOk ? { ok: true, json: async () => ({ access_token: 'jwt-1' }), text: async () => '' } : { ok: false, status: 400, text: async () => 'bad' }; }
    if (u.includes('crm_oas?slug=eq.')) return { ok: true, json: async () => (slug ? [{ id: 5, slug, name: slug, status, legacy_webhook: null }] : []), text: async () => '' };
    if (u.includes('rpc/crm_webhook_secret')) return { ok: true, json: async () => secret, text: async () => JSON.stringify(secret) };
    if (u.includes('crm_oas?select=')) return { ok: true, json: async () => [{ slug: 'lvup345', status: 'active' }], text: async () => '' };
    if (u.startsWith('https://legacy.example')) { calls.legacy++; return { ok: true, status: 200 }; }
    if (u.includes('/rest/v1/')) { calls.writes++; return { ok: true, json: async () => ({}), text: async () => '' }; }
    return { ok: true, json: async () => ({}), text: async () => '' };
  };
  return calls;
}

test('worker: /health ต้องล็อกอินสำเร็จก่อน', async () => {
  mock();
  const r = await worker.fetch(req('/health', '', null, 'GET'), env, {});
  const j = await r.json();
  assert.equal(r.status, 200); assert.equal(j.ok, true);
});

test('worker: ล็อกอินไม่ผ่าน → /health 500 พร้อมบอกสาเหตุ', async () => {
  __resetSession();
  mock({ loginOk: false });
  const r = await worker.fetch(req('/health', '', null, 'GET'), env, {});
  assert.equal(r.status, 500);
});

test('worker: ลายเซ็นถูก → ส่งต่อระบบเดิม + เขียน CRM', async () => {
  const calls = mock();
  const body = JSON.stringify({ events: [{ type: 'message', timestamp: 1730000000000, source: { userId: 'U1' }, message: { type: 'text', text: 'สวัสดี' } }] });
  const r = await worker.fetch(req('/webhook/lvup345', body, sign(body)), env, {});
  assert.equal(r.status, 200);
  assert.equal(calls.legacy, 1);
  assert.ok(calls.writes >= 1);
});

test('worker: ลายเซ็นผิด → 401', async () => {
  mock();
  const r = await worker.fetch(req('/webhook/lvup345', '{"events":[]}', 'wrong'), env, {});
  assert.equal(r.status, 401);
});

test('worker: OA ที่หยุด → 404', async () => {
  mock({ status: 'paused', slug: 'pausedoa' });
  const r = await worker.fetch(req('/webhook/pausedoa', '{"events":[]}', 'x'), env, {});
  assert.equal(r.status, 404);
});

test('worker: OA ไม่มี secret → 503', async () => {
  mock({ secret: null, slug: 'nosecret' });
  const r = await worker.fetch(req('/webhook/nosecret', '{"events":[]}', 'x'), env, {});
  assert.equal(r.status, 503);
});

test('worker: ไม่มี endpoint → 404', async () => {
  mock();
  const r = await worker.fetch(req('/webhook/', '{"events":[]}', 'x'), env, {});
  assert.equal(r.status, 404);
});
