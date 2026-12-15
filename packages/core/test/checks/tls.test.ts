import { describe, expect, it } from 'vitest';
import { tlsModule } from '../../src/checks/tls/index.js';
import { expiryThresholds } from '../../src/checks/tls/checks.js';
import { cert, type FakeSite } from '../helpers/fake-net.js';
import { runModule } from '../helpers/run.js';

function siteWith(tls: NonNullable<FakeSite['tls']>[string]): FakeSite {
  return { tls: { 'example.com': tls } };
}

describe('tls.certificate-trust', () => {
  it('passes for a trusted chain', async () => {
    const run = await runModule(tlsModule, 'example.com', siteWith({}));
    expect(run.result('tls.certificate-trust')).toMatchObject({
      status: 'pass',
      outcome: 'trusted',
    });
  });

  it('recognises a missing intermediate', async () => {
    const run = await runModule(
      tlsModule,
      'example.com',
      siteWith({
        chainTrusted: false,
        verificationError: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
        chain: [cert()],
      }),
    );
    expect(run.result('tls.certificate-trust')).toMatchObject({
      status: 'fail',
      outcome: 'incomplete-chain',
      severity: 'high',
    });
  });

  it('distinguishes an untrusted private CA from a missing intermediate', async () => {
    const run = await runModule(
      tlsModule,
      'example.com',
      siteWith({
        chainTrusted: false,
        verificationError: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
        chain: [cert(), cert({ subject: 'CN=Corp CA', issuer: 'CN=Corp Root', isCA: true })],
      }),
    );
    expect(run.result('tls.certificate-trust').outcome).toBe('untrusted-issuer');
  });

  it('leaves expired certificates to the expiry check', async () => {
    const run = await runModule(
      tlsModule,
      'example.com',
      siteWith({
        chainTrusted: false,
        verificationError: 'CERT_HAS_EXPIRED',
        chain: [cert({ notAfter: '2026-11-01T00:00:00Z' })],
      }),
    );
    expect(run.result('tls.certificate-trust').status).toBe('not_applicable');
    expect(run.result('tls.expiry')).toMatchObject({
      status: 'fail',
      outcome: 'expired',
      severity: 'critical',
    });
  });

  it('reports a missing HTTPS service once', async () => {
    const run = await runModule(tlsModule, 'http://example.com/', {
      tls: { 'example.com': 'connect_refused' },
    });
    expect(run.result('tls.certificate-trust')).toMatchObject({
      status: 'fail',
      outcome: 'no-https',
    });
    expect(run.result('tls.expiry')).toMatchObject({
      status: 'not_applicable',
      outcome: 'no-certificate',
    });
  });

  it('treats our own failures as unavailable', async () => {
    const run = await runModule(tlsModule, 'example.com', { tls: { 'example.com': 'capacity' } });
    expect(run.result('tls.certificate-trust').status).toBe('unavailable');
    expect(run.result('tls.hostname').status).toBe('unavailable');
  });
});

describe('tls.expiry', () => {
  it('scales thresholds with certificate lifetime', () => {
    const ninetyDays = expiryThresholds({
      notBefore: '2026-01-01T00:00:00Z',
      notAfter: '2026-04-01T00:00:00Z',
    });
    expect(ninetyDays.warnMs / 86_400_000).toBe(30);
    expect(ninetyDays.failMs / 86_400_000).toBe(7);
    const sixDays = expiryThresholds({
      notBefore: '2026-01-01T00:00:00Z',
      notAfter: '2026-01-07T00:00:00Z',
    });
    expect(sixDays.warnMs / 86_400_000).toBe(2);
    expect(sixDays.failMs / 86_400_000).toBe(1);
  });

  it('warns when renewal looks overdue and fails close to expiry', async () => {
    // NOW is 2026-12-04T12:00Z.
    const soon = await runModule(
      tlsModule,
      'example.com',
      siteWith({
        chain: [cert({ notBefore: '2026-09-20T00:00:00Z', notAfter: '2026-12-19T00:00:00Z' })],
      }),
    );
    expect(soon.result('tls.expiry')).toMatchObject({ status: 'warn', outcome: 'expires-soon' });
    const verySoon = await runModule(
      tlsModule,
      'example.com',
      siteWith({
        chain: [cert({ notBefore: '2026-09-10T00:00:00Z', notAfter: '2026-12-08T00:00:00Z' })],
      }),
    );
    expect(verySoon.result('tls.expiry')).toMatchObject({
      status: 'fail',
      outcome: 'expires-very-soon',
    });
    expect(verySoon.result('tls.expiry').summary).toContain('3 days');
  });

  it('accepts short-lived certificates with little time left', async () => {
    const run = await runModule(
      tlsModule,
      'example.com',
      siteWith({
        chain: [cert({ notBefore: '2026-12-02T00:00:00Z', notAfter: '2026-12-08T00:00:00Z' })],
      }),
    );
    expect(run.result('tls.expiry').status).toBe('pass');
  });
});

describe('tls.hostname and details', () => {
  it('fails on a hostname mismatch and lists covered names', async () => {
    const run = await runModule(
      tlsModule,
      'example.com',
      siteWith({ hostnameMatches: false, chain: [cert({ subjectAltNames: ['other.example'] })] }),
      { locale: 'sr' },
    );
    const result = run.result('tls.hostname');
    expect(result).toMatchObject({ status: 'fail', outcome: 'mismatch' });
    expect(result.summary).toContain('other.example');
  });

  it('flags short RSA keys and SHA-1 signatures', async () => {
    const weakKey = await runModule(
      tlsModule,
      'example.com',
      siteWith({ chain: [cert({ publicKey: { type: 'rsa', bits: 1024 } })] }),
    );
    expect(weakKey.result('tls.certificate-details').outcome).toBe('weak-key');
    const sha1 = await runModule(
      tlsModule,
      'example.com',
      siteWith({ chain: [cert({ signatureAlgorithm: 'sha1WithRSAEncryption' })] }),
    );
    expect(sha1.result('tls.certificate-details').outcome).toBe('weak-signature');
  });

  it('names the key without a guessed article', async () => {
    const run = await runModule(tlsModule, 'example.com', siteWith({}));
    expect(run.result('tls.certificate-details').summary).toBe(
      'The certificate key (EC prime256v1) and its signature algorithm are current.',
    );
  });
});
