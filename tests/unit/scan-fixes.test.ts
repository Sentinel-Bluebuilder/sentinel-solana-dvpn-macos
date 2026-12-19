// ─── Security scan 2026-12-18: what it found, kept closed ───
import { describe, expect, it } from 'vitest';
import { pickQuickNode } from '../../src/shared/quick-pick';
import { runCliLine } from '../../src/main/services/cli-exec';
import { historyCsv } from '../../src/main/services/history';
import type { HistoryEntry, NodeView } from '../../src/shared/types';

describe('connect on launch', () => {
  const node = (address: string, price: string, latencyMs: number, favourite = false): NodeView => ({ address, pricePerGb: price, pricePerHour: '0', favourite, countryCode: 'DE', listingFresh: true, probe: { ok: true, latencyMs } } as unknown as NodeView);
  it('takes the cheapest band, not the nearest expensive server', () => {
    const list = [node('dear', '50000', 5), node('cheap', '2', 90), node('cheap2', '3', 80)];
    const price = { basis: 'per_gb' as const, units: 1 };
    expect(pickQuickNode(list, null, price)?.address).toBe('cheap2');
    expect(pickQuickNode(list, null)?.address).toBe('dear');
    expect(pickQuickNode([...list, node('mine', '50000', 70, true)], null, price)?.address).toBe('mine');
  });
});

describe('the app terminal', () => {
  it('a flag before the subcommand does not get past the block', async () => {
    for (const l of ['wallet create --yes', 'wallet -y create', 'wallet --yes create', 'wallet --json=true import x', 'wallet --json import x']) {
      const r = await runCliLine(l);
      expect(r.ok, l).toBe(false);
      expect(r.text, l).toContain('Not available in the app terminal');
    }
  });
});

describe('history export', () => {
  it('text a spreadsheet would run is kept as text; numbers are untouched', () => {
    const csv = historyCsv([{ id: 'a', closeReason: '=HYPERLINK("http://x")', rxBytes: -1 } as unknown as HistoryEntry]);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).toContain(',-1,');
  });
});
