import { NetError } from '@site-doctor/core';
import { CircuitBreaker, ConcurrencyLimiter, HostRateLimiter } from './capacity.js';
import { Deadline } from './deadline.js';
import { isConnectFailure, toNetError } from './errors.js';
import type { AdapterConfig } from './options.js';

export interface GateRequest {
  /** Target hostname (or IP literal), the key for rate limits and the circuit breaker. */
  host: string;
  timeoutMs: number;
  signal: AbortSignal | undefined;
  timeoutMessage: string;
}

function queueTimeout(): NetError {
  return new NetError(
    'capacity',
    'The adapter was too busy to complete this request in time.',
    'queue-timeout',
  );
}

/**
 * Admission control for HTTP requests and TLS handshakes: circuit breaker, per-host rate,
 * then a global concurrency slot. One deadline of `timeoutMs` covers everything from the
 * call: waiting for a slot, resolution, connect, handshake, headers and body.
 */
export class RequestGate {
  private readonly limiter: ConcurrencyLimiter;
  private readonly rate: HostRateLimiter;
  private readonly breaker: CircuitBreaker;

  constructor(config: AdapterConfig) {
    this.limiter = new ConcurrencyLimiter(config.limits.maxConcurrent, config.limits.maxQueue);
    this.rate = new HostRateLimiter(config.limits.perHostPerMinute, config.now);
    this.breaker = new CircuitBreaker(config.circuitBreaker, config.now);
  }

  async run<T>(request: GateRequest, work: (deadline: Deadline) => Promise<T>): Promise<T> {
    if (request.signal?.aborted === true) {
      throw new NetError('aborted', 'The request was cancelled.');
    }
    this.breaker.check(request.host);
    if (!this.rate.take(request.host)) {
      throw new NetError(
        'capacity',
        `Too many requests to ${request.host} in the last minute.`,
        'host-rate',
      );
    }
    // A request that spent most of its budget waiting for a slot did not time out because
    // of the target; reporting `timeout` would blame the site for our own load.
    const deadline = new Deadline(request.timeoutMs, request.signal, (workedMs) =>
      workedMs < request.timeoutMs / 2
        ? queueTimeout()
        : new NetError('timeout', request.timeoutMessage),
    );
    let release: () => void;
    try {
      release = await this.limiter.acquire(deadline.signal);
    } catch (error) {
      deadline.dispose();
      this.rate.refund(request.host);
      throw toNetError(error);
    }
    deadline.start();
    try {
      const result = await work(deadline);
      this.breaker.recordSuccess(request.host);
      return result;
    } catch (error) {
      const failure = toNetError(error);
      if (isConnectFailure(failure.code)) this.breaker.recordFailure(request.host);
      else if (reachedHost(failure.code)) this.breaker.recordSuccess(request.host);
      throw failure;
    } finally {
      deadline.dispose();
      release();
    }
  }

  close(): void {
    this.limiter.close();
  }
}

/** Failures that prove a connection was made, which is all the circuit breaker cares about. */
function reachedHost(code: NetError['code']): boolean {
  return code === 'tls_error' || code === 'protocol_error' || code === 'too_large';
}
