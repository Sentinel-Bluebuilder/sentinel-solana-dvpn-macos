// ─── status and agent status: the whole answer within 10 s ───
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STATUS_READY_MS, STATUS_TOTAL_MS, notKnownList, statusLeft } from '../../src/cli/status-budget';

describe('the time of a status', () => {
  it('a read gets what is left, never more than its own limit and never under 1.5 s', () => {
    expect(statusLeft(8000, 1000)).toBe(7500);
    expect(statusLeft(8000, 6000)).toBe(2500);
    expect(statusLeft(8000, 60_000)).toBe(1500);
    expect(statusLeft(1000, 0)).toBe(1000);
  });
  it('the waits one after another stay under 10 s: the service, the reads, the last read', () => {
    const start = 500, reads = 2500, exit = 400;
    const soFar = start + STATUS_READY_MS + reads;
    expect(soFar + statusLeft(8000, soFar) + exit).toBeLessThan(10_000);
    expect(soFar + 2800 + exit).toBeLessThan(10_000); // no session: the internet check instead of the exit address
    expect(STATUS_TOTAL_MS).toBeLessThan(10_000);
  });
  it('names only what is missing', () => {
    expect(notKnownList({ service: false, session: false, balances: false, exitAddress: false })).toEqual([]);
    expect(notKnownList({ service: true, session: true, balances: false, exitAddress: false })).toEqual(['the VPN service', 'whether a session runs']);
  });
  it('only the two status commands take the short wait; a paying command keeps the long one', () => {
    const s = readFileSync('src/cli/index.ts', 'utf8');
    expect(s).toContain("const quickLook = name === 'status' || (name === 'agent' && (args._[1] ?? 'status') === 'status');");
    expect(s).toContain('await daemonReady(quickLook ? STATUS_READY_MS : undefined);');
  });
});
