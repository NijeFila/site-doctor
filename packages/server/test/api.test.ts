import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { Report } from '@site-doctor/core';
import { loadConfig, ConfigError } from '../src/config.js';
import { auth, ndjson, testServer, type TestServer } from './helpers.js';

let server: TestServer | undefined;
afterEach(async () => {
  await server?.app.close();
  server = undefined;
});

describe('scan API', () => {
  it('streams results as NDJSON and stores the report under a random ID', async () => {
    server = await testServer();
    const response = await server.app.inject({
      method: 'POST',
      url: '/api/scans',
      payload: { target: 'example.com', checks: ['http.'] },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/x-ndjson');
    const events = ndjson(response.body);
    expect(events[0]?.type).toBe('started');
    expect(events.filter((e) => e.type === 'result').length).toBeGreaterThan(1);
    const finished = events.at(-1) as { type: string; report: Report; storedAs: string };
    expect(finished.type).toBe('finished');
    expect(finished.storedAs).toMatch(/^[A-Za-z0-9_-]{22}$/);

    const stored = await server.app.inject(`/api/reports/${finished.storedAs}?lang=sr`);
    expect(stored.statusCode).toBe(200);
    expect((stored.json() as Report).results[0]?.title).toBe('Sajt odgovara');
    const markdown = await server.app.inject(`/api/reports/${finished.storedAs}?format=markdown`);
    expect(markdown.body).toContain('# Site Doctor report for https://example.com/');
    expect((await server.app.inject('/api/reports/AAAAAAAAAAAAAAAAAAAAAA')).statusCode).toBe(404);
  });

  it('accepts only the documented fields: no ports, headers, methods or destination overrides', async () => {
    server = await testServer();
    for (const extra of [
      { headers: { 'x-a': '1' } },
      { method: 'POST' },
      { connectTo: { 'example.com': '10.0.0.1' } },
      { port: 8443 },
    ]) {
      const response = await server.app.inject({
        method: 'POST',
        url: '/api/scans',
        payload: { target: 'example.com', ...extra },
      });
      expect(response.statusCode).toBe(400);
    }
    const unknownCheck = await server.app.inject({
      method: 'POST',
      url: '/api/scans',
      payload: { target: 'example.com', checks: ['http.respnse'] },
    });
    expect(unknownCheck.json()).toMatchObject({ error: 'unknown_checks' });
    const privateTarget = await server.app.inject({
      method: 'POST',
      url: '/api/scans',
      payload: { target: 'http://192.168.1.1/' },
    });
    expect(privateTarget.statusCode).toBe(400);
    const customPort = await server.app.inject({
      method: 'POST',
      url: '/api/scans',
      payload: { target: 'https://example.com:8443/' },
    });
    expect(customPort.statusCode).toBe(400);
  });

  it('limits scans per target across clients', async () => {
    server = await testServer({ SITE_DOCTOR_SCANS_PER_TARGET: '2' });
    const scanOnce = (ip: string) =>
      server!.app.inject({
        method: 'POST',
        url: '/api/scans',
        remoteAddress: ip,
        payload: { target: 'www.example.com', checks: ['http.reachability'] },
      });
    expect((await scanOnce('203.0.113.1')).statusCode).toBe(200);
    expect((await scanOnce('203.0.113.2')).statusCode).toBe(200);
    const third = await scanOnce('203.0.113.3');
    expect(third.statusCode).toBe(429);
    expect(third.json()).toMatchObject({ error: 'target_rate_limited' });
    expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
  });

  it("does not let a client over its own limit use up a domain's limit", async () => {
    server = await testServer({
      SITE_DOCTOR_SCANS_PER_HOUR: '1',
      SITE_DOCTOR_SCANS_PER_TARGET: '2',
    });
    const scanOnce = (ip: string, target: string) =>
      server!.app.inject({
        method: 'POST',
        url: '/api/scans',
        remoteAddress: ip,
        payload: { target, checks: ['http.reachability'] },
      });
    expect((await scanOnce('203.0.113.1', 'example.org')).statusCode).toBe(200);
    for (let i = 0; i < 3; i += 1) {
      const refused = await scanOnce('203.0.113.1', 'example.com');
      expect(refused.json()).toMatchObject({ error: 'rate_limited' });
    }
    expect((await scanOnce('203.0.113.2', 'example.com')).statusCode).toBe(200);
  });

  it('does not pile up listeners on a keep-alive connection', async () => {
    server = await testServer({
      SITE_DOCTOR_SCANS_PER_HOUR: '100',
      SITE_DOCTOR_SCANS_PER_TARGET: '100',
    });
    const sockets: Socket[] = [];
    server.app.server.on('connection', (socket: Socket) => sockets.push(socket));
    await server.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = server.app.server.address() as AddressInfo;
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    const scanOnce = () =>
      new Promise<void>((resolve, reject) => {
        const request = http.request(
          {
            host: '127.0.0.1',
            port,
            path: '/api/scans',
            method: 'POST',
            agent,
            headers: { 'content-type': 'application/json' },
          },
          (response) => {
            response.resume();
            response.on('end', () => resolve());
          },
        );
        request.on('error', reject);
        request.end(JSON.stringify({ target: 'example.com', checks: ['http.reachability'] }));
      });
    try {
      await scanOnce();
      const baseline = sockets[0]?.listenerCount('close') ?? 0;
      for (let i = 0; i < 5; i += 1) await scanOnce();
      expect(sockets).toHaveLength(1);
      expect(sockets[0]?.listenerCount('close')).toBe(baseline);
    } finally {
      agent.destroy();
    }
  });

  it('requires the token when scans are private', async () => {
    server = await testServer({ SITE_DOCTOR_SCAN_ACCESS: 'token' });
    const anonymous = await server.app.inject({
      method: 'POST',
      url: '/api/scans',
      payload: { target: 'example.com' },
    });
    expect(anonymous.statusCode).toBe(401);
    const withToken = await server.app.inject({
      method: 'POST',
      url: '/api/scans',
      headers: auth,
      payload: { target: 'example.com', checks: ['http.reachability'] },
    });
    expect(withToken.statusCode).toBe(200);
  });

  it('sends security headers and keeps API responses out of caches and search engines', async () => {
    server = await testServer();
    const response = await server.app.inject('/api/health');
    expect(response.json()).toMatchObject({ ok: true });
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-robots-tag']).toContain('noindex');
    expect(response.headers['strict-transport-security']).toBeUndefined();
  });

  it('compares snapshots without touching the network', async () => {
    server = await testServer();
    const take = async () =>
      (
        await server!.app.inject({
          method: 'POST',
          url: '/api/snapshots',
          payload: { target: 'example.com' },
        })
      ).json();
    const before = await take();
    server.site.http!['https://example.com/'] = { status: 503, headers: {} };
    server.clock.now += 3_600_000;
    const after = await take();
    const comparison = await server.app.inject({
      method: 'POST',
      url: '/api/compare',
      payload: { before, after, lang: 'sr' },
    });
    expect(comparison.statusCode).toBe(200);
    expect(comparison.json().counts.regression).toBeGreaterThan(0);
    const invalid = await server.app.inject({
      method: 'POST',
      url: '/api/compare',
      payload: { before, after: { schema: 'x' } },
    });
    expect(invalid.statusCode).toBe(400);

    // A crafted file far beyond what a real snapshot holds is refused before comparing.
    const bloated = structuredClone(after);
    bloated.dns['example.com'].TXT = {
      state: 'answer',
      values: Array.from({ length: 5000 }, (_, i) => `v${i}`),
      ttl: 300,
    };
    const refused = await server.app.inject({
      method: 'POST',
      url: '/api/compare',
      payload: { before, after: bloated },
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ error: 'invalid_snapshot' });
  });

  it('counts one IPv6 /64 as one client', async () => {
    server = await testServer({ SITE_DOCTOR_SCANS_PER_HOUR: '1' });
    const scanFrom = (ip: string, target: string) =>
      server!.app.inject({
        method: 'POST',
        url: '/api/scans',
        remoteAddress: ip,
        payload: { target, checks: ['http.reachability'] },
      });
    expect((await scanFrom('2001:db8:5:6::1', 'example.com')).statusCode).toBe(200);
    const sameNetwork = await scanFrom('2001:db8:5:6:a:b:c:d', 'example.org');
    expect(sameNetwork.statusCode).toBe(429);
    expect(sameNetwork.json()).toMatchObject({ error: 'rate_limited' });
    expect((await scanFrom('2001:db8:5:7::1', 'example.org')).statusCode).toBe(200);
  });
});

describe('configuration', () => {
  it('refuses weak tokens and inconsistent settings', () => {
    expect(() => loadConfig({ SITE_DOCTOR_ADMIN_TOKEN: 'short' })).toThrow(ConfigError);
    // A Bearer token is one word; a token with a space in it could never be sent.
    expect(() =>
      loadConfig({ SITE_DOCTOR_ADMIN_TOKEN: 'correct horse battery staple and more words' }),
    ).toThrow(ConfigError);
    expect(() => loadConfig({ SITE_DOCTOR_SCAN_ACCESS: 'token' })).toThrow(ConfigError);
    expect(() => loadConfig({ SITE_DOCTOR_MONITORING: 'true' })).toThrow(ConfigError);
    expect(loadConfig({}).monitoring.enabled).toBe(false);
    expect(loadConfig({}).host).toBe('127.0.0.1');
  });

  it('does not expose monitoring without a token', async () => {
    server = await testServer({ SITE_DOCTOR_ADMIN_TOKEN: '', SITE_DOCTOR_MONITORING: 'false' });
    expect((await server.app.inject('/api/monitors')).statusCode).toBe(404);
  });
});

describe('static UI', () => {
  it('serves built files with cache headers and never answers a missing asset with HTML', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'site-doctor-ui-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>UI</title>');
    writeFileSync(join(dir, 'assets', 'app-1234.js'), 'export {};');
    writeFileSync(join(dir, '.env'), 'SECRET=1');
    server = await testServer({ SITE_DOCTOR_STATIC_DIR: dir });

    const index = await server.app.inject('/');
    expect(index.headers['content-type']).toContain('text/html');
    expect(index.headers['cache-control']).toBe('no-cache');
    expect(index.headers['content-security-policy']).toContain("script-src 'self'");
    const asset = await server.app.inject('/assets/app-1234.js');
    expect(asset.headers['cache-control']).toContain('immutable');
    // A file added after start (a rebuild) is served too.
    writeFileSync(join(dir, 'assets', 'app-5678.js'), 'export {};');
    expect((await server.app.inject('/assets/app-5678.js')).statusCode).toBe(200);
    const missing = await server.app.inject('/assets/app-0000.js');
    expect(missing.statusCode).toBe(404);
    expect(missing.headers['content-type']).toContain('application/json');
    const dotfile = await server.app.inject('/.env');
    expect([403, 404]).toContain(dotfile.statusCode);
    expect(dotfile.body).not.toContain('SECRET');
    expect((await server.app.inject('/../package.json')).statusCode).toBe(404);
  });
});
