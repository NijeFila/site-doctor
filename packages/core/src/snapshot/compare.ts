import { renderText } from '../i18n/catalog.js';
import type { RecordType } from '../net/types.js';
import type { Locale, Severity } from '../report/types.js';
import { VERSION } from '../version.js';
import { comparisonMessages } from './messages.js';
import {
  COMPARISON_SCHEMA,
  COMPARISON_SCHEMA_VERSION,
  SNAPSHOT_SCHEMA,
  SNAPSHOT_SCHEMA_VERSION,
  type Change,
  type ChangeClass,
  type ChecklistItem,
  type Comparison,
  type DnsObservation,
  type IntendedChange,
  type PageObservation,
  type Snapshot,
} from './types.js';

export interface CompareOptions {
  /** Changes the user made on purpose; matching changes are classified as expected. */
  intended?: IntendedChange[];
  locale?: Locale;
  now?: () => Date;
}

/** Measurement failures say nothing about the site; these error codes are ours, not theirs. */
const MEASUREMENT_ERRORS = new Set([
  'dns_timeout',
  'dns_error',
  'dns_refused',
  'capacity',
  'aborted',
  'internal',
  'unreachable',
]);

class Collector {
  readonly changes: Change[] = [];
  constructor(
    private readonly locale: Locale,
    private readonly intended: Set<IntendedChange>,
  ) {}

  add(
    code: string,
    area: Change['area'],
    classification: ChangeClass,
    severity: Severity,
    subject: string,
    before: string | null,
    after: string | null,
    intendedBy?: IntendedChange,
  ): void {
    const expected =
      intendedBy !== undefined &&
      this.intended.has(intendedBy) &&
      (classification === 'dangerous' ||
        classification === 'informational' ||
        classification === 'regression');
    const finalClass = expected ? 'expected' : classification;
    const text = comparisonMessages[this.locale][code] ?? comparisonMessages.en[code];
    this.changes.push({
      code,
      classification: finalClass,
      severity:
        finalClass === 'expected' || finalClass === 'informational' || finalClass === 'improvement'
          ? 'info'
          : severity,
      area,
      subject,
      before,
      after,
      summary: renderText(text, { subject, before: before ?? '', after: after ?? '' }) ?? code,
    });
  }
}

const joined = (o: DnsObservation | undefined) =>
  o === undefined || o.state !== 'answer' ? '' : o.values.join(', ');
const isSpf = (v: string) => /^"?v=spf1/i.test(v);
const unquote = (v: string) => v.replace(/^"|"$/g, '').replace(/" "/g, '');

function compareDns(before: Snapshot, after: Snapshot, out: Collector): void {
  const { hostname, domain } = before.target;
  const names = new Set([...Object.keys(before.dns), ...Object.keys(after.dns)]);
  for (const name of names) {
    const types = new Set([
      ...Object.keys(before.dns[name] ?? {}),
      ...Object.keys(after.dns[name] ?? {}),
    ]) as Set<RecordType>;
    for (const type of types) {
      const b = before.dns[name]?.[type];
      const a = after.dns[name]?.[type];
      if (b === undefined || a === undefined) continue; // asked in only one snapshot
      const subject = `${type} ${name}`;
      if (b.state === 'error' || a.state === 'error') {
        out.add(
          'dns.not-observed',
          'dns',
          'missing-information',
          'info',
          subject,
          b.error ?? null,
          a.error ?? null,
        );
        continue;
      }
      if (b.state === a.state && b.values.join('\n') === a.values.join('\n')) continue;
      const had = b.state === 'answer';
      const has = a.state === 'answer';
      const isSite =
        name === hostname ||
        name === `www.${domain}` ||
        (name === domain && hostname === `www.${domain}`);

      if (type === 'A' || type === 'AAAA' || type === 'CNAME') {
        if (!isSite) continue;
        if (had && !has) {
          // An A record disappearing is only a problem if no other address type remains.
          const others = (['A', 'AAAA', 'CNAME'] as const)
            .filter((t) => t !== type)
            .some((t) => after.dns[name]?.[t]?.state === 'answer');
          if (!others)
            out.add(
              'dns.addresses-removed',
              'dns',
              'regression',
              'critical',
              name,
              joined(b),
              null,
              'addresses',
            );
          else
            out.add(
              'dns.addresses-changed',
              'dns',
              'informational',
              'info',
              subject,
              joined(b),
              '—',
              'addresses',
            );
        } else if (!had && has)
          out.add('dns.addresses-added', 'dns', 'improvement', 'info', subject, null, joined(a));
        else
          out.add(
            'dns.addresses-changed',
            'dns',
            'informational',
            'info',
            subject,
            joined(b),
            joined(a),
            'addresses',
          );
      } else if (type === 'NS') {
        out.add(
          'dns.nameservers-changed',
          'dns',
          'dangerous',
          'high',
          subject,
          joined(b),
          joined(a),
          'nameservers',
        );
      } else if (type === 'MX') {
        if (had && !has)
          out.add(
            'dns.mx-removed',
            'email',
            'regression',
            'critical',
            subject,
            joined(b),
            null,
            'mail',
          );
        else
          out.add(
            'dns.mx-changed',
            'email',
            'dangerous',
            'high',
            subject,
            joined(b),
            joined(a),
            'mail',
          );
      } else if (type === 'TXT' && name === domain) {
        const spfBefore = b.values.map(unquote).filter(isSpf);
        const spfAfter = a.values.map(unquote).filter(isSpf);
        if (spfBefore.length > 0 && spfAfter.length === 0)
          out.add(
            'email.spf-removed',
            'email',
            'regression',
            'high',
            subject,
            spfBefore.join(' | '),
            null,
            'mail',
          );
        else if (spfBefore.join() !== spfAfter.join() && spfAfter.length > 0)
          out.add(
            'email.spf-changed',
            'email',
            'dangerous',
            'medium',
            subject,
            spfBefore.join(' | '),
            spfAfter.join(' | '),
            'mail',
          );
        const otherBefore = b.values.filter((v) => !isSpf(unquote(v)));
        const otherAfter = a.values.filter((v) => !isSpf(unquote(v)));
        const removed = otherBefore.filter((v) => !otherAfter.includes(v));
        const added = otherAfter.filter((v) => !otherBefore.includes(v));
        if (removed.length > 0)
          out.add('dns.txt-removed', 'dns', 'dangerous', 'medium', name, removed.join(', '), null);
        if (added.length > 0)
          out.add('dns.txt-added', 'dns', 'informational', 'info', name, null, added.join(', '));
      } else if (type === 'TXT' && name === `_dmarc.${domain}`) {
        if (had && !has)
          out.add(
            'email.dmarc-removed',
            'email',
            'regression',
            'high',
            subject,
            joined(b),
            null,
            'mail',
          );
        else
          out.add(
            'email.dmarc-changed',
            'email',
            had ? 'dangerous' : 'improvement',
            'medium',
            subject,
            joined(b),
            joined(a),
            'mail',
          );
      } else if (type === 'TXT' && name.includes('._domainkey.')) {
        if (had && !has)
          out.add(
            'email.dkim-removed',
            'email',
            'regression',
            'high',
            name,
            joined(b),
            null,
            'mail',
          );
        else
          out.add(
            'email.dkim-changed',
            'email',
            had ? 'dangerous' : 'improvement',
            'medium',
            name,
            null,
            null,
            'mail',
          );
      } else if (type === 'TXT') {
        if (had && !has)
          out.add(
            'email.record-removed',
            'email',
            'regression',
            'medium',
            subject,
            joined(b),
            null,
            'mail',
          );
        else
          out.add(
            'dns.record-changed',
            'dns',
            'informational',
            'info',
            subject,
            joined(b),
            joined(a),
          );
      } else if (type === 'CAA') {
        out.add(
          'dns.caa-changed',
          'dns',
          'informational',
          'info',
          subject,
          joined(b),
          joined(a),
          'certificate',
        );
      } else if (type === 'DS') {
        out.add(
          'dns.ds-changed',
          'dns',
          'informational',
          'info',
          subject,
          joined(b),
          joined(a),
          'nameservers',
        );
      } else if (type === 'SOA') {
        out.add(
          'dns.soa-changed',
          'dns',
          'informational',
          'info',
          subject,
          joined(b),
          joined(a),
          'nameservers',
        );
      }
    }
  }

  // A DS record that survives a nameserver move keeps pointing at the old provider's keys.
  const nsBefore = before.dns[domain]?.NS;
  const nsAfter = after.dns[domain]?.NS;
  const dsAfter = after.dns[domain]?.DS;
  const dsBefore = before.dns[domain]?.DS;
  if (
    nsBefore?.state === 'answer' &&
    nsAfter?.state === 'answer' &&
    nsBefore.values.join() !== nsAfter.values.join() &&
    dsAfter?.state === 'answer' &&
    dsBefore?.state === 'answer' &&
    dsBefore.values.join() === dsAfter.values.join()
  ) {
    out.add(
      'dns.ds-stale',
      'dns',
      'dangerous',
      'high',
      `DS ${domain}`,
      joined(dsBefore),
      joined(dsAfter),
    );
  }
}

function pageProblem(page: PageObservation): 'measurement' | 'target' | null {
  if (page.state === 'ok') return null;
  return MEASUREMENT_ERRORS.has(page.error ?? '') ? 'measurement' : 'target';
}

function comparePages(before: Snapshot, after: Snapshot, out: Collector): Comparison['coverage'] {
  const afterByUrl = new Map(after.pages.map((p) => [p.url, p]));
  const compared: string[] = [];
  for (const b of before.pages) {
    const a = afterByUrl.get(b.url);
    if (a === undefined) continue;
    compared.push(b.url);
    const subject = b.url;
    const bp = pageProblem(b);
    const ap = pageProblem(a);
    if (bp === 'measurement' || ap === 'measurement') {
      out.add(
        'page.not-observed',
        'page',
        'missing-information',
        'info',
        subject,
        b.error ?? null,
        a.error ?? null,
      );
      continue;
    }
    const okBefore = b.status !== null && b.status < 400;
    const okAfter = a.status !== null && a.status < 400;
    const isStart = b.url === before.pages[0]?.url;
    if (ap === 'target' && bp === null) {
      out.add(
        'page.unreachable',
        'page',
        'regression',
        isStart ? 'critical' : 'high',
        subject,
        String(b.status ?? ''),
        a.error ?? '',
      );
      continue;
    }
    if (okBefore && !okAfter) {
      out.add(
        'page.status-error',
        'page',
        'regression',
        isStart ? 'critical' : 'high',
        subject,
        String(b.status ?? b.error ?? ''),
        String(a.status ?? a.error ?? ''),
      );
      continue;
    }
    if (!okBefore && okAfter)
      out.add(
        'page.status-fixed',
        'page',
        'improvement',
        'info',
        subject,
        String(b.status ?? b.error ?? ''),
        String(a.status ?? ''),
      );
    if (!okAfter) continue;

    if (b.finalUrl !== a.finalUrl)
      out.add(
        'page.redirect-changed',
        'page',
        'informational',
        'info',
        subject,
        b.finalUrl,
        a.finalUrl,
        'redirects',
      );
    if (b.noindex === false && a.noindex === true)
      out.add('page.noindex-added', 'page', 'regression', 'high', subject, null, null);
    if (b.noindex === true && a.noindex === false)
      out.add('page.noindex-removed', 'page', 'improvement', 'info', subject, null, null);
    if (b.canonical !== a.canonical)
      out.add(
        'page.canonical-changed',
        'page',
        'regression',
        'medium',
        subject,
        b.canonical,
        a.canonical,
        'redirects',
      );
    if (b.title !== a.title)
      out.add(
        'page.title-changed',
        'page',
        'informational',
        'info',
        subject,
        b.title,
        a.title,
        'content',
      );
    if (b.description !== a.description)
      out.add(
        'page.description-changed',
        'page',
        'informational',
        'info',
        subject,
        b.description,
        a.description,
        'content',
      );
    if (b.h1 !== a.h1)
      out.add('page.h1-changed', 'page', 'informational', 'info', subject, b.h1, a.h1, 'content');
    if (b.hreflang.join('\n') !== a.hreflang.join('\n')) {
      const lost = b.hreflang.some((h) => !a.hreflang.includes(h));
      out.add(
        'page.hreflang-changed',
        'page',
        lost ? 'regression' : 'informational',
        'low',
        subject,
        b.hreflang.join(', '),
        a.hreflang.join(', '),
        'content',
      );
    }
    const otherwiseSame =
      b.title === a.title &&
      b.description === a.description &&
      b.h1 === a.h1 &&
      b.canonical === a.canonical;
    if (b.bodySha256 !== a.bodySha256 && otherwiseSame)
      out.add(
        'page.content-changed',
        'page',
        'informational',
        'info',
        subject,
        null,
        null,
        'content',
      );
  }
  const beforeUrls = new Set(before.pages.map((p) => p.url));
  return {
    compared,
    onlyBefore: before.pages.filter((p) => !afterByUrl.has(p.url)).map((p) => p.url),
    onlyAfter: after.pages.filter((p) => !beforeUrls.has(p.url)).map((p) => p.url),
  };
}

function compareTls(before: Snapshot, after: Snapshot, out: Collector, now: Date): void {
  const b = before.tls;
  const a = after.tls;
  const subject = before.target.hostname;
  const measurement = (e?: string) => MEASUREMENT_ERRORS.has(e ?? '');
  if (
    (b.state === 'error' && measurement(b.error)) ||
    (a.state === 'error' && measurement(a.error))
  ) {
    out.add(
      'dns.not-observed',
      'tls',
      'missing-information',
      'info',
      `TLS ${subject}`,
      b.error ?? null,
      a.error ?? null,
    );
    return;
  }
  if (b.state === 'ok' && a.state === 'error') {
    out.add('tls.unavailable', 'tls', 'regression', 'critical', subject, null, a.error ?? '');
    return;
  }
  if (b.state === 'error' && a.state === 'ok') {
    out.add('tls.fixed', 'tls', 'improvement', 'info', subject, b.error ?? null, null);
    return;
  }
  if (b.state !== 'ok' || a.state !== 'ok') return;
  if (b.trusted === true && a.trusted === false)
    out.add('tls.untrusted', 'tls', 'regression', 'critical', subject, null, null);
  if (b.hostnameMatches === true && a.hostnameMatches === false)
    out.add('tls.hostname', 'tls', 'regression', 'critical', subject, null, null);
  const lostNames = b.subjectAltNames.filter((n) => !a.subjectAltNames.includes(n));
  if (lostNames.length > 0)
    out.add(
      'tls.names-removed',
      'tls',
      'regression',
      'high',
      subject,
      lostNames.join(', '),
      null,
      'certificate',
    );
  if (b.issuer !== a.issuer)
    out.add(
      'tls.issuer-changed',
      'tls',
      'informational',
      'info',
      subject,
      b.issuer,
      a.issuer,
      'certificate',
    );
  if (
    a.notAfter !== null &&
    Date.parse(a.notAfter) - now.getTime() < 14 * 86_400_000 &&
    a.notAfter !== b.notAfter
  ) {
    out.add('tls.expires-soon', 'tls', 'regression', 'medium', subject, b.notAfter, a.notAfter);
  }
}

function compareRobots(before: Snapshot, after: Snapshot, out: Collector): void {
  const b = before.robots;
  const a = after.robots;
  if (b.state === 'error' || a.state === 'error') return;
  if (b.googlebotRootAllowed === true && a.googlebotRootAllowed === false) {
    if (a.state === 'blocked-error')
      out.add(
        'robots.error',
        'robots',
        'regression',
        'high',
        'robots.txt',
        String(b.status ?? ''),
        String(a.status ?? 'error'),
      );
    else out.add('robots.blocked', 'robots', 'regression', 'critical', 'robots.txt', null, null);
  }
  if (b.googlebotRootAllowed === false && a.googlebotRootAllowed === true)
    out.add('robots.unblocked', 'robots', 'improvement', 'info', 'robots.txt', null, null);
  for (const sitemap of b.sitemaps.filter((s) => !a.sitemaps.includes(s))) {
    out.add('robots.sitemap-removed', 'robots', 'regression', 'low', 'robots.txt', sitemap, null);
  }
}

const ROLLBACK_TYPES: RecordType[] = ['A', 'AAAA', 'CNAME', 'NS', 'MX', 'TXT'];

function checklists(
  before: Snapshot,
  after: Snapshot,
  changes: Change[],
  locale: Locale,
  now: Date,
) {
  const text = (code: string, params: Record<string, string> = {}) =>
    renderText(comparisonMessages[locale][code], params) ?? code;
  const { domain, hostname } = before.target;

  const dnsChecklist: ChecklistItem[] = [];
  let maxTtl = 0;
  for (const [name, byType] of Object.entries(before.dns)) {
    for (const [type, observation] of Object.entries(byType) as [RecordType, DnsObservation][]) {
      if (observation.state !== 'answer' || type === 'SOA' || type === 'DS') continue;
      if (['A', 'AAAA', 'MX', 'CNAME'].includes(type))
        maxTtl = Math.max(maxTtl, observation.ttl ?? 0);
      const afterObs = after.dns[name]?.[type];
      const state: ChecklistItem['state'] =
        afterObs === undefined || afterObs.state === 'error'
          ? 'unknown'
          : afterObs.state === 'answer' && afterObs.values.join() === observation.values.join()
            ? 'ok'
            : 'problem';
      dnsChecklist.push({
        code: 'recreate',
        state,
        text: text('checklist.recreate', {
          subject: `${type} ${name}`,
          before: observation.values.join(', '),
        }),
      });
    }
  }
  if (maxTtl > 3600)
    dnsChecklist.unshift({
      code: 'lower-ttl',
      state: 'todo',
      text: text('checklist.lower-ttl', { ttl: String(maxTtl) }),
    });

  const has = (code: string) =>
    changes.some((c) => c.code === code && c.classification !== 'expected');
  const startAfter = after.pages[0];
  const item = (code: string, state: ChecklistItem['state']): ChecklistItem => ({
    code,
    state,
    text: text(`checklist.${code}`),
  });
  const known = (ok: boolean | null): ChecklistItem['state'] =>
    ok === null ? 'unknown' : ok ? 'ok' : 'problem';
  const tlsOk =
    after.tls.state === 'ok'
      ? after.tls.trusted === true && after.tls.hostnameMatches === true
      : after.tls.error !== undefined && MEASUREMENT_ERRORS.has(after.tls.error)
        ? null
        : false;
  const certOk =
    after.tls.notAfter === null
      ? null
      : Date.parse(after.tls.notAfter) - now.getTime() > 14 * 86_400_000;
  const spfAfter = (after.dns[domain]?.TXT?.values ?? []).some((v) => isSpf(unquote(v)));
  const dmarcAfter = after.dns[`_dmarc.${domain}`]?.TXT?.state === 'answer';
  const mxError = after.dns[domain]?.MX?.state === 'error';

  let startState: ChecklistItem['state'] = 'unknown';
  if (startAfter !== undefined && startAfter.state === 'ok')
    startState = (startAfter.status ?? 500) < 400 ? 'ok' : 'problem';
  else if (startAfter !== undefined && pageProblem(startAfter) === 'target') startState = 'problem';

  const migrationChecklist: ChecklistItem[] = [
    item('start-page', startState),
    item('selected-pages', has('page.status-error') || has('page.unreachable') ? 'problem' : 'ok'),
    item('https', known(tlsOk)),
    item('certificate-time', known(certOk)),
    item(
      'indexing',
      has('page.noindex-added') || has('robots.blocked') || has('robots.error') ? 'problem' : 'ok',
    ),
    item('canonicals', has('page.canonical-changed') ? 'problem' : 'ok'),
    item(
      'mail-routing',
      mxError ? 'unknown' : has('dns.mx-changed') || has('dns.mx-removed') ? 'problem' : 'ok',
    ),
    item('spf-dmarc', spfAfter && dmarcAfter ? 'ok' : 'problem'),
    item('dnssec', has('dns.ds-stale') ? 'problem' : 'ok'),
  ];

  const rollbackNames = [hostname, `www.${domain}`, domain, `_dmarc.${domain}`];
  const rollback = rollbackNames.flatMap((name) =>
    ROLLBACK_TYPES.flatMap((type) => {
      const observation = before.dns[name]?.[type];
      return observation?.state === 'answer'
        ? [{ name, type, values: observation.values, ttl: observation.ttl }]
        : [];
    }),
  );
  return { dnsChecklist, migrationChecklist, rollback };
}

const ORDER: Record<ChangeClass, number> = {
  regression: 0,
  dangerous: 1,
  'missing-information': 2,
  expected: 3,
  informational: 4,
  improvement: 5,
};
const SEVERITY: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

export class SnapshotMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotMismatchError';
  }
}

/** Compares two snapshots of the same domain. Throws SnapshotMismatchError for different domains. */
export function compareSnapshots(
  before: Snapshot,
  after: Snapshot,
  options: CompareOptions = {},
): Comparison {
  if (before.target.domain !== after.target.domain) {
    throw new SnapshotMismatchError(
      `The snapshots are of different domains (${before.target.domain}, ${after.target.domain}).`,
    );
  }
  const locale = options.locale ?? 'en';
  const now = options.now?.() ?? new Date(after.createdAt);
  const intended = [...new Set(options.intended ?? [])];
  const out = new Collector(locale, new Set(intended));
  compareDns(before, after, out);
  const coverage = comparePages(before, after, out);
  compareTls(before, after, out, now);
  compareRobots(before, after, out);
  const changes = out.changes.sort(
    (x, y) =>
      ORDER[x.classification] - ORDER[y.classification] ||
      SEVERITY[x.severity] - SEVERITY[y.severity],
  );
  const counts: Record<ChangeClass, number> = {
    regression: 0,
    dangerous: 0,
    expected: 0,
    informational: 0,
    improvement: 0,
    'missing-information': 0,
  };
  for (const change of changes) counts[change.classification] += 1;

  return {
    schema: COMPARISON_SCHEMA,
    schemaVersion: COMPARISON_SCHEMA_VERSION,
    tool: { name: 'site-doctor', version: VERSION },
    locale,
    createdAt: (options.now?.() ?? new Date()).toISOString(),
    before: { id: before.id, createdAt: before.createdAt, label: before.label },
    after: { id: after.id, createdAt: after.createdAt, label: after.label },
    target: { hostname: before.target.hostname, domain: before.target.domain },
    intended,
    changes,
    counts,
    coverage,
    ...checklists(before, after, changes, locale, now),
  };
}

/** Validates the outer shape of a parsed snapshot file before comparing. */
export function isSnapshot(value: unknown): value is Snapshot {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.schema === SNAPSHOT_SCHEMA &&
    record.schemaVersion === SNAPSHOT_SCHEMA_VERSION &&
    typeof record.target === 'object' &&
    Array.isArray(record.pages) &&
    typeof record.dns === 'object'
  );
}
