// ─── A refund the person asked for while Solana did not answer ───
// `agent down --yes` leaves the VPN first and closes the deposits after it. When the chain cannot be reached at that
// moment, the wish is kept here (data folder, so the app and the CLI agree) and the refund starts by itself once the
// chain answers: with the settlements poll of the open app, or with the next `agent status`.
// Per wallet, the time of the wish: a deposit used again after it is not part of it.
import fs from 'node:fs';
import path from 'node:path';
import { getHost } from '../host';
import { log } from '../logger';

export const REFUND_OWED_FILE = 'refund-owed.json';

function owedPath(): string | null {
  try {
    const dir = getHost().dataDir;
    return dir ? path.join(dir, REFUND_OWED_FILE) : null;
  } catch (err) {
    log.warn('refund owed: no data folder', { err: (err as Error).message });
    return null;
  }
}

function readOwed(file: string): Record<string, number> {
  try {
    if (!fs.existsSync(file)) return {};
    const v: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1])));
  } catch (err) {
    log.warn('refund owed: list unreadable, taken as empty', { err: (err as Error).message });
    return {};
  }
}

function write(file: string, v: Record<string, number>): boolean {
  try {
    if (Object.keys(v).length) fs.writeFileSync(file, JSON.stringify(v));
    else fs.rmSync(file, { force: true });
    return true;
  } catch (err) {
    log.warn('refund owed: could not save', { err: (err as Error).message });
    return false;
  }
}

/** The person wants every deposit of this wallet back that was not used after `at`. False = it could not be kept. */
export function markRefundOwed(owner: string, at = Date.now()): boolean {
  const f = owedPath();
  return f ? write(f, { ...readOwed(f), [owner]: at }) : false;
}

/** When this wallet asked for its deposits back (ms), or null when nothing is waiting. Never throws. */
export function refundOwedAt(owner: string | null): number | null {
  const f = owner ? owedPath() : null;
  return f ? readOwed(f)[owner!] ?? null : null;
}

export function clearRefundOwed(owner: string): void {
  const f = owedPath();
  if (!f) return;
  const all = readOwed(f);
  if (!(owner in all)) return;
  delete all[owner];
  write(f, all);
}
