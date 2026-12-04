import { NetError } from '@site-doctor/core';
import { abortReason } from './errors.js';
import type { CircuitBreakerOptions } from './options.js';

/** Per-host state is kept for at most this many hostnames; the least recently used go first. */
const MAX_TRACKED_HOSTS = 10_000;

interface Waiter {
  grant: (release: () => void) => void;
  fail: (error: NetError) => void;
}

/** Bounds requests in flight; the rest wait in a bounded FIFO queue. */
export class ConcurrencyLimiter {
  private active = 0;
  private readonly waiting: Waiter[] = [];
  private closed = false;

  constructor(
    private readonly maxActive: number,
    private readonly maxQueue: number,
  ) {}

  /**
   * Resolves with a release function once a slot is free. Waiting ends when `signal` aborts
   * (the request's deadline or its caller), rejecting with the signal's reason.
   */
  acquire(signal: AbortSignal): Promise<() => void> {
    if (signal.aborted) return Promise.reject(abortReason(signal));
    if (this.closed) return Promise.reject(new NetError('aborted', 'The adapter is closed.'));
    if (this.active < this.maxActive) {
      this.active += 1;
      return Promise.resolve(this.releaser());
    }
    if (this.waiting.length >= this.maxQueue) {
      return Promise.reject(
        new NetError('capacity', 'Too many requests are waiting; try again shortly.', 'queue-full'),
      );
    }
    return new Promise((resolve, reject) => {
      const leave = (): void => {
        signal.removeEventListener('abort', onAbort);
        const index = this.waiting.indexOf(waiter);
        if (index !== -1) this.waiting.splice(index, 1);
      };
      const waiter: Waiter = {
        grant: (release) => {
          leave();
          resolve(release);
        },
        fail: (error) => {
          leave();
          reject(error);
        },
      };
      const onAbort = (): void => waiter.fail(abortReason(signal));
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiting.push(waiter);
    });
  }

  /** Rejects everything still queued and refuses new work. */
  close(): void {
    this.closed = true;
    for (const waiter of [...this.waiting]) {
      waiter.fail(new NetError('aborted', 'The adapter is closed.'));
    }
  }

  private releaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiting[0];
      if (next === undefined) {
        this.active -= 1;
      } else {
        // The slot passes straight to the next waiter; `active` stays the same.
        next.grant(this.releaser());
      }
    };
  }
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

/** Token bucket per hostname: `perMinute` tokens, refilled continuously. */
export class HostRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly perMinute: number,
    private readonly now: () => number,
  ) {}

  /** Returns a token taken for a request that was then refused before it ran. */
  refund(host: string): void {
    const bucket = this.buckets.get(host);
    if (bucket !== undefined) bucket.tokens = Math.min(this.perMinute, bucket.tokens + 1);
  }

  take(host: string): boolean {
    const now = this.now();
    const bucket = this.refilled(host, now);
    this.buckets.delete(host);
    this.buckets.set(host, bucket);
    this.prune(now);
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }

  private refilled(host: string, now: number): Bucket {
    const bucket = this.buckets.get(host);
    if (bucket === undefined) return { tokens: this.perMinute, updatedAt: now };
    const earned = (Math.max(0, now - bucket.updatedAt) * this.perMinute) / 60_000;
    return { tokens: Math.min(this.perMinute, bucket.tokens + earned), updatedAt: now };
  }

  private prune(now: number): void {
    if (this.buckets.size <= MAX_TRACKED_HOSTS) return;
    for (const host of this.buckets.keys()) {
      if (this.buckets.size <= MAX_TRACKED_HOSTS) return;
      // Full buckets carry no state worth keeping.
      if (this.refilled(host, now).tokens >= this.perMinute) this.buckets.delete(host);
    }
    const oldest = this.buckets.keys().next();
    if (oldest.done !== true && this.buckets.size > MAX_TRACKED_HOSTS)
      this.buckets.delete(oldest.value);
  }
}

interface CircuitState {
  failures: number;
  openUntil: number;
}

/**
 * Fails fast for a hostname after repeated connect-level failures, so a dead host does not
 * tie up connection slots. After the cooldown one more attempt is let through: success
 * closes the circuit, another failure opens it again.
 */
export class CircuitBreaker {
  private readonly hosts = new Map<string, CircuitState>();

  constructor(
    private readonly options: CircuitBreakerOptions,
    private readonly now: () => number,
  ) {}

  check(host: string): void {
    const state = this.hosts.get(host);
    if (state === undefined) return;
    const now = this.now();
    if (now >= state.openUntil) {
      // Half-open: this request is the one probe; everyone else keeps failing fast until
      // it reports back (success closes the circuit, failure restarts the cooldown).
      if (state.failures >= this.options.failureThreshold) {
        state.openUntil = now + this.options.cooldownMs;
      }
      return;
    }
    const seconds = Math.ceil((state.openUntil - now) / 1000);
    throw new NetError(
      'capacity',
      `${host} failed to accept connections ${state.failures} times in a row; not trying again for ${seconds} s.`,
      'circuit-open',
    );
  }

  recordSuccess(host: string): void {
    this.hosts.delete(host);
  }

  recordFailure(host: string): void {
    const state = this.hosts.get(host) ?? { failures: 0, openUntil: 0 };
    state.failures += 1;
    if (state.failures >= this.options.failureThreshold) {
      state.openUntil = this.now() + this.options.cooldownMs;
    }
    this.hosts.delete(host);
    this.hosts.set(host, state);
    if (this.hosts.size > MAX_TRACKED_HOSTS) {
      const oldest = this.hosts.keys().next();
      if (oldest.done !== true) this.hosts.delete(oldest.value);
    }
  }
}
