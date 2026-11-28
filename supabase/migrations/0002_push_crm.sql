-- LINE CRM v2 — เน้นเก็บลูกค้า + ยิง push (ไม่มี inbox/บอท)
create extension if not exists "pgcrypto";

create table if not exists public.crm_contacts (
  id             bigserial primary key,
  line_user_id   text unique,                 -- Uxxxx (ถ้ามี)
  phone          text,                        -- ถ้ามี (unique แบบ partial)
  display_name   text,
  nickname       text,
  brand          text,                        -- LAVA345 / อื่น ๆ
  source         text default 'import',       -- import / line / manual
  tags           text[] not null default '{}',
  consent        boolean not null default false,
  blocked        boolean not null default false,  -- เลิกติดตาม/บล็อก
  note           text,
  extra          jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index if not exists crm_contacts_phone_uniq on public.crm_contacts (phone) where phone is not null;
create index if not exists crm_contacts_tags_idx on public.crm_contacts using gin (tags);
create index if not exists crm_contacts_brand_idx on public.crm_contacts (brand);

-- ประวัติการนำเข้า
create table if not exists public.crm_imports (
  id          bigserial primary key,
  filename    text,
  total_rows  int,
  inserted    int,
  updated     int,
  skipped     int,
  errors      jsonb,
  created_at  timestamptz not null default now()
);

-- แคมเปญยิง push
create table if not exists public.crm_campaigns (
  id            bigserial primary key,
  title         text not null,
  body          text not null,
  segment       jsonb not null default '{}'::jsonb,   -- {"brand":"LAVA345","tags":["VIP"],"consent_only":true}
  status        text not null default 'draft' check (status in ('draft','sending','sent','failed','cancelled')),
  dry_run_at    timestamptz,
  preview_count int,
  approved_by   text,
  approved_at   timestamptz,
  sent_at       timestamptz,
  result        jsonb,
  created_by    text,
  created_at    timestamptz not null default now()
);

-- ผลการส่งรายคน (กันส่งซ้ำ + ตรวจผลได้)
create table if not exists public.crm_sends (
  id           bigserial primary key,
  campaign_id  bigint not null references public.crm_campaigns(id) on delete cascade,
  line_user_id text not null,
  status       text not null default 'pending' check (status in ('pending','sent','failed','skipped')),
  http_status  int,
  error        text,
  sent_at      timestamptz,
  created_at   timestamptz not null default now(),
  unique (campaign_id, line_user_id)
);

alter table public.crm_contacts  enable row level security;
alter table public.crm_imports   enable row level security;
alter table public.crm_campaigns enable row level security;
alter table public.crm_sends     enable row level security;

do $$
declare t text;
begin
  foreach t in array array['crm_contacts','crm_imports','crm_campaigns','crm_sends'] loop
    execute format('drop policy if exists %I on public.%I', t || '_owner_all', t);
    execute format('create policy %I on public.%I for all to authenticated using (true) with check (true)', t || '_owner_all', t);
  end loop;
end $$;

revoke all on public.crm_contacts, public.crm_imports, public.crm_campaigns, public.crm_sends from anon;
