# Changelog

All notable changes are listed here. The project follows [Semantic Versioning](https://semver.org/);
report, snapshot and comparison formats have their own schema versions
([docs/report-format.md](docs/report-format.md)).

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
