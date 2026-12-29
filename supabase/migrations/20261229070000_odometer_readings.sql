-- Private miles log: odometer readings a driver takes when a shift starts and ends (or any time).
-- A reading taken with a gas fill-up stays on that fill-up in fuel_fills. Miles driven are worked
-- out from two readings, never typed in or estimated. Each driver reads and changes only their own.
create table if not exists public.odometer_readings(
 user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 reading_id text not null check (length(reading_id) between 1 and 128),
 read_at timestamptz not null check (isfinite(read_at)),
 odometer numeric(10,1) not null check (odometer > 0 and odometer <= 2000000),
 source text not null default 'screenshot' check (source in ('manual','screenshot')),
 created_at timestamptz not null default now(),
 primary key (user_id, reading_id)
);
create index if not exists odometer_readings_user_time_idx on public.odometer_readings(user_id, read_at desc);
alter table public.odometer_readings enable row level security;
create policy odometer_readings_select_own on public.odometer_readings for select to authenticated using (user_id = (select auth.uid()));
create policy odometer_readings_insert_own on public.odometer_readings for insert to authenticated with check (user_id = (select auth.uid()));
create policy odometer_readings_delete_own on public.odometer_readings for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.odometer_readings from public, anon, authenticated;
-- No update: a wrong reading is removed and added again.
grant select, insert, delete on public.odometer_readings to authenticated;
grant all on public.odometer_readings to service_role;

-- Clearing cloud data also clears the miles log.
alter function public.delete_my_home_base_data() rename to delete_my_home_base_pre_miles;
revoke all on function public.delete_my_home_base_pre_miles() from public, anon;
grant execute on function public.delete_my_home_base_pre_miles() to authenticated;
create function public.delete_my_home_base_data() returns void language plpgsql security invoker set search_path = '' as $$
begin
 perform public.delete_my_home_base_pre_miles();
 delete from public.odometer_readings where user_id = auth.uid();
end;$$;
revoke all on function public.delete_my_home_base_data() from public, anon;
grant execute on function public.delete_my_home_base_data() to authenticated;
