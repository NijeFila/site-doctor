import { Gunzip, Unzip, UnzipInflate } from 'fflate';

/**
 * Decompression with hard output limits. Sizes declared inside an archive are never trusted:
 * bytes are counted as they are produced and work stops at the first byte over the limit,
 * so a small archive cannot expand into gigabytes in memory.
 */

export class DecompressionLimitError extends Error {
  readonly limit: 'output' | 'entries';
  constructor(limit: 'output' | 'entries', message: string) {
    super(message);
    this.name = 'DecompressionLimitError';
    this.limit = limit;
  }
}

export class DecompressionFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DecompressionFormatError';
  }
}

export type ArchiveFormat = 'gzip' | 'zip' | 'unknown';

/** Identifies the format from magic bytes; file names and declared types are not trusted. */
export function sniffArchive(data: Uint8Array): ArchiveFormat {
  if (data.length >= 2 && data[0] === 0x1f && data[1] === 0x8b) return 'gzip';
  if (
    data.length >= 4 &&
    data[0] === 0x50 &&
    data[1] === 0x4b &&
    data[2] === 0x03 &&
    data[3] === 0x04
  ) {
    return 'zip';
  }
  return 'unknown';
}

function concat(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Feeds input in slices so the limit is checked often, not once at the end. */
const INPUT_SLICE = 64 * 1024;

export function gunzipBounded(data: Uint8Array, maxOutputBytes: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  let finished = false;
  const gunzip = new Gunzip((chunk, final) => {
    total += chunk.length;
    if (total > maxOutputBytes) {
      throw new DecompressionLimitError(
        'output',
        `Decompressed data exceeds ${maxOutputBytes} bytes`,
      );
    }
    chunks.push(chunk);
    if (final) finished = true;
  });
  try {
    for (let offset = 0; offset < data.length; offset += INPUT_SLICE) {
      gunzip.push(data.subarray(offset, offset + INPUT_SLICE), offset + INPUT_SLICE >= data.length);
    }
  } catch (error) {
    if (error instanceof DecompressionLimitError) throw error;
    throw new DecompressionFormatError(
      `Invalid gzip data: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!finished) throw new DecompressionFormatError('Truncated gzip data');
  return concat(chunks, total);
}

export interface ZipLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
}

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/**
 * Extracts regular files from a zip archive in memory. Directory entries are skipped; entry
 * names are returned as data only and never used as file system paths.
 */
export function unzipBounded(data: Uint8Array, limits: ZipLimits): ZipEntry[] {
  const entries: ZipEntry[] = [];
  let entryCount = 0;
  let total = 0;
  let pendingError: Error | undefined;

  const unzip = new Unzip((file) => {
    if (file.name.endsWith('/')) return;
    entryCount += 1;
    if (entryCount > limits.maxEntries) {
      throw new DecompressionLimitError(
        'entries',
        `Archive has more than ${limits.maxEntries} files`,
      );
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    file.ondata = (error, chunk, final) => {
      if (pendingError !== undefined) return;
      if (error !== null) {
        pendingError = new DecompressionFormatError(
          `Invalid zip entry ${file.name}: ${error.message}`,
        );
        return;
      }
      size += chunk.length;
      total += chunk.length;
      if (size > limits.maxEntryBytes) {
        pendingError = new DecompressionLimitError(
          'output',
          `${file.name} expands beyond ${limits.maxEntryBytes} bytes`,
        );
        file.terminate();
        return;
      }
      if (total > limits.maxTotalBytes) {
        pendingError = new DecompressionLimitError(
          'output',
          `Archive expands beyond ${limits.maxTotalBytes} bytes`,
        );
        file.terminate();
        return;
      }
      chunks.push(chunk);
      if (final) entries.push({ name: file.name, data: concat(chunks, size) });
    };
    file.start();
  });
  unzip.register(UnzipInflate);

  try {
    for (let offset = 0; offset < data.length; offset += INPUT_SLICE) {
      unzip.push(data.subarray(offset, offset + INPUT_SLICE), offset + INPUT_SLICE >= data.length);
      if (pendingError !== undefined) throw pendingError;
    }
  } catch (error) {
    if (error instanceof DecompressionLimitError || error instanceof DecompressionFormatError)
      throw error;
    throw new DecompressionFormatError(
      `Invalid zip data: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (pendingError !== undefined) throw pendingError;
  return entries;
}
