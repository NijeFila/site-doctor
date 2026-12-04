import type { IncomingMessage } from 'node:http';
import type { Transform } from 'node:stream';
import zlib from 'node:zlib';
import { NetError } from '@site-doctor/core';
import { abortReason, toNetError } from './errors.js';

export interface BodyLimits {
  /** Decoded bytes kept. */
  maxDecodedBytes: number;
  /** Bytes read from the wire (before decoding). */
  maxWireBytes: number;
}

export interface BodyResult {
  body: Uint8Array;
  truncated: boolean;
  transferBytes: number;
}

type Decoder = Transform & zlib.Zlib;

export type ContentCoding = 'gzip' | 'deflate' | 'br' | 'zstd';

const zstdSupported = typeof zlib.createZstdDecompress === 'function';

export const ACCEPT_ENCODING = zstdSupported ? 'gzip, deflate, br, zstd' : 'gzip, deflate, br';

/** A single supported content coding, or null to keep the bytes as received. */
export function contentCoding(header: string | undefined): ContentCoding | null {
  if (header === undefined) return null;
  const codings = header
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value !== '' && value !== 'identity');
  // Stacked codings are rare enough that keeping the raw bytes is the better trade-off.
  if (codings.length !== 1) return null;
  const [coding] = codings;
  if (coding === 'gzip' || coding === 'x-gzip') return 'gzip';
  if (coding === 'deflate' || coding === 'br') return coding;
  if (coding === 'zstd' && zstdSupported) return 'zstd';
  return null;
}

function createDecoder(coding: ContentCoding, firstBytes: Buffer): Decoder {
  switch (coding) {
    case 'gzip':
      return zlib.createGunzip();
    case 'br':
      return zlib.createBrotliDecompress();
    case 'zstd':
      return zlib.createZstdDecompress();
    case 'deflate': {
      // "deflate" should be zlib-wrapped (RFC 9110), but some servers send raw deflate.
      const [cmf = 0, flg = 0] = firstBytes;
      const zlibWrapped = (cmf & 0x0f) === 8 && ((cmf << 8) | flg) % 31 === 0;
      return zlibWrapped ? zlib.createInflate() : zlib.createInflateRaw();
    }
  }
}

function incompleteBody(): NetError {
  return new NetError(
    'protocol_error',
    'The connection closed before the whole response body arrived.',
    'incomplete-body',
  );
}

/**
 * Reads a response body under two limits: decoded bytes kept and wire bytes read. Both are
 * enforced as data arrives, so neither a long body nor a decompression bomb can grow memory
 * past the limits; once a limit is reached the response is destroyed and nothing more is
 * read or decompressed.
 */
export function readBody(
  response: IncomingMessage,
  coding: ContentCoding | null,
  limits: BodyLimits,
  signal: AbortSignal,
): Promise<BodyResult> {
  return new Promise((resolve, reject) => {
    const kept: Buffer[] = [];
    let keptBytes = 0;
    let wireBytes = 0;
    // Set when we stop reading on purpose; the response is destroyed at that point.
    let truncated = false;
    let done = false;
    let decoder: Decoder | undefined;
    // Raw deflate detection needs two bytes, and a chunk can in theory be one byte long.
    let pending: Buffer | undefined;

    const finish = (error?: NetError): void => {
      if (done) return;
      done = true;
      signal.removeEventListener('abort', onAbort);
      decoder?.destroy();
      if (error !== undefined || truncated) response.destroy();
      if (error !== undefined) reject(error);
      else resolve({ body: Buffer.concat(kept, keptBytes), truncated, transferBytes: wireBytes });
    };

    const keep = (chunk: Buffer): void => {
      if (done) return;
      const room = limits.maxDecodedBytes - keptBytes;
      if (chunk.length > room) {
        if (room > 0) {
          kept.push(chunk.subarray(0, room));
          keptBytes += room;
        }
        truncated = true;
        finish();
        return;
      }
      kept.push(chunk);
      keptBytes += chunk.length;
    };

    const startDecoder = (active: ContentCoding, firstBytes: Buffer): Decoder => {
      const created = createDecoder(active, firstBytes);
      created.on('data', keep);
      created.on('end', () => finish());
      created.on('error', (error: Error) => {
        finish(
          new NetError(
            'protocol_error',
            `The response body could not be decoded as ${active}: ${error.message}`,
            'content-decoding',
          ),
        );
      });
      return created;
    };

    const feed = (chunk: Buffer): void => {
      if (coding === null) {
        keep(chunk);
        return;
      }
      let input = chunk;
      if (decoder === undefined) {
        input = pending === undefined ? chunk : Buffer.concat([pending, chunk]);
        if (coding === 'deflate' && input.length < 2) {
          pending = input;
          return;
        }
        pending = undefined;
        decoder = startDecoder(coding, input);
      }
      if (!decoder.write(input)) {
        response.pause();
        decoder.once('drain', () => response.resume());
      }
    };

    /** Stops reading the wire but lets the decoder emit what it has already been given. */
    const stopAtWireLimit = (): void => {
      truncated = true;
      response.destroy();
      if (decoder === undefined) finish();
      else decoder.flush(() => finish());
    };

    const onAbort = (): void => finish(abortReason(signal));

    response.on('data', (chunk: Buffer) => {
      if (done || truncated) return;
      const room = limits.maxWireBytes - wireBytes;
      const slice = chunk.length > room ? chunk.subarray(0, room) : chunk;
      wireBytes += slice.length;
      if (slice.length > 0) feed(slice);
      if (slice.length < chunk.length && !done) stopAtWireLimit();
    });
    response.on('end', () => {
      if (done || truncated) return;
      if (pending !== undefined && coding !== null) {
        decoder = startDecoder(coding, pending);
        decoder.write(pending);
      }
      if (decoder === undefined) finish();
      else decoder.end();
    });
    response.on('error', (error) => {
      const failure = toNetError(error, 'http');
      // A reset after the headers means the body was cut short, not that we could not connect.
      finish(
        error instanceof NetError || failure.code !== 'connect_reset' ? failure : incompleteBody(),
      );
    });
    response.on('close', () => {
      if (!response.complete && !truncated) finish(incompleteBody());
    });

    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
}
