// ─── A recorded device whose service folder is gone: set up again, never "created" with nothing created ───
// The service program is a stand-in; nothing is installed or started.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ calls: [] as string[][] }));
vi.mock('node:child_process', async (orig) => ({
  ...(await orig<object>()),
  execFile: (_file: string, args: string[], _opts: unknown, cb: (err: Error | null, stdout: string, stderr: string) => void) => {
    h.calls.push(args);
    setImmediate(() => cb(null, '{"public_key":"KeyNew"}', ''));
    return {};
  },
}));

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'home-gone-'));
const dataDir = path.join(root, 'data');
const home = path.join(root, 'service-home');
const program = path.join(root, 'program');
vi.stubEnv('DVPN_DAEMON_HOME', home);
vi.stubEnv('DVPND_BIN', program);

const { setHost } = await import('../../src/main/host');
setHost({ name: 'cli', resourcesDir: path.join(root, 'resources'), dataDir, keyStore: {} as never, emit: () => undefined });
const { initStore } = await import('../../src/main/store');
initStore(dataDir);
const m = await import('../../src/main/daemon/manager');
const OLD = '9enW4xCJrmytnEC6VsJYPbcT2ng3QTUwUkAHSrKR9Xrj';

beforeEach(() => {
  for (const f of fs.readdirSync(dataDir)) fs.rmSync(path.join(dataDir, f), { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
  fs.writeFileSync(program, 'not a program'); // only its presence is looked at
  h.calls = [];
  m.registerDevice(OLD, 'WalletA', home);
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }); });

describe('a recorded device whose service folder is gone', () => {
  it('daemon init makes a new device instead of naming the lost one', async () => {
    expect(m.deviceHomeGone()).toMatch(/is gone, so there is nothing to install/);
    expect(await m.initDevice('WalletA')).toEqual({ ok: true, device: 'KeyNew' });
    expect(m.deviceRecord()?.device).toBe('KeyNew');
  });
  it('controls: the folder is there, or a new key is waiting: the recorded device stays', async () => {
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'config.toml'), '');
    expect(await m.initDevice('WalletA')).toEqual({ ok: true, device: OLD });
    fs.rmSync(home, { recursive: true, force: true });
    fs.mkdirSync(m.stagingHome(), { recursive: true });
    fs.writeFileSync(path.join(m.stagingHome(), 'config.toml'), '');
    expect(await m.initDevice('WalletA')).toEqual({ ok: true, device: OLD });
    expect(h.calls).toEqual([]);
  });
  it('a folder this account may not read is not gone', () => {
    const fail = (code: string) => () => { throw Object.assign(new Error(code), { code }); };
    expect(m.certainlyGone(['a', 'b'], fail('ENOENT'))).toBe(true);
    for (const code of ['EACCES', 'EPERM']) expect(m.certainlyGone(['a'], fail(code))).toBe(false);
    expect(m.certainlyGone(['a'], () => ({}))).toBe(false);
  });
});
