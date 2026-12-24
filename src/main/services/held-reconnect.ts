// ─── The VPN dropped under the kill switch and the service gave up: keep trying (L7) ───
// The switch promises "internet is blocked until it reconnects". dvpnd (final6.14) waits for the network and then tries
// three times, but gives up at once when the server says "replaced" (its own first try timed out after the server had
// opened a session for it) or when the first data after a redial does not flow. Nothing reconnected after that: live,
// 60 s without internet, blocked for the whole 300 s watched (run 51210836103 OpenVPN, 51191250994 WireGuard). The app's
// own checks cannot pass the block, so the service is asked directly: same server, same deposit, never a new one.
import { connectedElsewhere } from '../../core/session/elsewhere';
import { log } from '../logger';

/** Pauses between the tries; the last one repeats. */
export const HELD_WAITS_MS = [5_000, 10_000, 20_000, 40_000, 60_000];
export const HELD_MAX_MS = 2 * 60 * 60_000;

/** The ends that a new try can mend. A used-up deposit, a price change or a server that closed it is not among them. */
export function retriesAfter(reason: string): boolean {
  return !refusedForGood(reason) && !connectedElsewhere(reason) && /\breplaced\b|stopped working|connection lost/i.test(reason);
}

/** A refusal that stays the same however often the same deposit is offered. */
export function refusedForGood(err: string): boolean {
  return /cannot cover the prepay|prepay_below_minimum|channel_not_open|channel_node_reopened|channel_node_stale|account not found|credit_exhausted|spending permission|allowance|delegat|current session|refused the deposit|deposit cannot be used any more|plan does not admit/i.test(err);
}

export interface HeldTry {
  node: string;
  /** Still blocked with no session, and nothing else has taken over. */
  held: () => boolean;
  /** One start through the VPN service. False = the deposit cannot be used any more. */
  start: (id: number) => Promise<boolean>;
  /** The tries are over without a session. */
  gaveUp: () => void;
}

let enabled = false;
/** Only the app: a command of the CLI ends and cannot keep trying. */
export function enableHeldReconnect(): void { enabled = true; }
export function heldReconnectOn(): boolean { return enabled; }

let run = 0;
let trying: Promise<void> | null = null;
let wake: (() => void) | null = null;

let kept = false;
/**
 * The user takes over: no further try. For 'connect' it waits for a try that is under way and keeps the session if that one
 * comes up; for 'end' (Disconnect, Restore network) it does not wait: that stop also stops the try.
 */
export async function stopHeldReconnect(why: 'connect' | 'end'): Promise<void> {
  run += 1;
  kept = why === 'connect';
  wake?.();
  if (kept) await trying;
}

/** Is the session of this try still wanted? Asked once the service has started it. */
export function heldRunWanted(id: number): boolean { return id === run || kept; }

export async function keepReconnecting(t: HeldTry, waits = HELD_WAITS_MS, maxMs = HELD_MAX_MS): Promise<void> {
  const mine = ++run;
  kept = false;
  const end = Date.now() + maxMs;
  for (let i = 0; Date.now() < end; i++) {
    await new Promise<void>((r) => { const timer = setTimeout(r, waits[Math.min(i, waits.length - 1)]); wake = () => { clearTimeout(timer); r(); }; });
    if (mine !== run || !t.held()) return;
    log.info('blocked after a drop: asking the VPN service to reconnect', { node: t.node, attempt: i + 1 });
    let go = true;
    const one = t.start(mine).then((usable) => { go = usable; }, (err: unknown) => {
      const text = (err as Error).message;
      go = !refusedForGood(text);
      log.warn('blocked after a drop: this try failed', { node: t.node, attempt: i + 1, again: go, err: text });
    });
    trying = one;
    await one;
    if (trying === one) trying = null;
    if (mine !== run || !t.held()) return;
    if (!go) break;
  }
  log.warn('blocked after a drop: no further tries', { node: t.node });
  t.gaveUp();
}
