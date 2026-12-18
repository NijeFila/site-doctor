# Changelog

All notable changes are listed here. The project follows [Semantic Versioning](https://semver.org/);
report, snapshot and comparison formats have their own schema versions
([docs/report-format.md](docs/report-format.md)).

## Unreleased

- The packages are on npm: `@site-doctor/core`, `@site-doctor/node`, `@site-doctor/cli` and
  `@site-doctor/server`. A release tag publishes them from GitHub Actions with npm provenance
  (`.github/workflows/npm-publish.yml`); no npm token is stored.

## 1.3.0 – 2026-12-18

Fixes for pages, robots.txt files and email headers built to slow Site Doctor down, found by
feeding the parsers hostile input, and a firmer time limit for each check.

Security

- A robots.txt rule with many wildcards could keep a scan busy for hours, and a public server
  with it. Rules are now matched in linear time.
- A page nested very deeply turned every check that reads it into an internal error, and
  deeply nested headings or tags took quadratic time. Pages of any depth are now read in
  linear time.
- An hreflang address or a `Link` header made for the purpose took quadratic time to read.
- A crafted `Received` date or display name could freeze the browser tab or the CLI for
  minutes during header analysis.

Website checks

- Structured data nested very deeply is read instead of being reported as invalid JSON.

Email tools

- A DMARC report nested too deeply is listed as rejected XML instead of unreadable.

Library

- A check that runs out of time starts no new work: its requests come back `aborted` without
  being sent, and `ctx.memo` rejects keys that have no value yet. Work it shares with other
  checks still finishes. In a check, `ctx.signal` also aborts at the check's time limit.
  `ScanContext.forCheck` creates the context a check runs with.
- A scan abandoned right after its `started` event clears its timer and its listener on the
  caller's abort signal.
- HTTP requests with different timeouts are no longer answered from the same memo entry.

Documentation

- The deployment guide says to run one server per data directory.

## 1.2.0 – 2026-12-15

Fewer false alarms, found by checking real websites, and several fixes to monitoring.

Website checks

- Inline SVG icons no longer count as page titles. Their `<title>` elements made any page
  with a logo look as if it had several titles.
- When a site cannot be reached at all, the robots.txt, sitemap and crawler checks refer to
  "Website responds". Before, an expired certificate also produced "robots.txt cannot be
  reached" and "search engines are blocked", six problems for one cause.
- When bot protection or a firewall turns Site Doctor away, robots.txt and the sitemap are
  reported as not judged instead of as problems with the site.
- Sitemaps: an HTML page or a 403 at the guessed `/sitemap.xml` means there is no sitemap;
  a valid sitemap sent as `text/html` is read; one empty file in a sitemap index no longer
  makes the whole sitemap "empty", and the result says how many listed files were not
  opened; only URLs on the scanned site are sampled.
- A plain HTTP address that redirects to HTTPS is judged even when the HTTPS site then fails
  (for example on an expired certificate).
- SOA serials are compared only among nameservers that name the same primary. Domains with
  two DNS providers, and providers that number each server separately, no longer get a
  warning about outdated records.
- Security headers: `frame-ancestors` in a `<meta>` policy no longer counts as protection
  against framing, several policies in one header are read separately, a relative
  `<base href>` no longer hides plain-HTTP scripts, and cookies on error or bot-protection
  pages are not judged. Cookies that CDNs add after their cache no longer trigger the
  caching warning.
- Two SPF includes that share a record are no longer reported as a loop.
- An HSTS lifetime under a day is given in hours or seconds instead of "0 days".
- New outcome codes: `no-page` for `seo.robots-txt`, `seo.sitemap`,
  `crawlers.search-engines`, `crawlers.ai-search`, `crawlers.ai-training` and
  `crawlers.user-fetchers`; `refused` for `seo.robots-txt` and `seo.sitemap`.

Server and monitoring

- A scan refused by the per-client limit no longer counts against the domain's limit, so
  one client cannot stop everyone else from checking a domain. A scan that never starts is
  not counted at all.
- Disabling or deleting a monitor resolves its open incident and sends `incident.resolved`.
  A probe still running at that moment is discarded.
- A monitor's webhooks arrive in the order the events happened, and one slow receiver no
  longer delays every other monitor's alerts.
- A 60-second monitor makes 60 probes an hour. Before, random delays added up and a healthy
  monitor showed about 91 % coverage.
- Availability summaries cover exactly the requested period instead of the whole hours
  around it.
- A failed monitoring round is logged instead of stopping the server, and shutdown waits for
  rounds in progress.
- Times without an offset are read as UTC. The probe export says when it stops at 50,000
  probes (`truncated` in JSON, `Site-Doctor-Truncated` header).
- An admin token containing a space is refused at start-up; it could never be sent.
- Each scan on a keep-alive connection no longer leaves a listener behind.

Web interface

- A scan whose connection ends before the report arrives shows an error instead of running
  forever.
- Reports list the checks that did not apply in a collapsed section at the end.

Library

- A scan that is abandoned before it finishes cancels its running checks, and a custom check
  that throws before returning a promise becomes an `internal-error` result.

## 1.1.0 – 2026-12-08

- Monitors can list HTTP 4xx status codes that count as up, for a page behind a password
  (401). The new `acceptedStatuses` field (up to 10 codes from 400 to 499, none by default)
  is accepted when a monitor is created or changed, is returned with every monitor, and can
  be entered in the monitoring form. A probe that gets one of those codes is up and still
  records the real status; other 4xx and all 5xx statuses stay down. Changing the list does
  not reset the monitor or close an incident. Existing databases are upgraded in place.
- Fixed: `pnpm build` built nothing on Linux and macOS, because the shell expanded the
  package filter. The 1.0.0 release tarballs are not affected.
- The release script refuses to build when package versions disagree.

## 1.0.0 – 2026-12-05

First release.

- Website diagnostics: 51 checks across availability, HTTPS certificate, DNS, domain
  registration, search engines, crawler access (search, AI search, AI training, user
  fetchers), security headers, speed and hosting setup.
- Email-domain diagnostics: MX, SPF, DKIM, DMARC, MTA-STS and TLS reporting.
- Snapshots and comparison with regressions, risky changes, a DNS checklist, a migration
  checklist and rollback values.
- Local email header analysis and DMARC aggregate report analysis (XML, gzip, zip).
- Command-line tool with text, JSON, Markdown and HTML output and CI-friendly exit codes.
- Self-hosted server with a streaming scan API, report links, monitoring with incidents,
  maintenance windows, deployment events and signed webhooks, and a web interface in English
  and Serbian.
- Node network adapter with its own DNS client, address-pinned connections and limits.
- Docker image, reproducible release tarballs.
