// ─── The refund of one deposit takes the deposit's address (live test, 12-24) ───
// A deposit belongs to a program, so its address never lies on the ed25519 curve. It was checked as a wallet's address:
// "Those are not deposit addresses." for every single deposit; only "Refund all now" worked.
import fs from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { isAddress, isWalletAddress } from '../../src/core/wallet/keys';

const DEPOSIT = 'ApRHi15NWBxxXe5dR9nAuL2H4u18prQWeSontEaEAczQ';

describe('deposit addresses', () => {
  it('a real deposit address is an address, and no wallet', () => {
    expect(isAddress(DEPOSIT)).toBe(true);
    expect(isWalletAddress(DEPOSIT)).toBe(false);
  });
  it('negative control: anything else is refused', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const bad of ['', 'abc', `${DEPOSIT}x`, DEPOSIT.replace('A', '0'), 'z'.repeat(44), ` ${DEPOSIT}`]) expect(isAddress(bad), bad).toBe(false);
  });
  it('the refund request checks deposits as addresses, not as wallets', () => {
    expect(fs.readFileSync('src/main/ipc.ts', 'utf8')).toMatch(/p\.channels\.every\(\(c\) => .*isAddress\(c\)\)/);
  });
  it('settle run --channel too', () => {
    expect(fs.readFileSync('src/cli/commands.ts', 'utf8')).toContain("!isAddress(str(a, 'channel')!)");
  });
});
