import { Home } from './pages/Home';
import { HostHome } from './pages/HostHome';
import { HostRoom } from './pages/HostRoom';
import { Join } from './pages/Join';
import { navigate, usePath } from './lib/router';

const CODE = '([A-Za-z0-9]{6})';

export default function App() {
  const path = usePath().replace(/\/+$/, '') || '/';
  let m: RegExpMatchArray | null;
  if ((m = path.match(new RegExp(`^/join/${CODE}$`)))) return <Join key={m[1]} code={m[1].toUpperCase()} />;
  if ((m = path.match(new RegExp(`^/host/${CODE}$`)))) return <HostRoom key={m[1]} code={m[1].toUpperCase()} />;
  if (path === '/host') return <HostHome />;
  if (path === '/') return <Home />;
  if (path.startsWith('/join')) {
    return (
      <main className="page page--center phone">
        <div className="card stack">
          <div className="emoji">🤷</div>
          <p className="big">Неверная ссылка: код комнаты должен состоять из 6 букв и цифр.</p>
          <button className="btn" onClick={() => navigate('/')}>На главную</button>
        </div>
      </main>
    );
  }
  return (
    <main className="page page--center">
      <div className="card stack">
        <p className="big">Такой страницы нет.</p>
        <button className="btn" onClick={() => navigate('/')}>На главную</button>
      </div>
    </main>
  );
}
