import {
  list,
  num,
  pluralEn,
  pluralSr,
  str,
  type MessageBundle,
  type OutcomeMessages,
  type TranslationOf,
} from '../../i18n/catalog.js';
import type { MessageParams } from '../../report/types.js';

const HTML_ONLY_EN =
  'Based on the HTML the server sends, without running JavaScript. Content added by scripts is not seen here.';
const HTML_ONLY_SR =
  'Zasnovano na HTML-u koji server šalje, bez pokretanja JavaScript-a. Sadržaj koji dodaju skripte ovde se ne vidi.';

type PageShared = Record<'no-page' | 'not-html' | 'bot-challenge', OutcomeMessages>;
const pageEn: PageShared = {
  'no-page': {
    summary: 'The page could not be loaded, so it could not be inspected. See “Website responds”.',
  },
  'not-html': {
    summary: 'The address does not return an HTML page, so there is nothing to inspect here.',
  },
  'bot-challenge': {
    summary:
      'A bot-protection page answered instead of the site, so the real page could not be inspected.',
  },
};
const pageSr: PageShared = {
  'no-page': {
    summary: 'Stranica nije mogla da se učita, pa nije pregledana. Pogledajte „Sajt odgovara”.',
  },
  'not-html': { summary: 'Adresa ne vraća HTML stranicu, pa ovde nema šta da se pregleda.' },
  'bot-challenge': {
    summary:
      'Umesto sajta je odgovorila stranica zaštite od botova, pa prava stranica nije pregledana.',
  },
};

/** "Lists 120 URLs; the sampled URLs load", adjusted for unread files and empty samples. */
function sitemapCountEn(p: MessageParams): string {
  const urls = pluralEn(num(p, 'urls'), 'URL', 'URLs');
  const unread = num(p, 'unread');
  const counted =
    unread > 0
      ? `The ${pluralEn(num(p, 'read'), 'file', 'files')} checked list ${urls}; ${unread} more ${unread === 1 ? 'was' : 'were'} not opened.`
      : `It lists ${urls}.`;
  return sampledCount(p) > 0 ? `${counted} The sampled URLs load and may be indexed.` : counted;
}

function sitemapCountSr(p: MessageParams): string {
  const urls = pluralSr(num(p, 'urls'), 'adresu', 'adrese', 'adresa');
  const unread = num(p, 'unread');
  const counted =
    unread > 0
      ? `Proverene datoteke (${num(p, 'read')}) navode ${urls}; još ${pluralSr(unread, 'datoteka nije otvorena', 'datoteke nisu otvorene', 'datoteka nije otvoreno')}.`
      : `Navodi ${urls}.`;
  return sampledCount(p) > 0
    ? `${counted} Uzorkovane adrese se učitavaju i mogu da se indeksiraju.`
    : counted;
}

/** Reports saved before `sampled` existed sampled whenever there were URLs. */
function sampledCount(p: MessageParams): number {
  return p.sampled === undefined ? num(p, 'urls') : num(p, 'sampled');
}

/** The files that refused; older reports only list every file. */
function refusedFiles(p: MessageParams): string[] {
  return p.refused === undefined ? list(p, 'files') : list(p, 'refused');
}

export const en = {
  checks: {
    'seo.indexability': {
      title: 'Search engines may index the page',
      limitations: [
        HTML_ONLY_EN,
        'Indexing is never guaranteed: search engines decide what to index and how to rank it.',
      ],
      outcomes: {
        indexable: {
          summary: (p) => `Nothing stops search engines from indexing ${str(p, 'url')}.`,
        },
        noindex: {
          summary: (p) =>
            `The page asks search engines not to index it (${str(p, 'sources')}). It will drop out of search results.`,
          action:
            'Remove the noindex directive if the page should appear in search. It is often left over from a staging setup or an SEO plugin setting.',
        },
        'blocked-by-robots': {
          summary: (p) =>
            `robots.txt forbids Googlebot to fetch ${str(p, 'url')} (line ${str(p, 'line')}: ${str(p, 'rule')}). Search engines cannot read the page.`,
          action: 'Remove or narrow that Disallow rule.',
        },
        'robots-unknown': {
          summary:
            'Whether crawlers may fetch the page depends on robots.txt, which could not be read. See “robots.txt”.',
        },
        ...pageEn,
      },
    },
    'seo.title': {
      title: 'Page title',
      limitations: [HTML_ONLY_EN],
      outcomes: {
        ok: {
          summary: (p) =>
            `The page title is “${str(p, 'title')}” (${num(p, 'length')} characters).`,
        },
        missing: {
          summary:
            'The page has no title. Search results and browser tabs will show the address or a made-up title instead.',
          action: 'Add a <title> that says what the page is about, ideally under 60 characters.',
        },
        multiple: {
          summary: (p) =>
            `The page has ${num(p, 'count')} <title> elements. Browsers and search engines use only the first.`,
          action: 'Keep one title; themes and SEO plugins sometimes both add one.',
        },
        long: {
          summary: (p) =>
            `The title is ${num(p, 'length')} characters long; search results cut it off at around 60.`,
          action: 'Put the most important words first, or shorten the title.',
        },
        short: {
          summary: (p) =>
            `The title “${str(p, 'title')}” is very short and says little about the page.`,
          action: 'Describe the page in a few more words.',
        },
        ...pageEn,
      },
    },
    'seo.meta-description': {
      title: 'Meta description',
      limitations: [
        HTML_ONLY_EN,
        'Search engines often write their own snippet instead of using the description.',
      ],
      outcomes: {
        ok: { summary: (p) => `The page has a meta description (${num(p, 'length')} characters).` },
        missing: {
          summary:
            'The page has no meta description, so search engines pick a snippet from the page text.',
          action: 'Add a one- or two-sentence description of the page.',
        },
        empty: {
          summary: 'The meta description is empty.',
          action: 'Fill it in or remove the tag.',
        },
        multiple: { summary: 'The page has more than one meta description.', action: 'Keep one.' },
        ...pageEn,
      },
    },
    'seo.canonical': {
      title: 'Canonical address',
      limitations: [HTML_ONLY_EN],
      outcomes: {
        none: {
          summary:
            'The page does not name a canonical address. That is optional; search engines then pick one themselves.',
        },
        self: { summary: 'The canonical address points to the page itself.' },
        invalid: {
          summary: 'The canonical address cannot be parsed as a URL.',
          action: 'Use a complete https:// address.',
        },
        conflicting: {
          summary: (p) =>
            `The page names several different canonical addresses (${str(p, 'canonicals')}). Search engines then ignore all of them.`,
          action:
            'Keep a single canonical tag; check for duplicates from the theme and an SEO plugin.',
        },
        'outside-head': {
          summary:
            'The canonical tag ends up in the page body, where search engines ignore it. An element before it in <head> made the browser close the head early.',
          action:
            'Move the canonical tag to the top of <head>, before scripts or tags that do not belong there.',
        },
        insecure: {
          summary: (p) =>
            `The page is served over HTTPS but its canonical address is HTTP (${str(p, 'canonical')}).`,
          action: 'Use the https:// address as canonical.',
        },
        'other-site': {
          summary: (p) =>
            `The canonical address is on another site (${str(p, 'canonical')}). Search engines will credit that site instead of this one.`,
          action: 'Unless this page is a deliberate copy, point the canonical to this page.',
        },
        'target-error': {
          summary: (p) =>
            `The canonical address ${str(p, 'canonical')} does not load (HTTP ${str(p, 'status')}).`,
          action: 'Point the canonical to a working page.',
        },
        'target-redirects': {
          summary: (p) => `The canonical address redirects to ${str(p, 'finalTarget')}.`,
          action: 'Use the final address as canonical.',
        },
        'target-noindex': {
          summary:
            'The canonical address points to a page that forbids indexing, which sends search engines conflicting signals.',
          action: 'Point the canonical to an indexable page or remove the noindex there.',
        },
        'points-elsewhere': {
          summary: (p) =>
            `This page names ${str(p, 'canonical')} as its canonical address, so search engines will usually index that page instead of this one.`,
          action:
            'That is correct for duplicates. For the homepage or a unique page, point the canonical to the page itself.',
        },
        ...pageEn,
      },
    },
    'seo.hreflang': {
      title: 'Language versions (hreflang)',
      limitations: [HTML_ONLY_EN, 'Up to three alternate pages are checked for return links.'],
      outcomes: {
        ok: {
          summary: (p) =>
            `The page lists ${num(p, 'count')} language versions, and the checked versions link back.`,
        },
        none: {
          summary:
            'The page does not declare language versions. That only matters for multilingual sites.',
        },
        'invalid-code': {
          summary: (p) => `These hreflang values are not valid language codes: ${str(p, 'codes')}.`,
          action:
            'Use ISO 639-1 language codes with optional region, such as “sr”, “sr-Latn” or “en-GB”, or “x-default”.',
        },
        duplicate: {
          summary: (p) => `The same language code points to different pages: ${str(p, 'codes')}.`,
          action: 'Give each language code exactly one address.',
        },
        relative: {
          summary:
            'Some hreflang links use relative addresses; search engines expect absolute ones.',
          action: 'Use full https:// addresses.',
        },
        'no-self': {
          summary: 'The language versions do not include this page itself.',
          action: 'Add an hreflang link for the page’s own language that points to this page.',
        },
        'no-return': {
          summary: (p) =>
            `These language versions do not link back to this page: ${str(p, 'urls')}. Without return links search engines may ignore the pairing.`,
          action: 'Add matching hreflang links on every language version.',
        },
        ...pageEn,
      },
    },
    'seo.headings': {
      title: 'Main heading',
      limitations: [HTML_ONLY_EN],
      outcomes: {
        ok: { summary: (p) => `The page has a main heading: “${str(p, 'h1')}”.` },
        'no-h1': {
          summary:
            'The page has no <h1> heading. Screen readers and search engines use it to understand the page’s topic.',
          action: 'Mark the page’s main heading as <h1>.',
        },
        'empty-h1': {
          summary: 'The <h1> heading is empty, or contains only an image without text.',
          action: 'Give the main heading text.',
        },
        ...pageEn,
      },
    },
    'seo.language': {
      title: 'Page language',
      limitations: [HTML_ONLY_EN],
      outcomes: {
        ok: { summary: (p) => `The page declares its language as “${str(p, 'lang')}”.` },
        missing: {
          summary:
            'The page does not declare its language. Screen readers may read it with the wrong pronunciation, and browsers may offer needless translation.',
          action: 'Add lang to the <html> element, for example <html lang="sr-Latn">.',
        },
        invalid: {
          summary: (p) => `“${str(p, 'lang')}” is not a valid language tag.`,
          action: 'Use a tag such as “sr”, “sr-Latn” or “en”.',
        },
        ...pageEn,
      },
    },
    'seo.social-preview': {
      title: 'Link preview (Open Graph)',
      limitations: [HTML_ONLY_EN, 'The preview image itself is not downloaded.'],
      outcomes: {
        complete: {
          summary:
            'The page has the Open Graph tags social networks and chat apps use for link previews.',
        },
        missing: {
          summary:
            'The page has no Open Graph title or image, so shared links show a plain address or a guessed preview.',
          action: 'Add og:title, og:description, og:image and og:url meta tags.',
        },
        'image-relative': {
          summary: 'og:image uses a relative address, which most apps cannot load.',
          action: 'Use a full https:// address for og:image.',
        },
        incomplete: {
          summary: (p) => `Some Open Graph tags are missing: ${str(p, 'missing')}.`,
          action: 'Add the missing tags for complete previews.',
        },
        ...pageEn,
      },
    },
    'seo.structured-data': {
      title: 'Structured data',
      limitations: [
        HTML_ONLY_EN,
        'JSON-LD is checked for valid JSON and its types are listed. It is not validated against schema.org or search engine rich result rules.',
      ],
      outcomes: {
        present: {
          summary: (p) =>
            `The page contains structured data${str(p, 'types') ? ` (${str(p, 'types')})` : ''}.`,
        },
        none: {
          summary:
            'The page has no structured data. It is optional; it can make the page eligible for rich results.',
        },
        'invalid-json': {
          summary: (p) =>
            `${num(p, 'invalid')} JSON-LD block(s) contain invalid JSON. Search engines ignore them entirely.`,
          action:
            'Fix the JSON syntax; a trailing comma or an unescaped quote is enough to break it.',
        },
        ...pageEn,
      },
    },
    'seo.robots-txt': {
      title: 'robots.txt',
      outcomes: {
        ok: {
          summary: (p) =>
            `robots.txt is readable: ${num(p, 'groups')} group(s) of rules, ${num(p, 'sitemaps')} sitemap(s) declared.`,
        },
        none: {
          summary:
            'There is no robots.txt (HTTP 404). Crawlers then assume everything may be fetched, which is fine.',
        },
        forbidden: {
          summary: (p) =>
            `robots.txt answers HTTP ${str(p, 'status')}. Crawlers treat that as “no restrictions”, which may not be what you intend.`,
          action: 'Serve robots.txt publicly, or remove the access rule that blocks it.',
        },
        'server-error': {
          summary:
            'robots.txt returns a server error or cannot be reached. Crawlers then assume the whole site is off limits and stop crawling it.',
          action: 'Make /robots.txt return 200 with your rules, or 404 if you have none.',
        },
        'html-instead': {
          summary:
            'robots.txt returns an HTML page instead of a text file, often the homepage or an error page. Crawlers find no valid rules in it.',
          action: 'Serve a plain-text robots.txt, or return 404 for that address.',
        },
        'too-large': {
          summary:
            'robots.txt is larger than 500 KiB; crawlers ignore everything after that point.',
          action: 'Shorten the file.',
        },
        syntax: {
          summary: (p) =>
            `Some lines in robots.txt cannot be understood by crawlers: ${str(p, 'lines')}.`,
          action:
            'Fix these lines; rules must follow a User-agent line and use “Directive: value”.',
        },
        'not-measured': { summary: 'robots.txt could not be fetched on our side this time.' },
        'no-page': {
          summary:
            'The website could not be reached, so robots.txt could not be read either. See “Website responds”.',
        },
        refused: {
          summary:
            'Bot protection or a firewall turned Site Doctor away, here and on the start page, so robots.txt could not be read as crawlers see it.',
        },
      },
    },
    'seo.sitemap': {
      title: 'XML sitemap',
      limitations: [
        'Up to three sitemap files and five listed URLs are checked; this is a sample, not a crawl.',
      ],
      outcomes: {
        ok: { summary: (p) => `The sitemap is valid. ${sitemapCountEn(p)}` },
        'ok-undeclared': {
          summary: (p) =>
            `A valid sitemap exists at the default address, but robots.txt does not mention it. ${sitemapCountEn(p)}`,
          action: 'Add a “Sitemap: <address>” line to robots.txt so all crawlers find it.',
        },
        none: {
          summary:
            'No sitemap was found. Small, well-linked sites do not need one; it helps search engines find pages on larger sites.',
          action: 'Most CMSs can generate one. Declare it in robots.txt.',
        },
        unreadable: {
          summary: (p) =>
            `The sitemap could not be read: ${str(p, 'problems') || 'it is missing or not valid XML'}.`,
          action: 'Check that the sitemap address returns valid XML.',
        },
        'too-large': {
          summary: 'The sitemap is larger than the inspection limit, so it was not checked.',
        },
        'invalid-entries': {
          summary:
            'The sitemap contains entries search engines reject (relative addresses or more than 50,000 URLs in one file).',
          action: 'Use absolute URLs and split large sitemaps with a sitemap index.',
        },
        empty: {
          summary: 'The sitemap contains no URLs.',
          action: 'Check the sitemap generator settings.',
        },
        'sample-problems': {
          summary: (p) =>
            `Some URLs listed in the sitemap redirect, fail or forbid indexing: ${str(p, 'samples')}.`,
          action:
            'A sitemap should list only final, indexable addresses. Update the generator or exclude these pages.',
        },
        'cross-host': {
          summary:
            'The sitemap lists URLs on another host. Search engines ignore those unless that host vouches for this sitemap.',
          action: 'List only URLs on the sitemap’s own host.',
        },
        minor: {
          summary: (p) => `The sitemap works but has small issues: ${str(p, 'problems')}.`,
          action: 'Use the sitemaps.org namespace and W3C date format for lastmod.',
        },
        'not-measured': {
          summary: 'robots.txt could not be read, so sitemaps could not be located.',
        },
        'no-page': {
          summary:
            'The website could not be reached, so its sitemap could not be checked. See “Website responds”.',
        },
        refused: {
          summary: (p) =>
            `${refusedFiles(p).length > 0 ? `The server refused Site Doctor's request for the sitemap (${refusedFiles(p).join(', ')}).` : 'Bot protection or a firewall turned Site Doctor away, so the sitemap could not be checked.'} Search engines may be treated differently, so this is not a verdict.`,
        },
      },
    },
    'seo.important-urls': {
      title: 'Selected pages',
      limitations: [HTML_ONLY_EN, 'Only pages on the same domain are checked, at most ten.'],
      outcomes: {
        ok: { summary: (p) => `All ${num(p, 'count')} selected pages load and may be indexed.` },
        errors: {
          summary: (p) =>
            `${num(p, 'errors')} of the ${num(p, 'count')} selected pages do not load.`,
          action: 'Fix or redirect the failing pages; see the table for status codes.',
        },
        noindex: {
          summary: (p) => `${num(p, 'noindex')} of the selected pages forbid indexing.`,
          action: 'Remove noindex from pages that should appear in search.',
        },
        'none-selected': { summary: 'No additional pages were selected.' },
      },
    },
  },
  labels: {
    directive_sources: 'Directives found in',
    titles: 'Title elements',
    canonical_tags: 'Canonical tags and headers',
    alternates: 'Language versions',
    hreflang: 'hreflang',
    href: 'Address',
    headings: 'Headings',
    social_tags: 'Open Graph tags',
    property: 'Property',
    schema_types: 'Structured data types',
    robots_txt: 'robots.txt',
    sitemaps: 'Declared sitemaps',
    sitemap_files: 'Sitemap files',
    kind: 'Kind',
    urls: 'URLs',
    sample_problems: 'Problems in sampled URLs',
    important_urls: 'Selected pages',
    noindex: 'noindex',
    canonical: 'Canonical',
  },
} satisfies MessageBundle;

export const sr: TranslationOf<typeof en> = {
  checks: {
    'seo.indexability': {
      title: 'Pretraživači mogu da indeksiraju stranicu',
      limitations: [
        HTML_ONLY_SR,
        'Indeksiranje nikada nije zagarantovano: pretraživači odlučuju šta će indeksirati i kako će rangirati.',
      ],
      outcomes: {
        indexable: {
          summary: (p) => `Ništa ne sprečava pretraživače da indeksiraju ${str(p, 'url')}.`,
        },
        noindex: {
          summary: (p) =>
            `Stranica traži od pretraživača da je ne indeksiraju (${str(p, 'sources')}). Ispašće iz rezultata pretrage.`,
          action:
            'Uklonite noindex ako stranica treba da bude u pretrazi. Često zaostane iz test verzije sajta ili podešavanja SEO dodatka.',
        },
        'blocked-by-robots': {
          summary: (p) =>
            `robots.txt zabranjuje Googlebot-u da preuzme ${str(p, 'url')} (red ${str(p, 'line')}: ${str(p, 'rule')}). Pretraživači ne mogu da pročitaju stranicu.`,
          action: 'Uklonite ili suzite to Disallow pravilo.',
        },
        'robots-unknown': {
          summary:
            'Da li crawleri smeju da preuzmu stranicu zavisi od robots.txt-a, koji nije mogao da se pročita. Pogledajte „robots.txt”.',
        },
        ...pageSr,
      },
    },
    'seo.title': {
      title: 'Naslov stranice',
      limitations: [HTML_ONLY_SR],
      outcomes: {
        ok: {
          summary: (p) => `Naslov stranice je „${str(p, 'title')}” (${num(p, 'length')} znakova).`,
        },
        missing: {
          summary:
            'Stranica nema naslov. Rezultati pretrage i kartice pregledača prikazaće adresu ili izmišljen naslov.',
          action: 'Dodajte <title> koji kaže o čemu je stranica, najbolje kraći od 60 znakova.',
        },
        multiple: {
          summary: (p) =>
            `Stranica ima ${num(p, 'count')} <title> elementa. Pregledači i pretraživači koriste samo prvi.`,
          action: 'Zadržite jedan naslov; tema i SEO dodatak ponekad oba dodaju svoj.',
        },
        long: {
          summary: (p) =>
            `Naslov ima ${num(p, 'length')} znakova; rezultati pretrage ga seku na oko 60.`,
          action: 'Stavite najvažnije reči na početak ili skratite naslov.',
        },
        short: {
          summary: (p) => `Naslov „${str(p, 'title')}” je veoma kratak i malo govori o stranici.`,
          action: 'Opišite stranicu sa još nekoliko reči.',
        },
        ...pageSr,
      },
    },
    'seo.meta-description': {
      title: 'Meta opis',
      limitations: [HTML_ONLY_SR, 'Pretraživači često sami napišu isečak umesto da koriste opis.'],
      outcomes: {
        ok: { summary: (p) => `Stranica ima meta opis (${num(p, 'length')} znakova).` },
        missing: {
          summary: 'Stranica nema meta opis, pa pretraživači biraju isečak iz teksta stranice.',
          action: 'Dodajte opis stranice u jednoj ili dve rečenice.',
        },
        empty: { summary: 'Meta opis je prazan.', action: 'Popunite ga ili uklonite oznaku.' },
        multiple: { summary: 'Stranica ima više meta opisa.', action: 'Zadržite jedan.' },
        ...pageSr,
      },
    },
    'seo.canonical': {
      title: 'Kanonska adresa',
      limitations: [HTML_ONLY_SR],
      outcomes: {
        none: {
          summary:
            'Stranica ne navodi kanonsku adresu. To nije obavezno; pretraživači tada sami biraju.',
        },
        self: { summary: 'Kanonska adresa pokazuje na samu stranicu.' },
        invalid: {
          summary: 'Kanonska adresa ne može da se pročita kao URL.',
          action: 'Koristite potpunu https:// adresu.',
        },
        conflicting: {
          summary: (p) =>
            `Stranica navodi više različitih kanonskih adresa (${str(p, 'canonicals')}). Pretraživači tada ignorišu sve.`,
          action:
            'Zadržite jednu canonical oznaku; proverite da li je dodaju i tema i SEO dodatak.',
        },
        'outside-head': {
          summary:
            'Canonical oznaka završava u telu stranice, gde je pretraživači ignorišu. Element pre nje u <head> naterao je pregledač da ranije zatvori head.',
          action:
            'Premestite canonical oznaku na vrh <head>, ispred skripti ili oznaka koje tu ne pripadaju.',
        },
        insecure: {
          summary: (p) =>
            `Stranica se prikazuje preko HTTPS-a, a njena kanonska adresa je HTTP (${str(p, 'canonical')}).`,
          action: 'Kao kanonsku koristite https:// adresu.',
        },
        'other-site': {
          summary: (p) =>
            `Kanonska adresa je na drugom sajtu (${str(p, 'canonical')}). Pretraživači će zaslugu pripisati tom sajtu, a ne ovom.`,
          action: 'Osim ako je ova stranica namerna kopija, usmerite canonical na samu stranicu.',
        },
        'target-error': {
          summary: (p) =>
            `Kanonska adresa ${str(p, 'canonical')} se ne učitava (HTTP ${str(p, 'status')}).`,
          action: 'Usmerite canonical na stranicu koja radi.',
        },
        'target-redirects': {
          summary: (p) => `Kanonska adresa preusmerava na ${str(p, 'finalTarget')}.`,
          action: 'Kao kanonsku koristite konačnu adresu.',
        },
        'target-noindex': {
          summary:
            'Kanonska adresa pokazuje na stranicu koja zabranjuje indeksiranje, što pretraživačima šalje suprotne signale.',
          action:
            'Usmerite canonical na stranicu koja može da se indeksira ili tamo uklonite noindex.',
        },
        'points-elsewhere': {
          summary: (p) =>
            `Ova stranica navodi ${str(p, 'canonical')} kao kanonsku adresu, pa će pretraživači obično indeksirati tu stranicu umesto ove.`,
          action:
            'To je ispravno za duplikate. Za početnu ili jedinstvenu stranicu usmerite canonical na samu stranicu.',
        },
        ...pageSr,
      },
    },
    'seo.hreflang': {
      title: 'Jezičke verzije (hreflang)',
      limitations: [
        HTML_ONLY_SR,
        'Za povratne linkove proverava se najviše tri alternativne stranice.',
      ],
      outcomes: {
        ok: {
          summary: (p) =>
            `Stranica navodi ${num(p, 'count')} jezičkih verzija, a proverene verzije linkuju nazad.`,
        },
        none: {
          summary: 'Stranica ne navodi jezičke verzije. To je važno samo za višejezične sajtove.',
        },
        'invalid-code': {
          summary: (p) => `Ove hreflang vrednosti nisu ispravni kodovi jezika: ${str(p, 'codes')}.`,
          action:
            'Koristite ISO 639-1 kodove jezika sa opcionim regionom, na primer „sr”, „sr-Latn” ili „en-GB”, ili „x-default”.',
        },
        duplicate: {
          summary: (p) => `Isti kod jezika pokazuje na različite stranice: ${str(p, 'codes')}.`,
          action: 'Svakom kodu jezika dodelite tačno jednu adresu.',
        },
        relative: {
          summary:
            'Neki hreflang linkovi koriste relativne adrese; pretraživači očekuju apsolutne.',
          action: 'Koristite pune https:// adrese.',
        },
        'no-self': {
          summary: 'Jezičke verzije ne uključuju samu ovu stranicu.',
          action: 'Dodajte hreflang link za jezik stranice koji pokazuje na nju samu.',
        },
        'no-return': {
          summary: (p) =>
            `Ove jezičke verzije ne linkuju nazad na ovu stranicu: ${str(p, 'urls')}. Bez povratnih linkova pretraživači mogu da ignorišu par.`,
          action: 'Dodajte odgovarajuće hreflang linkove na svaku jezičku verziju.',
        },
        ...pageSr,
      },
    },
    'seo.headings': {
      title: 'Glavni naslov',
      limitations: [HTML_ONLY_SR],
      outcomes: {
        ok: { summary: (p) => `Stranica ima glavni naslov: „${str(p, 'h1')}”.` },
        'no-h1': {
          summary:
            'Stranica nema <h1> naslov. Čitači ekrana i pretraživači ga koriste da razumeju temu stranice.',
          action: 'Označite glavni naslov stranice kao <h1>.',
        },
        'empty-h1': {
          summary: '<h1> naslov je prazan ili sadrži samo sliku bez teksta.',
          action: 'Dajte glavnom naslovu tekst.',
        },
        ...pageSr,
      },
    },
    'seo.language': {
      title: 'Jezik stranice',
      limitations: [HTML_ONLY_SR],
      outcomes: {
        ok: { summary: (p) => `Stranica navodi svoj jezik kao „${str(p, 'lang')}”.` },
        missing: {
          summary:
            'Stranica ne navodi svoj jezik. Čitači ekrana mogu pogrešno da je izgovaraju, a pregledači da nepotrebno nude prevod.',
          action: 'Dodajte lang na <html> element, na primer <html lang="sr-Latn">.',
        },
        invalid: {
          summary: (p) => `„${str(p, 'lang')}” nije ispravna oznaka jezika.`,
          action: 'Koristite oznaku kao što su „sr”, „sr-Latn” ili „en”.',
        },
        ...pageSr,
      },
    },
    'seo.social-preview': {
      title: 'Pregled linka (Open Graph)',
      limitations: [HTML_ONLY_SR, 'Sama slika za pregled se ne preuzima.'],
      outcomes: {
        complete: {
          summary:
            'Stranica ima Open Graph oznake koje društvene mreže i aplikacije za poruke koriste za pregled linka.',
        },
        missing: {
          summary:
            'Stranica nema Open Graph naslov ni sliku, pa podeljeni linkovi prikazuju samo adresu ili nagađen pregled.',
          action: 'Dodajte meta oznake og:title, og:description, og:image i og:url.',
        },
        'image-relative': {
          summary: 'og:image koristi relativnu adresu, koju većina aplikacija ne može da učita.',
          action: 'Za og:image koristite punu https:// adresu.',
        },
        incomplete: {
          summary: (p) => `Nedostaju neke Open Graph oznake: ${str(p, 'missing')}.`,
          action: 'Dodajte oznake koje nedostaju za potpun pregled.',
        },
        ...pageSr,
      },
    },
    'seo.structured-data': {
      title: 'Strukturirani podaci',
      limitations: [
        HTML_ONLY_SR,
        'JSON-LD se proverava kao ispravan JSON i navode se njegovi tipovi. Ne proverava se prema schema.org niti pravilima za bogate rezultate.',
      ],
      outcomes: {
        present: {
          summary: (p) =>
            `Stranica sadrži strukturirane podatke${str(p, 'types') ? ` (${str(p, 'types')})` : ''}.`,
        },
        none: {
          summary:
            'Stranica nema strukturirane podatke. Nisu obavezni; mogu stranicu učiniti podobnom za bogate rezultate.',
        },
        'invalid-json': {
          summary: (p) =>
            `JSON-LD blokova sa neispravnim JSON-om: ${num(p, 'invalid')}. Pretraživači ih potpuno ignorišu.`,
          action:
            'Ispravite JSON sintaksu; dovoljni su višak zareza ili neizbegnut navodnik da ga pokvare.',
        },
        ...pageSr,
      },
    },
    'seo.robots-txt': {
      title: 'robots.txt',
      outcomes: {
        ok: {
          summary: (p) =>
            `robots.txt je čitljiv: grupa pravila ${num(p, 'groups')}, navedenih sitemap-ova ${num(p, 'sitemaps')}.`,
        },
        none: {
          summary:
            'robots.txt ne postoji (HTTP 404). Crawleri tada smatraju da sve sme da se preuzme, što je u redu.',
        },
        forbidden: {
          summary: (p) =>
            `robots.txt odgovara sa HTTP ${str(p, 'status')}. Crawleri to tumače kao „bez ograničenja”, što možda niste nameravali.`,
          action: 'Učinite robots.txt javno dostupnim ili uklonite pravilo koje ga blokira.',
        },
        'server-error': {
          summary:
            'robots.txt vraća grešku servera ili nije dostupan. Crawleri tada smatraju da je ceo sajt zabranjen i prestaju da ga obilaze.',
          action: 'Podesite da /robots.txt vraća 200 sa vašim pravilima, ili 404 ako ih nemate.',
        },
        'html-instead': {
          summary:
            'robots.txt vraća HTML stranicu umesto tekstualne datoteke, često početnu stranicu ili stranicu greške. Crawleri u njoj ne nalaze ispravna pravila.',
          action: 'Postavite tekstualni robots.txt ili vratite 404 za tu adresu.',
        },
        'too-large': {
          summary: 'robots.txt je veći od 500 KiB; crawleri ignorišu sve posle te granice.',
          action: 'Skratite datoteku.',
        },
        syntax: {
          summary: (p) =>
            `Crawleri ne mogu da razumeju neke redove u robots.txt: ${str(p, 'lines')}.`,
          action:
            'Ispravite ove redove; pravila moraju da dolaze posle User-agent reda i da imaju oblik „Direktiva: vrednost”.',
        },
        'not-measured': {
          summary: 'robots.txt ovaj put nije mogao da se preuzme na našoj strani.',
        },
        'no-page': {
          summary:
            'Sajt nije bio dostupan, pa ni robots.txt nije mogao da se pročita. Pogledajte „Sajt odgovara”.',
        },
        refused: {
          summary:
            'Zaštita od botova ili firewall odbili su zahteve Site Doctor-a, ovde i na početnoj stranici, pa robots.txt nije pročitan onako kako ga vide crawleri.',
        },
      },
    },
    'seo.sitemap': {
      title: 'XML sitemap',
      limitations: [
        'Proverava se najviše tri sitemap datoteke i pet navedenih adresa; ovo je uzorak, a ne obilazak sajta.',
      ],
      outcomes: {
        ok: { summary: (p) => `Sitemap je ispravan. ${sitemapCountSr(p)}` },
        'ok-undeclared': {
          summary: (p) =>
            `Ispravan sitemap postoji na podrazumevanoj adresi, ali ga robots.txt ne pominje. ${sitemapCountSr(p)}`,
          action: 'Dodajte red „Sitemap: <adresa>” u robots.txt da bi ga svi crawleri našli.',
        },
        none: {
          summary:
            'Sitemap nije pronađen. Malim, dobro povezanim sajtovima nije potreban; na većim sajtovima pomaže pretraživačima da nađu stranice.',
          action: 'Većina CMS-ova može da ga napravi. Navedite ga u robots.txt.',
        },
        unreadable: {
          summary: (p) =>
            `Sitemap nije mogao da se pročita: ${str(p, 'problems') || 'ne postoji ili nije ispravan XML'}.`,
          action: 'Proverite da adresa sitemap-a vraća ispravan XML.',
        },
        'too-large': { summary: 'Sitemap je veći od granice za proveru, pa nije proveren.' },
        'invalid-entries': {
          summary:
            'Sitemap sadrži stavke koje pretraživači odbacuju (relativne adrese ili više od 50.000 adresa u jednoj datoteci).',
          action:
            'Koristite apsolutne adrese i podelite velike sitemap-ove pomoću sitemap indeksa.',
        },
        empty: {
          summary: 'Sitemap ne sadrži nijednu adresu.',
          action: 'Proverite podešavanja generatora sitemap-a.',
        },
        'sample-problems': {
          summary: (p) =>
            `Neke adrese iz sitemap-a preusmeravaju, ne rade ili zabranjuju indeksiranje: ${str(p, 'samples')}.`,
          action:
            'Sitemap treba da sadrži samo konačne adrese koje mogu da se indeksiraju. Ažurirajte generator ili isključite ove stranice.',
        },
        'cross-host': {
          summary:
            'Sitemap navodi adrese na drugom hostu. Pretraživači ih ignorišu osim ako taj host potvrdi ovaj sitemap.',
          action: 'Navodite samo adrese na hostu samog sitemap-a.',
        },
        minor: {
          summary: (p) => `Sitemap radi, ali ima sitnih problema: ${str(p, 'problems')}.`,
          action: 'Koristite sitemaps.org namespace i W3C format datuma za lastmod.',
        },
        'not-measured': {
          summary: 'robots.txt nije mogao da se pročita, pa sitemap-ovi nisu pronađeni.',
        },
        'no-page': {
          summary:
            'Sajt nije bio dostupan, pa sitemap nije mogao da se proveri. Pogledajte „Sajt odgovara”.',
        },
        refused: {
          summary: (p) =>
            `${refusedFiles(p).length > 0 ? `Server je odbio zahtev Site Doctor-a za sitemap (${refusedFiles(p).join(', ')}).` : 'Zaštita od botova ili firewall odbili su zahteve Site Doctor-a, pa sitemap nije proveren.'} Pretraživači možda prolaze drugačije, pa ovo nije ocena.`,
        },
      },
    },
    'seo.important-urls': {
      title: 'Izabrane stranice',
      limitations: [HTML_ONLY_SR, 'Proveravaju se samo stranice na istom domenu, najviše deset.'],
      outcomes: {
        ok: {
          summary: (p) =>
            `Svih ${num(p, 'count')} izabranih stranica se učitava i može da se indeksira.`,
        },
        errors: {
          summary: (p) =>
            `Od ${num(p, 'count')} izabranih stranica, ${num(p, 'errors')} se ne učitava.`,
          action: 'Popravite ili preusmerite stranice koje ne rade; statusni kodovi su u tabeli.',
        },
        noindex: {
          summary: (p) => `Izabranih stranica koje zabranjuju indeksiranje: ${num(p, 'noindex')}.`,
          action: 'Uklonite noindex sa stranica koje treba da budu u pretrazi.',
        },
        'none-selected': { summary: 'Nisu izabrane dodatne stranice.' },
      },
    },
  },
  labels: {
    directive_sources: 'Direktive pronađene u',
    titles: 'Elementi naslova',
    canonical_tags: 'Canonical oznake i zaglavlja',
    alternates: 'Jezičke verzije',
    hreflang: 'hreflang',
    href: 'Adresa',
    headings: 'Naslovi',
    social_tags: 'Open Graph oznake',
    property: 'Svojstvo',
    schema_types: 'Tipovi strukturiranih podataka',
    robots_txt: 'robots.txt',
    sitemaps: 'Navedeni sitemap-ovi',
    sitemap_files: 'Sitemap datoteke',
    kind: 'Vrsta',
    urls: 'Adrese',
    sample_problems: 'Problemi u uzorkovanim adresama',
    important_urls: 'Izabrane stranice',
    noindex: 'noindex',
    canonical: 'Canonical',
  },
};
