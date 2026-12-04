import { createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import type { LookupFunction } from 'node:net';
import { checkAddress, type AddressExceptions } from '@site-doctor/core';

/**
 * Webhook delivery. Destinations are configured by the admin, but they are still URLs that
 * make this server send requests, so they get the same treatment as scan targets: HTTPS on
 * port 443 only, every resolved address must be public (or in an explicitly allowed range),
 * and the connection is pinned to the address that was checked. Redirects are not followed.
 */

export class WebhookUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookUrlError';
  }
}

export function validateWebhookUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new WebhookUrlError('The webhook URL is not a valid URL.');
  }
  if (url.protocol !== 'https:')
    throw new WebhookUrlError('Webhooks are delivered over HTTPS only.');
  if (url.port !== '' && url.port !== '443')
    throw new WebhookUrlError('Webhooks are delivered to port 443 only.');
  if (url.username !== '' || url.password !== '')
    throw new WebhookUrlError(
      'Put credentials in the receiver, not in the URL; requests are signed instead.',
    );
  if (url.hash !== '') url.hash = '';
  return url.toString();
}

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('The webhook host could not be resolved in time.')),
      ms,
    );
  });
  return Promise.race([work, expired]).finally(() => clearTimeout(timer));
}

export interface WebhookRequest {
  url: string;
  secret: string;
  event: string;
  body: string;
}

export type WebhookSender = (request: WebhookRequest) => Promise<void>;

/** `sha256=<hex>` over `<timestamp>.<body>`; receivers should reject stale timestamps. */
export function signature(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

export function createWebhookSender(options: {
  exceptions?: AddressExceptions;
  userAgent: string;
  timeoutMs?: number;
}): WebhookSender {
  const timeoutMs = options.timeoutMs ?? 10_000;
  return async ({ url, secret, event, body }) => {
    const target = new URL(validateWebhookUrl(url));
    // One deadline for the whole delivery: lookup, connect, request and response. The socket
    // timeout alone is an idle timeout, which a receiver that trickles bytes never triggers.
    const deadline = Date.now() + timeoutMs;
    const resolved = await withDeadline(
      lookup(target.hostname, { all: true, verbatim: true }),
      timeoutMs,
    );
    if (resolved.length === 0) throw new Error('The webhook host has no address.');
    for (const entry of resolved) {
      const verdict = checkAddress(entry.address, options.exceptions);
      if (!verdict.allowed)
        throw new Error(`The webhook host resolves to a disallowed address (${verdict.reason}).`);
    }
    const pinned = resolved[0] as { address: string; family: number };
    // Node calls this instead of the system resolver, so the connection goes exactly where we checked.
    const pinnedLookup: LookupFunction = (_host, opts, callback) => {
      if (opts.all === true) callback(null, [{ address: pinned.address, family: pinned.family }]);
      else callback(null, pinned.address, pinned.family);
    };
    const timestamp = Math.floor(Date.now() / 1000).toString();
    await new Promise<void>((resolve, reject) => {
      const req = request(
        target,
        {
          method: 'POST',
          lookup: pinnedLookup,
          agent: false,
          timeout: timeoutMs,
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': options.userAgent,
            'X-Site-Doctor-Event': event,
            'X-Site-Doctor-Timestamp': timestamp,
            'X-Site-Doctor-Signature': signature(secret, timestamp, body),
          },
        },
        (res) => {
          // Only the status matters; read at most a little of the body and drop it.
          let seen = 0;
          res.on('data', (chunk: Buffer) => {
            seen += chunk.length;
            if (seen > 16 * 1024) res.destroy();
          });
          res.on('close', () => {
            const status = res.statusCode ?? 0;
            if (status >= 200 && status < 300) resolve();
            else reject(new Error(`The webhook receiver answered HTTP ${status}.`));
          });
        },
      );
      req.on('timeout', () =>
        req.destroy(new Error('The webhook receiver did not answer in time.')),
      );
      const overall = setTimeout(
        () => req.destroy(new Error('The webhook delivery took too long.')),
        Math.max(0, deadline - Date.now()),
      );
      req.on('close', () => clearTimeout(overall));
      req.on('error', reject);
      req.end(body);
    });
  };
}
