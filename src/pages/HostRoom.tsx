import { useEffect, useState } from 'react';
import { RaceScroller } from '../components/RaceScroller';
import {
  Confetti, ConnectionBanner, Countdown, DemoBanner, fmtTime, Goat, Leaderboard, Logo, QrCode, Trophy,
} from '../components/ui';
import { getBackend } from '../lib/backend';
import { config } from '../lib/config';
import { errorText } from '../lib/errors';
import { joinUrl, navigate } from '../lib/router';
import { LANE_COLORS, type Participant, type RoomStateFull } from '../lib/types';
import { useNow, useRoom } from '../lib/useRoom';

function nextPair(ps: Participant[]) {
  return [...ps].sort((a, b) => a.races_count - b.races_count || a.joined_at.localeCompare(b.joined_at)).slice(0, 2);
}

export function HostRoom({ code }: { code: string }) {
  const api = getBackend('host');
  const [authed, setAuthed] = useState<boolean | null>(null);
  useEffect(() => {
    api.getHostUser().then((u) => {
      if (!u) navigate('/host', true);
      setAuthed(!!u);
    });
  }, [api]);
  const room = useRoom(api, code, authed === true);
  const { state, error } = room;

  if (error) {
    return (
      <main className="page page--center">
        <Logo small />
        <div className="card stack">
          <p className="error big">{errorText(error)}</p>
          <button className="btn" onClick={() => navigate('/host')}>К моим комнатам</button>
        </div>
      </main>
    );
  }
  if (!state) return <main className="page page--center"><p className="muted">Загрузка комнаты…</p></main>;
  if (!state.joined || !state.is_host) {
    return (
      <main className="page page--center">
        <div className="card stack">
          <p className="error big">{errorText('NOT_YOUR_ROOM')}</p>
          <button className="btn" onClick={() => navigate('/host')}>К моим комнатам</button>
        </div>
      </main>
    );
  }
  return <HostScreen s={state} room={room} />;
}

function HostScreen({ s, room }: { s: RoomStateFull; room: ReturnType<typeof useRoom> }) {
  const api = getBackend('host');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const status = s.room.status;
  const live = status === 'racing' && s.race?.status === 'running';
  const now = useNow(room.serverNow, live, 100);
  const url = joinUrl(s.room.code);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr('');
    try {
      await fn();
      await room.reload();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt('Скопируйте ссылку:', url);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  const start = (rematch: boolean) => act(() => api.startRace(s.room.id, rematch));
  const close = () => {
    if (window.confirm('Завершить игру? Новые гости не смогут войти.')) act(() => api.closeRoom(s.room.id));
  };
  const pair = nextPair(s.participants);
  const enough = s.participants.length >= 2;
  const name = (id: string | null) => s.participants.find((p) => p.id === id)?.name ?? '—';

  const joinBlock = (small: boolean) => (
    <div className={'join' + (small ? ' join--small' : '')}>
      <QrCode text={url} size={small ? 150 : 380} />
      <div className="join__info">
        {!small && <div className="muted">Сканируйте камерой телефона</div>}
        <div className="join__code mono">{s.room.code}</div>
        {!small && <div className="join__url">{url.replace(/^https?:\/\//, '')}</div>}
        {!small && (
          <div className="row">
            <button className="btn btn--ghost" onClick={copy}>{copied ? 'Скопировано ✓' : 'Скопировать ссылку'}</button>
            {config.demo && <a className="btn btn--ghost" href={url} target="_blank" rel="noreferrer">Открыть гостя (демо)</a>}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <main className="page host">
      <DemoBanner />
      <ConnectionBanner connected={room.connected} />
      <header className="host__top">
        <Logo small />
        <div className="host__status">
          {status === 'lobby' && 'Собираем стадо'}
          {status === 'racing' && s.race && `Заезд №${s.race.number}`}
          {status === 'results' && s.race && `Заезд №${s.race.number} окончен`}
          {status === 'closed' && 'Игра завершена'}
        </div>
        {status !== 'closed' && <button className="btn btn--ghost btn--sm" onClick={close} disabled={busy}>Завершить игру</button>}
      </header>

      {status === 'lobby' && (
        <section className="host__lobby">
          {joinBlock(false)}
          <div className="card stack host__side">
            <h2>Игроки: {s.participants.length}</h2>
            {s.participants.length === 0 && <p className="muted">Пока никого. Ждём первых коз…</p>}
            <ul className="players">
              {s.participants.map((p) => (
                <li key={p.id} className="pop">
                  <span>{p.name}</span>
                  <button className="x" title="Убрать из игры" onClick={() => act(() => api.kick(p.id))}>×</button>
                </li>
              ))}
            </ul>
            <div className="rules">
              <b>Правила:</b> бегут двое. Кричите в телефон «БЕЕЕ!» — чем громче, тем быстрее коза.
              Первая на финише побеждает. Остальные ждут очереди и болеют.
            </div>
            {enough && <p className="muted">Первыми бегут: <b>{pair[0].name}</b> и <b>{pair[1].name}</b></p>}
            <button className="btn btn--big" disabled={!enough || busy} onClick={() => start(false)}>
              {enough ? 'Старт!' : 'Нужно минимум 2 игрока'}
            </button>
            {err && <p className="error">{err}</p>}
          </div>
        </section>
      )}

      {status === 'racing' && s.race && (
        <section className="host__race">
          <div className="race__head">
            <div className="vs">
              {s.lanes.map((l, i) => (
                <span key={l.lane}>
                  {i > 0 && <em> vs </em>}
                  <b style={{ color: LANE_COLORS[l.lane].dark }}>{name(l.participant_id)}</b>
                </span>
              ))}
            </div>
            <div className="corner-join">{joinBlock(true)}</div>
            <div className="timer mono">
              {fmtTime(Math.min(Date.parse(s.race.ends_at) - Date.parse(s.race.starts_at), Date.parse(s.race.ends_at) - now))}
            </div>
          </div>
          <RaceScroller lanes={s.lanes} participants={s.participants} live={now >= Date.parse(s.race.starts_at)} serverNow={room.serverNow} />
          <div className="hint-big">{now < Date.parse(s.race.starts_at) ? 'Приготовьтесь кричать!' : 'Кричите «БЕЕЕ!» в телефон!'}</div>
          <Countdown msLeft={Date.parse(s.race.starts_at) - now} />
        </section>
      )}

      {status === 'results' && s.race && (
        <section className="host__results">
          <div className="winner">
            {s.race.winner_participant_id ? (
              <>
                <Confetti />
                <div className="winner__stage">
                  <Goat lane={s.lanes.find((l) => l.participant_id === s.race!.winner_participant_id)?.lane ?? 1} size={260} className="goat--jump" />
                  <Trophy size={190} />
                </div>
                <h1>Победа: {name(s.race.winner_participant_id)}!</h1>
                <p className="muted">{s.race.finish_reason === 'time' ? 'Время вышло — эта коза убежала дальше' : 'Первой добежала до финиша'}</p>
              </>
            ) : (
              <h1>{s.race.finish_reason === 'cancelled' ? 'Заезд отменён' : 'Ничья! Козы не поделили луг'}</h1>
            )}
          </div>
          <div className="host__after">
            <div className="card stack">
              <h2>Таблица побед</h2>
              <Leaderboard participants={s.participants} />
            </div>
            <div className="card stack">
              <button className="btn btn--big" disabled={busy || !enough} onClick={() => start(false)}>
                Следующий заезд{enough ? `: ${pair[0].name} и ${pair[1].name}` : ''}
              </button>
              <button className="btn btn--ghost" disabled={busy} onClick={() => start(true)}>Реванш (те же козы)</button>
              {err && <p className="error">{err}</p>}
              {joinBlock(true)}
            </div>
          </div>
        </section>
      )}

      {status === 'closed' && (
        <section className="page--center stack host__closed">
          <Confetti count={40} />
          <Trophy size={220} />
          <h1>Спасибо за игру!</h1>
          <div className="card stack">
            <h2>Итоговая таблица</h2>
            <Leaderboard participants={s.participants} />
          </div>
          <button className="btn btn--big" onClick={() => navigate('/host')}>Новая игра</button>
        </section>
      )}
    </main>
  );
}
