import { useEffect, useState } from 'react';
import { DemoBanner, Logo } from '../components/ui';
import { getBackend } from '../lib/backend';
import { config } from '../lib/config';
import { errorText } from '../lib/errors';
import { navigate } from '../lib/router';
import type { HostRoomSummary, HostUser } from '../lib/types';

const STATUS: Record<string, string> = { lobby: 'ждёт игроков', racing: 'идёт заезд', results: 'между заездами' };

export function HostHome() {
  const api = getBackend('host');
  const [user, setUser] = useState<HostUser | null | undefined>(undefined);
  const [rooms, setRooms] = useState<HostRoomSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const refresh = async () => {
    const u = await api.getHostUser();
    setUser(u);
    if (u) setRooms(await api.listMyRooms().catch(() => []));
  };
  useEffect(() => {
    refresh().catch((e) => {
      setErr(errorText(e));
      setUser(null);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const create = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await api.createRoom();
      navigate('/host/' + r.code);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="page page--center">
      <DemoBanner />
      <Logo />
      {user === undefined && <p className="muted">Загрузка…</p>}
      {user === null && <AuthForm onDone={refresh} />}
      {user && (
        <div className="card stack">
          <p className="muted">Вы вошли как <b>{user.email ?? 'ведущий'}</b></p>
          <button className="btn btn--big" onClick={create} disabled={busy}>
            {busy ? 'Создаём…' : 'Создать комнату'}
          </button>
          {rooms.length > 0 && (
            <div className="stack">
              <h3>Открытые комнаты</h3>
              {rooms.map((r) => (
                <button key={r.id} className="btn btn--ghost btn--row" onClick={() => navigate('/host/' + r.code)}>
                  <b className="mono">{r.code}</b>
                  <span className="muted">{STATUS[r.status] ?? r.status}</span>
                </button>
              ))}
            </div>
          )}
          {err && <p className="error">{err}</p>}
          <button className="link" onClick={() => api.hostSignOut().then(refresh)}>Выйти из аккаунта</button>
        </div>
      )}
    </main>
  );
}

function AuthForm({ onDone }: { onDone: () => void }) {
  const api = getBackend('host');
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      if (mode === 'in') {
        await api.hostSignIn(email.trim(), password);
        onDone();
      } else {
        const r = await api.hostSignUp(email.trim(), password);
        if (r.needsConfirm) setMsg('Аккаунт создан. Подтвердите почту по ссылке из письма, затем войдите.');
        else onDone();
      }
    } catch (e2) {
      setErr(errorText(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card stack" onSubmit={submit}>
      <h2>{mode === 'in' ? 'Вход для ведущего' : 'Регистрация ведущего'}</h2>
      {config.demo && <p className="muted small">В деморежиме подойдут любые почта и пароль.</p>}
      <input className="input" type="email" placeholder="Почта" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
      <input
        className="input"
        type="password"
        placeholder="Пароль (от 6 символов)"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
        minLength={6}
        autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
      />
      <button className="btn btn--big" disabled={busy}>{busy ? '…' : mode === 'in' ? 'Войти' : 'Зарегистрироваться'}</button>
      {err && <p className="error">{err}</p>}
      {msg && <p className="ok">{msg}</p>}
      <button type="button" className="link" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>
        {mode === 'in' ? 'Нет аккаунта? Зарегистрироваться' : 'Уже есть аккаунт? Войти'}
      </button>
    </form>
  );
}
