import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { probesCsv } from '../src/http/monitors.js';
import { advance, summarize } from '../src/monitoring/state.js';
import { signature, validateWebhookUrl } from '../src/monitoring/webhooks.js';
import { auth, testServer, type TestServer } from './helpers.js';

const MINUTE = 60_000;

let server: TestServer | undefined;
afterEach(async () => {
  await server?.app.close();
  server = undefined;
});

async function createMonitor(s: TestServer, extra: Record<string, unknown> = {}) {
  const response = await s.app.inject({
    method: 'POST',
    url: '/api/monitors',
    headers: auth,
    payload: {
      name: 'Example',
      url: 'https://example.com/',
      intervalSeconds: 60,
      webhookUrl: 'https://hooks.example.net/site-doctor',
      ...extra,
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json() as { monitor: { id: string }; webhookSecret: string };
}

/** Advances the clock one interval and runs one scheduling round. */
async function step(s: TestServer): Promise<void> {
  s.clock.now += MINUTE;
  await s.runner!.tick();
}

describe('monitor state machine', () => {
  const thresholds = { failThreshold: 2, recoverThreshold: 2 };
  const fresh = { state: 'pending' as const, consecutiveDown: 0, consecutiveUp: 0 };

  it('opens after consecutive failures and resolves after consecutive successes', () => {
    let s = advance(fresh, 'down', false, thresholds);
    expect(s).toMatchObject({ state: 'pending', change: null });
    s = advance(s, 'down', false, thresholds);
    expect(s).toMatchObject({ state: 'down', change: 'opened' });
    s = advance(s, 'up', false, thresholds);
    expect(s).toMatchObject({ state: 'down', change: null });
    s = advance(s, 'up', false, thresholds);
    expect(s).toMatchObject({ state: 'up', change: 'resolved' });
  });

  it('ignores probes we could not judge and failures during maintenance', () => {
    const once = advance({ ...fresh, state: 'up' }, 'down', false, thresholds);
    expect(advance(once, 'unknown', false, thresholds)).toMatchObject({
      consecutiveDown: 1,
      change: null,
    });
    expect(advance(once, 'down', true, thresholds)).toMatchObject({
      consecutiveDown: 1,
      change: null,
    });
  });

  it('computes availability from judged probes only and reports coverage', () => {
    const hour = Date.parse('2026-12-01T00:00:00Z');
    const rollups = [
      { hour: '', up: 50, down: 5, unknown: 5, maintenance: 0, ttfbAvg: 100, ttfbMax: 300 },
      { hour: '', up: 0, down: 0, unknown: 0, maintenance: 60, ttfbAvg: null, ttfbMax: null },
    ];
    const summary = summarize(rollups, hour, hour + 3 * 3_600_000, 60, 0);
    expect(summary.availability).toBeCloseTo(50 / 55);
    expect(summary.probes).toMatchObject({ expected: 180, missing: 60, maintenance: 60 });
    expect(summary.coverage).toBeCloseTo(55 / 120);
    expect(summarize([], hour, hour + 3_600_000, 60, 0).availability).toBeNull();
  });
});

describe('monitoring runner', () => {
  it('opens one incident, sends signed webhooks once, and resolves on recovery', async () => {
    server = await testServer();
    const { monitor, webhookSecret } = await createMonitor(server);
    await server.runner!.tick();
    server.site.http!['https://example.com/'] = 'connect_refused';
    await step(server);
    expect(server.webhooks).toHaveLength(0);
    await step(server);
    await step(server); // still down: no second incident, no second webhook
    expect(server.webhooks.map((w) => w.event)).toEqual(['incident.opened']);
    const sent = server.webhooks[0]!;
    expect(sent.secret).toBe(webhookSecret);
    expect(JSON.parse(sent.body)).toMatchObject({
      event: 'incident.opened',
      monitor: { id: monitor.id },
      incident: { error: 'connect_refused' },
    });

    server.site.http!['https://example.com/'] = { status: 200, headers: {} };
    await step(server);
    await step(server);
    expect(server.webhooks.map((w) => w.event)).toEqual(['incident.opened', 'incident.resolved']);

    const detail = (
      await server.app.inject({ url: `/api/monitors/${monitor.id}`, headers: auth })
    ).json();
    expect(detail.openIncident).toBeNull();
    expect(detail.summary.day.probes).toMatchObject({ up: 3, down: 3 });
  });

  it('treats failures as unknown when the canary shows our own network is down', async () => {
    server = await testServer();
    await createMonitor(server);
    server.site.http!['https://example.com/'] = 'connect_timeout';
    server.site.dns!.com = { NS: 'timeout' };
    for (let i = 0; i < 4; i += 1) await step(server);
    expect(server.webhooks).toHaveLength(0);
    const list = (await server.app.inject({ url: '/api/monitors', headers: auth })).json();
    expect(list.monitors[0].state).toBe('unknown');
  });

  it('does not open incidents during maintenance', async () => {
    server = await testServer();
    const { monitor } = await createMonitor(server);
    const start = new Date(server.clock.now).toISOString();
    const end = new Date(server.clock.now + 30 * MINUTE).toISOString();
    const window = await server.app.inject({
      method: 'POST',
      url: `/api/monitors/${monitor.id}/maintenance`,
      headers: auth,
      payload: { startsAt: start, endsAt: end, note: 'Server move' },
    });
    expect(window.statusCode).toBe(201);
    server.site.http!['https://example.com/'] = { status: 502, headers: {} };
    for (let i = 0; i < 4; i += 1) await step(server);
    expect(server.webhooks).toHaveLength(0);
    const history = (
      await server.app.inject({ url: `/api/monitors/${monitor.id}/history`, headers: auth })
    ).json();
    expect(history.summary.probes.maintenance).toBe(4);
    expect(history.summary.availability).toBeNull();
    expect(history.maintenance[0].note).toBe('Server move');
  });

  it('retries failed webhook deliveries with backoff', async () => {
    server = await testServer();
    await createMonitor(server);
    server.failWebhooks.value = true;
    server.site.http!['https://example.com/'] = 'connect_refused';
    await step(server);
    await step(server); // incident opens; the first delivery attempt fails
    server.failWebhooks.value = false;
    await server.runner!.deliverPending();
    expect(server.webhooks).toHaveLength(0); // the retry is not due yet
    await step(server); // one minute later the retry goes out
    expect(server.webhooks.map((w) => w.event)).toEqual(['incident.opened']);
  });

  it('records deployment events and exports probes as CSV', async () => {
    server = await testServer();
    const { monitor } = await createMonitor(server, { webhookUrl: null });
    await server.runner!.tick();
    const event = await server.app.inject({
      method: 'POST',
      url: `/api/monitors/${monitor.id}/events`,
      headers: auth,
      payload: { kind: 'deployment', note: 'v2.3' },
    });
    expect(event.statusCode).toBe(201);
    const csv = await server.app.inject({
      url: `/api/monitors/${monitor.id}/export?format=csv`,
      headers: auth,
    });
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.split('\n')[0]).toBe(
      'at,outcome,maintenance,attempts,status,error,ttfb_ms,total_ms',
    );
    expect(csv.body).toContain(',up,false,1,200,');
  });
});

describe('monitor API safety', () => {
  it('requires the admin token and validates URLs and webhooks', async () => {
    server = await testServer();
    expect((await server.app.inject('/api/monitors')).statusCode).toBe(401);
    expect(
      (
        await server.app.inject({
          url: '/api/monitors',
          headers: { authorization: 'Bearer wrong' },
        })
      ).statusCode,
    ).toBe(401);
    const bad = async (payload: Record<string, unknown>) =>
      (
        await server!.app.inject({
          method: 'POST',
          url: '/api/monitors',
          headers: auth,
          payload: { name: 'x', url: 'https://example.com/', intervalSeconds: 60, ...payload },
        })
      ).statusCode;
    expect(await bad({ url: 'http://127.0.0.1/' })).toBe(400);
    expect(await bad({ intervalSeconds: 31 })).toBe(400);
    expect(await bad({ webhookUrl: 'http://hooks.example.net/' })).toBe(400);
    expect(await bad({ webhookUrl: 'https://hooks.example.net:8443/' })).toBe(400);
    expect(await bad({ webhookUrl: 'https://user:pass@hooks.example.net/' })).toBe(400);
  });

  it('signs payloads verifiably and neutralises spreadsheet formulas in CSV', () => {
    const expected = createHmac('sha256', 's3cret').update('1700000000.{}').digest('hex');
    expect(signature('s3cret', '1700000000', '{}')).toBe(`sha256=${expected}`);
    expect(validateWebhookUrl('https://hooks.example.net/x#frag')).toBe(
      'https://hooks.example.net/x',
    );
    const csv = probesCsv([
      {
        at: 't',
        outcome: 'down',
        maintenance: false,
        attempts: 2,
        status: null,
        error: '=HYPERLINK("x")',
        ttfbMs: null,
        totalMs: 5,
      },
    ]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});
