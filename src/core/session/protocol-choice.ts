// ─── Which protocol a connect runs (one rule for the Connect sheet, the CLI and the check before paying) ───
// A server can serve several protocols. dvpnd takes the choice with the start (StartSessionRequest.service) and says
// so in its version (features). An older dvpnd ignores the field and always runs the server's main protocol, so
// there only the main one can be promised.
import { protocolLabel } from '../../shared/protocols';
import { tr } from '../../shared/i18n';

/** dvpnd's name for "StartSessionRequest.service is honoured" (sentinel-go-sdk daemon/v1 FeatureStartService). */
export const START_SERVICE_FEATURE = 'start-service';

export function canChooseProtocol(features: readonly string[] | null | undefined): boolean {
  return !!features?.includes(START_SERVICE_FEATURE);
}

/** What the server serves: its on-chain list, or for a one-protocol server the one it answered with. */
export function offeredProtocols(listed: readonly string[], main: string | null | undefined): string[] {
  const names = listed.map((p) => p.toLowerCase());
  return names.length < 2 && main ? [main.toLowerCase()] : names;
}

export type ProtocolChoice =
  | { service: string; send: boolean }
  | { error: string; code: 'protocol-not-offered' | 'protocol-choice-unsupported' };

/**
 * The protocol this connect will run, or why it cannot. Nothing is paid on an error.
 * `send`: put it in the start request. No choice = the server's main protocol, as before.
 */
export function chooseProtocol(q: { asked?: string; listed: readonly string[]; main: string | null | undefined; features?: readonly string[] | null }): ProtocolChoice {
  const main = (q.main ?? '').toLowerCase();
  const asked = q.asked?.toLowerCase() ?? '';
  const can = canChooseProtocol(q.features);
  if (!asked) return { service: main, send: can && main !== '' };
  const offered = offeredProtocols(q.listed, main);
  if (!offered.includes(asked)) {
    return { code: 'protocol-not-offered', error: tr('This server does not offer {protocol}. It offers: {offered}. Nothing was paid.', { protocol: protocolLabel(asked), offered: offered.map(protocolLabel).join(', ') || '—' }) };
  }
  if (!can && asked !== main) {
    return { code: 'protocol-choice-unsupported', error: tr('The VPN service on this computer is too old to use {protocol} on this server; it can only use {main}. Update the app. Nothing was paid.', { protocol: protocolLabel(asked), main: protocolLabel(main) }) };
  }
  return { service: asked, send: can };
}
