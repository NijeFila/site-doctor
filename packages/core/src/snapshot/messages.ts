import { str, type Text } from '../i18n/catalog.js';
import type { Locale } from '../report/types.js';

/**
 * Texts for comparison changes and checklist items. Params: subject, before, after, and
 * code-specific extras.
 */
type Catalog = Record<string, Text>;

const en: Catalog = {
  'dns.not-observed': (p) =>
    `${str(p, 'subject')} could not be looked up in one of the snapshots, so it is not compared.`,
  'dns.addresses-changed': (p) =>
    `${str(p, 'subject')} now points to ${str(p, 'after')} instead of ${str(p, 'before')}. Expected if the site moved to another server.`,
  'dns.addresses-removed': (p) =>
    `${str(p, 'subject')} no longer has any address (was ${str(p, 'before')}). Visitors cannot reach this name.`,
  'dns.addresses-added': (p) => `${str(p, 'subject')} now has an address: ${str(p, 'after')}.`,
  'dns.nameservers-changed': (p) =>
    `The domain moved from nameservers ${str(p, 'before')} to ${str(p, 'after')}. Every record must exist at the new provider, or it disappears.`,
  'dns.mx-changed': (p) =>
    `Mail servers changed from ${str(p, 'before')} to ${str(p, 'after')}. Mail now goes elsewhere.`,
  'dns.mx-removed': (p) =>
    `The MX records are gone (were ${str(p, 'before')}). Incoming mail will bounce or be delivered to the wrong server.`,
  'dns.txt-removed': (p) =>
    `TXT records disappeared from ${str(p, 'subject')}: ${str(p, 'before')}. Verification tokens (Google, Microsoft, others) stop working when removed.`,
  'dns.txt-added': (p) => `New TXT records at ${str(p, 'subject')}: ${str(p, 'after')}.`,
  'dns.caa-changed': (p) =>
    `CAA records changed from ${str(p, 'before') || 'none'} to ${str(p, 'after') || 'none'}. Make sure they allow the authority that renews the certificate.`,
  'dns.ds-changed': (p) =>
    `The DNSSEC DS record changed from ${str(p, 'before') || 'none'} to ${str(p, 'after') || 'none'}.`,
  'dns.ds-stale': (p) =>
    `The nameservers changed but the DS record at the registry did not (${str(p, 'after')}). If the new provider signs with different keys, DNSSEC validation fails and the domain becomes unreachable for many users.`,
  'dns.soa-changed': (p) =>
    `The SOA primary nameserver changed from ${str(p, 'before')} to ${str(p, 'after')}.`,
  'dns.record-changed': (p) =>
    `${str(p, 'subject')} changed from ${str(p, 'before') || 'none'} to ${str(p, 'after') || 'none'}.`,
  'email.spf-changed': (p) =>
    `The SPF record changed from “${str(p, 'before')}” to “${str(p, 'after')}”. Mail from senders no longer listed will fail SPF.`,
  'email.spf-removed': (p) =>
    `The SPF record was removed (was “${str(p, 'before')}”). Receivers lose the list of allowed senders.`,
  'email.dmarc-changed': (p) =>
    `The DMARC record changed from “${str(p, 'before')}” to “${str(p, 'after')}”.`,
  'email.dmarc-removed': (p) => `The DMARC record was removed (was “${str(p, 'before')}”).`,
  'email.dkim-changed': (p) =>
    `The DKIM key at ${str(p, 'subject')} changed. Mail signed with the old key fails DKIM.`,
  'email.dkim-removed': (p) =>
    `The DKIM key at ${str(p, 'subject')} was removed. Mail signed with this selector fails DKIM.`,
  'email.record-removed': (p) => `${str(p, 'subject')} was removed (was “${str(p, 'before')}”).`,
  'page.not-observed': (p) =>
    `${str(p, 'subject')} could not be loaded in one of the snapshots because of a problem on our side, so it is not compared.`,
  'page.unreachable': (p) => `${str(p, 'subject')} no longer loads (${str(p, 'after')}).`,
  'page.status-error': (p) =>
    `${str(p, 'subject')} now answers HTTP ${str(p, 'after')} instead of ${str(p, 'before')}.`,
  'page.status-fixed': (p) =>
    `${str(p, 'subject')} works again: HTTP ${str(p, 'after')} instead of ${str(p, 'before')}.`,
  'page.redirect-changed': (p) =>
    `${str(p, 'subject')} now ends at ${str(p, 'after')} instead of ${str(p, 'before')}.`,
  'page.noindex-added': (p) =>
    `${str(p, 'subject')} now forbids indexing. It will drop out of search results.`,
  'page.noindex-removed': (p) => `${str(p, 'subject')} no longer forbids indexing.`,
  'page.canonical-changed': (p) =>
    `The canonical address of ${str(p, 'subject')} changed from ${str(p, 'before') || 'none'} to ${str(p, 'after') || 'none'}.`,
  'page.title-changed': (p) =>
    `The title of ${str(p, 'subject')} changed from “${str(p, 'before')}” to “${str(p, 'after')}”.`,
  'page.description-changed': (p) => `The meta description of ${str(p, 'subject')} changed.`,
  'page.h1-changed': (p) =>
    `The main heading of ${str(p, 'subject')} changed from “${str(p, 'before')}” to “${str(p, 'after')}”.`,
  'page.hreflang-changed': (p) => `The language versions declared by ${str(p, 'subject')} changed.`,
  'page.content-changed': (p) =>
    `The HTML of ${str(p, 'subject')} differs; status, title and indexing signals did not change.`,
  'tls.unavailable': (p) => `HTTPS no longer works for ${str(p, 'subject')} (${str(p, 'after')}).`,
  'tls.untrusted': (p) =>
    `The certificate of ${str(p, 'subject')} is no longer trusted by browsers.`,
  'tls.hostname': (p) => `The certificate no longer covers ${str(p, 'subject')}.`,
  'tls.names-removed': (p) => `The new certificate no longer covers ${str(p, 'before')}.`,
  'tls.issuer-changed': (p) =>
    `The certificate is now issued by ${str(p, 'after')} instead of ${str(p, 'before')}.`,
  'tls.expires-soon': (p) => `The certificate in use now expires on ${str(p, 'after')}.`,
  'tls.fixed': (p) => `HTTPS works now for ${str(p, 'subject')}.`,
  'robots.blocked': () => 'robots.txt now blocks Googlebot from the whole site.',
  'robots.unblocked': () => 'robots.txt no longer blocks Googlebot from the whole site.',
  'robots.error': (p) =>
    `robots.txt now fails (${str(p, 'after')}); crawlers treat that as “site closed”.`,
  'robots.sitemap-removed': (p) => `robots.txt no longer declares ${str(p, 'before')}.`,
  'checklist.recreate': (p) => `${str(p, 'subject')}: ${str(p, 'before')}`,
  'checklist.lower-ttl': (p) =>
    `Lower the TTL of address and mail records (now up to ${str(p, 'ttl')} s) to 300 s at least ${str(p, 'ttl')} seconds before switching, so a rollback takes effect quickly.`,
  'checklist.start-page': () => 'The start page loads (HTTP 2xx).',
  'checklist.selected-pages': () => 'Every compared page keeps a working status.',
  'checklist.https': () => 'HTTPS works with a trusted certificate that covers the hostname.',
  'checklist.certificate-time': () => 'The certificate is valid for at least another two weeks.',
  'checklist.indexing': () =>
    'No page started forbidding indexing, and robots.txt still allows crawling.',
  'checklist.canonicals': () => 'Canonical addresses did not change unexpectedly.',
  'checklist.mail-routing': () => 'Mail is delivered to the intended servers (MX).',
  'checklist.spf-dmarc': () => 'SPF and DMARC records are still published.',
  'checklist.dnssec': () => 'DNSSEC (DS record) matches the nameservers in use.',
};

const sr: Catalog = {
  'dns.not-observed': (p) =>
    `${str(p, 'subject')} nije mogao da se proveri u jednom od snimaka, pa se ne poredi.`,
  'dns.addresses-changed': (p) =>
    `${str(p, 'subject')} sada pokazuje na ${str(p, 'after')} umesto na ${str(p, 'before')}. Očekivano ako je sajt prešao na drugi server.`,
  'dns.addresses-removed': (p) =>
    `${str(p, 'subject')} više nema adresu (bila je ${str(p, 'before')}). Posetioci ne mogu da dođu do ovog imena.`,
  'dns.addresses-added': (p) => `${str(p, 'subject')} sada ima adresu: ${str(p, 'after')}.`,
  'dns.nameservers-changed': (p) =>
    `Domen je prešao sa nameservera ${str(p, 'before')} na ${str(p, 'after')}. Svaki zapis mora da postoji kod novog provajdera, inače nestaje.`,
  'dns.mx-changed': (p) =>
    `Mail serveri su promenjeni sa ${str(p, 'before')} na ${str(p, 'after')}. Pošta sada ide na drugo mesto.`,
  'dns.mx-removed': (p) =>
    `MX zapisi su nestali (bili su ${str(p, 'before')}). Dolazna pošta će se vraćati ili stizati na pogrešan server.`,
  'dns.txt-removed': (p) =>
    `Sa ${str(p, 'subject')} su nestali TXT zapisi: ${str(p, 'before')}. Verifikacioni zapisi (Google, Microsoft i drugi) prestaju da važe kada se uklone.`,
  'dns.txt-added': (p) => `Novi TXT zapisi na ${str(p, 'subject')}: ${str(p, 'after')}.`,
  'dns.caa-changed': (p) =>
    `CAA zapisi su promenjeni sa ${str(p, 'before') || 'nijednog'} na ${str(p, 'after') || 'nijedan'}. Proverite da dozvoljavaju telo koje obnavlja sertifikat.`,
  'dns.ds-changed': (p) =>
    `DNSSEC DS zapis je promenjen sa ${str(p, 'before') || 'nijednog'} na ${str(p, 'after') || 'nijedan'}.`,
  'dns.ds-stale': (p) =>
    `Nameserveri su promenjeni, ali DS zapis kod registra nije (${str(p, 'after')}). Ako novi provajder potpisuje drugim ključevima, DNSSEC validacija pada i domen postaje nedostupan mnogim korisnicima.`,
  'dns.soa-changed': (p) =>
    `Primarni nameserver u SOA zapisu je promenjen sa ${str(p, 'before')} na ${str(p, 'after')}.`,
  'dns.record-changed': (p) =>
    `${str(p, 'subject')} je promenjen sa ${str(p, 'before') || 'ničega'} na ${str(p, 'after') || 'ništa'}.`,
  'email.spf-changed': (p) =>
    `SPF zapis je promenjen sa „${str(p, 'before')}” na „${str(p, 'after')}”. Pošta pošiljalaca koji više nisu navedeni neće proći SPF.`,
  'email.spf-removed': (p) =>
    `SPF zapis je uklonjen (bio je „${str(p, 'before')}”). Primaoci gube listu dozvoljenih pošiljalaca.`,
  'email.dmarc-changed': (p) =>
    `DMARC zapis je promenjen sa „${str(p, 'before')}” na „${str(p, 'after')}”.`,
  'email.dmarc-removed': (p) => `DMARC zapis je uklonjen (bio je „${str(p, 'before')}”).`,
  'email.dkim-changed': (p) =>
    `DKIM ključ na ${str(p, 'subject')} je promenjen. Pošta potpisana starim ključem ne prolazi DKIM.`,
  'email.dkim-removed': (p) =>
    `DKIM ključ na ${str(p, 'subject')} je uklonjen. Pošta potpisana ovim selektorom ne prolazi DKIM.`,
  'email.record-removed': (p) => `${str(p, 'subject')} je uklonjen (bio je „${str(p, 'before')}”).`,
  'page.not-observed': (p) =>
    `${str(p, 'subject')} nije mogla da se učita u jednom od snimaka zbog problema na našoj strani, pa se ne poredi.`,
  'page.unreachable': (p) => `${str(p, 'subject')} se više ne učitava (${str(p, 'after')}).`,
  'page.status-error': (p) =>
    `${str(p, 'subject')} sada odgovara sa HTTP ${str(p, 'after')} umesto ${str(p, 'before')}.`,
  'page.status-fixed': (p) =>
    `${str(p, 'subject')} ponovo radi: HTTP ${str(p, 'after')} umesto ${str(p, 'before')}.`,
  'page.redirect-changed': (p) =>
    `${str(p, 'subject')} se sada završava na ${str(p, 'after')} umesto na ${str(p, 'before')}.`,
  'page.noindex-added': (p) =>
    `${str(p, 'subject')} sada zabranjuje indeksiranje. Ispašće iz rezultata pretrage.`,
  'page.noindex-removed': (p) => `${str(p, 'subject')} više ne zabranjuje indeksiranje.`,
  'page.canonical-changed': (p) =>
    `Kanonska adresa stranice ${str(p, 'subject')} je promenjena sa ${str(p, 'before') || 'nijedne'} na ${str(p, 'after') || 'nijednu'}.`,
  'page.title-changed': (p) =>
    `Naslov stranice ${str(p, 'subject')} je promenjen sa „${str(p, 'before')}” na „${str(p, 'after')}”.`,
  'page.description-changed': (p) => `Meta opis stranice ${str(p, 'subject')} je promenjen.`,
  'page.h1-changed': (p) =>
    `Glavni naslov stranice ${str(p, 'subject')} je promenjen sa „${str(p, 'before')}” na „${str(p, 'after')}”.`,
  'page.hreflang-changed': (p) => `Jezičke verzije koje navodi ${str(p, 'subject')} su promenjene.`,
  'page.content-changed': (p) =>
    `HTML stranice ${str(p, 'subject')} se razlikuje; status, naslov i signali za indeksiranje nisu promenjeni.`,
  'tls.unavailable': (p) => `HTTPS više ne radi za ${str(p, 'subject')} (${str(p, 'after')}).`,
  'tls.untrusted': (p) => `Pregledači više ne veruju sertifikatu za ${str(p, 'subject')}.`,
  'tls.hostname': (p) => `Sertifikat više ne pokriva ${str(p, 'subject')}.`,
  'tls.names-removed': (p) => `Novi sertifikat više ne pokriva ${str(p, 'before')}.`,
  'tls.issuer-changed': (p) =>
    `Sertifikat sada izdaje ${str(p, 'after')} umesto ${str(p, 'before')}.`,
  'tls.expires-soon': (p) => `Sertifikat koji se sada koristi ističe ${str(p, 'after')}.`,
  'tls.fixed': (p) => `HTTPS sada radi za ${str(p, 'subject')}.`,
  'robots.blocked': () => 'robots.txt sada blokira Googlebot za ceo sajt.',
  'robots.unblocked': () => 'robots.txt više ne blokira Googlebot za ceo sajt.',
  'robots.error': (p) =>
    `robots.txt sada vraća grešku (${str(p, 'after')}); crawleri to tumače kao „sajt zatvoren”.`,
  'robots.sitemap-removed': (p) => `robots.txt više ne navodi ${str(p, 'before')}.`,
  'checklist.recreate': (p) => `${str(p, 'subject')}: ${str(p, 'before')}`,
  'checklist.lower-ttl': (p) =>
    `Smanjite TTL adresnih i mail zapisa (sada do ${str(p, 'ttl')} s) na 300 s najmanje ${str(p, 'ttl')} sekundi pre prebacivanja, da bi eventualni povratak brzo delovao.`,
  'checklist.start-page': () => 'Početna stranica se učitava (HTTP 2xx).',
  'checklist.selected-pages': () => 'Svaka poređena stranica i dalje radi.',
  'checklist.https': () => 'HTTPS radi sa pouzdanim sertifikatom koji pokriva ime.',
  'checklist.certificate-time': () => 'Sertifikat važi još najmanje dve nedelje.',
  'checklist.indexing': () =>
    'Nijedna stranica nije počela da zabranjuje indeksiranje, a robots.txt i dalje dozvoljava obilazak.',
  'checklist.canonicals': () => 'Kanonske adrese se nisu neočekivano promenile.',
  'checklist.mail-routing': () => 'Pošta se isporučuje na predviđene servere (MX).',
  'checklist.spf-dmarc': () => 'SPF i DMARC zapisi su i dalje objavljeni.',
  'checklist.dnssec': () => 'DNSSEC (DS zapis) odgovara nameserverima koji se koriste.',
};

export const comparisonMessages: Record<Locale, Catalog> = { en, sr };
