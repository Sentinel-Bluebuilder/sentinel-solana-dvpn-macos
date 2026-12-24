// ─── The window's wallet store: its own, or the one the command line made ───
// Both work on the same data folder. With no wallet of its own the window uses the command line's where it is: the secret
// is not copied. While that wallet is here no other one is saved, readable or not: its key may be the only way to the funds.
import type { Keypair } from '@solana/web3.js';
import { getHost, type KeyStore } from '../host';
import { log } from '../logger';
import { ShownError } from '../../shared/i18n';

export const lockedWallet = (): ShownError => new ShownError('A wallet made with the command line is on this computer, but the app cannot read it. Sign in as the user who made it, then start the app again. It was not changed.');

export function appKeyStore(own: KeyStore, cli: KeyStore): KeyStore {
  // The first read decides for this run: each one starts a program of the system and holds the app up meanwhile.
  const seen = { tried: false, address: null as string | null };
  const usesCli = (): boolean => {
    if (own.exists()) return false;
    if (cli.exists()) return true;
    seen.tried = false;
    return false;
  };
  const read = (): Keypair | null => {
    let kp: Keypair | null = null;
    try {
      kp = cli.load();
    } catch (err) {
      log.warn('wallet: the one made with the command line cannot be read', { err: (err as Error).message });
    }
    seen.tried = true;
    seen.address = kp?.publicKey.toBase58() ?? null;
    return kp;
  };
  const cliAddress = (): string | null => {
    if (!seen.tried) read();
    return seen.address;
  };
  return {
    kind: own.kind,
    exists: () => own.exists() || cli.exists(),
    unreadable: () => usesCli() && cliAddress() === null,
    address: () => (usesCli() ? cliAddress() : own.address?.() ?? null),
    load(): Keypair | null {
      if (!usesCli()) return own.load();
      const kp = read();
      if (!kp) throw lockedWallet();
      return kp;
    },
    save(kp) {
      if (usesCli()) {
        const address = cliAddress();
        if (!address) throw lockedWallet();
        if (address === kp.publicKey.toBase58()) return; // the same wallet: it is here already, no second copy
        throw new ShownError('A wallet is already set up on this computer ({address}). Back up its recovery phrase, log out, then try again. Nothing was changed.', { address });
      }
      own.save(kp);
    },
    remove() {
      if (usesCli()) {
        if (!cliAddress()) throw lockedWallet(); // never one that nobody has seen
        cli.remove();
      } else {
        const address = own.exists() ? own.address?.() ?? null : null;
        own.remove();
        // The same key kept by both: logging out takes it off this computer. Another wallet stays, and is used next.
        if (address && cli.exists() && cliAddress() === address) cli.remove();
      }
      seen.tried = false;
    },
  };
}

/** A wallet is here that the window cannot read: the setup screen says so and offers no new one. */
export function walletLocked(): boolean {
  try {
    return getHost().keyStore.unreadable?.() ?? false;
  } catch (err) {
    log.warn('wallet: the store was not asked', { err: (err as Error).message });
    return false;
  }
}
