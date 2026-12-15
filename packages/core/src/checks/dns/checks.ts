import { defineCheck, outcome, type EvidenceInput } from '../../engine/check.js';
import type { ScanContext } from '../../engine/context.js';
import { checkAddress } from '../../net/address-policy.js';
import type { DnsRecordData, DnsResponse, RecordType } from '../../net/types.js';
import { formatRecordData, lookupState, recordRows, recordsOf } from '../shared/dns.js';
import { errorEvidence } from '../shared/failures.js';
import { caaDomainsForIssuer, parseCaa } from './caa.js';
import { getNameservers, normalizeName, registeredZone, sameSet } from './facts.js';

function dnsSource(response?: DnsResponse) {
  return [
    {
      kind: 'dns',
      detail: response === undefined ? 'recursive resolver' : `resolver ${response.server}`,
    },
  ];
}

function recordsTable(key: string, responses: DnsResponse[]): EvidenceInput {
  return {
    type: 'table',
    key,
    columns: ['name', 'type', 'ttl', 'value'],
    rows: recordRows(responses.flatMap((r) => r.answers)),
  };
}

export const addresses = defineCheck({
  id: 'dns.addresses',
  category: 'dns',
  profiles: ['site'],
  async run(ctx) {
    const host = ctx.target.hostname;
    const [a, aaaa] = await Promise.all([ctx.dns(host, 'A'), ctx.dns(host, 'AAAA')]);
    if (!a.ok || !aaaa.ok) {
      const error = !a.ok ? a.error : !aaaa.ok ? aaaa.error : undefined;
      return outcome.other('not-measured', 'unavailable', {
        evidence: error === undefined ? [] : errorEvidence(error),
      });
    }
    const responses = [a.value, aaaa.value];
    const v4 = recordsOf(a.value, 'A').map((r) => r.data.address);
    const v6 = recordsOf(aaaa.value, 'AAAA').map((r) => r.data.address);
    const params = { hostname: host, ipv4: v4, ipv6: v6 };
    const extra = {
      params,
      evidence: [recordsTable('records', responses)],
      sources: dnsSource(a.value),
    };

    // Resolvers that implement CNAME flattening hide this; when it is visible it is a real conflict.
    const zone = registeredZone(host)?.zone;
    const apexCname =
      host === zone &&
      responses.some((r) => recordsOf(r, 'CNAME').some((rec) => normalizeName(rec.name) === host));
    if (apexCname) return outcome.fail('apex-cname', 'high', extra);

    if (v4.length === 0 && v6.length === 0) {
      return outcome.other('no-addresses', 'not_applicable', {
        ...extra,
        params: { ...params, rcode: a.value.rcode },
      });
    }
    const nonPublic = [...v4, ...v6].filter((ip) => !checkAddress(ip).allowed);
    if (nonPublic.length > 0)
      return outcome.fail('non-public', 'high', { ...extra, params: { ...params, nonPublic } });
    if (v4.length === 0) return outcome.warn('ipv6-only', 'medium', extra);
    if (v6.length === 0) return outcome.pass('ipv4-only', extra);
    return outcome.pass('dual-stack', extra);
  },
});

export const nameservers = defineCheck({
  id: 'dns.nameservers',
  category: 'dns',
  profiles: ['site', 'email'],
  async run(ctx) {
    const fact = await getNameservers(ctx);
    if (fact.state === 'no-zone') return outcome.other('no-zone', 'not_applicable');
    if (fact.state === 'error')
      return outcome.other('not-measured', 'unavailable', {
        evidence: errorEvidence(fact.observed.error),
      });
    const params = { zone: fact.zone };
    if (fact.state === 'nxdomain')
      return outcome.fail('nxdomain', 'critical', { params, sources: dnsSource(fact.response) });
    if (fact.state === 'servfail')
      return outcome.fail('servfail', 'critical', { params, sources: dnsSource(fact.response) });
    if (fact.state !== 'ok')
      return outcome.fail('no-ns', 'critical', {
        params: { ...params, rcode: fact.response.rcode },
        sources: dnsSource(fact.response),
      });

    const rows = fact.nameservers.map((ns) => ({
      nameserver: ns.name,
      addresses: ns.addresses.join(', ') || '—',
    }));
    const names = fact.nameservers.map((ns) => ns.name);
    const unresolved = fact.nameservers
      .filter((ns) => ns.addresses.length === 0)
      .map((ns) => ns.name);
    const extra = {
      params: { ...params, nameservers: names, count: names.length, unresolved },
      evidence: [
        { type: 'table' as const, key: 'nameservers', columns: ['nameserver', 'addresses'], rows },
      ],
      sources: dnsSource(fact.response),
    };
    if (unresolved.length === names.length) return outcome.fail('unresolvable', 'critical', extra);
    if (unresolved.length > 0) return outcome.warn('some-unresolvable', 'medium', extra);
    if (names.length === 1) return outcome.warn('single', 'medium', extra);

    const networks = new Set(
      fact.nameservers.flatMap((ns) =>
        ns.addresses
          .filter((ip) => ip.includes('.'))
          .map((ip) => ip.split('.').slice(0, 3).join('.')),
      ),
    );
    if (networks.size === 1)
      return outcome.warn('same-network', 'low', {
        ...extra,
        params: { ...extra.params, network: `${[...networks][0]}.0/24` },
      });
    return outcome.pass('ok', extra);
  },
});

const MAX_PARENT_SERVERS = 2;
const MAX_CHILD_SERVERS = 6;

interface ServerAnswer {
  server: string;
  address: string;
  authoritative: boolean;
  serial: number | null;
  /** SOA MNAME: the primary this server says the zone comes from. */
  primary: string | null;
  ns: string[];
  failure: string | null;
}

async function askAuthoritative(
  ctx: ScanContext,
  zone: string,
  server: string,
  address: string,
): Promise<ServerAnswer> {
  const [soa, ns] = await Promise.all([
    ctx.dns(zone, 'SOA', { server: address, recursionDesired: false }),
    ctx.dns(zone, 'NS', { server: address, recursionDesired: false }),
  ]);
  if (!soa.ok)
    return {
      server,
      address,
      authoritative: false,
      serial: null,
      primary: null,
      ns: [],
      failure: soa.error.code,
    };
  const record = recordsOf(soa.value, 'SOA')[0]?.data;
  const serial = record?.serial ?? null;
  const authoritative =
    soa.value.rcode === 'NOERROR' && soa.value.flags.authoritative && serial !== null;
  return {
    server,
    address,
    authoritative,
    serial,
    primary: record === undefined ? null : normalizeName(record.mname),
    ns: ns.ok ? recordsOf(ns.value, 'NS').map((r) => r.data.target) : [],
    failure: authoritative ? null : soa.value.rcode,
  };
}

/** RFC 1982 serial number arithmetic: whether `a` is a later version than `b`. */
function serialAfter(a: number, b: number): boolean {
  const diff = (a - b + 2 ** 32) % 2 ** 32;
  return diff !== 0 && diff < 2 ** 31;
}

/**
 * Serials that disagree in a way that suggests stale secondaries. Only servers that name the
 * same primary are compared: with two DNS providers each keeps its own numbering. When the
 * primary itself answers and another server is ahead of it, the provider does not copy the
 * zone by serial at all (large anycast networks number each server separately), so there is
 * nothing to conclude either.
 */
export function staleSerials(
  answers: Pick<ServerAnswer, 'server' | 'serial' | 'primary'>[],
): number[] {
  const groups = new Map<string, { server: string; serial: number }[]>();
  for (const answer of answers) {
    if (answer.serial === null || answer.primary === null) continue;
    const group = groups.get(answer.primary) ?? [];
    group.push({ server: normalizeName(answer.server), serial: answer.serial });
    groups.set(answer.primary, group);
  }
  const mismatched = new Set<number>();
  for (const [primary, group] of groups) {
    const serials = [...new Set(group.map((g) => g.serial))];
    if (serials.length < 2) continue;
    const primarySerial = group.find((g) => g.server === primary)?.serial;
    if (primarySerial !== undefined && serials.some((s) => serialAfter(s, primarySerial))) continue;
    for (const serial of serials) mismatched.add(serial);
  }
  return [...mismatched];
}

/** NS records the parent zone hands out for `zone` (the delegation), from a referral. */
async function parentDelegation(
  ctx: ScanContext,
  zone: string,
  parent: string,
): Promise<{ server: string; ns: string[] } | null> {
  const parentNs = await ctx.dns(parent, 'NS');
  if (!parentNs.ok) return null;
  const servers = recordsOf(parentNs.value, 'NS')
    .map((r) => r.data.target)
    .slice(0, MAX_PARENT_SERVERS);
  for (const server of servers) {
    const a = await ctx.dns(server, 'A');
    const address = a.ok ? recordsOf(a.value, 'A')[0]?.data.address : undefined;
    if (address === undefined) continue;
    const referral = await ctx.dns(zone, 'NS', { server: address, recursionDesired: false });
    if (!referral.ok || referral.value.rcode !== 'NOERROR') continue;
    const ns = [...referral.value.authority, ...referral.value.answers].flatMap((r) =>
      r.data.type === 'NS' && normalizeName(r.name) === zone ? [r.data.target] : [],
    );
    if (ns.length > 0) return { server, ns: [...new Set(ns)].sort() };
  }
  return null;
}

export const delegation = defineCheck({
  id: 'dns.delegation',
  category: 'dns',
  profiles: ['site', 'email'],
  async run(ctx) {
    const fact = await getNameservers(ctx);
    if (fact.state === 'error') return outcome.other('not-measured', 'unavailable');
    if (fact.state !== 'ok') return outcome.other('no-nameservers', 'not_applicable');
    const registered = registeredZone(ctx.target.hostname);
    if (registered === null) return outcome.other('no-nameservers', 'not_applicable');
    const { zone, parent } = registered;

    const delegated = await parentDelegation(ctx, zone, parent);
    if (delegated === null)
      return outcome.other('parent-unreachable', 'unavailable', { params: { parent } });

    const answers = await Promise.all(
      fact.nameservers.slice(0, MAX_CHILD_SERVERS).flatMap((ns) => {
        const address = ns.addresses.find((ip) => ip.includes('.')) ?? ns.addresses[0];
        return address === undefined ? [] : [askAuthoritative(ctx, zone, ns.name, address)];
      }),
    );
    const rows = answers.map((answer) => ({
      nameserver: answer.server,
      address: answer.address,
      authoritative: answer.authoritative,
      serial: answer.serial,
      problem: answer.failure,
    }));
    const childNs = [...new Set(answers.flatMap((answer) => answer.ns))].sort();
    const serials = staleSerials(answers);
    const lame = answers.filter((answer) => !answer.authoritative).map((answer) => answer.server);
    const params = {
      zone,
      parent,
      parentNs: delegated.ns,
      childNs,
      lame,
      serials: serials.map(String),
    };
    const extra = {
      params,
      evidence: [
        { type: 'list' as const, key: 'parent_ns', items: delegated.ns },
        {
          type: 'table' as const,
          key: 'authoritative_answers',
          columns: ['nameserver', 'address', 'authoritative', 'serial', 'problem'],
          rows,
        },
      ],
      sources: [
        {
          kind: 'dns',
          detail: `non-recursive queries to ${delegated.server} and the zone's nameservers`,
        },
      ],
    };

    if (
      answers.length > 0 &&
      answers.every(
        (a) =>
          a.failure !== null && a.serial === null && a.ns.length === 0 && /^dns_/.test(a.failure),
      )
    ) {
      return outcome.other('servers-unreachable', 'inconclusive', extra);
    }
    if (lame.length > 0) return outcome.fail('lame', 'high', extra);
    if (childNs.length > 0 && !sameSet(delegated.ns, childNs))
      return outcome.warn('mismatch', 'medium', extra);
    if (serials.length > 1) return outcome.warn('serial-mismatch', 'low', extra);
    return outcome.pass('consistent', extra);
  },
});

export const soa = defineCheck({
  id: 'dns.soa',
  category: 'dns',
  profiles: ['site', 'email'],
  async run(ctx) {
    const registered = registeredZone(ctx.target.hostname);
    if (registered === null) return outcome.other('no-zone', 'not_applicable');
    const observed = await ctx.dns(registered.zone, 'SOA');
    if (!observed.ok)
      return outcome.other('not-measured', 'unavailable', {
        evidence: errorEvidence(observed.error),
      });
    const record = recordsOf(observed.value, 'SOA')[0];
    if (record === undefined)
      return outcome.other('no-soa', 'not_applicable', {
        params: { zone: registered.zone, rcode: observed.value.rcode },
      });
    const soaData = record.data;
    const evidence: EvidenceInput[] = [
      { type: 'fact', key: 'primary_ns', value: soaData.mname },
      { type: 'fact', key: 'serial', value: soaData.serial },
      { type: 'fact', key: 'refresh', value: soaData.refresh },
      { type: 'fact', key: 'retry', value: soaData.retry },
      { type: 'fact', key: 'expire', value: soaData.expire },
      { type: 'fact', key: 'negative_ttl', value: soaData.minimum },
    ];
    const params = {
      zone: registered.zone,
      expire: soaData.expire,
      negativeTtl: soaData.minimum,
      negativeHours: Math.round(soaData.minimum / 360) / 10,
    };
    const extra = { params, evidence, sources: dnsSource(observed.value) };
    // RFC 2308 suggests one to three hours for negative caching; longer delays new records.
    if (soaData.minimum > 3 * 3600) return outcome.warn('negative-ttl-long', 'low', extra);
    // Secondaries stop answering when the primary is unreachable for longer than `expire`.
    if (soaData.expire < 7 * 86400) return outcome.warn('expire-short', 'low', extra);
    return outcome.pass('ok', extra);
  },
});

export const caa = defineCheck({
  id: 'dns.caa',
  category: 'dns',
  profiles: ['site'],
  async run(ctx) {
    const registered = registeredZone(ctx.target.hostname);
    if (registered === null) return outcome.other('no-zone', 'not_applicable');

    // RFC 8659: the relevant set is the first non-empty one found walking up from the name.
    const labels = ctx.target.hostname.split('.');
    const zoneDepth = registered.zone.split('.').length;
    let found: {
      name: string;
      records: Extract<DnsRecordData, { type: 'CAA' }>[];
      response: DnsResponse;
    } | null = null;
    for (let i = 0; labels.length - i >= zoneDepth; i += 1) {
      const name = labels.slice(i).join('.');
      const observed = await ctx.dns(name, 'CAA');
      if (!observed.ok)
        return outcome.other('not-measured', 'unavailable', {
          evidence: errorEvidence(observed.error),
        });
      if (observed.value.rcode === 'SERVFAIL') {
        // CAs must treat a lookup failure as a refusal to issue (RFC 8659 section 3).
        return outcome.fail('lookup-fails', 'high', {
          params: { name },
          sources: dnsSource(observed.value),
        });
      }
      const records = recordsOf(observed.value, 'CAA').map((r) => r.data);
      if (records.length > 0) {
        found = { name, records, response: observed.value };
        break;
      }
    }
    if (found === null) return outcome.pass('none', { params: { hostname: ctx.target.hostname } });

    const policy = parseCaa(found.records);
    const extra = {
      params: { name: found.name, allowed: policy.issue },
      evidence: [
        {
          type: 'list' as const,
          key: 'records',
          items: found.records.map((r) => formatRecordData(r)),
        },
      ],
      sources: dnsSource(found.response),
    };
    if (policy.unknownCritical.length > 0) {
      return outcome.fail('unknown-critical', 'high', {
        ...extra,
        params: { ...extra.params, tags: policy.unknownCritical },
      });
    }
    if (policy.issue.length === 0 && policy.hasIssueTag)
      return outcome.warn('issuance-forbidden', 'medium', extra);

    const tls = await ctx.tls(ctx.target.hostname);
    const issuer = tls.ok ? (tls.value.chain[0]?.issuer ?? '') : '';
    const candidates = caaDomainsForIssuer(issuer);
    if (candidates === null || !policy.hasIssueTag)
      return outcome.pass('present', { ...extra, params: { ...extra.params, issuer } });
    if (candidates.some((domain) => policy.issue.includes(domain)))
      return outcome.pass('authorized', { ...extra, params: { ...extra.params, issuer } });
    return outcome.warn('issuer-not-authorized', 'medium', {
      ...extra,
      params: { ...extra.params, issuer, expected: candidates },
    });
  },
});

/** RFC 8624: algorithms that must not or should not be used for signing. */
const WEAK_DNSSEC_ALGORITHMS = new Set([1, 3, 5, 6, 7, 12]);

export const dnssec = defineCheck({
  id: 'dns.dnssec',
  category: 'dns',
  profiles: ['site', 'email'],
  async run(ctx) {
    const registered = registeredZone(ctx.target.hostname);
    if (registered === null) return outcome.other('no-zone', 'not_applicable');
    const { zone, parent } = registered;

    const [ds, dnskey, probe, parentDs] = await Promise.all([
      ctx.dns(zone, 'DS', { dnssecOk: true }),
      ctx.dns(zone, 'DNSKEY', { dnssecOk: true }),
      ctx.dns(zone, 'SOA', { dnssecOk: true }),
      ctx.dns(parent, 'DS', { dnssecOk: true }),
    ]);
    if (!ds.ok || !dnskey.ok || !probe.ok) return outcome.other('not-measured', 'unavailable');

    const dsRecords = recordsOf(ds.value, 'DS').map((r) => r.data);
    const keyRecords = recordsOf(dnskey.value, 'DNSKEY').map((r) => r.data);
    const evidence: EvidenceInput[] = [
      { type: 'list', key: 'ds_records', items: dsRecords.map((r) => formatRecordData(r)) },
      { type: 'list', key: 'dnskey_records', items: keyRecords.map((r) => formatRecordData(r)) },
      { type: 'fact', key: 'authenticated', value: probe.value.flags.authenticData },
    ];
    const params = { zone };
    const extra = { params, evidence, sources: dnsSource(probe.value) };

    if (probe.value.rcode === 'SERVFAIL') {
      // A validating resolver answers SERVFAIL for bogus data but succeeds with checking disabled.
      const unchecked = await ctx.dns(zone, 'SOA', { dnssecOk: true, checkingDisabled: true });
      if (unchecked.ok && unchecked.value.rcode === 'NOERROR')
        return outcome.fail('bogus', 'critical', extra);
      return outcome.other('servfail', 'inconclusive', extra);
    }
    if (dsRecords.length === 0 && keyRecords.length === 0) return outcome.pass('unsigned', extra);
    if (dsRecords.length === 0) return outcome.warn('not-delegated', 'low', extra);

    const algorithms = [
      ...new Set([...dsRecords.map((r) => r.algorithm), ...keyRecords.map((r) => r.algorithm)]),
    ];
    const weak = algorithms.filter((alg) => WEAK_DNSSEC_ALGORITHMS.has(alg));
    if (weak.length > 0)
      return outcome.warn('weak-algorithm', 'medium', {
        ...extra,
        params: { ...params, algorithms: weak.map(String) },
      });

    if (probe.value.flags.authenticData) return outcome.pass('validated', extra);
    // Without AD on our own zone we cannot tell bogus from "this resolver does not validate";
    // the parent's DS answer shows which one it is.
    const resolverValidates = parentDs.ok && parentDs.value.flags.authenticData;
    return resolverValidates
      ? outcome.warn('not-validated', 'medium', extra)
      : outcome.other('resolver-not-validating', 'inconclusive', extra);
  },
});

function answerKey(response: DnsResponse, type: RecordType): string {
  const state = lookupState(response, type as DnsRecordData['type']);
  if (state !== 'answer') return state.toUpperCase();
  return response.answers
    .filter((r) => r.data.type === type)
    .map((r) => formatRecordData(r.data))
    .sort()
    .join(' | ');
}

export const propagation = defineCheck({
  id: 'dns.propagation',
  category: 'dns',
  profiles: ['site', 'email'],
  async run(ctx) {
    const servers = ctx.options.publicResolvers;
    if (servers.length === 0) return outcome.other('disabled', 'unsupported');
    const type: RecordType = ctx.options.profile === 'email' ? 'MX' : 'A';
    const name = ctx.target.hostname;

    const answers = await Promise.all(
      servers.map(async (server) => ({ server, observed: await ctx.dns(name, type, { server }) })),
    );
    const usable = answers.flatMap(({ server, observed }) =>
      observed.ok ? [{ server, key: answerKey(observed.value, type) }] : [],
    );
    const rows = answers.map(({ server, observed }) => ({
      resolver: server,
      answer: observed.ok ? answerKey(observed.value, type) : `— (${observed.error.code})`,
    }));
    const params = { name, type, resolvers: servers };
    const extra = {
      params,
      evidence: [
        { type: 'table' as const, key: 'resolver_answers', columns: ['resolver', 'answer'], rows },
      ],
      sources: [{ kind: 'dns', detail: `public resolvers ${servers.join(', ')}` }],
    };

    if (usable.length < 2) return outcome.other('not-measured', 'unavailable', extra);
    const keys = new Set(usable.map((u) => u.key));
    if (keys.size === 1) return outcome.pass('consistent', extra);
    const missing = usable.filter(
      (u) => u.key === 'NXDOMAIN' || u.key === 'NODATA' || u.key === 'SERVFAIL',
    );
    if (missing.length > 0) return outcome.warn('partial', 'medium', extra);
    // Address answers legitimately vary by location (CDNs, geo DNS); mail routing should not.
    if (type === 'A') return outcome.pass('varies', extra);
    return outcome.warn('different', 'low', extra);
  },
});

export const dnsChecks = [addresses, nameservers, delegation, soa, caa, dnssec, propagation];
