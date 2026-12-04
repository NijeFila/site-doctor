import tls from 'node:tls';
import {
  NetError,
  type AdapterDescription,
  type DnsQuery,
  type HttpRequest,
  type NetworkAdapter,
  type TlsRequest,
} from '@site-doctor/core';
import { MemoryCache } from './cache.js';
import { createDnsClient } from './dns-client.js';
import { RequestGate } from './gate.js';
import { fetchPinned, type HttpDeps } from './http-fetch.js';
import { resolveConfig, type NodeAdapterOptions } from './options.js';
import { createPerformanceServices } from './performance.js';
import { validateTlsTarget, validateUrl } from './policy.js';
import { probeTls } from './tls-probe.js';

export type NodeAdapter = NetworkAdapter & {
  cache: MemoryCache;
  /** Rejects queued requests and refuses new ones. In-flight requests finish on their own deadlines. */
  close(): void;
};

/**
 * The production NetworkAdapter. Every HTTP request and TLS handshake is validated against
 * the URL and address policies after resolution, connected to the exact address that was
 * checked, and bounded in time, size and rate.
 */
export function createNodeAdapter(options: NodeAdapterOptions = {}): NodeAdapter {
  const config = resolveConfig(options);
  const dns = createDnsClient(
    config.addressExceptions === undefined
      ? { resolvers: config.resolvers }
      : { resolvers: config.resolvers, addressExceptions: config.addressExceptions },
  );
  const gate = new RequestGate(config);
  // Node replaces its built-in CA list when `ca` is given, so extra anchors are appended to it.
  const secureContext =
    config.extraCa.length > 0
      ? tls.createSecureContext({ ca: [...tls.rootCertificates, ...config.extraCa] })
      : undefined;
  const deps: HttpDeps = {
    dns,
    overrides: config.overrides,
    addressExceptions: config.addressExceptions,
    userAgent: config.userAgent,
    maxHeaderBytes: config.limits.maxHeaderBytes,
    maxTransferBytes: config.limits.maxTransferBytes,
    connectTimeoutMs: config.limits.connectTimeoutMs,
    secureContext,
  };
  const performance = createPerformanceServices({
    pageSpeedApiKey: config.pageSpeedApiKey,
    cruxApiKey: config.cruxApiKey,
    userAgent: config.userAgent,
  });
  const cache = new MemoryCache({ now: config.now });
  let closed = false;

  function ensureOpen(): void {
    if (closed) throw new NetError('aborted', 'The adapter is closed.');
  }

  const adapter: NodeAdapter = {
    async http(request: HttpRequest) {
      ensureOpen();
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        throw new NetError(
          'invalid_url',
          `Only GET and HEAD requests are allowed, not ${String(request.method)}.`,
          'method',
        );
      }
      const target = validateUrl(request.url, config.urlPolicy);
      return gate.run(
        {
          host: target.hostname,
          timeoutMs: request.timeoutMs,
          signal: request.signal,
          timeoutMessage: `No complete response from ${target.hostname} within ${request.timeoutMs} ms.`,
        },
        (deadline) => fetchPinned(target, request, deps, deadline),
      );
    },

    async tls(request: TlsRequest) {
      ensureOpen();
      const target = validateTlsTarget(request.hostname, request.port, config.urlPolicy);
      return gate.run(
        {
          host: target.hostname,
          timeoutMs: request.timeoutMs,
          signal: request.signal,
          timeoutMessage: `The TLS handshake with ${target.hostname} did not finish within ${request.timeoutMs} ms.`,
        },
        (deadline) => probeTls(target, request.timeoutMs, deps, deadline),
      );
    },

    async dns(query: DnsQuery) {
      ensureOpen();
      return dns.query(query);
    },

    describe(): AdapterDescription {
      const description: AdapterDescription = {
        vantage: config.vantage,
        userAgent: config.userAgent,
        resolvers: [...config.resolvers],
      };
      if (config.overrides.size > 0) {
        description.addressOverrides = Object.fromEntries(
          [...config.overrides].map(([host, addresses]) => [host, [...addresses]]),
        );
      }
      return description;
    },

    cache,

    close() {
      closed = true;
      gate.close();
      cache.clear();
    },
  };
  if (performance !== undefined) adapter.performance = performance;
  return adapter;
}
