-- LAUNDRY DAY ROULETTE — COMPLETE SUPABASE DATABASE SETUP
-- This complete script creates the schema, security policies, sample machines,
-- and booking slots for the next 7 days.
-- Run it in Supabase Dashboard -> SQL Editor -> New query.
-- It is designed to be safe to re-run: existing tables/data are preserved,
-- existing policies/triggers are recreated, and duplicate machines/slots are skipped.

create extension if not exists pgcrypto;

do $$ begin
  create type public.app_role as enum ('student','staff','admin');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.machine_status as enum ('available','in_use','maintenance');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.booking_status as enum ('booked','received','washing','ready','picked_up','cancelled');
exception when duplicate_object then null; end $$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  hostel text not null default '',
  room_number text not null default '',
  role public.app_role not null default 'student',
  created_at timestamptz not null default now()
);

create table if not exists public.machines (
  id uuid primary key default gen_random_uuid(),
  machine_code text not null unique,
  machine_type text not null default 'washer',
  status public.machine_status not null default 'available',
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.slots (
  id uuid primary key default gen_random_uuid(),
  service_date date not null,
  start_time time not null,
  end_time time not null,
  window_name text not null check(window_name in ('morning','afternoon','evening')),
  capacity integer not null default 3 check(capacity > 0),
  reserved_count integer not null default 0 check(reserved_count >= 0),
  is_open boolean not null default true,
  created_at timestamptz not null default now(),
  unique(service_date,start_time),
  check(end_time > start_time),
  check(reserved_count <= capacity)
);

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  bundle_id text not null unique,
  student_id uuid not null references public.profiles(id),
  slot_id uuid not null references public.slots(id),
  wash_type text not null check(wash_type in ('regular','delicate','heavy','quick')),
  bag_size text not null check(bag_size in ('small','medium','large')),
  status public.booking_status not null default 'booked',
  created_at timestamptz not null default now(),
  received_at timestamptz,
  ready_at timestamptz,
  picked_up_at timestamptz
);

create table if not exists public.booking_events (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  old_status text,
  new_status text not null,
  changed_by uuid references public.profiles(id),
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists bookings_student_idx on public.bookings(student_id);
create index if not exists bookings_slot_idx on public.bookings(slot_id);
create index if not exists slots_date_idx on public.slots(service_date);
create index if not exists events_booking_idx on public.booking_events(booking_id);

-- Automatically create a student profile when a new auth user registers.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles(id,full_name,hostel,room_number,role)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'full_name',''),'Student'),
    coalesce(new.raw_user_meta_data->>'hostel',''),
    coalesce(new.raw_user_meta_data->>'room_number',''),
    'student'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Create a profile for any existing auth account that does not have one.
insert into public.profiles(id,full_name,hostel,room_number,role)
select
  u.id,
  coalesce(nullif(u.raw_user_meta_data->>'full_name',''),'Student'),
  coalesce(u.raw_user_meta_data->>'hostel',''),
  coalesce(u.raw_user_meta_data->>'room_number',''),
  'student'::public.app_role
from auth.users u
left join public.profiles p on p.id=u.id
where p.id is null;

-- Atomically reserve a slot and create a booking.
create or replace function public.create_laundry_booking(
  p_student_id uuid,
  p_slot_id uuid,
  p_bundle_id text,
  p_wash_type text,
  p_bag_size text
) returns setof public.bookings
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.slots%rowtype;
  b public.bookings%rowtype;
begin
  select * into s from public.slots where id=p_slot_id for update;
  if not found then raise exception 'Slot not found.'; end if;
  if s.service_date < current_date then raise exception 'Cannot book a past date.'; end if;
  if not s.is_open then raise exception 'This slot is closed.'; end if;
  if s.reserved_count >= s.capacity then raise exception 'This slot is full. Choose another slot.'; end if;

  update public.slots
  set reserved_count=reserved_count+1
  where id=p_slot_id;

  insert into public.bookings(bundle_id,student_id,slot_id,wash_type,bag_size)
  values(p_bundle_id,p_student_id,p_slot_id,p_wash_type,p_bag_size)
  returning * into b;

  insert into public.booking_events(booking_id,old_status,new_status,changed_by,note)
  values(b.id,null,'booked',p_student_id,'Booking created');

  return next b;
end;
$$;

-- Cancel a booking and release its slot capacity.
create or replace function public.cancel_laundry_booking(
  p_booking_id uuid,
  p_actor_id uuid
) returns public.bookings
language plpgsql
security definer
set search_path=public
as $$
declare
  b public.bookings%rowtype;
begin
  select * into b from public.bookings where id=p_booking_id for update;
  if not found then raise exception 'Booking not found.'; end if;
  if b.status <> 'booked' then
    raise exception 'Only Booked reservations can be cancelled.';
  end if;

  update public.bookings
  set status='cancelled'
  where id=b.id
  returning * into b;

  update public.slots
  set reserved_count=greatest(0,reserved_count-1)
  where id=b.slot_id;

  insert into public.booking_events(booking_id,old_status,new_status,changed_by,note)
  values(b.id,'booked','cancelled',p_actor_id,'Booking cancelled');

  return b;
end;
$$;

-- Staff/admin booking status progression.
create or replace function public.update_booking_status(
  p_bundle_id text,
  p_new_status text,
  p_actor_id uuid,
  p_note text default ''
) returns public.bookings
language plpgsql
security definer
set search_path=public
as $$
declare
  b public.bookings%rowtype;
  old text;
begin
  select * into b from public.bookings where bundle_id=p_bundle_id for update;
  if not found then raise exception 'Booking not found.'; end if;

  old := b.status::text;

  if not (
    (old='booked' and p_new_status='received') or
    (old='received' and p_new_status='washing') or
    (old='washing' and p_new_status='ready') or
    (old='ready' and p_new_status='picked_up')
  ) then
    raise exception 'Invalid status transition: % to %',old,p_new_status;
  end if;

  update public.bookings set
    status=p_new_status::public.booking_status,
    received_at=case when p_new_status='received' then now() else received_at end,
    ready_at=case when p_new_status='ready' then now() else ready_at end,
    picked_up_at=case when p_new_status='picked_up' then now() else picked_up_at end
  where id=b.id
  returning * into b;

  insert into public.booking_events(booking_id,old_status,new_status,changed_by,note)
  values(b.id,old,p_new_status,p_actor_id,coalesce(p_note,''));

  return b;
end;
$$;

-- RPC functions are callable only by the trusted backend service role.
revoke all on function public.create_laundry_booking(uuid,uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.cancel_laundry_booking(uuid,uuid) from public, anon, authenticated;
revoke all on function public.update_booking_status(text,text,uuid,text) from public, anon, authenticated;

grant execute on function public.create_laundry_booking(uuid,uuid,text,text,text) to service_role;
grant execute on function public.cancel_laundry_booking(uuid,uuid) to service_role;
grant execute on function public.update_booking_status(text,text,uuid,text) to service_role;

-- Enable Row Level Security.
alter table public.profiles enable row level security;
alter table public.machines enable row level security;
alter table public.slots enable row level security;
alter table public.bookings enable row level security;
alter table public.booking_events enable row level security;

-- Recreate policies safely.
drop policy if exists "profiles read own" on public.profiles;
create policy "profiles read own"
on public.profiles for select to authenticated
using (auth.uid()=id);

drop policy if exists "profiles update own basic" on public.profiles;
create policy "profiles update own basic"
on public.profiles for update to authenticated
using (auth.uid()=id)
with check (auth.uid()=id and role='student');

drop policy if exists "machines visible to signed in users" on public.machines;
create policy "machines visible to signed in users"
on public.machines for select to authenticated
using (true);

drop policy if exists "slots visible to signed in users" on public.slots;
create policy "slots visible to signed in users"
on public.slots for select to authenticated
using (true);

drop policy if exists "students read own bookings" on public.bookings;
create policy "students read own bookings"
on public.bookings for select to authenticated
using (student_id=auth.uid());

drop policy if exists "students read own events" on public.booking_events;
create policy "students read own events"
on public.booking_events for select to authenticated
using (
  exists(
    select 1 from public.bookings b
    where b.id=booking_id and b.student_id=auth.uid()
  )
);

-- Seed 10 sample machines; existing machine rows are not duplicated.
insert into public.machines(machine_code,machine_type,status) values
('WASH-01','washer','available'),
('WASH-02','washer','available'),
('WASH-03','washer','in_use'),
('WASH-04','washer','available'),
('WASH-05','washer','in_use'),
('WASH-06','washer','available'),
('WASH-07','washer','available'),
('WASH-08','washer','maintenance'),
('WASH-09','washer','in_use'),
('WASH-10','washer','available')
on conflict(machine_code) do nothing;

-- Generate 15-minute booking slots for the next 7 days.
-- 12 slots per window, 3 windows per day, capacity 3 per slot.
with days as (
  select (current_date + day_offset)::date as service_date
  from generate_series(1,7) as day_offset
),
times as (
  select *
  from (values
    ('08:00'::time,'morning'),('08:15'::time,'morning'),
    ('08:30'::time,'morning'),('08:45'::time,'morning'),
    ('09:00'::time,'morning'),('09:15'::time,'morning'),
    ('09:30'::time,'morning'),('09:45'::time,'morning'),
    ('10:00'::time,'morning'),('10:15'::time,'morning'),
    ('10:30'::time,'morning'),('10:45'::time,'morning'),
    ('12:00'::time,'afternoon'),('12:15'::time,'afternoon'),
    ('12:30'::time,'afternoon'),('12:45'::time,'afternoon'),
    ('13:00'::time,'afternoon'),('13:15'::time,'afternoon'),
    ('13:30'::time,'afternoon'),('13:45'::time,'afternoon'),
    ('14:00'::time,'afternoon'),('14:15'::time,'afternoon'),
    ('14:30'::time,'afternoon'),('14:45'::time,'afternoon'),
    ('17:00'::time,'evening'),('17:15'::time,'evening'),
    ('17:30'::time,'evening'),('17:45'::time,'evening'),
    ('18:00'::time,'evening'),('18:15'::time,'evening'),
    ('18:30'::time,'evening'),('18:45'::time,'evening'),
    ('19:00'::time,'evening'),('19:15'::time,'evening'),
    ('19:30'::time,'evening'),('19:45'::time,'evening')
  ) as v(start_time,window_name)
)
insert into public.slots(
  service_date,start_time,end_time,window_name,capacity,reserved_count,is_open
)
select
  d.service_date,
  t.start_time,
  t.start_time + interval '15 minutes',
  t.window_name,
  3,
  0,
  true
from days d
cross join times t
on conflict(service_date,start_time) do nothing;

-- Promote a trusted account to admin manually when needed:
-- update public.profiles
-- set role='admin'
-- where id=(select id from auth.users where email='YOUR_ADMIN_EMAIL');

-- Create staff accounts normally, then promote them manually:
-- update public.profiles
-- set role='staff'
-- where id=(select id from auth.users where email='YOUR_STAFF_EMAIL');
