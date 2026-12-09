-- Бебебешенные гонки: таблицы, индексы, RLS и Realtime
-- Все изменения данных идут только через RPC-функции (security definer)
-- из следующей миграции. Клиентам разрешено только чтение своих комнат.

create table if not exists public.rooms (
  id              uuid primary key default gen_random_uuid(),
  code            text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  host_id         uuid not null references auth.users (id) on delete cascade,
  status          text not null default 'lobby'
                  check (status in ('lobby', 'racing', 'results', 'closed')),
  current_race_id uuid,
  race_seconds    int  not null default 45 check (race_seconds between 15 and 120),
  guest_seq       int  not null default 0,
  created_at      timestamptz not null default now(),
  closed_at       timestamptz
);
create index if not exists rooms_host_idx on public.rooms (host_id, created_at desc);

create table if not exists public.participants (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid not null references public.rooms (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 24),
  races_count int  not null default 0,
  wins        int  not null default 0,
  joined_at   timestamptz not null default now(),
  -- один пользователь = одно участие в комнате
  constraint participants_room_user_key unique (room_id, user_id)
);
create index if not exists participants_room_idx on public.participants (room_id, joined_at);

create table if not exists public.races (
  id                    uuid primary key default gen_random_uuid(),
  room_id               uuid not null references public.rooms (id) on delete cascade,
  number                int  not null,
  status                text not null default 'running' check (status in ('running', 'finished')),
  starts_at             timestamptz not null,
  ends_at               timestamptz not null,
  finished_at           timestamptz,
  winner_participant_id uuid references public.participants (id) on delete set null,
  finish_reason         text check (finish_reason in ('finish_line', 'time', 'cancelled')),
  created_at            timestamptz not null default now(),
  constraint races_room_number_key unique (room_id, number),
  constraint races_time_check check (ends_at > starts_at)
);
-- в комнате не может идти больше одного заезда одновременно
create unique index if not exists races_one_running_per_room
  on public.races (room_id) where status = 'running';

alter table public.rooms
  drop constraint if exists rooms_current_race_fk,
  add constraint rooms_current_race_fk
    foreign key (current_race_id) references public.races (id) on delete set null;

create table if not exists public.race_lanes (
  race_id        uuid not null references public.races (id) on delete cascade,
  room_id        uuid not null references public.rooms (id) on delete cascade,
  lane           smallint not null check (lane in (1, 2)),
  participant_id uuid not null references public.participants (id) on delete cascade,
  progress       real not null default 0 check (progress >= 0 and progress <= 100),
  last_level     real not null default 0,
  last_seq       int  not null default 0,
  last_push_at   timestamptz,
  finished_at    timestamptz,
  primary key (race_id, lane),
  constraint race_lanes_race_participant_key unique (race_id, participant_id)
);
create index if not exists race_lanes_room_idx on public.race_lanes (room_id);

-- ---------------------------------------------------------------------------
-- Вспомогательные функции для RLS (security definer, чтобы не было рекурсии)
-- ---------------------------------------------------------------------------
create or replace function public.is_room_member(p_room_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.participants
    where room_id = p_room_id and user_id = auth.uid()
  );
$$;

create or replace function public.is_room_host(p_room_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.rooms
    where id = p_room_id and host_id = auth.uid()
  );
$$;

revoke execute on function public.is_room_member(uuid) from public, anon;
revoke execute on function public.is_room_host(uuid) from public, anon;
grant execute on function public.is_room_member(uuid) to authenticated;
grant execute on function public.is_room_host(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RLS: читать можно только комнаты, где ты ведущий или участник.
-- Политик на insert/update/delete нет — запись только через RPC.
-- ---------------------------------------------------------------------------
alter table public.rooms        enable row level security;
alter table public.participants enable row level security;
alter table public.races        enable row level security;
alter table public.race_lanes   enable row level security;

drop policy if exists rooms_select on public.rooms;
create policy rooms_select on public.rooms
  for select to authenticated
  using (host_id = auth.uid() or public.is_room_member(id));

drop policy if exists participants_select on public.participants;
create policy participants_select on public.participants
  for select to authenticated
  using (public.is_room_host(room_id) or public.is_room_member(room_id));

drop policy if exists races_select on public.races;
create policy races_select on public.races
  for select to authenticated
  using (public.is_room_host(room_id) or public.is_room_member(room_id));

drop policy if exists race_lanes_select on public.race_lanes;
create policy race_lanes_select on public.race_lanes
  for select to authenticated
  using (public.is_room_host(room_id) or public.is_room_member(room_id));

revoke all on public.rooms, public.participants, public.races, public.race_lanes from anon, authenticated;
grant select on public.rooms, public.participants, public.races, public.race_lanes to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime: изменения этих таблиц рассылаются подписчикам (с учётом RLS)
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['rooms', 'participants', 'races', 'race_lanes'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
