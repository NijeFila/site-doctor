/**
 * Snapshot and comparison formats. Like reports, these are plain JSON and versioned:
 * fields may be added within a schema version, never removed or repurposed.
 */
import type { RecordType } from '../net/types.js';
import type { Severity } from '../report/types.js';

export const SNAPSHOT_SCHEMA = 'site-doctor/snapshot';
export const SNAPSHOT_SCHEMA_VERSION = 1;
export const COMPARISON_SCHEMA = 'site-doctor/comparison';
export const COMPARISON_SCHEMA_VERSION = 1;

/** What a lookup produced. `error` means we could not observe; it is never compared as a value. */
export interface DnsObservation {
  state: 'answer' | 'nodata' | 'nxdomain' | 'servfail' | 'error';
  /** Record values in presentation form, sorted. */
  values: string[];
  /** Lowest TTL in the answer, null when there is none. */
  ttl: number | null;
  error?: string;
}

export interface PageObservation {
  url: string;
  state: 'ok' | 'error';
  error?: string;
  /** Status and URL of every response, redirects included. */
  chain: { status: number; url: string }[];
  finalUrl: string | null;
  status: number | null;
  contentType: string | null;
  title: string | null;
  description: string | null;
  canonical: string | null;
  noindex: boolean | null;
  hreflang: string[];
  h1: string | null;
  /** SHA-256 of the decoded body as read (bounded); changes whenever the content changes. */
  bodySha256: string | null;
  bytes: number | null;
}

export interface TlsObservation {
  state: 'ok' | 'error';
  error?: string;
  trusted: boolean | null;
  hostnameMatches: boolean | null;
  issuer: string | null;
  subjectAltNames: string[];
  notAfter: string | null;
  fingerprintSha256: string | null;
  protocol: string | null;
}

export interface RobotsObservation {
  state: 'ok' | 'none' | 'blocked-error' | 'error';
  status: number | null;
  /** Whether Googlebot may fetch "/". Null when robots.txt could not be read. */
  googlebotRootAllowed: boolean | null;
  sitemaps: string[];
}

export interface Snapshot {
  schema: typeof SNAPSHOT_SCHEMA;
  schemaVersion: typeof SNAPSHOT_SCHEMA_VERSION;
  tool: { name: 'site-doctor'; version: string };
  id: string;
  createdAt: string;
  label: string | null;
  target: { input: string; hostname: string; domain: string };
  environment: {
    vantage: string;
    resolvers: string[];
    addressOverrides?: Record<string, string[]>;
  };
  /** Keyed by owner name, then record type. */
  dns: Record<string, Partial<Record<RecordType, DnsObservation>>>;
  pages: PageObservation[];
  tls: TlsObservation;
  robots: RobotsObservation;
  dkimSelectors: string[];
}

/**
 * - `regression`: something that worked before is broken or worse now.
 * - `dangerous`: a change that commonly breaks mail, DNS or certificates unless done on purpose.
 * - `expected`: a change the user declared as intended.
 * - `informational`: a change worth knowing that is not harmful by itself.
 * - `improvement`: something that was broken before works now.
 * - `missing-information`: one side could not be observed, so nothing can be concluded.
 */
export type ChangeClass =
  'regression' | 'dangerous' | 'expected' | 'informational' | 'improvement' | 'missing-information';

export interface Change {
  /** Stable code, e.g. `dns.mx-changed`, `page.noindex-added`. */
  code: string;
  classification: ChangeClass;
  severity: Severity;
  area: 'dns' | 'email' | 'page' | 'tls' | 'robots';
  /** What changed: a DNS name and type, or a URL. */
  subject: string;
  before: string | null;
  after: string | null;
  /** Rendered explanation in the comparison's locale. */
  summary: string;
}

/** Intended change groups a user can declare before comparing. */
export const INTENDED_CHANGES = [
  'addresses',
  'nameservers',
  'mail',
  'certificate',
  'content',
  'redirects',
] as const;
export type IntendedChange = (typeof INTENDED_CHANGES)[number];

export interface ChecklistItem {
  code: string;
  state: 'ok' | 'problem' | 'unknown' | 'todo';
  text: string;
}

export interface Comparison {
  schema: typeof COMPARISON_SCHEMA;
  schemaVersion: typeof COMPARISON_SCHEMA_VERSION;
  tool: { name: 'site-doctor'; version: string };
  locale: 'en' | 'sr';
  createdAt: string;
  before: { id: string; createdAt: string; label: string | null };
  after: { id: string; createdAt: string; label: string | null };
  target: { hostname: string; domain: string };
  intended: IntendedChange[];
  changes: Change[];
  counts: Record<ChangeClass, number>;
  /** Records to recreate and verify when DNS moves. */
  dnsChecklist: ChecklistItem[];
  /** What to confirm after the move, with the state the second snapshot shows. */
  migrationChecklist: ChecklistItem[];
  /** The values to restore if the move has to be undone. */
  rollback: { name: string; type: RecordType; values: string[]; ttl: number | null }[];
  /** Pages compared, and pages in only one snapshot. */
  coverage: { compared: string[]; onlyBefore: string[]; onlyAfter: string[] };
}
