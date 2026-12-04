import { commonLabels } from '../i18n/common.js';
import { countResults, isProblem, prioritize, type StatusCounts } from '../report/priority.js';
import type { CheckResult, Evidence, EvidenceValue, Report } from '../report/types.js';
import { formatStrings } from './strings.js';

const NOT_VERDICT = new Set(['unsupported', 'inconclusive', 'unavailable']);

/** Results we could not judge. Not-applicable results are left out: they are not shown. */
function notJudged(counts: StatusCounts): number {
  return counts.byStatus.unsupported + counts.byStatus.inconclusive + counts.byStatus.unavailable;
}

function valueText(value: EvidenceValue): string {
  if (value === null) return '—';
  return String(value);
}

function evidenceLines(item: Evidence): string[] {
  switch (item.type) {
    case 'fact':
      return [`${item.label}: ${valueText(item.value)}`];
    case 'list':
      return item.items.length === 0
        ? []
        : [`${item.label}:`, ...item.items.map((i) => `  - ${i}`)];
    case 'raw':
      return [`${item.label}:`, ...item.content.split('\n').map((l) => `  ${l}`)];
    case 'table':
      return item.rows.length === 0
        ? []
        : [
            `${item.label}:`,
            ...item.rows.map(
              (row) =>
                `  ${item.columns.map((c) => `${c.label}=${valueText(row[c.key] ?? null)}`).join('  ')}`,
            ),
          ];
  }
}

export interface TextOptions {
  /** Include evidence and limitations for every result, not only problems. */
  verbose?: boolean;
  /** ANSI colours for terminals. */
  color?: boolean;
}

/** Plain text for terminals. Problems first, each with what to do. */
export function formatReportText(report: Report, options: TextOptions = {}): string {
  const s = formatStrings[report.locale];
  const statuses = commonLabels[report.locale].statuses;
  const paint = (code: string, text: string) =>
    options.color === true ? `\u001b[${code}m${text}\u001b[0m` : text;
  const badge = (r: CheckResult) =>
    r.status === 'fail'
      ? paint('31;1', `✖ ${statuses.fail}`)
      : r.status === 'warn'
        ? paint('33', `▲ ${statuses.warn}`)
        : r.status === 'pass'
          ? paint('32', `✔ ${statuses.pass}`)
          : paint('90', `○ ${statuses[r.status]}`);
  const counts = countResults(report.results);
  const lines: string[] = [
    paint('1', s.reportTitle(report.target.url ?? report.target.hostname)),
    `${s.generated}: ${report.finishedAt}  ·  ${s.vantage}: ${report.environment.vantage}`,
    s.counts(counts.byStatus.fail, counts.byStatus.warn, counts.byStatus.pass, notJudged(counts)),
  ];
  if (report.partial) lines.push(paint('33', s.partial(report.skippedChecks.length)));
  lines.push('');

  const ordered = prioritize(report.results);
  const problems = ordered.filter(isProblem);
  lines.push(paint('1', problems.length > 0 ? s.fixFirst : s.nothingToFix));
  for (const result of problems) {
    lines.push(`${badge(result)}  ${result.title}`, `   ${result.summary}`);
    if (result.action !== undefined) lines.push(`   → ${result.action}`);
    if (options.verbose === true)
      lines.push(...result.evidence.flatMap(evidenceLines).map((l) => `     ${l}`));
    lines.push('');
  }

  const passed = ordered.filter((r) => r.status === 'pass');
  if (passed.length > 0) {
    lines.push(paint('1', s.passed));
    for (const result of passed) {
      lines.push(`${badge(result)}  ${result.title}: ${result.summary}`);
      if (options.verbose === true)
        lines.push(...result.evidence.flatMap(evidenceLines).map((l) => `     ${l}`));
    }
    lines.push('');
  }

  const other = ordered.filter((r) => NOT_VERDICT.has(r.status));
  if (other.length > 0) {
    lines.push(paint('1', s.notVerdicts), paint('90', s.notVerdictsNote));
    for (const result of other) lines.push(`${badge(result)}  ${result.title}: ${result.summary}`);
    lines.push('');
  }
  return lines.join('\n');
}

/** Escapes Markdown syntax and raw HTML; line breaks become spaces so a value stays on its line. */
export function mdEscape(text: string): string {
  return text.replace(/\r?\n/g, ' ').replace(/([\\`*_[\]|<>])/g, '\\$1');
}

function mdEvidence(item: Evidence): string {
  switch (item.type) {
    case 'fact':
      return `- **${mdEscape(item.label)}:** ${mdEscape(valueText(item.value))}`;
    case 'list':
      return item.items.length === 0
        ? ''
        : `- **${mdEscape(item.label)}:**\n${item.items.map((i) => `  - ${mdEscape(i)}`).join('\n')}`;
    case 'raw':
      return `- **${mdEscape(item.label)}:**\n\n\`\`\`\n${item.content.replace(/```/g, "'''")}\n\`\`\``;
    case 'table': {
      if (item.rows.length === 0) return '';
      const head = `| ${item.columns.map((c) => mdEscape(c.label)).join(' | ')} |`;
      const rule = `| ${item.columns.map(() => '---').join(' | ')} |`;
      const rows = item.rows.map(
        (row) =>
          `| ${item.columns.map((c) => mdEscape(valueText(row[c.key] ?? null))).join(' | ')} |`,
      );
      return `**${mdEscape(item.label)}**\n\n${[head, rule, ...rows].join('\n')}`;
    }
  }
}

export function formatReportMarkdown(report: Report): string {
  const s = formatStrings[report.locale];
  const labels = commonLabels[report.locale];
  const counts = countResults(report.results);
  const out: string[] = [
    `# ${mdEscape(s.reportTitle(report.target.url ?? report.target.hostname))}`,
    '',
    `${s.generated}: ${report.finishedAt} · ${s.vantage}: ${mdEscape(report.environment.vantage)}`,
    '',
    s.counts(counts.byStatus.fail, counts.byStatus.warn, counts.byStatus.pass, notJudged(counts)),
    '',
    `_${s.scoreNote}_`,
    '',
  ];
  if (report.partial) out.push(`> ${s.partial(report.skippedChecks.length)}`, '');

  const problems = prioritize(report.results).filter(isProblem);
  out.push(`## ${problems.length > 0 ? s.fixFirst : s.nothingToFix}`, '');
  for (const r of problems) {
    out.push(
      `- **${mdEscape(r.title)}** (${labels.statuses[r.status]}, ${labels.severities[r.severity]}): ${mdEscape(r.summary)}${r.action === undefined ? '' : ` ${mdEscape(r.action)}`}`,
    );
  }
  out.push('', `## ${s.allResults}`, '');

  const byCategory = new Map<string, CheckResult[]>();
  for (const r of report.results)
    byCategory.set(r.category, [...(byCategory.get(r.category) ?? []), r]);
  for (const [category, results] of byCategory) {
    out.push(
      `### ${labels.categories[category as keyof typeof labels.categories] ?? category}`,
      '',
    );
    for (const r of results) {
      out.push(
        `#### ${mdEscape(r.title)} — ${labels.statuses[r.status]}`,
        '',
        mdEscape(r.summary),
        '',
      );
      if (r.action !== undefined) out.push(`**${s.action}:** ${mdEscape(r.action)}`, '');
      const evidence = r.evidence.map(mdEvidence).filter(Boolean);
      if (evidence.length > 0) out.push(`**${s.evidence}**`, '', ...evidence, '');
      if (r.limitations.length > 0)
        out.push(`**${s.limitations}:** ${r.limitations.map(mdEscape).join(' ')}`, '');
    }
  }
  return out.join('\n');
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function htmlEvidence(item: Evidence): string {
  const label = `<dt>${escapeHtml(item.label)}</dt>`;
  switch (item.type) {
    case 'fact':
      return `${label}<dd>${escapeHtml(valueText(item.value))}</dd>`;
    case 'list':
      return item.items.length === 0
        ? ''
        : `${label}<dd><ul>${item.items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul></dd>`;
    case 'raw':
      return `${label}<dd><pre>${escapeHtml(item.content)}</pre></dd>`;
    case 'table':
      if (item.rows.length === 0) return '';
      return `${label}<dd><table><thead><tr>${item.columns.map((c) => `<th scope="col">${escapeHtml(c.label)}</th>`).join('')}</tr></thead><tbody>${item.rows
        .map(
          (row) =>
            `<tr>${item.columns.map((c) => `<td>${escapeHtml(valueText(row[c.key] ?? null))}</td>`).join('')}</tr>`,
        )
        .join('')}</tbody></table></dd>`;
  }
}

const REPORT_CSS = `
body{font:16px/1.5 system-ui,sans-serif;color:#1d2430;max-width:60rem;margin:2rem auto;padding:0 1rem}
h1{font-size:1.6rem;margin:0 0 .25rem}h2{margin-top:2rem;border-bottom:1px solid #d5dae1;padding-bottom:.25rem}
.meta{color:#5a6472;font-size:.9rem}.result{border-left:4px solid #c3cad3;padding:.5rem 1rem;margin:.75rem 0;break-inside:avoid}
.fail{border-color:#b3261e}.warn{border-color:#a15c00}.pass{border-color:#2e7d32}
.status{font-weight:600;font-size:.85rem}.fail .status{color:#b3261e}.warn .status{color:#8a4f00}.pass .status{color:#2e7d32}
.action{margin:.25rem 0}dl{margin:.5rem 0}dt{font-weight:600;font-size:.85rem;margin-top:.5rem}dd{margin:0}
table{border-collapse:collapse;font-size:.85rem;margin:.25rem 0}td,th{border:1px solid #d5dae1;padding:.2rem .4rem;text-align:left;vertical-align:top;overflow-wrap:anywhere}
pre{white-space:pre-wrap;font-size:.8rem;background:#f4f6f8;padding:.5rem}.limits{color:#5a6472;font-size:.85rem}
@media print{details{display:block}summary{display:none}}`;

export function formatReportHtml(report: Report): string {
  const s = formatStrings[report.locale];
  const labels = commonLabels[report.locale];
  const counts = countResults(report.results);
  const title = s.reportTitle(report.target.url ?? report.target.hostname);
  const card = (r: CheckResult) => {
    const evidence = r.evidence.map(htmlEvidence).join('');
    return `<section class="result ${escapeHtml(r.status)}"><h3>${escapeHtml(r.title)}</h3>
<p class="status">${escapeHtml(labels.statuses[r.status])}${isProblem(r) ? ` · ${escapeHtml(labels.severities[r.severity])}` : ''}</p>
<p>${escapeHtml(r.summary)}</p>${r.action === undefined ? '' : `<p class="action"><strong>${escapeHtml(s.action)}:</strong> ${escapeHtml(r.action)}</p>`}
${evidence === '' ? '' : `<details><summary>${escapeHtml(s.evidence)}</summary><dl>${evidence}</dl></details>`}
${r.limitations.length === 0 ? '' : `<p class="limits">${escapeHtml(s.limitations)}: ${r.limitations.map(escapeHtml).join(' ')}</p>`}</section>`;
  };
  const problems = prioritize(report.results).filter(isProblem);
  const byCategory = new Map<string, CheckResult[]>();
  for (const r of report.results)
    byCategory.set(r.category, [...(byCategory.get(r.category) ?? []), r]);
  const sections = [...byCategory]
    .map(
      ([category, results]) =>
        `<h2>${escapeHtml(labels.categories[category as keyof typeof labels.categories] ?? category)}</h2>${results.map(card).join('')}`,
    )
    .join('');
  return `<!doctype html><html lang="${report.locale === 'sr' ? 'sr-Latn' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style>${REPORT_CSS}</style></head><body>
<h1>${escapeHtml(title)}</h1><p class="meta">${escapeHtml(s.generated)}: ${escapeHtml(report.finishedAt)} · ${escapeHtml(s.vantage)}: ${escapeHtml(report.environment.vantage)}</p>
<p>${escapeHtml(s.counts(counts.byStatus.fail, counts.byStatus.warn, counts.byStatus.pass, notJudged(counts)))}</p>
<p class="meta">${escapeHtml(s.scoreNote)}</p>${report.partial ? `<p><strong>${escapeHtml(s.partial(report.skippedChecks.length))}</strong></p>` : ''}
<h2>${escapeHtml(problems.length > 0 ? s.fixFirst : s.nothingToFix)}</h2>${problems.length > 0 ? `<ol>${problems.map((r) => `<li><strong>${escapeHtml(r.title)}</strong>: ${escapeHtml(r.summary)}</li>`).join('')}</ol>` : ''}
${sections}</body></html>`;
}
