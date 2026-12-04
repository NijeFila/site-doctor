import { defineCheck, outcome, type EvidenceInput } from '../../engine/check.js';
import { registeredZone } from '../dns/facts.js';
import { errorEvidence } from '../shared/failures.js';
import { getRdap } from './rdap.js';

const DAY_MS = 86_400_000;
const HOLD = ['client hold', 'server hold'];
const DELETING = ['pending delete', 'redemption period'];
const GRACE = ['auto renew period', 'renew period'];

export const registration = defineCheck({
  id: 'domain.registration',
  category: 'domain',
  profiles: ['site', 'email'],
  async run(ctx) {
    const registered = registeredZone(ctx.target.hostname);
    if (registered === null) return outcome.other('no-zone', 'not_applicable');
    const zone = registered.zone;
    const fact = await getRdap(ctx, zone);

    if (fact.state === 'no-rdap')
      return outcome.other('no-rdap', 'unsupported', { params: { zone, tld: fact.tld } });
    if (fact.state === 'not-found')
      return outcome.other('not-found', 'inconclusive', { params: { zone, server: fact.server } });
    if (fact.state === 'error') {
      return outcome.other('not-measured', 'unavailable', {
        params: { zone },
        evidence: errorEvidence(fact.error),
      });
    }

    const { domain } = fact;
    const expiration = domain.events.find((e) => e.action === 'expiration')?.date;
    const created = domain.events.find((e) => e.action === 'registration')?.date;
    const daysLeft =
      expiration === undefined
        ? null
        : Math.floor((Date.parse(expiration) - ctx.now().getTime()) / DAY_MS);
    const params = {
      zone,
      registrar: domain.registrar ?? '',
      expires: expiration ?? '',
      created: created ?? '',
      daysLeft,
      statuses: domain.statuses,
    };
    const evidence: EvidenceInput[] = [
      { type: 'fact', key: 'registrar', value: domain.registrar },
      { type: 'list', key: 'statuses', items: domain.statuses },
      {
        type: 'table',
        key: 'events',
        columns: ['action', 'date'],
        rows: domain.events.map((e) => ({ action: e.action, date: e.date })),
      },
      { type: 'list', key: 'registry_nameservers', items: domain.nameservers },
      { type: 'fact', key: 'delegation_signed', value: domain.delegationSigned },
    ];
    const extra = { params, evidence, sources: [{ kind: 'rdap', detail: domain.server }] };
    const has = (list: string[]) => domain.statuses.some((s) => list.includes(s));

    if (has(HOLD)) return outcome.fail('on-hold', 'critical', extra);
    if (has(DELETING)) return outcome.fail('pending-delete', 'critical', extra);
    if (daysLeft === null) return outcome.pass('active-no-date', extra);
    if (daysLeft < 0)
      return has(GRACE)
        ? outcome.warn('grace-period', 'high', extra)
        : outcome.fail('expired', 'critical', extra);
    if (daysLeft <= 7) return outcome.fail('expires-very-soon', 'high', extra);
    if (daysLeft <= 30) return outcome.warn('expires-soon', 'medium', extra);
    return outcome.pass('active', extra);
  },
});

export const domainChecks = [registration];
