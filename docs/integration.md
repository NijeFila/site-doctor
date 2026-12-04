# Integration

Site Doctor can be used in three ways by another product: as a library, as an HTTP service,
or as a server embedded in your own Node process with hooks for a hosting provider. In all
three, Site Doctor only reads public information. It never needs hosting credentials, and it
never changes DNS, accounts, files or mailboxes.

## As a library

```ts
import { builtinRegistry, runScan, formatReportMarkdown } from '@site-doctor/core';
import { createNodeAdapter } from '@site-doctor/node';

const net = createNodeAdapter({ vantage: 'my-app' });
const report = await runScan(
  'example.com',
  net,
  { profile: 'site', locale: 'en' },
  builtinRegistry,
);
console.log(formatReportMarkdown(report));
net.close();
```

`scan()` is the streaming variant: an async generator of `started`, `result` and `finished`
events. Snapshots work the same way with `takeSnapshot` and `compareSnapshots`. The email
tools are in `@site-doctor/core/mail` and need no adapter:

```ts
import { analyzeHeaders, analyzeDmarcReports, describeFinding } from '@site-doctor/core/mail';
```

`@site-doctor/core` has no Node dependencies and runs in browsers and workers. Anything that
makes network requests goes through the `NetworkAdapter` interface, so you can supply your
own (for example to route requests through an existing egress proxy). If you do, you take over
the job of `@site-doctor/node`: it is the adapter that enforces the address policy, pinning
and limits. Reuse `checkUrl` and `checkAddress` from core rather than writing your own.

Custom checks are described in [writing-checks.md](writing-checks.md). Register them with
`createRegistry([...builtinModules, myModule])`.

## As an HTTP service

Run the server ([deployment.md](deployment.md)) and use the API ([api.md](api.md)). The
useful calls for another application are:

- `POST /api/scans` with `checks` to run only what you need, reading the NDJSON stream or
  only its last line;
- `GET /api/reports/:id?format=html` to hand a customer a self-contained report;
- `POST /api/snapshots` and `POST /api/compare` around a migration;
- monitoring endpoints with the admin token, plus webhooks for incidents.

Scan results are stable to consume by `id`, `status`, `severity`, `outcome` and `params`
([report-format.md](report-format.md)). Do not parse the texts.

If several customers share one Site Doctor server, keep in mind that stored reports are
reachable by anyone who has the link, and that the per-target limit applies to everyone
together.

## Embedded, with hosting-provider hooks

`buildApp` from `@site-doctor/server` accepts an optional `HostingIntegration`:

```ts
import { buildApp, loadConfig, openDatabase, type HostingIntegration } from '@site-doctor/server';
import { createNodeAdapter } from '@site-doctor/node';

const integration: HostingIntegration = {
  // What a domain hosted with you should look like. Used as scan expectations, so a report
  // can say "this domain points somewhere other than your hosting".
  async expectationsFor(domain) {
    const account = await lookUpHostedDomain(domain); // your own read-only lookup
    if (account === null) return null;
    return {
      addresses: account.serverAddresses, // e.g. ['203.0.113.10']
      nameservers: account.nameservers, // e.g. ['ns1.example-hosting.net']
      mailExchangers: account.mailHosts, // e.g. ['mail.example-hosting.net']
    };
  },
  // Monitoring events, after webhooks are queued. Must not throw.
  async onMonitorEvent(event) {
    await notifySupportQueue(event);
  },
};

const config = loadConfig();
const { app, runner } = await buildApp({
  config,
  db: openDatabase(config.dataDir),
  adapter: createNodeAdapter({ vantage: 'hosting-eu' }),
  integration,
});
await app.listen({ host: config.host, port: config.port });
runner?.start();
```

Rules for the hooks:

- `expectationsFor` is awaited before each scan starts. Answer quickly from your own data,
  return `null` for domains you do not host, and never throw. Do not return anything secret:
  the values appear in reports as the expected state.
- `onMonitorEvent` receives `incident.opened`, `incident.resolved` and
  `certificate.expiring` with the monitor's ID, name and URL. Errors are logged and ignored.
- Neither hook receives or should need credentials of the customer's hosting account.

The `hosting.addresses`, `hosting.nameservers` and `hosting.mail` checks compare the live DNS
with these expectations and explain differences in customer language, for example after a
customer moved their nameservers away but kept the website with you.

## Suggested flows for a hosting control panel

These are patterns; none of them requires Site Doctor to act on anything.

1. **"Check my site" button**: call `POST /api/scans` for the customer's domain, show the
   streamed results, and offer the report link. With expectations configured, DNS that points
   elsewhere is explained as such.
2. **Before and after a migration**: take a snapshot when a move is scheduled, another when
   the customer confirms the switch, and show the comparison with `intended: ["addresses"]`
   (or `["addresses", "mail"]`). The DNS checklist lists records the customer has to recreate
   at a new DNS provider, and the rollback table keeps the old values.
3. **Uptime for a hosted site**: create a monitor with the admin token and a webhook to your
   notification system; record deployments with `POST /api/monitors/:id/events`.

Site Doctor does not create DNS records, move files, mailboxes or databases, send test emails
or store hosting passwords. Those actions stay in the hosting system, with its own
authorisation.
