// ─── A mistyped server address: plain words, nothing paid ───
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Keypair } from '@solana/web3.js';
import { looksLikeAddress, needAddress } from '../../src/cli/address';
import { errorOutput } from '../../src/cli/error-out';

const good = Keypair.generate().publicKey.toBase58();
const thrown = (text: string, what: 'server' | 'deposit' = 'server', paying = true): Error & { code?: string } => {
  try { needAddress(text, what, paying); } catch (err) { return err as Error & { code?: string }; }
  throw new Error('not refused');
};
const bad = ['not-an-address', good.slice(0, 20), `${good.slice(0, -1)}0`, `${good}${good}`, 'z'.repeat(44), ` ${good}`];

describe('an address typed on the command line', () => {
  it('a wrong one is refused with a code and without the words of the library', () => {
    for (const text of bad) {
      const err = thrown(text);
      expect(err.code).toBe('invalid-address');
      expect(err.message).toMatch(/is not a server address\. Check it for a typing mistake\. Nothing was paid\.$/);
      expect(err.message).not.toMatch(/base58|Invalid public key/i);
    }
  });
  it('the whole answer never says that the payment is not known', () => {
    for (const json of [true, false]) {
      const { text } = errorOutput(thrown('not-an-address'), json, 'connect');
      expect(text).toMatch(/Nothing was paid/);
      expect(text).not.toMatch(/not known|base58/i);
    }
  });
  it('a command that never pays does not speak of paying; a deposit is named as one', () => {
    expect(thrown('x', 'server', false).message).not.toMatch(/paid/);
    expect(thrown('x', 'deposit').message).toMatch(/is not a deposit address/);
  });
  it('a very long text is cut', () => {
    expect(thrown('a'.repeat(5000)).message.length).toBeLessThan(180);
  });
  it('controls: real addresses pass, also one of zeros', () => {
    for (const text of [good, '11111111111111111111111111111112', '11111111111111111111111111111111']) {
      expect(looksLikeAddress(text)).toBe(true);
      expect(() => needAddress(text, 'server', true)).not.toThrow();
    }
  });
  it('connect checks it before it looks at anything else', () => {
    const src = readFileSync('src/cli/commands.ts', 'utf8');
    const body = src.slice(src.indexOf('const connectCmd'));
    expect(body.indexOf("needAddress(node, 'server', true)")).toBeGreaterThan(0);
    expect(body.indexOf("needAddress(node, 'server', true)")).toBeLessThan(body.indexOf('await '));
  });
});
