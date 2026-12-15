import { defineCheck, outcome, type CheckOutcome } from '../../engine/check.js';
import type { ScanContext } from '../../engine/context.js';
import { headerValue, headerValues } from '../../net/redirects.js';
import type { HttpResponse } from '../../net/types.js';
import type { PageDocument } from '../../parsers/html.js';
import { getMainDocument } from '../shared/document.js';
import { getMainPage, isBotChallenge } from '../shared/page.js';

/**
 * Passive reading of response headers and HTML. Nothing here sends anything but the GET
 * that fetched the page. Severities are deliberately modest: a missing header is a missed
 * layer of defense, not a vulnerability by itself.
 */

interface FinalResponse {
  response: HttpResponse;
  doc: PageDocument | null;
}

async function finalResponse(ctx: ScanContext): Promise<FinalResponse | CheckOutcome> {
  const chain = await getMainPage(ctx);
  const response = chain.outcome === 'ok' ? chain.hops.at(-1) : undefined;
  if (response === undefined || response.status >= 400)
    return outcome.other('no-page', 'not_applicable');
  const document = await getMainDocument(ctx);
  return { response, doc: document.ok ? document.doc : null };
}

function isOutcome(value: FinalResponse | CheckOutcome): value is CheckOutcome {
  return 'outcome' in value;
}

const headerSource = (response: HttpResponse) => [
  { kind: 'http', detail: `response headers of ${response.url}` },
];
const headerEvidence = (name: string, values: string[]) => [
  {
    type: 'list' as const,
    key: 'header_values',
    items: values.length > 0 ? values.map((v) => `${name}: ${v}`) : [],
  },
];

export const hsts = defineCheck({
  id: 'security.hsts',
  category: 'security',
  profiles: ['site'],
  async run(ctx) {
    const final = await finalResponse(ctx);
    if (isOutcome(final)) return final;
    const { response } = final;
    if (!response.url.startsWith('https:')) return outcome.other('not-https', 'not_applicable');
    const value = headerValue(response, 'strict-transport-security');
    const extra = {
      evidence: headerEvidence('Strict-Transport-Security', value === undefined ? [] : [value]),
      sources: headerSource(response),
    };
    if (value === undefined) return outcome.warn('missing', 'low', extra);
    const maxAge = /max-age\s*=\s*"?(\d+)"?/i.exec(value)?.[1];
    if (maxAge === undefined) return outcome.warn('invalid', 'low', extra);
    const seconds = Number(maxAge);
    const params = {
      seconds,
      days: Math.floor(seconds / 86400),
      includeSubDomains: /includesubdomains/i.test(value),
      preload: /\bpreload\b/i.test(value),
    };
    if (seconds === 0) return outcome.warn('disabled', 'medium', { ...extra, params });
    if (seconds < 180 * 86400) return outcome.warn('short', 'low', { ...extra, params });
    return outcome.pass('ok', { ...extra, params });
  },
});

type Directives = Map<string, string[]>;

export function parseCsp(policy: string): Directives {
  const directives: Directives = new Map();
  for (const part of policy.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name === undefined || name === '') continue;
    const key = name.toLowerCase();
    if (!directives.has(key))
      directives.set(
        key,
        values.map((v) => v.toLowerCase()),
      ); // first one wins
  }
  return directives;
}

/**
 * Policies in force: each header, split where one header carries several comma-separated
 * policies, plus <meta http-equiv> policies unless `headersOnly`. Browsers ignore
 * frame-ancestors, sandbox and reporting in a meta policy, so framing reads headers only.
 */
function cspPolicies(final: FinalResponse, headersOnly = false): string[] {
  const fromHeaders = headerValues(final.response, 'content-security-policy')
    .flatMap((value) => value.split(','))
    .filter((policy) => policy.trim() !== '');
  if (headersOnly) return fromHeaders;
  const fromMeta = (final.doc?.metas ?? [])
    .filter((m) => m.httpEquiv === 'content-security-policy')
    .map((m) => m.content);
  return [...fromHeaders, ...fromMeta];
}

export const csp = defineCheck({
  id: 'security.csp',
  category: 'security',
  profiles: ['site'],
  async run(ctx) {
    const final = await finalResponse(ctx);
    if (isOutcome(final)) return final;
    const policies = cspPolicies(final);
    const reportOnly = headerValues(final.response, 'content-security-policy-report-only');
    const extra = {
      evidence: headerEvidence('Content-Security-Policy', policies),
      sources: headerSource(final.response),
    };
    if (policies.length === 0) {
      return reportOnly.length > 0
        ? outcome.warn('report-only', 'low', extra)
        : outcome.warn('missing', 'low', extra);
    }
    // A resource must satisfy every policy sent, so a weakness only counts if all share it.
    const parsed = policies.map(parseCsp);
    const scriptSources = parsed.map((d) => d.get('script-src') ?? d.get('default-src'));
    if (scriptSources.every((s) => s === undefined))
      return outcome.warn('no-script-restriction', 'low', extra);
    const weakInline = scriptSources.every(
      (s) =>
        s === undefined ||
        (s.includes("'unsafe-inline'") &&
          !s.some(
            (v) => v.startsWith("'nonce-") || v.startsWith("'sha") || v === "'strict-dynamic'",
          )),
    );
    if (weakInline) return outcome.warn('unsafe-inline', 'low', extra);
    const broad = scriptSources.every(
      (s) =>
        s === undefined ||
        s.some((v) => v === '*' || v === 'https:' || v === 'http:' || v === 'data:'),
    );
    if (broad) return outcome.warn('broad-sources', 'low', extra);
    return outcome.pass('ok', extra);
  },
});

export const framing = defineCheck({
  id: 'security.framing',
  category: 'security',
  profiles: ['site'],
  async run(ctx) {
    const final = await finalResponse(ctx);
    if (isOutcome(final)) return final;
    const xfo = headerValue(final.response, 'x-frame-options')?.trim().toUpperCase();
    const ancestors = cspPolicies(final, true)
      .map(parseCsp)
      .find((d) => d.has('frame-ancestors'))
      ?.get('frame-ancestors');
    const params = { xfo: xfo ?? '', frameAncestors: ancestors?.join(' ') ?? '' };
    const extra = { params, sources: headerSource(final.response) };
    if (ancestors !== undefined) return outcome.pass('frame-ancestors', extra);
    if (xfo === 'DENY' || xfo === 'SAMEORIGIN') return outcome.pass('x-frame-options', extra);
    if (xfo !== undefined && xfo.startsWith('ALLOW-FROM'))
      return outcome.warn('allow-from', 'low', extra);
    return outcome.warn('missing', 'low', extra);
  },
});

export const contentTypeOptions = defineCheck({
  id: 'security.content-type-options',
  category: 'security',
  profiles: ['site'],
  async run(ctx) {
    const final = await finalResponse(ctx);
    if (isOutcome(final)) return final;
    const value = headerValue(final.response, 'x-content-type-options');
    const extra = { sources: headerSource(final.response) };
    return value?.trim().toLowerCase() === 'nosniff'
      ? outcome.pass('ok', extra)
      : outcome.warn('missing', 'low', extra);
  },
});

const REFERRER_VALUES = new Set([
  'no-referrer',
  'no-referrer-when-downgrade',
  'origin',
  'origin-when-cross-origin',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
  'unsafe-url',
]);

export const referrerPolicy = defineCheck({
  id: 'security.referrer-policy',
  category: 'security',
  profiles: ['site'],
  async run(ctx) {
    const final = await finalResponse(ctx);
    if (isOutcome(final)) return final;
    const header = headerValue(final.response, 'referrer-policy');
    const meta = final.doc?.metas.find((m) => m.name === 'referrer')?.content;
    const raw = header ?? meta;
    const extra = { params: { policy: raw ?? '' }, sources: headerSource(final.response) };
    if (raw === undefined) return outcome.pass('browser-default', extra);
    // Browsers use the last value they understand.
    const tokens = raw
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    const effective = [...tokens].reverse().find((t) => REFERRER_VALUES.has(t));
    if (effective === undefined) return outcome.warn('invalid', 'low', extra);
    if (effective === 'unsafe-url' || effective === 'no-referrer-when-downgrade') {
      return outcome.warn('leaky', 'low', { ...extra, params: { policy: effective } });
    }
    return outcome.pass('set', { ...extra, params: { policy: effective } });
  },
});

export const permissionsPolicy = defineCheck({
  id: 'security.permissions-policy',
  category: 'security',
  profiles: ['site'],
  async run(ctx) {
    const final = await finalResponse(ctx);
    if (isOutcome(final)) return final;
    const value = headerValue(final.response, 'permissions-policy');
    const legacy = headerValue(final.response, 'feature-policy');
    const extra = {
      evidence: headerEvidence('Permissions-Policy', value === undefined ? [] : [value]),
      sources: headerSource(final.response),
    };
    if (value !== undefined) {
      const valid = value
        .split(',')
        .every(
          (part) =>
            part.trim() === '' || /^[a-z0-9-]+=(\*|\(.*\)|self|"[^"]*")$/i.test(part.trim()),
        );
      return valid ? outcome.pass('set', extra) : outcome.warn('invalid', 'low', extra);
    }
    if (legacy !== undefined) return outcome.warn('legacy', 'low', extra);
    return outcome.pass('not-set', extra);
  },
});

interface CookieInfo {
  name: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: string;
  problems: string[];
}

const SESSION_LIKE = /sess|sid|auth|token|login|jwt|remember/i;

/** Attributes only; cookie values are never kept, shown or stored. */
export function inspectCookie(header: string, https: boolean): CookieInfo {
  const [pair = '', ...attributes] = header.split(';');
  const name = pair.split('=')[0]?.trim() ?? '';
  const attrs = new Map(
    attributes.map((a) => {
      const [key = '', ...rest] = a.split('=');
      return [key.trim().toLowerCase(), rest.join('=').trim()] as const;
    }),
  );
  const secure = attrs.has('secure');
  const httpOnly = attrs.has('httponly');
  const sameSite = (attrs.get('samesite') ?? '').toLowerCase();
  const problems: string[] = [];
  if (sameSite === 'none' && !secure) problems.push('samesite-none-without-secure');
  if (name.startsWith('__Secure-') && !secure) problems.push('secure-prefix');
  if (name.startsWith('__Host-') && (!secure || attrs.has('domain') || attrs.get('path') !== '/'))
    problems.push('host-prefix');
  if (https && !secure) problems.push('not-secure');
  if (SESSION_LIKE.test(name) && !httpOnly) problems.push('script-readable');
  return { name, secure, httpOnly, sameSite, problems };
}

export const cookies = defineCheck({
  id: 'security.cookies',
  category: 'security',
  profiles: ['site'],
  async run(ctx) {
    const chain = await getMainPage(ctx);
    const last = chain.hops.at(-1);
    // Like the header checks: an error or bot-protection page describes the gatekeeper,
    // not the cookies the site sets for its visitors.
    if (last === undefined || last.status >= 400 || isBotChallenge(last))
      return outcome.other('no-page', 'not_applicable');
    const https = last.url.startsWith('https:');
    const found = chain.hops.flatMap((hop) =>
      headerValues(hop, 'set-cookie').map((header) => inspectCookie(header, https)),
    );
    if (found.length === 0) return outcome.pass('none');
    const rows = found.map((c) => ({
      cookie: c.name,
      secure: c.secure,
      http_only: c.httpOnly,
      same_site: c.sameSite || '—',
      problems: c.problems.join(', '),
    }));
    const withProblem = (p: string) => [
      ...new Set(found.filter((c) => c.problems.includes(p)).map((c) => c.name)),
    ];
    const rejected = [
      ...withProblem('samesite-none-without-secure'),
      ...withProblem('secure-prefix'),
      ...withProblem('host-prefix'),
    ];
    const params = {
      count: found.length,
      rejected,
      insecure: withProblem('not-secure'),
      readable: withProblem('script-readable'),
    };
    const extra = {
      params,
      evidence: [
        {
          type: 'table' as const,
          key: 'cookies',
          columns: ['cookie', 'secure', 'http_only', 'same_site', 'problems'],
          rows,
        },
      ],
      sources: [{ kind: 'http', detail: 'Set-Cookie headers of the start page and its redirects' }],
    };
    if (rejected.length > 0) return outcome.fail('rejected', 'medium', extra);
    if (params.insecure.length > 0) return outcome.warn('insecure', 'medium', extra);
    if (params.readable.length > 0) return outcome.warn('script-readable', 'low', extra);
    return outcome.pass('ok', extra);
  },
});

export const mixedContent = defineCheck({
  id: 'security.mixed-content',
  category: 'security',
  profiles: ['site'],
  async run(ctx) {
    const fact = await getMainDocument(ctx);
    if (!fact.ok) return outcome.other('no-page', 'not_applicable');
    const pageUrl = fact.response.url;
    if (!pageUrl.startsWith('https:')) return outcome.other('not-https', 'not_applicable');
    let base = pageUrl;
    try {
      if (fact.doc.baseHref !== null) base = new URL(fact.doc.baseHref, pageUrl).toString();
    } catch {
      // An unusable <base href> is ignored by browsers too.
    }
    const insecure = (href: string) => {
      try {
        return new URL(href, base).protocol === 'http:';
      } catch {
        return false;
      }
    };
    const active = fact.doc.resources
      .filter((r) => r.kind === 'active' && insecure(r.url))
      .map((r) => r.url);
    const passive = fact.doc.resources
      .filter((r) => r.kind === 'passive' && insecure(r.url))
      .map((r) => r.url);
    const forms = fact.doc.forms
      .filter((f) => f.action !== '' && insecure(f.action))
      .map((f) => f.action);
    const upgrades = cspPolicies({ response: fact.response, doc: fact.doc }).some((p) =>
      parseCsp(p).has('upgrade-insecure-requests'),
    );
    const params = {
      active: active.slice(0, 20),
      passive: passive.slice(0, 20),
      forms,
      activeCount: active.length,
      passiveCount: passive.length,
    };
    const extra = {
      params,
      evidence: [
        {
          type: 'list' as const,
          key: 'insecure_resources',
          items: [...active, ...passive, ...forms].slice(0, 50),
        },
      ],
      sources: [{ kind: 'html', detail: 'URLs written in the server-rendered HTML' }],
    };
    if (active.length + passive.length + forms.length === 0) return outcome.pass('none', extra);
    if (upgrades) return outcome.pass('upgraded', extra);
    if (active.length > 0) return outcome.fail('active', 'medium', extra);
    if (forms.length > 0) return outcome.warn('insecure-form', 'medium', extra);
    return outcome.warn('passive', 'low', extra);
  },
});

export const securityChecks = [
  hsts,
  csp,
  framing,
  contentTypeOptions,
  referrerPolicy,
  permissionsPolicy,
  cookies,
  mixedContent,
];
