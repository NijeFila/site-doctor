import { generateKeyPairSync } from 'node:crypto';

// A NetworkAdapter that answers immediately with a plausible small site, so the benchmark
// measures the engine and not the network.
// A real 2048-bit key, generated per run, so the DKIM check parses an actual key.
const dkimKey = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .publicKey.export({ type: 'spki', format: 'der' })
  .toString('base64');

const page = new TextEncoder().encode(
  `<!doctype html><html lang="en"><head><title>Bench</title><meta name="description" content="Benchmark page"><link rel="canonical" href="https://example.com/"></head><body><h1>Bench</h1>${'<p>Some text for the page body. </p>'.repeat(200)}</body></html>`,
);
const zone = {
  'example.com': {
    A: [{ type: 'A', address: '93.184.215.14' }],
    NS: [
      { type: 'NS', target: 'ns1.example.net' },
      { type: 'NS', target: 'ns2.example.net' },
    ],
    MX: [{ type: 'MX', preference: 10, exchange: 'mx.example.net' }],
    TXT: [{ type: 'TXT', strings: ['v=spf1 -all'] }],
    SOA: [
      {
        type: 'SOA',
        mname: 'ns1.example.net',
        rname: 'hostmaster.example.com',
        serial: 1,
        refresh: 7200,
        retry: 3600,
        expire: 1209600,
        minimum: 300,
      },
    ],
  },
  '_dmarc.example.com': {
    TXT: [{ type: 'TXT', strings: ['v=DMARC1; p=reject; rua=mailto:d@example.com'] }],
  },
  's1._domainkey.example.com': {
    TXT: [{ type: 'TXT', strings: [`v=DKIM1; k=rsa; p=${dkimKey}`] }],
  },
  com: { NS: [{ type: 'NS', target: 'a.gtld-servers.net' }] },
};
const certificate = {
  subject: 'CN=example.com',
  issuer: 'CN=Bench CA',
  subjectAltNames: ['example.com', 'www.example.com'],
  serialNumber: '01',
  notBefore: new Date(Date.now() - 86400000).toISOString(),
  notAfter: new Date(Date.now() + 80 * 86400000).toISOString(),
  fingerprintSha256: 'AA',
  publicKey: { type: 'ec', curve: 'prime256v1' },
  signatureAlgorithm: 'ecdsa-with-SHA256',
  isCA: false,
  selfIssued: false,
};

export function instantNetwork() {
  return {
    async http(request) {
      const url = new URL(request.url);
      const redirect = url.protocol === 'http:' || url.hostname === 'www.example.com';
      const robots = url.pathname === '/robots.txt';
      const body = redirect
        ? new Uint8Array()
        : robots
          ? new TextEncoder().encode('User-agent: *\nAllow: /\n')
          : page;
      return {
        url: request.url,
        status: redirect ? 301 : 200,
        statusText: '',
        httpVersion: '2',
        headers: redirect
          ? [['location', `https://example.com${url.pathname}`]]
          : [
              ['content-type', robots ? 'text/plain' : 'text/html; charset=utf-8'],
              ['strict-transport-security', 'max-age=31536000'],
            ],
        body: request.method === 'HEAD' ? new Uint8Array() : body.subarray(0, request.maxBodyBytes),
        bodyTruncated: false,
        transferBytes: body.length,
        remoteAddress: '93.184.215.14',
        addressSource: 'dns',
        timings: { ttfbMs: 1, totalMs: 1 },
      };
    },
    async dns(query) {
      const records = zone[query.name];
      return {
        rcode: records === undefined ? 'NXDOMAIN' : 'NOERROR',
        flags: {
          authoritative: query.server !== undefined,
          authenticData: false,
          truncated: false,
          recursionAvailable: true,
        },
        answers: (records?.[query.type] ?? []).map((data) => ({
          name: query.name,
          ttl: 300,
          data,
        })),
        authority: [],
        additional: [],
        server: query.server ?? '192.0.2.53',
        transport: 'udp',
        durationMs: 0,
      };
    },
    async tls(request) {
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
        durationMs: 0,
      };
    },
    describe() {
      return { vantage: 'bench', userAgent: 'SiteDoctor-Bench', resolvers: ['192.0.2.53'] };
    },
  };
}
