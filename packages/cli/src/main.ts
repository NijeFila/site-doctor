import { builtinRegistry, TargetError, VERSION } from '@site-doctor/core';
import { checkCommand } from './commands/check.js';
import { dmarcCommand, headersCommand } from './commands/mail.js';
import { compareCommand, snapshotCommand } from './commands/snapshot.js';
import { EXIT, UsageError, type CliIo } from './io.js';
import { pickLocale } from './options.js';

export const usage = `Site Doctor ${VERSION}: diagnostics for websites, DNS, TLS and email domains.

Usage: site-doctor <command> [options]

Commands:
  check <target>             Diagnose a website (or an email domain with --email)
  snapshot <target>          Record the current state as JSON, e.g. before a migration
  compare <before> <after>   Compare two snapshots and get a migration checklist
  headers <file | ->         Explain the headers of a received email (local)
  dmarc <files...>           Summarise DMARC aggregate reports (local)
  checks                     List the available checks

Run "site-doctor <command> --help" for the options of a command.

Exit codes: 0 no problems, 1 problems found, 2 usage error, 3 incomplete or unreadable input.
`;

function listChecks(args: string[], io: CliIo): number {
  const langIndex = args.indexOf('--lang');
  const locale = pickLocale(langIndex === -1 ? undefined : args[langIndex + 1], io.env);
  const messages = builtinRegistry.messages(locale);
  const rows = builtinRegistry.checks.map(
    (check) =>
      `${check.id.padEnd(34)} ${check.profiles.join('+').padEnd(10)} ${messages.checks[check.id]?.title ?? ''}`,
  );
  io.stdout(`${rows.join('\n')}\n`);
  return EXIT.ok;
}

/** Runs one CLI invocation and returns the exit code. Never calls process.exit itself. */
export async function run(argv: string[], io: CliIo): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case 'check':
        return await checkCommand(rest, io);
      case 'snapshot':
        return await snapshotCommand(rest, io);
      case 'compare':
        return await compareCommand(rest, io);
      case 'headers':
        return await headersCommand(rest, io);
      case 'dmarc':
        return await dmarcCommand(rest, io);
      case 'checks':
        return listChecks(rest, io);
      case '--version':
      case '-v':
        io.stdout(`${VERSION}\n`);
        return EXIT.ok;
      case undefined:
      case 'help':
      case '--help':
      case '-h':
        io.stdout(usage);
        return command === undefined ? EXIT.usage : EXIT.ok;
      default:
        io.stderr(`Unknown command "${command}".\n\n${usage}`);
        return EXIT.usage;
    }
  } catch (error) {
    if (error instanceof UsageError || error instanceof TargetError) {
      io.stderr(`${error.message}\n`);
      return EXIT.usage;
    }
    // parseArgs reports unknown or malformed options with these codes.
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS')) {
      io.stderr(`${(error as Error).message}\n`);
      return EXIT.usage;
    }
    if (
      typeof code === 'string' &&
      (code === 'ENOENT' || code === 'EACCES' || code === 'EISDIR' || code === 'EFBIG')
    ) {
      io.stderr(`${(error as Error).message}\n`);
      return EXIT.incomplete;
    }
    throw error;
  }
}
