const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const key = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';
const forceDemo = String(import.meta.env.VITE_DEMO_MODE ?? '').toLowerCase() === 'true';

const looksConfigured = /^https?:\/\//.test(url) && key.length > 20 && !url.includes('your-project-ref');

export const config = {
  supabaseUrl: url,
  supabaseKey: key,
  /** Локальный деморежим: без Supabase, всё хранится в этом браузере */
  demo: forceDemo || !looksConfigured,
  demoReason: forceDemo ? 'VITE_DEMO_MODE=true' : 'не заданы VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY',
};
