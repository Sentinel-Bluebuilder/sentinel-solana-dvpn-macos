// ─── The texts, codes and deposit status of the new VPN service ───
// Each text is matched on its start: a cause can follow it, and the cause can hold words of another rule.
import { describe, expect, it, vi } from 'vitest';
import { closeReasonCopy, connectErrorCopy, mayPayAgain, newDepositAfter429, phaseFromDaemon, redialing, NOTHING_PAID_CODES } from '../../src/core/session/state';
import { connectActionButton } from '../../src/shared/connect-action';

vi.mock('../../src/main/app-state', () => ({ snapshot: () => ({}), patch: () => undefined }));
const { endKind, stoppedReason, END_MESSAGE } = await import('../../src/cli/server-stopped');
const { refusedForGood, retriesAfter } = await import('../../src/main/services/held-reconnect');
const { nextFor } = await import('../../src/cli/agent-cmd');
const { moneyOf } = await import('../../src/cli/money-note');

const REFUSED = 'nothing was paid: this server refused the deposit, it is being closed and the rest comes back; connect again to open a new one';
const CAUSES = ['node settled exceeds the recorded sessions', 'channel was opened against a previous node incarnation', 'channel_node_stale'];

describe('a deposit the server refused', () => {
  it('nothing was paid, the rest comes back, and the person opens the next one', () => {
    for (const cause of CAUSES) {
      const c = connectErrorCopy(`StartSession: failed precondition: ${REFUSED}: ${cause}`);
      expect(c, cause).toMatchObject({ code: 'deposit-refused', action: 'Connect again', retry: false });
      expect(c.message, cause).toBe('Nothing was paid. This server refused the deposit; the unused part will be refunded.');
      expect(closeReasonCopy(`${REFUSED}: ${cause}`), cause).toEqual({ message: c.message, action: 'Connect again' });
    }
    expect(connectActionButton('Connect again')?.target).toBe('same-node'); // the dialog, with the price
  });
  it('an agent sees the price first, and is not told that a deposit may be open', () => {
    expect(nextFor('deposit-refused')).toMatch(/^devnet-dvpn agent up \(it shows the price of a new deposit\)/);
    expect(moneyOf('deposit-refused')).toBe('refund');
  });
  it('the check of the deposit list does not turn it into "still being confirmed"', () => {
    expect(NOTHING_PAID_CODES).not.toContain('deposit-refused');
  });
  it('control: the same causes without that text keep their own words', () => {
    expect(connectErrorCopy(`StartSession: failed precondition: ${CAUSES[0]}`).code).toBe('node-ledger');
    expect(connectErrorCopy('channel_node_stale').code).toBe('channel_node_reopened');
  });
  it('the app never asks for the same deposit again, nor for a new one', () => {
    expect(refusedForGood(`${REFUSED}: x`)).toBe(true);
    expect(retriesAfter(`${REFUSED}: connection lost`)).toBe(false);
    expect(retriesAfter('the connection to this server stopped working')).toBe(true); // control
  });
});

describe('a deposit the service lists as retiring', () => {
  const row = (status: string) => [{ address: 'ChN', node: 'NodeA', status }];
  it('is neither carried on with nor paid again', () => {
    expect(newDepositAfter429('NodeA', new Set(), row('retiring'))).toEqual({ action: 'unknown' });
    expect(newDepositAfter429('NodeA', new Set(), row('open'))).toEqual({ action: 'adopt', channel: 'ChN' }); // control
    expect(mayPayAgain('ChN', row('retiring'))).toBe(false);
  });
});

describe('a session that is up', () => {
  it('a moment without an answer is not a reconnect', () => {
    expect(phaseFromDaemon('active', 'no answer from the server for a moment')).toBe('connected');
    expect(redialing('no answer from the server for a moment')).toBe(false);
    expect(phaseFromDaemon('active', 'connection lost; reconnecting')).toBe('reconnecting'); // control
    expect(redialing('')).toBe(false);
  });
});

describe('why a session ended', () => {
  it('the deposit or the plan, whatever the cause says', () => {
    expect(closeReasonCopy('the deposit cannot be used any more: connection lost')).toEqual({ message: 'The deposit for this session was closed.', action: 'Connect with a new deposit' });
    expect(closeReasonCopy('the plan does not admit this session any more: ticket expired')).toEqual({ message: 'Your plan doesn\'t include this server, or it expired.', action: 'Pick another server' });
  });
  it('a service that gave up is no answer, not a server that stopped', () => {
    for (const r of ['the connection to this server stopped working', 'connection lost', 'server stopped working']) {
      expect(endKind(r), r).toBe('no-answer');
      expect(stoppedReason(r), r).toBe(true);
    }
    expect(END_MESSAGE['no-answer']).not.toMatch(/stopped/);
    expect(endKind('node api refused')).toBe('server-stopped'); // control
    expect(endKind('closed by client')).toBeNull();
    expect(endKind('')).toBeNull();
  });
});

describe('other errors of the new service', () => {
  it('each has its code and says about money only what is known', () => {
    const cases: Array<[string, string, boolean]> = [
      ['StartSession: the chain\'s answer about this server is older than the deposit; try again', 'chain-behind', true],
      ['the node\'s network service is busy, try again: finding leases: rpc call getProgramAccounts(): context deadline exceeded', 'rate_limited', false],
      ['the rpc server is on another network: this build is for devnet, the server has genesis hash 5eykt', 'rpc-wrong-network', true],
      ['the chain server wants to be paid first (HTTP 402)', 'rpc-quota', false],
      ['waiting for the chain server: the chain server refuses calls (429) and is not asked for a moment', 'rpc-busy', false],
      ['open_channel: blockhash expired', 'payment-unknown', false],
    ];
    for (const [raw, code, unpaid] of cases) {
      const c = connectErrorCopy(raw);
      expect(c.code, raw).toBe(code);
      expect(/nothing was paid/i.test(c.message), raw).toBe(unpaid);
      if (unpaid) expect(moneyOf(code), raw).toBe('none');
    }
  });
});
