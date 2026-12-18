import { gzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { crawlersModule } from '../../src/checks/crawlers/index.js';
import { seoModule } from '../../src/checks/seo/index.js';
import type { NetErrorCode } from '../../src/net/types.js';
import type { FakeHttp, FakeSite } from '../helpers/fake-net.js';
import { runModule } from '../helpers/run.js';

const html = { 'content-type': 'text/html; charset=utf-8' };
const words = Array.from({ length: 120 }, (_, i) => `word${i}`).join(' ');

function page(
  head: string,
  body = `<h1>Welcome</h1><p>${words}</p>`,
  headers: Record<string, string> = {},
): FakeHttp {
  return {
    status: 200,
    headers: { ...html, ...headers },
    body: `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`,
  };
}

const goodHead =
  '<title>Example shop for handmade goods</title><meta name="description" content="Handmade goods."><link rel="canonical" href="https://example.com/">' +
  '<meta property="og:title" content="Example"><meta property="og:description" content="d"><meta property="og:image" content="https://example.com/i.png"><meta property="og:url" content="https://example.com/">' +
  '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization"},{"@type":"WebSite"}]}</script>';

function site(overrides: Record<string, FakeHttp | NetErrorCode> = {}): FakeSite {
  return {
    http: {
      'https://example.com/': page(goodHead),
      'https://example.com/robots.txt': {
        status: 200,
        headers: { 'content-type': 'text/plain' },
        body: 'User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\n',
      },
      'https://example.com/sitemap.xml': {
        status: 200,
        headers: { 'content-type': 'application/xml' },
        body: '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/</loc></url></urlset>',
      },
      ...overrides,
    },
  };
}

const seo = (s: FakeSite, options = {}) => runModule(seoModule, 'example.com', s, options);

describe('seo checks on a healthy page', () => {
  it('passes the basics', async () => {
    const run = await seo(site());
    for (const id of [
      'seo.indexability',
      'seo.title',
      'seo.meta-description',
      'seo.headings',
      'seo.language',
      'seo.social-preview',
      'seo.robots-txt',
      'seo.sitemap',
    ]) {
      expect(run.result(id).status, id).toBe('pass');
    }
    expect(run.result('seo.canonical').outcome).toBe('self');
    expect(run.result('seo.structured-data').params.types).toEqual(['Organization', 'WebSite']);
    expect(run.result('seo.hreflang').status).toBe('not_applicable');
  });
});

describe('indexability regressions', () => {
  it('fails on meta noindex and on X-Robots-Tag aimed at Googlebot', async () => {
    const meta = await seo(
      site({
        'https://example.com/': page(`${goodHead}<meta name="robots" content="noindex, follow">`),
      }),
    );
    expect(meta.result('seo.indexability')).toMatchObject({ status: 'fail', outcome: 'noindex' });

    const header = await seo(
      site({
        'https://example.com/': page(goodHead, undefined, { 'x-robots-tag': 'googlebot: noindex' }),
      }),
    );
    expect(header.result('seo.indexability').outcome).toBe('noindex');

    const otherBot = await seo(
      site({
        'https://example.com/': page(goodHead, undefined, { 'x-robots-tag': 'otherbot: noindex' }),
      }),
    );
    expect(otherBot.result('seo.indexability').outcome).toBe('indexable');
  });

  it('fails when robots.txt blocks Googlebot and names the line', async () => {
    const run = await seo(
      site({
        'https://example.com/robots.txt': {
          status: 200,
          headers: { 'content-type': 'text/plain' },
          body: 'User-agent: Googlebot\nDisallow: /\n',
        },
      }),
    );
    expect(run.result('seo.indexability')).toMatchObject({
      status: 'fail',
      outcome: 'blocked-by-robots',
    });
    expect(run.result('seo.indexability').params.line).toBe(2);
  });

  it('treats a robots.txt server error as a crawl stop', async () => {
    const run = await seo(site({ 'https://example.com/robots.txt': { status: 503 } }));
    expect(run.result('seo.robots-txt')).toMatchObject({ status: 'fail', outcome: 'server-error' });
    expect(run.result('seo.indexability').status).toBe('inconclusive');
  });
});

describe('canonical and head parsing', () => {
  it('detects a canonical pushed into <body> by invalid head content', async () => {
    const run = await seo(
      site({
        'https://example.com/': page(
          '<title>Example shop title</title><div>oops</div><link rel="canonical" href="https://example.com/">',
        ),
      }),
    );
    expect(run.result('seo.canonical')).toMatchObject({ status: 'fail', outcome: 'outside-head' });
  });

  it('flags conflicting canonicals and canonicals to another site', async () => {
    const two = await seo(
      site({
        'https://example.com/': page(
          '<link rel="canonical" href="/a"><link rel="canonical" href="/b">',
        ),
      }),
    );
    expect(two.result('seo.canonical').outcome).toBe('conflicting');
    const other = await seo(
      site({
        'https://example.com/': page('<link rel="canonical" href="https://staging.example.net/">'),
      }),
    );
    expect(other.result('seo.canonical').outcome).toBe('other-site');
  });
});

describe('hostile pages', () => {
  it('reads hostile hreflang links and Link headers in linear time', async () => {
    const alternates =
      `<link rel="alternate" hreflang="de" href="http://[${'#'.repeat(40_000)}\nx">` +
      '<link rel="alternate" hreflang="en" href="https://example.com/">';
    const hostile = page(goodHead + alternates, undefined, { link: '<'.repeat(40_000) });
    const started = performance.now();
    const run = await seo(site({ 'https://example.com/': hostile }), {
      checks: ['seo.hreflang', 'seo.canonical'],
    });
    expect(performance.now() - started).toBeLessThan(500);
    expect(run.result('seo.canonical').outcome).toBe('self');
  });

  it('reads valid structured data of any depth', async () => {
    const nested = `${'['.repeat(20_000)}{"@type":"Organization"}${']'.repeat(20_000)}`;
    const head = `<title>Example</title><script type="application/ld+json">${nested}</script>`;
    const run = await seo(site({ 'https://example.com/': page(head) }), {
      checks: ['seo.structured-data'],
    });
    expect(run.result('seo.structured-data').params.types).toEqual(['Organization']);
  });
});

describe('sitemaps', () => {
  it('reads gzip sitemaps and samples listed URLs', async () => {
    const xml =
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/</loc></url><url><loc>https://example.com/gone</loc></url></urlset>';
    const run = await seo(
      site({
        'https://example.com/robots.txt': {
          status: 200,
          headers: { 'content-type': 'text/plain' },
          body: 'Sitemap: https://example.com/sitemap.xml.gz',
        },
        'https://example.com/sitemap.xml.gz': {
          status: 200,
          headers: { 'content-type': 'application/gzip' },
          body: gzipSync(new TextEncoder().encode(xml)),
        },
        'https://example.com/gone': { status: 404, headers: html },
      }),
    );
    expect(run.result('seo.sitemap')).toMatchObject({ status: 'warn', outcome: 'sample-problems' });
    expect(run.result('seo.sitemap').params.samples).toEqual(['https://example.com/gone']);
  });

  it('notices a sitemap that exists but is not declared', async () => {
    const run = await seo(site({ 'https://example.com/robots.txt': { status: 404 } }));
    expect(run.result('seo.robots-txt').outcome).toBe('none');
    expect(run.result('seo.sitemap').outcome).toBe('ok-undeclared');
  });
});

describe('important URLs', () => {
  it('reports broken and noindexed selected pages, ignoring other sites', async () => {
    const run = await seo(
      site({
        'https://example.com/shop': page('<meta name="robots" content="noindex">'),
        'https://example.com/contact': { status: 500, headers: html },
      }),
      { extraUrls: ['/shop', 'https://example.com/contact', 'https://other.example.org/'] },
    );
    const result = run.result('seo.important-urls');
    expect(result).toMatchObject({ status: 'fail', outcome: 'errors' });
    expect(result.params).toMatchObject({
      count: 2,
      errors: 1,
      noindex: 1,
      skipped: ['https://other.example.org/'],
    });
    expect(run.net.calls).not.toContain('GET https://other.example.org/');
  });
});

describe('crawler access', () => {
  const robots = (body: string): Record<string, FakeHttp> => ({
    'https://example.com/robots.txt': {
      status: 200,
      headers: { 'content-type': 'text/plain' },
      body,
    },
  });

  it('separates search, AI search, training and user fetchers', async () => {
    const run = await runModule(
      crawlersModule,
      'example.com',
      site(
        robots(
          'User-agent: GPTBot\nUser-agent: CCBot\nUser-agent: Google-Extended\nDisallow: /\n\nUser-agent: PerplexityBot\nDisallow: /\n',
        ),
      ),
    );
    expect(run.result('crawlers.search-engines').status).toBe('pass');
    expect(run.result('crawlers.ai-search')).toMatchObject({
      status: 'warn',
      severity: 'low',
      params: { blocked: ['PerplexityBot'] },
    });
    const training = run.result('crawlers.ai-training');
    expect(training).toMatchObject({ status: 'pass', outcome: 'mixed' });
    expect(training.params.blocked).toEqual(
      expect.arrayContaining(['GPTBot', 'CCBot', 'Google-Extended']),
    );
    expect(run.result('crawlers.user-fetchers').params.mayIgnore).toEqual([
      'ChatGPT-User',
      'Perplexity-User',
      'meta-externalfetcher',
    ]);
  });

  it('fails when Googlebot is blocked and lets Applebot inherit Googlebot rules', async () => {
    const run = await runModule(
      crawlersModule,
      'example.com',
      site(robots('User-agent: Googlebot\nDisallow: /\n')),
    );
    const result = run.result('crawlers.search-engines');
    expect(result).toMatchObject({ status: 'fail', outcome: 'blocked' });
    expect(result.params.blocked).toEqual(['Googlebot', 'Applebot']);
  });

  it('recognises pages rendered by JavaScript', async () => {
    const scripts = Array.from({ length: 6 }, (_, i) => `<script src="/s${i}.js"></script>`).join(
      '',
    );
    const run = await runModule(
      crawlersModule,
      'example.com',
      site({
        'https://example.com/': page('<title>App</title>', `<div id="root"></div>${scripts}`),
      }),
    );
    expect(run.result('crawlers.page-text')).toMatchObject({
      status: 'warn',
      outcome: 'script-rendered',
    });
  });

  it('never sends a crawler user agent', async () => {
    const run = await runModule(crawlersModule, 'example.com', site());
    expect(run.report.environment.userAgent).toBe('SiteDoctor-Test');
  });
});

describe('a site that does not answer', () => {
  const broken = site({
    'https://example.com/': 'tls_error',
    'https://example.com/robots.txt': 'tls_error',
    'https://example.com/sitemap.xml': 'tls_error',
  });

  it('leaves robots.txt, sitemap and crawler verdicts to http.reachability', async () => {
    const run = await runModule([seoModule, crawlersModule], 'example.com', broken);
    for (const id of [
      'seo.robots-txt',
      'seo.sitemap',
      'crawlers.search-engines',
      'crawlers.ai-search',
      'crawlers.ai-training',
      'crawlers.user-fetchers',
    ]) {
      expect(run.result(id), id).toMatchObject({ status: 'not_applicable', outcome: 'no-page' });
    }
  });

  it('still reports a robots.txt outage when the start page works', async () => {
    const run = await seo(site({ 'https://example.com/robots.txt': 'connect_timeout' }));
    expect(run.result('seo.robots-txt')).toMatchObject({
      status: 'fail',
      outcome: 'server-error',
    });
  });
});

describe('a site that turns Site Doctor away', () => {
  const challenge: FakeHttp = {
    status: 403,
    headers: { ...html, 'cf-mitigated': 'challenge' },
    body: '<html><body>Just a moment...</body></html>',
  };
  const refused = site({
    'https://example.com/': challenge,
    'https://example.com/robots.txt': { status: 418, body: 'no' },
    'https://example.com/sitemap.xml': challenge,
  });

  it('draws no crawler verdict from a refused robots.txt', async () => {
    const run = await runModule([seoModule, crawlersModule], 'example.com', refused);
    expect(run.result('seo.robots-txt')).toMatchObject({
      status: 'inconclusive',
      outcome: 'refused',
    });
    const sitemap = run.result('seo.sitemap');
    expect(sitemap).toMatchObject({ status: 'inconclusive', outcome: 'refused' });
    expect(sitemap.summary).not.toContain('()');
    expect(run.result('crawlers.search-engines').status).toBe('unavailable');
    expect(run.result('crawlers.ai-search').status).toBe('unavailable');
  });

  it('draws no verdict when the start page is refused and robots.txt connections are reset', async () => {
    const run = await runModule(
      [seoModule, crawlersModule],
      'example.com',
      site({
        'https://example.com/': { status: 403, headers: html, body: 'Forbidden' },
        'https://example.com/robots.txt': 'connect_reset',
      }),
    );
    expect(run.result('seo.robots-txt').status).toBe('inconclusive');
    expect(run.result('crawlers.search-engines').status).toBe('unavailable');
  });

  it('does not count refused sitemap samples as problems when the start page is refused too', async () => {
    const run = await seo(
      site({
        'https://example.com/': { status: 403, headers: html, body: 'Forbidden' },
        'https://example.com/sitemap.xml': {
          status: 200,
          headers: { 'content-type': 'application/xml' },
          body: '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/a</loc></url></urlset>',
        },
        'https://example.com/a': { status: 403, headers: html, body: 'Forbidden' },
      }),
    );
    expect(run.result('seo.sitemap')).toMatchObject({ status: 'pass', outcome: 'ok' });
  });
});

describe('sitemap edge cases', () => {
  const xml = { 'content-type': 'application/xml' };
  const ns = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

  it('treats an HTML page at the guessed /sitemap.xml as no sitemap', async () => {
    const run = await seo(
      site({
        'https://example.com/robots.txt': { status: 404 },
        'https://example.com/sitemap.xml': page('<title>Not found</title>'),
      }),
    );
    expect(run.result('seo.sitemap')).toMatchObject({ status: 'warn', outcome: 'none' });
  });

  it('reads a valid sitemap at the default address even when it is sent as text/html', async () => {
    const run = await seo(
      site({
        'https://example.com/robots.txt': { status: 404 },
        'https://example.com/sitemap.xml': {
          status: 200,
          headers: html,
          body: `<urlset ${ns}><url><loc>https://example.com/</loc></url></urlset>`,
        },
      }),
    );
    expect(run.result('seo.sitemap')).toMatchObject({ status: 'pass', outcome: 'ok-undeclared' });
  });

  it('treats a 403 at the guessed /sitemap.xml as no sitemap when the site answers normally', async () => {
    const run = await seo(
      site({
        'https://example.com/robots.txt': { status: 404 },
        'https://example.com/sitemap.xml': { status: 403, body: 'AccessDenied' },
      }),
    );
    expect(run.result('seo.sitemap')).toMatchObject({ status: 'warn', outcome: 'none' });
  });

  it('names only the refused files, and claims no samples when none were taken', async () => {
    const refused = await seo(
      site({
        'https://example.com/robots.txt': {
          status: 200,
          body: 'Sitemap: https://example.com/a.xml\nSitemap: https://example.com/b.xml\n',
        },
        'https://example.com/a.xml': { status: 404 },
        'https://example.com/b.xml': { status: 403 },
      }),
    );
    const summary = refused.result('seo.sitemap').summary;
    expect(summary).toContain('https://example.com/b.xml');
    expect(summary).not.toContain('a.xml');

    const elsewhere = await seo(
      site({
        'https://example.com/sitemap.xml': {
          status: 200,
          headers: xml,
          body: `<urlset ${ns}><url><loc>https://other.example.org/</loc></url></urlset>`,
        },
      }),
    );
    expect(elsewhere.result('seo.sitemap').params).toMatchObject({ sampled: 0 });
  });

  it('agrees the number of unread files in both languages', async () => {
    const index = (entries: number) =>
      site({
        'https://example.com/sitemap.xml': {
          status: 200,
          headers: xml,
          body: `<sitemapindex ${ns}>${Array.from({ length: entries }, (_, i) => `<sitemap><loc>https://example.com/s${i}.xml</loc></sitemap>`).join('')}</sitemapindex>`,
        },
        'https://example.com/s0.xml': {
          status: 200,
          headers: xml,
          body: `<urlset ${ns}></urlset>`,
        },
        'https://example.com/s1.xml': {
          status: 200,
          headers: xml,
          body: `<urlset ${ns}></urlset>`,
        },
      });
    const one = await seo(index(3));
    expect(one.result('seo.sitemap').summary).toContain('1 more was not opened');
    const sr = await seo(index(4), { locale: 'sr' });
    expect(sr.result('seo.sitemap').summary).toContain('još 2 datoteke nisu otvorene');
  });

  it('does not call an index empty because one listed file is empty', async () => {
    const run = await seo(
      site({
        'https://example.com/sitemap.xml': {
          status: 200,
          headers: xml,
          body: `<sitemapindex ${ns}><sitemap><loc>https://example.com/news.xml</loc></sitemap><sitemap><loc>https://example.com/pages.xml</loc></sitemap><sitemap><loc>https://example.com/more.xml</loc></sitemap></sitemapindex>`,
        },
        'https://example.com/news.xml': {
          status: 200,
          headers: xml,
          body: `<urlset ${ns}></urlset>`,
        },
        'https://example.com/pages.xml': {
          status: 200,
          headers: xml,
          body: `<sitemapindex ${ns}><sitemap><loc>https://example.com/deep.xml</loc></sitemap></sitemapindex>`,
        },
      }),
    );
    const result = run.result('seo.sitemap');
    expect(result).toMatchObject({ status: 'pass', outcome: 'ok' });
    expect(result.params).toMatchObject({ urls: 0, read: 3, unread: 2 });
    expect(result.summary).toContain('2 more were not opened');
    expect(result.summary).not.toContain('sampled');
  });

  it('samples only URLs on the same site', async () => {
    const run = await seo(
      site({
        'https://example.com/sitemap.xml': {
          status: 200,
          headers: xml,
          body: `<urlset ${ns}><url><loc>https://victim.example.org/heavy</loc></url><url><loc>https://example.com/</loc></url></urlset>`,
        },
      }),
    );
    expect(run.net.calls).not.toContain('GET https://victim.example.org/heavy');
    expect(run.result('seo.sitemap').params.problems).toContain('cross-host');
  });
});
