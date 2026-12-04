# Limitations

Site Doctor reports what it can observe from where it runs, with ordinary requests. Each
check also states its own limitations next to its result; this page collects the general
ones.

## One place, one moment

Every measurement is made once, from the machine running Site Doctor. Visitors on other
networks or in other countries may get different DNS answers (GeoDNS, split-horizon DNS),
different servers (anycast, CDNs) and different speed. The public-resolver comparison shows
whether the big recursive resolvers agree, but it does not replace measurements from several
locations.

## What a scan does not look at

- **Pages behind a login, forms, and JavaScript.** Pages are fetched like a simple crawler
  fetches them. Content that only appears after JavaScript runs is invisible; the
  "readable text without JavaScript" check says so when a page looks empty.
- **The whole site.** A scan looks at the start page, the pages you add, robots.txt and the
  sitemaps it finds. It does not crawl. Snapshots record at most 26 pages.
- **Vulnerabilities.** Missing security headers are reported with calibrated severity, but
  Site Doctor does not test for injection, outdated software, open directories or anything
  that would need attack-like requests.
- **Mail delivery itself.** The email check reads DNS and the MTA-STS policy. It does not
  connect to mail servers, does not send test messages and cannot see reputation, blocklists
  or spam filtering.
- **DKIM without a selector.** DNS offers no way to list DKIM keys. Without a selector, the
  DKIM check cannot run and says so. The header analyser shows the selector used in a real
  message.

## Bot protection and blocking

Some sites answer automated requests with a challenge page, a `403` or a `429` while browsers
get the real site. Site Doctor recognises common challenge pages and reports them as
inconclusive, not as an outage. It does not try to get past them and does not pretend to be a
browser or another crawler.

## Crawler access

Crawler checks read robots.txt and the page's robots directives the way each crawler's
documentation describes (RFC 9309 plus each operator's notes). They cannot see firewall or
CDN rules that block a crawler by IP address or user agent, and some operators state that
their user-initiated fetchers do not follow robots.txt at all; the report says so for those.
The crawler list was checked against operator documentation on 4 December 2026 and needs
maintenance as operators add or rename crawlers.

## Email header analysis

Headers are claims made by whoever wrote them. Site Doctor does not verify DKIM signatures or
query SPF for a received message; it reports what the receiving server's
Authentication-Results header says and derives alignment from the header contents. Only the
topmost Authentication-Results header is treated as the receiving server's; it can still be
forged if the receiving server does not remove incoming copies.

## DMARC reports

Aggregate reports are what receivers chose to send. Not every receiver sends them, counts may
be sampled, and the same mail can appear in reports from several receivers. Source IPs are
shown as reported; Site Doctor does not look up who owns them.

## Domain registration

Registration data comes from RDAP. Some country-code registries (including several that
matter for Serbian users) have no RDAP service or return little data; the check then says
that it could not determine expiry rather than guessing.

## Performance data

Server response time, compression, caching and HTTP version are measured directly. Lab and
field data (Lighthouse via PageSpeed Insights, Chrome UX Report) need API keys on the server
and are only as current as Google's data. Without keys those checks say they were not run.

## Monitoring

See the last section of [monitoring.md](monitoring.md).
