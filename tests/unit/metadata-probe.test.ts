// ─── probeNode / providerApi apply the operator rule end to end ───
// The node answers a signed /v1/metadata; the chain says whether the signer may sign for the owner.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import net from 'node:net';
import { Keypair } from '@solana/web3.js';
import { PROGRAM_ID } from '../../src/core/chain/idl';

const st = vi.hoisted(() => ({
  auth: 'yes' as 'yes' | 'no' | 'throw',
  authCalls: [] as unknown[][],
  payload: {} as Record<string, unknown>,
  signer: '',
  date: null as string | null,
  busy: 0, // how many times the server answers 429 first
  asked: 0,
  provider: null as null | { owner: string; uri: string },
}));
vi.mock('../../src/core/chain/accounts', () => ({
  allNodes: async () => [], nodeByPda: async () => null, allPlans: async () => [], allProviders: async () => [],
  subscriptionsByOwner: async () => [], providerByPda: async () => st.provider,
  signerAuthorized: async (...args: unknown[]) => {
    st.authCalls.push(args);
    if (st.auth === 'throw') throw new Error('rpc 429');
    return st.auth === 'yes';
  },
}));
vi.mock('../../src/core/nodes/nodeapi', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  verifySignedMetadata: () => true,
  httpsRequest: async () => (st.asked++, st.busy-- > 0) ? ({ status: 429, latencyMs: 5, date: null, retryAfterS: 1, text: '{}', certSha256: 'ab', json: {} }) : ({ status: 200, latencyMs: 5, date: st.date, text: JSON.stringify({ payload: st.payload, signer: st.signer }), certSha256: 'ab', json: { payload: st.payload, signer: st.signer } }) // C31-1: the text is the body; claims are read from it,
}));
const { probeNode } = await import('../../src/core/nodes/discovery');
const { providerApi } = await import('../../src/core/plans/plans');

const owner = Keypair.generate().publicKey.toBase58();
const operator = Keypair.generate().publicKey.toBase58();
const nodeAddr = Keypair.generate().publicKey.toBase58();
const providerAddr = Keypair.generate().publicKey.toBase58();
let server: net.Server;
let uri = '';

beforeAll(async () => {
  server = net.createServer((s) => s.destroy());
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  uri = `https://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => { st.auth = 'yes'; st.authCalls = []; st.busy = 0; st.asked = 0; });

const nodePayload = (signer: string, operatorField = signer) => {
  st.signer = signer;
  st.payload = { node: nodeAddr, owner, program_id: PROGRAM_ID.toBase58(), operator: operatorField, expires_at: Math.floor(Date.now() / 1000) + 3600 };
};
// The stand-in server is on this computer: listed addresses may not be, the lab override may.
const probe = () => { process.env.DVPN_NODE_API_OVERRIDES = `${nodeAddr}=${uri}`; return probeNode({ address: nodeAddr, owner, uri }); };

describe('probeNode clock', () => {
  it('says how far the server\'s clock is off, from its Date header; null when it sends none', async () => {
    nodePayload(owner);
    st.date = new Date(Date.now() + 60_000).toUTCString();
    expect(Math.abs((await probe()).clockSkewS! - 60)).toBeLessThanOrEqual(2);
    st.date = null;
    expect((await probe()).clockSkewS).toBeNull();
  });
});

describe('probeNode and a server that says "wait" (429)', () => {
  it('asks again after the wait and finds the server usable', async () => {
    nodePayload(owner);
    st.busy = 1;
    const from = Date.now(), r = await probe();
    expect(r.error).toBeNull();
    expect(r.ok).toBe(true);
    expect(st.asked).toBe(2);
    expect(Date.now() - from).toBeGreaterThanOrEqual(950);
  });
  it('gives up after three answers of 429 and says so', async () => {
    nodePayload(owner);
    st.busy = 9;
    const r = await probe();
    expect(r.ok).toBe(false);
    expect(r.error).toBe('Server answered HTTP 429');
    expect(st.asked).toBe(3);
  });
});

describe('probeNode signer', () => {
  it('owner-signed metadata is usable', async () => {
    nodePayload(owner);
    const r = await probe();
    expect(r.error).toBeNull();
    expect(r.ok).toBe(true);
    expect(r.signerIsOwner).toBe(true);
  });

  it('operator-signed metadata with a valid grant is usable (was refused before)', async () => {
    nodePayload(operator);
    const r = await probe();
    expect(r.error).toBeNull();
    expect(r.ok && r.signerAuthorized).toBe(true);
    expect(r.signerIsOwner).toBe(false);
    // Asked with the node's owner, the signer, the node-metadata bit and the node as subject.
    expect(st.authCalls[0]).toEqual([owner, operator, 0x2, nodeAddr]);
  });

  it('an operator without a valid grant is refused', async () => {
    nodePayload(operator);
    st.auth = 'no';
    const r = await probe();
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/signed by neither its owner nor an operator it allowed/);
  });

  it('a payload whose operator is not its signer is refused', async () => {
    nodePayload(operator, Keypair.generate().publicKey.toBase58());
    const r = await probe();
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/signed details do not match its listing/);
  });

  it('a failed grant lookup leaves the node unverified, not usable', async () => {
    nodePayload(operator);
    st.auth = 'throw';
    const r = await probe();
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Could not check that the server's operator may sign for it: rpc 429/);
  });
});

describe('providerApi signer', () => {
  const providerPayload = (signer: string, operatorField = signer) => {
    st.provider = { owner, uri };
    st.signer = signer;
    st.payload = { owner, provider: providerAddr, program_id: PROGRAM_ID.toBase58(), operator: operatorField, api: { tls_sha256: 'ab' } };
  };

  it('an operator with the provider grant is accepted, checked with bit 0x100 and the provider as subject', async () => {
    providerPayload(operator);
    await expect(providerApi(providerAddr)).resolves.toMatchObject({ tlsSha256: 'ab' });
    expect(st.authCalls[0]).toEqual([owner, operator, 0x100, providerAddr]);
  });

  it('naming yourself operator is not enough without the grant (was accepted before)', async () => {
    providerPayload(operator);
    st.auth = 'no';
    await expect(providerApi(providerAddr)).rejects.toThrow(/neither the owner nor an operator it allowed/);
  });

  it('operator field that is not the signer is refused', async () => {
    providerPayload(operator, owner);
    await expect(providerApi(providerAddr)).rejects.toThrow(/operator is not the signer/);
  });

  it('a failed grant lookup refuses the provider', async () => {
    providerPayload(operator);
    st.auth = 'throw';
    await expect(providerApi(providerAddr)).rejects.toThrow(/could not be checked \(rpc 429\)/);
  });
});
