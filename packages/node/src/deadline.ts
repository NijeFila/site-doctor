import { NetError } from '@site-doctor/core';

/**
 * One timer and one signal for a whole operation. The signal aborts with a NetError that
 * says why (`timeout`, `aborted`, ...), so every step can reject with `signal.reason` as is.
 */
export class Deadline {
  readonly signal: AbortSignal;
  private readonly createdAt = performance.now();
  private startedAt: number | undefined;
  private readonly controller = new AbortController();
  private readonly timer: NodeJS.Timeout;
  private readonly parent: AbortSignal | undefined;
  private readonly onParentAbort = (): void => {
    this.controller.abort(new NetError('aborted', 'The request was cancelled.'));
  };

  /** `onTimeout` receives how long the work had run since `start()` (0 if it never started). */
  constructor(
    timeoutMs: number,
    parent: AbortSignal | undefined,
    onTimeout: (workedMs: number) => NetError,
  ) {
    this.signal = this.controller.signal;
    this.parent = parent;
    this.timer = setTimeout(() => {
      const worked = this.startedAt === undefined ? 0 : performance.now() - this.startedAt;
      this.controller.abort(onTimeout(worked));
    }, timeoutMs);
    if (parent?.aborted === true) this.onParentAbort();
    else parent?.addEventListener('abort', this.onParentAbort, { once: true });
  }

  /** Marks when the actual work begins; timings are measured from here, the timer is not reset. */
  start(): void {
    this.startedAt = performance.now();
  }

  elapsed(): number {
    return performance.now() - (this.startedAt ?? this.createdAt);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.parent?.removeEventListener('abort', this.onParentAbort);
  }
}
