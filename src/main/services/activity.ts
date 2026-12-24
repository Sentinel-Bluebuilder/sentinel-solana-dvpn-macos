// ─── Activity (F7.6, F8.7, F13.1–F13.4) ───
// Daemon-side sessions / channels / tickets, the spend summary, recent servers,
// and topping up a deposit that is still open with a server.
import type { Result } from '../../shared/types';
import type { DaemonChannel, DaemonTicket } from '../../core/daemon/client';
import { channelByPda, channelsByOwner } from '../../core/chain/accounts';
import { fundChannels } from '../../core/chain/builders';
import { CHANNEL_STATUS_CLOSING, CHANNEL_STATUS_OPEN } from '../../core/chain/idl';
import { toBaseUnits } from '../../core/chain/amounts';
import { signAndSend } from '../../core/app/signer';
import { describeInstructionError } from '../../core/chain/errors';
import { daemon, daemonInfo } from '../daemon/manager';
import { serviceView } from '../../core/daemon/service-state';
import { noWallet, ownerAddress, ownerSigner } from '../wallet/vault';
import { listHistory } from './history';
import { toLive } from './connection';
import { refreshWallet } from './wallet';
import type { LiveSession } from '../../shared/types';
import { log } from '../logger';
import { tr } from '../../shared/i18n';

export interface DaemonLists { sessions: LiveSession[]; channels: DaemonChannel[]; tickets: DaemonTicket[]; error: string | null }

/**
 * dvpnd keeps listing a deposit as "open" after the app has started closing it (settlement), so a
 * top-up of it was offered and then refused (VM sweep 2026-10-21). Show the chain's status and
 * escrow instead; a deposit whose account is gone is "closed". Falls back to dvpnd's view.
 */
export async function withChainStatus(chans: DaemonChannel[]): Promise<DaemonChannel[]> {
  const owner = ownerAddress();
  if (!owner) return chans;
  try {
    const onChain = new Map((await channelsByOwner(owner)).map((c) => [String(c.address), c]));
    // Q0425 (the Linux app TLX 0.1.15): the service lists only the deposits ITS device opened (its local history). One this wallet
    // opened from an earlier device home (wallet switch, reinstall) is still the user's money on chain: list it too,
    // from the chain account, so it can be refunded.
    const known = new Set(chans.map((c) => c.address));
    const chainOnly: DaemonChannel[] = [...onChain.values()].filter((ch) => !known.has(String(ch.address))).map((ch) => {
      const s = Number(ch.status);
      return {
        address: String(ch.address),
        node: String(ch.node ?? ''),
        mode: Number(ch.mode ?? 0),
        escrow: String(ch.escrow ?? '0'),
        cumulative: String(ch.redeemed ?? '0'),
        openedAt: String(ch.openedAt ?? ch.opened_at ?? '0'),
        status: s === CHANNEL_STATUS_OPEN ? 'open' : s === CHANNEL_STATUS_CLOSING ? 'closing' : 'closed',
      };
    });
    return [...chans.map((c) => {
      const ch = onChain.get(c.address);
      if (!ch) return { ...c, status: 'closed' };
      const s = Number(ch.status);
      // Refused by its server and about to be closed: the chain still says open until the close lands.
      const status = s === CHANNEL_STATUS_OPEN && c.status === 'retiring' ? 'retiring' : s === CHANNEL_STATUS_OPEN ? 'open' : s === CHANNEL_STATUS_CLOSING ? 'closing' : c.status;
      const escrow = BigInt(String(ch.escrow ?? '0')) > BigInt(c.escrow || '0') ? String(ch.escrow) : c.escrow;
      // dvpnd cf4c372 lists deposits opened by the older build with node "" and mode 0 (seen by the Linux app).
      const node = c.node || (ch.node ? String(ch.node) : '');
      const mode = Number(c.mode) || Number(ch.mode) || 0;
      return { ...c, status, escrow, node, mode };
    }), ...chainOnly];
  } catch (err) {
    log.warn('chain status of deposits unavailable; showing the VPN service view', { err: (err as Error).message });
    return chans;
  }
}

export async function daemonLists(): Promise<DaemonLists> {
  // Row 126: the same sentence as every other screen for the state the service is in.
  const d = daemonInfo();
  if (!d.reachable) return { sessions: [], channels: [], tickets: [], error: d.service?.sentence || d.error || serviceView('stopped').sentence };
  try {
    const [sessions, raw, tickets] = await Promise.all([daemon().listSessions(), daemon().listChannels(), daemon().listTickets()]);
    const channels = await withChainStatus(raw);
    return { sessions: sessions.map(toLive), channels, tickets, error: null };
  } catch (err) {
    log.warn('daemon lists failed', { err: (err as Error).message });
    return { sessions: [], channels: [], tickets: [], error: (err as Error).message };
  }
}

export interface SpendSummary { sessions: number; spent: string; bytes: string; last30Spent: string; byNode: Array<{ node: string; country: string; sessions: number; spent: string }> }

export function spendSummary(now = Date.now()): SpendSummary {
  const h = listHistory();
  const cutoff = now - 30 * 86_400_000;
  const by = new Map<string, { node: string; country: string; sessions: number; spent: bigint }>();
  let spent = 0n; let bytes = 0n; let last30 = 0n;
  for (const e of h) {
    const s = BigInt(e.spent || '0');
    spent += s;
    bytes += BigInt(e.rxBytes || '0') + BigInt(e.txBytes || '0');
    if (e.startedAt >= cutoff) last30 += s;
    const row = by.get(e.node) ?? { node: e.node, country: e.country, sessions: 0, spent: 0n };
    row.sessions += 1; row.spent += s;
    by.set(e.node, row);
  }
  return {
    sessions: h.length, spent: spent.toString(), bytes: bytes.toString(), last30Spent: last30.toString(),
    byNode: [...by.values()].sort((a, b) => (b.spent > a.spent ? 1 : -1)).slice(0, 10).map((r) => ({ ...r, spent: r.spent.toString() })),
  };
}

/** Servers used most recently, newest first (F7.6). */
export function recentNodes(limit = 8): string[] {
  const seen: string[] = [];
  for (const e of [...listHistory()].sort((a, b) => b.startedAt - a.startedAt)) {
    if (!seen.includes(e.node)) seen.push(e.node);
    if (seen.length >= limit) break;
  }
  return seen;
}

/** Add tDVPN to a deposit that is still open (F8.7) so a session can keep using it. */
export async function fundChannel(channel: string, amountTdvpn: string): Promise<Result<string>> {
  const owner = ownerAddress();
  if (!owner) return { ok: false, ...noWallet() };
  let amount: string;
  try { amount = toBaseUnits(amountTdvpn); } catch (err) { return { ok: false, error: (err as Error).message, code: 'invalid-amount' }; }
  if (BigInt(amount) <= 0n) return { ok: false, error: tr('Enter an amount.'), code: 'invalid-amount' };
  // Read the one channel: a by-owner list can lag behind a channel opened seconds ago.
  const mine = await channelByPda(channel);
  if (!mine) return { ok: false, error: tr('That deposit was not found on the network (it may already be closed).'), code: 'not-found' };
  if (String(mine.owner) !== owner) return { ok: false, error: tr('That deposit is not yours.'), code: 'not-owner' };
  if (Number(mine.status) !== CHANNEL_STATUS_OPEN) return { ok: false, error: tr('That deposit is closing; it cannot be topped up.'), code: 'not-open' };
  try {
    const r = await signAndSend(ownerSigner(), [await fundChannels({ owner, channels: [{ address: channel, amount }] })], 'fund_channels');
    await refreshWallet();
    return { ok: true, data: r.signature };
  } catch (err) {
    return { ok: false, error: describeInstructionError(err) ?? (err as Error).message, code: 'fund-failed' };
  }
}
