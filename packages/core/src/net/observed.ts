import { NetError, type NetErrorCode } from './types.js';

export interface ObservationError {
  code: NetErrorCode | 'internal';
  message: string;
  detail?: string;
}

/**
 * The result of trying to observe something. Failing to observe is data, not an exception:
 * a check decides whether a failure says something about the target or about us.
 */
export type Observed<T> = { ok: true; value: T } | { ok: false; error: ObservationError };

export function toObservationError(error: unknown): ObservationError {
  if (error instanceof NetError) {
    return error.detail === undefined
      ? { code: error.code, message: error.message }
      : { code: error.code, message: error.message, detail: error.detail };
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return { code: 'aborted', message: 'The operation was cancelled.' };
  }
  return { code: 'internal', message: error instanceof Error ? error.message : String(error) };
}

export async function observe<T>(work: () => Promise<T>): Promise<Observed<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    return { ok: false, error: toObservationError(error) };
  }
}
