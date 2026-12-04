import dgram from 'node:dgram';
import net from 'node:net';
import dnsPacket, { type DecodedPacket } from 'dns-packet';
import { NetError, type RecordType } from '@site-doctor/core';
import type { DnsEndpoint } from './dns-endpoint.js';
import { normalizeName } from './dns-records.js';
import { abortReason, errorCode } from './errors.js';

export interface Question {
  id: number;
  name: string;
  type: RecordType;
}

/** A DNS message over TCP has a 16-bit length prefix, so it can never exceed this. */
const MAX_TCP_MESSAGE = 65_535;

type Match = DecodedPacket | 'mismatch' | 'malformed';

/**
 * Accepts a packet only if it answers our question: same ID, QR set, and the same single
 * question (name, type, class IN). Anything else could be a stray or forged packet.
 */
function matchResponse(message: Buffer, question: Question): Match {
  if (message.length < 12) return 'mismatch';
  if (message.readUInt16BE(0) !== question.id || (message[2] ?? 0) < 0x80) return 'mismatch';
  let packet: DecodedPacket;
  try {
    packet = dnsPacket.decode(message);
  } catch {
    return 'malformed';
  }
  const asked = packet.questions ?? [];
  const [echoed] = asked;
  if (
    asked.length !== 1 ||
    echoed === undefined ||
    normalizeName(echoed.name) !== normalizeName(question.name) ||
    echoed.type !== question.type ||
    (echoed.class ?? 'IN') !== 'IN'
  ) {
    return 'mismatch';
  }
  return packet;
}

function malformed(endpoint: DnsEndpoint): NetError {
  return new NetError('dns_error', `${endpoint.label} sent a malformed DNS response.`, 'malformed');
}

interface Exchange {
  resolve: (packet: DecodedPacket) => void;
  reject: (error: NetError) => void;
}

/** Shared settle-once plumbing: timer, abort signal and cleanup for one exchange. */
function exchange(
  timeoutMs: number,
  signal: AbortSignal | undefined,
  onTimeout: () => NetError,
  cleanup: () => void,
  start: (settle: Exchange) => void,
): Promise<DecodedPacket> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (): boolean => {
      if (settled) return false;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      cleanup();
      return true;
    };
    const settle: Exchange = {
      resolve: (packet) => {
        if (done()) resolve(packet);
      },
      reject: (error) => {
        if (done()) reject(error);
      },
    };
    const onAbort = (): void =>
      settle.reject(signal === undefined ? onTimeout() : abortReason(signal));
    const timer = setTimeout(() => settle.reject(onTimeout()), timeoutMs);
    if (signal?.aborted === true) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    start(settle);
  });
}

export function exchangeUdp(
  endpoint: DnsEndpoint,
  query: Buffer,
  question: Question,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<DecodedPacket> {
  // A fresh socket per attempt gets a fresh random source port from the OS.
  const socket = dgram.createSocket(endpoint.family === 6 ? 'udp6' : 'udp4');
  let sawMalformed = false;
  return exchange(
    timeoutMs,
    signal,
    () =>
      sawMalformed
        ? malformed(endpoint)
        : new NetError('dns_timeout', `No answer from ${endpoint.label} within ${timeoutMs} ms.`),
    () => socket.close(),
    (settle) => {
      socket.on('message', (message, remote) => {
        if (remote.address !== endpoint.address || remote.port !== endpoint.port) return;
        const match = matchResponse(message, question);
        if (match === 'malformed') sawMalformed = true;
        if (typeof match !== 'string') settle.resolve(match);
      });
      socket.on('error', (error) => {
        settle.reject(
          new NetError(
            'dns_error',
            `Querying ${endpoint.label} failed: ${error.message}`,
            errorCode(error),
          ),
        );
      });
      socket.send(query, endpoint.port, endpoint.address, (error) => {
        if (error !== null) {
          settle.reject(
            new NetError(
              'dns_error',
              `Querying ${endpoint.label} failed: ${error.message}`,
              errorCode(error),
            ),
          );
        }
      });
    },
  );
}

export function exchangeTcp(
  endpoint: DnsEndpoint,
  query: Buffer,
  question: Question,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<DecodedPacket> {
  const socket = net.connect({
    host: endpoint.address,
    port: endpoint.port,
    family: endpoint.family,
  });
  return exchange(
    timeoutMs,
    signal,
    () =>
      new NetError(
        'dns_timeout',
        `No answer from ${endpoint.label} over TCP within ${timeoutMs} ms.`,
      ),
    () => socket.destroy(),
    (settle) => {
      const chunks: Buffer[] = [];
      let received = 0;
      socket.on('data', (chunk: Buffer) => {
        received += chunk.length;
        if (received > 2 + MAX_TCP_MESSAGE) {
          settle.reject(malformed(endpoint));
          return;
        }
        chunks.push(chunk);
        const buffer = Buffer.concat(chunks, received);
        if (buffer.length < 2) return;
        const length = buffer.readUInt16BE(0);
        if (buffer.length < 2 + length) return;
        const match = matchResponse(buffer.subarray(2, 2 + length), question);
        // Over TCP nobody else can inject packets: a mismatch is a broken server, not noise.
        if (typeof match === 'string') settle.reject(malformed(endpoint));
        else settle.resolve(match);
      });
      socket.on('error', (error) => {
        settle.reject(
          new NetError(
            'dns_error',
            `TCP query to ${endpoint.label} failed: ${error.message}`,
            errorCode(error),
          ),
        );
      });
      socket.on('close', () => {
        settle.reject(
          new NetError(
            'dns_error',
            `${endpoint.label} closed the TCP connection without an answer.`,
            'closed',
          ),
        );
      });
      const prefix = Buffer.alloc(2);
      prefix.writeUInt16BE(query.length);
      socket.write(Buffer.concat([prefix, query]));
    },
  );
}
