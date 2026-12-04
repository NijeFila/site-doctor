import { useState } from 'preact/hooks';
import type { DmarcAnalysis, MailFinding } from '@site-doctor/core/mail';
import type { Locale } from '@site-doctor/core';
import { formatDateTime, formatPercent, useI18n } from '../i18n.js';
import { Findings } from './headers.js';

const MAX_FILES = 100;

export function DmarcView() {
  const { t, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<{
    analysis: DmarcAnalysis;
    describe: (f: MailFinding, l: Locale) => { summary: string; action?: string };
  } | null>(null);

  const read = async (list: FileList | null) => {
    if (list === null || list.length === 0) return;
    setBusy(true);
    try {
      const mail = await import('@site-doctor/core/mail');
      const files = [...list].slice(0, MAX_FILES + 1);
      const inputs = await Promise.all(
        files.map(async (file) => ({
          name: file.name,
          data: new Uint8Array(await file.arrayBuffer()),
        })),
      );
      setResult({ analysis: mail.analyzeDmarcReports(inputs), describe: mail.describeFinding });
    } finally {
      setBusy(false);
    }
  };

  const a = result?.analysis;
  const passShare =
    a !== undefined && a.totals.messages > 0 ? a.totals.passed / a.totals.messages : null;
  return (
    <>
      <h1 tabIndex={-1}>{t.dmarc.title}</h1>
      <p class="lead">{t.dmarc.intro}</p>
      <div
        class={`dropzone${dragging ? ' dropzone-active' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void read(e.dataTransfer?.files ?? null);
        }}
      >
        <label for="dmarc-files">{t.dmarc.field}</label>
        <input
          id="dmarc-files"
          type="file"
          multiple
          accept=".xml,.gz,.zip,application/xml,application/gzip,application/zip"
          onChange={(e) => void read(e.currentTarget.files)}
        />
        <p class="muted small">{t.dmarc.drop}</p>
      </div>
      {busy && <p aria-busy="true">{t.dmarc.reading}</p>}

      {a !== undefined && result !== null && (
        <section class="panel" aria-labelledby="dmarc-result">
          <h2 id="dmarc-result">{t.dmarc.findings}</h2>
          <dl class="facts">
            {a.period !== null && (
              <div>
                <dt>{t.dmarc.period}</dt>
                <dd>
                  {formatDateTime(a.period.begin, locale)} – {formatDateTime(a.period.end, locale)}
                </dd>
              </div>
            )}
            <div>
              <dt>{t.dmarc.messages}</dt>
              <dd>{a.totals.messages}</dd>
            </div>
            <div>
              <dt>{t.dmarc.passed}</dt>
              <dd>{a.totals.passed}</dd>
            </div>
            <div>
              <dt>{t.dmarc.failed}</dt>
              <dd>{a.totals.failed}</dd>
            </div>
          </dl>
          {passShare !== null && (
            <figure class="share">
              <figcaption>
                {t.dmarc.share}: {formatPercent(passShare, locale, '')}
              </figcaption>
              <svg
                class="share-bar"
                viewBox="0 0 100 6"
                preserveAspectRatio="none"
                role="img"
                aria-label={`${t.dmarc.passed} ${a.totals.passed}, ${t.dmarc.failed} ${a.totals.failed}`}
              >
                <rect class="share-pass" x="0" y="0" width={passShare * 100} height="6" />
                <rect
                  class="share-fail"
                  x={passShare * 100}
                  y="0"
                  width={100 - passShare * 100}
                  height="6"
                />
              </svg>
            </figure>
          )}
          <Findings
            findings={a.findings}
            locale={locale}
            t={t.headers}
            describe={result.describe}
          />

          {a.sources.length > 0 && (
            <>
              <h3>{t.dmarc.sources}</h3>
              <div class="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t.dmarc.ip}</th>
                      <th scope="col" class="num">
                        {t.dmarc.messages}
                      </th>
                      <th scope="col" class="num">
                        {t.dmarc.passed}
                      </th>
                      <th scope="col" class="num">
                        {t.dmarc.failed}
                      </th>
                      <th scope="col">{t.dmarc.dkim}</th>
                      <th scope="col">{t.dmarc.spf}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {a.sources.slice(0, 200).map((s) => (
                      <tr key={s.ip}>
                        <td class="mono">{s.ip}</td>
                        <td class="num">{s.messages}</td>
                        <td class="num">{s.passed}</td>
                        <td class="num">{s.failed}</td>
                        <td class="mono small">{s.dkimDomains.join(', ') || '—'}</td>
                        <td class="mono small">{s.spfDomains.join(', ') || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <h3>{t.dmarc.files}</h3>
          <ul class="plain-list">
            {a.files.map((f, i) => (
              <li key={i}>
                <span class="mono">{f.name}</span>:{' '}
                {f.error === null
                  ? t.dmarc.reports(f.reports)
                  : (t.dmarc.fileErrors[f.error] ?? f.error)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
