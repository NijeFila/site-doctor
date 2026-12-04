import type { LocalizedBundles, MessageBundle } from '../i18n/catalog.js';
import type { Locale } from '../report/types.js';
import type { CheckDefinition } from './check.js';

/** A group of checks with their messages. Built-in modules and custom checks use the same shape. */
export interface CheckModule {
  name: string;
  checks: CheckDefinition[];
  messages: LocalizedBundles;
}

export interface CheckRegistry {
  checks: CheckDefinition[];
  get(id: string): CheckDefinition | undefined;
  messages(locale: Locale): MessageBundle;
}

export function createRegistry(modules: CheckModule[]): CheckRegistry {
  const byId = new Map<string, CheckDefinition>();
  const merged: Record<Locale, MessageBundle> = {
    en: { checks: {}, labels: {} },
    sr: { checks: {}, labels: {} },
  };

  for (const module of modules) {
    for (const check of module.checks) {
      if (byId.has(check.id))
        throw new Error(`Duplicate check id "${check.id}" in module "${module.name}"`);
      for (const locale of ['en', 'sr'] as const) {
        if (module.messages[locale].checks[check.id] === undefined) {
          throw new Error(`Check "${check.id}" has no ${locale} messages`);
        }
      }
      byId.set(check.id, check);
    }
    for (const locale of ['en', 'sr'] as const) {
      Object.assign(merged[locale].checks, module.messages[locale].checks);
      Object.assign(merged[locale].labels, module.messages[locale].labels);
    }
  }

  const checks = [...byId.values()];
  return {
    checks,
    get: (id) => byId.get(id),
    messages: (locale) => merged[locale],
  };
}

/** Selects checks by ID or module prefix (`tls.`). An empty or missing filter selects all. */
export function selectChecks(
  checks: CheckDefinition[],
  filter: string[] | undefined,
): CheckDefinition[] {
  if (filter === undefined || filter.length === 0) return checks;
  return checks.filter((check) =>
    filter.some((entry) => (entry.endsWith('.') ? check.id.startsWith(entry) : check.id === entry)),
  );
}

/** Filter entries that match no check: a typo would otherwise run an empty scan. */
export function unknownSelections(checks: CheckDefinition[], filter: string[]): string[] {
  return filter.filter((entry) => selectChecks(checks, [entry]).length === 0);
}
