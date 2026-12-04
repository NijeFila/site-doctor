import { gzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  DecompressionFormatError,
  DecompressionLimitError,
  gunzipBounded,
  sniffArchive,
  unzipBounded,
} from '../../src/parsers/decompress.js';

const text = (s: string) => new TextEncoder().encode(s);

describe('gunzipBounded', () => {
  it('round-trips data under the limit', () => {
    const out = gunzipBounded(gzipSync(text('<feedback/>')), 1024);
    expect(new TextDecoder().decode(out)).toBe('<feedback/>');
  });

  it('stops a compression bomb at the limit', () => {
    // 64 MiB of zeros compresses to about 64 KiB.
    const bomb = gzipSync(new Uint8Array(64 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(200 * 1024);
    expect(() => gunzipBounded(bomb, 1024 * 1024)).toThrow(DecompressionLimitError);
  });

  it('rejects truncated and invalid input', () => {
    const gz = gzipSync(text('x'.repeat(10_000)));
    expect(() => gunzipBounded(gz.subarray(0, gz.length - 10), 1 << 20)).toThrow(
      DecompressionFormatError,
    );
    expect(() => gunzipBounded(text('not gzip at all'), 1 << 20)).toThrow(DecompressionFormatError);
  });
});

describe('unzipBounded', () => {
  it('extracts files and skips directories', () => {
    const zip = zipSync({ 'dir/': new Uint8Array(), 'dir/report.xml': text('<feedback/>') });
    const entries = unzipBounded(zip, { maxEntries: 5, maxEntryBytes: 1024, maxTotalBytes: 4096 });
    expect(entries.map((e) => e.name)).toEqual(['dir/report.xml']);
  });

  it('enforces entry count, entry size and total size', () => {
    const many = zipSync(
      Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`f${i}.xml`, text('x')])),
    );
    expect(() =>
      unzipBounded(many, { maxEntries: 5, maxEntryBytes: 10, maxTotalBytes: 100 }),
    ).toThrow(/more than 5/);

    const bomb = zipSync({ 'big.xml': new Uint8Array(16 * 1024 * 1024) });
    expect(() =>
      unzipBounded(bomb, { maxEntries: 5, maxEntryBytes: 1024 * 1024, maxTotalBytes: 1 << 30 }),
    ).toThrow(DecompressionLimitError);

    const two = zipSync({ 'a.xml': new Uint8Array(600), 'b.xml': new Uint8Array(600) });
    expect(() =>
      unzipBounded(two, { maxEntries: 5, maxEntryBytes: 1000, maxTotalBytes: 1000 }),
    ).toThrow(DecompressionLimitError);
  });

  it('identifies formats by content', () => {
    expect(sniffArchive(gzipSync(text('a')))).toBe('gzip');
    expect(sniffArchive(zipSync({ a: text('a') }))).toBe('zip');
    expect(sniffArchive(text('<?xml'))).toBe('unknown');
  });
});
