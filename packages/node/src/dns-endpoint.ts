import { isIP } from 'node:net';
import { normalizeAddress } from './policy.js';

export interface DnsEndpoint {
  address: string;
  port: number;
  family: 4 | 6;
  /** How the endpoint is reported: the address alone on port 53, otherwise with the port. */
  label: string;
}

export const DNS_PORT = 53;

function endpoint(address: string, port: number): DnsEndpoint {
  if (isIP(address) === 0) throw new TypeError(`"${address}" is not an IP address.`);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TypeError(`"${port}" is not a valid port.`);
  }
  // Canonical form, so replies can be matched against the source address the OS reports.
  const canonical = normalizeAddress(address);
  const family = isIP(canonical) === 6 ? 6 : 4;
  const host = family === 6 ? `[${canonical}]` : canonical;
  return {
    address: canonical,
    port,
    family,
    label: port === DNS_PORT ? canonical : `${host}:${port}`,
  };
}

/**
 * Parses `1.2.3.4`, `1.2.3.4:5353`, `2001:db8::1` or `[2001:db8::1]:5353`, the formats
 * `dns.getServers()` returns. Throws TypeError for anything else: resolvers are configuration.
 */
export function parseDnsEndpoint(value: string): DnsEndpoint {
  const text = value.trim();
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(text);
  if (bracketed !== null) {
    return endpoint(
      bracketed[1] ?? '',
      bracketed[2] === undefined ? DNS_PORT : Number(bracketed[2]),
    );
  }
  const withPort = /^([\d.]+):(\d+)$/.exec(text);
  if (withPort !== null) return endpoint(withPort[1] ?? '', Number(withPort[2]));
  return endpoint(text, DNS_PORT);
}
