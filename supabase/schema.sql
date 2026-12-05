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

create unique index if not exists player_profiles_username_lower_idx
  on public.player_profiles (lower(username));

alter table public.player_profiles enable row level security;

grant select, insert, update on public.player_profiles to anon, authenticated;
revoke delete on public.player_profiles from anon, authenticated;

drop policy if exists "Anyone can view profiles" on public.player_profiles;
create policy "Anyone can view profiles"
  on public.player_profiles for select
  to anon, authenticated
  using (true);

drop policy if exists "Anyone can create profiles" on public.player_profiles;
create policy "Anyone can create profiles"
  on public.player_profiles for insert
  to anon, authenticated
  with check (true);

drop policy if exists "Anyone can update profiles" on public.player_profiles;
create policy "Anyone can update profiles"
  on public.player_profiles for update
  to anon, authenticated
  using (true)
  with check (true);
