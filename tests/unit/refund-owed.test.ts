// ─── The refund that waits for Solana: asked for while the chain did not answer, started once it does ───
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { owedRefunds } from '../../src/core/settlement/auto-refund';

const s = vi.hoisted(() => ({
  dir: '', silent: false, rows: [] as Array<Record<string, unknown>>, sent: [] as string[],
  sessions: [] as Array<Record<string, unknown>>, settlements: null as Array<Record<string, unknown>> | null,
}));
const SILENT = 'all RPC endpoints failed:\n(no answer after 20 s)';
vi.setConfig({ testTimeout: 30_000 }); // on the public endpoint two transactions are 7 s apart
vi.mock('../../src/main/host', () => ({ getHost: () => ({ dataDir: s.dir }) }));
vi.mock('../../src/core/chain/accounts', () => {
  const read = async (): Promise<unknown[]> => { if (s.silent) throw new Error(SILENT); return s.rows; };
  return { channelsByOwner: read, channelsByAddress: read, userByOwner: async () => { if (s.silent) throw new Error(SILENT); return null; } };
});
vi.mock('../../src/core/chain/program', () => ({ fetchConfig: async () => ({ channelCloseGraceSeconds: 7200 }) }));
vi.mock('../../src/core/chain/builders', () => ({
  startCloseChannel: async ({ channel }: { channel: string }) => `start:${channel}`,
  closeChannel: async ({ ch }: { ch: { address: string } }) => `close:${ch.address}`,
  withdrawUserBalance: vi.fn(), approveDelegate: vi.fn(),
}));
vi.mock('../../src/core/app/signer', () => ({ signAndSend: async (_s: unknown, ixs: string[]) => { s.sent.push(...ixs); return { signature: `sig-${s.sent.length}` }; } }));
vi.mock('../../src/core/app/wallet-status', () => ({ readWalletStatus: async () => ({ grant: null }), lowFundsWarnings: () => [] }));
vi.mock('../../src/main/wallet/vault', () => ({ ownerAddress: () => 'OwnerA', ownerSigner: () => ({}), noWallet: () => ({ error: 'no wallet' }) }));
vi.mock('../../src/main/system/settings', () => ({ getSettings: () => ({}), updateSettings: vi.fn() }));
vi.mock('../../src/main/daemon/manager', () => ({
  daemon: () => ({ listSessions: async () => s.sessions, listChannels: async () => [] }),
  daemonInfo: () => ({ reachable: true, device: 'DevA' }),
  deviceRecord: () => ({ device: 'DevA', owner: 'OwnerA' }),
}));
vi.mock('../../src/main/app-state', () => ({
  patch: (p: { settlements?: Array<Record<string, unknown>> }) => { if (p.settlements) s.settlements = p.settlements; },
  snapshot: () => ({ session: null, settlements: s.settlements }), toast: vi.fn(),
}));
vi.mock('../../src/main/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const owed = await import('../../src/main/services/refund-owed');
const { runSettlement, settleOwedRefund, readSettlements, autoRefundIdle } = await import('../../src/main/services/settlement');

const NOW = Date.now();
const chan = (address: string, openedAt: number): Record<string, unknown> =>
  ({ address, owner: 'OwnerA', node: 'N', opener: 'DevA', mode: 0, status: 0, escrow: '1000', redeemed: '0', closeStartedAt: '0', rentRecipient: 'R', openedAt });
const ended = (channel: string, ms: number): Record<string, unknown> => ({ id: `s-${channel}`, channel, status: 'ended', error: '', endedAt: { seconds: Math.floor(ms / 1000) } });

beforeEach(() => {
  s.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owed-'));
  s.silent = false; s.sent = []; s.settlements = null;
  s.rows = [chan('GbA', Math.floor(NOW / 1000) - 600)];
  s.sessions = [ended('GbA', NOW - 5000)];
});

describe('the wish on disk', () => {
  it('is kept per wallet and taken away alone', () => {
    expect(owed.refundOwedAt('OwnerA')).toBeNull();
    expect(owed.markRefundOwed('OwnerA', 5)).toBe(true);
    expect(owed.markRefundOwed('OwnerB', 7)).toBe(true);
    owed.clearRefundOwed('OwnerA');
    expect(owed.refundOwedAt('OwnerA')).toBeNull();
    expect(owed.refundOwedAt('OwnerB')).toBe(7);
    owed.clearRefundOwed('OwnerB');
    expect(fs.existsSync(path.join(s.dir, owed.REFUND_OWED_FILE))).toBe(false);
  });
  it('a broken file is no wish, never an error', () => {
    fs.writeFileSync(path.join(s.dir, owed.REFUND_OWED_FILE), '{');
    expect(owed.refundOwedAt('OwnerA')).toBeNull();
  });
});

describe('owedRefunds', () => {
  const d = { channel: 'c', status: 'open' as const, mode: 0, openedAt: 100 };
  it('a deposit last used before the wish is due', () => {
    expect(owedRefunds([d], new Map([['c', 200]]), 200_500, 1)).toEqual(['c']);
    expect(owedRefunds([d], new Map(), 200_500, 1)).toEqual(['c']);
  });
  it('a deposit used after it, opened after it, in use or already closing is not', () => {
    expect(owedRefunds([d], new Map([['c', 300]]), 200_500, 1)).toEqual([]);
    expect(owedRefunds([{ ...d, openedAt: 300 }], new Map(), 200_500, 1)).toEqual([]);
    expect(owedRefunds([{ ...d, status: 'in-use' }, { ...d, status: 'closing' }], new Map(), 200_500, 1)).toEqual([]);
  });
});

describe('the refund follows by itself', () => {
  it('nothing happens while Solana is silent; once it answers the poll starts the refund and the wish is done', async () => {
    owed.markRefundOwed('OwnerA', NOW);
    s.silent = true;
    await expect(readSettlements(undefined, { background: true })).rejects.toThrow(/RPC endpoints/);
    expect(s.sent).toEqual([]);
    expect(owed.refundOwedAt('OwnerA')).toBe(NOW);
    s.silent = false;
    await readSettlements(undefined, { background: true });
    await autoRefundIdle(NOW + 60_000);
    expect(s.sent).toEqual(['start:GbA']);
    expect(owed.refundOwedAt('OwnerA')).toBeNull();
  });
  it('control: without the wish the same per-GB deposit is kept for a reconnect', async () => {
    await readSettlements(undefined, { background: true });
    await autoRefundIdle(NOW + 60 * 60_000);
    expect(s.sent).toEqual([]);
  });
  it('the next command does the same, and only for the wish', async () => {
    expect(await settleOwedRefund()).toBe(false);
    expect(s.sent).toEqual([]);
    owed.markRefundOwed('OwnerA', NOW);
    expect(await settleOwedRefund()).toBe(true);
    expect(s.sent).toEqual(['start:GbA']);
  });
  it('a deposit that still reads in use (the session is just closing) keeps the wish for the next look', async () => {
    owed.markRefundOwed('OwnerA', NOW);
    s.sessions = [{ id: 's1', channel: 'GbA', status: 'active', error: '' }];
    expect(await settleOwedRefund()).toBe(false);
    expect(owed.refundOwedAt('OwnerA')).toBe(NOW);
    s.sessions = [ended('GbA', NOW - 5000)];
    expect(await settleOwedRefund()).toBe(true);
    expect(s.sent).toEqual(['start:GbA']);
  });
  it('a full settle run ends the wish; a failed one keeps it', async () => {
    owed.markRefundOwed('OwnerA', NOW);
    s.silent = true;
    expect((await runSettlement()).ok).toBe(false);
    expect(owed.refundOwedAt('OwnerA')).toBe(NOW);
    s.silent = false;
    expect((await runSettlement()).ok).toBe(true);
    expect(owed.refundOwedAt('OwnerA')).toBeNull();
  });
});
