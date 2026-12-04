import type { CheckResult, Severity, Status } from './types.js';

const STATUS_RANK: Record<Status, number> = {
  fail: 0,
  warn: 1,
  unavailable: 2,
  inconclusive: 3,
  pass: 4,
  unsupported: 5,
  not_applicable: 6,
};

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

/** Problems first, worst consequence first. Stable for equal ranks. */
export function byPriority(a: CheckResult, b: CheckResult): number {
  return (
    STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
  );
}

export function prioritize(results: readonly CheckResult[]): CheckResult[] {
  return [...results].sort(byPriority);
}

/** Results that describe a problem with the target (as opposed to with our ability to measure it). */
export function isProblem(result: Pick<CheckResult, 'status'>): boolean {
  return result.status === 'fail' || result.status === 'warn';
}

export interface StatusCounts {
  total: number;
  byStatus: Record<Status, number>;
  /** fail/warn results by severity. */
  problemsBySeverity: Record<Severity, number>;
}

export function countResults(results: readonly CheckResult[]): StatusCounts {
  const byStatus: Record<Status, number> = {
    pass: 0,
    warn: 0,
    fail: 0,
    not_applicable: 0,
    unsupported: 0,
    inconclusive: 0,
    unavailable: 0,
  };
  const problemsBySeverity: Record<Severity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };
  for (const result of results) {
    byStatus[result.status] += 1;
    if (isProblem(result)) problemsBySeverity[result.severity] += 1;
  }
  return { total: results.length, byStatus, problemsBySeverity };
}
