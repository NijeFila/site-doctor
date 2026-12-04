import net from 'node:net';
import {
  DEFAULT_LIMITS,
  PRIVATE_ADDRESS_DETAIL,
  ScanContext,
  followRedirects,
  parseTarget,
  type HttpRequest,
  type ResolvedScanOptions,
} from '@site-doctor/core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNodeAdapter, type NodeAdapter } from '../src/index.js';
import { netError, testAdapter } from './helpers/adapter.js';
import { record, startFakeDns, type FakeDns } from './helpers/fake-dns.js';
import {
  canBind,
  certs,
  startHttpServer,
  startHttpsServer,
  type TestServer,
} from './helpers/servers.js';

const ipv6 = await canBind('::1');
const loopback2 = await canBind('127.0.0.2');

let dns: FakeDns;
let site: TestServer;
let adapter: NodeAdapter;
const spyOnConnect = () => vi.spyOn(net, 'connect');
let connectSpy: ReturnType<typeof spyOnConnect>;

const get = (url: string): HttpRequest => ({
  url,
  method: 'GET',
  maxBodyBytes: 4096,
  timeoutMs: 3000,
});

/** Hosts passed to net.connect: every TCP connection the adapter opened during the test. */
function connectedHosts(): unknown[] {
  return connectSpy.mock.calls.map((args) => {
    const [options] = args as unknown[];
    return typeof options === 'object' && options !== null && 'host' in options
      ? options.host
      : options;
  });
}

beforeAll(async () => {
  dns = await startFakeDns();
  site = await startHttpServer((request, response) => {
    if (request.url === '/meta') {
      response.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
      response.end();
      return;
    }
    if (request.url === '/internal') {
      response.writeHead(302, {
        location: `http://internal.site-doctor-test.com:${site.port}/secret`,
      });
      response.end();
      return;
    }
    response.end('ok');
  });
  adapter = testAdapter(dns, [site.port]);
});

afterAll(async () => {
  adapter.close();
  await site.close();
  await dns.close();
});

beforeEach(() => {
  connectSpy = spyOnConnect();
});
afterEach(() => {
  connectSpy.mockRestore();
});

describe('names that resolve to non-public addresses', () => {
  const blocked = [
    '10.0.0.1',
    '127.0.0.2',
    '169.254.169.254',
    '100.100.100.200',
    '192.0.0.192',
    '0.0.0.0',
    '::1',
    '::ffff:7f00:2',
    'fe80::1',
    'fc00::1',
    '64:ff9b::a00:1',
    '2002:7f00:1::1',
  ];

  it.each(blocked)('blocks a name resolving to %s without connecting', async (address) => {
    const name = `to-${address.replace(/[^0-9a-f]/g, '-')}.example`;
    dns.addresses(name, address);
    const error = await netError(adapter.http(get(`http://${name}:${site.port}/`)));
    expect(error.code).toBe('blocked');
    expect(error.detail).toBe(PRIVATE_ADDRESS_DETAIL);
    expect(error.message).toContain(name);
    expect(connectSpy).not.toHaveBeenCalled();
  });

  it('judges ::ffff:127.0.0.1 as the IPv4 address it carries', async () => {
    dns.addresses('mapped.example', '::ffff:127.0.0.1');
    const strict = createNodeAdapter({
      resolvers: [dns.resolver],
      urlPolicy: { allowedPorts: [site.port] },
    });
    const error = await netError(strict.http(get(`http://mapped.example:${site.port}/`)));
    expect(error.code).toBe('blocked');
    expect(error.message).toContain('127.0.0.1');
    expect(connectSpy).not.toHaveBeenCalled();

    // With 127.0.0.1 excepted it is the same address, reached over IPv4.
    const response = await adapter.http(get(`http://mapped.example:${site.port}/`));
    expect(response.remoteAddress).toBe('127.0.0.1');
  });

  it.skipIf(!loopback2)('never contacts a server listening on 127.0.0.2', async () => {
    const hidden = await startHttpServer(
      (_request, response) => response.end('secret'),
      '127.0.0.2',
    );
    try {
      const local = testAdapter(dns, [hidden.port]);
      dns.addresses('hidden.example', '127.0.0.2');
      const error = await netError(local.http(get(`http://hidden.example:${hidden.port}/`)));
      expect(error.code).toBe('blocked');
      expect(hidden.connections).toBe(0);
    } finally {
      await hidden.close();
    }
  });

  it('blocks a mix of an allowed and a private address (rebinding signal)', async () => {
    dns.addresses('mixed.example', '127.0.0.1', '10.0.0.1');
    dns.addresses('mixed6.example', '127.0.0.1', 'fd00::1');
    const before = site.connections;
    for (const name of ['mixed.example', 'mixed6.example']) {
      const error = await netError(adapter.http(get(`http://${name}:${site.port}/`)));
      expect(error.code).toBe('blocked');
      expect(error.detail).toBe(PRIVATE_ADDRESS_DETAIL);
    }
    expect(site.connections).toBe(before);
    expect(connectSpy).not.toHaveBeenCalled();
  });

  it('checks addresses reached through a CNAME', async () => {
    dns.on('alias.example', 'A', {
      answers: [
        record('alias.example', 'CNAME', 'target.internal.example'),
        record('target.internal.example', 'A', '10.1.2.3'),
      ],
    });
    dns.on('alias.example', 'AAAA', {});
    const error = await netError(adapter.http(get(`http://alias.example:${site.port}/`)));
    expect(error.code).toBe('blocked');
    expect(error.message).toContain('10.1.2.3');
  });
});

describe('URL validation before resolution', () => {
  const strict = (): NodeAdapter => createNodeAdapter({ resolvers: [dns.resolver] });

  it.each([
    ['http://169.254.169.254/', '169.254.169.254'],
    ['http://[::1]/', '::1'],
    ['http://2130706433/', '127.0.0.1'],
    ['http://0x7f000002/', '127.0.0.2'],
    ['http://127.1/', '127.0.0.1'],
    ['http://[::ffff:169.254.169.254]/', '169.254.169.254'],
  ])('blocks the IP literal %s (normalised to %s)', async (url, address) => {
    const before = dns.queries.length;
    const error = await netError(strict().http(get(url)));
    expect(error.code).toBe('blocked');
    expect(error.detail).toBe(PRIVATE_ADDRESS_DETAIL);
    expect(error.message).toContain(address);
    expect(connectSpy).not.toHaveBeenCalled();
    expect(dns.queries.length).toBe(before);
  });

  it('connects to the address it checked, however it was spelled', async () => {
    const response = await adapter.http(get(`http://2130706433:${site.port}/`));
    expect(response.remoteAddress).toBe('127.0.0.1');
    expect(site.requests.at(-1)?.headers.host).toBe(`127.0.0.1:${site.port}`);
  });

  it.each([
    ['http://localhost/', 'hostname'],
    ['http://localhost./', 'hostname'],
    ['http://app.localhost/', 'hostname'],
    ['http://intranet/', 'hostname'],
    ['http://intranet./', 'hostname'],
    ['http://user:secret@example.com/', 'credentials'],
    ['http://user@example.com/', 'credentials'],
    ['ftp://example.com/', 'scheme'],
    ['file:///etc/passwd', 'scheme'],
    ['gopher://example.com:70/_GET', 'scheme'],
    ['http://example.com:8080/', 'port'],
    ['https://example.com:22/', 'port'],
  ])('blocks %s (%s) without resolving or connecting', async (url, detail) => {
    const before = dns.queries.length;
    const error = await netError(strict().http(get(url)));
    expect(error.code).toBe('blocked');
    expect(error.detail).toBe(detail);
    expect(dns.queries.length).toBe(before);
    expect(connectSpy).not.toHaveBeenCalled();
  });

  it('rejects a URL that does not parse', async () => {
    const error = await netError(strict().http(get('not a url')));
    expect(error.code).toBe('invalid_url');
  });

  it('applies the same policy to TLS handshakes', async () => {
    dns.addresses('tls-private.example', '10.0.0.1');
    expect(
      (
        await netError(
          strict().tls({ hostname: 'tls-private.example', port: 443, timeoutMs: 1000 }),
        )
      ).code,
    ).toBe('blocked');
    expect(
      (await netError(strict().tls({ hostname: '169.254.169.254', port: 443, timeoutMs: 1000 })))
        .code,
    ).toBe('blocked');
    expect(
      (await netError(strict().tls({ hostname: 'example.com', port: 8443, timeoutMs: 1000 })))
        .detail,
    ).toBe('port');
    expect(
      (await netError(strict().tls({ hostname: 'a@example.com', port: 443, timeoutMs: 1000 })))
        .code,
    ).toBe('invalid_url');
    expect(connectSpy).not.toHaveBeenCalled();
  });
});

describe('DNS rebinding', () => {
  it('resolves once per request, connects to the pinned address and rechecks the next request', async () => {
    dns.on('rebind.example', 'A', (_query, count) => ({
      answers: [record('rebind.example', 'A', count === 1 ? '127.0.0.1' : '127.0.0.2')],
    }));
    dns.on('rebind.example', 'AAAA', {});
    const before = site.connections;

    const first = await adapter.http(get(`http://rebind.example:${site.port}/`));
    expect(first.status).toBe(200);
    expect(first.remoteAddress).toBe('127.0.0.1');
    expect(first.addressSource).toBe('dns');
    expect(dns.count('rebind.example', 'A')).toBe(1);
    expect(site.requests.at(-1)?.headers.host).toBe(`rebind.example:${site.port}`);
    expect(connectedHosts()).toEqual(['127.0.0.1']);

    const error = await netError(adapter.http(get(`http://rebind.example:${site.port}/`)));
    expect(error.code).toBe('blocked');
    expect(error.message).toContain('127.0.0.2');
    expect(dns.count('rebind.example', 'A')).toBe(2);
    expect(site.connections).toBe(before + 1);
    expect(connectedHosts()).toEqual(['127.0.0.1']);
  });

  it('sends the hostname as Host and SNI while the TCP peer is the pinned address', async () => {
    const secure = await startHttpsServer(certs.valid, (_request, response) => response.end('ok'));
    try {
      dns.on('test.example', 'A', (_query, count) => ({
        answers: [record('test.example', 'A', count === 1 ? '127.0.0.1' : '10.0.0.1')],
      }));
      dns.on('test.example', 'AAAA', {});
      const local = testAdapter(dns, [secure.port]);
      const response = await local.http(get(`https://test.example:${secure.port}/path?q=1`));
      expect(response.status).toBe(200);
      expect(response.remoteAddress).toBe('127.0.0.1');
      const seen = secure.requests.at(-1);
      expect(seen?.headers.host).toBe(`test.example:${secure.port}`);
      expect(seen?.servername).toBe('test.example');
      expect(seen?.localAddress).toBe('127.0.0.1');
      expect(seen?.url).toBe('/path?q=1');

      const error = await netError(local.http(get(`https://test.example:${secure.port}/`)));
      expect(error.code).toBe('blocked');
      expect(secure.connections).toBe(1);
    } finally {
      await secure.close();
    }
  });
});

describe('redirects followed through the engine', () => {
  const options: ResolvedScanOptions = {
    profile: 'site',
    locale: 'en',
    dkimSelectors: [],
    extraUrls: [],
    expectations: {},
    publicResolvers: [],
    limits: DEFAULT_LIMITS,
  };

  function scanContext(): ScanContext {
    return new ScanContext(
      parseTarget('site-doctor-test.com', 'site'),
      adapter,
      options,
      new AbortController().signal,
    );
  }

  beforeAll(() => {
    dns.addresses('site-doctor-test.com', '127.0.0.1');
    dns.addresses('internal.site-doctor-test.com', '10.0.0.5');
  });

  it('stops at a redirect to the metadata address', async () => {
    const chain = await followRedirects(
      scanContext(),
      `http://site-doctor-test.com:${site.port}/meta`,
      {
        maxBodyBytes: 1024,
      },
    );
    expect(chain.outcome).toBe('error');
    expect(chain.error?.code).toBe('blocked');
    expect(chain.failedUrl).toBe('http://169.254.169.254/latest/meta-data/');
    expect(chain.hops.map((hop) => hop.status)).toEqual([302]);
    expect(connectedHosts()).toEqual(['127.0.0.1']);
  });

  it('stops at a redirect to a name that resolves to a private address', async () => {
    const chain = await followRedirects(
      scanContext(),
      `http://site-doctor-test.com:${site.port}/internal`,
      {
        maxBodyBytes: 1024,
      },
    );
    expect(chain.outcome).toBe('error');
    expect(chain.error).toMatchObject({ code: 'blocked', detail: PRIVATE_ADDRESS_DETAIL });
    expect(chain.failedUrl).toBe(`http://internal.site-doctor-test.com:${site.port}/secret`);
    expect(connectedHosts()).toEqual(['127.0.0.1']);
    expect(site.requests.some((request) => request.url === '/secret')).toBe(false);
  });
});

describe('connect overrides', () => {
  it('uses the override instead of DNS and reports it', async () => {
    const local = testAdapter(dns, [site.port], {
      connectOverrides: { 'Staging.Example.': ['127.0.0.1'] },
    });
    const response = await local.http(get(`http://staging.example:${site.port}/`));
    expect(response.addressSource).toBe('override');
    expect(response.remoteAddress).toBe('127.0.0.1');
    expect(response.timings.dnsMs).toBeUndefined();
    expect(dns.count('staging.example')).toBe(0);
    expect(local.describe().addressOverrides).toEqual({ 'staging.example': ['127.0.0.1'] });
    expect(connectedHosts()).toEqual(['127.0.0.1']);
  });

  it('refuses a disallowed override address at construction', () => {
    for (const address of ['169.254.169.254', '10.0.0.1', '::1', '127.0.0.2']) {
      expect(() =>
        testAdapter(dns, [site.port], { connectOverrides: { 'evil.example': [address] } }),
      ).toThrow(/not allowed/);
    }
    expect(connectSpy).not.toHaveBeenCalled();
  });
});

describe('IPv6', () => {
  it.skipIf(!ipv6)('reaches [::1] only when it is excepted', async () => {
    const v6 = await startHttpServer((_request, response) => response.end('six'), '::1');
    try {
      dns.addresses('six.example', '::1');
      const allowed = testAdapter(dns, [v6.port], { addressExceptions: { cidrs: ['::1/128'] } });
      const response = await allowed.http(get(`http://six.example:${v6.port}/`));
      expect(response.remoteAddress).toBe('::1');
      expect(Buffer.from(response.body).toString()).toBe('six');

      const error = await netError(
        testAdapter(dns, [v6.port]).http(get(`http://six.example:${v6.port}/`)),
      );
      expect(error.code).toBe('blocked');
      expect(v6.connections).toBe(1);
    } finally {
      await v6.close();
    }
  });
});
