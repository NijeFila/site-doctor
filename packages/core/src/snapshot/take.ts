import { getDocument } from '../checks/shared/document.js';
import { formatRecordData, lookupState } from '../checks/shared/dns.js';
import { contentType } from '../checks/shared/page.js';
import { getRobotsTxt, indexingDirectives } from '../checks/shared/robots.js';
import {
  DEFAULT_LIMITS,
  DEFAULT_PUBLIC_RESOLVERS,
  ScanContext,
  type ScanLimits,
} from '../engine/context.js';
import { linksWithRel, metaContent } from '../parsers/html.js';
import { evaluateRobots } from '../parsers/robots.js';
import { parseTarget, registrableDomain } from '../net/target.js';
import type { DnsRecordData, NetworkAdapter, RecordType } from '../net/types.js';
import { VERSION } from '../version.js';
import {
  SNAPSHOT_SCHEMA,
  SNAPSHOT_SCHEMA_VERSION,
  type DnsObservation,
  type PageObservation,
  type RobotsObservation,
  type Snapshot,
  type TlsObservation,
} from './types.js';

export interface SnapshotOptions {
  /** Pages to record besides the start URL. Same registrable domain only; at most 25. */
  urls?: string[];
  dkimSelectors?: string[];
  label?: string;
  limits?: Partial<ScanLimits>;
  signal?: AbortSignal;
  now?: () => Date;
}

export const MAX_SNAPSHOT_URLS = 25;
const PAGE_CONCURRENCY = 3;

/** The snapshot did not finish within its time limit; nothing usable was produced. */
export class SnapshotTimeoutError extends Error {
  readonly code = 'timeout';
  constructor(readonly timeoutMs: number) {
    super(`The snapshot did not finish within ${Math.round(timeoutMs / 1000)} seconds.`);
    this.name = 'SnapshotTimeoutError';
  }
}

async function sha256(bytes: Uint8Array): Promise<string> {
  // A copy gives an ArrayBuffer-backed view, which every runtime's digest() accepts.
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function observeDns(
  ctx: ScanContext,
  name: string,
  type: RecordType,
): Promise<DnsObservation> {
  const observed = await ctx.dns(name, type);
  if (!observed.ok) return { state: 'error', values: [], ttl: null, error: observed.error.code };
  const state = lookupState(observed.value, type as DnsRecordData['type']);
  const records = observed.value.answers.filter((r) => r.data.type === type);
  const base: DnsObservation = {
    state:
      state === 'answer'
        ? 'answer'
        : state === 'nodata' || state === 'nxdomain' || state === 'servfail'
          ? state
          : 'error',
    values: records
      .map((r) =>
        r.data.type === 'SOA' ? `${r.data.mname} ${r.data.rname}` : formatRecordData(r.data),
      )
      .sort(),
    ttl: records.length === 0 ? null : Math.min(...records.map((r) => r.ttl)),
  };
  return state === 'refused' || state === 'other'
    ? { ...base, state: 'error', error: observed.value.rcode }
    : base;
}

async function observePage(ctx: ScanContext, url: string): Promise<PageObservation> {
  const fact = await getDocument(ctx, url);
  const chain = fact.chain.hops.map((hop) => ({ status: hop.status, url: hop.url }));
  const final = fact.chain.outcome === 'ok' ? fact.chain.hops.at(-1) : undefined;
  const empty = {
    title: null,
    description: null,
    canonical: null,
    noindex: null,
    hreflang: [],
    h1: null,
  };
  if (final === undefined) {
    return {
      url,
      state: 'error',
      error: fact.chain.error?.code ?? fact.chain.outcome,
      chain,
      finalUrl: null,
      status: null,
      contentType: null,
      bodySha256: null,
      bytes: null,
      ...empty,
    };
  }
  const page: PageObservation = {
    url,
    state: 'ok',
    chain,
    finalUrl: final.url,
    status: final.status,
    contentType: contentType(final) || null,
    bodySha256: await sha256(final.body),
    bytes: final.body.length,
    ...empty,
  };
  if (!fact.ok) return { ...page, noindex: indexingDirectives(null, final, 'googlebot').noindex };
  const canonical = linksWithRel(fact.doc, 'canonical')[0]?.href;
  return {
    ...page,
    title: fact.doc.titles[0] ?? null,
    description: metaContent(fact.doc, 'description'),
    canonical: canonical === undefined ? null : new URL(canonical, final.url).toString(),
    noindex: indexingDirectives(fact.doc, final, 'googlebot').noindex,
    hreflang: fact.doc.links
      .filter((l) => l.rel.includes('alternate') && l.hreflang !== null)
      .map((l) => `${l.hreflang ?? ''} ${new URL(l.href, final.url).toString()}`)
      .sort(),
    h1: fact.doc.headings.find((h) => h.level === 1)?.text ?? null,
  };
}

async function observeTls(ctx: ScanContext): Promise<TlsObservation> {
  const handshake = await ctx.tls(ctx.target.hostname);
  if (!handshake.ok) {
    return {
      state: 'error',
      error: handshake.error.detail ?? handshake.error.code,
      trusted: null,
      hostnameMatches: null,
      issuer: null,
      subjectAltNames: [],
      notAfter: null,
      fingerprintSha256: null,
      protocol: null,
    };
  }
  const leaf = handshake.value.chain[0];
  return {
    state: 'ok',
    trusted: handshake.value.chainTrusted,
    hostnameMatches: handshake.value.hostnameMatches,
    issuer: leaf?.issuer ?? null,
    subjectAltNames: [...(leaf?.subjectAltNames ?? [])].sort(),
    notAfter: leaf?.notAfter ?? null,
    fingerprintSha256: leaf?.fingerprintSha256 ?? null,
    protocol: handshake.value.protocol,
  };
}

async function observeRobots(ctx: ScanContext, origin: string): Promise<RobotsObservation> {
  const fact = await getRobotsTxt(ctx, origin);
  switch (fact.state) {
    case 'ok':
      return {
        state: 'ok',
        status: fact.response.status,
        googlebotRootAllowed: evaluateRobots(fact.robots, 'Googlebot', '/').allowed,
        sitemaps: [...fact.robots.sitemaps].sort(),
      };
    case 'unavailable':
      return { state: 'none', status: fact.status, googlebotRootAllowed: true, sitemaps: [] };
    case 'unreachable':
      return {
        state: 'blocked-error',
        status: fact.status,
        googlebotRootAllowed: false,
        sitemaps: [],
      };
    case 'unknown':
      return { state: 'error', status: null, googlebotRootAllowed: null, sitemaps: [] };
  }
}

/**
 * Records the public technical state of a site: DNS, start page and selected pages,
 * certificate, robots.txt and mail-related records. Two snapshots taken before and after a
 * migration can be compared with compareSnapshots().
 */
export async function takeSnapshot(
  input: string,
  net: NetworkAdapter,
  options: SnapshotOptions = {},
): Promise<Snapshot> {
  const target = parseTarget(input, 'site');
  const clock = options.now ?? (() => new Date());
  const selectors = [
    ...new Set((options.dkimSelectors ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean)),
  ].slice(0, 5);
  const limits = {
    ...DEFAULT_LIMITS,
    maxRequests: 120,
    totalTimeoutMs: 90_000,
    ...options.limits,
  };
  // The whole snapshot has one deadline, like a scan. Without it a slow site could keep a
  // server slot busy for as long as its pages times the per-request timeout.
  const deadline = AbortSignal.timeout(limits.totalTimeoutMs);
  const signal =
    options.signal === undefined ? deadline : AbortSignal.any([options.signal, deadline]);
  // A snapshot cut short would compare as a list of failures that never happened, so it is
  // abandoned as a whole, checked after each stage.
  const stopIfCut = () => {
    if (options.signal?.aborted === true)
      throw new DOMException('The snapshot was cancelled.', 'AbortError');
    if (deadline.aborted) throw new SnapshotTimeoutError(limits.totalTimeoutMs);
  };
  const ctx = new ScanContext(
    target,
    net,
    {
      profile: 'site',
      locale: 'en',
      dkimSelectors: selectors,
      extraUrls: [],
      expectations: {},
      publicResolvers: DEFAULT_PUBLIC_RESOLVERS,
      limits,
    },
    signal,
    clock,
  );

  const { hostname, domain } = target;
  const www = hostname === domain ? `www.${domain}` : hostname === `www.${domain}` ? domain : null;
  const queries: [string, RecordType][] = [
    [hostname, 'A'],
    [hostname, 'AAAA'],
    [hostname, 'CNAME'],
    [domain, 'NS'],
    [domain, 'SOA'],
    [domain, 'MX'],
    [domain, 'TXT'],
    [domain, 'CAA'],
    [domain, 'DS'],
    [`_dmarc.${domain}`, 'TXT'],
    [`_mta-sts.${domain}`, 'TXT'],
    [`_smtp._tls.${domain}`, 'TXT'],
    ...(www === null
      ? []
      : ([
          [www, 'A'],
          [www, 'AAAA'],
          [www, 'CNAME'],
        ] as [string, RecordType][])),
    ...selectors.map((s): [string, RecordType] => [`${s}._domainkey.${domain}`, 'TXT']),
  ];
  const dns: Snapshot['dns'] = {};
  await Promise.all(
    queries.map(async ([name, type]) => {
      const observation = await observeDns(ctx, name, type);
      (dns[name] ??= {})[type] = observation;
    }),
  );
  stopIfCut();

  const start = target.url.toString();
  const extra = (options.urls ?? [])
    .map((u) => {
      try {
        return new URL(u, start).toString();
      } catch {
        return null;
      }
    })
    .filter(
      (u): u is string =>
        u !== null && registrableDomain(new URL(u).hostname) === registrableDomain(hostname),
    );
  const urls = [...new Set([start, ...extra])].slice(0, MAX_SNAPSHOT_URLS + 1);
  // A few pages at a time: quicker than one by one, still gentle on the site.
  const pages: PageObservation[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(PAGE_CONCURRENCY, urls.length) }, async () => {
      while (next < urls.length) {
        const index = next++;
        pages[index] = await observePage(ctx, urls[index] as string);
      }
    }),
  );
  stopIfCut();

  const startFinal = pages[0]?.finalUrl ?? start;
  const [tls, robots] = await Promise.all([
    observeTls(ctx),
    observeRobots(ctx, new URL(startFinal).origin),
  ]);
  stopIfCut();

  const description = net.describe();
  const environment: Snapshot['environment'] = {
    vantage: description.vantage,
    resolvers: description.resolvers,
  };
  if (description.addressOverrides !== undefined)
    environment.addressOverrides = description.addressOverrides;

  return {
    schema: SNAPSHOT_SCHEMA,
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    tool: { name: 'site-doctor', version: VERSION },
    id: crypto.randomUUID(),
    createdAt: clock().toISOString(),
    label: options.label ?? null,
    target: { input: target.input, hostname, domain },
    environment,
    dns,
    pages,
    tls,
    robots,
    dkimSelectors: selectors,
  };
}
