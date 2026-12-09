export type RoomStatus = 'lobby' | 'racing' | 'results' | 'closed';
export type Role = 'host' | 'guest';

export interface Room {
  id: string;
  code: string;
  status: RoomStatus;
  current_race_id: string | null;
  race_seconds: number;
  created_at: string;
}

export interface Participant {
  id: string;
  name: string;
  races_count: number;
  wins: number;
  joined_at: string;
}

export interface Race {
  id: string;
  room_id: string;
  number: number;
  status: 'running' | 'finished';
  starts_at: string;
  ends_at: string;
  finished_at: string | null;
  winner_participant_id: string | null;
  finish_reason: 'finish_line' | 'time' | 'cancelled' | null;
}

export interface Lane {
  race_id: string;
  room_id: string;
  lane: 1 | 2;
  participant_id: string;
  progress: number;
  last_level: number;
  last_seq: number;
  last_push_at: string | null;
  finished_at: string | null;
}

/** Ответ room_state для не-участника: только код и статус */
export interface RoomStatePreview {
  server_now: string;
  joined: false;
  is_host: false;
  room: { code: string; status: RoomStatus };
}

export interface RoomStateFull {
  server_now: string;
  joined: true;
  is_host: boolean;
  me: { id: string; name: string } | null;
  room: Room;
  participants: Participant[];
  race: Race | null;
  lanes: Lane[];
}

export type RoomState = RoomStatePreview | RoomStateFull;

export interface PushResult {
  accepted: boolean;
  reason?: 'not_started' | 'time_up' | 'finished' | 'duplicate';
  progress: number;
  finished?: boolean;
}

export interface HostUser {
  id: string;
  email: string | null;
}

export interface HostRoomSummary {
  id: string;
  code: string;
  status: RoomStatus;
  created_at: string;
}

export interface SubscribeHandlers {
  onLane: (lane: Lane) => void;
  onChange: () => void;
  onStatus: (connected: boolean) => void;
}

export interface Backend {
  mode: 'supabase' | 'demo';
  role: Role;
  // ведущий
  getHostUser(): Promise<HostUser | null>;
  hostSignIn(email: string, password: string): Promise<void>;
  hostSignUp(email: string, password: string): Promise<{ needsConfirm: boolean }>;
  hostSignOut(): Promise<void>;
  listMyRooms(): Promise<HostRoomSummary[]>;
  createRoom(): Promise<HostRoomSummary>;
  startRace(roomId: string, rematch: boolean): Promise<void>;
  closeRoom(roomId: string): Promise<void>;
  kick(participantId: string): Promise<void>;
  // гость
  ensureGuest(): Promise<void>;
  joinRoom(code: string, name: string): Promise<void>;
  pushLevel(raceId: string, level: number, seq: number): Promise<PushResult>;
  // общее
  roomState(code: string): Promise<RoomState>;
  tickRace(raceId: string): Promise<void>;
  subscribe(roomId: string, h: SubscribeHandlers): () => void;
}

export const LANE_COLORS = {
  1: { name: 'Розовая', main: '#FF4FA3', dark: '#C2186E', soft: '#FFD6EA' },
  2: { name: 'Голубая', main: '#2F8BFF', dark: '#1554B8', soft: '#D3E6FF' },
} as const;
