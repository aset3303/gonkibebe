import { useCallback, useEffect, useRef, useState } from 'react';
import type { Backend, Lane, RoomState, RoomStateFull } from './types';

export interface RoomHook {
  state: RoomState | null;
  error: unknown;
  /** realtime подписан, браузер онлайн и последний запрос к базе успешен */
  connected: boolean;
  /** серверное время в мс (по смещению часов, измеренному при загрузке) */
  serverNow: () => number;
  reload: () => Promise<void>;
}

/**
 * Загружает состояние комнаты из базы, подписывается на Realtime и
 * перезапрашивает актуальное состояние после переподключения, возврата во вкладку
 * и каждые несколько секунд (подстраховка, если событие потерялось).
 */
export function useRoom(api: Backend, code: string, enabled = true): RoomHook {
  const [state, setState] = useState<RoomState | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [rtOk, setRtOk] = useState(false);
  const [fetchOk, setFetchOk] = useState(true);
  const [online, setOnline] = useState(navigator.onLine);
  const offset = useRef<{ ms: number; rtt: number } | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const again = useRef(false);

  const reload = useCallback(async () => {
    if (inflight.current) {
      again.current = true;
      return inflight.current;
    }
    const run = async () => {
      do {
        again.current = false;
        const t0 = Date.now();
        try {
          const s = await api.roomState(code);
          const t1 = Date.now();
          const rtt = t1 - t0;
          const ms = Date.parse(s.server_now) - (t0 + t1) / 2;
          // доверяем измерению с наименьшей задержкой (или если прошлое сильно устарело)
          if (!offset.current || rtt <= offset.current.rtt * 1.5 || Math.abs(ms - offset.current.ms) > 2000) {
            offset.current = { ms, rtt };
          }
          setState(s);
          setError(null);
          setFetchOk(true);
        } catch (e) {
          const msg = String((e as Error)?.message ?? e);
          const network = /fetch|network|load failed|timeout/i.test(msg);
          setFetchOk(!network);
          if (!network) setError(e);
        }
      } while (again.current);
    };
    inflight.current = run().finally(() => {
      inflight.current = null;
    });
    return inflight.current;
  }, [api, code]);

  // первая загрузка
  useEffect(() => {
    if (!enabled) return;
    reload();
  }, [enabled, reload]);

  const roomId = state && state.joined ? state.room.id : null;

  // Realtime
  useEffect(() => {
    if (!enabled || !roomId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const debounced = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(reload, 120);
    };
    const unsub = api.subscribe(roomId, {
      onChange: debounced,
      onStatus: setRtOk,
      onLane: (lane: Lane) => {
        setState((prev) => {
          if (!prev || !prev.joined || !prev.race || prev.race.id !== lane.race_id) return prev;
          const lanes = prev.lanes.map((l) => (l.lane === lane.lane ? { ...l, ...lane } : l));
          return { ...prev, lanes } as RoomStateFull;
        });
      },
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsub();
      setRtOk(false);
    };
  }, [api, enabled, roomId, reload]);

  // онлайн / возврат во вкладку / периодическая сверка
  useEffect(() => {
    if (!enabled) return;
    const on = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) reload();
    };
    const vis = () => {
      if (document.visibilityState === 'visible') reload();
    };
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    document.addEventListener('visibilitychange', vis);
    const iv = setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, 4000);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', on);
      document.removeEventListener('visibilitychange', vis);
      clearInterval(iv);
    };
  }, [enabled, reload]);

  const serverNow = useCallback(() => Date.now() + (offset.current?.ms ?? 0), []);

  // Закрыть заезд по истечении времени (идемпотентно на сервере)
  const race = state && state.joined ? state.race : null;
  useEffect(() => {
    if (!race || race.status !== 'running') return;
    const endsAt = Date.parse(race.ends_at);
    let iv: ReturnType<typeof setInterval> | null = null;
    const check = () => {
      if (serverNow() >= endsAt + 250) {
        api.tickRace(race.id).then(reload).catch(() => undefined);
      }
    };
    const t = setTimeout(() => {
      check();
      iv = setInterval(check, 1500);
    }, Math.max(0, endsAt + 300 - serverNow()));
    return () => {
      clearTimeout(t);
      if (iv) clearInterval(iv);
    };
  }, [api, race?.id, race?.status, race?.ends_at, reload, serverNow]); // eslint-disable-line react-hooks/exhaustive-deps

  return { state, error, connected: rtOk && online && fetchOk, serverNow, reload };
}

/** Тикающее значение «сейчас» для отрисовки таймеров */
export function useNow(serverNow: () => number, active: boolean, every = 100) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    if (!active) return;
    const iv = setInterval(() => setNow(serverNow()), every);
    return () => clearInterval(iv);
  }, [active, every, serverNow]);
  return active ? now : serverNow();
}
