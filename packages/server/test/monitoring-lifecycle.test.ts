import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../src/db.js';
import { parseTime } from '../src/http/monitors.js';
import type { ProbeResult } from '../src/monitoring/probe.js';
import { MonitorRunner } from '../src/monitoring/runner.js';
import { summarize } from '../src/monitoring/state.js';
import { MonitorStore } from '../src/monitoring/store.js';
import { fakeNet } from '../../core/test/helpers/fake-net.js';
import { auth, healthySite, testServer, type TestServer } from './helpers.js';

const MINUTE = 60_000;
const HOUR = 3_600_000;

let server: TestServer | undefined;
afterEach(async () => {
  await server?.app.close();
  server = undefined;
});

async function createMonitor(s: TestServer) {
  const response = await s.app.inject({
    method: 'POST',
    url: '/api/monitors',
    headers: auth,
    payload: {
      name: 'Example',
      url: 'https://example.com/',
      intervalSeconds: 60,
      webhookUrl: 'https://hooks.example.net/site-doctor',
    },
  });
  expect(response.statusCode).toBe(201);
  return (response.json() as { monitor: { id: string } }).monitor;
}

async function step(s: TestServer): Promise<void> {
  s.clock.now += MINUTE;
  await s.runner!.tick();
}

/** Creates a monitor and lets it go down, so an incident is open. */
async function downMonitor(s: TestServer) {
  const monitor = await createMonitor(s);
  s.site.http!['https://example.com/'] = 'connect_refused';
  await step(s);
  await step(s);
  expect(s.webhooks.map((w) => w.event)).toEqual(['incident.opened']);
  return monitor;
}

describe('ending monitoring of a site that is down', () => {
  it('resolves the open incident when the monitor is disabled, and alerts again later', async () => {
    server = await testServer();
    const monitor = await downMonitor(server);
    const patch = (enabled: boolean) =>
      server!.app.inject({
        method: 'PATCH',
        url: `/api/monitors/${monitor.id}`,
        headers: auth,
        payload: { enabled },
      });
    expect((await patch(false)).statusCode).toBe(200);
    await server.runner!.deliverPending();
    expect(server.webhooks.map((w) => w.event)).toEqual(['incident.opened', 'incident.resolved']);
    const detail = (
      await server.app.inject({ url: `/api/monitors/${monitor.id}`, headers: auth })
    ).json();
    expect(detail.openIncident).toBeNull();

    expect((await patch(true)).statusCode).toBe(200);
    await step(server);
    await step(server);
    expect(server.webhooks.map((w) => w.event)).toEqual([
      'incident.opened',
      'incident.resolved',
      'incident.opened',
    ]);
  });

  it('tells the receiver the incident is over before a monitor is deleted', async () => {
    server = await testServer();
    const monitor = await downMonitor(server);
    const deleted = await server.app.inject({
      method: 'DELETE',
      url: `/api/monitors/${monitor.id}`,
      headers: auth,
    });
    expect(deleted.statusCode).toBe(204);
    expect(server.webhooks.map((w) => w.event)).toEqual(['incident.opened', 'incident.resolved']);
  });
});

describe('webhook delivery order', () => {
  it('never delivers a later event of a monitor before an earlier one', async () => {
    server = await testServer();
    await createMonitor(server);
    server.failWebhooks.value = true;
    server.site.http!['https://example.com/'] = 'connect_refused';
    await step(server);
    await step(server); // opened; the first attempt fails, retry in 1 minute
    await step(server); // the retry fails too, next one in 5 minutes
    server.site.http!['https://example.com/'] = { status: 200, headers: {} };
    await step(server);
    await step(server); // resolved while the receiver is still down
    server.failWebhooks.value = false;
    for (let i = 0; i < 8; i += 1) await step(server);
    expect(server.webhooks.map((w) => w.event)).toEqual(['incident.opened', 'incident.resolved']);
  });

  it('does not let one slow receiver hold back other monitors', async () => {
    const clock = { now: Date.parse('2026-12-04T12:00:00Z') };
    const store = new MonitorStore(openDatabase(':memory:'), () => clock.now);
    for (const name of ['slow', 'fast'])
      store.create({
        name,
        url: 'https://example.com/',
        intervalSeconds: 60,
        failThreshold: 1,
        webhookUrl: `https://${name}.example.net/`,
      });
    const site = healthySite();
    site.http!['https://example.com/'] = 'connect_refused';
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const delivered: string[] = [];
    const runner = new MonitorRunner({
      store,
      adapter: fakeNet(site),
      sendWebhook: async (request) => {
        if (request.url.includes('slow')) await gate;
        delivered.push(request.url);
      },
      retryDelayMs: 0,
      canaryResolvers: ['1.1.1.1'],
      rawRetentionDays: 30,
      rollupRetentionDays: 400,
      now: () => clock.now,
      sleep: async () => undefined,
      jitter: () => 0,
    });
    const round = runner.tick();
    await vi.waitFor(() => expect(delivered).toEqual(['https://fast.example.net/']));
    release();
    await round;
    expect(delivered).toEqual(['https://fast.example.net/', 'https://slow.example.net/']);
  });
});

describe('monitor scheduling', () => {
  it('keeps a fixed cadence instead of adding jitter and lateness to every run', () => {
    const clock = { now: Date.parse('2026-12-04T12:00:00Z') };
    const store = new MonitorStore(openDatabase(':memory:'), () => clock.now);
    const { monitor } = store.create({
      name: 'x',
      url: 'https://example.com/',
      intervalSeconds: 60,
    });
    const jitter = () => 3_000;
    const start = clock.now;
    let runs = 0;
    // Ticks every 5 seconds for an hour, as the runner does.
    for (; clock.now < start + HOUR; clock.now += 5_000)
      runs += store.claimDue(10, jitter).filter((m) => m.id === monitor.id).length;
    expect(runs).toBe(60);
  });
});

describe('summary windows', () => {
  const result = (outcome: ProbeResult['outcome']): ProbeResult => ({
    outcome,
    status: outcome === 'up' ? 200 : null,
    error: outcome === 'up' ? null : 'connect_refused',
    ttfbMs: outcome === 'up' ? 100 : null,
    totalMs: 120,
  });
  const counters = { state: 'up' as const, consecutiveDown: 0, consecutiveUp: 1 };

  it('counts only probes inside the requested window, not whole hours around it', () => {
    const base = Date.parse('2026-12-04T11:00:00Z');
    const clock = { now: base };
    const store = new MonitorStore(openDatabase(':memory:'), () => clock.now);
    const { monitor } = store.create({
      name: 'x',
      url: 'https://example.com/',
      intervalSeconds: 60,
    });
    store.recordProbe(monitor.id, base + 5 * MINUTE, result('down'), 2, false, counters);
    store.recordProbe(monitor.id, base + 50 * MINUTE, result('up'), 1, false, counters);
    store.recordProbe(monitor.id, base + HOUR + 10 * MINUTE, result('up'), 1, false, counters);
    store.recordProbe(monitor.id, base + HOUR + 40 * MINUTE, result('down'), 2, false, counters);

    const from = base + 30 * MINUTE;
    const to = base + HOUR + 30 * MINUTE;
    const summary = summarize(store.windowRollups(monitor.id, from, to), from, to, 60, base);
    expect(summary.probes).toMatchObject({ up: 2, down: 0 });
    expect(summary.ttfbAvgMs).toBe(100);
  });
});

describe('runner failures', () => {
  it('logs a failed round instead of rejecting, and does nothing after stop', async () => {
    const clock = { now: Date.parse('2026-12-04T12:00:00Z') };
    const db = openDatabase(':memory:');
    const store = new MonitorStore(db, () => clock.now);
    const logged: string[] = [];
    let sent = 0;
    const runner = new MonitorRunner({
      store,
      adapter: fakeNet(healthySite()),
      sendWebhook: async () => {
        sent += 1;
      },
      retryDelayMs: 0,
      canaryResolvers: ['1.1.1.1'],
      rawRetentionDays: 30,
      rollupRetentionDays: 400,
      now: () => clock.now,
      jitter: () => 0,
      log: (message) => logged.push(message),
    });
    db.close();
    await expect(runner.tick()).resolves.toBeUndefined();
    expect(logged).toContain('monitoring round failed');

    await runner.stop();
    await runner.tick();
    expect(sent).toBe(0);
  });
});

describe('times in requests', () => {
  it('reads a time without an offset as UTC, whatever the server time zone', () => {
    expect(parseTime('2026-12-20T02:00')).toBe(Date.parse('2026-12-20T02:00:00Z'));
    expect(parseTime('2026-12-20T02:00:00.5')).toBe(Date.parse('2026-12-20T02:00:00.500Z'));
    expect(parseTime('2026-12-20T02:00+01:00')).toBe(Date.parse('2026-12-20T01:00:00Z'));
    expect(parseTime('1797732000000')).toBe(1797732000000);
    expect(parseTime('soon')).toBeNaN();
  });
});

describe('probe export', () => {
  it('says when the export was cut short', async () => {
    server = await testServer();
    const monitor = await createMonitor(server);
    await server.runner!.tick();
    const full = await server.app.inject({
      url: `/api/monitors/${monitor.id}/export`,
      headers: auth,
    });
    expect(full.json()).toMatchObject({ truncated: false });
    expect(full.headers['site-doctor-truncated']).toBeUndefined();
  });
});
