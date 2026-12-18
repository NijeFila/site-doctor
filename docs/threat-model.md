# Threat model

Site Doctor makes network requests to addresses that users type in, parses whatever comes
back, and, on a self-hosted server, may be reachable by people the operator does not know.
This page lists what can go wrong and what prevents it. It covers version 1.x.

## Assets

- The network the server runs in: internal services, cloud metadata endpoints, the host
  itself. This is the most important asset.
- Availability of the server and of the sites it checks.
- The admin token and webhook secrets.
- Monitoring history and stored reports (they reveal which sites someone is interested in).
- Email headers and DMARC reports that users analyse (private correspondence metadata).

## Actors

- **Anonymous user** of a public server: can start scans and snapshots, read reports whose ID
  they have, and compare snapshots.
- **Admin**: holds the token; manages monitors and webhooks. Trusted.
- **Operator**: sets environment variables, runs the process. Fully trusted.
- **Scanned site**: fully untrusted. It controls its DNS answers, redirects, response bodies,
  headers, certificates and timing.

## Threats and controls

### Server-side request forgery

_A user, or a scanned site via redirects or DNS, makes the server connect somewhere private._

- Input is parsed as a public domain name: IP literals, single-label names, `.local`,
  `.internal` and names outside the Public Suffix List are refused, as are ports other than 80
  and 443 and URLs with credentials.
- The adapter resolves names with its own DNS client (never the system resolver for
  targets), checks **every** returned A and AAAA address, and refuses the request if any is
  disallowed. Refused ranges include RFC 1918, loopback, link-local (which covers
  `169.254.169.254`), CGNAT, `0.0.0.0/8`, benchmarking, documentation, multicast, reserved,
  the Azure platform address, and for IPv6 everything outside `2000::/3` plus Teredo, 6to4,
  ORCHID and documentation ranges. IPv4-mapped IPv6 addresses are unwrapped first. Ambiguous
  IPv4 spellings (octal, hex, shortened) are refused.
- The connection goes to the exact address that was checked, and the peer address is
  verified before any byte is sent. A second lookup between check and connect (DNS
  rebinding) cannot change the destination.
- Every redirect is a new request and goes through the same checks. CNAME chains are followed
  by the resolver and the final addresses are checked.
- Requests use GET or HEAD with a fixed set of headers. The API has no field for headers,
  methods, bodies, ports or destination addresses. `--connect-to`, which picks the address
  for a hostname, exists only in the CLI, and even there the address must be public.
- `HTTP_PROXY` and similar variables are ignored.
- Webhooks (configured by the admin) must be HTTPS on port 443; their addresses are checked
  the same way and pinned. Private ranges can be allowed explicitly with
  `SITE_DOCTOR_WEBHOOK_ALLOWED_RANGES`.

Residual risk: an operator who runs the server inside a network where "public" addresses are
routed somewhere sensitive (unusual NAT setups) should restrict egress at the network level
too. The address policy does not replace a firewall.

### Resource exhaustion

_A site or a user makes the server spend unbounded memory, CPU or time._

- Per request: connect timeout, total deadline, header size limit, wire-byte limit and
  decoded-byte limit (which also stops gzip, brotli and zstd bombs), 16 KiB for redirect
  bodies.
- Per scan: limits on requests, DNS queries, check time and total time.
- Per server: concurrent scans with a short queue, scans per client per hour, scans per target
  domain per 10 minutes (so the server cannot be used to flood one site), a per-host rate
  limit and a circuit breaker in the adapter.
- Snapshots have a total deadline of 90 seconds; monitoring probes 30 seconds per attempt;
  webhook deliveries 10 seconds including the DNS lookup.
- Per-client limits count an IPv6 /64 as one client.
- Uploads (snapshot comparison) are limited to 8 MiB; other request bodies to 256 KiB.
  Snapshot files are validated field by field with limits on names, values, pages and text
  length, and compared in linear time.
- Monitoring uses its own network adapter without the circuit breaker and per-host limit, so
  public scans of a host cannot change how its outage is recorded.
- Local DMARC analysis limits file count, file size, decompressed size per document and in
  total, zip entry count, and record count.

### Malicious content

_A response, a DMARC report or a header block exploits a parser or the UI._

- XML with a `DOCTYPE` or entity declaration is refused before parsing; entity processing is
  off in the parser.
- HTML is parsed with parse5 into a data structure; nothing from a scanned page is ever
  executed, rendered as HTML or loaded by the UI.
- robots.txt rules, HTML of any nesting depth and email headers are read in linear time:
  patterns are matched without backtracking regular expressions, and the HTML tree is walked
  without recursion. Tests feed each of them pathological input.
- The UI renders all text through Preact (escaped). The HTML report export escapes every
  value. The server sends `Content-Security-Policy: default-src 'none'; script-src 'self'; …`
  with `frame-ancestors 'none'`.
- CSV exports prefix cells that start with `=`, `+`, `-` or `@` so spreadsheets do not evaluate
  them.
- TLS verification is never switched off for page requests. The certificate inspection
  handshake does not enforce verification, because its purpose is to describe a broken
  certificate; it sends no application data and reports the verification result.

### Access to data

- Reports are stored under 128-bit random IDs, expire after a configurable number of days
  (default 7) and cannot be listed. Responses carry `X-Robots-Tag: noindex`.
- Monitoring endpoints require the admin token (compared in constant time; at least 32
  characters, enforced at start-up). Without a token, monitoring is off and its routes do not
  exist.
- Webhook secrets are shown once, when created. Webhooks are signed with HMAC-SHA256 over a
  timestamp and the body.
- Email headers and DMARC reports are analysed in the browser or the CLI and are never sent to
  the server. Nothing in the UI loads third-party scripts, fonts or analytics.
- Logs never contain the `Authorization` header.

### Abuse of scanned sites

- Site Doctor identifies itself with its own User-Agent and does not imitate search engine or
  AI crawlers. Crawler access is evaluated from robots.txt, not by sending requests as those
  crawlers.
- It does not log in, submit forms, run JavaScript, enumerate paths, guess credentials or
  test for vulnerabilities. It requests the pages and well-known files a browser or a crawler
  would request anyway (`/`, `/robots.txt`, sitemaps, `/.well-known/mta-sts.txt`).

## Out of scope

- Compromise of the host or the operator's account.
- Denial of service against the server from a large botnet; put a rate-limiting proxy or a
  CDN in front of a public instance.
- Accuracy of third-party data (RDAP registries, PageSpeed Insights, CrUX).
