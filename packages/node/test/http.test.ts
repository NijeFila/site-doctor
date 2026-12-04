import { randomBytes } from 'node:crypto';
import net from 'node:net';
import type { ServerResponse } from 'node:http';
import zlib from 'node:zlib';
import { VERSION, type HttpRequest } from '@site-doctor/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NodeAdapter } from '../src/index.js';
import { netError, testAdapter } from './helpers/adapter.js';
import { startFakeDns, type FakeDns } from './helpers/fake-dns.js';
import {
  canBind,
  freePort,
  startHttpServer,
  startRawServer,
  type TestServer,
} from './helpers/servers.js';

const ipv6 = await canBind('::1');

const MiB = 1024 * 1024;

let dns: FakeDns;
let site: TestServer;
let adapter: NodeAdapter;
let gzipBomb: Buffer;
let brotliBomb: Buffer;

function compressZeros(
  compressor: zlib.Gzip | zlib.BrotliCompress,
  megabytes: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    compressor.on('data', (chunk: Buffer) => chunks.push(chunk));
    compressor.on('end', () => resolve(Buffer.concat(chunks)));
    compressor.on('error', reject);
    const zeros = Buffer.alloc(MiB);
    for (let i = 0; i < megabytes; i += 1) compressor.write(zeros);
    compressor.end();
  });
}

/** Writes the same chunk until the client goes away. */
function endless(response: ServerResponse, chunk: Buffer): void {
  const pump = (): void => {
    while (!response.destroyed && response.write(chunk));
    if (!response.destroyed) response.once('drain', pump);
  };
  pump();
}

const page = 'Hello, Site Doctor. '.repeat(500);

beforeAll(async () => {
  [gzipBomb, brotliBomb] = await Promise.all([
    compressZeros(zlib.createGzip({ level: 9 }), 100),
    compressZeros(
      zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }),
      100,
    ),
  ]);
  dns = await startFakeDns();
  dns.addresses('site.example', '127.0.0.1');
  site = await startHttpServer((request, response) => {
    const path = request.url ?? '/';
    const encoded = (encoding: string, body: Buffer): void => {
      response.writeHead(200, { 'content-encoding': encoding, 'content-type': 'text/html' });
      response.end(body);
    };
    switch (path) {
      case '/':
        response.setHeader('Set-Cookie', ['a=1; Path=/', 'b=2; Path=/']);
        response.setHeader('X-Order', 'first');
        response.writeHead(200, 'Fine', { 'content-type': 'text/plain', 'content-length': '5' });
        response.end('hello');
        return;
      case '/gzip':
        return encoded('gzip', zlib.gzipSync(page));
      case '/x-gzip':
        return encoded('x-gzip', zlib.gzipSync(page));
      case '/deflate':
        return encoded('deflate', zlib.deflateSync(page));
      case '/deflate-raw':
        return encoded('deflate', zlib.deflateRawSync(page));
      case '/br':
        return encoded('br', zlib.brotliCompressSync(page));
      case '/zstd':
        return encoded('zstd', zlib.zstdCompressSync(page));
      case '/unknown':
        return encoded('compress', Buffer.from('raw bytes'));
      case '/stacked':
        return encoded('gzip, br', Buffer.from('stacked'));
      case '/corrupt':
        return encoded(
          'gzip',
          Buffer.concat([zlib.gzipSync(page).subarray(0, 20), Buffer.alloc(50, 0xaa)]),
        );
      case '/empty-gzip':
        response.writeHead(204, { 'content-encoding': 'gzip' });
        response.end();
        return;
      case '/endless':
        response.writeHead(200, { 'content-type': 'text/plain' });
        endless(response, Buffer.alloc(64 * 1024, 0x61));
        return;
      case '/random':
        response.writeHead(200, { 'content-type': 'application/octet-stream' });
        endless(response, randomBytes(64 * 1024));
        return;
      case '/gzip-bomb':
        return encoded('gzip', gzipBomb);
      case '/br-bomb':
        return encoded('br', brotliBomb);
      case '/redirect':
        response.writeHead(301, { location: '/', 'content-type': 'text/html' });
        response.end('x'.repeat(100_000));
        return;
      default:
        response.writeHead(404);
        response.end();
    }
  });
  adapter = testAdapter(dns, [site.port]);
});

afterAll(async () => {
  adapter.close();
  await site.close();
  await dns.close();
});

function request(path: string, overrides: Partial<HttpRequest> = {}): HttpRequest {
  return {
    url: `http://site.example:${site.port}${path}`,
    method: 'GET',
    maxBodyBytes: MiB,
    timeoutMs: 5000,
    ...overrides,
  };
}

const text = (body: Uint8Array): string => Buffer.from(body).toString('utf8');

describe('responses', () => {
  it('reports status, headers in order with duplicates, body, sizes and timings', async () => {
    const response = await adapter.http(request('/'));
    expect(response).toMatchObject({
      url: `http://site.example:${site.port}/`,
      status: 200,
      statusText: 'Fine',
      httpVersion: '1.1',
      bodyTruncated: false,
      transferBytes: 5,
      declaredLength: 5,
      remoteAddress: '127.0.0.1',
      addressSource: 'dns',
    });
    expect(text(response.body)).toBe('hello');
    const names = response.headers.map(([name]) => name);
    expect(names.slice(0, 3)).toEqual(['set-cookie', 'set-cookie', 'x-order']);
    expect(
      response.headers.filter(([name]) => name === 'set-cookie').map(([, value]) => value),
    ).toEqual(['a=1; Path=/', 'b=2; Path=/']);
    const { timings } = response;
    expect(timings.dnsMs).toBeGreaterThanOrEqual(0);
    expect(timings.connectMs).toBeGreaterThanOrEqual(0);
    expect(timings.tlsMs).toBeUndefined();
    expect(timings.ttfbMs).toBeGreaterThanOrEqual(timings.dnsMs ?? 0);
    expect(timings.totalMs).toBeGreaterThanOrEqual(timings.ttfbMs);
  });

  it('sends only the fixed request headers', async () => {
    await adapter.http(request('/', { accept: 'text/html' }));
    const seen = site.requests.at(-1);
    const sent = Object.fromEntries(
      (seen?.rawHeaders ?? []).flatMap((value, i, all) =>
        i % 2 === 0 ? [[value.toLowerCase(), all[i + 1]]] : [],
      ),
    );
    expect(sent).toEqual({
      host: `site.example:${site.port}`,
      'user-agent': `SiteDoctor/${VERSION} (+https://github.com/NijeFila/site-doctor)`,
      accept: 'text/html',
      'accept-encoding': expect.stringMatching(/^gzip, deflate, br(, zstd)?$/),
      connection: 'close',
    });
    expect(seen?.method).toBe('GET');
  });

  it('defaults Accept to */* and sends HEAD without reading a body', async () => {
    const response = await adapter.http(request('/', { method: 'HEAD' }));
    expect(site.requests.at(-1)).toMatchObject({ method: 'HEAD', headers: { accept: '*/*' } });
    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(0);
  });

  it('rejects methods other than GET and HEAD', async () => {
    const before = site.connections;
    const error = await netError(
      adapter.http(request('/', { method: 'POST' as HttpRequest['method'] })),
    );
    expect(error.code).toBe('invalid_url');
    expect(error.detail).toBe('method');
    expect(site.connections).toBe(before);
  });

  it('ignores proxy settings from the environment', async () => {
    const saved = process.env.HTTP_PROXY;
    process.env.HTTP_PROXY = 'http://127.0.0.1:9';
    try {
      const response = await adapter.http(request('/'));
      expect(response.status).toBe(200);
    } finally {
      if (saved === undefined) delete process.env.HTTP_PROXY;
      else process.env.HTTP_PROXY = saved;
    }
  });
});

describe('content decoding', () => {
  it.each(['/gzip', '/x-gzip', '/deflate', '/deflate-raw', '/br', '/zstd'])(
    'decodes %s',
    async (path) => {
      const response = await adapter.http(request(path));
      expect(text(response.body)).toBe(page);
      expect(response.transferBytes).toBeLessThan(page.length);
    },
  );

  it('keeps raw bytes for unknown or stacked encodings', async () => {
    expect(text((await adapter.http(request('/unknown'))).body)).toBe('raw bytes');
    expect(text((await adapter.http(request('/stacked'))).body)).toBe('stacked');
  });

  it('handles an empty body with a content encoding', async () => {
    const response = await adapter.http(request('/empty-gzip'));
    expect(response.status).toBe(204);
    expect(response.body).toHaveLength(0);
  });

  it('fails with protocol_error on a corrupt compressed body', async () => {
    const error = await netError(adapter.http(request('/corrupt')));
    expect(error.code).toBe('protocol_error');
    expect(error.detail).toBe('content-decoding');
  });
});

describe('size limits', () => {
  it('truncates an endless body at maxBodyBytes', async () => {
    const started = performance.now();
    const response = await adapter.http(request('/endless', { maxBodyBytes: 100_000 }));
    expect(response.body).toHaveLength(100_000);
    expect(response.bodyTruncated).toBe(true);
    expect(response.transferBytes).toBeLessThan(MiB);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it.each([
    ['gzip', '/gzip-bomb'],
    ['brotli', '/br-bomb'],
  ])('bounds a %s bomb by decoded size', async (_name, path) => {
    const started = performance.now();
    const response = await adapter.http(request(path, { maxBodyBytes: 256 * 1024 }));
    expect(response.body).toHaveLength(256 * 1024);
    expect(response.bodyTruncated).toBe(true);
    // Only the decoded size is asserted. The compressed bomb is about 100 KB, small enough to
    // arrive in a single socket read on some systems, so how much of it was read is not a
    // property of the adapter. Stopping early on the wire is tested with endless streams.
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('stops at maxTransferBytes on the wire', async () => {
    const limited = testAdapter(dns, [site.port], { limits: { maxTransferBytes: 200_000 } });
    const response = await limited.http(request('/random', { maxBodyBytes: 10 * MiB }));
    expect(response.bodyTruncated).toBe(true);
    expect(response.transferBytes).toBe(200_000);
    expect(response.body).toHaveLength(200_000);
  });

  it('keeps at most 16 KiB of a redirect body', async () => {
    const response = await adapter.http(request('/redirect'));
    expect(response.status).toBe(301);
    expect(response.body).toHaveLength(16 * 1024);
    expect(response.bodyTruncated).toBe(true);
  });
});

describe('misbehaving servers', () => {
  let raw: TestServer;
  let rawAdapter: NodeAdapter;

  beforeAll(async () => {
    raw = await startRawServer((socket) => {
      socket.once('data', (data: Buffer) => {
        const path = /^[A-Z]+ (\S+)/.exec(data.toString('latin1'))?.[1] ?? '/';
        switch (path) {
          case '/silent':
            return;
          case '/stall-body':
            socket.write('HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\npartial');
            return;
          case '/huge-length':
            socket.write('HTTP/1.1 200 OK\r\nContent-Length: 5000000000\r\n\r\n');
            {
              const chunk = Buffer.alloc(64 * 1024, 0x62);
              const pump = (): void => {
                while (!socket.destroyed && socket.write(chunk));
                if (!socket.destroyed) socket.once('drain', pump);
              };
              pump();
            }
            return;
          case '/short-length':
            socket.end(`HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\n${'c'.repeat(100)}`);
            return;
          case '/cut-short':
            socket.end('HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\nonly this');
            return;
          case '/header-overflow':
            socket.end(`HTTP/1.1 200 OK\r\nX-Big: ${'a'.repeat(40_000)}\r\n\r\n`);
            return;
          case '/garbage':
            socket.end('THIS IS NOT HTTP\r\n\r\n');
            return;
          case '/reset':
            socket.resetAndDestroy();
            return;
          default:
            socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n');
        }
      });
    });
    dns.addresses('raw.example', '127.0.0.1');
    rawAdapter = testAdapter(dns, [raw.port]);
  });

  afterAll(async () => {
    rawAdapter.close();
    await raw.close();
  });

  const rawRequest = (path: string, overrides: Partial<HttpRequest> = {}): HttpRequest => ({
    url: `http://raw.example:${raw.port}${path}`,
    method: 'GET',
    maxBodyBytes: 100_000,
    timeoutMs: 400,
    ...overrides,
  });

  it('times out on a server that accepts and never answers', async () => {
    const started = performance.now();
    const error = await netError(rawAdapter.http(rawRequest('/silent')));
    expect(error.code).toBe('timeout');
    const elapsed = performance.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(350);
    expect(elapsed).toBeLessThan(1500);
  });

  it('times out when the body stalls after the headers', async () => {
    const error = await netError(rawAdapter.http(rawRequest('/stall-body')));
    expect(error.code).toBe('timeout');
  });

  it('stops when the caller aborts', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);
    const started = performance.now();
    const error = await netError(
      rawAdapter.http(rawRequest('/silent', { timeoutMs: 5000, signal: controller.signal })),
    );
    expect(error.code).toBe('aborted');
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('does not trust a huge Content-Length', async () => {
    const response = await rawAdapter.http(rawRequest('/huge-length', { timeoutMs: 3000 }));
    expect(response.declaredLength).toBe(5_000_000_000);
    expect(response.body).toHaveLength(100_000);
    expect(response.bodyTruncated).toBe(true);
  });

  it('reads no more than a short Content-Length', async () => {
    const response = await rawAdapter.http(rawRequest('/short-length'));
    expect(text(response.body)).toBe('c'.repeat(10));
    expect(response.bodyTruncated).toBe(false);
  });

  it('reports a body cut short by the server', async () => {
    const error = await netError(rawAdapter.http(rawRequest('/cut-short')));
    expect(error.code).toBe('protocol_error');
    expect(error.detail).toBe('incomplete-body');
  });

  it('fails with too_large on oversized headers', async () => {
    const error = await netError(rawAdapter.http(rawRequest('/header-overflow')));
    expect(error.code).toBe('too_large');
    expect(error.detail).toBe('HPE_HEADER_OVERFLOW');
  });

  it('fails with protocol_error on a response that is not HTTP', async () => {
    const error = await netError(rawAdapter.http(rawRequest('/garbage')));
    expect(error.code).toBe('protocol_error');
    expect(error.detail).toMatch(/^HPE_/);
  });

  it('fails with connect_reset when the server resets the connection', async () => {
    const error = await netError(rawAdapter.http(rawRequest('/reset')));
    expect(error.code).toBe('connect_reset');
  });
});

describe('connection failures', () => {
  it('reports connect_refused when nothing listens', async () => {
    const port = await freePort();
    dns.addresses('closed.example', '127.0.0.1');
    const local = testAdapter(dns, [port]);
    const error = await netError(
      local.http(request('/', { url: `http://closed.example:${port}/` })),
    );
    expect(error.code).toBe('connect_refused');
    expect(error.detail).toBe('ECONNREFUSED');
  });

  it('reports the refusal, not our missing route, when both addresses fail', async () => {
    const port = await freePort();
    dns.addresses('norte.example', '127.0.0.1', '2001:db8::1');
    const local = testAdapter(dns, [port], {
      addressExceptions: { cidrs: ['127.0.0.1/32', '2001:db8::/32'] },
    });
    const realConnect = net.connect.bind(net);
    // The IPv6 attempt never leaves the machine: it fails the way a host without IPv6 does.
    const connect = vi.spyOn(net, 'connect').mockImplementation(((options: net.NetConnectOpts) => {
      if ('host' in options && options.host === '2001:db8::1') {
        const socket = new net.Socket();
        process.nextTick(() =>
          socket.destroy(Object.assign(new Error('connect ENETUNREACH'), { code: 'ENETUNREACH' })),
        );
        return socket;
      }
      return realConnect(options);
    }) as typeof net.connect);
    const error = await netError(
      local.http(request('/', { url: `http://norte.example:${port}/` })),
    );
    expect(connect).toHaveBeenCalledTimes(2);
    expect(error.code).toBe('connect_refused');
  });

  it.skipIf(!ipv6)('falls back from IPv4 to IPv6 when IPv4 refuses', async () => {
    const v6 = await startHttpServer((_request, response) => response.end('over six'), '::1');
    try {
      dns.addresses('dual.example', '127.0.0.1', '::1');
      const local = testAdapter(dns, [v6.port], {
        addressExceptions: { cidrs: ['127.0.0.1/32', '::1/128'] },
      });
      const response = await local.http(request('/', { url: `http://dual.example:${v6.port}/` }));
      expect(response.remoteAddress).toBe('::1');
      expect(text(response.body)).toBe('over six');
    } finally {
      await v6.close();
    }
  });
});
