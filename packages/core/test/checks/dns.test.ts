import { describe, expect, it } from 'vitest';
import { staleSerials } from '../../src/checks/dns/checks.js';
import { dnsModule } from '../../src/checks/dns/index.js';
import { cert, rr, type FakeSite } from '../helpers/fake-net.js';
import { runModule } from '../helpers/run.js';

/** example.com delegated by the com registry to two nameservers that agree. */
function zone(): FakeSite {
  return {
    dns: {
      'example.com': {
        A: [rr.a('93.184.215.14')],
        AAAA: [rr.aaaa('2606:2800:21f:cb07:6820:80da:af6b:8b2c')],
        NS: [rr.ns('ns1.dns-host.net'), rr.ns('ns2.dns-host.org')],
        SOA: [
          {
            type: 'SOA',
            mname: 'ns1.dns-host.net',
            rname: 'hostmaster.example.com',
            serial: 2026120401,
            refresh: 7200,
            retry: 900,
            expire: 1209600,
            minimum: 3600,
          },
        ],
      },
      'ns1.dns-host.net': { A: [rr.a('198.51.100.1')] },
      'ns2.dns-host.org': { A: [rr.a('203.0.113.2')] },
      com: {
        NS: [rr.ns('a.gtld-servers.net')],
        DS: [{ type: 'DS', keyTag: 19718, algorithm: 13, digestType: 2, digest: 'ab' }],
        authenticated: true,
      },
      'a.gtld-servers.net': { A: [rr.a('192.5.6.30')] },
    },
    servers: {
      '192.5.6.30': {
        'example.com': { authority: [rr.ns('ns1.dns-host.net'), rr.ns('ns2.dns-host.org')] },
      },
      '198.51.100.1': { 'example.com': authoritative(2026120401) },
      '203.0.113.2': { 'example.com': authoritative(2026120401) },
    },
  };
}

function authoritative(serial: number) {
  return {
    authoritative: true,
    NS: [rr.ns('ns1.dns-host.net'), rr.ns('ns2.dns-host.org')],
    SOA: [
      {
        type: 'SOA' as const,
        mname: 'ns1.dns-host.net',
        rname: 'h.example.com',
        serial,
        refresh: 7200,
        retry: 900,
        expire: 1209600,
        minimum: 3600,
      },
    ],
  };
}

const opts = { checks: ['dns.'] };

describe('dns.addresses', () => {
  it('reports dual-stack addresses', async () => {
    const run = await runModule(dnsModule, 'example.com', zone(), opts);
    expect(run.result('dns.addresses')).toMatchObject({ status: 'pass', outcome: 'dual-stack' });
  });

  it('flags private addresses in public DNS', async () => {
    const site = zone();
    site.dns!['example.com']!.A = [rr.a('10.1.2.3')];
    const run = await runModule(dnsModule, 'example.com', site, opts);
    expect(run.result('dns.addresses')).toMatchObject({ status: 'fail', outcome: 'non-public' });
  });

  it('detects a visible CNAME at the apex', async () => {
    const site = zone();
    site.dns!['example.com']!.A = [rr.cname('lb.provider.net'), rr.a('93.184.215.14')];
    const run = await runModule(dnsModule, 'example.com', site, opts);
    expect(run.result('dns.addresses').outcome).toBe('apex-cname');
  });
});

describe('dns.nameservers', () => {
  it('passes with two resolvable nameservers on different networks', async () => {
    const run = await runModule(dnsModule, 'example.com', zone(), opts);
    expect(run.result('dns.nameservers')).toMatchObject({ status: 'pass', outcome: 'ok' });
  });

  it('distinguishes NXDOMAIN, SERVFAIL and resolver timeouts', async () => {
    const gone = await runModule(
      dnsModule,
      'missing-domain.com',
      {},
      { checks: ['dns.nameservers'] },
    );
    expect(gone.result('dns.nameservers')).toMatchObject({ status: 'fail', outcome: 'nxdomain' });

    const broken = zone();
    broken.dns!['example.com']!.NS = 'SERVFAIL';
    expect(
      (await runModule(dnsModule, 'example.com', broken, opts)).result('dns.nameservers').outcome,
    ).toBe('servfail');

    const slow = zone();
    slow.dns!['example.com']!.NS = 'timeout';
    expect(
      (await runModule(dnsModule, 'example.com', slow, opts)).result('dns.nameservers').status,
    ).toBe('unavailable');
  });

  it('warns about a single nameserver', async () => {
    const site = zone();
    site.dns!['example.com']!.NS = [rr.ns('ns1.dns-host.net')];
    const run = await runModule(dnsModule, 'example.com', site, opts);
    expect(run.result('dns.nameservers').outcome).toBe('single');
  });
});

describe('dns.delegation', () => {
  it('passes when registry and nameservers agree', async () => {
    const run = await runModule(dnsModule, 'example.com', zone(), opts);
    expect(run.result('dns.delegation')).toMatchObject({ status: 'pass', outcome: 'consistent' });
    expect(run.net.calls).toContain('DNS NS example.com @192.5.6.30');
  });

  it('finds a lame nameserver', async () => {
    const site = zone();
    site.servers!['203.0.113.2'] = { 'example.com': { SOA: 'REFUSED' } };
    const run = await runModule(dnsModule, 'example.com', site, opts);
    expect(run.result('dns.delegation')).toMatchObject({ status: 'fail', outcome: 'lame' });
    expect(run.result('dns.delegation').params.lame).toEqual(['ns2.dns-host.org']);
  });

  it('warns on differing SOA serials and NS sets', async () => {
    const serials = zone();
    serials.servers!['203.0.113.2'] = { 'example.com': authoritative(2026110101) };
    expect(
      (await runModule(dnsModule, 'example.com', serials, opts)).result('dns.delegation').outcome,
    ).toBe('serial-mismatch');

    const sets = zone();
    sets.servers!['192.5.6.30'] = {
      'example.com': { authority: [rr.ns('ns1.old-host.net'), rr.ns('ns2.old-host.net')] },
    };
    expect(
      (await runModule(dnsModule, 'example.com', sets, opts)).result('dns.delegation').outcome,
    ).toBe('mismatch');
  });
});

describe('staleSerials', () => {
  const answer = (server: string, serial: number, primary: string) => ({ server, serial, primary });

  it('compares serials only among servers that share a primary', () => {
    // Two providers, each with its own numbering (one of them always uses 1).
    expect(
      staleSerials([
        answer('dns1.provider-a.net', 1656468023, 'dns1.provider-a.net'),
        answer('dns2.provider-a.net', 1656468023, 'dns1.provider-a.net'),
        answer('ns-1.provider-b.org', 1, 'ns-1.provider-b.org'),
        answer('ns-2.provider-b.org', 1, 'ns-1.provider-b.org'),
      ]),
    ).toEqual([]);
  });

  it('draws no conclusion when a server is ahead of the primary', () => {
    expect(
      staleSerials([
        answer('ns1.big.example', 1043360721, 'ns1.big.example'),
        answer('ns2.big.example', 1043926239, 'ns1.big.example'),
      ]),
    ).toEqual([]);
  });

  it('reports secondaries behind the primary, or disagreeing behind a hidden primary', () => {
    expect(
      staleSerials([
        answer('ns1.host.example', 2026120401, 'ns1.host.example'),
        answer('ns2.host.example', 2026110101, 'ns1.host.example'),
      ]).sort(),
    ).toEqual([2026110101, 2026120401]);
    expect(
      staleSerials([
        answer('ns1.host.example', 7, 'hidden.host.example'),
        answer('ns2.host.example', 8, 'hidden.host.example'),
      ]).sort(),
    ).toEqual([7, 8]);
  });

  it('handles serial wrap-around (RFC 1982)', () => {
    expect(
      staleSerials([
        answer('ns1.host.example', 5, 'ns1.host.example'),
        answer('ns2.host.example', 4294967290, 'ns1.host.example'),
      ]).sort((a, b) => a - b),
    ).toEqual([5, 4294967290]);
  });
});

describe('dns.dnssec', () => {
  it('reports an unsigned zone without alarm', async () => {
    const run = await runModule(dnsModule, 'example.com', zone(), opts);
    expect(run.result('dns.dnssec')).toMatchObject({
      status: 'pass',
      outcome: 'unsigned',
      severity: 'info',
    });
  });

  it('passes a validated zone and flags a bogus one', async () => {
    const signed = zone();
    Object.assign(signed.dns!['example.com']!, {
      DS: [{ type: 'DS', keyTag: 1, algorithm: 13, digestType: 2, digest: 'aa' }],
      DNSKEY: [{ type: 'DNSKEY', flags: 257, protocol: 3, algorithm: 13, keyBytes: 64 }],
      authenticated: true,
    });
    expect(
      (await runModule(dnsModule, 'example.com', signed, opts)).result('dns.dnssec').outcome,
    ).toBe('validated');

    const bogus = zone();
    Object.assign(bogus.dns!['example.com']!, {
      DS: [{ type: 'DS', keyTag: 1, algorithm: 13, digestType: 2, digest: 'aa' }],
      bogus: true,
    });
    const run = await runModule(dnsModule, 'example.com', bogus, opts);
    expect(run.result('dns.dnssec')).toMatchObject({
      status: 'fail',
      outcome: 'bogus',
      severity: 'critical',
    });

    // A SERVFAIL that persists with checking disabled is not DNSSEC's fault.
    const broken = zone();
    broken.dns!['example.com']!.SOA = 'SERVFAIL';
    const other = await runModule(dnsModule, 'example.com', broken, opts);
    expect(other.result('dns.dnssec').outcome).toBe('servfail');
  });
});

describe('dns.caa', () => {
  const withCaa = (value: string): FakeSite => {
    const site = zone();
    site.dns!['example.com']!.CAA = [rr.caa(0, 'issue', value)];
    site.tls = { 'example.com': { chain: [cert({ issuer: "CN=R11,O=Let's Encrypt,C=US" })] } };
    return site;
  };

  it('passes when the current issuer is allowed', async () => {
    const run = await runModule(dnsModule, 'example.com', withCaa('letsencrypt.org'), opts);
    expect(run.result('dns.caa')).toMatchObject({ status: 'pass', outcome: 'authorized' });
  });

  it('warns when renewal would be refused', async () => {
    const run = await runModule(dnsModule, 'example.com', withCaa('digicert.com'), opts);
    expect(run.result('dns.caa')).toMatchObject({
      status: 'warn',
      outcome: 'issuer-not-authorized',
    });
  });

  it('inherits CAA from the parent name', async () => {
    const site = withCaa('letsencrypt.org');
    site.dns!['www.example.com'] = { A: [rr.a('93.184.215.14')] };
    site.tls = { 'www.example.com': { chain: [cert({ issuer: "CN=R11,O=Let's Encrypt,C=US" })] } };
    const run = await runModule(dnsModule, 'www.example.com', site, opts);
    expect(run.result('dns.caa').params.name).toBe('example.com');
  });
});

describe('dns.propagation', () => {
  it('accepts CDN-style varying addresses but warns when some resolvers miss the record', async () => {
    const site = zone();
    site.servers!['1.1.1.1'] = { 'example.com': { A: [rr.a('93.184.215.14')] } };
    site.servers!['8.8.8.8'] = { 'example.com': { A: [rr.a('93.184.215.15')] } };
    site.servers!['9.9.9.9'] = { 'example.com': { A: [rr.a('93.184.215.14')] } };
    expect(
      (await runModule(dnsModule, 'example.com', site, opts)).result('dns.propagation').outcome,
    ).toBe('varies');

    site.servers!['8.8.8.8'] = {};
    expect(
      (await runModule(dnsModule, 'example.com', site, opts)).result('dns.propagation').outcome,
    ).toBe('partial');
  });

  it('can be turned off', async () => {
    const run = await runModule(dnsModule, 'example.com', zone(), { ...opts, publicResolvers: [] });
    expect(run.result('dns.propagation').status).toBe('unsupported');
  });
});
