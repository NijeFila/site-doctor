import tls from 'node:tls';
import { NetError, type TlsHandshake } from '@site-doctor/core';
import { certificateChain } from './certificate.js';
import type { Deadline } from './deadline.js';
import type { ValidatedUrl } from './policy.js';
import { resolveDestination, type ResolverDeps } from './resolve.js';
import { connectToDestination, startTls } from './socket.js';

export interface TlsProbeDeps extends ResolverDeps {
  connectTimeoutMs: number;
  secureContext: tls.SecureContext | undefined;
}

function verificationCode(error: unknown): string | undefined {
  if (typeof error === 'string') return error;
  if (error instanceof Error)
    return 'code' in error && typeof error.code === 'string' ? error.code : error.message;
  return undefined;
}

/**
 * Handshake with a validated host and report what the server presented. Resolution,
 * address checks and pinning are the same as for HTTP requests.
 */
export async function probeTls(
  target: ValidatedUrl,
  timeoutMs: number,
  deps: TlsProbeDeps,
  deadline: Deadline,
): Promise<TlsHandshake> {
  const { signal } = deadline;
  const destination = await resolveDestination(target, deps, timeoutMs, signal);
  const connection = await connectToDestination(
    destination,
    target.port,
    deps.connectTimeoutMs,
    signal,
  );
  try {
    // Verification is not enforced on this socket because its purpose is to inspect a
    // certificate that may be broken. No application data is ever sent on it, and the
    // verification results are reported (chainTrusted, verificationError, hostnameMatches),
    // not hidden. Hostname matching is checked separately so chainTrusted means the chain only.
    const session = await startTls(
      connection,
      {
        host: target.hostname,
        ...(target.isIp ? {} : { servername: target.hostname }),
        ALPNProtocols: ['h2', 'http/1.1'],
        rejectUnauthorized: false,
        checkServerIdentity: () => undefined,
        ...(deps.secureContext === undefined ? {} : { secureContext: deps.secureContext }),
      },
      signal,
    );
    const socket = session.socket;
    try {
      const peer = socket.getPeerCertificate(true);
      if (Object.keys(peer).length === 0) {
        throw new NetError(
          'tls_error',
          'The server did not present a certificate.',
          'NO_CERTIFICATE',
        );
      }
      const handshake: TlsHandshake = {
        hostname: target.hostname,
        remoteAddress: connection.address.ip,
        addressSource: destination.source,
        protocol: socket.getProtocol(),
        cipher: socket.getCipher().name,
        alpn: typeof socket.alpnProtocol === 'string' ? socket.alpnProtocol : null,
        chainTrusted: socket.authorized,
        hostnameMatches: tls.checkServerIdentity(target.hostname, peer) === undefined,
        chain: certificateChain(peer),
        durationMs: deadline.elapsed(),
      };
      // Typed as Error, but Node sets the OpenSSL code string here.
      const verificationError = socket.authorized
        ? undefined
        : verificationCode(socket.authorizationError);
      if (verificationError !== undefined) handshake.verificationError = verificationError;
      return handshake;
    } finally {
      socket.destroy();
    }
  } finally {
    connection.socket.destroy();
  }
}
