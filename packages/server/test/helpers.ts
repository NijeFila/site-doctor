import { loadConfig, type ServerConfig } from '../src/config.js';
import { buildApp, type App } from '../src/app.js';
import { openDatabase } from '../src/db.js';
import type { WebhookRequest } from '../src/monitoring/webhooks.js';
import { cert, fakeNet, rr, type FakeSite } from '../../core/test/helpers/fake-net.js';

export const TOKEN = 'test-token-0123456789abcdef0123456789abcdef';

export function healthySite(): FakeSite {
  return {
    dns: {
      'example.com': {
        A: [rr.a('93.184.215.14')],
        NS: [rr.ns('ns1.dns.example'), rr.ns('ns2.dns.example')],
      },
      // Canary: public resolvers know the com delegation.
      com: { NS: [rr.ns('a.gtld-servers.net')] },
    },
    http: {
      'http://example.com/': { status: 301, headers: { location: 'https://example.com/' } },
      'https://example.com/': {
        status: 200,
        headers: { 'content-type': 'text/html' },
        body: '<html lang="en"><title>Example</title><h1>Hi</h1></html>',
        ttfbMs: 120,
      },
    },
    tls: { 'example.com': { chain: [cert({ notAfter: '2027-02-01T00:00:00Z' })] } },
  };
}

export interface TestServer extends App {
  site: FakeSite;
  clock: { now: number };
  webhooks: WebhookRequest[];
  failWebhooks: { value: boolean };
}

export async function testServer(
  env: Record<string, string> = {},
  site: FakeSite = healthySite(),
): Promise<TestServer> {
  const config: ServerConfig = loadConfig({
    SITE_DOCTOR_ADMIN_TOKEN: TOKEN,
    SITE_DOCTOR_RETRY_DELAY_MS: '0',
    ...env,
  });
  const clock = { now: Date.parse('2026-12-04T12:00:00Z') };
  const webhooks: WebhookRequest[] = [];
  const failWebhooks = { value: false };
  const app = await buildApp({
    config,
    db: openDatabase(':memory:'),
    adapter: fakeNet(site),
    now: () => clock.now,
    logger: false,
    sleep: async () => undefined,
    jitter: () => 0,
    sendWebhook: async (request) => {
      if (failWebhooks.value) throw new Error('receiver down');
      webhooks.push(request);
    },
  });
  return { ...app, site, clock, webhooks, failWebhooks };
}

export const auth = { authorization: `Bearer ${TOKEN}` };

export function ndjson(body: string): { type: string; [key: string]: unknown }[] {
  return body
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { type: string });
}
