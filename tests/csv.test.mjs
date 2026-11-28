import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, rowsToContacts, selectAudience } from '../lib/csv.mjs';

test('CSV พื้นฐาน + BOM + ชื่อคอลัมน์ไทย', () => {
  const csv = '\uFEFFชื่อ,เบอร์โทร,แบรนด์,ป้าย,ยินยอม\nสมชาย,081-234-5678,LAVA345,VIP;A,ใช่\n';
  const rows = parseCsv(csv);
  assert.equal(rows.length, 2);
  const { contacts, missing } = rowsToContacts(rows);
  assert.deepEqual(missing, []);
  assert.equal(contacts.length, 1);
  assert.equal(contacts[0].phone, '0812345678');
  assert.equal(contacts[0].brand, 'LAVA345');
  assert.deepEqual(contacts[0].tags, ['VIP', 'A']);
  assert.equal(contacts[0].consent, true);
});

test('ช่องมี comma ในเครื่องหมายคำพูด', () => {
  const csv = 'name,phone\n"สมชาย, ใจดี",0899999999\n';
  const { contacts } = rowsToContacts(parseCsv(csv));
  assert.equal(contacts[0].display_name, 'สมชาย, ใจดี');
});

test('ไม่มี LINE ID และไม่มีเบอร์ → แจ้ง missing', () => {
  const csv = 'name,note\nA,x\n';
  const { missing } = rowsToContacts(parseCsv(csv));
  assert.equal(missing.length, 1);
});

test('แถวซ้ำในไฟล์ → เหลือ 1', () => {
  const csv = 'line_user_id\nUabc\nUabc\nUdef\n';
  const { contacts } = rowsToContacts(parseCsv(csv));
  assert.equal(contacts.length, 2);
});

test('แถวว่าง/ไม่มีข้อมูล → ข้าม', () => {
  const csv = 'line_user_id,phone\n,\nU1,\n';
  const { contacts } = rowsToContacts(parseCsv(csv));
  assert.equal(contacts.length, 1);
});

test('TSV ตรวจ delimiter เอง', () => {
  const rows = parseCsv('line_user_id\tbrand\nU1\tL1\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[1][1], 'L1');
});

test('เลือกกลุ่ม: brand + tag + consent', () => {
  const list = [
    { line_user_id: 'U1', brand: 'L1', tags: ['VIP'], consent: true,  blocked: false },
    { line_user_id: 'U2', brand: 'L1', tags: ['VIP'], consent: false, blocked: false },
    { line_user_id: 'U3', brand: 'L2', tags: ['VIP'], consent: true,  blocked: false },
    { line_user_id: 'U4', brand: 'L1', tags: [],      consent: true,  blocked: false },
    { line_user_id: null, brand: 'L1', tags: ['VIP'], consent: true,  blocked: false },
    { line_user_id: 'U5', brand: 'L1', tags: ['VIP'], consent: true,  blocked: true  },
  ];
  const got = selectAudience(list, { brand: 'L1', tags: ['vip'], consent_only: true }).map((c) => c.line_user_id);
  assert.deepEqual(got, ['U1']);
});

test('เลือกกลุ่ม: ไม่มีเงื่อนไข → ทุกคนที่ push ได้และไม่บล็อก', () => {
  const list = [
    { line_user_id: 'U1', blocked: false }, { line_user_id: 'U2', blocked: true }, { line_user_id: null, blocked: false },
  ];
  assert.deepEqual(selectAudience(list, {}).map((c) => c.line_user_id), ['U1']);
});
