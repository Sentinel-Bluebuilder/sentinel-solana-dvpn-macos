// ─── A wallet made with the command line, seen by the window ───
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Keypair } from '@solana/web3.js';
import type { KeyStore } from '../../src/main/host';

const h = vi.hoisted(() => ({ keyStore: null as unknown }));
vi.mock('../../src/main/host', () => ({ getHost: () => ({ keyStore: h.keyStore }) }));
vi.mock('../../src/main/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

type Mem = KeyStore & { kp: Keypair | null; loads: number; broken: boolean; saves: number };
const memory = (kp: Keypair | null): Mem => {
  const s: Mem = {
    kind: 'memory', kp, loads: 0, broken: false, saves: 0,
    exists: () => s.kp !== null,
    load: () => { s.loads += 1; if (s.broken) throw new Error('Access is denied'); return s.kp; },
    save: (k) => { s.saves += 1; s.kp = k; },
    remove: () => { s.kp = null; },
    address: () => s.kp?.publicKey.toBase58() ?? null,
  };
  return s;
};
const addr = (k: Keypair): string => k.publicKey.toBase58();
const LOCKED = /cannot read it.*It was not changed/;
const first = Keypair.generate();
let own: Mem, cli: Mem;
let vault: typeof import('../../src/main/wallet/vault');
let mod: typeof import('../../src/main/wallet/app-keystore');

const start = async (o: Keypair | null, c: Keypair | null, broken = false): Promise<void> => {
  vi.resetModules();
  own = memory(o); cli = memory(c); cli.broken = broken;
  mod = await import('../../src/main/wallet/app-keystore');
  h.keyStore = mod.appKeyStore(own, cli);
  vault = await import('../../src/main/wallet/vault');
};

describe('the window has no wallet of its own', () => {
  beforeEach(() => start(null, first));
  it('it uses the one of the command line, and keeps no second copy', () => {
    expect(vault.hasWallet()).toBe(true);
    expect(vault.ownerAddress()).toBe(addr(first));
    expect(vault.ownerSigner()).toBeTruthy();
    expect(mod.walletLocked()).toBe(false);
    expect(own.kp).toBeNull();
    expect(own.saves).toBe(0);
  });
  it('a new wallet is refused and the first one stays', () => {
    expect(() => vault.createWallet()).toThrow(addr(first));
    expect(() => vault.importWallet(JSON.stringify([...Keypair.generate().secretKey]))).toThrow(addr(first));
    expect(addr(cli.kp!)).toBe(addr(first));
    expect(own.kp).toBeNull();
    expect(vault.ownerAddress()).toBe(addr(first));
  });
  it('the store itself refuses too, whoever asks', () => {
    expect(() => (h.keyStore as KeyStore).save(Keypair.generate())).toThrow(addr(first));
    expect(own.saves + cli.saves).toBe(0);
  });
  it('importing the same wallet changes nothing', () => {
    expect(vault.importWallet(JSON.stringify([...first.secretKey])).address).toBe(addr(first));
    expect(own.saves + cli.saves).toBe(0);
  });
  it('the address is read once, not at every look', () => {
    for (let i = 0; i < 5; i++) (h.keyStore as KeyStore).address!();
    expect(cli.loads).toBe(1);
  });
  it('logging out removes it, and then a new one can be made', () => {
    vault.logout();
    expect(cli.kp).toBeNull();
    expect(vault.ownerAddress()).toBeNull();
    const made = vault.createWallet();
    expect(vault.ownerAddress()).toBe(made.address);
    expect(addr(own.kp!)).toBe(made.address);
  });
});

describe('the window cannot read it', () => {
  beforeEach(() => start(null, first, true));
  it('it says that a wallet is here, and gives no empty start', () => {
    expect(vault.ownerAddress()).toBeNull();
    expect(mod.walletLocked()).toBe(true);
    expect(vault.noWallet().error).toMatch(LOCKED);
    expect(() => vault.createWallet()).toThrow(LOCKED);
    expect(() => vault.importWallet(JSON.stringify([...Keypair.generate().secretKey]))).toThrow(LOCKED);
    expect(() => vault.ownerSigner()).toThrow(LOCKED);
    expect(() => vault.logout()).toThrow(LOCKED); // never removed unseen
    expect(addr(cli.kp!)).toBe(addr(first));
    expect(own.saves).toBe(0);
  });
  it('the setup screen shows that instead of its buttons', () => {
    const src = readFileSync('src/renderer/src/screens/Onboarding.tsx', 'utf8');
    expect(src).toContain('snap.walletLocked ? <LockedWallet /> : <WalletStep');
    const card = src.slice(src.indexOf('function LockedWallet'), src.indexOf('function WalletStep'));
    expect(card).toContain('cannot read it');
    expect(card).not.toContain('<button');
  });
});

describe('controls', () => {
  it('no wallet anywhere: the setup makes one', async () => {
    await start(null, null);
    expect(vault.ownerAddress()).toBeNull();
    expect(mod.walletLocked()).toBe(false);
    expect(vault.noWallet().error).toBe('Set up a wallet first.');
    expect(vault.createWallet().address).toBe(addr(own.kp!));
  });
  it('its own wallet comes first; the other is neither read nor touched', async () => {
    const mine = Keypair.generate();
    await start(mine, first, true);
    expect(vault.ownerAddress()).toBe(addr(mine));
    expect(mod.walletLocked()).toBe(false);
    expect(cli.loads).toBe(0);
  });
  it('after its own is logged out the other one is used, not forgotten', async () => {
    await start(Keypair.generate(), first);
    vault.logout();
    expect(own.kp).toBeNull();
    expect(vault.ownerAddress()).toBe(addr(first));
  });
  it('the same wallet in both: logging out removes both', async () => {
    await start(first, first);
    vault.logout();
    expect(own.kp).toBeNull();
    expect(cli.kp).toBeNull();
  });
  it('one made with the command line while the window is open is found at the next look', async () => {
    await start(null, null);
    expect(vault.ownerAddress()).toBeNull();
    cli.kp = first;
    expect(vault.ownerAddress()).toBe(addr(first));
  });
  it('the app starts with this store', () => {
    expect(readFileSync('src/main/index.ts', 'utf8')).toContain("appKeyStore(safeStorageKeyStore(app.getPath('userData')), cliKeyStore(app.getPath('userData')))");
  });
});
