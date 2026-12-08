import { createHmac } from 'node:crypto';
import { NetError, type NetworkAdapter } from '@site-doctor/core';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeNet } from '../../core/test/helpers/fake-net.js';
import { probesCsv } from '../src/http/monitors.js';
import { probeOnce } from '../src/monitoring/probe.js';
import { advance, summarize } from '../src/monitoring/state.js';
import { signature, validateWebhookUrl } from '../src/monitoring/webhooks.js';
import { fakeNet } from '../../core/test/helpers/fake-net.js';
import { auth, healthySite, testServer, type TestServer } from './helpers.js';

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

/** An adapter whose requests for `url` wait until `release()` (or until they are aborted). */
function gated(net: FakeNet, url: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const adapter: NetworkAdapter = {
    ...net,
    async http(request) {
      if (request.url === url) {
        await new Promise<void>((resolve, reject) => {
          const cancel = () => reject(new NetError('aborted', 'The request was cancelled.'));
          if (request.signal?.aborted === true) cancel();
          request.signal?.addEventListener('abort', cancel);
          void gate.then(resolve);
        });
      }
      return net.http(request);
    },
  };
  return { adapter, release: () => release() };
}

async function probeCount(s: TestServer, id: string): Promise<number> {
  const detail = (await s.app.inject({ url: `/api/monitors/${id}`, headers: auth })).json();
  const p = detail.summary.day.probes as Record<string, number>;
  return (p.up ?? 0) + (p.down ?? 0) + (p.unknown ?? 0) + (p.maintenance ?? 0);
}

describe('monitoring runner robustness', () => {
  it('probes through its own adapter, so scans cannot affect probe results', async () => {
    server = await testServer();
    await createMonitor(server);
    await server.runner!.tick();
    expect(server.monitorNet.calls).toContain('GET https://example.com/');
    expect(server.scanNet.calls).toEqual([]);
  });

  it('closes the old incident when the URL changes, so the next outage alerts again', async () => {
    server = await testServer();
    const { monitor } = await createMonitor(server);
    server.site.http!['https://example.com/'] = 'connect_refused';
    await step(server);
    await step(server);
    expect(server.webhooks.map((w) => w.event)).toEqual(['incident.opened']);

    server.site.http!['https://example.com/shop'] = { status: 200, headers: {} };
    const patched = await server.app.inject({
      method: 'PATCH',
      url: `/api/monitors/${monitor.id}`,
      headers: auth,
      payload: { url: 'https://example.com/shop' },
    });
    expect(patched.statusCode).toBe(200);
    expect(Object.keys(patched.json()).sort()).toEqual(['monitor', 'webhookSecret']);
    await step(server);
    const resolved = server.webhooks[1]!;
    expect(resolved.event).toBe('incident.resolved');
    // The incident was about the old address; the event says so.
    expect(JSON.parse(resolved.body).monitor.url).toBe('https://example.com/');

    server.site.http!['https://example.com/shop'] = { status: 503, headers: {} };
    await step(server);
    await step(server);
    expect(server.webhooks.map((w) => w.event)).toEqual([
      'incident.opened',
      'incident.resolved',
      'incident.opened',
    ]);
  });

  it('drops a result for a URL that was changed while the probe ran', async () => {
    let control!: ReturnType<typeof gated>;
    server = await testServer({}, undefined, {
      monitorAdapter: (net) => (control = gated(net, 'https://example.com/')).adapter,
    });
    const { monitor } = await createMonitor(server);
    server.site.http!['https://example.com/'] = 'connect_refused';
    const running = server.runner!.tick();
    await server.app.inject({
      method: 'PATCH',
      url: `/api/monitors/${monitor.id}`,
      headers: auth,
      payload: { url: 'https://example.com/shop' },
    });
    control.release();
    await running;
    expect(await probeCount(server, monitor.id)).toBe(0);
    const list = (await server.app.inject({ url: '/api/monitors', headers: auth })).json();
    expect(list.monitors[0]).toMatchObject({ state: 'pending', consecutiveDown: 0 });
  });

  it('keeps other monitors running while one probe is slow', async () => {
    let control!: ReturnType<typeof gated>;
    server = await testServer({}, undefined, {
      monitorAdapter: (net) => (control = gated(net, 'https://example.com/')).adapter,
    });
    const slow = await createMonitor(server);
    server.site.http!['https://example.com/fast'] = { status: 200, headers: {} };
    const fast = await createMonitor(server, { url: 'https://example.com/fast' });

    // Rounds run every few seconds in production; let each one's probes finish here too.
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
    const first = server.runner!.tick();
    await settle();
    for (let i = 0; i < 3; i += 1) {
      await step(server);
      await settle();
    }
    expect(await probeCount(server, fast.monitor.id)).toBe(4);
    // The slow monitor was not started a second time while its probe was still running.
    expect(server.monitorNet.calls.filter((c) => c === 'GET https://example.com/')).toHaveLength(0);
    control.release();
    await first;
    expect(await probeCount(server, slow.monitor.id)).toBe(1);
  });

  it('applies a shorter interval at once', async () => {
    server = await testServer();
    const { monitor } = await createMonitor(server, { intervalSeconds: 86_400 });
    await server.runner!.tick();
    await server.app.inject({
      method: 'PATCH',
      url: `/api/monitors/${monitor.id}`,
      headers: auth,
      payload: { intervalSeconds: 60 },
    });
    await step(server);
    expect(await probeCount(server, monitor.id)).toBe(2);
  });

  it('counts a probe that runs out of its overall deadline as down', async () => {
    server = await testServer({}, undefined, {
      monitorAdapter: (net) => gated(net, 'https://example.com/').adapter,
      probeDeadlineMs: 20,
    });
    const { monitor } = await createMonitor(server);
    await server.runner!.tick();
    const csv = await server.app.inject({
      url: `/api/monitors/${monitor.id}/export?format=json`,
      headers: auth,
    });
    expect(csv.json().probes[0]).toMatchObject({
      outcome: 'down',
      error: 'timeout:probe-deadline',
    });
  });
});

describe('accepted statuses', () => {
  const url = 'https://example.com/';

  async function probes(s: TestServer, id: string) {
    const response = await s.app.inject({
      url: `/api/monitors/${id}/export?format=json`,
      headers: auth,
    });
    return response.json().probes as {
      outcome: string;
      status: number | null;
      error: string | null;
    }[];
  }

  it('judges a 4xx as down unless the monitor lists it, and records the real status', async () => {
    const judge = async (status: number, accepted: number[]) => {
      const site = healthySite();
      site.http![url] = { status, headers: {} };
      return probeOnce(
        fakeNet(site),
        url,
        new AbortController().signal,
        () => new Date('2026-12-08T12:00:00Z'),
        accepted,
      );
    };
    expect(await judge(401, [])).toMatchObject({ outcome: 'down', status: 401, error: 'http_401' });
    expect(await judge(401, [401])).toMatchObject({ outcome: 'up', status: 401, error: null });
    expect(await judge(401, [403, 401])).toMatchObject({ outcome: 'up', status: 401, error: null });
    expect(await judge(403, [401])).toMatchObject({
      outcome: 'down',
      status: 403,
      error: 'http_403',
    });
    expect(await judge(404, [401])).toMatchObject({ outcome: 'down', status: 404 });
    // Whatever the stored list says, a server error is never accepted.
    expect(await judge(503, [503])).toMatchObject({
      outcome: 'down',
      status: 503,
      error: 'http_503',
    });
  });

  it('keeps a password-protected page down by default and up when 401 is accepted', async () => {
    server = await testServer();
    server.site.http![url] = { status: 401, headers: {} };
    const plain = await createMonitor(server);
    const accepting = await createMonitor(server, {
      name: 'Behind a password',
      acceptedStatuses: [401],
    });
    await server.runner!.tick();
    await step(server);
    await step(server);

    expect((await probes(server, plain.monitor.id)).at(-1)).toMatchObject({
      outcome: 'down',
      status: 401,
      error: 'http_401',
    });
    expect(await probes(server, accepting.monitor.id)).toEqual(
      Array.from({ length: 3 }, () => ({
        at: expect.any(String),
        outcome: 'up',
        maintenance: false,
        attempts: 1,
        status: 401,
        error: null,
        ttfbMs: expect.any(Number),
        totalMs: expect.any(Number),
      })),
    );
    const list = (await server.app.inject({ url: '/api/monitors', headers: auth })).json();
    const states = Object.fromEntries(
      list.monitors.map((m: { id: string; state: string }) => [m.id, m.state]),
    );
    expect(states).toEqual({ [plain.monitor.id]: 'down', [accepting.monitor.id]: 'up' });
    // Only the monitor that does not accept 401 opened an incident.
    expect(server.webhooks.map((w) => JSON.parse(w.body).monitor.id)).toEqual([plain.monitor.id]);
  });

  it('keeps a 403 down when only 401 is accepted', async () => {
    server = await testServer();
    server.site.http![url] = { status: 403, headers: {} };
    const { monitor } = await createMonitor(server, { acceptedStatuses: [401] });
    await server.runner!.tick();
    await step(server);
    expect((await probes(server, monitor.id)).at(-1)).toMatchObject({
      outcome: 'down',
      status: 403,
      error: 'http_403',
    });
    expect(server.webhooks.map((w) => w.event)).toEqual(['incident.opened']);
  });

  it('does not reset the state or close the incident when the list is changed', async () => {
    server = await testServer();
    server.site.http![url] = { status: 401, headers: {} };
    const { monitor } = await createMonitor(server);
    await step(server);
    await step(server);
    expect(server.webhooks.map((w) => w.event)).toEqual(['incident.opened']);

    const patched = await server.app.inject({
      method: 'PATCH',
      url: `/api/monitors/${monitor.id}`,
      headers: auth,
      payload: { acceptedStatuses: [401] },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().monitor).toMatchObject({
      state: 'down',
      consecutiveDown: 2,
      acceptedStatuses: [401],
    });
    const detail = (
      await server.app.inject({ url: `/api/monitors/${monitor.id}`, headers: auth })
    ).json();
    expect(detail.openIncident).not.toBeNull();
    expect(server.webhooks.map((w) => w.event)).toEqual(['incident.opened']);

    // The next probes judge with the new list and recover the monitor the usual way.
    await step(server);
    expect(server.webhooks.map((w) => w.event)).toEqual(['incident.opened']);
    await step(server);
    expect(server.webhooks.map((w) => w.event)).toEqual(['incident.opened', 'incident.resolved']);
    expect(
      (await server.app.inject({ url: `/api/monitors/${monitor.id}`, headers: auth })).json()
        .monitor.state,
    ).toBe('up');
  });
});

describe('accepted statuses API', () => {
  const create = (s: TestServer, payload: Record<string, unknown>) =>
    s.app.inject({
      method: 'POST',
      url: '/api/monitors',
      headers: auth,
      payload: { name: 'x', url: 'https://example.com/', intervalSeconds: 60, ...payload },
    });
  const patch = (s: TestServer, id: string, payload: Record<string, unknown>) =>
    s.app.inject({
      method: 'PATCH',
      url: `/api/monitors/${id}`,
      headers: auth,
      payload,
    });

  it('defaults to an empty list and returns the field in every monitor representation', async () => {
    server = await testServer();
    const created = await create(server, {});
    expect(created.statusCode).toBe(201);
    expect(created.json().monitor.acceptedStatuses).toEqual([]);
    const { id } = created.json().monitor as { id: string };

    const withList = await create(server, { acceptedStatuses: [401, 403] });
    expect(withList.statusCode).toBe(201);
    expect(withList.json().monitor.acceptedStatuses).toEqual([401, 403]);

    const list = (await server.app.inject({ url: '/api/monitors', headers: auth })).json();
    expect(list.monitors.map((m: { acceptedStatuses: number[] }) => m.acceptedStatuses)).toEqual([
      [],
      [401, 403],
    ]);
    const detail = (await server.app.inject({ url: `/api/monitors/${id}`, headers: auth })).json();
    expect(detail.monitor.acceptedStatuses).toEqual([]);
  });

  it('changes the list with PATCH, leaves it alone for other edits, and clears it with []', async () => {
    server = await testServer();
    const { monitor } = (await create(server, { acceptedStatuses: [401] })).json();

    const renamed = await patch(server, monitor.id, { name: 'Renamed' });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().monitor).toMatchObject({ name: 'Renamed', acceptedStatuses: [401] });

    const changed = await patch(server, monitor.id, { acceptedStatuses: [403, 429] });
    expect(changed.json().monitor.acceptedStatuses).toEqual([403, 429]);
    expect(
      (await server.app.inject({ url: `/api/monitors/${monitor.id}`, headers: auth })).json()
        .monitor.acceptedStatuses,
    ).toEqual([403, 429]);

    const cleared = await patch(server, monitor.id, { acceptedStatuses: [] });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().monitor.acceptedStatuses).toEqual([]);
  });

  it('refuses codes outside 400 to 499, non-integers, duplicates and long lists', async () => {
    server = await testServer();
    const { monitor } = (await create(server, {})).json();
    const refused = [
      [399],
      [500],
      [200],
      [0],
      [-401],
      [401.5],
      ['abc'],
      [null],
      [401, 401],
      [401, 403, 401],
      [400, 401, 402, 403, 404, 405, 406, 407, 408, 409, 410],
    ];
    for (const acceptedStatuses of refused) {
      const body = { acceptedStatuses };
      for (const response of [await create(server, body), await patch(server, monitor.id, body)]) {
        expect(response.statusCode, JSON.stringify(acceptedStatuses)).toBe(400);
        expect(response.json().message).toContain('acceptedStatuses');
      }
    }
    // Exactly ten distinct codes at both ends of the range are fine.
    const ten = [400, 401, 402, 403, 404, 405, 406, 407, 408, 499];
    expect((await create(server, { acceptedStatuses: ten })).statusCode).toBe(201);
    // A refused change left the stored list untouched.
    expect(
      (await server.app.inject({ url: `/api/monitors/${monitor.id}`, headers: auth })).json()
        .monitor.acceptedStatuses,
    ).toEqual([]);
  });

  it('still refuses unknown fields', async () => {
    server = await testServer();
    expect((await create(server, { acceptedStatus: [401] })).statusCode).toBe(400);
  });
});
