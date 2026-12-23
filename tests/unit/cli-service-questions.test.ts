// ─── Commands that must ask the VPN service first, and split entries (Windows test plan, 12-23) ───
import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import { patchToml, readToml, validateSplit } from '../../src/core/daemon/config';
import { normalizeRoute } from '../../src/core/split/apps';
import { serviceIsOff, serviceState, type ServiceFacts } from '../../src/core/daemon/service-state';

const src = (f: string): string => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const OBRIEN = "C:\\Users\\O'Brien\\AppData\\app.exe";

describe('an app under C:\\Users\\O\'Brien can be put on the split list', () => {
  it('is accepted, written and read back the same', () => {
    expect(() => validateSplit({ mode: 'exclude', apps: [OBRIEN], routes: [] }, 'win32')).not.toThrow();
    const text = patchToml('[split]\napps = []\n', 'split', 'apps', [OBRIEN, 'C:\\Tools\\b.exe']);
    expect(readToml(text, 'split', 'apps')).toEqual([OBRIEN, 'C:\\Tools\\b.exe']);
    expect(text).toContain('"C:\\\\Users\\\\O\'Brien\\\\AppData\\\\app.exe"'); // TOML: \ doubled inside "..."
    expect(text).toContain("'C:\\Tools\\b.exe'"); // others stay as they were
  });
  it('negative control: a quote or a line break is still refused', () => {
    for (const bad of ['C:\\a"b.exe', 'C:\\a\nb.exe']) expect(() => validateSplit({ mode: 'exclude', apps: [bad], routes: [] }, 'win32')).toThrow(/quote or newline/);
  });
});

describe('the command line asks before it acts', () => {
  it('device revoke links to the service before it removes the permission', () => {
    const s = src('src/cli/commands.ts');
    const at = s.indexOf('Remove spending permission for device ${d.device}.');
    const link = s.indexOf('startDaemonLink();', at), ready = s.indexOf('await daemonReady();', link), act = s.indexOf('await revokeDeviceAccess();', at);
    expect(at).toBeGreaterThan(0);
    expect(link).toBeGreaterThan(at);
    expect(ready).toBeGreaterThan(link);
    expect(act).toBeGreaterThan(ready);
    expect(s.indexOf('stopDaemonLink();', act)).toBeGreaterThan(act);
  });
  it('device revoke takes the service for off only when the system says so', () => {
    const silent: ServiceFacts = { answered: false, networkOk: null, transition: false, installed: null, running: null, link: 'absent', startedAgoMs: null };
    expect(serviceState(silent)).toBe('stopped'); // the guess before the system has answered
    expect(serviceIsOff(silent)).toBe(false);
    expect(serviceIsOff({ ...silent, installed: true, running: true })).toBe(false); // it runs, only its socket is not seen
    expect(serviceIsOff({ ...silent, installed: true, running: false, startPending: true })).toBe(false);
    expect(serviceIsOff({ ...silent, installed: true, running: false, transition: true })).toBe(false);
    // control: really off, or not installed
    expect(serviceIsOff({ ...silent, installed: true, running: false })).toBe(true);
    expect(serviceIsOff({ ...silent, installed: false, running: false })).toBe(true);
    const s = src('src/cli/commands.ts');
    const at = s.indexOf('Remove spending permission for device ${d.device}.');
    expect(s.slice(at, s.indexOf('await revokeDeviceAccess();', at))).toContain('if (!daemonInfo().reachable && !serviceIsOff(serviceFacts())) {');
  });
  it('daemon doctor says when the service does not answer', () => {
    expect(src('src/cli/daemon-cmd.ts')).toMatch(/!daemonInfo\(\)\.reachable\) \{\n\s+const v = serviceNow\(\);\n\s+rows\.unshift\(\{ name: 'service', ok: false/);
  });
  it('a single address for --split-routes is a range of one', () => {
    expect(normalizeRoute('1.2.3.4')).toBe('1.2.3.4/32');
    expect(src('src/cli/daemon-cmd.ts')).toContain('.map((r) => normalizeRoute(r) ?? r)');
  });
});

it('the notes for the developer never go to stdout, where the --json answer is', () => {
  const s = src('src/cli/index.ts');
  const line = s.split('\n').find((l) => l.includes('console.debug ='));
  expect(line).toMatch(/console\.error\(\.\.\.a\).*log\.debug\(/);
  expect(s.indexOf('console.debug =')).toBeLessThan(s.indexOf('await cmd.run(args, out)'));
});
