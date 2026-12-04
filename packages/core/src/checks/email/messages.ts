import { list, num, str, type MessageBundle, type TranslationOf } from '../../i18n/catalog.js';

const NOT_MEASURED_EN = {
  summary: 'The DNS lookup did not complete on our side, so this says nothing about your domain.',
};
const NOT_MEASURED_SR = {
  summary: 'DNS upit se nije završio na našoj strani, pa ovo ništa ne govori o vašem domenu.',
};

export const en = {
  checks: {
    'email.mx': {
      title: 'Mail servers (MX)',
      limitations: [
        'Only DNS is checked. Whether the mail servers accept connections or deliver to the inbox is not tested.',
      ],
      outcomes: {
        ok: {
          summary: (p) =>
            `Mail for ${str(p, 'domain')} goes to ${str(p, 'exchanges')}, and each server has an address.`,
        },
        'null-mx': {
          summary: (p) =>
            `${str(p, 'domain')} publishes a “null MX”: it states that it accepts no email. Senders get an immediate, clear rejection.`,
        },
        'null-mx-mixed': {
          summary:
            'The domain publishes a null MX (accepts no mail) together with regular MX records. Senders cannot tell which applies.',
          action: 'Keep either the null MX or the real mail servers, not both.',
        },
        implicit: {
          summary: (p) =>
            `${str(p, 'domain')} has no MX record. Senders then try to deliver to the website’s address, which usually does not run a mail server.`,
          action:
            'If the domain receives email, add MX records for your mail provider. If it does not, publish a null MX (“0 .”).',
        },
        none: {
          summary: (p) =>
            `${str(p, 'domain')} has no MX record and no address, so it cannot receive email.`,
          action: 'If that is intended, publish a null MX (“0 .”) so senders get a clear answer.',
        },
        'ip-literal': {
          summary: (p) =>
            `An MX record contains an IP address (${str(p, 'literals')}) instead of a hostname. Mail servers do not accept that.`,
          action: 'Point the MX record to a hostname that has an A/AAAA record.',
        },
        unresolvable: {
          summary: (p) =>
            `None of the mail servers (${str(p, 'unresolved')}) has an address. Incoming mail cannot be delivered.`,
          action: 'Fix the MX records or the address records of the mail server names.',
        },
        'non-public': {
          summary: (p) =>
            `Mail servers point to private addresses (${str(p, 'nonPublic')}), which senders on the internet cannot reach.`,
          action: 'Use the public addresses of your mail servers.',
        },
        'some-unresolvable': {
          summary: (p) =>
            `Some mail servers have no address: ${str(p, 'unresolved')}. Senders skip them, which can delay mail.`,
          action: 'Fix or remove these MX records.',
        },
        alias: {
          summary: (p) =>
            `Some MX records point to aliases (CNAMEs): ${str(p, 'aliases')}. The standard forbids that; most senders cope, some do not.`,
          action: 'Point the MX records to the final hostnames.',
        },
        nxdomain: {
          summary: (p) => `${str(p, 'domain')} does not exist in DNS, so it cannot receive email.`,
        },
        servfail: {
          summary: (p) =>
            `DNS lookups for ${str(p, 'domain')} fail (SERVFAIL). Senders will queue and eventually bounce mail.`,
          action: 'Check the domain’s nameservers and DNSSEC.',
        },
        'not-measured': NOT_MEASURED_EN,
      },
    },
    'email.spf': {
      title: 'SPF (authorized senders)',
      limitations: [
        'SPF is read and its DNS lookups are counted. Whether your real sending servers are covered can only be confirmed from a received message.',
      ],
      outcomes: {
        strict: {
          summary: (p) =>
            `SPF lists the authorized senders and tells receivers to reject others (-all). It uses ${num(p, 'lookups')} of the 10 allowed DNS lookups.`,
        },
        ok: {
          summary: (p) =>
            `SPF lists the authorized senders and marks others as suspicious (~all). It uses ${num(p, 'lookups')} of the 10 allowed DNS lookups. With DMARC enforcing, this is enough.`,
        },
        missing: {
          summary: (p) =>
            `${str(p, 'domain')} has no SPF record. Receivers cannot tell your servers from impostors, and Gmail, Yahoo and others filter or reject such mail.`,
          action:
            'Publish an SPF record listing your mail providers, for example “v=spf1 include:<your provider> ~all”. Your provider documents the exact include.',
        },
        'missing-no-mail': {
          summary:
            'This domain accepts no mail and has no SPF record, so nothing stops others from sending mail in its name.',
          action: 'Publish “v=spf1 -all” to say that no server sends mail for this domain.',
        },
        multiple: {
          summary:
            'The domain publishes more than one SPF record. Receivers treat that as an error (permerror) and SPF stops working entirely.',
          action: 'Merge them into a single record.',
        },
        syntax: {
          summary: (p) =>
            `The SPF record has errors: ${str(p, 'errors')}. Receivers treat the whole record as invalid.`,
          action: 'Correct the record; a single mistake disables SPF.',
        },
        'include-missing': {
          summary: (p) =>
            `SPF includes ${str(p, 'missing')}, which has no SPF record. Receivers treat that as an error and SPF fails.`,
          action:
            'Remove the include or replace it with the address your provider currently documents.',
        },
        'too-many-lookups': {
          summary: (p) =>
            `SPF needs ${num(p, 'lookups')} DNS lookups; the limit is 10. Receivers stop at the limit and treat SPF as an error, so legitimate mail can fail.`,
          action:
            'Remove includes of services you no longer use, or replace includes with ip4:/ip6: ranges where the provider allows it.',
        },
        'void-lookups': {
          summary:
            'Several names in the SPF record return no data. Receivers allow two such empty lookups before treating SPF as an error.',
          action: 'Remove mechanisms that point to names without records.',
        },
        'pass-all': {
          summary:
            'The SPF record ends with +all, which authorizes every server on the internet to send as your domain.',
          action: 'Replace +all with ~all or -all.',
        },
        'no-mail-not-strict': {
          summary:
            'This domain accepts no mail, yet its SPF record authorizes senders. Receivers may reject mail from domains without a mail server anyway.',
          action: 'If the domain sends no email, use “v=spf1 -all”.',
        },
        'neutral-all': {
          summary:
            'The SPF record ends with ?all, which tells receivers nothing about unlisted servers. It offers no protection.',
          action: 'End the record with ~all or -all.',
        },
        'no-all': {
          summary:
            'The SPF record does not say what to do with unlisted servers, so they get a neutral result.',
          action: 'End the record with ~all or -all.',
        },
        ptr: {
          summary:
            'The SPF record uses the ptr mechanism, which is deprecated, slow, and ignored by some receivers.',
          action: 'Replace ptr with ip4:/ip6: ranges or includes.',
        },
        'near-limit': {
          summary: (p) =>
            `SPF uses ${num(p, 'lookups')} of the 10 allowed DNS lookups. One more included service can push it over the limit.`,
          action: 'Remove includes you no longer need before adding new senders.',
        },
        'not-measured': NOT_MEASURED_EN,
      },
    },
    'email.dmarc': {
      title: 'DMARC policy',
      limitations: [
        'The record is read with the RFC 7489 rules (the domain, then its organizational domain). Receivers that already use the newer DMARCbis lookup can find a different record in unusual setups.',
      ],
      outcomes: {
        reject: {
          summary: (p) =>
            `DMARC tells receivers to reject mail that fails authentication (${str(p, 'name')}).`,
        },
        quarantine: {
          summary: (p) =>
            `DMARC tells receivers to put mail that fails authentication in spam (${str(p, 'name')}).`,
        },
        missing: {
          summary: (p) =>
            `${str(p, 'domain')} has no DMARC record. Receivers have no instruction for mail that fakes your address, and large providers expect DMARC from senders.`,
          action:
            'Start with “v=DMARC1; p=none; rua=mailto:<your address>”, read the reports for a few weeks, then move to quarantine or reject.',
        },
        'missing-no-mail': {
          summary:
            'This domain accepts no mail and has no DMARC record, so nothing tells receivers to reject mail forged in its name.',
          action: 'Publish “v=DMARC1; p=reject;” at _dmarc of this domain.',
        },
        multiple: {
          summary:
            'More than one DMARC record is published. Receivers then ignore DMARC completely.',
          action: 'Keep a single record.',
        },
        invalid: {
          summary: (p) =>
            `The DMARC record is invalid: ${str(p, 'errors') || 'the policy is missing'}. Receivers ignore it.`,
          action:
            'Fix the record; it must start with v=DMARC1 followed by p=none, quarantine or reject.',
        },
        'policy-none': {
          summary:
            'DMARC is in monitoring mode (p=none): you receive reports, but receivers still deliver mail that fakes your domain.',
          action:
            'When the reports show your own mail passing, change p=none to quarantine, then reject.',
        },
        'none-no-mail': {
          summary:
            'This domain accepts no mail but its DMARC policy is p=none, so forged mail is still delivered.',
          action: 'Use p=reject.',
        },
        'external-unauthorized': {
          summary: (p) =>
            `Reports are sent to ${str(p, 'unauthorized')}, which has not published permission to receive them. Receivers will skip those reports.`,
          action: (p) =>
            `Ask the report recipient to publish a TXT record at <your domain>._report._dmarc.${list(p, 'unauthorized')[0] ?? '<their domain>'} containing “v=DMARC1”, or use an address on your own domain.`,
        },
        partial: {
          summary: (p) =>
            `The policy applies to only ${num(p, 'pct')}% of failing mail (pct=${num(p, 'pct')}).`,
          action: 'Raise pct to 100 once you are confident your own mail passes.',
        },
        'no-reports': {
          summary:
            'The policy is enforced, but no report address (rua) is set, so you will not see who sends mail as your domain.',
          action: 'Add rua=mailto:<address> to receive aggregate reports.',
        },
        'not-measured': NOT_MEASURED_EN,
      },
    },
    'email.dkim': {
      title: 'DKIM keys',
      limitations: [
        'This shows the published public key only. Whether your mail is actually signed with it, and whether signatures verify, can only be seen in a received message (use the header analyzer).',
      ],
      outcomes: {
        ok: {
          summary: (p) =>
            `The DKIM key for selector ${str(p, 'selectors')} is published and strong enough.`,
        },
        'no-selector': {
          summary:
            'DKIM keys live under a name chosen by the mail provider (the selector), and DNS offers no way to list them. Without a selector there is nothing to look up.',
          action:
            'Enter the selector: it appears as s= in the DKIM-Signature header of a message you sent, or in your mail provider’s DKIM settings.',
        },
        'not-found': {
          summary: (p) =>
            `No DKIM key exists for selector “${str(p, 'selector')}”. Mail signed with it fails DKIM.`,
          action: 'Publish the key your mail provider gives you, or check the selector name.',
        },
        'too-weak': {
          summary: (p) =>
            `The key for selector “${str(p, 'selector')}” is only ${str(p, 'bits')} bits. Receivers reject signatures from keys this short.`,
          action: 'Generate a 2048-bit key with your mail provider and publish it.',
        },
        weak: {
          summary: (p) =>
            `The key for selector “${str(p, 'selector')}” is ${str(p, 'bits')} bits. It still works, but 2048 bits is the current recommendation.`,
          action: 'Rotate to a 2048-bit key when your provider allows it.',
        },
        testing: {
          summary: (p) =>
            `The key for selector “${str(p, 'selector')}” is marked as testing (t=y), so receivers may ignore DKIM failures.`,
          action: 'Remove t=y once signing works.',
        },
        revoked: {
          summary: (p) =>
            `The key for selector “${str(p, 'selector')}” is revoked (empty p=). Mail signed with it fails DKIM. That is fine for a retired selector.`,
        },
        invalid: {
          summary: (p) =>
            `The DKIM record for selector “${str(p, 'selector')}” cannot be used: ${str(p, 'detail')}.`,
          action:
            'Copy the key record again from your mail provider; long keys are easily truncated when pasted.',
        },
        'not-measured': NOT_MEASURED_EN,
      },
    },
    'email.mta-sts': {
      title: 'MTA-STS (encrypted mail delivery)',
      outcomes: {
        enforce: {
          summary:
            'MTA-STS is enforced: sending servers that support it deliver only over verified, encrypted connections.',
        },
        'not-configured': {
          summary:
            'MTA-STS is not set up. It is optional; it stops attackers from downgrading mail delivery to unencrypted connections.',
        },
        testing: {
          summary:
            'MTA-STS is in testing mode: failures are reported, but mail is still delivered without protection.',
          action: 'Switch to mode: enforce once the TLS reports look clean.',
        },
        'mode-none': {
          summary: 'The MTA-STS policy is set to mode: none, which turns it off.',
          action: 'Remove the MTA-STS records or switch to testing or enforce.',
        },
        'mx-mismatch': {
          summary: (p) =>
            `The policy is enforced but does not cover ${str(p, 'uncovered')}. Senders that honor MTA-STS refuse to deliver to that server.`,
          action: (p) =>
            `Add “mx: ${list(p, 'uncovered')[0] ?? '<server>'}” (or a matching wildcard) to the policy, and change the id in the TXT record.`,
        },
        'mx-mismatch-testing': {
          summary: (p) =>
            `The policy does not cover ${str(p, 'uncovered')}. In testing mode this only produces reports; in enforce mode it would block delivery.`,
          action: 'Add the missing mail servers to the policy before enforcing.',
        },
        'policy-unreachable': {
          summary: (p) =>
            `The TXT record announces MTA-STS, but the policy file could not be fetched (${str(p, 'reason')}). Senders ignore MTA-STS until it can be.`,
          action: (p) =>
            `Serve the policy at ${str(p, 'policyUrl')} with a valid certificate for mta-sts.${str(p, 'domain')}, without redirects.`,
        },
        'policy-invalid': {
          summary: (p) => `The MTA-STS policy file has errors: ${str(p, 'errors')}.`,
          action: 'Fix the policy file; it needs version, mode, mx and max_age lines.',
        },
        'multiple-txt': {
          summary: 'More than one _mta-sts TXT record exists; senders then ignore MTA-STS.',
          action: 'Keep a single record.',
        },
        'txt-invalid': {
          summary: 'The _mta-sts TXT record has no id= value.',
          action: 'Use the form “v=STSv1; id=<version string>”.',
        },
        'no-mail': { summary: 'The domain has no working MX records, so MTA-STS does not apply.' },
        'not-measured': NOT_MEASURED_EN,
      },
    },
    'email.tls-rpt': {
      title: 'TLS reporting (TLS-RPT)',
      outcomes: {
        configured: { summary: (p) => `TLS delivery reports are sent to ${str(p, 'rua')}.` },
        'not-configured': {
          summary:
            'TLS reporting is not set up. It is optional and mostly useful together with MTA-STS.',
        },
        'missing-with-mta-sts': {
          summary:
            'MTA-STS is set up without TLS reporting, so you will not hear about delivery failures it causes.',
          action: 'Publish “v=TLSRPTv1; rua=mailto:<address>” at _smtp._tls of your domain.',
        },
        multiple: {
          summary: 'More than one TLS-RPT record exists; senders may ignore them.',
          action: 'Keep a single record.',
        },
        invalid: {
          summary: 'The TLS-RPT record has no valid rua= destination.',
          action: 'Use rua=mailto:<address> or rua=https://<endpoint>.',
        },
        'no-mail': {
          summary: 'The domain has no working MX records, so TLS reporting does not apply.',
        },
        'not-measured': NOT_MEASURED_EN,
      },
    },
  },
  labels: {
    mx_records: 'MX records',
    preference: 'Priority',
    exchange: 'Mail server',
    record: 'Record',
    dns_lookups: 'DNS lookups (limit 10)',
    include_tree: 'Included records',
    record_name: 'Found at',
    effective_policy: 'Policy that applies',
    report_addresses: 'Aggregate report addresses (rua)',
    selectors: 'Selectors',
    selector: 'Selector',
    result: 'Result',
    key_type: 'Key type',
    bits: 'Key size (bits)',
    detail: 'Detail',
    policy: 'Policy file',
    uncovered_mx: 'Mail servers not covered',
  },
} satisfies MessageBundle;

export const sr: TranslationOf<typeof en> = {
  checks: {
    'email.mx': {
      title: 'Mail serveri (MX)',
      limitations: [
        'Proverava se samo DNS. Da li mail serveri prihvataju veze i da li pošta stiže u inbox nije testirano.',
      ],
      outcomes: {
        ok: {
          summary: (p) =>
            `Pošta za ${str(p, 'domain')} ide na ${str(p, 'exchanges')}, i svaki server ima adresu.`,
        },
        'null-mx': {
          summary: (p) =>
            `${str(p, 'domain')} objavljuje „null MX”: izjavljuje da ne prima email. Pošiljaoci odmah dobijaju jasno odbijanje.`,
        },
        'null-mx-mixed': {
          summary:
            'Domen objavljuje null MX (ne prima poštu) zajedno sa običnim MX zapisima. Pošiljaoci ne mogu da znaju šta važi.',
          action: 'Zadržite ili null MX ili prave mail servere, ne oba.',
        },
        implicit: {
          summary: (p) =>
            `${str(p, 'domain')} nema MX zapis. Pošiljaoci tada pokušavaju da isporuče na adresu sajta, na kojoj obično ne radi mail server.`,
          action:
            'Ako domen prima email, dodajte MX zapise vašeg mail provajdera. Ako ne prima, objavite null MX („0 .”).',
        },
        none: {
          summary: (p) => `${str(p, 'domain')} nema MX zapis ni adresu, pa ne može da prima email.`,
          action:
            'Ako je to namerno, objavite null MX („0 .”) da bi pošiljaoci dobili jasan odgovor.',
        },
        'ip-literal': {
          summary: (p) =>
            `MX zapis sadrži IP adresu (${str(p, 'literals')}) umesto imena servera. Mail serveri to ne prihvataju.`,
          action: 'Usmerite MX zapis na ime servera koje ima A/AAAA zapis.',
        },
        unresolvable: {
          summary: (p) =>
            `Nijedan mail server (${str(p, 'unresolved')}) nema adresu. Dolazna pošta ne može da se isporuči.`,
          action: 'Ispravite MX zapise ili adresne zapise imena mail servera.',
        },
        'non-public': {
          summary: (p) =>
            `Mail serveri pokazuju na privatne adrese (${str(p, 'nonPublic')}), koje pošiljaoci sa interneta ne mogu da dosegnu.`,
          action: 'Koristite javne adrese vaših mail servera.',
        },
        'some-unresolvable': {
          summary: (p) =>
            `Neki mail serveri nemaju adresu: ${str(p, 'unresolved')}. Pošiljaoci ih preskaču, što može da uspori poštu.`,
          action: 'Ispravite ili uklonite ove MX zapise.',
        },
        alias: {
          summary: (p) =>
            `Neki MX zapisi pokazuju na aliase (CNAME): ${str(p, 'aliases')}. Standard to zabranjuje; većina pošiljalaca se snađe, neki ne.`,
          action: 'Usmerite MX zapise na konačna imena servera.',
        },
        nxdomain: {
          summary: (p) => `${str(p, 'domain')} ne postoji u DNS-u, pa ne može da prima email.`,
        },
        servfail: {
          summary: (p) =>
            `DNS upiti za ${str(p, 'domain')} vraćaju grešku (SERVFAIL). Pošiljaoci će zadržati poštu i na kraju je vratiti.`,
          action: 'Proverite nameservere domena i DNSSEC.',
        },
        'not-measured': NOT_MEASURED_SR,
      },
    },
    'email.spf': {
      title: 'SPF (ovlašćeni pošiljaoci)',
      limitations: [
        'SPF se čita i broje se njegovi DNS upiti. Da li su pokriveni vaši stvarni serveri za slanje može se potvrditi samo iz primljene poruke.',
      ],
      outcomes: {
        strict: {
          summary: (p) =>
            `SPF navodi ovlašćene pošiljaoce i traži od primalaca da odbiju ostale (-all). Koristi ${num(p, 'lookups')} od 10 dozvoljenih DNS upita.`,
        },
        ok: {
          summary: (p) =>
            `SPF navodi ovlašćene pošiljaoce, a ostale označava kao sumnjive (~all). Koristi ${num(p, 'lookups')} od 10 dozvoljenih DNS upita. Uz DMARC koji se primenjuje, to je dovoljno.`,
        },
        missing: {
          summary: (p) =>
            `${str(p, 'domain')} nema SPF zapis. Primaoci ne mogu da razlikuju vaše servere od lažnih, a Gmail, Yahoo i drugi takvu poštu filtriraju ili odbijaju.`,
          action:
            'Objavite SPF zapis sa vašim mail provajderima, na primer „v=spf1 include:<vaš provajder> ~all”. Tačan include piše u uputstvu provajdera.',
        },
        'missing-no-mail': {
          summary:
            'Ovaj domen ne prima poštu i nema SPF zapis, pa ništa ne sprečava druge da šalju poštu u njegovo ime.',
          action:
            'Objavite „v=spf1 -all” kao izjavu da nijedan server ne šalje poštu za ovaj domen.',
        },
        multiple: {
          summary:
            'Domen objavljuje više od jednog SPF zapisa. Primaoci to tretiraju kao grešku (permerror) i SPF potpuno prestaje da radi.',
          action: 'Spojite ih u jedan zapis.',
        },
        syntax: {
          summary: (p) =>
            `SPF zapis ima greške: ${str(p, 'errors')}. Primaoci ceo zapis smatraju neispravnim.`,
          action: 'Ispravite zapis; jedna greška isključuje SPF.',
        },
        'include-missing': {
          summary: (p) =>
            `SPF uključuje ${str(p, 'missing')}, koji nema SPF zapis. Primaoci to tretiraju kao grešku i SPF ne prolazi.`,
          action: 'Uklonite taj include ili ga zamenite adresom koju provajder trenutno navodi.',
        },
        'too-many-lookups': {
          summary: (p) =>
            `SPF traži ${num(p, 'lookups')} DNS upita; ograničenje je 10. Primaoci staju na ograničenju i tretiraju SPF kao grešku, pa i ispravna pošta može da padne.`,
          action:
            'Uklonite include-ove servisa koje više ne koristite ili ih zamenite ip4:/ip6: opsezima gde provajder to dozvoljava.',
        },
        'void-lookups': {
          summary:
            'Više imena u SPF zapisu ne vraća podatke. Primaoci dozvoljavaju dva takva prazna upita pre nego što SPF proglase greškom.',
          action: 'Uklonite mehanizme koji pokazuju na imena bez zapisa.',
        },
        'pass-all': {
          summary:
            'SPF zapis se završava sa +all, čime svaki server na internetu dobija pravo da šalje u ime vašeg domena.',
          action: 'Zamenite +all sa ~all ili -all.',
        },
        'no-mail-not-strict': {
          summary:
            'Ovaj domen ne prima poštu, a SPF ipak ovlašćuje pošiljaoce. Primaoci mogu da odbiju poštu sa domena koji nemaju mail server.',
          action: 'Ako domen ne šalje email, koristite „v=spf1 -all”.',
        },
        'neutral-all': {
          summary:
            'SPF zapis se završava sa ?all, što primaocima ništa ne govori o serverima koji nisu navedeni. Ne pruža zaštitu.',
          action: 'Završite zapis sa ~all ili -all.',
        },
        'no-all': {
          summary:
            'SPF zapis ne kaže šta da se radi sa serverima koji nisu navedeni, pa oni dobijaju neutralan rezultat.',
          action: 'Završite zapis sa ~all ili -all.',
        },
        ptr: {
          summary:
            'SPF zapis koristi ptr mehanizam, koji je zastareo, spor i koji neki primaoci ignorišu.',
          action: 'Zamenite ptr ip4:/ip6: opsezima ili include-ovima.',
        },
        'near-limit': {
          summary: (p) =>
            `SPF koristi ${num(p, 'lookups')} od 10 dozvoljenih DNS upita. Još jedan uključen servis ga može prebaciti preko ograničenja.`,
          action: 'Uklonite include-ove koji vam više ne trebaju pre dodavanja novih pošiljalaca.',
        },
        'not-measured': NOT_MEASURED_SR,
      },
    },
    'email.dmarc': {
      title: 'DMARC politika',
      limitations: [
        'Zapis se čita po pravilima RFC 7489 (domen, pa njegov organizacioni domen). Primaoci koji već koriste noviji DMARCbis način mogu u neobičnim podešavanjima naći drugi zapis.',
      ],
      outcomes: {
        reject: {
          summary: (p) =>
            `DMARC traži od primalaca da odbiju poštu koja ne prođe proveru (${str(p, 'name')}).`,
        },
        quarantine: {
          summary: (p) =>
            `DMARC traži od primalaca da poštu koja ne prođe proveru stave u spam (${str(p, 'name')}).`,
        },
        missing: {
          summary: (p) =>
            `${str(p, 'domain')} nema DMARC zapis. Primaoci nemaju uputstvo za poštu koja lažira vašu adresu, a veliki provajderi očekuju DMARC od pošiljalaca.`,
          action:
            'Počnite sa „v=DMARC1; p=none; rua=mailto:<vaša adresa>”, pratite izveštaje nekoliko nedelja, pa pređite na quarantine ili reject.',
        },
        'missing-no-mail': {
          summary:
            'Ovaj domen ne prima poštu i nema DMARC zapis, pa ništa ne traži od primalaca da odbiju poštu lažno poslatu u njegovo ime.',
          action: 'Objavite „v=DMARC1; p=reject;” na _dmarc ovog domena.',
        },
        multiple: {
          summary: 'Objavljeno je više DMARC zapisa. Primaoci tada potpuno ignorišu DMARC.',
          action: 'Zadržite jedan zapis.',
        },
        invalid: {
          summary: (p) =>
            `DMARC zapis nije ispravan: ${str(p, 'errors') || 'nedostaje politika'}. Primaoci ga ignorišu.`,
          action:
            'Ispravite zapis; mora da počne sa v=DMARC1, a zatim p=none, quarantine ili reject.',
        },
        'policy-none': {
          summary:
            'DMARC je u režimu praćenja (p=none): dobijate izveštaje, ali primaoci i dalje isporučuju poštu koja lažira vaš domen.',
          action:
            'Kada izveštaji pokažu da vaša pošta prolazi, promenite p=none u quarantine, pa u reject.',
        },
        'none-no-mail': {
          summary:
            'Ovaj domen ne prima poštu, a DMARC politika je p=none, pa se lažna pošta i dalje isporučuje.',
          action: 'Koristite p=reject.',
        },
        'external-unauthorized': {
          summary: (p) =>
            `Izveštaji se šalju na ${str(p, 'unauthorized')}, koji nije objavio dozvolu da ih prima. Primaoci će ih preskočiti.`,
          action: (p) =>
            `Zamolite primaoca izveštaja da objavi TXT zapis na <vaš domen>._report._dmarc.${list(p, 'unauthorized')[0] ?? '<njihov domen>'} sa sadržajem „v=DMARC1”, ili koristite adresu na svom domenu.`,
        },
        partial: {
          summary: (p) =>
            `Politika se primenjuje samo na ${num(p, 'pct')}% pošte koja ne prođe proveru (pct=${num(p, 'pct')}).`,
          action: 'Podignite pct na 100 kada budete sigurni da vaša pošta prolazi.',
        },
        'no-reports': {
          summary:
            'Politika se primenjuje, ali adresa za izveštaje (rua) nije podešena, pa nećete videti ko šalje poštu u ime vašeg domena.',
          action: 'Dodajte rua=mailto:<adresa> da biste dobijali zbirne izveštaje.',
        },
        'not-measured': NOT_MEASURED_SR,
      },
    },
    'email.dkim': {
      title: 'DKIM ključevi',
      limitations: [
        'Prikazuje se samo objavljeni javni ključ. Da li se vaša pošta zaista potpisuje njime i da li potpisi prolaze vidi se samo u primljenoj poruci (koristite analizu zaglavlja).',
      ],
      outcomes: {
        ok: {
          summary: (p) =>
            `DKIM ključ za selektor ${str(p, 'selectors')} je objavljen i dovoljno jak.`,
        },
        'no-selector': {
          summary:
            'DKIM ključevi stoje pod imenom koje bira mail provajder (selektor), a DNS ne nudi način da se izlistaju. Bez selektora nema šta da se proveri.',
          action:
            'Unesite selektor: piše kao s= u DKIM-Signature zaglavlju poruke koju ste poslali ili u DKIM podešavanjima mail provajdera.',
        },
        'not-found': {
          summary: (p) =>
            `Za selektor „${str(p, 'selector')}” ne postoji DKIM ključ. Pošta potpisana njime ne prolazi DKIM.`,
          action: 'Objavite ključ koji vam daje mail provajder ili proverite ime selektora.',
        },
        'too-weak': {
          summary: (p) =>
            `Ključ za selektor „${str(p, 'selector')}” ima samo ${str(p, 'bits')} bita. Primaoci odbijaju potpise ovako kratkih ključeva.`,
          action: 'Napravite 2048-bitni ključ kod mail provajdera i objavite ga.',
        },
        weak: {
          summary: (p) =>
            `Ključ za selektor „${str(p, 'selector')}” ima ${str(p, 'bits')} bita. I dalje radi, ali današnja preporuka je 2048 bita.`,
          action: 'Pređite na 2048-bitni ključ kada provajder to omogući.',
        },
        testing: {
          summary: (p) =>
            `Ključ za selektor „${str(p, 'selector')}” je označen kao test (t=y), pa primaoci mogu da ignorišu DKIM greške.`,
          action: 'Uklonite t=y kada potpisivanje proradi.',
        },
        revoked: {
          summary: (p) =>
            `Ključ za selektor „${str(p, 'selector')}” je opozvan (prazan p=). Pošta potpisana njime ne prolazi DKIM. Za selektor koji se više ne koristi to je u redu.`,
        },
        invalid: {
          summary: (p) =>
            `DKIM zapis za selektor „${str(p, 'selector')}” ne može da se koristi: ${str(p, 'detail')}.`,
          action:
            'Ponovo kopirajte zapis ključa od mail provajdera; dugi ključevi se lako iseku pri lepljenju.',
        },
        'not-measured': NOT_MEASURED_SR,
      },
    },
    'email.mta-sts': {
      title: 'MTA-STS (šifrovana isporuka pošte)',
      outcomes: {
        enforce: {
          summary:
            'MTA-STS se primenjuje: serveri pošiljalaca koji ga podržavaju isporučuju samo preko proverenih, šifrovanih veza.',
        },
        'not-configured': {
          summary:
            'MTA-STS nije podešen. Nije obavezan; sprečava napadače da isporuku pošte spuste na nešifrovanu vezu.',
        },
        testing: {
          summary:
            'MTA-STS je u test režimu: greške se prijavljuju, ali se pošta i dalje isporučuje bez zaštite.',
          action: 'Pređite na mode: enforce kada TLS izveštaji budu čisti.',
        },
        'mode-none': {
          summary: 'MTA-STS politika je podešena na mode: none, što je isključuje.',
          action: 'Uklonite MTA-STS zapise ili pređite na testing ili enforce.',
        },
        'mx-mismatch': {
          summary: (p) =>
            `Politika se primenjuje, ali ne pokriva ${str(p, 'uncovered')}. Pošiljaoci koji poštuju MTA-STS odbiće isporuku na taj server.`,
          action: (p) =>
            `Dodajte „mx: ${list(p, 'uncovered')[0] ?? '<server>'}” (ili odgovarajući wildcard) u politiku i promenite id u TXT zapisu.`,
        },
        'mx-mismatch-testing': {
          summary: (p) =>
            `Politika ne pokriva ${str(p, 'uncovered')}. U test režimu to samo stvara izveštaje; u enforce režimu bi blokiralo isporuku.`,
          action: 'Dodajte mail servere koji nedostaju u politiku pre prelaska na enforce.',
        },
        'policy-unreachable': {
          summary: (p) =>
            `TXT zapis najavljuje MTA-STS, ali datoteka politike nije mogla da se preuzme (${str(p, 'reason')}). Pošiljaoci ignorišu MTA-STS dok ne bude dostupna.`,
          action: (p) =>
            `Postavite politiku na ${str(p, 'policyUrl')}, sa ispravnim sertifikatom za mta-sts.${str(p, 'domain')} i bez preusmerenja.`,
        },
        'policy-invalid': {
          summary: (p) => `Datoteka MTA-STS politike ima greške: ${str(p, 'errors')}.`,
          action: 'Ispravite datoteku politike; potrebni su redovi version, mode, mx i max_age.',
        },
        'multiple-txt': {
          summary: 'Postoji više _mta-sts TXT zapisa; pošiljaoci tada ignorišu MTA-STS.',
          action: 'Zadržite jedan zapis.',
        },
        'txt-invalid': {
          summary: '_mta-sts TXT zapis nema id= vrednost.',
          action: 'Koristite oblik „v=STSv1; id=<oznaka verzije>”.',
        },
        'no-mail': { summary: 'Domen nema ispravne MX zapise, pa se MTA-STS ne primenjuje.' },
        'not-measured': NOT_MEASURED_SR,
      },
    },
    'email.tls-rpt': {
      title: 'TLS izveštavanje (TLS-RPT)',
      outcomes: {
        configured: { summary: (p) => `Izveštaji o TLS isporuci šalju se na ${str(p, 'rua')}.` },
        'not-configured': {
          summary: 'TLS izveštavanje nije podešeno. Nije obavezno i najkorisnije je uz MTA-STS.',
        },
        'missing-with-mta-sts': {
          summary:
            'MTA-STS je podešen bez TLS izveštavanja, pa nećete saznati za greške u isporuci koje izazove.',
          action: 'Objavite „v=TLSRPTv1; rua=mailto:<adresa>” na _smtp._tls vašeg domena.',
        },
        multiple: {
          summary: 'Postoji više TLS-RPT zapisa; pošiljaoci ih mogu ignorisati.',
          action: 'Zadržite jedan zapis.',
        },
        invalid: {
          summary: 'TLS-RPT zapis nema ispravno rua= odredište.',
          action: 'Koristite rua=mailto:<adresa> ili rua=https://<endpoint>.',
        },
        'no-mail': {
          summary: 'Domen nema ispravne MX zapise, pa se TLS izveštavanje ne primenjuje.',
        },
        'not-measured': NOT_MEASURED_SR,
      },
    },
  },
  labels: {
    mx_records: 'MX zapisi',
    preference: 'Prioritet',
    exchange: 'Mail server',
    record: 'Zapis',
    dns_lookups: 'DNS upiti (ograničenje 10)',
    include_tree: 'Uključeni zapisi',
    record_name: 'Pronađen na',
    effective_policy: 'Politika koja važi',
    report_addresses: 'Adrese za zbirne izveštaje (rua)',
    selectors: 'Selektori',
    selector: 'Selektor',
    result: 'Rezultat',
    key_type: 'Tip ključa',
    bits: 'Veličina ključa (bita)',
    detail: 'Detalj',
    policy: 'Datoteka politike',
    uncovered_mx: 'Nepokriveni mail serveri',
  },
};
