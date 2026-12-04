# Contributing

Thanks for helping. Bug reports with a domain or a synthetic example that reproduces the
problem are the most useful contribution; please do not include other people's private data
or mail.

## Setup

Node.js 22.13 or later and pnpm 9.

```sh
pnpm install
pnpm check        # typecheck, lint, unit and integration tests
pnpm build
pnpm test:e2e     # browser tests; run `pnpm exec playwright install chromium` once
```

Tests never touch the real network. Checks are tested with an in-memory adapter
(`packages/core/test/helpers/fake-net.ts`), the Node adapter with local servers and a local
DNS server, and the browser tests with a fixture server (`packages/server/e2e/server.mjs`).

## Changes to checks

Read [docs/writing-checks.md](docs/writing-checks.md) first. In short:

- check IDs and outcome codes are permanent once released;
- a failure to measure is `unavailable`, never `fail`;
- report each problem once;
- severity follows the real consequence, and the text says what to do;
- every text exists in English and Serbian (Latin script, ekavian). The compiler enforces the
  structure; a native speaker should read the Serbian.

After changing checks or texts, regenerate the reference:
`pnpm build && node packages/core/scripts/check-docs.mjs`.

## Dependencies

New runtime dependencies need a good reason: everything the server ships ends up in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and in the attack surface. Versions are
pinned exactly. After changing dependencies run `pnpm notices`.

## Pull requests

- One topic per pull request, with tests for behaviour changes.
- `pnpm check` and `pnpm format:check` pass.
- Update `CHANGELOG.md` under "Unreleased" for anything a user would notice.

By contributing you agree that your contribution is licensed under the Apache License 2.0.
