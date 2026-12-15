import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { mxMatchesPattern } from '../../src/checks/email/checks.js';
import { emailModule } from '../../src/checks/email/index.js';
import { parseDkimKey } from '../../src/parsers/dkim.js';
import { parseSpf } from '../../src/parsers/spf.js';
import { rr, type FakeSite } from '../helpers/fake-net.js';
import { runModule } from '../helpers/run.js';

function mailDomain(overrides: Record<string, object> = {}): FakeSite {
  return {
    dns: {
      'example.com': {
        MX: [rr.mx(10, 'mx1.mailhost.net'), rr.mx(20, 'mx2.mailhost.net')],
        TXT: [
          rr.txt('v=spf1 include:_spf.mailhost.net -all'),
          rr.txt('google-site-verification=abc'),
        ],
      },
      'mx1.mailhost.net': { A: [rr.a('185.199.108.10')] },
      'mx2.mailhost.net': { A: [rr.a('185.199.108.11')] },
      '_spf.mailhost.net': { TXT: [rr.txt('v=spf1 ip4:198.51.100.0/24 ~all')] },
      '_dmarc.example.com': { TXT: [rr.txt('v=DMARC1; p=reject; rua=mailto:dmarc@example.com')] },
      ...overrides,
    },
  };
}

const run = (site: FakeSite, options = {}) =>
  runModule(emailModule, 'example.com', site, { profile: 'email', ...options });

function rsaKey(bits: number, type: 'spki' | 'pkcs1' = 'spki'): string {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: bits });
  return publicKey.export({ type, format: 'der' }).toString('base64');
}

describe('email.mx', () => {
  it('passes for resolvable mail servers', async () => {
    expect((await run(mailDomain())).result('email.mx')).toMatchObject({
      status: 'pass',
      outcome: 'ok',
    });
  });

  it('recognises null MX and the implicit MX fallback', async () => {
    const nullMx = mailDomain({
      'example.com': { MX: [rr.mx(0, '')], TXT: [rr.txt('v=spf1 -all')] },
    });
    expect((await run(nullMx)).result('email.mx').outcome).toBe('null-mx');

    const implicit = mailDomain({ 'example.com': { A: [rr.a('93.184.215.14')] } });
    expect((await run(implicit)).result('email.mx')).toMatchObject({
      status: 'warn',
      outcome: 'implicit',
    });
  });

  it('fails when no mail server resolves', async () => {
    const site = mailDomain();
    delete site.dns!['mx1.mailhost.net'];
    delete site.dns!['mx2.mailhost.net'];
    expect((await run(site)).result('email.mx')).toMatchObject({
      status: 'fail',
      outcome: 'unresolvable',
    });
  });
});

describe('email.spf', () => {
  it('passes a strict record and counts lookups through includes', async () => {
    const result = (await run(mailDomain())).result('email.spf');
    expect(result).toMatchObject({ status: 'pass', outcome: 'strict' });
    expect(result.params.lookups).toBe(1);
  });

  it('fails on more than ten DNS lookups', async () => {
    const includes = Array.from({ length: 11 }, (_, i) => `include:s${i}.example.net`).join(' ');
    const zones = Object.fromEntries(
      Array.from({ length: 11 }, (_, i) => [
        `s${i}.example.net`,
        { TXT: [rr.txt('v=spf1 ip4:203.0.113.1 -all')] },
      ]),
    );
    const site = mailDomain({
      ...zones,
      'example.com': {
        MX: [rr.mx(10, 'mx1.mailhost.net')],
        TXT: [rr.txt(`v=spf1 ${includes} -all`)],
      },
    });
    const result = (await run(site)).result('email.spf');
    expect(result).toMatchObject({ status: 'fail', outcome: 'too-many-lookups' });
    expect(result.params.lookups).toBeGreaterThan(10);
  });

  it('counts a shared include twice without calling it a loop, and still finds real loops', async () => {
    const shared = mailDomain({
      'example.com': {
        MX: [rr.mx(10, 'mx1.mailhost.net')],
        TXT: [rr.txt('v=spf1 include:a.vendor.net include:b.vendor.net -all')],
      },
      'a.vendor.net': { TXT: [rr.txt('v=spf1 include:_spf.mailhost.net ~all')] },
      'b.vendor.net': { TXT: [rr.txt('v=spf1 include:_spf.mailhost.net ~all')] },
    });
    const ok = (await run(shared)).result('email.spf');
    expect(ok).toMatchObject({ status: 'pass', outcome: 'strict' });
    expect(ok.params.lookups).toBe(4);

    const looped = mailDomain({
      'example.com': {
        MX: [rr.mx(10, 'mx1.mailhost.net')],
        TXT: [rr.txt('v=spf1 include:a.vendor.net -all')],
      },
      'a.vendor.net': { TXT: [rr.txt('v=spf1 include:example.com ~all')] },
    });
    const loop = (await run(looped)).result('email.spf');
    expect(loop).toMatchObject({ status: 'fail', outcome: 'syntax' });
    expect(loop.params.errors).toEqual(['example.com is included in a loop']);
  });

  it('fails on two SPF records, a missing include and +all', async () => {
    const two = mailDomain({
      'example.com': {
        MX: [rr.mx(10, 'mx1.mailhost.net')],
        TXT: [rr.txt('v=spf1 -all'), rr.txt('v=spf1 mx -all')],
      },
    });
    expect((await run(two)).result('email.spf').outcome).toBe('multiple');

    const missing = mailDomain();
    delete missing.dns!['_spf.mailhost.net'];
    expect((await run(missing)).result('email.spf').outcome).toBe('include-missing');

    const open = mailDomain({
      'example.com': { MX: [rr.mx(10, 'mx1.mailhost.net')], TXT: [rr.txt('v=spf1 +all')] },
    });
    expect((await run(open)).result('email.spf').outcome).toBe('pass-all');
  });

  it('warns when SPF is missing, with advice that fits a domain without mail', async () => {
    const noSpf = mailDomain({ 'example.com': { MX: [rr.mx(10, 'mx1.mailhost.net')] } });
    expect((await run(noSpf)).result('email.spf')).toMatchObject({
      status: 'warn',
      outcome: 'missing',
      severity: 'high',
    });

    const parked = mailDomain({ 'example.com': { MX: [rr.mx(0, '')] } });
    expect((await run(parked)).result('email.spf').outcome).toBe('missing-no-mail');
  });

  it('parses mechanisms, networks and modifiers', () => {
    const parsed = parseSpf(
      'v=spf1 ip4:192.0.2.0/24 ip6:2001:db8::/32 a/24 mx:mail.example.com ~all redirect=_spf.example.com',
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.terms.map((t) => t.name)).toEqual(['ip4', 'ip6', 'a', 'mx', 'all', 'redirect']);
    expect(parseSpf('v=spf1 ip4:300.1.1.1 foo -all').errors).toHaveLength(2);
  });
});

describe('email.dmarc', () => {
  it('passes reject and warns on p=none', async () => {
    expect((await run(mailDomain())).result('email.dmarc')).toMatchObject({
      status: 'pass',
      outcome: 'reject',
    });
    const none = mailDomain({
      '_dmarc.example.com': { TXT: [rr.txt('v=DMARC1; p=none; rua=mailto:d@example.com')] },
    });
    expect((await run(none)).result('email.dmarc')).toMatchObject({
      status: 'warn',
      outcome: 'policy-none',
    });
  });

  it('falls back to the organizational domain for subdomains and uses sp=', async () => {
    const site = mailDomain({
      'news.example.com': { MX: [rr.mx(10, 'mx1.mailhost.net')], TXT: [rr.txt('v=spf1 -all')] },
      '_dmarc.example.com': {
        TXT: [rr.txt('v=DMARC1; p=reject; sp=none; rua=mailto:d@example.com')],
      },
    });
    const result = (
      await runModule(emailModule, 'news.example.com', site, { profile: 'email' })
    ).result('email.dmarc');
    expect(result).toMatchObject({ outcome: 'policy-none' });
    expect(result.params.inherited).toBe(true);
  });

  it('checks that external report destinations accept reports', async () => {
    const site = mailDomain({
      '_dmarc.example.com': {
        TXT: [rr.txt('v=DMARC1; p=reject; rua=mailto:x@reports.example.net')],
      },
    });
    expect((await run(site)).result('email.dmarc').outcome).toBe('external-unauthorized');
    site.dns!['example.com._report._dmarc.reports.example.net'] = { TXT: [rr.txt('v=DMARC1')] };
    expect((await run(site)).result('email.dmarc').outcome).toBe('reject');
  });

  it('fails on syntax errors and duplicates', async () => {
    const bad = mailDomain({ '_dmarc.example.com': { TXT: [rr.txt('p=reject; v=DMARC1')] } });
    expect((await run(bad)).result('email.dmarc').outcome).toBe('invalid');
    const two = mailDomain({
      '_dmarc.example.com': { TXT: [rr.txt('v=DMARC1; p=reject'), rr.txt('v=DMARC1; p=none')] },
    });
    expect((await run(two)).result('email.dmarc').outcome).toBe('multiple');
  });
});

describe('email.dkim', () => {
  it('is unsupported without a selector', async () => {
    expect((await run(mailDomain())).result('email.dkim')).toMatchObject({
      status: 'unsupported',
      outcome: 'no-selector',
    });
  });

  it('reads key sizes from SPKI and PKCS#1 keys', () => {
    expect(parseDkimKey(`v=DKIM1; k=rsa; p=${rsaKey(2048)}`).bits).toBe(2048);
    expect(parseDkimKey(`v=DKIM1; p=${rsaKey(1024, 'pkcs1')}`).bits).toBe(1024);
    expect(parseDkimKey('v=DKIM1; p=not*base64').errors).toContain('p= is not valid base64');
  });

  it('grades selectors and reports the worst', async () => {
    const site = mailDomain({
      's1._domainkey.example.com': { TXT: [rr.txt(`v=DKIM1; k=rsa; p=${rsaKey(2048)}`)] },
      's2._domainkey.example.com': { TXT: [rr.txt(`v=DKIM1; k=rsa; p=${rsaKey(1024)}`)] },
    });
    const good = (await run(site, { dkimSelectors: ['s1'] })).result('email.dkim');
    expect(good).toMatchObject({ status: 'pass', outcome: 'ok' });
    const mixed = (await run(site, { dkimSelectors: ['s1', 's2', 'missing'] })).result(
      'email.dkim',
    );
    expect(mixed).toMatchObject({ status: 'fail', outcome: 'not-found' });
    expect(mixed.evidence[0]).toMatchObject({ type: 'table' });
  });
});

describe('email.mta-sts', () => {
  const policy = (mx: string, mode = 'enforce') => ({
    status: 200,
    headers: { 'content-type': 'text/plain' },
    body: `version: STSv1\r\nmode: ${mode}\r\nmx: ${mx}\r\nmax_age: 604800\r\n`,
  });

  it('matches wildcard patterns by one label only', () => {
    expect(mxMatchesPattern('mx1.mailhost.net', '*.mailhost.net')).toBe(true);
    expect(mxMatchesPattern('a.b.mailhost.net', '*.mailhost.net')).toBe(false);
    expect(mxMatchesPattern('mailhost.net', '*.mailhost.net')).toBe(false);
  });

  it('passes an enforced policy that covers every MX and fails when one is missing', async () => {
    const site = mailDomain({ '_mta-sts.example.com': { TXT: [rr.txt('v=STSv1; id=20261204')] } });
    site.http = { 'https://mta-sts.example.com/.well-known/mta-sts.txt': policy('*.mailhost.net') };
    expect((await run(site)).result('email.mta-sts')).toMatchObject({
      status: 'pass',
      outcome: 'enforce',
    });

    site.http = {
      'https://mta-sts.example.com/.well-known/mta-sts.txt': policy('mx1.mailhost.net'),
    };
    expect((await run(site)).result('email.mta-sts')).toMatchObject({
      status: 'fail',
      outcome: 'mx-mismatch',
    });
  });

  it('reports an unreachable policy and is optional when absent', async () => {
    const site = mailDomain({ '_mta-sts.example.com': { TXT: [rr.txt('v=STSv1; id=1')] } });
    site.http = { 'https://mta-sts.example.com/.well-known/mta-sts.txt': 'tls_error' };
    expect((await run(site)).result('email.mta-sts').outcome).toBe('policy-unreachable');
    expect((await run(mailDomain())).result('email.mta-sts')).toMatchObject({
      status: 'pass',
      outcome: 'not-configured',
    });
    expect((await run(mailDomain())).result('email.tls-rpt').outcome).toBe('not-configured');
  });
});
