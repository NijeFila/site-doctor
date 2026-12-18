# Deployment

## Running the server

From a checkout, after `pnpm install && pnpm build`:

```sh
SITE_DOCTOR_STATIC_DIR=packages/web/dist node packages/server/bin/site-doctor-server.js
```

From npm (the `@site-doctor/server` package contains the web UI in `public/`):

```sh
npm install @site-doctor/server
npx site-doctor-server
```

The same packages are attached to each GitHub release as tarballs, with `SHA256SUMS`:

```sh
npm install ./site-doctor-server-1.3.0.tgz ./site-doctor-node-1.3.0.tgz ./site-doctor-core-1.3.0.tgz
npx site-doctor-server
```

With Docker:

```sh
docker build -t site-doctor .
docker run -d --name site-doctor -p 127.0.0.1:8080:8080 \
  -v site-doctor-data:/data \
  -e SITE_DOCTOR_ADMIN_TOKEN="$(openssl rand -hex 32)" \
  site-doctor
```

The image runs as the unprivileged `node` user, stores its database in `/data` and has a
health check on `/api/health`.

By default the server listens on `127.0.0.1:8080`, keeps reports for 7 days, allows anyone who
can reach it to start scans (with rate limits) and has monitoring switched off.

## Configuration

All settings are environment variables. Invalid values stop the server at start-up with a
message, instead of being ignored.

| Variable                             | Default              | Meaning                                                                                                                                                                                                                                                                       |
| ------------------------------------ | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SITE_DOCTOR_HOST`                   | `127.0.0.1`          | Address to listen on. The Docker image sets `0.0.0.0`.                                                                                                                                                                                                                        |
| `SITE_DOCTOR_PORT`                   | `8080`               | Port.                                                                                                                                                                                                                                                                         |
| `SITE_DOCTOR_DATA_DIR`               | `./data`             | Directory for `site-doctor.sqlite`. Created with mode 0700.                                                                                                                                                                                                                   |
| `SITE_DOCTOR_STATIC_DIR`             | bundled UI           | Directory with the built web UI. Empty string: API only.                                                                                                                                                                                                                      |
| `SITE_DOCTOR_ADMIN_TOKEN`            | none                 | Bearer token for monitoring and admin endpoints, at least 32 characters.                                                                                                                                                                                                      |
| `SITE_DOCTOR_SCAN_ACCESS`            | `public`             | `token` requires the admin token for scans and snapshots too.                                                                                                                                                                                                                 |
| `SITE_DOCTOR_MONITORING`             | on if a token is set | Scheduled monitoring. Needs the admin token.                                                                                                                                                                                                                                  |
| `SITE_DOCTOR_TRUST_PROXY`            | `false`              | A comma-separated list of proxy addresses whose `X-Forwarded-For` is trusted; needed for per-client limits behind a proxy. `true` trusts the header from anyone, which lets clients pick their own address: use it only when the server is reachable through the proxy alone. |
| `SITE_DOCTOR_HSTS`                   | `false`              | Send `Strict-Transport-Security`. Enable only when the server is reached over HTTPS.                                                                                                                                                                                          |
| `SITE_DOCTOR_REPORT_RETENTION_DAYS`  | `7`                  | How long stored reports can be reopened by link. `0` stores nothing.                                                                                                                                                                                                          |
| `SITE_DOCTOR_SCANS_PER_HOUR`         | `20`                 | Scans and snapshots per client per hour. An IPv6 client is counted by its /64.                                                                                                                                                                                                |
| `SITE_DOCTOR_SCANS_PER_TARGET`       | `5`                  | Scans of one registrable domain per 10 minutes, all clients together.                                                                                                                                                                                                         |
| `SITE_DOCTOR_MAX_CONCURRENT_SCANS`   | `4`                  | Scans running at once.                                                                                                                                                                                                                                                        |
| `SITE_DOCTOR_MAX_QUEUED_SCANS`       | `20`                 | Scans waiting for a slot; further requests, and requests that waited 30 s, get `503`.                                                                                                                                                                                         |
| `SITE_DOCTOR_COMPARES_PER_HOUR`      | `120`                | Snapshot comparisons per client per hour.                                                                                                                                                                                                                                     |
| `SITE_DOCTOR_MONITOR_MIN_INTERVAL`   | `60`                 | Shortest monitor interval in seconds.                                                                                                                                                                                                                                         |
| `SITE_DOCTOR_MAX_MONITORS`           | `100`                | Monitors allowed.                                                                                                                                                                                                                                                             |
| `SITE_DOCTOR_PROBE_RETENTION_DAYS`   | `30`                 | How long individual probe results are kept.                                                                                                                                                                                                                                   |
| `SITE_DOCTOR_ROLLUP_RETENTION_DAYS`  | `400`                | How long hourly aggregates are kept.                                                                                                                                                                                                                                          |
| `SITE_DOCTOR_RETRY_DELAY_MS`         | `10000`              | Pause before re-probing a failed check.                                                                                                                                                                                                                                       |
| `SITE_DOCTOR_CANARY_RESOLVERS`       | `1.1.1.1,8.8.8.8`    | Resolvers asked to tell our network outage from the site's.                                                                                                                                                                                                                   |
| `SITE_DOCTOR_WEBHOOK_ALLOWED_RANGES` | none                 | CIDR ranges webhooks may be delivered to although private (e.g. an internal chat relay).                                                                                                                                                                                      |
| `SITE_DOCTOR_PAGESPEED_KEY`          | none                 | Google API key for PageSpeed Insights lab data.                                                                                                                                                                                                                               |
| `SITE_DOCTOR_CRUX_KEY`               | none                 | Google API key for Chrome UX Report field data.                                                                                                                                                                                                                               |
| `SITE_DOCTOR_VANTAGE`                | `self-hosted`        | Name of this measurement location, shown in reports.                                                                                                                                                                                                                          |

The CLI reads `SITE_DOCTOR_LANG`, `SITE_DOCTOR_PAGESPEED_KEY` and `SITE_DOCTOR_CRUX_KEY`. API
keys are read from the environment only, never from command-line arguments, which other users
on the machine can see.

## Behind a reverse proxy

Terminate TLS in the proxy, keep the server on localhost, and pass the client address:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    # Scan results stream as they arrive; do not hold them back.
    proxy_buffering off;
    proxy_read_timeout 120s;
}
```

Then set `SITE_DOCTOR_TRUST_PROXY=127.0.0.1` and `SITE_DOCTOR_HSTS=true`.

With Caddy, `reverse_proxy 127.0.0.1:8080 { flush_interval -1 }` does the same.

## Running a public instance

A public instance lets strangers make your server send requests. The network layer refuses
private destinations (see [threat-model.md](threat-model.md)), but you should also:

- run it on a host or container without access to anything internal, or restrict egress to
  ports 53, 80 and 443;
- keep the default per-target limit, so nobody can use your server to flood one site;
- put a CDN or a rate-limiting proxy in front if you expect heavy traffic;
- leave `SITE_DOCTOR_SCAN_ACCESS=public` only if you intend to offer scans to everyone.

The server never exposes `--connect-to` or any other way to choose the destination address.

## One instance per data directory

Rate limits, the scan queue and the monitoring scheduler live in the server process, next to
a local SQLite database. Run one server per data directory: two processes sharing a database
would both probe the same monitors, could deliver the same webhook twice, and would each
count rate limits on their own. To run more scans at once, raise
`SITE_DOCTOR_MAX_CONCURRENT_SCANS` on a larger host.

## Back-ups

Everything persistent is in `site-doctor.sqlite` in the data directory (plus `-wal` and
`-shm` files while running). Use `sqlite3 site-doctor.sqlite ".backup backup.sqlite"` for a
consistent copy of a running instance. Monitor webhook secrets are stored there, so treat the
backup as sensitive.

## Upgrading

Database migrations run automatically at start-up and are never edited after release, so an
upgrade only needs a restart. Downgrading to an older version after a migration is not
supported; restore a back-up instead.
