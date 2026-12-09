-- Бебебешенные гонки: RPC-функции игры.
-- Ошибки возвращаются кодами (ROOM_NOT_FOUND, NOT_HOST ...), клиент переводит их на русский.

-- Константы механики
--   10 %/сек — скорость козы при максимальной громкости (трасса = 100 %)
--   0.08     — порог шума: тише этого коза стоит
--   0.5 сек  — максимальный интервал, который засчитывается за одно действие
--   4 сек    — обратный отсчёт перед стартом

create or replace function public._require_uid()
returns uuid
language plpgsql stable set search_path = public
as $$
declare
  v uuid := auth.uid();
begin
  if v is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------------------
-- Ведущий: создать комнату (только для обычного, не анонимного аккаунта)
-- ---------------------------------------------------------------------------
create or replace function public.create_room()
returns public.rooms
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := public._require_uid();
  v_room     public.rooms;
  v_code     text;
  v_alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'HOST_ONLY';
  end if;

  for attempt in 1..30 loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    end loop;
    begin
      insert into public.rooms (code, host_id) values (v_code, v_uid) returning * into v_room;
      return v_room;
    exception when unique_violation then
      -- такой код уже занят, пробуем другой
    end;
  end loop;
  raise exception 'CODE_GENERATION_FAILED';
end $$;

-- ---------------------------------------------------------------------------
-- Гость: вступить в комнату по коду. Повторный вызов той же сессией не создаёт
-- дубликат, а возвращает существующего участника.
-- ---------------------------------------------------------------------------
create or replace function public.join_room(p_code text, p_name text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := public._require_uid();
  v_room public.rooms;
  v_p    public.participants;
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_cnt  int;
begin
  -- блокируем комнату, чтобы одновременные входы получили разные номера гостей
  select * into v_room from public.rooms where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  select * into v_p from public.participants where room_id = v_room.id and user_id = v_uid;
  if found then
    if v_name is not null and v_name <> v_p.name then
      update public.participants set name = left(v_name, 24) where id = v_p.id returning * into v_p;
    end if;
    return jsonb_build_object('participant_id', v_p.id, 'name', v_p.name, 'rejoined', true);
  end if;

  if v_room.status = 'closed' then
    raise exception 'ROOM_CLOSED';
  end if;

  select count(*) into v_cnt from public.participants where room_id = v_room.id;
  if v_cnt >= 50 then
    raise exception 'ROOM_FULL';
  end if;

  update public.rooms set guest_seq = guest_seq + 1 where id = v_room.id returning * into v_room;

  insert into public.participants (room_id, user_id, name)
  values (v_room.id, v_uid, left(coalesce(v_name, 'Гость ' || v_room.guest_seq), 24))
  on conflict (room_id, user_id) do update set name = public.participants.name
  returning * into v_p;

  return jsonb_build_object('participant_id', v_p.id, 'name', v_p.name, 'rejoined', false);
end $$;

-- ---------------------------------------------------------------------------
-- Полное состояние комнаты одним запросом (для загрузки и переподключения).
-- Не-участнику возвращается только код и статус — чтобы показать форму входа.
-- ---------------------------------------------------------------------------
create or replace function public.room_state(p_code text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := public._require_uid();
  v_room    public.rooms;
  v_me      public.participants;
  v_race    public.races;
  v_is_host boolean;
begin
  select * into v_room from public.rooms where code = upper(btrim(p_code));
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  v_is_host := v_room.host_id = v_uid;
  select * into v_me from public.participants where room_id = v_room.id and user_id = v_uid;

  if not v_is_host and v_me.id is null then
    return jsonb_build_object(
      'server_now', clock_timestamp(),
      'joined', false,
      'is_host', false,
      'room', jsonb_build_object('code', v_room.code, 'status', v_room.status)
    );
  end if;

  select * into v_race from public.races where id = v_room.current_race_id;

  return jsonb_build_object(
    'server_now', clock_timestamp(),
    'joined', true,
    'is_host', v_is_host,
    'me', case when v_me.id is null then null else
      jsonb_build_object('id', v_me.id, 'name', v_me.name) end,
    'room', jsonb_build_object(
      'id', v_room.id, 'code', v_room.code, 'status', v_room.status,
      'current_race_id', v_room.current_race_id, 'race_seconds', v_room.race_seconds,
      'created_at', v_room.created_at),
    'participants', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'name', p.name, 'races_count', p.races_count,
               'wins', p.wins, 'joined_at', p.joined_at)
             order by p.joined_at, p.id)
      from public.participants p where p.room_id = v_room.id), '[]'::jsonb),
    'race', case when v_race.id is null then null else to_jsonb(v_race) end,
    'lanes', coalesce((
      select jsonb_agg(to_jsonb(l) order by l.lane)
      from public.race_lanes l where l.race_id = v_race.id), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------------------
-- Внутреннее: завершить заезд (вызывающий уже держит блокировку заезда)
-- ---------------------------------------------------------------------------
create or replace function public._finish_race(p_race_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_race   public.races;
  v_winner uuid;
  v_top    real;
  v_cnt    int;
begin
  select * into v_race from public.races where id = p_race_id for update;
  if not found or v_race.status <> 'running' then
    return; -- уже завершён: повторный вызов ничего не меняет
  end if;

  if p_reason = 'finish_line' then
    select participant_id into v_winner from public.race_lanes
    where race_id = p_race_id and finished_at is not null
    order by finished_at, lane limit 1;
  elsif p_reason = 'time' then
    select max(progress) into v_top from public.race_lanes where race_id = p_race_id;
    select count(*) into v_cnt from public.race_lanes where race_id = p_race_id and progress = v_top;
    if v_top > 0 and v_cnt = 1 then
      select participant_id into v_winner from public.race_lanes
      where race_id = p_race_id and progress = v_top;
    end if; -- ничья или все стояли — победителя нет
  end if;

  update public.races
     set status = 'finished', finished_at = clock_timestamp(),
         winner_participant_id = v_winner, finish_reason = p_reason
   where id = p_race_id;

  if v_winner is not null then
    update public.participants set wins = wins + 1 where id = v_winner;
  end if;

  update public.rooms set status = 'results'
   where id = v_race.room_id and current_race_id = p_race_id and status = 'racing';
end $$;

-- ---------------------------------------------------------------------------
-- Ведущий: запустить заезд. Выбираются двое, кто бегал меньше всех
-- (при равенстве — кто раньше пришёл). p_rematch = те же двое, что в прошлый раз.
-- ---------------------------------------------------------------------------
create or replace function public.start_race(p_room_id uuid, p_rematch boolean default false)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := public._require_uid();
  v_room public.rooms;
  v_ids  uuid[];
  v_race public.races;
  v_n    int;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;
  if v_room.host_id <> v_uid then
    raise exception 'NOT_HOST';
  end if;
  if v_room.status = 'closed' then
    raise exception 'ROOM_CLOSED';
  end if;

  -- если прошлый заезд «завис» после истечения времени — закрываем его
  if v_room.status = 'racing' and v_room.current_race_id is not null then
    perform 1 from public.races
     where id = v_room.current_race_id and status = 'running' and ends_at <= clock_timestamp();
    if found then
      perform public._finish_race(v_room.current_race_id, 'time');
    end if;
    select * into v_room from public.rooms where id = p_room_id;
  end if;
  if v_room.status = 'racing' then
    raise exception 'RACE_IN_PROGRESS';
  end if;

  if p_rematch and v_room.current_race_id is not null then
    select array_agg(participant_id order by lane) into v_ids
    from public.race_lanes where race_id = v_room.current_race_id;
  end if;

  if v_ids is null or coalesce(array_length(v_ids, 1), 0) < 2 then
    select array_agg(id) into v_ids from (
      select id from public.participants
      where room_id = p_room_id
      order by races_count asc, joined_at asc, id
      limit 2
    ) s;
  end if;

  if v_ids is null or coalesce(array_length(v_ids, 1), 0) < 2 then
    raise exception 'NEED_TWO_PLAYERS';
  end if;

  select coalesce(max(number), 0) + 1 into v_n from public.races where room_id = p_room_id;

  insert into public.races (room_id, number, status, starts_at, ends_at)
  values (p_room_id, v_n, 'running',
          clock_timestamp() + interval '4 seconds',
          clock_timestamp() + interval '4 seconds' + make_interval(secs => v_room.race_seconds))
  returning * into v_race;

  insert into public.race_lanes (race_id, room_id, lane, participant_id)
  values (v_race.id, p_room_id, 1, v_ids[1]),
         (v_race.id, p_room_id, 2, v_ids[2]);

  update public.participants set races_count = races_count + 1 where id = any (v_ids);
  update public.rooms set status = 'racing', current_race_id = v_race.id where id = p_room_id;

  return to_jsonb(v_race);
end $$;

-- ---------------------------------------------------------------------------
-- Гонщик: отправить громкость крика. Сервер сам считает продвижение:
-- прогресс += громкость × 10 %/сек × время с прошлой отправки (не больше 0.5 сек).
-- p_seq растёт с каждой отправкой: повтор/устаревший запрос не засчитывается.
-- ---------------------------------------------------------------------------
create or replace function public.push_level(p_race_id uuid, p_level real, p_seq int)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := public._require_uid();
  v_race     public.races;
  v_lane     public.race_lanes;
  v_now      timestamptz := clock_timestamp();
  v_lvl      real;
  v_dt       double precision;
  v_progress real;
begin
  -- блокировка заезда сериализует отправки обоих гонщиков и финиш
  select * into v_race from public.races where id = p_race_id for update;
  if not found then
    raise exception 'RACE_NOT_FOUND';
  end if;

  select l.* into v_lane
  from public.race_lanes l
  join public.participants p on p.id = l.participant_id
  where l.race_id = p_race_id and p.user_id = v_uid
  for update of l;
  if not found then
    raise exception 'NOT_RACER';
  end if;

  if v_race.status <> 'running' then
    return jsonb_build_object('accepted', false, 'reason', 'finished', 'progress', v_lane.progress);
  end if;
  if v_now < v_race.starts_at then
    return jsonb_build_object('accepted', false, 'reason', 'not_started', 'progress', v_lane.progress);
  end if;
  if v_now >= v_race.ends_at then
    perform public._finish_race(p_race_id, 'time');
    return jsonb_build_object('accepted', false, 'reason', 'time_up', 'progress', v_lane.progress);
  end if;
  if v_lane.finished_at is not null then
    return jsonb_build_object('accepted', false, 'reason', 'finished', 'progress', v_lane.progress);
  end if;
  if p_seq is null or p_seq <= v_lane.last_seq then
    return jsonb_build_object('accepted', false, 'reason', 'duplicate', 'progress', v_lane.progress);
  end if;

  v_lvl := greatest(0, least(1, coalesce(p_level, 0)));
  if v_lvl < 0.08 then
    v_lvl := 0;
  end if;

  v_dt := least(0.5, greatest(0, extract(epoch from (
            v_now - greatest(coalesce(v_lane.last_push_at, v_race.starts_at), v_race.starts_at)))));
  v_progress := least(100, v_lane.progress + v_lvl * 10.0 * v_dt);

  update public.race_lanes
     set progress = v_progress,
         last_level = v_lvl,
         last_seq = p_seq,
         last_push_at = v_now,
         finished_at = case when v_progress >= 100 then v_now else null end
   where race_id = p_race_id and lane = v_lane.lane
  returning * into v_lane;

  if v_lane.finished_at is not null then
    perform public._finish_race(p_race_id, 'finish_line');
  end if;

  return jsonb_build_object('accepted', true, 'progress', v_lane.progress,
                            'finished', v_lane.finished_at is not null);
end $$;

-- ---------------------------------------------------------------------------
-- Любой участник или ведущий: закрыть заезд, если время вышло (идемпотентно)
-- ---------------------------------------------------------------------------
create or replace function public.tick_race(p_race_id uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := public._require_uid();
  v_race public.races;
begin
  select * into v_race from public.races where id = p_race_id for update;
  if not found then
    raise exception 'RACE_NOT_FOUND';
  end if;
  if not (public.is_room_host(v_race.room_id) or public.is_room_member(v_race.room_id)) then
    raise exception 'NOT_MEMBER';
  end if;
  if v_race.status = 'running' and clock_timestamp() >= v_race.ends_at then
    perform public._finish_race(p_race_id, 'time');
    return 'finished';
  end if;
  return v_race.status;
end $$;

-- ---------------------------------------------------------------------------
-- Ведущий: завершить игру (комната закрывается, новые гости не входят)
-- ---------------------------------------------------------------------------
create or replace function public.close_room(p_room_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := public._require_uid();
  v_room public.rooms;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;
  if v_room.host_id <> v_uid then
    raise exception 'NOT_HOST';
  end if;
  if v_room.status = 'closed' then
    return;
  end if;
  if v_room.current_race_id is not null then
    perform public._finish_race(v_room.current_race_id, 'cancelled');
  end if;
  update public.rooms set status = 'closed', closed_at = clock_timestamp() where id = p_room_id;
end $$;

-- ---------------------------------------------------------------------------
-- Ведущий: убрать гостя из комнаты (кроме того, кто прямо сейчас бежит)
-- ---------------------------------------------------------------------------
create or replace function public.kick_participant(p_participant_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := public._require_uid();
  v_p   public.participants;
begin
  select * into v_p from public.participants where id = p_participant_id;
  if not found then
    return;
  end if;
  if not public.is_room_host(v_p.room_id) then
    raise exception 'NOT_HOST';
  end if;
  perform 1 from public.race_lanes l join public.races r on r.id = l.race_id
   where l.participant_id = p_participant_id and r.status = 'running';
  if found then
    raise exception 'PLAYER_IS_RACING';
  end if;
  delete from public.participants where id = p_participant_id;
end $$;

-- ---------------------------------------------------------------------------
-- Права на функции
-- ---------------------------------------------------------------------------
revoke execute on function public._require_uid() from public, anon;
revoke execute on function public._finish_race(uuid, text) from public, anon, authenticated;
revoke execute on function public.create_room() from public, anon;
revoke execute on function public.join_room(text, text) from public, anon;
revoke execute on function public.room_state(text) from public, anon;
revoke execute on function public.start_race(uuid, boolean) from public, anon;
revoke execute on function public.push_level(uuid, real, int) from public, anon;
revoke execute on function public.tick_race(uuid) from public, anon;
revoke execute on function public.close_room(uuid) from public, anon;
revoke execute on function public.kick_participant(uuid) from public, anon;

grant execute on function public._require_uid() to authenticated;
grant execute on function public.create_room() to authenticated;
grant execute on function public.join_room(text, text) to authenticated;
grant execute on function public.room_state(text) to authenticated;
grant execute on function public.start_race(uuid, boolean) to authenticated;
grant execute on function public.push_level(uuid, real, int) to authenticated;
grant execute on function public.tick_race(uuid) to authenticated;
grant execute on function public.close_room(uuid) to authenticated;
grant execute on function public.kick_participant(uuid) to authenticated;
