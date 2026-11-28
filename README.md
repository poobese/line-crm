# LINE CRM — ฐานลูกค้า + ยิง Push

เก็บข้อมูลลูกค้า → เลือกกลุ่ม → ยิงข้อความผ่าน LINE push API
เจ้าของคนเดียว · ไม่มีบอทตอบแชท · ไม่มี auto-send

## ไฟล์
```
api/push.mjs                        ยิง push ตามแคมเปญ (ล็อกอิน + dry-run + ยืนยัน + กันส่งซ้ำ)
lib/csv.mjs                         อ่าน CSV/TSV + เลือกกลุ่มเป้าหมาย (ทดสอบได้)
public/index.html                   หน้าเว็บ 3 แท็บ: นำเข้า · รายชื่อ · ยิง Push
public/csv.mjs                      สำเนาให้เบราว์เซอร์ import
supabase/migrations/0002_push_crm.sql  ตาราง crm_contacts / crm_imports / crm_campaigns / crm_sends + RLS
tests/                              15 เคส (node --test)
```

## ต้องตั้งค่า (Vercel → Environment Variables)
| ชื่อ | ที่มา |
|---|---|
| `LINE_CHANNEL_ACCESS_TOKEN` | LINE Developers → Messaging API (ต้องมีเพื่อยิงจริง) |
| `SUPABASE_URL` | โปรเจกต์เดิม |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → API (ฝั่งเซิร์ฟเวอร์เท่านั้น) |
| `SUPABASE_ANON_KEY` | หน้าเว็บ |

## วิธีใช้
1. ล็อกอิน → แท็บ **นำเข้า** → วาง CSV/เลือกไฟล์ → นำเข้า
   คอลัมน์ที่รองรับ: `line_user_id, phone, name, brand, tags, consent`
2. แท็บ **ยิง Push** → เขียนข้อความ + เลือกแบรนด์/ป้าย → บันทึกฉบับร่าง
3. กด **ทดลองนับ** (ไม่ส่งจริง) → ตรวจจำนวน → กด **ส่งจริง** แล้วยืนยัน

## ความปลอดภัย / กันพลาด
- ทุกคำสั่งส่งต้องมี JWT ของผู้ล็อกอิน
- ต้องส่ง `confirm:"SEND"` ไม่งั้นปฏิเสธ
- แคมเปญที่ `status=sent` → 409 (กันยิงซ้ำ)
- บันทึกผลรายคนใน `crm_sends` (unique campaign+user)
- RLS เปิดทุกตาราง · anon ไม่มีสิทธิ์

## ทดสอบ
```sh
node --test tests/
```

## Cloudflare Webhook Proxy (ส่วนกลางตามแผน)
```
LINE OA (LVUP345 / LAVA345 / OA ใหม่)
        ↓  /webhook/<oa>
Cloudflare Worker  ← ตรวจลายเซ็นของ OA นั้น
        ├─ ส่งสำเนาดิบ (body+signature เดิม) → ระบบแชทเดิม (แอดมินตอบเหมือนเดิม)
        └─ เขียนลง Supabase (crm_contacts / crm_events) → ใช้ทำ CRM
```
- รัน: `cd cloudflare && npx wrangler deploy`
- ตั้งความลับ: `npx wrangler secret put OA_LVUP345_SECRET` (ทำทีละตัว)
- ตรวจสุขภาพ: `GET https://<โดเมน>/health` → คืนรายชื่อ OA ที่ตั้งค่าแล้ว
- หลักการ: **ไม่แตะระบบแชทเดิม** · ถ้า Supabase ล่ม Worker ยังตอบ 200 (LINE ไม่ retry)

## สถานะโมดูลตามแผน
| โมดูล | สถานะ |
|---|---|
| Contacts | 🟢 มีแล้ว (นำเข้า/ค้นหา/แท็ก) |
| Push API | 🟢 มีแล้ว (dry-run, ยืนยัน, กันซ้ำ, log ผล) |
| Webhook Proxy (Cloudflare) | 🟢 โค้ดพร้อม + เทสต์ 9 เคส (รอ deploy) |
| Flex Builder | 🔴 ยังไม่มี |
| Reports | 🔴 ยังไม่มี |
| OA Manager | 🟡 ต้องมี token 3 OA |
| API Monitor | 🔴 ยังไม่มี (ต้องมี proxy ทำงานก่อน) |
