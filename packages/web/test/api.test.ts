import { afterEach, describe, expect, it, vi } from 'vitest';
import { streamScan, type StreamedEvent } from '../src/api.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function ndjsonResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'application/x-ndjson' } });
}

describe('streamScan', () => {
  it('delivers events split across chunks, including a last line without a newline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        ndjsonResponse([
          '{"type":"sta',
          'rted","checks":[]}\n{"type":"result"}\n',
          '{"type":"finished"}',
        ]),
      ),
    );
    const events: StreamedEvent[] = [];
    await streamScan(
      { target: 'example.com', profile: 'site', lang: 'en' },
      new AbortController().signal,
      (event) => events.push(event),
    );
    expect(events.map((e) => e.type)).toEqual(['started', 'result', 'finished']);
  });

  it('ignores a last line cut off in the middle, so the caller sees no report', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ndjsonResponse(['{"type":"started","checks":[]}\n{"type":"fini'])),
    );
    const events: StreamedEvent[] = [];
    await streamScan(
      { target: 'example.com', profile: 'site', lang: 'en' },
      new AbortController().signal,
      (event) => events.push(event),
    );
    expect(events.map((e) => e.type)).toEqual(['started']);
  });
});
