import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { config } from '../lib/config';
import type { Participant } from '../lib/types';

/** 3D-козы и кубок сгенерированы в Higgsfield (см. README) */
export const GOAT_IMG = { 1: '/img/goat-pink.webp', 2: '/img/goat-blue.webp' } as const;
export const TROPHY_IMG = '/img/trophy.webp';

/** Коза-картинка. float — мягко покачивается в 3D */
export function Goat({ lane, size = 120, flip = false, float = false, className = '' }: {
  lane: 1 | 2; size?: number; flip?: boolean; float?: boolean; className?: string;
}) {
  return (
    <span
      className={'goat' + (float ? ' goat--float' : '') + (flip ? ' goat--flip' : '') + (className ? ' ' + className : '')}
      style={{ width: size }}
    >
      <img src={GOAT_IMG[lane]} alt="" draggable={false} />
    </span>
  );
}

export function Trophy({ size = 200 }: { size?: number }) {
  return (
    <div className="trophy" style={{ width: size }}>
      <div className="trophy__glow" />
      <img src={TROPHY_IMG} alt="Кубок" draggable={false} />
    </div>
  );
}

export function Confetti({ count = 60 }: { count?: number }) {
  const bits = useMemo(
    () => Array.from({ length: count }, (_, i) => ({
      left: Math.random() * 100,
      delay: Math.random() * 1.2,
      dur: 2.4 + Math.random() * 2,
      rot: Math.random() * 360,
      color: ['#FF4FA3', '#2F8BFF', '#FFC42E', '#7BD84B', '#FF7A1A', '#fff'][i % 6],
      size: 8 + Math.random() * 10,
    })),
    [count],
  );
  return (
    <div className="confetti" aria-hidden>
      {bits.map((b, i) => (
        <i
          key={i}
          style={{
            left: `${b.left}%`, background: b.color, width: b.size, height: b.size * 0.45,
            animationDelay: `${b.delay}s`, animationDuration: `${b.dur}s`, ['--r' as string]: `${b.rot}deg`,
          }}
        />
      ))}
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
        <li key={p.id} className={p.id === highlight ? 'is-me' : ''} style={{ animationDelay: `${i * 70}ms` }}>
          <span className={'board__pos pos-' + (i + 1)}>{i + 1}</span>
          <span className="board__name">{p.name}</span>
          <span className="board__wins">{p.wins}<small> 🏆</small></span>
        </li>
      ))}
    </ol>
  );
}

export function QrCode({ text, size = 360 }: { text: string; size?: number }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    QRCode.toDataURL(text, { width: size * 2, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#16213e', light: '#ffffff' } })
      .then(setSrc)
      .catch(() => setSrc(''));
  }, [text, size]);
  return src ? <img className="qr" src={src} width={size} height={size} alt={'QR-код: ' + text} /> : <div className="qr" style={{ width: size, height: size }} />;
}

export function ConnectionBanner({ connected }: { connected: boolean }) {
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
      ДЕМОРЕЖИМ без Supabase ({config.demoReason}): данные только в этом браузере, гостей открывайте во вкладках.
    </div>
  );
}

export function Logo({ small = false }: { small?: boolean }) {
  return (
    <div className={'logo' + (small ? ' logo--small' : '')}>
      <Goat lane={1} size={small ? 58 : 150} float />
      <h1 className="logo__text">
        <span>Бебебешенные</span>
        <span>гонки</span>
      </h1>
      <Goat lane={2} size={small ? 58 : 150} flip float />
    </div>
  );
}

/** Отсчёт: цифры вылетают из глубины экрана */
export function Countdown({ msLeft }: { msLeft: number }) {
  if (msLeft <= -900) return null;
  const n = Math.ceil(msLeft / 1000);
  return (
    <div className="countdown" aria-live="assertive">
      <span key={n} className={n > 0 ? '' : 'go'}>{n > 0 ? n : 'БЕЕЕ!'}</span>
    </div>
  );
}

export function fmtTime(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
