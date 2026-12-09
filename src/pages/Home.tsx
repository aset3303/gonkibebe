import { useState } from 'react';
import { Logo } from '../components/ui';
import { navigate } from '../lib/router';

export function Home() {
  const [code, setCode] = useState('');
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  return (
    <main className="page page--center">
      <Logo />
      <p className="lead">Кто громче заблеет — тот быстрее прибежит!</p>
      <div className="card stack">
        <button className="btn btn--big" onClick={() => navigate('/host')}>Я ведущий — создать игру</button>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (clean.length === 6) navigate('/join/' + clean);
          }}
        >
          <input
            className="input input--code"
            placeholder="КОД"
            value={clean}
            onChange={(e) => setCode(e.target.value)}
            autoCapitalize="characters"
            inputMode="text"
            aria-label="Код комнаты"
          />
          <button className="btn btn--ghost" disabled={clean.length !== 6}>Войти</button>
        </form>
        <p className="muted small">Гостям проще отсканировать QR-код с экрана ведущего.</p>
      </div>
    </main>
  );
}
