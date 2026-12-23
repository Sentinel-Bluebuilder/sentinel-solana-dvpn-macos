// ─── Servers whose count did not match ours ───
// A session that ended because the server counted more than this device, or a server that was refused for its account of
// a deposit. The app never picks such a server by itself again (Quick connect, connect on launch, `agent up`); the user
// still can, by name.
import type { HistoryEntry } from '../../shared/types';
import { readJson, writeJson } from '../store';
import { log } from '../logger';

const FILE = 'miscounted-servers.json';
export const MISCOUNTED_MS = 30 * 24 * 60 * 60_000;
type Noted = Record<string, number>;

/** From the local history (any wallet of this computer: it is about the server) and from refused connects. */
export function miscountedServers(now = Date.now()): Set<string> {
  const out = new Set<string>();
  try {
    for (const h of readJson<HistoryEntry[]>('history.json', [])) {
      if (/node overcharging/i.test(h.closeReason ?? '') && now - (h.endedAt ?? h.startedAt) < MISCOUNTED_MS) out.add(h.node);
    }
    for (const [node, at] of Object.entries(readJson<Noted>(FILE, {}))) if (now - at < MISCOUNTED_MS) out.add(node);
  } catch (err) {
    log.warn('servers with a wrong count: could not be read', { err: (err as Error).message });
  }
  return out;
}

/** After a refused connect (code 'node-ledger'), which leaves no history entry. */
export function noteMiscounted(node: string, now = Date.now()): void {
  try {
    const kept = Object.entries(readJson<Noted>(FILE, {})).filter(([, at]) => now - at < MISCOUNTED_MS);
    writeJson(FILE, { ...Object.fromEntries(kept), [node]: now });
  } catch (err) {
    log.warn('servers with a wrong count: could not be saved', { node, err: (err as Error).message });
  }
}
