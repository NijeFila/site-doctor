import { randomBytes } from 'node:crypto';

/** 128 random bits, URL-safe. Report and monitor IDs double as capabilities, so they must be unguessable. */
export function randomId(): string {
  return randomBytes(16).toString('base64url');
}

/**
 * Fixed-window counters kept in memory. Good enough for one process; a restart resets them,
 * which only ever makes the server more permissive for a moment.
 */
export class WindowCounter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Seconds until `key` may be used again, or 0 when a use would be allowed. Counts nothing. */
  wait(key: string): number {
    const now = this.now();
    const window = this.windows.get(key);
    if (window === undefined || now - window.start >= this.windowMs) return 0;
    if (window.count < this.limit) return 0;
    return Math.max(1, Math.ceil((window.start + this.windowMs - now) / 1000));
  }

  /** Counts one use of `key`. Returns 0 when allowed, otherwise seconds until the window resets. */
  take(key: string): number {
    const now = this.now();
    let window = this.windows.get(key);
    if (window === undefined || now - window.start >= this.windowMs) {
      window = { start: now, count: 0 };
      this.windows.set(key, window);
    }
    if (window.count >= this.limit)
      return Math.max(1, Math.ceil((window.start + this.windowMs - now) / 1000));
    window.count += 1;
    if (this.windows.size > 50_000) this.sweep(now);
    return 0;
  }

  /** Gives back a use that did not happen after all (the request never started). */
  refund(key: string): void {
    const window = this.windows.get(key);
    if (window !== undefined && window.count > 0) window.count -= 1;
  }

  private sweep(now: number): void {
    for (const [key, window] of this.windows)
      if (now - window.start >= this.windowMs) this.windows.delete(key);
  }
}

export class QueueFullError extends Error {
  constructor() {
    super('Too many scans are running; try again shortly.');
    this.name = 'QueueFullError';
  }
}

/** Limits how many scans run at once; a few more may wait, the rest are refused. */
export class Semaphore {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly max: number,
    private readonly maxQueued: number,
    /** How long a request may wait for a slot before it is refused. */
    private readonly maxWaitMs = 30_000,
  ) {}

  async acquire(signal: AbortSignal): Promise<() => void> {
    if (this.running < this.max) {
      this.running += 1;
      return this.releaser();
    }
    if (this.waiting.length >= this.maxQueued) throw new QueueFullError();
    await new Promise<void>((resolve, reject) => {
      const leave = (error: Error) => {
        const index = this.waiting.indexOf(entry);
        if (index !== -1) this.waiting.splice(index, 1);
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        reject(error);
      };
      const entry = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => leave(new DOMException('Aborted', 'AbortError'));
      const timer = setTimeout(() => leave(new QueueFullError()), this.maxWaitMs);
      this.waiting.push(entry);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    // The releasing scan handed its slot over; `running` already counts this one.
    return this.releaser();
  }

  get active(): number {
    return this.running;
  }

  private releaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiting.shift();
      if (next === undefined) this.running -= 1;
      else next();
    };
  }
}

/**
 * The key per-client limits are counted under. An IPv6 user typically controls a whole /64
 * (often more), so counting single addresses would let one client appear as billions.
 */
export function clientKey(ip: string): string {
  const address = ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
  if (!address.includes(':')) return address;
  const [head = '', tail = ''] = address.toLowerCase().split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === '' ? [] : tail.split(':');
  const groups = address.includes('::')
    ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
    : left;
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}
