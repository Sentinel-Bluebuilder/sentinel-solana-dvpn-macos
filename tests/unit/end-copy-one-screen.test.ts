// ─── Q0366 end copy: one screen, not two (TAN lab-q0366k) ───
// An unexpected end with the kill switch on showed 'Not connected / The connection to this server
// stopped working. Pick another server.' and ~3 s later the blocked screen. The spec (and the desktop
// strings) is one screen: why it ended, the kill switch is still blocking, Restore network.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('../../src/shared/is-android', () => ({ isAndroid: () => true }));
vi.mock('../../src/main/android/android-bridge', () => ({ androidHeldBlock: async () => true }));
vi.mock('../../src/main/app-state', () => ({ snapshot: () => ({ session: null, conn: { phase: 'idle' } }), patch: vi.fn(), setSplitInEffect: vi.fn(), setRedialFollow: vi.fn(), toast: vi.fn() }));
vi.mock('../../src/main/daemon/manager', () => ({ daemon: () => ({}), daemonInfo: () => ({ reachable: true }), startServiceIfStopped: async () => 'ok' }));
vi.mock('../../src/main/logger', () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../../src/main/system/tunnels', () => ({ leftoverTunnels: async () => [], rivalVpns: async () => [], removeTunnelServices: async () => undefined }));
vi.mock('../../src/main/system/proxy', () => ({ setSystemProxy: vi.fn(), clearSystemProxy: async () => undefined }));
vi.mock('../../src/core/chain/rpc', () => ({ getRpcUrls: () => [], resetRpcTransport: vi.fn(), onRpcRetry: () => () => undefined }));
vi.mock('../../src/main/daemon/settings', () => ({ getDaemonSettings: () => ({ settings: { killSwitch: 'on', dnsServers: [] } }), serviceUsesTun: () => false, splitForSession: vi.fn() }));

const { endedHeldView, blockedAfterEnd } = await import('../../src/main/services/connection');
const { closeReasonCopy } = await import('../../src/core/session/state');

const stopped = closeReasonCopy('the connection to this server stopped working');

describe('the end screen after a dead path with the kill switch on (Q0366)', () => {
  it('Android, kill switch on, unexpected end: one blocked screen that says why, with Restore network', () => {
    const v = endedHeldView(true, true, true, stopped);
    expect(v?.phase).toBe('error');
    expect(v?.restoreNetwork).toBe(true);
    expect(v?.detail ?? v?.title).toBeDefined();
    const text = `${v?.title ?? ''} ${v?.detail ?? ''}`;
    expect(text).toContain('The connection to this server stopped working. The kill switch is still blocking the internet to protect you. Pick another server. Or press Restore network to get it back.');
    // the same string the desktop apps show
    expect(blockedAfterEnd(stopped)).toBe('The connection to this server stopped working. The kill switch is still blocking the internet to protect you. Pick another server. Or press Restore network to get it back.');
  });

  it('negative controls: a block that does not hold, or a user stop, keep the usual idle step', () => {
    expect(endedHeldView(true, false, true, stopped)).toBeNull();
    expect(endedHeldView(true, true, false, stopped)).toBeNull();
    expect(endedHeldView(false, false, true, stopped)).toBeNull(); // desktop kill switch on/off: dvpnd releases it
  });

  it('Agent M Mac T3/T4 r2: desktop with persist shows the held view at once, with the reason, in the desktop words', () => {
    const v = endedHeldView(false, true, true, stopped)!;
    expect(v.restoreNetwork).toBe(true);
    expect(String(v.detail || v.title)).toMatch(/^The connection to this server stopped working\. The kill switch is still blocking the internet/);
    const src = readFileSync(join(__dirname, '../../src/main/services/connection.ts'), 'utf8');
    expect(src).toContain("endedHeldView(android, android ? ks !== 'off' : ks === 'persist', dropped, heldCopy)");
    expect(src).toContain("const heldCopy = again ? { ...copy, message: `${copy.message} "); // the reason stays, one sentence more while the app keeps trying (L7)
  });

  it('that screen carries ONE message: the header alert is dropped and Restore network sits in the panel (TAN q0366m)', async () => {
    const { restoreInPanel } = await import('../../src/core/session/state');
    const v = endedHeldView(true, true, true, stopped)!;
    expect(restoreInPanel(v)).toBe(true);
    // negative controls: the generic blocked screen (no reason in the panel) keeps the header alert
    expect(restoreInPanel({ phase: 'error', restoreNetwork: true, detail: 'A VPN connection from before is still running without this app.' })).toBe(false);
    expect(restoreInPanel({ phase: 'idle', restoreNetwork: false, detail: 'The kill switch is on' })).toBe(false);
    const home = readFileSync(join(__dirname, '../../src/renderer/src/screens/Home.tsx'), 'utf8');
    expect(home).toMatch(/const explainsBlock = restoreInPanel\(conn\);/);
    expect(home).toMatch(/\{conn\.restoreNetwork && !explainsBlock && \(/);
    // UI-103: the one shared button (it carries data-restore-network itself).
    expect(home).toMatch(/\{explainsBlock && <RestoreNetworkButton \/>\}/);
    expect(readFileSync(join(__dirname, '../../src/renderer/src/components/RestoreNetworkButton.tsx'), 'utf8')).toMatch(/<button className=\{`btn-danger[^>]*data-restore-network/);
  });

  it('a session ended by the user\'s own settings Apply gets no up-front held screen; a failed release still checks (AND-34 apk9, Q0534)', () => {
    const src = readFileSync(join(__dirname, '../../src/main/services/connection.ts'), 'utf8');
    const body = src.slice(src.indexOf('function ended('), src.indexOf('export function endedHeldView'));
    expect(body).toMatch(/const settingsChange = \/settings changed\/i\.test\(reason\);/);
    expect(body).toMatch(/unexpected && !settingsChange && !opts\.holdDisconnecting/);
    const apply = readFileSync(join(__dirname, '../../src/main/services/daemon-apply.ts'), 'utf8');
    // the Windows app: the release waits for the restarted service and retries (releaseAfterRestart, 6ecb7a9); when it
    // did not release, one block check runs after the restart.
    const at = apply.indexOf('if (sessionEnded && !(await releaseAfterRestart()))');
    expect(at).toBeGreaterThan(0);
    expect(apply.slice(at, at + 400)).toMatch(/await checkLeftoverBlock\(closeReasonCopy\('settings changed'\)\)/);
    // negative control: a real drop (not a settings change) still shows the held screen at once
    expect(endedHeldView(true, true, true, closeReasonCopy('daemon stopping'))).not.toBeNull();
  });

  it('ended() shows that view in its first update, with no "Not connected" step and no 3 s wait', () => {
    const src = readFileSync(join(__dirname, '../../src/main/services/connection.ts'), 'utf8');
    const body = src.slice(src.indexOf('function ended('), src.indexOf('export function endedHeldView'));
    expect(body).toMatch(/patch\(\{ session: null, conn: heldView \?\? viewFor\(/);
    expect(body).toContain('if (heldView && android) void confirmHeldAfterEnd();');
    expect(body).toContain('if (heldView && !android) {'); // desktop: the probe only takes the view down
    expect(body).toContain('blockedShown = true;');
    expect(body).toMatch(/if \(unexpected && !heldView\) \{/); // the 3 s idle-then-check path is only for the other cases
  });
});
