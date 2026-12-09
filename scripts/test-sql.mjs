// Проверка миграций и игровой логики на настоящем Postgres (PGlite, WASM)
// без Supabase. Эмулирует схему auth, роли anon/authenticated и JWT-claims,
// как это делает Supabase/PostgREST.
//   npm run test:sql
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const db = new PGlite();
let failed = 0;
let passed = 0;
const ok = (cond, msg) => {
  if (cond) { passed++; console.log('  ✓ ' + msg); }
  else { failed++; console.log('  ✗ ' + msg); }
};

await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
  grant usage on schema public, auth to anon, authenticated;
  grant execute on all functions in schema auth to anon, authenticated;
  create publication supabase_realtime;
`);

const dir = 'supabase/migrations';
for (const f of readdirSync(dir).sort()) {
  await db.exec(readFileSync(join(dir, f), 'utf8'));
  console.log('Миграция применена: ' + f);
}

const HOST = '00000000-0000-0000-0000-00000000000a';
const G1 = '00000000-0000-0000-0000-000000000001';
const G2 = '00000000-0000-0000-0000-000000000002';
const G3 = '00000000-0000-0000-0000-000000000003';
const STRANGER = '00000000-0000-0000-0000-000000000009';
await db.exec(`insert into auth.users values ('${HOST}'),('${G1}'),('${G2}'),('${G3}'),('${STRANGER}')`);

// выполнить запрос от имени пользователя (как PostgREST: role + jwt claims)
async function as(uid, sql, params = [], anon = true) {
  const claims = uid ? JSON.stringify({ sub: uid, role: 'authenticated', is_anonymous: anon }) : '';
  await db.exec(`reset role; select set_config('request.jwt.claims', '${claims}', false); set role ${uid ? 'authenticated' : 'anon'};`);
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec('reset role;');
  }
}
async function expectErr(p, code, msg) {
  try { await p; ok(false, msg + ' (ошибки не было)'); }
  catch (e) { ok(String(e.message).includes(code), `${msg} → ${code}` + (String(e.message).includes(code) ? '' : ' (получено: ' + e.message + ')')); }
}
const one = (r) => Object.values(r.rows[0])[0];

console.log('\nВедущий и комната');
await expectErr(as(G1, 'select public.create_room()'), 'HOST_ONLY', 'анонимный гость не может создать комнату');
await expectErr(as(null, 'select public.create_room()'), 'permission denied', 'без входа функция недоступна');
const room = (await as(HOST, 'select * from public.create_room()', [], false)).rows[0];
ok(/^[A-Z0-9]{6}$/.test(room.code), 'код комнаты из 6 символов: ' + room.code);

console.log('\nВход гостей');
const st0 = one(await as(G1, 'select public.room_state($1)', [room.code]));
ok(st0.joined === false && st0.room.status === 'lobby' && !st0.participants, 'не-участник видит только код и статус');
await expectErr(as(G1, 'select public.room_state($1)', ['ZZZZZZ']), 'ROOM_NOT_FOUND', 'неверный код');
const j1 = one(await as(G1, 'select public.join_room($1, $2)', [room.code.toLowerCase(), '']));
ok(j1.name === 'Гость 1', 'пустое имя → «Гость 1»');
const j1b = one(await as(G1, 'select public.join_room($1, $2)', [room.code, '']));
ok(j1b.rejoined === true && j1b.participant_id === j1.participant_id, 'повторный вход той же сессией не создаёт дубликат');
const j2 = one(await as(G2, 'select public.join_room($1, $2)', [room.code, '  Маша  ']));
ok(j2.name === 'Маша', 'имя обрезано и сохранено');
const cnt = (await db.query('select count(*)::int c from public.participants')).rows[0].c;
ok(cnt === 2, 'в комнате ровно 2 участника');

console.log('\nRLS');
ok((await as(STRANGER, 'select * from public.rooms')).rows.length === 0, 'посторонний не видит комнату');
ok((await as(STRANGER, 'select * from public.participants')).rows.length === 0, 'посторонний не видит участников');
ok((await as(G1, 'select * from public.participants')).rows.length === 2, 'участник видит участников своей комнаты');
ok((await as(HOST, 'select * from public.rooms', [], false)).rows.length === 1, 'ведущий видит свою комнату');
await expectErr(as(G1, `update public.participants set wins = 99`), 'permission denied', 'гость не может напрямую менять таблицы');
await expectErr(as(G1, `insert into public.participants(room_id,user_id,name) values ('${room.id}','${G3}','x')`), 'permission denied', 'гость не может вставить участника напрямую');
await expectErr(as(G1, `select public._finish_race('${room.id}', 'time')`), 'permission denied', 'внутренняя функция _finish_race недоступна клиентам');

console.log('\nУправление игрой');
await expectErr(as(G1, 'select public.start_race($1)', [room.id]), 'NOT_HOST', 'гость не может запустить заезд');
const race = one(await as(HOST, 'select public.start_race($1)', [room.id], false));
ok(race.status === 'running', 'ведущий запустил заезд №' + race.number);
await expectErr(as(HOST, 'select public.start_race($1)', [room.id], false), 'RACE_IN_PROGRESS', 'второй старт во время заезда запрещён');

// поздний гость
const j3 = one(await as(G3, 'select public.join_room($1, $2)', [room.code, 'Опоздун']));
ok(!!j3.participant_id, 'гость может войти во время заезда (ждёт следующего)');
await expectErr(as(G3, 'select public.push_level($1, 1, 1)', [race.id]), 'NOT_RACER', 'не-гонщик не может бежать');

const r0 = one(await as(G1, 'select public.push_level($1, 1, 1)', [race.id]));
ok(r0.accepted === false && r0.reason === 'not_started', 'до конца отсчёта крик не засчитывается');

// перематываем время: старт был 2 секунды назад
await db.exec(`update public.races set starts_at = now() - interval '2 s', ends_at = now() + interval '40 s' where id = '${race.id}'`);
const r1 = one(await as(G1, 'select public.push_level($1, 1, 10)', [race.id]));
ok(r1.accepted === true && r1.progress > 4.9 && r1.progress <= 5.01, `крик засчитан, dt ограничен 0.5с → прогресс ${r1.progress.toFixed(2)}`);
const r1dup = one(await as(G1, 'select public.push_level($1, 1, 10)', [race.id]));
ok(r1dup.accepted === false && r1dup.reason === 'duplicate', 'повторная отправка с тем же seq не засчитана');
const r1old = one(await as(G1, 'select public.push_level($1, 1, 5)', [race.id]));
ok(r1old.reason === 'duplicate', 'устаревший seq не засчитан');
const r2 = one(await as(G2, 'select public.push_level($1, 0.05, 3)', [race.id]));
ok(r2.accepted === true && r2.progress === 0, 'шёпот ниже порога шума не двигает козу');
const r3 = one(await as(G2, 'select public.push_level($1, 50, 4)', [race.id]));
ok(r3.progress <= 5.01, 'громкость больше 1 обрезается (защита от читов)');

// почти у финиша
await db.exec(`update public.race_lanes set progress = 99.9, last_push_at = now() - interval '0.3 s' where race_id = '${race.id}'`);
const fin = one(await as(G2, 'select public.push_level($1, 1, 100)', [race.id]));
ok(fin.finished === true && fin.progress === 100, 'Маша добежала до финиша');
const late = one(await as(G1, 'select public.push_level($1, 1, 200)', [race.id]));
ok(late.accepted === false && late.reason === 'finished', 'после финиша соперника крик не засчитывается');
let s = one(await as(G1, 'select public.room_state($1)', [room.code]));
const winner = s.participants.find((p) => p.id === s.race.winner_participant_id);
ok(s.room.status === 'results' && winner?.name === 'Маша' && winner.wins === 1, 'победитель — Маша, 1 победа');
ok(s.participants.filter((p) => p.wins > 0).length === 1, 'победа засчитана ровно один раз');

console.log('\nСледующий заезд и таймер');
const race2 = one(await as(HOST, 'select public.start_race($1)', [room.id], false));
s = one(await as(HOST, 'select public.room_state($1)', [room.code], false));
const racers2 = s.lanes.map((l) => s.participants.find((p) => p.id === l.participant_id).name);
ok(racers2.includes('Опоздун'), 'опоздавший попал в следующий заезд: ' + racers2.join(' vs '));
await db.exec(`update public.races set starts_at = now() - interval '50 s', ends_at = now() - interval '1 s' where id = '${race2.id}'`);
await db.exec(`update public.race_lanes set progress = 30 where race_id = '${race2.id}' and lane = 1`);
await expectErr(as(STRANGER, 'select public.tick_race($1)', [race2.id]), 'NOT_MEMBER', 'посторонний не может трогать заезд');
const t1 = one(await as(G3, 'select public.tick_race($1)', [race2.id]));
const t2 = one(await as(HOST, 'select public.tick_race($1)', [race2.id], false));
ok(t1 === 'finished' && t2 === 'finished', 'заезд завершён по времени (повторный tick безопасен)');
s = one(await as(HOST, 'select public.room_state($1)', [room.code], false));
ok(s.race.finish_reason === 'time' && s.race.winner_participant_id === s.lanes[0].participant_id, 'по времени побеждает тот, кто дальше');
const totalWins = s.participants.reduce((a, p) => a + p.wins, 0);
ok(totalWins === 2, 'всего 2 победы за 2 заезда');

console.log('\nРеванш, удаление и закрытие');
const race3 = one(await as(HOST, 'select public.start_race($1, true)', [room.id], false));
s = one(await as(HOST, 'select public.room_state($1)', [room.code], false));
const prevLanes = (await db.query(`select string_agg(participant_id::text, ',' order by lane) a from public.race_lanes where race_id='${race2.id}'`)).rows[0].a;
ok(prevLanes === s.lanes.map((l) => l.participant_id).join(','), 'реванш — те же гонщики');
await expectErr(as(HOST, 'select public.kick_participant($1)', [s.lanes[0].participant_id], false), 'PLAYER_IS_RACING', 'нельзя удалить бегущего гонщика');
await expectErr(as(G1, 'select public.close_room($1)', [room.id]), 'NOT_HOST', 'гость не может закрыть комнату');
await as(HOST, 'select public.close_room($1)', [room.id], false);
s = one(await as(G1, 'select public.room_state($1)', [room.code]));
ok(s.room.status === 'closed', 'комната закрыта, участник видит итог');
const r3s = (await db.query(`select status, finish_reason from public.races where id='${race3.id}'`)).rows[0];
ok(r3s.status === 'finished' && r3s.finish_reason === 'cancelled', 'идущий заезд отменён при закрытии');
await expectErr(as(STRANGER, 'select public.join_room($1, $2)', [room.code, 'x']), 'ROOM_CLOSED', 'в закрытую комнату нельзя войти');
const back = one(await as(G1, 'select public.join_room($1, $2)', [room.code, '']));
ok(back.rejoined === true, 'старый участник после обновления страницы восстанавливается даже в закрытой комнате');

console.log(`\nИтого: ${passed} проверок прошло, ${failed} не прошло`);
process.exit(failed ? 1 : 0);
