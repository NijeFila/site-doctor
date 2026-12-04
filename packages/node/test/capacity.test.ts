import net from 'node:net';
import type { ServerResponse } from 'node:http';
import type { HttpRequest } from '@site-doctor/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { netError, testAdapter } from './helpers/adapter.js';
import { startFakeDns, type FakeDns } from './helpers/fake-dns.js';
import { freePort, startHttpServer, type TestServer } from './helpers/servers.js';

let dns: FakeDns;
let site: TestServer;
const held: ServerResponse[] = [];

beforeAll(async () => {
  dns = await startFakeDns();
  for (const name of ['hold.example', 'a.example', 'b.example', 'down.example', 'up.example']) {
    dns.addresses(name, '127.0.0.1');
  }
  site = await startHttpServer((request, response) => {
    if (request.url === '/hold') held.push(response);
    else response.end('ok');
  });
});

afterAll(async () => {
  await site.close();
  await dns.close();
});

function releaseHeld(): void {
  for (const response of held.splice(0)) response.end('released');
}

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i += 1)
    await new Promise((resolve) => setTimeout(resolve, 5));
  expect(condition()).toBe(true);
}

const get = (host: string, path = '/', port = site.port, timeoutMs = 3000): HttpRequest => ({
  url: `http://${host}:${port}${path}`,
  method: 'GET',
  maxBodyBytes: 1024,
  timeoutMs,
});

describe('global concurrency', () => {
  it('queues up to maxQueue requests and rejects the rest with queue-full', async () => {
    const adapter = testAdapter(dns, [site.port], {
      limits: { maxConcurrent: 1, maxQueue: 1, perHostPerMinute: 1000 },
    });
    const first = adapter.http(get('hold.example', '/hold'));
    await until(() => held.length === 1);
    const second = adapter.http(get('hold.example', '/hold'));

    const third = await netError(adapter.http(get('hold.example', '/hold')));
    expect(third.code).toBe('capacity');
    expect(third.detail).toBe('queue-full');

    releaseHeld();
    await until(() => held.length === 1);
    releaseHeld();
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    adapter.close();
  });

  it('gives up waiting in the queue after the request timeout', async () => {
    const adapter = testAdapter(dns, [site.port], {
      limits: { maxConcurrent: 1, maxQueue: 5, perHostPerMinute: 1000 },
    });
    const first = adapter.http(get('hold.example', '/hold'));
    await until(() => held.length === 1);
    const started = performance.now();
    const error = await netError(adapter.http(get('hold.example', '/', site.port, 150)));
    expect(error.code).toBe('capacity');
    expect(error.detail).toBe('queue-timeout');
    expect(performance.now() - started).toBeLessThan(400);
    releaseHeld();
    await first;
    adapter.close();
  });

  it('does not blame the target when queueing used most of the budget', async () => {
    const adapter = testAdapter(dns, [site.port], {
      limits: { maxConcurrent: 1, maxQueue: 5, perHostPerMinute: 1000 },
    });
    const first = adapter.http(get('hold.example', '/hold'));
    await until(() => held.length === 1);
    // Admitted after ~300 of 500 ms, then the server stalls: the request ran for less than
    // half its budget, so the timeout is ours (capacity), not the site's.
    const second = netError(adapter.http(get('hold.example', '/hold', site.port, 500)));
    setTimeout(() => held.shift()?.end('released'), 300);
    const error = await second;
    expect(error.code).toBe('capacity');
    expect(error.detail).toBe('queue-timeout');
    await first;
    releaseHeld();
    adapter.close();
  });

  it('gives the rate token back when the request is refused before it runs', async () => {
    const adapter = testAdapter(dns, [site.port], {
      limits: { maxConcurrent: 1, maxQueue: 0, perHostPerMinute: 2 },
    });
    const first = adapter.http(get('hold.example', '/hold'));
    await until(() => held.length === 1);
    expect((await netError(adapter.http(get('hold.example')))).detail).toBe('queue-full');
    releaseHeld();
    await first;
    expect((await adapter.http(get('hold.example'))).status).toBe(200);
    expect((await netError(adapter.http(get('hold.example')))).detail).toBe('host-rate');
    adapter.close();
  });

  it('rejects queued requests when the adapter closes', async () => {
    const adapter = testAdapter(dns, [site.port], {
      limits: { maxConcurrent: 1, maxQueue: 5, perHostPerMinute: 1000 },
    });
    const first = adapter.http(get('hold.example', '/hold'));
    await until(() => held.length === 1);
    const queued = adapter.http(get('hold.example', '/'));
    adapter.close();
    expect((await netError(queued)).code).toBe('aborted');
    expect((await netError(adapter.http(get('hold.example')))).code).toBe('aborted');
    releaseHeld();
    await first;
  });
});

describe('per-host rate limit', () => {
  it('allows perHostPerMinute requests per hostname and refills over time', async () => {
    let now = 1_000_000;
    const adapter = testAdapter(dns, [site.port], {
      limits: { perHostPerMinute: 2 },
      now: () => now,
    });
    await adapter.http(get('a.example'));
    await adapter.http(get('a.example'));
    const before = site.connections;
    const limited = await netError(adapter.http(get('a.example')));
    expect(limited.code).toBe('capacity');
    expect(limited.detail).toBe('host-rate');
    expect(site.connections).toBe(before);

    // Other hostnames have their own bucket.
    expect((await adapter.http(get('b.example'))).status).toBe(200);

    // TLS handshakes draw from the same bucket.
    expect(
      (await netError(adapter.tls({ hostname: 'a.example', port: site.port, timeoutMs: 1000 })))
        .detail,
    ).toBe('host-rate');

    now += 30_000; // half a minute: one token back
    expect((await adapter.http(get('a.example'))).status).toBe(200);
    expect((await netError(adapter.http(get('a.example')))).detail).toBe('host-rate');
    adapter.close();
  });
});

describe('circuit breaker', () => {
  it('opens after consecutive connect failures, fails fast, and closes after a success', async () => {
    let now = 5_000_000;
    const port = await freePort();
    const adapter = testAdapter(dns, [port, site.port], {
      limits: { perHostPerMinute: 1000 },
      circuitBreaker: { failureThreshold: 2, cooldownMs: 10_000 },
      now: () => now,
    });
    const connect = vi.spyOn(net, 'connect');

    for (let i = 0; i < 2; i += 1) {
      expect((await netError(adapter.http(get('down.example', '/', port)))).code).toBe(
        'connect_refused',
      );
    }
    connect.mockClear();
    const open = await netError(adapter.http(get('down.example', '/', port)));
    expect(open.code).toBe('capacity');
    expect(open.detail).toBe('circuit-open');
    expect(connect).not.toHaveBeenCalled();

    // Other hosts are unaffected.
    expect((await adapter.http(get('up.example'))).status).toBe(200);

    // After the cooldown exactly one attempt goes through; failing again reopens at once.
    now += 10_000;
    connect.mockClear();
    const probes = await Promise.all(
      [1, 2, 3].map(async () => netError(adapter.http(get('down.example', '/', port)))),
    );
    expect(probes.map((error) => error.code).sort()).toEqual([
      'capacity',
      'capacity',
      'connect_refused',
    ]);
    expect(connect).toHaveBeenCalledTimes(1);
    expect((await netError(adapter.http(get('down.example', '/', port)))).detail).toBe(
      'circuit-open',
    );

    // A success after the next cooldown closes the circuit completely.
    now += 10_000;
    const revived = await startHttpServer(
      (_request, response) => response.end('back'),
      '127.0.0.1',
      port,
    );
    try {
      expect((await adapter.http(get('down.example', '/', port))).status).toBe(200);
    } finally {
      await revived.close();
    }
    expect((await netError(adapter.http(get('down.example', '/', port)))).code).toBe(
      'connect_refused',
    );
    expect((await netError(adapter.http(get('down.example', '/', port)))).code).toBe(
      'connect_refused',
    );
    expect((await netError(adapter.http(get('down.example', '/', port)))).detail).toBe(
      'circuit-open',
    );
    adapter.close();
  });
});
