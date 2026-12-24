// ─── "Checking the connection…" while StartSession runs (Q0357) ───
// dvpnd answers StartSession only after its tunnel check, which can take up to ~13 s on a bad path.
// Meanwhile it lists the session with status "checking". This polls the list while the start is
// pending and reports once when the check begins, so the screen says what is happening instead
// of a frozen "Connecting…".

export interface CheckingWatchDeps {
  listSessions: () => Promise<Array<{ status: string }>>;
  onChecking: () => void;
  /** A new deposit only: true once the service lists it as open. Then the payment is over and the server is being reached. */
  isPaid?: () => Promise<boolean>;
  /** Called once, never after onChecking. */
  onPaid?: () => void;
  everyMs?: number;
}

/** Runs `start`, calling onChecking once if dvpnd reports a session in its tunnel check before start settles. */
export async function withCheckingWatch<T>(start: Promise<T>, deps: CheckingWatchDeps): Promise<T> {
  let done = false;
  let shown = false;
  let paid = !deps.isPaid;
  const tick = async (): Promise<void> => {
    if (done || shown) return;
    let list: Array<{ status: string }>;
    try {
      list = await deps.listSessions();
    } catch (err) {
      // A missed poll only delays the label; the start itself decides the outcome.
      console.warn('checking watch: listing sessions failed', (err as Error).message);
      return;
    }
    if (done || shown) return; // the start settled while we asked: its result owns the view
    if (list.some((s) => s.status === 'checking')) {
      shown = true;
      deps.onChecking();
      return;
    }
    if (paid || !deps.isPaid) return;
    let now: boolean;
    try {
      now = await deps.isPaid();
    } catch (err) {
      console.warn('checking watch: listing deposits failed', (err as Error).message);
      return;
    }
    if (!now || done || shown || paid) return;
    paid = true;
    deps.onPaid?.();
  };
  const timer = setInterval(() => { void tick(); }, deps.everyMs ?? 1000);
  try {
    return await start;
  } finally {
    done = true;
    clearInterval(timer);
  }
}
