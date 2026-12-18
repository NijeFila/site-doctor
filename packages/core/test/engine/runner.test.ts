import { describe, expect, it, vi } from 'vitest';
import { defineCheck, outcome, type CheckOutcome } from '../../src/engine/check.js';
import type { ScanContext } from '../../src/engine/context.js';
import { createRegistry, type CheckModule } from '../../src/engine/registry.js';
import { runScan, scan, type ScanEvent } from '../../src/engine/runner.js';
import { fakeNet } from '../helpers/fake-net.js';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function module(
  behaviour: Record<string, (ctx: ScanContext) => Promise<CheckOutcome>>,
): CheckModule {
  const names = Object.keys(behaviour);
  const bundle = (prefix: string) => ({
    checks: Object.fromEntries(
      names.map((n) => [
        `demo.${n}`,
        { title: `${prefix} ${n}`, outcomes: { fine: { summary: 'Fine.' } } },
      ]),
    ),
    labels: {},
  });
  return {
    name: 'demo',
    checks: names.map((n) =>
      defineCheck({
        id: `demo.${n}`,
        category: 'availability',
        profiles: ['site'],
        run: (ctx) => behaviour[n]!(ctx),
      }),
    ),
    messages: { en: bundle('Check'), sr: bundle('Provera') },
  };
}

const net = fakeNet({});

describe('scan runner', () => {
  it('streams a started event, each result, then the report in registry order', async () => {
    const registry = createRegistry([
      module({
        slow: async () => (await wait(30), outcome.pass('fine')),
        fast: async () => outcome.pass('fine'),
      }),
    ]);
    const events: ScanEvent[] = [];
    for await (const event of scan('example.com', net, { profile: 'site' }, registry))
      events.push(event);
    expect(events.map((e) => e.type)).toEqual(['started', 'result', 'result', 'finished']);
    // The fast check finishes first, but the report keeps registry order.
    expect(events[1]?.type === 'result' && events[1].result.id).toBe('demo.fast');
    const report =
      events.at(-1)?.type === 'finished'
        ? (events.at(-1) as Extract<ScanEvent, { type: 'finished' }>).report
        : null;
    expect(report?.results.map((r) => r.id)).toEqual(['demo.slow', 'demo.fast']);
    expect(report).toMatchObject({
      schema: 'site-doctor/report',
      partial: false,
      skippedChecks: [],
    });
  });

  it('turns a crashing check into an inconclusive result, never a failure', async () => {
    const registry = createRegistry([
      module({ broken: async () => Promise.reject(new Error('bug')) }),
    ]);
    const report = await runScan('example.com', net, { profile: 'site' }, registry);
    expect(report.results[0]).toMatchObject({ status: 'inconclusive', outcome: 'internal-error' });
  });

  it('marks a check that overruns its time limit as unavailable', async () => {
    const registry = createRegistry([module({ stuck: () => new Promise(() => undefined) })]);
    const report = await runScan(
      'example.com',
      net,
      { profile: 'site', limits: { checkTimeoutMs: 20 } },
      registry,
    );
    expect(report.results[0]).toMatchObject({ status: 'unavailable', outcome: 'check-timeout' });
  });

  it('returns a partial report when cancelled or out of total time', async () => {
    const registry = createRegistry([
      module({
        quick: async () => outcome.pass('fine'),
        endless: () => new Promise(() => undefined),
      }),
    ]);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);
    const cancelled = await runScan(
      'example.com',
      net,
      { profile: 'site', signal: controller.signal },
      registry,
    );
    expect(cancelled).toMatchObject({ partial: true, skippedChecks: ['demo.endless'] });
    expect(cancelled.results.map((r) => r.id)).toEqual(['demo.quick']);

    const timedOut = await runScan(
      'example.com',
      net,
      { profile: 'site', limits: { totalTimeoutMs: 30 } },
      registry,
    );
    expect(timedOut.partial).toBe(true);
  });

  it('renders titles in the requested language and runs only selected checks', async () => {
    const registry = createRegistry([
      module({ a: async () => outcome.pass('fine'), b: async () => outcome.pass('fine') }),
    ]);
    const report = await runScan(
      'example.com',
      net,
      { profile: 'site', locale: 'sr', checks: ['demo.b'] },
      registry,
    );
    expect(report.results.map((r) => [r.id, r.title])).toEqual([['demo.b', 'Provera b']]);
  });

  it('turns a check that throws before returning a promise into an internal error', async () => {
    const registry = createRegistry([
      module({
        broken: () => {
          throw new Error('not async');
        },
        fine: async () => outcome.pass('fine'),
      }),
    ]);
    const report = await runScan('example.com', net, { profile: 'site' }, registry);
    expect(report.results.map((r) => [r.id, r.outcome])).toEqual([
      ['demo.broken', 'internal-error'],
      ['demo.fine', 'fine'],
    ]);
  });

  it('cancels running checks when the consumer stops reading the scan', async () => {
    let seen: AbortSignal | undefined;
    const registry = createRegistry([
      {
        name: 'demo',
        checks: [
          defineCheck({
            id: 'demo.quick',
            category: 'availability',
            profiles: ['site'],
            run: async () => outcome.pass('fine'),
          }),
          defineCheck({
            id: 'demo.waits',
            category: 'availability',
            profiles: ['site'],
            run: async (ctx) => {
              seen = ctx.signal;
              await wait(5_000);
              return outcome.pass('fine');
            },
          }),
        ],
        messages: {
          en: {
            checks: {
              'demo.quick': { title: 'Q', outcomes: {} },
              'demo.waits': { title: 'W', outcomes: {} },
            },
            labels: {},
          },
          sr: {
            checks: {
              'demo.quick': { title: 'Q', outcomes: {} },
              'demo.waits': { title: 'W', outcomes: {} },
            },
            labels: {},
          },
        },
      },
    ]);
    for await (const event of scan('example.com', net, { profile: 'site' }, registry)) {
      if (event.type === 'result') break;
    }
    expect(seen).toBeDefined();
    expect(seen?.aborted).toBe(true);
  });

  it('cleans up when the consumer stops reading right after the start', async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const removed = vi.spyOn(controller.signal, 'removeEventListener');
      const registry = createRegistry([module({ a: async () => outcome.pass('fine') })]);
      const options = { profile: 'site' as const, signal: controller.signal };
      for await (const event of scan('example.com', net, options, registry)) {
        expect(event.type).toBe('started');
        break;
      }
      expect(vi.getTimerCount()).toBe(0);
      expect(removed).toHaveBeenCalledWith('abort', expect.any(Function));
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts no new work in a check that ran out of time', async () => {
    const recorder = fakeNet({});
    let resumed: () => void = () => undefined;
    const lateCheckResumed = new Promise<void>((resolve) => (resumed = resolve));
    const registry = createRegistry([
      module({
        late: async (ctx) => {
          await wait(150);
          await ctx.dns('late.example.com', 'A');
          await ctx.memo('late', () => ctx.dns('memo.example.com', 'A')).catch(() => null);
          resumed();
          return outcome.pass('fine');
        },
        next: async () => (await lateCheckResumed, outcome.pass('fine')),
      }),
    ]);
    const report = await runScan(
      'example.com',
      recorder,
      { profile: 'site', limits: { checkTimeoutMs: 100, concurrency: 1 } },
      registry,
    );
    expect(report.results.map((r) => [r.id, r.outcome])).toEqual([
      ['demo.late', 'check-timeout'],
      ['demo.next', 'fine'],
    ]);
    expect(recorder.calls).toEqual([]);
  });

  it('finishes shared work for other checks after the check that started it ran out of time', async () => {
    const recorder = fakeNet({});
    const registry = createRegistry([
      module({
        starter: async (ctx) => {
          void ctx.memo('shared', async () => {
            await wait(150);
            return (await ctx.dns('shared.example.com', 'A')).ok;
          });
          return new Promise<CheckOutcome>(() => undefined);
        },
        reader: async (ctx) => {
          if (!(await ctx.memo('shared', async () => false))) throw new Error('cut short');
          return outcome.pass('fine');
        },
      }),
    ]);
    const report = await runScan(
      'example.com',
      recorder,
      { profile: 'site', limits: { checkTimeoutMs: 100, concurrency: 1 } },
      registry,
    );
    expect(report.results.map((r) => [r.id, r.status])).toEqual([
      ['demo.starter', 'unavailable'],
      ['demo.reader', 'pass'],
    ]);
    expect(recorder.calls).toContain('DNS A shared.example.com');
  });

  it('keeps requests with different timeouts apart', async () => {
    const recorder = fakeNet({ http: { 'https://example.com/': { status: 200 } } });
    const registry = createRegistry([
      module({
        twice: async (ctx) => {
          const request = {
            url: 'https://example.com/',
            method: 'GET' as const,
            maxBodyBytes: 1024,
          };
          await ctx.http({ ...request, timeoutMs: 1_000 });
          await ctx.http(request);
          return outcome.pass('fine');
        },
      }),
    ]);
    await runScan('example.com', recorder, { profile: 'site' }, registry);
    expect(recorder.calls.filter((call) => call === 'GET https://example.com/')).toHaveLength(2);
  });
});
