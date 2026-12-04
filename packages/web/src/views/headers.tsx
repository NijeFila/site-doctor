import { useState } from 'preact/hooks';
import type { HeaderAnalysis, MailFinding } from '@site-doctor/core/mail';
import type { Locale } from '@site-doctor/core';
import { SeverityBadge } from '../components/result.js';
import { formatDuration, useI18n, type Strings } from '../i18n.js';

export type DescribeFinding = (
  finding: MailFinding,
  locale: Locale,
) => { summary: string; action?: string };

/** The mail tools pull in an XML parser and decompression; load them only when used. */
const loadMail = () => import('@site-doctor/core/mail');

export function Findings({
  findings,
  locale,
  t,
  describe,
}: {
  findings: MailFinding[];
  locale: Locale;
  t: { claimed: string; derived: string };
  describe: (f: MailFinding, l: Locale) => { summary: string; action?: string };
}) {
  return (
    <ul class="findings">
      {findings.map((finding, i) => {
        const text = describe(finding, locale);
        const level =
          finding.severity === 'info' ? 'info' : finding.severity === 'low' ? 'warn' : 'fail';
        return (
          <li key={i} class={`finding finding-${level}`}>
            <SeverityBadge severity={finding.severity} />
            <p>{text.summary}</p>
            {text.action !== undefined && <p class="result-action">{text.action}</p>}
            <p class="muted small">{finding.basis === 'claimed' ? t.claimed : t.derived}</p>
          </li>
        );
      })}
    </ul>
  );
}

function Summary({ a, t }: { a: HeaderAnalysis; t: Strings['headers'] }) {
  const rows: [string, string | null][] = [
    [
      t.from,
      a.from === null
        ? null
        : a.from.displayName
          ? `${a.from.displayName} <${a.from.address}>`
          : a.from.address,
    ],
    [t.replyTo, a.replyTo?.address ?? null],
    [t.returnPath, a.returnPath],
    [t.subject, a.subject],
  ];
  return (
    <dl class="facts">
      {rows
        .filter(([, value]) => value !== null)
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      <div>
        <dt>{t.alignment}</dt>
        <dd>
          DKIM: {t.aligned[a.alignment.dkim]} · SPF: {t.aligned[a.alignment.spf]}
        </dd>
      </div>
    </dl>
  );
}

export function HeadersView() {
  const { t, locale } = useI18n();
  const [text, setText] = useState('');
  const [result, setResult] = useState<{
    analysis: HeaderAnalysis;
    describe: DescribeFinding;
  } | null>(null);

  const analyse = async (event: Event) => {
    event.preventDefault();
    const mail = await loadMail();
    setResult({ analysis: mail.analyzeHeaders(text), describe: mail.describeFinding });
  };

  const a = result?.analysis;
  return (
    <>
      <h1 tabIndex={-1}>{t.headers.title}</h1>
      <p class="lead">{t.headers.intro}</p>
      <form onSubmit={(e) => void analyse(e)}>
        <div class="field">
          <label for="headers">{t.headers.field}</label>
          <p class="hint" id="headers-hint">
            {t.headers.howTo}
          </p>
          <textarea
            id="headers"
            class="mono"
            rows={12}
            value={text}
            onInput={(e) => setText(e.currentTarget.value)}
            aria-describedby="headers-hint"
            spellcheck={false}
          />
        </div>
        <div class="actions">
          <button type="submit">{t.headers.submit}</button>
          <button
            type="button"
            class="button-secondary"
            onClick={() => {
              setText('');
              setResult(null);
            }}
          >
            {t.headers.clear}
          </button>
        </div>
      </form>

      {a !== undefined && result !== null && (
        <section aria-labelledby="headers-result" class="panel">
          <h2 id="headers-result">{t.headers.findings}</h2>
          {a.fieldCount === 0 ? (
            <p class="notice notice-warn">{t.headers.noHeaders}</p>
          ) : (
            <>
              <Summary a={a} t={t.headers} />
              <Findings
                findings={a.findings}
                locale={locale}
                t={t.headers}
                describe={result.describe}
              />
              {a.authResults.length > 0 && (
                <>
                  <h3>{t.headers.authResults}</h3>
                  <div class="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">{t.headers.addedBy}</th>
                          <th scope="col">SPF</th>
                          <th scope="col">DKIM</th>
                          <th scope="col">DMARC</th>
                        </tr>
                      </thead>
                      <tbody>
                        {a.authResults.map((h, i) => {
                          const r = (m: string) =>
                            h.results.find((x) => x.method === m)?.result ?? '—';
                          return (
                            <tr key={i}>
                              <td>
                                {h.authservId}
                                <span class="muted small">
                                  {' '}
                                  (
                                  {h.likelyAddedByRecipient
                                    ? t.headers.recipient
                                    : t.headers.intermediate}
                                  )
                                </span>
                              </td>
                              <td>{r('spf')}</td>
                              <td>{r('dkim')}</td>
                              <td>{r('dmarc')}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              {a.received.length > 0 && (
                <>
                  <h3>{t.headers.path}</h3>
                  <div class="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">#</th>
                          <th scope="col">{t.headers.hop}</th>
                          <th scope="col">{t.headers.receivedFrom}</th>
                          <th scope="col">{t.headers.delay}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...a.received].reverse().map((hop, i) => (
                          <tr key={i}>
                            <td>{i + 1}</td>
                            <td class="mono">{hop.by ?? '—'}</td>
                            <td class="mono">{hop.from ?? '—'}</td>
                            <td>
                              {hop.delaySeconds === null ? '—' : formatDuration(hop.delaySeconds)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}
