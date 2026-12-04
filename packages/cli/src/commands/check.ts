import { parseArgs } from 'node:util';
import {
  builtinRegistry,
  formatReportHtml,
  formatReportMarkdown,
  formatReportText,
  isProblem,
  scan,
  unknownSelections,
  type Report,
  type ScanOptions,
} from '@site-doctor/core';
import { EXIT, UsageError, type CliIo } from '../io.js';
import {
  adapterOptions,
  emit,
  json,
  meetsThreshold,
  pickFailOn,
  pickFormat,
  pickLocale,
} from '../options.js';

export const checkUsage = `Usage: site-doctor check <domain or URL> [options]

Runs the diagnostics against a public website or email domain.

Options:
  --email                 Check the domain's email setup instead of the website
  --selector <name>       DKIM selector to inspect (repeatable, up to 5)
  --url <path or URL>     Another page on the same site to include (repeatable)
  --only <ids>            Run only these checks, e.g. tls. or dns.caa (comma-separated)
  --expect-address <ip>   Address the site should resolve to (repeatable)
  --expect-ns <host>      Nameserver the domain should use (repeatable)
  --expect-mx <host>      Mail server the domain should use (repeatable)
  --connect-to <h>=<ip>   Send requests for a hostname to this address (test before DNS change)
  --resolver <ip>         Recursive resolver to use instead of the system ones (repeatable)
  --format <f>            text (default), json, markdown or html
  --output <file>         Write the report to a file instead of standard output
  --lang <en|sr>          Report language (default en, or SITE_DOCTOR_LANG)
  --fail-on <severity>    Exit with 1 when a problem has at least this severity:
                          critical, high, medium (default), low, info or never
  --timeout <seconds>     Stop the whole scan after this long (default 60)
  --verbose               Include evidence for every result in text output
  --no-color              Plain text even on a terminal (also NO_COLOR)
`;

export async function checkCommand(args: string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      email: { type: 'boolean' },
      selector: { type: 'string', multiple: true },
      url: { type: 'string', multiple: true },
      only: { type: 'string' },
      'expect-address': { type: 'string', multiple: true },
      'expect-ns': { type: 'string', multiple: true },
      'expect-mx': { type: 'string', multiple: true },
      'connect-to': { type: 'string', multiple: true },
      resolver: { type: 'string', multiple: true },
      format: { type: 'string' },
      output: { type: 'string' },
      lang: { type: 'string' },
      'fail-on': { type: 'string' },
      timeout: { type: 'string' },
      verbose: { type: 'boolean' },
      'no-color': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help === true) {
    io.stdout(checkUsage);
    return EXIT.ok;
  }
  const target = positionals[0];
  if (target === undefined || positionals.length > 1) {
    io.stderr(checkUsage);
    return EXIT.usage;
  }
  const format = pickFormat(values.format);
  const locale = pickLocale(values.lang, io.env);
  const failOn = pickFailOn(values['fail-on']);
  const timeoutSeconds = values.timeout === undefined ? 60 : Number(values.timeout);
  if (!Number.isFinite(timeoutSeconds) || timeoutSeconds < 5 || timeoutSeconds > 600) {
    io.stderr('--timeout must be between 5 and 600 seconds\n');
    return EXIT.usage;
  }

  const adapter = io.createAdapter(
    adapterOptions(io, values['connect-to'] ?? [], values.resolver ?? []),
  );
  const options: ScanOptions = {
    profile: values.email === true ? 'email' : 'site',
    locale,
    dkimSelectors: values.selector ?? [],
    extraUrls: values.url ?? [],
    expectations: {
      ...(values['expect-address'] === undefined ? {} : { addresses: values['expect-address'] }),
      ...(values['expect-ns'] === undefined ? {} : { nameservers: values['expect-ns'] }),
      ...(values['expect-mx'] === undefined ? {} : { mailExchangers: values['expect-mx'] }),
    },
    limits: { totalTimeoutMs: timeoutSeconds * 1000 },
    signal: io.signal,
  };
  if (values.only !== undefined) {
    options.checks = values.only
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    const unknown = unknownSelections(builtinRegistry.checks, options.checks);
    if (unknown.length > 0)
      throw new UsageError(`Unknown checks: ${unknown.join(', ')} (see "site-doctor checks")`);
  }

  let report: Report | undefined;
  try {
    // Progress goes to stderr only when a person is watching it.
    const showProgress = io.stderrIsTty;
    let total = 0;
    let done = 0;
    for await (const event of scan(target, adapter, options, builtinRegistry)) {
      if (event.type === 'started') total = event.checks.length;
      if (event.type === 'result') {
        done += 1;
        if (showProgress)
          io.stderr(`\r\u001b[2K${done}/${total} ${event.result.title}`.slice(0, 120));
      }
      if (event.type === 'finished') report = event.report;
    }
    if (showProgress) io.stderr('\r\u001b[2K');
  } finally {
    adapter.close?.();
  }
  if (report === undefined) return EXIT.incomplete;

  const color =
    format === 'text' &&
    io.stdoutIsTty &&
    values.output === undefined &&
    values['no-color'] !== true &&
    io.env.NO_COLOR === undefined;
  const rendered =
    format === 'json'
      ? json(report)
      : format === 'markdown'
        ? formatReportMarkdown(report)
        : format === 'html'
          ? formatReportHtml(report)
          : formatReportText(report, { color, verbose: values.verbose === true });
  await emit(io, rendered, values.output);

  if (report.results.some((r) => isProblem(r) && meetsThreshold(r.severity, failOn)))
    return EXIT.problems;
  return report.partial ? EXIT.incomplete : EXIT.ok;
}
