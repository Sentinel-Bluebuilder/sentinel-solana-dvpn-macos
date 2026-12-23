// ─── A running server test is seen by every process of this computer ───
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ dir: '' }));
vi.mock('../../src/main/store', () => ({ storePath: (n: string) => `${h.dir}/${n}` }));
vi.mock('../../src/main/logger', () => ({ log: { warn: () => undefined, info: () => undefined, error: () => undefined } }));
import { markNodeTest, nodeTestElsewhere, STALE_MS } from '../../src/main/services/node-test-marker';

const alive = (): boolean => true;
beforeEach(() => { h.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'node-test-marker-')); });

describe('nodeTestElsewhere', () => {
  it('no test: false', () => expect(nodeTestElsewhere({ alive })).toBe(false));
  it('a test in another live process: true, and false once it ended', () => {
    const end = markNodeTest(4242);
    expect(nodeTestElsewhere({ pid: 1, alive })).toBe(true);
    end();
    expect(nodeTestElsewhere({ pid: 1, alive })).toBe(false);
  });
  it('the process that runs the test does not block itself', () => {
    const end = markNodeTest(4242);
    expect(nodeTestElsewhere({ pid: 4242, alive })).toBe(false);
    end();
  });
  it('a process that is gone, or a marker nobody renewed: false', () => {
    const end = markNodeTest(4242);
    expect(nodeTestElsewhere({ pid: 1, alive: () => false })).toBe(false);
    expect(nodeTestElsewhere({ pid: 1, alive, now: Date.now() + STALE_MS + 1000 })).toBe(false);
    end();
  });
  it('half a file is no test', () => {
    fs.mkdirSync(path.join(h.dir, 'node-tests'), { recursive: true });
    fs.writeFileSync(path.join(h.dir, 'node-tests', 'running.json'), '{"pid":42');
    expect(nodeTestElsewhere({ pid: 1, alive })).toBe(false);
  });
});

describe('every way to connect asks before it touches the session', () => {
  const src = (f: string): string => fs.readFileSync(f, 'utf8');
  it('agent up asks before it takes over a running session', () => {
    const s = src('src/cli/agent-cmd.ts');
    const up = s.indexOf('const upOnce');
    const ask = s.indexOf('nodeTestElsewhere()', up);
    expect(ask).toBeGreaterThan(up);
    expect(ask).toBeLessThan(s.indexOf('await adoptRunningSession()', up));
  });
  it('the connect command and the window ask too', () => {
    const c = src('src/cli/commands.ts');
    const at = c.indexOf('const connectCmd');
    expect(c.indexOf('nodeTestElsewhere()', at)).toBeLessThan(c.indexOf('await adoptRunningSession()', at));
    expect(c.indexOf('nodeTestElsewhere()', at)).toBeGreaterThan(at);
    expect(src('src/main/services/connection.ts')).toContain("testSessionActive() || nodeTestElsewhere()) return fail(TEST_RUNNING_COPY(), 'test-running'");
  });
});
