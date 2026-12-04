import type { ScanContext } from '../../engine/context.js';
import { followRedirects } from '../../net/redirects.js';
import { gunzipBounded, sniffArchive } from '../../parsers/decompress.js';
import { parseSitemap } from '../../parsers/sitemap.js';
import { getDocument, getMainDocument } from '../shared/document.js';
import { getRobotsTxt, indexingDirectives } from '../shared/robots.js';

/** Conservative bounds: this is a spot check, not a crawl. */
const MAX_SITEMAP_FILES = 3;
const MAX_SITEMAP_BYTES = 10 * 1024 * 1024;
const SAMPLE_SIZE = 5;

export interface SitemapFile {
  url: string;
  kind: 'urlset' | 'sitemapindex' | 'unreadable' | 'missing';
  urls: number;
  problem: string;
}

export interface SitemapSummary {
  state: 'ok' | 'none' | 'unreadable' | 'too-large' | 'unknown';
  declared: boolean;
  files: SitemapFile[];
  urlCount: number;
  problems: string[];
  sampleProblems: { url: string; problem: string }[];
}

type Fetched =
  | { kind: 'ok'; text: string; url: string }
  | { kind: 'missing' | 'too-large' | 'unknown' | 'unreadable'; detail: string };

async function fetchSitemap(ctx: ScanContext, url: string): Promise<Fetched> {
  const chain = await followRedirects(ctx, url, {
    maxBodyBytes: MAX_SITEMAP_BYTES,
    accept: 'application/xml,text/xml;q=0.9,*/*;q=0.5',
    maxRedirects: 3,
  });
  const final = chain.hops.at(-1);
  if (chain.outcome === 'error')
    return {
      kind: chain.hops.length === 0 && chain.error?.code === 'capacity' ? 'unknown' : 'missing',
      detail: chain.error?.code ?? 'error',
    };
  if (chain.outcome !== 'ok' || final === undefined)
    return { kind: 'missing', detail: 'redirects' };
  if (final.status !== 200) return { kind: 'missing', detail: `HTTP ${final.status}` };
  if (final.bodyTruncated) return { kind: 'too-large', detail: 'larger than the inspection limit' };
  let bytes = final.body;
  // .xml.gz files are often served as application/gzip without Content-Encoding.
  if (sniffArchive(bytes) === 'gzip') {
    try {
      bytes = gunzipBounded(bytes, MAX_SITEMAP_BYTES);
    } catch {
      return {
        kind: 'too-large',
        detail: 'compressed sitemap expands beyond the inspection limit or is corrupt',
      };
    }
  }
  return { kind: 'ok', text: new TextDecoder().decode(bytes), url: final.url };
}

export function getSitemaps(ctx: ScanContext): Promise<SitemapSummary> {
  return ctx.memo('seo:sitemaps', async (): Promise<SitemapSummary> => {
    const page = await getMainDocument(ctx);
    const origin = new URL(page.chain.hops.at(-1)?.url ?? ctx.target.url.toString()).origin;
    const robots = await getRobotsTxt(ctx, origin);
    if (robots.state === 'unknown')
      return {
        state: 'unknown',
        declared: false,
        files: [],
        urlCount: 0,
        problems: [],
        sampleProblems: [],
      };

    const declared = robots.state === 'ok' ? robots.robots.sitemaps : [];
    const queue = declared.length > 0 ? [...declared] : [`${origin}/sitemap.xml`];
    const files: SitemapFile[] = [];
    const problems = new Set<string>();
    const urls: string[] = [];
    let anyRead = false;
    let tooLarge = false;

    while (queue.length > 0 && files.length < MAX_SITEMAP_FILES) {
      const url = queue.shift() ?? '';
      const fetched = await fetchSitemap(ctx, url);
      if (fetched.kind !== 'ok') {
        if (fetched.kind === 'too-large') tooLarge = true;
        files.push({
          url,
          kind: fetched.kind === 'missing' ? 'missing' : 'unreadable',
          urls: 0,
          problem: fetched.detail,
        });
        continue;
      }
      try {
        const parsed = parseSitemap(fetched.text);
        anyRead = true;
        parsed.problems.forEach((p) => problems.add(p));
        files.push({
          url,
          kind: parsed.kind,
          urls: parsed.entries.length,
          problem: parsed.problems.join(', '),
        });
        if (parsed.kind === 'sitemapindex') queue.push(...parsed.entries.map((e) => e.loc));
        else {
          const host = new URL(fetched.url).host;
          if (parsed.entries.some((e) => new URL(e.loc).host !== host)) problems.add('cross-host');
          urls.push(...parsed.entries.map((e) => e.loc));
        }
      } catch (error) {
        files.push({
          url,
          kind: 'unreadable',
          urls: 0,
          problem: error instanceof Error ? error.message : 'invalid XML',
        });
      }
    }

    const base = {
      declared: declared.length > 0,
      files,
      urlCount: urls.length,
      problems: [...problems],
    };
    if (!anyRead) {
      if (declared.length === 0 && files.every((f) => f.kind === 'missing'))
        return { ...base, state: 'none', sampleProblems: [] };
      return { ...base, state: tooLarge ? 'too-large' : 'unreadable', sampleProblems: [] };
    }

    const sampleProblems: { url: string; problem: string }[] = [];
    for (const url of urls.slice(0, SAMPLE_SIZE)) {
      const doc = await getDocument(ctx, url);
      const final = doc.chain.hops.at(-1);
      if (doc.chain.outcome !== 'ok' || final === undefined) {
        sampleProblems.push({ url, problem: doc.chain.error?.code ?? doc.chain.outcome });
      } else if (doc.chain.hops.length > 1) {
        sampleProblems.push({ url, problem: `redirects to ${final.url}` });
      } else if (final.status !== 200) {
        sampleProblems.push({ url, problem: `HTTP ${final.status}` });
      } else if (doc.ok && indexingDirectives(doc.doc, doc.response, 'googlebot').noindex) {
        sampleProblems.push({ url, problem: 'noindex' });
      }
    }
    return { ...base, state: 'ok', sampleProblems };
  });
}
