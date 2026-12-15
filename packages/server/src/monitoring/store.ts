import { randomBytes } from 'node:crypto';
import { transaction, type Database } from '../db.js';
import { randomId } from '../limits.js';
import type { ProbeResult } from './probe.js';

export type MonitorState = 'pending' | 'up' | 'down' | 'unknown';

export interface Monitor {
  id: string;
  name: string;
  url: string;
  intervalSeconds: number;
  enabled: boolean;
  failThreshold: number;
  recoverThreshold: number;
  webhookUrl: string | null;
  /** HTTP 4xx codes that count as up, for example 401 for a page behind a password. */
  acceptedStatuses: number[];
  createdAt: string;
  state: MonitorState;
  consecutiveDown: number;
  consecutiveUp: number;
  lastProbeAt: string | null;
  certificate: { notAfter: string | null; checkedAt: string | null };
}

export interface MonitorInput {
  name: string;
  url: string;
  intervalSeconds: number;
  enabled?: boolean;
  failThreshold?: number;
  recoverThreshold?: number;
  webhookUrl?: string | null;
  acceptedStatuses?: number[];
}

interface MonitorRow {
  id: string;
  name: string;
  url: string;
  interval_s: number;
  enabled: number;
  fail_threshold: number;
  recover_threshold: number;
  webhook_url: string | null;
  webhook_secret: string | null;
  accepted_statuses: string;
  created_at: number;
  next_run_at: number;
  state: MonitorState;
  consecutive_down: number;
  consecutive_up: number;
  last_probe_at: number | null;
  cert_not_after: string | null;
  cert_checked_at: number | null;
  cert_warned_for: string | null;
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

/** Reads the stored list; anything that is not a JSON array of 4xx integers is dropped. */
function parseAcceptedStatuses(stored: string): number[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (code): code is number => Number.isInteger(code) && code >= 400 && code <= 499,
  );
}

function toMonitor(row: MonitorRow): Monitor {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    intervalSeconds: row.interval_s,
    enabled: row.enabled === 1,
    failThreshold: row.fail_threshold,
    recoverThreshold: row.recover_threshold,
    webhookUrl: row.webhook_url,
    acceptedStatuses: parseAcceptedStatuses(row.accepted_statuses),
    createdAt: new Date(row.created_at).toISOString(),
    state: row.state,
    consecutiveDown: row.consecutive_down,
    consecutiveUp: row.consecutive_up,
    lastProbeAt: iso(row.last_probe_at),
    certificate: { notAfter: row.cert_not_after, checkedAt: iso(row.cert_checked_at) },
  };
}

export interface Incident {
  id: string;
  monitorId: string;
  openedAt: string;
  resolvedAt: string | null;
  firstError: string | null;
  lastError: string | null;
}

export interface MaintenanceWindow {
  id: string;
  monitorId: string;
  startsAt: string;
  endsAt: string;
  note: string | null;
}

export interface MonitorEventRecord {
  id: string;
  monitorId: string;
  at: string;
  kind: 'deployment' | 'dns-change' | 'note';
  note: string | null;
}

export interface ProbeRecord {
  at: string;
  outcome: ProbeResult['outcome'];
  maintenance: boolean;
  attempts: number;
  status: number | null;
  error: string | null;
  ttfbMs: number | null;
  totalMs: number | null;
}

export interface Rollup {
  hour: string;
  up: number;
  down: number;
  unknown: number;
  maintenance: number;
  ttfbAvg: number | null;
  ttfbMax: number | null;
}

const HOUR = 3_600_000;

export class MonitorStore {
  constructor(
    readonly db: Database,
    private readonly now: () => number,
  ) {}

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM monitors').get() as { n: number }).n;
  }

  /** Creates a monitor. The webhook secret is returned here once and never again. */
  create(input: MonitorInput): { monitor: Monitor; webhookSecret: string | null } {
    const id = randomId();
    const created = this.now();
    const secret = input.webhookUrl ? randomBytes(32).toString('hex') : null;
    this.db
      .prepare(
        `INSERT INTO monitors (id, name, url, interval_s, enabled, fail_threshold, recover_threshold, webhook_url, webhook_secret, accepted_statuses, created_at, next_run_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.url,
        input.intervalSeconds,
        input.enabled === false ? 0 : 1,
        input.failThreshold ?? 2,
        input.recoverThreshold ?? 2,
        input.webhookUrl ?? null,
        secret,
        JSON.stringify(input.acceptedStatuses ?? []),
        created,
        created,
      );
    return { monitor: this.get(id) as Monitor, webhookSecret: secret };
  }

  /**
   * Applies a change. `closedIncident` is the incident that was open for the old URL, closed
   * because the monitor now watches another site; `previous` is the monitor before the change.
   */
  update(
    id: string,
    patch: Partial<MonitorInput>,
  ): {
    monitor: Monitor;
    webhookSecret: string | null;
    previous: Monitor;
    closedIncident: Incident | null;
  } | null {
    const current = this.row(id);
    if (current === undefined) return null;
    const previous = toMonitor(current);
    let closedIncident: Incident | null = null;
    let secret: string | null = null;
    let storedSecret = current.webhook_secret;
    if (patch.webhookUrl !== undefined) {
      if (patch.webhookUrl === null) storedSecret = null;
      else if (patch.webhookUrl !== current.webhook_url || storedSecret === null) {
        // A new destination gets a new secret so the old receiver cannot verify new events.
        secret = randomBytes(32).toString('hex');
        storedSecret = secret;
      }
    }
    this.db
      .prepare(
        `UPDATE monitors SET name = ?, url = ?, interval_s = ?, enabled = ?, fail_threshold = ?, recover_threshold = ?,
         webhook_url = ?, webhook_secret = ?, accepted_statuses = ? WHERE id = ?`,
      )
      .run(
        patch.name ?? current.name,
        patch.url ?? current.url,
        patch.intervalSeconds ?? current.interval_s,
        patch.enabled === undefined ? current.enabled : patch.enabled ? 1 : 0,
        patch.failThreshold ?? current.fail_threshold,
        patch.recoverThreshold ?? current.recover_threshold,
        patch.webhookUrl === undefined ? current.webhook_url : patch.webhookUrl,
        storedSecret,
        patch.acceptedStatuses === undefined
          ? current.accepted_statuses
          : JSON.stringify(patch.acceptedStatuses),
        id,
      );
    const disabled = patch.enabled === false && current.enabled === 1;
    const enabled = patch.enabled === true && current.enabled === 0;
    if (patch.url !== undefined && patch.url !== current.url) {
      // Another URL is another site: its history must not continue the old state, and an
      // incident open for the old site must not swallow the first outage of the new one.
      this.db
        .prepare(
          "UPDATE monitors SET state = 'pending', consecutive_down = 0, consecutive_up = 0, cert_not_after = NULL, cert_checked_at = NULL, next_run_at = ? WHERE id = ?",
        )
        .run(this.now(), id);
      closedIncident = this.resolveIncident(id, this.now());
    } else if (disabled) {
      // Nobody watches the site any more, so an open incident ends here; when the monitor is
      // enabled again it starts fresh, and its first outage opens a new incident.
      this.db
        .prepare(
          "UPDATE monitors SET state = 'pending', consecutive_down = 0, consecutive_up = 0 WHERE id = ?",
        )
        .run(id);
      closedIncident = this.resolveIncident(id, this.now());
    } else if (enabled) {
      this.db.prepare('UPDATE monitors SET next_run_at = ? WHERE id = ?').run(this.now(), id);
    } else if (
      patch.intervalSeconds !== undefined &&
      patch.intervalSeconds !== current.interval_s
    ) {
      // A shorter interval takes effect now, not after the old, longer wait.
      this.db
        .prepare('UPDATE monitors SET next_run_at = MIN(next_run_at, ?) WHERE id = ?')
        .run(this.now() + patch.intervalSeconds * 1000, id);
    }
    return { monitor: this.get(id) as Monitor, webhookSecret: secret, previous, closedIncident };
  }

  delete(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM monitors WHERE id = ?').run(id).changes) > 0;
  }

  get(id: string): Monitor | null {
    const row = this.row(id);
    return row === undefined ? null : toMonitor(row);
  }

  list(): Monitor[] {
    return (
      this.db.prepare('SELECT * FROM monitors ORDER BY created_at').all() as unknown as MonitorRow[]
    ).map(toMonitor);
  }

  webhook(id: string): { url: string; secret: string } | null {
    const row = this.row(id);
    if (row === undefined || row.webhook_url === null || row.webhook_secret === null) return null;
    return { url: row.webhook_url, secret: row.webhook_secret };
  }

  /** Monitors whose next run is due, claimed by moving their next run forward. */
  claimDue(
    limit: number,
    jitterMs: (intervalMs: number) => number,
    skip: ReadonlySet<string> = new Set(),
  ): Monitor[] {
    return transaction(this.db, () => {
      const now = this.now();
      const rows = this.db
        .prepare(
          'SELECT * FROM monitors WHERE enabled = 1 AND next_run_at <= ? ORDER BY next_run_at LIMIT ?',
        )
        .all(now, limit + skip.size) as unknown as MonitorRow[];
      // A monitor still probing from its previous turn is left for later, not run twice.
      const free = rows.filter((row) => !skip.has(row.id)).slice(0, limit);
      const claim = this.db.prepare('UPDATE monitors SET next_run_at = ? WHERE id = ?');
      for (const row of free) {
        const interval = row.interval_s * 1000;
        // On schedule, the next run is one interval after this one was due, so neither jitter
        // nor a late tick accumulates (a 60-second monitor runs 60 times an hour). A monitor
        // that missed its slot (a restart, a long probe) starts over from now, with jitter so
        // that monitors catching up together spread out again.
        const onSchedule = row.next_run_at + interval;
        claim.run(onSchedule > now ? onSchedule : now + interval + jitterMs(interval), row.id);
      }
      return free.map(toMonitor);
    });
  }

  inMaintenance(monitorId: string, at: number): boolean {
    return (
      this.db
        .prepare(
          'SELECT 1 FROM maintenance WHERE monitor_id = ? AND starts_at <= ? AND ends_at > ? LIMIT 1',
        )
        .get(monitorId, at, at) !== undefined
    );
  }

  recordProbe(
    monitorId: string,
    at: number,
    result: ProbeResult,
    attempts: number,
    maintenance: boolean,
    counters: { state: MonitorState; consecutiveDown: number; consecutiveUp: number },
  ): void {
    transaction(this.db, () => {
      this.db
        .prepare(
          'INSERT INTO probes (monitor_id, at, outcome, maintenance, attempts, status, error, ttfb_ms, total_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          monitorId,
          at,
          result.outcome,
          maintenance ? 1 : 0,
          attempts,
          result.status,
          result.error,
          result.ttfbMs,
          result.totalMs,
        );
      const hour = Math.floor(at / HOUR) * HOUR;
      const column = maintenance ? 'maintenance' : result.outcome;
      const ttfb = result.outcome === 'up' && result.ttfbMs !== null ? result.ttfbMs : null;
      this.db
        .prepare(
          `INSERT INTO rollups (monitor_id, hour, ${column}, ttfb_sum, ttfb_count, ttfb_max) VALUES (?, ?, 1, ?, ?, ?)
           ON CONFLICT (monitor_id, hour) DO UPDATE SET ${column} = ${column} + 1,
             ttfb_sum = ttfb_sum + excluded.ttfb_sum, ttfb_count = ttfb_count + excluded.ttfb_count,
             ttfb_max = MAX(ttfb_max, excluded.ttfb_max)`,
        )
        .run(monitorId, hour, ttfb ?? 0, ttfb === null ? 0 : 1, ttfb ?? 0);
      this.db
        .prepare(
          'UPDATE monitors SET state = ?, consecutive_down = ?, consecutive_up = ?, last_probe_at = ? WHERE id = ?',
        )
        .run(counters.state, counters.consecutiveDown, counters.consecutiveUp, at, monitorId);
    });
  }

  setCertificate(monitorId: string, notAfter: string | null, checkedAt: number): void {
    this.db
      .prepare('UPDATE monitors SET cert_not_after = ?, cert_checked_at = ? WHERE id = ?')
      .run(notAfter, checkedAt, monitorId);
  }

  /** Marks that the expiry warning for this certificate was sent. Returns false if it already was. */
  markCertificateWarned(monitorId: string, notAfter: string): boolean {
    return (
      Number(
        this.db
          .prepare(
            'UPDATE monitors SET cert_warned_for = ? WHERE id = ? AND (cert_warned_for IS NULL OR cert_warned_for != ?)',
          )
          .run(notAfter, monitorId, notAfter).changes,
      ) > 0
    );
  }

  openIncident(monitorId: string, at: number, error: string | null): Incident | null {
    const id = randomId();
    // The partial unique index allows one open incident per monitor; a second open is a no-op.
    const changes = this.db
      .prepare(
        'INSERT OR IGNORE INTO incidents (id, monitor_id, opened_at, first_error, last_error) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, monitorId, at, error, error).changes;
    return Number(changes) > 0 ? this.incident(id) : null;
  }

  noteIncidentError(monitorId: string, error: string | null): void {
    this.db
      .prepare('UPDATE incidents SET last_error = ? WHERE monitor_id = ? AND resolved_at IS NULL')
      .run(error, monitorId);
  }

  resolveIncident(monitorId: string, at: number): Incident | null {
    const open = this.db
      .prepare('SELECT id FROM incidents WHERE monitor_id = ? AND resolved_at IS NULL')
      .get(monitorId) as { id: string } | undefined;
    if (open === undefined) return null;
    this.db.prepare('UPDATE incidents SET resolved_at = ? WHERE id = ?').run(at, open.id);
    return this.incident(open.id);
  }

  incident(id: string): Incident | null {
    const row = this.db.prepare('SELECT * FROM incidents WHERE id = ?').get(id) as
      | {
          id: string;
          monitor_id: string;
          opened_at: number;
          resolved_at: number | null;
          first_error: string | null;
          last_error: string | null;
        }
      | undefined;
    if (row === undefined) return null;
    return {
      id: row.id,
      monitorId: row.monitor_id,
      openedAt: new Date(row.opened_at).toISOString(),
      resolvedAt: iso(row.resolved_at),
      firstError: row.first_error,
      lastError: row.last_error,
    };
  }

  incidents(monitorId: string, from: number, to: number): Incident[] {
    const rows = this.db
      .prepare(
        'SELECT id FROM incidents WHERE monitor_id = ? AND opened_at < ? AND (resolved_at IS NULL OR resolved_at >= ?) ORDER BY opened_at DESC',
      )
      .all(monitorId, to, from) as { id: string }[];
    return rows.map((r) => this.incident(r.id)).filter((i): i is Incident => i !== null);
  }

  addMaintenance(
    monitorId: string,
    startsAt: number,
    endsAt: number,
    note: string | null,
  ): MaintenanceWindow {
    const id = randomId();
    this.db
      .prepare(
        'INSERT INTO maintenance (id, monitor_id, starts_at, ends_at, note) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, monitorId, startsAt, endsAt, note);
    return {
      id,
      monitorId,
      startsAt: new Date(startsAt).toISOString(),
      endsAt: new Date(endsAt).toISOString(),
      note,
    };
  }

  maintenance(monitorId: string, from: number, to: number): MaintenanceWindow[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM maintenance WHERE monitor_id = ? AND starts_at < ? AND ends_at > ? ORDER BY starts_at',
      )
      .all(monitorId, to, from) as {
      id: string;
      monitor_id: string;
      starts_at: number;
      ends_at: number;
      note: string | null;
    }[];
    return rows.map((r) => ({
      id: r.id,
      monitorId: r.monitor_id,
      startsAt: new Date(r.starts_at).toISOString(),
      endsAt: new Date(r.ends_at).toISOString(),
      note: r.note,
    }));
  }

  deleteMaintenance(monitorId: string, id: string): boolean {
    return (
      Number(
        this.db
          .prepare('DELETE FROM maintenance WHERE id = ? AND monitor_id = ?')
          .run(id, monitorId).changes,
      ) > 0
    );
  }

  addEvent(
    monitorId: string,
    at: number,
    kind: MonitorEventRecord['kind'],
    note: string | null,
  ): MonitorEventRecord {
    const id = randomId();
    this.db
      .prepare('INSERT INTO events (id, monitor_id, at, kind, note) VALUES (?, ?, ?, ?, ?)')
      .run(id, monitorId, at, kind, note);
    return { id, monitorId, at: new Date(at).toISOString(), kind, note };
  }

  events(monitorId: string, from: number, to: number): MonitorEventRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM events WHERE monitor_id = ? AND at >= ? AND at < ? ORDER BY at')
      .all(monitorId, from, to) as {
      id: string;
      monitor_id: string;
      at: number;
      kind: MonitorEventRecord['kind'];
      note: string | null;
    }[];
    return rows.map((r) => ({
      id: r.id,
      monitorId: r.monitor_id,
      at: new Date(r.at).toISOString(),
      kind: r.kind,
      note: r.note,
    }));
  }

  probes(monitorId: string, from: number, to: number, limit = 50_000): ProbeRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM probes WHERE monitor_id = ? AND at >= ? AND at < ? ORDER BY at LIMIT ?',
      )
      .all(monitorId, from, to, limit) as {
      at: number;
      outcome: ProbeRecord['outcome'];
      maintenance: number;
      attempts: number;
      status: number | null;
      error: string | null;
      ttfb_ms: number | null;
      total_ms: number | null;
    }[];
    return rows.map((r) => ({
      at: new Date(r.at).toISOString(),
      outcome: r.outcome,
      maintenance: r.maintenance === 1,
      attempts: r.attempts,
      status: r.status,
      error: r.error,
      ttfbMs: r.ttfb_ms,
      totalMs: r.total_ms,
    }));
  }

  rollups(monitorId: string, from: number, to: number): Rollup[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM rollups WHERE monitor_id = ? AND hour >= ? AND hour < ? ORDER BY hour',
      )
      .all(monitorId, Math.floor(from / HOUR) * HOUR, to) as {
      hour: number;
      up: number;
      down: number;
      unknown: number;
      maintenance: number;
      ttfb_sum: number;
      ttfb_count: number;
      ttfb_max: number;
    }[];
    return rows.map((r) => ({
      hour: new Date(r.hour).toISOString(),
      up: r.up,
      down: r.down,
      unknown: r.unknown,
      maintenance: r.maintenance,
      ttfbAvg: r.ttfb_count === 0 ? null : Math.round(r.ttfb_sum / r.ttfb_count),
      ttfbMax: r.ttfb_count === 0 ? null : r.ttfb_max,
    }));
  }

  /**
   * Counts for exactly [from, to): whole hours from the rollups, the partial hours at either
   * end from the raw probes. Where raw probes have already been pruned, the edge hour's
   * rollup is used whole, which is the best that is left.
   */
  windowRollups(monitorId: string, from: number, to: number): Rollup[] {
    const firstFull = Math.ceil(from / HOUR) * HOUR;
    const lastFull = Math.floor(to / HOUR) * HOUR;
    // The whole window lies inside one hour.
    if (firstFull > lastFull) return [this.partial(monitorId, from, to)];
    const parts: Rollup[] = [];
    if (from < firstFull) parts.push(this.partial(monitorId, from, firstFull));
    if (firstFull < lastFull) parts.push(...this.rollups(monitorId, firstFull, lastFull));
    if (lastFull < to) parts.push(this.partial(monitorId, lastFull, to));
    return parts;
  }

  /** Counts for part of one hour, [from, to). */
  private partial(monitorId: string, from: number, to: number): Rollup {
    const hour = Math.floor(from / HOUR) * HOUR;
    const bucket = this.rollups(monitorId, hour, hour + 1)[0];
    const kept = this.db
      .prepare('SELECT COUNT(*) AS n FROM probes WHERE monitor_id = ? AND at >= ? AND at < ?')
      .get(monitorId, hour, hour + HOUR) as { n: number };
    const total =
      bucket === undefined ? 0 : bucket.up + bucket.down + bucket.unknown + bucket.maintenance;
    if (bucket !== undefined && kept.n < total) return bucket;
    const row = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN maintenance = 0 AND outcome = 'up' THEN 1 ELSE 0 END) AS up,
           SUM(CASE WHEN maintenance = 0 AND outcome = 'down' THEN 1 ELSE 0 END) AS down,
           SUM(CASE WHEN maintenance = 0 AND outcome = 'unknown' THEN 1 ELSE 0 END) AS unknown,
           SUM(maintenance) AS maintenance,
           AVG(CASE WHEN maintenance = 0 AND outcome = 'up' THEN ttfb_ms END) AS ttfb_avg,
           MAX(CASE WHEN maintenance = 0 AND outcome = 'up' THEN ttfb_ms END) AS ttfb_max
         FROM probes WHERE monitor_id = ? AND at >= ? AND at < ?`,
      )
      .get(monitorId, from, to) as {
      up: number | null;
      down: number | null;
      unknown: number | null;
      maintenance: number | null;
      ttfb_avg: number | null;
      ttfb_max: number | null;
    };
    return {
      hour: new Date(hour).toISOString(),
      up: row.up ?? 0,
      down: row.down ?? 0,
      unknown: row.unknown ?? 0,
      maintenance: row.maintenance ?? 0,
      ttfbAvg: row.ttfb_avg === null ? null : Math.round(row.ttfb_avg),
      ttfbMax: row.ttfb_max,
    };
  }

  /** Deletes raw probes and rollups past their retention. */
  prune(rawBefore: number, rollupBefore: number): void {
    this.db.prepare('DELETE FROM probes WHERE at < ?').run(rawBefore);
    this.db.prepare('DELETE FROM rollups WHERE hour < ?').run(rollupBefore);
    this.db.prepare('DELETE FROM deliveries WHERE created_at < ?').run(rawBefore);
  }

  private row(id: string): MonitorRow | undefined {
    return this.db.prepare('SELECT * FROM monitors WHERE id = ?').get(id) as MonitorRow | undefined;
  }
}
