import { useCallback, useEffect, useRef, useState } from 'react';

export type MicStatus = 'idle' | 'requesting' | 'on' | 'denied' | 'unsupported' | 'insecure' | 'error';

/**
 * Микрофон телефона → громкость 0..1.
 * Шумоподавление и автоусиление выключены, чтобы громкость была «честной».
 * takeLevel() возвращает громкость за время с прошлого вызова (смесь среднего и пика).
 */
export function useMic() {
  const [status, setStatus] = useState<MicStatus>(() => {
    if (!window.isSecureContext) return 'insecure';
    if (!navigator.mediaDevices?.getUserMedia) return 'unsupported';
    return 'idle';
  });
  const [level, setLevel] = useState(0);
  const live = useRef(0);
  const acc = useRef({ sum: 0, n: 0, peak: 0 });
  const override = useRef<number | null>(null);
  const cleanup = useRef<(() => void) | null>(null);

  const start = useCallback(async () => {
    if (!window.isSecureContext) return setStatus('insecure');
    if (!navigator.mediaDevices?.getUserMedia) return setStatus('unsupported');
    setStatus('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      await ctx.resume();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      let raf = 0;
      let lastUi = 0;
      const loop = (t: number) => {
        analyser.getFloatTimeDomainData(buf);
        let sq = 0;
        for (let i = 0; i < buf.length; i++) sq += buf[i] * buf[i];
        const rms = Math.sqrt(sq / buf.length);
        const db = 20 * Math.log10(rms + 1e-8);
        // -52 дБ (тихая комната) → 0, -12 дБ (громкий крик у телефона) → 1
        let v = Math.min(1, Math.max(0, (db + 52) / 40));
        if (override.current !== null) v = override.current;
        live.current = v;
        acc.current.sum += v;
        acc.current.n += 1;
        acc.current.peak = Math.max(acc.current.peak, v);
        if (t - lastUi > 50) {
          lastUi = t;
          setLevel(v);
        }
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
      cleanup.current = () => {
        cancelAnimationFrame(raf);
        stream.getTracks().forEach((tr) => tr.stop());
        ctx.close().catch(() => undefined);
      };
      // если система отключила микрофон (звонок и т.п.)
      stream.getAudioTracks()[0]?.addEventListener('ended', () => setStatus('error'));
      setStatus('on');
    } catch (e) {
      const name = (e as DOMException)?.name;
      setStatus(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'error');
    }
  }, []);

  useEffect(() => () => cleanup.current?.(), []);

  const takeLevel = useCallback(() => {
    const { sum, n, peak } = acc.current;
    acc.current = { sum: 0, n: 0, peak: 0 };
    if (override.current !== null) return override.current;
    if (!n) return live.current;
    return Math.min(1, 0.6 * (sum / n) + 0.4 * peak);
  }, []);

  /** Только для деморежима: «кричать» кнопкой без микрофона */
  const setOverride = useCallback((v: number | null) => {
    override.current = v;
    if (v !== null) {
      live.current = v;
      setLevel(v);
    } else if (!cleanup.current) {
      live.current = 0;
      setLevel(0);
    }
  }, []);

  return { status, level, start, takeLevel, setOverride };
}
