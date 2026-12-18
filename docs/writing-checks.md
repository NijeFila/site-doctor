# Writing checks

A check looks at observations of a domain and returns one verdict. This page is the contract
every built-in check follows; custom checks use the same API.

## Anatomy

```
packages/core/src/checks/<module>/
  index.ts      exports `<module>Module: CheckModule`
  checks.ts     check definitions (split into more files when a module grows)
  messages.ts   English bundle `en` and Serbian bundle `sr: TranslationOf<typeof en>`
packages/core/test/checks/<module>.test.ts
```

`packages/core/src/checks/http/` is the reference module. Read it before writing a new one.

A check:

```ts
export const httpsRedirect = defineCheck({
  id: 'http.https-redirect', // <module>.<name>; stable forever once released
  category: 'availability',
  profiles: ['site'],        // 'site', 'email' or both
  async run(ctx) {
    const chain = await getPlainHttpEntry(ctx);
    if (...) return outcome.fail('no-redirect', 'medium', { params, evidence, sources });
    return outcome.pass('redirects', { params, evidence, sources });
  },
});
```

`run` returns a `CheckOutcome`. It must not throw for expected conditions; an unexpected
exception becomes an `internal-error` result and is treated as a bug.

## Statuses

| Status           | Use when                                                                 |
| ---------------- | ------------------------------------------------------------------------ |
| `pass`           | Observed, nothing to fix.                                                |
| `warn`           | Worth fixing, not breaking anything yet.                                 |
| `fail`           | Broken now, or will break (certificate expiring in days).                |
| `not_applicable` | The check does not apply (DKIM selector check on a domain with null MX). |
| `unsupported`    | Cannot run in this configuration (no selector given, API key not set).   |
| `inconclusive`   | Ran, but the observations do not support a verdict (bot challenge page). |
| `unavailable`    | A dependency failed on our side (resolver timeout, scan budget used up). |

Rules that matter more than any single check:

- **Failing to observe is not a failure of the site.** A DNS timeout from our resolver, an
  exhausted request budget or a cancelled scan is `unavailable`, never `fail`. Use
  `isTargetFailure()` from `checks/shared/failures.ts` to decide.
- **Report each problem once.** If another check already owns a failure (the site is down),
  return `not_applicable` or `inconclusive` with a short pointer instead of repeating it.
- **No scores.** Severity expresses consequence: `critical` means visitors or mail are
  affected now; `high` will cause visible trouble soon or for many; `medium` is a real risk;
  `low` is good practice. Passing and non-verdict results use `info`.
- **Missing security headers are not vulnerabilities by default.** Calibrate severity to the
  realistic consequence and say so in the text.

## Observations

Never open sockets. Use the scan context:

- `ctx.http({ url, method, maxBodyBytes, accept })` — one request, memoised per scan.
- `followRedirects(ctx, url, options)` — redirect chain; every hop is revalidated by the adapter.
- `ctx.dns(name, type, flags)` — one DNS query; `flags.server` asks a specific server.
- `ctx.tls(hostname)` — TLS handshake and certificate chain.
- `ctx.memo(key, compute)` — share a derived fact between checks (see `checks/shared/`).

Shared facts already exist for the start page (`getMainPage`, `getMainDocument`), the plain
HTTP entry (`getPlainHttpEntry`) and DNS answer helpers (`checks/shared/dns.ts`). Reuse them
so ten checks reading the homepage cause one request.

All observation methods return `Observed<T>`: `{ ok: true, value }` or `{ ok: false, error }`
with a closed set of error codes. They do not throw.

Requests are bounded by `ctx.options.limits`. Do not raise limits inside a check, do not
crawl, do not request more than a handful of URLs, and only use GET or HEAD.

Each check has its own time limit. When it passes, the result is `check-timeout` and the
check can start no new work: requests return an `aborted` error without being sent, and
`ctx.memo` rejects keys that have no value yet. A `ctx.memo` computation the check started
earlier still runs to the end, because other checks may be waiting for it; until it
finishes, the check's own requests are sent too. For the same reason, do not pass
`ctx.signal` into work inside `ctx.memo`: it aborts when the check runs out of time.

## Messages

Every outcome a check can return needs English and Serbian text: a `summary` (what was found,
in plain language, for a site owner) and usually an `action` (what to do). Limitations that
always apply go on the check; outcome-specific ones go on the outcome.

- Write for a site owner first. Name the consequence ("browsers will show a warning"), then
  the mechanism. Technical detail belongs in evidence.
- Be precise about certainty. "We could not see X" is not "X is missing".
- Serbian uses Latin script, ekavian, and standard grammar (`da` + present tense).
- No marketing language, no exclamation marks, no emoji.

`TranslationOf<typeof en>` makes a missing Serbian outcome a compile error.

## Evidence

Evidence is structured so the UI can show it and integrators can parse it:

```ts
{ type: 'fact', key: 'final_url', value: 'https://example.com/' }
{ type: 'list', key: 'records', items: ['v=spf1 -all'] }
{ type: 'table', key: 'redirect_chain', columns: ['status', 'url', 'location'], rows }
{ type: 'raw', key: 'response_headers', format: 'http', content: '...' }
```

`key` doubles as the label key: define labels for new keys in the module's `labels` bundle
(common ones such as `url`, `status`, `ttl` are in `i18n/common.ts`). Evidence values are not
translated: they are observations.

`params` are the values messages are rendered from. Keep them flat and JSON-safe; they are
part of the report and let any consumer re-render the text in another language.

## Tests

Test against `fakeNet()` fixtures (`packages/core/test/helpers/`), never the real network.
Cover each outcome a check can return, including the measurement-failure path. `runModule()`
runs a module end to end and renders results, which also exercises the messages.
