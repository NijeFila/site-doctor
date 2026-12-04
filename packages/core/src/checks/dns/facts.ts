import { parse as parseDomain } from 'tldts';
import type { ScanContext } from '../../engine/context.js';
import type { Observed } from '../../net/observed.js';
import type { DnsResponse } from '../../net/types.js';
import { lookupState, recordsOf, type LookupState } from '../shared/dns.js';

/**
 * The zone that is actually registered and delegated: the ICANN registrable domain.
 * For blog.example.co.uk that is example.co.uk; for user.github.io it is github.io,
 * because github.io (not the user) operates the nameservers.
 */
export function registeredZone(hostname: string): { zone: string; parent: string } | null {
  const parsed = parseDomain(hostname);
  if (parsed.domain === null || parsed.publicSuffix === null || parsed.isIcann !== true)
    return null;
  return { zone: parsed.domain, parent: parsed.publicSuffix };
}

export interface NameserverInfo {
  name: string;
  addresses: string[];
}

export type NameserverFact =
  | { state: 'ok'; zone: string; nameservers: NameserverInfo[]; response: DnsResponse }
  | { state: Exclude<LookupState, 'answer'>; zone: string; response: DnsResponse }
  | { state: 'error'; zone: string; observed: Observed<DnsResponse> & { ok: false } }
  | { state: 'no-zone' };

async function addressesOf(ctx: ScanContext, name: string): Promise<string[]> {
  const [a, aaaa] = await Promise.all([ctx.dns(name, 'A'), ctx.dns(name, 'AAAA')]);
  const out: string[] = [];
  if (a.ok) out.push(...recordsOf(a.value, 'A').map((r) => r.data.address));
  if (aaaa.ok) out.push(...recordsOf(aaaa.value, 'AAAA').map((r) => r.data.address));
  return out;
}

/** NS records of the registered zone with the addresses of each nameserver. */
export function getNameservers(ctx: ScanContext): Promise<NameserverFact> {
  return ctx.memo('dns:nameservers', async (): Promise<NameserverFact> => {
    const registered = registeredZone(ctx.target.hostname);
    if (registered === null) return { state: 'no-zone' };
    const { zone } = registered;
    const observed = await ctx.dns(zone, 'NS');
    if (!observed.ok) return { state: 'error', zone, observed };
    const state = lookupState(observed.value, 'NS');
    if (state !== 'answer') return { state, zone, response: observed.value };
    const names = [...new Set(recordsOf(observed.value, 'NS').map((r) => r.data.target))].sort();
    const nameservers = await Promise.all(
      names.map(async (name) => ({ name, addresses: await addressesOf(ctx, name) })),
    );
    return { state: 'ok', zone, nameservers, response: observed.value };
  });
}

export function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a.map((v) => v.toLowerCase().replace(/\.$/, '')));
  const right = new Set(b.map((v) => v.toLowerCase().replace(/\.$/, '')));
  return left.size === right.size && [...left].every((v) => right.has(v));
}

export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/\.$/, '');
}
