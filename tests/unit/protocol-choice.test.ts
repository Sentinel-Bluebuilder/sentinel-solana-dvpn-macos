// ─── Choosing the protocol on a server that serves several (core/session/protocol-choice.ts) ───
import { describe, expect, it } from 'vitest';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import path from 'node:path';
import { canChooseProtocol, chooseProtocol, offeredProtocols, START_SERVICE_FEATURE } from '../../src/core/session/protocol-choice';
import { DaemonClient } from '../../src/core/daemon/client';
import { filterNodes } from '../../src/cli/agent-cmd';
import type { NodeView } from '../../src/shared/types';

const NEW = [START_SERVICE_FEATURE];
const listed = ['wireguard', 'v2ray', 'hysteria2'];
const PROTO = path.resolve(__dirname, '../../resources/daemon.proto');

describe('chooseProtocol', () => {
  it('sends the protocol asked for, not the main one', () => {
    expect(chooseProtocol({ asked: 'V2Ray', listed, main: 'wireguard', features: NEW })).toEqual({ service: 'v2ray', send: true });
  });

  it('no choice keeps the main protocol', () => {
    expect(chooseProtocol({ listed, main: 'wireguard', features: NEW })).toEqual({ service: 'wireguard', send: true });
    expect(chooseProtocol({ listed, main: 'wireguard' })).toEqual({ service: 'wireguard', send: false });
  });

  it('refuses one the server does not offer, and says nothing was paid', () => {
    const r = chooseProtocol({ asked: 'openvpn', listed, main: 'wireguard', features: NEW });
    expect(r).toMatchObject({ code: 'protocol-not-offered' });
    expect('error' in r && r.error).toMatch(/WireGuard, V2Ray, Hysteria2[\s\S]*Nothing was paid\.$/);
  });

  it('an older service promises only the main protocol', () => {
    expect(canChooseProtocol(undefined)).toBe(false);
    expect(chooseProtocol({ asked: 'v2ray', listed, main: 'wireguard' })).toMatchObject({ code: 'protocol-choice-unsupported' });
    expect(chooseProtocol({ asked: 'wireguard', listed, main: 'wireguard' })).toEqual({ service: 'wireguard', send: false });
  });

  it('a one-protocol server is taken at its own word over a stale list', () => {
    expect(offeredProtocols(['v2ray'], 'wireguard')).toEqual(['wireguard']);
    expect(offeredProtocols(listed, 'wireguard')).toEqual(listed);
  });
});

describe('the choice reaches the service', () => {
  it('StartSession carries it, and is empty without one', async () => {
    const def = protoLoader.loadSync(PROTO, { keepCase: false, longs: String, enums: String, defaults: true, oneofs: true });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v1 = (grpc.loadPackageDefinition(def) as any).sentinel.daemon.v1;
    const got: string[] = [];
    const server = new grpc.Server();
    server.addService(v1.ClientService.service, {
      StartSession: (c: { request: { service: string } }, cb: (e: null, r: object) => void) => { got.push(c.request.service); cb(null, { session: { id: 's', service: c.request.service } }); },
    });
    server.addService(v1.DaemonService.service, {
      GetVersion: (_c: unknown, cb: (e: null, r: object) => void) => cb(null, { version: { tag: 't', features: NEW } }),
    });
    const port = await new Promise<number>((res, rej) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? rej(e) : res(p))));
    const client = new DaemonClient(`127.0.0.1:${port}`, PROTO);
    try {
      expect((await client.getVersion()).features).toEqual(NEW);
      await client.startSession('node', { channel: 'c' }, 'per_gb', 'v2ray');
      await client.startSession('node', { channel: 'c' }, 'per_gb');
      expect(got).toEqual(['v2ray', '']);
    } finally {
      client.close();
      server.forceShutdown();
    }
  });
});

describe('agent up --protocol', () => {
  const node = (address: string, protocolNames: string[]): NodeView => ({ address, protocolNames, countryCode: 'DE', pricePerGb: '1', pricePerHour: '1', probe: { ok: true } }) as unknown as NodeView;
  const list = [node('multi', listed), node('single', ['v2ray'])];

  it('uses servers with several protocols once the service can choose; an older one prefers single ones', () => {
    const f = { basis: 'per_gb' as const, protocol: 'v2ray' };
    expect(filterNodes(list, f).map((n) => n.address)).toEqual(['single']);
    expect(filterNodes(list, { ...f, canChoose: true }).map((n) => n.address)).toEqual(['multi', 'single']);
  });
});
