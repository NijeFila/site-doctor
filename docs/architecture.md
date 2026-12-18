# Architecture

## Packages

| Package               | Runs in           | Purpose                                                                                                                                                                         |
| --------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@site-doctor/core`   | Node and browsers | Checks, scan runner, report/snapshot/comparison formats, parsers, email header and DMARC analysis, text/Markdown/HTML renderers. No network access of its own and no Node APIs. |
| `@site-doctor/node`   | Node              | The production `NetworkAdapter`: its own DNS client, pinned HTTP and TLS connections, the address policy, limits, rate limiting and a circuit breaker.                          |
| `@site-doctor/cli`    | Node              | The `site-doctor` command.                                                                                                                                                      |
| `@site-doctor/server` | Node              | Fastify HTTP API, report retention and monitoring in SQLite (`node:sqlite`), serving the web UI.                                                                                |
| `@site-doctor/web`    | Browsers          | Preact interface. Builds to static files the server serves. Not published on its own.                                                                                           |

The split exists so the engine can be tested without a network and reused elsewhere: a check
never opens a socket. It asks a `NetworkAdapter` for an HTTP response, a DNS answer or a TLS
handshake, and the adapter decides whether that request is allowed at all.

```
 CLI ──┐                         ┌──> DNS resolvers (UDP/TCP 53)
       ├─> core: scan runner ──> node adapter ──> websites (TCP 80/443, pinned address)
 API ──┘        │                └──> PageSpeed Insights / CrUX (optional, fixed URLs)
                └─> report (JSON) ──> text / Markdown / HTML / web UI
```

The email tools and snapshot comparison are pure functions in core. The web UI imports them
directly, so header text and DMARC files are processed in the browser and never reach the
server.

## A scan

1. `parseTarget` turns input into a public domain name and a start URL (or rejects it with a
   coded reason: IP literal, private namespace, unusual port, credentials).
2. The runner selects checks for the profile (`site` or `email`) and any `--only` filter, then
   runs them with bounded concurrency. Each check has its own time limit; the scan has a total
   one. A check that runs out of time starts no new work, but work it shares with other
   checks finishes. Cancelling the scan (Ctrl+C, closing the browser tab) stops it and still
   produces a partial report.
3. Checks share a `ScanContext`. Facts are computed once and memoised: if ten checks need the
   home page, it is fetched once. The context also enforces the request and DNS-query budget.
4. Each check returns an outcome code, a status, a severity, parameters and evidence. The
   runner renders texts from the message catalogue for the chosen language. Because the
   outcome and parameters are stored, `localizeReport` can render a saved report in the other
   language without scanning again.
5. Results stream out as they finish (the CLI shows progress, the API sends NDJSON), followed
   by the complete report.

### Status and severity

Status says what was found (`pass`, `warn`, `fail`) or why there is no verdict
(`not_applicable`, `unsupported`, `inconclusive`, `unavailable`). Severity says how much a
problem matters (`critical` to `low`). The two are separate on purpose: a missing
Content-Security-Policy is a `warn` with `low` severity on a static brochure site, and an
expired certificate is a `fail` with `critical` severity.

A failure to observe is never a problem with the target. `isTargetFailure` separates errors
that describe the site (NXDOMAIN, connection refused, TLS error) from those that describe us
(resolver timeout, budget exhausted, cancelled). The second kind becomes `unavailable`.

Each problem is reported once. When the site does not answer at all, the certificate and
header checks do not each repeat that; they point at the check that owns the failure.

## Snapshots and comparison

`takeSnapshot` records a fixed set of DNS names and types, up to 26 pages (status, redirect
chain, title, description, canonical, robots directives, hreflang, first heading, a hash of
the body), the certificate and robots.txt. `compareSnapshots` classifies each difference:

- **regression**: something that worked is broken (page now 500, `noindex` added, MX gone);
- **dangerous**: a change that often breaks things unless intended (new MX, changed SPF,
  removed TXT verification records, nameserver move, DS record left behind);
- **expected**: a change in a group the user declared as intended;
- **informational** and **improvement**;
- **missing information**: one side could not be observed, so nothing is concluded.

It also builds a DNS checklist (records to recreate, with their state after the move), a
migration checklist and a rollback table with the old values and TTLs.

## Server

The server is a thin layer over core. It adds:

- input validation by JSON schema (unknown fields are rejected, not ignored);
- admission control: scans per client per hour, scans per target domain per 10 minutes across
  all clients, a global concurrency limit with a small queue;
- report retention under a random 128-bit ID (no listing endpoint);
- monitoring: see [monitoring.md](monitoring.md);
- security headers and a strict Content Security Policy for the UI.

State is one SQLite file. Schema changes are numbered migrations recorded in
`PRAGMA user_version`.

## Internationalisation

Every user-facing text lives in a typed catalogue. The Serbian catalogues are typed as
`TranslationOf<typeof en>`, so a missing translation, outcome or label is a compile error. A
test checks that Serbian texts use Latin script only. Dates use the genitive month form
("13. avgusta 2027.").
