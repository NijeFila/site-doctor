import type { NetError, PerformanceServices } from '@site-doctor/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNodeAdapter } from '../src/index.js';
import { netError } from './helpers/adapter.js';

// These tests replace global fetch: nothing leaves the process.
const PAGESPEED_KEY = 'psi-key-should-never-leak';
const CRUX_KEY = 'crux-key-should-never-leak';

function services(): Required<PerformanceServices> {
  const adapter = createNodeAdapter({
    resolvers: ['127.0.0.1'],
    performance: { pageSpeedApiKey: PAGESPEED_KEY, cruxApiKey: CRUX_KEY },
  });
  const { pageSpeed, crux } = adapter.performance ?? {};
  if (pageSpeed === undefined || crux === undefined) throw new Error('services missing');
  return { pageSpeed, crux };
}

function stubFetch(
  handler: (url: URL, init: RequestInit | undefined) => Response | Promise<Response>,
) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return handler(url, init);
  });
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('performance services', () => {
  it('exists only for configured keys', () => {
    expect(createNodeAdapter({ resolvers: ['127.0.0.1'] }).performance).toBeUndefined();
    const onlyCrux = createNodeAdapter({
      resolvers: ['127.0.0.1'],
      performance: { cruxApiKey: 'k' },
    });
    expect(onlyCrux.performance?.pageSpeed).toBeUndefined();
    expect(onlyCrux.performance?.crux).toBeTypeOf('function');
  });

  it('calls PageSpeed Insights and maps the lab metrics', async () => {
    const fetch = stubFetch((url) => {
      expect(url.origin + url.pathname).toBe(
        'https://www.googleapis.com/pagespeedonline/v5/runPagespeed',
      );
      expect(Object.fromEntries(url.searchParams)).toEqual({
        url: 'https://example.com/',
        strategy: 'mobile',
        category: 'performance',
        key: PAGESPEED_KEY,
      });
      return json({
        lighthouseResult: {
          lighthouseVersion: '12.8.0',
          fetchTime: '2026-12-04T12:00:00.000Z',
          finalDisplayedUrl: 'https://example.com/',
          runWarnings: ['The page loaded too slowly.', 42],
          audits: {
            'first-contentful-paint': { numericValue: 1200.5, displayValue: '1.2 s', score: 0.9 },
            'largest-contentful-paint': { numericValue: 2500, displayValue: '2.5 s', score: null },
            'cumulative-layout-shift': { numericValue: 0.01, displayValue: '0.01', score: 1 },
            'unrelated-audit': { numericValue: 1, displayValue: 'x', score: 1 },
          },
        },
      });
    });
    const summary = await services().pageSpeed('https://example.com/', 'mobile');
    expect(fetch).toHaveBeenCalledOnce();
    expect(summary).toEqual({
      lighthouseVersion: '12.8.0',
      fetchTime: '2026-12-04T12:00:00.000Z',
      finalUrl: 'https://example.com/',
      strategy: 'mobile',
      runWarnings: ['The page loaded too slowly.'],
      audits: {
        'first-contentful-paint': { numericValue: 1200.5, displayValue: '1.2 s', score: 0.9 },
        'largest-contentful-paint': { numericValue: 2500, displayValue: '2.5 s', score: null },
        'cumulative-layout-shift': { numericValue: 0.01, displayValue: '0.01', score: 1 },
      },
    });
  });

  it('posts CrUX queries and maps the record', async () => {
    stubFetch(async (url, init) => {
      expect(url.origin + url.pathname).toBe(
        'https://chromeuxreport.googleapis.com/v1/records:queryRecord',
      );
      expect(url.searchParams.get('key')).toBe(CRUX_KEY);
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({
        origin: 'https://example.com',
        formFactor: 'PHONE',
      });
      return json({
        record: {
          key: { origin: 'https://example.com', formFactor: 'PHONE' },
          metrics: {
            largest_contentful_paint: { histogram: [], percentiles: { p75: 2100 } },
            cumulative_layout_shift: { percentiles: { p75: '0.05' } },
            broken_metric: { percentiles: {} },
          },
          collectionPeriod: {
            firstDate: { year: 2026, month: 11, day: 6 },
            lastDate: { year: 2026, month: 12, day: 3 },
          },
        },
      });
    });
    const record = await services().crux({ origin: 'https://example.com', formFactor: 'PHONE' });
    expect(record).toEqual({
      key: { origin: 'https://example.com', formFactor: 'PHONE' },
      metrics: {
        largest_contentful_paint: { percentiles: { p75: 2100 } },
        cumulative_layout_shift: { percentiles: { p75: '0.05' } },
      },
      collectionPeriod: {
        firstDate: { year: 2026, month: 11, day: 6 },
        lastDate: { year: 2026, month: 12, day: 3 },
      },
    });
  });

  it('returns null when CrUX has no data', async () => {
    stubFetch(() => json({ error: { code: 404 } }, 404));
    expect(
      await services().crux({ url: 'https://example.com/', formFactor: 'DESKTOP' }),
    ).toBeNull();
  });

  it('maps quota exhaustion to capacity', async () => {
    stubFetch(() => json({ error: { code: 429 } }, 429));
    const error = await netError(services().pageSpeed('https://example.com/', 'desktop'));
    expect(error.code).toBe('capacity');
    expect(error.detail).toBe('quota');
  });

  it('maps other failures without exposing the key', async () => {
    const failures: NetError[] = [];
    stubFetch(() => json({ error: { message: `bad key ${PAGESPEED_KEY}` } }, 400));
    failures.push(await netError(services().pageSpeed('https://example.com/', 'mobile')));
    vi.restoreAllMocks();
    stubFetch(() => json({}, 503));
    failures.push(
      await netError(services().crux({ origin: 'https://example.com', formFactor: 'PHONE' })),
    );
    vi.restoreAllMocks();
    stubFetch(() => {
      throw new TypeError('fetch failed', {
        cause: Object.assign(new Error(`connect to ...?key=${CRUX_KEY}`), { code: 'ECONNREFUSED' }),
      });
    });
    failures.push(
      await netError(services().crux({ origin: 'https://example.com', formFactor: 'PHONE' })),
    );
    vi.restoreAllMocks();
    stubFetch(() => new Response('not json'));
    failures.push(await netError(services().pageSpeed('https://example.com/', 'mobile')));

    expect(failures.map((error) => [error.code, error.detail])).toEqual([
      ['protocol_error', 'http-400'],
      ['unreachable', 'http-503'],
      ['unreachable', 'ECONNREFUSED'],
      ['protocol_error', 'malformed'],
    ]);
    for (const error of failures) {
      expect(`${error.message} ${error.detail ?? ''}`).not.toMatch(/never-leak/);
    }
  });

  it('maps a body that fails midway to a NetError', async () => {
    stubFetch(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"lighthouseResult":'));
              controller.error(new TypeError('terminated'));
            },
          }),
        ),
    );
    const error = await netError(services().pageSpeed('https://example.com/', 'mobile'));
    expect(error.code).toBe('unreachable');
  });

  it('caps the response size', async () => {
    const huge = new Uint8Array(9 * 1024 * 1024);
    stubFetch(() => new Response(huge));
    const error = await netError(services().pageSpeed('https://example.com/', 'mobile'));
    expect(error.code).toBe('too_large');
  });

  it('reports cancellation as aborted', async () => {
    stubFetch((_url, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      });
    });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    const error = await netError(
      services().pageSpeed('https://example.com/', 'mobile', controller.signal),
    );
    expect(error.code).toBe('aborted');
  });
});
