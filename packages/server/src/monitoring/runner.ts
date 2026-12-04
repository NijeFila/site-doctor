import type { NetworkAdapter } from '@site-doctor/core';
import type { HostingIntegration, MonitorEvent, MonitorEventName } from '../integration.js';
import { randomId } from '../limits.js';
import { canaryHealthy, probeOnce, type ProbeResult } from './probe.js';
import { advance } from './state.js';
import type { Incident, Monitor, MonitorStore } from './store.js';
import type { WebhookSender } from './webhooks.js';

export interface RunnerOptions {
  store: MonitorStore;
  adapter: NetworkAdapter;
  sendWebhook: WebhookSender;
  integration?: HostingIntegration | undefined;
  retryDelayMs: number;
  canaryResolvers: string[];
  rawRetentionDays: number;
  rollupRetentionDays: number;
  now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  jitter?: (intervalMs: number) => number;
  log?: (message: string, details?: Record<string, unknown>) => void;
  /** Probes running at once. */
  concurrency?: number;
}

const DAY = 86_400_000;
const CERT_CHECK_EVERY = 6 * 3_600_000;
const CERT_WARN_DAYS = 14;
/** Delivery retry delays; after the last one the delivery is given up. */
const WEBHOOK_BACKOFF_MS = [60_000, 300_000, 1_800_000, 7_200_000];

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

/**
 * Runs due monitors, records results, opens and resolves incidents and delivers webhooks.
 * State lives in SQLite, so a restart continues where it stopped.
 */
export class MonitorRunner {
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  private readonly controller = new AbortController();
  private timer: ReturnType<typeof setInterval> | undefined;
  private ticking = false;
  private lastPrune = 0;
  private canaryCache: { at: number; healthy: boolean } | null = null;

  constructor(private readonly options: RunnerOptions) {
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? defaultSleep;
  }

  start(intervalMs = 5000): void {
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref();
    void this.tick();
  }

  stop(): void {
    clearInterval(this.timer);
    this.controller.abort();
  }

  /** One scheduling round. Public for tests; overlapping calls are skipped. */
  async tick(): Promise<void> {
    if (this.ticking || this.controller.signal.aborted) return;
    this.ticking = true;
    try {
      const jitter =
        this.options.jitter ??
        ((interval: number) => Math.floor(Math.random() * Math.min(interval * 0.1, 10_000)));
      const due = this.options.store.claimDue(this.options.concurrency ?? 8, jitter);
      await Promise.all(
        due.map((monitor) =>
          this.runMonitor(monitor).catch((error: unknown) =>
            this.log('monitor run failed', { monitor: monitor.id, error: String(error) }),
          ),
        ),
      );
      await this.deliverPending();
      if (this.now() - this.lastPrune > 3_600_000) this.prune();
    } finally {
      this.ticking = false;
    }
  }

  async runMonitor(monitor: Monitor): Promise<void> {
    const signal = this.controller.signal;
    const { result, attempts } = await this.probeWithRetry(monitor.url, signal);
    if (signal.aborted) return;
    const at = this.now();
    const maintenance = this.options.store.inMaintenance(monitor.id, at);
    const next = advance(monitor, result.outcome, maintenance, monitor);
    this.options.store.recordProbe(monitor.id, at, result, attempts, maintenance, next);

    if (next.change === 'opened') {
      const incident = this.options.store.openIncident(monitor.id, at, result.error);
      if (incident !== null) await this.emit('incident.opened', monitor, at, { incident });
    } else if (next.change === 'resolved') {
      const incident = this.options.store.resolveIncident(monitor.id, at);
      if (incident !== null) await this.emit('incident.resolved', monitor, at, { incident });
    } else if (next.state === 'down' && result.outcome === 'down') {
      this.options.store.noteIncidentError(monitor.id, result.error);
    }
    await this.checkCertificate(monitor, at);
  }

  /**
   * A failure is retried once after a pause. If it persists, the canary decides whether the
   * failure is the site's or ours (our resolvers unreachable: then it is `unknown`).
   */
  private async probeWithRetry(
    url: string,
    signal: AbortSignal,
  ): Promise<{ result: ProbeResult; attempts: number }> {
    const clock = () => new Date(this.now());
    const first = await probeOnce(this.options.adapter, url, signal, clock);
    if (first.outcome !== 'down') return { result: first, attempts: 1 };
    await this.sleep(this.options.retryDelayMs, signal);
    if (signal.aborted) return { result: first, attempts: 1 };
    const second = await probeOnce(this.options.adapter, url, signal, clock);
    if (second.outcome !== 'down') return { result: second, attempts: 2 };
    if (!(await this.canary(signal))) {
      return {
        result: { ...second, outcome: 'unknown', error: `canary_failed:${second.error ?? ''}` },
        attempts: 2,
      };
    }
    return { result: second, attempts: 2 };
  }

  private async canary(signal: AbortSignal): Promise<boolean> {
    const now = this.now();
    if (this.canaryCache !== null && now - this.canaryCache.at < 60_000)
      return this.canaryCache.healthy;
    const healthy = await canaryHealthy(this.options.adapter, this.options.canaryResolvers, signal);
    this.canaryCache = { at: now, healthy };
    return healthy;
  }

  private async checkCertificate(monitor: Monitor, at: number): Promise<void> {
    const url = new URL(monitor.url);
    if (url.protocol !== 'https:') return;
    const checkedAt =
      monitor.certificate.checkedAt === null ? 0 : Date.parse(monitor.certificate.checkedAt);
    if (at - checkedAt < CERT_CHECK_EVERY) return;
    let notAfter: string | null = null;
    try {
      const handshake = await this.options.adapter.tls({
        hostname: url.hostname,
        port: 443,
        timeoutMs: 10_000,
        signal: this.controller.signal,
      });
      notAfter = handshake.chain[0]?.notAfter ?? null;
    } catch {
      // The availability probe already reports a broken TLS setup; nothing to add here.
    }
    this.options.store.setCertificate(monitor.id, notAfter, at);
    if (notAfter === null) return;
    const daysLeft = Math.floor((Date.parse(notAfter) - at) / DAY);
    if (
      daysLeft <= CERT_WARN_DAYS &&
      this.options.store.markCertificateWarned(monitor.id, notAfter)
    ) {
      await this.emit('certificate.expiring', monitor, at, { certificate: { notAfter, daysLeft } });
    }
  }

  private async emit(
    event: MonitorEventName,
    monitor: Monitor,
    at: number,
    extra: { incident?: Incident; certificate?: MonitorEvent['certificate'] },
  ): Promise<void> {
    const payload: MonitorEvent = {
      event,
      at: new Date(at).toISOString(),
      monitor: { id: monitor.id, name: monitor.name, url: monitor.url },
    };
    if (extra.incident !== undefined) {
      payload.incident = {
        id: extra.incident.id,
        openedAt: extra.incident.openedAt,
        resolvedAt: extra.incident.resolvedAt,
        error: extra.incident.lastError,
      };
    }
    if (extra.certificate !== undefined) payload.certificate = extra.certificate;
    if (this.options.store.webhook(monitor.id) !== null) {
      this.options.store.db
        .prepare(
          'INSERT INTO deliveries (id, monitor_id, event, payload, next_attempt_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(randomId(), monitor.id, event, JSON.stringify(payload), at, at);
    }
    try {
      await this.options.integration?.onMonitorEvent?.(payload);
    } catch (error) {
      this.log('integration hook failed', { error: String(error) });
    }
  }

  /** Sends queued webhook deliveries, oldest first, with backoff on failure. */
  async deliverPending(): Promise<void> {
    const now = this.now();
    const rows = this.options.store.db
      .prepare(
        'SELECT id, monitor_id, event, payload, attempts FROM deliveries WHERE delivered_at IS NULL AND next_attempt_at IS NOT NULL AND next_attempt_at <= ? ORDER BY created_at LIMIT 20',
      )
      .all(now) as {
      id: string;
      monitor_id: string;
      event: string;
      payload: string;
      attempts: number;
    }[];
    for (const row of rows) {
      const hook = this.options.store.webhook(row.monitor_id);
      const update = this.options.store.db.prepare(
        'UPDATE deliveries SET attempts = ?, next_attempt_at = ?, delivered_at = ?, last_error = ? WHERE id = ?',
      );
      if (hook === null) {
        update.run(row.attempts, null, null, 'webhook removed', row.id);
        continue;
      }
      try {
        await this.options.sendWebhook({
          url: hook.url,
          secret: hook.secret,
          event: row.event,
          body: row.payload,
        });
        update.run(row.attempts + 1, null, this.now(), null, row.id);
      } catch (error) {
        const delay = WEBHOOK_BACKOFF_MS[row.attempts];
        const message = error instanceof Error ? error.message : String(error);
        update.run(
          row.attempts + 1,
          delay === undefined ? null : this.now() + delay,
          null,
          message,
          row.id,
        );
        this.log('webhook delivery failed', {
          monitor: row.monitor_id,
          event: row.event,
          error: message,
        });
      }
    }
  }

  private prune(): void {
    const now = this.now();
    this.lastPrune = now;
    this.options.store.prune(
      now - this.options.rawRetentionDays * DAY,
      now - this.options.rollupRetentionDays * DAY,
    );
  }

  private log(message: string, details?: Record<string, unknown>): void {
    this.options.log?.(message, details);
  }
}
