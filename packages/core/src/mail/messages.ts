import { num, renderText, str, type Text } from '../i18n/catalog.js';
import type { Locale } from '../report/types.js';
import type { MailFinding } from './headers.js';

interface FindingText {
  summary: Text;
  action?: Text;
}

type Catalog = Record<string, FindingText>;

const en: Catalog = {
  'no-headers': {
    summary: 'No email headers were found in the text.',
    action: 'Paste the full original message source (in Gmail: More → Show original).',
  },
  'multiple-from': {
    summary: (p) =>
      `The message has ${num(p, 'count')} From headers. Receivers treat that as malformed and often reject it.`,
  },
  'from-missing': { summary: 'The From header is missing or unreadable.' },
  'no-auth-results': {
    summary:
      'There is no Authentication-Results header, so the receiving server’s SPF, DKIM and DMARC verdicts are not visible.',
    action: 'Use the source of the message as received, not as sent.',
  },
  'dmarc-fail': {
    summary: (p) =>
      `${str(p, 'by')} reports that DMARC failed: the message is not authenticated as coming from its From domain.`,
    action:
      'If this is your own mail, check that it is DKIM-signed with your domain or sent from a server listed in SPF.',
  },
  'dmarc-pass': { summary: (p) => `${str(p, 'by')} reports that DMARC passed.` },
  'spf-fail': {
    summary: (p) =>
      `${str(p, 'by')} reports that SPF failed for ${str(p, 'domain')}: the sending server is not listed in that domain’s SPF record.`,
  },
  'spf-softfail': {
    summary: (p) =>
      `${str(p, 'by')} reports SPF softfail for ${str(p, 'domain')}: the sending server is not listed, and the record ends with ~all.`,
  },
  'dkim-fail': {
    summary: (p) =>
      `${str(p, 'by')} reports that a DKIM signature failed to verify. The message may have been changed in transit, or the key does not match.`,
  },
  'several-results': {
    summary:
      'Several Authentication-Results headers are present. Only the topmost is normally added by your receiving server; the others were added on the way or by the sender and prove nothing.',
  },
  'dkim-none': {
    summary: 'The message carries no DKIM signature.',
    action: 'Enable DKIM signing with your mail provider.',
  },
  'dkim-not-aligned': {
    summary: (p) =>
      `The message is DKIM-signed by ${str(p, 'domains')}, not by ${str(p, 'from')}. For DMARC, the signature must come from the From domain.`,
    action: 'Configure your sending service to sign with your own domain (custom DKIM).',
  },
  'spf-not-aligned': {
    summary: (p) =>
      `The envelope sender domain (${str(p, 'domain')}) differs from the From domain (${str(p, 'from')}), so SPF cannot satisfy DMARC for this message.`,
  },
  'dkim-body-length': {
    summary: (p) =>
      `The DKIM signature from ${str(p, 'domain')} covers only part of the body (l= tag). Content can be appended without breaking the signature.`,
    action: 'Disable the body length limit in the signing configuration.',
  },
  'dkim-sha1': {
    summary: (p) =>
      `The DKIM signature from ${str(p, 'domain')} uses SHA-1, which receivers treat as weak.`,
  },
  'arc-present': {
    summary:
      'The message carries ARC headers: it passed through a forwarder or mailing list that recorded the authentication results it saw.',
  },
  'reply-to-differs': {
    summary: (p) =>
      `Replies go to ${str(p, 'replyTo')}, a different domain than the sender ${str(p, 'from')}. Common for newsletters and help desks; also a sign of phishing.`,
  },
  'display-name-address': {
    summary: (p) =>
      `The display name shows the address ${str(p, 'shown')}, but the actual sender is ${str(p, 'actual')}. This is a common phishing technique.`,
  },
  'delivery-delay': {
    summary: (p) =>
      `One hop took ${num(p, 'minutes')} minutes (at ${str(p, 'by')}). Large gaps usually mean greylisting, queueing or a clock problem.`,
  },
  'date-missing': { summary: 'The Date header is missing; RFC 5322 requires it.' },
  'message-id-missing': {
    summary: 'The Message-ID header is missing. Some spam filters score that negatively.',
  },
  'unsubscribe-missing': {
    summary:
      'The message looks like bulk mail but has no List-Unsubscribe header. Gmail and Yahoo require one from bulk senders.',
  },
  'unsubscribe-no-one-click': {
    summary:
      'List-Unsubscribe is present, but one-click unsubscribe (List-Unsubscribe-Post) is not. Large providers require it from bulk senders.',
  },
  'no-reports': { summary: 'No DMARC aggregate reports were found in the files.' },
  'unaligned-senders': {
    summary: (p) =>
      `${num(p, 'messages')} messages from ${str(p, 'sources')} passed SPF or DKIM for another domain but not for yours, so DMARC failed. These are often your own services (newsletter, CRM, helpdesk) without custom-domain authentication.`,
    action:
      'Identify these senders and set up SPF/DKIM for your domain with them, or stop them sending as your domain.',
  },
  'failing-share': {
    summary: (p) =>
      `${str(p, 'percent')}% of reported messages (${num(p, 'messages')}) failed DMARC.`,
  },
  'policy-none': {
    summary:
      'The published policy in these reports is p=none: failing messages were reported but still delivered.',
  },
  duplicates: { summary: (p) => `${num(p, 'count')} duplicate report(s) were skipped.` },
  'records-truncated': {
    summary:
      'The reports contain more records than are analysed at once; the totals cover only the first part.',
  },
};

const sr: Catalog = {
  'no-headers': {
    summary: 'U tekstu nisu pronađena email zaglavlja.',
    action: 'Nalepite kompletan izvorni tekst poruke (u Gmail-u: Još → Prikaži original).',
  },
  'multiple-from': {
    summary: (p) =>
      `Poruka ima ${num(p, 'count')} From zaglavlja. Primaoci to smatraju neispravnim i često je odbijaju.`,
  },
  'from-missing': { summary: 'From zaglavlje nedostaje ili ne može da se pročita.' },
  'no-auth-results': {
    summary:
      'Nema Authentication-Results zaglavlja, pa se ne vide SPF, DKIM i DMARC presude servera koji je primio poruku.',
    action: 'Koristite izvor poruke kako je primljena, a ne kako je poslata.',
  },
  'dmarc-fail': {
    summary: (p) =>
      `${str(p, 'by')} prijavljuje da DMARC nije prošao: poruka nije potvrđena kao poslata sa svog From domena.`,
    action:
      'Ako je ovo vaša pošta, proverite da je potpisana DKIM-om vašeg domena ili poslata sa servera navedenog u SPF-u.',
  },
  'dmarc-pass': { summary: (p) => `${str(p, 'by')} prijavljuje da je DMARC prošao.` },
  'spf-fail': {
    summary: (p) =>
      `${str(p, 'by')} prijavljuje da SPF nije prošao za ${str(p, 'domain')}: server pošiljaoca nije naveden u SPF zapisu tog domena.`,
  },
  'spf-softfail': {
    summary: (p) =>
      `${str(p, 'by')} prijavljuje SPF softfail za ${str(p, 'domain')}: server pošiljaoca nije naveden, a zapis se završava sa ~all.`,
  },
  'dkim-fail': {
    summary: (p) =>
      `${str(p, 'by')} prijavljuje da DKIM potpis nije prošao proveru. Poruka je možda izmenjena usput ili ključ ne odgovara.`,
  },
  'several-results': {
    summary:
      'Postoji više Authentication-Results zaglavlja. Samo najgornje obično dodaje vaš server; ostala su dodata usput ili od strane pošiljaoca i ništa ne dokazuju.',
  },
  'dkim-none': {
    summary: 'Poruka nema DKIM potpis.',
    action: 'Uključite DKIM potpisivanje kod mail provajdera.',
  },
  'dkim-not-aligned': {
    summary: (p) =>
      `Poruku je DKIM-om potpisao ${str(p, 'domains')}, a ne ${str(p, 'from')}. Za DMARC potpis mora da dolazi od From domena.`,
    action: 'Podesite servis za slanje da potpisuje vašim domenom (custom DKIM).',
  },
  'spf-not-aligned': {
    summary: (p) =>
      `Domen pošiljaoca u envelope-u (${str(p, 'domain')}) razlikuje se od From domena (${str(p, 'from')}), pa SPF za ovu poruku ne može da zadovolji DMARC.`,
  },
  'dkim-body-length': {
    summary: (p) =>
      `DKIM potpis domena ${str(p, 'domain')} pokriva samo deo tela poruke (l= oznaka). Sadržaj može da se doda bez kvarenja potpisa.`,
    action: 'Isključite ograničenje dužine tela u podešavanjima potpisivanja.',
  },
  'dkim-sha1': {
    summary: (p) =>
      `DKIM potpis domena ${str(p, 'domain')} koristi SHA-1, koji primaoci smatraju slabim.`,
  },
  'arc-present': {
    summary:
      'Poruka ima ARC zaglavlja: prošla je kroz prosleđivač ili mailing listu koja je zabeležila rezultate provere koje je videla.',
  },
  'reply-to-differs': {
    summary: (p) =>
      `Odgovori idu na ${str(p, 'replyTo')}, drugi domen od pošiljaoca ${str(p, 'from')}. Uobičajeno za newsletter-e i podršku; ujedno i znak phishing-a.`,
  },
  'display-name-address': {
    summary: (p) =>
      `Prikazano ime pokazuje adresu ${str(p, 'shown')}, a stvarni pošiljalac je ${str(p, 'actual')}. Ovo je česta phishing tehnika.`,
  },
  'delivery-delay': {
    summary: (p) =>
      `Jedan korak je trajao ${num(p, 'minutes')} minuta (kod ${str(p, 'by')}). Veliki razmaci obično znače greylisting, red čekanja ili problem sa satom.`,
  },
  'date-missing': { summary: 'Date zaglavlje nedostaje; RFC 5322 ga zahteva.' },
  'message-id-missing': {
    summary: 'Message-ID zaglavlje nedostaje. Neki spam filteri to negativno ocenjuju.',
  },
  'unsubscribe-missing': {
    summary:
      'Poruka liči na masovnu poštu, a nema List-Unsubscribe zaglavlje. Gmail i Yahoo ga zahtevaju od masovnih pošiljalaca.',
  },
  'unsubscribe-no-one-click': {
    summary:
      'List-Unsubscribe postoji, ali nema odjave jednim klikom (List-Unsubscribe-Post). Veliki provajderi to zahtevaju od masovnih pošiljalaca.',
  },
  'no-reports': { summary: 'U datotekama nisu pronađeni DMARC zbirni izveštaji.' },
  'unaligned-senders': {
    summary: (p) =>
      `${num(p, 'messages')} poruka sa ${str(p, 'sources')} prošlo je SPF ili DKIM za drugi domen, ali ne za vaš, pa DMARC nije prošao. To su često vaši servisi (newsletter, CRM, podrška) bez podešene provere za vaš domen.`,
    action:
      'Utvrdite koji su to pošiljaoci i kod njih podesite SPF/DKIM za vaš domen, ili ih sprečite da šalju u ime vašeg domena.',
  },
  'failing-share': {
    summary: (p) =>
      `${str(p, 'percent')}% prijavljenih poruka (${num(p, 'messages')}) nije prošlo DMARC.`,
  },
  'policy-none': {
    summary:
      'Objavljena politika u ovim izveštajima je p=none: poruke koje nisu prošle su prijavljene, ali i dalje isporučene.',
  },
  duplicates: { summary: (p) => `Preskočeno je duplih izveštaja: ${num(p, 'count')}.` },
  'records-truncated': {
    summary:
      'Izveštaji sadrže više zapisa nego što se analizira odjednom; zbirovi pokrivaju samo prvi deo.',
  },
};

const catalogs: Record<Locale, Catalog> = { en, sr };

export function describeFinding(
  finding: MailFinding,
  locale: Locale,
): { summary: string; action?: string } {
  const text = catalogs[locale][finding.code] ?? catalogs.en[finding.code];
  if (text === undefined) return { summary: finding.code };
  const summary = renderText(text.summary, finding.params) ?? finding.code;
  const action = renderText(text.action, finding.params);
  return action === undefined ? { summary } : { summary, action };
}

/** Codes with texts, for tests that check both languages stay in step. */
export const mailFindingCodes = { en: Object.keys(en), sr: Object.keys(sr) };
