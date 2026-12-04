import type { ChangeClass, Comparison } from '../snapshot/types.js';
import { escapeHtml, mdEscape } from './report.js';
import { formatStrings } from './strings.js';

const CLASS_ORDER: ChangeClass[] = [
  'regression',
  'dangerous',
  'missing-information',
  'expected',
  'informational',
  'improvement',
];

/** A TTL as text; anything that is not a finite number (a hand-edited file) is left out. */
const ttlText = (ttl: unknown) =>
  typeof ttl === 'number' && Number.isFinite(ttl) ? String(ttl) : '';

function grouped(comparison: Comparison) {
  return CLASS_ORDER.map((cls) => ({
    cls,
    changes: comparison.changes.filter((c) => c.classification === cls),
  })).filter((g) => g.changes.length > 0);
}

function header(comparison: Comparison): string[] {
  const s = formatStrings[comparison.locale];
  const label = (side: Comparison['before']) =>
    `${side.label ?? side.id.slice(0, 8)} (${side.createdAt})`;
  return [
    s.comparisonTitle(comparison.target.hostname),
    `${s.before}: ${label(comparison.before)}`,
    `${s.after}: ${label(comparison.after)}`,
    `${s.intended}: ${comparison.intended.length > 0 ? comparison.intended.join(', ') : s.none}`,
  ];
}

export function formatComparisonText(comparison: Comparison): string {
  const s = formatStrings[comparison.locale];
  const lines = [...header(comparison), ''];
  for (const { cls, changes } of grouped(comparison)) {
    lines.push(`${s.changeClasses[cls] ?? cls} (${changes.length})`);
    for (const change of changes) lines.push(`  - ${change.summary}`);
    lines.push('');
  }
  if (comparison.changes.length === 0) lines.push(s.nothingToFix, '');
  lines.push(s.migrationChecklist);
  for (const item of comparison.migrationChecklist)
    lines.push(`  [${s.checklistStates[item.state] ?? item.state}] ${item.text}`);
  lines.push('', s.dnsChecklist);
  for (const item of comparison.dnsChecklist)
    lines.push(`  [${s.checklistStates[item.state] ?? item.state}] ${item.text}`);
  lines.push('', s.rollback);
  for (const record of comparison.rollback)
    lines.push(
      `  ${record.name} ${ttlText(record.ttl)} ${record.type} ${record.values.join(' | ')}`,
    );
  if (comparison.coverage.onlyBefore.length > 0)
    lines.push('', `${s.coverageOnlyBefore}: ${comparison.coverage.onlyBefore.join(', ')}`);
  return lines.join('\n');
}

export function formatComparisonMarkdown(comparison: Comparison): string {
  const s = formatStrings[comparison.locale];
  const [title, ...meta] = header(comparison);
  const out = [`# ${mdEscape(title ?? '')}`, '', ...meta.map((m) => `- ${mdEscape(m)}`), ''];
  for (const { cls, changes } of grouped(comparison)) {
    out.push(
      `## ${s.changeClasses[cls] ?? cls}`,
      '',
      ...changes.map((c) => `- ${mdEscape(c.summary)}`),
      '',
    );
  }
  out.push(
    `## ${s.migrationChecklist}`,
    '',
    ...comparison.migrationChecklist.map(
      (i) =>
        `- [${i.state === 'ok' ? 'x' : ' '}] ${mdEscape(i.text)} (${s.checklistStates[i.state] ?? i.state})`,
    ),
    '',
  );
  out.push(
    `## ${s.dnsChecklist}`,
    '',
    ...comparison.dnsChecklist.map(
      (i) => `- [${i.state === 'ok' ? 'x' : ' '}] ${mdEscape(i.text)}`,
    ),
    '',
  );
  out.push(`## ${s.rollback}`, '', '| Name | TTL | Type | Value |', '| --- | --- | --- | --- |');
  out.push(
    ...comparison.rollback.map(
      (r) =>
        `| ${mdEscape(r.name)} | ${ttlText(r.ttl)} | ${mdEscape(r.type)} | ${r.values.map(mdEscape).join('<br>')} |`,
    ),
  );
  return out.join('\n');
}

export function formatComparisonHtml(comparison: Comparison): string {
  const s = formatStrings[comparison.locale];
  const [title, ...meta] = header(comparison);
  const list = (items: string[]) =>
    `<ul>${items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul>`;
  const groups = grouped(comparison)
    .map(
      ({ cls, changes }) =>
        `<h2>${escapeHtml(s.changeClasses[cls] ?? cls)}</h2>${list(changes.map((c) => c.summary))}`,
    )
    .join('');
  const checklist = (items: Comparison['migrationChecklist']) =>
    `<ul>${items.map((i) => `<li><strong>${escapeHtml(s.checklistStates[i.state] ?? i.state)}</strong> ${escapeHtml(i.text)}</li>`).join('')}</ul>`;
  const rollback = `<table><thead><tr><th>Name</th><th>TTL</th><th>Type</th><th>Value</th></tr></thead><tbody>${comparison.rollback
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.name)}</td><td>${ttlText(r.ttl)}</td><td>${escapeHtml(r.type)}</td><td>${escapeHtml(r.values.join(' | '))}</td></tr>`,
    )
    .join('')}</tbody></table>`;
  return `<!doctype html><html lang="${comparison.locale === 'sr' ? 'sr-Latn' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${escapeHtml(title ?? '')}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#1d2430}table{border-collapse:collapse}td,th{border:1px solid #d5dae1;padding:.2rem .4rem;text-align:left;overflow-wrap:anywhere}</style></head>
<body><h1>${escapeHtml(title ?? '')}</h1>${list(meta)}${groups}<h2>${escapeHtml(s.migrationChecklist)}</h2>${checklist(comparison.migrationChecklist)}
<h2>${escapeHtml(s.dnsChecklist)}</h2>${checklist(comparison.dnsChecklist)}<h2>${escapeHtml(s.rollback)}</h2>${rollback}</body></html>`;
}
