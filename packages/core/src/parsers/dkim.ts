import { parseTagList } from './tag-list.js';

/** A DKIM public key record (RFC 6376 section 3.6.1). */
export interface DkimKeyRecord {
  keyType: string;
  /** Empty when the key has been revoked. */
  publicKey: string;
  testing: boolean;
  /** RSA modulus size in bits, when the key could be decoded. Ed25519 keys are always 256. */
  bits: number | null;
  errors: string[];
}

function base64Bytes(value: string): Uint8Array | null {
  const clean = value.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1) return null;
  try {
    const binary = atob(clean);
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Reads one DER element header; returns tag, content start and length. */
function derElement(
  bytes: Uint8Array,
  offset: number,
): { tag: number; start: number; length: number } | null {
  const tag = bytes[offset];
  let lengthByte = bytes[offset + 1];
  if (tag === undefined || lengthByte === undefined) return null;
  let start = offset + 2;
  let length = lengthByte;
  if (lengthByte & 0x80) {
    const count = lengthByte & 0x7f;
    if (count === 0 || count > 4) return null;
    length = 0;
    for (let i = 0; i < count; i += 1) {
      lengthByte = bytes[start + i];
      if (lengthByte === undefined) return null;
      length = length * 256 + lengthByte;
    }
    start += count;
  }
  if (start + length > bytes.length) return null;
  return { tag, start, length };
}

/** Size of an RSA modulus INTEGER, ignoring the sign padding byte. */
function integerBits(bytes: Uint8Array, element: { start: number; length: number }): number {
  let start = element.start;
  let length = element.length;
  while (length > 0 && bytes[start] === 0) {
    start += 1;
    length -= 1;
  }
  const first = bytes[start] ?? 0;
  return length === 0 ? 0 : (length - 1) * 8 + (32 - Math.clz32(first));
}

/**
 * Modulus size of an RSA key given as SubjectPublicKeyInfo (what DKIM tools publish) or as a
 * bare PKCS#1 RSAPublicKey (which some providers publish anyway).
 */
export function rsaModulusBits(der: Uint8Array): number | null {
  const outer = derElement(der, 0);
  if (outer === null || outer.tag !== 0x30) return null;
  const first = derElement(der, outer.start);
  if (first === null) return null;
  if (first.tag === 0x02) return integerBits(der, first); // PKCS#1: SEQUENCE { modulus, exponent }
  if (first.tag !== 0x30) return null;
  // SPKI: SEQUENCE { AlgorithmIdentifier, BIT STRING { RSAPublicKey } }
  const bitString = derElement(der, first.start + first.length);
  if (bitString === null || bitString.tag !== 0x03) return null;
  const inner = derElement(der, bitString.start + 1);
  if (inner === null || inner.tag !== 0x30) return null;
  const modulus = derElement(der, inner.start);
  if (modulus === null || modulus.tag !== 0x02) return null;
  return integerBits(der, modulus);
}

export function parseDkimKey(record: string): DkimKeyRecord {
  const list = parseTagList(record);
  const errors: string[] = [];
  const version = list.tags.get('v');
  if (version !== undefined && (list.order[0] !== 'v' || version !== 'DKIM1'))
    errors.push('v= must be DKIM1 and come first');
  const keyType = (list.tags.get('k') ?? 'rsa').toLowerCase();
  const publicKey = list.tags.get('p');
  if (publicKey === undefined) errors.push('the p= tag is missing');
  const flags = (list.tags.get('t') ?? '').split(':').map((f) => f.trim().toLowerCase());

  let bits: number | null = null;
  if (publicKey !== undefined && publicKey !== '') {
    const der = base64Bytes(publicKey);
    if (der === null) errors.push('p= is not valid base64');
    else if (keyType === 'ed25519') bits = der.length === 32 ? 256 : null;
    else if (keyType === 'rsa') {
      bits = rsaModulusBits(der);
      if (bits === null) errors.push('p= does not contain a readable RSA public key');
    }
  }
  if (keyType !== 'rsa' && keyType !== 'ed25519') errors.push(`unknown key type k=${keyType}`);
  return { keyType, publicKey: publicKey ?? '', testing: flags.includes('y'), bits, errors };
}
