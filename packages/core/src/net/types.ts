/**
 * The contract between the diagnostics engine and the network.
 *
 * The engine never opens sockets itself. A NetworkAdapter does, and the adapter is
 * responsible for every safety rule (destination validation, address pinning, limits).
 * `@site-doctor/node` provides the production adapter; tests use fixture adapters.
 */

export type HttpMethod = 'GET' | 'HEAD';

export interface HttpRequest {
  /** Absolute http(s) URL. The adapter validates it again; callers cannot opt out. */
  url: string;
  method: HttpMethod;
  /** Upper bound on decoded body bytes kept. Reading stops there and `bodyTruncated` is set. */
  maxBodyBytes: number;
  /** Accept header. Chosen by checks from a fixed set, never taken from user input. */
  accept?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface HttpTimings {
  /** Name resolution. Absent when the address came from an override or cache. */
  dnsMs?: number;
  /** TCP connect, measured from the start of the connection attempt. */
  connectMs?: number;
  /** TLS handshake after TCP connect. Absent for plain HTTP. */
  tlsMs?: number;
  /** Time to first response byte, measured from request start. */
  ttfbMs: number;
  /** Until the body was read (or reading stopped at the limit). */
  totalMs: number;
}

export interface HttpResponse {
  url: string;
  status: number;
  statusText: string;
  httpVersion: string;
  /** Lower-cased names in received order. Repeated headers (Set-Cookie) stay separate. */
  headers: [name: string, value: string][];
  /** Decoded (decompressed) body, at most `maxBodyBytes`. Empty for HEAD. */
  body: Uint8Array;
  bodyTruncated: boolean;
  /** Bytes received on the wire for the body (before decompression), as far as read. */
  transferBytes: number;
  /** Declared Content-Length, if any. */
  declaredLength?: number;
  remoteAddress: string;
  addressSource: 'dns' | 'override';
  timings: HttpTimings;
}

export type RecordType =
  'A' | 'AAAA' | 'CNAME' | 'NS' | 'MX' | 'TXT' | 'CAA' | 'SOA' | 'DS' | 'DNSKEY' | 'PTR';

export type DnsRecordData =
  | { type: 'A' | 'AAAA'; address: string }
  | { type: 'CNAME' | 'NS' | 'PTR'; target: string }
  | { type: 'MX'; preference: number; exchange: string }
  /** TXT character-strings as received. Join them to get the record value. */
  | { type: 'TXT'; strings: string[] }
  | { type: 'CAA'; flags: number; tag: string; value: string }
  | {
      type: 'SOA';
      mname: string;
      rname: string;
      serial: number;
      refresh: number;
      retry: number;
      expire: number;
      minimum: number;
    }
  | { type: 'DS'; keyTag: number; algorithm: number; digestType: number; digest: string }
  | { type: 'DNSKEY'; flags: number; protocol: number; algorithm: number; keyBytes: number }
  | { type: 'RRSIG'; typeCovered: string; algorithm: number; signer: string; expiration: number }
  | { type: 'OTHER'; rrtype: string };

export interface DnsRecord {
  /** Owner name, lower-case, without trailing dot. */
  name: string;
  ttl: number;
  data: DnsRecordData;
}

/** RCODE names from RFC 1035/6895. Unknown codes are passed through as `RCODE<n>`. */
export type DnsRcode =
  'NOERROR' | 'FORMERR' | 'SERVFAIL' | 'NXDOMAIN' | 'NOTIMP' | 'REFUSED' | string;

export interface DnsQuery {
  /** Fully qualified name without trailing dot. */
  name: string;
  type: RecordType;
  /**
   * Ask a specific server instead of the configured resolvers. Used for authoritative
   * queries. The adapter applies the destination policy to this address.
   */
  server?: string;
  /** RD flag. Default true. Set false for authoritative and referral queries. */
  recursionDesired?: boolean;
  /** Set the EDNS DO bit so validating resolvers return DNSSEC data and the AD flag. */
  dnssecOk?: boolean;
  /** Set the CD flag: ask a validating resolver to skip validation. */
  checkingDisabled?: boolean;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface DnsResponse {
  rcode: DnsRcode;
  flags: {
    authoritative: boolean;
    authenticData: boolean;
    truncated: boolean;
    recursionAvailable: boolean;
  };
  answers: DnsRecord[];
  authority: DnsRecord[];
  additional: DnsRecord[];
  /** Address of the server that answered. */
  server: string;
  transport: 'udp' | 'tcp';
  durationMs: number;
}

export interface CertificateInfo {
  subject: string;
  issuer: string;
  /** DNS names from subjectAltName. IP SANs are listed with an `IP:` prefix. */
  subjectAltNames: string[];
  serialNumber: string;
  notBefore: string;
  notAfter: string;
  fingerprintSha256: string;
  publicKey: { type: string; bits?: number; curve?: string };
  signatureAlgorithm?: string;
  isCA: boolean;
  selfIssued: boolean;
}

export interface TlsRequest {
  hostname: string;
  /** Only 443 is accepted by the default adapter policy. */
  port: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface TlsHandshake {
  hostname: string;
  remoteAddress: string;
  addressSource: 'dns' | 'override';
  /** Negotiated protocol, e.g. `TLSv1.3`. */
  protocol: string | null;
  cipher: string | null;
  /** ALPN result: `h2`, `http/1.1` or null. */
  alpn: string | null;
  /** Whether the chain verified against the trust store (hostname is separate). */
  chainTrusted: boolean;
  /** OpenSSL verification error code when the chain did not verify, e.g. `CERT_HAS_EXPIRED`. */
  verificationError?: string;
  hostnameMatches: boolean;
  /** Certificates as presented by the server, leaf first. */
  chain: CertificateInfo[];
  durationMs: number;
}

/** Lighthouse lab metrics from the PageSpeed Insights API, trimmed to what the checks use. */
export interface PageSpeedSummary {
  lighthouseVersion: string;
  fetchTime: string;
  finalUrl: string;
  strategy: 'mobile' | 'desktop';
  /** Keyed by Lighthouse audit id: first-contentful-paint, largest-contentful-paint, total-blocking-time, cumulative-layout-shift, speed-index. */
  audits: Record<string, { numericValue: number; displayValue: string; score: number | null }>;
  runWarnings: string[];
}

/** A Chrome UX Report record: field data from real Chrome users over the last 28 days. */
export interface CruxRecord {
  key: { url?: string; origin?: string; formFactor?: string };
  /** Keyed by CrUX metric name: largest_contentful_paint, interaction_to_next_paint, cumulative_layout_shift, first_contentful_paint, experimental_time_to_first_byte. */
  metrics: Record<string, { percentiles: { p75: number | string } }>;
  collectionPeriod?: {
    firstDate: { year: number; month: number; day: number };
    lastDate: { year: number; month: number; day: number };
  };
}

/**
 * Optional lab/field performance sources. Present only when the operator configured API
 * credentials. `crux` resolves to null when CrUX has too little data for the URL/origin.
 */
export interface PerformanceServices {
  pageSpeed?: (
    url: string,
    strategy: 'mobile' | 'desktop',
    signal?: AbortSignal,
  ) => Promise<PageSpeedSummary>;
  crux?: (
    query: { url?: string; origin?: string; formFactor: 'PHONE' | 'DESKTOP' },
    signal?: AbortSignal,
  ) => Promise<CruxRecord | null>;
}

/** A small TTL cache the adapter may share across scans (RDAP bootstrap files, for example). */
export interface SharedCache {
  get(key: string): unknown;
  set(key: string, value: unknown, ttlMs: number): void;
}

export interface AdapterDescription {
  vantage: string;
  userAgent: string;
  resolvers: string[];
  addressOverrides?: Record<string, string[]>;
}

export interface NetworkAdapter {
  http(request: HttpRequest): Promise<HttpResponse>;
  dns(query: DnsQuery): Promise<DnsResponse>;
  tls(request: TlsRequest): Promise<TlsHandshake>;
  describe(): AdapterDescription;
  performance?: PerformanceServices;
  cache?: SharedCache;
}

/**
 * Failures are thrown as NetError with a closed set of codes, so checks can tell
 * "the site is broken" apart from "we could not measure".
 */
export type NetErrorCode =
  /** The destination is not allowed by policy (private address, bad port, credentials in URL). */
  | 'blocked'
  | 'invalid_url'
  | 'dns_nxdomain'
  | 'dns_nodata'
  | 'dns_servfail'
  | 'dns_refused'
  | 'dns_timeout'
  | 'dns_error'
  | 'connect_refused'
  | 'connect_timeout'
  | 'connect_reset'
  | 'unreachable'
  | 'tls_error'
  | 'timeout'
  | 'too_large'
  | 'protocol_error'
  | 'aborted'
  /** The adapter refused to start the request: global capacity, per-host rate or circuit breaker. */
  | 'capacity';

export class NetError extends Error {
  readonly code: NetErrorCode;
  /** Underlying error code from the platform (ECONNRESET, CERT_HAS_EXPIRED, ...). */
  readonly detail: string | undefined;

  constructor(code: NetErrorCode, message: string, detail?: string) {
    super(message);
    this.name = 'NetError';
    this.code = code;
    this.detail = detail;
  }
}

/** Errors that say something about our side or the path, not about the target. */
export function isMeasurementFailure(code: NetErrorCode): boolean {
  return (
    code === 'capacity' ||
    code === 'aborted' ||
    code === 'dns_timeout' ||
    code === 'dns_error' ||
    code === 'blocked'
  );
}
