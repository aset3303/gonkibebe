import { useEffect, useMemo, useRef } from 'react';
import { LANE_COLORS, type Lane, type Participant } from '../lib/types';
import { advanceLane, gallop, type LaneAnim } from './Race3D';
import { GOAT_IMG } from './ui';

/**
 * Длинная трасса для проектора. Мир в 8 экранов длиной лежит на 3D-плоскости,
 * «камера» плавно едет за козами, декорации проносятся мимо, небо движется
 * медленнее (параллакс). Козы крупные — почти на весь экран.
 * Все движения считаются в requestAnimationFrame, без перерисовки React.
 */
const WORLD_SCREENS = 8; // длина мира в ширинах экрана
const START = 0.38; // старт: в долях ширины экрана от начала мира
const FINISH_TAIL = 0.55; // после финиша ещё столько экрана

const PROPS = { hay: '/img/hay.webp', bush: '/img/bush.webp', fans: '/img/fans.webp' } as const;

function rand(seed: number) {
  const x = Math.sin(seed * 999.1) * 43758.5453;
  return x - Math.floor(x);
}

export function RaceScroller({ lanes, participants, live, serverNow }: {
  lanes: Lane[]; participants: Participant[]; live: boolean; serverNow: () => number;
}) {
  const latest = useRef({ lanes, live });
  latest.current = { lanes, live };
  const root = useRef<HTMLDivElement | null>(null);
  const world = useRef<HTMLDivElement | null>(null);
  const sky = useRef<HTMLDivElement | null>(null);
  const goatEls = useRef<Record<number, { wrap?: HTMLDivElement | null; body?: HTMLDivElement | null; dust?: HTMLDivElement | null; pct?: HTMLSpanElement | null; bleat?: HTMLSpanElement | null; map?: HTMLDivElement | null; edge?: HTMLDivElement | null; edgePct?: HTMLSpanElement | null }>>({});
  const anim = useRef<Record<number, LaneAnim>>({});

  // декорации вдоль трассы (детерминированно, чтобы не прыгали между кадрами)
  const props = useMemo(() => {
    const far: { x: number; kind: keyof typeof PROPS; s: number }[] = [];
    const near: { x: number; kind: keyof typeof PROPS; s: number }[] = [];
    for (let i = 0, x = 0.15; x < WORLD_SCREENS; i++) {
      const r = rand(i + 1);
      far.push({ x, kind: i % 4 === 1 ? 'fans' : r < 0.5 ? 'hay' : 'bush', s: 0.85 + rand(i + 50) * 0.4 });
      x += 0.32 + r * 0.25;
    }
    for (let i = 0, x = 0.4; x < WORLD_SCREENS; i++) {
      const r = rand(i + 200);
      near.push({ x, kind: r < 0.65 ? 'bush' : 'hay', s: 0.8 + rand(i + 300) * 0.4 });
      x += 0.55 + r * 0.4;
    }
    return { far, near };
  }, []);
  const marks = Array.from({ length: 9 }, (_, i) => (i + 1) * 10);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let cam = -1;
    const step = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      const el = root.current;
      const vw = el?.clientWidth || window.innerWidth;
      if (el && el.dataset.vw !== String(vw)) {
        el.dataset.vw = String(vw);
        el.style.setProperty('--vw', vw + 'px');
      }
      const L = WORLD_SCREENS * vw;
      const x0 = START * vw;
      const x1 = L - FINISH_TAIL * vw;
      const toX = (p: number) => x0 + (p / 100) * (x1 - x0);
      const { lanes: ls, live: isLive } = latest.current;
      const now = serverNow();
      const xs: number[] = [];
      for (const l of ls) {
        const s = (anim.current[l.lane] ??= { d: l.progress, spd: 0, phase: l.lane * 1.7, lvl: 0 });
        advanceLane(s, l, dt, now, isLive);
        xs.push(toX(s.d));
      }
      // камера: держим обеих коз в кадре, а если отстающий далеко — едем за лидером
      if (xs.length) {
        const lead = Math.max(...xs);
        const trail = Math.min(...xs);
        const target = lead - trail < vw * 0.55 ? (lead + trail) / 2 - vw * 0.5 : lead - vw * 0.45;
        // у финиша камера останавливается, и коза сама вбегает в арку в кадре
        const camMax = x1 - vw * 0.6;
        const clamped = Math.max(0, Math.min(camMax, target));
        cam = cam < 0 ? clamped : cam + (clamped - cam) * (1 - Math.exp(-dt * 3.2));
      }
      if (world.current) world.current.style.transform = `translate3d(${-cam}px,0,0)`;
      if (sky.current) sky.current.style.backgroundPositionX = `${-cam * 0.12}px`;

      ls.forEach((l, i) => {
        const s = anim.current[l.lane];
        const r = goatEls.current[l.lane];
        if (!s || !r) return;
        const g = gallop(s);
        if (r.wrap) r.wrap.style.left = `${xs[i]}px`;
        if (r.body) r.body.style.transform = g.body;
        if (r.dust) r.dust.style.opacity = String(Math.min(1, g.run * 1.2));
        if (r.bleat) r.bleat.style.opacity = s.lvl > 0.55 ? '1' : '0';
        const pct = `${Math.floor(s.d)}%`;
        if (r.pct) r.pct.textContent = pct;
        if (r.map) r.map.style.left = `${s.d}%`;
        // коза ушла за левый край кадра — показываем указатель
        const off = xs[i] - cam < vw * 0.02;
        if (r.edge) r.edge.style.opacity = off ? '1' : '0';
        if (r.edgePct) r.edgePct.textContent = pct;
      });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [serverNow]);

  const ref = (lane: number, key: string) => (el: HTMLElement | null) => {
    ((goatEls.current[lane] ??= {}) as Record<string, HTMLElement | null>)[key] = el;
  };
  const nameOf = (l: Lane) => participants.find((p) => p.id === l.participant_id)?.name ?? '—';

  return (
    <div className="sc" ref={root} style={{ ['--world' as string]: WORLD_SCREENS }}>
      <div className="sc__sky" ref={sky} />
      <div className="sc__ground">
        <div className="sc__plane">
          <div className="sc__world" ref={world}>
            <div className="sc__grass" />
            {lanes.map((l) => (
              <div key={'lane' + l.lane} className={`sc__lane sc__lane--${l.lane}`} style={{ ['--lane' as string]: LANE_COLORS[l.lane].main }} />
            ))}
            <div className="sc__line sc__line--start" style={{ left: `calc(var(--vw) * ${START})` }}><b>СТАРТ</b></div>
            {marks.map((m) => (
              <div key={m} className="sc__line" style={{ left: `calc(var(--vw) * ${START} + (var(--vw) * ${WORLD_SCREENS - START - FINISH_TAIL}) * ${m / 100})` }}>
                <b>{m} м</b>
              </div>
            ))}
            <div className="sc__line sc__line--finish" style={{ left: `calc(var(--vw) * ${WORLD_SCREENS - FINISH_TAIL})` }} />
            {props.far.map((p, i) => (
              <div key={'f' + i} className={`sc__bb sc__bb--far sc__prop--${p.kind}`} style={{ left: `calc(var(--vw) * ${p.x})`, ['--s' as string]: p.s }}>
                <img src={PROPS[p.kind]} alt="" draggable={false} />
              </div>
            ))}
            <div className="sc__bb sc__bb--far sc__arch" style={{ left: `calc(var(--vw) * ${WORLD_SCREENS - FINISH_TAIL})` }}>
              <span>ФИНИШ</span>
            </div>
            {lanes.map((l) => (
              <div
                key={'g' + l.lane}
                className={`sc__bb sc__goat sc__goat--${l.lane}`}
                ref={ref(l.lane, 'wrap')}
                style={{ ['--lane' as string]: LANE_COLORS[l.lane].main, ['--lane-dark' as string]: LANE_COLORS[l.lane].dark }}
              >
                <div className="sc__tag"><b>{nameOf(l)}</b><span ref={ref(l.lane, 'pct')}>0%</span></div>
                <span className="sc__bleat" ref={ref(l.lane, 'bleat')}>БЕЕЕ!</span>
                <div className="sc__dust" ref={ref(l.lane, 'dust')}><i /><i /><i /><i /></div>
                <div className="sc__shadow" />
                <div className="sc__body" ref={ref(l.lane, 'body')}><img src={GOAT_IMG[l.lane]} alt="" draggable={false} /></div>
              </div>
            ))}
            {props.near.map((p, i) => (
              <div key={'n' + i} className={`sc__bb sc__bb--near sc__prop--${p.kind}`} style={{ left: `calc(var(--vw) * ${p.x})`, ['--s' as string]: p.s }}>
                <img src={PROPS[p.kind]} alt="" draggable={false} />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* мини-карта всей трассы */}
      <div className="sc__map">
        <span className="sc__map-start">СТАРТ</span>
        <div className="sc__map-track">
          {lanes.map((l) => (
            <div key={l.lane} className={`sc__map-goat sc__map-goat--${l.lane}`} ref={ref(l.lane, 'map')}>
              <img src={GOAT_IMG[l.lane]} alt="" />
            </div>
          ))}
        </div>
        <span className="sc__map-finish">🏁</span>
      </div>

      {/* указатели отставших коз за краем кадра */}
      <div className="sc__edges">
        {lanes.map((l) => (
          <div key={l.lane} className="sc__edge" ref={ref(l.lane, 'edge')} style={{ background: LANE_COLORS[l.lane].main }}>
            ◀ {nameOf(l)} <span ref={ref(l.lane, 'edgePct')}>0%</span>
          </div>
        ))}
      </div>
    </div>
  );
}
