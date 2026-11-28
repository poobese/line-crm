import test from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES, buildFlex, validateFlex } from '../lib/flex.mjs';

const fields = {
  title: 'โปรพิเศษ', subtitle: 'ฝากวันนี้รับโบนัส', imageUrl: 'https://x.test/a.png',
  buttonLabel: 'รับโปร', buttonUrl: 'https://x.test/promo',
  b1Label: 'เมนู1', b1Url: 'https://x.test/1', b2Label: 'เมนู2', b2Url: 'https://x.test/2', b3Label: 'เมนู3', b3Url: 'https://x.test/3',
  row1Label: 'ยอดคงเหลือ', row1Value: '1,250 บาท', row2Label: 'รอบบิล', row2Value: '28 พ.ย.',
};

test('มีเทมเพลตครบ 5 แบบ', () => {
  assert.deepEqual(Object.keys(TEMPLATES).sort(), ['balance', 'menu', 'notify', 'promo', 'welcome']);
});

for (const key of Object.keys(TEMPLATES)) {
  test(`เทมเพลต ${key} → flex ใช้ได้`, () => {
    const fx = buildFlex(key, fields);
    assert.equal(fx.contents.type, 'bubble');
    assert.ok(fx.altText.length > 0);
    assert.deepEqual(validateFlex(fx), []);
  });
}

test('promo มี hero image เมื่อใส่มา', () => {
  const fx = buildFlex('promo', fields);
  assert.equal(fx.contents.hero.url, 'https://x.test/a.png');
});

test('promo ไม่มีรูป → ไม่มี hero (ไม่พัง)', () => {
  const fx = buildFlex('promo', { title: 'x' });
  assert.equal(fx.contents.hero, undefined);
  assert.deepEqual(validateFlex(fx), []);
});

test('menu มี 3 ปุ่ม', () => {
  const fx = buildFlex('menu', fields);
  const buttons = fx.contents.footer.contents.filter((c) => c.type === 'button');
  assert.equal(buttons.length, 3);
});

test('balance แสดง 2 แถวข้อมูล', () => {
  const fx = buildFlex('balance', fields);
  const rows = fx.contents.body.contents.filter((c) => c.type === 'box');
  assert.equal(rows.length, 2);
});

test('URL ผิด → validator จับได้', () => {
  const fx = buildFlex('notify', { title: 'x', buttonLabel: 'กด', buttonUrl: 'javascript:alert(1)' });
  const p = validateFlex(fx);
  assert.ok(p.some((x) => x.includes('URL ไม่ถูกต้อง')));
});

test('ป้ายปุ่มเกิน 20 ตัว → validator จับได้', () => {
  const fx = buildFlex('notify', { title: 'x', buttonLabel: 'กดตรงนี้เพื่อรับโปรโมชั่นพิเศษสุดคุ้ม', buttonUrl: 'https://x.test' });
  assert.ok(validateFlex(fx).some((x) => x.includes('เกิน 20')));
});

test('เทมเพลตที่ไม่รู้จัก → โยน error', () => {
  assert.throws(() => buildFlex('nope', {}));
});

test('altText ยาวเกิน 400 → validator จับได้', () => {
  const fx = buildFlex('notify', { title: 'x' });
  fx.altText = 'a'.repeat(401);
  assert.ok(validateFlex(fx).some((x) => x.includes('altText')));
});
