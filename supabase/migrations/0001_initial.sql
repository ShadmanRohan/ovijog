create extension if not exists pgcrypto;

create table if not exists complaints (
  id uuid primary key default gen_random_uuid(),
  tracking_id text unique,
  name text not null,
  mobile text not null,
  upazila text not null,
  union_name text not null,
  village text not null,
  category text not null
    check (category in ('road','water','electricity','agriculture','education','health','security','other')),
  description text,
  photo_url text,
  gps_lat float,
  gps_lng float,
  status text not null default 'new'
    check (status in ('new','under_review','action_taken','resolved')),
  admin_response text,
  internal_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists admins (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  mobile text unique not null,
  email text unique,
  role text not null default 'staff'
    check (role in ('staff','representative','superadmin')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create sequence if not exists complaint_seq start 1000;

create or replace function generate_tracking_id()
returns text
language plpgsql
as $$
begin
  return 'DJP-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('complaint_seq')::text, 5, '0');
end;
$$;

create or replace function set_tracking_id_if_null()
returns trigger
language plpgsql
as $$
begin
  if new.tracking_id is null then
    new.tracking_id := generate_tracking_id();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_set_tracking_id on complaints;
create trigger trg_set_tracking_id
before insert on complaints
for each row
execute function set_tracking_id_if_null();

create or replace function update_updated_at_column()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_update_complaints_updated_at on complaints;
create trigger trg_update_complaints_updated_at
before update on complaints
for each row
execute function update_updated_at_column();

create index if not exists idx_complaints_mobile on complaints(mobile);
create index if not exists idx_complaints_status on complaints(status);
create index if not exists idx_complaints_upazila on complaints(upazila);
create index if not exists idx_complaints_category on complaints(category);
create index if not exists idx_complaints_created_at on complaints(created_at desc);
create index if not exists idx_complaints_tracking_id on complaints(tracking_id);

alter table complaints enable row level security;
alter table admins enable row level security;

drop policy if exists "anyone can submit complaint" on complaints;
create policy "anyone can submit complaint" on complaints
  for insert with check (true);

drop policy if exists "citizens view own complaints" on complaints;
create policy "citizens view own complaints" on complaints
  for select using (true);

drop policy if exists "admins can update complaints" on complaints;
create policy "admins can update complaints" on complaints
  for update using (auth.role() = 'authenticated');

drop policy if exists "admins can view all complaints" on complaints;
create policy "admins can view all complaints" on complaints
  for select using (auth.role() = 'authenticated');

drop policy if exists "admins can view admin records" on admins;
create policy "admins can view admin records" on admins
  for select using (auth.role() = 'authenticated');

comment on table admins is 'Seed auth user manually in Supabase dashboard, then map profile here.';
