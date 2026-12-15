import { useState } from 'preact/hooks';
import {
  commonLabels,
  countResults,
  formatReportHtml,
  formatReportMarkdown,
  isProblem,
  prioritize,
  type Category,
  type CheckResult,
  type Report,
} from '@site-doctor/core';
import { download, slug } from '../api.js';
import { formatDateTime, useI18n } from '../i18n.js';
import { ResultCard, StatusBadge } from './result.js';

const NOT_JUDGED = new Set(['unsupported', 'inconclusive', 'unavailable']);

export function ReportView({
  report,
  storedAs,
  retentionDays,
}: {
  report: Report;
  storedAs?: string | null;
  retentionDays?: number;
}) {
  const { t, locale } = useI18n();
  const [copied, setCopied] = useState(false);
  const counts = countResults(report.results);
  const ordered = prioritize(report.results);
  const problems = ordered.filter(isProblem);
  const notJudged = ordered.filter((r) => NOT_JUDGED.has(r.status));
  const notApplicable = report.results.filter((r) => r.status === 'not_applicable');
  const shown = report.results.filter(
    (r) => r.status !== 'not_applicable' && !NOT_JUDGED.has(r.status),
  );
  const byCategory = new Map<Category, CheckResult[]>();
  for (const r of shown) byCategory.set(r.category, [...(byCategory.get(r.category) ?? []), r]);
  const name = slug(report.target.hostname);
  const shareUrl = storedAs ? `${location.origin}${location.pathname}#/report/${storedAs}` : null;

  const copy = async () => {
    if (shareUrl === null) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 4000);
  };

  return (
    <section class="report" aria-labelledby="report-title">
      <header class="report-header">
        <h2 id="report-title">{t.report.title(report.target.url ?? report.target.hostname)}</h2>
        <p class="muted">
          {t.report.measured(formatDateTime(report.finishedAt, locale), report.environment.vantage)}
        </p>
        <p class="counts">
          <span class="count count-fail">
            <StatusBadge status="fail" /> {counts.byStatus.fail}
          </span>
          <span class="count count-warn">
            <StatusBadge status="warn" /> {counts.byStatus.warn}
          </span>
          <span class="count count-pass">
            <StatusBadge status="pass" /> {counts.byStatus.pass}
          </span>
          <span class="visually-hidden">
            {t.report.counts(counts.byStatus.fail, counts.byStatus.warn, counts.byStatus.pass)}
          </span>
        </p>
        <p class="muted small">{t.report.noScore}</p>
        {report.partial && (
          <p class="notice notice-warn">{t.scan.partial(report.skippedChecks.length)}</p>
        )}
        {report.locale !== locale && <p class="muted small">{t.report.languageNote}</p>}
        <div class="actions" role="group" aria-label={t.report.export}>
          <span class="actions-label">{t.report.export}:</span>
          <button
            type="button"
            class="button-secondary"
            onClick={() => download(`site-doctor-${name}.json`, JSON.stringify(report, null, 2))}
          >
            {t.report.exportJson}
          </button>
          <button
            type="button"
            class="button-secondary"
            onClick={() =>
              download(`site-doctor-${name}.md`, formatReportMarkdown(report), 'text/markdown')
            }
          >
            {t.report.exportMarkdown}
          </button>
          <button
            type="button"
            class="button-secondary"
            onClick={() =>
              download(`site-doctor-${name}.html`, formatReportHtml(report), 'text/html')
            }
          >
            {t.report.exportHtml}
          </button>
        </div>
        {shareUrl !== null && (
          <div class="actions">
            <button type="button" class="button-secondary" onClick={() => void copy()}>
              {copied ? t.report.copied : t.report.copyLink}
            </button>
          </div>
        )}
        {shareUrl !== null && retentionDays !== undefined && (
          <p class="muted small">{t.report.linkNote(retentionDays)}</p>
        )}
        <p class="visually-hidden" aria-live="polite">
          {copied ? t.report.copied : ''}
        </p>
      </header>

      <section aria-labelledby="fix-first">
        <h3 id="fix-first">{problems.length > 0 ? t.report.fixFirst : t.report.allGood}</h3>
        {problems.length > 0 && (
          <ol class="fix-list">
            {problems.map((r) => (
              <li key={r.id}>
                <a href={`#r-${r.id}`} onClick={(e) => jumpTo(e, `r-${r.id}`)}>
                  {r.title}
                </a>
                <span class="muted"> · {commonLabels[locale].severities[r.severity]}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby="all-results">
        <h3 id="all-results">{t.report.byCategory}</h3>
        {[...byCategory].map(([category, results]) => (
          <section key={category} class="category" aria-labelledby={`cat-${category}`}>
            <h4 id={`cat-${category}`} class="category-title">
              {commonLabels[locale].categories[category]}
            </h4>
            {prioritize(results).map((r) => (
              <ResultCard key={r.id} result={r} headingLevel={4} />
            ))}
          </section>
        ))}
      </section>

      {notJudged.length > 0 && (
        <section aria-labelledby="not-judged">
          <h3 id="not-judged">{t.report.notJudged}</h3>
          <p class="muted">{t.report.notJudgedNote}</p>
          {notJudged.map((r) => (
            <ResultCard key={r.id} result={r} headingLevel={4} />
          ))}
        </section>
      )}

      {notApplicable.length > 0 && (
        <details class="not-applicable">
          <summary>{t.report.notApplicable(notApplicable.length)}</summary>
          <p class="muted small">{t.report.notApplicableNote}</p>
          <ul>
            {notApplicable.map((r) => (
              <li key={r.id}>
                <strong>{r.title}</strong>: {r.summary}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** Hash links are routes here, so in-page jumps scroll and move focus by hand. */
function jumpTo(event: Event, id: string): void {
  event.preventDefault();
  const target = document.getElementById(id)?.closest('article');
  if (target instanceof HTMLElement) {
    target.setAttribute('tabindex', '-1');
    target.focus();
    target.scrollIntoView({ block: 'start' });
  }
}
