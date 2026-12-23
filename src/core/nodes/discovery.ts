// ─── Node discovery + probe (F6) ───
// Ported from sentinel-node-tester-solana lib/discovery.js. Discovery is on-chain
// only. "Listed" outlives a dead daemon by up to the listing TTL, so a listing is
// split into `listed` (status) and `listingFresh` (TTL not lapsed); the probe then
// asks the node itself — signed /v1/metadata, signer = on-chain owner, claims
// match the account, TLS pin recorded for the session.
import net from 'node:net';
import { allNodes, nodeByPda, signerAuthorized } from '../chain/accounts';
import { fetchConfig } from '../chain/program';
import { PERM_SIGN_NODE_METADATA, PROGRAM_ID, STATUS_LISTED } from '../chain/idl';
import { httpsRequest, parseUri, signedPayload, verifySignedMetadata } from './nodeapi';
import { isLocalAddress, publicLookup } from './public-address';
import { countryNameEn, continentOf, countryNameToCode } from './country';

export interface NodeRecord {
  address: string;
  owner: string;
  listed: boolean;
  listedAt: number;
  expiresAt: number;
  listingFresh: boolean;
  uri: string;
  countryCode: string;
  country: string;
  continent: string;
  protocols: number;
  protocolNames: string[];
  pricePerGb: string;
  pricePerHour: string;
}

export function enrich(n: Record<string, unknown>, ttlSeconds: number, now: number): NodeRecord {
  const listedAt = Number(n.listedAt ?? 0);
  const expiresAt = listedAt ? listedAt + ttlSeconds : 0;
  const listed = Number(n.status) === STATUS_LISTED;
  const code = countryNameToCode(String(n.country ?? '')); // chain stores a code; tolerate names (F6.8)
  return {
    address: String(n.address),
    owner: String(n.owner),
    listed,
    listedAt,
    expiresAt,
    listingFresh: listed && expiresAt > now,
    uri: String(n.uri ?? ''),
    countryCode: code,
    country: countryNameEn(code),
    continent: continentOf(code),
    protocols: Number(n.protocols ?? 0),
    protocolNames: (n.protocolNames as string[]) ?? [],
    pricePerGb: String(n.channelPricePerGb ?? '0'),
    pricePerHour: String(n.channelPricePerHour ?? '0'),
  };
}

/** Every node account, enriched; newest listing first. */
export async function discoverNodes(): Promise<NodeRecord[]> {
  const [nodes, cfg] = await Promise.all([allNodes(), fetchConfig()]);
  const now = Math.floor(Date.now() / 1000);
  return nodes.map((n) => enrich(n, cfg.nodeListingTtlSeconds, now)).sort((a, b) => b.listedAt - a.listedAt);
}

export async function discoverNode(address: string): Promise<NodeRecord | null> {
  const [n, cfg] = await Promise.all([nodeByPda(address), fetchConfig()]);
  return n ? enrich(n, cfg.nodeListingTtlSeconds, Math.floor(Date.now() / 1000)) : null;
}

/** `publicOnly`: an address from the chain; one of this computer or the local network is never called. */
export function tcpReachable(host: string, port: number, timeoutMs = 6000, publicOnly = false): Promise<boolean> {
  if (publicOnly && isLocalAddress(host)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const sock = net.connect({ host: host.replace(/^\[|\]$/g, ''), port, ...(publicOnly ? { lookup: publicLookup } : {}) });
    const done = (ok: boolean): void => { sock.destroy(); resolve(ok); };
    sock.setTimeout(timeoutMs, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}

export interface ProbeResult {
  ok: boolean;
  reachable: boolean;
  latencyMs: number | null;
  signatureValid: boolean | null;
  claimsMatch: boolean | null;
  signerIsOwner: boolean | null;
  /** The owner, or an operator holding a live PermSignNodeMetadata grant; null = not checked. */
  signerAuthorized: boolean | null;
  metadataExpired: boolean | null;
  tlsPinMatch: boolean | null;
  peers: number | null;
  maxPeers: number | null;
  downloadMbps: number | null;
  uploadMbps: number | null;
  city: string | null;
  serviceType: string | null;
  version: string | null;
  error: string | null;
  probedAt: number;
  /** Seconds the server's clock is ahead (+) or behind (-) this computer's; null or missing = it did not say. */
  clockSkewS?: number | null;
}

/** DVPN_NODE_API_OVERRIDES=<node>=https://host:port,… — lab nodes whose on-chain URI is not routable from here (test rig only). */
export function nodeApiOverride(address: string, raw = process.env.DVPN_NODE_API_OVERRIDES ?? ''): string | null {
  for (const part of raw.split(',')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === address) return part.slice(eq + 1).trim();
  }
  return null;
}

/**
 * REALITY carries no traffic on this protocol (doc 18 §6, weakness 1), and one REALITY
 * inbound was enough to break the client, so any REALITY inbound hides the node (F6.6).
 * V2Ray/Xray metadata: service.payload.inbounds[].security = "tls" | "reality" | "none".
 */
export function hasRealityTransport(service: unknown): boolean {
  const s = service as { type?: unknown; payload?: { inbounds?: Array<{ security?: unknown }> } } | null | undefined;
  if (!s) return false;
  if (typeof s.type === 'string' && /reality/i.test(s.type)) return true;
  return (s.payload?.inbounds ?? []).some((i) => typeof i?.security === 'string' && /reality/i.test(i.security));
}

/** Ask the node what it is. Never throws. `ok` = safe to pay this node. */
export async function probeNode(node: Pick<NodeRecord, 'address' | 'owner' | 'uri'>, { timeoutMs = 6000 } = {}): Promise<ProbeResult> {
  const out: ProbeResult = {
    ok: false, reachable: false, latencyMs: null, signatureValid: null, claimsMatch: null, signerIsOwner: null, signerAuthorized: null,
    metadataExpired: null, tlsPinMatch: null, peers: null, maxPeers: null, downloadMbps: null, uploadMbps: null,
    city: null, serviceType: null, version: null, error: null, probedAt: Date.now(),
  };
  const override = nodeApiOverride(node.address);
  const publicOnly = !override;
  const target = parseUri(override ?? node.uri);
  if (!target) { out.error = "This server's listed address is not a valid URL"; return out; }
  if (!(await tcpReachable(target.host, target.port, Math.min(timeoutMs, 6000), publicOnly))) { out.error = 'Server is not reachable'; return out; }
  let res: Awaited<ReturnType<typeof httpsRequest>>;
  try {
    // A server answers only a few questions a second from one address (the app and the command line together can ask more)
    // and says 429 "wait" to the rest. That server is alive: wait as it asks, 3 s at most, and ask again, twice at most.
    for (let again = 0; ; again++) {
      res = await httpsRequest(`${target.origin}/v1/metadata`, { timeoutMs, captureCert: true, publicOnly });
      if (res.status !== 429 || again === 2) break;
      const waitS = Math.min(Math.max(res.retryAfterS ?? 1, 1), 3);
      await new Promise((done) => setTimeout(done, waitS * 1000));
    }
  } catch (err) {
    out.error = `Server did not answer: ${(err as Error).message}`;
    return out;
  }
  out.latencyMs = res.latencyMs;
  const serverTime = res.date ? Date.parse(res.date) : NaN;
  out.clockSkewS = Number.isNaN(serverTime) ? null : Math.round((serverTime - (Date.now() - res.latencyMs / 2)) / 1000);
  if (res.status !== 200 || !res.json) { out.error = `Server answered HTTP ${res.status}`; return out; }
  out.reachable = true;
  // C31-1: the claims come from the signed text, never from JSON.parse's (last) payload member.
  const m = (signedPayload(res.text) ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  out.signatureValid = verifySignedMetadata(res.text, res.json);
  out.signerIsOwner = res.json.signer === node.owner;
  // cf4c372 VerifyMetadata: the payload names its signer as `operator` (the owner too, when it signs).
  out.claimsMatch = m.node === node.address && m.owner === node.owner && m.program_id === PROGRAM_ID.toBase58() && typeof res.json.signer === 'string' && m.operator === res.json.signer;
  out.metadataExpired = Number(m.expires_at ?? 0) > 0 && Math.floor(Date.now() / 1000) >= Number(m.expires_at);
  const pin = m.api?.tls_sha256 ? String(m.api.tls_sha256).toLowerCase() : null;
  out.tlsPinMatch = pin && res.certSha256 ? pin === res.certSha256.toLowerCase() : null;
  out.peers = m.peers ? Number(m.peers.current) : null;
  out.maxPeers = m.peers ? Number(m.peers.max) : null;
  if (m.bandwidth) {
    // bytes/s: cf4c372 names them *_bytes_per_second, dfe36c7 download/upload.
    out.downloadMbps = Math.round((Number(m.bandwidth.download_bytes_per_second ?? m.bandwidth.download ?? 0) * 8 / 1e6) * 100) / 100;
    out.uploadMbps = Math.round((Number(m.bandwidth.upload_bytes_per_second ?? m.bandwidth.upload ?? 0) * 8 / 1e6) * 100) / 100;
  }
  out.city = m.location?.city ?? null;
  out.serviceType = m.service?.type ? String(m.service.type) : null;
  out.version = m.sdk_version ?? null;
  let authError: string | null = null;
  if (out.signatureValid && typeof res.json.signer === 'string') {
    try {
      out.signerAuthorized = await signerAuthorized(node.owner, res.json.signer, PERM_SIGN_NODE_METADATA, node.address);
    } catch (err) {
      authError = `Could not check that the server's operator may sign for it: ${(err as Error).message}`;
    }
  }
  if (!out.signatureValid) out.error = "The server's signed details have a bad signature";
  else if (authError) out.error = authError;
  else if (!out.signerAuthorized) out.error = "The server's details are signed by neither its owner nor an operator it allowed";
  else if (!out.claimsMatch) out.error = "The server's signed details do not match its listing";
  else if (out.metadataExpired) out.error = "The server's signed details have expired";
  else if (out.tlsPinMatch === false) out.error = "The server's security certificate does not match its listing";
  else if (out.maxPeers !== null && out.peers !== null && out.maxPeers > 0 && out.peers >= out.maxPeers) out.error = 'Server is full';
  else if (hasRealityTransport(m.service)) out.error = 'Transport not supported (REALITY)';
  out.ok = out.error === null;
  return out;
}

/** Probe many nodes with bounded concurrency; `onResult` fires per node (progress "Probed X/Y"). */
export async function probeAll(nodes: NodeRecord[], onResult: (address: string, r: ProbeResult) => void, { concurrency = 30, timeoutMs = 6000 } = {}): Promise<void> {
  let i = 0;
  const worker = async (): Promise<void> => {
    while (i < nodes.length) {
      const n = nodes[i++];
      onResult(n.address, await probeNode(n, { timeoutMs }));
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, nodes.length) }, worker));
}
