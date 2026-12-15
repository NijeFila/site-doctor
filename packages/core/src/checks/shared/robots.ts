import type { ScanContext } from '../../engine/context.js';
import { followRedirects, headerValues } from '../../net/redirects.js';
import type { DocumentFact } from './document.js';
import type { ObservationError } from '../../net/observed.js';
import type { HttpResponse } from '../../net/types.js';
import type { PageDocument } from '../../parsers/html.js';
import { parseRobots, type RobotsTxt } from '../../parsers/robots.js';
import { isTargetFailure } from './failures.js';
import { contentType, isBotChallenge } from './page.js';

/**
 * How crawlers must treat robots.txt depends on how fetching it went (RFC 9309 section 2.3.1):
 * a 2xx body is parsed, a 4xx means "no restrictions", and a 5xx or network failure means
 * "assume everything is disallowed".
 */
export type RobotsFact =
  | { state: 'ok'; url: string; robots: RobotsTxt; response: HttpResponse; looksLikeHtml: boolean }
  | { state: 'unavailable'; url: string; status: number }
  | { state: 'unreachable'; url: string; status: number | null; error?: ObservationError }
  | { state: 'unknown'; url: string; error: ObservationError };

const ROBOTS_MAX_BYTES = 512 * 1024;

export function getRobotsTxt(ctx: ScanContext, origin: string): Promise<RobotsFact> {
  const url = `${origin}/robots.txt`;
  return ctx.memo(`robots:${url}`, async (): Promise<RobotsFact> => {
    const chain = await followRedirects(ctx, url, {
      maxBodyBytes: ROBOTS_MAX_BYTES,
      accept: 'text/plain,*/*;q=0.5',
      maxRedirects: 5,
    });
    if (chain.outcome === 'error' && chain.error !== undefined) {
      return isTargetFailure(chain.error)
        ? { state: 'unreachable', url, status: null, error: chain.error }
        : { state: 'unknown', url, error: chain.error };
    }
    const final = chain.hops.at(-1);
    // Redirect loops count as unreachable; crawlers give up the same way.
    if (chain.outcome !== 'ok' || final === undefined)
      return { state: 'unreachable', url, status: final?.status ?? null };
    if (final.status >= 500) return { state: 'unreachable', url, status: final.status };
    if (final.status >= 400) return { state: 'unavailable', url, status: final.status };
    const text = new TextDecoder().decode(final.body);
    const type = contentType(final);
    return {
      state: 'ok',
      url,
      robots: parseRobots(text),
      response: final,
      looksLikeHtml: type === 'text/html' || /^\s*<(!doctype|html)/i.test(text),
    };
  });
}

/** Statuses a site, firewall or bot-protection service uses to turn a client away. */
const REFUSAL_STATUSES = new Set([401, 403, 418, 429]);

/** A response that turned Site Doctor away rather than describing the resource. */
export function isRefusal(response: HttpResponse): boolean {
  return REFUSAL_STATUSES.has(response.status) || isBotChallenge(response);
}

/** The start page was refused or met with a bot challenge, so other refusals may be about us. */
export function pageRefused(page: DocumentFact): boolean {
  return (
    !page.ok &&
    (page.reason === 'bot-challenge' ||
      (page.reason === 'error-status' && page.response !== undefined && isRefusal(page.response)))
  );
}

/**
 * Whether robots.txt, as Site Doctor received it, says anything about what crawlers see.
 *
 * - `site-unreachable`: the start page and robots.txt both failed at the network level
 *   (DNS, refused connection, TLS error). http.reachability reports that once; robots
 *   checks must not repeat it as "robots.txt unreachable, so crawling is blocked".
 * - `refused`: the start page was refused or answered with a bot challenge, and robots.txt
 *   did not come back either. That describes how the site treats Site Doctor, not what
 *   crawlers are told, so no crawler verdict can be drawn from it.
 */
export type RobotsReliability = 'usable' | 'site-unreachable' | 'refused';

export function robotsReliability(page: DocumentFact, robots: RobotsFact): RobotsReliability {
  if (
    page.chain.outcome === 'error' &&
    robots.state === 'unreachable' &&
    robots.error !== undefined
  )
    return 'site-unreachable';
  if (!pageRefused(page)) return 'usable';
  if (robots.state === 'unavailable' && REFUSAL_STATUSES.has(robots.status)) return 'refused';
  // A server error, or a connection the firewall resets, behind a refused start page.
  if (robots.state === 'unreachable') return 'refused';
  return 'usable';
}

export interface IndexingDirectives {
  noindex: boolean;
  nofollow: boolean;
  /** Where each directive came from, e.g. "meta robots", "X-Robots-Tag (googlebot)". */
  sources: string[];
}

function applyDirectives(target: IndexingDirectives, value: string, source: string): void {
  const parts = value
    .toLowerCase()
    .split(',')
    .map((p) => p.trim());
  if (parts.includes('noindex') || parts.includes('none')) {
    target.noindex = true;
    target.sources.push(source);
  }
  if (parts.includes('nofollow') || parts.includes('none')) target.nofollow = true;
}

/**
 * Indexing directives that apply to a crawler: the generic `robots` meta tag and
 * X-Robots-Tag, plus those addressed to its token (`googlebot`, "X-Robots-Tag: bingbot: noindex").
 * Pass token null for directives that apply to every crawler.
 */
export function indexingDirectives(
  doc: PageDocument | null,
  response: HttpResponse | null,
  token: string | null,
): IndexingDirectives {
  const result: IndexingDirectives = { noindex: false, nofollow: false, sources: [] };
  const names = new Set(['robots', ...(token === null ? [] : [token.toLowerCase()])]);
  for (const meta of doc?.metas ?? []) {
    if (meta.name !== null && names.has(meta.name))
      applyDirectives(result, meta.content, `meta ${meta.name}`);
  }
  for (const header of response === null ? [] : headerValues(response, 'x-robots-tag')) {
    // "googlebot: noindex" targets one crawler; a bare value targets all. Directive values
    // such as "unavailable_after: <date>" also contain a colon, so only known-looking
    // agent prefixes are treated as targets.
    const prefixed = /^\s*([a-z][a-z0-9_-]*)\s*:\s*(.*)$/i.exec(header);
    const agent = prefixed?.[1]?.toLowerCase();
    if (
      prefixed !== null &&
      agent !== undefined &&
      agent !== 'unavailable_after' &&
      agent !== 'max-snippet' &&
      agent !== 'max-image-preview' &&
      agent !== 'max-video-preview'
    ) {
      if (names.has(agent)) applyDirectives(result, prefixed[2] ?? '', `X-Robots-Tag (${agent})`);
      continue;
    }
    applyDirectives(result, header, 'X-Robots-Tag');
  }
  return result;
}
