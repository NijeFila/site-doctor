import dgram from 'node:dgram';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDnsClient } from '../src/index.js';
import { netError } from './helpers/adapter.js';
import { record, startFakeDns, type FakeDns } from './helpers/fake-dns.js';

let dns: FakeDns;

beforeAll(async () => {
  dns = await startFakeDns();
});
afterAll(async () => {
  await dns.close();
});

function client(resolvers = [dns.resolver]) {
  return createDnsClient({ resolvers });
}

const query = { timeoutMs: 1000 } as const;

describe('DNS client: answers', () => {
  it('returns NOERROR answers with flags, server and transport', async () => {
    dns.on('ok.example', 'A', {
      answers: [record('OK.Example.', 'A', '192.0.2.1', 120)],
      authoritative: true,
    });
    const response = await client().query({ ...query, name: 'ok.example', type: 'A' });
    expect(response.rcode).toBe('NOERROR');
    expect(response.answers).toEqual([
      { name: 'ok.example', ttl: 120, data: { type: 'A', address: '192.0.2.1' } },
    ]);
    expect(response.flags).toEqual({
      authoritative: true,
      authenticData: false,
      truncated: false,
      recursionAvailable: true,
    });
    expect(response.server).toBe(dns.resolver);
    expect(response.transport).toBe('udp');
    expect(response.durationMs).toBeGreaterThanOrEqual(0);
  });

  it.each(['NXDOMAIN', 'SERVFAIL', 'REFUSED'] as const)(
    'returns %s as a response',
    async (rcode) => {
      dns.on(`${rcode.toLowerCase()}.example`, 'A', { rcode });
      const response = await client().query({
        ...query,
        name: `${rcode.toLowerCase()}.example`,
        type: 'A',
      });
      expect(response.rcode).toBe(rcode);
      expect(response.answers).toEqual([]);
    },
  );

  it('returns NODATA as NOERROR with no answers and the SOA in authority', async () => {
    dns.on('nodata.example', 'AAAA', {
      authorities: [
        record('nodata.example', 'SOA', {
          mname: 'NS1.nodata.example',
          rname: 'hostmaster.nodata.example',
          serial: 2026120401,
          refresh: 3600,
          retry: 600,
          expire: 604800,
          minimum: 300,
        }),
      ],
    });
    const response = await client().query({ ...query, name: 'nodata.example', type: 'AAAA' });
    expect(response.rcode).toBe('NOERROR');
    expect(response.answers).toEqual([]);
    expect(response.authority[0]?.data).toEqual({
      type: 'SOA',
      mname: 'ns1.nodata.example',
      rname: 'hostmaster.nodata.example',
      serial: 2026120401,
      refresh: 3600,
      retry: 600,
      expire: 604800,
      minimum: 300,
    });
  });

  it('parses MX, multi-string TXT, CAA, DS, DNSKEY and RRSIG records', async () => {
    const name = 'records.example';
    dns.on(name, 'MX', {
      answers: [record(name, 'MX', { preference: 10, exchange: 'Mail.records.example' })],
    });
    dns.on(name, 'TXT', {
      answers: [record(name, 'TXT', ['v=spf1 include:a.example ', '-all', 'čćž'])],
    });
    dns.on(name, 'CAA', {
      answers: [record(name, 'CAA', { flags: 128, tag: 'issue', value: 'letsencrypt.org' })],
    });
    dns.on(name, 'DS', {
      answers: [
        record(name, 'DS', {
          keyTag: 12345,
          algorithm: 13,
          digestType: 2,
          digest: Buffer.from('a1b2c3d4', 'hex'),
        }),
        record(name, 'RRSIG', {
          typeCovered: 'DS',
          algorithm: 13,
          labels: 2,
          originalTTL: 3600,
          expiration: 1_800_000_000,
          inception: 1_700_000_000,
          keyTag: 999,
          signersName: 'Example',
          signature: Buffer.alloc(64, 1),
        }),
      ],
    });
    dns.on(name, 'DNSKEY', {
      answers: [record(name, 'DNSKEY', { flags: 257, algorithm: 13, key: Buffer.alloc(64, 7) })],
    });

    const c = client();
    const [mx, txt, caa, ds, dnskey] = await Promise.all(
      (['MX', 'TXT', 'CAA', 'DS', 'DNSKEY'] as const).map((type) =>
        c.query({ ...query, name, type }),
      ),
    );
    expect(mx?.answers[0]?.data).toEqual({
      type: 'MX',
      preference: 10,
      exchange: 'mail.records.example',
    });
    expect(txt?.answers[0]?.data).toEqual({
      type: 'TXT',
      strings: ['v=spf1 include:a.example ', '-all', 'čćž'],
    });
    expect(caa?.answers[0]?.data).toEqual({
      type: 'CAA',
      flags: 128,
      tag: 'issue',
      value: 'letsencrypt.org',
    });
    expect(ds?.answers.map((r) => r.data)).toEqual([
      { type: 'DS', keyTag: 12345, algorithm: 13, digestType: 2, digest: 'a1b2c3d4' },
      {
        type: 'RRSIG',
        typeCovered: 'DS',
        algorithm: 13,
        signer: 'example',
        expiration: 1_800_000_000,
      },
    ]);
    expect(dnskey?.answers[0]?.data).toEqual({
      type: 'DNSKEY',
      flags: 257,
      protocol: 3,
      algorithm: 13,
      keyBytes: 64,
    });
  });

  it('reports record types it does not model as OTHER', async () => {
    dns.on('other.example', 'TXT', {
      answers: [
        record('other.example', 'SRV', { priority: 1, weight: 1, port: 443, target: 'x.example' }),
      ],
    });
    const response = await client().query({ ...query, name: 'other.example', type: 'TXT' });
    expect(response.answers[0]?.data).toEqual({ type: 'OTHER', rrtype: 'SRV' });
  });
});

describe('DNS client: query flags', () => {
  it('sends EDNS0 with a 1232-byte UDP size, RD by default, and DO/CD on request', async () => {
    dns.on('flags.example', 'A', (q) => ({ authenticData: q.dnssecOk }));
    const c = client();

    const plain = await c.query({ ...query, name: 'flags.example', type: 'A' });
    const plainQuery = dns.queries.at(-1);
    expect(plainQuery).toMatchObject({
      recursionDesired: true,
      checkingDisabled: false,
      dnssecOk: false,
      udpPayloadSize: 1232,
    });
    expect(plain.flags.authenticData).toBe(false);

    const secure = await c.query({
      ...query,
      name: 'flags.example',
      type: 'A',
      dnssecOk: true,
      checkingDisabled: true,
      recursionDesired: false,
    });
    expect(dns.queries.at(-1)).toMatchObject({
      recursionDesired: false,
      checkingDisabled: true,
      dnssecOk: true,
    });
    expect(secure.flags.authenticData).toBe(true);
  });

  it('uses a fresh random ID per query', async () => {
    dns.on('ids.example', 'A', {});
    const c = client();
    for (let i = 0; i < 5; i += 1) await c.query({ ...query, name: 'ids.example', type: 'A' });
    const ids = new Set(dns.queries.filter((q) => q.name === 'ids.example').map((q) => q.id));
    expect(ids.size).toBeGreaterThan(1);
  });
});

describe('DNS client: transport', () => {
  it('ignores a forged reply with the wrong ID or question and accepts the real one', async () => {
    dns.on('forged.example', 'A', {
      forged: ['wrong-id', 'wrong-name', 'garbage'],
      answers: [record('forged.example', 'A', '192.0.2.10')],
    });
    const response = await client().query({ ...query, name: 'forged.example', type: 'A' });
    expect(response.answers.map((r) => r.data)).toEqual([{ type: 'A', address: '192.0.2.10' }]);
  });

  it('retries over TCP when the UDP answer is truncated', async () => {
    const answers = Array.from({ length: 40 }, (_, i) =>
      record('big.example', 'TXT', [`record-${i}-${'x'.repeat(60)}`]),
    );
    dns.on('big.example', 'TXT', { truncate: true, answers });
    const response = await client().query({ ...query, name: 'big.example', type: 'TXT' });
    expect(response.transport).toBe('tcp');
    expect(response.answers).toHaveLength(40);
    expect(dns.queries.filter((q) => q.name === 'big.example').map((q) => q.transport)).toEqual([
      'udp',
      'tcp',
    ]);
  });

  it('retries once, then fails over to the next resolver', async () => {
    const silent = dgram.createSocket('udp4');
    let received = 0;
    silent.on('message', () => {
      received += 1;
    });
    await new Promise<void>((resolve) => silent.bind(0, '127.0.0.1', () => resolve()));
    const silentResolver = `127.0.0.1:${silent.address().port}`;
    dns.on('failover.example', 'A', { answers: [record('failover.example', 'A', '192.0.2.20')] });
    try {
      const started = performance.now();
      const response = await client([silentResolver, dns.resolver]).query({
        name: 'failover.example',
        type: 'A',
        timeoutMs: 1600,
      });
      expect(response.server).toBe(dns.resolver);
      expect(response.answers).toHaveLength(1);
      expect(received).toBe(2);
      expect(performance.now() - started).toBeLessThan(1500);
    } finally {
      silent.close();
    }
  });

  it('rejects with dns_timeout when no resolver answers', async () => {
    dns.on('silent.example', 'A', { drop: true });
    const started = performance.now();
    const error = await netError(
      client().query({ name: 'silent.example', type: 'A', timeoutMs: 500 }),
    );
    expect(error.code).toBe('dns_timeout');
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it('rejects with aborted when the signal fires', async () => {
    dns.on('abort.example', 'A', { drop: true });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);
    const error = await netError(
      client().query({
        name: 'abort.example',
        type: 'A',
        timeoutMs: 5000,
        signal: controller.signal,
      }),
    );
    expect(error.code).toBe('aborted');
  });

  it('rejects invalid names without sending anything', async () => {
    const before = dns.queries.length;
    const error = await netError(
      client().query({ ...query, name: `${'a'.repeat(64)}.example`, type: 'A' }),
    );
    expect(error.code).toBe('dns_error');
    expect(error.detail).toBe('invalid-name');
    expect(dns.queries.length).toBe(before);
  });
});

describe('DNS client: specific servers', () => {
  it.each(['10.0.0.1', '192.168.1.1', '169.254.169.254', '::1', 'fe80::1', 'not-an-ip'])(
    'blocks server %s',
    async (server) => {
      const error = await netError(
        client().query({ ...query, name: 'example.com', type: 'A', server }),
      );
      expect(error.code).toBe('blocked');
    },
  );

  it('allows a configured resolver as server, on its configured port', async () => {
    dns.on('pinned.example', 'A', { answers: [record('pinned.example', 'A', '192.0.2.30')] });
    const response = await client().query({
      ...query,
      name: 'pinned.example',
      type: 'A',
      server: '127.0.0.1',
    });
    expect(response.answers).toHaveLength(1);
  });

  it('applies address exceptions to servers', async () => {
    // A pre-aborted signal stops the query after the policy decision and before any packet
    // is sent, so nothing goes to port 53 on this machine.
    const signal = AbortSignal.abort();
    const options = {
      name: 'example.com',
      type: 'A',
      server: '127.0.0.2',
      timeoutMs: 300,
      signal,
    } as const;
    const strict = createDnsClient({ resolvers: [dns.resolver] });
    const lenient = createDnsClient({
      resolvers: [dns.resolver],
      addressExceptions: { cidrs: ['127.0.0.2/32'] },
    });
    expect((await netError(strict.query(options))).code).toBe('blocked');
    expect((await netError(lenient.query(options))).code).toBe('aborted');
  });
});
