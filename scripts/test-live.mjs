// Проверка игры на НАСТОЯЩЕМ проекте Supabase из .env.local.
//   npm run test:live
// Без HOST_EMAIL/HOST_PASSWORD проверяется только гостевая часть.
// С ними — полный цикл: комната → 2 гостя → Realtime → заезд → победитель → закрытие.
//   $env:HOST_EMAIL='...'; $env:HOST_PASSWORD='...'; npm run test:live
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync('.env.local', 'utf8').split(/\r?\n/).filter((l) => /^\s*[A-Z_]+=/.test(l))
    .map((l) => [l.split('=')[0].trim(), l.slice(l.indexOf('=') + 1).trim()]),
);
const URL = env.VITE_SUPABASE_URL;
const KEY = env.VITE_SUPABASE_ANON_KEY;
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
const mk = () => createClient(URL, KEY, { auth: { storage: mem(), persistSession: true, autoRefreshToken: false } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0, failed = 0;
const ok = (c, m) => { c ? passed++ : failed++; console.log(`  ${c ? '✓' : '✗'} ${m}`); };
const rpc = async (c, fn, args) => { const { data, error } = await c.rpc(fn, args); if (error) throw new Error(error.message); return data; };
const expectErr = async (p, code, m) => { try { await p; ok(false, m + ' (ошибки нет)'); } catch (e) { ok(e.message.includes(code), `${m} → ${e.message.includes(code) ? code : e.message}`); } };

console.log('Проект: ' + URL);
console.log('\nГости (Anonymous Auth)');
const g1 = mk(), g2 = mk();
const a1 = await g1.auth.signInAnonymously();
const a2 = await g2.auth.signInAnonymously();
ok(!a1.error && !a2.error, 'две отдельные анонимные сессии' + (a1.error ? ': ' + a1.error.message : ''));
ok(a1.data.user?.id !== a2.data.user?.id, 'у гостей разные user_id');
await expectErr(rpc(g1, 'room_state', { p_code: 'ZZZZZZ' }), 'ROOM_NOT_FOUND', 'неверный код комнаты');
await expectErr(rpc(g1, 'create_room'), 'HOST_ONLY', 'гость не может создать комнату');
const ins = await g1.from('rooms').insert({ code: 'AAAAAA', host_id: a1.data.user.id });
ok(!!ins.error, 'гость не может писать в таблицы напрямую');

const email = process.env.HOST_EMAIL, password = process.env.HOST_PASSWORD;
if (!email || !password) {
  console.log('\n(HOST_EMAIL/HOST_PASSWORD не заданы — полный цикл с ведущим пропущен)');
} else {
  console.log('\nВедущий и полный цикл');
  const h = mk();
  const li = await h.auth.signInWithPassword({ email, password });
  ok(!li.error, 'вход ведущего' + (li.error ? ': ' + li.error.message : ''));
  if (li.error) process.exit(1);
  const room = await rpc(h, 'create_room');
  const r = Array.isArray(room) ? room[0] : room;
  ok(/^[A-Z0-9]{6}$/.test(r.code), 'комната создана: ' + r.code);

  // Realtime: ведущий подписывается и считает события
  await h.realtime.setAuth(li.data.session.access_token);
  const events = { participants: 0, race_lanes: 0, races: 0, rooms: 0 };
  const ch = h.channel('test-' + r.id);
  for (const t of Object.keys(events)) {
    ch.on('postgres_changes', { event: '*', schema: 'public', table: t, filter: `${t === 'rooms' ? 'id' : 'room_id'}=eq.${r.id}` }, () => events[t]++);
  }
  const subStatus = await new Promise((res) => { ch.subscribe((s) => { if (s !== 'CLOSED') res(s); }); setTimeout(() => res('TIMEOUT'), 10000); });
  ok(subStatus === 'SUBSCRIBED', 'Realtime-подписка ведущего: ' + subStatus);
  await sleep(500);

  const j1 = await rpc(g1, 'join_room', { p_code: r.code, p_name: 'Тест-Маша' });
  const j1b = await rpc(g1, 'join_room', { p_code: r.code, p_name: '' });
  ok(j1b.participant_id === j1.participant_id, 'повторный вход той же сессией — без дубликата');
  const j2 = await rpc(g2, 'join_room', { p_code: r.code, p_name: '' });
  ok(/^Гость \d+$/.test(j2.name), 'гость без имени: ' + j2.name);
  let st = await rpc(h, 'room_state', { p_code: r.code });
  ok(st.participants.length === 2, 'в комнате 2 участника');
  const stranger = mk(); await stranger.auth.signInAnonymously();
  ok((await stranger.from('participants').select('id').eq('room_id', r.id)).data?.length === 0, 'RLS: посторонний не видит участников');
  await expectErr(rpc(g1, 'start_race', { p_room_id: r.id }), 'NOT_HOST', 'гость не может запустить заезд');

  const race = await rpc(h, 'start_race', { p_room_id: r.id, p_rematch: false });
  ok(race.status === 'running', 'заезд запущен');
  const early = await rpc(g1, 'push_level', { p_race_id: race.id, p_level: 1, p_seq: 1 });
  ok(early.reason === 'not_started', 'крик во время отсчёта не засчитан');
  await sleep(Date.parse(race.starts_at) - Date.now() + 300);

  let seq = 1, res;
  const t0 = Date.now();
  do {
    seq++;
    res = await rpc(g1, 'push_level', { p_race_id: race.id, p_level: 1, p_seq: seq });
    if (seq % 3 === 0) await rpc(g2, 'push_level', { p_race_id: race.id, p_level: 0.3, p_seq: seq });
    await sleep(140);
  } while (!res.finished && res.accepted && Date.now() - t0 < 20000);
  ok(res.finished, `Тест-Маша добежала за ${((Date.now() - t0) / 1000).toFixed(1)} с`);
  const dup = await rpc(g1, 'push_level', { p_race_id: race.id, p_level: 1, p_seq: seq });
  ok(!dup.accepted, 'после финиша/повтор — не засчитано');
  st = await rpc(g2, 'room_state', { p_code: r.code });
  const win = st.participants.find((p) => p.id === st.race.winner_participant_id);
  ok(st.room.status === 'results' && win?.name === 'Тест-Маша' && win.wins === 1, 'гость видит победителя, 1 победа');

  await sleep(1500);
  ok(events.participants >= 2, `Realtime: участники (${events.participants})`);
  ok(events.race_lanes >= 10, `Realtime: движение коз (${events.race_lanes} событий)`);
  ok(events.races >= 1 && events.rooms >= 1, `Realtime: заезд/комната (${events.races}/${events.rooms})`);

  await expectErr(rpc(g1, 'close_room', { p_room_id: r.id }), 'NOT_HOST', 'гость не может закрыть комнату');
  await rpc(h, 'close_room', { p_room_id: r.id });
  await expectErr(rpc(stranger, 'join_room', { p_code: r.code, p_name: 'x' }), 'ROOM_CLOSED', 'в закрытую комнату не войти');
  st = await rpc(g1, 'room_state', { p_code: r.code });
  ok(st.room.status === 'closed', 'гость видит, что игра завершена');
  h.removeChannel(ch);
}
console.log(`\nИтого: ${passed} прошло, ${failed} не прошло`);
process.exit(failed ? 1 : 0);
