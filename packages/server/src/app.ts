import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { VERSION, type NetworkAdapter } from '@site-doctor/core';
import type { ServerConfig } from './config.js';
import type { Database } from './db.js';
import { registerMonitorRoutes } from './http/monitors.js';
import { registerScanRoutes } from './http/scans.js';
import { registerSecurityHeaders, sendError } from './http/security.js';
import type { HostingIntegration } from './integration.js';
import { MonitorRunner } from './monitoring/runner.js';
import { MonitorStore } from './monitoring/store.js';
import { createWebhookSender, type WebhookSender } from './monitoring/webhooks.js';
import { ReportStore } from './reports.js';

export interface AppDeps {
  config: ServerConfig;
  db: Database;
  adapter: NetworkAdapter;
  /**
   * Adapter for monitoring probes. Give monitoring its own, without a circuit breaker or
   * per-host rate limit: shared with public scans, a breaker opened by failures (or by
   * strangers scanning the same host) would turn a real outage into "unknown". Defaults to
   * `adapter`.
   */
  monitorAdapter?: NetworkAdapter;
  integration?: HostingIntegration;
  /** Overrides for tests. */
  now?: () => number;
  sendWebhook?: WebhookSender;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Random delay added to each monitor's next run, to spread probes out. */
  jitter?: (intervalMs: number) => number;
  /** Overall time one monitoring probe may take. For tests. */
  probeDeadlineMs?: number;
  logger?: boolean;
}

export interface App {
  app: FastifyInstance;
  runner: MonitorRunner | null;
  reports: ReportStore;
}

export async function buildApp(deps: AppDeps): Promise<App> {
  const { config, db, adapter } = deps;
  const now = deps.now ?? Date.now;
  const app = Fastify({
    logger:
      deps.logger === false
        ? false
        : {
            level: 'info',
            // Never write tokens to logs.
            redact: ['req.headers.authorization'],
          },
    trustProxy: config.trustProxy,
    // Reject unknown fields instead of silently dropping them, so clients learn early.
    ajv: { customOptions: { removeAdditional: false } },
    bodyLimit: 256 * 1024,
  });

  registerSecurityHeaders(app, { hsts: config.hsts });
  const reports = new ReportStore(db, config.reportRetentionDays, now);

  app.get('/api/health', async () => ({
    ok: true,
    version: VERSION,
    monitoring: config.monitoring.enabled,
  }));
  app.get('/api/config', async () => ({
    version: VERSION,
    scanAccess: config.scanAccess,
    monitoring: config.monitoring.enabled,
    reportRetentionDays: config.reportRetentionDays,
    performanceData: {
      pageSpeed: config.performance.pageSpeedApiKey !== undefined,
      crux: config.performance.cruxApiKey !== undefined,
    },
  }));

  registerScanRoutes(app, { config, adapter, reports, integration: deps.integration, now });

  let runner: MonitorRunner | null = null;
  if (config.monitoring.enabled) {
    const store = new MonitorStore(db, now);
    registerMonitorRoutes(app, {
      config,
      store,
      now,
      onIncidentClosed: (monitor, incident) =>
        runner?.incidentClosedByEdit(monitor, incident) ?? Promise.resolve(),
      onMonitorDeleted: (monitor) => runner?.monitorDeleted(monitor) ?? Promise.resolve(),
    });
    runner = new MonitorRunner({
      store,
      adapter: deps.monitorAdapter ?? adapter,
      integration: deps.integration,
      sendWebhook:
        deps.sendWebhook ??
        createWebhookSender({
          ...(config.monitoring.webhookAllowedRanges.length > 0
            ? { exceptions: { cidrs: config.monitoring.webhookAllowedRanges } }
            : {}),
          userAgent: `SiteDoctor/${VERSION} webhook`,
        }),
      retryDelayMs: config.monitoring.retryDelayMs,
      canaryResolvers: config.monitoring.canaryResolvers,
      rawRetentionDays: config.monitoring.rawRetentionDays,
      rollupRetentionDays: config.monitoring.rollupRetentionDays,
      now,
      ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
      ...(deps.jitter === undefined ? {} : { jitter: deps.jitter }),
      ...(deps.probeDeadlineMs === undefined ? {} : { probeDeadlineMs: deps.probeDeadlineMs }),
      log: (message, details) => app.log.warn(details ?? {}, message),
    });
  }

  if (config.staticDir !== null && existsSync(resolve(config.staticDir, 'index.html'))) {
    // The UI routes with URL fragments (#/report/...), so the server only serves real files;
    // there is no catch-all that could answer a missing script with HTML.
    await app.register(fastifyStatic, {
      root: resolve(config.staticDir),
      index: 'index.html',
      dotfiles: 'deny',
      setHeaders: (res, path) => {
        // Built assets carry a content hash in their name and never change.
        res.header(
          'Cache-Control',
          /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    });
  }
  app.setNotFoundHandler((_request, reply) => sendError(reply, 404, 'not_found', 'Not found.'));

  app.setErrorHandler(
    (error: { statusCode?: number; validation?: unknown; message: string }, request, reply) => {
      if (error.validation !== undefined)
        return sendError(reply, 400, 'invalid_request', error.message);
      if (error.statusCode !== undefined && error.statusCode < 500)
        return sendError(reply, error.statusCode, 'invalid_request', error.message);
      request.log.error(error);
      return sendError(reply, 500, 'internal', 'Something went wrong on the server.');
    },
  );

  // Expired reports are removed hourly; monitoring data is pruned by the runner.
  const pruneTimer = setInterval(() => reports.prune(), 3_600_000);
  pruneTimer.unref();
  app.addHook('onClose', async () => {
    clearInterval(pruneTimer);
    await runner?.stop();
  });

  return { app, runner, reports };
}
