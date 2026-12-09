// ДЕМОРЕЖИМ. Работает без Supabase: «база» лежит в localStorage этого браузера,
// изменения рассылаются между вкладками через BroadcastChannel.
// Ведущий — одна вкладка, каждый гость — отдельная вкладка (личность гостя
// хранится в sessionStorage вкладки и переживает обновление страницы).
// Правила повторяют SQL-функции из supabase/migrations.
import type {
  Backend, HostRoomSummary, Lane, Participant, PushResult, Race, Role, RoomState, RoomStatus,
} from './types';

interface DemoRoom {
  id: string; code: string; host_id: string; status: RoomStatus; current_race_id: string | null;
  race_seconds: number; guest_seq: number; created_at: string;
}
interface DemoParticipant extends Participant { room_id: string; user_id: string }
interface DemoDb { rooms: DemoRoom[]; participants: DemoParticipant[]; races: Race[]; lanes: Lane[] }

const DB_KEY = 'bebe-demo-db';
const MAX_SPEED = 10; // % трассы в секунду при максимальной громкости
const NOISE_GATE = 0.08;

const uuid = () => crypto.randomUUID();
const iso = (ms = Date.now()) => new Date(ms).toISOString();

function load(): DemoDb {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) return JSON.parse(raw) as DemoDb;
  } catch { /* пусто */ }
  return { rooms: [], participants: [], races: [], lanes: [] };
}
function save(db: DemoDb) {
  localStorage.setItem(DB_KEY, JSON.stringify(db));
}

const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('bebe-demo') : null;
type Msg = { type: 'change'; roomId: string } | { type: 'lane'; lane: Lane };
const localListeners = new Set<(m: Msg) => void>();
bc?.addEventListener('message', (e) => localListeners.forEach((l) => l(e.data as Msg)));
function emit(m: Msg) {
  bc?.postMessage(m);
  localListeners.forEach((l) => l(m));
}

/** Транзакция: блокировка между вкладками через Web Locks API */
async function tx<T>(fn: (db: DemoDb) => T): Promise<T> {
  const run = () => {
    const db = load();
    const res = fn(db);
    save(db);
    return res;
  };
  if (navigator.locks) return navigator.locks.request(DB_KEY, run);
  return run();
}

function fail(code: string): never {
  throw new Error(code);
}

function finishRace(db: DemoDb, raceId: string, reason: 'finish_line' | 'time' | 'cancelled') {
  const race = db.races.find((r) => r.id === raceId);
  if (!race || race.status !== 'running') return;
  const lanes = db.lanes.filter((l) => l.race_id === raceId);
  let winner: string | null = null;
  if (reason === 'finish_line') {
    winner = lanes.filter((l) => l.finished_at).sort((a, b) => (a.finished_at! < b.finished_at! ? -1 : 1))[0]?.participant_id ?? null;
  } else if (reason === 'time') {
    const top = Math.max(...lanes.map((l) => l.progress));
    const leaders = lanes.filter((l) => l.progress === top);
    if (top > 0 && leaders.length === 1) winner = leaders[0].participant_id;
  }
  Object.assign(race, { status: 'finished', finished_at: iso(), winner_participant_id: winner, finish_reason: reason });
  if (winner) db.participants.find((p) => p.id === winner)!.wins++;
  const room = db.rooms.find((r) => r.id === race.room_id);
  if (room && room.current_race_id === raceId && room.status === 'racing') room.status = 'results';
}

function myId(role: Role): string {
  const store = role === 'host' ? localStorage : sessionStorage;
  const key = role === 'host' ? 'bebe-demo-host' : 'bebe-demo-guest';
  return store.getItem(key) ?? '';
}

export function createDemoBackend(role: Role): Backend {
  const uid = () => {
    const id = myId(role);
    if (!id) fail('NOT_AUTHENTICATED');
    return id;
  };

  return {
    mode: 'demo',
    role,

    async getHostUser() {
      const id = localStorage.getItem('bebe-demo-host');
      return id ? { id, email: localStorage.getItem('bebe-demo-host-email') } : null;
    },
    async hostSignIn(email) {
      localStorage.setItem('bebe-demo-host', localStorage.getItem('bebe-demo-host') ?? uuid());
      localStorage.setItem('bebe-demo-host-email', email);
    },
    async hostSignUp(email) {
      localStorage.setItem('bebe-demo-host', uuid());
      localStorage.setItem('bebe-demo-host-email', email);
      return { needsConfirm: false };
    },
    async hostSignOut() {
      localStorage.removeItem('bebe-demo-host');
    },
    async listMyRooms() {
      const me = myId('host');
      return load().rooms.filter((r) => r.host_id === me && r.status !== 'closed')
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
        .map(({ id, code, status, created_at }) => ({ id, code, status, created_at }) as HostRoomSummary);
    },
    async createRoom() {
      const me = uid();
      return tx((db) => {
        const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let code = '';
        do {
          code = Array.from({ length: 6 }, () => A[Math.floor(Math.random() * A.length)]).join('');
        } while (db.rooms.some((r) => r.code === code));
        const room: DemoRoom = {
          id: uuid(), code, host_id: me, status: 'lobby', current_race_id: null, race_seconds: 45, guest_seq: 0, created_at: iso(),
        };
        db.rooms.push(room);
        return { id: room.id, code, status: room.status, created_at: room.created_at };
      });
    },
    async startRace(roomId, rematch) {
      const me = uid();
      await tx((db) => {
        const room = db.rooms.find((r) => r.id === roomId) ?? fail('ROOM_NOT_FOUND');
        if (room.host_id !== me) fail('NOT_HOST');
        if (room.status === 'closed') fail('ROOM_CLOSED');
        if (room.status === 'racing' && room.current_race_id) {
          const cur = db.races.find((r) => r.id === room.current_race_id);
          if (cur && cur.status === 'running' && Date.parse(cur.ends_at) <= Date.now()) finishRace(db, cur.id, 'time');
        }
        if (room.status === 'racing') fail('RACE_IN_PROGRESS');
        let ids: string[] = [];
        if (rematch && room.current_race_id) {
          ids = db.lanes.filter((l) => l.race_id === room.current_race_id).sort((a, b) => a.lane - b.lane).map((l) => l.participant_id);
        }
        if (ids.length < 2) {
          ids = db.participants.filter((p) => p.room_id === roomId)
            .sort((a, b) => a.races_count - b.races_count || (a.joined_at < b.joined_at ? -1 : 1))
            .slice(0, 2).map((p) => p.id);
        }
        if (ids.length < 2) fail('NEED_TWO_PLAYERS');
        const start = Date.now() + 4000;
        const race: Race = {
          id: uuid(), room_id: roomId, number: db.races.filter((r) => r.room_id === roomId).length + 1, status: 'running',
          starts_at: iso(start), ends_at: iso(start + room.race_seconds * 1000), finished_at: null,
          winner_participant_id: null, finish_reason: null,
        };
        db.races.push(race);
        ids.forEach((pid, i) => {
          db.lanes.push({
            race_id: race.id, room_id: roomId, lane: (i + 1) as 1 | 2, participant_id: pid, progress: 0, last_level: 0,
            last_seq: 0, last_push_at: null, finished_at: null,
          });
          db.participants.find((p) => p.id === pid)!.races_count++;
        });
        room.status = 'racing';
        room.current_race_id = race.id;
      });
      emit({ type: 'change', roomId });
    },
    async closeRoom(roomId) {
      const me = uid();
      await tx((db) => {
        const room = db.rooms.find((r) => r.id === roomId) ?? fail('ROOM_NOT_FOUND');
        if (room.host_id !== me) fail('NOT_HOST');
        if (room.current_race_id) finishRace(db, room.current_race_id, 'cancelled');
        room.status = 'closed';
      });
      emit({ type: 'change', roomId });
    },
    async kick(participantId) {
      const me = uid();
      const roomId = await tx((db) => {
        const p = db.participants.find((x) => x.id === participantId);
        if (!p) return null;
        const room = db.rooms.find((r) => r.id === p.room_id)!;
        if (room.host_id !== me) fail('NOT_HOST');
        const racing = db.lanes.some((l) => l.participant_id === participantId && db.races.find((r) => r.id === l.race_id)?.status === 'running');
        if (racing) fail('PLAYER_IS_RACING');
        db.participants = db.participants.filter((x) => x.id !== participantId);
        db.lanes = db.lanes.filter((l) => l.participant_id !== participantId);
        return p.room_id;
      });
      if (roomId) emit({ type: 'change', roomId });
    },

    async ensureGuest() {
      if (!sessionStorage.getItem('bebe-demo-guest')) sessionStorage.setItem('bebe-demo-guest', uuid());
    },
    async joinRoom(code, name) {
      const me = uid();
      const roomId = await tx((db) => {
        const room = db.rooms.find((r) => r.code === code.trim().toUpperCase()) ?? fail('ROOM_NOT_FOUND');
        const clean = name.trim().slice(0, 24);
        const existing = db.participants.find((p) => p.room_id === room.id && p.user_id === me);
        if (existing) {
          if (clean) existing.name = clean;
          return room.id;
        }
        if (room.status === 'closed') fail('ROOM_CLOSED');
        room.guest_seq++;
        db.participants.push({
          id: uuid(), room_id: room.id, user_id: me, name: clean || `Гость ${room.guest_seq}`, races_count: 0, wins: 0, joined_at: iso(),
        });
        return room.id;
      });
      emit({ type: 'change', roomId });
    },
    async pushLevel(raceId, level, seq) {
      const me = uid();
      let changedRoom: string | null = null;
      let laneOut: Lane | null = null;
      const res = await tx((db): PushResult => {
        const race = db.races.find((r) => r.id === raceId) ?? fail('RACE_NOT_FOUND');
        const lane = db.lanes.find((l) => l.race_id === raceId && db.participants.find((p) => p.id === l.participant_id)?.user_id === me)
          ?? fail('NOT_RACER');
        const now = Date.now();
        if (race.status !== 'running') return { accepted: false, reason: 'finished', progress: lane.progress };
        if (now < Date.parse(race.starts_at)) return { accepted: false, reason: 'not_started', progress: lane.progress };
        if (now >= Date.parse(race.ends_at)) {
          finishRace(db, raceId, 'time');
          changedRoom = race.room_id;
          return { accepted: false, reason: 'time_up', progress: lane.progress };
        }
        if (lane.finished_at) return { accepted: false, reason: 'finished', progress: lane.progress };
        if (seq <= lane.last_seq) return { accepted: false, reason: 'duplicate', progress: lane.progress };
        let lvl = Math.max(0, Math.min(1, level || 0));
        if (lvl < NOISE_GATE) lvl = 0;
        const since = Math.max(Date.parse(lane.last_push_at ?? race.starts_at), Date.parse(race.starts_at));
        const dt = Math.min(0.5, Math.max(0, (now - since) / 1000));
        lane.progress = Math.min(100, lane.progress + lvl * MAX_SPEED * dt);
        lane.last_level = lvl;
        lane.last_seq = seq;
        lane.last_push_at = iso(now);
        if (lane.progress >= 100) {
          lane.finished_at = iso(now);
          finishRace(db, raceId, 'finish_line');
          changedRoom = race.room_id;
        }
        laneOut = { ...lane };
        return { accepted: true, progress: lane.progress, finished: !!lane.finished_at };
      });
      if (laneOut) emit({ type: 'lane', lane: laneOut });
      if (changedRoom) emit({ type: 'change', roomId: changedRoom });
      return res;
    },

    async roomState(code): Promise<RoomState> {
      const me = myId(role);
      if (!me) fail('NOT_AUTHENTICATED');
      const db = load();
      const room = db.rooms.find((r) => r.code === code.trim().toUpperCase()) ?? fail('ROOM_NOT_FOUND');
      const isHost = room.host_id === me;
      const mine = db.participants.find((p) => p.room_id === room.id && p.user_id === me);
      if (!isHost && !mine) return { server_now: iso(), joined: false, is_host: false, room: { code: room.code, status: room.status } };
      const race = db.races.find((r) => r.id === room.current_race_id) ?? null;
      return {
        server_now: iso(),
        joined: true,
        is_host: isHost,
        me: mine ? { id: mine.id, name: mine.name } : null,
        room: {
          id: room.id, code: room.code, status: room.status, current_race_id: room.current_race_id,
          race_seconds: room.race_seconds, created_at: room.created_at,
        },
        participants: db.participants.filter((p) => p.room_id === room.id)
          .map(({ id, name, races_count, wins, joined_at }) => ({ id, name, races_count, wins, joined_at })),
        race,
        lanes: race ? db.lanes.filter((l) => l.race_id === race.id).sort((a, b) => a.lane - b.lane) : [],
      };
    },
    async tickRace(raceId) {
      let roomId: string | null = null;
      await tx((db) => {
        const race = db.races.find((r) => r.id === raceId);
        if (race && race.status === 'running' && Date.now() >= Date.parse(race.ends_at)) {
          finishRace(db, raceId, 'time');
          roomId = race.room_id;
        }
      });
      if (roomId) emit({ type: 'change', roomId });
    },

    subscribe(roomId, h) {
      const listener = (m: Msg) => {
        if (m.type === 'lane' && m.lane.room_id === roomId) h.onLane(m.lane);
        if (m.type === 'change' && m.roomId === roomId) h.onChange();
      };
      localListeners.add(listener);
      setTimeout(() => h.onStatus(true), 0);
      return () => {
        localListeners.delete(listener);
      };
    },
  };
}
