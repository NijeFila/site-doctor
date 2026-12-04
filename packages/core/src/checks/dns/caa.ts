import type { DnsRecordData } from '../../net/types.js';

type CaaRecord = Extract<DnsRecordData, { type: 'CAA' }>;

export interface CaaPolicy {
  /** CA domains allowed by `issue` properties. Empty with hasIssueTag means no CA may issue. */
  issue: string[];
  issueWild: string[];
  hasIssueTag: boolean;
  /** Tags marked critical that this parser does not understand; CAs must then refuse to issue. */
  unknownCritical: string[];
}

const KNOWN_TAGS = new Set([
  'issue',
  'issuewild',
  'iodef',
  'issuemail',
  'issuevmc',
  'contactemail',
  'contactphone',
]);

/** The CA domain of an issue value: "letsencrypt.org; validationmethods=dns-01" -> "letsencrypt.org". */
function issuerDomain(value: string): string {
  return (value.split(';')[0] ?? '').trim().toLowerCase();
}

export function parseCaa(records: CaaRecord[]): CaaPolicy {
  const policy: CaaPolicy = { issue: [], issueWild: [], hasIssueTag: false, unknownCritical: [] };
  for (const record of records) {
    const tag = record.tag.toLowerCase();
    if (tag === 'issue') {
      policy.hasIssueTag = true;
      const domain = issuerDomain(record.value);
      if (domain !== '') policy.issue.push(domain);
    } else if (tag === 'issuewild') {
      const domain = issuerDomain(record.value);
      if (domain !== '') policy.issueWild.push(domain);
    } else if ((record.flags & 128) !== 0 && !KNOWN_TAGS.has(tag)) {
      policy.unknownCritical.push(tag);
    }
  }
  return policy;
}

/**
 * CAA identifiers published by common certificate authorities, matched by the issuer's
 * organisation name. Returns null for issuers not in the table: then we cannot judge
 * whether the CAA record allows them and say so instead of guessing.
 */
const ISSUERS: { pattern: RegExp; domains: string[] }[] = [
  { pattern: /let'?s encrypt/i, domains: ['letsencrypt.org'] },
  { pattern: /google trust services/i, domains: ['pki.goog'] },
  { pattern: /zerossl/i, domains: ['sectigo.com'] },
  { pattern: /sectigo|comodo/i, domains: ['sectigo.com', 'comodoca.com', 'comodo.com'] },
  {
    pattern: /digicert|thawte|geotrust|rapidssl|symantec/i,
    domains: ['digicert.com', 'thawte.com', 'geotrust.com', 'rapidssl.com', 'symantec.com'],
  },
  { pattern: /globalsign/i, domains: ['globalsign.com'] },
  {
    pattern: /amazon/i,
    domains: ['amazon.com', 'amazontrust.com', 'awstrust.com', 'amazonaws.com'],
  },
  { pattern: /buypass/i, domains: ['buypass.com', 'buypass.no'] },
  { pattern: /ssl\.com/i, domains: ['ssl.com'] },
  { pattern: /entrust/i, domains: ['entrust.net'] },
  { pattern: /certum|asseco|unizeto/i, domains: ['certum.pl'] },
  { pattern: /actalis/i, domains: ['actalis.it'] },
  { pattern: /harica/i, domains: ['harica.gr'] },
];

export function caaDomainsForIssuer(issuer: string): string[] | null {
  const organisation = /(?:^|,)\s*O=([^,]+)/.exec(issuer)?.[1] ?? issuer;
  return ISSUERS.find((entry) => entry.pattern.test(organisation))?.domains ?? null;
}
