create table if not exists public.player_profiles (
  username text primary key
    check (username ~ '^[A-Za-z0-9_]{3,18}$'),
  wins integer not null default 0
    check (wins >= 0),
  second_places integer not null default 0
    check (second_places >= 0),
  third_places integer not null default 0
    check (third_places >= 0),
  fourth_places integer not null default 0
    check (fourth_places >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.player_profiles
  add column if not exists second_places integer not null default 0
    check (second_places >= 0),
  add column if not exists third_places integer not null default 0
    check (third_places >= 0),
  add column if not exists fourth_places integer not null default 0
    check (fourth_places >= 0);

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
alter extension pgcrypto set schema extensions;

create table if not exists public.player_profile_passwords (
  username text primary key references public.player_profiles(username) on delete cascade,
  password_hash text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.player_password_attempts (
  username text not null references public.player_profiles(username) on delete cascade,
  client_key text not null,
  failed_attempts integer not null default 0,
  window_started_at timestamptz not null default now(),
  primary key (username, client_key)
);

alter table public.player_profile_passwords enable row level security;
alter table public.player_password_attempts enable row level security;
revoke all on public.player_profile_passwords, public.player_password_attempts from public, anon, authenticated;

create or replace function public.player_password_enabled(p_username text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, extensions
as $$
  select exists (
    select 1
    from public.player_profile_passwords
    where username = p_username
  );
$$;

create or replace function public.verify_player_password(p_username text, p_password text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, extensions
as $$
declare
  v_password_hash text;
  v_headers jsonb;
  v_client text;
  v_client_key text;
  v_failed_attempts integer;
  v_window_started_at timestamptz;
begin
  select password_hash
  into v_password_hash
  from public.player_profile_passwords
  where username = p_username;
  if not found then
    return false;
  end if;

  v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  v_client := coalesce(
    nullif(v_headers ->> 'x-real-ip', ''),
    nullif(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1), ''),
    'unknown'
  );
  v_client_key := encode(extensions.digest(v_client, 'sha256'), 'hex');

  select failed_attempts, window_started_at
  into v_failed_attempts, v_window_started_at
  from public.player_password_attempts
  where username = p_username and client_key = v_client_key
  for update;
  if found
    and v_window_started_at > now() - interval '10 minutes'
    and v_failed_attempts >= 8 then
    return false;
  end if;

  if p_password is not null and extensions.crypt(p_password, v_password_hash) = v_password_hash then
    delete from public.player_password_attempts
    where username = p_username and client_key = v_client_key;
    return true;
  end if;

  insert into public.player_password_attempts (username, client_key, failed_attempts, window_started_at)
  values (p_username, v_client_key, 1, now())
  on conflict (username, client_key) do update
  set failed_attempts = case
        when public.player_password_attempts.window_started_at <= now() - interval '10 minutes' then 1
        else public.player_password_attempts.failed_attempts + 1
      end,
      window_started_at = case
        when public.player_password_attempts.window_started_at <= now() - interval '10 minutes' then now()
        else public.player_password_attempts.window_started_at
      end;

  delete from public.player_password_attempts
  where window_started_at < now() - interval '1 day';
  return false;
end;
$$;

create or replace function public.set_player_password(
  p_username text,
  p_current_password text,
  p_new_password text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, extensions
as $$
declare
  v_password_hash text;
begin
  if not exists (select 1 from public.player_profiles where username = p_username) then
    raise exception using errcode = 'P0002', message = 'Profile not found.';
  end if;

  if p_new_password is not null
    and (char_length(p_new_password) < 4 or octet_length(p_new_password) > 72) then
    raise exception using errcode = '22023', message = 'Password must be at least 4 characters and no more than 72 bytes.';
  end if;

  select password_hash
  into v_password_hash
  from public.player_profile_passwords
  where username = p_username;

  if found then
    if not public.verify_player_password(p_username, p_current_password) then
      raise exception using errcode = '28000', message = 'Current password is incorrect.';
    end if;
    if p_new_password is null then
      delete from public.player_profile_passwords where username = p_username;
    else
      update public.player_profile_passwords
      set password_hash = extensions.crypt(p_new_password, extensions.gen_salt('bf', 12)),
          updated_at = now()
      where username = p_username;
    end if;
  else
    if p_new_password is null then
      raise exception using errcode = '22023', message = 'Enter a new password.';
    end if;
    insert into public.player_profile_passwords (username, password_hash)
    values (p_username, extensions.crypt(p_new_password, extensions.gen_salt('bf', 12)));
  end if;
end;
$$;

create or replace function public.record_player_placement(
  p_username text,
  p_place integer,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, extensions
as $$
declare
  v_profile public.player_profiles%rowtype;
  v_password_hash text;
begin
  if p_place is null or p_place < 1 or p_place > 4 then
    raise exception using errcode = '22023', message = 'Place must be between 1 and 4.';
  end if;

  select password_hash
  into v_password_hash
  from public.player_profile_passwords
  where username = p_username;
  if found and not public.verify_player_password(p_username, p_password) then
    raise exception using errcode = '28000', message = 'Profile password is incorrect.';
  end if;

  update public.player_profiles as profile
  set wins = profile.wins + case when p_place = 1 then 1 else 0 end,
      second_places = profile.second_places + case when p_place = 2 then 1 else 0 end,
      third_places = profile.third_places + case when p_place = 3 then 1 else 0 end,
      fourth_places = profile.fourth_places + case when p_place = 4 then 1 else 0 end,
      updated_at = now()
  where profile.username = p_username
  returning profile.* into v_profile;
  if not found then
    raise exception using errcode = 'P0002', message = 'Profile not found.';
  end if;

  return to_jsonb(v_profile);
end;
$$;

revoke all on function public.player_password_enabled(text) from public;
revoke all on function public.verify_player_password(text, text) from public;
revoke all on function public.set_player_password(text, text, text) from public;
revoke all on function public.record_player_placement(text, integer, text) from public;
grant execute on function public.player_password_enabled(text) to anon, authenticated;
grant execute on function public.verify_player_password(text, text) to anon, authenticated;
grant execute on function public.set_player_password(text, text, text) to anon, authenticated;
grant execute on function public.record_player_placement(text, integer, text) to anon, authenticated;

create unique index if not exists player_profiles_username_lower_idx
  on public.player_profiles (lower(username));

alter table public.player_profiles enable row level security;

revoke all on public.player_profiles from public, anon, authenticated;
grant select, insert on public.player_profiles to anon, authenticated;

drop policy if exists "Anyone can view profiles" on public.player_profiles;
create policy "Anyone can view profiles"
  on public.player_profiles for select
  to anon, authenticated
  using (true);

drop policy if exists "Anyone can create profiles" on public.player_profiles;
create policy "Anyone can create profiles"
  on public.player_profiles for insert
  to anon, authenticated
  with check (
    wins = 0
    and second_places = 0
    and third_places = 0
    and fourth_places = 0
  );

drop policy if exists "Anyone can update profiles" on public.player_profiles;
