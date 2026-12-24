// ─── The same wallet connected to the same server from another device or app ───
// The service ends this session and does not dial again. The other connection carries on with the same deposit or plan
// ticket, so nothing here may reconnect by itself (the two would end each other in turn) or refund that deposit.

/** The end reason of the service. A cause can follow it. */
export function connectedElsewhere(reason: string | null | undefined): boolean {
  return /connected to this server again elsewhere/i.test(reason ?? '');
}

/** How long the deposit is left alone after such an end; the app that uses it refunds it before that. */
export const ELSEWHERE_KEEP_S = 24 * 3600;
