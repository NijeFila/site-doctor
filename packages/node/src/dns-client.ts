import { randomInt } from 'node:crypto';
import dnsPacket, { type DecodedPacket } from 'dns-packet';
import {
  NetError,
  PRIVATE_ADDRESS_DETAIL,
  checkAddress,
  type AddressExceptions,
  type DnsQuery,
  type DnsResponse,
} from '@site-doctor/core';
import { DNS_PORT, parseDnsEndpoint, type DnsEndpoint } from './dns-endpoint.js';
import { mapRecords, rcodeOf } from './dns-records.js';
import { exchangeTcp, exchangeUdp, type Question } from './dns-transport.js';
import { toNetError } from './errors.js';
import { normalizeAddress } from './policy.js';

export interface DnsClientOptions {
  /**
   * Recursive resolvers, tried in order. Each entry is an IP address with an optional port:
   * `9.9.9.9`, `127.0.0.1:5353`, `[2001:db8::1]:5353`. Ports other than 53 exist for tests
   * and local setups.
   */
  resolvers: string[];
  /** Exceptions to the address policy for `query.server`. */
  addressExceptions?: AddressExceptions;
}

export interface DnsClient {
  /**
   * Sends one query. NXDOMAIN, SERVFAIL and REFUSED are answers and resolve normally; only
   * transport failures reject (`dns_timeout`, `dns_error`).
   */
  query(query: DnsQuery): Promise<DnsResponse>;
}

/** The largest UDP payload we advertise: the DNS Flag Day 2020 recommendation. */
const EDNS_UDP_SIZE = 1232;
const UDP_ATTEMPTS_PER_SERVER = 2;
const MIN_ATTEMPT_MS = 200;

function normalizeQueryName(name: string): string {
  const bare = name.endsWith('.') ? name.slice(0, -1) : name;
  const labels = bare.split('.');
  const valid =
    bare.length > 0 &&
    bare.length <= 253 &&
    labels.every((label) => label.length > 0 && label.length <= 63 && /^[\x21-\x7e]+$/.test(label));
  if (!valid) throw new NetError('dns_error', `"${name}" is not a valid DNS name.`, 'invalid-name');
  return bare.toLowerCase();
}

function encodeQuery(question: Question, query: DnsQuery): Buffer {
  const flags =
    (query.recursionDesired === false ? 0 : dnsPacket.RECURSION_DESIRED) |
    (query.checkingDisabled === true ? dnsPacket.CHECKING_DISABLED : 0);
  const dnssecOk = query.dnssecOk === true;
  return dnsPacket.encode({
    type: 'query',
    id: question.id,
    flags,
    questions: [{ type: question.type, name: question.name, class: 'IN' }],
    additionals: [
      {
        type: 'OPT',
        name: '.',
        udpPayloadSize: EDNS_UDP_SIZE,
        extendedRcode: 0,
        ednsVersion: 0,
        flags: dnssecOk ? dnsPacket.DNSSEC_OK : 0,
        flag_do: dnssecOk,
        options: [],
      },
    ],
  });
}

function toResponse(
  packet: DecodedPacket,
  endpoint: DnsEndpoint,
  transport: 'udp' | 'tcp',
  durationMs: number,
): DnsResponse {
  return {
    rcode: rcodeOf(packet),
    flags: {
      authoritative: packet.flag_aa,
      authenticData: packet.flag_ad,
      truncated: packet.flag_tc,
      recursionAvailable: packet.flag_ra,
    },
    answers: mapRecords(packet.answers),
    authority: mapRecords(packet.authorities),
    additional: mapRecords(packet.additionals),
    server: endpoint.label,
    transport,
    durationMs,
  };
}

export function createDnsClient(options: DnsClientOptions): DnsClient {
  const resolvers = options.resolvers.map(parseDnsEndpoint);
  if (resolvers.length === 0) throw new TypeError('At least one resolver is required.');

  /**
   * A specific server: one of our resolvers is used as configured (port included); any
   * other address must pass the address policy and is always queried on port 53.
   */
  function serverEndpoint(server: string): DnsEndpoint {
    const wanted = normalizeAddress(server.trim());
    const configured = resolvers.find((resolver) => resolver.address === wanted);
    if (configured !== undefined) return configured;
    const verdict = checkAddress(server, options.addressExceptions);
    if (!verdict.allowed) {
      throw new NetError(
        'blocked',
        `The DNS server ${verdict.address} is not allowed: ${verdict.reason}.`,
        PRIVATE_ADDRESS_DETAIL,
      );
    }
    return parseDnsEndpoint(
      verdict.family === 6 ? `[${verdict.address}]:${DNS_PORT}` : verdict.address,
    );
  }

  async function ask(
    endpoint: DnsEndpoint,
    question: Question,
    query: DnsQuery,
    timeoutMs: number,
    remainingMs: () => number,
  ): Promise<{ packet: DecodedPacket; transport: 'udp' | 'tcp' }> {
    const udp = await exchangeUdp(
      endpoint,
      encodeQuery(question, query),
      question,
      timeoutMs,
      query.signal,
    );
    if (!udp.flag_tc) return { packet: udp, transport: 'udp' };
    // Truncated: ask again over TCP, with a fresh ID, for the full answer. TCP gets what is
    // left of the query's budget, never more.
    const retry = { ...question, id: randomInt(0, 65_536) };
    const left = remainingMs();
    if (left <= 0) {
      throw new NetError('dns_timeout', `No complete answer from ${endpoint.label} in time.`);
    }
    const tcp = await exchangeTcp(endpoint, encodeQuery(retry, query), retry, left, query.signal);
    return { packet: tcp, transport: 'tcp' };
  }

  return {
    async query(query) {
      const name = normalizeQueryName(query.name);
      const endpoints = query.server === undefined ? resolvers : [serverEndpoint(query.server)];
      const started = performance.now();
      const remainingMs = (): number => query.timeoutMs - (performance.now() - started);
      const attempts = endpoints.length * UDP_ATTEMPTS_PER_SERVER;
      const attemptMs = Math.max(MIN_ATTEMPT_MS, Math.floor(query.timeoutMs / attempts));
      let lastError: NetError | undefined;

      for (const endpoint of endpoints) {
        for (let attempt = 0; attempt < UDP_ATTEMPTS_PER_SERVER; attempt += 1) {
          const remaining = remainingMs();
          if (remaining <= 0) break;
          const question: Question = { id: randomInt(0, 65_536), name, type: query.type };
          try {
            const { packet, transport } = await ask(
              endpoint,
              question,
              query,
              Math.min(attemptMs, remaining),
              remainingMs,
            );
            return toResponse(packet, endpoint, transport, performance.now() - started);
          } catch (error) {
            const failure = toNetError(error);
            if (failure.code === 'aborted' || failure.code === 'timeout') throw failure;
            lastError = failure;
          }
        }
      }
      throw (
        lastError ??
        new NetError('dns_timeout', `No DNS answer for ${name} within ${query.timeoutMs} ms.`)
      );
    },
  };
}
