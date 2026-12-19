// ─── The one page the main window may show ───
import { pathToFileURL } from 'node:url';

/** Only the app's own page, not any file:// address: a page in this window gets the app's bridge. */
export function isAppPage(url: string, page: string): boolean {
  return url.split(/[?#]/)[0].toLowerCase() === pathToFileURL(page).href.toLowerCase();
}
