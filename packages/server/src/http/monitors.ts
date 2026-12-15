import type { FastifyInstance, FastifyReply } from 'fastify';
import { parseTarget, TargetError } from '@site-doctor/core';
import type { ServerConfig } from '../config.js';
import { summarize } from '../monitoring/state.js';
import type {
  Incident,
  Monitor,
  MonitorInput,
  MonitorStore,
  ProbeRecord,
} from '../monitoring/store.js';
import { validateWebhookUrl, WebhookUrlError } from '../monitoring/webhooks.js';
import { requireAdmin, sendError } from './security.js';

const DAY = 86_400_000;
const MAX_RANGE = 400 * DAY;
/** Probes in one export response. */
const MAX_EXPORT = 50_000;

const monitorProperties = {
  name: { type: 'string', minLength: 1, maxLength: 120 },
  url: { type: 'string', minLength: 1, maxLength: 2048 },
  intervalSeconds: { type: 'integer', minimum: 30, maximum: 86_400 },
  enabled: { type: 'boolean' },
  failThreshold: { type: 'integer', minimum: 1, maximum: 10 },
  recoverThreshold: { type: 'integer', minimum: 1, maximum: 10 },
  webhookUrl: { type: ['string', 'null'], maxLength: 2048 },
  // No schema `default` here: Fastify would fill it into every PATCH and wipe the stored list.
  // A monitor created without the field gets [] in the store.
  acceptedStatuses: {
    type: 'array',
    items: { type: 'integer', minimum: 400, maximum: 499 },
    uniqueItems: true,
    maxItems: 10,
  },
} as const;

const idParams = {
  type: 'object',
  properties: { id: { type: 'string', pattern: '^[A-Za-z0-9_-]{22}$' } },
  required: ['id'],
} as const;

/**
 * An ISO 8601 time or epoch milliseconds. A time without an offset is read as UTC, not as
 * the server's local time, so a maintenance window means the same on every server.
 */
export function parseTime(value: string): number {
  if (/^\d+$/.test(value)) return Number(value);
  const local = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value);
  return Date.parse(local ? `${value}Z` : value);
}

/** Accepts ISO times or epoch milliseconds; defaults to the last `days` days. */
function range(
  query: { from?: string; to?: string },
  now: number,
  days: number,
): { from: number; to: number } | null {
  const parse = (value: string | undefined, fallback: number) => {
    if (value === undefined) return fallback;
    const ms = parseTime(value);
    return Number.isFinite(ms) ? ms : NaN;
  };
  // Without an explicit end, include probes recorded in this very millisecond.
  const to = parse(query.to, now + 1);
  const from = parse(query.from, to - days * DAY);
  if (Number.isNaN(from) || Number.isNaN(to) || from >= to || to - from > MAX_RANGE) return null;
  return { from, to };
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  // Leading =, +, - or @ makes spreadsheets evaluate the cell; prefix a quote to keep it text.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function probesCsv(probes: ProbeRecord[]): string {
  const header = 'at,outcome,maintenance,attempts,status,error,ttfb_ms,total_ms';
  const rows = probes.map((p) =>
    [p.at, p.outcome, p.maintenance, p.attempts, p.status, p.error, p.ttfbMs, p.totalMs]
      .map(csvCell)
      .join(','),
  );
  return `${[header, ...rows].join('\n')}\n`;
}

export function registerMonitorRoutes(
  app: FastifyInstance,
  deps: {
    config: ServerConfig;
    store: MonitorStore;
    now?: () => number;
    /** Announces an incident closed by an edit (the runner sends the webhook). */
    onIncidentClosed?: (monitor: Monitor, incident: Incident) => Promise<void>;
    /** Ends the monitor's open incident and delivers what is still queued, before deletion. */
    onMonitorDeleted?: (monitor: Monitor) => Promise<void>;
  },
): void {
  const { config, store } = deps;
  const now = deps.now ?? Date.now;
  const admin = { preHandler: requireAdmin(config.adminToken) };

  function validate(
    input: Partial<MonitorInput>,
    reply: FastifyReply,
  ): Partial<MonitorInput> | null {
    const out = { ...input };
    if (input.url !== undefined) {
      try {
        const target = parseTarget(input.url, 'site');
        out.url = target.url.toString();
      } catch (error) {
        sendError(
          reply,
          400,
          'invalid_url',
          error instanceof TargetError ? error.message : 'Invalid URL.',
        );
        return null;
      }
    }
    if (
      input.intervalSeconds !== undefined &&
      input.intervalSeconds < config.monitoring.minIntervalSeconds
    ) {
      sendError(
        reply,
        400,
        'interval_too_short',
        `The shortest interval on this server is ${config.monitoring.minIntervalSeconds} seconds.`,
      );
      return null;
    }
    if (input.webhookUrl !== undefined && input.webhookUrl !== null && input.webhookUrl !== '') {
      try {
        out.webhookUrl = validateWebhookUrl(input.webhookUrl);
      } catch (error) {
        sendError(
          reply,
          400,
          'invalid_webhook',
          error instanceof WebhookUrlError ? error.message : 'Invalid webhook URL.',
        );
        return null;
      }
    } else if (input.webhookUrl === '') out.webhookUrl = null;
    return out;
  }

  app.get('/api/monitors', admin, async () => ({ monitors: store.list() }));

  app.post(
    '/api/monitors',
    {
      ...admin,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'url', 'intervalSeconds'],
          properties: monitorProperties,
        },
      },
    },
    async (request, reply) => {
      if (store.count() >= config.monitoring.maxMonitors)
        return sendError(
          reply,
          409,
          'limit_reached',
          `This server allows ${config.monitoring.maxMonitors} monitors.`,
        );
      const input = validate(request.body as MonitorInput, reply);
      if (input === null) return reply;
      const created = store.create(input as MonitorInput);
      return reply.code(201).send(created);
    },
  );

  app.get(
    '/api/monitors/:id',
    { ...admin, schema: { params: idParams } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const monitor = store.get(id);
      if (monitor === null) return sendError(reply, 404, 'not_found', 'No such monitor.');
      const t = now();
      const created = Date.parse(monitor.createdAt);
      // Like range(): the window ends after this millisecond, so a probe just recorded counts.
      const end = t + 1;
      const window = (days: number) =>
        summarize(
          store.windowRollups(id, end - days * DAY, end),
          end - days * DAY,
          end,
          monitor.intervalSeconds,
          created,
        );
      const open =
        store.incidents(id, t - MAX_RANGE, t + 1).find((i) => i.resolvedAt === null) ?? null;
      return {
        monitor,
        openIncident: open,
        summary: { day: window(1), week: window(7), month: window(30) },
      };
    },
  );

  app.patch(
    '/api/monitors/:id',
    {
      ...admin,
      schema: {
        params: idParams,
        body: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: monitorProperties,
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const input = validate(request.body as Partial<MonitorInput>, reply);
      if (input === null) return reply;
      const updated = store.update(id, input);
      if (updated === null) return sendError(reply, 404, 'not_found', 'No such monitor.');
      // The old site's incident ends with the change; receivers must hear about it, or they
      // would keep it open forever.
      if (updated.closedIncident !== null)
        await deps.onIncidentClosed?.(updated.previous, updated.closedIncident);
      return { monitor: updated.monitor, webhookSecret: updated.webhookSecret };
    },
  );

  app.delete(
    '/api/monitors/:id',
    { ...admin, schema: { params: idParams } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const monitor = store.get(id);
      if (monitor === null) return sendError(reply, 404, 'not_found', 'No such monitor.');
      // Deleting removes queued webhooks with the monitor, so the receiver is told now that
      // an open incident is over; otherwise it would stay open there forever.
      await deps.onMonitorDeleted?.(monitor);
      store.delete(id);
      return reply.code(204).send();
    },
  );

  app.get(
    '/api/monitors/:id/history',
    { ...admin, schema: { params: idParams } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const monitor = store.get(id);
      if (monitor === null) return sendError(reply, 404, 'not_found', 'No such monitor.');
      const span = range(request.query as { from?: string; to?: string }, now(), 7);
      if (span === null)
        return sendError(
          reply,
          400,
          'invalid_range',
          'from must be before to, and the range at most 400 days.',
        );
      const rollups = store.rollups(id, span.from, span.to);
      return {
        summary: summarize(
          store.windowRollups(id, span.from, span.to),
          span.from,
          span.to,
          monitor.intervalSeconds,
          Date.parse(monitor.createdAt),
        ),
        rollups,
        incidents: store.incidents(id, span.from, span.to),
        maintenance: store.maintenance(id, span.from, span.to),
        events: store.events(id, span.from, span.to),
      };
    },
  );

  app.get(
    '/api/monitors/:id/export',
    { ...admin, schema: { params: idParams } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      if (store.get(id) === null) return sendError(reply, 404, 'not_found', 'No such monitor.');
      const query = request.query as { from?: string; to?: string; format?: string };
      const span = range(query, now(), 7);
      if (span === null)
        return sendError(
          reply,
          400,
          'invalid_range',
          'from must be before to, and the range at most 400 days.',
        );
      const found = store.probes(id, span.from, span.to, MAX_EXPORT + 1);
      const truncated = found.length > MAX_EXPORT;
      const probes = truncated ? found.slice(0, MAX_EXPORT) : found;
      // The oldest probes come first; when there are more, say so instead of silently
      // dropping the newest. A narrower from/to gets the rest.
      if (truncated) reply.header('Site-Doctor-Truncated', 'true');
      if (query.format === 'csv') {
        reply.header('Content-Disposition', `attachment; filename="monitor-${id}.csv"`);
        return reply.type('text/csv; charset=utf-8').send(probesCsv(probes));
      }
      return { probes, truncated };
    },
  );

  app.post(
    '/api/monitors/:id/maintenance',
    {
      ...admin,
      schema: {
        params: idParams,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['startsAt', 'endsAt'],
          properties: {
            startsAt: { type: 'string', maxLength: 40 },
            endsAt: { type: 'string', maxLength: 40 },
            note: { type: 'string', maxLength: 500 },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { startsAt: string; endsAt: string; note?: string };
      if (store.get(id) === null) return sendError(reply, 404, 'not_found', 'No such monitor.');
      const starts = parseTime(body.startsAt);
      const ends = parseTime(body.endsAt);
      if (
        !Number.isFinite(starts) ||
        !Number.isFinite(ends) ||
        ends <= starts ||
        ends - starts > 31 * DAY
      ) {
        return sendError(
          reply,
          400,
          'invalid_window',
          'The window needs a valid start before its end, at most 31 days long.',
        );
      }
      return reply.code(201).send(store.addMaintenance(id, starts, ends, body.note ?? null));
    },
  );

  app.delete('/api/monitors/:id/maintenance/:windowId', admin, async (request, reply) => {
    const { id, windowId } = request.params as { id: string; windowId: string };
    return store.deleteMaintenance(id, windowId)
      ? reply.code(204).send()
      : sendError(reply, 404, 'not_found', 'No such maintenance window.');
  });

  app.post(
    '/api/monitors/:id/events',
    {
      ...admin,
      schema: {
        params: idParams,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['kind'],
          properties: {
            kind: { type: 'string', enum: ['deployment', 'dns-change', 'note'] },
            note: { type: 'string', maxLength: 500 },
            at: { type: 'string', maxLength: 40 },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as {
        kind: 'deployment' | 'dns-change' | 'note';
        note?: string;
        at?: string;
      };
      if (store.get(id) === null) return sendError(reply, 404, 'not_found', 'No such monitor.');
      const at = body.at === undefined ? now() : parseTime(body.at);
      if (!Number.isFinite(at))
        return sendError(reply, 400, 'invalid_time', 'at must be an ISO time.');
      return reply.code(201).send(store.addEvent(id, at, body.kind, body.note ?? null));
    },
  );
}
