// A listed address that points at this computer or the local network is never called (an on-chain listing is free text).
import http from 'node:http';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { httpsRequest } from '../../src/core/nodes/nodeapi';
import { tcpReachable } from '../../src/core/nodes/discovery';
import { isLocalAddress } from '../../src/core/nodes/public-address';

let server: http.Server;
let port = 0;
let calls = 0;
beforeAll(async () => {
  server = http.createServer();
  server.on('connection', () => { calls += 1; });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as net.AddressInfo).port;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

describe('listed addresses', () => {
  it.each(['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.1', '172.31.255.1', '169.254.169.254', '0.0.0.0', '::1', '[::1]', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '[::ffff:7f00:1]'])('%s is local', (a) => {
    expect(isLocalAddress(a)).toBe(true);
  });
  it.each(['8.8.8.8', '172.32.0.1', '192.169.0.1', '2a00:1450::1', '::ffff:8.8.8.8', 'example.com', 'localhost'])('%s is not a local IP literal', (a) => {
    expect(isLocalAddress(a)).toBe(false);
  });
  it('a local address and a name that resolves to one are refused before a connection is made', async () => {
    expect(await tcpReachable('127.0.0.1', port, 2000, true)).toBe(false);
    expect(await tcpReachable('localhost', port, 2000, true)).toBe(false);
    await expect(httpsRequest(`https://127.0.0.1:${port}/v1/metadata`, { timeoutMs: 2000, publicOnly: true })).rejects.toThrow(/local network/);
    await expect(httpsRequest(`https://localhost:${port}/v1/metadata`, { timeoutMs: 2000, publicOnly: true })).rejects.toThrow(/local network/);
    expect(calls).toBe(0);
    expect(await tcpReachable('127.0.0.1', port, 2000), 'control: without the rule it connects').toBe(true);
  });
});
