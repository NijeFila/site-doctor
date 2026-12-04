# Report, snapshot and comparison formats

All three are plain JSON with a `schema` name and a `schemaVersion` number. Within a schema
version fields may be added, never removed or given a new meaning; a breaking change
increases the version. The TypeScript definitions in `packages/core/src/report/types.ts` and
`packages/core/src/snapshot/types.ts` are the authoritative description.

## Report (`site-doctor/report`, version 1)

```jsonc
{
  "schema": "site-doctor/report",
  "schemaVersion": 1,
  "tool": { "name": "site-doctor", "version": "1.0.0" },
  "id": "uuid",
  "locale": "en", // language the texts are in
  "profile": "site", // or "email"
  "target": {
    "input": "example.com",
    "url": "https://example.com/",
    "hostname": "example.com",
    "domain": "example.com",
  },
  "startedAt": "ISO time",
  "finishedAt": "ISO time",
  "partial": false, // true when cancelled or out of time
  "skippedChecks": [], // checks with no result when partial
  "environment": { "vantage": "cli", "userAgent": "…", "resolvers": ["…"], "addressOverrides": {} },
  "results": [/* CheckResult, in registry order */],
}
```

`environment.addressOverrides` is present only when `--connect-to` was used, so a report made
against a not-yet-live server can never be mistaken for one made against the public DNS.

### CheckResult

| Field                        | Meaning                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `id`                         | Stable check ID, e.g. `tls.expiry`.                                                                                 |
| `category`                   | `availability`, `tls`, `dns`, `domain`, `email`, `seo`, `crawlers`, `security`, `performance`, `hosting`.           |
| `status`                     | `pass`, `warn`, `fail`, `not_applicable`, `unsupported`, `inconclusive`, `unavailable`.                             |
| `severity`                   | `critical`, `high`, `medium`, `low`, `info`. Only meaningful for `warn` and `fail`.                                 |
| `outcome`                    | Stable outcome code within the check, e.g. `expires-soon`. See [checks.md](checks.md).                              |
| `params`                     | Values the texts were rendered from (strings, numbers, booleans, string arrays).                                    |
| `title`, `summary`, `action` | Rendered texts in `locale`. `action` is absent when there is nothing to do.                                         |
| `evidence`                   | What was observed: `fact` (label and value), `list`, `table` (columns and rows) or `raw` (text with a format hint). |
| `sources`                    | Where observations came from: `{kind, detail}`, e.g. `{kind: "dns", detail: "1.1.1.1"}`.                            |
| `limitations`                | What this check could not see, in `locale`.                                                                         |
| `checkedAt`, `durationMs`    | When it ran and how long it took.                                                                                   |

Programs should use `id`, `status`, `severity`, `outcome` and `params`; the texts are for
people and may be reworded between releases.

## Snapshot (`site-doctor/snapshot`, version 1)

```jsonc
{
  "schema": "site-doctor/snapshot",
  "schemaVersion": 1,
  "tool": { "name": "site-doctor", "version": "1.0.0" },
  "id": "uuid",
  "createdAt": "ISO time",
  "label": "before move",
  "target": { "input": "…", "hostname": "example.com", "domain": "example.com" },
  "environment": { "vantage": "…", "resolvers": ["…"] },
  "dns": {
    "example.com": {
      "MX": { "state": "answer", "values": ["10 mx.example.net"], "ttl": 3600 },
    },
  },
  "pages": [/* PageObservation */],
  "tls": {
    "state": "ok",
    "trusted": true,
    "hostnameMatches": true,
    "issuer": "…",
    "subjectAltNames": ["…"],
    "notAfter": "…",
    "fingerprintSha256": "…",
    "protocol": "TLSv1.3",
  },
  "robots": { "state": "ok", "status": 200, "googlebotRootAllowed": true, "sitemaps": ["…"] },
  "dkimSelectors": ["s1"],
}
```

DNS `state` is `answer`, `nodata`, `nxdomain`, `servfail` or `error`. `error` means the lookup
could not be made (our timeout, a refused query); such entries are never compared as values.
Values are in presentation form and sorted, so two snapshots of an unchanged zone are equal.

A `PageObservation` holds the requested URL, `state` (`ok` or `error` with an error code), the
redirect chain, final URL and status, content type, title, meta description, canonical URL,
`noindex`, sorted `hreflang` entries, the first `<h1>`, a SHA-256 of the body as read, and its
size. No page content is stored.

## Comparison (`site-doctor/comparison`, version 1)

```jsonc
{
  "schema": "site-doctor/comparison",
  "schemaVersion": 1,
  "locale": "en",
  "before": { "id": "…", "createdAt": "…", "label": "…" },
  "after": { "id": "…", "createdAt": "…", "label": "…" },
  "target": { "hostname": "example.com", "domain": "example.com" },
  "intended": ["addresses"],
  "changes": [
    {
      "code": "dns.mx-changed",
      "classification": "dangerous", // regression | dangerous | expected | informational | improvement | missing-information
      "severity": "high",
      "area": "email", // dns | email | page | tls | robots
      "subject": "MX example.com",
      "before": "10 mx.old.example",
      "after": "10 mx.new.example",
      "summary": "Mail servers changed from … to …. Mail now goes elsewhere.",
    },
  ],
  "counts": {
    "regression": 0,
    "dangerous": 1,
    "expected": 0,
    "informational": 0,
    "improvement": 0,
    "missing-information": 0,
  },
  "dnsChecklist": [
    { "code": "recreate", "state": "ok", "text": "MX example.com: 10 mx.old.example" },
  ],
  "migrationChecklist": [
    {
      "code": "mail-routing",
      "state": "problem",
      "text": "Mail is delivered to the intended servers (MX).",
    },
  ],
  "rollback": [
    { "name": "example.com", "type": "MX", "values": ["10 mx.old.example"], "ttl": 3600 },
  ],
  "coverage": { "compared": ["https://example.com/"], "onlyBefore": [], "onlyAfter": [] },
}
```

Changes are sorted by classification, then severity. Checklist states are `ok`, `problem`,
`unknown` (could not be observed) and `todo` (an action before the move, such as lowering TTLs).
