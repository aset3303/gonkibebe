import { useEffect, useRef } from 'react';
import { LANE_COLORS, type Lane, type Participant } from '../lib/types';
import { GOAT_IMG } from './ui';

const SPEED = 10; // % трассы в секунду при громкости 1 (как на сервере)

export interface LaneAnim { d: number; spd: number; phase: number; lvl: number }

/**
 * Один шаг плавной анимации дорожки (вызывается каждый кадр).
 * d — показываемый прогресс: догоняет серверный и чуть предсказывается по громкости,
 * назад не откатывается. spd — сглаженная скорость 0..1, phase — фаза галопа.
 */
export function advanceLane(s: LaneAnim, l: Lane, dt: number, now: number, live: boolean) {
  const age = l.last_push_at ? Math.max(0, (now - Date.parse(l.last_push_at)) / 1000) : 99;
  const moving = live && !l.finished_at && age < 0.7;
  const v = moving ? l.last_level * SPEED : 0;
  const target = Math.min(100, l.progress + v * Math.min(age, 0.35));
  if (target < s.d - 4) s.d = target;
  else s.d += (Math.max(target, s.d) - s.d) * (1 - Math.exp(-dt * 7));
  s.lvl = moving ? l.last_level : 0;
  s.spd += (s.lvl - s.spd) * (1 - Math.exp(-dt * 5));
  s.phase += dt * (3 + s.spd * 16);
}

/** Трансформация «галопа» для картинки козы */
export function gallop(s: LaneAnim) {
  const run = Math.min(1, s.spd * 1.4);
  const hop = Math.abs(Math.sin(s.phase)) * (2 + 30 * run);
  const tilt = Math.cos(s.phase) * (1 + 9 * run);
  const squash = 1 + Math.sin(s.phase * 2) * 0.04 * run;
  return { run, hop, body: `translateY(${-hop}%) rotate(${-tilt}deg) scale(${2 - squash}, ${squash})` };
}

/**
 * 3D-трасса: плоскость с двумя дорожками наклонена в перспективе,
 * козы стоят на ней «билбордами». Движение считается в requestAnimationFrame
 * (60 кадров/с): позиция плавно догоняет серверную и чуть предсказывается
 * по последней громкости, чтобы не было рывков между обновлениями.
 * Галоп (прыжок, наклон, пыль) зависит от текущей скорости козы.
 */
export function Race3D({
  lanes, participants, live, serverNow, meId, variant = 'big',
}: {
  lanes: Lane[];
  participants: Participant[];
  live: boolean;
  serverNow: () => number;
  meId?: string | null;
  variant?: 'big' | 'mini';
}) {
  const latest = useRef({ lanes, live });
  latest.current = { lanes, live };
  const anim = useRef<Record<number, LaneAnim>>({});
  const refs = useRef<Record<number, { wrap?: HTMLDivElement | null; body?: HTMLDivElement | null; shadow?: HTMLDivElement | null; dust?: HTMLDivElement | null; pct?: HTMLSpanElement | null; trail?: HTMLDivElement | null }>>({});
  const sceneRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const step = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      const { lanes: ls, live: isLive } = latest.current;
      let sum = 0;
      for (const l of ls) {
        const s = (anim.current[l.lane] ??= { d: l.progress, spd: 0, phase: l.lane * 1.7, lvl: 0 });
        advanceLane(s, l, dt, serverNow(), isLive);
        sum += s.d;

        const r = refs.current[l.lane];
        if (!r) continue;
        const { run, hop, body } = gallop(s);
        if (r.wrap) r.wrap.style.left = `${4 + s.d * 0.86}%`;
        if (r.body) r.body.style.transform = body;
        if (r.shadow) r.shadow.style.transform = `translateX(-50%) scale(${1 - hop / 90})`;
        if (r.dust) r.dust.style.opacity = String(Math.min(1, run * 1.2));
        if (r.trail) r.trail.style.width = `${4 + s.d * 0.86}%`;
        if (r.pct) r.pct.textContent = `${Math.floor(s.d)}%`;
      }
      // лёгкий параллакс фона: «камера» едет вслед за козами
      if (sceneRef.current && ls.length) {
        sceneRef.current.style.setProperty('--pan', String(sum / ls.length / 100));
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [serverNow]);

  return (
    <div className={`r3d r3d--${variant}`} ref={sceneRef}>
      <div className="r3d__plane">
        {lanes.map((l) => {
          const c = LANE_COLORS[l.lane];
          const p = participants.find((x) => x.id === l.participant_id);
          const mine = meId && l.participant_id === meId;
          return (
            <div
              key={l.lane}
              className={'r3d__lane' + (mine ? ' is-me' : '')}
              style={{ ['--lane' as string]: c.main, ['--lane-dark' as string]: c.dark }}
            >
              <div className="r3d__trail" ref={(el) => { (refs.current[l.lane] ??= {}).trail = el; }} />
              <div className="r3d__start" />
              <div className="r3d__finish" />
              <div className="r3d__goat" ref={(el) => { (refs.current[l.lane] ??= {}).wrap = el; }}>
                <div className="r3d__shadow" ref={(el) => { (refs.current[l.lane] ??= {}).shadow = el; }} />
                <div className="r3d__dust" ref={(el) => { (refs.current[l.lane] ??= {}).dust = el; }}>
                  <i /><i /><i />
                </div>
                <div className="r3d__body" ref={(el) => { (refs.current[l.lane] ??= {}).body = el; }}>
                  <img src={GOAT_IMG[l.lane]} alt="" draggable={false} />
                </div>
                <div className="r3d__tag">
                  <b>{p?.name ?? '—'}</b>
                  <span ref={(el) => { (refs.current[l.lane] ??= {}).pct = el; }}>{Math.floor(l.progress)}%</span>
                </div>
              </div>
            </div>
          );
        })}
        <div className="r3d__arch"><span>ФИНИШ</span></div>
      </div>
    </div>
  );
}

/** Большая коза на телефоне: подпрыгивает тем выше, чем громче крик */
export function BouncyGoat({ lane, getLevel, size = 220 }: { lane: 1 | 2; getLevel: () => number; size?: number }) {
  const body = useRef<HTMLDivElement | null>(null);
  const shadow = useRef<HTMLDivElement | null>(null);
  const get = useRef(getLevel);
  get.current = getLevel;
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lvl = 0;
    let phase = 0;
    const step = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      lvl += (get.current() - lvl) * (1 - Math.exp(-dt * 10));
      const run = Math.min(1, lvl * 1.5);
      phase += dt * (2.5 + run * 15);
      const hop = Math.abs(Math.sin(phase)) * (3 + 28 * run);
      const yaw = Math.sin(phase * 0.35) * 18 * (1 - run * 0.6);
      if (body.current) {
        body.current.style.transform = `translateY(${-hop}%) rotateY(${yaw}deg) rotate(${-Math.cos(phase) * 8 * run}deg) scale(${1 + run * 0.08})`;
      }
      if (shadow.current) shadow.current.style.transform = `scale(${1 - hop / 80})`;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="bouncy" style={{ width: size }}>
      <div className="bouncy__shadow" ref={shadow} />
      <div className="bouncy__body" ref={body}>
        <img src={GOAT_IMG[lane]} alt="" draggable={false} />
      </div>
    </div>
  );
}
