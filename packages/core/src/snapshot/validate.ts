import { SNAPSHOT_SCHEMA, SNAPSHOT_SCHEMA_VERSION, type Snapshot } from './types.js';

/**
 * Snapshot files come from users (uploaded for comparison, passed to the CLI), so they are
 * checked field by field before use. The limits are far above what takeSnapshot produces and
 * keep a crafted file from making a comparison slow or an export carry unexpected types.
 */
export const SNAPSHOT_LIMITS = {
  dnsNames: 200,
  valuesPerRecord: 1000,
  pages: 30,
  chain: 25,
  listItems: 1000,
  text: 8192,
} as const;

const RECORD_TYPES = new Set([
  'A',
  'AAAA',
  'CNAME',
  'NS',
  'MX',
  'TXT',
  'CAA',
  'SOA',
  'DS',
  'DNSKEY',
  'PTR',
]);
const DNS_STATES = new Set(['answer', 'nodata', 'nxdomain', 'servfail', 'error']);

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= SNAPSHOT_LIMITS.text;
const isTextOrNull = (v: unknown) => v === null || isText(v);
const isNumberOrNull = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v));
const isBoolOrNull = (v: unknown) => v === null || typeof v === 'boolean';
const isTextList = (v: unknown, max: number = SNAPSHOT_LIMITS.listItems) =>
  Array.isArray(v) && v.length <= max && v.every(isText);
const optionalText = (v: unknown) => v === undefined || isText(v);

function validDns(dns: unknown): boolean {
  if (!isObject(dns)) return false;
  const names = Object.entries(dns);
  if (names.length > SNAPSHOT_LIMITS.dnsNames) return false;
  return names.every(
    ([name, types]) =>
      name.length <= 255 &&
      isObject(types) &&
      Object.entries(types).every(
        ([type, o]) =>
          RECORD_TYPES.has(type) &&
          isObject(o) &&
          DNS_STATES.has(o.state as string) &&
          isTextList(o.values, SNAPSHOT_LIMITS.valuesPerRecord) &&
          isNumberOrNull(o.ttl) &&
          optionalText(o.error),
      ),
  );
}

function validPage(p: unknown): boolean {
  return (
    isObject(p) &&
    isText(p.url) &&
    (p.state === 'ok' || p.state === 'error') &&
    optionalText(p.error) &&
    Array.isArray(p.chain) &&
    p.chain.length <= SNAPSHOT_LIMITS.chain &&
    p.chain.every((hop) => isObject(hop) && typeof hop.status === 'number' && isText(hop.url)) &&
    isTextOrNull(p.finalUrl) &&
    isNumberOrNull(p.status) &&
    isTextOrNull(p.contentType) &&
    isTextOrNull(p.title) &&
    isTextOrNull(p.description) &&
    isTextOrNull(p.canonical) &&
    isBoolOrNull(p.noindex) &&
    isTextList(p.hreflang) &&
    isTextOrNull(p.h1) &&
    isTextOrNull(p.bodySha256) &&
    isNumberOrNull(p.bytes)
  );
}

function validTls(t: unknown): boolean {
  return (
    isObject(t) &&
    (t.state === 'ok' || t.state === 'error') &&
    optionalText(t.error) &&
    isBoolOrNull(t.trusted) &&
    isBoolOrNull(t.hostnameMatches) &&
    isTextOrNull(t.issuer) &&
    isTextList(t.subjectAltNames) &&
    isTextOrNull(t.notAfter) &&
    isTextOrNull(t.fingerprintSha256) &&
    isTextOrNull(t.protocol)
  );
}

function validRobots(r: unknown): boolean {
  return (
    isObject(r) &&
    ['ok', 'none', 'blocked-error', 'error'].includes(r.state as string) &&
    isNumberOrNull(r.status) &&
    isBoolOrNull(r.googlebotRootAllowed) &&
    isTextList(r.sitemaps)
  );
}

function validOverrides(o: unknown): boolean {
  if (o === undefined) return true;
  if (!isObject(o)) return false;
  const entries = Object.entries(o);
  return entries.length <= 20 && entries.every(([, addresses]) => isTextList(addresses, 20));
}

/** Whether a parsed JSON value is a well-formed snapshot within the limits above. */
export function isSnapshot(value: unknown): value is Snapshot {
  if (!isObject(value)) return false;
  const target = value.target;
  const environment = value.environment;
  return (
    value.schema === SNAPSHOT_SCHEMA &&
    value.schemaVersion === SNAPSHOT_SCHEMA_VERSION &&
    isText(value.id) &&
    isText(value.createdAt) &&
    isTextOrNull(value.label ?? null) &&
    isObject(target) &&
    isText(target.hostname) &&
    isText(target.domain) &&
    isText(target.input) &&
    isObject(environment) &&
    isText(environment.vantage) &&
    isTextList(environment.resolvers, 20) &&
    validOverrides(environment.addressOverrides) &&
    validDns(value.dns) &&
    Array.isArray(value.pages) &&
    value.pages.length <= SNAPSHOT_LIMITS.pages &&
    value.pages.every(validPage) &&
    validTls(value.tls) &&
    validRobots(value.robots) &&
    isTextList(value.dkimSelectors, 10)
  );
}
