import { parseUntrustedXml, textOf, XmlRejectedError } from './xml.js';

export const SITEMAP_NAMESPACE = 'http://www.sitemaps.org/schemas/sitemap/0.9';
/** sitemaps.org limits: 50,000 URLs and 50 MB uncompressed per file. */
export const SITEMAP_MAX_URLS = 50_000;

export interface SitemapEntry {
  loc: string;
  lastmod: string | null;
}

export interface Sitemap {
  kind: 'urlset' | 'sitemapindex';
  /** URLs (urlset) or child sitemaps (sitemapindex). */
  entries: SitemapEntry[];
  problems: string[];
}

const W3C_DATETIME = /^\d{4}(-\d{2}(-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?)?)?$/;

export function parseSitemap(text: string): Sitemap {
  let doc: Record<string, unknown>;
  try {
    doc = parseUntrustedXml(text, { arrays: ['url', 'sitemap'] });
  } catch (error) {
    throw error instanceof XmlRejectedError ? error : new XmlRejectedError(String(error));
  }
  const root = doc.urlset ?? doc.sitemapindex;
  const kind =
    doc.urlset !== undefined ? 'urlset' : doc.sitemapindex !== undefined ? 'sitemapindex' : null;
  if (kind === null || typeof root !== 'object' || root === null) {
    throw new XmlRejectedError('The root element is neither <urlset> nor <sitemapindex>.');
  }
  const record = root as Record<string, unknown>;
  const problems: string[] = [];
  // The parser drops xmlns attributes with prefixes removed, so read it from the root tag.
  const rootTag = /<(?:[\w-]+:)?(?:urlset|sitemapindex)\b[^>]*>/.exec(text)?.[0] ?? '';
  if (!rootTag.includes(`"${SITEMAP_NAMESPACE}"`) && !rootTag.includes(`'${SITEMAP_NAMESPACE}'`)) {
    problems.push('namespace');
  }

  const items = record[kind === 'urlset' ? 'url' : 'sitemap'];
  const list = Array.isArray(items) ? items : [];
  const entries: SitemapEntry[] = [];
  let badLoc = 0;
  let badDate = 0;
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue;
    const fields = item as Record<string, unknown>;
    const loc = textOf(fields.loc)?.trim() ?? '';
    if (!/^https?:\/\//i.test(loc)) {
      badLoc += 1;
      continue;
    }
    const lastmod = textOf(fields.lastmod)?.trim() ?? null;
    if (lastmod !== null && !W3C_DATETIME.test(lastmod)) badDate += 1;
    entries.push({ loc, lastmod });
  }
  if (badLoc > 0) problems.push('relative-loc');
  if (badDate > 0) problems.push('lastmod-format');
  if (entries.length > SITEMAP_MAX_URLS) problems.push('too-many-urls');
  if (entries.length === 0) problems.push('empty');
  return { kind, entries, problems };
}
