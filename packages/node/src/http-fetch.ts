import http, { type IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type tls from 'node:tls';
import type { HttpRequest, HttpResponse, HttpTimings } from '@site-doctor/core';
import { ACCEPT_ENCODING, contentCoding, readBody } from './body.js';
import type { Deadline } from './deadline.js';
import { abortReason, toNetError } from './errors.js';
import type { ValidatedUrl } from './policy.js';
import { resolveDestination, type ResolverDeps } from './resolve.js';
import { connectToDestination, startTls } from './socket.js';

export interface HttpDeps extends ResolverDeps {
  userAgent: string;
  maxHeaderBytes: number;
  maxTransferBytes: number;
  connectTimeoutMs: number;
  /** Set when extra trust anchors are configured; otherwise Node's default CA list is used. */
  secureContext: tls.SecureContext | undefined;
}

/** Redirect bodies are only ever shown as evidence; a few KiB is plenty. */
const MAX_REDIRECT_BODY_BYTES = 16 * 1024;

function hostHeader(target: ValidatedUrl): string {
  const host = target.hostname.includes(':') ? `[${target.hostname}]` : target.hostname;
  const defaultPort = target.url.protocol === 'https:' ? 443 : 80;
  return target.port === defaultPort ? host : `${host}:${target.port}`;
}

function sendRequest(
  stream: Duplex,
  options: http.RequestOptions,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    let settled = false;
    // The connection is already open, checked and (for https) verified. Handing it over
    // through createConnection means no agent: no pooling, no reuse, no proxy settings.
    const request = http.request({ ...options, createConnection: () => stream });
    const onAbort = (): void => {
      request.destroy(abortReason(signal));
    };
    request.on('response', (response) => {
      settled = true;
      signal.removeEventListener('abort', onAbort);
      resolve(response);
    });
    request.on('error', (error) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      reject(toNetError(error, 'http'));
    });
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    request.end();
  });
}

function headerPairs(raw: readonly string[]): [string, string][] {
  const pairs: [string, string][] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    pairs.push([(raw[i] ?? '').toLowerCase(), raw[i + 1] ?? '']);
  }
  return pairs;
}

function declaredLength(response: IncomingMessage): number | undefined {
  const value = response.headers['content-length'];
  return value !== undefined && /^\d+$/.test(value) ? Number(value) : undefined;
}

/**
 * One HTTP exchange with a validated URL: resolve, check every address, connect to a pinned
 * address, verify TLS, send a bodiless GET or HEAD and read the response within limits.
 */
export async function fetchPinned(
  target: ValidatedUrl,
  request: HttpRequest,
  deps: HttpDeps,
  deadline: Deadline,
): Promise<HttpResponse> {
  const { signal } = deadline;
  const destination = await resolveDestination(target, deps, request.timeoutMs, signal);
  const connection = await connectToDestination(
    destination,
    target.port,
    deps.connectTimeoutMs,
    signal,
  );
  let stream: Duplex = connection.socket;
  try {
    let tlsMs: number | undefined;
    if (target.url.protocol === 'https:') {
      const session = await startTls(
        connection,
        {
          host: target.hostname,
          // SNI carries the hostname; RFC 6066 does not allow IP literals there.
          ...(target.isIp ? {} : { servername: target.hostname }),
          ALPNProtocols: ['http/1.1'],
          rejectUnauthorized: true,
          ...(deps.secureContext === undefined ? {} : { secureContext: deps.secureContext }),
        },
        signal,
      );
      stream = session.socket;
      tlsMs = session.tlsMs;
    }

    const response = await sendRequest(
      stream,
      {
        method: request.method,
        path: `${target.url.pathname}${target.url.search}`,
        setHost: false,
        maxHeaderSize: deps.maxHeaderBytes,
        headers: {
          Host: hostHeader(target),
          'User-Agent': deps.userAgent,
          Accept: request.accept ?? '*/*',
          'Accept-Encoding': ACCEPT_ENCODING,
          Connection: 'close',
        },
      },
      signal,
    );
    const ttfbMs = deadline.elapsed();
    const status = response.statusCode ?? 0;
    const maxDecodedBytes =
      status >= 300 && status < 400
        ? Math.min(request.maxBodyBytes, MAX_REDIRECT_BODY_BYTES)
        : request.maxBodyBytes;
    const body = await readBody(
      response,
      contentCoding(response.headers['content-encoding']),
      { maxDecodedBytes: Math.max(0, maxDecodedBytes), maxWireBytes: deps.maxTransferBytes },
      signal,
    );

    const timings: HttpTimings = {
      connectMs: connection.connectMs,
      ttfbMs,
      totalMs: deadline.elapsed(),
    };
    if (destination.dnsMs !== undefined) timings.dnsMs = destination.dnsMs;
    if (tlsMs !== undefined) timings.tlsMs = tlsMs;
    const length = declaredLength(response);
    return {
      url: target.url.toString(),
      status,
      statusText: response.statusMessage ?? '',
      httpVersion: response.httpVersion,
      headers: headerPairs(response.rawHeaders),
      body: body.body,
      bodyTruncated: body.truncated,
      transferBytes: body.transferBytes,
      ...(length === undefined ? {} : { declaredLength: length }),
      remoteAddress: connection.address.ip,
      addressSource: destination.source,
      timings,
    };
  } finally {
    stream.destroy();
    connection.socket.destroy();
  }
}
