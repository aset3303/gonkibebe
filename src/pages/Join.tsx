import { useEffect, useRef, useState } from 'react';
import { ConnectionBanner, Countdown, DemoBanner, fmtTime, Goat, Leaderboard, Logo } from '../components/ui';
import { getBackend } from '../lib/backend';
import { config } from '../lib/config';
import { errorCode, errorText } from '../lib/errors';
import { LANE_COLORS, type RoomStateFull } from '../lib/types';
import { useMic, type MicStatus } from '../lib/useMic';
import { useNow, useRoom } from '../lib/useRoom';

const SEND_EVERY_MS = 140;

export function Join({ code }: { code: string }) {
  const api = getBackend('guest');
  const [ready, setReady] = useState(false);
  const [authErr, setAuthErr] = useState<unknown>(null);
  useEffect(() => {
    api.ensureGuest().then(() => setReady(true)).catch(setAuthErr);
  }, [api]);
  const room = useRoom(api, code, ready);
  const { state, error } = room;

  const fatal = authErr ?? error;
  if (fatal) {
    const c = errorCode(fatal);
    return (
      <main className="page page--center phone">
        <Logo small />
        <div className="card stack">
          <div className="emoji">{c === 'ROOM_NOT_FOUND' ? '🤷' : c === 'ROOM_CLOSED' ? '🏁' : '⚠️'}</div>
          <p className="big">{errorText(fatal)}</p>
          <button className="btn" onClick={() => window.location.reload()}>Попробовать ещё раз</button>
        </div>
      </main>
    );
  }
  if (!state) return <main className="page page--center phone"><Logo small /><p className="muted">Подключаемся…</p></main>;

  if (!state.joined) {
    if (state.room.status === 'closed') {
      return (
        <main className="page page--center phone">
          <Logo small />
          <div className="card stack"><div className="emoji">🏁</div><p className="big">{errorText('ROOM_CLOSED')}</p></div>
        </main>
      );
    }
    return <NameForm code={code} onJoined={room.reload} racing={state.room.status === 'racing'} />;
  }
  return <GuestScreen s={state} room={room} />;
}

function NameForm({ code, onJoined, racing }: { code: string; onJoined: () => Promise<void>; racing: boolean }) {
  const api = getBackend('guest');
  const [name, setName] = useState(() => localStorage.getItem('bebe-name') ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      localStorage.setItem('bebe-name', name.trim());
      await api.joinRoom(code, name);
      await onJoined();
    } catch (e2) {
      setErr(errorText(e2));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="page page--center phone">
      <DemoBanner />
      <Logo small />
      <form className="card stack" onSubmit={submit}>
        <h2>Вход в комнату <span className="mono">{code.toUpperCase()}</span></h2>
        <input className="input" placeholder="Ваше имя (можно пропустить)" maxLength={24} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn--big" disabled={busy}>{busy ? 'Входим…' : 'Играть!'}</button>
        {racing && <p className="muted small">Сейчас идёт заезд — вы встанете в очередь на следующий.</p>}
        {err && <p className="error">{err}</p>}
      </form>
    </main>
  );
}

function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let stop = false;
    const req = () => navigator.wakeLock.request('screen').then((l) => {
      if (stop) l.release();
      else lock = l;
    }).catch(() => undefined);
    req();
    const vis = () => document.visibilityState === 'visible' && req();
    document.addEventListener('visibilitychange', vis);
    return () => {
      stop = true;
      lock?.release().catch(() => undefined);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [active]);
}

function GuestScreen({ s, room }: { s: RoomStateFull; room: ReturnType<typeof useRoom> }) {
  const api = getBackend('guest');
  const mic = useMic();
  const status = s.room.status;
  const race = s.race;
  const myLane = s.lanes.find((l) => l.participant_id === s.me?.id) ?? null;
  const running = status === 'racing' && race?.status === 'running';
  const now = useNow(room.serverNow, running, 100);
  const startsAt = race ? Date.parse(race.starts_at) : 0;
  const endsAt = race ? Date.parse(race.ends_at) : 0;
  const go = running && now >= startsAt && now < endsAt;
  const [ack, setAck] = useState<{ ok: boolean; progress: number; t: number } | null>(null);
  const [demoHold, setDemoHold] = useState(false);
  const seqRef = useRef(0);
  useWakeLock(status !== 'closed');

  // Отправка громкости, пока я бегу
  const canSend = go && !!myLane && !myLane.finished_at && (mic.status === 'on' || config.demo);
  useEffect(() => {
    if (!canSend || !race || !myLane) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    mic.takeLevel(); // сбросить накопленное до старта
    const tick = async () => {
      if (stopped) return;
      const level = mic.takeLevel();
      // seq монотонно растёт даже после обновления страницы: мс с начала заезда по серверным часам
      const seq = Math.max(seqRef.current + 1, myLane.last_seq + 1, Math.floor(room.serverNow() - startsAt));
      seqRef.current = seq;
      try {
        const r = await api.pushLevel(race.id, level, seq);
        if (!stopped) setAck({ ok: r.accepted && level >= 0.08, progress: r.progress, t: Date.now() });
        if (r.reason === 'time_up' || r.reason === 'finished' || r.finished) room.reload();
      } catch {
        /* сеть моргнула — следующая отправка повторит */
      }
      if (!stopped) timer = setTimeout(tick, SEND_EVERY_MS);
    };
    timer = setTimeout(tick, SEND_EVERY_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [canSend, race?.id, myLane?.lane]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    mic.setOverride(demoHold ? 1 : null);
  }, [demoHold]); // eslint-disable-line react-hooks/exhaustive-deps

  const name = (id: string | null) => s.participants.find((p) => p.id === id)?.name ?? '—';
  const color = myLane ? LANE_COLORS[myLane.lane] : null;
  const queuePos = [...s.participants]
    .sort((a, b) => a.races_count - b.races_count || a.joined_at.localeCompare(b.joined_at))
    .findIndex((p) => p.id === s.me?.id) + 1;

  const micBlock = (
    <MicPanel status={mic.status} level={mic.level} onStart={mic.start} demoHold={demoHold} setDemoHold={setDemoHold} />
  );

  return (
    <main className="page phone" style={color ? { ['--me' as string]: color.main, ['--me-soft' as string]: color.soft } : undefined}>
      <DemoBanner />
      <ConnectionBanner connected={room.connected} />
      <header className="phone__top">
        <span className="muted">Вы: <b>{s.me?.name}</b></span>
        <span className="mono muted">{s.room.code}</span>
      </header>

      {status === 'lobby' && (
        <section className="stack center">
          <div className="emoji">🐐</div>
          <h1>Вы в игре!</h1>
          <p className="lead">Ждём, когда ведущий начнёт заезд.</p>
          <p className="muted">{queuePos <= 2 ? 'Вы бежите в первом заезде!' : `Вы в очереди: ${queuePos}-й`}</p>
          <div className="card stack">
            <b>Как играть:</b> когда ваша коза на старте — кричите в телефон «БЕЕЕ!». Чем громче, тем быстрее она бежит.
          </div>
          {micBlock}
        </section>
      )}

      {status === 'racing' && race && myLane && color && (
        <section className="stack center racer" style={{ background: color.soft }}>
          <Goat color={color.main} dark={color.dark} size={170} running={go && mic.level > 0.08} />
          <h2 style={{ color: color.dark }}>Ваша коза — {color.name.toLowerCase()}</h2>
          {now < startsAt && <><p className="lead">Приготовьтесь…</p><Countdown msLeft={startsAt - now} /></>}
          {go && !myLane.finished_at && (
            <>
              <div className="shout" style={{ transform: `scale(${1 + mic.level * 0.5})`, color: color.dark }}>БЕЕЕ!</div>
              <p className="lead">Кричите в телефон!</p>
            </>
          )}
          {myLane.finished_at && <h1>Финиш! 🎉</h1>}
          <div className="progress"><div style={{ width: `${myLane.progress}%`, background: color.main }} /></div>
          <div className="row spread">
            <span>{Math.floor(myLane.progress)}% трассы</span>
            <span className="mono">{fmtTime(Math.min(endsAt - startsAt, endsAt - now))}</span>
          </div>
          {go && (
            <p className={'ack ' + (ack && Date.now() - ack.t < 1500 ? (ack.ok ? 'ack--ok' : 'ack--quiet') : 'ack--wait')}>
              {!ack || Date.now() - ack.t >= 1500 ? 'Отправляем…' : ack.ok ? '✓ Крик засчитан — коза бежит' : 'Тихо! Коза стоит — громче!'}
            </p>
          )}
          {micBlock}
        </section>
      )}

      {status === 'racing' && race && !myLane && (
        <section className="stack center">
          <div className="emoji">📣</div>
          <h1>Сейчас бегут другие</h1>
          <p className="lead">{s.lanes.map((l) => name(l.participant_id)).join(' и ')}</p>
          <p className="muted">Болейте громче! Вы в очереди на следующие заезды.</p>
          <MiniTrack s={s} />
          {micBlock}
        </section>
      )}

      {status === 'results' && race && (
        <section className="stack center">
          {race.winner_participant_id === s.me?.id ? (
            <><div className="emoji">🏆</div><h1>Вы победили!</h1></>
          ) : myLane ? (
            <><div className="emoji">🐐</div><h1>{race.winner_participant_id ? 'В этот раз не повезло' : 'Ничья!'}</h1><p className="lead">Поорёте громче в следующий раз!</p></>
          ) : (
            <><div className="emoji">🏁</div><h1>{race.winner_participant_id ? `Победа: ${name(race.winner_participant_id)}` : 'Ничья!'}</h1></>
          )}
          <p className="muted">Ждём следующий заезд от ведущего.</p>
          <div className="card"><Leaderboard participants={s.participants} highlight={s.me?.id} compact /></div>
          {micBlock}
        </section>
      )}

      {status === 'closed' && (
        <section className="stack center">
          <div className="emoji">🏁</div>
          <h1>Игра завершена</h1>
          <p className="lead">Спасибо, что блеяли с нами!</p>
          <div className="card"><Leaderboard participants={s.participants} highlight={s.me?.id} compact /></div>
        </section>
      )}
    </main>
  );
}

function MiniTrack({ s }: { s: RoomStateFull }) {
  return (
    <div className="card stack">
      {s.lanes.map((l) => (
        <div key={l.lane} className="progress"><div style={{ width: `${l.progress}%`, background: LANE_COLORS[l.lane].main }} /></div>
      ))}
    </div>
  );
}

function MicPanel({ status, level, onStart, demoHold, setDemoHold }: {
  status: MicStatus; level: number; onStart: () => void; demoHold: boolean; setDemoHold: (v: boolean) => void;
}) {
  return (
    <div className="mic stack">
      {status === 'on' ? (
        <div className="meter" aria-label="Громкость"><div style={{ width: `${Math.round(level * 100)}%` }} /><span>🎤 микрофон включён</span></div>
      ) : status === 'insecure' ? (
        <p className="error">Микрофон работает только по HTTPS. Откройте игру по защищённой ссылке (https://…).</p>
      ) : status === 'unsupported' ? (
        <p className="error">Этот браузер не даёт доступ к микрофону. Откройте ссылку в Safari или Chrome.</p>
      ) : (
        <>
          <button className="btn btn--big btn--mic" onClick={onStart} disabled={status === 'requesting'}>
            {status === 'requesting' ? 'Разрешите доступ…' : '🎤 Включить микрофон'}
          </button>
          {status === 'denied' && <p className="error">Доступ к микрофону запрещён. Разрешите его в настройках сайта (значок «аА» или 🔒 рядом с адресом) и нажмите кнопку ещё раз.</p>}
          {status === 'error' && <p className="error">Микрофон не запустился. Закройте другие приложения с микрофоном и попробуйте снова.</p>}
        </>
      )}
      {config.demo && (
        <button
          className={'btn btn--ghost' + (demoHold ? ' is-pressed' : '')}
          onPointerDown={() => setDemoHold(true)}
          onPointerUp={() => setDemoHold(false)}
          onPointerLeave={() => setDemoHold(false)}
          onContextMenu={(e) => e.preventDefault()}
        >
          ДЕМО: удерживайте, чтобы «кричать» без микрофона
        </button>
      )}
    </div>
  );
}
