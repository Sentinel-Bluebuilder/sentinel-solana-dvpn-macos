// ─── The record the service installer works from ───
// A wallet switch in a new data folder (no device.json there, the service runs for another wallet) staged the new
// device, paid for its setup, then stopped at "Initialise the device first."
import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { setHost } = await import('../../src/main/host');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inst-'));
setHost({ name: 'cli', resourcesDir: '', dataDir, keyStore: {} as never, emit: () => undefined });
const { initStore } = await import('../../src/main/store');
initStore(dataDir);
const m = await import('../../src/main/daemon/manager');

function stageSwitch(): void {
  fs.mkdirSync(m.switchHome(), { recursive: true });
  fs.writeFileSync(path.join(m.switchHome(), 'switch.json'), JSON.stringify({ device: 'DevNew', owner: 'WalletNew', at: 1 }));
}
beforeEach(() => { for (const f of fs.readdirSync(dataDir)) fs.rmSync(path.join(dataDir, f), { recursive: true, force: true }); });

describe('installRecord', () => {
  it('a switch with no device record: the staged device and wallet, the usual service folder', () => {
    stageSwitch();
    expect(m.deviceRecord()).toBeNull();
    const r = m.installRecord(m.switchHome());
    expect(r).toMatchObject({ device: 'DevNew', owner: 'WalletNew' });
    expect(r?.home).toBeTruthy();
  });
  it('a switch on a set-up computer: the new wallet, not the recorded one', () => {
    stageSwitch();
    m.commitSwitch({ device: 'DevOld', owner: 'WalletOld', at: 1 });
    stageSwitch();
    expect(m.installRecord(m.switchHome())).toMatchObject({ device: 'DevNew', owner: 'WalletNew' });
  });
  it('a normal install still needs the device record', () => {
    expect(m.installRecord()).toBeNull();
    stageSwitch(); // a switch waiting elsewhere is not this install's record
    expect(m.installRecord()).toBeNull();
    m.commitSwitch({ device: 'DevOld', owner: 'WalletOld', at: 1 });
    expect(m.installRecord()).toMatchObject({ device: 'DevOld', owner: 'WalletOld' });
  });
});

describe('serviceHoldsDevice', () => {
  const says = (device: string) => async () => ({ ok: true, device });
  it('compares the key the service really has', async () => {
    expect(await m.serviceHoldsDevice('Dev1', says('Dev1'))).toBe(true);
    expect(await m.serviceHoldsDevice('Dev1', says('Dev2'))).toBe(false);
  });
  it('unreadable key and nothing adopted: not assumed to be ours', async () => {
    expect(await m.serviceHoldsDevice('Dev1', async () => ({ ok: false, error: 'access denied' }))).toBe(false);
  });
});
