import type { DnsRecord, DnsRecordData, DnsResponse } from '../../net/types.js';

/** How a DNS lookup ended, in the terms the report uses. */
export type LookupState = 'answer' | 'nodata' | 'nxdomain' | 'servfail' | 'refused' | 'other';

export function lookupState(response: DnsResponse, type: DnsRecordData['type']): LookupState {
  switch (response.rcode) {
    case 'NOERROR':
      return recordsOf(response, type).length > 0 ? 'answer' : 'nodata';
    case 'NXDOMAIN':
      return 'nxdomain';
    case 'SERVFAIL':
      return 'servfail';
    case 'REFUSED':
      return 'refused';
    default:
      return 'other';
  }
}

/** The record data variant that carries `T` (A and AAAA share one variant). */
export type DataOf<T extends DnsRecordData['type']> = DnsRecordData extends infer D
  ? D extends { type: infer U }
    ? T extends U
      ? D
      : never
    : never
  : never;

/**
 * Answer records of one type. A query for MX can also return the CNAME it followed; callers
 * asking for MX get only the MX records.
 */
export function recordsOf<T extends DnsRecordData['type']>(
  response: DnsResponse,
  type: T,
): (DnsRecord & { data: DataOf<T> })[] {
  return response.answers.filter(
    (record): record is DnsRecord & { data: DataOf<T> } => record.data.type === type,
  );
}

/** TXT records with their character-strings joined, which is how SPF, DMARC and DKIM read them. */
export function txtValues(response: DnsResponse): string[] {
  return recordsOf(response, 'TXT').map((record) => record.data.strings.join(''));
}

/** Rows for an evidence table of records. */
export function recordRows(records: DnsRecord[]): Record<string, string | number>[] {
  return records.map((record) => ({
    name: record.name,
    type: record.data.type,
    ttl: record.ttl,
    value: formatRecordData(record.data),
  }));
}

export function formatRecordData(data: DnsRecordData): string {
  switch (data.type) {
    case 'A':
    case 'AAAA':
      return data.address;
    case 'CNAME':
    case 'NS':
    case 'PTR':
      return data.target;
    case 'MX':
      return `${data.preference} ${data.exchange}`;
    case 'TXT':
      return data.strings.map((s) => `"${s}"`).join(' ');
    case 'CAA':
      return `${data.flags} ${data.tag} "${data.value}"`;
    case 'SOA':
      return `${data.mname} ${data.rname} ${data.serial} ${data.refresh} ${data.retry} ${data.expire} ${data.minimum}`;
    case 'DS':
      return `${data.keyTag} ${data.algorithm} ${data.digestType} ${data.digest}`;
    case 'DNSKEY':
      return `${data.flags} ${data.protocol} ${data.algorithm} (${data.keyBytes} bytes)`;
    case 'RRSIG':
      return `${data.typeCovered} ${data.algorithm} ${data.signer}`;
    case 'OTHER':
      return data.rrtype;
  }
}
