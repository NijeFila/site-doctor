import type { ScanContext } from '../../engine/context.js';
import { checkAddress, isIpLiteral } from '../../net/address-policy.js';
import type { ObservationError } from '../../net/observed.js';
import { registrableDomain } from '../../net/target.js';
import type { DnsResponse } from '../../net/types.js';
import { lookupState, recordsOf, txtValues } from '../shared/dns.js';

/** The domain the user asked about: mail for user@news.example.com is news.example.com's. */
export function mailDomain(ctx: ScanContext): string {
  return ctx.target.hostname;
}

/** Organizational domain for DMARC (RFC 7489 section 3.2): the registrable domain. */
export function organizationalDomain(domain: string): string {
  return registrableDomain(domain) ?? domain;
}

export interface MxHost {
  preference: number;
  exchange: string;
  addresses: string[];
  /** The exchange name is an alias, which RFC 2181 section 10.3 forbids. */
  isAlias: boolean;
}

export type MxFact =
  | { state: 'ok'; hosts: MxHost[]; response: DnsResponse }
  | { state: 'null-mx'; mixed: boolean; response: DnsResponse }
  | { state: 'none'; hasAddress: boolean; response: DnsResponse }
  | { state: 'nxdomain'; response: DnsResponse }
  | { state: 'servfail'; response: DnsResponse }
  | { state: 'error'; error: ObservationError };

async function hostAddresses(
  ctx: ScanContext,
  name: string,
): Promise<{ addresses: string[]; isAlias: boolean }> {
  const [a, aaaa] = await Promise.all([ctx.dns(name, 'A'), ctx.dns(name, 'AAAA')]);
  const addresses: string[] = [];
  let isAlias = false;
  for (const response of [a, aaaa]) {
    if (!response.ok) continue;
    addresses.push(...recordsOf(response.value, 'A').map((r) => r.data.address));
    addresses.push(...recordsOf(response.value, 'AAAA').map((r) => r.data.address));
    if (recordsOf(response.value, 'CNAME').some((r) => r.name === name.toLowerCase()))
      isAlias = true;
  }
  return { addresses, isAlias };
}

export function getMx(ctx: ScanContext): Promise<MxFact> {
  return ctx.memo('email:mx', async (): Promise<MxFact> => {
    const domain = mailDomain(ctx);
    const observed = await ctx.dns(domain, 'MX');
    if (!observed.ok) return { state: 'error', error: observed.error };
    const response = observed.value;
    const state = lookupState(response, 'MX');
    if (state === 'nxdomain') return { state, response };
    if (state === 'servfail') return { state, response };
    const records = recordsOf(response, 'MX');
    if (records.length === 0) {
      const a = await ctx.dns(domain, 'A');
      return { state: 'none', hasAddress: a.ok && recordsOf(a.value, 'A').length > 0, response };
    }
    // RFC 7505: a single MX of "." with preference 0 means "this domain accepts no mail".
    const isNull = (exchange: string) => exchange === '' || exchange === '.';
    if (records.some((r) => isNull(r.data.exchange))) {
      return { state: 'null-mx', mixed: records.length > 1, response };
    }
    const hosts = await Promise.all(
      records
        .map((r) => r.data)
        .sort((x, y) => x.preference - y.preference)
        .slice(0, 10)
        .map(async (mx): Promise<MxHost> => {
          if (isIpLiteral(mx.exchange)) return { ...mx, addresses: [], isAlias: false };
          return { ...mx, ...(await hostAddresses(ctx, mx.exchange)) };
        }),
    );
    return { state: 'ok', hosts, response };
  });
}

export function nonPublicAddresses(hosts: MxHost[]): string[] {
  return hosts.flatMap((host) => host.addresses.filter((ip) => !checkAddress(ip).allowed));
}

/** TXT values at a name, or the observation error. NXDOMAIN and NODATA both give []. */
export async function txtAt(
  ctx: ScanContext,
  name: string,
): Promise<{ values: string[]; response: DnsResponse } | { error: ObservationError }> {
  const observed = await ctx.dns(name, 'TXT');
  if (!observed.ok) return { error: observed.error };
  if (observed.value.rcode === 'SERVFAIL')
    return { error: { code: 'dns_servfail', message: `SERVFAIL for ${name}` } };
  return { values: txtValues(observed.value), response: observed.value };
}

/** Whether the domain declared it receives no mail (null MX). Unknown counts as false. */
export async function acceptsNoMail(ctx: ScanContext): Promise<boolean> {
  const mx = await getMx(ctx);
  return mx.state === 'null-mx' && !mx.mixed;
}
