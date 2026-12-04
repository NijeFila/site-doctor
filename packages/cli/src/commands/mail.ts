import { parseArgs } from 'node:util';
import { basename } from 'node:path';
import {
  analyzeDmarcReports,
  analyzeHeaders,
  describeFinding,
  type HeaderAnalysis,
  type DmarcAnalysis,
  type MailFinding,
} from '@site-doctor/core/mail';
import type { Locale } from '@site-doctor/core';
import { EXIT, type CliIo } from '../io.js';
import { emit, json, pickLocale } from '../options.js';

export const headersUsage = `Usage: site-doctor headers <file.eml | -> [options]

Reads the headers of a message saved from your mail client (or from standard input with -)
and explains the authentication results, alignment and delivery path. Runs locally; nothing
is sent anywhere.

Options:
  --format <text|json>    Output format (default text)
  --lang <en|sr>          Output language
`;

export const dmarcUsage = `Usage: site-doctor dmarc <report files...> [options]

Summarises DMARC aggregate reports (.xml, .xml.gz or .zip as received by email).
Runs locally; nothing is sent anywhere.

Options:
  --format <text|json>    Output format (default text)
  --lang <en|sr>          Output language
`;

const BASIS = {
  en: { claimed: 'reported by a header', derived: 'derived' },
  sr: { claimed: 'prema zaglavlju', derived: 'izvedeno' },
};

function findingLines(findings: MailFinding[], locale: Locale): string[] {
  return findings.flatMap((finding) => {
    const text = describeFinding(finding, locale);
    const lines = [`[${finding.severity}] ${text.summary} (${BASIS[locale][finding.basis]})`];
    if (text.action !== undefined) lines.push(`    → ${text.action}`);
    return lines;
  });
}

function headersText(a: HeaderAnalysis, locale: Locale): string {
  const out: string[] = [];
  out.push(
    `From: ${a.from?.address ?? '—'}${a.replyTo === null ? '' : `   Reply-To: ${a.replyTo.address}`}`,
  );
  if (a.returnPath !== null) out.push(`Return-Path: ${a.returnPath}`);
  if (a.subject !== null) out.push(`Subject: ${a.subject}`);
  out.push(`DKIM alignment: ${a.alignment.dkim}   SPF alignment: ${a.alignment.spf}`, '');
  for (const header of a.authResults) {
    const results = header.results.map((r) => `${r.method}=${r.result}`).join(' ');
    out.push(
      `${header.header} by ${header.authservId}${header.likelyAddedByRecipient ? ' (receiving server)' : ''}: ${results}`,
    );
  }
  if (a.received.length > 0) {
    out.push('', 'Path (oldest last):');
    for (const hop of a.received) {
      const delay = hop.delaySeconds === null ? '' : `  +${hop.delaySeconds}s`;
      out.push(`  ${hop.by ?? '?'} ← ${hop.from ?? '?'}${delay}`);
    }
  }
  out.push('', ...findingLines(a.findings, locale));
  return out.join('\n');
}

function dmarcText(a: DmarcAnalysis, locale: Locale): string {
  const out: string[] = [];
  for (const file of a.files)
    out.push(
      file.error === null
        ? `${file.name}: ${file.reports} report(s)`
        : `${file.name}: ${file.error} (${file.detail})`,
    );
  if (a.period !== null) out.push('', `Period: ${a.period.begin} – ${a.period.end}`);
  const t = a.totals;
  out.push(
    `Messages: ${t.messages}, DMARC pass: ${t.passed}, fail: ${t.failed}, DKIM aligned: ${t.dkimAligned}, SPF aligned: ${t.spfAligned}`,
  );
  if (a.sources.length > 0) {
    out.push('', 'Sources by volume:');
    for (const source of a.sources.slice(0, 20)) {
      out.push(
        `  ${source.ip.padEnd(39)} ${String(source.messages).padStart(7)} msgs  pass ${source.passed}  fail ${source.failed}  dkim ${source.dkimDomains.join(',') || '—'}  spf ${source.spfDomains.join(',') || '—'}`,
      );
    }
    if (a.sources.length > 20) out.push(`  … ${a.sources.length - 20} more (use --format json)`);
  }
  out.push('', ...findingLines(a.findings, locale));
  return out.join('\n');
}

export async function headersCommand(args: string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      format: { type: 'string' },
      lang: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help === true) {
    io.stdout(headersUsage);
    return EXIT.ok;
  }
  const source = positionals[0];
  if (source === undefined || positionals.length > 1) {
    io.stderr(headersUsage);
    return EXIT.usage;
  }
  const locale = pickLocale(values.lang, io.env);
  const bytes = source === '-' ? await io.readStdin() : await io.readFile(source);
  const analysis = analyzeHeaders(new TextDecoder().decode(bytes));
  await emit(
    io,
    values.format === 'json' ? json(analysis) : headersText(analysis, locale),
    undefined,
  );
  return EXIT.ok;
}

export async function dmarcCommand(args: string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      format: { type: 'string' },
      lang: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help === true) {
    io.stdout(dmarcUsage);
    return EXIT.ok;
  }
  if (positionals.length === 0) {
    io.stderr(dmarcUsage);
    return EXIT.usage;
  }
  const locale = pickLocale(values.lang, io.env);
  const inputs = await Promise.all(
    positionals.map(async (path) => ({ name: basename(path), data: await io.readFile(path) })),
  );
  const analysis = analyzeDmarcReports(inputs);
  await emit(
    io,
    values.format === 'json' ? json(analysis) : dmarcText(analysis, locale),
    undefined,
  );
  return EXIT.ok;
}
