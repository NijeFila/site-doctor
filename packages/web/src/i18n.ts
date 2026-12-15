import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { Locale } from '@site-doctor/core';

/** Interface wording. Check results come translated from the engine; these are the frame around them. */
const en = {
  langName: 'English',
  skip: 'Skip to content',
  nav: {
    label: 'Main',
    site: 'Website',
    email: 'Email domain',
    headers: 'Email headers',
    dmarc: 'DMARC reports',
    migration: 'Migration',
    monitoring: 'Monitoring',
  },
  language: 'Language',
  footer: {
    source: 'Source code',
    privacy:
      'Scans are sent to this server, which fetches the public pages and DNS records of the address you enter. Email headers and DMARC reports are read in your browser and never uploaded.',
  },
  site: {
    title: 'Check a website',
    intro:
      'DNS, HTTPS certificate, redirects, security headers, search engine and crawler access, and speed, explained in plain language.',
    field: 'Website address',
    hint: 'A domain such as example.com, or a full address of a page.',
    more: 'More options',
    extraPages: 'Other pages to include',
    extraPagesHint: 'One address per line, on the same site. Up to 10.',
    submit: 'Check website',
  },
  email: {
    title: 'Check an email domain',
    intro:
      'MX, SPF, DKIM, DMARC, MTA-STS and TLS reporting: whether mail from and to this domain is set up to be delivered and trusted.',
    field: 'Domain or email address',
    hint: 'For example example.com or office@example.com.',
    selectors: 'DKIM selectors',
    selectorsHint:
      'DKIM keys cannot be listed; enter the selector your provider gave you (for example google, selector1, s1). Separate several with commas.',
    submit: 'Check email domain',
  },
  scan: {
    running: (done: number, total: number) => `Checking… ${done} of ${total} done`,
    cancel: 'Stop',
    cancelled: 'Stopped. Start the check again to get a full report.',
    partial: (n: number) => `The check ended early; ${n} check(s) have no result.`,
    failed: 'The check could not be started.',
    busy: 'The server is busy. Try again in a few seconds.',
    rateLimited: (seconds: number) =>
      `Too many checks right now. Try again in ${Math.ceil(seconds / 60)} minute(s).`,
    network: 'The server could not be reached. Check your connection and try again.',
    interrupted: 'The check stopped before it finished. Start it again to get a full report.',
  },
  report: {
    title: (target: string) => `Report for ${target}`,
    measured: (when: string, from: string) => `Measured ${when} from ${from}.`,
    counts: (fail: number, warn: number, pass: number) =>
      `${fail} problem(s), ${warn} warning(s), ${pass} passed`,
    noScore: 'There is no overall score: results are ordered by what matters most.',
    fixFirst: 'Fix first',
    allGood: 'No problems found.',
    byCategory: 'All results',
    notJudged: 'Could not be judged',
    notJudgedNote:
      'These say what could not be observed. They are not problems with the site or domain.',
    notApplicable: (n: number) => `Did not apply (${n})`,
    notApplicableNote:
      'These checks do not fit this site, or depend on a result above, such as a page that did not load.',
    evidence: 'Evidence',
    limitations: 'What this check cannot see',
    action: 'What to do',
    export: 'Download',
    exportJson: 'JSON',
    exportMarkdown: 'Markdown',
    exportHtml: 'HTML',
    copyLink: 'Copy link to this report',
    copied: 'Link copied',
    linkNote: (days: number) => `Anyone with the link can open this report for ${days} day(s).`,
    notFound: 'This report does not exist or has expired.',
    loading: 'Loading report…',
    languageNote: 'This report is in the language it was created in.',
  },
  headers: {
    title: 'Read email headers',
    intro:
      'Paste the full headers of a message you received. They are analysed in this browser; nothing is uploaded.',
    howTo:
      'Where to find them: Gmail → ⋮ → Show original; Outlook → File → Properties → Internet headers; Apple Mail → View → Message → All headers.',
    field: 'Message headers',
    submit: 'Analyse headers',
    clear: 'Clear',
    from: 'From',
    replyTo: 'Reply-To',
    returnPath: 'Return-Path',
    subject: 'Subject',
    alignment: 'Alignment with the From domain',
    authResults: 'Authentication results',
    addedBy: 'Added by',
    recipient: 'receiving server',
    intermediate: 'added on the way: weak evidence',
    path: 'Delivery path',
    hop: 'Server',
    receivedFrom: 'Received from',
    delay: 'Delay',
    findings: 'Findings',
    claimed: 'reported by a header',
    derived: 'derived from the headers',
    aligned: { aligned: 'aligned', 'not-aligned': 'not aligned', none: 'no data' },
    noHeaders:
      'No headers found. Paste the original message source, starting with the header lines.',
  },
  dmarc: {
    title: 'Read DMARC reports',
    intro:
      'Choose the aggregate reports receivers sent you (.xml, .xml.gz or .zip). They are read in this browser; nothing is uploaded.',
    field: 'Report files',
    drop: 'or drop files here',
    period: 'Period',
    messages: 'Messages',
    passed: 'Passed DMARC',
    failed: 'Failed DMARC',
    sources: 'Sending sources',
    ip: 'Source IP',
    dkim: 'DKIM',
    spf: 'SPF',
    files: 'Files',
    fileErrors: {
      'too-large': 'too large',
      'too-many-files': 'skipped: too many files',
      'not-xml': 'not readable XML',
      'not-dmarc': 'not a DMARC report',
      archive: 'damaged archive',
      'xml-rejected': 'rejected (unsafe or invalid XML)',
    } as Record<string, string>,
    reports: (n: number) => `${n} report(s)`,
    share: 'Share that passed DMARC',
    findings: 'Findings',
    reading: 'Reading reports…',
  },
  migration: {
    title: 'Before and after a migration',
    intro:
      'Take a snapshot of the site before you move it, another one after, and compare them. The comparison runs in this browser.',
    takeTitle: '1. Take a snapshot',
    field: 'Website address',
    label: 'Label',
    labelPlaceholder: 'for example: before the move',
    pages: 'Pages to record',
    pagesHint: 'One per line, same site, up to 25. The start page is always included.',
    selectors: 'DKIM selectors (optional)',
    take: 'Take snapshot',
    taking: 'Taking snapshot…',
    saved: 'Snapshot taken. Save the file; you will need it for the comparison.',
    download: 'Download snapshot',
    compareTitle: '2. Compare two snapshots',
    before: 'Before (older snapshot)',
    after: 'After (newer snapshot)',
    intended: 'Changes you made on purpose',
    intendedHint: 'Matching changes are listed as intended instead of risky.',
    intendedOptions: {
      addresses: 'Server addresses (A/AAAA)',
      nameservers: 'Nameservers',
      mail: 'Mail setup (MX, SPF, DKIM, DMARC)',
      certificate: 'Certificate',
      content: 'Page content and titles',
      redirects: 'Redirects and canonical addresses',
    } as Record<string, string>,
    compare: 'Compare',
    invalidFile: 'This file is not a Site Doctor snapshot.',
    chooseBoth: 'Choose both snapshot files first.',
    changes: 'Changes',
    noChanges: 'No differences found.',
    classes: {
      regression: 'Regressions',
      dangerous: 'Risky changes',
      'missing-information': 'Missing information',
      expected: 'Intended changes',
      informational: 'Other changes',
      improvement: 'Improvements',
    } as Record<string, string>,
    checklist: 'Migration checklist',
    dnsChecklist: 'DNS records to keep',
    rollback: 'Rollback reference',
    rollbackNote: 'The values before the change, to restore if the move has to be undone.',
    states: { ok: 'OK', problem: 'Problem', unknown: 'Unknown', todo: 'To do' } as Record<
      string,
      string
    >,
    exportMarkdown: 'Download as Markdown',
  },
  monitoring: {
    title: 'Monitoring',
    intro: 'Availability checks on a schedule, with incidents, maintenance windows and webhooks.',
    disabled: 'Monitoring is not enabled on this server.',
    token: 'Admin token',
    tokenHint: 'Kept in this tab only and sent to this server with each request.',
    signIn: 'Open monitoring',
    signOut: 'Forget token',
    badToken: 'The token was not accepted.',
    empty: 'No monitors yet. Add the first one below.',
    add: 'Add a monitor',
    name: 'Name',
    url: 'Address to check',
    interval: 'Check every',
    seconds: 'seconds',
    webhook: 'Webhook URL (optional)',
    webhookHint: 'HTTPS on port 443. Requests are signed; the secret is shown once after saving.',
    acceptedStatuses: 'Accepted status codes',
    acceptedStatusesField: 'Accepted status codes (optional)',
    acceptedStatusesHint:
      'HTTP 4xx codes that count as up, separated by commas. For a page behind a password, enter 401. Up to 10.',
    acceptedStatusesErrors: {
      format: 'Use whole numbers separated by commas, for example 401, 403.',
      range: 'Each code must be between 400 and 499.',
      duplicate: 'List each code only once.',
      count: 'List at most 10 codes.',
    } as Record<string, string>,
    create: 'Add monitor',
    secretOnce: 'Webhook secret. Copy it now; it will not be shown again:',
    states: {
      pending: 'Waiting for first check',
      up: 'Up',
      down: 'Down',
      unknown: 'Unknown',
    } as Record<string, string>,
    availability: 'Availability',
    coverage: 'Coverage',
    coverageNote:
      'Share of expected checks that produced a verdict. Checks we could not perform and maintenance windows are not counted as downtime.',
    day: '24 hours',
    week: '7 days',
    month: '30 days',
    noData: 'no data',
    open: 'Open incident since',
    incidents: 'Incidents',
    noIncidents: 'No incidents in this period.',
    ongoing: 'ongoing',
    maintenance: 'Maintenance windows',
    from: 'From',
    to: 'To',
    note: 'Note',
    addWindow: 'Add window',
    events: 'Deployments and changes',
    kind: 'Kind',
    kinds: { deployment: 'Deployment', 'dns-change': 'DNS change', note: 'Note' } as Record<
      string,
      string
    >,
    addEvent: 'Record event',
    hourly: 'Hourly availability, last 7 days',
    chartTable: 'Show as table',
    hour: 'Hour',
    up: 'Up',
    down: 'Down',
    unknownProbes: 'Not judged',
    inMaintenance: 'Maintenance',
    exportCsv: 'Download checks (CSV)',
    delete: 'Delete monitor',
    confirmDelete: 'Delete this monitor and its history?',
    back: 'All monitors',
    ttfb: 'Average time to first byte',
    certificate: 'Certificate valid until',
  },
  common: {
    loading: 'Loading…',
    error: 'Something went wrong.',
    retry: 'Try again',
    required: 'required',
    yes: 'yes',
    no: 'no',
  },
  targetErrors: {
    empty: 'Enter an address.',
    unsupported_scheme: 'Only http and https addresses can be checked.',
    credentials: 'Remove the username and password from the address.',
    invalid: 'This is not a valid address.',
    ip_literal: 'Enter a domain name, not an IP address.',
    not_public_domain: 'This is not a public domain name.',
    port: 'Only the standard web ports (80 and 443) can be checked.',
    unknown_checks: 'Unknown check selected.',
  } as Record<string, string>,
};

export type Strings = typeof en;

const sr: Strings = {
  langName: 'Srpski',
  skip: 'Pređi na sadržaj',
  nav: {
    label: 'Glavna navigacija',
    site: 'Sajt',
    email: 'Email domen',
    headers: 'Email zaglavlja',
    dmarc: 'DMARC izveštaji',
    migration: 'Migracija',
    monitoring: 'Nadzor',
  },
  language: 'Jezik',
  footer: {
    source: 'Izvorni kod',
    privacy:
      'Provere se šalju ovom serveru, koji preuzima javne stranice i DNS zapise adrese koju unesete. Email zaglavlja i DMARC izveštaji se čitaju u vašem pregledaču i nikada se ne šalju.',
  },
  site: {
    title: 'Provera sajta',
    intro:
      'DNS, HTTPS sertifikat, preusmerenja, sigurnosna zaglavlja, pristup pretraživača i crawlera i brzina, objašnjeni jednostavnim jezikom.',
    field: 'Adresa sajta',
    hint: 'Domen kao što je example.com ili puna adresa stranice.',
    more: 'Dodatne opcije',
    extraPages: 'Druge stranice za proveru',
    extraPagesHint: 'Jedna adresa po redu, sa istog sajta. Najviše 10.',
    submit: 'Proveri sajt',
  },
  email: {
    title: 'Provera email domena',
    intro:
      'MX, SPF, DKIM, DMARC, MTA-STS i TLS izveštavanje: da li je pošta sa ovog domena i na njega podešena tako da se isporučuje i da joj se veruje.',
    field: 'Domen ili email adresa',
    hint: 'Na primer example.com ili office@example.com.',
    selectors: 'DKIM selektori',
    selectorsHint:
      'DKIM ključevi ne mogu da se izlistaju; unesite selektor koji vam je dao provajder (na primer google, selector1, s1). Više njih odvojte zarezom.',
    submit: 'Proveri email domen',
  },
  scan: {
    running: (done, total) => `Provera u toku… završeno ${done} od ${total}`,
    cancel: 'Zaustavi',
    cancelled: 'Zaustavljeno. Pokrenite proveru ponovo da biste dobili ceo izveštaj.',
    partial: (n) => `Provera je prekinuta ranije; bez rezultata je ostalo provera: ${n}.`,
    failed: 'Provera nije mogla da počne.',
    busy: 'Server je zauzet. Pokušajte ponovo za nekoliko sekundi.',
    rateLimited: (seconds) =>
      `Trenutno je previše provera. Pokušajte ponovo za ${Math.ceil(seconds / 60)} min.`,
    network: 'Server nije dostupan. Proverite vezu i pokušajte ponovo.',
    interrupted:
      'Provera je prekinuta pre kraja. Pokrenite je ponovo da biste dobili ceo izveštaj.',
  },
  report: {
    title: (target) => `Izveštaj za ${target}`,
    measured: (when, from) => `Mereno ${when} sa ${from}.`,
    counts: (fail, warn, pass) => `problema: ${fail}, upozorenja: ${warn}, u redu: ${pass}`,
    noScore: 'Nema ukupne ocene: rezultati su poređani po tome šta je najvažnije.',
    fixFirst: 'Prvo popravite',
    allGood: 'Problemi nisu pronađeni.',
    byCategory: 'Svi rezultati',
    notJudged: 'Nije moglo da se oceni',
    notJudgedNote: 'Ovo opisuje šta nije moglo da se vidi. Nisu problemi sa sajtom ni domenom.',
    notApplicable: (n) => `Nije primenljivo (${n})`,
    notApplicableNote:
      'Ove provere se ne odnose na ovaj sajt ili zavise od rezultata iznad, na primer od stranice koja se nije učitala.',
    evidence: 'Dokazi',
    limitations: 'Šta ova provera ne vidi',
    action: 'Šta uraditi',
    export: 'Preuzmi',
    exportJson: 'JSON',
    exportMarkdown: 'Markdown',
    exportHtml: 'HTML',
    copyLink: 'Kopiraj link do izveštaja',
    copied: 'Link je kopiran',
    linkNote: (days) => `Svako ko ima link može da otvori ovaj izveštaj narednih ${days} dana.`,
    notFound: 'Ovaj izveštaj ne postoji ili je istekao.',
    loading: 'Učitavanje izveštaja…',
    languageNote: 'Izveštaj je na jeziku na kom je napravljen.',
  },
  headers: {
    title: 'Čitanje email zaglavlja',
    intro:
      'Nalepite kompletna zaglavlja poruke koju ste primili. Analiziraju se u ovom pregledaču; ništa se ne šalje.',
    howTo:
      'Gde da ih nađete: Gmail → ⋮ → Prikaži original; Outlook → Datoteka → Svojstva → Internet zaglavlja; Apple Mail → Prikaz → Poruka → Sva zaglavlja.',
    field: 'Zaglavlja poruke',
    submit: 'Analiziraj zaglavlja',
    clear: 'Obriši',
    from: 'Od (From)',
    replyTo: 'Odgovor na (Reply-To)',
    returnPath: 'Return-Path',
    subject: 'Naslov',
    alignment: 'Usklađenost sa From domenom',
    authResults: 'Rezultati provere autentičnosti',
    addedBy: 'Dodao',
    recipient: 'server primaoca',
    intermediate: 'dodato usput: slab dokaz',
    path: 'Put isporuke',
    hop: 'Server',
    receivedFrom: 'Primljeno od',
    delay: 'Kašnjenje',
    findings: 'Nalazi',
    claimed: 'prema zaglavlju',
    derived: 'izvedeno iz zaglavlja',
    aligned: { aligned: 'usklađeno', 'not-aligned': 'nije usklađeno', none: 'nema podataka' },
    noHeaders:
      'Zaglavlja nisu pronađena. Nalepite izvorni tekst poruke, počev od redova zaglavlja.',
  },
  dmarc: {
    title: 'Čitanje DMARC izveštaja',
    intro:
      'Izaberite zbirne izveštaje koje su vam poslali primaoci (.xml, .xml.gz ili .zip). Čitaju se u ovom pregledaču; ništa se ne šalje.',
    field: 'Datoteke izveštaja',
    drop: 'ili ih prevucite ovde',
    period: 'Period',
    messages: 'Poruka',
    passed: 'Prošlo DMARC',
    failed: 'Nije prošlo DMARC',
    sources: 'Izvori slanja',
    ip: 'IP izvora',
    dkim: 'DKIM',
    spf: 'SPF',
    files: 'Datoteke',
    fileErrors: {
      'too-large': 'prevelika',
      'too-many-files': 'preskočena: previše datoteka',
      'not-xml': 'nije čitljiv XML',
      'not-dmarc': 'nije DMARC izveštaj',
      archive: 'oštećena arhiva',
      'xml-rejected': 'odbijena (nebezbedan ili neispravan XML)',
    },
    reports: (n) => `izveštaja: ${n}`,
    share: 'Udeo koji je prošao DMARC',
    findings: 'Nalazi',
    reading: 'Čitanje izveštaja…',
  },
  migration: {
    title: 'Pre i posle migracije',
    intro:
      'Napravite snimak sajta pre selidbe, još jedan posle, i uporedite ih. Poređenje se radi u ovom pregledaču.',
    takeTitle: '1. Napravite snimak',
    field: 'Adresa sajta',
    label: 'Oznaka',
    labelPlaceholder: 'na primer: pre selidbe',
    pages: 'Stranice za snimak',
    pagesHint: 'Jedna po redu, sa istog sajta, najviše 25. Početna stranica je uvek uključena.',
    selectors: 'DKIM selektori (opciono)',
    take: 'Napravi snimak',
    taking: 'Pravljenje snimka…',
    saved: 'Snimak je napravljen. Sačuvajte datoteku; trebaće vam za poređenje.',
    download: 'Preuzmi snimak',
    compareTitle: '2. Uporedite dva snimka',
    before: 'Pre (stariji snimak)',
    after: 'Posle (noviji snimak)',
    intended: 'Izmene koje ste namerno napravili',
    intendedHint: 'Odgovarajuće izmene se navode kao namerne umesto kao rizične.',
    intendedOptions: {
      addresses: 'Adrese servera (A/AAAA)',
      nameservers: 'Nameserveri',
      mail: 'Podešavanja pošte (MX, SPF, DKIM, DMARC)',
      certificate: 'Sertifikat',
      content: 'Sadržaj i naslovi stranica',
      redirects: 'Preusmerenja i kanonske adrese',
    },
    compare: 'Uporedi',
    invalidFile: 'Ova datoteka nije Site Doctor snimak.',
    chooseBoth: 'Prvo izaberite obe datoteke sa snimcima.',
    changes: 'Izmene',
    noChanges: 'Razlike nisu pronađene.',
    classes: {
      regression: 'Pogoršanja',
      dangerous: 'Rizične izmene',
      'missing-information': 'Nedostaju podaci',
      expected: 'Namerne izmene',
      informational: 'Ostale izmene',
      improvement: 'Poboljšanja',
    },
    checklist: 'Kontrolna lista migracije',
    dnsChecklist: 'DNS zapisi koje treba zadržati',
    rollback: 'Podaci za povratak',
    rollbackNote: 'Vrednosti pre izmene, za vraćanje ako selidba mora da se poništi.',
    states: { ok: 'U redu', problem: 'Problem', unknown: 'Nepoznato', todo: 'Uraditi' },
    exportMarkdown: 'Preuzmi kao Markdown',
  },
  monitoring: {
    title: 'Nadzor',
    intro:
      'Provere dostupnosti po rasporedu, sa incidentima, periodima održavanja i webhook-ovima.',
    disabled: 'Nadzor nije uključen na ovom serveru.',
    token: 'Administratorski token',
    tokenHint: 'Čuva se samo u ovoj kartici i šalje ovom serveru uz svaki zahtev.',
    signIn: 'Otvori nadzor',
    signOut: 'Zaboravi token',
    badToken: 'Token nije prihvaćen.',
    empty: 'Još nema nadzora. Dodajte prvi ispod.',
    add: 'Dodaj nadzor',
    name: 'Naziv',
    url: 'Adresa za proveru',
    interval: 'Proveravaj na svakih',
    seconds: 'sekundi',
    webhook: 'Webhook URL (opciono)',
    webhookHint:
      'HTTPS na portu 443. Zahtevi su potpisani; tajni ključ se prikazuje jednom, posle čuvanja.',
    acceptedStatuses: 'Prihvaćeni kodovi stanja',
    acceptedStatusesField: 'Prihvaćeni kodovi stanja (opciono)',
    acceptedStatusesHint:
      'HTTP 4xx kodovi koji se računaju kao da sajt radi, odvojeni zarezima. Za stranicu zaštićenu lozinkom upišite 401. Najviše 10.',
    acceptedStatusesErrors: {
      format: 'Upišite cele brojeve odvojene zarezima, na primer 401, 403.',
      range: 'Svaki kod mora biti između 400 i 499.',
      duplicate: 'Svaki kod navedite samo jednom.',
      count: 'Navedite najviše 10 kodova.',
    },
    create: 'Dodaj nadzor',
    secretOnce: 'Tajni ključ za webhook. Kopirajte ga sada; neće biti ponovo prikazan:',
    states: { pending: 'Čeka prvu proveru', up: 'Radi', down: 'Ne radi', unknown: 'Nepoznato' },
    availability: 'Dostupnost',
    coverage: 'Pokrivenost',
    coverageNote:
      'Udeo očekivanih provera koje su dale ocenu. Provere koje nismo mogli da izvršimo i periodi održavanja se ne računaju kao nedostupnost.',
    day: '24 sata',
    week: '7 dana',
    month: '30 dana',
    noData: 'nema podataka',
    open: 'Otvoren incident od',
    incidents: 'Incidenti',
    noIncidents: 'Nema incidenata u ovom periodu.',
    ongoing: 'u toku',
    maintenance: 'Periodi održavanja',
    from: 'Od',
    to: 'Do',
    note: 'Napomena',
    addWindow: 'Dodaj period',
    events: 'Objave i izmene',
    kind: 'Vrsta',
    kinds: { deployment: 'Objava', 'dns-change': 'DNS izmena', note: 'Napomena' },
    addEvent: 'Zabeleži',
    hourly: 'Dostupnost po satima, poslednjih 7 dana',
    chartTable: 'Prikaži kao tabelu',
    hour: 'Sat',
    up: 'Radi',
    down: 'Ne radi',
    unknownProbes: 'Neocenjeno',
    inMaintenance: 'Održavanje',
    exportCsv: 'Preuzmi provere (CSV)',
    delete: 'Obriši nadzor',
    confirmDelete: 'Obrisati ovaj nadzor i njegovu istoriju?',
    back: 'Svi nadzori',
    ttfb: 'Prosečno vreme do prvog bajta',
    certificate: 'Sertifikat važi do',
  },
  common: {
    loading: 'Učitavanje…',
    error: 'Nešto nije u redu.',
    retry: 'Pokušaj ponovo',
    required: 'obavezno',
    yes: 'da',
    no: 'ne',
  },
  targetErrors: {
    empty: 'Unesite adresu.',
    unsupported_scheme: 'Mogu da se proveravaju samo http i https adrese.',
    credentials: 'Uklonite korisničko ime i lozinku iz adrese.',
    invalid: 'Ovo nije ispravna adresa.',
    ip_literal: 'Unesite ime domena, a ne IP adresu.',
    not_public_domain: 'Ovo nije javno ime domena.',
    port: 'Mogu da se proveravaju samo standardni portovi (80 i 443).',
    unknown_checks: 'Izabrana je nepoznata provera.',
  },
};

export const strings: Record<Locale, Strings> = { en, sr };

export const LocaleContext = createContext<{
  locale: Locale;
  t: Strings;
  setLocale: (l: Locale) => void;
}>({
  locale: 'en',
  t: en,
  setLocale: () => undefined,
});

export function useI18n() {
  return useContext(LocaleContext);
}

export function initialLocale(): Locale {
  const saved =
    typeof localStorage === 'undefined' ? null : localStorage.getItem('site-doctor:lang');
  if (saved === 'en' || saved === 'sr') return saved;
  return typeof navigator !== 'undefined' && /^(sr|hr|bs|cnr)\b/i.test(navigator.language)
    ? 'sr'
    : 'en';
}

export function formatDateTime(iso: string, locale: Locale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === 'sr' ? 'sr-Latn-RS' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function formatPercent(value: number | null, locale: Locale, empty: string): string {
  if (value === null) return empty;
  return new Intl.NumberFormat(locale === 'sr' ? 'sr-Latn-RS' : 'en-GB', {
    style: 'percent',
    maximumFractionDigits: 2,
  }).format(value);
}

/**
 * Seconds as "45 s", "12 min" or "2 h 5 min" (the same symbols read naturally in both
 * languages); negative values, from clock skew between servers, keep their sign.
 */
export function formatDuration(seconds: number): string {
  const sign = seconds < 0 ? '−' : '';
  const abs = Math.abs(seconds);
  if (abs < 120) return `${sign}${abs} s`;
  const minutes = Math.round(abs / 60);
  if (minutes < 120) return `${sign}${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${sign}${hours} h${rest === 0 ? '' : ` ${rest} min`}`;
}
