import type { ScanContext } from '../../engine/context.js';
import { followRedirects, headerValue, type RedirectChain } from '../../net/redirects.js';
import type { HttpResponse } from '../../net/types.js';

export const HTML_ACCEPT = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5';

/** Small bodies for requests where only status and headers matter. */
export const HEADERS_ONLY_BYTES = 16 * 1024;

/** The start URL with redirects followed and the final body read up to the page limit. */
export function getMainPage(ctx: ScanContext): Promise<RedirectChain> {
  return getPage(ctx, ctx.target.url.toString());
}

export function getPage(ctx: ScanContext, url: string): Promise<RedirectChain> {
  return ctx.memo(`page:${url}`, () =>
    followRedirects(ctx, url, {
      maxBodyBytes: ctx.options.limits.maxPageBytes,
      accept: HTML_ACCEPT,
    }),
  );
}

/** `http://<hostname>/`, to see how plain-HTTP visitors are treated. */
export function getPlainHttpEntry(ctx: ScanContext): Promise<RedirectChain> {
  const url = `http://${ctx.target.hostname}/`;
  return ctx.memo(`page:plain:${url}`, () =>
    followRedirects(ctx, url, { maxBodyBytes: HEADERS_ONLY_BYTES, accept: HTML_ACCEPT }),
  );
}

export function contentType(response: HttpResponse): string {
  return (headerValue(response, 'content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

export function isHtml(response: HttpResponse): boolean {
  const type = contentType(response);
  return type === 'text/html' || type === 'application/xhtml+xml';
}

const META_CHARSET = /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_.:-]+)/i;

/**
 * Decodes a body the way a browser would pick the encoding, simplified: Content-Type
 * charset, then a <meta charset> in the first 1024 bytes, then UTF-8. Unknown labels
 * fall back to UTF-8 rather than failing the check.
 */
export function decodeBody(response: HttpResponse): string {
  const fromHeader = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(
    headerValue(response, 'content-type') ?? '',
  )?.[1];
  const head = new TextDecoder('latin1').decode(response.body.subarray(0, 1024));
  const fromMeta = META_CHARSET.exec(head)?.[1];
  for (const label of [fromHeader, fromMeta, 'utf-8']) {
    if (label === undefined) continue;
    try {
      return new TextDecoder(label.toLowerCase(), { fatal: false }).decode(response.body);
    } catch {
      // Unknown encoding label: try the next candidate.
    }
  }
  return new TextDecoder('utf-8').decode(response.body);
}

/** "301 https://a/ → 200 https://b/" style rows for evidence tables. */
export function chainRows(chain: RedirectChain): Record<string, string | number>[] {
  return chain.hops.map((hop) => ({
    status: hop.status,
    url: hop.url,
    location: headerValue(hop, 'location') ?? '',
  }));
}

export function originOf(url: string): string {
  return new URL(url).origin;
}

/**
 * Bot-protection services sometimes answer automated requests with a challenge page instead
 * of the site. Results based on such a response describe the challenge, not the site.
 */
export function isBotChallenge(response: HttpResponse): boolean {
  if (headerValue(response, 'cf-mitigated') === 'challenge') return true;
  if (response.status !== 403 && response.status !== 503 && response.status !== 429) return false;
  const sample = new TextDecoder().decode(response.body.subarray(0, 8192));
  return /challenge-platform|cf-chl-|_Incapsula_Resource|ddos-guard|sucuri_cloudproxy/i.test(
    sample,
  );
}
