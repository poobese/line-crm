import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://sb.test';
process.env.SUPABASE_ANON_KEY = 'anon';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'srv';
process.env.LINE_CHANNEL_ACCESS_TOKEN = 'line-token';

const { default: handler } = await import('../api/push.mjs');

const res0 = () => { const o = {}; return { status(c){o.code=c;return this;}, json(b){o.body=b;return o;}, _o:o }; };
const authOk = () => ({ ok: true, json: async () => ({ email: 'owner@x' }) });

function mockFetch({ recipients = 2, lineFail = 0, campaign = { id: 7, body: 'โปรโมชั่น', segment: {}, status: 'draft' } } = {}) {
  const calls = { line: 0, patches: [], sends: 0 };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/auth/v1/user')) return authOk();
    if (u.includes('/rest/v1/crm_campaigns?id=eq.')) {
      if ((init.method || 'GET') === 'GET') return { ok: true, json: async () => [campaign], text: async () => '' };
      calls.patches.push(JSON.parse(init.body)); return { ok: true, json: async () => [{}], text: async () => '' };
    }
    if (u.includes('/rpc/crm_audience')) {
      calls.rpc = (calls.rpc || 0) + 1;
      return { ok: true, json: async () => Array.from({ length: recipients }, (_, i) => ({ line_user_id: `U${i}` })), text: async () => '' };
    }
    if (u.includes('/rest/v1/crm_contacts')) {
      return { ok: true, json: async () => Array.from({ length: recipients }, (_, i) => ({ line_user_id: `U${i}`, tags: [], consent: true, blocked: false })), text: async () => '' };
    }
    if (u.includes('/rest/v1/crm_sends')) { calls.sends++; return { ok: true, json: async () => [], text: async () => '' }; }
    if (u.includes('api.line.me')) {
      calls.line++;
      try { calls.lastLineBody = JSON.parse(init.body); } catch {}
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

test('dry run → ไม่เรียก LINE เลย', async () => {
  const calls = mockFetch();
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 7, dry_run: true } }, res);
  assert.equal(res._o.code, 200);
  assert.equal(res._o.body.would_send, 2);
  assert.equal(calls.line, 0);
});

test('ไม่มี confirm=SEND → ไม่ส่ง', async () => {
  const calls = mockFetch();
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 7, confirm: 'no' } }, res);
  assert.equal(res._o.code, 400);
  assert.equal(calls.line, 0);
});

test('confirm=SEND → ส่งครบ + บันทึกผล + อัปเดตสถานะ', async () => {
  const calls = mockFetch({ recipients: 3 });
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 7, confirm: 'SEND' } }, res);
  assert.equal(res._o.code, 200);
  assert.equal(res._o.body.sent, 3);
  assert.equal(calls.line, 3);
  assert.equal(calls.sends, 3);
  assert.ok(calls.patches.some((p) => p.status === 'sending'));
  assert.ok(calls.patches.some((p) => p.status === 'sent' && p.result?.sent === 3));
});

test('LINE ปฏิเสธบางราย → นับ failed และไม่โกหกว่าสำเร็จ', async () => {
  const calls = mockFetch({ recipients: 3, lineFail: 1 });
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 7, confirm: 'SEND' } }, res);
  assert.equal(res._o.body.sent, 2);
  assert.equal(res._o.body.failed, 1);
  assert.ok(res._o.body.errors.length >= 1);
});

test('แคมเปญที่ส่งแล้ว → 409 (กันยิงซ้ำ)', async () => {
  mockFetch({ campaign: { id: 7, body: 'x', segment: {}, status: 'sent' } });
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 7, confirm: 'SEND' } }, res);
  assert.equal(res._o.code, 409);
});

test('ไม่ตั้ง LINE token → 503 ไม่ส่ง', async () => {
  const calls = mockFetch();
  const saved = process.env.LINE_CHANNEL_ACCESS_TOKEN; delete process.env.LINE_CHANNEL_ACCESS_TOKEN;
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 7, confirm: 'SEND' } }, res);
  assert.equal(res._o.code, 503);
  assert.equal(calls.line, 0);
  process.env.LINE_CHANNEL_ACCESS_TOKEN = saved;
});

test('แคมเปญแบบ flex → ส่ง type=flex พร้อม altText', async () => {
  const flex = { altText: 'โปรพิเศษ', contents: { type: 'bubble', body: { type: 'box', layout: 'vertical' } } };
  const calls = mockFetch({ recipients: 1, campaign: { id: 9, title: 'Flex camp', body: 'x', segment: {}, status: 'draft', flex } });
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 9, confirm: 'SEND' } }, res);
  assert.equal(res._o.code, 200);
  const line = calls.lastLineBody;
  assert.equal(line.messages[0].type, 'flex');
  assert.equal(line.messages[0].altText, 'โปรพิเศษ');
  assert.equal(line.messages[0].contents.type, 'bubble');
});

test('แคมเปญธรรมดา → ยังส่ง type=text', async () => {
  const calls = mockFetch({ recipients: 1, campaign: { id: 8, title: 'text camp', body: 'สวัสดี', segment: {}, status: 'draft' } });
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 8, confirm: 'SEND' } }, res);
  const line = calls.lastLineBody;
  assert.equal(line.messages[0].type, 'text');
  assert.equal(line.messages[0].text, 'สวัสดี');
});

test('กลุ่มจาก dropdown (preset) → ใช้ crm_audience RPC', async () => {
  const calls = mockFetch({ recipients: 2, campaign: { id: 11, title: 'p', body: 'x', segment: { preset: 'inactive_3_6', oa: 'lvup345' }, status: 'draft' } });
  const res = res0();
  await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { campaign_id: 11, dry_run: true } }, res);
  assert.equal(res._o.code, 200);
  assert.equal(res._o.body.would_send, 2);
  assert.equal(calls.rpc, 1);
});
