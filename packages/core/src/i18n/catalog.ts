import type { Locale, MessageParams } from '../report/types.js';

export const LOCALES: readonly Locale[] = ['en', 'sr'];
export const DEFAULT_LOCALE: Locale = 'en';

/** A message is either fixed text or a function of the outcome's parameters. */
export type Text = string | ((params: MessageParams) => string);

export interface OutcomeMessages {
  summary: Text;
  action?: Text;
  /** Limitations that only apply to this outcome. */
  limitations?: Text[];
}

export interface CheckMessages {
  title: string;
  /** Limitations that apply whenever the check runs. */
  limitations?: Text[];
  outcomes: Record<string, OutcomeMessages>;
}

/** Messages for a group of checks plus the evidence labels they use. */
export interface MessageBundle {
  checks: Record<string, CheckMessages>;
  labels: Record<string, string>;
}

/**
 * The Serbian bundle must cover exactly the checks, outcomes and labels of the English one.
 * Typing the second bundle against the first makes a missing translation a compile error.
 */
export type TranslationOf<T extends MessageBundle> = {
  checks: {
    [Id in keyof T['checks']]: {
      title: string;
      limitations?: Text[];
      outcomes: { [O in keyof T['checks'][Id]['outcomes']]: OutcomeMessages };
    };
  };
  labels: { [K in keyof T['labels']]: string };
};

export type LocalizedBundles = Record<Locale, MessageBundle>;

export function renderText(text: Text | undefined, params: MessageParams): string | undefined {
  if (text === undefined) return undefined;
  return typeof text === 'string' ? text : text(params);
}

export function isLocale(value: unknown): value is Locale {
  return value === 'en' || value === 'sr';
}

/** Parameter accessors that keep message functions short and tolerant of missing values. */
export function str(params: MessageParams, key: string): string {
  const value = params[key];
  if (value === undefined || value === null) return '';
  return Array.isArray(value) ? value.join(', ') : String(value);
}

export function num(params: MessageParams, key: string): number {
  const value = params[key];
  return typeof value === 'number' ? value : Number(value ?? 0);
}

export function list(params: MessageParams, key: string): string[] {
  const value = params[key];
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null || value === '') return [];
  return [String(value)];
}

/** English: "1 record", "2 records". */
export function pluralEn(n: number, one: string, other: string): string {
  return `${n} ${n === 1 ? one : other}`;
}

/**
 * Serbian has three forms: 1, 21, 31 … use `one`; 2–4, 22–24 … use `few`; the rest `other`.
 * pluralSr(1, 'zapis', 'zapisa', 'zapisa') -> "1 zapis", pluralSr(5, …) -> "5 zapisa".
 */
export function pluralSr(n: number, one: string, few: string, other: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  let form = other;
  if (mod10 === 1 && mod100 !== 11) form = one;
  else if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) form = few;
  return `${n} ${form}`;
}

/**
 * Serbian dates take the month in the genitive ("13. avgusta 2027."), which Intl does not
 * produce for sr-Latn, so they are assembled here.
 */
const SR_MONTHS_GENITIVE = [
  'januara',
  'februara',
  'marta',
  'aprila',
  'maja',
  'juna',
  'jula',
  'avgusta',
  'septembra',
  'oktobra',
  'novembra',
  'decembra',
];

export function formatDate(iso: string, locale: Locale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  if (locale === 'sr') {
    return `${date.getUTCDate()}. ${SR_MONTHS_GENITIVE[date.getUTCMonth()] ?? ''} ${date.getUTCFullYear()}.`;
  }
  return new Intl.DateTimeFormat('en-GB', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}
