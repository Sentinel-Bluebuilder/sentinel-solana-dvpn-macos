// ─── L7: the VPN dropped under the kill switch, the service gave up, and nothing reconnected ───
// Live: 60 s without internet, "not reconnecting: the node ended the session" (reason "replaced"), blocked for 300 s.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const st = vi.hoisted(() => ({
  session: null as null | Record<string, unknown>,
  conn: { phase: 'idle' } as Record<string, unknown>,
  settlements: [] as Array<{ channel: string; mode: number }>,
  ks: 'persist',
  reachable: false,
  list: [] as Array<Record<string, unknown>>,
  watchers: [] as Array<(s: Record<string, unknown>) => void>,
  start: vi.fn(),
  stop: vi.fn(async (_id: string) => ({})),
  claim: vi.fn(() => true),
  settle: vi.fn(),
}));
vi.mock('../../src/main/system/proxy', () => ({ setSystemProxy: async () => undefined, clearSystemProxy: async () => undefined }));
vi.mock('../../src/main/app-state', () => ({
  snapshot: () => ({ session: st.session, conn: st.conn, settlements: st.settlements, connectTarget: null, daemon: { reachable: true } }),
  patch: (p: Record<string, unknown>) => {
    if ('session' in p) st.session = p.session as typeof st.session;
    if (p.conn) st.conn = p.conn as typeof st.conn;
  },
  setSplitInEffect: vi.fn(), setWholeDeviceInEffect: vi.fn(), setRedialFollow: vi.fn(), toast: vi.fn(),
}));
vi.mock('../../src/main/daemon/manager', () => ({
  daemon: () => ({
    listSessions: async () => st.list,
    startSession: st.start,
    stopSession: st.stop,
    watchSession: (_id: string, onUpdate: (s: Record<string, unknown>) => void) => { st.watchers.push(onUpdate); return () => undefined; },
  }),
  daemonInfo: () => ({ reachable: true }),
  serviceInTransition: () => false,
  daemonRunning: () => true,
}));
vi.mock('../../src/main/logger', () => ({ log: { warn: (...a: unknown[]) => console.log(...a), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../../src/main/services/history', () => ({ recordStart: vi.fn(), recordEnd: vi.fn(), countryOf: () => 'Germany' }));
vi.mock('../../src/main/services/settlement', () => ({ settleChannelSoon: st.settle, settlesOnEnd: () => true, claimForReuse: st.claim }));
vi.mock('../../src/main/system/dns-check', () => ({ dnsReallyLeftOver: async () => false, flushDnsCache: vi.fn() }));
vi.mock('../../src/main/system/tunnels', () => ({ leftoverTunnels: async () => [], rivalVpns: async () => [], removeTunnelServices: async () => undefined }));
vi.mock('../../src/core/quality/reachability', () => ({ internetReachable: async () => st.reachable }));
vi.mock('../../src/main/wallet/vault', () => ({ ownerAddress: () => 'Owner', noWallet: () => ({ error: 'no wallet', code: 'no-wallet' }) }));
vi.mock('../../src/core/chain/accounts', async (original) => ({ ...(await original<object>()), fetchOne: async () => null })); // who paid: no chain here
vi.mock('../../src/core/chain/rpc', () => ({ getRpcUrls: () => [], resetRpcTransport: vi.fn(), onRpcRetry: () => () => undefined }));
vi.mock('../../src/main/daemon/settings', () => ({ serviceUsesTun: () => false, getDaemonSettings: () => ({ settings: { dnsServers: [], killSwitch: st.ks } }), splitForSession: vi.fn() }));

const { adoptRunningSession, checkLeftoverBlock } = await import('../../src/main/services/connection');
const { enableHeldReconnect, heldRunWanted, keepReconnecting, refusedForGood, retriesAfter, stopHeldReconnect } = await import('../../src/main/services/held-reconnect');

const row = (id: string, status: string, error = '') => ({
  id, node: 'N', service: 'openvpn', channel: 'C', status, error,
  usage: { rxBytes: '10', txBytes: '10', seconds: '60' }, spent: '7', startedAt: { seconds: '1766450000', nanos: 0 },
});

async function dropped(reason: string): Promise<void> {
  st.list = [row('old', 'active')];
  await adoptRunningSession();
  expect(st.session?.id).toBe('old'); // the scene is what it says
  st.list = [row('old', 'ended', reason)];
  st.watchers.at(-1)!(row('old', 'ended', reason));
  await vi.advanceTimersByTimeAsync(10);
}

describe('the service gave up under the kill switch', () => {
  beforeEach(async () => {
    await stopHeldReconnect('end');
    vi.useFakeTimers();
    Object.assign(st, { session: null, conn: { phase: 'idle' }, settlements: [{ channel: 'C', mode: 1 }], ks: 'persist', reachable: false, list: [], watchers: [] });
    st.start.mockReset(); st.stop.mockClear(); st.claim.mockReset(); st.claim.mockReturnValue(true); st.settle.mockClear();
    enableHeldReconnect();
  });

  it.each(['replaced', 'the connection to this server stopped working'])('"%s": the service is asked again, same server and deposit, and the session is shown', async (reason) => {
    st.start.mockResolvedValue(row('new', 'active'));
    await dropped(reason);
    expect(st.session).toBeNull();
    expect(st.conn.restoreNetwork).toBe(true); // the way out stays on the screen
    await vi.advanceTimersByTimeAsync(5_100);
    expect(st.start).toHaveBeenCalledTimes(1);
    expect(st.start.mock.calls[0].slice(0, 2)).toEqual(['N', { channel: 'C' }]); // never { newChannel }
    expect(st.session?.id).toBe('new');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(st.start).toHaveBeenCalledTimes(1);
  });

  it('a try that fails is followed by the next one', async () => {
    st.start.mockRejectedValueOnce(new Error('the network is unreachable or busy right now')).mockResolvedValue(row('new', 'active'));
    await dropped('replaced');
    await vi.advanceTimersByTimeAsync(5_100);
    expect(st.session).toBeNull();
    await vi.advanceTimersByTimeAsync(10_100);
    expect(st.session?.id).toBe('new');
  });

  // Live 51237363256: the new tunnel answered before the try had returned, and the window said "Not connected" for 2 s.
  it('the internet answers through the tunnel of a try: the blocked view stays until the session is shown', async () => {
    let up: (s: unknown) => void = () => undefined;
    st.start.mockReturnValue(new Promise((r) => { up = r; }));
    await dropped('replaced');
    await vi.advanceTimersByTimeAsync(5_100);
    st.reachable = true;
    expect(await checkLeftoverBlock()).toBe(true);
    expect(st.conn).toMatchObject({ phase: 'error', restoreNetwork: true });
    up(row('new', 'active'));
    await vi.advanceTimersByTimeAsync(10);
    expect(st.session?.id).toBe('new');
  });

  it('the tunnel of a try answers and the try then fails: the tries go on, and Restore network stays', async () => {
    let fail: (e: Error) => void = () => undefined;
    st.start.mockReturnValueOnce(new Promise((_r, no) => { fail = no; })).mockResolvedValue(row('new', 'active'));
    await dropped('replaced');
    await vi.advanceTimersByTimeAsync(5_100);
    st.reachable = true;
    await checkLeftoverBlock();
    st.reachable = false;
    fail(new Error('the network is unreachable or busy right now'));
    await vi.advanceTimersByTimeAsync(10);
    expect(st.conn).toMatchObject({ phase: 'error', restoreNetwork: true });
    await vi.advanceTimersByTimeAsync(10_100);
    expect(st.session?.id).toBe('new');
  });

  it('no try under way and the internet answers: the blocked view goes', async () => {
    st.start.mockRejectedValue(new Error('channel_not_open'));
    await dropped('replaced');
    await vi.advanceTimersByTimeAsync(5_100);
    st.reachable = true;
    expect(await checkLeftoverBlock()).toBe(false);
    expect(st.conn.phase).toBe('idle');
  });

  it('a deposit that cannot be used any more ends the tries', async () => {
    st.start.mockRejectedValue(new Error('channel_not_open'));
    await dropped('replaced');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(st.start).toHaveBeenCalledTimes(1);
    expect(st.conn.restoreNetwork).toBe(true);
  });

  it('no try with the kill switch off, and none after an end that a new try cannot mend', async () => {
    st.ks = 'off';
    await dropped('replaced');
    await vi.advanceTimersByTimeAsync(600_000);
    st.ks = 'persist'; st.session = null; st.conn = { phase: 'idle' };
    await dropped('credit exhausted');
    await vi.advanceTimersByTimeAsync(600_000);
    expect(st.start).not.toHaveBeenCalled();
  });

  it('the user ends it while a try is under way: the session that still comes up is stopped, not shown', async () => {
    let up: (s: unknown) => void = () => undefined;
    st.start.mockReturnValue(new Promise((r) => { up = r; }));
    await dropped('replaced');
    await vi.advanceTimersByTimeAsync(5_100);
    await stopHeldReconnect('end');
    up(row('new', 'active'));
    await vi.advanceTimersByTimeAsync(600_000);
    expect(st.stop).toHaveBeenCalledWith('new');
    expect(st.session).toBeNull();
    expect(st.start).toHaveBeenCalledTimes(1);
  });

  it('Connect waits for the try under way and keeps its session', async () => {
    let up: (s: unknown) => void = () => undefined;
    st.start.mockReturnValue(new Promise((r) => { up = r; }));
    await dropped('replaced');
    await vi.advanceTimersByTimeAsync(5_100);
    let through = false;
    const taken = stopHeldReconnect('connect').then(() => { through = true; });
    await vi.advanceTimersByTimeAsync(10);
    expect(through).toBe(false);
    up(row('new', 'active'));
    await vi.advanceTimersByTimeAsync(10);
    await taken;
    expect(st.session?.id).toBe('new');
    expect(st.stop).not.toHaveBeenCalled();
  });
});

describe('the tries', () => {
  it('end when the block is gone or the time is over', async () => {
    vi.useRealTimers();
    const start = vi.fn(async () => { throw new Error('timeout'); });
    let held = true;
    const gaveUp = vi.fn();
    const t = keepReconnecting({ node: 'N', held: () => held, start, gaveUp }, [1], 10_000);
    while (start.mock.calls.length < 3) await new Promise((r) => setTimeout(r, 1));
    held = false;
    await t;
    expect(gaveUp).not.toHaveBeenCalled(); // somebody else ended the block
    await keepReconnecting({ node: 'N', held: () => true, start, gaveUp }, [1], 20);
    expect(gaveUp).toHaveBeenCalledTimes(1);
    expect(heldRunWanted(-1)).toBe(false);
  });

  it('know which ends and refusals are final', () => {
    expect(retriesAfter('replaced')).toBe(true);
    expect(retriesAfter('closed by operator')).toBe(false);
    expect(refusedForGood('connectex: An attempt was made to access a socket in a way forbidden by its access permissions')).toBe(false);
    expect(refusedForGood('prepay_below_minimum')).toBe(true);
  });
});
