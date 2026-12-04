import { describe, expect, it } from 'vitest';
import { domainModule } from '../../src/checks/domain/index.js';
import { serverFor } from '../../src/checks/domain/rdap.js';
import { hostingModule } from '../../src/checks/hosting/index.js';
import { rr, type FakeSite } from '../helpers/fake-net.js';
import { runModule } from '../helpers/run.js';

const json = { 'content-type': 'application/rdap+json' };
const bootstrap = JSON.stringify({
  services: [
    [['com', 'net'], ['https://rdap.verisign.com/com/v1/']],
    [['uk'], ['https://rdap.nominet.uk/uk/']],
  ],
});

function rdapSite(domain: object, status = 200): FakeSite {
  return {
    http: {
      'https://data.iana.org/rdap/dns.json': {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: bootstrap,
      },
      'https://rdap.verisign.com/com/v1/domain/example.com': {
        status,
        headers: json,
        body: JSON.stringify(domain),
      },
    },
  };
}

function domainRecord(expiration: string, status: string[] = ['client transfer prohibited']) {
  return {
    objectClassName: 'domain',
    ldhName: 'EXAMPLE.COM',
    status,
    events: [
      { eventAction: 'registration', eventDate: '1995-08-14T04:00:00Z' },
      { eventAction: 'expiration', eventDate: expiration },
    ],
    entities: [
      {
        roles: ['registrar'],
        vcardArray: [
          'vcard',
          [
            ['version', {}, 'text', '4.0'],
            ['fn', {}, 'text', 'Example Registrar, Inc.'],
          ],
        ],
      },
      { roles: ['registrant'], vcardArray: ['vcard', [['fn', {}, 'text', 'Private Person']]] },
    ],
    nameservers: [{ ldhName: 'A.IANA-SERVERS.NET' }],
    secureDNS: { delegationSigned: true },
  };
}

describe('domain.registration', () => {
  it('picks the longest matching bootstrap entry', () => {
    const services = [
      [['uk'], ['https://uk.example/']],
      [['co.uk'], ['https://co-uk.example']],
    ];
    expect(serverFor(services, 'shop.co.uk')).toBe('https://co-uk.example/');
    expect(serverFor(services, 'example.org')).toBeNull();
  });

  it('reports an active registration without exposing contacts', async () => {
    const run = await runModule(
      domainModule,
      'example.com',
      rdapSite(domainRecord('2027-08-13T04:00:00Z')),
    );
    const result = run.result('domain.registration');
    expect(result).toMatchObject({ status: 'pass', outcome: 'active' });
    expect(result.summary).toContain('Example Registrar, Inc.');
    expect(JSON.stringify(result)).not.toContain('Private Person');
  });

  it('warns before expiry and fails on hold', async () => {
    const soon = await runModule(
      domainModule,
      'example.com',
      rdapSite(domainRecord('2026-12-20T00:00:00Z')),
    );
    expect(soon.result('domain.registration')).toMatchObject({
      status: 'warn',
      outcome: 'expires-soon',
    });

    const hold = await runModule(
      domainModule,
      'example.com',
      rdapSite(domainRecord('2027-08-13T04:00:00Z', ['client hold'])),
    );
    expect(hold.result('domain.registration')).toMatchObject({
      status: 'fail',
      outcome: 'on-hold',
      severity: 'critical',
    });

    const grace = await runModule(
      domainModule,
      'example.com',
      rdapSite(domainRecord('2026-11-30T00:00:00Z', ['active', 'auto renew period'])),
    );
    expect(grace.result('domain.registration').outcome).toBe('grace-period');
  });

  it('is unsupported where the registry has no RDAP, and unavailable when it is down', async () => {
    const noRdap = await runModule(domainModule, 'example.rs', rdapSite({}));
    expect(noRdap.result('domain.registration')).toMatchObject({
      status: 'unsupported',
      outcome: 'no-rdap',
    });

    const down = await runModule(domainModule, 'example.com', {
      http: { 'https://data.iana.org/rdap/dns.json': 'connect_timeout' },
    });
    expect(down.result('domain.registration').status).toBe('unavailable');
  });
});

describe('hosting expectations', () => {
  const site: FakeSite = {
    dns: {
      'example.com': {
        A: [rr.a('198.51.100.20')],
        NS: [rr.ns('ns1.host.example'), rr.ns('ns2.host.example')],
        MX: [rr.mx(10, 'mx.host.example')],
      },
    },
  };

  it('does not apply without expectations', async () => {
    const run = await runModule(hostingModule, 'example.com', site);
    expect(run.result('hosting.addresses').status).toBe('not_applicable');
  });

  it('flags a site that points away from the hosting account', async () => {
    const run = await runModule(hostingModule, 'example.com', site, {
      expectations: {
        addresses: ['203.0.113.7'],
        nameservers: ['NS1.host.example.', 'ns2.host.example'],
      },
    });
    expect(run.result('hosting.addresses')).toMatchObject({
      status: 'fail',
      outcome: 'unexpected',
    });
    expect(run.result('hosting.nameservers')).toMatchObject({ status: 'pass', outcome: 'match' });
  });

  it('compares mail exchangers in email scans', async () => {
    const run = await runModule(hostingModule, 'example.com', site, {
      profile: 'email',
      expectations: { mailExchangers: ['mx.host.example', 'mx2.host.example'] },
    });
    expect(run.result('hosting.mail')).toMatchObject({ status: 'warn', outcome: 'partial' });
  });
});
