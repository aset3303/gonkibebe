import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from './config';
import type { Backend, HostRoomSummary, Lane, PushResult, Role, RoomState } from './types';

// У ведущего и гостя разные хранилища сессии: на одном ноутбуке можно
// открыть экран ведущего и (для теста) гостевую вкладку, и они не перебьют друг друга.
const clients: Partial<Record<Role, SupabaseClient>> = {};
function client(role: Role): SupabaseClient {
  if (!clients[role]) {
    clients[role] = createClient(config.supabaseUrl, config.supabaseKey, {
      auth: {
        storageKey: role === 'host' ? 'bebe-host-auth' : 'bebe-guest-auth',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: role === 'host',
      },
      realtime: { params: { eventsPerSecond: 30 } },
    });
  }
  return clients[role]!;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function check<T>(res: { data: T; error: any }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export function createSupabaseBackend(role: Role): Backend {
  const sb = client(role);

  return {
    mode: 'supabase',
    role,

    async getHostUser() {
      const { data } = await sb.auth.getSession();
      const u = data.session?.user;
      if (!u || u.is_anonymous) return null;
      return { id: u.id, email: u.email ?? null };
    },
    async hostSignIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw new Error(error.message);
    },
    async hostSignUp(email, password) {
      const res = await sb.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin + '/host' } });
      if (res.error) throw new Error(res.error.message);
      const data = res.data;
      return { needsConfirm: !data.session };
    },
    async hostSignOut() {
      await sb.auth.signOut();
    },
    async listMyRooms() {
      const { data: s } = await sb.auth.getSession();
      const uid = s.session?.user.id;
      if (!uid) return [];
      const rows = check(
        await sb
          .from('rooms')
          .select('id, code, status, created_at')
          .eq('host_id', uid)
          .neq('status', 'closed')
          .order('created_at', { ascending: false })
          .limit(10),
      );
      return (rows ?? []) as HostRoomSummary[];
    },
    async createRoom() {
      const r = check(await sb.rpc('create_room'));
      const row = (Array.isArray(r) ? r[0] : r) as HostRoomSummary;
      return row;
    },
    async startRace(roomId, rematch) {
      check(await sb.rpc('start_race', { p_room_id: roomId, p_rematch: rematch }));
    },
    async closeRoom(roomId) {
      check(await sb.rpc('close_room', { p_room_id: roomId }));
    },
    async kick(participantId) {
      check(await sb.rpc('kick_participant', { p_participant_id: participantId }));
    },

    async ensureGuest() {
      const { data } = await sb.auth.getSession();
      if (data.session) return;
      const { error } = await sb.auth.signInAnonymously();
      if (error) throw new Error(error.message);
    },
    async joinRoom(code, name) {
      check(await sb.rpc('join_room', { p_code: code, p_name: name }));
    },
    async pushLevel(raceId, level, seq) {
      return check(await sb.rpc('push_level', { p_race_id: raceId, p_level: level, p_seq: seq })) as PushResult;
    },

    async roomState(code) {
      return check(await sb.rpc('room_state', { p_code: code })) as RoomState;
    },
    async tickRace(raceId) {
      check(await sb.rpc('tick_race', { p_race_id: raceId }));
    },

    subscribe(roomId, h) {
      let closed = false;
      const channel = sb.channel(`room-${roomId}-${Math.random().toString(36).slice(2, 8)}`);
      const f = (col: string) => `${col}=eq.${roomId}`;
      channel
        .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms', filter: f('id') }, () => h.onChange())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'participants', filter: f('room_id') }, () => h.onChange())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'races', filter: f('room_id') }, () => h.onChange())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'race_lanes', filter: f('room_id') }, (p) => {
          if (p.eventType === 'DELETE') h.onChange();
          else h.onLane(p.new as Lane);
        });

      (async () => {
        const { data } = await sb.auth.getSession();
        if (data.session) await sb.realtime.setAuth(data.session.access_token);
        if (closed) return;
        channel.subscribe((status) => {
          if (closed) return;
          h.onStatus(status === 'SUBSCRIBED');
          if (status === 'SUBSCRIBED') h.onChange(); // после переподключения — свежие данные из базы
        });
      })();

      return () => {
        closed = true;
        sb.removeChannel(channel);
      };
    },
  };
}
