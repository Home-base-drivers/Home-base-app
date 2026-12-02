-- Surge readings drivers add from their own Uber / Empower screenshots (phase 2 of the
-- surge heat map). Each driver reads and adds only their own rows. A reading is the
-- place, app, time and amount: no picture, rider, address or earnings is stored.
-- Rows only merge in: the same app, minute and place is a duplicate (matching
-- timestamps are the only proof of a duplicate); nothing an earlier upload saved is
-- overwritten.
create table if not exists public.surge_observations(
 id bigint generated always as identity primary key,
 user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 platform text not null check (platform in ('uber','empower')),
 captured_at timestamptz not null,
 area text not null check (length(area) between 1 and 60),
 lat double precision check (lat between -90 and 90),
 lon double precision check (lon between -180 and 180),
 shown_usd numeric(6,2) not null check (shown_usd > 0 and shown_usd <= 100),
 kind text not null default 'per_trip' check (kind in ('per_trip','active_hour','alert')),
 market text check (length(market) <= 60),
 created_at timestamptz not null default now(),
 unique (user_id, platform, captured_at, area)
);
alter table public.surge_observations enable row level security;
create policy surge_observations_select_own on public.surge_observations for select to authenticated using (user_id = (select auth.uid()));
create policy surge_observations_insert_own on public.surge_observations for insert to authenticated with check (user_id = (select auth.uid()));
create policy surge_observations_delete_own on public.surge_observations for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.surge_observations from public, anon, authenticated;
grant select, insert, delete on public.surge_observations to authenticated;
grant all on public.surge_observations to service_role;

create or replace function public.add_surge_observations(p_rows jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare u uuid := (select auth.uid()); r jsonb; added integer := 0; dups integer := 0; n integer;
begin
 if u is null then raise exception 'Sign in first' using errcode = '42501'; end if;
 if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 200 then raise exception 'Add at most 200 surge readings' using errcode = '22023'; end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  if r->>'platform' not in ('uber','empower') or coalesce(r->>'area','') = '' or nullif(r->>'captured_at','') is null
     or (r->>'shown_usd')::numeric <= 0 or (r->>'shown_usd')::numeric > 100 then
   raise exception 'Invalid surge reading' using errcode = '22023';
  end if;
  insert into public.surge_observations(user_id, platform, captured_at, area, lat, lon, shown_usd, kind, market)
  values (u, r->>'platform', (r->>'captured_at')::timestamptz, left(r->>'area', 60), (r->>'lat')::double precision, (r->>'lon')::double precision,
          round((r->>'shown_usd')::numeric, 2), coalesce(nullif(r->>'kind',''), 'per_trip'), left(r->>'market', 60))
  on conflict (user_id, platform, captured_at, area) do nothing;
  get diagnostics n = row_count;
  if n = 1 then added := added + 1; else dups := dups + 1; end if;
 end loop;
 return jsonb_build_object('added', added, 'duplicates', dups);
end;$$;
revoke all on function public.add_surge_observations(jsonb) from public, anon;
grant execute on function public.add_surge_observations(jsonb) to authenticated;
