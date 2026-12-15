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
  /** Overall time one probe attempt may take, redirects included. */
  probeDeadlineMs?: number;
}

const DAY = 86_400_000;

interface DeliveryRow {
  id: string;
  monitor_id: string;
  event: string;
  payload: string;
  attempts: number;
}
const CERT_CHECK_EVERY = 6 * 3_600_000;
const PROBE_DEADLINE_MS = 30_000;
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
  /** Monitors with a probe in progress; a slow one never blocks the others. */
  private readonly running = new Set<string>();
  private delivering = false;
  private lastPrune = 0;
  /** Rounds in progress; stop() waits for them so the database is not closed under them. */
  private readonly rounds = new Set<Promise<void>>();
  /** Deliveries being sent, by delivery ID, so no row is ever sent twice at once. */
  private readonly sending = new Map<string, { monitorId: string; done: Promise<boolean> }>();
  private canaryCache: { at: number; healthy: boolean } | null = null;

  constructor(private readonly options: RunnerOptions) {
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? defaultSleep;
  }

  start(intervalMs = 5000): void {
    // tick() never rejects, so nothing escapes as an unhandled rejection.
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref();
    void this.tick();
  }

  /** Stops scheduling and waits until the rounds already running have finished. */
  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.controller.abort();
    await Promise.allSettled([...this.rounds]);
  }

  /**
   * One scheduling round: starts every due monitor that is not already running, up to the
   * concurrency limit, and sends due webhooks. Rounds do not wait for each other, so one slow
   * site or webhook receiver cannot hold up the rest. The returned promise settles when the
   * work started by this round is done (tests await it; the timer does not). It never
   * rejects: a failed round (a busy or full database) is logged and the next one tries again.
   */
  async tick(): Promise<void> {
    if (this.controller.signal.aborted) return;
    const round = this.round().catch((error: unknown) => {
      this.log('monitoring round failed', { error: String(error) });
    });
    this.rounds.add(round);
    try {
      await round;
    } finally {
      this.rounds.delete(round);
    }
  }

  private async round(): Promise<void> {
    const jitter =
      this.options.jitter ??
      ((interval: number) => Math.floor(Math.random() * Math.min(interval * 0.1, 10_000)));
    const free = (this.options.concurrency ?? 8) - this.running.size;
    const due = free > 0 ? this.options.store.claimDue(free, jitter, this.running) : [];
    const runs = due.map(async (monitor) => {
      this.running.add(monitor.id);
      try {
        await this.runMonitor(monitor);
      } catch (error) {
        this.log('monitor run failed', { monitor: monitor.id, error: String(error) });
      } finally {
        this.running.delete(monitor.id);
      }
    });
    await Promise.all(runs);
    if (this.controller.signal.aborted) return;
    await this.deliverPending();
    if (this.now() - this.lastPrune > 3_600_000) this.prune();
  }

  async runMonitor(claimed: Monitor): Promise<void> {
    const signal = this.controller.signal;
    const { result, attempts } = await this.probeWithRetry(
      claimed.url,
      claimed.acceptedStatuses,
      signal,
    );
    if (signal.aborted) return;
    // The monitor may have been edited, disabled or deleted while the probe ran (it can take
    // minutes). A result for an old URL must not land on the new one, and a disabled monitor
    // must not open an incident nobody will ever close.
    const monitor = this.options.store.get(claimed.id);
    if (monitor === null || !monitor.enabled || monitor.url !== claimed.url) return;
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
    acceptedStatuses: readonly number[],
    signal: AbortSignal,
  ): Promise<{ result: ProbeResult; attempts: number }> {
    const clock = () => new Date(this.now());
    // Each attempt has its own overall deadline, redirects included. Running out of it is the
    // site's slowness (a chain of slow redirects), not ours, so it counts as down.
    const attempt = async (): Promise<ProbeResult> => {
      const deadline = AbortSignal.timeout(this.options.probeDeadlineMs ?? PROBE_DEADLINE_MS);
      const result = await probeOnce(
        this.options.adapter,
        url,
        AbortSignal.any([signal, deadline]),
        clock,
        acceptedStatuses,
      );
      if (deadline.aborted && !signal.aborted && result.outcome === 'unknown') {
        return { ...result, outcome: 'down', error: 'timeout:probe-deadline' };
      }
      return result;
    };
    const first = await attempt();
    if (first.outcome !== 'down') return { result: first, attempts: 1 };
    await this.sleep(this.options.retryDelayMs, signal);
    if (signal.aborted) return { result: first, attempts: 1 };
    const second = await attempt();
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

  /** An incident closed because the monitor's URL was changed or the monitor disabled. */
  async incidentClosedByEdit(monitor: Monitor, incident: Incident): Promise<void> {
    await this.emit('incident.resolved', monitor, this.now(), { incident });
  }

  /**
   * Before a monitor is deleted: its open incident ends, and its queued webhooks (which go
   * with the monitor) get one immediate attempt each, in order, stopping at the first
   * failure so a later event never arrives without an earlier one.
   */
  async monitorDeleted(monitor: Monitor): Promise<void> {
    const incident = this.options.store.resolveIncident(monitor.id, this.now());
    if (incident !== null) await this.emit('incident.resolved', monitor, this.now(), { incident });
    // A delivery already on its way finishes first; the rows are read after it, so it is
    // neither sent twice nor overtaken.
    await Promise.allSettled(
      [...this.sending.values()].filter((s) => s.monitorId === monitor.id).map((s) => s.done),
    );
    const queued = this.options.store.db
      .prepare(
        'SELECT id, monitor_id, event, payload, attempts FROM deliveries WHERE monitor_id = ? AND delivered_at IS NULL AND next_attempt_at IS NOT NULL ORDER BY created_at, rowid',
      )
      .all(monitor.id) as unknown as DeliveryRow[];
    for (const row of queued) if (!(await this.deliver(row))) break;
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
    if (this.delivering) return;
    this.delivering = true;
    try {
      await this.deliverDue();
    } finally {
      this.delivering = false;
    }
  }

  /**
   * Due deliveries, oldest first. Only the earliest undelivered event of each monitor is
   * eligible, so an "incident.resolved" never overtakes the "incident.opened" still being
   * retried. Different monitors are delivered in parallel: one slow receiver does not hold
   * back the others.
   */
  private async deliverDue(): Promise<void> {
    const rows = this.options.store.db
      .prepare(
        `SELECT d.id, d.monitor_id, d.event, d.payload, d.attempts FROM deliveries d
         WHERE d.delivered_at IS NULL AND d.next_attempt_at IS NOT NULL AND d.next_attempt_at <= ?
           AND NOT EXISTS (
             SELECT 1 FROM deliveries e
             WHERE e.monitor_id = d.monitor_id AND e.delivered_at IS NULL
               AND e.next_attempt_at IS NOT NULL
               AND (e.created_at < d.created_at OR (e.created_at = d.created_at AND e.rowid < d.rowid))
           )
         ORDER BY d.created_at, d.rowid LIMIT 20`,
      )
      .all(this.now()) as unknown as DeliveryRow[];
    await Promise.all(rows.map((row) => this.deliver(row)));
  }

  /** One attempt at one delivery. Returns whether it was delivered. */
  private deliver(row: DeliveryRow): Promise<boolean> {
    const current = this.sending.get(row.id);
    if (current !== undefined) return current.done;
    const done = this.attempt(row).finally(() => this.sending.delete(row.id));
    this.sending.set(row.id, { monitorId: row.monitor_id, done });
    return done;
  }

  private async attempt(row: DeliveryRow): Promise<boolean> {
    const hook = this.options.store.webhook(row.monitor_id);
    const update = this.options.store.db.prepare(
      'UPDATE deliveries SET attempts = ?, next_attempt_at = ?, delivered_at = ?, last_error = ? WHERE id = ?',
    );
    if (hook === null) {
      update.run(row.attempts, null, null, 'webhook removed', row.id);
      return false;
    }
    try {
      await this.options.sendWebhook({
        url: hook.url,
        secret: hook.secret,
        event: row.event,
        body: row.payload,
      });
      update.run(row.attempts + 1, null, this.now(), null, row.id);
      return true;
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
      return false;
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
