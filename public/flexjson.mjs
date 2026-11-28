// lib/flexjson.mjs — นำเข้า Flex จากไฟล์ JSON แล้วใช้เป็นเทมเพลต
// รองรับ 3 รูปแบบ: {type:'flex',altText,contents} · {type:'bubble',...} · {contents:{...}, altText?}

export function parseFlexJson(input) {
  let obj = input;
  if (typeof input === 'string') {
    try { obj = JSON.parse(input); }
    catch (e) { return { ok: false, error: 'JSON ไม่ถูกต้อง: ' + e.message.slice(0, 80) }; }
  }
  if (!obj || typeof obj !== 'object') return { ok: false, error: 'ไฟล์ว่างหรือไม่ใช่ JSON object' };

  // กรณีเป็น message เต็มจาก LINE (มี messages:[])
  if (Array.isArray(obj.messages) && obj.messages.length) obj = obj.messages[0];

  const altText = String(obj.altText || obj.alt_text || '').trim();
  let contents = obj.contents ?? (obj.type === 'bubble' ? obj : null);
  if (!contents) return { ok: false, error: "ไม่พบ 'contents' หรือ bubble ในไฟล์" };
  if (contents.type && !['bubble', 'carousel'].includes(contents.type)) {
    return { ok: false, error: "รองรับเฉพาะ bubble/carousel (พบ '" + contents.type + "')" };
  }
  if (!contents.type) contents = { type: 'bubble', ...contents };

  const problems = validateFlexContents(contents);
  // ไม่มี altText → สร้างจากข้อความในการ์ดให้อัตโนมัติ (ไม่บล็อกการนำเข้า)
  const finalAlt = (altText || guessAlt(contents)).slice(0, 400);

  return {
    ok: problems.length === 0,
    error: problems.join(' · ') || null,
    problems,
    altText: finalAlt,
    autoAlt: !altText,
    contents,
  };
}

/** เดาข้อความสำรองจากข้อความแรกในการ์ด */
export function guessAlt(contents) {
  const found = [];
  const walk = (o) => {
    if (!o || typeof o !== 'object' || found.length >= 3) return;
    if (o.type === 'text' && o.text) found.push(String(o.text));
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v);
  };
  walk(contents);
  return (found.join(' · ') || 'ข้อความจากร้าน').slice(0, 400);
}

/** ตรวจลิมิตที่ LINE บังคับ + กันลิงก์อันตราย */
export function validateFlexContents(contents) {
  const problems = [];
  if (!contents) { problems.push('ไม่พบ contents'); return problems; }
  if (contents.type === 'carousel') {
    const bs = contents.contents || [];
    if (!bs.length) problems.push('carousel ไม่มี bubble ข้างใน');
    if (bs.length > 12) problems.push('carousel เกิน 12 การ์ด');
    for (const b of bs) problems.push(...validateFlexContents(b));
    return problems;
  }
  if (contents.type !== 'bubble') { problems.push('contents ต้องเป็น bubble หรือ carousel'); return problems; }
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if (o.type === 'button') {
      const a = o.action || {};
      if (a.type === 'uri') {
        if (!/^https?:\/\//i.test(a.uri || '') && !/^(tel:|line:)/i.test(a.uri || '')) {
          problems.push('ปุ่ม "' + (a.label || '') + '" ลิงก์ไม่ปลอดภัย');
        }
        if (String(a.label || '').length > 20) problems.push('ป้ายปุ่ม "' + a.label + '" เกิน 20 ตัวอักษร');
      }
    }
    if (o.type === 'image' && o.url && !/^https:\/\//i.test(o.url)) problems.push('รูปต้องเป็น https');
    if (o.type === 'text' && String(o.text || '').length > 2000) problems.push('ข้อความยาวเกิน 2000 ตัวอักษร');
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v);
  };
  walk(contents);
  return problems;
}

/** ชื่อเทมเพลตเริ่มต้นจาก altText */
export function suggestName(altText) {
  return String(altText || 'เทมเพลต Flex').slice(0, 60);
}
