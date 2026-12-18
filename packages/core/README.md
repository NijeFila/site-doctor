# @site-doctor/core

The Site Doctor engine: website, DNS, TLS and email-domain checks, the scan runner, report,
snapshot and comparison formats, and renderers for text, Markdown and HTML. It has no network
access of its own and no Node-specific code, so it runs in Node, browsers and workers. Network
requests go through a `NetworkAdapter`; use `@site-doctor/node` in Node.

```sh
npm install @site-doctor/core @site-doctor/node
```

```ts
import { builtinRegistry, runScan, formatReportText } from '@site-doctor/core';
import { createNodeAdapter } from '@site-doctor/node';

const net = createNodeAdapter();
const report = await runScan('example.com', net, { profile: 'site' }, builtinRegistry);
console.log(formatReportText(report));
net.close();
```

The email tools need no network and live in a separate entry point:

```ts
import { analyzeHeaders, analyzeDmarcReports } from '@site-doctor/core/mail';
```

Documentation: [architecture](https://github.com/NijeFila/site-doctor/blob/main/docs/architecture.md),
[check reference](https://github.com/NijeFila/site-doctor/blob/main/docs/checks.md),
[writing checks](https://github.com/NijeFila/site-doctor/blob/main/docs/writing-checks.md),
[formats](https://github.com/NijeFila/site-doctor/blob/main/docs/report-format.md).

License: Apache-2.0.
