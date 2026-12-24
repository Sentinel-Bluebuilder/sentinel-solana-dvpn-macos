import { describe, expect, it, vi, afterEach } from 'vitest';
import { withCheckingWatch } from '../../src/core/session/checking-watch';
import { phaseFromDaemon, viewFor } from '../../src/core/session/state';

// Q0357: while dvpnd runs its tunnel check the screen says "Checking the connection…", between
// "Connecting…" and Protected, and never Protected on the way to an error.

describe('checking phase', () => {
  it('dvpnd "checking" is its own phase, never connected', () => {
    expect(phaseFromDaemon('checking')).toBe('checking');
    expect(phaseFromDaemon('checking')).not.toBe('connected');
  });

  it('reads "Checking the connection…" and can be cancelled', () => {
    const v = viewFor('checking');
    expect(v.title).toBe('Checking the connection…');
    expect(v.canCancel).toBe(true);
    expect(v.canDisconnect).toBe(false);
  });
});

describe('withCheckingWatch', () => {
  afterEach(() => { vi.useRealTimers(); });

  function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: Error) => void } {
    let resolve!: (v: T) => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  }

  it('shows checking between connecting and connected', async () => {
    vi.useFakeTimers();
    const views: string[] = ['connecting'];
    let status = 'active'; // dvpnd's stored row before the check starts
    const start = deferred<string>();
    const run = withCheckingWatch(start.promise, {
      listSessions: async () => [{ status }],
      onChecking: () => views.push('checking'),
      everyMs: 1000,
    }).then((r) => { views.push('connected'); return r; });

    await vi.advanceTimersByTimeAsync(1000);
    expect(views).toEqual(['connecting']);
    status = 'checking';
    await vi.advanceTimersByTimeAsync(3000);
    expect(views).toEqual(['connecting', 'checking']); // shown once, not per poll
    start.resolve('s1');
    await expect(run).resolves.toBe('s1');
    expect(views).toEqual(['connecting', 'checking', 'connected']);
  });

  it('shows checking then the error, never connected', async () => {
    vi.useFakeTimers();
    const views: string[] = [];
    const start = deferred<string>();
    const run = withCheckingWatch(start.promise, {
      listSessions: async () => [{ status: 'checking' }],
      onChecking: () => views.push('checking'),
    }).then(() => views.push('connected'), () => views.push('error'));

    await vi.advanceTimersByTimeAsync(1000);
    start.reject(new Error('this network drops large packets'));
    await run;
    expect(views).toEqual(['checking', 'error']);
  });

  it('never shows checking after the start settled (a late poll answer is dropped)', async () => {
    vi.useFakeTimers();
    const onChecking = vi.fn();
    const answer = deferred<Array<{ status: string }>>();
    const start = deferred<string>();
    const run = withCheckingWatch(start.promise, { listSessions: () => answer.promise, onChecking });

    await vi.advanceTimersByTimeAsync(1000); // poll in flight
    start.resolve('s1');
    await run;
    answer.resolve([{ status: 'checking' }]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(onChecking).not.toHaveBeenCalled();
  });
});

describe('withCheckingWatch: a new deposit', () => {
  afterEach(() => { vi.useRealTimers(); });
  const watch = (o: { paid: () => Promise<boolean>; status: () => string }) => {
    const views: string[] = ['paying'];
    let finish!: () => void;
    const start = new Promise<void>((r) => { finish = r; });
    const run = withCheckingWatch(start, {
      listSessions: async () => [{ status: o.status() }],
      onChecking: () => views.push('checking'),
      isPaid: o.paid,
      onPaid: () => views.push('connecting'),
      everyMs: 1000,
    }).then(() => views.push('protected'));
    return { views, finish, run };
  };

  it('deposit, connecting, checking, protected: each once, in this order', async () => {
    vi.useFakeTimers();
    let paid = false;
    let status = 'pending';
    const w = watch({ paid: async () => paid, status: () => status });
    await vi.advanceTimersByTimeAsync(2000);
    expect(w.views).toEqual(['paying']); // not before the deposit is open
    paid = true;
    await vi.advanceTimersByTimeAsync(3000);
    expect(w.views).toEqual(['paying', 'connecting']);
    status = 'checking';
    await vi.advanceTimersByTimeAsync(3000);
    w.finish();
    await w.run;
    expect(w.views).toEqual(['paying', 'connecting', 'checking', 'protected']);
  });

  it('never goes back from checking to connecting, and a deposit list that cannot be read changes nothing', async () => {
    vi.useFakeTimers();
    const late = watch({ paid: async () => true, status: () => 'checking' });
    await vi.advanceTimersByTimeAsync(3000);
    expect(late.views).toEqual(['paying', 'checking']);
    const unread = watch({ paid: async () => { throw new Error('busy'); }, status: () => 'pending' });
    await vi.advanceTimersByTimeAsync(3000);
    expect(unread.views).toEqual(['paying']);
    late.finish(); unread.finish();
    await Promise.all([late.run, unread.run]);
  });
});
