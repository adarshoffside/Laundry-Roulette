-- PROFILE SIGNUP REPAIR: run in Supabase SQL Editor
-- This adds the profile fields used by the app, repairs null values, and replaces the auth trigger.

alter table public.profiles add column if not exists full_name text;
alter table public.profiles add column if not exists hostel text;
alter table public.profiles add column if not exists room_number text;
alter table public.profiles add column if not exists role public.app_role default 'student';
alter table public.profiles add column if not exists created_at timestamptz default now();

update public.profiles set full_name=coalesce(nullif(full_name,''),'Student') where full_name is null or full_name='';
update public.profiles set hostel=coalesce(hostel,'') where hostel is null;
update public.profiles set room_number=coalesce(room_number,'') where room_number is null;
update public.profiles set role='student' where role is null;
update public.profiles set created_at=coalesce(created_at,now()) where created_at is null;

alter table public.profiles alter column full_name set default 'Student';
alter table public.profiles alter column full_name set not null;
alter table public.profiles alter column hostel set default '';
alter table public.profiles alter column hostel set not null;
alter table public.profiles alter column room_number set default '';
alter table public.profiles alter column room_number set not null;
alter table public.profiles alter column role set default 'student';
alter table public.profiles alter column role set not null;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path=public
as $$
begin
  insert into public.profiles(id,full_name,hostel,room_number,role)
  values (new.id,coalesce(nullif(new.raw_user_meta_data->>'full_name',''),split_part(coalesce(new.email,'student'),'@',1)),coalesce(new.raw_user_meta_data->>'hostel',''),coalesce(new.raw_user_meta_data->>'room_number',''),'student')
  on conflict (id) do update set
    full_name=coalesce(nullif(public.profiles.full_name,''),excluded.full_name),
    hostel=coalesce(public.profiles.hostel,excluded.hostel),
    room_number=coalesce(public.profiles.room_number,excluded.room_number);
  return new;
exception when others then
  raise warning 'Laundry Day Roulette profile trigger failed for user %: %',new.id,sqlerrm;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Backfill profiles for accounts that were created before the trigger was repaired.
insert into public.profiles(id,full_name,hostel,room_number,role)
select u.id,coalesce(nullif(u.raw_user_meta_data->>'full_name',''),split_part(coalesce(u.email,'student'),'@',1)),coalesce(u.raw_user_meta_data->>'hostel',''),coalesce(u.raw_user_meta_data->>'room_number',''),'student'
from auth.users u left join public.profiles p on p.id=u.id where p.id is null
on conflict(id) do nothing;
