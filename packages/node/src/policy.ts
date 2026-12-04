import {
  NetError,
  PRIVATE_ADDRESS_DETAIL,
  checkAddress,
  checkUrl,
  type AddressExceptions,
  type UrlPolicy,
} from '@site-doctor/core';

export interface ValidatedUrl {
  url: URL;
  /** Lower-case, no trailing dot, no IPv6 brackets. */
  hostname: string;
  port: number;
  isIp: boolean;
}

export interface PinnedAddress {
  /** Normalised by the address policy: IPv4-mapped IPv6 is already converted to IPv4. */
  ip: string;
  family: 4 | 6;
}

/**
 * Which rule rejected a URL. checkUrl applies its rules in this order (scheme, credentials,
 * port, hostname), so re-testing the cheap ones in the same order names the failed rule
 * without depending on the wording of its reason.
 */
function rejectedRule(url: URL, policy: UrlPolicy): 'scheme' | 'credentials' | 'port' | 'hostname' {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'scheme';
  if (url.username !== '' || url.password !== '') return 'credentials';
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port);
  if (!policy.allowedPorts.includes(port)) return 'port';
  return 'hostname';
}

function sentence(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/** Applies the core URL policy; a rejection becomes NetError `blocked` (or `invalid_url`). */
export function validateUrl(raw: string, policy: UrlPolicy): ValidatedUrl {
  const verdict = checkUrl(raw, policy);
  if (verdict.allowed) {
    return { url: verdict.url, hostname: verdict.hostname, port: verdict.port, isIp: verdict.isIp };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new NetError('invalid_url', sentence(verdict.reason));
  }
  throw new NetError('blocked', sentence(verdict.reason), rejectedRule(parsed, policy));
}

/** Validates a bare hostname and port for a TLS handshake through the same URL policy. */
export function validateTlsTarget(hostname: string, port: number, policy: UrlPolicy): ValidatedUrl {
  // Anything that would change how the URL below parses is not a hostname.
  if (hostname.trim() === '' || /[\s/?#@\\]/.test(hostname) || !Number.isInteger(port)) {
    throw new NetError('invalid_url', `"${hostname}" is not a valid hostname.`);
  }
  const host = hostname.includes(':') && !hostname.startsWith('[') ? `[${hostname}]` : hostname;
  return validateUrl(`https://${host}:${port}/`, policy);
}

/**
 * Checks every address a hostname resolved to. One disallowed address rejects all of them:
 * a mix of public and private answers is a rebinding signal, not something to route around.
 */
export function pinAddresses(
  addresses: readonly string[],
  exceptions: AddressExceptions | undefined,
  blockedMessage: (address: string, reason: string) => string,
): PinnedAddress[] {
  const pinned: PinnedAddress[] = [];
  for (const address of addresses) {
    const verdict = checkAddress(address, exceptions);
    if (!verdict.allowed) {
      throw new NetError(
        'blocked',
        blockedMessage(verdict.address, verdict.reason),
        PRIVATE_ADDRESS_DETAIL,
      );
    }
    if (!pinned.some((entry) => entry.ip === verdict.address)) {
      pinned.push({ ip: verdict.address, family: verdict.family });
    }
  }
  // IPv4 first: it is the family most sites serve correctly.
  return [...pinned.filter((a) => a.family === 4), ...pinned.filter((a) => a.family === 6)];
}

/** The address form the policy uses, for comparing a socket's peer with the pinned address. */
export function normalizeAddress(address: string): string {
  return checkAddress(address).address;
}
