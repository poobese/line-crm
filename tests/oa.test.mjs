import test from 'node:test';
import assert from 'node:assert/strict';

const { default: handler } = await import('../api/oa.js');
const res0 = () => { const o = {}; return { status(c){o.code=c;return this;}, json(b){o.body=b;return o;}, _o:o }; };

function mock({ oas = [], tails = [], rpcOk = true } = {}) {
  const calls = { rpc: [], patches: 0 };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/auth/v1/user')) return { ok: true, json: async () => ({ email: 'owner@x' }), text: async () => '' };
    if (u.includes('rpc/crm_oa_upsert')) { calls.rpc.push(JSON.parse(init.body).p); return rpcOk ? { ok: true, json: async () => ({ id: 1, slug: 'lvup345' }), text: async () => '' } : { ok: false, status: 400, text: async () => 'bad' }; }
    if (u.includes('rpc/crm_oa_tails')) return { ok: true, json: async () => tails, text: async () => '' };
    if (u.includes('crm_oas?id=eq.')) { calls.patches++; return { ok: true, json: async () => [{}], text: async () => '' }; }
    if (u.includes('crm_oas?select=')) return { ok: true, json: async () => oas, text: async () => '' };
    return { ok: true, json: async () => ({}), text: async () => '' };
  };
  return calls;
}

test('oa: ไม่ล็อกอิน → 401', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => '' });
  const res = res0();
  await handler({ method: 'GET', headers: {} }, res);
  assert.equal(res._o.code, 401);
});

test('oa: บันทึก OA → เรียก rpc พร้อมค่า secret (ฐานข้อมูลเป็นคนเข้ารหัส)', async () => {
  const calls = mock();
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' },
    body: { slug: 'lvup345', name: 'LVUP345', channel_secret: 'abc123', channel_access_token: 'tok999' } }, res);
  assert.equal(res._o.code, 200);
  assert.equal(res._o.body.oa.webhook_path, '/webhook/lvup345');
  assert.equal(calls.rpc[0].channel_secret, 'abc123');
});

test('oa: slug ผิดรูปแบบ → 400 ไม่เรียกฐานข้อมูล', async () => {
  const calls = mock();
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { slug: 'ไทย', name: 'x', channel_secret: 'a' } }, res);
  assert.equal(res._o.code, 400);
  assert.equal(calls.rpc.length, 0);
});

test('oa: ไม่มี secret/token → 400', async () => {
  mock();
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { slug: 'ok1', name: 'x' } }, res);
  assert.equal(res._o.code, 400);
});

test('oa: GET → คืนแค่ 4 ตัวท้าย ไม่คืนค่าจริง', async () => {
  mock({ oas: [{ id: 1, slug: 'lvup345', name: 'LVUP345', status: 'active' }], tails: [{ oa_id: 1, secret_tail: '1234', token_tail: '9999' }] });
  const res = res0();
  await handler({ method: 'GET', headers: { authorization: 'Bearer t' } }, res);
  const raw = JSON.stringify(res._o.body);
  assert.ok(!raw.includes('abc123'));
  const oa = res._o.body.oas[0];
  assert.equal(oa.has_secret, true); assert.equal(oa.secret_tail, '1234');
  assert.equal(oa.webhook_path, '/webhook/lvup345');
});

test('oa: PATCH เปลี่ยนสถานะ', async () => {
  const calls = mock();
  const res = res0();
  await handler({ method: 'PATCH', headers: { authorization: 'Bearer t' }, body: { id: 1, status: 'paused' } }, res);
  assert.equal(res._o.code, 200); assert.equal(calls.patches, 1);
});

test('oa: rpc ล่ม → 502', async () => {
  mock({ rpcOk: false });
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { slug: 'x1', name: 'x', channel_secret: 's' } }, res);
  assert.equal(res._o.code, 502);
});
