import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  builtinRegistry,
  compareSnapshots,
  formatReportHtml,
  formatReportMarkdown,
  INTENDED_CHANGES,
  isSnapshot,
  localizeReport,
  parseTarget,
  registrableDomain,
  scan,
  SnapshotMismatchError,
  SnapshotTimeoutError,
  takeSnapshot,
  TargetError,
  unknownSelections,
  type IntendedChange,
  type Locale,
  type NetworkAdapter,
  type ScanEvent,
  type ScanOptions,
  type ScanProfile,
  type ScanTarget,
} from '@site-doctor/core';
import type { ServerConfig } from '../config.js';
import type { HostingIntegration } from '../integration.js';
import { clientKey, QueueFullError, Semaphore, WindowCounter } from '../limits.js';
import type { ReportStore } from '../reports.js';
import { requireAdmin, sendError } from './security.js';

export interface ScanRouteDeps {
  config: ServerConfig;
  adapter: NetworkAdapter;
  reports: ReportStore;
  integration?: HostingIntegration | undefined;
  now?: () => number;
}

const SCAN_BODY = {
  type: 'object',
  additionalProperties: false,
  required: ['target'],
  properties: {
    target: { type: 'string', minLength: 1, maxLength: 2048 },
    profile: { type: 'string', enum: ['site', 'email'] },
    lang: { type: 'string', enum: ['en', 'sr'] },
    selectors: {
      type: 'array',
      maxItems: 5,
      items: { type: 'string', pattern: '^[A-Za-z0-9._-]{1,63}$' },
    },
    urls: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 2048 } },
    checks: {
      type: 'array',
      maxItems: 100,
      items: { type: 'string', pattern: '^[a-z0-9-]+\\.(?:[a-z0-9-]+)?$' },
    },
  },
} as const;

interface ScanBody {
  target: string;
  profile?: ScanProfile;
  lang?: Locale;
  selectors?: string[];
  urls?: string[];
  checks?: string[];
}

const SNAPSHOT_BODY = {
  type: 'object',
  additionalProperties: false,
  required: ['target'],
  properties: {
    target: { type: 'string', minLength: 1, maxLength: 2048 },
    label: { type: 'string', maxLength: 200 },
    selectors: SCAN_BODY.properties.selectors,
    urls: { type: 'array', maxItems: 25, items: { type: 'string', maxLength: 2048 } },
  },
} as const;

const COMPARE_BODY = {
  type: 'object',
  additionalProperties: false,
  required: ['before', 'after'],
  properties: {
    before: { type: 'object' },
    after: { type: 'object' },
    intended: {
      type: 'array',
      maxItems: INTENDED_CHANGES.length,
      items: { type: 'string', enum: [...INTENDED_CHANGES] },
    },
    lang: { type: 'string', enum: ['en', 'sr'] },
  },
} as const;

/** Keeps a public server from being used to hammer one site or from one client hogging it. */
class ScanAdmission {
  private readonly perClient: WindowCounter;
  private readonly perTarget: WindowCounter;
  readonly slots: Semaphore;

  constructor(config: ServerConfig, now: () => number) {
    this.perClient = new WindowCounter(config.limits.scansPerHourPerClient, 3_600_000, now);
    this.perTarget = new WindowCounter(config.limits.scansPerTargetPer10Min, 600_000, now);
    this.slots = new Semaphore(config.limits.maxConcurrentScans, config.limits.maxQueuedScans);
  }

  /**
   * Returns an error to send, or null when the scan may start. Both limits are checked before
   * either is counted, so a refused request uses up nothing: otherwise a client over its own
   * limit could still exhaust any domain's limit for everyone.
   */
  check(
    client: string,
    domain: string,
  ): { status: number; code: string; message: string; retryAfter: number } | null {
    const own = this.perClient.wait(client);
    if (own > 0)
      return {
        status: 429,
        code: 'rate_limited',
        message: 'Too many scans from your address; try again later.',
        retryAfter: own,
      };
    const target = this.perTarget.wait(domain);
    if (target > 0)
      return {
        status: 429,
        code: 'target_rate_limited',
        message: `${domain} was checked several times in the last minutes; try again later.`,
        retryAfter: target,
      };
    this.perClient.take(client);
    this.perTarget.take(domain);
    return null;
  }

  /** For a scan that was admitted but never ran (no free slot, client gone). */
  refund(client: string, domain: string): void {
    this.perClient.refund(client);
    this.perTarget.refund(domain);
  }
}

/** Aborts when the client goes away before the response is finished. */
function disconnectSignal(reply: FastifyReply): AbortSignal {
  const controller = new AbortController();
  const socket = reply.raw.socket;
  const detach = () => {
    reply.raw.off('close', onClose);
    socket?.off('close', onClose);
  };
  const onClose = () => {
    if (!reply.raw.writableFinished) controller.abort();
    detach();
  };
  reply.raw.on('close', onClose);
  // A pipelined request queued behind another never sees its response close; the socket does.
  // On a keep-alive connection the socket outlives the response, so the listener must go
  // when the response is done.
  socket?.on('close', onClose);
  reply.raw.once('finish', detach);
  return controller.signal;
}

export function registerScanRoutes(app: FastifyInstance, deps: ScanRouteDeps): void {
  const { config, adapter, reports } = deps;
  const now = deps.now ?? Date.now;
  const admission = new ScanAdmission(config, now);
  const compareLimit = new WindowCounter(config.limits.comparesPerHourPerClient, 3_600_000, now);
  const guard =
    config.scanAccess === 'token' ? { preHandler: requireAdmin(config.adminToken) } : {};

  app.get('/api/checks', async (request) => {
    const lang = (request.query as { lang?: string }).lang === 'sr' ? 'sr' : 'en';
    const messages = builtinRegistry.messages(lang);
    return {
      checks: builtinRegistry.checks.map((check) => ({
        id: check.id,
        category: check.category,
        profiles: check.profiles,
        title: messages.checks[check.id]?.title ?? check.id,
      })),
    };
  });

  app.post(
    '/api/scans',
    { ...guard, schema: { body: SCAN_BODY } },
    async (request: FastifyRequest<{ Body: ScanBody }>, reply) => {
      const body = request.body;
      const profile = body.profile ?? 'site';
      let target: ScanTarget;
      try {
        target = parseTarget(body.target, profile);
      } catch (error) {
        if (error instanceof TargetError) return sendError(reply, 400, error.code, error.message);
        throw error;
      }
      const unknown = unknownSelections(builtinRegistry.checks, body.checks ?? []);
      if (unknown.length > 0)
        return sendError(reply, 400, 'unknown_checks', `Unknown checks: ${unknown.join(', ')}`);
      const client = clientKey(request.ip);
      const refused = admission.check(client, target.domain);
      if (refused !== null)
        return sendError(reply, refused.status, refused.code, refused.message, refused.retryAfter);

      const signal = disconnectSignal(reply);
      let release: () => void;
      try {
        release = await admission.slots.acquire(signal);
      } catch (error) {
        admission.refund(client, target.domain);
        if (error instanceof QueueFullError)
          return sendError(reply, 503, 'busy', error.message, 15);
        return sendError(reply, 499, 'cancelled', 'The request was cancelled.');
      }
      // Free the slot even if the stream never starts (client gone, serialisation error).
      reply.raw.on('close', release);

      const expectations =
        (await deps.integration?.expectationsFor?.(target.domain).catch(() => null)) ?? undefined;
      const options: ScanOptions = {
        profile,
        locale: body.lang ?? 'en',
        dkimSelectors: body.selectors ?? [],
        extraUrls: (body.urls ?? []).filter((u) => sameSite(u, target.domain)),
        signal,
      };
      if (expectations !== undefined) options.expectations = expectations;
      if (body.checks !== undefined) options.checks = body.checks;

      // One JSON object per line, flushed as each check finishes. The last line carries the
      // full report and, when retention is on, the ID under which it can be reopened.
      async function* lines(): AsyncGenerator<string> {
        try {
          for await (const event of scan(target, adapter, options, builtinRegistry)) {
            yield `${JSON.stringify(withReportId(event))}\n`;
          }
        } finally {
          release();
        }
      }
      function withReportId(event: ScanEvent): ScanEvent & { storedAs?: string | null } {
        if (event.type !== 'finished') return event;
        return { ...event, storedAs: reports.save(event.report) };
      }

      reply.header('Content-Type', 'application/x-ndjson; charset=utf-8');
      return reply.send(Readable.from(lines()));
    },
  );

  app.get('/api/reports/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { lang, format } = request.query as { lang?: string; format?: string };
    const stored = reports.get(id);
    if (stored === null)
      return sendError(reply, 404, 'not_found', 'No report with this ID, or it has expired.');
    const report =
      lang === 'en' || lang === 'sr'
        ? localizeReport(stored.report, lang, builtinRegistry)
        : stored.report;
    reply.header('Expires', new Date(stored.expiresAt).toUTCString());
    if (format === 'markdown')
      return reply.type('text/markdown; charset=utf-8').send(formatReportMarkdown(report));
    if (format === 'html') {
      reply.header(
        'Content-Disposition',
        `attachment; filename="site-doctor-${report.target.domain}.html"`,
      );
      return reply.type('text/html; charset=utf-8').send(formatReportHtml(report));
    }
    return report;
  });

  app.post(
    '/api/snapshots',
    { ...guard, schema: { body: SNAPSHOT_BODY } },
    async (request, reply) => {
      const body = request.body as {
        target: string;
        label?: string;
        selectors?: string[];
        urls?: string[];
      };
      let domain: string;
      try {
        domain = parseTarget(body.target, 'site').domain;
      } catch (error) {
        if (error instanceof TargetError) return sendError(reply, 400, error.code, error.message);
        throw error;
      }
      const client = clientKey(request.ip);
      const refused = admission.check(client, domain);
      if (refused !== null)
        return sendError(reply, refused.status, refused.code, refused.message, refused.retryAfter);
      const signal = disconnectSignal(reply);
      let release: () => void;
      try {
        release = await admission.slots.acquire(signal);
      } catch (error) {
        admission.refund(client, domain);
        if (error instanceof QueueFullError)
          return sendError(reply, 503, 'busy', error.message, 15);
        return sendError(reply, 499, 'cancelled', 'The request was cancelled.');
      }
      try {
        return await takeSnapshot(body.target, adapter, {
          urls: body.urls ?? [],
          dkimSelectors: body.selectors ?? [],
          ...(body.label === undefined ? {} : { label: body.label }),
          signal,
        });
      } catch (error) {
        if (error instanceof SnapshotTimeoutError)
          return sendError(reply, 504, 'timeout', error.message);
        if (signal.aborted) return sendError(reply, 499, 'cancelled', 'The request was cancelled.');
        throw error;
      } finally {
        release();
      }
    },
  );

  app.post(
    '/api/compare',
    { schema: { body: COMPARE_BODY }, bodyLimit: 8 * 1024 * 1024 },
    async (request, reply) => {
      const wait = compareLimit.take(clientKey(request.ip));
      if (wait > 0)
        return sendError(
          reply,
          429,
          'rate_limited',
          'Too many comparisons; try again later.',
          wait,
        );
      const body = request.body as {
        before: unknown;
        after: unknown;
        intended?: IntendedChange[];
        lang?: Locale;
      };
      if (!isSnapshot(body.before) || !isSnapshot(body.after))
        return sendError(
          reply,
          400,
          'invalid_snapshot',
          'Both files must be Site Doctor snapshots.',
        );
      try {
        return compareSnapshots(body.before, body.after, {
          intended: body.intended ?? [],
          locale: body.lang ?? 'en',
        });
      } catch (error) {
        if (error instanceof SnapshotMismatchError)
          return sendError(reply, 400, 'different_domains', error.message);
        throw error;
      }
    },
  );
}

function sameSite(url: string, domain: string): boolean {
  try {
    return registrableDomain(new URL(url).hostname) === domain;
  } catch {
    return url.startsWith('/') && !url.startsWith('//');
  }
}
