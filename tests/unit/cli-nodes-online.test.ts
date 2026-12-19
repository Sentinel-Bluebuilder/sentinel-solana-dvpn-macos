// `nodes list --online` offered servers that had been gone for weeks: their last good check still said ok.
import { describe, expect, it } from 'vitest';
import { nodeUp } from '../../src/cli/commands';

const NOW = 1_800_000_000_000;
const node = (listingFresh: boolean, ok: boolean, agoMs: number) => ({ listingFresh, probe: { ok, probedAt: NOW - agoMs } }) as unknown as Parameters<typeof nodeUp>[0];

describe('nodes list --online', () => {
  it('listed now and answered a recent check: up', () => {
    expect(nodeUp(node(true, true, 60_000), NOW)).toBe(true);
  });
  it('the listing lapsed, the last check was good: not up', () => {
    expect(nodeUp(node(false, true, 60_000), NOW)).toBe(false);
  });
  it('a good check from weeks ago: not up', () => {
    expect(nodeUp(node(true, true, 30 * 86_400_000), NOW)).toBe(false);
  });
  it('did not answer, or never checked: not up', () => {
    expect(nodeUp(node(true, false, 60_000), NOW)).toBe(false);
    expect(nodeUp({ listingFresh: true, probe: null }, NOW)).toBe(false);
  });
});
