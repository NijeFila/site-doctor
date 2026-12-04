import {
  commonLabels,
  type CheckResult,
  type Severity,
  type Evidence,
  type EvidenceValue,
  type Status,
} from '@site-doctor/core';
import { useI18n } from '../i18n.js';

/** Shape and word carry the status; colour only reinforces it. */
const MARK: Record<Status, string> = {
  fail: '✕',
  warn: '!',
  pass: '✓',
  unavailable: '–',
  inconclusive: '?',
  unsupported: '–',
  not_applicable: '–',
};

export function StatusBadge({ status }: { status: Status }) {
  const { locale } = useI18n();
  return (
    <span class={`badge badge-${status}`}>
      <span class="badge-mark" aria-hidden="true">
        {MARK[status]}
      </span>
      {commonLabels[locale].statuses[status]}
    </span>
  );
}

/** For findings that have a severity but no pass/fail status (email tools). */
export function SeverityBadge({ severity }: { severity: Severity }) {
  const { locale } = useI18n();
  const status: Status = severity === 'info' ? 'unsupported' : severity === 'low' ? 'warn' : 'fail';
  return (
    <span class={`badge badge-${status}`}>
      <span class="badge-mark" aria-hidden="true">
        {severity === 'info' ? 'i' : MARK[status]}
      </span>
      {commonLabels[locale].severities[severity]}
    </span>
  );
}

const show = (value: EvidenceValue) => (value === null ? '—' : String(value));

function EvidenceItem({ item }: { item: Evidence }) {
  switch (item.type) {
    case 'fact':
      return (
        <>
          <dt>{item.label}</dt>
          <dd>{show(item.value)}</dd>
        </>
      );
    case 'list':
      if (item.items.length === 0) return null;
      return (
        <>
          <dt>{item.label}</dt>
          <dd>
            <ul class="plain-list">
              {item.items.map((entry, i) => (
                <li key={i}>{entry}</li>
              ))}
            </ul>
          </dd>
        </>
      );
    case 'raw':
      return (
        <>
          <dt>{item.label}</dt>
          <dd>
            <pre class="raw">{item.content}</pre>
          </dd>
        </>
      );
    case 'table':
      if (item.rows.length === 0) return null;
      return (
        <>
          <dt>{item.label}</dt>
          <dd class="table-scroll">
            <table>
              <thead>
                <tr>
                  {item.columns.map((c) => (
                    <th key={c.key} scope="col">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {item.rows.map((row, i) => (
                  <tr key={i}>
                    {item.columns.map((c) => (
                      <td key={c.key}>{show(row[c.key] ?? null)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </dd>
        </>
      );
  }
}

export function ResultCard({
  result,
  headingLevel = 3,
}: {
  result: CheckResult;
  headingLevel?: 3 | 4;
}) {
  const { t, locale } = useI18n();
  const Heading = headingLevel === 3 ? 'h3' : 'h4';
  const problem = result.status === 'fail' || result.status === 'warn';
  return (
    <article class={`result result-${result.status}`} aria-labelledby={`r-${result.id}`}>
      <div class="result-head">
        <StatusBadge status={result.status} />
        <Heading id={`r-${result.id}`} class="result-title">
          {result.title}
        </Heading>
        {problem && result.severity !== 'info' && (
          <span class="severity">{commonLabels[locale].severities[result.severity]}</span>
        )}
      </div>
      <p class="result-summary">{result.summary}</p>
      {result.action !== undefined && (
        <p class="result-action">
          <strong>{t.report.action}:</strong> {result.action}
        </p>
      )}
      {(result.evidence.length > 0 || result.limitations.length > 0) && (
        <details class="result-details">
          <summary>{t.report.evidence}</summary>
          {result.evidence.length > 0 && (
            <dl class="evidence">
              {result.evidence.map((item) => (
                <EvidenceItem key={item.key} item={item} />
              ))}
            </dl>
          )}
          {result.limitations.length > 0 && (
            <div class="limitations">
              <p class="limitations-title">{t.report.limitations}</p>
              <ul>
                {result.limitations.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </div>
          )}
        </details>
      )}
    </article>
  );
}
