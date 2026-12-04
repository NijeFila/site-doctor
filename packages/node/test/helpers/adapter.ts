import { NetError } from '@site-doctor/core';
import { expect } from 'vitest';
import { createNodeAdapter, type NodeAdapter, type NodeAdapterOptions } from '../../src/index.js';
import type { FakeDns } from './fake-dns.js';
import { certs } from './servers.js';

/**
 * An adapter wired to the fake DNS server. Only 127.0.0.1 is excepted from the address
 * policy, so 127.0.0.2, ::1 and every other non-public address stay blocked.
 */
export function testAdapter(
  dns: FakeDns,
  ports: number[],
  options: NodeAdapterOptions = {},
): NodeAdapter {
  return createNodeAdapter({
    resolvers: [dns.resolver],
    urlPolicy: { allowedPorts: [80, 443, ...ports] },
    addressExceptions: { cidrs: ['127.0.0.1/32'] },
    tls: { ca: certs.root },
    ...options,
  });
}

/** Awaits a rejection and returns it as a NetError, failing the test for anything else. */
export async function netError(promise: Promise<unknown>): Promise<NetError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(NetError);
    return error as NetError;
  }
  throw new Error('Expected the promise to reject');
}
