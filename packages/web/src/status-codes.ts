/** The limits the server enforces on a monitor's `acceptedStatuses`. */
export const MAX_ACCEPTED_STATUSES = 10;

export type StatusCodesError = 'format' | 'range' | 'duplicate' | 'count';

export type StatusCodesResult = { codes: number[] } | { error: StatusCodesError };

/**
 * Parses "401, 403" into [401, 403]. Commas and spaces both separate codes; an empty input is
 * an empty list. The checks match the server's, so a form that passes here is not refused there.
 */
export function parseStatusCodes(input: string): StatusCodesResult {
  const tokens = input.split(/[\s,]+/).filter((token) => token !== '');
  const codes: number[] = [];
  for (const token of tokens) {
    if (!/^\d+$/.test(token)) return { error: 'format' };
    const code = Number(token);
    if (code < 400 || code > 499) return { error: 'range' };
    if (codes.includes(code)) return { error: 'duplicate' };
    codes.push(code);
  }
  if (codes.length > MAX_ACCEPTED_STATUSES) return { error: 'count' };
  return { codes };
}
