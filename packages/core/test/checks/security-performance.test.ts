import { describe, expect, it } from 'vitest';
import { performanceModule } from '../../src/checks/performance/index.js';
import { inspectCookie, parseCsp } from '../../src/checks/security/checks.js';
import { securityModule } from '../../src/checks/security/index.js';
import type { CruxRecord, PageSpeedSummary } from '../../src/net/types.js';
import { fakeNet, type FakeHttp, type FakeSite } from '../helpers/fake-net.js';
import { NOW, runModule } from '../helpers/run.js';
import { runScan } from '../../src/engine/runner.js';
import { createRegistry } from '../../src/engine/registry.js';

const html = { 'content-type': 'text/html; charset=utf-8' };

function withPage(
  headers: Record<string, string> | [string, string][],
  body = '<html><head><title>t</title></head><body>hi</body></html>',
  extra: Partial<FakeHttp> = {},
): FakeSite {
  return {
    http: {
      'https://example.com/': {
        status: 200,
        headers: Array.isArray(headers)
          ? [['content-type', html['content-type']], ...headers]
          : { ...html, ...headers },
        body,
        ...extra,
      },
    },
  };
}

describe('security headers', () => {
  it('treats missing headers as low-severity warnings, not failures', async () => {
    const run = await runModule(securityModule, 'example.com', withPage({}));
    for (const id of [
      'security.hsts',
      'security.csp',
      'security.framing',
      'security.content-type-options',
    ]) {
      expect(run.result(id), id).toMatchObject({ status: 'warn', severity: 'low' });
    }
    expect(run.result('security.referrer-policy').outcome).toBe('browser-default');
    expect(run.result('security.permissions-policy').outcome).toBe('not-set');
  });

  it('passes a well-configured response', async () => {
    const run = await runModule(
      securityModule,
      'example.com',
      withPage({
        'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
        'content-security-policy':
          "default-src 'self'; script-src 'self' 'nonce-abc'; frame-ancestors 'none'",
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'strict-origin-when-cross-origin',
        'permissions-policy': 'camera=(), geolocation=(self)',
      }),
    );
    for (const id of [
      'security.hsts',
      'security.csp',
      'security.framing',
      'security.content-type-options',
      'security.referrer-policy',
      'security.permissions-policy',
    ]) {
      expect(run.result(id).status, id).toBe('pass');
    }
    expect(run.result('security.hsts').params).toMatchObject({
      days: 730,
      includeSubDomains: true,
      preload: true,
    });
  });

  it('recognises weak CSP script rules', async () => {
    const inline = await runModule(
      securityModule,
      'example.com',
      withPage({ 'content-security-policy': "script-src 'self' 'unsafe-inline'" }),
    );
    expect(inline.result('security.csp').outcome).toBe('unsafe-inline');
    const hashed = await runModule(
      securityModule,
      'example.com',
      withPage({ 'content-security-policy': "script-src 'unsafe-inline' 'sha256-abc'" }),
    );
    expect(hashed.result('security.csp').outcome).toBe('ok');
    expect(parseCsp("default-src 'self'; default-src *").get('default-src')).toEqual(["'self'"]);
  });

  it('reads cookie attributes without keeping values', async () => {
    expect(inspectCookie('sid=SECRETVALUE; Path=/; SameSite=None', true).problems).toEqual([
      'samesite-none-without-secure',
      'not-secure',
      'script-readable',
    ]);
    expect(
      inspectCookie('__Host-id=1; Secure; Path=/; Domain=example.com', true).problems,
    ).toContain('host-prefix');
    const run = await runModule(
      securityModule,
      'example.com',
      withPage([
        ['set-cookie', 'sid=SECRETVALUE; Path=/; SameSite=None'],
        ['set-cookie', 'theme=dark; Secure'],
      ]),
    );
    const result = run.result('security.cookies');
    expect(result).toMatchObject({ status: 'fail', outcome: 'rejected' });
    expect(JSON.stringify(result)).not.toContain('SECRETVALUE');
  });

  it('separates active and passive mixed content', async () => {
    const active = await runModule(
      securityModule,
      'example.com',
      withPage(
        {},
        '<html><head><script src="http://cdn.example.net/a.js"></script></head><body><img src="//example.com/ok.png"></body></html>',
      ),
    );
    expect(active.result('security.mixed-content')).toMatchObject({
      status: 'fail',
      outcome: 'active',
    });
    const passive = await runModule(
      securityModule,
      'example.com',
      withPage({}, '<html><body><img src="http://example.com/a.png"></body></html>'),
    );
    expect(passive.result('security.mixed-content')).toMatchObject({
      status: 'warn',
      outcome: 'passive',
    });
    const upgraded = await runModule(
      securityModule,
      'example.com',
      withPage(
        { 'content-security-policy': 'upgrade-insecure-requests' },
        '<html><body><img src="http://example.com/a.png"></body></html>',
      ),
    );
    expect(upgraded.result('security.mixed-content').outcome).toBe('upgraded');
  });
});

describe('security header edge cases', () => {
  it('ignores frame-ancestors in a meta policy, which browsers do not apply', async () => {
    const run = await runModule(
      securityModule,
      'example.com',
      withPage(
        {},
        `<html><head><meta http-equiv="Content-Security-Policy" content="frame-ancestors 'none'"></head><body>x</body></html>`,
      ),
    );
    expect(run.result('security.framing')).toMatchObject({ status: 'warn', outcome: 'missing' });
  });

  it('reads several comma-separated policies in one header', async () => {
    const run = await runModule(
      securityModule,
      'example.com',
      withPage({
        'content-security-policy': "default-src 'self', frame-ancestors 'self'",
      }),
    );
    expect(run.result('security.csp').outcome).toBe('ok');
    expect(run.result('security.framing').outcome).toBe('frame-ancestors');
  });

  it('resolves a relative <base href> before judging mixed content', async () => {
    const run = await runModule(
      securityModule,
      'example.com',
      withPage(
        {},
        '<html><head><base href="/static/"></head><body><script src="app.js"></script><script src="http://cdn.example.com/lib.js"></script></body></html>',
      ),
    );
    expect(run.result('security.mixed-content')).toMatchObject({
      outcome: 'active',
      params: { active: ['http://cdn.example.com/lib.js'] },
    });
    const insecure = await runModule(
      securityModule,
      'example.com',
      withPage(
        {},
        '<html><head><base href="http://cdn.example.com/"></head><body><script src="app.js"></script></body></html>',
      ),
    );
    expect(insecure.result('security.mixed-content').outcome).toBe('active');
  });

  it('does not judge cookies set on an error or bot-protection page', async () => {
    const run = await runModule(securityModule, 'example.com', {
      http: {
        'https://example.com/': {
          status: 403,
          headers: [
            ['content-type', 'text/html'],
            ['set-cookie', 'geo=rs; Path=/'],
          ],
          body: 'Forbidden',
        },
      },
    });
    expect(run.result('security.cookies')).toMatchObject({
      status: 'not_applicable',
      outcome: 'no-page',
    });
  });

  it('names each insecure cookie once', async () => {
    const run = await runModule(
      securityModule,
      'example.com',
      withPage([
        ['set-cookie', 'pref=a; Path=/'],
        ['set-cookie', 'pref=b; Path=/shop'],
      ]),
    );
    expect(run.result('security.cookies').params.insecure).toEqual(['pref']);
  });

  it('states a short HSTS lifetime in hours when it is under a day', async () => {
    const run = await runModule(
      securityModule,
      'example.com',
      withPage({ 'strict-transport-security': 'max-age=3600' }),
    );
    const result = run.result('security.hsts');
    expect(result).toMatchObject({ status: 'warn', outcome: 'short' });
    expect(result.summary).toContain('only 1 hour,');
  });
});

describe('performance', () => {
  it('rates time to first byte and reports compression', async () => {
    const fast = await runModule(
      performanceModule,
      'example.com',
      withPage({ 'content-encoding': 'br' }, 'x'.repeat(5000), { ttfbMs: 120, transferBytes: 900 }),
    );
    expect(fast.result('performance.server-response')).toMatchObject({
      status: 'pass',
      outcome: 'fast',
    });
    expect(fast.result('performance.compression').outcome).toBe('compressed');

    const slow = await runModule(
      performanceModule,
      'example.com',
      withPage({}, 'x'.repeat(5000), { ttfbMs: 2400 }),
    );
    expect(slow.result('performance.server-response')).toMatchObject({
      status: 'warn',
      outcome: 'slow',
    });
    expect(slow.result('performance.compression').outcome).toBe('uncompressed');
  });

  it('flags cookies on responses shared caches may store', async () => {
    const run = await runModule(
      performanceModule,
      'example.com',
      withPage({ 'cache-control': 'public, max-age=600', 'set-cookie': 'a=1' }),
    );
    expect(run.result('performance.caching')).toMatchObject({
      status: 'warn',
      outcome: 'cookie-cached',
    });
  });

  it('ignores cookies that CDNs add after their cache', async () => {
    const run = await runModule(
      performanceModule,
      'example.com',
      withPage([
        ['cache-control', 'public, max-age=600'],
        ['set-cookie', '__cf_bm=x; Secure; HttpOnly'],
        ['set-cookie', 'AWSALBCORS=y; Secure'],
      ]),
    );
    expect(run.result('performance.caching')).toMatchObject({ status: 'pass', outcome: 'policy' });
  });

  it('reports lab and field data only when configured, and separately', async () => {
    const base = await runModule(performanceModule, 'example.com', withPage({}));
    expect(base.result('performance.lab').status).toBe('unsupported');
    expect(base.result('performance.field').status).toBe('unsupported');

    const net = fakeNet(withPage({}));
    const pageSpeed = async (): Promise<PageSpeedSummary> => ({
      lighthouseVersion: '13.0.0',
      fetchTime: '2026-12-04T12:00:00Z',
      finalUrl: 'https://example.com/',
      strategy: 'mobile',
      audits: {
        'largest-contentful-paint': { numericValue: 5200, displayValue: '5.2 s', score: 0.2 },
        'cumulative-layout-shift': { numericValue: 0.02, displayValue: '0.02', score: 1 },
      },
      runWarnings: [],
    });
    let calls = 0;
    const crux = async (query: { url?: string; origin?: string }): Promise<CruxRecord | null> => {
      calls += 1;
      if (query.url !== undefined) return null; // too little page-level data
      return {
        key: { origin: query.origin },
        metrics: {
          largest_contentful_paint: { percentiles: { p75: 2100 } },
          interaction_to_next_paint: { percentiles: { p75: 350 } },
          cumulative_layout_shift: { percentiles: { p75: '0.05' } },
        },
        collectionPeriod: {
          firstDate: { year: 2026, month: 11, day: 5 },
          lastDate: { year: 2026, month: 12, day: 2 },
        },
      };
    };
    const report = await runScan(
      'example.com',
      { ...net, performance: { pageSpeed, crux } },
      { profile: 'site', now: () => NOW },
      createRegistry([performanceModule]),
    );
    const labResult = report.results.find((r) => r.id === 'performance.lab');
    const fieldResult = report.results.find((r) => r.id === 'performance.field');
    expect(labResult).toMatchObject({
      status: 'warn',
      outcome: 'poor',
      sources: [{ kind: 'pagespeed' }],
    });
    expect(fieldResult).toMatchObject({
      status: 'warn',
      outcome: 'needs-improvement',
      params: { scope: 'origin' },
      sources: [{ kind: 'crux' }],
    });
    expect(calls).toBe(2);
  });
});
