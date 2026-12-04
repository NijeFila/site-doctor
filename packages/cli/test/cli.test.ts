import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import type { NetworkAdapter } from '@site-doctor/core';
import type { NodeAdapterOptions } from '@site-doctor/node';
import { EXIT, run, type CliIo } from '../src/index.js';
import { cert, fakeNet, rr, type FakeSite } from '../../core/test/helpers/fake-net.js';

const healthy: FakeSite = {
  dns: {
    'example.com': {
      A: [rr.a('93.184.215.14')],
      NS: [rr.ns('ns1.dns.example'), rr.ns('ns2.dns.example')],
      MX: [rr.mx(10, 'mx.example.com')],
    },
  },
  http: {
    'http://example.com/': { status: 301, headers: { location: 'https://example.com/' } },
    'https://example.com/': {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'strict-transport-security': 'max-age=31536000',
      },
      body: '<html lang="en"><head><title>Example</title></head><body><h1>Example</h1></body></html>',
    },
  },
  tls: { 'example.com': { chain: [cert({ notAfter: '2027-02-01T00:00:00Z' })] } },
};

interface Harness {
  io: CliIo;
  out: () => string;
  err: () => string;
  files: Map<string, string | Uint8Array>;
  adapterOptions: NodeAdapterOptions[];
}

function harness(site: FakeSite = healthy, env: Record<string, string> = {}): Harness {
  let out = '';
  let err = '';
  const files = new Map<string, string | Uint8Array>();
  const adapterOptions: NodeAdapterOptions[] = [];
  const io: CliIo = {
    stdout: (t) => void (out += t),
    stderr: (t) => void (err += t),
    readFile: async (path) => {
      const content = files.get(path);
      if (content === undefined)
        throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
      return typeof content === 'string' ? new TextEncoder().encode(content) : content;
    },
    readStdin: async () => new TextEncoder().encode(String(files.get('-') ?? '')),
    writeFile: async (path, content) => void files.set(path, content),
    createAdapter: (options): NetworkAdapter => {
      adapterOptions.push(options);
      return fakeNet(site);
    },
    env,
    stdoutIsTty: false,
    stderrIsTty: false,
    signal: new AbortController().signal,
  };
  return { io, out: () => out, err: () => err, files, adapterOptions };
}

describe('site-doctor CLI', () => {
  it('prints usage and rejects unknown commands and options', async () => {
    const h = harness();
    expect(await run(['--help'], h.io)).toBe(EXIT.ok);
    expect(h.out()).toContain('Usage: site-doctor <command>');
    expect(await run(['frobnicate'], h.io)).toBe(EXIT.usage);
    expect(await run(['check', 'example.com', '--bogus'], h.io)).toBe(EXIT.usage);
    expect(await run(['check', 'http://10.0.0.1/'], h.io)).toBe(EXIT.usage);
    expect(await run(['check', 'example.com', '--only', 'tls.nope'], h.io)).toBe(EXIT.usage);
    expect(h.err()).toContain('Unknown checks: tls.nope');
  });

  it('writes a JSON report and sets the exit code from --fail-on', async () => {
    const h = harness();
    const code = await run(
      [
        'check',
        'example.com',
        '--only',
        'http.',
        '--format',
        'json',
        '--output',
        'r.json',
        '--fail-on',
        'never',
      ],
      h.io,
    );
    expect(code).toBe(EXIT.ok);
    const report = JSON.parse(String(h.files.get('r.json')));
    expect(report.schema).toBe('site-doctor/report');
    expect(report.results.length).toBeGreaterThan(0);
    expect(report.results.every((r: { id: string }) => r.id.startsWith('http.'))).toBe(
      true,
    );
  });

  it('returns 1 when a problem reaches the threshold', async () => {
    const broken: FakeSite = {
      ...healthy,
      http: { ...healthy.http, 'https://example.com/': { status: 503, headers: {} } },
    };
    const h = harness(broken);
    expect(await run(['check', 'example.com', '--only', 'http.'], h.io)).toBe(EXIT.problems);
    expect(h.out()).toContain('Fix first');
    expect(h.out()).not.toContain('\u001b[');
  });

  it('passes --connect-to to the adapter, validated, and keeps API keys out of arguments', async () => {
    const h = harness(healthy, { SITE_DOCTOR_PAGESPEED_KEY: 'k1' });
    await run(
      [
        'check',
        'example.com',
        '--only',
        'http.reachability',
        '--connect-to',
        'example.com=185.199.108.153',
        '--fail-on',
        'never',
      ],
      h.io,
    );
    expect(h.adapterOptions[0]).toMatchObject({
      connectOverrides: { 'example.com': ['185.199.108.153'] },
      performance: { pageSpeedApiKey: 'k1' },
    });
    expect(await run(['check', 'example.com', '--connect-to', 'example.com'], h.io)).toBe(
      EXIT.usage,
    );
    expect(await run(['check', 'example.com', '--resolver', 'dns.google'], h.io)).toBe(EXIT.usage);
  });

  it('takes two snapshots and compares them', async () => {
    const h = harness();
    expect(
      await run(['snapshot', 'example.com', '--label', 'before', '--output', 'a.json'], h.io),
    ).toBe(EXIT.ok);
    const moved: FakeSite = {
      ...healthy,
      dns: {
        'example.com': { ...healthy.dns!['example.com'], MX: [rr.mx(10, 'mx.elsewhere.example')] },
      },
    };
    const h2 = harness(moved);
    h2.files.set('a.json', h.files.get('a.json')!);
    expect(await run(['snapshot', 'example.com', '--output', 'b.json'], h2.io)).toBe(EXIT.ok);
    expect(await run(['compare', 'a.json', 'b.json', '--lang', 'sr'], h2.io)).toBe(EXIT.problems);
    expect(h2.out()).toContain('Mail serveri su promenjeni');
    expect(await run(['compare', 'a.json', 'b.json', '--intended', 'mail'], h2.io)).toBe(EXIT.ok);
    expect(await run(['compare', 'a.json', 'b.json', '--intended', 'everything'], h2.io)).toBe(
      EXIT.usage,
    );
    h2.files.set('bad.json', '{"schema":"other"}');
    expect(await run(['compare', 'a.json', 'bad.json'], h2.io)).toBe(EXIT.usage);
    expect(await run(['compare', 'a.json', 'missing.json'], h2.io)).toBe(EXIT.usage);
  });

  it('analyses headers from stdin and DMARC reports from files', async () => {
    const h = harness();
    h.files.set(
      '-',
      'From: a@example.com\r\nAuthentication-Results: mx.example.net; dmarc=fail header.from=example.com\r\n\r\nbody',
    );
    expect(await run(['headers', '-'], h.io)).toBe(EXIT.ok);
    expect(h.out()).toContain('DMARC failed');
    const xml =
      '<feedback><report_metadata><org_name>x</org_name><report_id>1</report_id></report_metadata><policy_published><domain>example.com</domain><p>none</p></policy_published><record><row><source_ip>192.0.2.1</source_ip><count>3</count><policy_evaluated><disposition>none</disposition><dkim>pass</dkim><spf>fail</spf></policy_evaluated></row><identifiers><header_from>example.com</header_from></identifiers><auth_results/></record></feedback>';
    h.files.set('r.xml.gz', new Uint8Array(gzipSync(xml)));
    expect(await run(['dmarc', 'r.xml.gz', '--format', 'json'], h.io)).toBe(EXIT.ok);
    expect(h.out()).toContain('"messages": 3');
    expect(await run(['dmarc', 'nope.xml'], h.io)).toBe(EXIT.incomplete);
  });

  it('lists checks in Serbian', async () => {
    const h = harness();
    expect(await run(['checks', '--lang', 'sr'], h.io)).toBe(EXIT.ok);
    expect(h.out()).toMatch(/^tls\.certificate-trust\s+site\s+Sertifikat/m);
  });
});
