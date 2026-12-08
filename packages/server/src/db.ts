import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Schema migrations, applied in order and recorded in `PRAGMA user_version`. Never edit a
 * released migration; add a new one.
 */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE reports (
    id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    profile TEXT NOT NULL,
    domain TEXT NOT NULL,
    body TEXT NOT NULL
  );
  CREATE INDEX reports_expires ON reports (expires_at);

  CREATE TABLE monitors (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    interval_s INTEGER NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    fail_threshold INTEGER NOT NULL,
    recover_threshold INTEGER NOT NULL,
    webhook_url TEXT,
    webhook_secret TEXT,
    created_at INTEGER NOT NULL,
    next_run_at INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'up', 'down', 'unknown')),
    consecutive_down INTEGER NOT NULL DEFAULT 0,
    consecutive_up INTEGER NOT NULL DEFAULT 0,
    last_probe_at INTEGER,
    cert_not_after TEXT,
    cert_checked_at INTEGER,
    cert_warned_for TEXT
  );

  CREATE TABLE probes (
    monitor_id TEXT NOT NULL REFERENCES monitors (id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('up', 'down', 'unknown')),
    maintenance INTEGER NOT NULL,
    attempts INTEGER NOT NULL,
    status INTEGER,
    error TEXT,
    ttfb_ms INTEGER,
    total_ms INTEGER
  );
  CREATE INDEX probes_monitor_at ON probes (monitor_id, at);

  CREATE TABLE rollups (
    monitor_id TEXT NOT NULL REFERENCES monitors (id) ON DELETE CASCADE,
    hour INTEGER NOT NULL,
    up INTEGER NOT NULL DEFAULT 0,
    down INTEGER NOT NULL DEFAULT 0,
    unknown INTEGER NOT NULL DEFAULT 0,
    maintenance INTEGER NOT NULL DEFAULT 0,
    ttfb_sum INTEGER NOT NULL DEFAULT 0,
    ttfb_count INTEGER NOT NULL DEFAULT 0,
    ttfb_max INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (monitor_id, hour)
  );

  CREATE TABLE incidents (
    id TEXT PRIMARY KEY,
    monitor_id TEXT NOT NULL REFERENCES monitors (id) ON DELETE CASCADE,
    opened_at INTEGER NOT NULL,
    resolved_at INTEGER,
    first_error TEXT,
    last_error TEXT
  );
  CREATE INDEX incidents_monitor ON incidents (monitor_id, opened_at);
  CREATE UNIQUE INDEX incidents_one_open ON incidents (monitor_id) WHERE resolved_at IS NULL;

  CREATE TABLE maintenance (
    id TEXT PRIMARY KEY,
    monitor_id TEXT NOT NULL REFERENCES monitors (id) ON DELETE CASCADE,
    starts_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL,
    note TEXT
  );
  CREATE INDEX maintenance_monitor ON maintenance (monitor_id, starts_at);

  CREATE TABLE events (
    id TEXT PRIMARY KEY,
    monitor_id TEXT NOT NULL REFERENCES monitors (id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('deployment', 'dns-change', 'note')),
    note TEXT
  );
  CREATE INDEX events_monitor ON events (monitor_id, at);

  CREATE TABLE deliveries (
    id TEXT PRIMARY KEY,
    monitor_id TEXT NOT NULL REFERENCES monitors (id) ON DELETE CASCADE,
    event TEXT NOT NULL,
    payload TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER,
    delivered_at INTEGER,
    last_error TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX deliveries_pending ON deliveries (next_attempt_at) WHERE delivered_at IS NULL;
  `,
  // 1.1.0: HTTP 4xx codes that count as up, a JSON array of integers. Existing monitors get [].
  `
  ALTER TABLE monitors ADD COLUMN accepted_statuses TEXT NOT NULL DEFAULT '[]';
  `,
];

export type Database = DatabaseSync;

export function openDatabase(dataDir: string | ':memory:'): Database {
  let path = ':memory:';
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    path = join(dataDir, 'site-doctor.sqlite');
  }
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

function migrate(db: Database): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let version = row.user_version; version < MIGRATIONS.length; version += 1) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[version] ?? '');
      db.exec(`PRAGMA user_version = ${version + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

/** Runs `work` in a transaction. node:sqlite is synchronous, so nothing interleaves. */
export function transaction<T>(db: Database, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
