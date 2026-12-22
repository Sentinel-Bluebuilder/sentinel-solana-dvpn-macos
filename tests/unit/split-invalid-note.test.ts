// ─── Seen in the pictures of run 51185179582: a note with two full stops, and a red "Cancelled." for the person's own choice ───
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as copy from '../../src/shared/settings-copy';

let answer: unknown;
(globalThis as unknown as { window: unknown }).window = { api: { IPC: {}, EVENTS: {}, invoke: async () => answer } };
const STORE: string = '../../src/renderer/src/lib/store';
const { call, useApp } = await import(STORE);

describe('the note under the Split tunnelling choices', () => {
  const none = { mode: 'include', apps: [], routes: [] };
  it('nothing chosen: says what to do, in the words of the page', () => {
    expect(copy.splitInvalidText(none, 'Split include/exclude needs at least one app or route.')).toBe('Choose at least one app or address first.');
  });
  it('another reason keeps its own full stop and gets no second one', () => {
    const some = { mode: 'include', apps: ['x'], routes: [] };
    expect(copy.splitInvalidText(some, 'Split app must be a full path: x.')).toBe('Split app must be a full path: x.');
    expect(copy.splitInvalidText(some, 'split app has a fault')).toBe('App has a fault.');
    expect(copy.splitInvalidText(some, null)).toBeUndefined();
  });
});

describe('a file window the person closed', () => {
  const toast = vi.fn();
  beforeEach(() => { toast.mockClear(); useApp.setState({ toast }); });
  it('shows no error note, but the caller still learns that nothing was picked', async () => {
    answer = { ok: false, code: 'picker-closed', error: 'Cancelled.' };
    await expect(call('x')).rejects.toMatchObject({ code: 'picker-closed' });
    expect(toast).not.toHaveBeenCalled();
  });
  it('every other failure is shown, also a connect that was stopped (its text says what was paid)', async () => {
    answer = { ok: false, code: 'cancelled', error: 'Connecting stopped. Nothing was paid.' };
    await expect(call('x')).rejects.toMatchObject({ code: 'cancelled' });
    expect(toast).toHaveBeenCalledWith('error', 'Connecting stopped. Nothing was paid.');
  });
});
