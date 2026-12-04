import ipaddr from 'ipaddr.js';

/**
 * Destination rules for every outbound connection. Kept free of platform APIs so the same
 * rules can be unit-tested exhaustively and reused by any adapter.
 *
 * The approach is an allowlist: IPv6 must be inside 2000::/3 (global unicast) and IPv4 must
 * avoid every special-purpose block in the IANA registries that is not globally reachable,
 * plus a few cloud metadata endpoints that sit on otherwise public addresses.
 */

interface Block {
  cidr: string;
  reason: string;
}

const IPV4_BLOCKS: Block[] = [
  { cidr: '0.0.0.0/8', reason: '"this network" (RFC 791)' },
  { cidr: '10.0.0.0/8', reason: 'private network (RFC 1918)' },
  { cidr: '100.64.0.0/10', reason: 'carrier-grade NAT (RFC 6598)' },
  { cidr: '127.0.0.0/8', reason: 'loopback' },
  { cidr: '169.254.0.0/16', reason: 'link-local, includes cloud metadata services' },
  { cidr: '172.16.0.0/12', reason: 'private network (RFC 1918)' },
  { cidr: '192.0.0.0/24', reason: 'IETF protocol assignments (RFC 6890)' },
  { cidr: '192.0.2.0/24', reason: 'documentation (TEST-NET-1)' },
  { cidr: '192.88.99.0/24', reason: 'deprecated 6to4 relay anycast' },
  { cidr: '192.168.0.0/16', reason: 'private network (RFC 1918)' },
  { cidr: '198.18.0.0/15', reason: 'benchmarking (RFC 2544)' },
  { cidr: '198.51.100.0/24', reason: 'documentation (TEST-NET-2)' },
  { cidr: '203.0.113.0/24', reason: 'documentation (TEST-NET-3)' },
  { cidr: '224.0.0.0/4', reason: 'multicast' },
  { cidr: '240.0.0.0/4', reason: 'reserved, includes broadcast' },
  // Public addresses that only answer from inside a cloud network.
  { cidr: '168.63.129.16/32', reason: 'Azure platform endpoint' },
];

const IPV6_GLOBAL_UNICAST = ipaddr.parseCIDR('2000::/3');

const IPV6_BLOCKS: Block[] = [
  { cidr: '2001::/23', reason: 'IETF protocol assignments, includes Teredo (RFC 6890)' },
  { cidr: '2001:db8::/32', reason: 'documentation' },
  { cidr: '2002::/16', reason: '6to4, embeds an IPv4 address' },
  { cidr: '3fff::/20', reason: 'documentation (RFC 9637)' },
];

const parsedV4 = IPV4_BLOCKS.map((block) => ({
  ...block,
  range: ipaddr.IPv4.parseCIDR(block.cidr),
}));
const parsedV6 = IPV6_BLOCKS.map((block) => ({
  ...block,
  range: ipaddr.IPv6.parseCIDR(block.cidr),
}));

export type AddressVerdict =
  | { allowed: true; address: string; family: 4 | 6 }
  | { allowed: false; address: string; reason: string };

/** Extra ranges an operator allows on purpose (tests, private self-hosted monitoring). */
export interface AddressExceptions {
  cidrs: string[];
}

function parseStrict(address: string): ipaddr.IPv4 | ipaddr.IPv6 | null {
  // Zone identifiers (fe80::1%eth0) select an interface; never valid for a remote target.
  if (address.includes('%')) return null;
  // Four-part decimal only: no octal, hex or shortened forms that parsers disagree on.
  if (ipaddr.IPv4.isValidFourPartDecimal(address)) return ipaddr.IPv4.parse(address);
  if (ipaddr.IPv6.isValid(address)) return ipaddr.IPv6.parse(address);
  return null;
}

function matchesException(
  addr: ipaddr.IPv4 | ipaddr.IPv6,
  exceptions: AddressExceptions | undefined,
): boolean {
  if (exceptions === undefined) return false;
  return exceptions.cidrs.some((cidr) => {
    const range = ipaddr.parseCIDR(cidr);
    return range[0].kind() === addr.kind() && addr.match(range);
  });
}

/**
 * Decides whether a literal IP address may be connected to. IPv4-mapped IPv6 addresses
 * (::ffff:a.b.c.d) are judged as the IPv4 address they carry, and the verdict tells the
 * caller to connect to that IPv4 address.
 */
export function checkAddress(address: string, exceptions?: AddressExceptions): AddressVerdict {
  let addr = parseStrict(address.trim());
  if (addr === null) return { allowed: false, address, reason: 'not a valid IP address' };

  if (addr.kind() === 'ipv6' && (addr as ipaddr.IPv6).isIPv4MappedAddress()) {
    addr = (addr as ipaddr.IPv6).toIPv4Address();
  }
  const normalized = addr.toString();

  if (matchesException(addr, exceptions)) {
    return { allowed: true, address: normalized, family: addr.kind() === 'ipv4' ? 4 : 6 };
  }

  if (addr.kind() === 'ipv4') {
    const v4 = addr as ipaddr.IPv4;
    const hit = parsedV4.find((block) => v4.match(block.range));
    if (hit !== undefined) return { allowed: false, address: normalized, reason: hit.reason };
    return { allowed: true, address: normalized, family: 4 };
  }

  const v6 = addr as ipaddr.IPv6;
  if (!v6.match(IPV6_GLOBAL_UNICAST)) {
    return { allowed: false, address: normalized, reason: 'not a global unicast IPv6 address' };
  }
  const hit = parsedV6.find((block) => v6.match(block.range));
  if (hit !== undefined) return { allowed: false, address: normalized, reason: hit.reason };
  return { allowed: true, address: normalized, family: 6 };
}

/** True when the string is an IP literal (either family), as opposed to a hostname. */
export function isIpLiteral(value: string): boolean {
  const bare = value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value;
  return ipaddr.IPv4.isValidFourPartDecimal(bare) || ipaddr.IPv6.isValid(bare);
}

export interface UrlPolicy {
  allowedPorts: readonly number[];
}

export const DEFAULT_URL_POLICY: UrlPolicy = { allowedPorts: [80, 443] };

export type UrlVerdict =
  | { allowed: true; url: URL; hostname: string; port: number; isIp: boolean }
  | { allowed: false; reason: string };

const HOSTNAME_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/**
 * Validates a URL before any resolution: scheme, credentials, port and hostname syntax.
 * Returns the parsed URL so the caller connects to exactly what was checked.
 */
export function checkUrl(raw: string, policy: UrlPolicy = DEFAULT_URL_POLICY): UrlVerdict {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { allowed: false, reason: 'invalid URL' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { allowed: false, reason: `scheme ${url.protocol} is not allowed` };
  }
  if (url.username !== '' || url.password !== '') {
    return { allowed: false, reason: 'URLs with credentials are not allowed' };
  }
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port);
  if (!policy.allowedPorts.includes(port)) {
    return { allowed: false, reason: `port ${port} is not allowed` };
  }

  // WHATWG URL parsing has already normalised odd IPv4 spellings (0x7f.1, 2130706433)
  // into dotted quads, so what we check here is what a connection would use.
  let hostname = url.hostname.toLowerCase();
  if (hostname.startsWith('[') && hostname.endsWith(']')) hostname = hostname.slice(1, -1);
  if (hostname.endsWith('.')) hostname = hostname.slice(0, -1);

  if (isIpLiteral(hostname)) return { allowed: true, url, hostname, port, isIp: true };

  if (hostname.length === 0 || hostname.length > 253)
    return { allowed: false, reason: 'invalid hostname' };
  const labels = hostname.split('.');
  if (labels.length < 2)
    return { allowed: false, reason: 'single-label hostnames are not allowed' };
  if (!labels.every((label) => HOSTNAME_LABEL.test(label))) {
    return { allowed: false, reason: 'invalid hostname' };
  }
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    return { allowed: false, reason: 'localhost is not allowed' };
  }
  return { allowed: true, url, hostname, port, isIp: false };
}
