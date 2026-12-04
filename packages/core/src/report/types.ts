/**
 * The report format. Everything here is serialised to JSON, so it uses plain data only:
 * no classes, no Dates (ISO strings instead), no functions.
 *
 * Compatibility rule: within one schema version fields may be added, never removed or
 * repurposed. Consumers must ignore fields they do not know.
 */

export const REPORT_SCHEMA = 'site-doctor/report';
export const REPORT_SCHEMA_VERSION = 1;

export const CATEGORIES = [
  'availability',
  'dns',
  'domain',
  'tls',
  'email',
  'seo',
  'crawlers',
  'security',
  'performance',
  'hosting',
] as const;
export type Category = (typeof CATEGORIES)[number];

/**
 * - `pass`: the check ran and found nothing to fix.
 * - `warn`: something is worth fixing but is not breaking anything yet.
 * - `fail`: something is broken or will break.
 * - `not_applicable`: the check does not apply to this target (e.g. DKIM on a domain that sends no mail).
 * - `unsupported`: the check cannot run in this configuration (no selector given, API key not configured, registry offers no RDAP).
 * - `inconclusive`: the check ran but the observations do not support a verdict.
 * - `unavailable`: a dependency failed temporarily (timeout, resolver error); retrying later may work.
 *
 * Only `fail` and `warn` describe the target. The last four describe what we could observe,
 * and must never be presented or counted as problems with the website.
 */
export const STATUSES = [
  'pass',
  'warn',
  'fail',
  'not_applicable',
  'unsupported',
  'inconclusive',
  'unavailable',
] as const;
export type Status = (typeof STATUSES)[number];

/** How much a non-passing result matters. Passing and informational results use `info`. */
export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];

export type Locale = 'en' | 'sr';

/** Where an observation came from, so readers can judge how much to trust it. */
export interface MeasurementSource {
  /** e.g. `http`, `dns`, `tls`, `rdap`, `html`, `pagespeed`, `crux`, `derived`. */
  kind: string;
  /** Free-form technical detail: resolver address, request URL, API name. */
  detail?: string;
}

export type EvidenceValue = string | number | boolean | null;

export type Evidence =
  | { type: 'fact'; key: string; label: string; value: EvidenceValue }
  | { type: 'list'; key: string; label: string; items: string[] }
  | {
      type: 'table';
      key: string;
      label: string;
      columns: { key: string; label: string }[];
      rows: Record<string, EvidenceValue>[];
    }
  | {
      type: 'raw';
      key: string;
      label: string;
      format: 'text' | 'http' | 'dns' | 'json';
      content: string;
    };

export type MessageParams = Record<string, EvidenceValue | string[]>;

export interface CheckResult {
  /** Stable identifier, e.g. `tls.certificate-expiry`. Never reused for a different meaning. */
  id: string;
  category: Category;
  status: Status;
  severity: Severity;
  /** Stable machine-readable outcome code within the check, e.g. `expires-soon`. */
  outcome: string;
  /** Parameters the human-readable texts were rendered from. */
  params: MessageParams;
  title: string;
  /** Plain-language explanation of what was found and why it matters. */
  summary: string;
  /** What to do about it. Absent when there is nothing to do. */
  action?: string;
  evidence: Evidence[];
  sources: MeasurementSource[];
  /** What this check cannot see. Shown next to the result, not hidden in docs. */
  limitations: string[];
  checkedAt: string;
  durationMs: number;
}

export interface ReportTarget {
  /** What the user asked for, verbatim (trimmed). */
  input: string;
  /** Normalised URL the scan started from. Absent for email-domain scans. */
  url?: string;
  /** ASCII (punycode) hostname. */
  hostname: string;
  /** Registrable domain (eTLD+1) when one exists, otherwise the hostname. */
  domain: string;
}

export interface ReportEnvironment {
  /** Who measured: `cli`, `server`, or a probe name. */
  vantage: string;
  userAgent: string;
  resolvers: string[];
  /** Set when the CLI connected to explicitly configured addresses instead of DNS answers. */
  addressOverrides?: Record<string, string[]>;
}

export interface Report {
  schema: typeof REPORT_SCHEMA;
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  tool: { name: 'site-doctor'; version: string };
  id: string;
  locale: Locale;
  profile: ScanProfile;
  target: ReportTarget;
  startedAt: string;
  finishedAt: string;
  /** True when the scan stopped early (cancelled or out of time). Missing checks are listed. */
  partial: boolean;
  skippedChecks: string[];
  environment: ReportEnvironment;
  results: CheckResult[];
}

export type ScanProfile = 'site' | 'email';
