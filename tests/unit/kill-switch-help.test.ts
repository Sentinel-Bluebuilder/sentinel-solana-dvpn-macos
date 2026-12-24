// ─── The (?) text of the kill switch promises what it does, and names only modes that exist ───
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TERMS } from '../../src/core/app/help-copy';
import { writtenKillSwitch } from '../../src/core/daemon/config';

describe('the kill switch in the help list', () => {
  const text = TERMS().killSwitch;
  it('names Off and On; the old third mode is the same setting as On', () => {
    expect(writtenKillSwitch('on')).toBe('persist');
    expect(text).toMatch(/Off: no block\. On: blocked/);
    expect(text).not.toMatch(/Always/);
  });
  it('says every way the block ends, also your own disconnect', () => {
    expect(text).toMatch(/also after a restart, until the VPN is back, you disconnect, or you press Restore network\.$/);
    expect(text).not.toMatch(/whenever you are not connected/);
  });
  it('the old promise is in no language file', () => {
    for (const code of ['en', 'de', 'zh-Hans', 'kmr']) {
      expect(readFileSync(`src/shared/i18n/locales/${code}/core.json`, 'utf8')).not.toContain('blocked whenever you are not connected');
    }
  });
});
