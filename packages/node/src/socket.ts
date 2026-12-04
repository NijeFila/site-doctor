import net from 'node:net';
import tls from 'node:tls';
import { NetError } from '@site-doctor/core';
import { abortReason, isConnectFailure, toNetError } from './errors.js';
import { normalizeAddress, type PinnedAddress } from './policy.js';
import { connectCandidates, type Destination } from './resolve.js';

export interface Connection {
  socket: net.Socket;
  address: PinnedAddress;
  connectMs: number;
}

// Sockets are only ever opened to IP literals. If a hostname reached the connect call
// anyway, fail instead of letting the system resolver pick an unchecked address.
const refuseLookup: net.LookupFunction = (hostname, _options, callback) => {
  callback(
    new NetError('blocked', `Refusing to resolve ${hostname} outside the address policy.`),
    '',
  );
};

function connectTcp(
  address: PinnedAddress,
  port: number,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<Connection> {
  const started = performance.now();
  const socket = net.connect({
    host: address.ip,
    port,
    family: address.family,
    lookup: refuseLookup,
    noDelay: true,
  });
  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (error: NetError | undefined): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (error === undefined) {
        resolve({ socket, address, connectMs: performance.now() - started });
      } else {
        socket.destroy();
        reject(error);
      }
    };
    const onAbort = (): void => settle(abortReason(signal));
    const timer = setTimeout(() => {
      settle(
        new NetError(
          'connect_timeout',
          `Connecting to ${address.ip} port ${port} took longer than ${timeoutMs} ms.`,
          'ETIMEDOUT',
        ),
      );
    }, timeoutMs);

    // Errors after the connect phase land here too and are ignored (settled): they surface
    // through the TLS or HTTP layer on top of this socket.
    socket.on('error', (error) => settle(toNetError(error, 'connect')));
    socket.once('connect', () => {
      // Defence in depth: the socket must be talking to the address that passed the policy.
      const peer = socket.remoteAddress;
      if (peer === undefined || normalizeAddress(peer) !== address.ip) {
        settle(
          new NetError(
            'blocked',
            `Connected to ${peer ?? 'an unknown address'} instead of ${address.ip}.`,
            'address-mismatch',
          ),
        );
        return;
      }
      settle(undefined);
    });
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Connects to the first reachable candidate address. Only connect-level failures move on to
 * the next address; anything else (policy, timeout of the whole request) ends the attempt.
 */
export async function connectToDestination(
  destination: Destination,
  port: number,
  connectTimeoutMs: number,
  signal: AbortSignal,
): Promise<Connection> {
  const candidates = connectCandidates(destination.addresses);
  let lastError: NetError | undefined;
  for (const address of candidates) {
    try {
      return await connectTcp(address, port, connectTimeoutMs, signal);
    } catch (error) {
      const failure = toNetError(error, 'connect');
      if (!isConnectFailure(failure.code) || signal.aborted) throw failure;
      // `unreachable` usually describes our network (no IPv6 route), while a refusal or a
      // reset describes the target; keep the error that says something about the target.
      if (lastError === undefined || lastError.code === 'unreachable') lastError = failure;
    }
  }
  throw (
    lastError ??
    new NetError('unreachable', `No address to connect to for ${destination.hostname}.`)
  );
}

export interface TlsSession {
  socket: tls.TLSSocket;
  tlsMs: number;
}

/** Runs a TLS handshake over an already connected (and checked) TCP socket. */
export function startTls(
  connection: Connection,
  options: Omit<tls.ConnectionOptions, 'socket'>,
  signal: AbortSignal,
): Promise<TlsSession> {
  const started = performance.now();
  const socket = tls.connect({ ...options, socket: connection.socket });
  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (error: NetError | undefined): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      if (error === undefined) {
        resolve({ socket, tlsMs: performance.now() - started });
      } else {
        socket.destroy();
        reject(error);
      }
    };
    const onAbort = (): void => settle(abortReason(signal));
    socket.on('error', (error) => settle(toNetError(error, 'tls')));
    socket.once('secureConnect', () => settle(undefined));
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
}
