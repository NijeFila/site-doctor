import type { Report } from '@site-doctor/core';
import type { Database } from './db.js';
import { randomId } from './limits.js';

const DAY = 86_400_000;

/**
 * Finished reports, kept for a limited time so a result can be reopened or shared by link.
 * The random ID is the only way to find one: there is no listing.
 */
export class ReportStore {
  constructor(
    private readonly db: Database,
    private readonly retentionDays: number,
    private readonly now: () => number = Date.now,
  ) {}

  get enabled(): boolean {
    return this.retentionDays > 0;
  }

  save(report: Report): string | null {
    if (!this.enabled) return null;
    const id = randomId();
    const created = this.now();
    this.db
      .prepare(
        'INSERT INTO reports (id, created_at, expires_at, profile, domain, body) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        created,
        created + this.retentionDays * DAY,
        report.profile,
        report.target.domain,
        JSON.stringify(report),
      );
    return id;
  }

  get(id: string): { report: Report; expiresAt: number } | null {
    if (!/^[A-Za-z0-9_-]{22}$/.test(id)) return null;
    const row = this.db
      .prepare('SELECT body, expires_at FROM reports WHERE id = ? AND expires_at > ?')
      .get(id, this.now()) as { body: string; expires_at: number } | undefined;
    return row === undefined
      ? null
      : { report: JSON.parse(row.body) as Report, expiresAt: row.expires_at };
  }

  prune(): number {
    return Number(
      this.db.prepare('DELETE FROM reports WHERE expires_at <= ?').run(this.now()).changes,
    );
  }
}
