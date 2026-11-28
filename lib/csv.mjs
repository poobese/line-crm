// lib/csv.mjs — อ่าน CSV (รองรับ BOM, quote, comma/tab) + แปลงเป็นผู้ติดต่อ
export function parseCsv(text, delimiter = null) {
  if (!text) return [];
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const d = delimiter || (src.includes('\t') && !src.includes(',') ? '\t' : ',');
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQ) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQ = false;
      else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === d) { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

const ALIAS = {
  line_user_id: ['line_user_id', 'lineid', 'line id', 'userid', 'user_id', 'uid', 'ไลน์ไอดี'],
  phone: ['phone', 'tel', 'mobile', 'เบอร์', 'โทรศัพท์', 'เบอร์โทร'],
  display_name: ['display_name', 'name', 'ชื่อ', 'ชื่อเล่น', 'nickname'],
  brand: ['brand', 'แบรนด์', 'เว็บ'],
  tags: ['tags', 'tag', 'ป้าย', 'กลุ่ม'],
  consent: ['consent', 'ยินยอม', 'opt_in', 'optin'],
  note: ['note', 'remark', 'หมายเหตุ'],
};

function pick(headers, key) {
  const names = ALIAS[key] || [key];
  for (let i = 0; i < headers.length; i++) {
    const h = String(headers[i] || '').trim().toLowerCase();
    if (names.includes(h)) return i;
  }
  return -1;
}

const truthy = (v) => ['1', 'true', 'yes', 'y', 'ยินยอม', 'ok', 'ใช่'].includes(String(v ?? '').trim().toLowerCase());

/** คืน { contacts, mapping, missing } โดยไม่โยน error เมื่อคอลัมน์ขาด */
export function rowsToContacts(rows) {
  if (!rows.length) return { contacts: [], mapping: {}, missing: ['ไม่มีข้อมูล'] };
  const headers = rows[0].map((h) => String(h).trim());
  const idx = {};
  for (const k of Object.keys(ALIAS)) idx[k] = pick(headers, k);

  const missing = [];
  if (idx.line_user_id < 0 && idx.phone < 0) missing.push('ต้องมีคอลัมน์ LINE ID หรือ เบอร์โทร อย่างน้อย 1 อย่าง');

  const contacts = [];
  const seen = new Set();
  for (const r of rows.slice(1)) {
    const get = (k) => (idx[k] >= 0 ? String(r[idx[k]] ?? '').trim() : '');
    const uid = get('line_user_id').replace(/\s+/g, '');
    const phone = get('phone').replace(/[^0-9+]/g, '');
    if (!uid && !phone) continue;
    const key = uid || phone;
    if (seen.has(key)) continue;         // dedupe ในไฟล์เดียวกัน
    seen.add(key);
    const tags = get('tags').split(/[;,|]/).map((t) => t.trim()).filter(Boolean);
    contacts.push({
      line_user_id: uid || null,
      phone: phone || null,
      display_name: get('display_name') || null,
      brand: get('brand') || null,
      tags,
      consent: truthy(get('consent')),
      note: get('note') || null,
      source: 'import',
    });
  }
  return { contacts, mapping: idx, missing };
}

/** ตัวกรองกลุ่มเป้าหมาย (ทดสอบได้) */
export function selectAudience(contacts, segment = {}) {
  const tagFilter = (segment.tags || []).map((t) => String(t).toLowerCase());
  return (contacts || []).filter((c) => {
    if (c.blocked) return false;
    if (!c.line_user_id) return false;                        // push ต้องมี LINE ID
    if (segment.consent_only && !c.consent) return false;
    if (segment.brand && String(c.brand || '') !== String(segment.brand)) return false;
    if (tagFilter.length) {
      const have = (c.tags || []).map((t) => String(t).toLowerCase());
      if (!tagFilter.every((t) => have.includes(t))) return false;
    }
    return true;
  });
}
