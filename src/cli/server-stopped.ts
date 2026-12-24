// ─── The server stopped serving (hub docs/BAND-M-RESULTS.md: E-35 / E-36 / E-37, Linux rc.3) ───
// After the daemon logged "session ended" / "stopped working", `agent status` and `agent up` still answered
// connected:true with exitIp == the direct address (the agent thought it was tunnelled), and a later answer said
// connected:false with no word why. A refusal after the deposit answered "unknown" while `agent status` showed
// no deposit. These pure helpers decide "the traffic is NOT going through the server" and word the answer.
import type { PendingSettlement } from '../shared/types';
import { tdvpn } from '../core/chain/amounts';
import { connectedElsewhere, ELSEWHERE_KEEP_S } from '../core/session/elsewhere';

const CLI = 'devnet-dvpn';

export interface ExitIp { ip: string; directIp?: string | null; viaProxy?: boolean }

/** The measured exit address is the computer's own: the session is up on paper only. */
export function exitIsDirect(ip: ExitIp | null | undefined, home: string | null | undefined): boolean {
  // Only against the address read before the session (home-ip.json). `directIp === ip` through SOCKS is NOT a sign:
  // a whole-device session exits both ways by the node (Windows rc2). Unknown home: cannot tell, so alive.
  return !!ip?.ip && !!home && ip.ip === home;
}

export type EndKind = 'server-stopped' | 'no-answer';
/** Why the service ended a session. "stopped working" and "connection lost" mean it got no answer and gave up: the
 *  server may be fine and the path cut, so that is never told as "the server stopped". null = another reason. */
export function endKind(reason: string | null | undefined): EndKind | null {
  if (!reason) return null;
  if (/node api refused|server stopped(?! working)/i.test(reason)) return 'server-stopped';
  return /stopped working|connection (to this server )?(was )?lost/i.test(reason) ? 'no-answer' : null;
}
export function stoppedReason(reason: string | null | undefined): boolean { return endKind(reason) !== null; }

export const END_MESSAGE: Readonly<Record<EndKind, string>> = {
  'server-stopped': 'The node stopped serving; your traffic is NOT going through it.',
  'no-answer': 'No answer from the node, so the VPN connection ended; your traffic is NOT going through it.',
};
/** The session is still listed as running, but its exit address is this computer's own. */
export const NOT_THROUGH_NODE = 'The VPN session is up, but your traffic is NOT going through the node.';
export const SERVER_STOPPED_NEXT = `${CLI} agent up --yes`;
export const SERVER_STOPPED_ALSO = `${CLI} agent down --yes`;

/** The same wallet connected to the same node from another device or app. Both commands end that other connection, so
 *  neither is ever `next`. */
export const ELSEWHERE_MESSAGE = 'This wallet connected to the same node from another device or app, so the connection here ended; your traffic is NOT going through it. The other connection uses the same deposit or plan; nothing new was paid.';
export const ELSEWHERE_ALSO = `${CLI} agent up --yes connects here again and ends the other connection; ${CLI} agent down --yes closes the deposit, which ends it too`;

/** The last session, when it ended that way: while its deposit is open (a day at most), or for 30 min when it had none. */
export function endedElsewhere(last: { node: string; channel: string; endedAt: number | null; closeReason: string | null } | undefined, rows: PendingSettlement[] | null, now = Date.now()): { node: string; endedAt: string } | null {
  if (!last?.endedAt || !connectedElsewhere(last.closeReason)) return null;
  const open = !!last.channel && (rows === null || rows.some((x) => x.channel === last.channel && (x.status === 'open' || x.status === 'ready' || x.status === 'in-use')));
  if (last.channel && !open) return null; // closed or closing: the normal next step
  return now - last.endedAt < (open ? ELSEWHERE_KEEP_S * 1000 : 30 * 60_000) ? { node: last.node, endedAt: new Date(last.endedAt).toISOString() } : null;
}

/** Deposit-safe sentence: what happens to the money, and when it is back. */
export function depositSafe(rows: PendingSettlement[], now = Date.now()): string {
  const due = rows.filter((x) => x.status === 'open' || x.status === 'ready' || x.status === 'closing' || x.status === 'in-use');
  if (!due.length) return 'No deposit is open.';
  const total = due.reduce((t, x) => t + BigInt(x.refundable || '0'), 0n);
  const readyAt = due.reduce((t, x) => Math.max(t, x.readyAt ?? 0), 0);
  const when = readyAt && readyAt * 1000 > now ? `after ${new Date(readyAt * 1000).toISOString()}` : 'now';
  return `Your deposit is safe: ${CLI} agent down --yes closes it and the unused ${tdvpn(total)} tDVPN is refunded (${when}).`;
}

/** One line per deposit for `agent status`; closing ones carry readyAt. */
export function depositRows(rows: PendingSettlement[]): Array<{ channel: string; node: string; status: string; refundable: string; readyAt: number | null }> {
  return rows
    .filter((x) => x.status === 'open' || x.status === 'ready' || x.status === 'closing' || x.status === 'in-use')
    .map((x) => ({ channel: x.channel, node: x.node, status: x.status, refundable: tdvpn(x.refundable), readyAt: x.readyAt ?? null }));
}

/** `agent status` next when no session is live and a deposit is still on chain (never "agent up", which opens a second one). */
export function depositNext(rows: PendingSettlement[]): string | null {
  const refundNow = rows.some((x) => x.status === 'open' || x.status === 'ready');
  if (refundNow) return `${CLI} agent down --yes`;
  const closing = rows.filter((x) => x.status === 'closing');
  if (!closing.length) return null;
  const readyAt = closing.reduce((t, x) => Math.max(t, x.readyAt ?? 0), 0);
  // W15 (the agent tools rc.8, T-A A8 + T-C CE1): the same line `agent down` prints, so the two answers never disagree.
  return readyAt ? `${CLI} settle run --yes after ${new Date(readyAt * 1000).toISOString()} (a closing deposit waits 2 h), then ${CLI} settle withdraw --yes` : `${CLI} settle list`;
}
