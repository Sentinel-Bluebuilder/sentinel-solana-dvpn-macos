// ─── Owner wallet vault (F2, D10 in-app mode) ───
// The secret lives in the host's KeyStore: Electron safeStorage in the app
// (wallet/electron-keystore.ts), a key file for the CLI. The secret never crosses
// IPC; the renderer only sees the address (and the phrase once, right after
// create, for the backup screen).
import type { Keypair } from '@solana/web3.js';
import { keypairFromInput, keypairFromMnemonic, newMnemonic } from '../../core/wallet/keys';
import { keypairSigner, type OwnerSigner } from '../../core/app/signer';
import { getHost } from '../host';
import { lockedWallet } from './app-keystore';
import { log } from '../logger';
import { ShownError, tr } from '../../shared/i18n';

let cached: Keypair | null = null;

export function hasWallet(): boolean {
  return getHost().keyStore.exists();
}

export function ownerKeypair(): Keypair | null {
  if (cached) return cached;
  cached = getHost().keyStore.load();
  return cached;
}

export function ownerAddress(): string | null {
  // Q0567: never decrypt only to show the address; signing (ownerKeypair/ownerSigner) still does.
  if (cached) return cached.publicKey.toBase58();
  if (getHost().keyStore.unreadable?.()) return null; // said by noWallet() and the setup screen
  return getHost().keyStore.address?.() ?? ownerKeypair()?.publicKey.toBase58() ?? null;
}

/**
 * The answer when there is no owner to sign with. rc.4 E-18: a --keyfile / DVPN_KEYFILE wallet whose file
 * is gone is not "no wallet": setting up a new one would leave the funds with the lost key.
 */
export function noWallet(): { error: string; code: 'no-wallet' | 'keyfile-missing' } {
  const ks = getHost().keyStore;
  if (ks.kind === 'keyfile' && !ks.exists()) {
    // One sentence with the path as its only placeholder (UI-LANG wraps it as one key in rc.4).
    const path = ks.path || 'named by --keyfile or DVPN_KEYFILE';
    return { error: tr('The key file {path} is missing: restore it from your backup. Nothing was paid.', { path }), code: 'keyfile-missing' };
  }
  if (ks.unreadable?.()) return { error: tr('A wallet made with the command line is on this computer, but the app cannot read it. Sign in as the user who made it, then start the app again. It was not changed.'), code: 'no-wallet' };
  return { error: tr('Set up a wallet first.'), code: 'no-wallet' };
}

export function ownerSigner(): OwnerSigner {
  const kp = ownerKeypair();
  if (!kp) throw new ShownError('Set up a wallet first.');
  return keypairSigner(kp);
}

/** Never replace a wallet that is already here: that key may be the only way to its funds. */
function refuseIfWallet(incoming?: string): void {
  // A --keyfile wallet is read-only: its own save() refusal says what to do (unset DVPN_KEYFILE).
  if (getHost().keyStore.kind === 'keyfile') return;
  if (getHost().keyStore.unreadable?.()) throw lockedWallet();
  const cur = ownerAddress();
  if (!cur || cur === incoming) return;
  throw new ShownError('A wallet is already set up on this computer ({address}). Back up its recovery phrase, log out, then try again. Nothing was changed.', { address: cur });
}

/** New 24-word wallet. Returns the phrase once for the backup screen. */
export function createWallet(): { address: string; mnemonic: string } {
  refuseIfWallet();
  const mnemonic = newMnemonic();
  const kp = keypairFromMnemonic(mnemonic);
  getHost().keyStore.save(kp);
  cached = kp;
  log.info('wallet: created', { address: kp.publicKey.toBase58() });
  return { address: kp.publicKey.toBase58(), mnemonic };
}

/** Import phrase / solana-keygen JSON / base58 secret. */
export function importWallet(input: string): { address: string } {
  const kp = keypairFromInput(input);
  refuseIfWallet(kp.publicKey.toBase58());
  getHost().keyStore.save(kp);
  cached = kp;
  log.info('wallet: imported', { address: kp.publicKey.toBase58() });
  return { address: kp.publicKey.toBase58() };
}

export function logout(): void {
  cached = null;
  getHost().keyStore.remove();
  log.info('wallet: removed from this computer');
}
