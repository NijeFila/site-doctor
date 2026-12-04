import { num, str, type MessageBundle, type TranslationOf } from '../../i18n/catalog.js';

const NETWORK_EN =
  'A single request from where Site Doctor runs. This is server response time, not how fast the page loads in a browser.';
const NETWORK_SR =
  'Jedan zahtev sa mesta gde radi Site Doctor. Ovo je vreme odziva servera, a ne brzina učitavanja stranice u pregledaču.';
const NO_PAGE_EN = { summary: 'The page could not be loaded, so nothing was measured.' };
const NO_PAGE_SR = { summary: 'Stranica nije mogla da se učita, pa ništa nije izmereno.' };

export const en = {
  checks: {
    'performance.server-response': {
      title: 'Server response time',
      limitations: [NETWORK_EN],
      outcomes: {
        fast: {
          summary: (p) =>
            `The server started answering after ${num(p, 'ttfbMs')} ms (time to first byte).`,
        },
        'needs-improvement': {
          summary: (p) =>
            `The server took ${num(p, 'ttfbMs')} ms to start answering. Under 800 ms is considered good.`,
          action: 'Page caching, a faster host, or a CDN usually helps.',
        },
        slow: {
          summary: (p) =>
            `The server took ${num(p, 'ttfbMs')} ms to start answering. Visitors wait that long before anything appears.`,
          action:
            'Check for slow database queries or plugins, enable page caching, or consider a faster host.',
        },
        'no-page': NO_PAGE_EN,
      },
    },
    'performance.compression': {
      title: 'Compression',
      limitations: [NETWORK_EN],
      outcomes: {
        compressed: {
          summary: (p) =>
            `The HTML is sent compressed (${str(p, 'encoding')}): ${str(p, 'transferKb')} KB instead of ${str(p, 'htmlKb')} KB.`,
        },
        tiny: { summary: 'The HTML is too small for compression to matter.' },
        uncompressed: {
          summary: (p) =>
            `The HTML is sent uncompressed (${str(p, 'htmlKb')} KB). Compression typically makes it several times smaller.`,
          action: 'Enable gzip or Brotli compression in the web server or CDN.',
        },
        'no-page': NO_PAGE_EN,
      },
    },
    'performance.html-size': {
      title: 'HTML size',
      outcomes: {
        ok: { summary: (p) => `The HTML document is ${num(p, 'kb')} KB.` },
        large: {
          summary: (p) =>
            `The HTML document is ${num(p, 'kb')} KB, which is large for one page and slows the first render on mobile connections.`,
          action: 'Look for inlined images, data or scripts that could be loaded separately.',
        },
        'very-large': {
          summary: (p) =>
            `The HTML document is larger than ${num(p, 'limitKb')} KB, the most Site Doctor reads.`,
          action: 'Reduce inlined content; very large documents also strain crawlers.',
        },
        'no-page': NO_PAGE_EN,
      },
    },
    'performance.caching': {
      title: 'Caching headers',
      outcomes: {
        policy: {
          summary: (p) =>
            `The page sets a caching policy: Cache-Control: ${str(p, 'cacheControl')}.`,
        },
        'no-policy': {
          summary:
            'The page sends no Cache-Control header, so browsers and proxies apply their own rules. That is common for dynamic pages.',
        },
        'cookie-cached': {
          summary:
            'The response sets cookies and also allows shared caches (CDNs, proxies) to store it. A cached copy could hand one visitor’s cookie to others.',
          action:
            'Mark responses that set cookies as private or no-store, or stop setting cookies on cacheable pages.',
        },
        'no-page': NO_PAGE_EN,
      },
    },
    'performance.http-version': {
      title: 'HTTP/2',
      outcomes: {
        h2: {
          summary: (p) =>
            `The server supports HTTP/2${p.http3 === true ? ' and advertises HTTP/3' : ''}.`,
        },
        'http1-only': {
          summary:
            'The server offers only HTTP/1.1. HTTP/2 lets browsers load many files over one connection, which helps pages with many assets.',
          action: 'Enable HTTP/2 in the web server or put a CDN in front of it.',
        },
        'no-tls': {
          summary:
            'HTTP/2 support is negotiated during the HTTPS handshake, which did not complete.',
        },
      },
    },
    'performance.lab': {
      title: 'Lab test (Lighthouse)',
      limitations: [
        'A single simulated mobile load run by Google PageSpeed Insights. Lab results vary between runs and differ from what real visitors experience.',
      ],
      outcomes: {
        good: { summary: 'Lighthouse rates the page’s loading metrics as good.' },
        'needs-improvement': {
          summary: 'Some Lighthouse loading metrics need improvement.',
          action: 'Open PageSpeed Insights for the detailed recommendations.',
        },
        poor: {
          summary: (p) => `Lighthouse rates these metrics as poor: ${str(p, 'poor')}.`,
          action:
            'Open PageSpeed Insights for the causes; large images and render-blocking scripts are the most common.',
        },
        'not-configured': {
          summary:
            'PageSpeed Insights is not configured in this installation (it needs an API key on the server).',
        },
        'not-measured': {
          summary: 'PageSpeed Insights did not return a result this time (quota or timeout).',
        },
      },
    },
    'performance.field': {
      title: 'Real-user experience (Chrome UX Report)',
      limitations: [
        'Field data from Chrome users who opted in, as the 75th percentile over the last 28 days. Sites with little traffic have no data.',
      ],
      outcomes: {
        good: {
          summary: (p) =>
            `Real visitors on phones get good Core Web Vitals (${str(p, 'scope')} data, ${str(p, 'period')}).`,
        },
        'needs-improvement': {
          summary: (p) =>
            `Some Core Web Vitals for real visitors need improvement (${str(p, 'scope')} data, ${str(p, 'period')}).`,
          action: 'See the table for which metric, and PageSpeed Insights for causes.',
        },
        poor: {
          summary: (p) =>
            `Real visitors experience poor ${str(p, 'poor')} (${str(p, 'scope')} data, ${str(p, 'period')}).`,
          action: 'Fixing these affects real users directly; start with the metric rated poor.',
        },
        'insufficient-data': {
          summary: 'The Chrome UX Report has too little data for this page and its origin.',
        },
        'not-configured': {
          summary:
            'The Chrome UX Report is not configured in this installation (it needs an API key on the server).',
        },
        'not-measured': { summary: 'The Chrome UX Report did not answer this time.' },
      },
    },
  },
  labels: {
    timings: 'Timing',
    phase: 'Phase',
    ms: 'Milliseconds',
    content_encoding: 'Content-Encoding',
    transfer_bytes: 'Bytes transferred',
    html_bytes: 'HTML size (bytes)',
    cache_control: 'Cache-Control',
    etag: 'ETag',
    last_modified: 'Last-Modified',
    cdn_headers: 'CDN headers',
    alt_svc: 'Alt-Svc',
    lab_metrics: 'Lighthouse metrics',
    metric: 'Metric',
    rating: 'Rating',
    run_warnings: 'Lighthouse warnings',
    field_metrics: 'Field metrics (75th percentile)',
    p75: '75th percentile',
  },
} satisfies MessageBundle;

export const sr: TranslationOf<typeof en> = {
  checks: {
    'performance.server-response': {
      title: 'Vreme odziva servera',
      limitations: [NETWORK_SR],
      outcomes: {
        fast: {
          summary: (p) =>
            `Server je počeo da odgovara posle ${num(p, 'ttfbMs')} ms (vreme do prvog bajta).`,
        },
        'needs-improvement': {
          summary: (p) =>
            `Serveru je trebalo ${num(p, 'ttfbMs')} ms da počne da odgovara. Dobrim se smatra ispod 800 ms.`,
          action: 'Obično pomažu keširanje stranica, brži hosting ili CDN.',
        },
        slow: {
          summary: (p) =>
            `Serveru je trebalo ${num(p, 'ttfbMs')} ms da počne da odgovara. Toliko posetioci čekaju pre nego što se bilo šta pojavi.`,
          action:
            'Proverite spore upite ka bazi ili dodatke, uključite keširanje stranica ili razmislite o bržem hostingu.',
        },
        'no-page': NO_PAGE_SR,
      },
    },
    'performance.compression': {
      title: 'Kompresija',
      limitations: [NETWORK_SR],
      outcomes: {
        compressed: {
          summary: (p) =>
            `HTML se šalje kompresovan (${str(p, 'encoding')}): ${str(p, 'transferKb')} KB umesto ${str(p, 'htmlKb')} KB.`,
        },
        tiny: { summary: 'HTML je premali da bi kompresija bila bitna.' },
        uncompressed: {
          summary: (p) =>
            `HTML se šalje nekompresovan (${str(p, 'htmlKb')} KB). Kompresija ga obično smanji nekoliko puta.`,
          action: 'Uključite gzip ili Brotli kompresiju na veb serveru ili CDN-u.',
        },
        'no-page': NO_PAGE_SR,
      },
    },
    'performance.html-size': {
      title: 'Veličina HTML-a',
      outcomes: {
        ok: { summary: (p) => `HTML dokument ima ${num(p, 'kb')} KB.` },
        large: {
          summary: (p) =>
            `HTML dokument ima ${num(p, 'kb')} KB, što je mnogo za jednu stranicu i usporava prvi prikaz na mobilnim vezama.`,
          action:
            'Potražite ugrađene slike, podatke ili skripte koji mogu da se učitavaju odvojeno.',
        },
        'very-large': {
          summary: (p) =>
            `HTML dokument je veći od ${num(p, 'limitKb')} KB, koliko najviše Site Doctor čita.`,
          action: 'Smanjite ugrađeni sadržaj; veoma veliki dokumenti opterećuju i crawlere.',
        },
        'no-page': NO_PAGE_SR,
      },
    },
    'performance.caching': {
      title: 'Zaglavlja za keširanje',
      outcomes: {
        policy: {
          summary: (p) =>
            `Stranica postavlja pravila keširanja: Cache-Control: ${str(p, 'cacheControl')}.`,
        },
        'no-policy': {
          summary:
            'Stranica ne šalje Cache-Control zaglavlje, pa pregledači i proxy serveri primenjuju svoja pravila. To je uobičajeno za dinamičke stranice.',
        },
        'cookie-cached': {
          summary:
            'Odgovor postavlja kolačiće, a istovremeno dozvoljava deljenim keševima (CDN, proxy) da ga sačuvaju. Keširana kopija bi mogla kolačić jednog posetioca da preda drugima.',
          action:
            'Odgovore koji postavljaju kolačiće označite kao private ili no-store, ili prestanite da postavljate kolačiće na stranicama koje se keširaju.',
        },
        'no-page': NO_PAGE_SR,
      },
    },
    'performance.http-version': {
      title: 'HTTP/2',
      outcomes: {
        h2: {
          summary: (p) =>
            `Server podržava HTTP/2${p.http3 === true ? ' i najavljuje HTTP/3' : ''}.`,
        },
        'http1-only': {
          summary:
            'Server nudi samo HTTP/1.1. HTTP/2 omogućava pregledačima da preko jedne veze učitaju mnogo datoteka, što pomaže stranicama sa mnogo resursa.',
          action: 'Uključite HTTP/2 na veb serveru ili ispred njega postavite CDN.',
        },
        'no-tls': {
          summary: 'Podrška za HTTP/2 se dogovara tokom HTTPS povezivanja, koje se nije završilo.',
        },
      },
    },
    'performance.lab': {
      title: 'Laboratorijski test (Lighthouse)',
      limitations: [
        'Jedno simulirano mobilno učitavanje koje izvodi Google PageSpeed Insights. Laboratorijski rezultati variraju između pokretanja i razlikuju se od iskustva pravih posetilaca.',
      ],
      outcomes: {
        good: { summary: 'Lighthouse ocenjuje metrike učitavanja stranice kao dobre.' },
        'needs-improvement': {
          summary: 'Neke Lighthouse metrike učitavanja treba poboljšati.',
          action: 'Otvorite PageSpeed Insights za detaljne preporuke.',
        },
        poor: {
          summary: (p) => `Lighthouse ocenjuje ove metrike kao loše: ${str(p, 'poor')}.`,
          action:
            'Uzroke potražite u PageSpeed Insights; najčešće su to velike slike i skripte koje blokiraju prikaz.',
        },
        'not-configured': {
          summary:
            'PageSpeed Insights nije podešen u ovoj instalaciji (potreban je API ključ na serveru).',
        },
        'not-measured': {
          summary: 'PageSpeed Insights ovaj put nije vratio rezultat (kvota ili isteklo vreme).',
        },
      },
    },
    'performance.field': {
      title: 'Iskustvo pravih korisnika (Chrome UX Report)',
      limitations: [
        'Podaci sa terena od korisnika Chrome-a koji su to dozvolili, kao 75. percentil za poslednjih 28 dana. Sajtovi sa malo poseta nemaju podatke.',
      ],
      outcomes: {
        good: {
          summary: (p) =>
            `Pravi posetioci na telefonima imaju dobre Core Web Vitals (podaci za ${str(p, 'scope') === 'page' ? 'stranicu' : 'ceo sajt'}, ${str(p, 'period')}).`,
        },
        'needs-improvement': {
          summary: (p) =>
            `Neke Core Web Vitals vrednosti za prave posetioce treba poboljšati (podaci za ${str(p, 'scope') === 'page' ? 'stranicu' : 'ceo sajt'}, ${str(p, 'period')}).`,
          action: 'U tabeli vidite koju metriku, a u PageSpeed Insights uzroke.',
        },
        poor: {
          summary: (p) =>
            `Pravi posetioci imaju loš rezultat za ${str(p, 'poor')} (podaci za ${str(p, 'scope') === 'page' ? 'stranicu' : 'ceo sajt'}, ${str(p, 'period')}).`,
          action:
            'Popravke ovde direktno utiču na prave korisnike; počnite od metrike ocenjene kao loša.',
        },
        'insufficient-data': {
          summary: 'Chrome UX Report nema dovoljno podataka za ovu stranicu i sajt.',
        },
        'not-configured': {
          summary:
            'Chrome UX Report nije podešen u ovoj instalaciji (potreban je API ključ na serveru).',
        },
        'not-measured': { summary: 'Chrome UX Report ovaj put nije odgovorio.' },
      },
    },
  },
  labels: {
    timings: 'Vremena',
    phase: 'Faza',
    ms: 'Milisekunde',
    content_encoding: 'Content-Encoding',
    transfer_bytes: 'Preneseno bajtova',
    html_bytes: 'Veličina HTML-a (bajtova)',
    cache_control: 'Cache-Control',
    etag: 'ETag',
    last_modified: 'Last-Modified',
    cdn_headers: 'CDN zaglavlja',
    alt_svc: 'Alt-Svc',
    lab_metrics: 'Lighthouse metrike',
    metric: 'Metrika',
    rating: 'Ocena',
    run_warnings: 'Lighthouse upozorenja',
    field_metrics: 'Metrike sa terena (75. percentil)',
    p75: '75. percentil',
  },
};
