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
  /** One check. Past it the check starts no new work; work it shares with others goes on. */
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

/** Observations and budgets of one scan, shared by the contexts of all its checks. */
interface Ledger {
  memos: Map<string, Promise<unknown>>;
  requests: number;
  dnsQueries: number;
}

const OUT_OF_TIME = 'The check ran out of time.';

/**
 * Per-scan state shared by all checks. Facts (a fetched page, a DNS answer) are computed
 * once and memoised, so ten checks reading the homepage cause one request.
 */
export class ScanContext {
  readonly target: ScanTarget;
  readonly options: ResolvedScanOptions;
  /** Aborts when the scan ends and, in the context of one check, when that check runs out of time. */
  readonly signal: AbortSignal;
  private readonly net: NetworkAdapter;
  private readonly clock: () => Date;
  private scanSignal: AbortSignal;
  private ledger: Ledger = { memos: new Map(), requests: 0, dnsQueries: 0 };
  private deadline: AbortSignal | undefined;
  private computing = 0;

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
    this.scanSignal = signal;
    this.clock = clock;
  }

  /**
   * The context one check runs with. It shares observations and budgets with the scan. Once
   * `deadline` aborts, the check starts no new work: requests come back `aborted` and `memo`
   * rejects keys that have no value yet. A memo computation it started keeps going, since
   * other checks may be waiting for it, and while one runs the context cannot tell its
   * requests from the check's own, so it lets them all through.
   */
  forCheck(deadline: AbortSignal): ScanContext {
    const view = new ScanContext(
      this.target,
      this.net,
      this.options,
      AbortSignal.any([this.scanSignal, deadline]),
      this.clock,
    );
    view.scanSignal = this.scanSignal;
    view.ledger = this.ledger;
    view.deadline = deadline;
    return view;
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
    if (this.refuses(key)) {
      const refused = Promise.reject(new NetError('aborted', OUT_OF_TIME));
      // Also handled here, so a caller that never awaits it cannot cause an unhandled rejection.
      refused.catch(() => undefined);
      return refused;
    }
    return this.remember(key, async () => {
      this.computing += 1;
      try {
        return await compute();
      } finally {
        this.computing -= 1;
      }
    });
  }

  /** One HTTP request without following redirects. Memoised by method, URL, limits and timeout. */
  http(
    request: Omit<HttpRequest, 'timeoutMs' | 'signal'> & { timeoutMs?: number },
  ): Promise<Observed<HttpResponse>> {
    const timeoutMs = request.timeoutMs ?? this.options.limits.requestTimeoutMs;
    const key = `http:${request.method}:${request.maxBodyBytes}:${request.accept ?? ''}:${timeoutMs}:${request.url}`;
    return this.observation(key, () => {
      this.spendRequest();
      return this.net.http({ ...request, timeoutMs, signal: this.scanSignal });
    });
  }

  dns(
    name: string,
    type: RecordType,
    flags: Pick<DnsQuery, 'server' | 'recursionDesired' | 'dnssecOk' | 'checkingDisabled'> = {},
  ): Promise<Observed<DnsResponse>> {
    const normalized = name.replace(/\.$/, '').toLowerCase();
    const key = `dns:${type}:${normalized}:${flags.server ?? ''}:${flags.recursionDesired ?? true}:${flags.dnssecOk ?? false}:${flags.checkingDisabled ?? false}`;
    return this.observation(key, () => {
      this.spendDnsQuery();
      return this.net.dns({
        ...flags,
        name: normalized,
        type,
        timeoutMs: this.options.limits.dnsTimeoutMs,
        signal: this.scanSignal,
      });
    });
  }

  tls(hostname: string): Promise<Observed<TlsHandshake>> {
    return this.observation(`tls:${hostname}`, () => {
      this.spendRequest();
      return this.net.tls({
        hostname,
        port: 443,
        timeoutMs: this.options.limits.requestTimeoutMs,
        signal: this.scanSignal,
      });
    });
  }

  private remember<T>(key: string, compute: () => Promise<T>): Promise<T> {
    let pending = this.ledger.memos.get(key) as Promise<T> | undefined;
    if (pending === undefined) {
      pending = compute();
      this.ledger.memos.set(key, pending);
    }
    return pending;
  }

  /**
   * A request shared through the memo table. It is bound to the scan rather than to the check
   * that asked first, because any other check may come to rely on the answer.
   */
  private observation<T>(key: string, request: () => Promise<T>): Promise<Observed<T>> {
    if (this.refuses(key))
      return Promise.resolve<Observed<T>>({
        ok: false,
        error: { code: 'aborted', message: OUT_OF_TIME },
      });
    return this.remember(key, () => observe(request));
  }

  /** Whether `key` would be new work for a check that has run out of time. */
  private refuses(key: string): boolean {
    return this.deadline?.aborted === true && this.computing === 0 && !this.ledger.memos.has(key);
  }

  private spendRequest(): void {
    if (this.ledger.requests >= this.options.limits.maxRequests) {
      throw new NetError('capacity', 'This scan used up its request budget.');
    }
    this.ledger.requests += 1;
  }

  private spendDnsQuery(): void {
    if (this.ledger.dnsQueries >= this.options.limits.maxDnsQueries) {
      throw new NetError('capacity', 'This scan used up its DNS query budget.');
    }
    this.ledger.dnsQueries += 1;
  }
}
