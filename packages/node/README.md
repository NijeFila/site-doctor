# @site-doctor/node

The production `NetworkAdapter` for Site Doctor. Every HTTP request, TLS handshake and DNS
query the engine makes goes through it, so it is where the destination rules are enforced.

```sh
npm install @site-doctor/core @site-doctor/node
```

```ts
import { builtinRegistry, runScan } from '@site-doctor/core';
import { createNodeAdapter } from '@site-doctor/node';

const adapter = createNodeAdapter({ vantage: 'eu-central' });
const report = await runScan('example.com', adapter, { profile: 'site' }, builtinRegistry);
adapter.close(); // on shutdown
```

## Guarantees

- **Validation before resolution.** URLs go through the core `checkUrl` policy: http and
  https only, no credentials, allowed ports only, syntactically valid multi-label hostnames,
  no `localhost`. Only GET and HEAD are sent, with no body, no cookies and no caller-supplied
  headers.
- **Validation after resolution.** Hostnames are resolved by the adapter's own DNS client
  against the configured resolvers (no hosts file, no search domains). Every A and AAAA
  address in the answers is checked with the core `checkAddress` policy. If any address is
  not allowed the request fails with `blocked` (detail `private-address`): a mix of public
  and private answers is treated as a rebinding attempt, not routed around.
- **Pinning.** The socket is opened to the validated IP address, never to the name. After
  connecting, the peer address is compared with the pinned address. TLS uses the hostname for
  SNI and certificate verification. Each redirect hop is a separate request and is resolved
  and validated again.
- **No pooling, no proxies.** Every request gets a fresh connection that is closed afterwards.
  `HTTP_PROXY` and similar settings are ignored.
- **Bounds.** Connect timeout per address (at most two addresses, IPv4 first), one deadline for
  the whole request, response header size limit, wire-byte limit and a decoded-byte limit that
  also holds for decompression bombs (gzip, deflate, brotli, zstd where Node supports it).
- **Admission control.** A global concurrency limit with a bounded queue, a per-hostname token
  bucket, and a per-hostname circuit breaker for hosts that keep refusing connections.

## Options

| Option                        | Default                                                           | Meaning                                                                                                                                                                                            |
| ----------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vantage`                     | `'self-hosted'`                                                   | Where measurements come from; shown in reports.                                                                                                                                                    |
| `userAgent`                   | `SiteDoctor/<version> (+https://github.com/NijeFila/site-doctor)` | Sent with every request. Do not set it to a browser or crawler string.                                                                                                                             |
| `resolvers`                   | `dns.getServers()` without ports, else `1.1.1.1`, `8.8.8.8`       | Recursive resolvers, tried in order. Trusted, not subject to the address policy. Entries may carry a port (`127.0.0.1:5353`, `[::1]:5353`) for tests and local setups.                             |
| `urlPolicy`                   | `{ allowedPorts: [80, 443] }`                                     | Ports allowed for HTTP and TLS.                                                                                                                                                                    |
| `addressExceptions`           | none                                                              | `{ cidrs: [...] }` ranges allowed despite the policy, for tests or private monitoring.                                                                                                             |
| `connectOverrides`            | none                                                              | `{ hostname: [ip, ...] }` used instead of DNS, like `curl --connect-to`. Checked against the address policy at construction; reported as `addressSource: 'override'` and in `describe()`.          |
| `limits.maxConcurrent`        | `32`                                                              | HTTP requests plus TLS handshakes in flight.                                                                                                                                                       |
| `limits.maxQueue`             | `200`                                                             | Requests waiting for a slot; more fail with `capacity` / `queue-full`.                                                                                                                             |
| `limits.perHostPerMinute`     | `30`                                                              | Requests plus handshakes per hostname per minute; more fail with `capacity` / `host-rate`.                                                                                                         |
| `limits.maxHeaderBytes`       | `32768`                                                           | Response header size; larger fails with `too_large`.                                                                                                                                               |
| `limits.maxTransferBytes`     | `10485760`                                                        | Body bytes read from the wire per response.                                                                                                                                                        |
| `limits.connectTimeoutMs`     | `5000`                                                            | TCP connect timeout per address.                                                                                                                                                                   |
| `circuitBreaker`              | `{ failureThreshold: 5, cooldownMs: 60000 }`                      | After N consecutive connect failures for a hostname, fail with `capacity` / `circuit-open` until the cooldown ends; then one request is let through, and its result closes or reopens the circuit. |
| `tls.ca`                      | none                                                              | Extra trust anchors (PEM), added to Node's built-in list.                                                                                                                                          |
| `performance.pageSpeedApiKey` | none                                                              | Enables `performance.pageSpeed` (PageSpeed Insights API).                                                                                                                                          |
| `performance.cruxApiKey`      | none                                                              | Enables `performance.crux` (Chrome UX Report API).                                                                                                                                                 |
| `now`                         | `Date.now`                                                        | Clock for rate limits, the circuit breaker and the cache.                                                                                                                                          |

`timeoutMs` is one deadline from the call, including time spent waiting for a slot. If it
runs out while the request is queued, or after the request ran for less than half of it, the
error is `capacity` / `queue-timeout` rather than `timeout`: our own load is not the site's
fault. Resolution may use at most half of the budget (and never more than 4 s), so a slow
resolver shows up as `dns_timeout`. Connect overrides are checked against the address policy
when the adapter is created; a disallowed override address throws a `TypeError` there.

## Other exports

- `MemoryCache`: the in-process TTL cache exposed as `adapter.cache`.
- `createDnsClient({ resolvers, addressExceptions })`: the DNS client on its own (UDP with
  EDNS0, one retry per server, failover to the next resolver, TCP on truncation, ID and
  question checks on every reply).
- `toNetError(error, phase)`: maps Node.js errors to `NetError` codes.

## What it does not do

- It does not follow redirects. The engine does, one request at a time, through the adapter.
- It does not speak HTTP/2 or HTTP/3 to fetch pages. `tls()` reports the ALPN result, `h2`
  included.
- It does not rate-limit DNS queries. Queries to a specific server (`query.server`) must pass
  the address policy unless the server is one of the configured resolvers; the engine bounds
  how many queries a scan makes.
- It does not validate DNSSEC itself. The AD flag from the resolver is passed through.
- The certificate chain from `tls()` is the chain Node builds from what the server sent; when
  the root is in the local trust store it is included even if the server did not send it.
- The performance services only ever call fixed Google endpoints. API keys never appear in
  error messages.
