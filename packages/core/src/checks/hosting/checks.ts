import { defineCheck, outcome, type CheckOutcome } from '../../engine/check.js';
import type { ScanContext } from '../../engine/context.js';
import { recordsOf } from '../shared/dns.js';
import { errorEvidence } from '../shared/failures.js';
import { getNameservers, normalizeName } from '../dns/facts.js';

/**
 * Compares what DNS says with what the hosting account expects. Hosting providers pass
 * expectations through ScanOptions; without them these checks do not apply.
 */
function compare(
  expected: string[],
  observed: string[],
  normalize: (v: string) => string,
  label: Record<string, unknown>,
): CheckOutcome {
  const want = new Set(expected.map(normalize));
  const have = new Set(observed.map(normalize));
  const unexpected = [...have].filter((v) => !want.has(v));
  const missing = [...want].filter((v) => !have.has(v));
  const params = {
    ...label,
    expected: [...want],
    observed: [...have],
    unexpected,
    missing,
  } as CheckOutcome['params'];
  const evidence = [
    { type: 'list' as const, key: 'expected', items: [...want] },
    { type: 'list' as const, key: 'observed', items: [...have] },
  ];
  if (have.size === 0) return outcome.fail('none-observed', 'high', { params, evidence });
  if (unexpected.length > 0) return outcome.fail('unexpected', 'high', { params, evidence });
  if (missing.length > 0) return outcome.warn('partial', 'low', { params, evidence });
  return outcome.pass('match', { params, evidence });
}

const asIs = (v: string) => v.toLowerCase();

async function addressList(ctx: ScanContext): Promise<string[] | CheckOutcome> {
  const host = ctx.target.hostname;
  const [a, aaaa] = await Promise.all([ctx.dns(host, 'A'), ctx.dns(host, 'AAAA')]);
  if (!a.ok)
    return outcome.other('not-measured', 'unavailable', { evidence: errorEvidence(a.error) });
  if (!aaaa.ok)
    return outcome.other('not-measured', 'unavailable', { evidence: errorEvidence(aaaa.error) });
  return [
    ...recordsOf(a.value, 'A').map((r) => r.data.address),
    ...recordsOf(aaaa.value, 'AAAA').map((r) => r.data.address),
  ];
}

export const expectedAddresses = defineCheck({
  id: 'hosting.addresses',
  category: 'hosting',
  profiles: ['site'],
  async run(ctx) {
    const expected = ctx.options.expectations.addresses ?? [];
    if (expected.length === 0) return outcome.other('no-expectation', 'not_applicable');
    const observed = await addressList(ctx);
    if (!Array.isArray(observed)) return observed;
    return compare(expected, observed, asIs, { hostname: ctx.target.hostname });
  },
});

export const expectedNameservers = defineCheck({
  id: 'hosting.nameservers',
  category: 'hosting',
  profiles: ['site', 'email'],
  async run(ctx) {
    const expected = ctx.options.expectations.nameservers ?? [];
    if (expected.length === 0) return outcome.other('no-expectation', 'not_applicable');
    const fact = await getNameservers(ctx);
    if (fact.state === 'error') return outcome.other('not-measured', 'unavailable');
    const observed = fact.state === 'ok' ? fact.nameservers.map((ns) => ns.name) : [];
    return compare(expected, observed, normalizeName, {
      zone: fact.state === 'no-zone' ? ctx.target.domain : fact.zone,
    });
  },
});

export const expectedMail = defineCheck({
  id: 'hosting.mail',
  category: 'hosting',
  profiles: ['email'],
  async run(ctx) {
    const expected = ctx.options.expectations.mailExchangers ?? [];
    if (expected.length === 0) return outcome.other('no-expectation', 'not_applicable');
    const mx = await ctx.dns(ctx.target.hostname, 'MX');
    if (!mx.ok)
      return outcome.other('not-measured', 'unavailable', { evidence: errorEvidence(mx.error) });
    const observed = recordsOf(mx.value, 'MX').map((r) => r.data.exchange);
    return compare(expected, observed, normalizeName, { domain: ctx.target.hostname });
  },
});

export const hostingChecks = [expectedAddresses, expectedNameservers, expectedMail];
