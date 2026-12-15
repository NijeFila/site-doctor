import { defineCheck, outcome, type CheckOutcome, type EvidenceInput } from '../../engine/check.js';
import type { ScanContext } from '../../engine/context.js';
import { headerValue, type RedirectChain } from '../../net/redirects.js';
import type { HttpResponse } from '../../net/types.js';
import { errorEvidence, isTargetFailure, PRIVATE_ADDRESS_DETAIL } from '../shared/failures.js';
import {
  chainRows,
  getMainPage,
  getPage,
  getPlainHttpEntry,
  isBotChallenge,
  originOf,
} from '../shared/page.js';

const HTTP_SOURCE = { kind: 'http' } as const;

function chainEvidence(chain: RedirectChain): EvidenceInput[] {
  const evidence: EvidenceInput[] = [];
  if (chain.hops.length > 0) {
    evidence.push({
      type: 'table',
      key: 'redirect_chain',
      columns: ['status', 'url', 'location'],
      rows: chainRows(chain),
    });
  }
  const last = chain.hops.at(-1);
  if (last !== undefined)
    evidence.push({ type: 'fact', key: 'remote_address', value: last.remoteAddress });
  return evidence;
}

/** Outcome for a chain that ended in a network error, from the point of view of `checkId`. */
function networkFailure(chain: RedirectChain, ctx: ScanContext): CheckOutcome {
  const error = chain.error ?? { code: 'internal' as const, message: 'unknown error' };
  const params = {
    failedUrl: chain.failedUrl ?? ctx.target.url.toString(),
    afterRedirect: chain.hops.length > 0,
    detail: error.detail ?? '',
  };
  const extra = {
    params,
    evidence: [...chainEvidence(chain), ...errorEvidence(error)],
    sources: [HTTP_SOURCE],
  };

  if (!isTargetFailure(error)) return outcome.other('not-measured', 'unavailable', extra);
  switch (error.code) {
    case 'dns_nxdomain':
      return outcome.fail('dns-nxdomain', 'critical', extra);
    case 'dns_nodata':
      return outcome.fail('no-address', 'critical', extra);
    case 'dns_servfail':
      return outcome.fail('dns-servfail', 'critical', extra);
    case 'blocked':
      return error.detail === PRIVATE_ADDRESS_DETAIL
        ? outcome.fail('private-address', 'high', extra)
        : outcome.other('not-measured', 'unavailable', extra);
    case 'connect_refused':
      return outcome.fail('connection-refused', 'critical', extra);
    case 'connect_timeout':
    case 'timeout':
      return outcome.fail('timeout', 'critical', extra);
    case 'tls_error':
      return outcome.fail('tls-error', 'critical', extra);
    default:
      return outcome.fail('connection-failed', 'critical', extra);
  }
}

function statusOutcome(final: HttpResponse, chain: RedirectChain): CheckOutcome {
  const params = { status: final.status, finalUrl: final.url, redirects: chain.hops.length - 1 };
  const extra = { params, evidence: chainEvidence(chain), sources: [HTTP_SOURCE] };
  if (isBotChallenge(final)) return outcome.other('bot-challenge', 'inconclusive', extra);
  const status = final.status;
  if (status >= 200 && status < 300) return outcome.pass('ok', extra);
  if (status === 401 || status === 407) return outcome.fail('auth-required', 'high', extra);
  if (status === 403) return outcome.warn('forbidden', 'medium', extra);
  if (status === 429) return outcome.other('rate-limited', 'inconclusive', extra);
  if (status === 404 || status === 410) return outcome.fail('not-found', 'high', extra);
  if (status >= 400 && status < 500) return outcome.fail('client-error', 'high', extra);
  if (status >= 500) return outcome.fail('server-error', 'critical', extra);
  return outcome.other('unexpected-status', 'inconclusive', extra);
}

export const reachability = defineCheck({
  id: 'http.reachability',
  category: 'availability',
  profiles: ['site'],
  async run(ctx) {
    const chain = await getMainPage(ctx);
    switch (chain.outcome) {
      case 'error':
        return networkFailure(chain, ctx);
      case 'loop':
        return outcome.fail('redirect-loop', 'critical', {
          evidence: chainEvidence(chain),
          sources: [HTTP_SOURCE],
        });
      case 'too_many_redirects':
        return outcome.fail('too-many-redirects', 'critical', {
          params: { redirects: chain.hops.length },
          evidence: chainEvidence(chain),
          sources: [HTTP_SOURCE],
        });
      case 'invalid_location':
        return outcome.fail('invalid-redirect', 'critical', {
          params: { location: chain.badLocation ?? '' },
          evidence: chainEvidence(chain),
          sources: [HTTP_SOURCE],
        });
      case 'ok': {
        const final = chain.hops.at(-1);
        if (final === undefined) return outcome.other('not-measured', 'unavailable');
        return statusOutcome(final, chain);
      }
    }
  },
});

export const redirects = defineCheck({
  id: 'http.redirects',
  category: 'availability',
  profiles: ['site'],
  async run(ctx) {
    const chain = await getMainPage(ctx);
    if (chain.outcome !== 'ok') return outcome.other('no-complete-chain', 'not_applicable');
    const redirectHops = chain.hops.slice(0, -1);
    const evidence = chainEvidence(chain);
    const params = { redirects: redirectHops.length, finalUrl: chain.hops.at(-1)?.url ?? '' };
    const extra = { params, evidence, sources: [HTTP_SOURCE] };

    if (redirectHops.length === 0) return outcome.pass('none', extra);

    // Leaving HTTPS for HTTP mid-chain exposes the request even if the chain ends on HTTPS.
    const downgrade = chain.hops.some((hop, index) => {
      const next = chain.hops[index + 1];
      return next !== undefined && hop.url.startsWith('https:') && next.url.startsWith('http:');
    });
    if (downgrade) return outcome.warn('downgrade', 'medium', extra);
    if (redirectHops.length > 3) return outcome.warn('long-chain', 'low', extra);
    return outcome.pass('short-chain', extra);
  },
});

export const httpsRedirect = defineCheck({
  id: 'http.https-redirect',
  category: 'availability',
  profiles: ['site'],
  async run(ctx) {
    const chain = await getPlainHttpEntry(ctx);
    const evidence = chainEvidence(chain);
    const extra = { evidence, sources: [HTTP_SOURCE] };

    // Redirected to the HTTPS site, which then failed the same way the start page did: the
    // redirect itself works, and http.reachability already reports the HTTPS failure.
    const main = await getMainPage(ctx);
    const failedAtHttps =
      chain.outcome === 'error' &&
      chain.hops.length > 0 &&
      main.outcome === 'error' &&
      chain.failedUrl !== undefined &&
      chain.failedUrl.startsWith('https:') &&
      originOf(chain.failedUrl) === originOf(main.failedUrl ?? ctx.target.url.toString());
    if (chain.outcome === 'error' && !failedAtHttps) {
      const error = chain.error;
      if (
        error !== undefined &&
        chain.hops.length === 0 &&
        (error.code === 'connect_refused' || error.code === 'connect_timeout')
      ) {
        return outcome.warn('port-closed', 'low', {
          ...extra,
          evidence: [...evidence, ...errorEvidence(error)],
        });
      }
      // DNS failures and the like are reported by http.reachability; repeating them here adds noise.
      return outcome.other('not-measured', 'inconclusive', {
        ...extra,
        evidence: error === undefined ? evidence : [...evidence, ...errorEvidence(error)],
      });
    }
    if (chain.outcome !== 'ok' && !failedAtHttps)
      return outcome.fail('broken-redirect', 'high', extra);

    const finalUrl = failedAtHttps ? (chain.failedUrl ?? '') : chain.hops.at(-1)?.url;
    const first = chain.hops[0];
    if (finalUrl === undefined || first === undefined)
      return outcome.other('not-measured', 'inconclusive', extra);

    const params = {
      finalUrl,
      firstStatus: first.status,
      redirects: failedAtHttps ? chain.hops.length : chain.hops.length - 1,
    };
    if (!finalUrl.startsWith('https:')) {
      return outcome.fail('no-redirect', 'medium', { ...extra, params });
    }
    if (!firstRedirectIsHttps(first)) return outcome.warn('indirect', 'low', { ...extra, params });
    if (first.status === 302 || first.status === 303 || first.status === 307) {
      return outcome.warn('temporary', 'low', { ...extra, params });
    }
    return outcome.pass('redirects', { ...extra, params });
  },
});

function firstRedirectIsHttps(first: HttpResponse): boolean {
  try {
    return new URL(headerValue(first, 'location') ?? '', first.url).protocol === 'https:';
  } catch {
    return false;
  }
}

/** www.example.com for example.com and the reverse. Null for other subdomains. */
function counterpart(ctx: ScanContext): string | null {
  const { hostname, domain } = ctx.target;
  if (hostname === domain) return `www.${domain}`;
  if (hostname === `www.${domain}`) return domain;
  return null;
}

export const hostVariants = defineCheck({
  id: 'http.host-variants',
  category: 'availability',
  profiles: ['site'],
  async run(ctx) {
    const other = counterpart(ctx);
    if (other === null)
      return outcome.other('not-www-pair', 'not_applicable', {
        params: { hostname: ctx.target.hostname },
      });

    const [a, aaaa] = await Promise.all([ctx.dns(other, 'A'), ctx.dns(other, 'AAAA')]);
    if (!a.ok || !aaaa.ok) {
      return outcome.other('not-measured', 'unavailable', { params: { other } });
    }
    const hasAddress = [...a.value.answers, ...aaaa.value.answers].some(
      (record) => record.data.type === 'A' || record.data.type === 'AAAA',
    );
    if (!hasAddress) {
      return outcome.warn('variant-missing', 'low', {
        params: { other, rcode: a.value.rcode },
        sources: [{ kind: 'dns', detail: a.value.server }],
      });
    }

    const [mine, theirs] = await Promise.all([getMainPage(ctx), getPage(ctx, `https://${other}/`)]);
    const params = {
      other,
      finalUrl: mine.hops.at(-1)?.url ?? '',
      otherFinalUrl: theirs.hops.at(-1)?.url ?? '',
    };
    const evidence: EvidenceInput[] = [
      {
        type: 'table',
        key: 'redirect_chain',
        columns: ['status', 'url', 'location'],
        rows: chainRows(theirs),
      },
    ];
    const extra = { params, evidence, sources: [HTTP_SOURCE] };

    if (theirs.outcome === 'error') {
      const error = theirs.error;
      if (error !== undefined && error.code === 'tls_error') {
        return outcome.fail('variant-tls-error', 'medium', {
          ...extra,
          evidence: [...evidence, ...errorEvidence(error)],
        });
      }
      if (error !== undefined && isTargetFailure(error)) {
        return outcome.warn('variant-unreachable', 'low', {
          ...extra,
          evidence: [...evidence, ...errorEvidence(error)],
        });
      }
      return outcome.other('not-measured', 'unavailable', extra);
    }
    if (theirs.outcome !== 'ok' || mine.outcome !== 'ok')
      return outcome.other('not-measured', 'inconclusive', extra);

    const theirFinal = theirs.hops.at(-1);
    const myFinal = mine.hops.at(-1);
    if (theirFinal === undefined || myFinal === undefined)
      return outcome.other('not-measured', 'inconclusive', extra);
    if (theirFinal.status >= 400)
      return outcome.warn('variant-error', 'low', {
        ...extra,
        params: { ...params, status: theirFinal.status },
      });
    if (new URL(theirFinal.url).host === new URL(myFinal.url).host)
      return outcome.pass('consistent', extra);
    return outcome.warn('duplicate', 'low', extra);
  },
});

export const httpChecks = [reachability, redirects, httpsRedirect, hostVariants];
