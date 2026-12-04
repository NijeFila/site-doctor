import type {
  Category,
  EvidenceValue,
  MeasurementSource,
  MessageParams,
  ScanProfile,
  Severity,
  Status,
} from '../report/types.js';
import type { ScanContext } from './context.js';

/**
 * Evidence as a check produces it. Labels are message keys resolved at render time,
 * so the same result can be shown in any supported language.
 */
export type EvidenceInput =
  | { type: 'fact'; key: string; value: EvidenceValue }
  | { type: 'list'; key: string; items: string[] }
  | { type: 'table'; key: string; columns: string[]; rows: Record<string, EvidenceValue>[] }
  | { type: 'raw'; key: string; format: 'text' | 'http' | 'dns' | 'json'; content: string };

export interface CheckOutcome {
  /** Key into the check's `outcomes` messages. Stable: integrators match on it. */
  outcome: string;
  status: Status;
  severity: Severity;
  params?: MessageParams;
  evidence?: EvidenceInput[];
  sources?: MeasurementSource[];
}

export interface CheckDefinition {
  /** `<module>.<name>`, lower-case with dashes. Stable once released. */
  id: string;
  category: Category;
  /** Scan profiles that include this check. */
  profiles: readonly ScanProfile[];
  run(ctx: ScanContext): Promise<CheckOutcome>;
}

export function defineCheck(definition: CheckDefinition): CheckDefinition {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+(?:-[a-z0-9]+)*$/.test(definition.id)) {
    throw new Error(`Invalid check id "${definition.id}"`);
  }
  return definition;
}

/** Small constructors so check code reads as a verdict rather than object plumbing. */
export const outcome = {
  pass(
    name: string,
    extra: Omit<CheckOutcome, 'outcome' | 'status' | 'severity'> = {},
  ): CheckOutcome {
    return { outcome: name, status: 'pass', severity: 'info', ...extra };
  },
  warn(
    name: string,
    severity: Exclude<Severity, 'critical'>,
    extra: Omit<CheckOutcome, 'outcome' | 'status' | 'severity'> = {},
  ): CheckOutcome {
    return { outcome: name, status: 'warn', severity, ...extra };
  },
  fail(
    name: string,
    severity: Severity,
    extra: Omit<CheckOutcome, 'outcome' | 'status' | 'severity'> = {},
  ): CheckOutcome {
    return { outcome: name, status: 'fail', severity, ...extra };
  },
  /** For states that are not verdicts: not_applicable, unsupported, inconclusive, unavailable. */
  other(
    name: string,
    status: Exclude<Status, 'pass' | 'warn' | 'fail'>,
    extra: Omit<CheckOutcome, 'outcome' | 'status' | 'severity'> = {},
  ): CheckOutcome {
    return { outcome: name, status, severity: 'info', ...extra };
  },
};
