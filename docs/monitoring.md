# How monitoring measures availability

Monitoring answers one question: could a visitor load this address? The method is built to
avoid two common mistakes: calling a site down because the monitor itself had a problem, and
reporting a precise-looking percentage that rests on very few measurements.

## One probe

At each interval the server requests the monitored URL with GET, follows up to five
redirects (each one checked against the address policy), and reads at most 64 KiB of the
final response. Each attempt has an overall limit of 30 seconds, redirects included. The
result is:

- **up**: the final response has a status below 400, or a 4xx status the monitor lists as
  accepted (see below);
- **down**: a status of 400 or more that is not accepted, a redirect loop, or a failure that
  says something about the site: the name does not exist, the server refuses or times out, the TLS handshake fails,
  the name resolves to a private address;
- **unknown**: a failure that says something about us: our resolver timed out, the server was
  at its own capacity limit, the probe was cancelled during shutdown.

A `down` result is not recorded straight away. The probe is repeated after a short pause
(`SITE_DOCTOR_RETRY_DELAY_MS`, 10 seconds by default). If the second attempt succeeds, the
probe counts as up: one dropped connection is not an outage. If it fails too, the server asks
public resolvers (`SITE_DOCTOR_CANARY_RESOLVERS`) for the `com` delegation. If none of them
answers, our own connectivity is the likelier cause and the probe is recorded as `unknown`.
The canary uses DNS rather than fetching a well-known website, so it puts no load on anyone.

Every HTTPS monitor also has its certificate read every six hours. When 14 whole days or
fewer are left, a `certificate.expiring` event is sent once for that certificate.

Probes keep a steady rhythm: each run is scheduled one interval after the previous one was
due, so a 60-second monitor makes 60 probes an hour. A monitor that missed its turn (after a
restart, or a probe that ran long) starts again from that moment, with a small random delay
so that monitors catching up together do not all probe at once.

## Accepted statuses

Some pages are meant to answer with an error status. A site whose home page is behind a
password answers `401` to every visitor who has not signed in, and that is the site working.
Without help, the monitor would call it down and keep an incident open for ever.

A monitor can therefore list HTTP status codes in `acceptedStatuses`, up to 10 distinct codes
from 400 to 499. When the final response (after redirects) has one of them, the probe is
`up`. It is recorded with the real status code, for example 401, and no error, so the history
and the CSV export still show what the server answered. Everything else is unchanged: any
other 4xx is down, a 5xx is down and cannot be accepted (it means the server failed), and
timeouts, TLS errors and redirect loops are judged as before.

The list is a per-monitor setting. Editing it does not reset the monitor or close an open
incident, unlike a change of URL: the next probes use the new list, and an incident that was
open only because of a 401 resolves after the usual number of up probes.

## Incidents

An incident opens after `failThreshold` consecutive down probes (default 2) and resolves
after `recoverThreshold` consecutive up probes (default 2). With a 60-second interval, an
outage is reported after about two to two and a half minutes. There is at most one open
incident per monitor, enforced by the database, so a flapping site does not produce a burst
of notifications.

`unknown` probes neither extend nor break a streak.

Changing a monitor's URL starts it over: the state goes back to pending and an open incident
is resolved (with an `incident.resolved` event naming the old URL), so the new site's first
outage is reported. A probe that was running for the old URL when the change was made is
discarded.

Disabling a monitor also resolves its open incident and resets its state, because nobody is
watching the site any more; when it is enabled again, its first outage opens a new incident.
Deleting a monitor resolves the open incident first and sends the monitor's queued webhooks
right away, in order, so a receiver is not left with an incident that never ends. Sending
stops at the first webhook that fails, because nothing can retry it once the monitor is gone.
A probe that was running when a monitor was disabled or deleted is discarded.

## Maintenance windows

Probes keep running during a maintenance window and are recorded, but a failure during the
window never opens an incident and is not counted as downtime. A recovery during a window
still resolves an incident that was open before it began.

## Availability and coverage

Availability over a period is

```
up probes / (up probes + down probes)
```

Probes during maintenance and `unknown` probes are left out of both sides. Shown next to it is
**coverage**: the share of the probes that should have run in the period (period length
divided by the interval, minus maintenance) that produced an up or down verdict. A monitor
that was stopped for a week has 100 % availability over the few probes it made and low
coverage; the UI shows both, so the first number is not read without the second. When there
are no judged probes, availability is shown as "no data", not as 0 % or 100 %.

Raw probes are kept for 30 days and hourly aggregates for 400 days by default. Summaries for
24 hours, 7 and 30 days cover exactly that period: whole hours come from the aggregates and the
partial hours at either end from the raw probes. Once raw probes have been deleted, a partial
hour at the edge is counted whole.

## Deployment events

`POST /api/monitors/:id/events` with `kind: "deployment"` (or `dns-change`, `note`) puts a
marker on the timeline, so a slow-down or an outage can be lined up with the change that
preceded it. A deploy script can call it after each release.

## What it does not do

- Probes run from one place: the server. An outage that affects only some regions or
  networks may not be seen, and a local problem near the server may be seen although
  visitors are fine (the canary reduces but does not remove that).
- It checks one URL per monitor. It does not log in, follow user journeys or execute
  JavaScript, so a page that answers 200 with an error message inside counts as up.
- Timing is the time to the first byte from the server's location, not a page-load metric.
