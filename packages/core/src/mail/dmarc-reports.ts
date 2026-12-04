import { gunzipBounded, sniffArchive, unzipBounded } from '../parsers/decompress.js';
import { parseUntrustedXml, textOf } from '../parsers/xml.js';
import type { MailFinding } from './headers.js';

/**
 * Reads DMARC aggregate reports (RFC 7489 appendix C) the user drops in: plain XML, gzip or
 * zip, several at once. Runs locally; report contents never leave the machine.
 */

export interface DmarcInput {
  name: string;
  data: Uint8Array;
}

export interface DmarcLimits {
  maxFiles: number;
  /** Size of each input file as given (compressed). */
  maxInputBytes: number;
  /** Decompressed size of one report document. */
  maxXmlBytes: number;
  /** Decompressed size of everything together. */
  maxTotalBytes: number;
  maxRecords: number;
}

export const DEFAULT_DMARC_LIMITS: DmarcLimits = {
  maxFiles: 100,
  maxInputBytes: 20 * 1024 * 1024,
  maxXmlBytes: 25 * 1024 * 1024,
  maxTotalBytes: 200 * 1024 * 1024,
  maxRecords: 200_000,
};

export type Verdict = 'pass' | 'fail' | 'none';

export interface DmarcRow {
  sourceIp: string;
  count: number;
  disposition: string;
  /** DMARC's own evaluation: did DKIM / SPF pass *and* align. */
  dkimAligned: Verdict;
  spfAligned: Verdict;
  headerFrom: string;
  dkim: { domain: string; selector: string; result: string }[];
  spf: { domain: string; result: string }[];
}

export interface DmarcReport {
  org: string;
  reportId: string;
  begin: string;
  end: string;
  domain: string;
  policy: { p: string; sp: string; pct: number; adkim: string; aspf: string };
  rows: DmarcRow[];
  messages: number;
}

export interface SourceSummary {
  ip: string;
  messages: number;
  passed: number;
  failed: number;
  headerFrom: string[];
  dkimDomains: string[];
  spfDomains: string[];
  /** Authenticated as some domain, but not one aligned with the From domain. */
  authenticatedUnaligned: number;
}

export interface FileOutcome {
  name: string;
  reports: number;
  error:
    'too-large' | 'too-many-files' | 'not-xml' | 'not-dmarc' | 'archive' | 'xml-rejected' | null;
  detail: string;
}

export interface DmarcAnalysis {
  files: FileOutcome[];
  reports: Omit<DmarcReport, 'rows'>[];
  duplicates: number;
  period: { begin: string; end: string } | null;
  totals: {
    messages: number;
    passed: number;
    failed: number;
    dkimAligned: number;
    spfAligned: number;
    dispositions: Record<string, number>;
  };
  sources: SourceSummary[];
  domains: { domain: string; messages: number }[];
  recordsTruncated: boolean;
  findings: MailFinding[];
}

function child(node: unknown, name: string): unknown {
  return typeof node === 'object' && node !== null
    ? (node as Record<string, unknown>)[name]
    : undefined;
}

function text(node: unknown, ...path: string[]): string {
  let current = node;
  // dkim and spf are forced to arrays for auth_results; policy_evaluated holds one value.
  for (const name of path) current = child(Array.isArray(current) ? current[0] : current, name);
  if (Array.isArray(current)) current = current[0];
  return textOf(current)?.trim() ?? '';
}

function list(node: unknown): unknown[] {
  if (node === undefined || node === null) return [];
  return Array.isArray(node) ? node : [node];
}

function epoch(value: string): string {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : '';
}

function verdict(value: string): Verdict {
  return value === 'pass' ? 'pass' : value === 'fail' ? 'fail' : 'none';
}

export function parseDmarcReport(xml: string): DmarcReport | null {
  const doc = parseUntrustedXml(xml, { arrays: ['record', 'dkim', 'spf', 'reason'] });
  const feedback = doc.feedback;
  if (feedback === undefined) return null;
  const metadata = child(feedback, 'report_metadata');
  const published = child(feedback, 'policy_published');
  const rows = list(child(feedback, 'record')).map((record): DmarcRow => {
    const row = child(record, 'row');
    const evaluated = child(row, 'policy_evaluated');
    const auth = child(record, 'auth_results');
    return {
      sourceIp: text(row, 'source_ip'),
      count: Math.max(0, Number(text(row, 'count')) || 0),
      disposition: text(evaluated, 'disposition') || 'none',
      dkimAligned: verdict(text(evaluated, 'dkim').toLowerCase()),
      spfAligned: verdict(text(evaluated, 'spf').toLowerCase()),
      headerFrom: text(record, 'identifiers', 'header_from').toLowerCase(),
      dkim: list(child(auth, 'dkim')).map((d) => ({
        domain: text(d, 'domain').toLowerCase(),
        selector: text(d, 'selector'),
        result: text(d, 'result'),
      })),
      spf: list(child(auth, 'spf')).map((s) => ({
        domain: text(s, 'domain').toLowerCase(),
        result: text(s, 'result'),
      })),
    };
  });
  return {
    org: text(metadata, 'org_name'),
    reportId: text(metadata, 'report_id'),
    begin: epoch(text(metadata, 'date_range', 'begin')),
    end: epoch(text(metadata, 'date_range', 'end')),
    domain: text(published, 'domain').toLowerCase(),
    policy: {
      p: text(published, 'p'),
      sp: text(published, 'sp'),
      pct: Number(text(published, 'pct') || 100),
      adkim: text(published, 'adkim') || 'r',
      aspf: text(published, 'aspf') || 'r',
    },
    rows,
    messages: rows.reduce((sum, r) => sum + r.count, 0),
  };
}

/** Turns one input file into XML documents, enforcing every size limit on the way. */
function documentsOf(
  input: DmarcInput,
  limits: DmarcLimits,
  budget: { remaining: number },
): { name: string; xml: string }[] {
  if (input.data.length > limits.maxInputBytes)
    throw new LimitError('too-large', `${input.name} is larger than the input limit`);
  const format = sniffArchive(input.data);
  const take = (name: string, bytes: Uint8Array) => {
    budget.remaining -= bytes.length;
    if (budget.remaining < 0)
      throw new LimitError('too-large', 'The reports together expand beyond the total limit');
    return { name, xml: new TextDecoder().decode(bytes) };
  };
  if (format === 'gzip')
    return [
      take(input.name, gunzipBounded(input.data, Math.min(limits.maxXmlBytes, budget.remaining))),
    ];
  if (format === 'zip') {
    const entries = unzipBounded(input.data, {
      maxEntries: 20,
      maxEntryBytes: limits.maxXmlBytes,
      maxTotalBytes: Math.min(budget.remaining, limits.maxXmlBytes * 4),
    });
    return entries.map((entry) => {
      // A report inside a zip may itself be gzip-compressed.
      const bytes =
        sniffArchive(entry.data) === 'gzip'
          ? gunzipBounded(entry.data, limits.maxXmlBytes)
          : entry.data;
      return take(`${input.name}/${entry.name}`, bytes);
    });
  }
  return [take(input.name, input.data)];
}

class LimitError extends Error {
  readonly code: 'too-large' | 'too-many-files';
  constructor(code: 'too-large' | 'too-many-files', message: string) {
    super(message);
    this.code = code;
  }
}

function classify(error: unknown): Pick<FileOutcome, 'error' | 'detail'> {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof LimitError) return { error: error.code, detail: message };
  if (error instanceof Error && error.name === 'DecompressionLimitError')
    return { error: 'too-large', detail: message };
  if (error instanceof Error && error.name === 'DecompressionFormatError')
    return { error: 'archive', detail: message };
  if (error instanceof Error && error.name === 'XmlRejectedError')
    return { error: 'xml-rejected', detail: message };
  return { error: 'not-xml', detail: message };
}

export function analyzeDmarcReports(
  inputs: DmarcInput[],
  limits: DmarcLimits = DEFAULT_DMARC_LIMITS,
): DmarcAnalysis {
  const files: FileOutcome[] = [];
  const reports: DmarcReport[] = [];
  const seen = new Set<string>();
  const budget = { remaining: limits.maxTotalBytes };
  let duplicates = 0;
  let recordCount = 0;
  let recordsTruncated = false;

  for (const [index, input] of inputs.entries()) {
    if (index >= limits.maxFiles) {
      files.push({
        name: input.name,
        reports: 0,
        error: 'too-many-files',
        detail: `Only ${limits.maxFiles} files are read at once`,
      });
      continue;
    }
    try {
      let count = 0;
      let notDmarc = 0;
      for (const doc of documentsOf(input, limits, budget)) {
        const report = parseDmarcReport(doc.xml);
        if (report === null) {
          notDmarc += 1;
          continue;
        }
        const key = `${report.org}\u0000${report.reportId}`;
        if (report.reportId !== '' && seen.has(key)) {
          duplicates += 1;
          continue;
        }
        seen.add(key);
        if (recordCount + report.rows.length > limits.maxRecords) {
          report.rows = report.rows.slice(0, Math.max(0, limits.maxRecords - recordCount));
          recordsTruncated = true;
        }
        recordCount += report.rows.length;
        reports.push(report);
        count += 1;
      }
      files.push(
        count === 0 && notDmarc > 0
          ? { name: input.name, reports: 0, error: 'not-dmarc', detail: 'No <feedback> element' }
          : { name: input.name, reports: count, error: null, detail: '' },
      );
    } catch (error) {
      files.push({ name: input.name, reports: 0, ...classify(error) });
    }
  }
  return summarize(files, reports, duplicates, recordsTruncated);
}

function summarize(
  files: FileOutcome[],
  reports: DmarcReport[],
  duplicates: number,
  recordsTruncated: boolean,
): DmarcAnalysis {
  const totals = {
    messages: 0,
    passed: 0,
    failed: 0,
    dkimAligned: 0,
    spfAligned: 0,
    dispositions: {} as Record<string, number>,
  };
  const sources = new Map<
    string,
    SourceSummary & { from: Set<string>; dkimSet: Set<string>; spfSet: Set<string> }
  >();
  const domains = new Map<string, number>();

  for (const report of reports) {
    for (const row of report.rows) {
      const passed = row.dkimAligned === 'pass' || row.spfAligned === 'pass';
      totals.messages += row.count;
      if (passed) totals.passed += row.count;
      else totals.failed += row.count;
      if (row.dkimAligned === 'pass') totals.dkimAligned += row.count;
      if (row.spfAligned === 'pass') totals.spfAligned += row.count;
      totals.dispositions[row.disposition] =
        (totals.dispositions[row.disposition] ?? 0) + row.count;
      domains.set(row.headerFrom, (domains.get(row.headerFrom) ?? 0) + row.count);

      const source = sources.get(row.sourceIp) ?? {
        ip: row.sourceIp,
        messages: 0,
        passed: 0,
        failed: 0,
        headerFrom: [],
        dkimDomains: [],
        spfDomains: [],
        authenticatedUnaligned: 0,
        from: new Set<string>(),
        dkimSet: new Set<string>(),
        spfSet: new Set<string>(),
      };
      source.messages += row.count;
      if (passed) source.passed += row.count;
      else source.failed += row.count;
      const authenticated =
        row.dkim.some((d) => d.result === 'pass') || row.spf.some((s) => s.result === 'pass');
      if (!passed && authenticated) source.authenticatedUnaligned += row.count;
      source.from.add(row.headerFrom);
      row.dkim.forEach((d) => d.domain !== '' && source.dkimSet.add(`${d.domain}:${d.result}`));
      row.spf.forEach((s) => s.domain !== '' && source.spfSet.add(`${s.domain}:${s.result}`));
      sources.set(row.sourceIp, source);
    }
  }

  const sourceList: SourceSummary[] = [...sources.values()]
    .map(({ from, dkimSet, spfSet, ...rest }) => ({
      ...rest,
      headerFrom: [...from],
      dkimDomains: [...dkimSet],
      spfDomains: [...spfSet],
    }))
    .sort((a, b) => b.messages - a.messages);

  const begins = reports
    .map((r) => r.begin)
    .filter(Boolean)
    .sort();
  const ends = reports
    .map((r) => r.end)
    .filter(Boolean)
    .sort();
  const period =
    begins.length > 0 && ends.length > 0
      ? { begin: begins[0] ?? '', end: ends.at(-1) ?? '' }
      : null;

  const findings: MailFinding[] = [];
  if (reports.length === 0)
    findings.push({ code: 'no-reports', severity: 'info', basis: 'derived', params: {} });
  const unaligned = sourceList.filter((s) => s.authenticatedUnaligned > 0);
  if (unaligned.length > 0) {
    findings.push({
      code: 'unaligned-senders',
      severity: 'medium',
      basis: 'derived',
      params: {
        sources: unaligned.slice(0, 5).map((s) => s.ip),
        messages: unaligned.reduce((n, s) => n + s.authenticatedUnaligned, 0),
      },
    });
  }
  if (totals.messages > 0) {
    const failShare = Math.round((totals.failed / totals.messages) * 1000) / 10;
    if (failShare > 0)
      findings.push({
        code: 'failing-share',
        severity: failShare >= 5 ? 'medium' : 'low',
        basis: 'derived',
        params: { percent: failShare, messages: totals.failed },
      });
  }
  const policies = [...new Set(reports.map((r) => r.policy.p))];
  if (policies.includes('none'))
    findings.push({ code: 'policy-none', severity: 'medium', basis: 'claimed', params: {} });
  if (duplicates > 0)
    findings.push({
      code: 'duplicates',
      severity: 'info',
      basis: 'derived',
      params: { count: duplicates },
    });
  if (recordsTruncated)
    findings.push({ code: 'records-truncated', severity: 'info', basis: 'derived', params: {} });

  return {
    files,
    reports: reports.map((r) => ({
      org: r.org,
      reportId: r.reportId,
      begin: r.begin,
      end: r.end,
      domain: r.domain,
      policy: r.policy,
      messages: r.messages,
    })),
    duplicates,
    period,
    totals,
    sources: sourceList,
    domains: [...domains]
      .map(([domain, messages]) => ({ domain, messages }))
      .sort((a, b) => b.messages - a.messages),
    recordsTruncated,
    findings,
  };
}
