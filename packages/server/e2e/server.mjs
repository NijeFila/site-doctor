// Starts the real server and web UI with an in-memory network adapter, for the browser
// end-to-end tests. No request leaves the machine: every "site" below is a fixture.
import { NetError } from '@site-doctor/core';
import { buildApp, loadConfig, openDatabase } from '../dist/index.js';

const html = (title, extra = '') =>
  new TextEncoder().encode(
    `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="Fixture page for tests."><link rel="canonical" href="https://example.com/">${extra}</head><body><h1>${title}</h1><p>${'Fixture text. '.repeat(60)}</p></body></html>`,
  );

const pages = {
  'http://example.com/': { status: 301, headers: [['location', 'https://example.com/']] },
  'https://example.com/': {
    status: 200,
    headers: [
      ['content-type', 'text/html; charset=utf-8'],
      ['content-encoding', 'identity'],
    ],
    body: html('Example shop'),
  },
  'https://example.com/robots.txt': {
    status: 200,
    headers: [['content-type', 'text/plain']],
    body: new TextEncoder().encode('User-agent: *\nAllow: /\n'),
  },
  'http://www.example.com/': { status: 301, headers: [['location', 'https://example.com/']] },
  'https://www.example.com/': { status: 301, headers: [['location', 'https://example.com/']] },
};

const zones = {
  'example.com': {
    A: [{ type: 'A', address: '93.184.215.14' }],
    NS: [
      { type: 'NS', target: 'ns1.example.net' },
      { type: 'NS', target: 'ns2.example.net' },
    ],
    MX: [{ type: 'MX', preference: 10, exchange: 'mx.example.net' }],
    TXT: [{ type: 'TXT', strings: ['v=spf1 include:_spf.example.net -all'] }],
    SOA: [
      {
        type: 'SOA',
        mname: 'ns1.example.net',
        rname: 'hostmaster.example.com',
        serial: 2026120401,
        refresh: 7200,
        retry: 3600,
        expire: 1209600,
        minimum: 300,
      },
    ],
  },
  'www.example.com': { CNAME: [{ type: 'CNAME', target: 'example.com' }] },
  '_dmarc.example.com': { TXT: [{ type: 'TXT', strings: ['v=DMARC1; p=none'] }] },
  com: { NS: [{ type: 'NS', target: 'a.gtld-servers.net' }] },
};

const certificate = {
  subject: 'CN=example.com',
  issuer: 'CN=Fixture Issuing CA,O=Fixture PKI',
  subjectAltNames: ['example.com', 'www.example.com'],
  serialNumber: '01',
  notBefore: new Date(Date.now() - 30 * 86400000).toISOString(),
  notAfter: new Date(Date.now() + 60 * 86400000).toISOString(),
  fingerprintSha256: 'AA:BB',
  publicKey: { type: 'ec', curve: 'prime256v1' },
  signatureAlgorithm: 'ecdsa-with-SHA256',
  isCA: false,
  selfIssued: false,
};

const adapter = {
  async http(request) {
    const page = pages[request.url];
    if (page === undefined) throw new NetError('connect_refused', 'fixture: no such page');
    const body =
      request.method === 'HEAD'
        ? new Uint8Array()
        : (page.body ?? new Uint8Array()).subarray(0, request.maxBodyBytes);
    return {
      url: request.url,
      status: page.status,
      statusText: '',
      httpVersion: '2',
      headers: page.headers,
      body,
      bodyTruncated: false,
      transferBytes: body.length,
      remoteAddress: '93.184.215.14',
      addressSource: 'dns',
      timings: { dnsMs: 4, connectMs: 12, ttfbMs: 90, totalMs: 110 },
    };
  },
  async dns(query) {
    const zone = zones[query.name];
    const base = {
      flags: {
        authoritative: query.server !== undefined,
        authenticData: false,
        truncated: false,
        recursionAvailable: true,
      },
      authority: [],
      additional: [],
      server: query.server ?? '192.0.2.53',
      transport: 'udp',
      durationMs: 8,
    };
    if (zone === undefined) return { ...base, rcode: 'NXDOMAIN', answers: [] };
    return {
      ...base,
      rcode: 'NOERROR',
      answers: (zone[query.type] ?? []).map((data) => ({ name: query.name, ttl: 3600, data })),
    };
  },
  async tls(request) {
    if (request.hostname !== 'example.com' && request.hostname !== 'www.example.com')
      throw new NetError('connect_refused', 'fixture: no TLS');
    return {
      hostname: request.hostname,
      remoteAddress: '93.184.215.14',
      addressSource: 'dns',
      protocol: 'TLSv1.3',
      cipher: 'TLS_AES_128_GCM_SHA256',
      alpn: 'h2',
      chainTrusted: true,
      hostnameMatches: true,
      chain: [certificate],
      durationMs: 30,
    };
  },
  describe() {
    return { vantage: 'e2e fixture', userAgent: 'SiteDoctor-E2E', resolvers: ['192.0.2.53'] };
  },
};

const config = loadConfig({
  SITE_DOCTOR_PORT: process.env.E2E_PORT ?? '18181',
  SITE_DOCTOR_STATIC_DIR: new URL('../../web/dist', import.meta.url).pathname.replace(
    /^\/([A-Za-z]:)/,
    '$1',
  ),
  SITE_DOCTOR_ADMIN_TOKEN: 'e2e-admin-token-0123456789abcdef0123456789',
  SITE_DOCTOR_SCANS_PER_HOUR: '1000',
  SITE_DOCTOR_SCANS_PER_TARGET: '1000',
});
const { app, runner } = await buildApp({
  config,
  db: openDatabase(':memory:'),
  adapter,
  logger: false,
});
await app.listen({ host: '127.0.0.1', port: config.port });
runner?.start(1000);
process.stdout.write(`e2e server on http://127.0.0.1:${config.port}\n`);
