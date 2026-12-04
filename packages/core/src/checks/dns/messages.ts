import { list, str, type MessageBundle, type TranslationOf } from '../../i18n/catalog.js';

const RESOLVER_EN =
  'Answers come from recursive resolvers, which cache records for their TTL. A change you just made may not show yet.';
const RESOLVER_SR =
  'Odgovori dolaze od rekurzivnih resolvera, koji pamte zapise koliko im TTL dozvoljava. Izmena koju ste upravo napravili možda se još ne vidi.';

export const en = {
  checks: {
    'dns.addresses': {
      title: 'IP addresses',
      limitations: [RESOLVER_EN],
      outcomes: {
        'dual-stack': {
          summary: (p) =>
            `${str(p, 'hostname')} has IPv4 (${str(p, 'ipv4')}) and IPv6 (${str(p, 'ipv6')}) addresses.`,
        },
        'ipv4-only': {
          summary: (p) =>
            `${str(p, 'hostname')} has an IPv4 address (${str(p, 'ipv4')}) and no IPv6 address. That works for everyone today; IPv6 is optional.`,
        },
        'ipv6-only': {
          summary: (p) =>
            `${str(p, 'hostname')} has only IPv6 addresses. Visitors on networks without IPv6, still a large share, cannot reach it.`,
          action: 'Add an A record with an IPv4 address.',
        },
        'non-public': {
          summary: (p) =>
            `${str(p, 'hostname')} points to addresses that are not reachable from the internet: ${str(p, 'nonPublic')}.`,
          action:
            'Replace them with the public addresses of your server. Private addresses belong in internal DNS only.',
        },
        'apex-cname': {
          summary: (p) =>
            `The domain itself (${str(p, 'hostname')}) is a CNAME. DNS does not allow a CNAME next to the SOA and NS records every domain has, so mail and other records can break.`,
          action:
            'Replace the CNAME with A/AAAA records, or use your DNS provider’s ALIAS/ANAME/flattening feature.',
        },
        'no-addresses': {
          summary:
            'No addresses were found. “Website responds” explains what that means for visitors.',
        },
        'not-measured': {
          summary: 'The resolver did not answer, so the addresses could not be looked up.',
        },
      },
    },
    'dns.nameservers': {
      title: 'Nameservers',
      limitations: [RESOLVER_EN],
      outcomes: {
        ok: {
          summary: (p) =>
            `${str(p, 'zone')} is served by ${list(p, 'nameservers').length} nameservers: ${str(p, 'nameservers')}.`,
        },
        single: {
          summary: (p) =>
            `${str(p, 'zone')} has only one nameserver (${str(p, 'nameservers')}). If it goes down, the whole domain, website and mail included, stops resolving.`,
          action: 'Add at least one more nameserver, ideally on a different network.',
        },
        'same-network': {
          summary: (p) =>
            `All nameservers sit in one network (${str(p, 'network')}). An outage there takes the whole domain offline.`,
          action: 'Put at least one nameserver on a different network or provider.',
        },
        'some-unresolvable': {
          summary: (p) =>
            `These nameservers have no address and cannot be asked anything: ${str(p, 'unresolved')}. Resolvers that try them first answer slower or fail.`,
          action:
            'Fix the address records of these nameservers or remove them from the delegation at your registrar.',
        },
        unresolvable: {
          summary: (p) =>
            `None of the nameservers of ${str(p, 'zone')} has an address, so nothing in the domain can be resolved.`,
          action: 'Correct the nameserver names at your registrar.',
        },
        nxdomain: {
          summary: (p) =>
            `${str(p, 'zone')} does not exist in DNS. It may be unregistered, expired, or suspended by the registry.`,
          action: 'Check the registration status with your registrar.',
        },
        servfail: {
          summary: (p) =>
            `Resolvers fail when asked about ${str(p, 'zone')} (SERVFAIL). The usual causes are nameservers that do not answer or a broken DNSSEC setup.`,
          action:
            'Check that the nameservers listed at your registrar are running and serve this domain, and look at the DNSSEC result below.',
        },
        'no-ns': {
          summary: (p) =>
            `No nameserver records were returned for ${str(p, 'zone')} (${str(p, 'rcode')}).`,
          action: 'Check the delegation at your registrar.',
        },
        'no-zone': {
          summary: 'This name is not under a public suffix, so it has no registered zone to check.',
        },
        'not-measured': {
          summary: 'The resolver did not answer, so the nameservers could not be looked up.',
        },
      },
    },
    'dns.delegation': {
      title: 'Delegation and nameserver consistency',
      limitations: [
        'Each nameserver is asked once, over IPv4 when it has an IPv4 address. Problems that only appear over IPv6 or intermittently can be missed.',
      ],
      outcomes: {
        consistent: {
          summary: (p) =>
            `The ${str(p, 'parent')} registry and the domain’s own nameservers agree on the nameserver list, and every nameserver answers authoritatively.`,
        },
        lame: {
          summary: (p) =>
            `These nameservers are listed for the domain but do not answer for it with authority: ${str(p, 'lame')}. Resolvers that pick them get errors or delays.`,
          action:
            'Add the zone to these servers, or remove them from the nameserver list at your registrar.',
        },
        mismatch: {
          summary: (p) =>
            `The registry lists ${str(p, 'parentNs')}, but the domain’s nameservers list ${str(p, 'childNs')}. Resolvers may use either set.`,
          action: 'Make the NS records in your zone match the nameservers set at your registrar.',
        },
        'serial-mismatch': {
          summary: (p) =>
            `The nameservers report different zone versions (SOA serials ${str(p, 'serials')}). Some may be serving outdated records.`,
          action:
            'If you changed records recently, wait a few minutes and check again. If it persists, zone transfers to the secondary servers are failing.',
        },
        'servers-unreachable': {
          summary:
            'None of the nameservers answered our direct queries, although resolvers reach them. They may filter queries from our network.',
        },
        'parent-unreachable': {
          summary: (p) =>
            `The ${str(p, 'parent')} registry servers could not be asked, so the delegation could not be compared.`,
        },
        'no-nameservers': { summary: 'There is no nameserver list to compare. See “Nameservers”.' },
        'not-measured': { summary: 'The nameservers could not be looked up this time.' },
      },
    },
    'dns.soa': {
      title: 'Zone timers (SOA)',
      outcomes: {
        ok: { summary: (p) => `The SOA record of ${str(p, 'zone')} uses sensible timers.` },
        'negative-ttl-long': {
          summary: (p) =>
            `Resolvers remember that a name does not exist for ${str(p, 'negativeHours')} hours (negative TTL ${str(p, 'negativeTtl')} s). A record you add can stay invisible that long to anyone who asked before.`,
          action: 'Lower the last SOA value (minimum) to one to three hours (3600–10800).',
        },
        'expire-short': {
          summary: (p) =>
            `Secondary nameservers stop answering after ${str(p, 'expire')} seconds without reaching the primary. A short outage of the primary can take the domain down.`,
          action:
            'Set the SOA expire value to at least one week (604800), commonly two to four weeks.',
        },
        'no-soa': { summary: 'No SOA record was returned. See “Nameservers”.' },
        'no-zone': {
          summary: 'This name is not under a public suffix, so it has no registered zone to check.',
        },
        'not-measured': { summary: 'The SOA record could not be looked up this time.' },
      },
    },
    'dns.caa': {
      title: 'Certificate authority restrictions (CAA)',
      limitations: [
        'The current certificate’s issuer is matched to a CAA name from a table of common authorities; for others the match is not judged.',
      ],
      outcomes: {
        none: {
          summary:
            'No CAA records: any public certificate authority may issue certificates for this name. CAA is optional.',
        },
        authorized: {
          summary: (p) =>
            `CAA allows ${str(p, 'allowed')}, which includes the authority that issued the current certificate.`,
        },
        present: {
          summary: (p) =>
            `CAA records limit issuance to ${str(p, 'allowed') || 'the listed authorities'}.`,
        },
        'issuer-not-authorized': {
          summary: (p) =>
            `CAA allows only ${str(p, 'allowed')}, but the current certificate comes from ${str(p, 'issuer')}. The next renewal from that authority will be refused.`,
          action: (p) =>
            `Add an issue record for ${list(p, 'expected')[0] ?? 'your certificate authority'}, or switch to an allowed authority before the certificate expires.`,
        },
        'issuance-forbidden': {
          summary:
            'CAA forbids every certificate authority from issuing certificates. Renewals will fail.',
          action:
            'Add an issue record for the authority you use, unless this name should never have a certificate.',
        },
        'unknown-critical': {
          summary: (p) =>
            `CAA contains a critical tag certificate authorities do not understand (${str(p, 'tags')}). They must refuse to issue.`,
          action: 'Remove the tag or clear its critical flag.',
        },
        'lookup-fails': {
          summary: (p) =>
            `CAA lookups for ${str(p, 'name')} fail. Certificate authorities treat that as a refusal, so issuing and renewing certificates fails.`,
          action:
            'Make sure the nameservers answer CAA queries (an empty answer is fine). Some old DNS servers reject unknown record types.',
        },
        'no-zone': { summary: 'This name is not under a public suffix.' },
        'not-measured': { summary: 'CAA records could not be looked up this time.' },
      },
    },
    'dns.dnssec': {
      title: 'DNSSEC',
      limitations: [
        'Validation is judged by the configured resolver. DS and DNSKEY records are compared by algorithm, not cryptographically verified here.',
      ],
      outcomes: {
        validated: {
          summary: (p) =>
            `${str(p, 'zone')} is signed with DNSSEC and validates, so resolvers can detect forged answers.`,
        },
        unsigned: {
          summary: (p) =>
            `${str(p, 'zone')} is not signed with DNSSEC. That is common and optional; signing protects visitors against forged DNS answers if your DNS provider supports it.`,
        },
        'not-delegated': {
          summary:
            'The zone publishes DNSSEC keys, but the registry has no DS record for it, so validation is not active.',
          action:
            'Add the DS record your DNS provider shows to the domain at your registrar, or turn off signing if you do not plan to use it.',
        },
        bogus: {
          summary:
            'DNSSEC validation fails for this domain. Validating resolvers, used by a large share of internet users, refuse to answer at all: website and mail become unreachable for them.',
          action:
            'Usually the DS record at the registrar no longer matches the zone’s keys, often after a DNS provider change. Update or remove the DS record at your registrar.',
        },
        'weak-algorithm': {
          summary: (p) =>
            `The zone is signed with an outdated algorithm (${str(p, 'algorithms')}).`,
          action:
            'Roll over to algorithm 13 (ECDSA P-256) or 8 (RSA/SHA-256) with your DNS provider.',
        },
        'not-validated': {
          summary:
            'A DS record exists, but the resolver did not confirm the signatures, although it validates other zones.',
          action: 'Check the zone’s signatures and DS record with your DNS provider.',
        },
        'resolver-not-validating': {
          summary:
            'The zone appears signed, but the resolver used for this check does not validate DNSSEC, so the result cannot be confirmed.',
        },
        servfail: {
          summary:
            'The resolver failed for this domain even with validation turned off, so the problem is not DNSSEC. See “Nameservers”.',
        },
        'no-zone': { summary: 'This name is not under a public suffix.' },
        'not-measured': { summary: 'DNSSEC records could not be looked up this time.' },
      },
    },
    'dns.propagation': {
      title: 'Same answer from public resolvers',
      limitations: [
        'A handful of public resolvers are compared. Other resolvers may still hold older answers until their cached copy expires.',
      ],
      outcomes: {
        consistent: {
          summary: (p) =>
            `${str(p, 'resolvers')} all return the same ${str(p, 'type')} records for ${str(p, 'name')}.`,
        },
        varies: {
          summary: (p) =>
            `Public resolvers return different addresses for ${str(p, 'name')}. That is normal for sites behind a CDN or geographic DNS.`,
        },
        partial: {
          summary: (p) =>
            `Some resolvers find ${str(p, 'type')} records for ${str(p, 'name')} and others do not. A recent change may still be spreading, or one of the nameservers answers differently.`,
          action:
            'If you changed DNS within the last day, wait for the old TTL to pass. Otherwise check that all nameservers have the same zone.',
        },
        different: {
          summary: (p) =>
            `Resolvers disagree about the ${str(p, 'type')} records of ${str(p, 'name')}. Mail may be delivered to different servers depending on the sender.`,
          action:
            'If you changed MX records recently, wait for the old TTL to pass and check again.',
        },
        disabled: {
          summary: 'Comparison across public resolvers is turned off in this installation.',
        },
        'not-measured': { summary: 'Too few public resolvers answered to compare.' },
      },
    },
  },
  labels: {
    nameservers: 'Nameservers',
    nameserver: 'Nameserver',
    addresses: 'Addresses',
    address: 'Address',
    parent_ns: 'Nameservers listed by the registry',
    authoritative_answers: 'Answers from the nameservers',
    authoritative: 'Authoritative',
    serial: 'SOA serial',
    problem: 'Problem',
    primary_ns: 'Primary nameserver',
    refresh: 'Refresh (s)',
    retry: 'Retry (s)',
    expire: 'Expire (s)',
    negative_ttl: 'Negative TTL (s)',
    ds_records: 'DS records at the registry',
    dnskey_records: 'DNSKEY records',
    authenticated: 'Validated by resolver (AD flag)',
    resolver_answers: 'Answers by resolver',
    answer: 'Answer',
  },
} satisfies MessageBundle;

export const sr: TranslationOf<typeof en> = {
  checks: {
    'dns.addresses': {
      title: 'IP adrese',
      limitations: [RESOLVER_SR],
      outcomes: {
        'dual-stack': {
          summary: (p) =>
            `${str(p, 'hostname')} ima IPv4 (${str(p, 'ipv4')}) i IPv6 (${str(p, 'ipv6')}) adrese.`,
        },
        'ipv4-only': {
          summary: (p) =>
            `${str(p, 'hostname')} ima IPv4 adresu (${str(p, 'ipv4')}), a nema IPv6. To danas radi za sve; IPv6 nije obavezan.`,
        },
        'ipv6-only': {
          summary: (p) =>
            `${str(p, 'hostname')} ima samo IPv6 adrese. Posetioci na mrežama bez IPv6, kojih je i dalje mnogo, ne mogu da ga otvore.`,
          action: 'Dodajte A zapis sa IPv4 adresom.',
        },
        'non-public': {
          summary: (p) =>
            `${str(p, 'hostname')} pokazuje na adrese koje nisu dostupne sa interneta: ${str(p, 'nonPublic')}.`,
          action:
            'Zamenite ih javnim adresama servera. Privatne adrese pripadaju samo internom DNS-u.',
        },
        'apex-cname': {
          summary: (p) =>
            `Sam domen (${str(p, 'hostname')}) je CNAME. DNS ne dozvoljava CNAME pored SOA i NS zapisa koje svaki domen ima, pa email i drugi zapisi mogu prestati da rade.`,
          action:
            'Zamenite CNAME A/AAAA zapisima ili koristite ALIAS/ANAME/flattening opciju vašeg DNS provajdera.',
        },
        'no-addresses': {
          summary: 'Adrese nisu pronađene. „Sajt odgovara” objašnjava šta to znači za posetioce.',
        },
        'not-measured': { summary: 'Resolver nije odgovorio, pa adrese nisu mogle da se provere.' },
      },
    },
    'dns.nameservers': {
      title: 'Nameserveri',
      limitations: [RESOLVER_SR],
      outcomes: {
        ok: {
          summary: (p) =>
            `${str(p, 'zone')} opslužuje ${list(p, 'nameservers').length} nameservera: ${str(p, 'nameservers')}.`,
        },
        single: {
          summary: (p) =>
            `${str(p, 'zone')} ima samo jedan nameserver (${str(p, 'nameservers')}). Ako on padne, ceo domen, zajedno sa sajtom i email-om, prestaje da radi.`,
          action: 'Dodajte bar još jedan nameserver, najbolje na drugoj mreži.',
        },
        'same-network': {
          summary: (p) =>
            `Svi nameserveri su u istoj mreži (${str(p, 'network')}). Kvar u njoj gasi ceo domen.`,
          action: 'Postavite bar jedan nameserver na drugu mrežu ili kod drugog provajdera.',
        },
        'some-unresolvable': {
          summary: (p) =>
            `Ovi nameserveri nemaju adresu i ne mogu da se pitaju: ${str(p, 'unresolved')}. Resolveri koji njih probaju prvo odgovaraju sporije ili ne uspevaju.`,
          action:
            'Ispravite adresne zapise ovih nameservera ili ih uklonite iz delegacije kod registra.',
        },
        unresolvable: {
          summary: (p) =>
            `Nijedan nameserver domena ${str(p, 'zone')} nema adresu, pa ništa u domenu ne može da se razreši.`,
          action: 'Ispravite imena nameservera kod registra.',
        },
        nxdomain: {
          summary: (p) =>
            `${str(p, 'zone')} ne postoji u DNS-u. Možda nije registrovan, istekao je ili ga je registar suspendovao.`,
          action: 'Proverite status registracije kod registra.',
        },
        servfail: {
          summary: (p) =>
            `Resolveri vraćaju grešku za ${str(p, 'zone')} (SERVFAIL). Najčešći uzroci su nameserveri koji ne odgovaraju ili neispravan DNSSEC.`,
          action:
            'Proverite da nameserveri navedeni kod registra rade i opslužuju ovaj domen, i pogledajte DNSSEC rezultat ispod.',
        },
        'no-ns': {
          summary: (p) => `Za ${str(p, 'zone')} nisu vraćeni NS zapisi (${str(p, 'rcode')}).`,
          action: 'Proverite delegaciju kod registra.',
        },
        'no-zone': {
          summary: 'Ovo ime nije pod javnim sufiksom, pa nema registrovanu zonu za proveru.',
        },
        'not-measured': {
          summary: 'Resolver nije odgovorio, pa nameserveri nisu mogli da se provere.',
        },
      },
    },
    'dns.delegation': {
      title: 'Delegacija i usklađenost nameservera',
      limitations: [
        'Svaki nameserver se pita jednom, preko IPv4 kad ima IPv4 adresu. Problemi koji se javljaju samo preko IPv6 ili povremeno mogu da promaknu.',
      ],
      outcomes: {
        consistent: {
          summary: (p) =>
            `Registar za ${str(p, 'parent')} i nameserveri domena slažu se oko liste nameservera, i svaki nameserver odgovara autoritativno.`,
        },
        lame: {
          summary: (p) =>
            `Ovi nameserveri su navedeni za domen, ali za njega ne odgovaraju autoritativno: ${str(p, 'lame')}. Resolveri koji ih izaberu dobijaju greške ili kašnjenje.`,
          action: 'Dodajte zonu na ove servere ili ih uklonite sa liste nameservera kod registra.',
        },
        mismatch: {
          summary: (p) =>
            `Registar navodi ${str(p, 'parentNs')}, a nameserveri domena navode ${str(p, 'childNs')}. Resolveri mogu koristiti bilo koju listu.`,
          action: 'Uskladite NS zapise u zoni sa nameserverima podešenim kod registra.',
        },
        'serial-mismatch': {
          summary: (p) =>
            `Nameserveri prijavljuju različite verzije zone (SOA serijski brojevi ${str(p, 'serials')}). Neki možda služe zastarele zapise.`,
          action:
            'Ako ste skoro menjali zapise, sačekajte nekoliko minuta i proverite ponovo. Ako se ne promeni, prenos zone na sekundarne servere ne radi.',
        },
        'servers-unreachable': {
          summary:
            'Nijedan nameserver nije odgovorio na naše direktne upite, iako ih resolveri dosežu. Možda filtriraju upite iz naše mreže.',
        },
        'parent-unreachable': {
          summary: (p) =>
            `Serveri registra za ${str(p, 'parent')} nisu mogli da se pitaju, pa delegacija nije upoređena.`,
        },
        'no-nameservers': {
          summary: 'Nema liste nameservera za poređenje. Pogledajte „Nameserveri”.',
        },
        'not-measured': { summary: 'Nameserveri ovaj put nisu mogli da se provere.' },
      },
    },
    'dns.soa': {
      title: 'Tajmeri zone (SOA)',
      outcomes: {
        ok: { summary: (p) => `SOA zapis domena ${str(p, 'zone')} koristi razumne tajmere.` },
        'negative-ttl-long': {
          summary: (p) =>
            `Resolveri pamte da ime ne postoji ${str(p, 'negativeHours')} sati (negativni TTL ${str(p, 'negativeTtl')} s). Zapis koji dodate može toliko dugo ostati nevidljiv onima koji su ranije pitali.`,
          action: 'Smanjite poslednju SOA vrednost (minimum) na jedan do tri sata (3600–10800).',
        },
        'expire-short': {
          summary: (p) =>
            `Sekundarni nameserveri prestaju da odgovaraju posle ${str(p, 'expire')} sekundi bez kontakta sa primarnim. Kratak prekid primarnog može da ugasi domen.`,
          action:
            'Podesite SOA expire na najmanje nedelju dana (604800), obično dve do četiri nedelje.',
        },
        'no-soa': { summary: 'SOA zapis nije vraćen. Pogledajte „Nameserveri”.' },
        'no-zone': {
          summary: 'Ovo ime nije pod javnim sufiksom, pa nema registrovanu zonu za proveru.',
        },
        'not-measured': { summary: 'SOA zapis ovaj put nije mogao da se proveri.' },
      },
    },
    'dns.caa': {
      title: 'Ograničenja za sertifikaciona tela (CAA)',
      limitations: [
        'Izdavalac trenutnog sertifikata se povezuje sa CAA imenom iz tabele poznatih sertifikacionih tela; za ostale se poklapanje ne ocenjuje.',
      ],
      outcomes: {
        none: {
          summary:
            'Nema CAA zapisa: svako javno sertifikaciono telo može da izda sertifikat za ovo ime. CAA nije obavezan.',
        },
        authorized: {
          summary: (p) =>
            `CAA dozvoljava ${str(p, 'allowed')}, što uključuje telo koje je izdalo trenutni sertifikat.`,
        },
        present: {
          summary: (p) =>
            `CAA zapisi ograničavaju izdavanje na ${str(p, 'allowed') || 'navedena tela'}.`,
        },
        'issuer-not-authorized': {
          summary: (p) =>
            `CAA dozvoljava samo ${str(p, 'allowed')}, a trenutni sertifikat je izdao ${str(p, 'issuer')}. Sledeće obnavljanje kod tog izdavaoca biće odbijeno.`,
          action: (p) =>
            `Dodajte issue zapis za ${list(p, 'expected')[0] ?? 'vaše sertifikaciono telo'} ili pređite na dozvoljeno telo pre isteka sertifikata.`,
        },
        'issuance-forbidden': {
          summary:
            'CAA zabranjuje svim sertifikacionim telima da izdaju sertifikate. Obnavljanje neće uspeti.',
          action:
            'Dodajte issue zapis za telo koje koristite, osim ako ovo ime nikada ne treba da ima sertifikat.',
        },
        'unknown-critical': {
          summary: (p) =>
            `CAA sadrži kritičnu oznaku koju sertifikaciona tela ne razumeju (${str(p, 'tags')}). Ona tada moraju da odbiju izdavanje.`,
          action: 'Uklonite oznaku ili joj skinite kritičnu zastavicu.',
        },
        'lookup-fails': {
          summary: (p) =>
            `CAA upiti za ${str(p, 'name')} vraćaju grešku. Sertifikaciona tela to tumače kao zabranu, pa izdavanje i obnavljanje ne uspevaju.`,
          action:
            'Proverite da nameserveri odgovaraju na CAA upite (prazan odgovor je u redu). Neki stari DNS serveri odbijaju nepoznate tipove zapisa.',
        },
        'no-zone': { summary: 'Ovo ime nije pod javnim sufiksom.' },
        'not-measured': { summary: 'CAA zapisi ovaj put nisu mogli da se provere.' },
      },
    },
    'dns.dnssec': {
      title: 'DNSSEC',
      limitations: [
        'Validaciju ocenjuje podešeni resolver. DS i DNSKEY zapisi se ovde porede po algoritmu, a ne proveravaju kriptografski.',
      ],
      outcomes: {
        validated: {
          summary: (p) =>
            `${str(p, 'zone')} je potpisan DNSSEC-om i validacija prolazi, pa resolveri mogu da otkriju lažne odgovore.`,
        },
        unsigned: {
          summary: (p) =>
            `${str(p, 'zone')} nije potpisan DNSSEC-om. To je uobičajeno i nije obavezno; potpisivanje štiti posetioce od lažnih DNS odgovora, ako ga vaš DNS provajder podržava.`,
        },
        'not-delegated': {
          summary:
            'Zona objavljuje DNSSEC ključeve, ali registar nema DS zapis za nju, pa validacija nije aktivna.',
          action:
            'Dodajte DS zapis koji prikazuje vaš DNS provajder domenu kod registra ili isključite potpisivanje ako ga ne planirate.',
        },
        bogus: {
          summary:
            'DNSSEC validacija za ovaj domen ne prolazi. Resolveri koji validiraju, a koristi ih veliki deo korisnika interneta, uopšte ne odgovaraju: sajt i email su im nedostupni.',
          action:
            'Najčešće DS zapis kod registra više ne odgovara ključevima zone, često posle promene DNS provajdera. Ažurirajte ili uklonite DS zapis kod registra.',
        },
        'weak-algorithm': {
          summary: (p) => `Zona je potpisana zastarelim algoritmom (${str(p, 'algorithms')}).`,
          action: 'Kod DNS provajdera pređite na algoritam 13 (ECDSA P-256) ili 8 (RSA/SHA-256).',
        },
        'not-validated': {
          summary:
            'DS zapis postoji, ali resolver nije potvrdio potpise, iako druge zone validira.',
          action: 'Proverite potpise zone i DS zapis sa DNS provajderom.',
        },
        'resolver-not-validating': {
          summary:
            'Zona deluje potpisano, ali resolver korišćen za ovu proveru ne validira DNSSEC, pa rezultat ne može da se potvrdi.',
        },
        servfail: {
          summary:
            'Resolver vraća grešku za ovaj domen i kad je validacija isključena, pa problem nije DNSSEC. Pogledajte „Nameserveri”.',
        },
        'no-zone': { summary: 'Ovo ime nije pod javnim sufiksom.' },
        'not-measured': { summary: 'DNSSEC zapisi ovaj put nisu mogli da se provere.' },
      },
    },
    'dns.propagation': {
      title: 'Isti odgovor javnih resolvera',
      limitations: [
        'Poredi se nekoliko javnih resolvera. Drugi resolveri mogu i dalje imati starije odgovore dok im kopija u kešu ne istekne.',
      ],
      outcomes: {
        consistent: {
          summary: (p) =>
            `${str(p, 'resolvers')} vraćaju iste ${str(p, 'type')} zapise za ${str(p, 'name')}.`,
        },
        varies: {
          summary: (p) =>
            `Javni resolveri vraćaju različite adrese za ${str(p, 'name')}. To je normalno za sajtove iza CDN-a ili geografskog DNS-a.`,
        },
        partial: {
          summary: (p) =>
            `Neki resolveri nalaze ${str(p, 'type')} zapise za ${str(p, 'name')}, a neki ne. Skorašnja izmena se možda još širi ili jedan od nameservera odgovara drugačije.`,
          action:
            'Ako ste menjali DNS u poslednjih dan, sačekajte da istekne stari TTL. U suprotnom proverite da svi nameserveri imaju istu zonu.',
        },
        different: {
          summary: (p) =>
            `Resolveri se ne slažu oko ${str(p, 'type')} zapisa za ${str(p, 'name')}. Pošta može da stiže na različite servere, zavisno od pošiljaoca.`,
          action:
            'Ako ste skoro menjali MX zapise, sačekajte da istekne stari TTL i proverite ponovo.',
        },
        disabled: { summary: 'Poređenje javnih resolvera je isključeno u ovoj instalaciji.' },
        'not-measured': { summary: 'Premalo javnih resolvera je odgovorilo da bi se poredili.' },
      },
    },
  },
  labels: {
    nameservers: 'Nameserveri',
    nameserver: 'Nameserver',
    addresses: 'Adrese',
    address: 'Adresa',
    parent_ns: 'Nameserveri prema registru',
    authoritative_answers: 'Odgovori nameservera',
    authoritative: 'Autoritativan',
    serial: 'SOA serijski broj',
    problem: 'Problem',
    primary_ns: 'Primarni nameserver',
    refresh: 'Refresh (s)',
    retry: 'Retry (s)',
    expire: 'Expire (s)',
    negative_ttl: 'Negativni TTL (s)',
    ds_records: 'DS zapisi kod registra',
    dnskey_records: 'DNSKEY zapisi',
    authenticated: 'Validirao resolver (AD zastavica)',
    resolver_answers: 'Odgovori po resolveru',
    answer: 'Odgovor',
  },
};
