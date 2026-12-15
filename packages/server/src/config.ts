import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';

/**
 * Server configuration. Everything comes from environment variables so the same image runs
 * locally and in production; see docs/deployment.md for the full list.
 */
export interface ServerConfig {
  host: string;
  port: number;
  /** Directory for the SQLite database. */
  dataDir: string;
  /** Static web UI to serve, or null to run the API only. */
  staticDir: string | null;
  /** Bearer token for monitoring and admin endpoints. Null disables them. */
  adminToken: string | null;
  /** `public`: anyone who can reach the server may scan. `token`: scans need the admin token. */
  scanAccess: 'public' | 'token';
  /** Honour X-Forwarded-For from these proxy addresses (or `true` for any). */
  trustProxy: boolean | string[];
  /** Send HSTS: only when the server is reached over HTTPS (normally via a proxy). */
  hsts: boolean;
  reportRetentionDays: number;
  limits: {
    scansPerHourPerClient: number;
    /** Scans of one registrable domain from all clients together, per 10 minutes. */
    scansPerTargetPer10Min: number;
    maxConcurrentScans: number;
    maxQueuedScans: number;
    comparesPerHourPerClient: number;
  };
  monitoring: {
    enabled: boolean;
    minIntervalSeconds: number;
    maxMonitors: number;
    rawRetentionDays: number;
    rollupRetentionDays: number;
    /** Delay before re-probing a failed check, to filter one-off blips. */
    retryDelayMs: number;
    /** Public resolvers asked when a probe fails, to tell our outage from the site's. */
    canaryResolvers: string[];
    /** Private ranges webhooks may be delivered to (CIDR); public addresses are always allowed. */
    webhookAllowedRanges: string[];
  };
  performance: { pageSpeedApiKey?: string; cruxApiKey?: string };
  vantage: string;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

type Env = Record<string, string | undefined>;

function int(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function bool(env: Env, name: string, fallback: boolean): boolean {
  const raw = env[name]?.toLowerCase();
  if (raw === undefined || raw === '') return fallback;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  throw new ConfigError(`${name} must be true or false`);
}

function list(env: Env, name: string): string[] {
  return (env[name] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const MIN_ADMIN_TOKEN_LENGTH = 32;

/** The web UI shipped inside the server package (`public/`), when present. */
function bundledUi(): string | null {
  const dir = fileURLToPath(new URL('../public', import.meta.url));
  return existsSync(dir) ? dir : null;
}

export function loadConfig(env: Env = process.env): ServerConfig {
  const adminToken = env.SITE_DOCTOR_ADMIN_TOKEN?.trim() || null;
  if (adminToken !== null && adminToken.length < MIN_ADMIN_TOKEN_LENGTH) {
    throw new ConfigError(
      `SITE_DOCTOR_ADMIN_TOKEN must be at least ${MIN_ADMIN_TOKEN_LENGTH} characters (try: openssl rand -hex 32)`,
    );
  }
  // It is sent as "Authorization: Bearer <token>", which carries a single word of visible
  // characters; any other token would be refused on every request.
  if (adminToken !== null && !/^[\x21-\x7e]+$/.test(adminToken)) {
    throw new ConfigError(
      'SITE_DOCTOR_ADMIN_TOKEN must not contain spaces or other invisible characters (try: openssl rand -hex 32)',
    );
  }
  const scanAccess = env.SITE_DOCTOR_SCAN_ACCESS ?? 'public';
  if (scanAccess !== 'public' && scanAccess !== 'token')
    throw new ConfigError('SITE_DOCTOR_SCAN_ACCESS must be public or token');
  if (scanAccess === 'token' && adminToken === null)
    throw new ConfigError('SITE_DOCTOR_SCAN_ACCESS=token needs SITE_DOCTOR_ADMIN_TOKEN');

  const trustRaw = env.SITE_DOCTOR_TRUST_PROXY ?? '';
  const trustProxy: ServerConfig['trustProxy'] =
    trustRaw === '' || trustRaw === 'false'
      ? false
      : trustRaw === 'true'
        ? true
        : list(env, 'SITE_DOCTOR_TRUST_PROXY');

  const canaryResolvers = list(env, 'SITE_DOCTOR_CANARY_RESOLVERS');
  for (const resolver of canaryResolvers)
    if (isIP(resolver) === 0)
      throw new ConfigError(`Canary resolver ${resolver} is not an IP address`);

  const performance: ServerConfig['performance'] = {};
  if (env.SITE_DOCTOR_PAGESPEED_KEY) performance.pageSpeedApiKey = env.SITE_DOCTOR_PAGESPEED_KEY;
  if (env.SITE_DOCTOR_CRUX_KEY) performance.cruxApiKey = env.SITE_DOCTOR_CRUX_KEY;

  const monitoringEnabled = bool(env, 'SITE_DOCTOR_MONITORING', adminToken !== null);
  if (monitoringEnabled && adminToken === null)
    throw new ConfigError('SITE_DOCTOR_MONITORING needs SITE_DOCTOR_ADMIN_TOKEN');

  return {
    host: env.SITE_DOCTOR_HOST ?? '127.0.0.1',
    port: int(env, 'SITE_DOCTOR_PORT', 8080, 1, 65535),
    dataDir: env.SITE_DOCTOR_DATA_DIR ?? './data',
    staticDir:
      env.SITE_DOCTOR_STATIC_DIR === '' ? null : (env.SITE_DOCTOR_STATIC_DIR ?? bundledUi()),
    adminToken,
    scanAccess,
    trustProxy,
    hsts: bool(env, 'SITE_DOCTOR_HSTS', false),
    reportRetentionDays: int(env, 'SITE_DOCTOR_REPORT_RETENTION_DAYS', 7, 0, 365),
    limits: {
      scansPerHourPerClient: int(env, 'SITE_DOCTOR_SCANS_PER_HOUR', 20, 1, 10_000),
      scansPerTargetPer10Min: int(env, 'SITE_DOCTOR_SCANS_PER_TARGET', 5, 1, 1000),
      maxConcurrentScans: int(env, 'SITE_DOCTOR_MAX_CONCURRENT_SCANS', 4, 1, 64),
      maxQueuedScans: int(env, 'SITE_DOCTOR_MAX_QUEUED_SCANS', 20, 0, 1000),
      comparesPerHourPerClient: int(env, 'SITE_DOCTOR_COMPARES_PER_HOUR', 120, 1, 10_000),
    },
    monitoring: {
      enabled: monitoringEnabled,
      minIntervalSeconds: int(env, 'SITE_DOCTOR_MONITOR_MIN_INTERVAL', 60, 30, 86_400),
      maxMonitors: int(env, 'SITE_DOCTOR_MAX_MONITORS', 100, 1, 10_000),
      rawRetentionDays: int(env, 'SITE_DOCTOR_PROBE_RETENTION_DAYS', 30, 1, 365),
      rollupRetentionDays: int(env, 'SITE_DOCTOR_ROLLUP_RETENTION_DAYS', 400, 30, 3650),
      retryDelayMs: int(env, 'SITE_DOCTOR_RETRY_DELAY_MS', 10_000, 0, 120_000),
      canaryResolvers: canaryResolvers.length > 0 ? canaryResolvers : ['1.1.1.1', '8.8.8.8'],
      webhookAllowedRanges: list(env, 'SITE_DOCTOR_WEBHOOK_ALLOWED_RANGES'),
    },
    performance,
    vantage: env.SITE_DOCTOR_VANTAGE ?? 'self-hosted',
  };
}
