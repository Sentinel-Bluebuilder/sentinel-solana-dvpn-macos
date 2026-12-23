// ─── The app's language in the main process (B5) ───
// Main writes sentences too (connect errors, toasts, tray menu), so it runs in the same language as the screens.
// It decides which one: the saved choice, else the system's languages, else English (resolveLanguage). The
// screens follow snapshot().language, so both processes always show one language.
// A change in Settings applies at once: the state is sent again and the tray menu rebuilt in the new language.
// The title of the connection and the plain "Disconnected." follow at once: the first was English until the first
// connect, the second came up as an orange bar in the old language. Any other sentence already stored in the state
// (the last error, another close message) keeps the language it was written in until it is next replaced.
import { resolveLanguage, onLanguageChange, tr } from '../shared/i18n';
// Not through the i18n index: the CLI imports that, and must not carry the language files.
import { applyLanguage } from '../shared/i18n/catalogs';
import { getSettings, onSettingsChanged } from './system/settings';
import { patch, snapshot } from './app-state';
import { RECONNECTING_TITLE, viewFor } from '../core/session/state';
import { log } from './logger';

let saved: string | null = null;

async function use(systemLanguages: readonly string[]): Promise<void> {
  saved = getSettings().language;
  const want = resolveLanguage(saved, systemLanguages);
  // What is stored now, read in the language it was written in.
  const { conn, lastCloseMessage: closed } = snapshot();
  const plain = conn.title === viewFor(conn.phase).title;
  const direct = conn.title === RECONNECTING_TITLE().direct;
  const plainEnd = !!closed && closed.message === tr('Disconnected.');
  const code = await applyLanguage(want);
  if (code !== want) log.warn('language files did not load; English instead', { want });
  log.info('language', { code, saved: saved || 'system' });
  const title = direct ? RECONNECTING_TITLE().direct : plain ? viewFor(conn.phase).title : null;
  patch({
    language: code,
    ...(title && snapshot().conn === conn ? { conn: { ...conn, title } } : {}),
    ...(plainEnd && snapshot().lastCloseMessage === closed ? { lastCloseMessage: { ...closed!, message: tr('Disconnected.') } } : {}),
  });
}

/** Call once at start, before the window opens. `onChange` runs after every switch (the tray rebuild). */
export async function startLanguage(systemLanguages: readonly string[], onChange: () => void = () => {}): Promise<void> {
  onLanguageChange(() => {
    try { onChange(); } catch (err) { log.warn('language: redraw after a switch failed', { err: (err as Error).message }); }
  });
  await use(systemLanguages);
  onSettingsChanged((s) => {
    if (s.language === saved) return;
    use(systemLanguages).catch((err: unknown) => log.error('language switch failed', { err: (err as Error)?.message ?? String(err) }));
  });
}
