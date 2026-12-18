import { defineCheck, outcome, type CheckOutcome, type EvidenceInput } from '../../engine/check.js';
import type { ScanContext } from '../../engine/context.js';
import { headerValues } from '../../net/redirects.js';
import { registrableDomain } from '../../net/target.js';
import { linksWithRel, metaContent, metaProperty, type PageDocument } from '../../parsers/html.js';
import { evaluateRobots } from '../../parsers/robots.js';
import { getDocument, getMainDocument, type DocumentFact } from '../shared/document.js';
import { getRobotsTxt, indexingDirectives, robotsReliability } from '../shared/robots.js';
import { getSitemaps } from './sitemaps.js';

const HTML_SOURCE = [{ kind: 'html', detail: 'server-rendered HTML, no JavaScript executed' }];

/** Outcome when the start page could not be read as HTML. Reachability reports the cause. */
function noDocument(fact: Extract<DocumentFact, { ok: false }>): CheckOutcome {
  if (fact.reason === 'bot-challenge') return outcome.other('bot-challenge', 'inconclusive');
  if (fact.reason === 'not-html') return outcome.other('not-html', 'not_applicable');
  return outcome.other('no-page', 'not_applicable');
}

type PageCheck = (
  ctx: ScanContext,
  doc: PageDocument,
  fact: Extract<DocumentFact, { ok: true }>,
) => Promise<CheckOutcome> | CheckOutcome;

function onMainPage(run: PageCheck): (ctx: ScanContext) => Promise<CheckOutcome> {
  return async (ctx) => {
    const fact = await getMainDocument(ctx);
    if (!fact.ok) return noDocument(fact);
    return run(ctx, fact.doc, fact);
  };
}

function pathOf(url: string): string {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
}

function sameSite(a: string, b: string): boolean {
  try {
    return registrableDomain(new URL(a).hostname) === registrableDomain(new URL(b).hostname);
  } catch {
    return false;
  }
}

function resolve(href: string, base: string): string | null {
  try {
    const url = new URL(href, base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function documentBase(doc: PageDocument, finalUrl: string): string {
  return doc.baseHref === null ? finalUrl : (resolve(doc.baseHref, finalUrl) ?? finalUrl);
}

export const indexability = defineCheck({
  id: 'seo.indexability',
  category: 'seo',
  profiles: ['site'],
  run: onMainPage(async (ctx, doc, fact) => {
    const finalUrl = fact.response.url;
    const directives = indexingDirectives(doc, fact.response, 'googlebot');
    if (directives.noindex) {
      return outcome.fail('noindex', 'high', {
        params: { url: finalUrl, sources: directives.sources },
        evidence: [{ type: 'list', key: 'directive_sources', items: directives.sources }],
        sources: HTML_SOURCE,
      });
    }
    const robots = await getRobotsTxt(ctx, new URL(finalUrl).origin);
    if (robots.state === 'unreachable' || robots.state === 'unknown')
      return outcome.other('robots-unknown', 'inconclusive', { params: { url: robots.url } });
    if (robots.state === 'ok') {
      const verdict = evaluateRobots(robots.robots, 'Googlebot', pathOf(finalUrl));
      if (!verdict.allowed && verdict.rule !== null) {
        return outcome.fail('blocked-by-robots', 'high', {
          params: {
            url: finalUrl,
            line: verdict.rule.line,
            rule: `Disallow: ${verdict.rule.pattern}`,
          },
          sources: [{ kind: 'http', detail: robots.url }],
        });
      }
    }
    return outcome.pass('indexable', { params: { url: finalUrl }, sources: HTML_SOURCE });
  }),
});

export const title = defineCheck({
  id: 'seo.title',
  category: 'seo',
  profiles: ['site'],
  run: onMainPage((_ctx, doc) => {
    const titles = doc.titles.filter((t) => t !== '');
    const text = titles[0] ?? '';
    const params = { title: text, length: [...text].length, count: doc.titles.length };
    const extra = {
      params,
      evidence: [{ type: 'list' as const, key: 'titles', items: doc.titles }],
      sources: HTML_SOURCE,
    };
    if (titles.length === 0) return outcome.fail('missing', 'medium', extra);
    if (doc.titles.length > 1) return outcome.warn('multiple', 'low', extra);
    if (params.length > 70) return outcome.warn('long', 'low', extra);
    if (params.length < 10) return outcome.warn('short', 'low', extra);
    return outcome.pass('ok', extra);
  }),
});

export const metaDescription = defineCheck({
  id: 'seo.meta-description',
  category: 'seo',
  profiles: ['site'],
  run: onMainPage((_ctx, doc) => {
    const descriptions = doc.metas.filter((m) => m.name === 'description');
    const text = (descriptions[0]?.content ?? '').trim();
    const params = { description: text, length: [...text].length };
    const extra = { params, sources: HTML_SOURCE };
    if (descriptions.length === 0) return outcome.warn('missing', 'low', extra);
    if (text === '') return outcome.warn('empty', 'low', extra);
    if (descriptions.length > 1) return outcome.warn('multiple', 'low', extra);
    return outcome.pass('ok', extra);
  }),
});

function linkHeaderCanonicals(fact: Extract<DocumentFact, { ok: true }>): string[] {
  return headerValues(fact.response, 'link').flatMap((value) =>
    value.split(/,(?=\s*<)/).flatMap((part) => {
      const match = /^<([^>]*)>\s*;(.*)$/.exec(part.trim());
      return match !== null && /rel\s*=\s*"?canonical"?/i.test(match[2] ?? '')
        ? [match[1] ?? '']
        : [];
    }),
  );
}

function sameUrl(a: string, b: string): boolean {
  const strip = (url: string) => {
    const hash = url.indexOf('#');
    return (hash === -1 ? url : url.slice(0, hash)).replace(/\/$/, '');
  };
  return strip(a) === strip(b);
}

export const canonical = defineCheck({
  id: 'seo.canonical',
  category: 'seo',
  profiles: ['site'],
  run: onMainPage(async (ctx, doc, fact) => {
    const finalUrl = fact.response.url;
    const base = documentBase(doc, finalUrl);
    const tags = linksWithRel(doc, 'canonical');
    const raw = [...tags.map((t) => t.href), ...linkHeaderCanonicals(fact)];
    const evidence: EvidenceInput[] = [{ type: 'list', key: 'canonical_tags', items: raw }];
    const resolved = raw.map((href) => resolve(href, base));
    const params = { url: finalUrl, canonical: resolved[0] ?? '' };
    const extra = { params, evidence, sources: HTML_SOURCE };

    if (raw.length === 0) return outcome.pass('none', extra);
    if (resolved.some((r) => r === null)) return outcome.fail('invalid', 'medium', extra);
    const distinct = [...new Set(resolved as string[])];
    if (distinct.length > 1)
      return outcome.fail('conflicting', 'medium', {
        ...extra,
        params: { ...params, canonicals: distinct },
      });
    if (tags.some((t) => !t.inHead)) return outcome.fail('outside-head', 'medium', extra);
    const target = distinct[0] ?? '';
    if (sameUrl(target, finalUrl)) return outcome.pass('self', extra);
    if (finalUrl.startsWith('https:') && target.startsWith('http:'))
      return outcome.warn('insecure', 'medium', extra);
    if (!sameSite(target, finalUrl)) return outcome.warn('other-site', 'medium', extra);

    const targetDoc = await getDocument(ctx, target);
    const targetFinal = targetDoc.chain.hops.at(-1);
    if (!targetDoc.ok && targetDoc.reason !== 'not-html') {
      return outcome.fail('target-error', 'medium', {
        ...extra,
        params: { ...params, status: targetFinal?.status ?? 0 },
      });
    }
    if (targetDoc.chain.hops.length > 1)
      return outcome.warn('target-redirects', 'low', {
        ...extra,
        params: { ...params, finalTarget: targetFinal?.url ?? '' },
      });
    if (
      targetDoc.ok &&
      indexingDirectives(targetDoc.doc, targetDoc.response, 'googlebot').noindex
    ) {
      return outcome.fail('target-noindex', 'medium', extra);
    }
    return outcome.warn('points-elsewhere', 'low', extra);
  }),
});

const HREFLANG = /^(x-default|[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?)$/i;
const MAX_RETURN_LINK_CHECKS = 3;

export const hreflang = defineCheck({
  id: 'seo.hreflang',
  category: 'seo',
  profiles: ['site'],
  run: onMainPage(async (ctx, doc, fact) => {
    const finalUrl = fact.response.url;
    const alternates = doc.links.filter((l) => l.rel.includes('alternate') && l.hreflang !== null);
    if (alternates.length === 0) return outcome.other('none', 'not_applicable');
    const rows = alternates.map((l) => ({ hreflang: l.hreflang ?? '', href: l.href }));
    const evidence: EvidenceInput[] = [
      { type: 'table', key: 'alternates', columns: ['hreflang', 'href'], rows },
    ];
    const base = documentBase(doc, finalUrl);

    const invalid = alternates
      .filter((l) => !HREFLANG.test(l.hreflang ?? ''))
      .map((l) => l.hreflang ?? '');
    if (invalid.length > 0)
      return outcome.fail('invalid-code', 'medium', {
        params: { codes: invalid },
        evidence,
        sources: HTML_SOURCE,
      });

    const byCode = new Map<string, Set<string>>();
    for (const link of alternates) {
      const code = (link.hreflang ?? '').toLowerCase();
      const set = byCode.get(code) ?? new Set<string>();
      set.add(resolve(link.href, base) ?? link.href);
      byCode.set(code, set);
    }
    const duplicates = [...byCode].filter(([, urls]) => urls.size > 1).map(([code]) => code);
    if (duplicates.length > 0)
      return outcome.fail('duplicate', 'medium', {
        params: { codes: duplicates },
        evidence,
        sources: HTML_SOURCE,
      });
    if (alternates.some((l) => !/^https?:\/\//i.test(l.href)))
      return outcome.warn('relative', 'low', { evidence, sources: HTML_SOURCE });
    const urls = alternates.map((l) => resolve(l.href, base) ?? l.href);
    if (!urls.some((u) => sameUrl(u, finalUrl)))
      return outcome.warn('no-self', 'low', {
        params: { url: finalUrl },
        evidence,
        sources: HTML_SOURCE,
      });

    // Return links: every alternate must point back, or search engines may ignore the pair.
    const others = [
      ...new Set(urls.filter((u) => !sameUrl(u, finalUrl) && sameSite(u, finalUrl))),
    ].slice(0, MAX_RETURN_LINK_CHECKS);
    const missingReturn: string[] = [];
    for (const url of others) {
      const other = await getDocument(ctx, url);
      if (!other.ok) continue;
      const back = other.doc.links.some(
        (l) =>
          l.rel.includes('alternate') &&
          l.hreflang !== null &&
          sameUrl(resolve(l.href, other.response.url) ?? '', finalUrl),
      );
      if (!back) missingReturn.push(url);
    }
    if (missingReturn.length > 0)
      return outcome.warn('no-return', 'medium', {
        params: { urls: missingReturn },
        evidence,
        sources: HTML_SOURCE,
      });
    return outcome.pass('ok', {
      params: { count: alternates.length, checked: others.length },
      evidence,
      sources: HTML_SOURCE,
    });
  }),
});

export const headings = defineCheck({
  id: 'seo.headings',
  category: 'seo',
  profiles: ['site'],
  run: onMainPage((_ctx, doc) => {
    const h1 = doc.headings.filter((h) => h.level === 1);
    const params = { count: h1.length, h1: h1[0]?.text ?? '' };
    const extra = {
      params,
      evidence: [
        {
          type: 'list' as const,
          key: 'headings',
          items: doc.headings.slice(0, 30).map((h) => `h${h.level}: ${h.text}`),
        },
      ],
      sources: HTML_SOURCE,
    };
    if (h1.length === 0) return outcome.warn('no-h1', 'low', extra);
    if (h1.every((h) => h.text === '')) return outcome.warn('empty-h1', 'low', extra);
    return outcome.pass('ok', extra);
  }),
});

const LANG = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i;

export const language = defineCheck({
  id: 'seo.language',
  category: 'seo',
  profiles: ['site'],
  run: onMainPage((_ctx, doc) => {
    const lang = doc.lang?.trim() ?? '';
    const extra = { params: { lang }, sources: HTML_SOURCE };
    if (lang === '') return outcome.warn('missing', 'low', extra);
    if (!LANG.test(lang)) return outcome.warn('invalid', 'low', extra);
    return outcome.pass('ok', extra);
  }),
});

export const socialPreview = defineCheck({
  id: 'seo.social-preview',
  category: 'seo',
  profiles: ['site'],
  run: onMainPage((_ctx, doc) => {
    const fields = {
      'og:title': metaProperty(doc, 'og:title'),
      'og:description': metaProperty(doc, 'og:description'),
      'og:image': metaProperty(doc, 'og:image'),
      'og:url': metaProperty(doc, 'og:url'),
      'twitter:card': metaContent(doc, 'twitter:card') ?? metaProperty(doc, 'twitter:card'),
    };
    const rows = Object.entries(fields).map(([property, value]) => ({
      property,
      value: value ?? '—',
    }));
    const missing = Object.entries(fields)
      .filter(([key, value]) => key !== 'twitter:card' && (value === null || value.trim() === ''))
      .map(([key]) => key);
    const extra = {
      params: { missing },
      evidence: [
        { type: 'table' as const, key: 'social_tags', columns: ['property', 'value'], rows },
      ],
      sources: HTML_SOURCE,
    };
    if (fields['og:title'] === null && fields['og:image'] === null)
      return outcome.warn('missing', 'low', extra);
    const image = fields['og:image'];
    if (image !== null && !/^https?:\/\//i.test(image.trim()))
      return outcome.warn('image-relative', 'low', extra);
    if (missing.length > 0) return outcome.warn('incomplete', 'low', extra);
    return outcome.pass('complete', extra);
  }),
});

function schemaTypes(root: unknown, into: Set<string>): void {
  // A loop, not recursion: valid JSON can nest deeper than the call stack.
  const pending = [root];
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i -= 1) pending.push(value[i] as unknown);
      continue;
    }
    if (typeof value !== 'object' || value === null) continue;
    const record = value as Record<string, unknown>;
    const type = record['@type'];
    if (typeof type === 'string') into.add(type);
    else if (Array.isArray(type)) for (const t of type) if (typeof t === 'string') into.add(t);
    if (record['@graph'] !== undefined) pending.push(record['@graph']);
  }
}

export const structuredData = defineCheck({
  id: 'seo.structured-data',
  category: 'seo',
  profiles: ['site'],
  run: onMainPage((_ctx, doc) => {
    const types = new Set<string>();
    let invalid = 0;
    for (const block of doc.jsonLd) {
      try {
        schemaTypes(JSON.parse(block) as unknown, types);
      } catch {
        invalid += 1;
      }
    }
    const params = {
      blocks: doc.jsonLd.length,
      invalid,
      types: [...types],
      microdata: doc.hasMicrodata,
      rdfa: doc.hasRdfa,
    };
    const extra = {
      params,
      evidence: [{ type: 'list' as const, key: 'schema_types', items: [...types] }],
      sources: HTML_SOURCE,
    };
    if (invalid > 0) return outcome.fail('invalid-json', 'medium', extra);
    if (doc.jsonLd.length === 0 && !doc.hasMicrodata && !doc.hasRdfa)
      return outcome.pass('none', extra);
    return outcome.pass('present', extra);
  }),
});

export const robotsTxt = defineCheck({
  id: 'seo.robots-txt',
  category: 'seo',
  profiles: ['site'],
  async run(ctx) {
    const page = await getMainDocument(ctx);
    const origin = new URL(page.chain.hops.at(-1)?.url ?? ctx.target.url.toString()).origin;
    const fact = await getRobotsTxt(ctx, origin);
    const params = { url: fact.url };
    const reliability = robotsReliability(page, fact);
    if (reliability === 'site-unreachable') return outcome.other('no-page', 'not_applicable');
    if (reliability === 'refused') return outcome.other('refused', 'inconclusive', { params });
    if (fact.state === 'unknown') return outcome.other('not-measured', 'unavailable', { params });
    if (fact.state === 'unreachable')
      return outcome.fail('server-error', 'high', {
        params: { ...params, status: fact.status ?? 0 },
      });
    if (fact.state === 'unavailable') {
      return fact.status === 404 || fact.status === 410
        ? outcome.pass('none', { params })
        : outcome.warn('forbidden', 'low', { params: { ...params, status: fact.status } });
    }
    const { robots } = fact;
    const evidence: EvidenceInput[] = [
      {
        type: 'raw',
        key: 'robots_txt',
        format: 'text',
        content: new TextDecoder().decode(fact.response.body).slice(0, 8000),
      },
      { type: 'list', key: 'sitemaps', items: robots.sitemaps },
    ];
    const lines = robots.warnings.map((w) => `${w.line}: ${w.text}`);
    const extra = {
      params: { ...params, groups: robots.groups.length, sitemaps: robots.sitemaps.length, lines },
      evidence,
      sources: [{ kind: 'http', detail: fact.url }],
    };
    if (fact.looksLikeHtml) return outcome.warn('html-instead', 'medium', extra);
    if (robots.truncated) return outcome.warn('too-large', 'low', extra);
    const syntax = robots.warnings.filter((w) => w.reason !== 'unknown-directive');
    if (syntax.length > 0) return outcome.warn('syntax', 'low', extra);
    return outcome.pass('ok', extra);
  },
});

export const sitemap = defineCheck({
  id: 'seo.sitemap',
  category: 'seo',
  profiles: ['site'],
  async run(ctx) {
    const result = await getSitemaps(ctx);
    const params = {
      files: result.files.map((f) => f.url),
      urls: result.urlCount,
      read: result.files.length,
      unread: result.unread,
      sampled: result.sampled,
      refused: result.files.filter((f) => f.kind === 'refused').map((f) => f.url),
      declared: result.declared,
      problems: result.problems,
      samples: result.sampleProblems.map((s) => s.url),
    };
    const evidence: EvidenceInput[] = [
      {
        type: 'table',
        key: 'sitemap_files',
        columns: ['url', 'kind', 'urls', 'problem'],
        rows: result.files.map((f) => ({
          url: f.url,
          kind: f.kind,
          urls: f.urls,
          problem: f.problem,
        })),
      },
    ];
    if (result.sampleProblems.length > 0) {
      evidence.push({
        type: 'table',
        key: 'sample_problems',
        columns: ['url', 'problem'],
        rows: result.sampleProblems.map((s) => ({ url: s.url, problem: s.problem })),
      });
    }
    const extra = {
      params,
      evidence,
      sources: [{ kind: 'http', detail: 'sitemap files and a small sample of listed URLs' }],
    };

    if (result.state === 'no-page') return outcome.other('no-page', 'not_applicable');
    if (result.state === 'refused') return outcome.other('refused', 'inconclusive', extra);
    if (result.state === 'unknown') return outcome.other('not-measured', 'unavailable', extra);
    if (result.state === 'none') return outcome.warn('none', 'low', extra);
    if (result.state === 'unreadable') return outcome.fail('unreadable', 'medium', extra);
    if (result.state === 'too-large') return outcome.other('too-large', 'inconclusive', extra);
    if (result.problems.includes('relative-loc') || result.problems.includes('too-many-urls'))
      return outcome.fail('invalid-entries', 'medium', extra);
    if (result.problems.includes('empty')) return outcome.warn('empty', 'medium', extra);
    if (result.sampleProblems.length > 0) return outcome.warn('sample-problems', 'medium', extra);
    if (result.problems.includes('cross-host')) return outcome.warn('cross-host', 'medium', extra);
    if (result.problems.length > 0) return outcome.warn('minor', 'low', extra);
    return outcome.pass(result.declared ? 'ok' : 'ok-undeclared', extra);
  },
});

const MAX_IMPORTANT_URLS = 10;

export const importantUrls = defineCheck({
  id: 'seo.important-urls',
  category: 'seo',
  profiles: ['site'],
  async run(ctx) {
    const requested = ctx.options.extraUrls;
    if (requested.length === 0) return outcome.other('none-selected', 'not_applicable');
    const start = ctx.target.url.toString();
    const accepted = requested
      .filter((u) => resolve(u, start) !== null && sameSite(resolve(u, start) ?? '', start))
      .slice(0, MAX_IMPORTANT_URLS);
    const skipped = requested.filter((u) => !accepted.includes(u));

    const rows: Record<string, string | number | boolean>[] = [];
    let errors = 0;
    let noindex = 0;
    for (const raw of accepted) {
      const url = resolve(raw, start) ?? raw;
      const fact = await getDocument(ctx, url);
      const final = fact.chain.hops.at(-1);
      const blocked = fact.ok && indexingDirectives(fact.doc, fact.response, 'googlebot').noindex;
      const canonicalHref = fact.ok ? linksWithRel(fact.doc, 'canonical')[0]?.href : undefined;
      if (!fact.ok && fact.reason !== 'not-html') errors += 1;
      if (blocked) noindex += 1;
      rows.push({
        url,
        status: final?.status ?? fact.chain.error?.code ?? 'error',
        final_url: final?.url ?? '',
        noindex: blocked,
        canonical:
          canonicalHref === undefined
            ? ''
            : (resolve(canonicalHref, final?.url ?? url) ?? canonicalHref),
      });
    }
    const params = { count: accepted.length, errors, noindex, skipped };
    const extra = {
      params,
      evidence: [
        {
          type: 'table' as const,
          key: 'important_urls',
          columns: ['url', 'status', 'final_url', 'noindex', 'canonical'],
          rows,
        },
      ],
      sources: HTML_SOURCE,
    };
    if (errors > 0) return outcome.fail('errors', 'high', extra);
    if (noindex > 0) return outcome.warn('noindex', 'medium', extra);
    return outcome.pass('ok', extra);
  },
});

export const seoChecks = [
  indexability,
  title,
  metaDescription,
  canonical,
  hreflang,
  headings,
  language,
  socialPreview,
  structuredData,
  robotsTxt,
  sitemap,
  importantUrls,
];
