# Security policy

## Reporting a vulnerability

Report vulnerabilities privately through GitHub: open the repository's **Security** tab and
choose **Report a vulnerability**. Please do not open a public issue for a security problem.

Include what you can of: the affected version, how to reproduce it (a request body, a
synthetic DNS or HTTP response, a crafted report file; never real credentials or someone
else's mail), what happens and what you expected. You will get an acknowledgement, and the fix
will be credited to you in the release notes unless you prefer otherwise.

Please test against your own installation. Do not probe instances run by other people.

## Supported versions

Security fixes are made for the latest 1.x release.

## What counts as a vulnerability

Site Doctor makes requests to addresses users enter and parses untrusted responses and
files, so these are in scope:

- any way to make the server or CLI connect to a private, loopback, link-local or otherwise
  non-public address, or to a port, scheme or method the policy does not allow, including
  through redirects, DNS answers, rebinding, IPv6 forms or webhooks;
- any way for an API user to choose request headers, bodies, methods or the destination
  address;
- a response, header block, DMARC report or archive that makes Site Doctor use memory or
  time far beyond the documented limits, read files, or resolve XML entities;
- script execution in the web interface or in an exported HTML report through content from a
  scanned site or an analysed file;
- reading another user's stored report without its link, or monitoring data without the
  admin token;
- the admin token, a webhook secret or an API key appearing in logs, reports or responses;
- email header or DMARC content leaving the browser.

These are not vulnerabilities, but are welcome as regular issues: a wrong verdict, a missed
misconfiguration, a false alarm, or a missing security header on a check's own advice page.
