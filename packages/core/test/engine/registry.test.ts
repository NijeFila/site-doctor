import { describe, expect, it } from 'vitest';
import { builtinModules, builtinRegistry } from '../../src/checks/index.js';
import { renderText } from '../../src/i18n/catalog.js';

describe('built-in registry', () => {
  it('has unique ids and every check in a profile', () => {
    const ids = builtinRegistry.checks.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const check of builtinRegistry.checks) expect(check.profiles.length).toBeGreaterThan(0);
  });

  it('has the same outcomes in English and Serbian, and messages render without parameters', () => {
    const en = builtinRegistry.messages('en');
    const sr = builtinRegistry.messages('sr');
    for (const check of builtinRegistry.checks) {
      const enOutcomes = Object.keys(en.checks[check.id]?.outcomes ?? {}).sort();
      const srOutcomes = Object.keys(sr.checks[check.id]?.outcomes ?? {}).sort();
      expect(srOutcomes, check.id).toEqual(enOutcomes);
      for (const bundle of [en, sr]) {
        for (const message of Object.values(bundle.checks[check.id]?.outcomes ?? {})) {
          expect(() => renderText(message.summary, {})).not.toThrow();
          expect(() => renderText(message.action, {})).not.toThrow();
        }
      }
    }
  });

  it('does not let two modules give the same evidence label different meanings', () => {
    for (const locale of ['en', 'sr'] as const) {
      const seen = new Map<string, { module: string; text: string }>();
      for (const module of builtinModules) {
        for (const [key, text] of Object.entries(module.messages[locale].labels)) {
          const previous = seen.get(key);
          if (previous !== undefined)
            expect(text, `${key} in ${module.name} vs ${previous.module}`).toBe(previous.text);
          seen.set(key, { module: module.name, text });
        }
      }
    }
  });

  it('writes Serbian in Latin script', () => {
    const texts: string[] = [];
    const sr = builtinRegistry.messages('sr');
    for (const check of Object.values(sr.checks)) {
      texts.push(check.title);
      for (const message of Object.values(check.outcomes))
        texts.push(renderText(message.summary, {}) ?? '');
    }
    texts.push(...Object.values(sr.labels));
    expect(texts.filter((t) => /[Ѐ-ӿ]/.test(t))).toEqual([]);
  });
});
