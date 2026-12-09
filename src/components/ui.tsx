import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { config } from '../lib/config';
import { LANE_COLORS, type Lane, type Participant } from '../lib/types';

/** Коза (своя векторная картинка). running — перебирает ногами */
export function Goat({ color, dark, size = 120, running = false, flip = false }: {
  color: string; dark: string; size?: number; running?: boolean; flip?: boolean;
}) {
  return (
    <svg
      className={'goat' + (running ? ' goat--run' : '')}
      width={size}
      height={size * 0.8}
      viewBox="0 0 150 120"
      style={flip ? { transform: 'scaleX(-1)' } : undefined}
      aria-hidden
    >
      <g className="goat__legs" stroke={dark} strokeWidth="7" strokeLinecap="round">
        <line className="leg leg-a" x1="40" y1="78" x2="36" y2="110" />
        <line className="leg leg-b" x1="56" y1="80" x2="60" y2="110" />
        <line className="leg leg-a" x1="86" y1="80" x2="82" y2="110" />
        <line className="leg leg-b" x1="100" y1="78" x2="104" y2="110" />
      </g>
      <g className="goat__body">
        <path d="M22 58 Q14 46 24 44" stroke={dark} strokeWidth="6" fill="none" strokeLinecap="round" />
        <ellipse cx="70" cy="62" rx="50" ry="26" fill={color} stroke={dark} strokeWidth="4" />
        <ellipse cx="58" cy="56" rx="18" ry="9" fill="#fff" opacity="0.35" />
        <g className="goat__head">
          <path d="M110 30 Q108 6 92 12" stroke="#8a5a2b" strokeWidth="7" fill="none" strokeLinecap="round" />
          <path d="M122 28 Q130 4 114 8" stroke="#8a5a2b" strokeWidth="7" fill="none" strokeLinecap="round" />
          <ellipse cx="96" cy="36" rx="10" ry="5" fill={color} stroke={dark} strokeWidth="3" transform="rotate(-25 96 36)" />
          <path d="M104 26 Q140 22 142 50 Q142 66 126 66 Q108 66 104 48 Z" fill={color} stroke={dark} strokeWidth="4" />
          <circle cx="124" cy="40" r="5" fill="#fff" />
          <circle cx="126" cy="40" r="3" fill="#2b1d0e" />
          <ellipse cx="138" cy="54" rx="3" ry="2" fill={dark} />
          <path d="M120 66 L126 84 L132 66 Z" fill="#f4ead8" stroke={dark} strokeWidth="2" />
        </g>
      </g>
    </svg>
  );
}

export function Track({ lanes, participants, live }: { lanes: Lane[]; participants: Participant[]; live: boolean }) {
  return (
    <div className="track">
      {lanes.map((l) => {
        const c = LANE_COLORS[l.lane];
        const p = participants.find((x) => x.id === l.participant_id);
        const running = live && l.last_level > 0 && !l.finished_at;
        return (
          <div className="track__lane" key={l.lane} style={{ ['--lane' as string]: c.main, ['--lane-soft' as string]: c.soft }}>
            <div className="track__name" style={{ color: c.dark }}>{p?.name ?? '—'}</div>
            <div className="track__road">
              <div className="track__trail" style={{ width: `${l.progress}%` }} />
              <div className="track__goat" style={{ left: `calc((100% - 110px) * ${l.progress / 100})` }}>
                <Goat color={c.main} dark={c.dark} size={110} running={running} />
                {running && l.last_level > 0.55 && <span className="bleat">БЕЕЕ!</span>}
              </div>
              <div className="track__finish" />
            </div>
            <div className="track__pct" style={{ color: c.dark }}>{Math.floor(l.progress)}%</div>
          </div>
        );
      })}
    </div>
  );
}

export function Leaderboard({ participants, highlight, compact = false }: {
  participants: Participant[]; highlight?: string | null; compact?: boolean;
}) {
  const rows = [...participants].sort((a, b) => b.wins - a.wins || a.joined_at.localeCompare(b.joined_at));
  if (!rows.length) return null;
  return (
    <ol className={'board' + (compact ? ' board--compact' : '')}>
      {rows.map((p, i) => (
        <li key={p.id} className={p.id === highlight ? 'is-me' : ''}>
          <span className="board__pos">{i + 1}</span>
          <span className="board__name">{p.name}</span>
          <span className="board__wins">{p.wins} 🏆</span>
        </li>
      ))}
    </ol>
  );
}

export function QrCode({ text, size = 360 }: { text: string; size?: number }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    QRCode.toDataURL(text, { width: size * 2, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#2b1d0e', light: '#ffffff' } })
      .then(setSrc)
      .catch(() => setSrc(''));
  }, [text, size]);
  return src ? <img className="qr" src={src} width={size} height={size} alt={'QR-код: ' + text} /> : <div className="qr" style={{ width: size, height: size }} />;
}

export function ConnectionBanner({ connected }: { connected: boolean }) {
  // не мигаем на короткие обрывы
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (connected) {
      setShow(false);
      return;
    }
    const t = setTimeout(() => setShow(true), 2500);
    return () => clearTimeout(t);
  }, [connected]);
  if (!show) return null;
  return <div className="banner banner--warn">Связь потеряна — переподключаемся… Игра продолжится автоматически.</div>;
}

export function DemoBanner() {
  if (!config.demo) return null;
  return (
    <div className="banner banner--demo">
      ДЕМОРЕЖИМ без Supabase ({config.demoReason}): данные хранятся только в этом браузере.
      Гостей открывайте в соседних вкладках. Телефоны в деморежиме не подключатся.
    </div>
  );
}

export function Logo({ small = false }: { small?: boolean }) {
  return (
    <div className={'logo' + (small ? ' logo--small' : '')}>
      <Goat color={LANE_COLORS[1].main} dark={LANE_COLORS[1].dark} size={small ? 44 : 84} />
      <span>Бебебешенные<br />гонки</span>
      <Goat color={LANE_COLORS[2].main} dark={LANE_COLORS[2].dark} size={small ? 44 : 84} flip />
    </div>
  );
}

export function Countdown({ msLeft }: { msLeft: number }) {
  if (msLeft <= -900) return null;
  const n = Math.ceil(msLeft / 1000);
  return <div className="countdown" key={n}>{n > 0 ? n : 'БЕЕЕ!'}</div>;
}

export function fmtTime(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
