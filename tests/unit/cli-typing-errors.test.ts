// ─── A typing error is told, with what to do next (Windows test plan, 12-23) ───
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';

const h = vi.hoisted(() => ({ owner: 'Owner1' as string | null, read: 0, run: 0, subscribed: 0 }));
vi.mock('../../src/main/wallet/vault', async (orig) => ({ ...(await orig<object>()), ownerAddress: () => h.owner, noWallet: () => ({ error: 'Set up a wallet first.', code: 'no-wallet' }) }));
vi.mock('../../src/main/services/settlement', async (orig) => ({
  ...(await orig<object>()),
  readSettlements: async () => { h.read++; return []; },
  runSettlement: async () => { h.run++; return { ok: true, data: [] }; },
}));
vi.mock('../../src/main/services/plans', async (orig) => ({ ...(await orig<object>()), refreshPlans: async () => [], subscribe: async () => { h.subscribed++; return { ok: true }; } }));

const { COMMANDS } = await import('../../src/cli/commands');
const { parseArgs, UsageError } = await import('../../src/cli/args');
const { errorOutput } = await import('../../src/cli/error-out');
const { createKeyfile } = await import('../../src/core/wallet/new-keyfile');
const ADDRESS = 'Fg6PaFpoGXkYsidMpWTK6W2BeZ7FEfcYkg476zPFsLnS';

const run = async (argv: string[]): Promise<{ printed: string[]; error: (Error & { code?: string; action?: string }) | null }> => {
  const printed: string[] = [];
  try {
    await COMMANDS[argv[0]].run(parseArgs(argv), { json: false, print: (t: string) => { printed.push(t); } });
    return { printed, error: null };
  } catch (err) { return { printed, error: err as Error & { code?: string } }; }
};

describe('settle: an address that is none', () => {
  it.each([['list', 'device'], ['run', 'device'], ['run', 'channel']])('%s --%s abc: usage error, nothing read or settled', async (sub, flag) => {
    h.read = 0; h.run = 0;
    const r = await run(['settle', sub, `--${flag}`, 'abc', '--yes']);
    expect(r.error).toBeInstanceOf(UsageError);
    expect(r.error?.message).toContain('"abc" is not a');
    expect([h.read, h.run]).toEqual([0, 0]);
  });
  it('negative control: a real address is read', async () => {
    h.read = 0;
    expect((await run(['settle', 'list', '--device', ADDRESS])).error).toBeNull();
    expect(h.read).toBe(1);
  });
});

describe('the answer names what is wrong', () => {
  it('a plan that is not listed: said so, nothing bought', async () => {
    const r = await run(['plans', 'subscribe', ADDRESS, '--yes']);
    expect(r.error).toMatchObject({ code: 'plan-gone', message: 'That plan is not listed any more.' });
    expect(h.subscribed).toBe(0);
  });
  it('no plan given: still the usage line', async () => {
    expect((await run(['plans', 'subscribe'])).error).toBeInstanceOf(UsageError);
  });
  it('wallet receive without a wallet names the command', async () => {
    h.owner = null;
    const r = await run(['wallet', 'receive']);
    h.owner = 'Owner1';
    expect(r.error).toMatchObject({ code: 'no-wallet' });
    expect(r.error?.message).toContain('wallet create');
  });
  it('session-active has a next step', () => {
    const e = Object.assign(new Error('Disconnect the current session first.'), { code: 'session-active' });
    expect(JSON.parse(errorOutput(e, true, 'connect').text).next).toBe('devnet-dvpn agent status --json');
  });
  it('a key file in a folder that cannot be made: our sentence, not the bare ENOENT', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ddv-kf-'));
    const file = path.join(dir, 'a-file');
    fs.writeFileSync(file, 'x');
    try {
      expect(() => createKeyfile(path.join(file, 'sub', 'key.json'))).toThrow(/^Could not write the key file .*its folder could not be made .*Nothing was written\.$/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('this computer only', () => {
  const src = (f: string): string => fs.readFileSync(f, 'utf8');
  it('--dns-mode of another system is refused before the settings are written', () => {
    const s = src('src/cli/daemon-cmd.ts');
    expect(s.indexOf('!dnsModesFor().includes(mode)')).toBeGreaterThan(0);
    expect(s.indexOf('!dnsModesFor().includes(mode)')).toBeLessThan(s.indexOf('dnsMode: str('));
  });
  it('Diagnostics shows the version of the app', () => {
    expect(src('src/renderer/src/screens/Diagnostics.tsx')).toMatch(/data-app-version>\{trJsx\('Devnet dVPN <v\/>/);
  });
});
