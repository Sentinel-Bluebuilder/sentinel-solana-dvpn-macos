// ─── "Nothing was paid" is said only when it is known, and no second deposit is paid beside an unfinished one ───
// The service writes a deposit in its own list ("pending") before it sends the payment. When it finds a pending deposit
// on chain it marks it open and opens the new one that was asked for as well. So the app looks in that list first, and
// again after a failed start.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = { address: string; node: string; status: string; mode: number; escrow: string; cumulative: string; openedAt: string };
const st = vi.hoisted(() => ({
  rows: [] as unknown[] | null,
  listFails: 0,
  preflight: null as string | null,
  creds: [] as Array<Record<string, unknown>>,
  start: (async () => { throw new Error('unset'); }) as (cred: Record<string, unknown>) => Promise<unknown>,
  state: { session: null as unknown, conn: { phase: 'idle' } as Record<string, unknown>, lastConnectError: null as unknown },
}));
// The real error table, with waits of a millisecond.
vi.mock('../../src/core/session/state', async (original) => ({ ...await original<object>(), RPC_BUSY_DELAYS_MS: [1, 1], ADOPT_LAG_DELAYS_MS: [1, 1] }));
vi.mock('../../src/main/app-state', () => ({
  snapshot: () => st.state,
  patch: vi.fn((p: Record<string, unknown>) => { Object.assign(st.state, p); }),
  setSplitInEffect: vi.fn(), setWholeDeviceInEffect: vi.fn(), setRedialFollow: vi.fn(), toast: vi.fn(),
}));
vi.mock('../../src/main/daemon/manager', () => ({
  daemon: () => ({
    listChannels: async () => { if (!st.rows || st.listFails-- > 0) throw new Error('the list cannot be read'); return st.rows; },
    listSessions: async () => [],
    startSession: async (_node: string, cred: Record<string, unknown>) => { st.creds.push(cred); return st.start(cred); },
    stopSession: async () => ({ session: null, killSwitchReleased: false, dnsRevertFailed: false }),
    watchSession: () => () => undefined,
  }),
  daemonInfo: () => ({ reachable: true, device: 'Dev', networkOk: true }),
  deviceRecord: () => ({ owner: 'Owner', home: '/h' }),
  startServiceIfStopped: async () => 'running',
  withLinkWatch: async <T,>(fn: () => Promise<T>): Promise<T> => fn(),
}));
vi.mock('../../src/main/services/daemon-wait', () => ({ SERVICE_WAIT_MS: 1, waitForDaemon: async () => ({ reachable: true, device: 'Dev', networkOk: true }) }));
vi.mock('../../src/main/wallet/vault', () => ({ ownerAddress: () => 'Owner' }));
vi.mock('../../src/main/services/wallet', () => ({ ensureDevicePermission: async () => null, serviceSwitchPending: () => false }));
// The app's own read of the chain does not show the unfinished deposit yet.
vi.mock('../../src/main/services/connect-checks', () => ({
  preflight: async () => { if (st.preflight) throw new Error(st.preflight); return null; }, reusableChannel: async () => null, prepayCost: () => '1',
  planLimitReached: async () => null, heldTicket: async () => null, nodeHasRoom: async () => false, markReuseRefused: vi.fn(),
}));
vi.mock('../../src/main/home-ip', () => ({ ensureHomeIp: async () => undefined }));
vi.mock('../../src/core/nodes/discovery', () => ({ discoverNode: async () => ({ pricePerGb: '1000', pricePerHour: '1000', country: 'US' }) }));
vi.mock('../../src/main/logger', () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('../../src/main/services/history', () => ({ recordStart: vi.fn(), recordEnd: vi.fn() }));
vi.mock('../../src/main/services/settlement', () => ({ claimForReuse: () => true, settleChannelSoon: vi.fn(), readSettlements: async () => [], settlesOnEnd: () => true }));
vi.mock('../../src/main/system/proxy', () => ({ setSystemProxy: vi.fn(), clearSystemProxy: async () => undefined }));
vi.mock('../../src/main/system/tunnels', () => ({ leftoverTunnels: async () => [], rivalVpns: async () => [], removeTunnelServices: async () => undefined }));
vi.mock('../../src/main/system/dns-check', () => ({ dnsReallyLeftOver: async () => false, flushDnsCache: vi.fn() }));
vi.mock('../../src/core/chain/rpc', () => ({ getRpcUrls: () => [], resetRpcTransport: vi.fn(), onRpcRetry: () => () => undefined }));
vi.mock('../../src/main/daemon/settings', () => ({ getDaemonSettings: () => ({ settings: { killSwitch: 'off', dnsServers: [] } }), serviceUsesTun: () => false, splitForSession: vi.fn() }));
vi.mock('../../src/main/services/stop-session', () => ({ stopLiveOrCurrent: async () => ({ session: null, dnsRevertFailed: false }) }));
vi.mock('../../src/main/services/first-data', () => ({ firstData: async () => undefined }));
vi.mock('../../src/main/services/net-settle', () => ({ waitForDirectPath: async () => true }));

const { connect, disconnect } = await import('../../src/main/services/connection');
const { connectErrorCopy, connectErrorBeforeStart, CONNECT_CODES, NOTHING_PAID_CODES } = await import('../../src/core/session/state');
const { connectActionButton } = await import('../../src/shared/connect-action');

const OLD = '7dLL4vwb4vaqTPLrNGoAcUvv5zJ8Yk1i7Y9mDq5bqcfm';
const NEW = '8GNX1UV699Ntm5sNByVciF4KTbvfEgMFiQG52qh2Afsz';
const row = (address: string, status: string, node = 'NodeA'): Row => ({ address, node, status, mode: 0, escrow: '0', cumulative: '0', openedAt: '0' });
const session = (channel: string): object => ({ id: 'S1', node: 'NodeA', status: 'active', service: 'wireguard', usage: null, spent: '0', startedAt: null, endedAt: null, error: '', channel, ticketHash: '', proxyEndpoint: '' });
const req = { node: 'NodeA', basis: 'per_gb' as const, units: 1, confirmed: true as const, shownEscrow: '1000000000000000' };
const newDeposits = (): number => st.creds.filter((c) => 'newChannel' in c).length;
const UNREACHABLE = 'StartSession: unavailable: the network is unreachable or busy right now; try again in a moment';
const missing = (a: string): string => `StartSession: failed precondition: fetching channel ${a}: account not found: ${a}`;
const PROMISE = /nothing was paid/i;

beforeEach(() => {
  st.rows = []; st.listFails = 0; st.preflight = null; st.creds = []; st.start = async () => { throw new Error('unset'); };
  st.state = { session: null, conn: { phase: 'idle' }, lastConnectError: null };
});

describe('no new deposit beside an unfinished one with the same server', () => {
  it('the unfinished deposit is carried on with, never a new one', async () => {
    st.rows = [row(OLD, 'pending')];
    st.start = async () => { throw new Error('starting service: handshake did not complete'); };
    await connect(req);
    expect(st.creds).toEqual([{ channel: OLD }]);
  });
  it('while the chain does not show it: no payment, plain words, another server is offered', async () => {
    st.rows = [row(OLD, 'pending')];
    st.start = async () => { throw new Error(missing(OLD)); };
    expect(await connect(req)).toMatchObject({
      ok: false, code: 'deposit-pending', action: 'Pick another server',
      error: 'A deposit with this server is still being confirmed. Try again in some minutes, or pick another server. Nothing new was paid.',
    });
    expect(newDeposits()).toBe(0);
  });
  it('a server test per hour sees it too (an unfinished row has the mode of per GB), and does not report it as its own', async () => {
    st.rows = [row(OLD, 'pending')];
    st.start = async () => session(OLD);
    const told: string[] = [];
    const r = await connect({ ...req, basis: 'per_hour', purpose: 'test' }, { onDeposit: (c) => told.push(c) });
    await disconnect({ purpose: 'test' });
    expect(r.ok).toBe(true);
    expect(st.creds).toEqual([{ channel: OLD }]);
    expect(told).toEqual([]);
  });
  it('a deposit paid in this connect that the chain does not show is not paid a second time while the service lists it', async () => {
    st.start = async (cred) => {
      if ('newChannel' in cred) { st.rows = [row(NEW, 'pending')]; throw new Error(`fetching channel ${NEW}: 429 Too Many Requests`); }
      throw new Error(missing(NEW));
    };
    const r = await connect(req);
    expect(r.code).toBe('deposit-pending');
    expect(r.error).not.toMatch(/Nothing new was paid/); // this connect paid it
    expect(newDeposits()).toBe(1);
  });
  it('controls: an unfinished deposit with another server, or one the service has dropped, stops nothing', async () => {
    st.rows = [row(OLD, 'pending', 'NodeB')];
    await connect(req);
    expect(newDeposits()).toBe(1);

    st.creds = []; st.rows = [];
    st.start = async (cred) => {
      if ('newChannel' in cred && newDeposits() === 1) { st.rows = [row(NEW, 'pending')]; throw new Error(`fetching channel ${NEW}: 429 Too Many Requests`); }
      if ('channel' in cred) { st.rows = []; throw new Error(missing(NEW)); }
      throw new Error('starting service: handshake did not complete');
    };
    await connect(req);
    expect(newDeposits()).toBe(2); // the first never landed and the service dropped it
  });
});

describe('after a failed start the list of the service decides', () => {
  it('a new deposit is in the list: never "nothing was paid", whatever the error says', async () => {
    for (const text of ['fetching node metadata from https://192.0.2.1:1: connect: connection refused', 'verifying node metadata: signature mismatch', 'a session is already active']) {
      expect(connectErrorCopy(text).message, text).toMatch(PROMISE);
      st.rows = [];
      st.start = async () => { st.rows = [row(NEW, 'open')]; throw new Error(text); };
      const r = await connect(req);
      expect(r.code, text).toBe('deposit-pending');
      expect(r.error, text).not.toMatch(PROMISE);
    }
  });
  it('the app carried on with a paid deposit and then the network went away: not "nothing was paid"', async () => {
    st.start = async (cred) => {
      if ('newChannel' in cred) { st.rows = [row(NEW, 'pending')]; throw new Error(`fetching channel ${NEW}: 429 Too Many Requests`); }
      throw new Error(UNREACHABLE);
    };
    const r = await connect(req);
    expect(r.code).toBe('deposit-pending');
    expect(r.error).not.toMatch(PROMISE);
  });
  it('control: no new deposit in the list, so the sentence stands', async () => {
    st.start = async () => { throw new Error(UNREACHABLE); };
    const r = await connect(req);
    expect(r.code).toBe('chain-unreachable');
    expect(r.error).toMatch(PROMISE);
  });
});

describe('the list of the service cannot be read', () => {
  it('before the start: no payment is asked for', async () => {
    st.rows = null;
    const r = await connect(req);
    expect(st.creds).toEqual([]);
    expect(r.code).toBe('payment-unknown');
    expect(r.error).toMatch(/not known whether the payment went through/);
  });
  it('control: a service that was only starting again is waited for once', async () => {
    st.listFails = 1;
    await connect(req);
    expect(newDeposits()).toBe(1);
  });
  it('after a failed start: it is not known', async () => {
    st.start = async () => { st.rows = null; throw new Error('verifying node metadata: signature mismatch'); };
    const r = await connect(req);
    expect(r.code).toBe('payment-unknown');
    expect(r.error).not.toMatch(PROMISE);
  });
});

describe('the words of a failed call to the Solana network', () => {
  const call = (step: string, name: string, why = 'context deadline exceeded'): string => `StartSession: failed precondition: ${step}: rpc call ${name}() on https://rpc.example: Post "https://rpc.example": ${why}`;
  it('a call that sends or confirms a payment, or is not known, never says nothing was paid', () => {
    for (const raw of [
      call('open_channel: sending transaction', 'sendTransaction'),
      call('open_channel: sending transaction', 'getSignatureStatuses', 'dial tcp: lookup rpc.example: no such host'),
      call('open_channel', 'simulateTransaction'),
      call(`fetching channel ${NEW}`, 'getAccountInfo', 'connection refused'),
      call('a step from a later version', 'getAccountInfo'),
      'rpc call getAccountInfo(): context deadline exceeded',
      `open_channel: sending transaction: ${call('fetching node account NodeA', 'getAccountInfo')}`,
    ]) {
      const c = connectErrorCopy(raw);
      expect(c.code, raw).toBe('rpc-timeout');
      expect(c.message, raw).not.toMatch(PROMISE);
      expect(c.message, raw).toMatch(/It is not known whether the payment went through\. Check your deposits before you try again\./);
      expect(connectActionButton(c.action)?.target, raw).toBe('activity');
    }
    const tls = connectErrorCopy('open_channel: sending transaction: rpc call sendTransaction() on https://rpc.example: Post "https://rpc.example": tls: received record with version 3 when expecting version 303');
    expect(tls.code).toBe('rpc-network');
    expect(tls.message).not.toMatch(PROMISE);
    expect(tls.message).toMatch(/not known whether the payment went through/);
  });
  it('control: the read of the server\'s account comes before the payment, so there it is said', () => {
    const c = connectErrorCopy(call(`fetching node account ${NEW}`, 'getAccountInfo'));
    expect(c.code).toBe('chain-unreachable');
    expect(c.message).toMatch(PROMISE);
  });
});

describe("the app's own reads of the Solana network", () => {
  const ownRead = 'node:NodeA: all RPC endpoints failed:\n  https://rpc.example: node:NodeA timed out after 12000 ms';
  it('before the start: the network is named, not the server, and nothing was paid', async () => {
    st.preflight = ownRead;
    for (const purpose of [undefined, 'test' as const]) {
      const r = await connect({ ...req, purpose });
      expect(r.code).toBe('chain-unreachable');
      expect(r.error).toMatch(PROMISE);
    }
    expect(st.creds).toEqual([]);
  });
  it('the same words after the start promise nothing', async () => {
    st.start = async () => { throw new Error(ownRead); };
    const r = await connect(req);
    expect(r.code).toBe('rpc-timeout');
    expect(r.error).not.toMatch(PROMISE);
  });
  it('a payment that may still land is never promised away, and a busy network keeps its own words', () => {
    const sent = 'approve: sent but not confirmed within 90 s (signature 5abc); it may still land. Last read error: all RPC endpoints failed:\n  x: timed out';
    expect(connectErrorBeforeStart(sent).message).not.toMatch(PROMISE);
    expect(connectErrorBeforeStart('config: all RPC endpoints failed:\n  a: 429 Too Many Requests\n  b: timed out').code).toBe('rpc-busy');
    expect(connectErrorCopy('dial: i/o timeout').code).toBe('timeout'); // control: without those words it is the server
  });
});

describe('the list of codes that promise it', () => {
  it('holds only codes connect can answer', () => {
    expect(NOTHING_PAID_CODES.length).toBeGreaterThan(10);
    expect(NOTHING_PAID_CODES.filter((c) => !CONNECT_CODES.includes(c))).toEqual([]);
  });
});
