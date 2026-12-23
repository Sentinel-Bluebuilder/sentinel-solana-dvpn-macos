// ─── Protocol logos (official files, bundled; sources + policies in docs/ASSETS.md) ───
// Every protocol shows its official mark. WireGuard and OpenVPN are registered trademarks; the owner
// chose to show them (2026-10-22: "we can use it its no problem all the vpn apps use it"), see docs/ASSETS.md.
import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import wireguard from '../assets/protocols/wireguard.png';
import openvpnDark from '../assets/protocols/openvpn-on-dark.svg';
import openvpnLight from '../assets/protocols/openvpn-on-light.svg';
import xrayDark from '../assets/protocols/xray-on-dark.svg';
import xrayLight from '../assets/protocols/xray-on-light.svg';
import hy2Dark from '../assets/protocols/hysteria2-on-dark.svg';
import hy2Light from '../assets/protocols/hysteria2-on-light.svg';
import v2ray from '../assets/protocols/v2ray.png';
import awgDark from '../assets/protocols/amneziawg-on-dark.svg';
import awgLight from '../assets/protocols/amneziawg-on-light.svg';
import { PROTOCOLS, protocolLabel, type ProtocolId } from '../../../shared/protocols';

/** File per theme; one file when the mark reads on both. null = name badge only. */
export const PROTOCOL_LOGOS: Record<ProtocolId, { dark: string; light: string } | null> = {
  wireguard: { dark: wireguard, light: wireguard },
  amneziawg: { dark: awgDark, light: awgLight },
  openvpn: { dark: openvpnDark, light: openvpnLight },
  v2ray: { dark: v2ray, light: v2ray },
  xray: { dark: xrayDark, light: xrayLight },
  hysteria2: { dark: hy2Dark, light: hy2Light },
};

/** Badge text for a protocol shown without a logo (null in PROTOCOL_LOGOS). None today; unknown
    protocols fall back to their first two letters. */
export const PROTOCOL_BADGES: Partial<Record<ProtocolId, string>> = {};

/** The protocol's mark at `size` px (square box, logo fitted inside), or a short name badge. */
export function ProtocolMark({ protocol, size = 24, className = '', title = true }: { protocol: string; size?: number; className?: string; title?: boolean }) {
  const id = protocol.toLowerCase() as ProtocolId;
  const name = protocolLabel(id);
  const logo = PROTOCOLS.includes(id) ? PROTOCOL_LOGOS[id] : null;
  const box = { width: size, height: size };
  if (!logo) {
    const text = PROTOCOL_BADGES[id] ?? name.slice(0, 2);
    // A name tile the same height as a logo: body face, semibold, 11-12 px, short padding, so the
    // letters stay crisp at list size (the display face and a 1 px outline both smudged at 9-10 px).
    const style = { height: size, minWidth: size, padding: '0 5px', fontSize: Math.max(11, Math.round(size * 0.5)) };
    return (
      <span className={`inline-flex shrink-0 items-center justify-center rounded-[5px] bg-fg/10 font-sans font-semibold leading-none tracking-[0.02em] text-fg ${className}`}
        style={style} role="img" aria-label={name} title={title ? name : undefined} data-protocol-mark={id}>
        {text}
      </span>
    );
  }
  const img = (src: string, cls: string) => <img src={src} alt="" className={`${cls} object-contain`} style={box} draggable={false} />;
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${className}`} style={box} role="img" aria-label={name} title={title ? name : undefined} data-protocol-mark={id}>
      {logo.dark === logo.light ? img(logo.dark, '') : <>{img(logo.dark, 'logo-on-dark')}{img(logo.light, 'logo-on-light')}</>}
    </span>
  );
}

/** A server's protocols: one shows its mark and name; several show their marks in one row, name on hover
    (same rule as Node Manager). `compact` forces marks only (true) or marks with names (false). */
export function ProtocolList({ names, compact = names.length > 1, size = 20 }: { names: string[]; compact?: boolean; size?: number }) {
  if (!names.length) return <span>—</span>;
  return (
    <span className={`inline-flex flex-wrap items-center gap-y-1 align-middle ${compact ? 'gap-x-1.5' : 'gap-x-2'}`} data-protocol-list={names.length}>
      {names.map((n) => (compact ? <NameTip key={n} text={protocolLabel(n)}><ProtocolMark protocol={n} size={size} title={false} /></NameTip> : <ProtocolTag key={n} protocol={n} size={size} />))}
    </span>
  );
}

/** The name of a logo, at once on hover. Drawn over the whole window so no list or card cuts it off. */
function NameTip({ text, children }: { text: string; children: ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <span
      className="inline-flex" data-name-tip={text}
      onMouseEnter={(e) => { const b = e.currentTarget.getBoundingClientRect(); setAt({ x: b.left + b.width / 2, y: b.top - 6 }); }}
      onMouseLeave={() => setAt(null)}
      onWheel={() => setAt(null)}
    >
      {children}
      {at && createPortal(
        <span
          role="tooltip" data-tooltip aria-hidden
          className="pointer-events-none fixed z-[1000] -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg border border-line-strong bg-bg-raised px-2 py-1 text-meta leading-snug text-fg shadow-card"
          style={{ left: at.x, top: at.y }}
        >{text}</span>,
        document.body,
      )}
    </span>
  );
}

/** Mark + display name, for rows and chips. */
export function ProtocolTag({ protocol, size = 20 }: { protocol: string; size?: number }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <ProtocolMark protocol={protocol} size={size} />
      <span>{protocolLabel(protocol)}</span>
    </span>
  );
}
