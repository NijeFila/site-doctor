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
  ) {}

  async acquire(signal: AbortSignal): Promise<() => void> {
    if (this.running < this.max) {
      this.running += 1;
      return this.releaser();
    }
    if (this.waiting.length >= this.maxQueued) throw new QueueFullError();
    await new Promise<void>((resolve, reject) => {
      const entry = () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        const index = this.waiting.indexOf(entry);
        if (index !== -1) this.waiting.splice(index, 1);
        reject(new DOMException('Aborted', 'AbortError'));
      };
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
