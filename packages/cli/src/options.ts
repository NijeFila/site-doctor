import { isIpLiteral, isLocale, type Locale, type Severity } from '@site-doctor/core';
import type { NodeAdapterOptions } from '@site-doctor/node';
import { UsageError, type CliIo } from './io.js';

export const FORMATS = ['text', 'json', 'markdown', 'html'] as const;
export type Format = (typeof FORMATS)[number];

export const FAIL_ON = ['critical', 'high', 'medium', 'low', 'info', 'never'] as const;
export type FailOn = (typeof FAIL_ON)[number];

export function pickFormat(value: string | undefined, fallback: Format = 'text'): Format {
  if (value === undefined) return fallback;
  if ((FORMATS as readonly string[]).includes(value)) return value as Format;
  throw new UsageError(`--format must be one of ${FORMATS.join(', ')}`);
}

export function pickLocale(value: string | undefined, env: CliIo['env']): Locale {
  if (value !== undefined) {
    if (!isLocale(value)) throw new UsageError('--lang must be en or sr');
    return value;
  }
  const fromEnv = env.SITE_DOCTOR_LANG ?? '';
  return isLocale(fromEnv) ? fromEnv : 'en';
}

export function pickFailOn(value: string | undefined): FailOn {
  if (value === undefined) return 'medium';
  if ((FAIL_ON as readonly string[]).includes(value)) return value as FailOn;
  throw new UsageError(`--fail-on must be one of ${FAIL_ON.join(', ')}`);
}

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export function meetsThreshold(severity: Severity, failOn: FailOn): boolean {
  if (failOn === 'never') return false;
  return SEVERITY_ORDER.indexOf(severity) <= SEVERITY_ORDER.indexOf(failOn);
}

/**
 * `--connect-to example.com=203.0.113.10` sends requests for a hostname to a chosen address,
 * for testing a new server before DNS points to it. The address still has to pass the public
 * address policy; this is a CLI-only feature and the hosted API never offers it.
 */
export function parseConnectTo(values: string[]): Record<string, string[]> | undefined {
  if (values.length === 0) return undefined;
  const overrides: Record<string, string[]> = {};
  for (const value of values) {
    const eq = value.indexOf('=');
    const host = value.slice(0, eq).trim().toLowerCase().replace(/\.$/, '');
    const address = value
      .slice(eq + 1)
      .trim()
      .replace(/^\[|\]$/g, '');
    if (eq <= 0 || !/^[a-z0-9.-]+$/.test(host) || !isIpLiteral(address)) {
      throw new UsageError(`--connect-to expects hostname=IP, got "${value}"`);
    }
    (overrides[host] ??= []).push(address);
  }
  return overrides;
}

/** `1.1.1.1`, `1.1.1.1:53`, `2606:4700::1111` and `[::1]:5353` are all accepted. */
function resolverAddress(value: string): string {
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(value);
  if (bracketed?.[1] !== undefined) return bracketed[1];
  const withPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(value);
  return withPort?.[1] ?? value;
}

export function adapterOptions(
  io: CliIo,
  connectTo: string[],
  resolvers: string[],
): NodeAdapterOptions {
  const options: NodeAdapterOptions = { vantage: 'cli' };
  const overrides = parseConnectTo(connectTo);
  if (overrides !== undefined) options.connectOverrides = overrides;
  if (resolvers.length > 0) {
    for (const resolver of resolvers) {
      if (!isIpLiteral(resolverAddress(resolver))) {
        throw new UsageError(`--resolver expects an IP address, got "${resolver}"`);
      }
    }
    options.resolvers = resolvers;
  }
  // API keys come from the environment only: command-line arguments are visible to other users.
  const pageSpeedApiKey = io.env.SITE_DOCTOR_PAGESPEED_KEY;
  const cruxApiKey = io.env.SITE_DOCTOR_CRUX_KEY;
  if (pageSpeedApiKey !== undefined || cruxApiKey !== undefined) {
    options.performance = {};
    if (pageSpeedApiKey !== undefined) options.performance.pageSpeedApiKey = pageSpeedApiKey;
    if (cruxApiKey !== undefined) options.performance.cruxApiKey = cruxApiKey;
  }
  return options;
}

export async function emit(io: CliIo, content: string, output: string | undefined): Promise<void> {
  if (output === undefined || output === '-') {
    io.stdout(content.endsWith('\n') ? content : `${content}\n`);
    return;
  }
  await io.writeFile(output, content.endsWith('\n') ? content : `${content}\n`);
  io.stderr(`Written to ${output}\n`);
}

export function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
