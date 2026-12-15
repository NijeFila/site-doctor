import { describe, expect, it } from 'vitest';
import { httpModule } from '../../src/checks/http/index.js';
import { rr, type FakeSite } from '../helpers/fake-net.js';
import { runModule } from '../helpers/run.js';

const html = { 'content-type': 'text/html; charset=utf-8' };

function healthySite(): FakeSite {
  return {
    http: {
      'https://example.com/': { status: 200, headers: html, body: '<title>Home</title>' },
      'http://example.com/': { status: 301, headers: { location: 'https://example.com/' } },
      'https://www.example.com/': { status: 301, headers: { location: 'https://example.com/' } },
    },
    dns: { 'www.example.com': { A: [rr.a('93.184.215.14')] } },
  };
}

describe('http.reachability', () => {
  it('passes for a 200 response', async () => {
    const run = await runModule(httpModule, 'example.com', healthySite());
    const result = run.result('http.reachability');
    expect(result.status).toBe('pass');
    expect(result.summary).toContain('HTTP 200');
  });

  it('detects a redirect loop', async () => {
    const run = await runModule(httpModule, 'https://example.com/', {
      http: {
        'https://example.com/': { status: 301, headers: { location: 'https://www.example.com/' } },
        'https://www.example.com/': { status: 301, headers: { location: 'https://example.com/' } },
      },
    });
    expect(run.result('http.reachability')).toMatchObject({
      status: 'fail',
      outcome: 'redirect-loop',
      severity: 'critical',
    });
    // The redirect check stays out of the way instead of reporting the loop twice.
    expect(run.result('http.redirects').status).toBe('not_applicable');
  });

  it('separates target failures from measurement failures', async () => {
    const down = await runModule(httpModule, 'example.com', {
      http: { 'https://example.com/': 'connect_refused' },
    });
    expect(down.result('http.reachability')).toMatchObject({
      status: 'fail',
      outcome: 'connection-refused',
    });

    const ours = await runModule(httpModule, 'example.com', {
      http: { 'https://example.com/': 'dns_timeout' },
    });
    expect(ours.result('http.reachability')).toMatchObject({
      status: 'unavailable',
      outcome: 'not-measured',
    });
  });

  it('does not blame the site for a bot-protection challenge', async () => {
    const run = await runModule(httpModule, 'example.com', {
      http: {
        'https://example.com/': {
          status: 403,
          headers: { 'cf-mitigated': 'challenge', ...html },
          body: 'Just a moment',
        },
      },
    });
    expect(run.result('http.reachability')).toMatchObject({
      status: 'inconclusive',
      outcome: 'bot-challenge',
    });
  });

  it('renders Serbian text when asked', async () => {
    const run = await runModule(httpModule, 'example.com', healthySite(), { locale: 'sr' });
    expect(run.result('http.reachability').title).toBe('Sajt odgovara');
  });
});

describe('http.https-redirect', () => {
  it('passes for a permanent redirect to HTTPS', async () => {
    const run = await runModule(httpModule, 'example.com', healthySite());
    expect(run.result('http.https-redirect')).toMatchObject({
      status: 'pass',
      outcome: 'redirects',
    });
  });

  it('fails when content is served over plain HTTP', async () => {
    const site = healthySite();
    site.http!['http://example.com/'] = { status: 200, headers: html, body: 'plain' };
    const run = await runModule(httpModule, 'example.com', site);
    expect(run.result('http.https-redirect')).toMatchObject({
      status: 'fail',
      outcome: 'no-redirect',
    });
  });

  it('judges the redirect when the HTTPS side then fails', async () => {
    const site = healthySite();
    site.http!['https://example.com/'] = 'tls_error';
    const run = await runModule(httpModule, 'example.com', site);
    expect(run.result('http.reachability')).toMatchObject({ status: 'fail', outcome: 'tls-error' });
    expect(run.result('http.https-redirect')).toMatchObject({
      status: 'pass',
      outcome: 'redirects',
      params: { finalUrl: 'https://example.com/', redirects: 1 },
    });
  });

  it('leaves a failing HTTPS target open when the start page itself loads', async () => {
    const site = healthySite();
    site.http!['http://example.com/'] = {
      status: 301,
      headers: { location: 'https://example.com/landing' },
    };
    const run = await runModule(httpModule, 'example.com', site);
    expect(run.result('http.https-redirect')).toMatchObject({
      status: 'inconclusive',
      outcome: 'not-measured',
    });
  });

  it('warns about a temporary redirect', async () => {
    const site = healthySite();
    site.http!['http://example.com/'] = {
      status: 302,
      headers: { location: 'https://example.com/' },
    };
    const run = await runModule(httpModule, 'example.com', site);
    expect(run.result('http.https-redirect')).toMatchObject({
      status: 'warn',
      outcome: 'temporary',
    });
  });
});

describe('http.host-variants', () => {
  it('passes when www redirects to the apex', async () => {
    const run = await runModule(httpModule, 'example.com', healthySite());
    expect(run.result('http.host-variants')).toMatchObject({
      status: 'pass',
      outcome: 'consistent',
    });
  });

  it('warns when www has no DNS record', async () => {
    const site = healthySite();
    delete site.dns!['www.example.com'];
    const run = await runModule(httpModule, 'example.com', site);
    expect(run.result('http.host-variants')).toMatchObject({
      status: 'warn',
      outcome: 'variant-missing',
    });
  });

  it('is not applicable for other subdomains', async () => {
    const run = await runModule(httpModule, 'blog.example.com', {
      http: { 'https://blog.example.com/': { status: 200, headers: html } },
    });
    expect(run.result('http.host-variants').status).toBe('not_applicable');
  });
});
