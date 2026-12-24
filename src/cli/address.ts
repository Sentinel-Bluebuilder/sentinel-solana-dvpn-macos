// ─── An address typed on the command line, checked before anything runs ───
import { b58decode } from '../core/chain/b58';
import { cliErr, CLI_NAME } from './cli-fail';

/** 32 bytes in base58, as every Solana address. No network, no log line: a typing mistake is ordinary input. */
export const looksLikeAddress = (text: string): boolean => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text) && b58decode(text).length === 32;

/** Throws for a mistyped address. `paying`: the command would pay next, so the answer says that nothing was paid. */
export function needAddress(text: string, what: 'server' | 'deposit', paying = false): void {
  if (looksLikeAddress(text)) return;
  const shown = text.length > 60 ? `${text.slice(0, 60)}…` : text;
  const message = `"${shown}" is not a ${what} address. Check it for a typing mistake.${paying ? ' Nothing was paid.' : ''}`;
  throw cliErr('invalid-address', what === 'server' ? `${CLI_NAME} nodes list --online --json` : `${CLI_NAME} channels --json`, message);
}
