import { num, str, type MessageBundle, type TranslationOf } from '../../i18n/catalog.js';

const OWN_IDENTITY_EN =
  'Site Doctor fetches pages as itself and never pretends to be a crawler. Firewalls, CDNs or bot protection that treat crawlers by user agent or IP address may show them something different.';
const OWN_IDENTITY_SR =
  'Site Doctor preuzima stranice pod svojim imenom i nikada se ne predstavlja kao crawler. Firewall-ovi, CDN-ovi ili zaštita od botova koji crawlere razlikuju po user agent-u ili IP adresi mogu im prikazati nešto drugo.';
const NO_PROMISE_EN =
  'Being accessible does not mean a service will use, cite or recommend the site.';
const NO_PROMISE_SR =
  'Dostupnost ne znači da će neki servis koristiti, citirati ili preporučiti sajt.';
const NOT_MEASURED_EN = {
  summary: 'robots.txt could not be read on our side, so access could not be evaluated.',
};
const NOT_MEASURED_SR = {
  summary: 'robots.txt nije mogao da se pročita na našoj strani, pa pristup nije procenjen.',
};
const NO_SITE_EN = {
  summary:
    'The website could not be reached, so robots.txt could not be read either. See “Website responds”.',
};
const NO_SITE_SR = {
  summary:
    'Sajt nije bio dostupan, pa ni robots.txt nije mogao da se pročita. Pogledajte „Sajt odgovara”.',
};

export const en = {
  checks: {
    'crawlers.search-engines': {
      title: 'Search engine crawlers',
      limitations: [OWN_IDENTITY_EN],
      outcomes: {
        allowed: {
          summary: 'Googlebot, Bingbot and Applebot may fetch the page according to robots.txt.',
        },
        blocked: {
          summary: (p) =>
            `robots.txt blocks ${str(p, 'blocked')} from the page. Blocked pages drop out of search results or appear without a description.`,
          action:
            'Remove the Disallow rule that matches this page for these crawlers (see the rule column).',
        },
        'partly-blocked': {
          summary: (p) =>
            `robots.txt blocks ${str(p, 'blocked')}. Google and Bing may crawl the page.`,
          action: 'If the block is not deliberate, remove the rule.',
        },
        'not-measured': NOT_MEASURED_EN,
        'no-page': NO_SITE_EN,
      },
    },
    'crawlers.ai-search': {
      title: 'AI search crawlers',
      limitations: [OWN_IDENTITY_EN, NO_PROMISE_EN],
      outcomes: {
        allowed: {
          summary:
            'Crawlers that index pages for AI search answers (OpenAI, Anthropic, Perplexity) may fetch the page.',
        },
        blocked: {
          summary: (p) =>
            `robots.txt blocks ${str(p, 'blocked')}. Those services cannot read the page to show or cite it in their answers.`,
          action:
            'If you want to appear in those services, allow these crawlers. If the block is deliberate, nothing needs to change.',
        },
        'not-measured': NOT_MEASURED_EN,
        'no-page': NO_SITE_EN,
      },
    },
    'crawlers.ai-training': {
      title: 'AI training crawlers',
      limitations: [
        OWN_IDENTITY_EN,
        'Blocking applies to future crawling; it does not remove content collected earlier.',
      ],
      outcomes: {
        allowed: {
          summary:
            'robots.txt allows all listed training crawlers and training-use tokens. Whether to allow them is your choice.',
        },
        blocked: {
          summary:
            'robots.txt blocks all listed training crawlers and training-use tokens. Whether to allow them is your choice.',
        },
        mixed: {
          summary: (p) =>
            `robots.txt blocks ${str(p, 'blocked')} and allows ${str(p, 'allowed')}. Whether to allow them is your choice.`,
        },
        'not-measured': NOT_MEASURED_EN,
        'no-page': NO_SITE_EN,
      },
    },
    'crawlers.user-fetchers': {
      title: 'Fetchers acting for a user',
      limitations: [OWN_IDENTITY_EN],
      outcomes: {
        allowed: {
          summary: (p) =>
            `Assistants fetching the page because someone asked are not blocked by robots.txt.${str(p, 'mayIgnore') ? ` Their operators state that ${str(p, 'mayIgnore')} may not follow robots.txt anyway.` : ''}`,
        },
        'some-blocked': {
          summary: (p) =>
            `robots.txt blocks ${str(p, 'blocked')}.${str(p, 'mayIgnore') ? ` Their operators state that ${str(p, 'mayIgnore')} may not follow robots.txt for user requests, so the block may not be honored.` : ''}`,
        },
        'not-measured': NOT_MEASURED_EN,
        'no-page': NO_SITE_EN,
      },
    },
    'crawlers.page-text': {
      title: 'Readable text without JavaScript',
      limitations: [
        'Many crawlers do not run JavaScript, but some do; which ones render pages is not always documented.',
      ],
      outcomes: {
        'text-present': {
          summary: (p) =>
            `The HTML contains about ${num(p, 'words')} words of text, readable without running JavaScript.`,
        },
        'script-rendered': {
          summary: (p) =>
            `The HTML contains only about ${num(p, 'words')} words, and the page loads ${num(p, 'scripts')} scripts. Its content is probably built in the browser, so crawlers that do not run JavaScript see an almost empty page.`,
          action:
            'Render the main content on the server (server-side rendering or static generation), or provide it in the HTML.',
        },
        'little-text': {
          summary: (p) => `The HTML contains only about ${num(p, 'words')} words of text.`,
          action: 'If the page is meant to be found, add text that says what it offers.',
        },
        'no-page': { summary: 'The page could not be loaded. See “Website responds”.' },
        'bot-challenge': {
          summary:
            'A bot-protection page answered instead of the site, so its text could not be read.',
        },
      },
    },
  },
  labels: {
    crawler_access: 'Crawler access',
    crawler: 'Crawler',
    operator: 'Operator',
    robots_txt: 'robots.txt',
    rule: 'Deciding rule',
    documented_behavior: 'robots.txt behavior per operator',
    words: 'Words in the HTML',
    text_sample: 'Beginning of the text',
    script_tags: 'Script tags',
  },
} satisfies MessageBundle;

export const sr: TranslationOf<typeof en> = {
  checks: {
    'crawlers.search-engines': {
      title: 'Crawleri pretraživača',
      limitations: [OWN_IDENTITY_SR],
      outcomes: {
        allowed: {
          summary: 'Prema robots.txt, Googlebot, Bingbot i Applebot smeju da preuzmu stranicu.',
        },
        blocked: {
          summary: (p) =>
            `robots.txt blokira ${str(p, 'blocked')} za ovu stranicu. Blokirane stranice ispadaju iz pretrage ili se prikazuju bez opisa.`,
          action:
            'Uklonite Disallow pravilo koje se poklapa sa ovom stranicom za ove crawlere (vidi kolonu pravila).',
        },
        'partly-blocked': {
          summary: (p) =>
            `robots.txt blokira ${str(p, 'blocked')}. Google i Bing smeju da obilaze stranicu.`,
          action: 'Ako blokada nije namerna, uklonite pravilo.',
        },
        'not-measured': NOT_MEASURED_SR,
        'no-page': NO_SITE_SR,
      },
    },
    'crawlers.ai-search': {
      title: 'Crawleri AI pretrage',
      limitations: [OWN_IDENTITY_SR, NO_PROMISE_SR],
      outcomes: {
        allowed: {
          summary:
            'Crawleri koji indeksiraju stranice za odgovore AI pretrage (OpenAI, Anthropic, Perplexity) smeju da preuzmu stranicu.',
        },
        blocked: {
          summary: (p) =>
            `robots.txt blokira ${str(p, 'blocked')}. Ti servisi ne mogu da pročitaju stranicu da bi je prikazali ili citirali u odgovorima.`,
          action:
            'Ako želite da se pojavljujete u tim servisima, dozvolite ove crawlere. Ako je blokada namerna, ništa ne treba menjati.',
        },
        'not-measured': NOT_MEASURED_SR,
        'no-page': NO_SITE_SR,
      },
    },
    'crawlers.ai-training': {
      title: 'Crawleri za AI obuku',
      limitations: [
        OWN_IDENTITY_SR,
        'Blokada važi za buduće obilaženje; ne uklanja sadržaj prikupljen ranije.',
      ],
      outcomes: {
        allowed: {
          summary:
            'robots.txt dozvoljava sve navedene crawlere i oznake za obuku. Da li ćete ih dozvoliti je vaš izbor.',
        },
        blocked: {
          summary:
            'robots.txt blokira sve navedene crawlere i oznake za obuku. Da li ćete ih dozvoliti je vaš izbor.',
        },
        mixed: {
          summary: (p) =>
            `robots.txt blokira ${str(p, 'blocked')}, a dozvoljava ${str(p, 'allowed')}. Da li ćete ih dozvoliti je vaš izbor.`,
        },
        'not-measured': NOT_MEASURED_SR,
        'no-page': NO_SITE_SR,
      },
    },
    'crawlers.user-fetchers': {
      title: 'Preuzimanja na zahtev korisnika',
      limitations: [OWN_IDENTITY_SR],
      outcomes: {
        allowed: {
          summary: (p) =>
            `robots.txt ne blokira asistente koji preuzimaju stranicu kada ih neko to zatraži.${str(p, 'mayIgnore') ? ` Njihovi operateri navode da ${str(p, 'mayIgnore')} ionako možda ne poštuju robots.txt.` : ''}`,
        },
        'some-blocked': {
          summary: (p) =>
            `robots.txt blokira ${str(p, 'blocked')}.${str(p, 'mayIgnore') ? ` Operateri navode da ${str(p, 'mayIgnore')} možda ne poštuju robots.txt za zahteve korisnika, pa blokada možda neće važiti.` : ''}`,
        },
        'not-measured': NOT_MEASURED_SR,
        'no-page': NO_SITE_SR,
      },
    },
    'crawlers.page-text': {
      title: 'Tekst čitljiv bez JavaScript-a',
      limitations: [
        'Mnogi crawleri ne pokreću JavaScript, ali neki pokreću; koji renderuju stranice nije uvek dokumentovano.',
      ],
      outcomes: {
        'text-present': {
          summary: (p) =>
            `HTML sadrži oko ${num(p, 'words')} reči teksta, čitljivog bez pokretanja JavaScript-a.`,
        },
        'script-rendered': {
          summary: (p) =>
            `HTML sadrži samo oko ${num(p, 'words')} reči, a stranica učitava ${num(p, 'scripts')} skripti. Sadržaj se verovatno pravi u pregledaču, pa crawleri koji ne pokreću JavaScript vide skoro praznu stranicu.`,
          action:
            'Renderujte glavni sadržaj na serveru (server-side rendering ili statičko generisanje) ili ga stavite u HTML.',
        },
        'little-text': {
          summary: (p) => `HTML sadrži samo oko ${num(p, 'words')} reči teksta.`,
          action: 'Ako stranica treba da se pronalazi, dodajte tekst koji kaže šta nudi.',
        },
        'no-page': { summary: 'Stranica nije mogla da se učita. Pogledajte „Sajt odgovara”.' },
        'bot-challenge': {
          summary:
            'Umesto sajta je odgovorila stranica zaštite od botova, pa tekst nije mogao da se pročita.',
        },
      },
    },
  },
  labels: {
    crawler_access: 'Pristup crawlera',
    crawler: 'Crawler',
    operator: 'Operater',
    robots_txt: 'robots.txt',
    rule: 'Odlučujuće pravilo',
    documented_behavior: 'Ponašanje prema robots.txt (po operateru)',
    words: 'Reči u HTML-u',
    text_sample: 'Početak teksta',
    script_tags: 'Script oznake',
  },
};
