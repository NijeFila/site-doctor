import type { Locale } from '../report/types.js';

/** Fixed wording used by the text, Markdown and HTML renderers. */
export interface FormatStrings {
  reportTitle: (target: string) => string;
  comparisonTitle: (target: string) => string;
  generated: string;
  vantage: string;
  partial: (count: number) => string;
  fixFirst: string;
  nothingToFix: string;
  allResults: string;
  notVerdicts: string;
  notVerdictsNote: string;
  passed: string;
  action: string;
  evidence: string;
  limitations: string;
  sources: string;
  counts: (problems: number, warnings: number, ok: number, other: number) => string;
  before: string;
  after: string;
  intended: string;
  none: string;
  changeClasses: Record<string, string>;
  dnsChecklist: string;
  migrationChecklist: string;
  rollback: string;
  coverageOnlyBefore: string;
  checklistStates: Record<string, string>;
  scoreNote: string;
}

const en: FormatStrings = {
  reportTitle: (target) => `Site Doctor report for ${target}`,
  comparisonTitle: (target) => `Snapshot comparison for ${target}`,
  generated: 'Generated',
  vantage: 'Measured from',
  partial: (count) => `The scan stopped early; ${count} check(s) have no result.`,
  fixFirst: 'Fix first',
  nothingToFix: 'No problems were found.',
  allResults: 'All results',
  notVerdicts: 'Could not be judged',
  notVerdictsNote:
    'These results describe what could not be observed. They are not problems with the site.',
  passed: 'Passed',
  action: 'What to do',
  evidence: 'Evidence',
  limitations: 'Limitations',
  sources: 'Source',
  counts: (problems, warnings, ok, other) =>
    `${problems} problem(s), ${warnings} warning(s), ${ok} passed, ${other} not judged`,
  before: 'Before',
  after: 'After',
  intended: 'Declared as intended',
  none: 'none',
  changeClasses: {
    regression: 'Regressions',
    dangerous: 'Risky changes',
    'missing-information': 'Missing information',
    expected: 'Intended changes',
    informational: 'Other changes',
    improvement: 'Improvements',
  },
  dnsChecklist: 'DNS records to keep',
  migrationChecklist: 'Migration checklist',
  rollback: 'Rollback reference (values before the change)',
  coverageOnlyBefore: 'Pages only in the first snapshot',
  checklistStates: { ok: 'OK', problem: 'Problem', unknown: 'Unknown', todo: 'To do' },
  scoreNote: 'Site Doctor does not compute an overall score. Results are ordered by consequence.',
};

const sr: FormatStrings = {
  reportTitle: (target) => `Site Doctor izveštaj za ${target}`,
  comparisonTitle: (target) => `Poređenje snimaka za ${target}`,
  generated: 'Napravljeno',
  vantage: 'Mereno sa',
  partial: (count) => `Provera je prekinuta ranije; bez rezultata je ostalo provera: ${count}.`,
  fixFirst: 'Prvo popravite',
  nothingToFix: 'Problemi nisu pronađeni.',
  allResults: 'Svi rezultati',
  notVerdicts: 'Nije moglo da se oceni',
  notVerdictsNote: 'Ovi rezultati opisuju šta nije moglo da se vidi. Nisu problemi sa sajtom.',
  passed: 'U redu',
  action: 'Šta uraditi',
  evidence: 'Dokazi',
  limitations: 'Ograničenja',
  sources: 'Izvor',
  counts: (problems, warnings, ok, other) =>
    `problema: ${problems}, upozorenja: ${warnings}, u redu: ${ok}, neocenjeno: ${other}`,
  before: 'Pre',
  after: 'Posle',
  intended: 'Označeno kao namerno',
  none: 'ništa',
  changeClasses: {
    regression: 'Pogoršanja',
    dangerous: 'Rizične izmene',
    'missing-information': 'Nedostaju podaci',
    expected: 'Namerne izmene',
    informational: 'Ostale izmene',
    improvement: 'Poboljšanja',
  },
  dnsChecklist: 'DNS zapisi koje treba zadržati',
  migrationChecklist: 'Kontrolna lista migracije',
  rollback: 'Podaci za povratak (vrednosti pre izmene)',
  coverageOnlyBefore: 'Stranice samo u prvom snimku',
  checklistStates: { ok: 'U redu', problem: 'Problem', unknown: 'Nepoznato', todo: 'Uraditi' },
  scoreNote: 'Site Doctor ne računa ukupnu ocenu. Rezultati su poređani po posledicama.',
};

export const formatStrings: Record<Locale, FormatStrings> = { en, sr };
