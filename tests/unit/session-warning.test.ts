import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SESSION_WARNING_COPY, sessionWarningCopy } from '../../src/core/session/state';

// Q0357 (FAN, DIR: same banner on all 4 apps): dvpnd keeps a session whose full-size traffic still
// fails after its clamp and sets Session.warning = 'large-packets'; the app shows a warning banner.
describe('session warning', () => {
  it('large-packets reads the shared copy', () => {
    expect(sessionWarningCopy('large-packets')).toBe(
      'This network drops large packets; some sites may not load. V2Ray or Xray usually works.',
    );
    expect(SESSION_WARNING_COPY()['large-packets']).toBe(sessionWarningCopy('large-packets'));
  });

  it('no warning shows nothing', () => {
    expect(sessionWarningCopy('')).toBeNull();
    expect(sessionWarningCopy(undefined)).toBeNull();
    expect(sessionWarningCopy(null)).toBeNull();
  });

  it('one this app does not know is still shown, with its code', () => {
    expect(sessionWarningCopy('something-new')).toBe('The VPN service reports a problem with this connection: something-new.');
    expect(sessionWarningCopy('constructor')).toContain('constructor');
  });

  it('a kill switch that is gone is said plainly', () => {
    expect(sessionWarningCopy('kill-switch-gone')).toMatch(/^The kill switch is NOT blocking traffic right now\./);
  });

  it('the bundled proto carries Session.warning = 13 (proto-loader drops unknown fields)', () => {
    const proto = fs.readFileSync(path.join(__dirname, '../../resources/daemon.proto'), 'utf8');
    const session = /message Session \{([\s\S]*?)\n\}/.exec(proto)?.[1] ?? '';
    expect(session).toMatch(/string warning = 13;/);
  });
});

describe('warnings of the next service build', () => {
  it('each has its own sentence, not the general one', () => {
    expect(sessionWarningCopy('route-outside')).toBe('Your network sends part of your traffic outside the VPN. Turn on the kill switch to stop this.');
    expect(sessionWarningCopy('names-silent')).toBe('You are connected, but this server is not answering website names right now, so sites may not load. Wait a moment or pick another server.');
    expect(sessionWarningCopy('route-outside-2')).toContain('route-outside-2'); // control: an unknown one
  });
  it('the route warning has a button to the kill switch page', () => {
    const home = fs.readFileSync(path.join(__dirname, '../../src/renderer/src/screens/Home.tsx'), 'utf8');
    expect(home).toMatch(/session\.warning === ROUTE_OUTSIDE \? <button[^>]*data-open-kill-switch onClick=\{\(\) => go\('killswitch'\)\}/);
  });
});

describe('the limit of the kill switch', () => {
  it('is said under On, on the page where it is switched on', () => {
    const page = fs.readFileSync(path.join(__dirname, '../../src/renderer/src/screens/KillSwitch.tsx'), 'utf8');
    const on = page.slice(page.indexOf("{ id: 'persist'"), page.indexOf('const LEVEL_ICON'));
    expect(on).toContain("limit: tr('Another program with administrator rights can open or remove this block.')");
    expect(page).toContain('data-ks-mode-limit');
    expect(page.slice(page.indexOf("{ id: 'off'"), page.indexOf("{ id: 'persist'"))).not.toContain('limit:'); // control: Off blocks nothing
  });
});
