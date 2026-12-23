// ─── A server whose count did not match ours is not picked by the app itself again ───
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NodeView } from '../../src/shared/types';

vi.mock('../../src/main/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miscounted-'));
const { initStore, writeJson } = await import('../../src/main/store');
initStore(dir);
const { miscountedServers, noteMiscounted, MISCOUNTED_MS } = await import('../../src/main/services/miscounted');
const { pickQuickNode, pickRandomQuickNode } = await import('../../src/shared/quick-pick');

const NOW = 1_800_000_000_000;
const row = (node: string, closeReason: string | null, endedAt: number | null = NOW - 1000) => ({ id: node, node, startedAt: NOW - 5000, endedAt, closeReason });
beforeEach(() => { for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true }); });
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('which servers are left out', () => {
  it('a session that ended over the count; controls: every other end, and one long ago', () => {
    writeJson('history.json', [row('Bad', 'node overcharging'), row('Good', 'stopped by user'), row('Running', null, null), row('Old', 'node overcharging', NOW - MISCOUNTED_MS - 1)]);
    expect([...miscountedServers(NOW)]).toEqual(['Bad']);
  });
  it('a refused connect is kept beside earlier ones and runs out', () => {
    noteMiscounted('A', NOW - MISCOUNTED_MS - 1);
    noteMiscounted('B', NOW - 1000);
    noteMiscounted('C', NOW);
    expect([...miscountedServers(NOW)].sort()).toEqual(['B', 'C']);
  });
  it('nothing recorded: nothing is left out', () => { expect(miscountedServers(NOW).size).toBe(0); });
});

describe('the picks without a user', () => {
  const n = (address: string, over: Partial<NodeView> = {}): NodeView => ({ address, countryCode: 'DE', listingFresh: true, favourite: false, pricePerGb: '1000', pricePerHour: '1000', probe: { ok: true, latencyMs: 50 }, ...over } as unknown as NodeView);
  const fast = { probe: { ok: true, latencyMs: 1 } } as unknown as Partial<NodeView>;
  it('leave it out, also when it is the fastest, a favourite or the one offered now', () => {
    const bad = n('Bad', { ...fast, favourite: true, miscounted: true });
    expect(pickQuickNode([bad, n('Good')], null)?.address).toBe('Good');
    expect(pickRandomQuickNode([bad, n('Good')], null, 'Bad')?.address).toBe('Good');
    expect(pickQuickNode([bad], null)).toBeNull();
    expect(pickRandomQuickNode([bad], null, null)).toBeNull();
  });
  it('control: without the mark the same server is picked', () => {
    const same = n('Bad', { ...fast, favourite: true });
    expect(pickQuickNode([same, n('Good')], null)?.address).toBe('Bad');
    expect(pickRandomQuickNode([same, n('Good')], null, 'Bad')?.address).toBe('Bad');
  });
  it('the server list carries the mark, and a refused connect sets it', () => {
    expect(fs.readFileSync('src/main/services/nodes.ts', 'utf8')).toContain('miscounted: miscounted.has(n.address)');
    expect(fs.readFileSync('src/main/services/connection.ts', 'utf8').match(/=== 'node-ledger'\) noteMiscounted\(req\.node\)/g)).toHaveLength(2);
    expect(fs.readFileSync('src/cli/agent-cmd.ts', 'utf8')).toContain('!n.miscounted || n.address === inp.node');
  });
});
