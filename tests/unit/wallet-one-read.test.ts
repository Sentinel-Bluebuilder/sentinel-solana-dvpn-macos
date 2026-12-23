// RPC review 2026-12-14: the wallet refresh was five requests a minute; it is one.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Keypair, type PublicKey } from '@solana/web3.js';

const s = vi.hoisted(() => ({ calls: [] as string[][], lamports: new Map<string, number>() }));
vi.mock('../../src/core/chain/rpc', () => ({
  rpcCall: async (fn: (c: unknown) => unknown) => fn({
    getMultipleAccountsInfo: async (keys: PublicKey[]) => {
      s.calls.push(keys.map((k) => k.toBase58()));
      return keys.map((k) => (s.lamports.has(k.toBase58()) ? { lamports: s.lamports.get(k.toBase58()), data: Buffer.alloc(0), owner: k } : null));
    },
  }),
}));
const { readWalletStatus } = await import('../../src/core/app/wallet-status');
const { readAccounts } = await import('../../src/core/chain/accounts');
const owner = Keypair.generate().publicKey.toBase58();
const device = Keypair.generate().publicKey.toBase58();
beforeEach(() => { s.calls = []; s.lamports.clear(); });

describe('wallet status', () => {
  it('reads everything in one request', async () => {
    s.lamports.set(owner, 7).set(device, 9);
    const w = await readWalletStatus(owner, device);
    expect(s.calls.map((c) => c.length)).toEqual([5]);
    expect(w).toMatchObject({ ownerLamports: 7, deviceLamports: 9, ownerTdvpn: '0', ownerAta: false, userExists: false, grant: null, ready: false });
  });
  it('a new wallet with no device and nothing on chain reads as empty', async () => {
    expect(await readWalletStatus(owner, null)).toMatchObject({ ownerLamports: 0, deviceLamports: 0, userBalance: '0' });
    expect(s.calls.map((c) => c.length)).toEqual([3]);
  });
  it('more than 100 addresses go out 100 at a time, answers in order', async () => {
    const keys = Array.from({ length: 101 }, () => Keypair.generate().publicKey);
    s.lamports.set(keys[100].toBase58(), 5);
    const r = await readAccounts(keys, 't');
    expect(s.calls.map((c) => c.length)).toEqual([100, 1]);
    expect(r[100]?.lamports).toBe(5);
  });
});
