import { DEFAULT_LOCALE } from '../i18n/catalog.js';
import { parseTarget, type ScanTarget } from '../net/target.js';
import type { NetworkAdapter } from '../net/types.js';
import {
  REPORT_SCHEMA,
  REPORT_SCHEMA_VERSION,
  type Category,
  type CheckResult,
  type Report,
  type ReportTarget,
} from '../report/types.js';
import { VERSION } from '../version.js';
import type { CheckDefinition, CheckOutcome } from './check.js';
import {
  DEFAULT_LIMITS,
  DEFAULT_PUBLIC_RESOLVERS,
  ScanContext,
  type ResolvedScanOptions,
  type ScanOptions,
} from './context.js';
import { selectChecks, type CheckRegistry } from './registry.js';
import { renderResult } from './render.js';

export type ScanEvent =
  | {
      type: 'started';
      reportId: string;
      target: ReportTarget;
      checks: { id: string; category: Category; title: string }[];
    }
  | { type: 'result'; result: CheckResult }
  | { type: 'finished'; report: Report };

const STOPPED = Symbol('stopped');

function resolveOptions(options: ScanOptions): ResolvedScanOptions {
  return {
    profile: options.profile,
    locale: options.locale ?? DEFAULT_LOCALE,
    dkimSelectors: options.dkimSelectors ?? [],
    extraUrls: options.extraUrls ?? [],
    expectations: options.expectations ?? {},
    publicResolvers: options.publicResolvers ?? DEFAULT_PUBLIC_RESOLVERS,
    limits: { ...DEFAULT_LIMITS, ...options.limits },
  };
}

function reportTarget(target: ScanTarget, options: ResolvedScanOptions): ReportTarget {
  const base = { input: target.input, hostname: target.hostname, domain: target.domain };
  return options.profile === 'site' ? { ...base, url: target.url.toString() } : base;
}

/** Resolves when the signal aborts. Never rejects, so it can sit in a Promise.race. */
function whenAborted(signal: AbortSignal): Promise<typeof STOPPED> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve(STOPPED);
    else signal.addEventListener('abort', () => resolve(STOPPED), { once: true });
  });
}

interface Finished {
  outcome: CheckOutcome;
  checkedAt: string;
  durationMs: number;
}

async function runOne(
  check: CheckDefinition,
  ctx: ScanContext,
  timeoutMs: number,
  stopped: Promise<typeof STOPPED>,
): Promise<Finished | typeof STOPPED> {
  const checkedAt = ctx.now().toISOString();
  const started = performance.now();
  const deadline = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<CheckOutcome>((resolve) => {
    timer = setTimeout(() => {
      deadline.abort();
      resolve({ outcome: 'check-timeout', status: 'unavailable', severity: 'info' });
    }, timeoutMs);
  });
  // Starting inside then() also catches a custom check that throws before returning a promise.
  const work = Promise.resolve()
    .then(() => check.run(ctx.forCheck(deadline.signal)))
    .catch((error: unknown): CheckOutcome => ({
      outcome: 'internal-error',
      status: 'inconclusive',
      severity: 'info',
      evidence: [
        {
          type: 'fact',
          key: 'error',
          value: error instanceof Error ? error.message : String(error),
        },
      ],
    }));
  try {
    const settled = await Promise.race([work, timeout, stopped]);
    if (settled === STOPPED) return STOPPED;
    return { outcome: settled, checkedAt, durationMs: Math.round(performance.now() - started) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs the selected checks and yields each result as soon as it is ready, then the full
 * report. Cancelling `options.signal` or running past `totalTimeoutMs` ends the scan
 * early with a partial report; it never throws for that.
 *
 * Throws TargetError when the input is not a scannable domain.
 */
export async function* scan(
  input: string | ScanTarget,
  net: NetworkAdapter,
  options: ScanOptions,
  registry: CheckRegistry,
): AsyncGenerator<ScanEvent, Report, void> {
  const resolved = resolveOptions(options);
  const target = typeof input === 'string' ? parseTarget(input, resolved.profile) : input;
  const clock = options.now ?? (() => new Date());
  const bundle = registry.messages(resolved.locale);
  const selected = selectChecks(
    registry.checks.filter((check) => check.profiles.includes(resolved.profile)),
    options.checks,
  );

  const controller = new AbortController();
  const totalTimer = setTimeout(() => controller.abort(), resolved.limits.totalTimeoutMs);
  const onCancel = () => controller.abort();
  options.signal?.addEventListener('abort', onCancel, { once: true });
  if (options.signal?.aborted === true) controller.abort();

  const ctx = new ScanContext(target, net, resolved, controller.signal, clock);
  const stopped = whenAborted(controller.signal);
  const reportId = crypto.randomUUID();
  const startedAt = clock().toISOString();
  const results = new Map<string, CheckResult>();
  const running = new Map<string, Promise<{ id: string; value: Finished | typeof STOPPED }>>();
  let next = 0;

  try {
    yield {
      type: 'started',
      reportId,
      target: reportTarget(target, resolved),
      checks: selected.map((check) => ({
        id: check.id,
        category: check.category,
        title: bundle.checks[check.id]?.title ?? check.id,
      })),
    };

    while (next < selected.length || running.size > 0) {
      while (
        running.size < resolved.limits.concurrency &&
        next < selected.length &&
        !controller.signal.aborted
      ) {
        const check = selected[next++];
        if (check === undefined) break;
        running.set(
          check.id,
          runOne(check, ctx, resolved.limits.checkTimeoutMs, stopped).then((value) => ({
            id: check.id,
            value,
          })),
        );
      }
      if (running.size === 0) break;

      const { id, value } = await Promise.race(running.values());
      running.delete(id);
      if (value === STOPPED) continue;
      const check = registry.get(id);
      if (check === undefined) continue;
      const result = renderResult({ check, ...value }, bundle, resolved.locale);
      results.set(id, result);
      yield { type: 'result', result };
    }
  } finally {
    clearTimeout(totalTimer);
    options.signal?.removeEventListener('abort', onCancel);
    // Stops requests of checks still running when the consumer stops reading early; after a
    // complete scan nothing is left to stop.
    controller.abort();
  }

  // Keep registry order in the report so two reports of the same site line up.
  const ordered = selected
    .map((check) => results.get(check.id))
    .filter((r): r is CheckResult => r !== undefined);
  const skippedChecks = selected.filter((check) => !results.has(check.id)).map((check) => check.id);
  const description = net.describe();
  const environment: Report['environment'] = {
    vantage: description.vantage,
    userAgent: description.userAgent,
    resolvers: description.resolvers,
  };
  if (description.addressOverrides !== undefined)
    environment.addressOverrides = description.addressOverrides;

  const report: Report = {
    schema: REPORT_SCHEMA,
    schemaVersion: REPORT_SCHEMA_VERSION,
    tool: { name: 'site-doctor', version: VERSION },
    id: reportId,
    locale: resolved.locale,
    profile: resolved.profile,
    target: reportTarget(target, resolved),
    startedAt,
    finishedAt: clock().toISOString(),
    partial: skippedChecks.length > 0,
    skippedChecks,
    environment,
    results: ordered,
  };
  yield { type: 'finished', report };
  return report;
}

/** Runs a scan to completion and returns the report. */
export async function runScan(
  input: string | ScanTarget,
  net: NetworkAdapter,
  options: ScanOptions,
  registry: CheckRegistry,
): Promise<Report> {
  const events = scan(input, net, options, registry);
  for (;;) {
    const step = await events.next();
    if (step.done === true) return step.value;
  }
}
