import type { Locale, Report, ScanEvent, ScanProfile } from '@site-doctor/core';

export interface ServerInfo {
  version: string;
  scanAccess: 'public' | 'token';
  monitoring: boolean;
  reportRetentionDays: number;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfter: number | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function failure(response: Response): Promise<ApiError> {
  let code = 'http_error';
  let message = `HTTP ${response.status}`;
  try {
    const body = (await response.json()) as { error?: string; message?: string };
    code = body.error ?? code;
    message = body.message ?? message;
  } catch {
    // Not JSON: keep the status line.
  }
  const retry = Number(response.headers.get('retry-after'));
  return new ApiError(
    response.status,
    code,
    message,
    Number.isFinite(retry) && retry > 0 ? retry : null,
  );
}

export async function request<T>(
  path: string,
  init: RequestInit & { token?: string | null } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('content-type'))
    headers.set('content-type', 'application/json');
  if (init.token) headers.set('authorization', `Bearer ${init.token}`);
  const response = await fetch(path, { ...init, headers });
  if (!response.ok) throw await failure(response);
  if (response.status === 204) return undefined as T;
  const type = response.headers.get('content-type') ?? '';
  return (type.includes('json') ? await response.json() : await response.text()) as T;
}

export interface ScanRequest {
  target: string;
  profile: ScanProfile;
  lang: Locale;
  selectors?: string[];
  urls?: string[];
}

export type StreamedEvent = ScanEvent & { storedAs?: string | null };

/**
 * Starts a scan and calls `onEvent` for each line of the NDJSON stream as it arrives.
 * Aborting `signal` closes the connection, which stops the scan on the server too.
 */
export async function streamScan(
  body: ScanRequest,
  signal: AbortSignal,
  onEvent: (event: StreamedEvent) => void,
  token?: string | null,
): Promise<void> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch('/api/scans', {
    method: 'POST',
    body: JSON.stringify(body),
    headers,
    signal,
  });
  if (!response.ok) throw await failure(response);
  if (response.body === null) throw new ApiError(0, 'no_body', 'Empty response');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line !== '') onEvent(JSON.parse(line) as StreamedEvent);
      newline = buffer.indexOf('\n');
    }
  }
  // A proxy may drop the final newline; the last line is then still a complete event. A line
  // cut off in the middle is no event at all: the caller sees that no report arrived.
  const rest = buffer.trim();
  if (rest === '') return;
  let last: StreamedEvent;
  try {
    last = JSON.parse(rest) as StreamedEvent;
  } catch {
    return;
  }
  onEvent(last);
}

export function fetchReport(id: string, lang: Locale): Promise<Report> {
  return request<Report>(`/api/reports/${encodeURIComponent(id)}?lang=${lang}`);
}

export function download(
  filename: string,
  content: string | Blob,
  type = 'application/json',
): void {
  const blob = typeof content === 'string' ? new Blob([content], { type }) : content;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function slug(value: string): string {
  return (
    value
      .replace(/[^a-z0-9.-]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'site'
  );
}
