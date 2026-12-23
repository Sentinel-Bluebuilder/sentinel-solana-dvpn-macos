// ─── W-X64-UI-DNS-CUSTOM: the Settings DNS select can enter and stay in Custom ───
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DNS_CUSTOM, DNS_PRESETS, dnsAfterLoad, dnsPresetKey, dnsSelectChange, dnsSelectValue } from '../../src/core/daemon/dns-presets';

const CF = DNS_PRESETS.cloudflare.servers;

describe('DNS select', () => {
  it('shows the matching preset when not in custom mode', () => {
    expect(dnsSelectValue(CF, false)).toBe('cloudflare');
    expect(dnsPresetKey(['5.5.5.5'])).toBeNull();
    expect(dnsSelectValue(['5.5.5.5'], false)).toBe(DNS_CUSTOM);
    expect(dnsSelectValue(undefined, false)).toBe(DNS_CUSTOM);
  });

  it('picking Custom while a preset is active enters custom mode and keeps the servers to edit', () => {
    const next = dnsSelectChange(DNS_CUSTOM, CF);
    expect(next).toEqual({ customMode: true, dnsServers: CF });
    expect(next.dnsServers).not.toBe(CF); // a copy, never the preset array itself
    // the bug: the select snapped back to the preset because the servers still matched it
    expect(dnsSelectValue(next.dnsServers, next.customMode)).toBe(DNS_CUSTOM);
  });

  it('custom mode sticks while the typed list happens to equal a preset', () => {
    expect(dnsSelectValue(['1.1.1.1', '1.0.0.1'], true)).toBe(DNS_CUSTOM);
  });

  it('picking a preset leaves custom mode and copies that preset', () => {
    const next = dnsSelectChange('quad9', ['5.5.5.5']);
    expect(next).toEqual({ customMode: false, dnsServers: DNS_PRESETS.quad9.servers });
    expect(next.dnsServers).not.toBe(DNS_PRESETS.quad9.servers);
    expect(dnsSelectValue(next.dnsServers, next.customMode)).toBe('quad9');
  });

  it('there is no preset named custom (Custom is UI-only)', () => {
    expect(DNS_PRESETS[DNS_CUSTOM]).toBeUndefined();
  });
});

// L22: Custom was chosen while the VPN service restarted after an Apply. The settings read after it put the preset back.
describe('DNS select after the settings are read again', () => {
  const off = { customMode: false, text: '' };

  it('Custom that was chosen stays while the list is still the one of the preset', () => {
    const chosen = { customMode: true, text: CF.join(', ') };
    expect(dnsAfterLoad(CF, chosen)).toEqual(chosen);
  });

  it('text that is being typed is not rewritten', () => {
    const typing = { customMode: true, text: '9.9.9.9, ' };
    expect(dnsAfterLoad(['9.9.9.9'], typing)).toEqual(typing);
  });

  it('another list from the service wins: a preset closes the field, other addresses fill it', () => {
    expect(dnsAfterLoad(CF, { customMode: true, text: '5.5.5.5' })).toEqual(off);
    expect(dnsAfterLoad(['5.5.5.5', '6.6.6.6'], off)).toEqual({ customMode: true, text: '5.5.5.5, 6.6.6.6' });
    expect(dnsAfterLoad(CF, off)).toEqual(off);
  });

  it('the Settings page uses it, and Discard leaves Custom', () => {
    const src = readFileSync('src/renderer/src/screens/Settings.tsx', 'utf8');
    expect(src).toContain('dnsAfterLoad(s.dnsServers, now)');
    expect(src).toContain("syncText(daemon.settings, { customMode: false, text: '' })");
  });
});
