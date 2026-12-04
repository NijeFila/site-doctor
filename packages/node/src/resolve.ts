import { NetError, type AddressExceptions, type DnsResponse } from '@site-doctor/core';
import type { DnsClient } from './dns-client.js';
import { toNetError } from './errors.js';
import { pinAddresses, type PinnedAddress, type ValidatedUrl } from './policy.js';

export interface Destination {
  hostname: string;
  /** Every address passed the policy. IPv4 first. */
  addresses: PinnedAddress[];
  source: 'dns' | 'override';
  /** Resolution time; absent for IP literals and overrides. */
  dnsMs?: number;
}

export interface ResolverDeps {
  dns: DnsClient;
  overrides: ReadonlyMap<string, readonly string[]>;
  addressExceptions: AddressExceptions | undefined;
}

/** Resolution gets at most this much of a request's budget, so a slow resolver is reported as a DNS timeout. */
const MAX_RESOLUTION_MS = 4000;

/**
 * Turns a validated hostname into the addresses we may connect to. Names are resolved once
 * per request against the configured resolvers (absolute names: no search domains, no hosts
 * file), and every address is checked before any connection is made.
 */
export async function resolveDestination(
  target: Pick<ValidatedUrl, 'hostname' | 'isIp'>,
  deps: ResolverDeps,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<Destination> {
  const { hostname } = target;
  if (target.isIp) {
    const addresses = pinAddresses(
      [hostname],
      deps.addressExceptions,
      (a, reason) => `The address ${a} is not allowed (${reason}).`,
    );
    return { hostname, addresses, source: 'dns' };
  }

  const override = deps.overrides.get(hostname);
  if (override !== undefined) {
    const addresses = pinAddresses(
      override,
      deps.addressExceptions,
      (a, reason) =>
        `The connect override for ${hostname} points to ${a}, which is not allowed (${reason}).`,
    );
    if (addresses.length === 0) {
      throw new NetError('dns_nodata', `The connect override for ${hostname} lists no addresses.`);
    }
    return { hostname, addresses, source: 'override' };
  }

  const started = performance.now();
  const found = await lookup(
    hostname,
    deps.dns,
    Math.min(MAX_RESOLUTION_MS, timeoutMs / 2),
    signal,
  );
  const dnsMs = performance.now() - started;
  const addresses = pinAddresses(
    found,
    deps.addressExceptions,
    (a, reason) => `${hostname} resolves to ${a}, which is not allowed (${reason}).`,
  );
  return { hostname, addresses, source: 'dns', dnsMs };
}

async function lookup(
  hostname: string,
  dns: DnsClient,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<string[]> {
  const settled = await Promise.allSettled(
    (['A', 'AAAA'] as const).map((type) => dns.query({ name: hostname, type, timeoutMs, signal })),
  );
  const responses: DnsResponse[] = [];
  const errors: NetError[] = [];
  for (const result of settled) {
    if (result.status === 'fulfilled') responses.push(result.value);
    else errors.push(toNetError(result.reason));
  }

  // The resolver follows CNAMEs; every address in either answer counts, so a rebinding
  // answer cannot hide behind the record type we did not ask about.
  const addresses = responses.flatMap((response) =>
    response.answers.flatMap((record) =>
      record.data.type === 'A' || record.data.type === 'AAAA' ? [record.data.address] : [],
    ),
  );
  if (addresses.length > 0) return addresses;

  const cancelled = errors.find((error) => error.code === 'aborted' || error.code === 'timeout');
  if (cancelled !== undefined) throw cancelled;
  const rcodes = responses.map((response) => response.rcode);
  if (rcodes.includes('NXDOMAIN')) {
    throw new NetError('dns_nxdomain', `${hostname} does not exist (NXDOMAIN).`, 'NXDOMAIN');
  }
  if (rcodes.includes('SERVFAIL')) {
    throw new NetError(
      'dns_servfail',
      `The resolver could not resolve ${hostname} (SERVFAIL).`,
      'SERVFAIL',
    );
  }
  if (rcodes.includes('REFUSED')) {
    throw new NetError(
      'dns_refused',
      `The resolver refused to resolve ${hostname} (REFUSED).`,
      'REFUSED',
    );
  }
  const other = rcodes.find((rcode) => rcode !== 'NOERROR');
  if (other !== undefined) {
    throw new NetError('dns_error', `The resolver answered ${other} for ${hostname}.`, other);
  }
  const transport = errors[0];
  if (transport !== undefined) throw transport;
  throw new NetError('dns_nodata', `${hostname} has no A or AAAA records.`);
}

/**
 * Up to two addresses to try: the first IPv4 address, then the first IPv6 address (or a
 * second address of the only family available). More attempts would multiply the time a
 * dead site holds a connection slot.
 */
export function connectCandidates(addresses: readonly PinnedAddress[]): PinnedAddress[] {
  const v4 = addresses.find((a) => a.family === 4);
  const v6 = addresses.find((a) => a.family === 6);
  if (v4 !== undefined && v6 !== undefined) return [v4, v6];
  return addresses.slice(0, 2);
}
