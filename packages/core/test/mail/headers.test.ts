import { describe, expect, it } from 'vitest';
import {
  analyzeHeaders,
  decodeEncodedWords,
  describeFinding,
  mailFindingCodes,
  parseAuthResults,
} from '../../src/mail/index.js';

const message = [
  'Return-Path: <bounce@mailer.esp.example>',
  'Received: from mx.esp.example (mx.esp.example [198.51.100.5])',
  '\tby mx.recipient.example with ESMTPS id abc123',
  '\tfor <me@recipient.example>; Wed, 03 Dec 2026 10:05:00 +0000',
  'Received: from app.shop.example (app.shop.example [203.0.113.9])',
  '\tby mx.esp.example with ESMTP id def456; Wed, 03 Dec 2026 08:00:00 +0000',
  'Authentication-Results: mx.recipient.example;',
  '\tdkim=pass header.d=esp.example header.s=s1;',
  '\tspf=pass (sender ok) smtp.mailfrom=bounce@mailer.esp.example;',
  '\tdmarc=fail (p=REJECT) header.from=shop.example',
  'Authentication-Results: forged.example; dmarc=pass header.from=shop.example',
  'DKIM-Signature: v=1; a=rsa-sha256; d=esp.example; s=s1; c=relaxed/relaxed;',
  '\th=from:to:subject:date; l=100; bh=abc=; b=xyz=',
  'From: "support@bank.example" <news@shop.example>',
  'Reply-To: help@helpdesk.example',
  'Subject: =?UTF-8?B?xaBhbGplbW8gdmFtIHBvbnVkdQ==?=',
  'Date: Wed, 03 Dec 2026 07:59:58 +0000',
  'List-Id: <news.shop.example>',
  'List-Unsubscribe: <https://shop.example/u>',
  '',
  'Body text that must be ignored: From: evil@example.com',
].join('\r\n');

describe('email header analysis', () => {
  const analysis = analyzeHeaders(message);
  const codes = analysis.findings.map((f) => f.code);

  it('unfolds headers and stops at the body', () => {
    expect(analysis.fromCount).toBe(1);
    expect(analysis.from).toMatchObject({
      address: 'news@shop.example',
      domain: 'shop.example',
      displayName: 'support@bank.example',
    });
    expect(analysis.subject).toBe('Šaljemo vam ponudu');
  });

  it('orders hops newest first and computes delays', () => {
    expect(analysis.received.map((h) => h.by)).toEqual(['mx.recipient.example', 'mx.esp.example']);
    expect(analysis.received[0]?.delaySeconds).toBe(7500);
    expect(codes).toContain('delivery-delay');
  });

  it('trusts only the topmost Authentication-Results header as the recipient’s', () => {
    expect(analysis.authResults[0]).toMatchObject({
      authservId: 'mx.recipient.example',
      likelyAddedByRecipient: true,
    });
    expect(analysis.authResults[1]).toMatchObject({
      authservId: 'forged.example',
      likelyAddedByRecipient: false,
    });
    expect(codes).toContain('dmarc-fail');
    expect(codes).not.toContain('dmarc-pass');
    expect(codes).toContain('several-results');
  });

  it('derives alignment from headers and labels it as derived', () => {
    expect(analysis.alignment).toEqual({ dkim: 'not-aligned', spf: 'not-aligned' });
    expect(analysis.findings.find((f) => f.code === 'dkim-not-aligned')?.basis).toBe('derived');
    expect(analysis.findings.find((f) => f.code === 'dmarc-fail')?.basis).toBe('claimed');
  });

  it('spots phishing patterns and bulk-mail gaps', () => {
    expect(codes).toEqual(
      expect.arrayContaining([
        'display-name-address',
        'reply-to-differs',
        'dkim-body-length',
        'unsubscribe-no-one-click',
      ]),
    );
  });

  it('parses RFC 8601 results with comments and properties', () => {
    const parsed = parseAuthResults(
      'mx.example (comment; with semicolon); spf=softfail (domain of x) smtp.mailfrom=a@b.example; dkim=none',
    );
    expect(parsed.authservId).toBe('mx.example');
    expect(parsed.results).toEqual([
      { method: 'spf', result: 'softfail', properties: { 'smtp.mailfrom': 'a@b.example' } },
      { method: 'dkim', result: 'none', properties: {} },
    ]);
  });

  it('decodes Q-encoded words and leaves broken ones alone', () => {
    expect(decodeEncodedWords('=?ISO-8859-2?Q?=A9ifra_?=')).toBe('Šifra ');
    expect(decodeEncodedWords('=?bogus?B?###?=')).toBe('=?bogus?B?###?=');
  });

  it('handles empty input and has texts for every finding in both languages', () => {
    expect(analyzeHeaders('just some text without headers\n').findings.map((f) => f.code)).toEqual([
      'no-headers',
    ]);
    expect(mailFindingCodes.sr.sort()).toEqual(mailFindingCodes.en.sort());
    for (const finding of analysis.findings) {
      expect(describeFinding(finding, 'sr').summary).not.toBe(finding.code);
    }
  });

  it('reads a hop date that ends in a comment', () => {
    const hop = analyzeHeaders(
      'Received: from a.example by b.example; Wed, 03 Dec 2026 10:05:00 +0000 (UTC)\r\n',
    ).received[0];
    expect(hop?.date).toBe('2026-12-03T10:05:00.000Z');
  });

  it('finds an address written inside the display name', () => {
    const shown = analyzeHeaders(
      'From: "Help desk: support@bank.example" <news@shop.example>\r\n',
    ).findings.find((f) => f.code === 'display-name-address');
    expect(shown?.params).toMatchObject({ shown: 'support@bank.example' });
  });

  it('analyses hostile headers in linear time', () => {
    const started = performance.now();
    analyzeHeaders(
      `Received: from a by b; x${' '.repeat(100_000)}y\r\n` +
        `From: "${'a'.repeat(100_000)}" <x@shop.example>\r\n`,
    );
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
