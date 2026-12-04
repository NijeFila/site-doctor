import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Locale } from '@site-doctor/core';
import { request, type ServerInfo } from './api.js';
import { initialLocale, LocaleContext, strings } from './i18n.js';
import { href, useRoute } from './router.js';
import { CheckView } from './views/check.js';
import { DmarcView } from './views/dmarc.js';
import { HeadersView } from './views/headers.js';
import { MigrationView } from './views/migration.js';
import { MonitoringView } from './views/monitoring.js';
import { StoredReportView } from './views/stored-report.js';

const NAV = ['site', 'email', 'headers', 'dmarc', 'migration', 'monitoring'] as const;

export function App() {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const route = useRoute();
  const main = useRef<HTMLElement>(null);
  const t = strings[locale];

  const context = useMemo(
    () => ({
      locale,
      t,
      setLocale: (next: Locale) => {
        localStorage.setItem('site-doctor:lang', next);
        setLocaleState(next);
      },
    }),
    [locale, t],
  );

  useEffect(() => {
    document.documentElement.lang = locale === 'sr' ? 'sr-Latn' : 'en';
  }, [locale]);

  useEffect(() => {
    request<ServerInfo>('/api/config')
      .then(setInfo)
      .catch(() => setInfo(null));
  }, []);

  // Moving to another view puts focus on its heading, so screen readers announce it.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    main.current?.querySelector<HTMLElement>('h1')?.focus();
    window.scrollTo(0, 0);
  }, [route.name, route.param]);

  const view = (() => {
    switch (route.name) {
      case 'email':
        return <CheckView key="email" profile="email" info={info} />;
      case 'headers':
        return <HeadersView />;
      case 'dmarc':
        return <DmarcView />;
      case 'migration':
        return <MigrationView />;
      case 'monitoring':
        return <MonitoringView info={info} param={route.param} />;
      case 'report':
        return route.param === null ? null : <StoredReportView id={route.param} />;
      default:
        return <CheckView key="site" profile="site" info={info} />;
    }
  })();

  return (
    <LocaleContext.Provider value={context}>
      <a
        class="skip-link"
        href="#main"
        onClick={(e) => (
          e.preventDefault(),
          main.current?.querySelector<HTMLElement>('h1')?.focus()
        )}
      >
        {t.skip}
      </a>
      <header class="site-header">
        <div class="wrap header-row">
          <a class="wordmark" href={href('site')}>
            Site Doctor
          </a>
          <div class="lang" role="group" aria-label={t.language}>
            {(['en', 'sr'] as const).map((l) => (
              <button
                key={l}
                type="button"
                class="lang-button"
                aria-pressed={locale === l}
                lang={l === 'sr' ? 'sr-Latn' : 'en'}
                onClick={() => context.setLocale(l)}
              >
                {strings[l].langName}
              </button>
            ))}
          </div>
        </div>
        <nav class="wrap" aria-label={t.nav.label}>
          <ul class="nav">
            {NAV.filter((name) => name !== 'monitoring' || info?.monitoring !== false).map(
              (name) => (
                <li key={name}>
                  <a
                    href={href(name)}
                    aria-current={
                      route.name === name || (name === 'site' && route.name === 'report')
                        ? 'page'
                        : undefined
                    }
                  >
                    {t.nav[name]}
                  </a>
                </li>
              ),
            )}
          </ul>
        </nav>
      </header>
      <main id="main" ref={main} class="wrap">
        {view}
      </main>
      <footer class="site-footer">
        <div class="wrap">
          <p class="muted small">{t.footer.privacy}</p>
          <p class="small">
            <a href="https://github.com/NijeFila/site-doctor">{t.footer.source}</a>
            {info !== null && <span class="muted"> · v{info.version}</span>}
          </p>
        </div>
      </footer>
    </LocaleContext.Provider>
  );
}
