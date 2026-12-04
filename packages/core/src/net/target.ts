import { parse as parseDomain } from 'tldts';
import type { ScanProfile } from '../report/types.js';

export interface ScanTarget {
  input: string;
  /** Start URL for site scans: what the user entered, defaulting to https. */
  url: URL;
  /** ASCII hostname without trailing dot. */
  hostname: string;
  /** Registrable domain (eTLD+1). */
  domain: string;
  /** True when hostname === domain. */
  isApex: boolean;
}

export type TargetErrorCode =
  | 'empty'
  | 'unsupported_scheme'
  | 'credentials'
  | 'invalid'
  | 'ip_literal'
  | 'not_public_domain'
  | 'port';

export class TargetError extends Error {
  readonly code: TargetErrorCode;
  constructor(code: TargetErrorCode, message: string) {
    super(message);
    this.name = 'TargetError';
    this.code = code;
  }
}

const MAX_INPUT_LENGTH = 2048;

/**
 * Turns user input into a scan target. This is input validation for good error messages;
 * it is not the security boundary. The network adapter validates every destination again
 * after resolution.
 *
 * Only public domain names are accepted: names under a public suffix from the Public Suffix
 * List. IP literals, single-label names and private namespaces (`.local`, `.internal`) are
 * rejected because the checks are about public domains, and accepting them would only
 * invite probing of private infrastructure.
 */
export function parseTarget(rawInput: string, profile: ScanProfile): ScanTarget {
  const input = rawInput.trim();
  if (input === '') throw new TargetError('empty', 'Enter a website address or domain name.');
  if (input.length > MAX_INPUT_LENGTH) throw new TargetError('invalid', 'The address is too long.');

  let candidate = input;
  if (profile === 'email') {
    // Accept a full address and use its domain.
    const at = candidate.lastIndexOf('@');
    if (at !== -1 && !candidate.includes('://')) candidate = candidate.slice(at + 1);
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) candidate = `https://${candidate}`;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new TargetError('invalid', 'This is not a valid web address.');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TargetError('unsupported_scheme', 'Only http and https addresses can be checked.');
  }
  if (url.username !== '' || url.password !== '') {
    throw new TargetError('credentials', 'Addresses with a username or password are not accepted.');
  }

  // URL drops default ports, so any port left here is non-standard. Checks describe what
  // visitors see on 80 and 443; other ports are not scanned.
  if (url.port !== '' && url.port !== '80' && url.port !== '443') {
    throw new TargetError('port', 'Only the standard web ports (80 and 443) can be checked.');
  }

  const hostname = url.hostname.replace(/\.$/, '').toLowerCase();
  if (hostname.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) {
    throw new TargetError('ip_literal', 'Enter a domain name instead of an IP address.');
  }

  const parsed = parseDomain(hostname, { allowPrivateDomains: true });
  if (
    parsed.domain === null ||
    parsed.publicSuffix === null ||
    !(parsed.isIcann || parsed.isPrivate)
  ) {
    throw new TargetError('not_public_domain', 'This is not a public domain name.');
  }
  // tldts treats unknown TLDs as public suffixes via the implicit "*" rule; isIcann is
  // false and isPrivate false for those, which the condition above already rejects.

  url.hostname = hostname;
  url.hash = '';
  return {
    input,
    url,
    hostname,
    domain: parsed.domain,
    isApex: hostname === parsed.domain,
  };
}

/** Registrable domain for any hostname, or null for names outside the public suffix list. */
export function registrableDomain(hostname: string): string | null {
  const parsed = parseDomain(hostname, { allowPrivateDomains: true });
  if (parsed.domain === null || !(parsed.isIcann || parsed.isPrivate)) return null;
  return parsed.domain;
}

/** The public suffix of a domain ("co.uk" for "example.co.uk"), ICANN section only. */
export function publicSuffix(hostname: string): string | null {
  const parsed = parseDomain(hostname);
  return parsed.isIcann ? parsed.publicSuffix : null;
}
