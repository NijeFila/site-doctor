import { NetError, type NetErrorCode } from '@site-doctor/core';

/** Where a failure happened. The same platform error means different things in each phase. */
export type FailurePhase = 'connect' | 'tls' | 'http';

const SOCKET_CODES: Record<string, NetErrorCode> = {
  ECONNREFUSED: 'connect_refused',
  ETIMEDOUT: 'connect_timeout',
  ECONNRESET: 'connect_reset',
  ECONNABORTED: 'connect_reset',
  EPIPE: 'connect_reset',
  ENETUNREACH: 'unreachable',
  EHOSTUNREACH: 'unreachable',
  ENETDOWN: 'unreachable',
  EHOSTDOWN: 'unreachable',
  EADDRNOTAVAIL: 'unreachable',
};

/** OpenSSL X.509 verification results as Node reports them. */
const CERTIFICATE_CODES = new Set([
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_DECRYPT_CERT_SIGNATURE',
  'UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY',
  'CERT_SIGNATURE_FAILURE',
  'CERT_NOT_YET_VALID',
  'CERT_HAS_EXPIRED',
  'ERROR_IN_CERT_NOT_BEFORE_FIELD',
  'ERROR_IN_CERT_NOT_AFTER_FIELD',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'CERT_CHAIN_TOO_LONG',
  'CERT_REVOKED',
  'INVALID_CA',
  'PATH_LENGTH_EXCEEDED',
  'INVALID_PURPOSE',
  'CERT_UNTRUSTED',
  'CERT_REJECTED',
  'HOSTNAME_MISMATCH',
]);

export function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

function errorMessage(error: unknown): string {
  // Node appends advice about --use-system-ca to certificate errors; it does not apply here.
  const text = error instanceof Error ? error.message : String(error);
  return text.split('; if the root CA')[0] ?? text;
}

export function isTlsErrorCode(code: string | undefined): boolean {
  if (code === undefined) return false;
  return CERTIFICATE_CODES.has(code) || code.startsWith('ERR_TLS_') || code.startsWith('ERR_SSL_');
}

/**
 * Maps a Node.js error to a NetError. NetErrors pass through unchanged, so errors raised by
 * our own timers and policy checks keep their meaning however deep they were thrown.
 */
export function toNetError(error: unknown, phase: FailurePhase = 'http'): NetError {
  if (error instanceof NetError) return error;
  if (error instanceof Error && error.name === 'AbortError') {
    return new NetError('aborted', 'The request was cancelled.');
  }
  const code = errorCode(error);
  const message = errorMessage(error);

  if (code === 'HPE_HEADER_OVERFLOW') {
    return new NetError('too_large', 'The response headers are larger than allowed.', code);
  }
  if (code?.startsWith('HPE_') === true) {
    return new NetError(
      'protocol_error',
      `The server sent an invalid HTTP response: ${message}`,
      code,
    );
  }
  // During the handshake every failure is a TLS failure: a reset at this point usually means
  // the server rejected our ClientHello (unknown SNI, no shared protocol version).
  if (phase === 'tls' || isTlsErrorCode(code)) {
    return new NetError(
      'tls_error',
      `TLS handshake failed: ${message}`,
      code ?? 'TLS_HANDSHAKE_FAILED',
    );
  }
  const mapped = code === undefined ? undefined : SOCKET_CODES[code];
  if (mapped !== undefined) return new NetError(mapped, message, code);
  if (phase === 'connect') return new NetError('unreachable', message, code);
  return new NetError('protocol_error', message, code);
}

/** The reason an aborted signal carries, as a NetError. */
export function abortReason(signal: AbortSignal): NetError {
  const reason: unknown = signal.reason;
  if (reason instanceof NetError) return reason;
  return new NetError('aborted', 'The request was cancelled.');
}

/** Codes that mean we could not reach the host at all (as opposed to a reply we did not like). */
export function isConnectFailure(code: NetErrorCode): boolean {
  return (
    code === 'connect_refused' ||
    code === 'connect_timeout' ||
    code === 'connect_reset' ||
    code === 'unreachable'
  );
}
