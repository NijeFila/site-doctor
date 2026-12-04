import { num, str, type MessageBundle, type TranslationOf } from '../../i18n/catalog.js';

const ONE_VANTAGE_EN =
  'Measured once, from the location where Site Doctor runs. Visitors elsewhere may see something different.';
const ONE_VANTAGE_SR =
  'Izmereno jednom, sa lokacije na kojoj radi Site Doctor. Posetioci sa drugih mesta mogu videti nešto drugo.';

export const en = {
  checks: {
    'http.reachability': {
      title: 'Website responds',
      limitations: [ONE_VANTAGE_EN],
      outcomes: {
        ok: {
          summary: (p) =>
            `The website answers with HTTP ${str(p, 'status')} at ${str(p, 'finalUrl')}.`,
        },
        'dns-nxdomain': {
          summary: (p) =>
            `The name in ${str(p, 'failedUrl')} does not exist in DNS, so browsers cannot find the website.`,
          action:
            'Check that the domain is registered and not expired, and that the record for this name exists at your DNS provider.',
        },
        'no-address': {
          summary: (p) =>
            `The name in ${str(p, 'failedUrl')} exists, but has no IPv4 or IPv6 address, so browsers have nowhere to connect.`,
          action:
            'Add an A record (and an AAAA record if your server has IPv6) pointing to your web server.',
        },
        'dns-servfail': {
          summary:
            'DNS servers fail when asked for this name (SERVFAIL). Many visitors will not be able to open the website.',
          action:
            'Check the domain’s nameservers and DNSSEC setup. The DNS checks in this report show more detail.',
        },
        'private-address': {
          summary: (p) =>
            `The name in ${str(p, 'failedUrl')} points to a private or reserved address, which cannot be reached from the internet.`,
          action: 'Point the A/AAAA records to the public address of your server.',
        },
        'connection-refused': {
          summary: (p) =>
            `The server at ${str(p, 'failedUrl')} refused the connection. Nothing is accepting web traffic there.`,
          action:
            'Check that the web server is running and listening on ports 80 and 443, and that a firewall is not blocking them.',
        },
        timeout: {
          summary: (p) => `The server at ${str(p, 'failedUrl')} did not answer in time.`,
          action:
            'Check whether the server is overloaded or a firewall is silently dropping connections.',
        },
        'tls-error': {
          summary: (p) =>
            `The secure connection to ${str(p, 'failedUrl')} failed${str(p, 'detail') ? ` (${str(p, 'detail')})` : ''}. Browsers will show a security warning instead of the website.`,
          action:
            'Install a valid certificate for this hostname. The certificate checks in this report explain what is wrong with the current one.',
        },
        'connection-failed': {
          summary: (p) =>
            `The connection to ${str(p, 'failedUrl')} broke before a response arrived.`,
          action: 'Check the web server logs and any proxy or firewall in front of it.',
        },
        'not-measured': {
          summary:
            'Site Doctor could not complete the measurement on its side, so this says nothing about your website.',
          action: 'Run the check again in a few minutes.',
        },
        'redirect-loop': {
          summary:
            'The redirects go in a circle and never reach a page. Browsers give up with a “too many redirects” error.',
          action:
            'Look at the redirect chain below and find the rule that sends visitors back to an earlier address. Common causes are conflicting HTTPS or www rules between the server and a CDN.',
        },
        'too-many-redirects': {
          summary: (p) =>
            `After ${num(p, 'redirects')} redirects there was still no page. Browsers stop following redirects before that.`,
          action: 'Shorten the chain so visitors reach the page in one or two redirects.',
        },
        'invalid-redirect': {
          summary: (p) =>
            `A redirect points to an address that cannot be followed: “${str(p, 'location')}”.`,
          action:
            'Fix the Location header of that redirect so it holds a complete http or https address.',
        },
        'bot-challenge': {
          summary:
            'A bot-protection service answered with a challenge page instead of the website. Real visitors may see the site normally; automated tools, including some search and AI crawlers, see the challenge.',
          action:
            'If you want crawlers to reach the site, check the bot-protection rules of your CDN or firewall.',
        },
        'auth-required': {
          summary: (p) =>
            `The website asks for a login (HTTP ${str(p, 'status')}) before showing anything.`,
          action:
            'If the site should be public, remove the password protection. If it is a staging site, this is expected.',
        },
        forbidden: {
          summary:
            'The server refused our request (HTTP 403). Some servers and firewalls block automated tools while letting browsers through, so visitors may not be affected.',
          action:
            'Open the site in a browser. If it works there, the server is filtering automated requests; make sure search engine crawlers are not blocked too.',
        },
        'rate-limited': {
          summary: 'The server asked us to slow down (HTTP 429), so we could not see the page.',
          action: 'Run the check again later.',
        },
        'not-found': {
          summary: (p) =>
            `The address ends on a “not found” page (HTTP ${str(p, 'status')}) at ${str(p, 'finalUrl')}.`,
          action: 'Make sure the homepage exists and that redirects lead to an existing page.',
        },
        'client-error': {
          summary: (p) => `The server rejected the request with HTTP ${str(p, 'status')}.`,
          action: 'Check the server configuration for this address.',
        },
        'server-error': {
          summary: (p) =>
            `The server reports an internal error (HTTP ${str(p, 'status')}). Visitors see an error page.`,
          action: 'Check the web server and application logs for the cause.',
        },
        'unexpected-status': {
          summary: (p) => `The server answered with an unusual status, HTTP ${str(p, 'status')}.`,
        },
      },
    },
    'http.redirects': {
      title: 'Redirects',
      outcomes: {
        none: { summary: 'The address opens directly, without redirects.' },
        'short-chain': {
          summary: (p) =>
            `Visitors reach ${str(p, 'finalUrl')} after ${num(p, 'redirects') === 1 ? 'one redirect' : `${num(p, 'redirects')} redirects`}.`,
        },
        'long-chain': {
          summary: (p) =>
            `Visitors pass through ${num(p, 'redirects')} redirects before reaching a page. Each one costs a round trip to the server.`,
          action: 'Redirect straight to the final address in one step.',
        },
        downgrade: {
          summary:
            'The redirect chain goes from HTTPS back to plain HTTP at some point, so part of the journey is unencrypted.',
          action: 'Make every redirect point to an https:// address.',
        },
        'no-complete-chain': {
          summary:
            'The redirects did not end at a page, so their quality cannot be judged. See “Website responds”.',
        },
      },
    },
    'http.https-redirect': {
      title: 'HTTP visitors are sent to HTTPS',
      outcomes: {
        redirects: {
          summary: (p) => `Plain HTTP requests are redirected to ${str(p, 'finalUrl')}.`,
        },
        temporary: {
          summary: (p) =>
            `HTTP requests reach HTTPS, but through a temporary redirect (HTTP ${str(p, 'firstStatus')}).`,
          action:
            'Use a permanent redirect (301 or 308) so browsers and search engines remember the HTTPS address.',
        },
        indirect: {
          summary: (p) =>
            `HTTP requests reach HTTPS only after ${num(p, 'redirects')} redirects; the first one stays on HTTP.`,
          action: 'Redirect HTTP straight to the final HTTPS address.',
        },
        'no-redirect': {
          summary: (p) =>
            `The website is served over plain HTTP at ${str(p, 'finalUrl')} without moving visitors to HTTPS. Anything they send or receive there is unencrypted.`,
          action: 'Add a permanent redirect from every HTTP address to its HTTPS equivalent.',
        },
        'port-closed': {
          summary:
            'Nothing answers on plain HTTP (port 80). Modern browsers try HTTPS first, but old links, some apps and command-line tools that use http:// will fail.',
          action: 'Open port 80 and have it redirect to HTTPS.',
        },
        'broken-redirect': {
          summary: 'The redirects from plain HTTP loop or break before reaching a page.',
          action:
            'Check the HTTP-to-HTTPS rule on your server or CDN; it may conflict with another redirect.',
        },
        'not-measured': {
          summary:
            'The plain HTTP address could not be checked. If the website itself is unreachable, that is reported separately.',
        },
      },
    },
    'http.host-variants': {
      title: 'With and without www',
      outcomes: {
        consistent: {
          summary: (p) =>
            `${str(p, 'other')} leads to the same website, so visitors arrive at one address either way.`,
        },
        'variant-missing': {
          summary: (p) =>
            `${str(p, 'other')} has no address in DNS. Visitors who type it get an error.`,
          action: (p) =>
            `Add a record for ${str(p, 'other')} and redirect it to your main address.`,
        },
        'variant-tls-error': {
          summary: (p) =>
            `${str(p, 'other')} has a certificate problem, so visitors who type it see a security warning.`,
          action: (p) =>
            `Make sure the certificate also covers ${str(p, 'other')}, then redirect it to your main address.`,
        },
        'variant-unreachable': {
          summary: (p) => `${str(p, 'other')} has a DNS record but does not respond.`,
          action: (p) =>
            `Configure the web server to answer for ${str(p, 'other')} and redirect it to your main address.`,
        },
        'variant-error': {
          summary: (p) => `${str(p, 'other')} answers with an error (HTTP ${str(p, 'status')}).`,
          action: (p) => `Redirect ${str(p, 'other')} to your main address.`,
        },
        duplicate: {
          summary: (p) =>
            `${str(p, 'other')} shows the website at ${str(p, 'otherFinalUrl')} without redirecting to ${str(p, 'finalUrl')}. The same pages exist at two addresses.`,
          action: 'Pick one address and permanently redirect the other to it.',
        },
        'not-www-pair': {
          summary: (p) =>
            `${str(p, 'hostname')} is neither the bare domain nor its www name, so there is no counterpart to compare.`,
        },
        'not-measured': {
          summary: (p) => `${str(p, 'other')} could not be checked this time.`,
        },
      },
    },
  },
  labels: {
    location: 'Redirects to',
  },
} satisfies MessageBundle;

export const sr: TranslationOf<typeof en> = {
  checks: {
    'http.reachability': {
      title: 'Sajt odgovara',
      limitations: [ONE_VANTAGE_SR],
      outcomes: {
        ok: {
          summary: (p) =>
            `Sajt odgovara sa HTTP ${str(p, 'status')} na adresi ${str(p, 'finalUrl')}.`,
        },
        'dns-nxdomain': {
          summary: (p) =>
            `Ime iz adrese ${str(p, 'failedUrl')} ne postoji u DNS-u, pa ga pregledači ne mogu pronaći.`,
          action:
            'Proverite da li je domen registrovan i da nije istekao, i da zapis za ovo ime postoji kod vašeg DNS provajdera.',
        },
        'no-address': {
          summary: (p) =>
            `Ime iz adrese ${str(p, 'failedUrl')} postoji, ali nema IPv4 ni IPv6 adresu, pa pregledači nemaju gde da se povežu.`,
          action:
            'Dodajte A zapis (i AAAA zapis ako server ima IPv6) koji pokazuje na vaš veb server.',
        },
        'dns-servfail': {
          summary:
            'DNS serveri vraćaju grešku za ovo ime (SERVFAIL). Mnogi posetioci neće moći da otvore sajt.',
          action:
            'Proverite nameservere domena i DNSSEC podešavanja. DNS provere u ovom izveštaju daju više detalja.',
        },
        'private-address': {
          summary: (p) =>
            `Ime iz adrese ${str(p, 'failedUrl')} pokazuje na privatnu ili rezervisanu adresu, koja nije dostupna sa interneta.`,
          action: 'Usmerite A/AAAA zapise na javnu adresu vašeg servera.',
        },
        'connection-refused': {
          summary: (p) =>
            `Server na adresi ${str(p, 'failedUrl')} odbija vezu. Tamo ništa ne prima veb saobraćaj.`,
          action:
            'Proverite da li veb server radi i sluša na portovima 80 i 443, i da ih firewall ne blokira.',
        },
        timeout: {
          summary: (p) => `Server na adresi ${str(p, 'failedUrl')} nije odgovorio na vreme.`,
          action: 'Proverite da li je server preopterećen ili firewall tiho odbacuje veze.',
        },
        'tls-error': {
          summary: (p) =>
            `Bezbedna veza sa ${str(p, 'failedUrl')} nije uspela${str(p, 'detail') ? ` (${str(p, 'detail')})` : ''}. Pregledači će umesto sajta prikazati bezbednosno upozorenje.`,
          action:
            'Instalirajte ispravan sertifikat za ovo ime. Provere sertifikata u ovom izveštaju objašnjavaju šta nije u redu sa trenutnim.',
        },
        'connection-failed': {
          summary: (p) =>
            `Veza sa ${str(p, 'failedUrl')} je prekinuta pre nego što je stigao odgovor.`,
          action: 'Proverite logove veb servera i proxy ili firewall ispred njega.',
        },
        'not-measured': {
          summary:
            'Site Doctor nije mogao da završi merenje na svojoj strani, pa ovo ništa ne govori o vašem sajtu.',
          action: 'Pokrenite proveru ponovo za nekoliko minuta.',
        },
        'redirect-loop': {
          summary:
            'Preusmerenja idu u krug i nikad ne stižu do stranice. Pregledači odustaju sa greškom „previše preusmerenja”.',
          action:
            'Pogledajte lanac preusmerenja ispod i nađite pravilo koje vraća posetioce na raniju adresu. Čest uzrok su sukobljena HTTPS ili www pravila između servera i CDN-a.',
        },
        'too-many-redirects': {
          summary: (p) =>
            `Ni posle ${num(p, 'redirects')} preusmerenja nije bilo stranice. Pregledači odustaju i ranije.`,
          action:
            'Skratite lanac tako da posetioci stignu do stranice posle jednog ili dva preusmerenja.',
        },
        'invalid-redirect': {
          summary: (p) =>
            `Preusmerenje pokazuje na adresu koja se ne može pratiti: „${str(p, 'location')}”.`,
          action:
            'Ispravite Location zaglavlje tog preusmerenja tako da sadrži potpunu http ili https adresu.',
        },
        'bot-challenge': {
          summary:
            'Umesto sajta je odgovorio servis za zaštitu od botova, sa stranicom za proveru. Pravi posetioci verovatno vide sajt normalno; automatski alati, uključujući neke crawlere pretraživača i AI servisa, vide proveru.',
          action:
            'Ako želite da crawleri dođu do sajta, proverite pravila zaštite od botova na CDN-u ili firewall-u.',
        },
        'auth-required': {
          summary: (p) =>
            `Sajt traži prijavu (HTTP ${str(p, 'status')}) pre nego što bilo šta prikaže.`,
          action:
            'Ako sajt treba da bude javan, uklonite zaštitu lozinkom. Ako je ovo test verzija sajta, to je očekivano.',
        },
        forbidden: {
          summary:
            'Server je odbio naš zahtev (HTTP 403). Neki serveri i firewall-ovi blokiraju automatske alate, a pregledače propuštaju, pa posetioci možda nisu pogođeni.',
          action:
            'Otvorite sajt u pregledaču. Ako tamo radi, server filtrira automatske zahteve; proverite da nisu blokirani i crawleri pretraživača.',
        },
        'rate-limited': {
          summary: 'Server je tražio da usporimo (HTTP 429), pa nismo videli stranicu.',
          action: 'Pokrenite proveru ponovo kasnije.',
        },
        'not-found': {
          summary: (p) =>
            `Adresa se završava stranicom „nije pronađeno” (HTTP ${str(p, 'status')}) na ${str(p, 'finalUrl')}.`,
          action:
            'Proverite da početna stranica postoji i da preusmerenja vode na postojeću stranicu.',
        },
        'client-error': {
          summary: (p) => `Server je odbio zahtev sa HTTP ${str(p, 'status')}.`,
          action: 'Proverite podešavanja servera za ovu adresu.',
        },
        'server-error': {
          summary: (p) =>
            `Server prijavljuje internu grešku (HTTP ${str(p, 'status')}). Posetioci vide stranicu sa greškom.`,
          action: 'Uzrok potražite u logovima veb servera i aplikacije.',
        },
        'unexpected-status': {
          summary: (p) => `Server je odgovorio neuobičajenim statusom, HTTP ${str(p, 'status')}.`,
        },
      },
    },
    'http.redirects': {
      title: 'Preusmerenja',
      outcomes: {
        none: { summary: 'Adresa se otvara direktno, bez preusmerenja.' },
        'short-chain': {
          summary: (p) => {
            const n = num(p, 'redirects');
            return `Posetioci stižu na ${str(p, 'finalUrl')} posle ${n === 1 ? 'jednog preusmerenja' : `${n} preusmerenja`}.`;
          },
        },
        'long-chain': {
          summary: (p) =>
            `Posetioci prolaze kroz ${num(p, 'redirects')} preusmerenja pre nego što stignu do stranice. Svako traži još jedan odlazak do servera.`,
          action: 'Preusmerite direktno na konačnu adresu, u jednom koraku.',
        },
        downgrade: {
          summary:
            'Lanac preusmerenja se u nekom trenutku vraća sa HTTPS na običan HTTP, pa deo puta nije šifrovan.',
          action: 'Neka svako preusmerenje pokazuje na https:// adresu.',
        },
        'no-complete-chain': {
          summary:
            'Preusmerenja se nisu završila na stranici, pa ne mogu da se ocene. Pogledajte „Sajt odgovara”.',
        },
      },
    },
    'http.https-redirect': {
      title: 'HTTP posetioci se šalju na HTTPS',
      outcomes: {
        redirects: {
          summary: (p) => `Obični HTTP zahtevi se preusmeravaju na ${str(p, 'finalUrl')}.`,
        },
        temporary: {
          summary: (p) =>
            `HTTP zahtevi stižu na HTTPS, ali preko privremenog preusmerenja (HTTP ${str(p, 'firstStatus')}).`,
          action:
            'Koristite trajno preusmerenje (301 ili 308) da bi pregledači i pretraživači zapamtili HTTPS adresu.',
        },
        indirect: {
          summary: (p) =>
            `HTTP zahtevi stižu na HTTPS tek posle ${num(p, 'redirects')} preusmerenja; prvo ostaje na HTTP-u.`,
          action: 'Preusmerite HTTP direktno na konačnu HTTPS adresu.',
        },
        'no-redirect': {
          summary: (p) =>
            `Sajt se prikazuje preko običnog HTTP-a na ${str(p, 'finalUrl')}, bez prebacivanja na HTTPS. Sve što posetioci tamo šalju i primaju nije šifrovano.`,
          action: 'Dodajte trajno preusmerenje sa svake HTTP adrese na njen HTTPS ekvivalent.',
        },
        'port-closed': {
          summary:
            'Na običnom HTTP-u (port 80) ništa ne odgovara. Moderni pregledači prvo probaju HTTPS, ali stari linkovi, neke aplikacije i alati koji koriste http:// neće raditi.',
          action: 'Otvorite port 80 i podesite ga da preusmerava na HTTPS.',
        },
        'broken-redirect': {
          summary:
            'Preusmerenja sa običnog HTTP-a idu u krug ili se prekidaju pre nego što stignu do stranice.',
          action:
            'Proverite HTTP→HTTPS pravilo na serveru ili CDN-u; možda se sudara sa drugim preusmerenjem.',
        },
        'not-measured': {
          summary:
            'Obična HTTP adresa nije mogla da se proveri. Ako je sam sajt nedostupan, to je prijavljeno posebno.',
        },
      },
    },
    'http.host-variants': {
      title: 'Sa i bez www',
      outcomes: {
        consistent: {
          summary: (p) =>
            `${str(p, 'other')} vodi na isti sajt, pa posetioci stižu na jednu adresu kako god da je ukucaju.`,
        },
        'variant-missing': {
          summary: (p) =>
            `${str(p, 'other')} nema adresu u DNS-u. Posetioci koji ga ukucaju dobijaju grešku.`,
          action: (p) => `Dodajte zapis za ${str(p, 'other')} i preusmerite ga na glavnu adresu.`,
        },
        'variant-tls-error': {
          summary: (p) =>
            `${str(p, 'other')} ima problem sa sertifikatom, pa posetioci koji ga ukucaju vide bezbednosno upozorenje.`,
          action: (p) =>
            `Proverite da sertifikat pokriva i ${str(p, 'other')}, pa ga preusmerite na glavnu adresu.`,
        },
        'variant-unreachable': {
          summary: (p) => `${str(p, 'other')} ima DNS zapis, ali ne odgovara.`,
          action: (p) =>
            `Podesite veb server da odgovara za ${str(p, 'other')} i da ga preusmerava na glavnu adresu.`,
        },
        'variant-error': {
          summary: (p) => `${str(p, 'other')} odgovara greškom (HTTP ${str(p, 'status')}).`,
          action: (p) => `Preusmerite ${str(p, 'other')} na glavnu adresu.`,
        },
        duplicate: {
          summary: (p) =>
            `${str(p, 'other')} prikazuje sajt na ${str(p, 'otherFinalUrl')}, bez preusmerenja na ${str(p, 'finalUrl')}. Iste stranice postoje na dve adrese.`,
          action: 'Izaberite jednu adresu i trajno preusmerite drugu na nju.',
        },
        'not-www-pair': {
          summary: (p) =>
            `${str(p, 'hostname')} nije ni sam domen ni njegovo www ime, pa nema para za poređenje.`,
        },
        'not-measured': {
          summary: (p) => `${str(p, 'other')} ovaj put nije mogao da se proveri.`,
        },
      },
    },
  },
  labels: {
    location: 'Preusmerava na',
  },
};
