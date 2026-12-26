-- Weekly driver reports (phase 3). Each driver chooses whether the Monday report is
-- emailed to their sign-in email; it is off until they turn it on. The Monday job
-- (supabase/functions/weekly-report) saves each driver's report here and, for drivers
-- who opted in, emails it once. Drivers read only their own rows; only the server
-- writes reports. No email address is stored here: the job reads it from the account.
create table if not exists public.weekly_report_prefs(
 user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
 email_opt_in boolean not null default false,
 timezone text not null default 'America/New_York' check (length(timezone) between 3 and 64),
 updated_at timestamptz not null default now()
);
alter table public.weekly_report_prefs enable row level security;
create policy weekly_report_prefs_select_own on public.weekly_report_prefs for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.weekly_report_prefs from public, anon, authenticated;
create policy weekly_report_prefs_insert_own on public.weekly_report_prefs for insert to authenticated with check (user_id = (select auth.uid()));
create policy weekly_report_prefs_update_own on public.weekly_report_prefs for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy weekly_report_prefs_delete_own on public.weekly_report_prefs for delete to authenticated using (user_id = (select auth.uid()));
grant select, insert, update, delete on public.weekly_report_prefs to authenticated;
grant all on public.weekly_report_prefs to service_role;

create table if not exists public.weekly_driver_reports(
 user_id uuid not null references auth.users(id) on delete cascade,
 week_start date not null check (isfinite(week_start) and extract(isodow from week_start) = 1),
 report jsonb not null check (jsonb_typeof(report) = 'object' and octet_length(report::text) <= 65536),
 built_at timestamptz not null default now(),
 emailed_at timestamptz,
 email_id text check (length(email_id) <= 120),
 primary key (user_id, week_start)
);
alter table public.weekly_driver_reports enable row level security;
create policy weekly_driver_reports_select_own on public.weekly_driver_reports for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.weekly_driver_reports from public, anon, authenticated;
create policy weekly_driver_reports_delete_own on public.weekly_driver_reports for delete to authenticated using (user_id = (select auth.uid()));
grant select, delete on public.weekly_driver_reports to authenticated;
grant all on public.weekly_driver_reports to service_role;

-- How the app changes the email choice; row security keeps it to the driver's own row.
create or replace function public.set_weekly_report_email(p_opt_in boolean, p_timezone text default 'America/New_York')
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare u uuid := (select auth.uid()); r public.weekly_report_prefs%rowtype;
begin
 if u is null then raise exception 'Sign in first' using errcode = '42501'; end if;
 if p_opt_in is null then raise exception 'Choose on or off' using errcode = '22023'; end if;
 if p_timezone is null or length(p_timezone) not between 3 and 64 then p_timezone := 'America/New_York'; end if;
 insert into public.weekly_report_prefs(user_id, email_opt_in, timezone, updated_at) values (u, p_opt_in, p_timezone, now())
 on conflict (user_id) do update set email_opt_in = excluded.email_opt_in, timezone = excluded.timezone, updated_at = now()
 returning * into r;
 return jsonb_build_object('email_opt_in', r.email_opt_in, 'timezone', r.timezone, 'updated_at', r.updated_at);
end;$$;
revoke all on function public.set_weekly_report_email(boolean, text) from public, anon;
grant execute on function public.set_weekly_report_email(boolean, text) to authenticated;

-- The server marks a report emailed only once, so a rerun of the job never sends twice.
create or replace function public.claim_weekly_report_email(p_user uuid, p_week date)
returns boolean language sql security invoker set search_path = '' as $$
 update public.weekly_driver_reports set emailed_at = now()
 where user_id = p_user and week_start = p_week and emailed_at is null
 returning true;
$$;
revoke all on function public.claim_weekly_report_email(uuid, date) from public, anon, authenticated;
grant execute on function public.claim_weekly_report_email(uuid, date) to service_role;

-- Clearing cloud data also clears weekly reports and the email choice.
alter function public.delete_my_home_base_data() rename to delete_my_home_base_pre_weekly;
revoke all on function public.delete_my_home_base_pre_weekly() from public, anon;
grant execute on function public.delete_my_home_base_pre_weekly() to authenticated;
create function public.delete_my_home_base_data() returns void language plpgsql security invoker set search_path='' as $$
begin
 perform public.delete_my_home_base_pre_weekly();
 delete from public.weekly_driver_reports where user_id = auth.uid();
 delete from public.weekly_report_prefs where user_id = auth.uid();
end;$$;
revoke all on function public.delete_my_home_base_data() from public, anon;
grant execute on function public.delete_my_home_base_data() to authenticated;
