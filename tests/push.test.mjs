import test from 'node:test';
import assert from 'node:assert/strict';

const { default: handler } = await import('../api/push.js');

const res0 = () => { const o = {}; return { status(c){o.code=c;return this;}, json(b){o.body=b;return o;}, _o:o }; };
const authOk = { ok: true, json: async () => ({ email: 'owner@x' }), text: async () => '' };

function mock({ recipients = 2, lineFail = 0, campaign = { id: 7, body: 'โปร', segment: { preset: 'all' }, status: 'draft' }, token = 'line-tok', oas = [{ slug: 'lvup345' }] } = {}) {
  const calls = { line: 0, patches: [], sends: 0, extra: null, audienceP: null };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/auth/v1/user')) return authOk;
    if (u.includes('rpc/crm_audience')) {
      calls.audienceP = JSON.parse(init.body || '{}').p;
      return { ok: true, json: async () => Array.from({ length: recipients }, (_, i) => ({ line_user_id: `U${i}` })), text: async () => '' };
    }
    if (u.includes('rpc/crm_oa_token')) return { ok: true, json: async () => token, text: async () => JSON.stringify(token) };
    if (u.includes('crm_campaigns?id=eq.')) {
      if ((init.method || 'GET') === 'GET') return { ok: true, json: async () => [campaign], text: async () => '' };
      calls.patches.push(JSON.parse(init.body)); return { ok: true, json: async () => [{}], text: async () => '' };
    }
    if (u.includes('crm_oas?select=slug')) return { ok: true, json: async () => oas, text: async () => '' };
    if (u.includes('crm_sends')) { calls.sends++; return { ok: true, json: async () => [], text: async () => '' }; }
    if (u.includes('api.line.me')) {
      calls.line++;
      try { calls.extra = JSON.parse(init.body); } catch {}
      const fail = calls.line <= lineFail;
      return { ok: !fail, status: fail ? 400 : 200, text: async () => (fail ? '{"message":"invalid"}' : '') };
    }
    return { ok: true, json: async () => ({}), text: async () => '' };
  };
  return calls;
}

test('ไม่ล็อกอิน → 401', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => '' });
  const res = res0();
  await handler({ method: 'POST', headers: {}, body: { campaign_id: 1 } }, res);
  assert.equal(res._o.code, 401);
});

test('dry run → ไม่เรียก LINE', async () => {
  const calls = mock();
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 7, dry_run: true } }, res);
  assert.equal(res._o.code, 200); assert.equal(res._o.body.would_send, 2); assert.equal(calls.line, 0);
});

test('ไม่ยืนยัน SEND → ไม่ส่ง', async () => {
  const calls = mock();
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 7, confirm: 'no' } }, res);
  assert.equal(res._o.code, 400); assert.equal(calls.line, 0);
});

test('ยืนยัน SEND → ส่งครบ บันทึกผล อัปเดตสถานะ', async () => {
  const calls = mock({ recipients: 3 });
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 7, confirm: 'SEND' } }, res);
  assert.equal(res._o.code, 200);
  assert.equal(res._o.body.sent, 3);
  assert.equal(calls.line, 3);
  assert.equal(calls.sends, 3);
  assert.ok(calls.patches.some((p) => p.status === 'sending'));
  assert.ok(calls.patches.some((p) => p.status === 'sent'));
});

test('LINE ปฏิเสธบางราย → นับ failed ตรงจริง', async () => {
  mock({ recipients: 3, lineFail: 1 });
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 7, confirm: 'SEND' } }, res);
  assert.equal(res._o.body.sent, 2); assert.equal(res._o.body.failed, 1);
});

test('แคมเปญที่ส่งแล้ว → 409', async () => {
  mock({ campaign: { id: 7, body: 'x', segment: {}, status: 'sent' } });
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 7, confirm: 'SEND' } }, res);
  assert.equal(res._o.code, 409);
});

test('ไม่มี token ของ OA → 503 พร้อมบอกให้ไปเพิ่มที่แท็บ OA', async () => {
  const calls = mock({ token: null, oas: [] });
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 7, confirm: 'SEND' } }, res);
  assert.equal(res._o.code, 503);
  assert.equal(calls.line, 0);
});

test('แคมเปญแบบ flex → ส่ง type=flex + altText', async () => {
  const flex = { altText: 'โปรพิเศษ', contents: { type: 'bubble', body: { type: 'box', layout: 'vertical' } } };
  const calls = mock({ recipients: 1, campaign: { id: 9, title: 'Flex', body: 'x', segment: { preset: 'all' }, status: 'draft', flex } });
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 9, confirm: 'SEND' } }, res);
  assert.equal(calls.extra.messages[0].type, 'flex');
  assert.equal(calls.extra.messages[0].altText, 'โปรพิเศษ');
});

test('ส่งผ่าน RPC คัดกลุ่มตามที่เลือก', async () => {
  const calls = mock({ recipients: 2, campaign: { id: 11, body: 'x', segment: { preset: 'inactive_3_6', oa: 'lvup345' }, status: 'draft' } });
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 11, dry_run: true } }, res);
  assert.equal(calls.audienceP.preset, 'inactive_3_6');
  assert.equal(calls.audienceP.oa, 'lvup345');
});
