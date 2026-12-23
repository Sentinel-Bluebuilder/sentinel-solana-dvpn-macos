// ─── "A server test is running", for every process of this computer ───
// The test holds the VPN service's one session. testRun (connection.ts) says so only inside the process that runs the
// test: `agent up` beside `test run` took the test's own session for its own ("connected", reused), and was left
// without a VPN when the test closed it. This file is written for the whole run and renewed every minute.
import fs from 'node:fs';
import path from 'node:path';
import { storePath } from '../store';
import { pidAlive } from './connect-marker';
import { log } from '../logger';

export const RENEW_MS = 60_000;
/** Older than this = the run was cut off (the process number may belong to another program by now). */
export const STALE_MS = 5 * RENEW_MS;

const file = (): string => path.join(storePath('node-tests'), 'running.json');

/** Marks this process as the one that tests servers; the returned function ends that. */
export function markNodeTest(pid = process.pid): () => void {
  const write = (): void => {
    try {
      fs.mkdirSync(path.dirname(file()), { recursive: true });
      fs.writeFileSync(file(), JSON.stringify({ pid, at: Date.now() }), 'utf8');
    } catch (err) {
      log.warn('node test marker not written', { err: (err as Error).message });
    }
  };
  write();
  const timer = setInterval(write, RENEW_MS);
  timer.unref?.();
  return () => {
    clearInterval(timer);
    try {
      fs.rmSync(file(), { force: true });
    } catch (err) {
      log.warn('node test marker not removed', { err: (err as Error).message });
    }
  };
}

/** Another live process of this app is testing servers. */
export function nodeTestElsewhere(d: { pid?: number; now?: number; alive?: (pid: number) => boolean } = {}): boolean {
  let m: { pid?: unknown; at?: unknown };
  try {
    m = JSON.parse(fs.readFileSync(file(), 'utf8')) as typeof m;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.info('node test marker not readable', { err: (err as Error).message });
    return false;
  }
  return typeof m.pid === 'number' && typeof m.at === 'number' && m.pid !== (d.pid ?? process.pid)
    && (d.now ?? Date.now()) - m.at <= STALE_MS && (d.alive ?? pidAlive)(m.pid);
}
