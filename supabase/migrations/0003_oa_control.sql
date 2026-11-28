-- OA Control Plane: จัดการ OA จากหน้า Dash ได้เอง (ไม่ต้องแก้ env)
create extension if not exists "pgcrypto";

-- ข้อมูล OA ที่เปิดเผยได้ (หน้าเว็บอ่านได้)
create table if not exists public.crm_oas (
  id              bigserial primary key,
  slug            text not null unique,                  -- ใช้ใน URL: /webhook/<slug>
  name            text not null,                          -- ชื่อที่แสดง
  brand           text,
  legacy_webhook  text,                                   -- ระบบแชทเดิมของ OA นี้ (ถ้าไม่ตั้งใช้ของกลาง)
  status          text not null default 'active' check (status in ('active','paused','disabled')),
  notes           text,
  last_event_at   timestamptz,
  last_error      text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- ความลับ: เก็บแบบเข้ารหัส (AES-256-GCM) — หน้าเว็บอ่านไม่ได้ เขียนได้ผ่าน API เท่านั้น
create table if not exists public.crm_oa_secrets (
  oa_id            bigint primary key references public.crm_oas(id) on delete cascade,
  secret_enc       text,                                  -- channel secret (เข้ารหัส)
  token_enc        text,                                  -- channel access token (เข้ารหัส)
  secret_tail      text,                                  -- 4 ตัวท้ายไว้ยืนยันว่าใส่ถูกตัว
  token_tail       text,
  updated_at       timestamptz not null default now()
);

-- ตั้งค่ากลาง (เช่น legacy default webhook)
create table if not exists public.crm_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- เวลาติดต่อล่าสุด (ใช้์ค่าวัด "ยังไม่ทัก")
alter table public.crm_contacts add column if not exists last_inbound_at  timestamptz;
alter table public.crm_contacts add column if not exists last_outbound_at timestamptz;

alter table public.crm_oas        enable row level security;
alter table public.crm_oa_secrets enable row level security;
alter table public.crm_settings   enable row level security;

drop policy if exists crm_oas_owner_all on public.crm_oas;
create policy crm_oas_owner_all on public.crm_oas for all to authenticated using (true) with check (true);

drop policy if exists crm_settings_owner_all on public.crm_settings;
create policy crm_settings_owner_all on public.crm_settings for all to authenticated using (true) with check (true);

-- secrets: ห้ามอ่านจากฝั่งเว็บเลย (แม้ล็อกอิน) — เขียนผ่าน service role ใน API เท่านั้น
drop policy if exists crm_oa_secrets_no_read on public.crm_oa_secrets;
create policy crm_oa_secrets_no_read on public.crm_oa_secrets for select to authenticated using (false);

revoke all on public.crm_oas, public.crm_oa_secrets, public.crm_settings from anon;

-- สถิติสำหรับหน้า Dash (คำนวณในฐานข้อมูล ไม่ดึงข้อมูลทั้งตาราง)
create or replace function public.crm_stats()
returns jsonb language sql stable security definer set search_path = public as $$
  with c as (
    select id, created_at,
           coalesce(greatest(last_inbound_at, last_outbound_at), created_at) as last_touch
    from public.crm_contacts
  )
  select jsonb_build_object(
    'total',      (select count(*) from c),
    'new_today',  (select count(*) from c where created_at >= date_trunc('day', now())),
    'stale_3_6',  (select count(*) from c where last_touch < now() - interval '3 days'  and last_touch >= now() - interval '7 days'),
    'stale_7',    (select count(*) from c where last_touch <  now() - interval '7 days'),
    'trend', coalesce((
      select jsonb_agg(jsonb_build_object('d', d, 'n', n) order by d)
      from (
        select date_trunc('day', created_at)::date as d, count(*) as n
        from c where created_at >= now() - interval '7 days'
        group by 1
      ) t
    ), '[]'::jsonb)
  );
$$;
grant execute on function public.crm_stats() to authenticated;
revoke execute on function public.crm_stats() from anon;
