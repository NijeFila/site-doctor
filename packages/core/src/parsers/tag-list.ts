/**
 * Parsers for the "tag=value; tag=value" records used by DMARC, DKIM, MTA-STS and TLS-RPT.
 */

export interface TagList {
  tags: Map<string, string>;
  /** Tag names in the order they appeared, lower-cased. */
  order: string[];
  duplicates: string[];
  malformed: string[];
}

export function parseTagList(record: string): TagList {
  const tags = new Map<string, string>();
  const order: string[] = [];
  const duplicates: string[] = [];
  const malformed: string[] = [];
  for (const part of record.split(';')) {
    const trimmed = part.trim();
    if (trimmed === '') continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) {
      malformed.push(trimmed);
      continue;
    }
    const name = trimmed.slice(0, eq).trim().toLowerCase();
    const value = trimmed.slice(eq + 1).trim();
    if (tags.has(name)) duplicates.push(name);
    else {
      tags.set(name, value);
      order.push(name);
    }
  }
  return { tags, order, duplicates, malformed };
}

export interface DmarcRecord {
  policy: 'none' | 'quarantine' | 'reject' | null;
  subdomainPolicy: 'none' | 'quarantine' | 'reject' | null;
  pct: number;
  rua: string[];
  ruf: string[];
  adkim: 'r' | 's';
  aspf: 'r' | 's';
  errors: string[];
  raw: string;
}

const POLICIES = new Set(['none', 'quarantine', 'reject']);

function uriList(value: string | undefined): string[] {
  if (value === undefined || value === '') return [];
  return value
    .split(',')
    .map((uri) => uri.trim())
    .filter(Boolean);
}

/** RFC 7489 section 6.3. Unknown tags are ignored, as receivers do. */
export function parseDmarc(raw: string): DmarcRecord {
  const list = parseTagList(raw);
  const errors: string[] = [];
  if (list.order[0] !== 'v' || list.tags.get('v') !== 'DMARC1')
    errors.push('record must start with v=DMARC1');
  const p = list.tags.get('p')?.toLowerCase();
  const sp = list.tags.get('sp')?.toLowerCase();
  if (p === undefined) errors.push('the p= tag is missing');
  else if (!POLICIES.has(p)) errors.push(`p=${p} is not none, quarantine or reject`);
  if (sp !== undefined && !POLICIES.has(sp))
    errors.push(`sp=${sp} is not none, quarantine or reject`);
  const pctText = list.tags.get('pct');
  const pct = pctText === undefined ? 100 : Number(pctText);
  if (!Number.isInteger(pct) || pct < 0 || pct > 100)
    errors.push(`pct=${pctText ?? ''} is not a number from 0 to 100`);
  const rua = uriList(list.tags.get('rua'));
  const ruf = uriList(list.tags.get('ruf'));
  for (const uri of [...rua, ...ruf]) {
    if (!/^mailto:[^@\s]+@[^@\s]+$/i.test(uri.replace(/![0-9]+[kmgt]?$/i, '')))
      errors.push(`report address "${uri}" is not a mailto: URI`);
  }
  for (const name of ['adkim', 'aspf']) {
    const value = list.tags.get(name);
    if (value !== undefined && value !== 'r' && value !== 's')
      errors.push(`${name}=${value} must be r or s`);
  }
  if (list.duplicates.length > 0) errors.push(`repeated tags: ${list.duplicates.join(', ')}`);
  return {
    policy: p !== undefined && POLICIES.has(p) ? (p as DmarcRecord['policy']) : null,
    subdomainPolicy: sp !== undefined && POLICIES.has(sp) ? (sp as DmarcRecord['policy']) : null,
    pct: Number.isInteger(pct) ? pct : 100,
    rua,
    ruf,
    adkim: list.tags.get('adkim') === 's' ? 's' : 'r',
    aspf: list.tags.get('aspf') === 's' ? 's' : 'r',
    errors,
    raw,
  };
}

/** Domain part of a mailto: report URI, without size limit suffix. */
export function mailtoDomain(uri: string): string | null {
  const match = /^mailto:[^@\s]+@([^@\s!]+)/i.exec(uri);
  return match?.[1]?.toLowerCase().replace(/\.$/, '') ?? null;
}
