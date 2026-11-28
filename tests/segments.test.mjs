import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, toRpcParams, describe as describeSeg } from '../lib/segments.mjs';

test('มีกลุ่มครบตามที่ขอ', () => {
  for (const k of ['all','consent','inactive_3_6','inactive_7_14','inactive_15','never','new_today'])
    assert.ok(PRESETS[k], 'ขาด ' + k);
});

test('ลูกค้าหาย 3–6 วัน → min/max ถูก', () => {
  const p = toRpcParams({ preset: 'inactive_3_6' });
  assert.equal(p.min_days, 3); assert.equal(p.max_days, 6);
});

test('ลูกค้าหาย 7–14 วัน → min/max ถูก', () => {
  const p = toRpcParams({ preset: 'inactive_7_14' });
  assert.equal(p.min_days, 7); assert.equal(p.max_days, 14);
});

test('15 วันขึ้นไป → มีแค่ min ไม่มี max', () => {
  const p = toRpcParams({ preset: 'inactive_15' });
  assert.equal(p.min_days, 15); assert.equal('max_days' in p, false);
});

test('เฉพาะผู้ยินยอม → consent_only', () => {
  assert.equal(toRpcParams({ preset: 'consent' }).consent_only, true);
});

test('ทั้งหมด → ไม่มีเงื่อนไขพิเศษ', () => {
  const p = toRpcParams({ preset: 'all' });
  assert.equal('consent_only' in p, false);
  assert.equal('min_days' in p, false);
});

test('ผูก OA + จำกัดจำนวน', () => {
  const p = toRpcParams({ preset: 'inactive_15', oa: 'lvup345', limit: 50 });
  assert.equal(p.oa, 'lvup345'); assert.equal(p.limit, 50);
});

test('limit เกิน 1000 → ตัดที่ 1000', () => {
  assert.equal(toRpcParams({ preset: 'all', limit: 99999 }).limit, 1000);
});

test('preset ที่ไม่รู้จัก → ใช้ all', () => {
  const p = toRpcParams({ preset: 'zzz' });
  assert.equal('min_days' in p, false);
});

test('คำอธิบายกลุ่มอ่านรู้เรื่อง', () => {
  assert.equal(describeSeg({ preset: 'inactive_7_14', oa: 'lava345' }), 'ลูกค้าหาย 7–14 วัน · OA: lava345');
});
