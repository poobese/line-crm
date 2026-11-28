import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFlexJson, guessAlt, suggestName } from '../lib/flexjson.mjs';

const bubble = {
  type: 'bubble',
  body: { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: 'โปรพิเศษ' }] },
  footer: { type: 'box', layout: 'vertical', contents: [
    { type: 'button', action: { type: 'uri', label: 'รับโปร', uri: 'https://x.test/p' } } ] },
};

test('รับรูปแบบ {type:flex, altText, contents}', () => {
  const r = parseFlexJson({ type: 'flex', altText: 'โปร', contents: bubble });
  assert.equal(r.ok, true); assert.equal(r.altText, 'โปร'); assert.equal(r.contents.type, 'bubble');
});

test('รับ bubble ตรง ๆ (ไม่มี altText) → เดาให้', () => {
  const r = parseFlexJson(bubble);
  assert.equal(r.ok, true);
  assert.ok(r.altText.includes('โปรพิเศษ'));
});

test('รับ string JSON', () => {
  const r = parseFlexJson(JSON.stringify({ altText: 'x', contents: bubble }));
  assert.equal(r.ok, true); assert.equal(r.altText, 'x');
});

test('รับ message เต็มแบบ LINE ({messages:[...]})', () => {
  const r = parseFlexJson({ messages: [{ type: 'flex', altText: 'y', contents: bubble }] });
  assert.equal(r.ok, true); assert.equal(r.altText, 'y');
});

test('JSON พัง → error ชัดเจน', () => {
  const r = parseFlexJson('{bad json');
  assert.equal(r.ok, false); assert.ok(r.error.includes('JSON ไม่ถูกต้อง'));
});

test('ไม่มี contents → error', () => {
  const r = parseFlexJson({ altText: 'x' });
  assert.equal(r.ok, false);
});

test('ลิงก์ปุ่ม javascript: → ปฏิเสธ', () => {
  const bad = JSON.parse(JSON.stringify(bubble));
  bad.footer.contents[0].action.uri = 'javascript:alert(1)';
  const r = parseFlexJson({ altText: 'x', contents: bad });
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => p.includes('ไม่ปลอดภัย')));
});

test('รูปไม่ใช่ https → ปฏิเสธ', () => {
  const bad = JSON.parse(JSON.stringify(bubble));
  bad.hero = { type: 'image', url: 'http://x.test/a.png' };
  const r = parseFlexJson({ altText: 'x', contents: bad });
  assert.equal(r.ok, false);
});

test('ป้ายปุ่มเกิน 20 ตัว → ปฏิเสธ', () => {
  const bad = JSON.parse(JSON.stringify(bubble));
  bad.footer.contents[0].action.label = 'กดตรงนี้เพื่อรับโปรโมชั่นพิเศษ';
  const r = parseFlexJson({ altText: 'x', contents: bad });
  assert.equal(r.ok, false);
});

test('carousel ไม่รองรับ → แจ้งเหตุผล', () => {
  const r = parseFlexJson({ altText: 'x', contents: { type: 'carousel', contents: [] } });
  assert.equal(r.ok, false);
  assert.ok(r.error.includes('bubble'));
});

test('suggestName ตัดที่ 60 ตัว', () => {
  assert.equal(suggestName('a'.repeat(80)).length, 60);
});

test('guessAlt ใช้ข้อความ 3 อันแรก', () => {
  assert.equal(guessAlt(bubble), 'โปรพิเศษ');
});
