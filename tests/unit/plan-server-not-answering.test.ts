// ─── Plans: "provider offline" only when the provider did not answer ───
// A provider that answers can report one of its servers as not answering; the page then blamed the provider.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('the server list of a plan', () => {
  const src = readFileSync('src/renderer/src/screens/Plans.tsx', 'utf8');
  it('names the provider only when its list could not be read, else the server', () => {
    expect(src).toContain("{roster.error ? tr('provider offline') : tr('Not answering')}");
  });
  it('never says "provider offline" without that condition', () => {
    expect(src.match(/tr\('provider offline'\)/g)).toHaveLength(1);
  });
});
