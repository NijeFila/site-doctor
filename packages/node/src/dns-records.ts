import type { Answer, DecodedPacket } from 'dns-packet';
import type { DnsRcode, DnsRecord, DnsRecordData } from '@site-doctor/core';

const RCODE_NAMES = [
  'NOERROR',
  'FORMERR',
  'SERVFAIL',
  'NXDOMAIN',
  'NOTIMP',
  'REFUSED',
  'YXDOMAIN',
  'YXRRSET',
  'NXRRSET',
  'NOTAUTH',
  'NOTZONE',
];

/** Combines the header RCODE with the EDNS extended bits (RFC 6891) and names it. */
export function rcodeOf(packet: DecodedPacket): DnsRcode {
  const opt = packet.additionals?.find((record) => record.type === 'OPT');
  const extended = opt !== undefined && opt.type === 'OPT' ? opt.extendedRcode : 0;
  const code = (extended << 4) | ((packet.flags ?? 0) & 0x0f);
  if (code === 16) return 'BADVERS';
  return RCODE_NAMES[code] ?? `RCODE${code}`;
}

export function normalizeName(name: string): string {
  const lower = name.toLowerCase();
  return lower.length > 1 && lower.endsWith('.') ? lower.slice(0, -1) : lower;
}

function text(value: string | Buffer): string {
  return typeof value === 'string' ? value : value.toString('utf8');
}

/** dns-packet names unknown types `UNKNOWN_<n>`; RFC 3597 spells them `TYPE<n>`. */
function typeName(type: string): string {
  return type.startsWith('UNKNOWN_') ? `TYPE${type.slice('UNKNOWN_'.length)}` : type;
}

function recordData(answer: Answer): DnsRecordData {
  switch (answer.type) {
    case 'A':
    case 'AAAA':
      return { type: answer.type, address: answer.data };
    case 'CNAME':
    case 'NS':
    case 'PTR':
      return { type: answer.type, target: normalizeName(answer.data) };
    case 'MX':
      return {
        type: 'MX',
        preference: answer.data.preference ?? 0,
        exchange: normalizeName(answer.data.exchange),
      };
    case 'TXT': {
      const parts = Array.isArray(answer.data) ? answer.data : [answer.data];
      return { type: 'TXT', strings: parts.map(text) };
    }
    case 'CAA':
      return {
        type: 'CAA',
        flags: answer.data.flags ?? 0,
        tag: answer.data.tag,
        value: answer.data.value,
      };
    case 'SOA':
      return {
        type: 'SOA',
        mname: normalizeName(answer.data.mname),
        rname: normalizeName(answer.data.rname),
        serial: answer.data.serial ?? 0,
        refresh: answer.data.refresh ?? 0,
        retry: answer.data.retry ?? 0,
        expire: answer.data.expire ?? 0,
        minimum: answer.data.minimum ?? 0,
      };
    case 'DS':
      return {
        type: 'DS',
        keyTag: answer.data.keyTag,
        algorithm: answer.data.algorithm,
        digestType: answer.data.digestType,
        digest: answer.data.digest.toString('hex'),
      };
    case 'DNSKEY':
      // dns-packet rejects any protocol value other than 3 (RFC 4034), so it is always 3 here.
      return {
        type: 'DNSKEY',
        flags: answer.data.flags,
        protocol: 3,
        algorithm: answer.data.algorithm,
        keyBytes: answer.data.key.length,
      };
    case 'RRSIG':
      return {
        type: 'RRSIG',
        typeCovered: typeName(answer.data.typeCovered),
        algorithm: answer.data.algorithm,
        signer: normalizeName(answer.data.signersName),
        expiration: answer.data.expiration,
      };
    default:
      return { type: 'OTHER', rrtype: typeName(answer.type) };
  }
}

/** Maps one section; the OPT pseudo-record is protocol plumbing, not data, and is dropped. */
export function mapRecords(answers: Answer[] | undefined): DnsRecord[] {
  const records: DnsRecord[] = [];
  for (const answer of answers ?? []) {
    if (answer.type === 'OPT') continue;
    records.push({
      name: normalizeName(answer.name),
      ttl: answer.ttl ?? 0,
      data: recordData(answer),
    });
  }
  return records;
}
