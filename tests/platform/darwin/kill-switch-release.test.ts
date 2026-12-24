// ─── Restore network with a VPN service that does not answer: its own "kill-switch release" ───
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

const s = readFileSync('resources/scripts/remove-tunnels.sh', 'utf8');

describe('remove-tunnels.sh: kill-switch release', () => {
  it('only when the app says the service is down and this version knows the command', () => {
    expect(s).toContain('if [ "${ARG_ServiceDown:-}" = 1 ] && [ -x "$DVPND" ] && knows_release; then');
    // its own usage line, never exit 0 alone: an unknown subcommand can print the help of its parent with 0
    expect(s).toContain("grep -qE '^[[:space:]]*sentinel-dvpnd kill-switch release( |$)'");
    expect(s).toContain("grep -qx 'kill switch released'");
  });
  it('the start is arranged first, then the service stops, then the release runs, all before our own clean-up', () => {
    const at = ["trap 'svc_start", '\n  svc_stop\n', 'kill-switch release --instance c0', '# processes first'].map((x) => s.indexOf(x));
    expect(at.every((n) => n > 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
  });
  it('what it said on a failure is in every answer', () => {
    expect(s.split('$ks_note"').length - 1).toBe(3);
  });
});
