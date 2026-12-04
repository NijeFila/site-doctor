import { describe, expect, it } from 'vitest';
import { formatComparisonHtml, formatComparisonMarkdown } from '../../src/format/comparison.js';
import { NetError, type NetworkAdapter } from '../../src/net/types.js';
import {
  compareSnapshots,
  isSnapshot,
  SNAPSHOT_LIMITS,
  SnapshotMismatchError,
  SnapshotTimeoutError,
  takeSnapshot,
  type Snapshot,
} from '../../src/snapshot/index.js';
import { cert, fakeNet, rr, type FakeSite } from '../helpers/fake-net.js';
import { NOW } from '../helpers/run.js';

const html = { 'content-type': 'text/html; charset=utf-8' };
const page = (title: string, extraHead = '') => ({
  status: 200,
  headers: html,
  body: `<html lang="en"><head><title>${title}</title><link rel="canonical" href="https://example.com/">${extraHead}</head><body><h1>${title}</h1></body></html>`,
});

function oldHost(): FakeSite {
  return {
    dns: {
      'example.com': {
        ttl: 86400,
        A: [rr.a('93.184.215.14')],
        NS: [rr.ns('ns1.old-dns.net'), rr.ns('ns2.old-dns.net')],
        MX: [rr.mx(10, 'mx.old-mail.net')],
        TXT: [
          rr.txt('v=spf1 include:_spf.old-mail.net -all'),
          rr.txt('google-site-verification=abc123'),
        ],
        DS: [{ type: 'DS', keyTag: 1, algorithm: 13, digestType: 2, digest: 'aa' }],
      },
      'www.example.com': { CNAME: [rr.cname('example.com')] },
      '_dmarc.example.com': { TXT: [rr.txt('v=DMARC1; p=reject')] },
    },
    http: {
      'https://example.com/': page('Home'),
      'https://example.com/shop': page('Shop'),
      'https://example.com/robots.txt': {
        status: 200,
        headers: { 'content-type': 'text/plain' },
        body: 'User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml',
      },
    },
    tls: { 'example.com': { chain: [cert({ notAfter: '2027-02-01T00:00:00Z' })] } },
  };
}

async function snap(site: FakeSite, label: string): Promise<Snapshot> {
  return takeSnapshot('example.com', fakeNet(site), { urls: ['/shop'], label, now: () => NOW });
}

describe('snapshots', () => {
  it('records DNS, pages, certificate and robots.txt', async () => {
    const snapshot = await snap(oldHost(), 'before');
    expect(isSnapshot(JSON.parse(JSON.stringify(snapshot)))).toBe(true);
    expect(snapshot.dns['example.com']?.MX).toMatchObject({
      state: 'answer',
      values: ['10 mx.old-mail.net'],
      ttl: 86400,
    });
    expect(snapshot.pages.map((p) => [p.url, p.status, p.title])).toEqual([
      ['https://example.com/', 200, 'Home'],
      ['https://example.com/shop', 200, 'Shop'],
    ]);
    expect(snapshot.robots).toMatchObject({
      state: 'ok',
      googlebotRootAllowed: true,
      sitemaps: ['https://example.com/sitemap.xml'],
    });
    expect(snapshot.tls).toMatchObject({ state: 'ok', trusted: true });
  });
});

describe('comparing snapshots', () => {
  it('reports nothing for identical snapshots', async () => {
    const before = await snap(oldHost(), 'a');
    const after = await snap(oldHost(), 'b');
    expect(compareSnapshots(before, after).changes).toEqual([]);
  });

  it('treats an intended server move as expected and keeps dangerous mail changes visible', async () => {
    const before = await snap(oldHost(), 'before');
    const moved = oldHost();
    moved.dns!['example.com']!.A = [rr.a('185.199.108.153')];
    moved.dns!['example.com']!.MX = [rr.mx(10, 'mx.new-mail.net')];
    moved.dns!['example.com']!.TXT = [rr.txt('v=spf1 include:_spf.new-mail.net -all')];
    const after = await snap(moved, 'after');

    const plain = compareSnapshots(before, after);
    expect(plain.changes.find((c) => c.code === 'dns.addresses-changed')?.classification).toBe(
      'informational',
    );
    expect(plain.changes.find((c) => c.code === 'dns.mx-changed')).toMatchObject({
      classification: 'dangerous',
      severity: 'high',
    });
    expect(plain.changes.find((c) => c.code === 'email.spf-changed')?.classification).toBe(
      'dangerous',
    );
    expect(plain.changes.find((c) => c.code === 'dns.txt-removed')?.before).toContain(
      'google-site-verification',
    );

    const declared = compareSnapshots(before, after, { intended: ['addresses', 'mail'] });
    expect(declared.changes.find((c) => c.code === 'dns.addresses-changed')?.classification).toBe(
      'expected',
    );
    expect(declared.changes.find((c) => c.code === 'dns.mx-changed')?.classification).toBe(
      'expected',
    );
    // Removing a verification token is never covered by "mail".
    expect(declared.changes.find((c) => c.code === 'dns.txt-removed')?.classification).toBe(
      'dangerous',
    );
  });

  it('flags indexability and HTTP regressions, and content changes as informational', async () => {
    const before = await snap(oldHost(), 'before');
    const broken = oldHost();
    broken.http!['https://example.com/'] = page(
      'Home | New theme',
      '<meta name="robots" content="noindex">',
    );
    broken.http!['https://example.com/shop'] = { status: 500, headers: html };
    broken.http!['https://example.com/robots.txt'] = {
      status: 200,
      headers: { 'content-type': 'text/plain' },
      body: 'User-agent: *\nDisallow: /',
    };
    const result = compareSnapshots(before, await snap(broken, 'after'));
    const byCode = Object.fromEntries(result.changes.map((c) => [c.code, c]));
    expect(byCode['page.noindex-added']).toMatchObject({
      classification: 'regression',
      severity: 'high',
    });
    expect(byCode['page.status-error']).toMatchObject({
      classification: 'regression',
      subject: 'https://example.com/shop',
    });
    expect(byCode['robots.blocked']).toMatchObject({
      classification: 'regression',
      severity: 'critical',
    });
    expect(byCode['page.title-changed']?.classification).toBe('informational');
    expect(result.changes[0]?.classification).toBe('regression');
    expect(result.migrationChecklist.find((i) => i.code === 'indexing')?.state).toBe('problem');
  });

  it('separates missing information from regressions', async () => {
    const before = await snap(oldHost(), 'before');
    const flaky = oldHost();
    flaky.dns!['example.com']!.MX = 'timeout';
    flaky.http!['https://example.com/shop'] = 'capacity';
    const result = compareSnapshots(before, await snap(flaky, 'after'));
    expect(result.changes.filter((c) => c.classification === 'regression')).toEqual([]);
    expect(result.counts['missing-information']).toBe(2);
    expect(result.migrationChecklist.find((i) => i.code === 'mail-routing')?.state).toBe('unknown');
  });

  it('warns about a DS record left behind by a nameserver move', async () => {
    const before = await snap(oldHost(), 'before');
    const moved = oldHost();
    moved.dns!['example.com']!.NS = [rr.ns('ns1.new-dns.com'), rr.ns('ns2.new-dns.com')];
    const result = compareSnapshots(before, await snap(moved, 'after'), {
      intended: ['nameservers'],
    });
    expect(result.changes.find((c) => c.code === 'dns.nameservers-changed')?.classification).toBe(
      'expected',
    );
    expect(result.changes.find((c) => c.code === 'dns.ds-stale')).toMatchObject({
      classification: 'dangerous',
    });
  });

  it('reports certificate regressions', async () => {
    const before = await snap(oldHost(), 'before');
    const bad = oldHost();
    bad.tls = {
      'example.com': {
        chainTrusted: false,
        verificationError: 'DEPTH_ZERO_SELF_SIGNED_CERT',
        chain: [cert({ subjectAltNames: ['example.com'], notAfter: '2027-02-01T00:00:00Z' })],
      },
    };
    const result = compareSnapshots(before, await snap(bad, 'after'));
    expect(result.changes.map((c) => c.code)).toEqual(
      expect.arrayContaining(['tls.untrusted', 'tls.names-removed']),
    );
    expect(result.migrationChecklist.find((i) => i.code === 'https')?.state).toBe('problem');
  });

  it('builds DNS and rollback checklists from the first snapshot', async () => {
    const result = compareSnapshots(
      await snap(oldHost(), 'before'),
      await snap(oldHost(), 'after'),
    );
    expect(result.dnsChecklist[0]).toMatchObject({ code: 'lower-ttl', state: 'todo' });
    expect(
      result.dnsChecklist.some(
        (i) => i.text.startsWith('MX example.com: 10 mx.old-mail.net') && i.state === 'ok',
      ),
    ).toBe(true);
    expect(result.rollback).toEqual(
      expect.arrayContaining([
        { name: 'example.com', type: 'A', values: ['93.184.215.14'], ttl: 86400 },
      ]),
    );
  });

  it('renders Serbian and refuses snapshots of different domains', async () => {
    const before = await snap(oldHost(), 'before');
    const moved = oldHost();
    moved.dns!['example.com']!.MX = [];
    const result = compareSnapshots(before, await snap(moved, 'after'), { locale: 'sr' });
    expect(result.changes.find((c) => c.code === 'dns.mx-removed')?.summary).toContain(
      'MX zapisi su nestali',
    );
    const other = await takeSnapshot('example.org', fakeNet({}), { now: () => NOW });
    expect(() => compareSnapshots(before, other)).toThrow(SnapshotMismatchError);
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any -- these tests build deliberately malformed files */
describe('snapshot files from users', () => {
  it('rejects wrong types and sizes far beyond a real snapshot', async () => {
    const good = JSON.parse(JSON.stringify(await snap(oldHost(), 'before'))) as Snapshot;
    const variant = (change: (s: Record<string, any>) => void) => {
      const copy = structuredClone(good) as unknown as Record<string, any>;
      change(copy);
      return isSnapshot(copy);
    };
    expect(variant(() => undefined)).toBe(true);
    expect(variant((s) => (s.dns['example.com'].MX.ttl = '<img src=x onerror=alert(1)>'))).toBe(
      false,
    );
    expect(variant((s) => (s.dns['example.com'].MX.values = [{ toString: 'x' }]))).toBe(false);
    expect(variant((s) => (s.dns['example.com'].EVIL = s.dns['example.com'].MX))).toBe(false);
    expect(
      variant(
        (s) =>
          (s.dns['example.com'].TXT.values = Array.from(
            { length: SNAPSHOT_LIMITS.valuesPerRecord + 1 },
            (_, i) => `v${i}`,
          )),
      ),
    ).toBe(false);
    expect(
      variant(
        (s) => (s.pages = Array.from({ length: SNAPSHOT_LIMITS.pages + 1 }, () => s.pages[0])),
      ),
    ).toBe(false);
    expect(variant((s) => (s.tls.subjectAltNames = 'example.com'))).toBe(false);
    expect(
      variant((s) => (s.environment.addressOverrides = { 'example.com': '203.0.113.1' })),
    ).toBe(false);
  });

  it('compares large records in linear time', async () => {
    const before = await snap(oldHost(), 'before');
    const after = structuredClone(before);
    const values = (offset: number) =>
      Array.from({ length: SNAPSHOT_LIMITS.valuesPerRecord }, (_, i) => `token-${i + offset}`);
    for (let n = 0; n < 50; n += 1) {
      before.dns[`n${n}.example.com`] = { TXT: { state: 'answer', values: values(0), ttl: 300 } };
      after.dns[`n${n}.example.com`] = { TXT: { state: 'answer', values: values(500), ttl: 300 } };
    }
    expect(isSnapshot(before) && isSnapshot(after)).toBe(true);
    const started = performance.now();
    const result = compareSnapshots(before, after);
    // Quadratic diffing took seconds here; linear takes milliseconds. The bound is generous.
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(result.changes.length).toBeGreaterThan(0);
  });
});

/* eslint-enable @typescript-eslint/no-explicit-any */

describe('snapshot deadline', () => {
  it('gives up as a whole instead of returning a snapshot full of timeouts', async () => {
    const net = fakeNet(oldHost());
    const slow: NetworkAdapter = {
      ...net,
      // Never answers; gives up only when aborted, as the real adapter does.
      http: (request) =>
        new Promise((_, reject) => {
          const cancel = () => reject(new NetError('aborted', 'The request was cancelled.'));
          if (request.signal?.aborted === true) cancel();
          request.signal?.addEventListener('abort', cancel);
        }),
    };
    await expect(
      takeSnapshot('example.com', slow, { limits: { totalTimeoutMs: 30 }, now: () => NOW }),
    ).rejects.toBeInstanceOf(SnapshotTimeoutError);
  });
});

describe('comparison exports', () => {
  it('escapes values taken from DNS and pages', async () => {
    const hostile = oldHost();
    hostile.dns!['example.com']!.TXT = [rr.txt('<img src=x onerror=alert(1)>')];
    const before = await snap(hostile, '<b>before</b>');
    const after = await snap(oldHost(), 'after');
    const comparison = compareSnapshots(before, after);
    const html = formatComparisonHtml(comparison);
    expect(html).not.toMatch(/<img|<b>/);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    const markdown = formatComparisonMarkdown(comparison);
    expect(markdown).not.toMatch(/(^|[^\\])<img/m);
    expect(markdown).toContain('\\<img src=x onerror=alert(1)\\>');
    // A TTL that is not a number (a library caller passing its own data) is left out.
    comparison.rollback[0]!.ttl = '<i>x</i>' as unknown as number;
    expect(formatComparisonHtml(comparison)).not.toContain('<i>');
  });
});
