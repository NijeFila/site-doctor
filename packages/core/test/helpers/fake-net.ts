/**
 * An in-memory NetworkAdapter for check tests. It serves fixed responses and never touches
 * the network, so check logic can be tested against exact, repeatable observations.
 */
import {
  NetError,
  type CertificateInfo,
  type DnsRecord,
  type DnsRecordData,
  type DnsResponse,
  type HttpResponse,
  type NetErrorCode,
  type NetworkAdapter,
  type RecordType,
  type TlsHandshake,
} from '../../src/net/types.js';

export interface FakeHttp {
  status: number;
  headers?: Record<string, string> | [string, string][];
  body?: string | Uint8Array;
  ttfbMs?: number;
  httpVersion?: string;
  transferBytes?: number;
  bodyTruncated?: boolean;
  remoteAddress?: string;
}

/** Per record type: data, or an rcode/failure to simulate. Missing types answer NODATA. */
export type FakeZone = Partial<
  Record<RecordType, DnsRecordData[] | 'SERVFAIL' | 'REFUSED' | 'timeout'>
> & {
  ttl?: number;
  /** Simulate a validating resolver: answers carry the AD flag. */
  authenticated?: boolean;
  /** Answers carry the AA flag (authoritative server). */
  authoritative?: boolean;
  /** DNSSEC validation fails: SERVFAIL unless the query sets the CD flag. */
  bogus?: boolean;
  /** Records placed in the authority section, e.g. NS records of a referral. */
  authority?: DnsRecordData[];
};

export interface FakeSite {
  http?: Record<string, FakeHttp | NetErrorCode>;
  /** Keyed by owner name. A name that is absent answers NXDOMAIN. */
  dns?: Record<string, FakeZone>;
  /** Answers from specific servers (authoritative queries), keyed by server address then name. */
  servers?: Record<string, Record<string, FakeZone>>;
  tls?: Record<string, Partial<TlsHandshake> | NetErrorCode>;
}

export interface FakeNet extends NetworkAdapter {
  calls: string[];
}

export function cert(overrides: Partial<CertificateInfo> = {}): CertificateInfo {
  return {
    subject: 'CN=example.com',
    issuer: 'CN=Test Issuing CA,O=Test PKI',
    subjectAltNames: ['example.com', 'www.example.com'],
    serialNumber: '01',
    notBefore: '2026-10-01T00:00:00.000Z',
    notAfter: '2027-01-01T00:00:00.000Z',
    fingerprintSha256: 'AA:BB',
    publicKey: { type: 'ec', curve: 'prime256v1' },
    signatureAlgorithm: 'ecdsa-with-SHA256',
    isCA: false,
    selfIssued: false,
    ...overrides,
  };
}

function toHeaders(headers: FakeHttp['headers']): [string, string][] {
  if (headers === undefined) return [];
  const entries = Array.isArray(headers) ? headers : Object.entries(headers);
  return entries.map(([name, value]) => [name.toLowerCase(), value]);
}

function failure(code: NetErrorCode): NetError {
  return new NetError(code, `simulated ${code}`);
}

function answerFrom(
  zone: FakeZone | undefined,
  name: string,
  type: RecordType,
  server: string,
): DnsResponse {
  const base = {
    flags: {
      authoritative: zone?.authoritative === true,
      authenticData: zone?.authenticated === true,
      truncated: false,
      recursionAvailable: true,
    },
    authority: (zone?.authority ?? []).map((data) => ({ name, ttl: zone?.ttl ?? 300, data })),
    additional: [],
    server,
    transport: 'udp' as const,
    durationMs: 12,
  };
  if (zone === undefined) return { ...base, rcode: 'NXDOMAIN', answers: [] };
  const entry = zone[type];
  if (entry === 'timeout') throw new NetError('dns_timeout', 'simulated DNS timeout');
  if (entry === 'SERVFAIL' || entry === 'REFUSED') return { ...base, rcode: entry, answers: [] };
  const answers: DnsRecord[] = (entry ?? []).map((data) => ({ name, ttl: zone.ttl ?? 300, data }));
  return { ...base, rcode: 'NOERROR', answers };
}

export function fakeNet(site: FakeSite): FakeNet {
  const calls: string[] = [];
  return {
    calls,
    async http(request) {
      calls.push(`${request.method} ${request.url}`);
      const entry = site.http?.[request.url];
      if (entry === undefined) throw failure('connect_refused');
      if (typeof entry === 'string') throw failure(entry);
      const raw =
        typeof entry.body === 'string'
          ? new TextEncoder().encode(entry.body)
          : (entry.body ?? new Uint8Array());
      const body =
        request.method === 'HEAD' ? new Uint8Array() : raw.subarray(0, request.maxBodyBytes);
      const ttfb = entry.ttfbMs ?? 80;
      const response: HttpResponse = {
        url: request.url,
        status: entry.status,
        statusText: '',
        httpVersion: entry.httpVersion ?? '1.1',
        headers: toHeaders(entry.headers),
        body,
        bodyTruncated: entry.bodyTruncated ?? raw.length > request.maxBodyBytes,
        transferBytes: entry.transferBytes ?? body.length,
        remoteAddress: entry.remoteAddress ?? '93.184.215.14',
        addressSource: 'dns',
        timings: {
          dnsMs: 5,
          connectMs: 20,
          tlsMs: request.url.startsWith('https:') ? 30 : undefined,
          ttfbMs: ttfb,
          totalMs: ttfb + 10,
        },
      };
      if (response.timings.tlsMs === undefined) delete response.timings.tlsMs;
      return response;
    },
    async dns(query) {
      calls.push(
        `DNS ${query.type} ${query.name}${query.server === undefined ? '' : ` @${query.server}`}`,
      );
      if (query.server !== undefined && site.servers?.[query.server] !== undefined) {
        return answerFrom(
          site.servers[query.server]?.[query.name],
          query.name,
          query.type,
          query.server,
        );
      }
      const zone = site.dns?.[query.name];
      if (zone?.bogus === true && query.checkingDisabled !== true) {
        return answerFrom({ [query.type]: 'SERVFAIL' }, query.name, query.type, '192.0.2.53');
      }
      return answerFrom(zone, query.name, query.type, query.server ?? '192.0.2.53');
    },
    async tls(request) {
      calls.push(`TLS ${request.hostname}`);
      const entry = site.tls?.[request.hostname];
      if (entry === undefined) throw failure('connect_refused');
      if (typeof entry === 'string') throw failure(entry);
      return {
        hostname: request.hostname,
        remoteAddress: '93.184.215.14',
        addressSource: 'dns',
        protocol: 'TLSv1.3',
        cipher: 'TLS_AES_128_GCM_SHA256',
        alpn: 'h2',
        chainTrusted: true,
        hostnameMatches: true,
        chain: [cert()],
        durationMs: 40,
        ...entry,
      };
    },
    describe() {
      return { vantage: 'test', userAgent: 'SiteDoctor-Test', resolvers: ['192.0.2.53'] };
    },
  };
}

/** Shorthand for DNS record data in fixtures. */
export const rr = {
  a: (address: string): DnsRecordData => ({ type: 'A', address }),
  aaaa: (address: string): DnsRecordData => ({ type: 'AAAA', address }),
  cname: (target: string): DnsRecordData => ({ type: 'CNAME', target }),
  ns: (target: string): DnsRecordData => ({ type: 'NS', target }),
  mx: (preference: number, exchange: string): DnsRecordData => ({
    type: 'MX',
    preference,
    exchange,
  }),
  txt: (...strings: string[]): DnsRecordData => ({ type: 'TXT', strings }),
  caa: (flags: number, tag: string, value: string): DnsRecordData => ({
    type: 'CAA',
    flags,
    tag,
    value,
  }),
};
