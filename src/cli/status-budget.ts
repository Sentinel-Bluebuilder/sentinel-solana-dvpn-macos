// ─── `status` and `agent status` answer within 10 s ───
// The wait for the service's first answer came on top of the time for the reads: 12.4 to 12.7 s during a cut.

/** The longest wait for the service's first answer; after it the answer says that the service has not answered. */
export const STATUS_READY_MS = 3_000;
/** When the last read has to be over, counted from the start of the process. */
export const STATUS_TOTAL_MS = 8_500;
/** A read always gets at least this long. */
const MIN_MS = 1_500;

/** Time left for a read of at most `max` ms. */
export function statusLeft(max: number, upMs = process.uptime() * 1000): number {
  return Math.min(max, Math.max(MIN_MS, STATUS_TOTAL_MS - upMs));
}

/** What a status could not read in time, in words for the answer. */
export function notKnownList(o: { service: boolean; session: boolean; balances: boolean; exitAddress: boolean }): string[] {
  return [o.service && 'the VPN service', o.session && 'whether a session runs', o.balances && 'the balances', o.exitAddress && 'the exit address'].filter((x): x is string => !!x);
}
