import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS, openDatabase, type Database } from '../src/db.js';
import { MonitorStore } from '../src/monitoring/store.js';

let dir: string | undefined;
let open: Database | undefined;
afterEach(() => {
  open?.close();
  open = undefined;
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

/** A data directory as version 1.0.0 left it: the first migration only, user_version 1. */
function releasedDatabase(): string {
  dir = mkdtempSync(join(tmpdir(), 'site-doctor-db-'));
  const old = new DatabaseSync(join(dir, 'site-doctor.sqlite'));
  old.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  old.exec(MIGRATIONS[0] ?? '');
  old.exec('PRAGMA user_version = 1');
  old
    .prepare(
      `INSERT INTO monitors (id, name, url, interval_s, fail_threshold, recover_threshold, created_at, next_run_at, state, consecutive_down)
       VALUES (?, ?, ?, 60, 2, 2, 1000, 1000, 'down', 3)`,
    )
    .run('a'.repeat(22), 'Shop', 'https://example.com/');
  old
    .prepare(
      "INSERT INTO probes (monitor_id, at, outcome, maintenance, attempts, status, error) VALUES (?, 2000, 'down', 0, 2, 401, 'http_401')",
    )
    .run('a'.repeat(22));
  old.close();
  return dir;
}

describe('database upgrade', () => {
  it('upgrades a 1.0.0 database in place and keeps its monitors with an empty list', () => {
    open = openDatabase(releasedDatabase());
    expect(
      (open.prepare('PRAGMA user_version').get() as { user_version: number }).user_version,
    ).toBe(MIGRATIONS.length);
    const store = new MonitorStore(open, () => 5000);
    expect(store.list()).toHaveLength(1);
    expect(store.get('a'.repeat(22))).toMatchObject({
      name: 'Shop',
      url: 'https://example.com/',
      state: 'down',
      consecutiveDown: 3,
      acceptedStatuses: [],
    });
    expect(store.probes('a'.repeat(22), 0, 10_000)).toHaveLength(1);
  });

  it('accepts the new field on an upgraded database and survives another start', () => {
    const path = releasedDatabase();
    openDatabase(path).close();
    open = openDatabase(path);
    const store = new MonitorStore(open, () => 5000);
    const updated = store.update('a'.repeat(22), { acceptedStatuses: [401] });
    expect(updated?.monitor).toMatchObject({ state: 'down', acceptedStatuses: [401] });
    expect(
      store.create({ name: 'New', url: 'https://example.org/', intervalSeconds: 60 }).monitor
        .acceptedStatuses,
    ).toEqual([]);
  });

  it('reads a damaged stored list as empty and drops entries that are not 4xx codes', () => {
    open = openDatabase(':memory:');
    const store = new MonitorStore(open, () => 5000);
    const { monitor } = store.create({
      name: 'x',
      url: 'https://example.com/',
      intervalSeconds: 60,
    });
    const read = (stored: string) => {
      open!
        .prepare('UPDATE monitors SET accepted_statuses = ? WHERE id = ?')
        .run(stored, monitor.id);
      return store.get(monitor.id)?.acceptedStatuses;
    };
    expect(read('not json')).toEqual([]);
    expect(read('')).toEqual([]);
    expect(read('{"401":true}')).toEqual([]);
    expect(read('null')).toEqual([]);
    expect(read('[401, 403]')).toEqual([401, 403]);
    expect(read('[401, 503, "403", 401.5, null]')).toEqual([401]);
  });
});
