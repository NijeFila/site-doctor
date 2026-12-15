# HTTP API

All endpoints are under `/api`, take and return JSON unless noted, and answer errors as
`{"error": "<code>", "message": "<text>"}`. Request bodies are validated strictly: unknown
fields are rejected with `400`, not ignored. Rate-limited requests get `429` with
`Retry-After`; a full scan queue gets `503` with `Retry-After`.

Endpoints marked **admin** need `Authorization: Bearer <SITE_DOCTOR_ADMIN_TOKEN>`. When
`SITE_DOCTOR_SCAN_ACCESS=token`, scans and snapshots need it too.

## Server

### `GET /api/health`

`{"ok": true, "version": "1.1.0", "monitoring": false}`

### `GET /api/config`

What the UI needs to know: version, scan access mode, whether monitoring is on, report
retention in days, and whether PageSpeed and CrUX keys are configured (not the keys).

### `GET /api/checks?lang=en`

Every check: `id`, `category`, `profiles` and its title in the requested language.

## Scans

### `POST /api/scans`

```json
{
  "target": "example.com",
  "profile": "site",
  "lang": "en",
  "selectors": ["google"],
  "urls": ["/pricing"],
  "checks": ["tls.", "dns.caa"]
}
```

Only `target` is required. `profile` is `site` (default) or `email`; `selectors` are DKIM
selectors (at most 5); `urls` are extra pages on the same site (at most 10); `checks` limits
the scan to check IDs or module prefixes ending in a dot. Unknown check IDs are rejected.

The response is `application/x-ndjson`: one JSON object per line, sent as soon as it exists.

```text
{"type":"started","reportId":"…","target":{…},"checks":[{"id":"http.reachability","category":"availability","title":"Website responds"},…]}
{"type":"result","result":{…CheckResult…}}
…
{"type":"finished","report":{…Report…},"storedAs":"Fq3-8kq0b7f1C1hW1ZQp2A"}
```

`storedAs` is the ID for `GET /api/reports/:id`, or `null` when retention is off. Closing the
connection cancels the scan.

Errors before the stream starts: `400` with a target error code (`empty`, `invalid`,
`unsupported_scheme`, `credentials`, `ip_literal`, `not_public_domain`, `port`) or
`unknown_checks`; `401` `unauthorized` when scans require the admin token; `429`
`rate_limited` or `target_rate_limited`; `503` `busy`; `499` `cancelled` when the client
leaves while waiting for a free slot. A refused request does not count against the rate
limits, and neither does a scan that never started.

### `GET /api/reports/:id?lang=sr&format=json|markdown|html`

A stored report, re-rendered in the requested language. `format=markdown` returns
`text/markdown`; `format=html` returns a standalone HTML file as a download. `404` when the ID
is unknown or expired.

## Snapshots

### `POST /api/snapshots`

```json
{ "target": "example.com", "label": "before move", "urls": ["/shop"], "selectors": ["s1"] }
```

Returns the snapshot JSON ([report-format.md](report-format.md)). Counts against the same
limits as scans. Snapshots are not stored on the server. A snapshot that does not finish within
90 seconds is abandoned as a whole (`504` `timeout`), because a partial one would compare as a
list of failures that never happened.

### `POST /api/compare`

```json
{ "before": {…snapshot…}, "after": {…snapshot…}, "intended": ["addresses", "mail"], "lang": "en" }
```

Returns a comparison. Makes no network requests. Body limit 8 MiB. `intended` values:
`addresses`, `nameservers`, `mail`, `certificate`, `content`, `redirects`. `400`
`invalid_snapshot` or `different_domains` when the inputs do not fit.

## Monitoring (admin)

Available when monitoring is enabled.

| Method and path                                   | Purpose                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/monitors`                               | List monitors with their current state.                                                                                                                                                                                                                                                                                                                      |
| `POST /api/monitors`                              | Create: `name`, `url`, `intervalSeconds`, optional `failThreshold` (default 2), `recoverThreshold` (2), `enabled`, `webhookUrl`, `acceptedStatuses` (default `[]`). Returns `{monitor, webhookSecret}`; the secret is shown only here.                                                                                                                       |
| `GET /api/monitors/:id`                           | Monitor, open incident, and availability summaries for 24 hours, 7 and 30 days.                                                                                                                                                                                                                                                                              |
| `PATCH /api/monitors/:id`                         | Change any of the create fields. A new webhook URL gets a new secret, returned once. Changing the URL, or setting `enabled` to `false`, resets the state and resolves an open incident (an `incident.resolved` event is sent, naming the old URL after a URL change). Changing `acceptedStatuses` does not reset anything: the next probes use the new list. |
| `DELETE /api/monitors/:id`                        | Delete with all history. An open incident is resolved first. The monitor's queued webhooks, including that `incident.resolved`, are sent right away in order, stopping at the first that fails, since nothing can retry them once the monitor is gone.                                                                                                       |
| `GET /api/monitors/:id/history?from&to`           | Hourly rollups, incidents, maintenance windows and events in a range (default last 7 days, at most 400), and a summary for exactly that range.                                                                                                                                                                                                               |
| `GET /api/monitors/:id/export?format=csv&from&to` | Individual probes as CSV or JSON, oldest first, at most 50,000 per request. When there are more, the response has the header `Site-Doctor-Truncated: true` (and `truncated: true` in JSON); ask again with a later `from`.                                                                                                                                   |
| `POST /api/monitors/:id/maintenance`              | `{startsAt, endsAt, note}`; at most 31 days.                                                                                                                                                                                                                                                                                                                 |
| `DELETE /api/monitors/:id/maintenance/:windowId`  | Remove a window.                                                                                                                                                                                                                                                                                                                                             |
| `POST /api/monitors/:id/events`                   | `{kind: "deployment" \| "dns-change" \| "note", note, at}`; shown on the timeline.                                                                                                                                                                                                                                                                           |

Times (`from`, `to`, `startsAt`, `endsAt`, `at`) are ISO 8601 or epoch milliseconds. An ISO
time without an offset, such as `2026-12-20T02:00`, is read as UTC.

`acceptedStatuses` is an array of up to 10 distinct integers from 400 to 499. When the final
response of a probe has one of these statuses, the probe counts as up: it is recorded with the
real status code and no error. Use it for a page that is deliberately behind a password and
answers `401`. Any other status of 400 or more is still down, and 5xx codes cannot be listed.
Every monitor in the API carries the list (`[]` when empty); send `[]` to clear it. A code
outside the range, a value that is not an integer, a duplicate or more than 10 entries is
refused with `400`.

### Webhooks

On `incident.opened`, `incident.resolved` and `certificate.expiring` (when 14 whole days or
fewer are left, once per certificate), the server sends:

```http
POST <webhookUrl>
Content-Type: application/json
User-Agent: SiteDoctor/1.1.0 webhook
X-Site-Doctor-Event: incident.opened
X-Site-Doctor-Timestamp: 1796414124
X-Site-Doctor-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<body>" with the webhook secret>

{"event":"incident.opened","at":"…","monitor":{"id":"…","name":"…","url":"…"},"incident":{"id":"…","openedAt":"…","resolvedAt":null,"error":"connect_timeout"}}
```

Verify the signature and reject timestamps older than a few minutes. A `2xx` answer counts
as delivered. Failed deliveries are retried after 1, 5, 30 and 120 minutes, then dropped.
Redirects are not followed. The events of one monitor arrive in the order they happened: a
later event waits while an earlier one is still being retried. Events of different monitors
are sent in parallel, so a slow receiver holds up other monitors' events for at most one
delivery (10 seconds).
