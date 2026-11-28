// lib/flex.mjs — เทมเพลต Flex Message สำเร็จรูป (ไม่ใช่ drag & drop)
// ทุกเทมเพลตคืน { altText, contents } พร้อมส่ง LINE push

const txt = (text, opts = {}) => ({ type: 'text', text: String(text ?? ''), ...opts });
const btn = (label, uri, style = 'primary') => ({
  type: 'button', style,
  color: style === 'primary' ? '#E8B23A' : undefined,
  action: { type: 'uri', label: String(label), uri },   // ไม่ตัดเอง — ให้ validator เตือน
});

export const TEMPLATES = {
  promo: { name: 'โปรโมชั่น (มีรูป)', fields: ['title', 'subtitle', 'imageUrl', 'buttonLabel', 'buttonUrl'] },
  notify: { name: 'แจ้งเตือน/ประกาศ', fields: ['title', 'subtitle', 'buttonLabel', 'buttonUrl'] },
  welcome: { name: 'ต้อนรับสมาชิกใหม่', fields: ['title', 'subtitle', 'buttonLabel', 'buttonUrl'] },
  menu: { name: 'เมนู/ทางลัด 3 ปุ่ม', fields: ['title', 'b1Label', 'b1Url', 'b2Label', 'b2Url', 'b3Label', 'b3Url'] },
  balance: { name: 'แจ้งยอด/บิล', fields: ['title', 'row1Label', 'row1Value', 'row2Label', 'row2Value', 'buttonLabel', 'buttonUrl'] },
};

const row = (label, value) => ({
  type: 'box', layout: 'baseline', spacing: 'sm',
  contents: [
    txt(label, { color: '#8c8c8c', size: 'sm', flex: 3 }),
    txt(value, { color: '#2b2b2b', size: 'sm', flex: 5, wrap: true, align: 'end' }),
  ],
});

export function buildFlex(template, f = {}) {
  const t = TEMPLATES[template];
  if (!t) throw new Error('ไม่รู้จักเทมเพลต: ' + template);
  const altText = String(f.altText || f.title || 'ข้อความจากร้าน').slice(0, 400);
  const body = [];
  body.push(txt(f.title || t.name, { weight: 'bold', size: 'lg', wrap: true, color: '#111111' }));
  if (f.subtitle) body.push(txt(f.subtitle, { size: 'sm', color: '#6b6b6b', wrap: true, margin: 'sm' }));

  let footer = [];
  if (template === 'menu') {
    footer = [
      btn(f.b1Label || 'เมนู 1', f.b1Url || 'https://example.com'),
      btn(f.b2Label || 'เมนู 2', f.b2Url || 'https://example.com', 'secondary'),
      btn(f.b3Label || 'เมนู 3', f.b3Url || 'https://example.com', 'link'),
    ];
  } else if (template === 'balance') {
    body.push({ type: 'separator', margin: 'md' });
    body.push(row(f.row1Label || 'ยอดคงเหลือ', f.row1Value || '-'));
    body.push(row(f.row2Label || 'รอบบิล', f.row2Value || '-'));
    footer = [btn(f.buttonLabel || 'ดูรายละเอียด', f.buttonUrl || 'https://example.com')];
  } else {
    footer = [btn(f.buttonLabel || 'ดูรายละเอียด', f.buttonUrl || 'https://example.com')];
  }

  const bubble = { type: 'bubble' };
  if (template === 'promo' && f.imageUrl) {
    bubble.hero = { type: 'image', url: f.imageUrl, size: 'full', aspectRatio: '20:13', aspectMode: 'cover' };
  }
  bubble.body = { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '16px', contents: body };
  if (footer.length) bubble.footer = { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '12px', contents: footer };

  return { altText, contents: bubble };
}

/** ตรวจก่อนส่ง — คืนรายการปัญหา (ว่าง = ใช้ได้) */
export function validateFlex({ altText, contents } = {}) {
  const problems = [];
  if (!altText) problems.push('ขาด altText');
  if (String(altText || '').length > 400) problems.push('altText ยาวเกิน 400');
  if (!contents || contents.type !== 'bubble') problems.push('contents ต้องเป็น bubble');
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if (o.type === 'button') {
      const a = o.action || {};
      if (a.type === 'uri') {
        if (!/^https?:\/\//.test(a.uri || '')) problems.push('ปุ่ม "' + (a.label || '') + '" URL ไม่ถูกต้อง');
        if (String(a.label || '').length > 20) problems.push('ป้ายปุ่ม "' + a.label + '" เกิน 20 ตัวอักษร');
      }
    }
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v);
  };
  walk(contents);
  return problems;
}
