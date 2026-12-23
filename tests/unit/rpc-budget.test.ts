// RPC review 2026-12-14: the background reads are counted, so a change that makes them dearer fails here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const s = vi.hoisted(() => ({
  owner: 'OWNER', rows: [] as Array<Record<string, unknown>>, live: [] as string[],
  scans: 0, known: [] as string[][], duringScan: null as null | (() => void),
}));
vi.mock('../../src/core/chain/accounts', () => ({
  channelsByOwner: async () => { s.scans += 1; const r = [...s.rows]; s.duringScan?.(); return r; },
  channelsByAddress: async (a: string[]) => { s.known.push(a); return s.rows.filter((r) => a.includes(String(r.address))); },
  userByOwner: async () => null,
}));
vi.mock('../../src/core/chain/program', () => ({ fetchConfig: async () => ({ channelCloseGraceSeconds: 7200 }) }));
vi.mock('../../src/core/chain/builders', () => ({ startCloseChannel: vi.fn(), closeChannel: vi.fn(), withdrawUserBalance: vi.fn(), approveDelegate: vi.fn() }));
vi.mock('../../src/core/app/signer', () => ({ signAndSend: vi.fn() }));
vi.mock('../../src/core/app/wallet-status', () => ({ readWalletStatus: async () => ({ grant: null }), lowFundsWarnings: () => [] }));
vi.mock('../../src/main/wallet/vault', () => ({ ownerAddress: () => s.owner, ownerKeypair: () => null, ownerSigner: () => ({}), noWallet: () => ({ error: 'no wallet' }) }));
vi.mock('../../src/main/system/settings', () => ({ getSettings: () => ({}), updateSettings: vi.fn() }));
vi.mock('../../src/main/daemon/manager', () => ({
  daemon: () => ({ listSessions: async () => s.live.map((channel) => ({ channel, status: 2, error: '' })), listChannels: async () => [] }),
  daemonInfo: () => ({ reachable: true, device: 'DEV' }),
  deviceRecord: () => ({ device: 'DEV', owner: s.owner, home: '/c0', at: 1 }),
  startServiceIfStopped: vi.fn(),
}));
vi.mock('../../src/core/session/state', async (orig) => ({ ...await orig<object>(), phaseFromDaemon: () => 'connected' }));
vi.mock('../../src/main/app-state', () => ({ patch: vi.fn(), snapshot: () => ({ session: null }), toast: vi.fn() }));
vi.mock('../../src/main/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { readSettlements, rescanDeposits, DEPOSIT_SCAN_MS } = await import('../../src/main/services/settlement');
const chan = (address: string) => ({ address, owner: s.owner, node: 'N', opener: 'DEV', mode: 0, status: 0, escrow: '1000', redeemed: '0', closeStartedAt: '0', rentPayer: 'DEV' });
const bg = (): Promise<string[]> => readSettlements(undefined, { background: true }).then((l) => l.map((x) => x.channel));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  rescanDeposits();
  Object.assign(s, { owner: 'OWNER', live: [], scans: 0, known: [], duringScan: null });
  s.rows = [chan('a'), chan('b')];
});
afterEach(() => { vi.useRealTimers(); });

describe('deposit timer', () => {
  it('ten runs in ten minutes: one scan, then one read of the known deposits each', async () => {
    for (let i = 0; i < 10; i++) { expect(await bg()).toEqual(['a', 'b']); vi.advanceTimersByTime(DEPOSIT_SCAN_MS / 10); }
    expect([s.scans, s.known.length]).toEqual([1, 9]);
    await bg();
    expect(s.scans).toBe(2);
  });
  it('a closed deposit leaves the list without a scan', async () => {
    await bg();
    s.rows = [chan('b')];
    expect(await bg()).toEqual(['b']);
    expect(s.scans).toBe(1);
  });
  it('a session on a deposit it does not know scans at once', async () => {
    await bg();
    s.rows.push(chan('new'));
    s.live = ['new'];
    expect(await bg()).toContain('new');
    expect(s.scans).toBe(2);
  });
  it('screens, the CLI and refunds always scan', async () => {
    await bg();
    await readSettlements();
    await readSettlements();
    expect([s.scans, s.known.length]).toEqual([3, 0]);
  });
  it("another wallet never gets the first one's deposits", async () => {
    await bg();
    s.owner = 'OTHER';
    s.rows = [];
    expect(await bg()).toEqual([]);
    expect(s.scans).toBe(2);
  });
  it('a scan that was running when a new one was asked for is not remembered', async () => {
    s.duringScan = () => { s.duringScan = null; rescanDeposits(); };
    await bg();
    await bg();
    expect(s.scans).toBe(2);
  });
});
