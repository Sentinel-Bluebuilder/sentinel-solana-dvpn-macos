// ─── Plans: the provider is offline, and servers with stored access can still be used (live 51249178515) ───
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { serversWithoutProvider } from '../../src/shared/plan-roster';

describe('servers of a plan without its provider', () => {
  it('are the ones with stored access, each once, marked "provider offline"', () => {
    expect(serversWithoutProvider(['A', 'B', 'A'])).toEqual([{ node: 'A', live: false, probedAt: 0 }, { node: 'B', live: false, probedAt: 0 }]);
    expect(serversWithoutProvider([])).toEqual([]);
  });

  it('are what the page shows when the list cannot be read, together with the reason', () => {
    const src = readFileSync('src/renderer/src/screens/Plans.tsx', 'utf8');
    expect(src).toContain('list: serversWithoutProvider(held), error: (err as Error).message');
    expect(src).toMatch(/\{roster\.error && <p [^>]*data-plan-roster-error>/);
  });
});
