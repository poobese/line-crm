// lib/segments.mjs — กลุ่มเป้าหมายสำเร็จรูป (เลือกจาก dropdown)
export const PRESETS = {
  all:         { label: 'ทั้งหมดที่ยิงได้',            desc: 'มี LINE ID และยังไม่บล็อก' },
  consent:     { label: 'เฉพาะผู้ยินยอมรับข่าว',        desc: 'กรองตามความยินยอมเท่านั้น', consent_only: true },
  inactive_3_6:  { label: 'ลูกค้าหาย 3–6 วัน',          desc: 'ไม่ได้ทัก 3 ถึง 6 วันก่อน', min_days: 3, max_days: 6 },
  inactive_7_14: { label: 'ลูกค้าหาย 7–14 วัน',         desc: 'ไม่ได้ทัก 7 ถึง 14 วันก่อน', min_days: 7, max_days: 14 },
  inactive_15:   { label: 'ลูกค้าหาย 15 วันขึ้นไป',      desc: 'เงียบนานกว่า 15 วัน', min_days: 15 },
  never:       { label: 'ยังไม่เคยทักเลย',              desc: 'ยังไม่เคยส่งข้อความถึง', never: true },
  new_today:   { label: 'ลูกค้าใหม่วันนี้',              desc: 'เก็บเข้าระบบวันนี้', new_today: true },
};

export const PRESET_KEYS = Object.keys(PRESETS);

/** แปลงตัวเลือกในหน้าเว็บ → payload ที่ส่งให้ RPC crm_audience */
export function toRpcParams({ preset, oa, tags, limit } = {}) {
  const p = PRESETS[preset] || PRESETS.all;
  const out = {};
  if (oa) out.oa = String(oa);
  if (p.consent_only) out.consent_only = true;
  if (typeof p.min_days === 'number') out.min_days = p.min_days;
  if (typeof p.max_days === 'number') out.max_days = p.max_days;
  if (p.never) out.never = true;
  if (p.new_today) out.new_today = true;
  if (Array.isArray(tags) && tags.length) out.tags = tags;
  out.limit = Math.min(Math.max(Number(limit) || 500, 1), 1000);
  return out;
}

export function describe({ preset, oa, tags } = {}) {
  const parts = [(PRESETS[preset] || PRESETS.all).label];
  if (oa) parts.push('OA: ' + oa);
  if (Array.isArray(tags) && tags.length) parts.push('ป้าย: ' + tags.join(', '));
  return parts.join(' · ');
}
