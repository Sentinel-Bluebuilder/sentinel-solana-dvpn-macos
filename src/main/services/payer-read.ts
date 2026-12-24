// ─── Who paid the deposit: read beside the connect, never before "connected" ───
// Only the answers of `connect` and `agent up` name the payer; no deposit or refund decision uses it. With the kill
// switch on and a protocol that is a local proxy, the direct read is dropped and ends only at its limit (20 s).

/** How long an answer waits for it, counted from the start of the read. */
export const PAYER_WAIT_MS = 3_000;

let last: { session: string; read: Promise<string | null>; since: number } | null = null;

export function keepPayerRead(session: string, read: Promise<string | null>): void {
  last = { session, read, since: Date.now() };
}

/** The wallet that paid this session's deposit; null = not known (in time). Never a guess. */
export async function payerWithin(session: string, waitMs = PAYER_WAIT_MS): Promise<string | null> {
  if (last?.session !== session) return null;
  const { read, since } = last;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), Math.max(0, since + waitMs - Date.now())); });
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}
