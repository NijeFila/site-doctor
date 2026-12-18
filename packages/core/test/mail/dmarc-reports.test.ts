import { gzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { analyzeDmarcReports } from '../../src/mail/index.js';

const encode = (s: string) => new TextEncoder().encode(s);

function report(id: string, rows: string, policy = 'reject'): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<feedback>
  <report_metadata><org_name>google.com</org_name><email>noreply-dmarc-support@google.com</email><report_id>${id}</report_id>
    <date_range><begin>1764720000</begin><end>1764806399</end></date_range></report_metadata>
  <policy_published><domain>shop.example</domain><adkim>r</adkim><aspf>r</aspf><p>${policy}</p><sp>${policy}</sp><pct>100</pct></policy_published>
  ${rows}
</feedback>`;
}

function row(
  ip: string,
  count: number,
  dkim: string,
  spf: string,
  auth: string,
  disposition = 'none',
): string {
  return `<record><row><source_ip>${ip}</source_ip><count>${count}</count><policy_evaluated><disposition>${disposition}</disposition><dkim>${dkim}</dkim><spf>${spf}</spf></policy_evaluated></row>
    <identifiers><header_from>shop.example</header_from></identifiers><auth_results>${auth}</auth_results></record>`;
}

const ownServer = row(
  '203.0.113.10',
  90,
  'pass',
  'pass',
  '<dkim><domain>shop.example</domain><selector>s1</selector><result>pass</result></dkim><spf><domain>shop.example</domain><result>pass</result></spf>',
);
const crm = row(
  '198.51.100.20',
  8,
  'fail',
  'fail',
  '<dkim><domain>crm-vendor.example</domain><result>pass</result></dkim><spf><domain>bounce.crm-vendor.example</domain><result>pass</result></spf>',
  'reject',
);
const spoof = row(
  '192.0.2.66',
  2,
  'fail',
  'fail',
  '<spf><domain>shop.example</domain><result>fail</result></spf>',
  'reject',
);

describe('DMARC aggregate reports', () => {
  it('sums messages, sources and dispositions across XML, gzip and zip', () => {
    const analysis = analyzeDmarcReports([
      { name: 'a.xml', data: encode(report('r1', ownServer)) },
      { name: 'b.xml.gz', data: gzipSync(encode(report('r2', crm))) },
      { name: 'c.zip', data: zipSync({ 'c.xml': encode(report('r3', spoof)) }) },
    ]);
    expect(analysis.files.every((f) => f.error === null)).toBe(true);
    expect(analysis.totals).toMatchObject({
      messages: 100,
      passed: 90,
      failed: 10,
      dispositions: { none: 90, reject: 10 },
    });
    expect(analysis.sources[0]).toMatchObject({ ip: '203.0.113.10', messages: 90 });
    expect(analysis.period).toEqual({
      begin: '2025-12-03T00:00:00.000Z',
      end: '2025-12-03T23:59:59.000Z',
    });
  });

  it('identifies senders that authenticate but do not align', () => {
    const analysis = analyzeDmarcReports([
      { name: 'a.xml', data: encode(report('r1', ownServer + crm + spoof)) },
    ]);
    const finding = analysis.findings.find((f) => f.code === 'unaligned-senders');
    expect(finding?.params).toEqual({ sources: ['198.51.100.20'], messages: 8 });
    expect(analysis.findings.find((f) => f.code === 'failing-share')?.params).toEqual({
      percent: 10,
      messages: 10,
    });
  });

  it('skips duplicate reports', () => {
    const xml = encode(report('same', ownServer));
    const analysis = analyzeDmarcReports([
      { name: 'a.xml', data: xml },
      { name: 'copy.xml', data: xml },
    ]);
    expect(analysis.duplicates).toBe(1);
    expect(analysis.totals.messages).toBe(90);
  });

  it('rejects external entities, compression bombs and non-reports without failing the batch', () => {
    const xxe = encode(
      '<?xml version="1.0"?><!DOCTYPE f [<!ENTITY x SYSTEM "file:///etc/passwd">]><feedback>&x;</feedback>',
    );
    const bomb = gzipSync(new Uint8Array(64 * 1024 * 1024));
    const zipBomb = zipSync({ 'big.xml': new Uint8Array(40 * 1024 * 1024) });
    const analysis = analyzeDmarcReports(
      [
        { name: 'xxe.xml', data: xxe },
        { name: 'bomb.xml.gz', data: bomb },
        { name: 'bomb.zip', data: zipBomb },
        { name: 'rss.xml', data: encode('<rss><channel/></rss>') },
        { name: 'junk.bin', data: encode('\u0000\u0001 not xml') },
        {
          name: 'nested.xml',
          data: encode(`<feedback>${'<x>'.repeat(5_000)}${'</x>'.repeat(5_000)}</feedback>`),
        },
        { name: 'good.xml', data: encode(report('ok', ownServer)) },
      ],
      {
        maxFiles: 10,
        maxInputBytes: 5 * 1024 * 1024,
        maxXmlBytes: 10 * 1024 * 1024,
        maxTotalBytes: 50 * 1024 * 1024,
        maxRecords: 1000,
      },
    );
    expect(analysis.files.map((f) => [f.name, f.error])).toEqual([
      ['xxe.xml', 'xml-rejected'],
      ['bomb.xml.gz', 'too-large'],
      ['bomb.zip', 'too-large'],
      ['rss.xml', 'not-dmarc'],
      ['junk.bin', 'xml-rejected'],
      ['nested.xml', 'xml-rejected'],
      ['good.xml', null],
    ]);
    expect(analysis.totals.messages).toBe(90);
  });

  it('enforces file count and record limits', () => {
    const many = Array.from({ length: 3 }, (_, i) => ({
      name: `${i}.xml`,
      data: encode(report(`id${i}`, ownServer + crm)),
    }));
    const analysis = analyzeDmarcReports(many, {
      maxFiles: 2,
      maxInputBytes: 1 << 20,
      maxXmlBytes: 1 << 20,
      maxTotalBytes: 1 << 22,
      maxRecords: 3,
    });
    expect(analysis.files[2]?.error).toBe('too-many-files');
    expect(analysis.recordsTruncated).toBe(true);
  });
});
