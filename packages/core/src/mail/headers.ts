import { registrableDomain } from '../net/target.js';
import { parseTagList } from '../parsers/tag-list.js';
import type { MessageParams, Severity } from '../report/types.js';

/**
 * Reads the header block of an email the user pasted. Runs entirely locally (browser or
 * CLI); nothing is sent anywhere.
 *
 * Every header is a claim made by whoever wrote it. Site Doctor verifies no signatures here.
 * Findings are therefore labelled `claimed` (a header says so) or `derived` (computed by us
 * from header contents, e.g. alignment between From and the DKIM domain).
 */

export const HEADER_LIMITS = { maxBytes: 1024 * 1024, maxFields: 2000 } as const;

export interface HeaderField {
  name: string;
  value: string;
}

export interface Mailbox {
  displayName: string;
  address: string;
  domain: string;
}

export interface ReceivedHop {
  from: string | null;
  by: string | null;
  with: string | null;
  id: string | null;
  for: string | null;
  date: string | null;
  /** Seconds between the previous (older) hop and this one; null when either date is missing. */
  delaySeconds: number | null;
  raw: string;
}

export interface AuthResult {
  method: string;
  result: string;
  properties: Record<string, string>;
}

export interface AuthResultsHeader {
  header: 'Authentication-Results' | 'ARC-Authentication-Results';
  authservId: string;
  /** Index among Authentication-Results headers, 0 = topmost. */
  position: number;
  /**
   * The topmost Authentication-Results header is normally added by the receiving system.
   * Lower ones were added on the way or by the sender and are weaker evidence.
   */
  likelyAddedByRecipient: boolean;
  results: AuthResult[];
}

export interface DkimSignatureInfo {
  domain: string;
  selector: string;
  algorithm: string;
  signedHeaders: string[];
  bodyLength: number | null;
}

export type Alignment = 'aligned' | 'not-aligned' | 'none';

export interface MailFinding {
  code: string;
  severity: Severity;
  basis: 'claimed' | 'derived';
  params: MessageParams;
}

export interface HeaderAnalysis {
  fieldCount: number;
  truncated: boolean;
  from: Mailbox | null;
  fromCount: number;
  replyTo: Mailbox | null;
  returnPath: string | null;
  subject: string | null;
  date: string | null;
  messageId: string | null;
  received: ReceivedHop[];
  authResults: AuthResultsHeader[];
  dkimSignatures: DkimSignatureInfo[];
  arcInstances: number;
  alignment: { dkim: Alignment; spf: Alignment };
  findings: MailFinding[];
}

/** Splits the header block into unfolded fields (RFC 5322 section 2.2.3). */
export function parseHeaderFields(raw: string): { fields: HeaderField[]; truncated: boolean } {
  const text = raw.length > HEADER_LIMITS.maxBytes ? raw.slice(0, HEADER_LIMITS.maxBytes) : raw;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const fields: HeaderField[] = [];
  let truncated = raw.length > HEADER_LIMITS.maxBytes;
  for (const line of lines) {
    if (line === '') {
      if (fields.length > 0) break; // end of the header block; the body follows
      continue;
    }
    const last = fields.at(-1);
    if ((line.startsWith(' ') || line.startsWith('\t')) && last !== undefined) {
      last.value += ` ${line.trim()}`;
      continue;
    }
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    if (fields.length >= HEADER_LIMITS.maxFields) {
      truncated = true;
      break;
    }
    fields.push({ name: line.slice(0, colon).trim(), value: line.slice(colon + 1).trim() });
  }
  return { fields, truncated };
}

/** RFC 2047 encoded-words, e.g. =?UTF-8?B?...?= or =?ISO-8859-2?Q?...?=. */
export function decodeEncodedWords(value: string): string {
  return value.replace(
    /=\?([^?]+)\?([bBqQ])\?([^?]*)\?=(\s+(?==\?))?/g,
    (match, charset: string, encoding: string, text: string) => {
      try {
        let bytes: Uint8Array;
        if (encoding.toUpperCase() === 'B') {
          bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
        } else {
          const decoded = text
            .replace(/_/g, ' ')
            .replace(/=([0-9a-f]{2})/gi, (_, hex: string) =>
              String.fromCharCode(parseInt(hex, 16)),
            );
          bytes = Uint8Array.from(decoded, (c) => c.charCodeAt(0));
        }
        return new TextDecoder(charset.toLowerCase().split('*')[0] ?? 'utf-8').decode(bytes);
      } catch {
        return match;
      }
    },
  );
}

export function parseMailbox(value: string): Mailbox | null {
  const decoded = decodeEncodedWords(value);
  const angle = /^(.*)<([^<>]+)>\s*$/.exec(decoded);
  const address = (angle?.[2] ?? decoded).trim().replace(/^mailto:/i, '');
  const at = address.lastIndexOf('@');
  if (at <= 0) return null;
  return {
    displayName: (angle?.[1] ?? '').trim().replace(/^"(.*)"$/, '$1'),
    address,
    domain: address
      .slice(at + 1)
      .toLowerCase()
      .replace(/[>\s]/g, ''),
  };
}

/** Drops a final comment such as "(UTC)", like `/\s*\([^)]*\)\s*$/` but in linear time. */
function withoutTrailingComment(text: string): string {
  const end = text.trimEnd();
  if (!end.endsWith(')')) return text;
  const open = end.indexOf('(', end.lastIndexOf(')', end.length - 2) + 1);
  return open === -1 ? text : end.slice(0, open).trimEnd();
}

function parseReceived(value: string): Omit<ReceivedHop, 'delaySeconds'> {
  const semicolon = value.lastIndexOf(';');
  const clauses = semicolon === -1 ? value : value.slice(0, semicolon);
  const dateText = semicolon === -1 ? '' : value.slice(semicolon + 1).trim();
  const token = (name: string) =>
    new RegExp(`(?:^|\\s)${name}\\s+([^\\s;]+)`, 'i').exec(clauses)?.[1] ?? null;
  const time = Date.parse(withoutTrailingComment(dateText));
  return {
    from: token('from'),
    by: token('by'),
    with: token('with'),
    id: token('id'),
    for: token('for')?.replace(/[<>]/g, '') ?? null,
    date: Number.isNaN(time) ? null : new Date(time).toISOString(),
    raw: value,
  };
}

/** RFC 8601: "authserv-id; method=result (comment) prop=value; method=result ...". */
export function parseAuthResults(value: string): { authservId: string; results: AuthResult[] } {
  const withoutComments = value.replace(/\([^()]*\)/g, ' ');
  const [first = '', ...rest] = withoutComments.split(';');
  const authservId = first.trim().split(/\s+/)[0] ?? '';
  const results: AuthResult[] = [];
  for (const part of rest) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    const head = words[0];
    if (head === undefined || !head.includes('=')) continue;
    const [method = '', result = ''] = head.split('=');
    const properties: Record<string, string> = {};
    for (const word of words.slice(1)) {
      const eq = word.indexOf('=');
      if (eq > 0)
        properties[word.slice(0, eq).toLowerCase()] = word.slice(eq + 1).replace(/^"|"$/g, '');
    }
    results.push({ method: method.toLowerCase(), result: result.toLowerCase(), properties });
  }
  return { authservId, results };
}

function aligned(a: string, b: string): boolean {
  return (registrableDomain(a) ?? a) === (registrableDomain(b) ?? b);
}

function headerValues(fields: HeaderField[], name: string): string[] {
  const lower = name.toLowerCase();
  return fields.filter((f) => f.name.toLowerCase() === lower).map((f) => f.value);
}

export function analyzeHeaders(raw: string): HeaderAnalysis {
  const { fields, truncated } = parseHeaderFields(raw);
  const one = (name: string) => headerValues(fields, name)[0] ?? null;
  const fromValues = headerValues(fields, 'from');
  const from = fromValues[0] === undefined ? null : parseMailbox(fromValues[0]);
  const replyToValue = one('reply-to');
  const returnPath = one('return-path')?.replace(/[<>]/g, '').trim() ?? null;

  const hops = headerValues(fields, 'received').map(parseReceived);
  // Received headers are prepended: index 0 is the newest hop. Delay = this hop - the older one.
  const received: ReceivedHop[] = hops.map((hop, index) => {
    const olderDate = hops[index + 1]?.date ?? null;
    const delay =
      hop.date !== null && olderDate !== null
        ? Math.round((Date.parse(hop.date) - Date.parse(olderDate)) / 1000)
        : null;
    return { ...hop, delaySeconds: delay };
  });

  const authResults: AuthResultsHeader[] = [
    ...headerValues(fields, 'authentication-results').map((value, position) => ({
      header: 'Authentication-Results' as const,
      position,
      likelyAddedByRecipient: position === 0,
      ...parseAuthResults(value),
    })),
    ...headerValues(fields, 'arc-authentication-results').map((value, position) => ({
      header: 'ARC-Authentication-Results' as const,
      position,
      likelyAddedByRecipient: false,
      ...parseAuthResults(value.replace(/^\s*i=\d+\s*;/, '')),
    })),
  ];

  const dkimSignatures: DkimSignatureInfo[] = headerValues(fields, 'dkim-signature').map(
    (value) => {
      const tags = parseTagList(value.replace(/\s+/g, ' ')).tags;
      const length = tags.get('l');
      return {
        domain: (tags.get('d') ?? '').toLowerCase(),
        selector: tags.get('s') ?? '',
        algorithm: (tags.get('a') ?? '').toLowerCase(),
        signedHeaders: (tags.get('h') ?? '')
          .split(':')
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean),
        bodyLength: length === undefined ? null : Number(length),
      };
    },
  );

  const primary = authResults.find(
    (h) => h.header === 'Authentication-Results' && h.likelyAddedByRecipient,
  );
  const resultFor = (method: string) => primary?.results.find((r) => r.method === method);
  const spfDomain =
    resultFor('spf')?.properties['smtp.mailfrom']?.split('@').pop() ??
    (returnPath?.split('@').pop() || null);

  const fromDomain = from?.domain ?? '';
  const alignment = {
    dkim: (dkimSignatures.length === 0
      ? 'none'
      : dkimSignatures.some((s) => fromDomain !== '' && aligned(s.domain, fromDomain))
        ? 'aligned'
        : 'not-aligned') as Alignment,
    spf: (spfDomain === null || spfDomain === undefined || fromDomain === ''
      ? 'none'
      : aligned(spfDomain, fromDomain)
        ? 'aligned'
        : 'not-aligned') as Alignment,
  };

  const analysis: HeaderAnalysis = {
    fieldCount: fields.length,
    truncated,
    from,
    fromCount: fromValues.length,
    replyTo: replyToValue === null ? null : parseMailbox(replyToValue),
    returnPath,
    subject: one('subject') === null ? null : decodeEncodedWords(one('subject') ?? ''),
    date: one('date'),
    messageId: one('message-id'),
    received,
    authResults,
    dkimSignatures,
    arcInstances: headerValues(fields, 'arc-seal').length,
    alignment,
    findings: [],
  };
  analysis.findings = findingsFor(analysis, fields, spfDomain ?? null);
  return analysis;
}

const HOUR = 3600;

function findingsFor(
  a: HeaderAnalysis,
  fields: HeaderField[],
  spfDomain: string | null,
): MailFinding[] {
  const findings: MailFinding[] = [];
  const add = (
    code: string,
    severity: Severity,
    basis: MailFinding['basis'],
    params: MessageParams = {},
  ) => findings.push({ code, severity, basis, params });

  if (a.fieldCount === 0) {
    add('no-headers', 'info', 'derived');
    return findings;
  }
  if (a.fromCount > 1) add('multiple-from', 'high', 'derived', { count: a.fromCount });
  if (a.from === null) add('from-missing', 'medium', 'derived');

  const primary = a.authResults.find(
    (h) => h.header === 'Authentication-Results' && h.likelyAddedByRecipient,
  );
  if (primary === undefined) {
    add('no-auth-results', 'info', 'derived');
  } else {
    const result = (method: string) => primary.results.find((r) => r.method === method)?.result;
    const by = primary.authservId;
    const dmarc = result('dmarc');
    const spf = result('spf');
    const dkim = result('dkim');
    if (dmarc === 'fail') add('dmarc-fail', 'high', 'claimed', { by });
    else if (dmarc === 'pass') add('dmarc-pass', 'info', 'claimed', { by });
    if (spf === 'fail') add('spf-fail', 'medium', 'claimed', { by, domain: spfDomain ?? '' });
    else if (spf === 'softfail')
      add('spf-softfail', 'low', 'claimed', { by, domain: spfDomain ?? '' });
    if (dkim === 'fail' || dkim === 'permerror') add('dkim-fail', 'medium', 'claimed', { by });
    if (a.authResults.filter((h) => h.header === 'Authentication-Results').length > 1) {
      add('several-results', 'info', 'derived', { count: a.authResults.length });
    }
  }

  if (a.dkimSignatures.length === 0) add('dkim-none', 'low', 'derived');
  else if (a.alignment.dkim === 'not-aligned') {
    add('dkim-not-aligned', 'medium', 'derived', {
      from: a.from?.domain ?? '',
      domains: a.dkimSignatures.map((s) => s.domain),
    });
  }
  if (a.alignment.spf === 'not-aligned')
    add('spf-not-aligned', 'low', 'derived', {
      from: a.from?.domain ?? '',
      domain: spfDomain ?? '',
    });
  for (const signature of a.dkimSignatures) {
    if (signature.bodyLength !== null)
      add('dkim-body-length', 'medium', 'derived', { domain: signature.domain });
    if (signature.algorithm.endsWith('sha1'))
      add('dkim-sha1', 'low', 'derived', { domain: signature.domain });
  }
  if (a.arcInstances > 0) add('arc-present', 'info', 'derived', { count: a.arcInstances });

  if (a.replyTo !== null && a.from !== null && !aligned(a.replyTo.domain, a.from.domain)) {
    add('reply-to-differs', 'low', 'derived', { from: a.from.domain, replyTo: a.replyTo.domain });
  }
  // Matching only where a word begins keeps a long run of letters without an @ from costing
  // quadratic time.
  const shownAddress = /(?:^|[^\w.+-])([\w.+-]+@([\w-]+\.[\w.-]+))/.exec(a.from?.displayName ?? '');
  if (
    shownAddress?.[1] !== undefined &&
    shownAddress[2] !== undefined &&
    a.from !== null &&
    !aligned(shownAddress[2], a.from.domain)
  ) {
    add('display-name-address', 'medium', 'derived', {
      shown: shownAddress[1],
      actual: a.from.address,
    });
  }

  const slowest = a.received.reduce<ReceivedHop | null>(
    (max, hop) =>
      hop.delaySeconds !== null && hop.delaySeconds > (max?.delaySeconds ?? 0) ? hop : max,
    null,
  );
  if (slowest !== null && (slowest.delaySeconds ?? 0) > HOUR) {
    add('delivery-delay', 'low', 'derived', {
      minutes: Math.round((slowest.delaySeconds ?? 0) / 60),
      by: slowest.by ?? '',
    });
  }
  if (a.date === null) add('date-missing', 'low', 'derived');
  if (a.messageId === null) add('message-id-missing', 'low', 'derived');

  const isBulk =
    headerValues(fields, 'list-id').length > 0 ||
    /bulk|list/i.test(headerValues(fields, 'precedence')[0] ?? '');
  if (isBulk) {
    const unsubscribe = headerValues(fields, 'list-unsubscribe').length > 0;
    const oneClick = headerValues(fields, 'list-unsubscribe-post').some((v) =>
      /one-click/i.test(v),
    );
    if (!unsubscribe) add('unsubscribe-missing', 'medium', 'derived');
    else if (!oneClick) add('unsubscribe-no-one-click', 'low', 'derived');
  }
  return findings;
}
