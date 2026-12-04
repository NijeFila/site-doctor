import { X509Certificate } from 'node:crypto';
import type { DetailedPeerCertificate } from 'node:tls';
import type { CertificateInfo } from '@site-doctor/core';

const MAX_CHAIN_LENGTH = 10;

/** Splits Node's `DNS:a, IP Address:1.2.3.4` list; values with special characters are JSON-quoted. */
function splitEntries(value: string): string[] {
  const entries: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];
    if (char === '"' && value[i - 1] !== '\\') quoted = !quoted;
    if (!quoted && char === ',' && value[i + 1] === ' ') {
      entries.push(current);
      current = '';
      i += 1;
      continue;
    }
    current += char;
  }
  if (current !== '') entries.push(current);
  return entries;
}

/** DNS names from a subjectAltName string; IP addresses get an `IP:` prefix. Other kinds are dropped. */
export function parseSubjectAltNames(value: string | undefined): string[] {
  if (value === undefined || value === '') return [];
  const names: string[] = [];
  for (const entry of splitEntries(value)) {
    const colon = entry.indexOf(':');
    if (colon === -1) continue;
    const kind = entry.slice(0, colon).trim();
    let data = entry.slice(colon + 1);
    if (data.startsWith('"')) {
      try {
        data = String(JSON.parse(data));
      } catch {
        continue;
      }
    }
    if (kind === 'DNS') names.push(data);
    else if (kind === 'IP Address') names.push(`IP:${data}`);
  }
  return names;
}

function distinguishedName(value: string): string {
  return value.split('\n').join(', ');
}

export function certificateInfo(raw: Buffer): CertificateInfo {
  const cert = new X509Certificate(raw);
  const key = cert.publicKey;
  const details = key.asymmetricKeyDetails;
  const publicKey: CertificateInfo['publicKey'] = { type: key.asymmetricKeyType ?? 'unknown' };
  if (details?.modulusLength !== undefined) publicKey.bits = details.modulusLength;
  if (details?.namedCurve !== undefined) publicKey.curve = details.namedCurve;

  const info: CertificateInfo = {
    subject: distinguishedName(cert.subject),
    issuer: distinguishedName(cert.issuer),
    subjectAltNames: parseSubjectAltNames(cert.subjectAltName),
    serialNumber: cert.serialNumber,
    notBefore: cert.validFromDate.toISOString(),
    notAfter: cert.validToDate.toISOString(),
    fingerprintSha256: cert.fingerprint256,
    publicKey,
    isCA: cert.ca,
    selfIssued: cert.subject === cert.issuer,
  };
  // Older Node.js releases do not have this property; it is simply undefined there.
  if (cert.signatureAlgorithm !== undefined) info.signatureAlgorithm = cert.signatureAlgorithm;
  return info;
}

/**
 * Walks the peer certificate chain leaf first. Node links each certificate to its issuer and
 * marks the root by pointing it at itself; a seen-set and a length cap guard against
 * anything else.
 */
export function certificateChain(peer: DetailedPeerCertificate): CertificateInfo[] {
  const chain: CertificateInfo[] = [];
  const seen = new Set<string>();
  let current: DetailedPeerCertificate | undefined = peer;
  while (current?.raw !== undefined && chain.length < MAX_CHAIN_LENGTH) {
    if (seen.has(current.fingerprint256)) break;
    seen.add(current.fingerprint256);
    chain.push(certificateInfo(current.raw));
    const issuer: DetailedPeerCertificate | undefined = current.issuerCertificate;
    if (issuer === current) break;
    current = issuer;
  }
  return chain;
}
