-- Automatic driving screenshots through the driver's own Dropbox (optional, off until a driver
-- connects). Dropbox gives Home Base one folder of its own (Apps/<app name>) and nothing else in
-- the account. The dropbox Edge Function reads new pictures there with Claude and keeps only the
-- driving numbers until the driver checks and saves them in the app. No picture is stored here.
--
-- Only the server (service role) reads or writes these tables. A driver can do one thing directly:
-- erase their own rows, so clearing cloud data also forgets the Dropbox connection.

create table if not exists public.dropbox_links(
 user_id uuid primary key references auth.users(id) on delete cascade,
 account_id text not null unique check (length(account_id) between 5 and 80), -- one Dropbox, one Home Base account
 token_cipher text not null check (length(token_cipher) between 20 and 4000),  -- refresh token, encrypted by the server
 folder_cursor text check (length(folder_cursor) <= 4000),
 status text not null default 'connected' check (status in ('connected','reconnect')),
 paused text check (length(paused) <= 40),       -- why reading stopped, such as daily_images_used_up
 busy_until timestamptz,                         -- one reader at a time per driver
 again boolean not null default false,           -- a change arrived while a reader was busy
 connected_at timestamptz not null default now(),
 synced_at timestamptz
);

-- One sign-in attempt at Dropbox. Only a hash of the ticket is kept, and it works once.
create table if not exists public.dropbox_signins(
 ticket_hash text primary key check (length(ticket_hash) = 64),
 user_id uuid not null references auth.users(id) on delete cascade,
 origin text not null check (length(origin) <= 200),
 expires_at timestamptz not null default now() + interval '15 minutes'
);

create table if not exists public.dropbox_shots(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 file_id text not null check (length(file_id) <= 200),
 content_hash text not null check (length(content_hash) <= 80),
 name text not null check (length(name) <= 160),
 modified_at timestamptz not null,
 taken_local text check (taken_local ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$'), -- the picture's own clock, no time zone
 status text not null default 'waiting' check (status in ('waiting','read','done','failed')),
 attempts smallint not null default 0,
 reading jsonb check (pg_column_size(reading) <= 32768),
 added_at timestamptz not null default now(),
 read_at timestamptz,
 unique (user_id, content_hash)                  -- the same picture is read, and paid for, once
);
create index if not exists dropbox_shots_open_idx on public.dropbox_shots(user_id, modified_at) where status in ('waiting','read');

alter table public.dropbox_links enable row level security;
alter table public.dropbox_signins enable row level security;
alter table public.dropbox_shots enable row level security;
revoke all on public.dropbox_links, public.dropbox_signins, public.dropbox_shots from public, anon, authenticated;
grant all on public.dropbox_links, public.dropbox_signins, public.dropbox_shots to service_role;
-- user_id only, because a DELETE has to be able to find the driver's rows; the token stays unreadable.
grant select (user_id), delete on public.dropbox_links to authenticated;
grant select (user_id), delete on public.dropbox_signins to authenticated;
grant select (user_id), delete on public.dropbox_shots to authenticated;
create policy dropbox_links_find_own on public.dropbox_links for select to authenticated using (user_id = (select auth.uid()));
create policy dropbox_links_erase_own on public.dropbox_links for delete to authenticated using (user_id = (select auth.uid()));
create policy dropbox_signins_find_own on public.dropbox_signins for select to authenticated using (user_id = (select auth.uid()));
create policy dropbox_signins_erase_own on public.dropbox_signins for delete to authenticated using (user_id = (select auth.uid()));
create policy dropbox_shots_find_own on public.dropbox_shots for select to authenticated using (user_id = (select auth.uid()));
create policy dropbox_shots_erase_own on public.dropbox_shots for delete to authenticated using (user_id = (select auth.uid()));

-- Take the driver's folder for up to p_seconds. Null when another reader has it; that reader is
-- told to look again when it finishes, so a picture that arrives meanwhile is never missed.
create or replace function public.claim_dropbox_run(p_user uuid, p_seconds integer default 170)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare l public.dropbox_links%rowtype;
begin
 select * into l from public.dropbox_links where user_id = p_user for update;
 if not found or l.status <> 'connected' then return null; end if;
 if l.busy_until is not null and l.busy_until > now() then
  update public.dropbox_links set again = true where user_id = p_user;
  return null;
 end if;
 update public.dropbox_links set busy_until = now() + make_interval(secs => least(greatest(p_seconds, 10), 400)), again = false where user_id = p_user;
 return jsonb_build_object('user_id', l.user_id, 'account_id', l.account_id, 'token_cipher', l.token_cipher, 'folder_cursor', l.folder_cursor);
end;$$;

create or replace function public.finish_dropbox_run(p_user uuid, p_paused text default null)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare v_again boolean;
begin
 select again into v_again from public.dropbox_links where user_id = p_user for update;
 update public.dropbox_links set busy_until = null, again = false, paused = left(p_paused, 40), synced_at = now() where user_id = p_user;
 return coalesce(v_again, false);
end;$$;
revoke all on function public.claim_dropbox_run(uuid, integer), public.finish_dropbox_run(uuid, text) from public, anon, authenticated;
grant execute on function public.claim_dropbox_run(uuid, integer), public.finish_dropbox_run(uuid, text) to service_role;

-- Clearing cloud data also forgets the Dropbox connection and every reading waiting in it.
alter function public.delete_my_home_base_data() rename to delete_my_home_base_pre_dropbox;
revoke all on function public.delete_my_home_base_pre_dropbox() from public, anon;
grant execute on function public.delete_my_home_base_pre_dropbox() to authenticated;
create function public.delete_my_home_base_data() returns void language plpgsql security invoker set search_path = '' as $$
begin
 perform public.delete_my_home_base_pre_dropbox();
 delete from public.dropbox_shots where user_id = auth.uid();
 delete from public.dropbox_signins where user_id = auth.uid();
 delete from public.dropbox_links where user_id = auth.uid();
end;$$;
revoke all on function public.delete_my_home_base_data() from public, anon;
grant execute on function public.delete_my_home_base_data() to authenticated;
