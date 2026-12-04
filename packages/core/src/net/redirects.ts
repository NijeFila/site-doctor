import type { ScanContext } from '../engine/context.js';
import type { ObservationError } from './observed.js';
import type { HttpMethod, HttpResponse } from './types.js';

export interface RedirectChain {
  /** Every response received, in order. The last one is the final response if `outcome` is `ok`. */
  hops: HttpResponse[];
  outcome: 'ok' | 'loop' | 'too_many_redirects' | 'invalid_location' | 'error';
  /** Set when `outcome` is `error`: the request to `failedUrl` could not complete. */
  error?: ObservationError;
  failedUrl?: string;
  /** Set when a Location header could not be used. */
  badLocation?: string;
}

export interface FollowOptions {
  method?: HttpMethod;
  maxBodyBytes: number;
  accept?: string;
  maxRedirects?: number;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export function isRedirect(status: number): boolean {
  return REDIRECT_STATUSES.has(status);
}

export function headerValue(
  response: Pick<HttpResponse, 'headers'>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  const found = response.headers.find(([key]) => key === lower);
  return found?.[1];
}

export function headerValues(response: Pick<HttpResponse, 'headers'>, name: string): string[] {
  const lower = name.toLowerCase();
  return response.headers.filter(([key]) => key === lower).map(([, value]) => value);
}

/**
 * Follows redirects one request at a time. Each hop goes back through the adapter, so every
 * new destination is validated and resolved again: a redirect cannot reach anything a
 * direct request could not.
 */
export async function followRedirects(
  ctx: ScanContext,
  startUrl: string,
  options: FollowOptions,
): Promise<RedirectChain> {
  const maxRedirects = options.maxRedirects ?? ctx.options.limits.maxRedirects;
  const method = options.method ?? 'GET';
  const hops: HttpResponse[] = [];
  const seen = new Set<string>();
  let current = startUrl;

  for (;;) {
    seen.add(current);
    const request = { url: current, method, maxBodyBytes: options.maxBodyBytes } as const;
    const observed = await ctx.http(
      options.accept === undefined ? request : { ...request, accept: options.accept },
    );
    if (!observed.ok) return { hops, outcome: 'error', error: observed.error, failedUrl: current };

    const response = observed.value;
    hops.push(response);
    if (!isRedirect(response.status)) return { hops, outcome: 'ok' };

    const location = headerValue(response, 'location');
    let next: URL;
    try {
      if (location === undefined || location.trim() === '') throw new Error('missing');
      next = new URL(location.trim(), current);
    } catch {
      return { hops, outcome: 'invalid_location', badLocation: location ?? '' };
    }
    if (next.protocol !== 'http:' && next.protocol !== 'https:') {
      return { hops, outcome: 'invalid_location', badLocation: location ?? '' };
    }
    next.hash = '';
    const nextUrl = next.toString();
    if (seen.has(nextUrl)) return { hops, outcome: 'loop' };
    if (hops.length > maxRedirects) return { hops, outcome: 'too_many_redirects' };
    current = nextUrl;
  }
}

export function finalResponse(chain: RedirectChain): HttpResponse | undefined {
  return chain.outcome === 'ok' ? chain.hops.at(-1) : undefined;
}
