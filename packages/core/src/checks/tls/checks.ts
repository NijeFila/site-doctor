import { defineCheck, outcome, type CheckOutcome, type EvidenceInput } from '../../engine/check.js';
import type { ScanContext } from '../../engine/context.js';
import type { ObservationError } from '../../net/observed.js';
import type { CertificateInfo, TlsHandshake } from '../../net/types.js';
import { errorEvidence, isTargetFailure } from '../shared/failures.js';

const DAY_MS = 86_400_000;

function source(handshake?: TlsHandshake) {
  return [
    {
      kind: 'tls',
      detail:
        handshake === undefined
          ? 'TLS handshake on port 443'
          : `TLS handshake with ${handshake.remoteAddress}:443`,
    },
  ];
}

function certificateEvidence(handshake: TlsHandshake): EvidenceInput[] {
  const leaf = handshake.chain[0];
  const evidence: EvidenceInput[] = [];
  if (leaf !== undefined) {
    evidence.push(
      { type: 'fact', key: 'subject', value: leaf.subject },
      { type: 'fact', key: 'issuer', value: leaf.issuer },
      { type: 'fact', key: 'not_before', value: leaf.notBefore },
      { type: 'fact', key: 'not_after', value: leaf.notAfter },
      { type: 'list', key: 'subject_alt_names', items: leaf.subjectAltNames },
      { type: 'fact', key: 'fingerprint_sha256', value: leaf.fingerprintSha256 },
    );
  }
  evidence.push({
    type: 'table',
    key: 'chain',
    columns: ['subject', 'issuer', 'not_after'],
    rows: handshake.chain.map((cert) => ({
      subject: cert.subject,
      issuer: cert.issuer,
      not_after: cert.notAfter,
    })),
  });
  if (handshake.verificationError !== undefined) {
    evidence.push({ type: 'fact', key: 'verification_error', value: handshake.verificationError });
  }
  return evidence;
}

type HandshakeFact = { ok: true; handshake: TlsHandshake } | { ok: false; result: CheckOutcome };

/**
 * The handshake every TLS check reads, or the outcome to report when there is none.
 * Connection failures on an https start URL are already reported by http.reachability,
 * so here they become not_applicable instead of a second failure.
 */
async function handshakeFor(ctx: ScanContext): Promise<HandshakeFact> {
  const observed = await ctx.tls(ctx.target.hostname);
  if (observed.ok) return { ok: true, handshake: observed.value };
  return { ok: false, result: failureOutcome(ctx, observed.error) };
}

function failureOutcome(ctx: ScanContext, error: ObservationError): CheckOutcome {
  const extra = {
    params: { hostname: ctx.target.hostname },
    evidence: errorEvidence(error),
    sources: source(),
  };
  if (!isTargetFailure(error)) return outcome.other('not-measured', 'unavailable', extra);
  if (error.code === 'tls_error') return outcome.fail('handshake-failed', 'critical', extra);
  if (ctx.target.url.protocol === 'https:')
    return outcome.other('unreachable', 'not_applicable', extra);
  return outcome.fail('no-https', 'high', extra);
}

/** Checks other than tls.certificate-trust leave handshake failures to it. */
function deferred(result: CheckOutcome): CheckOutcome {
  if (result.status !== 'fail') return result;
  return outcome.other(
    'no-certificate',
    'not_applicable',
    result.params === undefined ? {} : { params: result.params },
  );
}

const VALIDITY_ERRORS = new Set(['CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID']);
const SELF_SIGNED_ERRORS = new Set(['DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN']);
const MISSING_ISSUER_ERRORS = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_GET_ISSUER_CERT',
]);

export const certificateTrust = defineCheck({
  id: 'tls.certificate-trust',
  category: 'tls',
  profiles: ['site'],
  async run(ctx) {
    const fact = await handshakeFor(ctx);
    if (!fact.ok) return fact.result;
    const { handshake } = fact;
    const leaf = handshake.chain[0];
    const params = {
      hostname: handshake.hostname,
      issuer: leaf?.issuer ?? '',
      error: handshake.verificationError ?? '',
    };
    const extra = { params, evidence: certificateEvidence(handshake), sources: source(handshake) };

    if (handshake.chainTrusted) return outcome.pass('trusted', extra);
    const error = handshake.verificationError ?? '';
    // Expiry has its own check with dates and thresholds; reporting it here too would double it.
    if (VALIDITY_ERRORS.has(error)) return outcome.other('see-validity', 'not_applicable', extra);
    if (SELF_SIGNED_ERRORS.has(error)) return outcome.fail('self-signed', 'critical', extra);
    if (error === 'CERT_REVOKED') return outcome.fail('revoked', 'critical', extra);
    if (MISSING_ISSUER_ERRORS.has(error)) {
      // A lone leaf signed by someone else means the server did not send its intermediate.
      // A longer chain that still does not verify ends at an issuer nobody trusts.
      const lonelyLeaf = handshake.chain.length === 1 && leaf !== undefined && !leaf.selfIssued;
      return lonelyLeaf
        ? outcome.fail('incomplete-chain', 'high', extra)
        : outcome.fail('untrusted-issuer', 'critical', extra);
    }
    return outcome.fail('untrusted', 'critical', extra);
  },
});

export const hostnameCoverage = defineCheck({
  id: 'tls.hostname',
  category: 'tls',
  profiles: ['site'],
  async run(ctx) {
    const fact = await handshakeFor(ctx);
    if (!fact.ok) return deferred(fact.result);
    const { handshake } = fact;
    const names = handshake.chain[0]?.subjectAltNames ?? [];
    const extra = {
      params: { hostname: handshake.hostname, names },
      evidence: [{ type: 'list' as const, key: 'subject_alt_names', items: names }],
      sources: source(handshake),
    };
    return handshake.hostnameMatches
      ? outcome.pass('covered', extra)
      : outcome.fail('mismatch', 'critical', extra);
  },
});

/**
 * Renewal thresholds scale with the certificate's lifetime: a 90-day certificate with
 * 20 days left is overdue for renewal, a 6-day certificate with 20 hours left is not.
 * Warn when less than a third of the lifetime (at most 30 days) remains; fail under a
 * sixth (at most 7 days).
 */
export function expiryThresholds(cert: Pick<CertificateInfo, 'notBefore' | 'notAfter'>): {
  warnMs: number;
  failMs: number;
} {
  const lifetime = Math.max(0, Date.parse(cert.notAfter) - Date.parse(cert.notBefore));
  return {
    warnMs: Math.min(lifetime / 3, 30 * DAY_MS),
    failMs: Math.min(lifetime / 6, 7 * DAY_MS),
  };
}

export const expiry = defineCheck({
  id: 'tls.expiry',
  category: 'tls',
  profiles: ['site'],
  async run(ctx) {
    const fact = await handshakeFor(ctx);
    if (!fact.ok) return deferred(fact.result);
    const leaf = fact.handshake.chain[0];
    if (leaf === undefined) return outcome.other('no-certificate', 'inconclusive');

    const now = ctx.now().getTime();
    const remainingMs = Date.parse(leaf.notAfter) - now;
    const daysLeft = Math.floor(remainingMs / DAY_MS);
    const hoursLeft = Math.floor(remainingMs / 3_600_000);
    const params = {
      notAfter: leaf.notAfter,
      notBefore: leaf.notBefore,
      daysLeft,
      hoursLeft,
      issuer: leaf.issuer,
    };
    const extra = {
      params,
      evidence: [
        { type: 'fact' as const, key: 'not_before', value: leaf.notBefore },
        { type: 'fact' as const, key: 'not_after', value: leaf.notAfter },
        { type: 'fact' as const, key: 'issuer', value: leaf.issuer },
      ],
      sources: source(fact.handshake),
    };

    if (Date.parse(leaf.notBefore) > now) return outcome.fail('not-yet-valid', 'critical', extra);
    if (remainingMs <= 0) return outcome.fail('expired', 'critical', extra);
    const { warnMs, failMs } = expiryThresholds(leaf);
    if (remainingMs < failMs) return outcome.fail('expires-very-soon', 'high', extra);
    if (remainingMs < warnMs) return outcome.warn('expires-soon', 'medium', extra);
    return outcome.pass('valid', extra);
  },
});

const WEAK_SIGNATURE = /\b(md5|sha1)\b|sha1with|md5with/i;

export const certificateDetails = defineCheck({
  id: 'tls.certificate-details',
  category: 'tls',
  profiles: ['site'],
  async run(ctx) {
    const fact = await handshakeFor(ctx);
    if (!fact.ok) return deferred(fact.result);
    const leaf = fact.handshake.chain[0];
    if (leaf === undefined) return outcome.other('no-certificate', 'inconclusive');
    const key = leaf.publicKey;
    const keyText =
      key.bits !== undefined
        ? `${key.type.toUpperCase()} ${key.bits}`
        : `${key.type.toUpperCase()}${key.curve === undefined ? '' : ` ${key.curve}`}`;
    const params = { key: keyText, signature: leaf.signatureAlgorithm ?? '', issuer: leaf.issuer };
    const extra = {
      params,
      evidence: [
        { type: 'fact' as const, key: 'public_key', value: keyText },
        {
          type: 'fact' as const,
          key: 'signature_algorithm',
          value: leaf.signatureAlgorithm ?? null,
        },
        { type: 'fact' as const, key: 'serial_number', value: leaf.serialNumber },
      ],
      sources: source(fact.handshake),
    };
    if (key.type.toLowerCase() === 'rsa' && key.bits !== undefined && key.bits < 2048)
      return outcome.fail('weak-key', 'high', extra);
    if (leaf.signatureAlgorithm !== undefined && WEAK_SIGNATURE.test(leaf.signatureAlgorithm)) {
      return outcome.fail('weak-signature', 'high', extra);
    }
    return outcome.pass('ok', extra);
  },
});

export const protocol = defineCheck({
  id: 'tls.protocol',
  category: 'tls',
  profiles: ['site'],
  async run(ctx) {
    const fact = await handshakeFor(ctx);
    if (!fact.ok) return deferred(fact.result);
    const { handshake } = fact;
    const params = {
      protocol: handshake.protocol ?? '',
      cipher: handshake.cipher ?? '',
      alpn: handshake.alpn ?? '',
    };
    const extra = {
      params,
      evidence: [
        { type: 'fact' as const, key: 'protocol', value: handshake.protocol },
        { type: 'fact' as const, key: 'cipher', value: handshake.cipher },
        { type: 'fact' as const, key: 'alpn', value: handshake.alpn },
      ],
      sources: source(handshake),
    };
    if (handshake.protocol === 'TLSv1.3' || handshake.protocol === 'TLSv1.2')
      return outcome.pass('modern', extra);
    if (handshake.protocol === null) return outcome.other('unknown', 'inconclusive', extra);
    return outcome.warn('legacy', 'medium', extra);
  },
});

export const tlsChecks = [certificateTrust, hostnameCoverage, expiry, certificateDetails, protocol];
