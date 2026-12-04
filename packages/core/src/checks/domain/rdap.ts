import type { ScanContext } from '../../engine/context.js';
import type { ObservationError } from '../../net/observed.js';
import { followRedirects } from '../../net/redirects.js';

export const RDAP_BOOTSTRAP_URL = 'https://data.iana.org/rdap/dns.json';
const BOOTSTRAP_TTL_MS = 24 * 3600_000;
const MAX_RDAP_BYTES = 512 * 1024;
const RDAP_ACCEPT = 'application/rdap+json, application/json;q=0.8';

export interface RdapDomain {
  statuses: string[];
  registrar: string | null;
  events: { action: string; date: string }[];
  nameservers: string[];
  delegationSigned: boolean | null;
  server: string;
}

export type RdapFact =
  | { state: 'ok'; domain: RdapDomain }
  | { state: 'no-rdap'; tld: string }
  | { state: 'not-found'; server: string }
  | { state: 'error'; error: ObservationError | { code: 'internal'; message: string } };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function fetchJson(
  ctx: ScanContext,
  url: string,
): Promise<{ status: number; json: unknown } | { error: ObservationError }> {
  const chain = await followRedirects(ctx, url, {
    maxBodyBytes: MAX_RDAP_BYTES,
    accept: RDAP_ACCEPT,
    maxRedirects: 3,
  });
  if (chain.outcome === 'error' && chain.error !== undefined) return { error: chain.error };
  const final = chain.hops.at(-1);
  if (chain.outcome !== 'ok' || final === undefined)
    return { error: { code: 'protocol_error', message: 'RDAP redirects did not end' } };
  if (final.bodyTruncated)
    return { error: { code: 'too_large', message: 'RDAP response too large' } };
  try {
    const text = new TextDecoder().decode(final.body);
    return { status: final.status, json: text === '' ? null : (JSON.parse(text) as unknown) };
  } catch {
    return { status: final.status, json: null };
  }
}

/** IANA's bootstrap file maps TLDs to registry RDAP servers (RFC 9224). */
async function bootstrap(ctx: ScanContext): Promise<unknown[] | ObservationError> {
  const cached = ctx.adapter.cache?.get(RDAP_BOOTSTRAP_URL);
  if (Array.isArray(cached)) return cached;
  const fetched = await fetchJson(ctx, RDAP_BOOTSTRAP_URL);
  if ('error' in fetched) return fetched.error;
  if (fetched.status !== 200 || !isRecord(fetched.json) || !Array.isArray(fetched.json.services)) {
    return { code: 'protocol_error', message: 'Unexpected RDAP bootstrap file' };
  }
  ctx.adapter.cache?.set(RDAP_BOOTSTRAP_URL, fetched.json.services, BOOTSTRAP_TTL_MS);
  return fetched.json.services;
}

/** Longest matching entry: "co.uk" before "uk" if a registry ever lists both. */
export function serverFor(services: unknown[], domain: string): string | null {
  const labels = domain.toLowerCase().split('.');
  let best: { suffix: string; url: string } | null = null;
  for (const service of services) {
    if (!Array.isArray(service) || !Array.isArray(service[0]) || !Array.isArray(service[1]))
      continue;
    const urls = (service[1] as unknown[]).filter((u): u is string => typeof u === 'string');
    const url = urls.find((u) => u.startsWith('https://')) ?? urls[0];
    if (url === undefined) continue;
    for (const entry of service[0] as unknown[]) {
      if (typeof entry !== 'string') continue;
      const suffix = entry.toLowerCase();
      const matches = labels.slice(1).some((_, i) => labels.slice(i + 1).join('.') === suffix);
      if (matches && (best === null || suffix.length > best.suffix.length)) best = { suffix, url };
    }
  }
  if (best === null) return null;
  return best.url.endsWith('/') ? best.url : `${best.url}/`;
}

function registrarName(entities: unknown): string | null {
  if (!Array.isArray(entities)) return null;
  for (const entity of entities) {
    if (!isRecord(entity) || !Array.isArray(entity.roles) || !entity.roles.includes('registrar'))
      continue;
    const vcard = entity.vcardArray;
    if (Array.isArray(vcard) && Array.isArray(vcard[1])) {
      for (const property of vcard[1] as unknown[]) {
        if (Array.isArray(property) && property[0] === 'fn' && typeof property[3] === 'string')
          return property[3];
      }
    }
    if (typeof entity.handle === 'string') return entity.handle;
  }
  return null;
}

/** Reads only registration facts. Contact entities are skipped on purpose: they are personal data. */
export function parseRdapDomain(json: unknown, server: string): RdapDomain | null {
  if (!isRecord(json) || json.objectClassName !== 'domain') return null;
  const statuses = Array.isArray(json.status)
    ? json.status.filter((s): s is string => typeof s === 'string').map((s) => s.toLowerCase())
    : [];
  const events = Array.isArray(json.events)
    ? json.events.flatMap((event) =>
        isRecord(event) &&
        typeof event.eventAction === 'string' &&
        typeof event.eventDate === 'string'
          ? [{ action: event.eventAction.toLowerCase(), date: event.eventDate }]
          : [],
      )
    : [];
  const nameservers = Array.isArray(json.nameservers)
    ? json.nameservers.flatMap((ns) =>
        isRecord(ns) && typeof ns.ldhName === 'string'
          ? [ns.ldhName.toLowerCase().replace(/\.$/, '')]
          : [],
      )
    : [];
  const secure =
    isRecord(json.secureDNS) && typeof json.secureDNS.delegationSigned === 'boolean'
      ? json.secureDNS.delegationSigned
      : null;
  return {
    statuses,
    registrar: registrarName(json.entities),
    events,
    nameservers,
    delegationSigned: secure,
    server,
  };
}

export function getRdap(ctx: ScanContext, zone: string): Promise<RdapFact> {
  return ctx.memo(`rdap:${zone}`, async (): Promise<RdapFact> => {
    const services = await bootstrap(ctx);
    if (!Array.isArray(services)) return { state: 'error', error: services };
    const base = serverFor(services, zone);
    if (base === null) return { state: 'no-rdap', tld: zone.split('.').slice(1).join('.') };
    const url = `${base}domain/${zone}`;
    const fetched = await fetchJson(ctx, url);
    if ('error' in fetched) return { state: 'error', error: fetched.error };
    const server = new URL(base).hostname;
    if (fetched.status === 404) return { state: 'not-found', server };
    if (fetched.status !== 200)
      return {
        state: 'error',
        error: { code: 'protocol_error', message: `RDAP server answered HTTP ${fetched.status}` },
      };
    const domain = parseRdapDomain(fetched.json, server);
    if (domain === null)
      return {
        state: 'error',
        error: { code: 'protocol_error', message: 'Unexpected RDAP response' },
      };
    return { state: 'ok', domain };
  });
}
