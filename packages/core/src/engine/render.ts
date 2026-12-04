import { commonLabels } from '../i18n/common.js';
import { renderText, type MessageBundle } from '../i18n/catalog.js';
import type { CheckResult, Evidence, Locale, Report } from '../report/types.js';
import type { CheckDefinition, CheckOutcome, EvidenceInput } from './check.js';
import type { CheckRegistry } from './registry.js';
import { engineMessages } from './messages.js';

export interface RenderInput {
  check: Pick<CheckDefinition, 'id' | 'category'>;
  outcome: CheckOutcome;
  checkedAt: string;
  durationMs: number;
}

function label(bundle: MessageBundle, locale: Locale, key: string): string {
  return bundle.labels[key] ?? commonLabels[locale].evidence[key] ?? key;
}

function renderEvidence(item: EvidenceInput, bundle: MessageBundle, locale: Locale): Evidence {
  const text = label(bundle, locale, item.key);
  switch (item.type) {
    case 'fact':
      return { type: 'fact', key: item.key, label: text, value: item.value };
    case 'list':
      return { type: 'list', key: item.key, label: text, items: item.items };
    case 'raw':
      return {
        type: 'raw',
        key: item.key,
        label: text,
        format: item.format,
        content: item.content,
      };
    case 'table':
      return {
        type: 'table',
        key: item.key,
        label: text,
        columns: item.columns.map((column) => ({
          key: column,
          label: label(bundle, locale, column),
        })),
        rows: item.rows,
      };
  }
}

/** Turns a check's outcome into a localized result. Unknown outcome keys fall back to engine texts. */
export function renderResult(
  input: RenderInput,
  bundle: MessageBundle,
  locale: Locale,
): CheckResult {
  const { check, outcome } = input;
  const params = outcome.params ?? {};
  const checkMessages = bundle.checks[check.id];
  const engine = engineMessages[locale];
  const outcomeMessages =
    checkMessages?.outcomes[outcome.outcome] ?? engine.outcomes[outcome.outcome];

  const limitations = [
    ...(checkMessages?.limitations ?? []),
    ...(outcomeMessages?.limitations ?? []),
  ]
    .map((text) => renderText(text, params))
    .filter((text): text is string => text !== undefined && text !== '');

  const result: CheckResult = {
    id: check.id,
    category: check.category,
    status: outcome.status,
    severity: outcome.severity,
    outcome: outcome.outcome,
    params,
    title: checkMessages?.title ?? check.id,
    summary: renderText(outcomeMessages?.summary, params) ?? outcome.outcome,
    evidence: (outcome.evidence ?? []).map((item) => renderEvidence(item, bundle, locale)),
    sources: outcome.sources ?? [],
    limitations,
    checkedAt: input.checkedAt,
    durationMs: input.durationMs,
  };
  const action = renderText(outcomeMessages?.action, params);
  if (action !== undefined && action !== '') result.action = action;
  return result;
}

/**
 * Re-renders every text in a report in another language. Results from checks the registry
 * does not know (custom checks from another installation) keep their original text.
 */
export function localizeReport(report: Report, locale: Locale, registry: CheckRegistry): Report {
  if (report.locale === locale) return report;
  const bundle = registry.messages(locale);
  const results = report.results.map((result) => {
    if (bundle.checks[result.id] === undefined) return result;
    const evidence: EvidenceInput[] = result.evidence.map((item) => {
      switch (item.type) {
        case 'fact':
          return { type: 'fact', key: item.key, value: item.value };
        case 'list':
          return { type: 'list', key: item.key, items: item.items };
        case 'raw':
          return { type: 'raw', key: item.key, format: item.format, content: item.content };
        case 'table':
          return {
            type: 'table',
            key: item.key,
            columns: item.columns.map((c) => c.key),
            rows: item.rows,
          };
      }
    });
    return renderResult(
      {
        check: { id: result.id, category: result.category },
        outcome: {
          outcome: result.outcome,
          status: result.status,
          severity: result.severity,
          params: result.params,
          evidence,
          sources: result.sources,
        },
        checkedAt: result.checkedAt,
        durationMs: result.durationMs,
      },
      bundle,
      locale,
    );
  });
  return { ...report, locale, results };
}
