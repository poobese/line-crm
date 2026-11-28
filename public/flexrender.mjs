// flexrender.mjs — พรีวิว Flex Message ให้ใกล้ของจริง (bubble / carousel / box / text / image / button)
// ใช้ในเบราว์เซอร์เท่านั้น (คืน HTML string)

const SIZE = { xxs: 8, xs: 10, sm: 12, md: 14, lg: 16, xl: 18, xxl: 20, '3xl': 24, '4xl': 28, '5xl': 32, '6xl': 40 };
const WEIGHT = { bold: 700, semibold: 600, regular: 400 };
const SPACE = { none: 0, xs: 2, sm: 4, md: 8, lg: 12, xl: 16, xxl: 20 };
const ALIGN = { start: 'flex-start', center: 'center', end: 'flex-end' };
const JUSTIFY = { 'flex-start': 'flex-start', center: 'center', 'flex-end': 'flex-end', 'space-between': 'space-between', 'space-around': 'space-around', 'space-evenly': 'space-evenly' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const px = (v, d = 0) => (typeof v === 'number' ? v : typeof v === 'string' && v.endsWith('px') ? parseFloat(v) : d);
const sp = (v) => (typeof v === 'string' ? (SPACE[v] ?? 0) : v == null ? 0 : Number(v));
const col = (c, d) => (c ? String(c) : d);

function textEl(e) {
  const size = SIZE[e.size] ?? 14;
  const weight = WEIGHT[e.weight] ?? 400;
  const margin = sp(e.margin);
  const align = e.align === 'center' ? 'center' : e.align === 'end' ? 'right' : 'left';
  const deco = e.decoration === 'underline' ? 'underline' : e.decoration === 'line-through' ? 'line-through' : 'none';
  const flex = e.flex != null ? `flex:${e.flex};min-width:0;` : 'flex:1 1 auto;min-width:0;';
  return `<div style="${flex}font-size:${size}px;font-weight:${weight};color:${col(e.color, '#111')};` +
    `text-align:${align};text-decoration:${deco};margin-top:${margin}px;` +
    `${e.wrap === false ? 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;' : 'white-space:pre-wrap;word-break:break-word;'}` +
    `${e.maxLines ? `display:-webkit-box;-webkit-line-clamp:${e.maxLines};-webkit-box-orient:vertical;overflow:hidden;` : ''}` +
    `line-height:1.45">${esc(e.text)}</div>`;
}

function imageEl(e) {
  const ar = String(e.aspectRatio || '1:1').split(':').map(Number);
  const ratio = ar.length === 2 && ar[1] ? ar[0] / ar[1] : 1;
  const w = 300;
  const h = Math.round(w / ratio);
  const radius = e.cornerRadius && e.cornerRadius !== 'none' ? `${px(e.cornerRadius, 8)}px` : '0';
  return `<img src="${esc(e.url)}" alt="" loading="lazy" style="display:block;width:100%;height:${h}px;object-fit:cover;border-radius:${radius}" onerror="this.style.display='none'"/>`;
}

function buttonEl(e) {
  const a = e.action || {};
  const label = esc(a.label || 'ปุ่ม');
  const margin = sp(e.margin);
  const h = e.height === 'sm' ? 32 : e.height === 'md' ? 40 : 48;
  if (e.style === 'link') {
    return `<div style="margin-top:${margin}px;text-align:center;font-size:14px;font-weight:700;color:${col(e.color, '#1d6fd8')};cursor:pointer">${label}</div>`;
  }
  const bg = e.style === 'primary' ? col(e.color, '#06C755') : '#ffffff';
  const fg = e.style === 'primary' ? '#ffffff' : col(e.color, '#333333');
  const border = e.style === 'secondary' ? `1px solid ${col(e.color, '#cccccc')}` : '0';
  return `<div style="margin-top:${margin}px;height:${h}px;display:flex;align-items:center;justify-content:center;` +
    `border-radius:8px;background:${bg};color:${fg};border:${border};font-size:14px;font-weight:700;cursor:pointer">${label}</div>`;
}

function boxEl(e) {
  const vertical = (e.layout || 'vertical') === 'vertical';
  const gap = sp(e.spacing);
  const pad = e.paddingAll ? px(e.paddingAll, 0) : 0;
  const padT = e.paddingTop ? px(e.paddingTop) : pad, padB = e.paddingBottom ? px(e.paddingBottom) : pad;
  const padL = e.paddingStart ? px(e.paddingStart) : pad, padR = e.paddingEnd ? px(e.paddingEnd) : pad;
  const bg = e.backgroundColor ? `background:${e.backgroundColor};` : '';
  const justify = JUSTIFY[e.justifyContent] || 'flex-start';
  const align = ALIGN[e.alignItems] || 'stretch';
  const kids = (e.contents || []).map((c, i) => {
    const first = i === 0 ? 'margin-top:0;' : '';
    return `<div style="${first}${vertical ? '' : 'min-width:0;'}">${renderEl(c)}</div>`;
  }).join('');
  const radius = e.cornerRadius ? `border-radius:${px(e.cornerRadius, 0)}px;` : '';
  return `<div style="display:flex;flex-direction:${vertical ? 'column' : 'row'};gap:${gap}px;` +
    `justify-content:${justify};align-items:${align};${bg}${radius}` +
    `padding:${padT}px ${padR}px ${padB}px ${padL}px;${e.flex != null ? `flex:${e.flex};` : ''}">${kids}</div>`;
}

function renderEl(e) {
  if (!e || !e.type) return '';
  switch (e.type) {
    case 'text': return textEl(e);
    case 'image': return imageEl(e);
    case 'button': return buttonEl(e);
    case 'box': return boxEl(e);
    case 'separator': return `<div style="margin:${sp(e.margin)}px 0;border-top:1px solid ${col(e.color, '#e5e5e5')}"></div>`;
    case 'spacer': return `<div style="height:${sp(e.size) || 8}px"></div>`;
    case 'filler': return '<div style="flex:1"></div>';
    case 'icon': return `<img src="${esc(e.url)}" alt="" style="width:${px(e.size, 20)}px;height:${px(e.size, 20)}px;object-fit:contain"/>`;
    default: return '';
  }
}

export function renderBubble(bubble, { width = 300 } = {}) {
  if (!bubble || bubble.type !== 'bubble') return '';
  const parts = [];
  if (bubble.hero) parts.push(`<div style="overflow:hidden">${renderEl(bubble.hero)}</div>`);
  if (bubble.header) parts.push(boxEl(bubble.header));
  if (bubble.body) parts.push(boxEl(bubble.body));
  if (bubble.footer) parts.push(boxEl(bubble.footer));
  const style = bubble.styles || {};
  const bg = style.body?.backgroundColor || bubble.body?.backgroundColor || '#ffffff';
  return `<div style="width:${width}px;max-width:100%;background:${bg};border-radius:14px;overflow:hidden;` +
    `box-shadow:0 8px 24px rgba(0,0,0,.45);font-family:'Noto Sans Thai','Sarabun',Tahoma,Arial,sans-serif">` +
    parts.join('') + '</div>';
}

export function renderFlex(contents, opts = {}) {
  if (!contents) return '';
  if (contents.type === 'carousel') {
    const bubbles = (contents.contents || []).map((b) => `<div style="flex:0 0 auto">${renderBubble(b, opts)}</div>`).join('');
    return `<div style="display:flex;gap:10px;overflow-x:auto;padding-bottom:6px">${bubbles}</div>`;
  }
  return renderBubble(contents, opts);
}
