// ─── Words for a VPN service settings copy that cannot be used (Q0544), shared by the CLI and every screen ───
// DVPN-LINUX Q0544 UI arm: the Kill switch and Settings pages said "Install the service first" on an installed
// service whose copy was empty; the CLI already said what it is. One string, so both say the same.

import { tr } from './i18n';
export const EMPTY_SETTINGS_COPY = 'The copy of the VPN service settings this app reads is empty (the computer stopped while it was being written). Run Install service (Settings) or `devnet-dvpn daemon install` to rewrite it; the service\'s own settings are unchanged.';
export const emptySettingsCopy = (): string => tr('The copy of the VPN service settings this app reads is empty (the computer stopped while it was being written). Run Install service (Settings) or `{command}` to rewrite it; the service\'s own settings are unchanged.', { command: 'devnet-dvpn daemon install' });

/** The banner when the service settings can't be shown: an empty copy says so; otherwise not installed yet. */
export function unreadableSettingsCopy(empty: boolean | undefined): string {
  return empty ? emptySettingsCopy() : tr('The VPN service settings can\'t be read yet. Install the service first.');
}

/** What the Split tunnelling page says when its choices cannot be applied. Nothing chosen yet is said in the words of the
 *  page; every other reason comes from the check of the settings, which already is a whole sentence. */
export function splitInvalidText(split: { mode: string; apps: string[]; routes: string[] }, reason: string | null): string | undefined {
  if (!reason) return undefined;
  if (split.mode !== 'off' && !split.apps.length && !split.routes.length) return tr('Choose at least one app or address first.');
  const text = reason.replace(/^split /, '').replace(/^./, (c) => c.toUpperCase());
  return /[.!?。؟।]$/.test(text) ? text : `${text}.`;
}
