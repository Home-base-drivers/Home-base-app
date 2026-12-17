-- Private fuel log: each gas fill-up a driver records (pump receipt or their own word).
-- Each driver reads and changes only their own fills; no other driver, team view or
-- benchmark reads this table. Fuel economy is worked out fill to fill from odometers,
-- never from the dash range. A fill marked personal (for example a family trip) stays
-- out of rideshare costs. No card digits, station address or receipt picture is stored.
create table if not exists public.fuel_fills(
 user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 fill_id text not null check (length(fill_id) between 1 and 128),
 filled_at timestamptz,
 local_date date not null check (isfinite(local_date)),
 time_note text check (length(time_note) <= 200),
 gallons numeric(8,3) check (gallons > 0 and gallons <= 100),
 total_cost numeric(9,2) not null check (total_cost >= 0 and total_cost <= 10000),
 price_per_gallon numeric(7,3) check (price_per_gallon > 0 and price_per_gallon <= 50),
 odometer numeric(10,1) check (odometer >= 0 and odometer <= 2000000),
 full_tank boolean not null default true,
 personal boolean not null default false,
 source text not null default 'manual' check (source in ('manual','screenshot','csv')),
 note text check (length(note) <= 255),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key (user_id, fill_id)
);
create index if not exists fuel_fills_user_date_idx on public.fuel_fills(user_id, local_date desc);
alter table public.fuel_fills enable row level security;
create policy fuel_fills_select_own on public.fuel_fills for select to authenticated using (user_id = (select auth.uid()));
create policy fuel_fills_insert_own on public.fuel_fills for insert to authenticated with check (user_id = (select auth.uid()));
create policy fuel_fills_update_own on public.fuel_fills for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy fuel_fills_delete_own on public.fuel_fills for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.fuel_fills from public, anon, authenticated;
grant select, insert, update, delete on public.fuel_fills to authenticated;
grant all on public.fuel_fills to service_role;

create or replace function private.touch_fuel_fill()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin new.updated_at := now(); return new; end;$$;
revoke all on function private.touch_fuel_fill() from public, anon, authenticated;
create trigger fuel_fills_touch before update on public.fuel_fills for each row execute function private.touch_fuel_fill();

-- Clearing cloud data also clears the fuel log.
alter function public.delete_my_home_base_data() rename to delete_my_home_base_pre_fuel;
revoke all on function public.delete_my_home_base_pre_fuel() from public, anon;
grant execute on function public.delete_my_home_base_pre_fuel() to authenticated;
create function public.delete_my_home_base_data() returns void language plpgsql security invoker set search_path='' as $$
begin
 perform public.delete_my_home_base_pre_fuel();
 delete from public.fuel_fills where user_id=auth.uid();
end;$$;
revoke all on function public.delete_my_home_base_data() from public, anon;
grant execute on function public.delete_my_home_base_data() to authenticated;
