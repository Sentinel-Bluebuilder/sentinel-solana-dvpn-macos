// ─── The words around the command list, in the language of the app ───
// src/cli/catalogue.ts stays without imports and in English: it is also the text of the command line and of docs/CLI.md.
import type { CliGroup } from '../cli/catalogue';
import { tr } from './i18n';

/** Heading of a group of commands on the command page. */
export const groupLabel = (g: CliGroup): string => ({
  overview: tr('Overview'), wallet: tr('Wallet'), device: tr('Device + spending permission'), service: tr('VPN service (dvpnd)'), servers: tr('Servers'),
  connect: tr('Connect + sessions'), plans: tr('Plans + subscriptions'), money: tr('Deposits, refunds, history'), testing: tr('Node testing'),
  quality: tr('Diagnostics'), settings: tr('Settings + RPC'),
})[g];

/** Why a command does not run in the app's own terminal. A reason that is not listed here is shown as it is. */
export const blockedWhy = (text: string): string => ({
  'The recovery phrase is shown only on the Wallet / setup screen.': tr('The recovery phrase is shown only on the Wallet / setup screen.'),
  'Secrets are typed only on the Wallet / setup screen.': tr('Secrets are typed only on the Wallet / setup screen.'),
  'The Connect screen shows live usage.': tr('The Connect screen shows live usage.'),
} as Record<string, string>)[text] ?? text;
