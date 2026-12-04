import type { NetworkAdapter } from '@site-doctor/core';
import type { NodeAdapterOptions } from '@site-doctor/node';

/** Everything the CLI touches outside its own memory, so commands can be tested without a process. */
export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
  readFile(path: string): Promise<Uint8Array>;
  readStdin(): Promise<Uint8Array>;
  writeFile(path: string, content: string): Promise<void>;
  createAdapter(options: NodeAdapterOptions): NetworkAdapter & { close?(): void };
  env: Record<string, string | undefined>;
  stdoutIsTty: boolean;
  stderrIsTty: boolean;
  /** Aborted on Ctrl+C; a running scan then ends with a partial report. */
  signal: AbortSignal;
}

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

/** Exit codes. Documented in the README; changing one is a breaking change. */
export const EXIT = {
  ok: 0,
  /** Problems at or above --fail-on, or regressions in a comparison. */
  problems: 1,
  usage: 2,
  /** The scan could not finish (interrupted, timed out) or a file could not be read. */
  incomplete: 3,
} as const;
