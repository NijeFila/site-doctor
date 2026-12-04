import {
  NetError,
  type CruxRecord,
  type PageSpeedSummary,
  type PerformanceServices,
} from '@site-doctor/core';

/**
 * Clients for Google's PageSpeed Insights and CrUX APIs. Destinations are fixed; only the
 * query changes. Request URLs carry the API key, so no error message here is ever built
 * from a URL or from an underlying error message.
 */

const PAGESPEED_ENDPOINT = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
const CRUX_ENDPOINT = 'https://chromeuxreport.googleapis.com/v1/records:queryRecord';
const SERVICE_TIMEOUT_MS = 60_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const LAB_AUDITS = [
  'first-contentful-paint',
  'largest-contentful-paint',
  'total-blocking-time',
  'cumulative-layout-shift',
  'speed-index',
];

export interface PerformanceKeys {
  pageSpeedApiKey: string | undefined;
  cruxApiKey: string | undefined;
  userAgent: string;
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function malformed(service: string): NetError {
  return new NetError('protocol_error', `${service} returned an unexpected response.`, 'malformed');
}

function requestSignal(signal: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(SERVICE_TIMEOUT_MS);
  return signal === undefined ? timeout : AbortSignal.any([timeout, signal]);
}

function transportError(
  service: string,
  error: unknown,
  signal: AbortSignal | undefined,
): NetError {
  if (signal?.aborted === true) return new NetError('aborted', 'The request was cancelled.');
  if (error instanceof Error && error.name === 'TimeoutError') {
    return new NetError(
      'timeout',
      `${service} did not answer within ${SERVICE_TIMEOUT_MS / 1000} s.`,
    );
  }
  const cause: unknown = error instanceof Error ? error.cause : undefined;
  const code =
    typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string'
      ? cause.code
      : undefined;
  return new NetError('unreachable', `Could not reach ${service}.`, code);
}

async function readJson(
  service: string,
  response: Response,
  signal: AbortSignal | undefined,
): Promise<unknown> {
  const reader = response.body?.getReader();
  if (reader === undefined) throw malformed(service);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let chunk: Awaited<ReturnType<typeof reader.read>>;
    try {
      chunk = await reader.read();
    } catch (error) {
      // The body can fail midway (timeout, dropped connection) just like the request itself.
      throw transportError(service, error, signal);
    }
    if (chunk.done) break;
    total += chunk.value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new NetError('too_large', `${service} sent a response larger than allowed.`);
    }
    chunks.push(chunk.value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks, total).toString('utf8'));
  } catch {
    throw malformed(service);
  }
}

async function call(
  service: string,
  url: string,
  init: RequestInit,
  signal: AbortSignal | undefined,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, redirect: 'error', signal: requestSignal(signal) });
  } catch (error) {
    throw transportError(service, error, signal);
  }
  if (response.status === 429) {
    await response.body?.cancel();
    throw new NetError('capacity', `${service} quota is used up for now.`, 'quota');
  }
  return response;
}

async function failed(service: string, response: Response): Promise<NetError> {
  await response.body?.cancel();
  const code = response.status >= 500 ? 'unreachable' : 'protocol_error';
  return new NetError(
    code,
    `${service} answered HTTP ${response.status}.`,
    `http-${response.status}`,
  );
}

function toPageSpeedSummary(data: unknown, strategy: 'mobile' | 'desktop'): PageSpeedSummary {
  const service = 'PageSpeed Insights';
  if (!isObject(data) || !isObject(data.lighthouseResult)) throw malformed(service);
  const result = data.lighthouseResult;
  const finalUrl = result.finalUrl ?? result.finalDisplayedUrl;
  if (
    typeof result.lighthouseVersion !== 'string' ||
    typeof result.fetchTime !== 'string' ||
    typeof finalUrl !== 'string' ||
    !isObject(result.audits)
  ) {
    throw malformed(service);
  }
  const audits: PageSpeedSummary['audits'] = {};
  for (const id of LAB_AUDITS) {
    const audit = result.audits[id];
    if (!isObject(audit) || typeof audit.numericValue !== 'number') continue;
    audits[id] = {
      numericValue: audit.numericValue,
      displayValue: typeof audit.displayValue === 'string' ? audit.displayValue : '',
      score: typeof audit.score === 'number' ? audit.score : null,
    };
  }
  const warnings = Array.isArray(result.runWarnings) ? result.runWarnings : [];
  return {
    lighthouseVersion: result.lighthouseVersion,
    fetchTime: result.fetchTime,
    finalUrl,
    strategy,
    audits,
    runWarnings: warnings.filter((warning): warning is string => typeof warning === 'string'),
  };
}

function toDate(value: unknown): { year: number; month: number; day: number } | undefined {
  if (!isObject(value)) return undefined;
  const { year, month, day } = value;
  if (typeof year !== 'number' || typeof month !== 'number' || typeof day !== 'number')
    return undefined;
  return { year, month, day };
}

function toCruxRecord(data: unknown): CruxRecord {
  const record = isObject(data) ? data.record : undefined;
  if (!isObject(record) || !isObject(record.metrics)) throw malformed('CrUX');
  const key: CruxRecord['key'] = {};
  if (isObject(record.key)) {
    for (const field of ['url', 'origin', 'formFactor'] as const) {
      const value = record.key[field];
      if (typeof value === 'string') key[field] = value;
    }
  }
  const metrics: CruxRecord['metrics'] = {};
  for (const [name, metric] of Object.entries(record.metrics)) {
    if (!isObject(metric) || !isObject(metric.percentiles)) continue;
    const p75 = metric.percentiles.p75;
    if (typeof p75 === 'number' || typeof p75 === 'string')
      metrics[name] = { percentiles: { p75 } };
  }
  const result: CruxRecord = { key, metrics };
  const period = record.collectionPeriod;
  if (isObject(period)) {
    const firstDate = toDate(period.firstDate);
    const lastDate = toDate(period.lastDate);
    if (firstDate !== undefined && lastDate !== undefined)
      result.collectionPeriod = { firstDate, lastDate };
  }
  return result;
}

/** Services for the configured keys only; undefined when no key is set. */
export function createPerformanceServices(keys: PerformanceKeys): PerformanceServices | undefined {
  const services: PerformanceServices = {};
  const headers = { accept: 'application/json', 'user-agent': keys.userAgent };
  const { pageSpeedApiKey, cruxApiKey } = keys;

  if (pageSpeedApiKey !== undefined && pageSpeedApiKey !== '') {
    services.pageSpeed = async (url, strategy, signal) => {
      const service = 'PageSpeed Insights';
      const query = new URLSearchParams({
        url,
        strategy,
        category: 'performance',
        key: pageSpeedApiKey,
      });
      const response = await call(service, `${PAGESPEED_ENDPOINT}?${query}`, { headers }, signal);
      if (!response.ok) throw await failed(service, response);
      return toPageSpeedSummary(await readJson(service, response, signal), strategy);
    };
  }

  if (cruxApiKey !== undefined && cruxApiKey !== '') {
    services.crux = async (query, signal) => {
      const service = 'CrUX';
      const body = JSON.stringify(
        query.url === undefined
          ? { origin: query.origin, formFactor: query.formFactor }
          : { url: query.url, formFactor: query.formFactor },
      );
      const endpoint = `${CRUX_ENDPOINT}?${new URLSearchParams({ key: cruxApiKey })}`;
      const response = await call(
        service,
        endpoint,
        { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body },
        signal,
      );
      // CrUX answers 404 when it has too little data for the URL or origin.
      if (response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      if (!response.ok) throw await failed(service, response);
      return toCruxRecord(await readJson(service, response, signal));
    };
  }

  return services.pageSpeed === undefined && services.crux === undefined ? undefined : services;
}
