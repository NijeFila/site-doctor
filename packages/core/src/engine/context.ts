import type { Locale, ScanProfile } from '../report/types.js';
import { observe, type Observed } from '../net/observed.js';
import type { ScanTarget } from '../net/target.js';
import {
  NetError,
  type DnsQuery,
  type DnsResponse,
  type HttpRequest,
  type HttpResponse,
  type NetworkAdapter,
  type RecordType,
  type TlsHandshake,
} from '../net/types.js';

export interface ScanLimits {
  /** Whole scan, including every check. Checks still running at the deadline are skipped. */
  totalTimeoutMs: number;
  /** One check, including all requests it makes. */
  checkTimeoutMs: number;
  /** Checks running at once. */
  concurrency: number;
  /** HTTP requests and TLS handshakes per scan. DNS queries are counted separately. */
  maxRequests: number;
  maxDnsQueries: number;
  requestTimeoutMs: number;
  dnsTimeoutMs: number;
  /** Decoded bytes kept from an HTML page. */
  maxPageBytes: number;
  maxRedirects: number;
}

export const DEFAULT_LIMITS: ScanLimits = {
  totalTimeoutMs: 60_000,
  checkTimeoutMs: 30_000,
  concurrency: 6,
  maxRequests: 60,
  maxDnsQueries: 200,
  requestTimeoutMs: 10_000,
  dnsTimeoutMs: 4_000,
  maxPageBytes: 2 * 1024 * 1024,
  maxRedirects: 10,
};

/**
 * What a hosting provider (or the user) expects the domain to look like. Checks in the
 * `hosting` category compare observations against these values. Nothing here is required.
 */
export interface HostingExpectations {
  /** Addresses the website hostname should resolve to. */
  addresses?: string[];
  /** Nameservers the domain should be delegated to. */
  nameservers?: string[];
  /** Mail exchangers the domain should use. */
  mailExchangers?: string[];
}

export interface ScanOptions {
  profile: ScanProfile;
  locale?: Locale;
  /** Run only these checks. Entries are check IDs or module prefixes ending in a dot (`tls.`). */
  checks?: string[];
  /** DKIM selectors to inspect. DKIM cannot be checked without one. */
  dkimSelectors?: string[];
  /** Extra URLs on the same registrable domain to inspect alongside the start URL. */
  extraUrls?: string[];
  expectations?: HostingExpectations;
  /**
   * Public recursive resolvers to compare answers across (DNS propagation). Pass an empty
   * list to skip that comparison.
   */
  publicResolvers?: string[];
  limits?: Partial<ScanLimits>;
  signal?: AbortSignal;
  /** Clock override for tests. */
  now?: () => Date;
}

export interface ResolvedScanOptions {
  profile: ScanProfile;
  locale: Locale;
  dkimSelectors: string[];
  extraUrls: string[];
  expectations: HostingExpectations;
  publicResolvers: string[];
  limits: ScanLimits;
}

/** Cloudflare, Google and Quad9: large anycast resolvers that welcome ad-hoc queries. */
export const DEFAULT_PUBLIC_RESOLVERS = ['1.1.1.1', '8.8.8.8', '9.9.9.9'];

/**
 * Per-scan state shared by all checks. Facts (a fetched page, a DNS answer) are computed
 * once and memoised, so ten checks reading the homepage cause one request.
 */
export class ScanContext {
  readonly target: ScanTarget;
  readonly options: ResolvedScanOptions;
  readonly signal: AbortSignal;
  private readonly net: NetworkAdapter;
  private readonly clock: () => Date;
  private readonly memos = new Map<string, Promise<unknown>>();
  private requestsUsed = 0;
  private dnsQueriesUsed = 0;

  constructor(
    target: ScanTarget,
    net: NetworkAdapter,
    options: ResolvedScanOptions,
    signal: AbortSignal,
    clock: () => Date = () => new Date(),
  ) {
    this.target = target;
    this.net = net;
    this.options = options;
    this.signal = signal;
    this.clock = clock;
  }

  now(): Date {
    return this.clock();
  }

  get adapter(): Pick<NetworkAdapter, 'describe' | 'performance' | 'cache'> {
    return this.net;
  }

  /**
   * Computes a value once per scan. Failures are memoised too: if the homepage timed out
   * for one check it timed out for all of them, and retrying would double the load.
   */
  memo<T>(key: string, compute: () => Promise<T>): Promise<T> {
    let pending = this.memos.get(key) as Promise<T> | undefined;
    if (pending === undefined) {
      pending = compute();
      this.memos.set(key, pending);
    }
    return pending;
  }

  /** One HTTP request without following redirects. Memoised by method, URL, limits and timeout. */
  http(
    request: Omit<HttpRequest, 'timeoutMs' | 'signal'> & { timeoutMs?: number },
  ): Promise<Observed<HttpResponse>> {
    const timeoutMs = request.timeoutMs ?? this.options.limits.requestTimeoutMs;
    const key = `http:${request.method}:${request.maxBodyBytes}:${request.accept ?? ''}:${timeoutMs}:${request.url}`;
    return this.memo(key, () =>
      observe(() => {
        this.spendRequest();
        return this.net.http({ ...request, timeoutMs, signal: this.signal });
      }),
    );
  }

  dns(
    name: string,
    type: RecordType,
    flags: Pick<DnsQuery, 'server' | 'recursionDesired' | 'dnssecOk' | 'checkingDisabled'> = {},
  ): Promise<Observed<DnsResponse>> {
    const normalized = name.replace(/\.$/, '').toLowerCase();
    const key = `dns:${type}:${normalized}:${flags.server ?? ''}:${flags.recursionDesired ?? true}:${flags.dnssecOk ?? false}:${flags.checkingDisabled ?? false}`;
    return this.memo(key, () =>
      observe(() => {
        this.spendDnsQuery();
        return this.net.dns({
          ...flags,
          name: normalized,
          type,
          timeoutMs: this.options.limits.dnsTimeoutMs,
          signal: this.signal,
        });
      }),
    );
  }

  tls(hostname: string): Promise<Observed<TlsHandshake>> {
    return this.memo(`tls:${hostname}`, () =>
      observe(() => {
        this.spendRequest();
        return this.net.tls({
          hostname,
          port: 443,
          timeoutMs: this.options.limits.requestTimeoutMs,
          signal: this.signal,
        });
      }),
    );
  }

  private spendRequest(): void {
    if (this.requestsUsed >= this.options.limits.maxRequests) {
      throw new NetError('capacity', 'This scan used up its request budget.');
    }
    this.requestsUsed += 1;
  }

  private spendDnsQuery(): void {
    if (this.dnsQueriesUsed >= this.options.limits.maxDnsQueries) {
      throw new NetError('capacity', 'This scan used up its DNS query budget.');
    }
    this.dnsQueriesUsed += 1;
  }
}
