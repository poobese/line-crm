import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encrypt } from '../lib/crypto.mjs';

process.env.MASTER_KEY_TEST = 'k';
const { default: worker, slugFromPath, clearCache } = await import('../cloudflare/worker.mjs');
beforeEach(clearCache);   // cache เป็น module-level: เคลียร์ก่อนทุกเทสต์

const MASTER = 'test_master_key_please_change_32chars';
const SECRET = 'oa_secret_lvup_abc';

const env = {
  MASTER_KEY: MASTER,
  SUPABASE_URL: 'https://sb.example',
  SUPABASE_SERVICE_ROLE_KEY: 'srv',
  LEGACY_WEBHOOK_DEFAULT: 'https://legacy.example/hook',
};
const sign = (body) => crypto.createHmac('sha256', SECRET).update(body, 'utf8').digest('base64');
const mkReq = (path, body, sig, method = 'POST') =>
  new Request('https://cf.example' + path, {
    method,
    headers: sig ? { 'x-line-signature': sig } : {},
    body: method === 'POST' ? body : undefined,
  });

function mockSb({ slug = 'lvup345', status = 'active', secret = SECRET, withSecret = true } = {}) {
  const calls = { oas: 0, secrets: 0, legacy: [], writes: [] };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('crm_oas?slug=eq.')) {
      calls.oas++;
      return { ok: true, json: async () => (slug ? [{ id: 7, slug, name: 'LVUP345', status, legacy_webhook: null }] : []), text: async () => '' };
    }
    if (u.includes('crm_oa_secrets?oa_id=eq.')) {
      calls.secrets++;
      return { ok: true, json: async () => (withSecret ? [{ secret_enc: encrypt(secret, MASTER) }] : []), text: async () => '' };
    }
    if (u.startsWith('https://legacy.example')) { calls.legacy.push({ body: init.body, headers: init.headers }); return { ok: true, status: 200 }; }
    if (u.includes('crm_oas?select=')) return { ok: true, json: async () => [{ slug, status }], text: async () => '' };
    if (u.includes('/rest/v1/')) { calls.writes.push(u); return { ok: true, json: async () => ({}), text: async () => '' }; }
    return { ok: true, json: async () => ({}), text: async () => '' };
  };
  return calls;
}

test('path → slug', () => {
  assert.equal(slugFromPath('/webhook/lvup345'), 'lvup345');
  assert.equal(slugFromPath('/webhook/LAVA_345'), 'lava_345');
  assert.equal(slugFromPath('/webhook/'), null);
});

test('OA ที่ไม่มีในฐานข้อมูล → 404', async () => {
  const calls = mockSb({ slug: null });
  const r = await worker.fetch(mkReq('/webhook/ghost', '{"events":[]}', 'x'), env, {});
  assert.equal(r.status, 404);
  assert.equal(calls.legacy.length, 0);
});

test('OA ที่ถูก pause → 404 (หยุดรับทันทีไม่ต้องแก้โค้ด)', async () => {
  mockSb({ status: 'paused' });
  const r = await worker.fetch(mkReq('/webhook/lvup345', '{"events":[]}', 'x'), env, {});
  assert.equal(r.status, 404);
});

test('ลายเซ็นผิด → 401 และไม่ส่งต่อ', async () => {
  const calls = mockSb();
  const body = '{"events":[{"type":"follow","source":{"userId":"U1"}}]}';
  const r = await worker.fetch(mkReq('/webhook/lvup345', body, 'wrong'), env, {});
  assert.equal(r.status, 401);
  assert.equal(calls.legacy.length, 0);
});

test('ลายเซ็นถูก (ถอดจาก DB) → ส่งต่อระบบเดิม + เขียน CRM', async () => {
  const calls = mockSb();
  const body = JSON.stringify({ events: [{ type: 'message', timestamp: 1730000000000, source: { userId: 'Uabc' }, message: { type: 'text', text: 'สวัสดี' } }] });
  const r = await worker.fetch(mkReq('/webhook/lvup345', body, sign(body)), env, {});
  assert.equal(r.status, 200);
  assert.equal(calls.legacy.length, 1);
  assert.equal(calls.legacy[0].body, body);
  assert.equal(calls.legacy[0].headers['x-line-signature'], sign(body));
  assert.ok(calls.writes.some((u) => u.includes('crm_messages')));
});

test('cache: เรียกซ้ำไม่ยิงฐานข้อมูลใหม่ (ภายใน 60 วิ)', async () => {
  const calls = mockSb({ slug: 'lava345', secret: SECRET });
  const body = '{"events":[]}';
  await worker.fetch(mkReq('/webhook/lava345', body, sign(body)), env, {});
  const first = calls.oas;
  await worker.fetch(mkReq('/webhook/lava345', body, sign(body)), env, {});
  assert.equal(calls.oas, first, 'ครั้งที่สองต้องใช้ cache');
});

test('OA ที่ยังไม่ตั้ง secret → 503', async () => {
  mockSb({ withSecret: false });
  const r = await worker.fetch(mkReq('/webhook/lvup345', '{"events":[]}', 'x'), env, {});
  assert.equal(r.status, 503);
});

test('Supabase ล่มตอนเขียน CRM → ยังตอบ 200', async () => {
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('crm_oas?slug=')) return { ok: true, json: async () => [{ id: 1, slug: 'boom', status: 'active', legacy_webhook: null }], text: async () => '' };
    if (u.includes('crm_oa_secrets')) return { ok: true, json: async () => [{ secret_enc: encrypt('s3cr3t', MASTER) }], text: async () => '' };
    return { ok: false, status: 500, text: async () => 'down', json: async () => ({}) };
  };
  const body = '{"events":[{"type":"message","source":{"userId":"U1"},"message":{"type":"text","text":"x"}}]}';
  const sig = crypto.createHmac('sha256', 's3cr3t').update(body, 'utf8').digest('base64');
  const r = await worker.fetch(mkReq('/webhook/boom', body, sig), env, {});
  assert.equal(r.status, 200);
});

test('/health คืนรายชื่อ OA จากฐานข้อมูล', async () => {
  mockSb();
  const r = await worker.fetch(mkReq('/health', '', null, 'GET'), env, {});
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.ok(Array.isArray(j.oas));
});
