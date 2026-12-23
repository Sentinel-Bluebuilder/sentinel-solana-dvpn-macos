// ─── Wallet + device status (F2, F3, F8.6) ───
// Everything the UI needs to answer "can I pay?" in one read: owner SOL/tDVPN,
// the shared Token-2022 delegate (Config PDA) amount, refundable User.balance,
// the device grant allowance, and the device's SOL for fees + channel rent.
import { PublicKey } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, unpackAccount } from '@solana/spl-token';
import { ata, pda } from '../chain/program';
import { PERMS_CLIENT } from '../chain/idl';
import { DEVICE_MIN_LAMPORTS } from '../session/setup-gate';
import { decodeInfo, readAccounts } from '../chain/accounts';
import { tr } from '../../shared/i18n';

export interface WalletStatus {
  owner: string;
  device: string | null;
  ownerLamports: number;
  ownerTdvpn: string;      // base units in the owner's ATA
  delegated: string;       // base units the Config PDA may pull (shared by every device)
  userBalance: string;     // refundable, waiting for withdraw
  userExists: boolean;
  userOpenChannels: number;
  userRentPayer: string | null;
  grant: { allowance: string; rentPayer: string; permissions: number } | null;
  deviceLamports: number;
  ready: boolean;          // grant + delegate + device SOL all present
  ownerAta?: boolean;      // the owner's tDVPN token account exists (a new wallet has none)
  needsPermission?: boolean; // no grant with client rights, or no token permission: set up at first connect
  at: number;
}

export async function readWalletStatus(owner: string, device: string | null): Promise<WalletStatus> {
  const ownerPk = new PublicKey(owner);
  // One request for all five (RPC review 2026-12-14; it was five every minute), so they are also from one slot.
  const ownerAta = ata(ownerPk);
  const userPda = pda.user(ownerPk);
  const keys = [ownerPk, ownerAta, userPda];
  const devicePk = device ? new PublicKey(device) : null;
  const grantPda = devicePk ? pda.grant(ownerPk, devicePk) : null;
  if (devicePk && grantPda) keys.push(devicePk, grantPda);
  const [ownerInfo, ataInfo, userInfo, deviceInfo, grantInfo] = await readAccounts(keys, 'wallet');
  const lamports = ownerInfo?.lamports ?? 0;
  const tokenAcct = ataInfo ? unpackAccount(ownerAta, ataInfo, TOKEN_2022_PROGRAM_ID) : null;
  const user = decodeInfo('user', userPda, userInfo);
  const grant = grantPda ? decodeInfo('grant', grantPda, grantInfo ?? null) : null;
  const deviceLamports = deviceInfo?.lamports ?? 0;
  const delegated = tokenAcct && tokenAcct.delegate && tokenAcct.delegate.equals(pda.config()) ? tokenAcct.delegatedAmount.toString() : '0';
  const status: WalletStatus = {
    owner,
    device,
    ownerLamports: lamports,
    ownerTdvpn: tokenAcct ? tokenAcct.amount.toString() : '0',
    delegated,
    userBalance: user ? String(user.balance) : '0',
    userExists: !!user,
    userOpenChannels: user ? Number(user.openChannels) : 0,
    userRentPayer: user ? String(user.rentRecipient) : null,
    grant: grant ? { allowance: String(grant.allowance), rentPayer: String(grant.rentRecipient), permissions: Number(grant.permissions) } : null,
    deviceLamports,
    ready: false,
    ownerAta: !!tokenAcct,
    at: Date.now(),
  };
  status.needsPermission = !status.grant || (status.grant.permissions & PERMS_CLIENT) !== PERMS_CLIENT || BigInt(status.delegated) === 0n;
  status.ready = !status.needsPermission && status.deviceLamports >= DEVICE_MIN_LAMPORTS;
  return status;
}

/** Funding problems worth a notification, keyed so each is raised once per crossing (F21.3). */
export function lowFundsWarnings(w: WalletStatus): Array<{ key: string; message: string }> {
  if (!w.ready) return [];
  const out: Array<{ key: string; message: string }> = [];
  if (w.deviceLamports < 10_000_000) out.push({ key: 'device-sol', message: tr('The device is low on SOL for fees. Top it up in Wallet.') });
  if (BigInt(w.ownerTdvpn) + BigInt(w.userBalance) < 1_000_000n) out.push({ key: 'tdvpn', message: tr('Your wallet has under 1 tDVPN. Deposits will fail until you add more.') });
  if (w.grant && BigInt(w.grant.allowance) < 1_000_000n) out.push({ key: 'allowance', message: tr('The device spending limit is almost used up. Raise it in Wallet.') });
  return out;
}
