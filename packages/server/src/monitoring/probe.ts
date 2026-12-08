import {
  DEFAULT_LIMITS,
  finalResponse,
  followRedirects,
  isTargetFailure,
  parseTarget,
  ScanContext,
  type NetworkAdapter,
} from '@site-doctor/core';

export type ProbeOutcome = 'up' | 'down' | 'unknown';

export interface ProbeResult {
  outcome: ProbeOutcome;
  status: number | null;
  /** Error code, e.g. `connect_timeout` or `http_503`. */
  error: string | null;
  ttfbMs: number | null;
  totalMs: number;
}

const PROBE_TIMEOUT_MS = 15_000;

/**
 * One availability probe: GET the monitored URL, follow up to five redirects, and judge the
 * final status. A failure that only says something about us (our resolver, our capacity, a
 * cancelled request) is `unknown`, never `down`. A 4xx status listed in `acceptedStatuses`
 * counts as up (a page behind a password answers 401 and works as intended); the status is
 * still recorded as received. A 5xx is never accepted: it is the server failing.
 */
export async function probeOnce(
  adapter: NetworkAdapter,
  url: string,
  signal: AbortSignal,
  clock: () => Date,
  acceptedStatuses: readonly number[] = [],
): Promise<ProbeResult> {
  const started = performance.now();
  const target = parseTarget(url, 'site');
  const ctx = new ScanContext(
    target,
    adapter,
    {
      profile: 'site',
      locale: 'en',
      dkimSelectors: [],
      extraUrls: [],
      expectations: {},
      publicResolvers: [],
      limits: {
        ...DEFAULT_LIMITS,
        maxRequests: 8,
        requestTimeoutMs: PROBE_TIMEOUT_MS,
        maxRedirects: 5,
      },
    },
    signal,
    clock,
  );
  const chain = await followRedirects(ctx, target.url.toString(), { maxBodyBytes: 64 * 1024 });
  const totalMs = Math.round(performance.now() - started);
  const last = finalResponse(chain);

  if (chain.outcome === 'error' && chain.error !== undefined) {
    const outcome: ProbeOutcome = isTargetFailure(chain.error) ? 'down' : 'unknown';
    const error =
      chain.error.detail === undefined
        ? chain.error.code
        : `${chain.error.code}:${chain.error.detail}`;
    return { outcome, status: null, error, ttfbMs: null, totalMs };
  }
  if (last === undefined || chain.outcome !== 'ok') {
    // Redirect loop or too many redirects: the site is misconfigured for visitors too.
    return {
      outcome: 'down',
      status: chain.hops.at(-1)?.status ?? null,
      error: `redirect_${chain.outcome}`,
      ttfbMs: null,
      totalMs,
    };
  }
  const ttfbMs = Math.round(chain.hops[0]?.timings.ttfbMs ?? 0);
  const accepted =
    last.status >= 400 && last.status < 500 && acceptedStatuses.includes(last.status);
  if (last.status >= 400 && !accepted)
    return { outcome: 'down', status: last.status, error: `http_${last.status}`, ttfbMs, totalMs };
  return { outcome: 'up', status: last.status, error: null, ttfbMs, totalMs };
}

/**
 * Asks public resolvers about the `com` delegation. When none answers, the problem is our own
 * network, and a failed probe at the same moment is not evidence against the site. Uses DNS
 * rather than fetching some well-known website, so it puts no load on third-party sites.
 */
export async function canaryHealthy(
  adapter: NetworkAdapter,
  resolvers: string[],
  signal: AbortSignal,
): Promise<boolean> {
  const answers = await Promise.allSettled(
    resolvers.map((server) =>
      adapter.dns({ name: 'com', type: 'NS', server, timeoutMs: 4000, signal }),
    ),
  );
  return answers.some((a) => a.status === 'fulfilled' && a.value.rcode === 'NOERROR');
}
