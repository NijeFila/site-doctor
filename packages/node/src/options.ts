import dns from 'node:dns';
import { isIP } from 'node:net';
import {
  DEFAULT_URL_POLICY,
  VERSION,
  checkAddress,
  type AddressExceptions,
  type UrlPolicy,
} from '@site-doctor/core';
import { parseDnsEndpoint } from './dns-endpoint.js';

export interface NodeAdapterLimits {
  /** HTTP requests and TLS handshakes in flight at once, across all callers. Default 32. */
  maxConcurrent: number;
  /** Requests waiting for a free slot. Beyond this they fail with `capacity` (`queue-full`). Default 200. */
  maxQueue: number;
  /** HTTP requests plus TLS handshakes per target hostname per minute (token bucket). Default 30. */
  perHostPerMinute: number;
  /** Response header bytes. Larger headers fail with `too_large`. Default 32 KiB. */
  maxHeaderBytes: number;
  /** Body bytes read from the wire per response, before decompression. Default 10 MiB. */
  maxTransferBytes: number;
  /** TCP connect timeout per address attempt. Default 5000 ms. */
  connectTimeoutMs: number;
}

export interface CircuitBreakerOptions {
  /** Consecutive connect-level failures that open the circuit for a hostname. Default 5. */
  failureThreshold: number;
  /** How long an open circuit fails fast before one more attempt is let through. Default 60 s. */
  cooldownMs: number;
}

export interface NodeAdapterOptions {
  /** Where the measurements come from, shown in reports. Default `self-hosted`. */
  vantage?: string;
  /** User-Agent for every request. Default `SiteDoctor/<version> (+https://github.com/NijeFila/site-doctor)`. */
  userAgent?: string;
  /**
   * Recursive resolvers, tried in order. Default: the system resolvers from `dns.getServers()`
   * (ports dropped), or 1.1.1.1 and 8.8.8.8 when there are none. These are trusted operator
   * choices and are not subject to the address policy. Entries may carry a port
   * (`127.0.0.1:5353`, `[::1]:5353`) for tests and local setups.
   */
  resolvers?: string[];
  /** Ports and schemes for HTTP and TLS. Default: ports 80 and 443. */
  urlPolicy?: UrlPolicy;
  /** Address ranges allowed despite the policy (tests, private self-hosted monitoring). Default none. */
  addressExceptions?: AddressExceptions;
  /**
   * Hostname to addresses used instead of DNS, like `curl --connect-to`, for testing a server
   * before a DNS change. The addresses still go through the address policy.
   */
  connectOverrides?: Record<string, string[]>;
  limits?: Partial<NodeAdapterLimits>;
  circuitBreaker?: Partial<CircuitBreakerOptions>;
  /** Extra trust anchors added to the built-in CA list (PEM). */
  tls?: { ca?: string | string[] };
  /** API keys for the optional PageSpeed Insights and CrUX services. */
  performance?: { pageSpeedApiKey?: string; cruxApiKey?: string };
  /** Clock for rate limits, the circuit breaker and the cache (milliseconds). Default `Date.now`. */
  now?: () => number;
}

export const DEFAULT_ADAPTER_LIMITS: NodeAdapterLimits = {
  maxConcurrent: 32,
  maxQueue: 200,
  perHostPerMinute: 30,
  maxHeaderBytes: 32 * 1024,
  maxTransferBytes: 10 * 1024 * 1024,
  connectTimeoutMs: 5000,
};

export const DEFAULT_CIRCUIT_BREAKER: CircuitBreakerOptions = {
  failureThreshold: 5,
  cooldownMs: 60_000,
};

const FALLBACK_RESOLVERS = ['1.1.1.1', '8.8.8.8'];

export interface AdapterConfig {
  vantage: string;
  userAgent: string;
  resolvers: string[];
  urlPolicy: UrlPolicy;
  addressExceptions: AddressExceptions | undefined;
  /** Keys are lower-case hostnames without a trailing dot. */
  overrides: ReadonlyMap<string, readonly string[]>;
  limits: NodeAdapterLimits;
  circuitBreaker: CircuitBreakerOptions;
  extraCa: string[];
  pageSpeedApiKey: string | undefined;
  cruxApiKey: string | undefined;
  now: () => number;
}

export function defaultUserAgent(): string {
  return `SiteDoctor/${VERSION} (+https://github.com/NijeFila/site-doctor)`;
}

function systemResolvers(): string[] {
  const servers = dns.getServers().map((entry) => parseDnsEndpoint(entry).address);
  return servers.length > 0 ? servers : FALLBACK_RESOLVERS;
}

export function normalizeHostname(hostname: string): string {
  const lower = hostname.trim().toLowerCase();
  return lower.endsWith('.') ? lower.slice(0, -1) : lower;
}

function assertCidr(cidr: string): void {
  const [address = '', prefix = '', ...rest] = cidr.split('/');
  const family = isIP(address);
  const valid =
    rest.length === 0 &&
    family !== 0 &&
    /^\d{1,3}$/.test(prefix) &&
    Number(prefix) <= (family === 4 ? 32 : 128);
  if (!valid) throw new TypeError(`"${cidr}" is not a valid CIDR range.`);
}

export function resolveConfig(options: NodeAdapterOptions): AdapterConfig {
  const resolvers = options.resolvers ?? systemResolvers();
  if (resolvers.length === 0) throw new TypeError('At least one resolver is required.');
  // Fail at construction on a malformed resolver rather than on the first query.
  resolvers.forEach((entry) => parseDnsEndpoint(entry));

  options.addressExceptions?.cidrs.forEach(assertCidr);
  const overrides = new Map<string, string[]>();
  for (const [hostname, addresses] of Object.entries(options.connectOverrides ?? {})) {
    const trimmed = addresses.map((address) => address.trim());
    // An override is operator configuration: a disallowed address is a setup error, and
    // reporting it per request would blame the scanned site for it.
    for (const address of trimmed) {
      const verdict = checkAddress(address, options.addressExceptions);
      if (!verdict.allowed) {
        throw new TypeError(
          `Connect override for ${hostname}: ${address} is not allowed (${verdict.reason}).`,
        );
      }
    }
    overrides.set(normalizeHostname(hostname), trimmed);
  }

  const ca = options.tls?.ca;
  return {
    vantage: options.vantage ?? 'self-hosted',
    userAgent: options.userAgent ?? defaultUserAgent(),
    resolvers,
    urlPolicy: options.urlPolicy ?? DEFAULT_URL_POLICY,
    addressExceptions: options.addressExceptions,
    overrides,
    limits: { ...DEFAULT_ADAPTER_LIMITS, ...options.limits },
    circuitBreaker: { ...DEFAULT_CIRCUIT_BREAKER, ...options.circuitBreaker },
    extraCa: ca === undefined ? [] : Array.isArray(ca) ? ca : [ca],
    pageSpeedApiKey: options.performance?.pageSpeedApiKey,
    cruxApiKey: options.performance?.cruxApiKey,
    now: options.now ?? Date.now,
  };
}
