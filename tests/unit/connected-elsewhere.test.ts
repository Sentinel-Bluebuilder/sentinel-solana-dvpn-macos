// ─── The same wallet connected to the same server from another device or app ───
import { describe, expect, it } from 'vitest';
import { closeReasonCopy } from '../../src/core/session/state';
import { connectedElsewhere } from '../../src/core/session/elsewhere';
import { takenElsewhere } from '../../src/core/settlement/auto-refund';
import { connectActionButton } from '../../src/shared/connect-action';
import { endedElsewhere, endKind, ELSEWHERE_ALSO, ELSEWHERE_MESSAGE } from '../../src/cli/server-stopped';
import type { PendingSettlement } from '../../src/shared/types';
import { retriesAfter } from '../../src/main/services/held-reconnect';

const REASON = 'this wallet connected to this server again elsewhere';
const NOW = 1_800_000_000;
const row = (status: string, channel = 'ChA'): PendingSettlement => ({ channel, node: 'NodeA', status, mode: 0, refundable: '1000', readyAt: null }) as unknown as PendingSettlement;
const last = (over: Record<string, unknown> = {}): { node: string; channel: string; endedAt: number | null; closeReason: string | null } =>
  ({ node: 'NodeA', channel: 'ChA', endedAt: NOW * 1000 - 60_000, closeReason: REASON, ...over });

describe('what the person reads', () => {
  it('why it stopped and what happened to the deposit, also with a cause behind it', () => {
    for (const r of [REASON, `${REASON}: connection lost`]) {
      const c = closeReasonCopy(r);
      expect(c.message, r).toBe('This wallet connected to this server from another device or app, so this connection stopped. The other one uses the same deposit or plan; nothing new was paid.');
      expect(c.action, r).toBe('Connect again');
    }
    expect(connectActionButton('Connect again')?.target).toBe('same-node');
    expect(closeReasonCopy('replaced').message).toBe('This session was replaced by a newer one.'); // control
  });
});

describe('nothing reconnects by itself', () => {
  it('not under the kill switch either', () => {
    expect(retriesAfter(REASON)).toBe(false);
    expect(retriesAfter(`${REASON}: connection lost`)).toBe(false);
    expect(retriesAfter('connection lost')).toBe(true); // control
  });
  it('it does not count as a failure of the server', () => {
    expect(endKind(REASON)).toBeNull();
    expect(endKind('the connection to this server stopped working')).toBe('no-answer'); // control
  });
});

describe('the deposit stays with the other connection', () => {
  const ses = (error: string, endedAt: number | null, channel = 'ChA'): { channel: string; error: string; endedAt: number | null } => ({ channel, error, endedAt });
  it('it is left alone for a day', () => {
    expect([...takenElsewhere([ses(REASON, NOW - 3600)], NOW)]).toEqual(['ChA']);
    expect([...takenElsewhere([ses(REASON, NOW - 25 * 3600)], NOW)]).toEqual([]);
  });
  it('control: another end, or a later session here, follows the normal rule', () => {
    expect([...takenElsewhere([ses('closed by client', NOW - 3600)], NOW)]).toEqual([]);
    expect([...takenElsewhere([ses(REASON, NOW - 3600), ses('closed by client', NOW - 60)], NOW)]).toEqual([]);
    expect([...takenElsewhere([ses('closed by client', NOW - 60), ses(REASON, NOW - 3600)], NOW)]).toEqual([]);
    expect([...takenElsewhere([ses(REASON, NOW - 3600), ses('', null)], NOW)]).toEqual([]);
  });
});

describe('agent status', () => {
  it('knows it while the deposit is open', () => {
    expect(endedElsewhere(last(), [row('open')], NOW * 1000)).toEqual({ node: 'NodeA', endedAt: new Date(NOW * 1000 - 60_000).toISOString() });
    expect(endedElsewhere(last({ endedAt: NOW * 1000 - 5 * 3600_000 }), [row('open')], NOW * 1000)).not.toBeNull();
    expect(endedElsewhere(last(), null, NOW * 1000)).not.toBeNull(); // the deposits were not read
  });
  it('control: closed, closing, too old, or another reason: the normal answer', () => {
    expect(endedElsewhere(last(), [], NOW * 1000)).toBeNull();
    expect(endedElsewhere(last(), [row('closing')], NOW * 1000)).toBeNull();
    expect(endedElsewhere(last(), [row('open', 'ChB')], NOW * 1000)).toBeNull();
    expect(endedElsewhere(last({ endedAt: NOW * 1000 - 25 * 3600_000 }), [row('open')], NOW * 1000)).toBeNull();
    expect(endedElsewhere(last({ closeReason: 'replaced' }), [row('open')], NOW * 1000)).toBeNull();
    expect(endedElsewhere(undefined, [], NOW * 1000)).toBeNull();
  });
  it('a plan has no deposit: said for 30 minutes', () => {
    expect(endedElsewhere(last({ channel: '' }), [], NOW * 1000)).not.toBeNull();
    expect(endedElsewhere(last({ channel: '', endedAt: NOW * 1000 - 31 * 60_000 }), [], NOW * 1000)).toBeNull();
  });
  it('says what happened to the money and what each command would do', () => {
    expect(ELSEWHERE_MESSAGE).toMatch(/same deposit or plan; nothing new was paid/);
    expect(ELSEWHERE_ALSO).toMatch(/agent up --yes connects here again and ends the other connection/);
    expect(connectedElsewhere(null)).toBe(false);
  });
});
