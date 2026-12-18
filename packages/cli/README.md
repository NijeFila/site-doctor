# @site-doctor/cli

The `site-doctor` command.

```sh
npm install --global @site-doctor/cli

site-doctor check example.com
site-doctor check example.com --email --selector google
site-doctor snapshot example.com --label "before move" --output before.json
site-doctor compare before.json after.json --intended addresses
site-doctor headers message.eml
site-doctor dmarc reports/*.xml.gz
site-doctor checks
```

Output formats: `--format text|json|markdown|html`. Languages: `--lang en|sr`. Exit codes: `0`
no problems, `1` problems at or above `--fail-on` (default `medium`) or regressions in a
comparison, `2` usage error, `3` incomplete scan or unreadable input. Run
`site-doctor <command> --help` for all options.

`--connect-to host=IP` sends requests for a hostname to a chosen public address, to check a new
server before DNS points to it. Reports made this way record the override.

API keys for PageSpeed Insights and the Chrome UX Report are read from
`SITE_DOCTOR_PAGESPEED_KEY` and `SITE_DOCTOR_CRUX_KEY`.

More: [README](https://github.com/NijeFila/site-doctor#readme). License: Apache-2.0.
