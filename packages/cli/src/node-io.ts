import { readFile, stat, writeFile } from 'node:fs/promises';
import { createNodeAdapter } from '@site-doctor/node';
import type { CliIo } from './io.js';

/** Inputs larger than this are refused before reading: no header block or report set is this big. */
const MAX_INPUT_BYTES = 64 * 1024 * 1024;

async function readBounded(path: string): Promise<Uint8Array> {
  const info = await stat(path);
  if (info.size > MAX_INPUT_BYTES) {
    throw Object.assign(new Error(`${path} is larger than ${MAX_INPUT_BYTES / 1024 / 1024} MiB`), {
      code: 'EFBIG',
    });
  }
  return new Uint8Array(await readFile(path));
}

async function readStdin(): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > MAX_INPUT_BYTES)
      throw Object.assign(new Error('Standard input is too large'), { code: 'EFBIG' });
    chunks.push(buffer);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

export function nodeIo(): CliIo {
  const controller = new AbortController();
  // The first Ctrl+C asks the scan to stop and print what it has; a second one exits at once.
  process.once('SIGINT', () => {
    controller.abort();
    process.once('SIGINT', () => process.exit(130));
  });
  return {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    readFile: readBounded,
    readStdin,
    writeFile: (path, content) => writeFile(path, content, 'utf8'),
    createAdapter: (options) => createNodeAdapter(options),
    env: process.env,
    stdoutIsTty: process.stdout.isTTY,
    stderrIsTty: process.stderr.isTTY,
    signal: controller.signal,
  };
}
