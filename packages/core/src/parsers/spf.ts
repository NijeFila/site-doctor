import ipaddr from 'ipaddr.js';

/** SPF record syntax (RFC 7208 section 4.6, 5 and 6). Evaluation lives in the email checks. */

export type SpfQualifier = '+' | '-' | '~' | '?';

export interface SpfMechanism {
  type: 'mechanism';
  qualifier: SpfQualifier;
  name: 'all' | 'include' | 'a' | 'mx' | 'ptr' | 'ip4' | 'ip6' | 'exists';
  /** Domain spec or network after the colon, null when absent. */
  value: string | null;
  raw: string;
}

export interface SpfModifier {
  type: 'modifier';
  name: string;
  value: string;
  raw: string;
}

export type SpfTerm = SpfMechanism | SpfModifier;

export interface SpfRecord {
  terms: SpfTerm[];
  /** Syntax errors. Any error makes the record a permerror for receivers. */
  errors: string[];
}

/** Mechanisms and modifiers that cost a DNS lookup toward the limit of 10. */
export const LOOKUP_TERMS = new Set(['include', 'a', 'mx', 'ptr', 'exists', 'redirect']);

const MECHANISMS = new Set(['all', 'include', 'a', 'mx', 'ptr', 'ip4', 'ip6', 'exists']);

export function isSpfRecord(txt: string): boolean {
  return /^v=spf1(\s|$)/i.test(txt.trim());
}

function validNetwork(kind: 'ip4' | 'ip6', value: string): boolean {
  const [address, prefix, ...rest] = value.split('/');
  if (address === undefined || rest.length > 0) return false;
  const ok =
    kind === 'ip4' ? ipaddr.IPv4.isValidFourPartDecimal(address) : ipaddr.IPv6.isValid(address);
  if (!ok) return false;
  if (prefix === undefined) return true;
  const bits = Number(prefix);
  return /^\d+$/.test(prefix) && bits >= 0 && bits <= (kind === 'ip4' ? 32 : 128);
}

/** A domain-spec may contain macros (%{d}); those cannot be checked statically, only shape. */
function validDomainSpec(value: string): boolean {
  return /^[a-z0-9%{}._\-+=/]+$/i.test(value) && !value.startsWith('.');
}

export function parseSpf(record: string): SpfRecord {
  const parts = record.trim().split(/\s+/);
  const errors: string[] = [];
  const terms: SpfTerm[] = [];
  if (parts[0]?.toLowerCase() !== 'v=spf1') errors.push('record does not start with v=spf1');

  for (const raw of parts.slice(1)) {
    const modifier = /^([a-z][a-z0-9_.-]*)=(.*)$/i.exec(raw);
    if (modifier !== null && !MECHANISMS.has((modifier[1] ?? '').toLowerCase())) {
      const name = (modifier[1] ?? '').toLowerCase();
      const value = modifier[2] ?? '';
      if ((name === 'redirect' || name === 'exp') && !validDomainSpec(value))
        errors.push(`invalid ${name} target "${value}"`);
      if (
        (name === 'redirect' || name === 'exp') &&
        terms.some((t) => t.type === 'modifier' && t.name === name)
      ) {
        errors.push(`${name} appears more than once`);
      }
      terms.push({ type: 'modifier', name, value, raw });
      continue;
    }

    const match = /^([+\-~?]?)([a-z0-9]+)(?:[:](.*?))?(\/\d+(?:\/\/\d+)?)?$/i.exec(raw);
    const name = match?.[2]?.toLowerCase();
    if (match === null || name === undefined || !MECHANISMS.has(name)) {
      errors.push(`unknown term "${raw}"`);
      continue;
    }
    const qualifier = (match[1] === '' ? '+' : match[1]) as SpfQualifier;
    const target = match[3] === undefined || match[3] === '' ? null : match[3];
    const cidr = match[4] ?? '';
    const mechanism = name as SpfMechanism['name'];

    if (
      (mechanism === 'ip4' || mechanism === 'ip6') &&
      (target === null || !validNetwork(mechanism, `${target}${cidr}`))
    ) {
      errors.push(`invalid network in "${raw}"`);
    } else if (
      (mechanism === 'include' || mechanism === 'exists') &&
      (target === null || !validDomainSpec(target))
    ) {
      errors.push(`"${raw}" needs a domain`);
    } else if (mechanism === 'all' && (target !== null || cidr !== '')) {
      errors.push(`"${raw}" takes no arguments`);
    }
    terms.push({
      type: 'mechanism',
      qualifier,
      name: mechanism,
      value: target === null ? null : `${target}${mechanism.startsWith('ip') ? cidr : ''}`,
      raw,
    });
  }
  return { terms, errors };
}

export function hasMacro(value: string): boolean {
  return value.includes('%');
}
