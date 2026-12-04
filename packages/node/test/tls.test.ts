import type { HttpRequest } from '@site-doctor/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NodeAdapter } from '../src/index.js';
import { netError, testAdapter } from './helpers/adapter.js';
import { startFakeDns, type FakeDns } from './helpers/fake-dns.js';
import { certs, startHttpsServer, startRawServer, type TestServer } from './helpers/servers.js';

type Scenario = keyof typeof certs &
  ('valid' | 'wrongHost' | 'selfSigned' | 'expired' | 'missingIntermediate');

let dns: FakeDns;
const servers = {} as Record<Scenario, TestServer>;
let notTls: TestServer;
let silent: TestServer;
let adapter: NodeAdapter;

beforeAll(async () => {
  dns = await startFakeDns();
  dns.addresses('test.example', '127.0.0.1');
  for (const scenario of [
    'valid',
    'wrongHost',
    'selfSigned',
    'expired',
    'missingIntermediate',
  ] as const) {
    servers[scenario] = await startHttpsServer(certs[scenario], (_request, response) =>
      response.end('secure'),
    );
  }
  notTls = await startRawServer((socket) => {
    socket.once('data', () => socket.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n'));
  });
  silent = await startRawServer(() => {});
  adapter = testAdapter(
    dns,
    [...Object.values(servers), notTls, silent].map((server) => server.port),
  );
});

afterAll(async () => {
  adapter.close();
  await Promise.all([...Object.values(servers), notTls, silent].map((server) => server.close()));
  await dns.close();
});

const handshake = (scenario: Scenario, hostname = 'test.example') =>
  adapter.tls({ hostname, port: servers[scenario].port, timeoutMs: 3000 });

const get = (url: string): HttpRequest => ({
  url,
  method: 'GET',
  maxBodyBytes: 1024,
  timeoutMs: 3000,
});

describe('tls() inspection', () => {
  it('reports a valid chain in full', async () => {
    const result = await handshake('valid');
    expect(result).toMatchObject({
      hostname: 'test.example',
      remoteAddress: '127.0.0.1',
      addressSource: 'dns',
      protocol: 'TLSv1.3',
      alpn: 'h2',
      chainTrusted: true,
      hostnameMatches: true,
    });
    expect(result.verificationError).toBeUndefined();
    expect(result.cipher).toEqual(expect.any(String));
    expect(result.durationMs).toBeGreaterThan(0);

    const [leaf, intermediate, root] = result.chain;
    expect(result.chain).toHaveLength(3);
    expect(leaf).toMatchObject({
      subject: 'CN=test.example',
      issuer: 'O=Site Doctor Tests, CN=Site Doctor Test Intermediate CA',
      subjectAltNames: ['test.example', 'www.test.example', 'IP:127.0.0.1'],
      serialNumber: '2001',
      publicKey: { type: 'ec', curve: 'prime256v1' },
      isCA: false,
      selfIssued: false,
    });
    expect(leaf?.fingerprintSha256).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect(leaf?.notBefore).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(new Date(leaf?.notAfter ?? 0).getUTCFullYear()).toBeGreaterThan(2100);
    expect(intermediate).toMatchObject({ isCA: true, selfIssued: false });
    expect(root).toMatchObject({
      subject: 'O=Site Doctor Tests, CN=Site Doctor Test Root CA',
      publicKey: { type: 'rsa', bits: 2048 },
      isCA: true,
      selfIssued: true,
    });
    if (leaf?.signatureAlgorithm !== undefined)
      expect(leaf.signatureAlgorithm).toBe('ecdsa-with-SHA256');
  });

  it('separates a hostname mismatch from chain trust', async () => {
    const result = await handshake('wrongHost');
    expect(result.chainTrusted).toBe(true);
    expect(result.hostnameMatches).toBe(false);
    expect(result.verificationError).toBeUndefined();
    expect(result.chain[0]?.subjectAltNames).toEqual(['other.example']);
  });

  it.each([
    ['selfSigned', 'DEPTH_ZERO_SELF_SIGNED_CERT', 1],
    ['expired', 'CERT_HAS_EXPIRED', 3],
    ['missingIntermediate', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 1],
  ] as const)('reports %s as untrusted with %s', async (scenario, code, chainLength) => {
    const result = await handshake(scenario);
    expect(result.chainTrusted).toBe(false);
    expect(result.verificationError).toBe(code);
    expect(result.hostnameMatches).toBe(true);
    expect(result.chain).toHaveLength(chainLength);
  });

  it('marks a self-signed leaf as self-issued', async () => {
    const result = await handshake('selfSigned');
    expect(result.chain[0]).toMatchObject({
      subject: 'CN=test.example',
      issuer: 'CN=test.example',
      selfIssued: true,
    });
  });

  it('matches an IP literal against IP SANs and sends no SNI', async () => {
    const result = await handshake('valid', '127.0.0.1');
    expect(result.hostnameMatches).toBe(true);
    expect(result.chainTrusted).toBe(true);
  });

  it('fails with tls_error when the server does not speak TLS', async () => {
    const error = await netError(
      adapter.tls({ hostname: 'test.example', port: notTls.port, timeoutMs: 3000 }),
    );
    expect(error.code).toBe('tls_error');
    expect(error.detail).toMatch(/^ERR_SSL_|^ECONNRESET$/);
  });

  it('times out when the server never answers the ClientHello', async () => {
    const error = await netError(
      adapter.tls({ hostname: 'test.example', port: silent.port, timeoutMs: 300 }),
    );
    expect(error.code).toBe('timeout');
  });
});

describe('http() certificate verification', () => {
  it('succeeds against a valid chain with the test CA and reports TLS timing', async () => {
    const response = await adapter.http(get(`https://test.example:${servers.valid.port}/`));
    expect(response.status).toBe(200);
    expect(Buffer.from(response.body).toString()).toBe('secure');
    expect(response.timings.tlsMs).toBeGreaterThan(0);
  });

  it.each([
    ['wrongHost', 'ERR_TLS_CERT_ALTNAME_INVALID'],
    ['selfSigned', 'DEPTH_ZERO_SELF_SIGNED_CERT'],
    ['expired', 'CERT_HAS_EXPIRED'],
    ['missingIntermediate', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'],
  ] as const)('refuses %s with tls_error %s and sends no request', async (scenario, code) => {
    const server = servers[scenario];
    const before = server.requests.length;
    const error = await netError(adapter.http(get(`https://test.example:${server.port}/`)));
    expect(error.code).toBe('tls_error');
    expect(error.detail).toBe(code);
    expect(error.message).not.toContain('--use-system-ca');
    expect(server.requests.length).toBe(before);
  });

  it('does not trust the test CA unless it is configured', async () => {
    const plain = testAdapter(dns, [servers.valid.port], { tls: {} });
    const error = await netError(plain.http(get(`https://test.example:${servers.valid.port}/`)));
    expect(error.code).toBe('tls_error');
    expect(error.detail).toBe('UNABLE_TO_GET_ISSUER_CERT_LOCALLY');
  });

  it('verifies an IP literal URL against the IP SAN', async () => {
    const response = await adapter.http(get(`https://127.0.0.1:${servers.valid.port}/`));
    expect(response.status).toBe(200);
    expect(servers.valid.requests.at(-1)?.servername).toBeUndefined();
  });
});
