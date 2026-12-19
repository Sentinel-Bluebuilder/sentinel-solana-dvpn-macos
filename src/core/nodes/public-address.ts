// ─── Addresses a server may not list ───
// Anyone can put any address on the chain, and this app calls every listed one. An address of this computer or of the
// local network is not a server somebody can reach: calling it would only let a stranger make the app knock on the
// user's own devices. Names are checked where they are resolved, so a name that points home is refused too.
import dns from 'node:dns';
import net from 'node:net';

const local = new net.BlockList();
for (const [a, b] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) local.addSubnet(a, b, 'ipv4');
for (const [a, b] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10]] as const) local.addSubnet(a, b, 'ipv6');

/** An IPv4 address written as IPv6 (::ffff:7f00:1 or ::ffff:127.0.0.1), as IPv4; null when it is not one. */
function mappedIpv4(ip: string): string | null {
  const m = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(ip);
  if (!m) return null;
  if (m[1]) return m[1];
  const n = (parseInt(m[2], 16) << 16 | parseInt(m[3], 16)) >>> 0;
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

/** True for an IP literal of this computer or a private network (brackets allowed). A name is never local here. */
export function isLocalAddress(host: string): boolean {
  const ip = host.replace(/^\[|\]$/g, '');
  const v4 = mappedIpv4(ip) ?? ip;
  if (net.isIPv4(v4)) return local.check(v4, 'ipv4');
  return net.isIPv6(ip) && local.check(ip, 'ipv6');
}

export class LocalAddressError extends Error {
  code = 'listed-address-local';
  constructor(host: string) { super(`${host} is an address on this computer or a local network`); }
}

/** For `lookup` of net.connect / https.request: resolves a name, and fails when any answer is a local address. */
export const publicLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, options, (err, address, family) => {
    const all = Array.isArray(address) ? address.map((a) => a.address) : [address];
    if (!err && all.some((a) => isLocalAddress(a))) { callback(new LocalAddressError(hostname), '', 0); return; }
    callback(err, address, family);
  });
};
