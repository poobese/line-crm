import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encrypt } from '../lib/crypto.mjs';

const { default: worker } = await import('../cloudflare/worker.bundle.js');

const MASTER = 'bundle_master_key_32_chars_minimum';
const SECRET = 'bundle_secret_abc';
const env = {
  MASTER_KEY: MASTER,
  SUPABASE_URL: 'https://sb.example',
  SUPABASE_SERVICE_ROLE_KEY: 'srv',
  LEGACY_WEBHOOK_DEFAULT: 'https://legacy.example/hook',
};
const sign = (body) => crypto.createHmac('sha256', SECRET).update(body, 'utf8').digest('base64');
const req = (path, body, sig, method = 'POST') => new Request('https://w.example' + path, {
  method, headers: sig ? { 'x-line-signature': sig } : {}, body: method === 'POST' ? body : undefined,
});

function mock({ status = 'active', withSecret = true, slug = 'lvup345' } = {}) {
  const calls = { legacy: 0, writes: 0 };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('crm_oas?slug=eq.')) return { ok: true, json: async () => [{ id: 3, slug, name: slug.toUpperCase(), status, legacy_webhook: null }], text: async () => '' };
    if (u.includes('crm_oa_secrets')) return { ok: true, json: async () => (withSecret ? [{ secret_enc: encrypt(SECRET, MASTER) }] : []), text: async () => '' };
    if (u.includes('crm_oas?select=')) return { ok: true, json: async () => [{ slug: 'lvup345', status: 'active' }], text: async () => '' };
    if (u.startsWith('https://legacy.example')) { calls.legacy++; return { ok: true, status: 200 }; }
    if (u.includes('/rest/v1/')) { calls.writes++; return { ok: true, json: async () => ({}), text: async () => '' }; }
    return { ok: true, json: async () => ({}), text: async () => '' };
  };
  return calls;
}

test('bundle: /health ตอบ ok', async () => {
  mock();
  const r = await worker.fetch(req('/health', '', null, 'GET'), env, {});
  const j = await r.json();
  assert.equal(r.status, 200);
  assert.equal(j.ok, true);
  assert.equal(j.worker, 'line-webhook-proxy');
});

test('bundle: ลายเซ็นถูก (WebCrypto) → ผ่าน + ส่งต่อระบบเดิม', async () => {
  const calls = mock();
  const body = JSON.stringify({ events: [{ type: 'message', timestamp: 1730000000000, source: { userId: 'U1' }, message: { type: 'text', text: 'สวัสดี' } }] });
  const r = await worker.fetch(req('/webhook/lvup345', body, sign(body)), env, {});
  assert.equal(r.status, 200);
  assert.equal(calls.legacy, 1);
  assert.ok(calls.writes >= 1);
});

test('bundle: ลายเซ็นผิด → 401', async () => {
  mock();
  const body = '{"events":[]}';
  const r = await worker.fetch(req('/webhook/lvup345', body, 'wrong'), env, {});
  assert.equal(r.status, 401);
});

test('bundle: ถอดรหัส secret จาก DB ได้ (AES-GCM ตรงกับ lib/crypto)', async () => {
  mock();
  const body = '{"events":[]}';
  const r = await worker.fetch(req('/webhook/lvup345', body, sign(body)), env, {});
  assert.equal(r.status, 200, 'ถ้าถอดรหัสไม่ได้จะได้ 503');
});

test('bundle: OA ที่ pause → 404', async () => {
  mock({ status: 'paused', slug: 'pausedoa' });
  const r = await worker.fetch(req('/webhook/pausedoa', '{"events":[]}', 'x'), env, {});
  assert.equal(r.status, 404);
});

test('bundle: ไม่มี secret → 503', async () => {
  mock({ withSecret: false, slug: 'nosecret' });
  const r = await worker.fetch(req('/webhook/nosecret', '{"events":[]}', 'x'), env, {});
  assert.equal(r.status, 503);
});
