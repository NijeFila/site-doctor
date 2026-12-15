import {
  num,
  pluralEn,
  pluralSr,
  str,
  type MessageBundle,
  type TranslationOf,
} from '../../i18n/catalog.js';
import type { MessageParams } from '../../report/types.js';

const PASSIVE_EN =
  'Read from the headers and HTML of the start page only. Nothing is tested by attacking the site.';
const PASSIVE_SR =
  'Pročitano iz zaglavlja i HTML-a početne stranice. Ništa se ne testira napadom na sajt.';
const NO_PAGE_EN = { summary: 'The page could not be loaded, so its headers were not inspected.' };
const NO_PAGE_SR = {
  summary: 'Stranica nije mogla da se učita, pa njena zaglavlja nisu pregledana.',
};

/** max-age in the largest whole unit. Reports saved before `seconds` existed only have days. */
function hstsSeconds(p: MessageParams): number {
  return p.seconds === undefined ? num(p, 'days') * 86400 : num(p, 'seconds');
}

function hstsDurationEn(p: MessageParams): string {
  const seconds = hstsSeconds(p);
  if (seconds >= 86400) return pluralEn(Math.floor(seconds / 86400), 'day', 'days');
  if (seconds >= 3600) return pluralEn(Math.floor(seconds / 3600), 'hour', 'hours');
  return pluralEn(seconds, 'second', 'seconds');
}

function hstsDurationSr(p: MessageParams): string {
  const seconds = hstsSeconds(p);
  if (seconds >= 86400) return pluralSr(Math.floor(seconds / 86400), 'dan', 'dana', 'dana');
  if (seconds >= 3600) return pluralSr(Math.floor(seconds / 3600), 'sat', 'sata', 'sati');
  return pluralSr(seconds, 'sekundu', 'sekunde', 'sekundi');
}

export const en = {
  checks: {
    'security.hsts': {
      title: 'HTTPS enforcement (HSTS)',
      limitations: [PASSIVE_EN],
      outcomes: {
        ok: {
          summary: (p) =>
            `Browsers are told to use only HTTPS for ${num(p, 'days')} days${p.includeSubDomains === true ? ', including subdomains' : ''}.`,
        },
        missing: {
          summary:
            'The site does not send Strict-Transport-Security. A visitor who follows an http:// link can be intercepted before the redirect to HTTPS.',
          action:
            'Send “Strict-Transport-Security: max-age=31536000” once every page works over HTTPS. Add includeSubDomains only if all subdomains support HTTPS.',
        },
        invalid: {
          summary: 'Strict-Transport-Security has no valid max-age, so browsers ignore it.',
          action: 'Use “max-age=<seconds>”.',
        },
        disabled: {
          summary:
            'Strict-Transport-Security is sent with max-age=0, which switches the protection off.',
          action: 'Set max-age to at least 15552000 (180 days).',
        },
        short: {
          summary: (p) =>
            `HSTS is set for only ${hstsDurationEn(p)}, so the protection lapses quickly between visits.`,
          action: 'Raise max-age to at least 180 days; one year is common.',
        },
        'not-https': {
          summary:
            'The page is not served over HTTPS, so HSTS does not apply. See “HTTP visitors are sent to HTTPS”.',
        },
        'no-page': NO_PAGE_EN,
      },
    },
    'security.csp': {
      title: 'Content Security Policy',
      limitations: [
        PASSIVE_EN,
        'Only the script rules are judged. Whether the policy fits the site cannot be seen from outside.',
      ],
      outcomes: {
        ok: {
          summary:
            'The site sends a Content Security Policy that restricts where scripts may come from.',
        },
        missing: {
          summary:
            'The site sends no Content Security Policy. It is a second line of defense against injected scripts (XSS); on a simple static site it matters less.',
          action:
            'Start with a report-only policy, look at the reports, then enforce it. Sites with logins, forms or payments benefit most.',
        },
        'report-only': {
          summary:
            'A Content Security Policy is sent in report-only mode: violations are reported but nothing is blocked.',
          action: 'Switch to Content-Security-Policy once the reports are clean.',
        },
        'no-script-restriction': {
          summary:
            'The Content Security Policy does not restrict scripts (no script-src or default-src), so it does not help against injected scripts.',
          action: 'Add a script-src directive.',
        },
        'unsafe-inline': {
          summary:
            "The policy allows inline scripts ('unsafe-inline') without nonces or hashes, so an injected script would still run.",
          action: "Move to nonces or hashes for inline scripts and drop 'unsafe-inline'.",
        },
        'broad-sources': {
          summary:
            'The policy allows scripts from any host (*, https: or data:), which an attacker can satisfy easily.',
          action: 'List the specific hosts that serve your scripts.',
        },
        'no-page': NO_PAGE_EN,
      },
    },
    'security.framing': {
      title: 'Protection against framing',
      limitations: [PASSIVE_EN],
      outcomes: {
        'frame-ancestors': {
          summary: (p) =>
            `The policy limits which sites may embed this page (frame-ancestors ${str(p, 'frameAncestors')}).`,
        },
        'x-frame-options': {
          summary: (p) =>
            `X-Frame-Options: ${str(p, 'xfo')} stops other sites from embedding this page.`,
        },
        'allow-from': {
          summary: 'X-Frame-Options uses ALLOW-FROM, which current browsers ignore.',
          action: 'Use the frame-ancestors directive of Content-Security-Policy instead.',
        },
        missing: {
          summary:
            'Any site can embed this page in a frame. That enables clickjacking on pages with buttons or forms that do something; for purely informational pages the risk is small.',
          action:
            "Send “Content-Security-Policy: frame-ancestors 'self'” (or X-Frame-Options: SAMEORIGIN).",
        },
        'no-page': NO_PAGE_EN,
      },
    },
    'security.content-type-options': {
      title: 'MIME type sniffing',
      limitations: [PASSIVE_EN],
      outcomes: {
        ok: { summary: 'X-Content-Type-Options: nosniff stops browsers from guessing file types.' },
        missing: {
          summary:
            'X-Content-Type-Options: nosniff is not sent, so browsers may treat an uploaded or mislabeled file as script or HTML.',
          action: 'Send “X-Content-Type-Options: nosniff” on all responses.',
        },
        'no-page': NO_PAGE_EN,
      },
    },
    'security.referrer-policy': {
      title: 'Referrer policy',
      limitations: [PASSIVE_EN],
      outcomes: {
        'browser-default': {
          summary:
            'No Referrer-Policy is set, so browsers use their default (strict-origin-when-cross-origin), which is reasonable.',
        },
        set: { summary: (p) => `Referrer-Policy is ${str(p, 'policy')}.` },
        leaky: {
          summary: (p) =>
            `Referrer-Policy is ${str(p, 'policy')}, which sends the full address of your pages, including query strings, to other sites.`,
          action: 'Use strict-origin-when-cross-origin, or remove the header to get that default.',
        },
        invalid: {
          summary: (p) =>
            `Referrer-Policy “${str(p, 'policy')}” contains no value browsers understand.`,
          action: 'Use a standard value such as strict-origin-when-cross-origin.',
        },
        'no-page': NO_PAGE_EN,
      },
    },
    'security.permissions-policy': {
      title: 'Permissions policy',
      limitations: [PASSIVE_EN],
      outcomes: {
        set: {
          summary:
            'The site sends a Permissions-Policy that limits browser features such as camera or geolocation.',
        },
        'not-set': {
          summary:
            'No Permissions-Policy is sent. It is optional; it limits which browser features the page and embedded content may use.',
        },
        invalid: {
          summary:
            'The Permissions-Policy header has entries browsers cannot parse, so they ignore them.',
          action: 'Use the form feature=(), feature=(self).',
        },
        legacy: {
          summary: 'The site sends the old Feature-Policy header, which current browsers ignore.',
          action: 'Replace it with Permissions-Policy.',
        },
        'no-page': NO_PAGE_EN,
      },
    },
    'security.cookies': {
      title: 'Cookie security attributes',
      limitations: [
        PASSIVE_EN,
        'Only cookies set on the start page are visible; logged-in areas may set others. Cookie values are never stored or shown.',
      ],
      outcomes: {
        none: { summary: 'The start page sets no cookies.' },
        ok: {
          summary: (p) =>
            `The ${num(p, 'count')} cookie(s) set by the start page use the Secure attribute.`,
        },
        rejected: {
          summary: (p) =>
            `Browsers reject these cookies because of their attributes: ${str(p, 'rejected')}. Features that rely on them will not work.`,
          action:
            'Cookies with SameSite=None or a __Secure-/__Host- prefix must also be Secure (and __Host- cookies need Path=/ and no Domain).',
        },
        insecure: {
          summary: (p) =>
            `These cookies lack the Secure attribute, so they can be sent over unencrypted connections: ${str(p, 'insecure')}.`,
          action: 'Add Secure to every cookie on an HTTPS site.',
        },
        'script-readable': {
          summary: (p) =>
            `These cookies look like session or login cookies and are readable by scripts (no HttpOnly): ${str(p, 'readable')}.`,
          action: 'Add HttpOnly unless your own JavaScript must read them.',
        },
        'no-page': NO_PAGE_EN,
      },
    },
    'security.mixed-content': {
      title: 'Insecure resources on an HTTPS page',
      limitations: [
        'Only URLs written in the HTML are checked; resources loaded by scripts or stylesheets are not.',
      ],
      outcomes: {
        none: { summary: 'The page loads no resources over plain HTTP.' },
        upgraded: {
          summary:
            'The page references HTTP resources, but its policy tells browsers to upgrade them to HTTPS (upgrade-insecure-requests).',
        },
        active: {
          summary: (p) =>
            `The page loads ${num(p, 'activeCount')} script(s), stylesheet(s) or frame(s) over plain HTTP. Browsers block them, so parts of the page break.`,
          action: 'Change these URLs to https://, or host the files yourself.',
        },
        'insecure-form': {
          summary: (p) =>
            `A form sends its data over plain HTTP (${str(p, 'forms')}). Browsers warn visitors before submitting.`,
          action: 'Point the form action to an https:// address.',
        },
        passive: {
          summary: (p) =>
            `The page loads ${num(p, 'passiveCount')} image(s) or media file(s) over plain HTTP. Browsers upgrade or block them and may mark the page as not fully secure.`,
          action: 'Change these URLs to https://.',
        },
        'not-https': {
          summary: 'The page is not served over HTTPS, so mixed content does not apply.',
        },
        'no-page': NO_PAGE_EN,
      },
    },
  },
  labels: {
    header_values: 'Header as received',
    cookies: 'Cookies (names and attributes only)',
    cookie: 'Cookie',
    secure: 'Secure',
    http_only: 'HttpOnly',
    same_site: 'SameSite',
    problems: 'Problems',
    insecure_resources: 'Insecure URLs',
  },
} satisfies MessageBundle;

export const sr: TranslationOf<typeof en> = {
  checks: {
    'security.hsts': {
      title: 'Obavezni HTTPS (HSTS)',
      limitations: [PASSIVE_SR],
      outcomes: {
        ok: {
          summary: (p) =>
            `Pregledačima je rečeno da ${num(p, 'days')} dana koriste samo HTTPS${p.includeSubDomains === true ? ', uključujući poddomene' : ''}.`,
        },
        missing: {
          summary:
            'Sajt ne šalje Strict-Transport-Security. Posetilac koji prati http:// link može biti presretnut pre preusmerenja na HTTPS.',
          action:
            'Šaljite „Strict-Transport-Security: max-age=31536000” kada sve stranice rade preko HTTPS-a. includeSubDomains dodajte samo ako svi poddomeni podržavaju HTTPS.',
        },
        invalid: {
          summary: 'Strict-Transport-Security nema ispravan max-age, pa ga pregledači ignorišu.',
          action: 'Koristite „max-age=<sekunde>”.',
        },
        disabled: {
          summary: 'Strict-Transport-Security se šalje sa max-age=0, što isključuje zaštitu.',
          action: 'Podesite max-age na najmanje 15552000 (180 dana).',
        },
        short: {
          summary: (p) =>
            `HSTS je podešen na samo ${hstsDurationSr(p)}, pa zaštita brzo prestaje između poseta.`,
          action: 'Povećajte max-age na najmanje 180 dana; uobičajena je jedna godina.',
        },
        'not-https': {
          summary:
            'Stranica se ne prikazuje preko HTTPS-a, pa se HSTS ne primenjuje. Pogledajte „HTTP posetioci se šalju na HTTPS”.',
        },
        'no-page': NO_PAGE_SR,
      },
    },
    'security.csp': {
      title: 'Content Security Policy',
      limitations: [
        PASSIVE_SR,
        'Ocenjuju se samo pravila za skripte. Da li politika odgovara sajtu ne može se videti spolja.',
      ],
      outcomes: {
        ok: {
          summary:
            'Sajt šalje Content Security Policy koji ograničava odakle skripte smeju da dolaze.',
        },
        missing: {
          summary:
            'Sajt ne šalje Content Security Policy. To je druga linija odbrane od ubačenih skripti (XSS); na jednostavnom statičnom sajtu manje je važno.',
          action:
            'Počnite sa politikom u report-only režimu, pratite izveštaje, pa je primenite. Najviše koristi imaju sajtovi sa prijavom, formama ili plaćanjem.',
        },
        'report-only': {
          summary:
            'Content Security Policy se šalje u report-only režimu: kršenja se prijavljuju, ali ništa se ne blokira.',
          action: 'Pređite na Content-Security-Policy kada izveštaji budu čisti.',
        },
        'no-script-restriction': {
          summary:
            'Content Security Policy ne ograničava skripte (nema script-src ni default-src), pa ne pomaže protiv ubačenih skripti.',
          action: 'Dodajte script-src direktivu.',
        },
        'unsafe-inline': {
          summary:
            "Politika dozvoljava inline skripte ('unsafe-inline') bez nonce-a ili heš vrednosti, pa bi se ubačena skripta i dalje izvršila.",
          action: "Pređite na nonce ili heš za inline skripte i uklonite 'unsafe-inline'.",
        },
        'broad-sources': {
          summary:
            'Politika dozvoljava skripte sa bilo kog hosta (*, https: ili data:), što napadač lako zadovoljava.',
          action: 'Navedite konkretne hostove sa kojih dolaze vaše skripte.',
        },
        'no-page': NO_PAGE_SR,
      },
    },
    'security.framing': {
      title: 'Zaštita od ugrađivanja u okvir',
      limitations: [PASSIVE_SR],
      outcomes: {
        'frame-ancestors': {
          summary: (p) =>
            `Politika ograničava koji sajtovi smeju da ugrade ovu stranicu (frame-ancestors ${str(p, 'frameAncestors')}).`,
        },
        'x-frame-options': {
          summary: (p) =>
            `X-Frame-Options: ${str(p, 'xfo')} sprečava druge sajtove da ugrade ovu stranicu.`,
        },
        'allow-from': {
          summary: 'X-Frame-Options koristi ALLOW-FROM, koji današnji pregledači ignorišu.',
          action: 'Umesto toga koristite frame-ancestors direktivu u Content-Security-Policy.',
        },
        missing: {
          summary:
            'Bilo koji sajt može da ugradi ovu stranicu u okvir. To omogućava clickjacking na stranicama sa dugmićima ili formama koje nešto rade; za čisto informativne stranice rizik je mali.',
          action:
            "Šaljite „Content-Security-Policy: frame-ancestors 'self'” (ili X-Frame-Options: SAMEORIGIN).",
        },
        'no-page': NO_PAGE_SR,
      },
    },
    'security.content-type-options': {
      title: 'Pogađanje tipa datoteke',
      limitations: [PASSIVE_SR],
      outcomes: {
        ok: {
          summary: 'X-Content-Type-Options: nosniff sprečava pregledače da pogađaju tip datoteke.',
        },
        missing: {
          summary:
            'X-Content-Type-Options: nosniff se ne šalje, pa pregledači mogu otpremljenu ili pogrešno označenu datoteku da tretiraju kao skriptu ili HTML.',
          action: 'Šaljite „X-Content-Type-Options: nosniff” na svim odgovorima.',
        },
        'no-page': NO_PAGE_SR,
      },
    },
    'security.referrer-policy': {
      title: 'Politika referera',
      limitations: [PASSIVE_SR],
      outcomes: {
        'browser-default': {
          summary:
            'Referrer-Policy nije podešen, pa pregledači koriste podrazumevanu vrednost (strict-origin-when-cross-origin), što je razumno.',
        },
        set: { summary: (p) => `Referrer-Policy je ${str(p, 'policy')}.` },
        leaky: {
          summary: (p) =>
            `Referrer-Policy je ${str(p, 'policy')}, što drugim sajtovima šalje punu adresu vaših stranica, uključujući parametre upita.`,
          action:
            'Koristite strict-origin-when-cross-origin ili uklonite zaglavlje da biste dobili tu podrazumevanu vrednost.',
        },
        invalid: {
          summary: (p) =>
            `Referrer-Policy „${str(p, 'policy')}” ne sadrži vrednost koju pregledači razumeju.`,
          action: 'Koristite standardnu vrednost, na primer strict-origin-when-cross-origin.',
        },
        'no-page': NO_PAGE_SR,
      },
    },
    'security.permissions-policy': {
      title: 'Politika dozvola',
      limitations: [PASSIVE_SR],
      outcomes: {
        set: {
          summary:
            'Sajt šalje Permissions-Policy koji ograničava funkcije pregledača, kao što su kamera ili lokacija.',
        },
        'not-set': {
          summary:
            'Permissions-Policy se ne šalje. Nije obavezan; ograničava koje funkcije pregledača stranica i ugrađeni sadržaj smeju da koriste.',
        },
        invalid: {
          summary:
            'Permissions-Policy zaglavlje ima stavke koje pregledači ne mogu da pročitaju, pa ih ignorišu.',
          action: 'Koristite oblik feature=(), feature=(self).',
        },
        legacy: {
          summary: 'Sajt šalje staro Feature-Policy zaglavlje, koje današnji pregledači ignorišu.',
          action: 'Zamenite ga sa Permissions-Policy.',
        },
        'no-page': NO_PAGE_SR,
      },
    },
    'security.cookies': {
      title: 'Bezbednosni atributi kolačića',
      limitations: [
        PASSIVE_SR,
        'Vidljivi su samo kolačići koje postavlja početna stranica; delovi za prijavljene korisnike mogu postavljati druge. Vrednosti kolačića se nikada ne čuvaju niti prikazuju.',
      ],
      outcomes: {
        none: { summary: 'Početna stranica ne postavlja kolačiće.' },
        ok: {
          summary: (p) =>
            `Kolačići koje postavlja početna stranica (${num(p, 'count')}) koriste atribut Secure.`,
        },
        rejected: {
          summary: (p) =>
            `Pregledači odbijaju ove kolačiće zbog njihovih atributa: ${str(p, 'rejected')}. Funkcije koje zavise od njih neće raditi.`,
          action:
            'Kolačići sa SameSite=None ili prefiksom __Secure-/__Host- moraju biti i Secure (a __Host- kolačići moraju imati Path=/ i bez Domain).',
        },
        insecure: {
          summary: (p) =>
            `Ovi kolačići nemaju atribut Secure, pa mogu da se pošalju preko nešifrovane veze: ${str(p, 'insecure')}.`,
          action: 'Dodajte Secure svakom kolačiću na HTTPS sajtu.',
        },
        'script-readable': {
          summary: (p) =>
            `Ovi kolačići liče na kolačiće sesije ili prijave, a skripte mogu da ih čitaju (nemaju HttpOnly): ${str(p, 'readable')}.`,
          action: 'Dodajte HttpOnly, osim ako vaš JavaScript mora da ih čita.',
        },
        'no-page': NO_PAGE_SR,
      },
    },
    'security.mixed-content': {
      title: 'Nebezbedni resursi na HTTPS stranici',
      limitations: [
        'Proveravaju se samo adrese napisane u HTML-u; resursi koje učitavaju skripte ili stilovi nisu provereni.',
      ],
      outcomes: {
        none: { summary: 'Stranica ne učitava resurse preko običnog HTTP-a.' },
        upgraded: {
          summary:
            'Stranica pominje HTTP resurse, ali njena politika govori pregledačima da ih prebace na HTTPS (upgrade-insecure-requests).',
        },
        active: {
          summary: (p) =>
            `Stranica učitava skripte, stilove ili okvire preko običnog HTTP-a (${num(p, 'activeCount')}). Pregledači ih blokiraju, pa delovi stranice ne rade.`,
          action: 'Promenite ove adrese u https:// ili datoteke postavite na svoj server.',
        },
        'insecure-form': {
          summary: (p) =>
            `Forma šalje podatke preko običnog HTTP-a (${str(p, 'forms')}). Pregledači upozoravaju posetioce pre slanja.`,
          action: 'Usmerite action forme na https:// adresu.',
        },
        passive: {
          summary: (p) =>
            `Stranica učitava slike ili medije preko običnog HTTP-a (${num(p, 'passiveCount')}). Pregledači ih prebacuju na HTTPS ili blokiraju i mogu da označe stranicu kao ne potpuno bezbednu.`,
          action: 'Promenite ove adrese u https://.',
        },
        'not-https': {
          summary: 'Stranica se ne prikazuje preko HTTPS-a, pa mešoviti sadržaj ne dolazi u obzir.',
        },
        'no-page': NO_PAGE_SR,
      },
    },
  },
  labels: {
    header_values: 'Zaglavlje kako je primljeno',
    cookies: 'Kolačići (samo imena i atributi)',
    cookie: 'Kolačić',
    secure: 'Secure',
    http_only: 'HttpOnly',
    same_site: 'SameSite',
    problems: 'Problemi',
    insecure_resources: 'Nebezbedne adrese',
  },
};
