#!/usr/bin/env node
// Writes docs/checks.md from the check registry, so the list of checks, their outcomes and
// their stated limitations always match the code. Run after `pnpm build`.
import { writeFileSync } from 'node:fs';
import { builtinRegistry, commonLabels } from '../dist/index.js';

const en = builtinRegistry.messages('en');
// Texts that depend on the observation are rendered with placeholders: {name} for words,
// N for numbers.
const placeholders = new Proxy(
  {},
  { get: (_target, key) => (typeof key === 'string' ? `{${key}}` : undefined) },
);
function render(text) {
  if (typeof text !== 'function') return text ?? null;
  try {
    return text(placeholders).replace(/NaN/g, 'N');
  } catch {
    return null;
  }
}
const lines = [
  '# Check reference',
  '',
  'Generated from the check registry by `node packages/core/scripts/check-docs.mjs`. Every check has the same',
  'texts in English and Serbian; the English ones are shown. Outcome codes are stable: a code is',
  'never reused for a different meaning. Texts in `{braces}` and the letter N are filled in from',
  'the observation.',
  '',
  `${builtinRegistry.checks.length} checks.`,
  '',
];
const byCategory = new Map();
for (const check of builtinRegistry.checks)
  byCategory.set(check.category, [...(byCategory.get(check.category) ?? []), check]);
for (const [category, checks] of byCategory) {
  lines.push(`## ${commonLabels.en.categories[category]}`, '');
  for (const check of checks) {
    const messages = en.checks[check.id];
    lines.push(
      `### \`${check.id}\`: ${messages?.title ?? ''}`,
      '',
      `Profiles: ${check.profiles.join(', ')}`,
      '',
    );
    lines.push('| Outcome | Summary |', '| --- | --- |');
    for (const [code, outcome] of Object.entries(messages?.outcomes ?? {})) {
      const summary = render(outcome.summary) ?? '(text depends on what was found)';
      lines.push(`| \`${code}\` | ${summary.replace(/\|/g, '\\|')} |`);
    }
    const limits = (messages?.limitations ?? []).map(render).filter(Boolean);
    if (limits.length > 0) lines.push('', `Limitations: ${limits.join(' ')}`);
    lines.push('');
  }
}
writeFileSync(new URL('../../../docs/checks.md', import.meta.url), `${lines.join('\n')}\n`);
process.stdout.write(`Wrote docs/checks.md (${builtinRegistry.checks.length} checks)\n`);
