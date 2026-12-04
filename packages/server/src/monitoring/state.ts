import type { ProbeOutcome } from './probe.js';
import type { MonitorState, Rollup } from './store.js';

export interface Counters {
  state: MonitorState;
  consecutiveDown: number;
  consecutiveUp: number;
}

export interface Transition extends Counters {
  change: 'opened' | 'resolved' | null;
}

/**
 * Advances a monitor's state by one probe.
 *
 * - `unknown` probes (our side could not measure) change nothing: they neither extend nor
 *   break a streak.
 * - During maintenance, failures are recorded but never open an incident; a recovery may
 *   still resolve one that was open before the window began.
 * - An incident opens after `failThreshold` consecutive failed probes (each already retried
 *   once) and resolves after `recoverThreshold` consecutive good ones.
 */
export function advance(
  current: Counters,
  outcome: ProbeOutcome,
  maintenance: boolean,
  thresholds: { failThreshold: number; recoverThreshold: number },
): Transition {
  if (outcome === 'unknown') {
    return {
      ...current,
      state: current.state === 'pending' ? 'unknown' : current.state,
      change: null,
    };
  }
  if (outcome === 'down') {
    if (maintenance) return { ...current, change: null };
    const consecutiveDown = current.consecutiveDown + 1;
    const opens = current.state !== 'down' && consecutiveDown >= thresholds.failThreshold;
    return {
      state: opens ? 'down' : current.state,
      consecutiveDown,
      consecutiveUp: 0,
      change: opens ? 'opened' : null,
    };
  }
  const consecutiveUp = current.consecutiveUp + 1;
  if (current.state === 'down') {
    const resolves = consecutiveUp >= thresholds.recoverThreshold;
    return {
      state: resolves ? 'up' : 'down',
      consecutiveDown: 0,
      consecutiveUp,
      change: resolves ? 'resolved' : null,
    };
  }
  return { state: 'up', consecutiveDown: 0, consecutiveUp, change: null };
}

export interface AvailabilitySummary {
  from: string;
  to: string;
  /** Up probes divided by up + down probes. Null when nothing was measured. */
  availability: number | null;
  /**
   * Share of expected probes that produced a verdict (up or down). Low coverage means the
   * availability figure rests on little evidence.
   */
  coverage: number;
  probes: {
    up: number;
    down: number;
    unknown: number;
    maintenance: number;
    expected: number;
    missing: number;
  };
  ttfbAvgMs: number | null;
}

/**
 * Availability over a period, computed from hourly rollups. Probes during maintenance and
 * probes we could not judge are left out of the ratio and reported separately, so a
 * monitoring outage on our side never reads as downtime of the site.
 */
export function summarize(
  rollups: Rollup[],
  from: number,
  to: number,
  intervalSeconds: number,
  monitorCreatedAt: number,
): AvailabilitySummary {
  const totals = { up: 0, down: 0, unknown: 0, maintenance: 0 };
  let ttfbWeighted = 0;
  let ttfbCount = 0;
  for (const r of rollups) {
    totals.up += r.up;
    totals.down += r.down;
    totals.unknown += r.unknown;
    totals.maintenance += r.maintenance;
    if (r.ttfbAvg !== null) {
      ttfbWeighted += r.ttfbAvg * r.up;
      ttfbCount += r.up;
    }
  }
  const effectiveFrom = Math.max(from, monitorCreatedAt);
  const expected = Math.max(0, Math.floor((to - effectiveFrom) / (intervalSeconds * 1000)));
  const recorded = totals.up + totals.down + totals.unknown + totals.maintenance;
  const missing = Math.max(0, expected - recorded);
  const judged = totals.up + totals.down;
  const coverageBase = Math.max(expected - totals.maintenance, judged);
  return {
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    availability: judged === 0 ? null : totals.up / judged,
    coverage: coverageBase === 0 ? 0 : Math.min(1, judged / coverageBase),
    probes: { ...totals, expected, missing },
    ttfbAvgMs: ttfbCount === 0 ? null : Math.round(ttfbWeighted / ttfbCount),
  };
}
