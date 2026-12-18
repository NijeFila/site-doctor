# Site Doctor

Site Doctor checks a website or an email domain and explains what it finds in plain
language: DNS, the HTTPS certificate, redirects, security headers, search engine and AI
crawler access, speed, and the mail setup (MX, SPF, DKIM, DMARC, MTA-STS). It also takes
snapshots before and after a server move and tells you what changed, reads email headers and
DMARC reports locally, and can watch a site's availability on a schedule.

It comes as a command-line tool, a self-hosted server with a web interface, and a TypeScript
library. English and Serbian (Latin script) are supported throughout.

![Report for a website, with the problems to fix first](docs/screenshots/report-desktop.png)

## What it does

- **Website check**: 51 checks. Reachability and redirects, certificate trust and expiry, TLS
  version, DNS delegation, DNSSEC, CAA, the answer from several public resolvers, domain
  registration (RDAP), indexability, canonical and language tags, sitemaps, robots.txt rules
  for search, AI search, AI training and user-initiated crawlers, security headers, cookies,
  mixed content, compression, caching and HTTP/2. PageSpeed Insights and Chrome UX Report
  data appear when the server has API keys for them.
- **Email domain check**: 14 checks. MX (including null MX), SPF with the 10-lookup limit, DKIM key
  strength for the selectors you name, DMARC policy and external report authorization,
  MTA-STS and TLS reporting.
- **Migration snapshots**: record DNS, pages, the certificate and robots.txt before a move,
  record them again after, and get regressions, risky changes (MX, SPF, nameservers, a DS
  record left behind), a migration checklist and the old values for a rollback.
- **Email headers**: paste a received message's headers to see the authentication results
  that matter, DKIM/SPF alignment with the From domain, the delivery path with delays, and
  common phishing patterns. This runs in the browser or the CLI; nothing is uploaded.
- **DMARC aggregate reports**: drop in `.xml`, `.xml.gz` or `.zip` reports to see who sends
  mail as your domain and which senders fail alignment. Also local only.
- **Monitoring** (self-hosted server): availability probes with a retry and an outage check
  on our own side, incidents, maintenance windows, deployment markers, signed webhooks and
  CSV export.

There is no overall score. Results are ordered by consequence, and a measurement that failed
on our side (a resolver timeout, a cancelled scan) is reported as "could not be judged",
never as a problem with your site.

## Quick start

Requirements: Node.js 22.13 or later.

From npm:

```sh
npm install --global @site-doctor/cli
site-doctor check example.com
site-doctor check example.com --email --selector google --lang sr
```

From a checkout (also needs pnpm 9):

```sh
git clone https://github.com/NijeFila/site-doctor.git
cd site-doctor
pnpm install
pnpm build

# Command line
node packages/cli/bin/site-doctor.js check example.com
node packages/cli/bin/site-doctor.js check example.com --email --selector google --lang sr

# Server with the web interface on http://127.0.0.1:8080
SITE_DOCTOR_STATIC_DIR=packages/web/dist node packages/server/bin/site-doctor-server.js
```

With Docker:

```sh
docker build -t site-doctor .
docker run -p 8080:8080 -v site-doctor-data:/data site-doctor
```

The self-hosted server is the `@site-doctor/server` package; see [docs/deployment.md](docs/deployment.md).
Each [GitHub release](https://github.com/NijeFila/site-doctor/releases) also carries the four
packages as tarballs with a `SHA256SUMS` file. From 1.3.0 on, the npm packages are published by a
GitHub workflow with npm provenance: on npm, the page of each version links to the commit and the
workflow run that built it.

## Command line

```text
site-doctor check <domain or URL>      Diagnose a website (or an email domain with --email)
site-doctor snapshot <domain or URL>   Record the current state as JSON
site-doctor compare <before> <after>   Compare two snapshots, with a migration checklist
site-doctor headers <file.eml | ->     Explain the headers of a received email (local)
site-doctor dmarc <files...>           Summarise DMARC aggregate reports (local)
site-doctor checks                     List the available checks
```

Every report command takes `--format text|json|markdown|html` and `--lang en|sr`. Exit codes:
`0` no problems, `1` problems at or above `--fail-on` (default `medium`) or regressions in a
comparison, `2` usage error, `3` the scan could not finish or a file could not be read. That
makes `site-doctor check` usable as a CI gate.

Before a DNS change you can test the new server with `--connect-to example.com=<ip>`:
requests for that hostname go to that address instead of the one in DNS. The address still
has to be public, and the option exists only in the CLI.

## Safety

Site Doctor fetches pages from addresses people type in, so the network layer is built to
refuse being used against anything private:

- every resolved address is checked against a public-address policy (private, loopback,
  link-local, CGNAT, metadata endpoints, documentation and special-purpose ranges, IPv6
  equivalents and IPv4-mapped forms are refused), and the connection is pinned to the
  checked address, so DNS rebinding does not help;
- only ports 80 and 443, only GET and HEAD, fixed request headers, no cookies, no forms, no
  JavaScript execution, no proxies; every redirect is checked again;
- sizes, time and request counts are bounded per request and per scan; compressed bodies,
  XML and archives are decompressed with limits, and XML with a DTD is refused;
- crawler access is evaluated from robots.txt rules; Site Doctor never pretends to be
  another crawler.

The public API accepts a fixed set of fields and nothing that would choose a destination
address, port, method or header. Details are in [docs/threat-model.md](docs/threat-model.md)
and [docs/deployment.md](docs/deployment.md).

## Documentation

| Document                                         | Contents                                          |
| ------------------------------------------------ | ------------------------------------------------- |
| [docs/architecture.md](docs/architecture.md)     | Packages, data flow, how checks run               |
| [docs/checks.md](docs/checks.md)                 | Every check and outcome (generated from the code) |
| [docs/writing-checks.md](docs/writing-checks.md) | Writing a custom check                            |
| [docs/api.md](docs/api.md)                       | HTTP API of the server                            |
| [docs/report-format.md](docs/report-format.md)   | Report, snapshot and comparison JSON formats      |
| [docs/deployment.md](docs/deployment.md)         | Configuration, reverse proxy, Docker              |
| [docs/monitoring.md](docs/monitoring.md)         | How availability is measured and counted          |
| [docs/threat-model.md](docs/threat-model.md)     | What is protected, against whom, and how          |
| [docs/limitations.md](docs/limitations.md)       | What Site Doctor cannot see                       |
| [docs/integration.md](docs/integration.md)       | Embedding the library, hosting-provider hooks     |
| [docs/benchmarks.md](docs/benchmarks.md)         | Measured engine and parser speed                  |

## Screenshots

|                                                                                   |                                                        |
| --------------------------------------------------------------------------------- | ------------------------------------------------------ |
| ![Website report on a phone, dark theme](docs/screenshots/report-mobile-dark.png) | ![Email header analysis](docs/screenshots/headers.png) |
| ![Snapshot comparison](docs/screenshots/migration.png)                            | ![Monitoring](docs/screenshots/monitoring.png)         |

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities privately as described in
[SECURITY.md](SECURITY.md).

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE); third-party licenses are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
