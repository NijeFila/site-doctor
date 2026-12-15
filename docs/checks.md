# Check reference

Generated from the check registry by `node packages/core/scripts/check-docs.mjs`. Every check has the same
texts in English and Serbian; the English ones are shown. Outcome codes are stable: a code is
never reused for a different meaning. Texts in `{braces}` and the letter N are filled in from
the observation.

58 checks.

## Availability

### `http.reachability`: Website responds

Profiles: site

| Outcome | Summary |
| --- | --- |
| `ok` | The website answers with HTTP {status} at {finalUrl}. |
| `dns-nxdomain` | The name in {failedUrl} does not exist in DNS, so browsers cannot find the website. |
| `no-address` | The name in {failedUrl} exists, but has no IPv4 or IPv6 address, so browsers have nowhere to connect. |
| `dns-servfail` | DNS servers fail when asked for this name (SERVFAIL). Many visitors will not be able to open the website. |
| `private-address` | The name in {failedUrl} points to a private or reserved address, which cannot be reached from the internet. |
| `connection-refused` | The server at {failedUrl} refused the connection. Nothing is accepting web traffic there. |
| `timeout` | The server at {failedUrl} did not answer in time. |
| `tls-error` | The secure connection to {failedUrl} failed ({detail}). Browsers will show a security warning instead of the website. |
| `connection-failed` | The connection to {failedUrl} broke before a response arrived. |
| `not-measured` | Site Doctor could not complete the measurement on its side, so this says nothing about your website. |
| `redirect-loop` | The redirects go in a circle and never reach a page. Browsers give up with a “too many redirects” error. |
| `too-many-redirects` | After N redirects there was still no page. Browsers stop following redirects before that. |
| `invalid-redirect` | A redirect points to an address that cannot be followed: “{location}”. |
| `bot-challenge` | A bot-protection service answered with a challenge page instead of the website. Real visitors may see the site normally; automated tools, including some search and AI crawlers, see the challenge. |
| `auth-required` | The website asks for a login (HTTP {status}) before showing anything. |
| `forbidden` | The server refused our request (HTTP 403). Some servers and firewalls block automated tools while letting browsers through, so visitors may not be affected. |
| `rate-limited` | The server asked us to slow down (HTTP 429), so we could not see the page. |
| `not-found` | The address ends on a “not found” page (HTTP {status}) at {finalUrl}. |
| `client-error` | The server rejected the request with HTTP {status}. |
| `server-error` | The server reports an internal error (HTTP {status}). Visitors see an error page. |
| `unexpected-status` | The server answered with an unusual status, HTTP {status}. |

Limitations: Measured once, from the location where Site Doctor runs. Visitors elsewhere may see something different.

### `http.redirects`: Redirects

Profiles: site

| Outcome | Summary |
| --- | --- |
| `none` | The address opens directly, without redirects. |
| `short-chain` | Visitors reach {finalUrl} after N redirects. |
| `long-chain` | Visitors pass through N redirects before reaching a page. Each one costs a round trip to the server. |
| `downgrade` | The redirect chain goes from HTTPS back to plain HTTP at some point, so part of the journey is unencrypted. |
| `no-complete-chain` | The redirects did not end at a page, so their quality cannot be judged. See “Website responds”. |

### `http.https-redirect`: HTTP visitors are sent to HTTPS

Profiles: site

| Outcome | Summary |
| --- | --- |
| `redirects` | Plain HTTP requests are redirected to {finalUrl}. |
| `temporary` | HTTP requests reach HTTPS, but through a temporary redirect (HTTP {firstStatus}). |
| `indirect` | HTTP requests reach HTTPS only after N redirects; the first one stays on HTTP. |
| `no-redirect` | The website is served over plain HTTP at {finalUrl} without moving visitors to HTTPS. Anything they send or receive there is unencrypted. |
| `port-closed` | Nothing answers on plain HTTP (port 80). Modern browsers try HTTPS first, but old links, some apps and command-line tools that use http:// will fail. |
| `broken-redirect` | The redirects from plain HTTP loop or break before reaching a page. |
| `not-measured` | The plain HTTP address could not be checked. If the website itself is unreachable, that is reported separately. |

### `http.host-variants`: With and without www

Profiles: site

| Outcome | Summary |
| --- | --- |
| `consistent` | {other} leads to the same website, so visitors arrive at one address either way. |
| `variant-missing` | {other} has no address in DNS. Visitors who type it get an error. |
| `variant-tls-error` | {other} has a certificate problem, so visitors who type it see a security warning. |
| `variant-unreachable` | {other} has a DNS record but does not respond. |
| `variant-error` | {other} answers with an error (HTTP {status}). |
| `duplicate` | {other} shows the website at {otherFinalUrl} without redirecting to {finalUrl}. The same pages exist at two addresses. |
| `not-www-pair` | {hostname} is neither the bare domain nor its www name, so there is no counterpart to compare. |
| `not-measured` | {other} could not be checked this time. |

## HTTPS certificate

### `tls.certificate-trust`: Certificate is trusted

Profiles: site

| Outcome | Summary |
| --- | --- |
| `trusted` | Browsers trust the certificate. It was issued by {issuer}. |
| `see-validity` | The certificate is outside its validity period. See “Certificate expiry” for the dates. |
| `self-signed` | The certificate is self-signed, so no browser trusts it. Visitors see a full-page security warning. |
| `revoked` | The certificate authority has revoked this certificate. |
| `incomplete-chain` | The server sends its certificate without the intermediate certificate that links it to a trusted root. Desktop browsers often repair this on their own; many phones, apps, payment and API clients, and crawlers fail instead. |
| `untrusted-issuer` | The certificate chain ends at an issuer browsers do not trust ({issuer}). |
| `untrusted` | The certificate could not be verified ({error}). Browsers will show a security warning. |
| `handshake-failed` | {hostname} accepts connections on port 443, but the secure handshake fails, so browsers cannot open the HTTPS site. |
| `no-https` | Nothing answers on port 443 for {hostname}, so the website has no HTTPS version. |
| `no-certificate` | No certificate could be read. See “Certificate is trusted” for the reason. |
| `not-measured` | The TLS handshake could not be completed on our side, so this says nothing about your certificate. |
| `unreachable` | The server could not be reached, so there is no certificate to inspect. See “Website responds”. |

Limitations: Trust is judged against the root certificates bundled with Node.js (Mozilla’s list). Very old devices may trust fewer roots.

### `tls.hostname`: Certificate matches the address

Profiles: site

| Outcome | Summary |
| --- | --- |
| `covered` | The certificate is valid for {hostname}. |
| `mismatch` | The certificate is not valid for {hostname}; it covers {names}. Browsers show a security warning. |
| `no-certificate` | No certificate could be read. See “Certificate is trusted” for the reason. |
| `not-measured` | The TLS handshake could not be completed on our side, so this says nothing about your certificate. |
| `unreachable` | The server could not be reached, so there is no certificate to inspect. See “Website responds”. |

### `tls.expiry`: Certificate expiry

Profiles: site

| Outcome | Summary |
| --- | --- |
| `valid` | The certificate is valid until {notAfter} (less than two hours from now). |
| `expires-soon` | The certificate expires on {notAfter}, in less than two hours. Automatic renewal normally happens earlier, so it may not be working. |
| `expires-very-soon` | The certificate expires in less than two hours. After that, visitors see a security warning. |
| `expired` | The certificate expired on {notAfter}. Visitors see a security warning instead of the website. |
| `not-yet-valid` | The certificate only becomes valid on {notBefore}. Until then browsers reject it. |
| `no-certificate` | No certificate could be read. See “Certificate is trusted” for the reason. |
| `not-measured` | The TLS handshake could not be completed on our side, so this says nothing about your certificate. |
| `unreachable` | The server could not be reached, so there is no certificate to inspect. See “Website responds”. |

### `tls.certificate-details`: Certificate key and signature

Profiles: site

| Outcome | Summary |
| --- | --- |
| `ok` | The certificate key ({key}) and its signature algorithm are current. |
| `weak-key` | The certificate key ({key}) is too short to be considered secure. |
| `weak-signature` | The certificate is signed with {signature}, an algorithm browsers no longer accept. |
| `no-certificate` | No certificate could be read. See “Certificate is trusted” for the reason. |
| `not-measured` | The TLS handshake could not be completed on our side, so this says nothing about your certificate. |
| `unreachable` | The server could not be reached, so there is no certificate to inspect. See “Website responds”. |

### `tls.protocol`: TLS version

Profiles: site

| Outcome | Summary |
| --- | --- |
| `modern` | The connection uses {protocol}. |
| `legacy` | The connection uses {protocol}, an outdated version that current browsers refuse. |
| `unknown` | The TLS version could not be determined. |
| `no-certificate` | No certificate could be read. See “Certificate is trusted” for the reason. |
| `not-measured` | The TLS handshake could not be completed on our side, so this says nothing about your certificate. |
| `unreachable` | The server could not be reached, so there is no certificate to inspect. See “Website responds”. |

Limitations: Shows the version negotiated with a client that supports TLS 1.2 and 1.3. Whether the server also accepts older versions is not tested.

## DNS

### `dns.addresses`: IP addresses

Profiles: site

| Outcome | Summary |
| --- | --- |
| `dual-stack` | {hostname} has IPv4 ({ipv4}) and IPv6 ({ipv6}) addresses. |
| `ipv4-only` | {hostname} has an IPv4 address ({ipv4}) and no IPv6 address. That works for everyone today; IPv6 is optional. |
| `ipv6-only` | {hostname} has only IPv6 addresses. Visitors on networks without IPv6, still a large share, cannot reach it. |
| `non-public` | {hostname} points to addresses that are not reachable from the internet: {nonPublic}. |
| `apex-cname` | The domain itself ({hostname}) is a CNAME. DNS does not allow a CNAME next to the SOA and NS records every domain has, so mail and other records can break. |
| `no-addresses` | No addresses were found. “Website responds” explains what that means for visitors. |
| `not-measured` | The resolver did not answer, so the addresses could not be looked up. |

Limitations: Answers come from recursive resolvers, which cache records for their TTL. A change you just made may not show yet.

### `dns.nameservers`: Nameservers

Profiles: site, email

| Outcome | Summary |
| --- | --- |
| `ok` | {zone} is served by 1 nameservers: {nameservers}. |
| `single` | {zone} has only one nameserver ({nameservers}). If it goes down, the whole domain, website and mail included, stops resolving. |
| `same-network` | All nameservers sit in one network ({network}). An outage there takes the whole domain offline. |
| `some-unresolvable` | These nameservers have no address and cannot be asked anything: {unresolved}. Resolvers that try them first answer slower or fail. |
| `unresolvable` | None of the nameservers of {zone} has an address, so nothing in the domain can be resolved. |
| `nxdomain` | {zone} does not exist in DNS. It may be unregistered, expired, or suspended by the registry. |
| `servfail` | Resolvers fail when asked about {zone} (SERVFAIL). The usual causes are nameservers that do not answer or a broken DNSSEC setup. |
| `no-ns` | No nameserver records were returned for {zone} ({rcode}). |
| `no-zone` | This name is not under a public suffix, so it has no registered zone to check. |
| `not-measured` | The resolver did not answer, so the nameservers could not be looked up. |

Limitations: Answers come from recursive resolvers, which cache records for their TTL. A change you just made may not show yet.

### `dns.delegation`: Delegation and nameserver consistency

Profiles: site, email

| Outcome | Summary |
| --- | --- |
| `consistent` | The {parent} registry and the domain’s own nameservers agree on the nameserver list, and every nameserver answers authoritatively. |
| `lame` | These nameservers are listed for the domain but do not answer for it with authority: {lame}. Resolvers that pick them get errors or delays. |
| `mismatch` | The registry lists {parentNs}, but the domain’s nameservers list {childNs}. Resolvers may use either set. |
| `serial-mismatch` | The nameservers report different zone versions (SOA serials {serials}). Some may be serving outdated records. |
| `servers-unreachable` | None of the nameservers answered our direct queries, although resolvers reach them. They may filter queries from our network. |
| `parent-unreachable` | The {parent} registry servers could not be asked, so the delegation could not be compared. |
| `no-nameservers` | There is no nameserver list to compare. See “Nameservers”. |
| `not-measured` | The nameservers could not be looked up this time. |

Limitations: Each nameserver is asked once, over IPv4 when it has an IPv4 address. Problems that only appear over IPv6 or intermittently can be missed.

### `dns.soa`: Zone timers (SOA)

Profiles: site, email

| Outcome | Summary |
| --- | --- |
| `ok` | The SOA record of {zone} uses sensible timers. |
| `negative-ttl-long` | Resolvers remember that a name does not exist for {negativeHours} hours (negative TTL {negativeTtl} s). A record you add can stay invisible that long to anyone who asked before. |
| `expire-short` | Secondary nameservers stop answering after {expire} seconds without reaching the primary. A short outage of the primary can take the domain down. |
| `no-soa` | No SOA record was returned. See “Nameservers”. |
| `no-zone` | This name is not under a public suffix, so it has no registered zone to check. |
| `not-measured` | The SOA record could not be looked up this time. |

### `dns.caa`: Certificate authority restrictions (CAA)

Profiles: site

| Outcome | Summary |
| --- | --- |
| `none` | No CAA records: any public certificate authority may issue certificates for this name. CAA is optional. |
| `authorized` | CAA allows {allowed}, which includes the authority that issued the current certificate. |
| `present` | CAA records limit issuance to {allowed}. |
| `issuer-not-authorized` | CAA allows only {allowed}, but the current certificate comes from {issuer}. The next renewal from that authority will be refused. |
| `issuance-forbidden` | CAA forbids every certificate authority from issuing certificates. Renewals will fail. |
| `unknown-critical` | CAA contains a critical tag certificate authorities do not understand ({tags}). They must refuse to issue. |
| `lookup-fails` | CAA lookups for {name} fail. Certificate authorities treat that as a refusal, so issuing and renewing certificates fails. |
| `no-zone` | This name is not under a public suffix. |
| `not-measured` | CAA records could not be looked up this time. |

Limitations: The current certificate’s issuer is matched to a CAA name from a table of common authorities; for others the match is not judged.

### `dns.dnssec`: DNSSEC

Profiles: site, email

| Outcome | Summary |
| --- | --- |
| `validated` | {zone} is signed with DNSSEC and validates, so resolvers can detect forged answers. |
| `unsigned` | {zone} is not signed with DNSSEC. That is common and optional; signing protects visitors against forged DNS answers if your DNS provider supports it. |
| `not-delegated` | The zone publishes DNSSEC keys, but the registry has no DS record for it, so validation is not active. |
| `bogus` | DNSSEC validation fails for this domain. Validating resolvers, used by a large share of internet users, refuse to answer at all: website and mail become unreachable for them. |
| `weak-algorithm` | The zone is signed with an outdated algorithm ({algorithms}). |
| `not-validated` | A DS record exists, but the resolver did not confirm the signatures, although it validates other zones. |
| `resolver-not-validating` | The zone appears signed, but the resolver used for this check does not validate DNSSEC, so the result cannot be confirmed. |
| `servfail` | The resolver failed for this domain even with validation turned off, so the problem is not DNSSEC. See “Nameservers”. |
| `no-zone` | This name is not under a public suffix. |
| `not-measured` | DNSSEC records could not be looked up this time. |

Limitations: Validation is judged by the configured resolver. DS and DNSKEY records are compared by algorithm, not cryptographically verified here.

### `dns.propagation`: Same answer from public resolvers

Profiles: site, email

| Outcome | Summary |
| --- | --- |
| `consistent` | {resolvers} all return the same {type} records for {name}. |
| `varies` | Public resolvers return different addresses for {name}. That is normal for sites behind a CDN or geographic DNS. |
| `partial` | Some resolvers find {type} records for {name} and others do not. A recent change may still be spreading, or one of the nameservers answers differently. |
| `different` | Resolvers disagree about the {type} records of {name}. Mail may be delivered to different servers depending on the sender. |
| `disabled` | Comparison across public resolvers is turned off in this installation. |
| `not-measured` | Too few public resolvers answered to compare. |

Limitations: A handful of public resolvers are compared. Other resolvers may still hold older answers until their cached copy expires.

## Domain registration

### `domain.registration`: Domain registration

Profiles: site, email

| Outcome | Summary |
| --- | --- |
| `active` | {zone} is registered with {registrar} until {expires} (N days). |
| `active-no-date` | {zone} is registered. The registry does not publish an expiry date. |
| `expires-soon` | {zone} expires on {expires}, in N days. |
| `expires-very-soon` | {zone} expires in N days. When it lapses, the website and email stop working. |
| `expired` | {zone} expired on {expires}. |
| `grace-period` | {zone} passed its expiry date and is in the renewal grace period. |
| `on-hold` | {zone} is on hold at the registry. It is removed from DNS, so the website and email do not work. |
| `pending-delete` | {zone} is being deleted by the registry ({statuses}). |
| `not-found` | The registry’s RDAP service ({server}) has no record of {zone}. |
| `no-rdap` | The registry for .{tld} does not offer RDAP, so registration data cannot be read automatically. |
| `no-zone` | This name is not under a public suffix. |
| `not-measured` | The registry’s RDAP service could not be reached this time. |

Limitations: Registration data comes from the registry’s RDAP service. Registries may redact or delay it, and expiry dates often move forward only when the registrar renews.

## Email

### `email.mx`: Mail servers (MX)

Profiles: email

| Outcome | Summary |
| --- | --- |
| `ok` | Mail for {domain} goes to {exchanges}, and each server has an address. |
| `null-mx` | {domain} publishes a “null MX”: it states that it accepts no email. Senders get an immediate, clear rejection. |
| `null-mx-mixed` | The domain publishes a null MX (accepts no mail) together with regular MX records. Senders cannot tell which applies. |
| `implicit` | {domain} has no MX record. Senders then try to deliver to the website’s address, which usually does not run a mail server. |
| `none` | {domain} has no MX record and no address, so it cannot receive email. |
| `ip-literal` | An MX record contains an IP address ({literals}) instead of a hostname. Mail servers do not accept that. |
| `unresolvable` | None of the mail servers ({unresolved}) has an address. Incoming mail cannot be delivered. |
| `non-public` | Mail servers point to private addresses ({nonPublic}), which senders on the internet cannot reach. |
| `some-unresolvable` | Some mail servers have no address: {unresolved}. Senders skip them, which can delay mail. |
| `alias` | Some MX records point to aliases (CNAMEs): {aliases}. The standard forbids that; most senders cope, some do not. |
| `nxdomain` | {domain} does not exist in DNS, so it cannot receive email. |
| `servfail` | DNS lookups for {domain} fail (SERVFAIL). Senders will queue and eventually bounce mail. |
| `not-measured` | The DNS lookup did not complete on our side, so this says nothing about your domain. |

Limitations: Only DNS is checked. Whether the mail servers accept connections or deliver to the inbox is not tested.

### `email.spf`: SPF (authorized senders)

Profiles: email

| Outcome | Summary |
| --- | --- |
| `strict` | SPF lists the authorized senders and tells receivers to reject others (-all). It uses N of the 10 allowed DNS lookups. |
| `ok` | SPF lists the authorized senders and marks others as suspicious (~all). It uses N of the 10 allowed DNS lookups. With DMARC enforcing, this is enough. |
| `missing` | {domain} has no SPF record. Receivers cannot tell your servers from impostors, and Gmail, Yahoo and others filter or reject such mail. |
| `missing-no-mail` | This domain accepts no mail and has no SPF record, so nothing stops others from sending mail in its name. |
| `multiple` | The domain publishes more than one SPF record. Receivers treat that as an error (permerror) and SPF stops working entirely. |
| `syntax` | The SPF record has errors: {errors}. Receivers treat the whole record as invalid. |
| `include-missing` | SPF includes {missing}, which has no SPF record. Receivers treat that as an error and SPF fails. |
| `too-many-lookups` | SPF needs N DNS lookups; the limit is 10. Receivers stop at the limit and treat SPF as an error, so legitimate mail can fail. |
| `void-lookups` | Several names in the SPF record return no data. Receivers allow two such empty lookups before treating SPF as an error. |
| `pass-all` | The SPF record ends with +all, which authorizes every server on the internet to send as your domain. |
| `no-mail-not-strict` | This domain accepts no mail, yet its SPF record authorizes senders. Receivers may reject mail from domains without a mail server anyway. |
| `neutral-all` | The SPF record ends with ?all, which tells receivers nothing about unlisted servers. It offers no protection. |
| `no-all` | The SPF record does not say what to do with unlisted servers, so they get a neutral result. |
| `ptr` | The SPF record uses the ptr mechanism, which is deprecated, slow, and ignored by some receivers. |
| `near-limit` | SPF uses N of the 10 allowed DNS lookups. One more included service can push it over the limit. |
| `not-measured` | The DNS lookup did not complete on our side, so this says nothing about your domain. |

Limitations: SPF is read and its DNS lookups are counted. Whether your real sending servers are covered can only be confirmed from a received message.

### `email.dmarc`: DMARC policy

Profiles: email

| Outcome | Summary |
| --- | --- |
| `reject` | DMARC tells receivers to reject mail that fails authentication ({name}). |
| `quarantine` | DMARC tells receivers to put mail that fails authentication in spam ({name}). |
| `missing` | {domain} has no DMARC record. Receivers have no instruction for mail that fakes your address, and large providers expect DMARC from senders. |
| `missing-no-mail` | This domain accepts no mail and has no DMARC record, so nothing tells receivers to reject mail forged in its name. |
| `multiple` | More than one DMARC record is published. Receivers then ignore DMARC completely. |
| `invalid` | The DMARC record is invalid: {errors}. Receivers ignore it. |
| `policy-none` | DMARC is in monitoring mode (p=none): you receive reports, but receivers still deliver mail that fakes your domain. |
| `none-no-mail` | This domain accepts no mail but its DMARC policy is p=none, so forged mail is still delivered. |
| `external-unauthorized` | Reports are sent to {unauthorized}, which has not published permission to receive them. Receivers will skip those reports. |
| `partial` | The policy applies to only N% of failing mail (pct=N). |
| `no-reports` | The policy is enforced, but no report address (rua) is set, so you will not see who sends mail as your domain. |
| `not-measured` | The DNS lookup did not complete on our side, so this says nothing about your domain. |

Limitations: The record is read with the RFC 7489 rules (the domain, then its organizational domain). Receivers that already use the newer DMARCbis lookup can find a different record in unusual setups.

### `email.dkim`: DKIM keys

Profiles: email

| Outcome | Summary |
| --- | --- |
| `ok` | The DKIM key for selector {selectors} is published and strong enough. |
| `no-selector` | DKIM keys live under a name chosen by the mail provider (the selector), and DNS offers no way to list them. Without a selector there is nothing to look up. |
| `not-found` | No DKIM key exists for selector “{selector}”. Mail signed with it fails DKIM. |
| `too-weak` | The key for selector “{selector}” is only {bits} bits. Receivers reject signatures from keys this short. |
| `weak` | The key for selector “{selector}” is {bits} bits. It still works, but 2048 bits is the current recommendation. |
| `testing` | The key for selector “{selector}” is marked as testing (t=y), so receivers may ignore DKIM failures. |
| `revoked` | The key for selector “{selector}” is revoked (empty p=). Mail signed with it fails DKIM. That is fine for a retired selector. |
| `invalid` | The DKIM record for selector “{selector}” cannot be used: {detail}. |
| `not-measured` | The DNS lookup did not complete on our side, so this says nothing about your domain. |

Limitations: This shows the published public key only. Whether your mail is actually signed with it, and whether signatures verify, can only be seen in a received message (use the header analyzer).

### `email.mta-sts`: MTA-STS (encrypted mail delivery)

Profiles: email

| Outcome | Summary |
| --- | --- |
| `enforce` | MTA-STS is enforced: sending servers that support it deliver only over verified, encrypted connections. |
| `not-configured` | MTA-STS is not set up. It is optional; it stops attackers from downgrading mail delivery to unencrypted connections. |
| `testing` | MTA-STS is in testing mode: failures are reported, but mail is still delivered without protection. |
| `mode-none` | The MTA-STS policy is set to mode: none, which turns it off. |
| `mx-mismatch` | The policy is enforced but does not cover {uncovered}. Senders that honor MTA-STS refuse to deliver to that server. |
| `mx-mismatch-testing` | The policy does not cover {uncovered}. In testing mode this only produces reports; in enforce mode it would block delivery. |
| `policy-unreachable` | The TXT record announces MTA-STS, but the policy file could not be fetched ({reason}). Senders ignore MTA-STS until it can be. |
| `policy-invalid` | The MTA-STS policy file has errors: {errors}. |
| `multiple-txt` | More than one _mta-sts TXT record exists; senders then ignore MTA-STS. |
| `txt-invalid` | The _mta-sts TXT record has no id= value. |
| `no-mail` | The domain has no working MX records, so MTA-STS does not apply. |
| `not-measured` | The DNS lookup did not complete on our side, so this says nothing about your domain. |

### `email.tls-rpt`: TLS reporting (TLS-RPT)

Profiles: email

| Outcome | Summary |
| --- | --- |
| `configured` | TLS delivery reports are sent to {rua}. |
| `not-configured` | TLS reporting is not set up. It is optional and mostly useful together with MTA-STS. |
| `missing-with-mta-sts` | MTA-STS is set up without TLS reporting, so you will not hear about delivery failures it causes. |
| `multiple` | More than one TLS-RPT record exists; senders may ignore them. |
| `invalid` | The TLS-RPT record has no valid rua= destination. |
| `no-mail` | The domain has no working MX records, so TLS reporting does not apply. |
| `not-measured` | The DNS lookup did not complete on our side, so this says nothing about your domain. |

## Search engines

### `seo.indexability`: Search engines may index the page

Profiles: site

| Outcome | Summary |
| --- | --- |
| `indexable` | Nothing stops search engines from indexing {url}. |
| `noindex` | The page asks search engines not to index it ({sources}). It will drop out of search results. |
| `blocked-by-robots` | robots.txt forbids Googlebot to fetch {url} (line {line}: {rule}). Search engines cannot read the page. |
| `robots-unknown` | Whether crawlers may fetch the page depends on robots.txt, which could not be read. See “robots.txt”. |
| `no-page` | The page could not be loaded, so it could not be inspected. See “Website responds”. |
| `not-html` | The address does not return an HTML page, so there is nothing to inspect here. |
| `bot-challenge` | A bot-protection page answered instead of the site, so the real page could not be inspected. |

Limitations: Based on the HTML the server sends, without running JavaScript. Content added by scripts is not seen here. Indexing is never guaranteed: search engines decide what to index and how to rank it.

### `seo.title`: Page title

Profiles: site

| Outcome | Summary |
| --- | --- |
| `ok` | The page title is “{title}” (N characters). |
| `missing` | The page has no title. Search results and browser tabs will show the address or a made-up title instead. |
| `multiple` | The page has N <title> elements. Browsers and search engines use only the first. |
| `long` | The title is N characters long; search results cut it off at around 60. |
| `short` | The title “{title}” is very short and says little about the page. |
| `no-page` | The page could not be loaded, so it could not be inspected. See “Website responds”. |
| `not-html` | The address does not return an HTML page, so there is nothing to inspect here. |
| `bot-challenge` | A bot-protection page answered instead of the site, so the real page could not be inspected. |

Limitations: Based on the HTML the server sends, without running JavaScript. Content added by scripts is not seen here.

### `seo.meta-description`: Meta description

Profiles: site

| Outcome | Summary |
| --- | --- |
| `ok` | The page has a meta description (N characters). |
| `missing` | The page has no meta description, so search engines pick a snippet from the page text. |
| `empty` | The meta description is empty. |
| `multiple` | The page has more than one meta description. |
| `no-page` | The page could not be loaded, so it could not be inspected. See “Website responds”. |
| `not-html` | The address does not return an HTML page, so there is nothing to inspect here. |
| `bot-challenge` | A bot-protection page answered instead of the site, so the real page could not be inspected. |

Limitations: Based on the HTML the server sends, without running JavaScript. Content added by scripts is not seen here. Search engines often write their own snippet instead of using the description.

### `seo.canonical`: Canonical address

Profiles: site

| Outcome | Summary |
| --- | --- |
| `none` | The page does not name a canonical address. That is optional; search engines then pick one themselves. |
| `self` | The canonical address points to the page itself. |
| `invalid` | The canonical address cannot be parsed as a URL. |
| `conflicting` | The page names several different canonical addresses ({canonicals}). Search engines then ignore all of them. |
| `outside-head` | The canonical tag ends up in the page body, where search engines ignore it. An element before it in <head> made the browser close the head early. |
| `insecure` | The page is served over HTTPS but its canonical address is HTTP ({canonical}). |
| `other-site` | The canonical address is on another site ({canonical}). Search engines will credit that site instead of this one. |
| `target-error` | The canonical address {canonical} does not load (HTTP {status}). |
| `target-redirects` | The canonical address redirects to {finalTarget}. |
| `target-noindex` | The canonical address points to a page that forbids indexing, which sends search engines conflicting signals. |
| `points-elsewhere` | This page names {canonical} as its canonical address, so search engines will usually index that page instead of this one. |
| `no-page` | The page could not be loaded, so it could not be inspected. See “Website responds”. |
| `not-html` | The address does not return an HTML page, so there is nothing to inspect here. |
| `bot-challenge` | A bot-protection page answered instead of the site, so the real page could not be inspected. |

Limitations: Based on the HTML the server sends, without running JavaScript. Content added by scripts is not seen here.

### `seo.hreflang`: Language versions (hreflang)

Profiles: site

| Outcome | Summary |
| --- | --- |
| `ok` | The page lists N language versions, and the checked versions link back. |
| `none` | The page does not declare language versions. That only matters for multilingual sites. |
| `invalid-code` | These hreflang values are not valid language codes: {codes}. |
| `duplicate` | The same language code points to different pages: {codes}. |
| `relative` | Some hreflang links use relative addresses; search engines expect absolute ones. |
| `no-self` | The language versions do not include this page itself. |
| `no-return` | These language versions do not link back to this page: {urls}. Without return links search engines may ignore the pairing. |
| `no-page` | The page could not be loaded, so it could not be inspected. See “Website responds”. |
| `not-html` | The address does not return an HTML page, so there is nothing to inspect here. |
| `bot-challenge` | A bot-protection page answered instead of the site, so the real page could not be inspected. |

Limitations: Based on the HTML the server sends, without running JavaScript. Content added by scripts is not seen here. Up to three alternate pages are checked for return links.

### `seo.headings`: Main heading

Profiles: site

| Outcome | Summary |
| --- | --- |
| `ok` | The page has a main heading: “{h1}”. |
| `no-h1` | The page has no <h1> heading. Screen readers and search engines use it to understand the page’s topic. |
| `empty-h1` | The <h1> heading is empty, or contains only an image without text. |
| `no-page` | The page could not be loaded, so it could not be inspected. See “Website responds”. |
| `not-html` | The address does not return an HTML page, so there is nothing to inspect here. |
| `bot-challenge` | A bot-protection page answered instead of the site, so the real page could not be inspected. |

Limitations: Based on the HTML the server sends, without running JavaScript. Content added by scripts is not seen here.

### `seo.language`: Page language

Profiles: site

| Outcome | Summary |
| --- | --- |
| `ok` | The page declares its language as “{lang}”. |
| `missing` | The page does not declare its language. Screen readers may read it with the wrong pronunciation, and browsers may offer needless translation. |
| `invalid` | “{lang}” is not a valid language tag. |
| `no-page` | The page could not be loaded, so it could not be inspected. See “Website responds”. |
| `not-html` | The address does not return an HTML page, so there is nothing to inspect here. |
| `bot-challenge` | A bot-protection page answered instead of the site, so the real page could not be inspected. |

Limitations: Based on the HTML the server sends, without running JavaScript. Content added by scripts is not seen here.

### `seo.social-preview`: Link preview (Open Graph)

Profiles: site

| Outcome | Summary |
| --- | --- |
| `complete` | The page has the Open Graph tags social networks and chat apps use for link previews. |
| `missing` | The page has no Open Graph title or image, so shared links show a plain address or a guessed preview. |
| `image-relative` | og:image uses a relative address, which most apps cannot load. |
| `incomplete` | Some Open Graph tags are missing: {missing}. |
| `no-page` | The page could not be loaded, so it could not be inspected. See “Website responds”. |
| `not-html` | The address does not return an HTML page, so there is nothing to inspect here. |
| `bot-challenge` | A bot-protection page answered instead of the site, so the real page could not be inspected. |

Limitations: Based on the HTML the server sends, without running JavaScript. Content added by scripts is not seen here. The preview image itself is not downloaded.

### `seo.structured-data`: Structured data

Profiles: site

| Outcome | Summary |
| --- | --- |
| `present` | The page contains structured data ({types}). |
| `none` | The page has no structured data. It is optional; it can make the page eligible for rich results. |
| `invalid-json` | N JSON-LD block(s) contain invalid JSON. Search engines ignore them entirely. |
| `no-page` | The page could not be loaded, so it could not be inspected. See “Website responds”. |
| `not-html` | The address does not return an HTML page, so there is nothing to inspect here. |
| `bot-challenge` | A bot-protection page answered instead of the site, so the real page could not be inspected. |

Limitations: Based on the HTML the server sends, without running JavaScript. Content added by scripts is not seen here. JSON-LD is checked for valid JSON and its types are listed. It is not validated against schema.org or search engine rich result rules.

### `seo.robots-txt`: robots.txt

Profiles: site

| Outcome | Summary |
| --- | --- |
| `ok` | robots.txt is readable: N group(s) of rules, N sitemap(s) declared. |
| `none` | There is no robots.txt (HTTP 404). Crawlers then assume everything may be fetched, which is fine. |
| `forbidden` | robots.txt answers HTTP {status}. Crawlers treat that as “no restrictions”, which may not be what you intend. |
| `server-error` | robots.txt returns a server error or cannot be reached. Crawlers then assume the whole site is off limits and stop crawling it. |
| `html-instead` | robots.txt returns an HTML page instead of a text file, often the homepage or an error page. Crawlers find no valid rules in it. |
| `too-large` | robots.txt is larger than 500 KiB; crawlers ignore everything after that point. |
| `syntax` | Some lines in robots.txt cannot be understood by crawlers: {lines}. |
| `not-measured` | robots.txt could not be fetched on our side this time. |
| `no-page` | The website could not be reached, so robots.txt could not be read either. See “Website responds”. |
| `refused` | Bot protection or a firewall turned Site Doctor away, here and on the start page, so robots.txt could not be read as crawlers see it. |

### `seo.sitemap`: XML sitemap

Profiles: site

| Outcome | Summary |
| --- | --- |
| `ok` | The sitemap is valid. It lists N URLs. |
| `ok-undeclared` | A valid sitemap exists at the default address, but robots.txt does not mention it. It lists N URLs. |
| `none` | No sitemap was found. Small, well-linked sites do not need one; it helps search engines find pages on larger sites. |
| `unreadable` | The sitemap could not be read: {problems}. |
| `too-large` | The sitemap is larger than the inspection limit, so it was not checked. |
| `invalid-entries` | The sitemap contains entries search engines reject (relative addresses or more than 50,000 URLs in one file). |
| `empty` | The sitemap contains no URLs. |
| `sample-problems` | Some URLs listed in the sitemap redirect, fail or forbid indexing: {samples}. |
| `cross-host` | The sitemap lists URLs on another host. Search engines ignore those unless that host vouches for this sitemap. |
| `minor` | The sitemap works but has small issues: {problems}. |
| `not-measured` | robots.txt could not be read, so sitemaps could not be located. |
| `no-page` | The website could not be reached, so its sitemap could not be checked. See “Website responds”. |
| `refused` | The server refused Site Doctor's request for the sitemap ({refused}). Search engines may be treated differently, so this is not a verdict. |

Limitations: Up to three sitemap files and five listed URLs are checked; this is a sample, not a crawl.

### `seo.important-urls`: Selected pages

Profiles: site

| Outcome | Summary |
| --- | --- |
| `ok` | All N selected pages load and may be indexed. |
| `errors` | N of the N selected pages do not load. |
| `noindex` | N of the selected pages forbid indexing. |
| `none-selected` | No additional pages were selected. |

Limitations: Based on the HTML the server sends, without running JavaScript. Content added by scripts is not seen here. Only pages on the same domain are checked, at most ten.

## Crawler access

### `crawlers.search-engines`: Search engine crawlers

Profiles: site

| Outcome | Summary |
| --- | --- |
| `allowed` | Googlebot, Bingbot and Applebot may fetch the page according to robots.txt. |
| `blocked` | robots.txt blocks {blocked} from the page. Blocked pages drop out of search results or appear without a description. |
| `partly-blocked` | robots.txt blocks {blocked}. Google and Bing may crawl the page. |
| `not-measured` | robots.txt could not be read on our side, so access could not be evaluated. |
| `no-page` | The website could not be reached, so robots.txt could not be read either. See “Website responds”. |

Limitations: Site Doctor fetches pages as itself and never pretends to be a crawler. Firewalls, CDNs or bot protection that treat crawlers by user agent or IP address may show them something different.

### `crawlers.ai-search`: AI search crawlers

Profiles: site

| Outcome | Summary |
| --- | --- |
| `allowed` | Crawlers that index pages for AI search answers (OpenAI, Anthropic, Perplexity) may fetch the page. |
| `blocked` | robots.txt blocks {blocked}. Those services cannot read the page to show or cite it in their answers. |
| `not-measured` | robots.txt could not be read on our side, so access could not be evaluated. |
| `no-page` | The website could not be reached, so robots.txt could not be read either. See “Website responds”. |

Limitations: Site Doctor fetches pages as itself and never pretends to be a crawler. Firewalls, CDNs or bot protection that treat crawlers by user agent or IP address may show them something different. Being accessible does not mean a service will use, cite or recommend the site.

### `crawlers.ai-training`: AI training crawlers

Profiles: site

| Outcome | Summary |
| --- | --- |
| `allowed` | robots.txt allows all listed training crawlers and training-use tokens. Whether to allow them is your choice. |
| `blocked` | robots.txt blocks all listed training crawlers and training-use tokens. Whether to allow them is your choice. |
| `mixed` | robots.txt blocks {blocked} and allows {allowed}. Whether to allow them is your choice. |
| `not-measured` | robots.txt could not be read on our side, so access could not be evaluated. |
| `no-page` | The website could not be reached, so robots.txt could not be read either. See “Website responds”. |

Limitations: Site Doctor fetches pages as itself and never pretends to be a crawler. Firewalls, CDNs or bot protection that treat crawlers by user agent or IP address may show them something different. Blocking applies to future crawling; it does not remove content collected earlier.

### `crawlers.user-fetchers`: Fetchers acting for a user

Profiles: site

| Outcome | Summary |
| --- | --- |
| `allowed` | Assistants fetching the page because someone asked are not blocked by robots.txt. Their operators state that {mayIgnore} may not follow robots.txt anyway. |
| `some-blocked` | robots.txt blocks {blocked}. Their operators state that {mayIgnore} may not follow robots.txt for user requests, so the block may not be honored. |
| `not-measured` | robots.txt could not be read on our side, so access could not be evaluated. |
| `no-page` | The website could not be reached, so robots.txt could not be read either. See “Website responds”. |

Limitations: Site Doctor fetches pages as itself and never pretends to be a crawler. Firewalls, CDNs or bot protection that treat crawlers by user agent or IP address may show them something different.

### `crawlers.page-text`: Readable text without JavaScript

Profiles: site

| Outcome | Summary |
| --- | --- |
| `text-present` | The HTML contains about N words of text, readable without running JavaScript. |
| `script-rendered` | The HTML contains only about N words, and the page loads N scripts. Its content is probably built in the browser, so crawlers that do not run JavaScript see an almost empty page. |
| `little-text` | The HTML contains only about N words of text. |
| `no-page` | The page could not be loaded. See “Website responds”. |
| `bot-challenge` | A bot-protection page answered instead of the site, so its text could not be read. |

Limitations: Many crawlers do not run JavaScript, but some do; which ones render pages is not always documented.

## Security headers

### `security.hsts`: HTTPS enforcement (HSTS)

Profiles: site

| Outcome | Summary |
| --- | --- |
| `ok` | Browsers are told to use only HTTPS for N days. |
| `missing` | The site does not send Strict-Transport-Security. A visitor who follows an http:// link can be intercepted before the redirect to HTTPS. |
| `invalid` | Strict-Transport-Security has no valid max-age, so browsers ignore it. |
| `disabled` | Strict-Transport-Security is sent with max-age=0, which switches the protection off. |
| `short` | HSTS is set for only N seconds, so the protection lapses quickly between visits. |
| `not-https` | The page is not served over HTTPS, so HSTS does not apply. See “HTTP visitors are sent to HTTPS”. |
| `no-page` | The page could not be loaded, so its headers were not inspected. |

Limitations: Read from the headers and HTML of the start page only. Nothing is tested by attacking the site.

### `security.csp`: Content Security Policy

Profiles: site

| Outcome | Summary |
| --- | --- |
| `ok` | The site sends a Content Security Policy that restricts where scripts may come from. |
| `missing` | The site sends no Content Security Policy. It is a second line of defense against injected scripts (XSS); on a simple static site it matters less. |
| `report-only` | A Content Security Policy is sent in report-only mode: violations are reported but nothing is blocked. |
| `no-script-restriction` | The Content Security Policy does not restrict scripts (no script-src or default-src), so it does not help against injected scripts. |
| `unsafe-inline` | The policy allows inline scripts ('unsafe-inline') without nonces or hashes, so an injected script would still run. |
| `broad-sources` | The policy allows scripts from any host (*, https: or data:), which an attacker can satisfy easily. |
| `no-page` | The page could not be loaded, so its headers were not inspected. |

Limitations: Read from the headers and HTML of the start page only. Nothing is tested by attacking the site. Only the script rules are judged. Whether the policy fits the site cannot be seen from outside.

### `security.framing`: Protection against framing

Profiles: site

| Outcome | Summary |
| --- | --- |
| `frame-ancestors` | The policy limits which sites may embed this page (frame-ancestors {frameAncestors}). |
| `x-frame-options` | X-Frame-Options: {xfo} stops other sites from embedding this page. |
| `allow-from` | X-Frame-Options uses ALLOW-FROM, which current browsers ignore. |
| `missing` | Any site can embed this page in a frame. That enables clickjacking on pages with buttons or forms that do something; for purely informational pages the risk is small. |
| `no-page` | The page could not be loaded, so its headers were not inspected. |

Limitations: Read from the headers and HTML of the start page only. Nothing is tested by attacking the site.

### `security.content-type-options`: MIME type sniffing

Profiles: site

| Outcome | Summary |
| --- | --- |
| `ok` | X-Content-Type-Options: nosniff stops browsers from guessing file types. |
| `missing` | X-Content-Type-Options: nosniff is not sent, so browsers may treat an uploaded or mislabeled file as script or HTML. |
| `no-page` | The page could not be loaded, so its headers were not inspected. |

Limitations: Read from the headers and HTML of the start page only. Nothing is tested by attacking the site.

### `security.referrer-policy`: Referrer policy

Profiles: site

| Outcome | Summary |
| --- | --- |
| `browser-default` | No Referrer-Policy is set, so browsers use their default (strict-origin-when-cross-origin), which is reasonable. |
| `set` | Referrer-Policy is {policy}. |
| `leaky` | Referrer-Policy is {policy}, which sends the full address of your pages, including query strings, to other sites. |
| `invalid` | Referrer-Policy “{policy}” contains no value browsers understand. |
| `no-page` | The page could not be loaded, so its headers were not inspected. |

Limitations: Read from the headers and HTML of the start page only. Nothing is tested by attacking the site.

### `security.permissions-policy`: Permissions policy

Profiles: site

| Outcome | Summary |
| --- | --- |
| `set` | The site sends a Permissions-Policy that limits browser features such as camera or geolocation. |
| `not-set` | No Permissions-Policy is sent. It is optional; it limits which browser features the page and embedded content may use. |
| `invalid` | The Permissions-Policy header has entries browsers cannot parse, so they ignore them. |
| `legacy` | The site sends the old Feature-Policy header, which current browsers ignore. |
| `no-page` | The page could not be loaded, so its headers were not inspected. |

Limitations: Read from the headers and HTML of the start page only. Nothing is tested by attacking the site.

### `security.cookies`: Cookie security attributes

Profiles: site

| Outcome | Summary |
| --- | --- |
| `none` | The start page sets no cookies. |
| `ok` | The N cookie(s) set by the start page use the Secure attribute. |
| `rejected` | Browsers reject these cookies because of their attributes: {rejected}. Features that rely on them will not work. |
| `insecure` | These cookies lack the Secure attribute, so they can be sent over unencrypted connections: {insecure}. |
| `script-readable` | These cookies look like session or login cookies and are readable by scripts (no HttpOnly): {readable}. |
| `no-page` | The page could not be loaded, so its headers were not inspected. |

Limitations: Read from the headers and HTML of the start page only. Nothing is tested by attacking the site. Only cookies set on the start page are visible; logged-in areas may set others. Cookie values are never stored or shown.

### `security.mixed-content`: Insecure resources on an HTTPS page

Profiles: site

| Outcome | Summary |
| --- | --- |
| `none` | The page loads no resources over plain HTTP. |
| `upgraded` | The page references HTTP resources, but its policy tells browsers to upgrade them to HTTPS (upgrade-insecure-requests). |
| `active` | The page loads N script(s), stylesheet(s) or frame(s) over plain HTTP. Browsers block them, so parts of the page break. |
| `insecure-form` | A form sends its data over plain HTTP ({forms}). Browsers warn visitors before submitting. |
| `passive` | The page loads N image(s) or media file(s) over plain HTTP. Browsers upgrade or block them and may mark the page as not fully secure. |
| `not-https` | The page is not served over HTTPS, so mixed content does not apply. |
| `no-page` | The page could not be loaded, so its headers were not inspected. |

Limitations: Only URLs written in the HTML are checked; resources loaded by scripts or stylesheets are not.

## Speed

### `performance.server-response`: Server response time

Profiles: site

| Outcome | Summary |
| --- | --- |
| `fast` | The server started answering after N ms (time to first byte). |
| `needs-improvement` | The server took N ms to start answering. Under 800 ms is considered good. |
| `slow` | The server took N ms to start answering. Visitors wait that long before anything appears. |
| `no-page` | The page could not be loaded, so nothing was measured. |

Limitations: A single request from where Site Doctor runs. This is server response time, not how fast the page loads in a browser.

### `performance.compression`: Compression

Profiles: site

| Outcome | Summary |
| --- | --- |
| `compressed` | The HTML is sent compressed ({encoding}): {transferKb} KB instead of {htmlKb} KB. |
| `tiny` | The HTML is too small for compression to matter. |
| `uncompressed` | The HTML is sent uncompressed ({htmlKb} KB). Compression typically makes it several times smaller. |
| `no-page` | The page could not be loaded, so nothing was measured. |

Limitations: A single request from where Site Doctor runs. This is server response time, not how fast the page loads in a browser.

### `performance.html-size`: HTML size

Profiles: site

| Outcome | Summary |
| --- | --- |
| `ok` | The HTML document is N KB. |
| `large` | The HTML document is N KB, which is large for one page and slows the first render on mobile connections. |
| `very-large` | The HTML document is larger than N KB, the most Site Doctor reads. |
| `no-page` | The page could not be loaded, so nothing was measured. |

### `performance.caching`: Caching headers

Profiles: site

| Outcome | Summary |
| --- | --- |
| `policy` | The page sets a caching policy: Cache-Control: {cacheControl}. |
| `no-policy` | The page sends no Cache-Control header, so browsers and proxies apply their own rules. That is common for dynamic pages. |
| `cookie-cached` | The response sets cookies and also allows shared caches (CDNs, proxies) to store it. A cached copy could hand one visitor’s cookie to others. |
| `no-page` | The page could not be loaded, so nothing was measured. |

### `performance.http-version`: HTTP/2

Profiles: site

| Outcome | Summary |
| --- | --- |
| `h2` | The server supports HTTP/2. |
| `http1-only` | The server offers only HTTP/1.1. HTTP/2 lets browsers load many files over one connection, which helps pages with many assets. |
| `no-tls` | HTTP/2 support is negotiated during the HTTPS handshake, which did not complete. |

### `performance.lab`: Lab test (Lighthouse)

Profiles: site

| Outcome | Summary |
| --- | --- |
| `good` | Lighthouse rates the page’s loading metrics as good. |
| `needs-improvement` | Some Lighthouse loading metrics need improvement. |
| `poor` | Lighthouse rates these metrics as poor: {poor}. |
| `not-configured` | PageSpeed Insights is not configured in this installation (it needs an API key on the server). |
| `not-measured` | PageSpeed Insights did not return a result this time (quota or timeout). |

Limitations: A single simulated mobile load run by Google PageSpeed Insights. Lab results vary between runs and differ from what real visitors experience.

### `performance.field`: Real-user experience (Chrome UX Report)

Profiles: site

| Outcome | Summary |
| --- | --- |
| `good` | Real visitors on phones get good Core Web Vitals ({scope} data, {period}). |
| `needs-improvement` | Some Core Web Vitals for real visitors need improvement ({scope} data, {period}). |
| `poor` | Real visitors experience poor {poor} ({scope} data, {period}). |
| `insufficient-data` | The Chrome UX Report has too little data for this page and its origin. |
| `not-configured` | The Chrome UX Report is not configured in this installation (it needs an API key on the server). |
| `not-measured` | The Chrome UX Report did not answer this time. |

Limitations: Field data from Chrome users who opted in, as the 75th percentile over the last 28 days. Sites with little traffic have no data.

## Hosting setup

### `hosting.addresses`: Website points to the hosting account

Profiles: site

| Outcome | Summary |
| --- | --- |
| `match` | The addresses of {hostname} match the hosting account: {observed}. |
| `partial` | The addresses point to the hosting account, but some expected ones are missing: {missing}. |
| `unexpected` | The addresses of {hostname} include {unexpected}, which the hosting account does not expect. Traffic may be going somewhere else. |
| `none-observed` | No addresses were found for {hostname}; the hosting account expects {expected}. |
| `no-expectation` | No expected values were supplied, so there is nothing to compare. |
| `not-measured` | The records could not be looked up this time. |

### `hosting.nameservers`: Domain uses the expected nameservers

Profiles: site, email

| Outcome | Summary |
| --- | --- |
| `match` | The nameservers of {zone} match the hosting account: {observed}. |
| `partial` | The nameservers point to the hosting account, but some expected ones are missing: {missing}. |
| `unexpected` | The nameservers of {zone} include {unexpected}, which the hosting account does not expect. Traffic may be going somewhere else. |
| `none-observed` | No nameservers were found for {zone}; the hosting account expects {expected}. |
| `no-expectation` | No expected values were supplied, so there is nothing to compare. |
| `not-measured` | The records could not be looked up this time. |

### `hosting.mail`: Mail goes to the expected servers

Profiles: email

| Outcome | Summary |
| --- | --- |
| `match` | The mail servers of {domain} match the hosting account: {observed}. |
| `partial` | The mail servers point to the hosting account, but some expected ones are missing: {missing}. |
| `unexpected` | The mail servers of {domain} include {unexpected}, which the hosting account does not expect. Traffic may be going somewhere else. |
| `none-observed` | No mail servers were found for {domain}; the hosting account expects {expected}. |
| `no-expectation` | No expected values were supplied, so there is nothing to compare. |
| `not-measured` | The records could not be looked up this time. |

