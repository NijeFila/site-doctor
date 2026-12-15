import { defineCheck, outcome, type CheckOutcome, type EvidenceInput } from '../../engine/check.js';
import type { ScanContext } from '../../engine/context.js';
import { isIpLiteral } from '../../net/address-policy.js';
import { parseDkimKey } from '../../parsers/dkim.js';
import { hasMacro, isSpfRecord, LOOKUP_TERMS, parseSpf } from '../../parsers/spf.js';
import {
  mailtoDomain,
  parseDmarc,
  parseTagList,
  type DmarcRecord,
} from '../../parsers/tag-list.js';
import { errorEvidence } from '../shared/failures.js';
import {
  acceptsNoMail,
  getMx,
  mailDomain,
  nonPublicAddresses,
  organizationalDomain,
  txtAt,
} from './facts.js';

const dnsSource = (name: string) => [{ kind: 'dns', detail: name }];

export const mx = defineCheck({
  id: 'email.mx',
  category: 'email',
  profiles: ['email'],
  async run(ctx) {
    const domain = mailDomain(ctx);
    const fact = await getMx(ctx);
    if (fact.state === 'error')
      return outcome.other('not-measured', 'unavailable', { evidence: errorEvidence(fact.error) });
    const params = { domain };
    if (fact.state === 'nxdomain' || fact.state === 'servfail') {
      return outcome.fail(fact.state, 'critical', { params });
    }
    if (fact.state === 'null-mx') {
      return fact.mixed
        ? outcome.fail('null-mx-mixed', 'high', { params })
        : outcome.pass('null-mx', { params });
    }
    if (fact.state === 'none') {
      return fact.hasAddress
        ? outcome.warn('implicit', 'medium', { params })
        : outcome.warn('none', 'low', { params });
    }

    const rows = fact.hosts.map((host) => ({
      preference: host.preference,
      exchange: host.exchange,
      addresses: host.addresses.join(', ') || '—',
    }));
    const unresolved = fact.hosts
      .filter((h) => h.addresses.length === 0 && !isIpLiteral(h.exchange))
      .map((h) => h.exchange);
    const literals = fact.hosts.filter((h) => isIpLiteral(h.exchange)).map((h) => h.exchange);
    const aliases = fact.hosts.filter((h) => h.isAlias).map((h) => h.exchange);
    const nonPublic = nonPublicAddresses(fact.hosts);
    const extra = {
      params: {
        ...params,
        exchanges: fact.hosts.map((h) => h.exchange),
        unresolved,
        literals,
        aliases,
        nonPublic,
      },
      evidence: [
        {
          type: 'table' as const,
          key: 'mx_records',
          columns: ['preference', 'exchange', 'addresses'],
          rows,
        },
      ],
      sources: dnsSource(fact.response.server),
    };
    if (literals.length > 0) return outcome.fail('ip-literal', 'high', extra);
    if (unresolved.length === fact.hosts.length)
      return outcome.fail('unresolvable', 'critical', extra);
    if (nonPublic.length > 0) return outcome.fail('non-public', 'high', extra);
    if (unresolved.length > 0) return outcome.warn('some-unresolvable', 'medium', extra);
    if (aliases.length > 0) return outcome.warn('alias', 'low', extra);
    return outcome.pass('ok', extra);
  },
});

interface SpfWalk {
  lookups: number;
  voidLookups: number;
  errors: string[];
  missingIncludes: string[];
  usesPtr: boolean;
  usesMacros: boolean;
  tree: string[];
  /** Domains on the include path being walked. A domain reached again by another path is
   * not a loop: receivers evaluate it again and count its lookups again. */
  path: Set<string>;
  measurementFailed: boolean;
}

const MAX_SPF_DEPTH = 10;

/**
 * Follows include: and redirect= the way a receiver would, counting the DNS-querying terms
 * (RFC 7208 section 4.6.4). Includes with macros depend on the message and are counted but
 * not followed. Following stops once the limit of 10 is passed: the record is a permerror
 * by then, and walking further would only cost queries.
 */
async function walkSpf(
  ctx: ScanContext,
  domain: string,
  walk: SpfWalk,
  depth: number,
  record?: string,
): Promise<void> {
  const indent = '  '.repeat(depth);
  if (walk.path.has(domain)) {
    walk.errors.push(`${domain} is included in a loop`);
    return;
  }
  walk.path.add(domain);
  try {
    await walkRecord(ctx, domain, walk, depth, indent, record);
  } finally {
    walk.path.delete(domain);
  }
}

async function walkRecord(
  ctx: ScanContext,
  domain: string,
  walk: SpfWalk,
  depth: number,
  indent: string,
  record: string | undefined,
): Promise<void> {
  let text = record;
  if (text === undefined) {
    const txt = await txtAt(ctx, domain);
    if ('error' in txt) {
      walk.measurementFailed = true;
      walk.tree.push(`${indent}${domain}: lookup failed`);
      return;
    }
    const spf = txt.values.filter(isSpfRecord);
    if (spf.length === 0) {
      walk.voidLookups += 1;
      walk.missingIncludes.push(domain);
      walk.tree.push(`${indent}${domain}: no SPF record`);
      return;
    }
    if (spf.length > 1) walk.errors.push(`${domain} publishes ${spf.length} SPF records`);
    text = spf[0] ?? '';
  }
  const parsed = parseSpf(text);
  walk.errors.push(...parsed.errors.map((e) => (depth === 0 ? e : `${domain}: ${e}`)));
  walk.tree.push(`${indent}${domain}: ${text}`);

  const hasAll = parsed.terms.some((t) => t.type === 'mechanism' && t.name === 'all');
  for (const term of parsed.terms) {
    if (!LOOKUP_TERMS.has(term.name)) continue;
    if (term.type === 'modifier' && term.name === 'redirect' && hasAll) continue; // ignored when all is present
    walk.lookups += 1;
    if (term.name === 'ptr') walk.usesPtr = true;
    const target =
      term.type === 'mechanism'
        ? term.name === 'include'
          ? term.value
          : null
        : term.name === 'redirect'
          ? term.value
          : null;
    if (target === null) continue;
    if (hasMacro(target)) {
      walk.usesMacros = true;
      continue;
    }
    if (walk.lookups > 10 || depth >= MAX_SPF_DEPTH) continue;
    await walkSpf(ctx, target.toLowerCase(), walk, depth + 1);
  }
}

export const spf = defineCheck({
  id: 'email.spf',
  category: 'email',
  profiles: ['email'],
  async run(ctx) {
    const domain = mailDomain(ctx);
    const txt = await txtAt(ctx, domain);
    if ('error' in txt)
      return outcome.other('not-measured', 'unavailable', { evidence: errorEvidence(txt.error) });
    const records = txt.values.filter(isSpfRecord);
    const noMail = await acceptsNoMail(ctx);
    const params = { domain };

    if (records.length === 0) {
      return noMail
        ? outcome.warn('missing-no-mail', 'medium', { params })
        : outcome.warn('missing', 'high', { params });
    }
    if (records.length > 1) {
      return outcome.fail('multiple', 'high', {
        params,
        evidence: [{ type: 'list', key: 'records', items: records }],
      });
    }

    const record = records[0] ?? '';
    const walk: SpfWalk = {
      lookups: 0,
      voidLookups: 0,
      errors: [],
      missingIncludes: [],
      usesPtr: false,
      usesMacros: false,
      tree: [],
      path: new Set(),
      measurementFailed: false,
    };
    await walkSpf(ctx, domain, walk, 0, record);
    const parsed = parseSpf(record);
    const all = parsed.terms.find((t) => t.type === 'mechanism' && t.name === 'all');
    const redirect = parsed.terms.some((t) => t.type === 'modifier' && t.name === 'redirect');

    const evidence: EvidenceInput[] = [
      { type: 'fact', key: 'record', value: record },
      { type: 'fact', key: 'dns_lookups', value: walk.lookups },
      { type: 'raw', key: 'include_tree', format: 'text', content: walk.tree.join('\n') },
    ];
    const extra = {
      params: {
        ...params,
        record,
        lookups: walk.lookups,
        errors: walk.errors,
        missing: walk.missingIncludes,
      },
      evidence,
      sources: dnsSource(`TXT ${domain} and included records`),
    };

    if (walk.errors.length > 0) return outcome.fail('syntax', 'high', extra);
    if (walk.missingIncludes.length > 0) return outcome.fail('include-missing', 'high', extra);
    if (walk.lookups > 10) return outcome.fail('too-many-lookups', 'high', extra);
    if (walk.measurementFailed) return outcome.other('not-measured', 'unavailable', extra);
    if (walk.voidLookups > 2) return outcome.fail('void-lookups', 'medium', extra);
    if (all?.type === 'mechanism' && all.qualifier === '+')
      return outcome.fail('pass-all', 'high', extra);
    if (
      noMail &&
      !(all?.type === 'mechanism' && all.qualifier === '-' && parsed.terms.length === 1)
    ) {
      return outcome.warn('no-mail-not-strict', 'medium', extra);
    }
    if (all?.type === 'mechanism' && all.qualifier === '?')
      return outcome.warn('neutral-all', 'medium', extra);
    if (all === undefined && !redirect) return outcome.warn('no-all', 'low', extra);
    if (walk.usesPtr) return outcome.warn('ptr', 'low', extra);
    if (walk.lookups >= 8) return outcome.warn('near-limit', 'low', extra);
    return outcome.pass(
      all?.type === 'mechanism' && all.qualifier === '-' ? 'strict' : 'ok',
      extra,
    );
  },
});

type DmarcLookup =
  | { state: 'found'; name: string; record: DmarcRecord; inherited: boolean; count: number }
  | { state: 'missing' }
  | { state: 'error'; outcome: CheckOutcome };

async function findDmarc(ctx: ScanContext, domain: string): Promise<DmarcLookup> {
  const names = [`_dmarc.${domain}`];
  const org = organizationalDomain(domain);
  if (org !== domain) names.push(`_dmarc.${org}`);
  for (const [index, name] of names.entries()) {
    const txt = await txtAt(ctx, name);
    if ('error' in txt)
      return {
        state: 'error',
        outcome: outcome.other('not-measured', 'unavailable', {
          evidence: errorEvidence(txt.error),
        }),
      };
    // Receivers discard records that do not start with v=DMARC1; matching anywhere lets us
    // explain a misordered record instead of calling it missing.
    const records = txt.values.filter((v) => /\bv\s*=\s*DMARC1\b/i.test(v));
    if (records.length === 0) continue;
    return {
      state: 'found',
      name,
      record: parseDmarc(records[0] ?? ''),
      inherited: index > 0,
      count: records.length,
    };
  }
  return { state: 'missing' };
}

/** RFC 7489 section 7.1: a report address outside the domain must opt in to receiving reports. */
async function unauthorizedDestinations(
  ctx: ScanContext,
  org: string,
  uris: string[],
): Promise<string[]> {
  const external = [
    ...new Set(uris.map(mailtoDomain).filter((d): d is string => d !== null)),
  ].filter((d) => organizationalDomain(d) !== org);
  const missing: string[] = [];
  for (const destination of external.slice(0, 5)) {
    const txt = await txtAt(ctx, `${org}._report._dmarc.${destination}`);
    if ('error' in txt) continue;
    if (!txt.values.some((v) => /^v\s*=\s*DMARC1/i.test(v))) missing.push(destination);
  }
  return missing;
}

export const dmarc = defineCheck({
  id: 'email.dmarc',
  category: 'email',
  profiles: ['email'],
  async run(ctx) {
    const domain = mailDomain(ctx);
    const found = await findDmarc(ctx, domain);
    if (found.state === 'error') return found.outcome;
    const noMail = await acceptsNoMail(ctx);
    if (found.state === 'missing') {
      return noMail
        ? outcome.warn('missing-no-mail', 'medium', { params: { domain } })
        : outcome.warn('missing', 'high', { params: { domain } });
    }

    const { record, inherited, name } = found;
    const effective = inherited ? (record.subdomainPolicy ?? record.policy) : record.policy;
    const evidence: EvidenceInput[] = [
      { type: 'fact', key: 'record_name', value: name },
      { type: 'fact', key: 'record', value: record.raw },
      { type: 'fact', key: 'effective_policy', value: effective },
      { type: 'list', key: 'report_addresses', items: record.rua },
    ];
    const params = {
      domain,
      name,
      policy: effective ?? '',
      pct: record.pct,
      inherited,
      errors: record.errors,
      rua: record.rua,
    };
    const extra = { params, evidence, sources: dnsSource(`TXT ${name}`) };

    if (found.count > 1) return outcome.fail('multiple', 'high', extra);
    if (record.errors.length > 0 || effective === null)
      return outcome.fail('invalid', 'high', extra);
    if (effective === 'none')
      return outcome.warn(noMail ? 'none-no-mail' : 'policy-none', 'medium', extra);
    const unauthorized = await unauthorizedDestinations(ctx, organizationalDomain(domain), [
      ...record.rua,
      ...record.ruf,
    ]);
    if (unauthorized.length > 0)
      return outcome.warn('external-unauthorized', 'medium', {
        ...extra,
        params: { ...params, unauthorized },
      });
    if (record.pct < 100) return outcome.warn('partial', 'low', extra);
    if (record.rua.length === 0) return outcome.warn('no-reports', 'low', extra);
    return outcome.pass(effective === 'reject' ? 'reject' : 'quarantine', extra);
  },
});

const SELECTOR = /^[a-z0-9](?:[a-z0-9._-]{0,62})$/i;

interface SelectorResult {
  selector: string;
  state: 'ok' | 'not-found' | 'revoked' | 'weak' | 'too-weak' | 'testing' | 'invalid' | 'error';
  keyType: string;
  bits: number | null;
  detail: string;
}

const SELECTOR_RANK: Record<SelectorResult['state'], number> = {
  'too-weak': 0,
  invalid: 1,
  'not-found': 2,
  weak: 3,
  testing: 4,
  revoked: 5,
  error: 6,
  ok: 7,
};

async function inspectSelector(
  ctx: ScanContext,
  domain: string,
  selector: string,
): Promise<SelectorResult> {
  const base = { selector, keyType: '', bits: null, detail: '' };
  if (!SELECTOR.test(selector))
    return { ...base, state: 'invalid', detail: 'not a valid selector' };
  const txt = await txtAt(ctx, `${selector}._domainkey.${domain}`);
  if ('error' in txt) return { ...base, state: 'error', detail: txt.error.code };
  const value = txt.values.find((v) => /(^|;)\s*p\s*=/.test(v) || /^v\s*=\s*DKIM1/i.test(v));
  if (value === undefined) return { ...base, state: 'not-found' };
  const key = parseDkimKey(value);
  const result = { selector, keyType: key.keyType, bits: key.bits, detail: key.errors.join('; ') };
  if (key.errors.length > 0) return { ...result, state: 'invalid' };
  if (key.publicKey === '') return { ...result, state: 'revoked' };
  if (key.keyType === 'rsa' && key.bits !== null && key.bits < 1024)
    return { ...result, state: 'too-weak' };
  if (key.keyType === 'rsa' && key.bits !== null && key.bits < 2048)
    return { ...result, state: 'weak' };
  if (key.testing) return { ...result, state: 'testing' };
  return { ...result, state: 'ok' };
}

export const dkim = defineCheck({
  id: 'email.dkim',
  category: 'email',
  profiles: ['email'],
  async run(ctx) {
    const domain = mailDomain(ctx);
    const selectors = [
      ...new Set(ctx.options.dkimSelectors.map((s) => s.trim().toLowerCase()).filter(Boolean)),
    ].slice(0, 5);
    if (selectors.length === 0)
      return outcome.other('no-selector', 'unsupported', { params: { domain } });

    const results = await Promise.all(
      selectors.map((selector) => inspectSelector(ctx, domain, selector)),
    );
    const worst = [...results].sort((a, b) => SELECTOR_RANK[a.state] - SELECTOR_RANK[b.state])[0];
    const rows = results.map((r) => ({
      selector: r.selector,
      result: r.state,
      key_type: r.keyType,
      bits: r.bits,
      detail: r.detail,
    }));
    const params = {
      domain,
      selectors,
      selector: worst?.selector ?? '',
      bits: worst?.bits ?? null,
      detail: worst?.detail ?? '',
    };
    const extra = {
      params,
      evidence: [
        {
          type: 'table' as const,
          key: 'selectors',
          columns: ['selector', 'result', 'key_type', 'bits', 'detail'],
          rows,
        },
      ],
      sources: dnsSource(`TXT <selector>._domainkey.${domain}`),
    };
    switch (worst?.state) {
      case 'too-weak':
        return outcome.fail('too-weak', 'high', extra);
      case 'invalid':
        return outcome.fail('invalid', 'medium', extra);
      case 'not-found':
        return outcome.fail('not-found', 'medium', extra);
      case 'weak':
        return outcome.warn('weak', 'medium', extra);
      case 'testing':
        return outcome.warn('testing', 'low', extra);
      case 'revoked':
        return outcome.warn('revoked', 'low', extra);
      case 'error':
        return outcome.other('not-measured', 'unavailable', extra);
      default:
        return outcome.pass('ok', extra);
    }
  },
});

interface MtaStsPolicy {
  version: string | null;
  mode: string | null;
  mx: string[];
  maxAge: number | null;
  errors: string[];
}

export function parseMtaStsPolicy(text: string): MtaStsPolicy {
  const policy: MtaStsPolicy = { version: null, mode: null, mx: [], maxAge: null, errors: [] };
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) {
      policy.errors.push(`unreadable line "${trimmed}"`);
      continue;
    }
    const key = trimmed.slice(0, colon).trim().toLowerCase();
    const value = trimmed.slice(colon + 1).trim();
    if (key === 'version') policy.version = value;
    else if (key === 'mode') policy.mode = value.toLowerCase();
    else if (key === 'mx') policy.mx.push(value.toLowerCase());
    else if (key === 'max_age') policy.maxAge = /^\d{1,10}$/.test(value) ? Number(value) : NaN;
  }
  if (policy.version !== 'STSv1') policy.errors.push('version must be STSv1');
  if (policy.mode === null || !['enforce', 'testing', 'none'].includes(policy.mode))
    policy.errors.push('mode must be enforce, testing or none');
  if (policy.maxAge === null || Number.isNaN(policy.maxAge) || policy.maxAge > 31_557_600)
    policy.errors.push('max_age must be a number of seconds up to 31557600');
  if (policy.mode !== 'none' && policy.mx.length === 0) policy.errors.push('no mx: lines');
  return policy;
}

/** RFC 8461 section 4.1: "*.example.com" matches exactly one extra label. */
export function mxMatchesPattern(host: string, pattern: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  const p = pattern.toLowerCase().replace(/\.$/, '');
  if (!p.startsWith('*.')) return h === p;
  const rest = p.slice(2);
  return h.endsWith(`.${rest}`) && !h.slice(0, -rest.length - 1).includes('.');
}

export const mtaSts = defineCheck({
  id: 'email.mta-sts',
  category: 'email',
  profiles: ['email'],
  async run(ctx) {
    const domain = mailDomain(ctx);
    const mxFact = await getMx(ctx);
    if (mxFact.state !== 'ok')
      return outcome.other('no-mail', 'not_applicable', { params: { domain } });
    const txt = await txtAt(ctx, `_mta-sts.${domain}`);
    if ('error' in txt)
      return outcome.other('not-measured', 'unavailable', { evidence: errorEvidence(txt.error) });
    const records = txt.values.filter((v) => /^v\s*=\s*STSv1/i.test(v));
    if (records.length === 0) return outcome.pass('not-configured', { params: { domain } });
    const params = { domain, policyUrl: `https://mta-sts.${domain}/.well-known/mta-sts.txt` };
    if (records.length > 1) return outcome.fail('multiple-txt', 'medium', { params });
    const tags = parseTagList(records[0] ?? '');
    if (!tags.tags.has('id'))
      return outcome.fail('txt-invalid', 'medium', {
        params,
        evidence: [{ type: 'fact', key: 'record', value: records[0] ?? '' }],
      });

    // The policy must be fetched without following redirects (RFC 8461 section 3.3).
    const fetched = await ctx.http({
      url: params.policyUrl,
      method: 'GET',
      maxBodyBytes: 64 * 1024,
      accept: 'text/plain',
    });
    if (!fetched.ok) {
      return outcome.fail('policy-unreachable', 'medium', {
        params: { ...params, reason: fetched.error.detail ?? fetched.error.code },
        evidence: errorEvidence(fetched.error),
      });
    }
    if (fetched.value.status !== 200) {
      return outcome.fail('policy-unreachable', 'medium', {
        params: { ...params, reason: `HTTP ${fetched.value.status}` },
      });
    }
    const policy = parseMtaStsPolicy(new TextDecoder().decode(fetched.value.body));
    const hosts = mxFact.hosts.map((h) => h.exchange);
    const uncovered = hosts.filter(
      (host) => !policy.mx.some((pattern) => mxMatchesPattern(host, pattern)),
    );
    const extra = {
      params: {
        ...params,
        mode: policy.mode ?? '',
        patterns: policy.mx,
        uncovered,
        errors: policy.errors,
      },
      evidence: [
        {
          type: 'raw' as const,
          key: 'policy',
          format: 'text' as const,
          content: new TextDecoder().decode(fetched.value.body).slice(0, 4000),
        },
        { type: 'list' as const, key: 'uncovered_mx', items: uncovered },
      ],
      sources: [{ kind: 'http', detail: params.policyUrl }],
    };
    if (policy.errors.length > 0) return outcome.fail('policy-invalid', 'medium', extra);
    if (uncovered.length > 0) {
      return policy.mode === 'enforce'
        ? outcome.fail('mx-mismatch', 'high', extra)
        : outcome.warn('mx-mismatch-testing', 'low', extra);
    }
    if (policy.mode === 'testing') return outcome.warn('testing', 'low', extra);
    if (policy.mode === 'none') return outcome.warn('mode-none', 'low', extra);
    return outcome.pass('enforce', extra);
  },
});

export const tlsRpt = defineCheck({
  id: 'email.tls-rpt',
  category: 'email',
  profiles: ['email'],
  async run(ctx) {
    const domain = mailDomain(ctx);
    const mxFact = await getMx(ctx);
    if (mxFact.state !== 'ok')
      return outcome.other('no-mail', 'not_applicable', { params: { domain } });
    const [txt, sts] = await Promise.all([
      txtAt(ctx, `_smtp._tls.${domain}`),
      txtAt(ctx, `_mta-sts.${domain}`),
    ]);
    if ('error' in txt)
      return outcome.other('not-measured', 'unavailable', { evidence: errorEvidence(txt.error) });
    const records = txt.values.filter((v) => /^v\s*=\s*TLSRPTv1/i.test(v));
    const hasMtaSts = !('error' in sts) && sts.values.some((v) => /^v\s*=\s*STSv1/i.test(v));
    const params = { domain };
    if (records.length === 0)
      return hasMtaSts
        ? outcome.warn('missing-with-mta-sts', 'low', { params })
        : outcome.pass('not-configured', { params });
    if (records.length > 1) return outcome.warn('multiple', 'low', { params });
    const record = records[0] ?? '';
    const rua = (parseTagList(record).tags.get('rua') ?? '')
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);
    const extra = {
      params: { ...params, rua },
      evidence: [{ type: 'fact' as const, key: 'record', value: record }],
    };
    if (rua.length === 0 || !rua.every((u) => /^(mailto:[^@\s]+@[^@\s]+|https:\/\/\S+)$/i.test(u)))
      return outcome.warn('invalid', 'low', extra);
    return outcome.pass('configured', extra);
  },
});

export const emailChecks = [mx, spf, dmarc, dkim, mtaSts, tlsRpt];
