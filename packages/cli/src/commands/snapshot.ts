import { parseArgs } from 'node:util';
import {
  compareSnapshots,
  formatComparisonHtml,
  formatComparisonMarkdown,
  formatComparisonText,
  INTENDED_CHANGES,
  isSnapshot,
  SnapshotTimeoutError,
  takeSnapshot,
  type IntendedChange,
  type Snapshot,
} from '@site-doctor/core';
import { EXIT, UsageError, type CliIo } from '../io.js';
import { adapterOptions, emit, json, pickFormat, pickLocale } from '../options.js';

export const snapshotUsage = `Usage: site-doctor snapshot <domain or URL> [options]

Records DNS, selected pages, the certificate and robots.txt as JSON, to compare later.

Options:
  --url <path or URL>     Another page to record (repeatable, up to 25)
  --selector <name>       DKIM selector whose key to record (repeatable)
  --label <text>          A name for the snapshot, e.g. "before move"
  --connect-to <h>=<ip>   Send requests for a hostname to this address (new server, before DNS)
  --resolver <ip>         Recursive resolver to use (repeatable)
  --output <file>         Write to a file instead of standard output
`;

export const compareUsage = `Usage: site-doctor compare <before.json> <after.json> [options]

Compares two snapshots and lists regressions, risky changes and a migration checklist.

Options:
  --intended <list>       Changes you made on purpose (comma-separated):
                          ${INTENDED_CHANGES.join(', ')}
  --format <f>            text (default), json, markdown or html
  --output <file>         Write to a file instead of standard output
  --lang <en|sr>          Output language
`;

export async function snapshotCommand(args: string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      url: { type: 'string', multiple: true },
      selector: { type: 'string', multiple: true },
      label: { type: 'string' },
      'connect-to': { type: 'string', multiple: true },
      resolver: { type: 'string', multiple: true },
      output: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help === true) {
    io.stdout(snapshotUsage);
    return EXIT.ok;
  }
  const target = positionals[0];
  if (target === undefined || positionals.length > 1) {
    io.stderr(snapshotUsage);
    return EXIT.usage;
  }
  const adapter = io.createAdapter(
    adapterOptions(io, values['connect-to'] ?? [], values.resolver ?? []),
  );
  try {
    const snapshot = await takeSnapshot(target, adapter, {
      urls: values.url ?? [],
      dkimSelectors: values.selector ?? [],
      ...(values.label === undefined ? {} : { label: values.label }),
      signal: io.signal,
    });
    await emit(io, json(snapshot), values.output);
    return EXIT.ok;
  } catch (error) {
    // An unfinished snapshot is not written: compared later, it would show failures that
    // never happened.
    if (error instanceof SnapshotTimeoutError) {
      io.stderr(`${error.message} No snapshot was written.\n`);
      return EXIT.incomplete;
    }
    if (io.signal.aborted) {
      io.stderr('Interrupted. No snapshot was written.\n');
      return EXIT.incomplete;
    }
    throw error;
  } finally {
    adapter.close?.();
  }
}

async function readSnapshot(io: CliIo, path: string): Promise<Snapshot> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(await io.readFile(path)));
  } catch (error) {
    throw new UsageError(
      `${path} is not a readable JSON file (${error instanceof Error ? error.message : String(error)})`,
    );
  }
  if (!isSnapshot(parsed))
    throw new UsageError(
      `${path} is not a Site Doctor snapshot (schema site-doctor/snapshot, version 1)`,
    );
  return parsed;
}

export async function compareCommand(args: string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      intended: { type: 'string' },
      format: { type: 'string' },
      output: { type: 'string' },
      lang: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help === true) {
    io.stdout(compareUsage);
    return EXIT.ok;
  }
  const [beforePath, afterPath] = positionals;
  if (beforePath === undefined || afterPath === undefined || positionals.length > 2) {
    io.stderr(compareUsage);
    return EXIT.usage;
  }
  const intended = (values.intended ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const item of intended) {
    if (!(INTENDED_CHANGES as readonly string[]).includes(item))
      throw new UsageError(`Unknown --intended value "${item}"`);
  }
  const format = pickFormat(values.format);
  const locale = pickLocale(values.lang, io.env);
  const comparison = compareSnapshots(
    await readSnapshot(io, beforePath),
    await readSnapshot(io, afterPath),
    {
      intended: intended as IntendedChange[],
      locale,
    },
  );
  const rendered =
    format === 'json'
      ? json(comparison)
      : format === 'markdown'
        ? formatComparisonMarkdown(comparison)
        : format === 'html'
          ? formatComparisonHtml(comparison)
          : formatComparisonText(comparison);
  await emit(io, rendered, values.output);
  return comparison.counts.regression + comparison.counts.dangerous > 0 ? EXIT.problems : EXIT.ok;
}
