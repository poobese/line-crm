import test from 'node:test';
import assert from 'node:assert/strict';
import { encrypt, decrypt, tail } from '../lib/crypto.mjs';

process.env.SUPABASE_URL = 'https://sb.test';
process.env.SUPABASE_ANON_KEY = 'anon';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'srv';
process.env.MASTER_KEY = 'test_master_key_please_change_32chars';

const { default: handler } = await import('../api/oa.mjs');
const res0 = () => { const o = {}; return { status(c){o.code=c;return this;}, json(b){o.body=b;return o;}, _o:o }; };

function mockFetch(store = { oas: [], secs: [] }) {
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/auth/v1/user')) return { ok: true, json: async () => ({ email: 'owner@x' }), text: async () => '' };
    if (u.includes('crm_oas?on_conflict=slug')) {
      const row = JSON.parse(init.body)[0];
      const existing = store.oas.find((o) => o.slug === row.slug);
      if (existing) { Object.assign(existing, row); return { ok: true, json: async () => [existing], text: async () => '' }; }
      const created = { id: store.oas.length + 1, ...row };
      store.oas.push(created);
      return { ok: true, json: async () => [created], text: async () => '' };
    }
    if (u.includes('crm_oa_secrets?on_conflict=oa_id')) { store.secs.push(JSON.parse(init.body)[0]); return { ok: true, json: async () => [{}], text: async () => '' }; }
    if (u.includes('crm_oas?id=eq.')) { return { ok: true, json: async () => [{}], text: async () => '' }; }
    if (u.includes('crm_oas?select=')) return { ok: true, json: async () => store.oas, text: async () => '' };
    if (u.includes('crm_oa_secrets?select=')) return { ok: true, json: async () => store.secs.map((s, i) => ({ oa_id: i + 1, secret_tail: s.secret_tail, token_tail: s.token_tail })), text: async () => '' };
    return { ok: true, json: async () => ({}), text: async () => '' };
  };
  return store;
}

test('เข้ารหัส/ถอดรหัส กลับมาเท่าเดิม', () => {
  const s = 'my_super_secret_channel';
  const enc = encrypt(s, process.env.MASTER_KEY);
  assert.ok(!enc.includes(s));
  assert.equal(decrypt(enc, process.env.MASTER_KEY), s);
});

test('ถอดด้วยคีย์ผิด → โยน error (ไม่คืนค่ามั่ว)', () => {
  const enc = encrypt('abc', process.env.MASTER_KEY);
  assert.throws(() => decrypt(enc, 'another_key_that_is_long_enough_x'));
});

test('tail เก็บ 4 ตัวท้าย', () => {
  assert.equal(tail('abcdefgh'), 'efgh');
  assert.equal(tail('ab'), 'ab');
});

test('ไม่ล็อกอิน → 401', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => '' });
  const res = res0();
  await handler({ method: 'GET', headers: {} }, res);
  assert.equal(res._o.code, 401);
});

test('เพิ่ม OA → เก็บความลับแบบเข้ารหัส + คืน webhook path', async () => {
  const store = mockFetch();
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' },
    body: { slug: 'lvup345', name: 'LVUP345', channel_secret: 'sec_lvup_1234', channel_access_token: 'tok_lvup_9999' } }, res);
  assert.equal(res._o.code, 200);
  assert.equal(res._o.body.oa.webhook_path, '/webhook/lvup345');
  const sec = store.secs[0];
  assert.ok(!sec.secret_enc.includes('sec_lvup_1234'), 'ต้องไม่เก็บ plaintext');
  assert.equal(decrypt(sec.secret_enc, process.env.MASTER_KEY), 'sec_lvup_1234');
  assert.equal(sec.secret_tail, '1234');
  assert.equal(sec.token_tail, '9999');
});

test('slug ผิดรูปแบบ → 400', async () => {
  mockFetch();
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { slug: 'มีอักขระไทย', name: 'x', channel_secret: 'a' } }, res);
  assert.equal(res._o.code, 400);
});

test('ไม่มี secret และ token → 400', async () => {
  mockFetch();
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { slug: 'ok1', name: 'x' } }, res);
  assert.equal(res._o.code, 400);
});

test('GET → ไม่คืนค่าความลับจริง (แค่ 4 ตัวท้าย)', async () => {
  const store = mockFetch();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' },
    body: { slug: 'lava345', name: 'LAVA345', channel_secret: 'sec_lava_5678', channel_access_token: 'tok_lava_0000' } }, res0());
  const res = res0();
  await handler({ method: 'GET', headers: { authorization: 'Bearer t' } }, res);
  const raw = JSON.stringify(res._o.body);
  assert.ok(!raw.includes('sec_lava_5678'));
  assert.ok(!raw.includes('tok_lava_0000'));
  const oa = res._o.body.oas.find((o) => o.slug === 'lava345');
  assert.equal(oa.has_secret, true);
  assert.equal(oa.secret_tail, '5678');
});

test('PATCH ปิดใช้งาน OA', async () => {
  mockFetch();
  const res = res0();
  await handler({ method: 'PATCH', headers: { authorization: 'Bearer t' }, body: { id: 1, status: 'paused' } }, res);
  assert.equal(res._o.code, 200);
});
