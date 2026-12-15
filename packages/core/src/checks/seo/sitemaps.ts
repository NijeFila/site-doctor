import type { ScanContext } from '../../engine/context.js';
import { followRedirects } from '../../net/redirects.js';
import { registrableDomain } from '../../net/target.js';
import { gunzipBounded, sniffArchive } from '../../parsers/decompress.js';
import { parseSitemap } from '../../parsers/sitemap.js';
import { getDocument, getMainDocument } from '../shared/document.js';
import { contentType } from '../shared/page.js';
import {
  getRobotsTxt,
  indexingDirectives,
  isRefusal,
  pageRefused,
  robotsReliability,
} from '../shared/robots.js';

/** Conservative bounds: this is a spot check, not a crawl. */
const MAX_SITEMAP_FILES = 3;
const MAX_SITEMAP_BYTES = 10 * 1024 * 1024;
const SAMPLE_SIZE = 5;

export interface SitemapFile {
  url: string;
  kind: 'urlset' | 'sitemapindex' | 'unreadable' | 'missing' | 'refused';
  urls: number;
  problem: string;
}

export interface SitemapSummary {
  /**
   * `no-page`: the website itself could not be reached. `refused`: the sitemap turned Site
   * Doctor away (HTTP 401, 403, 429, bot protection), which says nothing about crawlers.
   */
  state: 'ok' | 'none' | 'unreadable' | 'too-large' | 'unknown' | 'no-page' | 'refused';
  declared: boolean;
  files: SitemapFile[];
  urlCount: number;
  /** Sitemap files listed in an index but not opened because of the file limit. */
  unread: number;
  /** Listed URLs that were requested as a sample (same-site URLs only). */
  sampled: number;
  problems: string[];
  sampleProblems: { url: string; problem: string }[];
}

type Fetched =
  | { kind: 'ok'; text: string; url: string; html: boolean }
  | { kind: 'missing' | 'too-large' | 'unknown' | 'unreadable' | 'refused'; detail: string };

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
  if (isRefusal(final)) return { kind: 'refused', detail: `HTTP ${final.status}` };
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
  const text = new TextDecoder().decode(bytes);
  const html = contentType(final) === 'text/html' || /^\s*<(!doctype html|html)/i.test(text);
  return { kind: 'ok', text, url: final.url, html };
}

function sameSite(a: string, b: string): boolean {
  try {
    const left = registrableDomain(new URL(a).hostname);
    return left !== null && left === registrableDomain(new URL(b).hostname);
  } catch {
    return false;
  }
}

export function getSitemaps(ctx: ScanContext): Promise<SitemapSummary> {
  return ctx.memo('seo:sitemaps', async (): Promise<SitemapSummary> => {
    const page = await getMainDocument(ctx);
    const pageUrl = page.chain.hops.at(-1)?.url ?? ctx.target.url.toString();
    const origin = new URL(pageUrl).origin;
    const robots = await getRobotsTxt(ctx, origin);
    const nothing = {
      declared: false,
      files: [],
      urlCount: 0,
      unread: 0,
      sampled: 0,
      problems: [],
      sampleProblems: [],
    };
    const reliability = robotsReliability(page, robots);
    if (reliability === 'site-unreachable') return { ...nothing, state: 'no-page' };
    if (reliability === 'refused') return { ...nothing, state: 'refused' };
    if (robots.state === 'unknown') return { ...nothing, state: 'unknown' };

    const declared = robots.state === 'ok' ? robots.robots.sitemaps : [];
    const queue = declared.length > 0 ? [...declared] : [`${origin}/sitemap.xml`];
    const queued = new Set(queue);
    const files: SitemapFile[] = [];
    const problems = new Set<string>();
    const urls: string[] = [];
    let anyRead = false;
    let tooLarge = false;
    let emptyFiles = 0;

    const guessed = declared.length === 0;
    const turnedAway = pageRefused(page);
    while (queue.length > 0 && files.length < MAX_SITEMAP_FILES) {
      const url = queue.shift() ?? '';
      const fetched = await fetchSitemap(ctx, url);
      // Without a declaration /sitemap.xml is only a guess. Storage services such as S3 answer
      // 403 for a key that does not exist, so a refusal there means "no sitemap" unless the
      // whole site turns Site Doctor away.
      if (fetched.kind === 'refused' && guessed && !turnedAway) {
        files.push({ url, kind: 'missing', urls: 0, problem: fetched.detail });
        continue;
      }
      if (fetched.kind !== 'ok') {
        if (fetched.kind === 'too-large') tooLarge = true;
        files.push({
          url,
          kind:
            fetched.kind === 'missing' || fetched.kind === 'refused' ? fetched.kind : 'unreadable',
          urls: 0,
          problem: fetched.detail,
        });
        continue;
      }
      try {
        const parsed = parseSitemap(fetched.text);
        anyRead = true;
        // An empty file next to others is normal (a news sitemap with no recent articles);
        // emptiness is judged once all files are known.
        for (const problem of parsed.problems) if (problem !== 'empty') problems.add(problem);
        if (parsed.problems.includes('empty')) emptyFiles += 1;
        files.push({
          url,
          kind: parsed.kind,
          urls: parsed.entries.length,
          problem: parsed.problems.join(', '),
        });
        if (parsed.kind === 'sitemapindex') {
          for (const entry of parsed.entries) {
            if (queued.has(entry.loc)) continue;
            queued.add(entry.loc);
            queue.push(entry.loc);
          }
        } else {
          const host = new URL(fetched.url).host;
          if (parsed.entries.some((e) => new URL(e.loc).host !== host)) problems.add('cross-host');
          urls.push(...parsed.entries.map((e) => e.loc));
        }
      } catch (error) {
        // An HTML page at the guessed address is the site's "not found" page served with 200,
        // not a broken sitemap. (A real sitemap sent as text/html parses above.)
        files.push({
          url,
          kind: fetched.html && guessed ? 'missing' : 'unreadable',
          urls: 0,
          problem: fetched.html
            ? 'HTML page'
            : error instanceof Error
              ? error.message
              : 'invalid XML',
        });
      }
    }
    if (emptyFiles > 0 && urls.length === 0 && queue.length === 0) problems.add('empty');

    const base = {
      declared: declared.length > 0,
      files,
      urlCount: urls.length,
      unread: queue.length,
      problems: [...problems],
    };
    const sample = urls.filter((u) => sameSite(u, pageUrl)).slice(0, SAMPLE_SIZE);
    if (!anyRead) {
      const none = { ...base, sampled: 0, sampleProblems: [] };
      if (files.some((f) => f.kind === 'refused')) return { ...none, state: 'refused' };
      if (guessed && files.every((f) => f.kind === 'missing')) return { ...none, state: 'none' };
      return { ...none, state: tooLarge ? 'too-large' : 'unreadable' };
    }

    // Only the site's own pages are sampled: a sitemap is untrusted input and must not make
    // Site Doctor send requests to other sites.
    const sampleProblems: { url: string; problem: string }[] = [];
    let sampled = 0;
    for (const url of sample) {
      const doc = await getDocument(ctx, url);
      const final = doc.chain.hops.at(-1);
      const completed = doc.chain.outcome === 'ok' && final !== undefined;
      // The site turns Site Doctor away everywhere; this says nothing about the URL.
      if (turnedAway && completed && isRefusal(final)) continue;
      sampled += 1;
      if (!completed || final === undefined) {
        sampleProblems.push({ url, problem: doc.chain.error?.code ?? doc.chain.outcome });
      } else if (doc.chain.hops.length > 1) {
        sampleProblems.push({ url, problem: `redirects to ${final.url}` });
      } else if (final.status !== 200) {
        sampleProblems.push({ url, problem: `HTTP ${final.status}` });
      } else if (doc.ok && indexingDirectives(doc.doc, doc.response, 'googlebot').noindex) {
        sampleProblems.push({ url, problem: 'noindex' });
      }
    }
    return { ...base, state: 'ok', sampled, sampleProblems };
  });
}
