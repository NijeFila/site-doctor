import { defineCheck, outcome, type EvidenceInput } from '../../engine/check.js';
import { headerValue, headerValues } from '../../net/redirects.js';
import { toObservationError } from '../../net/observed.js';
import type { CruxRecord, HttpResponse, PageSpeedSummary } from '../../net/types.js';
import { errorEvidence } from '../shared/failures.js';
import { getMainPage, isHtml } from '../shared/page.js';

const NETWORK_SOURCE = (vantage: string) => [
  { kind: 'http', detail: `one request from ${vantage}` },
];

/** web.dev thresholds for time to first byte: good up to 0.8 s, poor above 1.8 s. */
const TTFB_GOOD_MS = 800;
const TTFB_POOR_MS = 1800;

export const serverResponse = defineCheck({
  id: 'performance.server-response',
  category: 'performance',
  profiles: ['site'],
  async run(ctx) {
    const chain = await getMainPage(ctx);
    const final = chain.outcome === 'ok' ? chain.hops.at(-1) : undefined;
    if (final === undefined || final.status >= 400)
      return outcome.other('no-page', 'not_applicable');
    const { timings } = final;
    const redirectMs = chain.hops.slice(0, -1).reduce((sum, hop) => sum + hop.timings.totalMs, 0);
    const params = {
      ttfbMs: Math.round(timings.ttfbMs),
      totalMs: Math.round(timings.totalMs),
      redirectMs: Math.round(redirectMs),
      redirects: chain.hops.length - 1,
    };
    const evidence: EvidenceInput[] = [
      {
        type: 'table',
        key: 'timings',
        columns: ['phase', 'ms'],
        rows: [
          { phase: 'redirects', ms: Math.round(redirectMs) },
          { phase: 'dns', ms: timings.dnsMs === undefined ? null : Math.round(timings.dnsMs) },
          {
            phase: 'connect',
            ms: timings.connectMs === undefined ? null : Math.round(timings.connectMs),
          },
          { phase: 'tls', ms: timings.tlsMs === undefined ? null : Math.round(timings.tlsMs) },
          { phase: 'ttfb', ms: Math.round(timings.ttfbMs) },
          { phase: 'total', ms: Math.round(timings.totalMs) },
        ],
      },
      { type: 'fact', key: 'remote_address', value: final.remoteAddress },
    ];
    const extra = { params, evidence, sources: NETWORK_SOURCE(ctx.adapter.describe().vantage) };
    if (timings.ttfbMs > TTFB_POOR_MS) return outcome.warn('slow', 'medium', extra);
    if (timings.ttfbMs > TTFB_GOOD_MS) return outcome.warn('needs-improvement', 'low', extra);
    return outcome.pass('fast', extra);
  },
});

export const compression = defineCheck({
  id: 'performance.compression',
  category: 'performance',
  profiles: ['site'],
  async run(ctx) {
    const chain = await getMainPage(ctx);
    const final = chain.outcome === 'ok' ? chain.hops.at(-1) : undefined;
    if (final === undefined || final.status >= 400 || !isHtml(final))
      return outcome.other('no-page', 'not_applicable');
    const encoding = (headerValue(final, 'content-encoding') ?? '').trim().toLowerCase();
    const params = {
      encoding,
      transferKb: Math.round(final.transferBytes / 102.4) / 10,
      htmlKb: Math.round(final.body.length / 102.4) / 10,
    };
    const extra = {
      params,
      evidence: [
        {
          type: 'fact' as const,
          key: 'content_encoding',
          value: encoding === '' ? null : encoding,
        },
        { type: 'fact' as const, key: 'transfer_bytes', value: final.transferBytes },
        { type: 'fact' as const, key: 'html_bytes', value: final.body.length },
      ],
      sources: NETWORK_SOURCE(ctx.adapter.describe().vantage),
    };
    if (encoding !== '' && encoding !== 'identity') return outcome.pass('compressed', extra);
    if (final.body.length < 1024) return outcome.pass('tiny', extra);
    return outcome.warn('uncompressed', 'low', extra);
  },
});

export const htmlSize = defineCheck({
  id: 'performance.html-size',
  category: 'performance',
  profiles: ['site'],
  async run(ctx) {
    const chain = await getMainPage(ctx);
    const final = chain.outcome === 'ok' ? chain.hops.at(-1) : undefined;
    if (final === undefined || final.status >= 400 || !isHtml(final))
      return outcome.other('no-page', 'not_applicable');
    const params = {
      kb: Math.round(final.body.length / 1024),
      limitKb: Math.round(ctx.options.limits.maxPageBytes / 1024),
    };
    const extra = { params, sources: NETWORK_SOURCE(ctx.adapter.describe().vantage) };
    if (final.bodyTruncated) return outcome.warn('very-large', 'medium', extra);
    if (final.body.length > 512 * 1024) return outcome.warn('large', 'low', extra);
    return outcome.pass('ok', extra);
  },
});

function cacheDirectives(value: string): Map<string, string> {
  return new Map(
    value
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean)
      .map((part) => {
        const [key = '', arg = ''] = part.split('=');
        return [key.trim(), arg.trim().replace(/^"|"$/g, '')] as const;
      }),
  );
}

/**
 * Cookies that CDNs and load balancers add at the edge, after their cache: Cloudflare bot
 * management and load balancing, AWS load balancers, Akamai and Imperva bot protection.
 * They are not stored with the cached page, so they do not leak between visitors.
 */
const EDGE_COOKIE =
  /^(__cf_bm|_cfuvid|cf_clearance|__cflb|AWSALB\w*|AWSELB\w*|ak_bmsc|bm_sv|bm_sz|bm_mi|_abck|visid_incap_\w+|incap_ses_\w+|nlbi_\w+)$/;

function originCookies(response: HttpResponse): string[] {
  return headerValues(response, 'set-cookie')
    .map((header) => header.split('=')[0]?.trim() ?? '')
    .filter((name) => name !== '' && !EDGE_COOKIE.test(name));
}

export const caching = defineCheck({
  id: 'performance.caching',
  category: 'performance',
  profiles: ['site'],
  async run(ctx) {
    const chain = await getMainPage(ctx);
    const final = chain.outcome === 'ok' ? chain.hops.at(-1) : undefined;
    if (final === undefined || final.status >= 400)
      return outcome.other('no-page', 'not_applicable');
    const cacheControl = headerValue(final, 'cache-control') ?? '';
    const directives = cacheDirectives(cacheControl);
    const cdn = [
      'cf-cache-status',
      'x-cache',
      'x-cache-status',
      'age',
      'x-served-by',
      'cdn-cache-control',
    ].flatMap((name) => headerValues(final, name).map((value) => `${name}: ${value}`));
    const sharedTtl = Number(
      directives.get('s-maxage') ??
        (directives.has('public') ? (directives.get('max-age') ?? '0') : '0'),
    );
    const sharedCacheable =
      !directives.has('private') && !directives.has('no-store') && sharedTtl > 0;
    const setsCookies = originCookies(final).length > 0;
    const params = { cacheControl, sharedCacheable, setsCookies };
    const extra = {
      params,
      evidence: [
        {
          type: 'fact' as const,
          key: 'cache_control',
          value: cacheControl === '' ? null : cacheControl,
        },
        { type: 'fact' as const, key: 'etag', value: headerValue(final, 'etag') ?? null },
        {
          type: 'fact' as const,
          key: 'last_modified',
          value: headerValue(final, 'last-modified') ?? null,
        },
        { type: 'list' as const, key: 'cdn_headers', items: cdn },
      ],
      sources: NETWORK_SOURCE(ctx.adapter.describe().vantage),
    };
    // A shared cache storing a response that sets cookies can hand one visitor's session to another.
    if (sharedCacheable && setsCookies) return outcome.warn('cookie-cached', 'medium', extra);
    if (cacheControl === '') return outcome.pass('no-policy', extra);
    return outcome.pass('policy', extra);
  },
});

export const httpVersion = defineCheck({
  id: 'performance.http-version',
  category: 'performance',
  profiles: ['site'],
  async run(ctx) {
    const handshake = await ctx.tls(ctx.target.hostname);
    if (!handshake.ok) return outcome.other('no-tls', 'not_applicable');
    const chain = await getMainPage(ctx);
    const altSvc = chain.hops.flatMap((hop) => headerValues(hop, 'alt-svc')).join(', ');
    const params = { alpn: handshake.value.alpn ?? '', http3: /\bh3\b|h3-\d+/.test(altSvc) };
    const extra = {
      params,
      evidence: [{ type: 'fact' as const, key: 'alt_svc', value: altSvc === '' ? null : altSvc }],
      sources: [{ kind: 'tls', detail: 'ALPN offered: h2, http/1.1' }],
    };
    if (handshake.value.alpn === 'h2') return outcome.pass('h2', extra);
    return outcome.warn('http1-only', 'low', extra);
  },
});

const LAB_METRICS: { audit: string; good: number; poor: number }[] = [
  { audit: 'largest-contentful-paint', good: 2500, poor: 4000 },
  { audit: 'cumulative-layout-shift', good: 0.1, poor: 0.25 },
  { audit: 'total-blocking-time', good: 200, poor: 600 },
  { audit: 'first-contentful-paint', good: 1800, poor: 3000 },
  { audit: 'speed-index', good: 3400, poor: 5800 },
];

function rating(value: number, good: number, poor: number): 'good' | 'needs-improvement' | 'poor' {
  if (value <= good) return 'good';
  return value <= poor ? 'needs-improvement' : 'poor';
}

export const lab = defineCheck({
  id: 'performance.lab',
  category: 'performance',
  profiles: ['site'],
  async run(ctx) {
    const pageSpeed = ctx.adapter.performance?.pageSpeed;
    if (pageSpeed === undefined) return outcome.other('not-configured', 'unsupported');
    let summary: PageSpeedSummary;
    try {
      summary = await pageSpeed(ctx.target.url.toString(), 'mobile', ctx.signal);
    } catch (error) {
      return outcome.other('not-measured', 'unavailable', {
        evidence: errorEvidence(toObservationError(error)),
      });
    }
    const rows = LAB_METRICS.flatMap(({ audit, good, poor }) => {
      const value = summary.audits[audit];
      return value === undefined
        ? []
        : [
            {
              metric: audit,
              value: value.displayValue,
              rating: rating(value.numericValue, good, poor),
            },
          ];
    });
    const poor = rows.filter((r) => r.rating === 'poor').map((r) => r.metric);
    const params = { poor, lighthouse: summary.lighthouseVersion, strategy: summary.strategy };
    const extra = {
      params,
      evidence: [
        {
          type: 'table' as const,
          key: 'lab_metrics',
          columns: ['metric', 'value', 'rating'],
          rows,
        },
        { type: 'list' as const, key: 'run_warnings', items: summary.runWarnings },
      ],
      sources: [
        {
          kind: 'pagespeed',
          detail: `PageSpeed Insights, Lighthouse ${summary.lighthouseVersion}, ${summary.strategy}, ${summary.fetchTime}`,
        },
      ],
    };
    if (poor.length > 0) return outcome.warn('poor', 'medium', extra);
    if (rows.some((r) => r.rating === 'needs-improvement'))
      return outcome.warn('needs-improvement', 'low', extra);
    return outcome.pass('good', extra);
  },
});

/** Core Web Vitals thresholds at the 75th percentile (web.dev). */
const FIELD_METRICS: { metric: string; good: number; poor: number; core: boolean }[] = [
  { metric: 'largest_contentful_paint', good: 2500, poor: 4000, core: true },
  { metric: 'interaction_to_next_paint', good: 200, poor: 500, core: true },
  { metric: 'cumulative_layout_shift', good: 0.1, poor: 0.25, core: true },
  { metric: 'first_contentful_paint', good: 1800, poor: 3000, core: false },
  { metric: 'experimental_time_to_first_byte', good: 800, poor: 1800, core: false },
];

function period(record: CruxRecord): string {
  const p = record.collectionPeriod;
  if (p === undefined) return '';
  const fmt = (d: { year: number; month: number; day: number }) =>
    `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
  return `${fmt(p.firstDate)} – ${fmt(p.lastDate)}`;
}

export const field = defineCheck({
  id: 'performance.field',
  category: 'performance',
  profiles: ['site'],
  async run(ctx) {
    const crux = ctx.adapter.performance?.crux;
    if (crux === undefined) return outcome.other('not-configured', 'unsupported');
    let record: CruxRecord | null;
    let scope: 'page' | 'origin' = 'page';
    try {
      record = await crux({ url: ctx.target.url.toString(), formFactor: 'PHONE' }, ctx.signal);
      if (record === null) {
        scope = 'origin';
        record = await crux({ origin: ctx.target.url.origin, formFactor: 'PHONE' }, ctx.signal);
      }
    } catch (error) {
      return outcome.other('not-measured', 'unavailable', {
        evidence: errorEvidence(toObservationError(error)),
      });
    }
    if (record === null) return outcome.other('insufficient-data', 'not_applicable');

    const rows = FIELD_METRICS.flatMap(({ metric, good, poor, core }) => {
      const p75 = Number(record?.metrics[metric]?.percentiles.p75);
      return Number.isFinite(p75) ? [{ metric, p75, rating: rating(p75, good, poor), core }] : [];
    });
    const core = rows.filter((r) => r.core);
    const params = {
      scope,
      period: period(record),
      poor: core.filter((r) => r.rating === 'poor').map((r) => r.metric),
    };
    const extra = {
      params,
      evidence: [
        {
          type: 'table' as const,
          key: 'field_metrics',
          columns: ['metric', 'p75', 'rating'],
          rows: rows.map(({ metric, p75, rating: r }) => ({ metric, p75, rating: r })),
        },
      ],
      sources: [{ kind: 'crux', detail: `Chrome UX Report, ${scope}, phones, ${params.period}` }],
    };
    if (core.some((r) => r.rating === 'poor')) return outcome.fail('poor', 'medium', extra);
    if (core.some((r) => r.rating === 'needs-improvement'))
      return outcome.warn('needs-improvement', 'low', extra);
    return outcome.pass('good', extra);
  },
});

export const performanceChecks = [
  serverResponse,
  compression,
  htmlSize,
  caching,
  httpVersion,
  lab,
  field,
];
