const MESSAGES: [string, string][] = [
  ['ROOM_NOT_FOUND', 'Комната не найдена. Проверьте ссылку или код комнаты.'],
  ['ROOM_CLOSED', 'Эта игра уже завершена. Попросите ведущего создать новую комнату.'],
  ['ROOM_FULL', 'В комнате уже слишком много гостей.'],
  ['NOT_HOST', 'Управлять комнатой может только её ведущий.'],
  ['NOT_YOUR_ROOM', 'Это не ваша комната. Войдите аккаунтом ведущего, который её создал.'],
  ['HOST_ONLY', 'Создавать комнаты может только ведущий с аккаунтом (не гость).'],
  ['NEED_TWO_PLAYERS', 'Для заезда нужно минимум два игрока.'],
  ['RACE_IN_PROGRESS', 'Заезд уже идёт.'],
  ['PLAYER_IS_RACING', 'Нельзя удалить игрока, пока он бежит.'],
  ['NOT_RACER', 'Вы сейчас не участвуете в заезде.'],
  ['NOT_MEMBER', 'Вы не участник этой комнаты.'],
  ['NOT_AUTHENTICATED', 'Сессия истекла. Обновите страницу.'],
  ['Anonymous sign-ins are disabled', 'В Supabase выключен анонимный вход. Включите: Authentication → Sign In / Providers → Allow anonymous sign-ins.'],
  ['Invalid login credentials', 'Неверная почта или пароль.'],
  ['Email not confirmed', 'Почта не подтверждена. Откройте письмо от Supabase и перейдите по ссылке.'],
  ['User already registered', 'Такой аккаунт уже есть — нажмите «Войти».'],
  ['Password should be at least', 'Пароль слишком короткий (минимум 6 символов).'],
  ['rate limit', 'Слишком много попыток. Подождите минуту.'],
  ['Failed to fetch', 'Нет связи с сервером. Проверьте интернет.'],
  ['NetworkError', 'Нет связи с сервером. Проверьте интернет.'],
  ['Load failed', 'Нет связи с сервером. Проверьте интернет.'],
];

export function errorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  for (const [k, v] of MESSAGES) if (raw.includes(k)) return v;
  return 'Что-то пошло не так: ' + raw;
}

export function errorCode(e: unknown): string | null {
  const raw = e instanceof Error ? e.message : String((e as { message?: unknown })?.message ?? e);
  const m = raw.match(/[A-Z_]{6,}/);
  return m ? m[0] : null;
}
