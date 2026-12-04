import { useState } from 'preact/hooks';
import {
  compareSnapshots,
  formatComparisonMarkdown,
  INTENDED_CHANGES,
  isSnapshot,
  SnapshotMismatchError,
  type ChangeClass,
  type Comparison,
  type IntendedChange,
  type Snapshot,
} from '@site-doctor/core';
import { ApiError, download, request, slug } from '../api.js';
import { useI18n } from '../i18n.js';

const CLASS_ORDER: ChangeClass[] = [
  'regression',
  'dangerous',
  'missing-information',
  'expected',
  'informational',
  'improvement',
];
const CLASS_STATUS: Record<ChangeClass, string> = {
  regression: 'fail',
  dangerous: 'warn',
  'missing-information': 'unavailable',
  expected: 'pass',
  informational: 'unsupported',
  improvement: 'pass',
};

const lines = (value: string) =>
  value
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);

async function readSnapshot(file: File): Promise<Snapshot | null> {
  try {
    const parsed: unknown = JSON.parse(await file.text());
    return isSnapshot(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function TakeSnapshot() {
  const { t } = useI18n();
  const [target, setTarget] = useState('');
  const [label, setLabel] = useState('');
  const [pages, setPages] = useState('');
  const [selectors, setSelectors] = useState('');
  const [state, setState] = useState<
    | { kind: 'idle' }
    | { kind: 'busy' }
    | { kind: 'done'; snapshot: Snapshot }
    | { kind: 'error'; message: string }
  >({ kind: 'idle' });

  const take = async (event: Event) => {
    event.preventDefault();
    setState({ kind: 'busy' });
    try {
      const snapshot = await request<Snapshot>('/api/snapshots', {
        method: 'POST',
        body: JSON.stringify({
          target: target.trim(),
          urls: lines(pages).slice(0, 25),
          selectors: lines(selectors).slice(0, 5),
          ...(label.trim() === '' ? {} : { label: label.trim() }),
        }),
      });
      setState({ kind: 'done', snapshot });
    } catch (error) {
      const message =
        error instanceof ApiError ? (t.targetErrors[error.code] ?? error.message) : t.scan.network;
      setState({ kind: 'error', message });
    }
  };

  const save = (snapshot: Snapshot) => {
    const stamp = snapshot.createdAt.slice(0, 16).replace(/[:T]/g, '-');
    download(
      `snapshot-${slug(snapshot.target.hostname)}-${stamp}.json`,
      JSON.stringify(snapshot, null, 2),
    );
  };

  return (
    <section class="panel" aria-labelledby="take-title">
      <h2 id="take-title">{t.migration.takeTitle}</h2>
      <form onSubmit={(e) => void take(e)}>
        <div class="field">
          <label for="snap-target">
            {t.migration.field} <span class="required">({t.common.required})</span>
          </label>
          <input
            id="snap-target"
            type="text"
            inputMode="url"
            autoCapitalize="off"
            spellcheck={false}
            required
            value={target}
            onInput={(e) => setTarget(e.currentTarget.value)}
          />
        </div>
        <div class="field">
          <label for="snap-label">{t.migration.label}</label>
          <input
            id="snap-label"
            type="text"
            maxLength={200}
            placeholder={t.migration.labelPlaceholder}
            value={label}
            onInput={(e) => setLabel(e.currentTarget.value)}
          />
        </div>
        <div class="field">
          <label for="snap-pages">{t.migration.pages}</label>
          <p class="hint" id="snap-pages-hint">
            {t.migration.pagesHint}
          </p>
          <textarea
            id="snap-pages"
            rows={3}
            spellcheck={false}
            value={pages}
            onInput={(e) => setPages(e.currentTarget.value)}
            aria-describedby="snap-pages-hint"
          />
        </div>
        <div class="field">
          <label for="snap-selectors">{t.migration.selectors}</label>
          <input
            id="snap-selectors"
            type="text"
            spellcheck={false}
            value={selectors}
            onInput={(e) => setSelectors(e.currentTarget.value)}
          />
        </div>
        <button type="submit" disabled={state.kind === 'busy'}>
          {state.kind === 'busy' ? t.migration.taking : t.migration.take}
        </button>
      </form>
      <div aria-live="polite">
        {state.kind === 'done' && (
          <div class="notice notice-ok">
            <p>{t.migration.saved}</p>
            <button type="button" onClick={() => save(state.snapshot)}>
              {t.migration.download}
            </button>
          </div>
        )}
        {state.kind === 'error' && <p class="notice notice-warn">{state.message}</p>}
      </div>
    </section>
  );
}

function CompareSnapshots() {
  const { t, locale } = useI18n();
  const [files, setFiles] = useState<{ before: Snapshot | null; after: Snapshot | null }>({
    before: null,
    after: null,
  });
  const [errors, setErrors] = useState<{ before?: string; after?: string; compare?: string }>({});
  const [intended, setIntended] = useState<IntendedChange[]>([]);
  const [comparison, setComparison] = useState<Comparison | null>(null);

  const pick = async (side: 'before' | 'after', list: FileList | null) => {
    const file = list?.[0];
    if (file === undefined) return;
    const snapshot = await readSnapshot(file);
    setFiles((current) => ({ ...current, [side]: snapshot }));
    setErrors((current) => ({
      ...current,
      [side]: snapshot === null ? t.migration.invalidFile : undefined,
    }));
    setComparison(null);
  };

  const run = (event: Event) => {
    event.preventDefault();
    if (files.before === null || files.after === null) {
      setErrors((current) => ({ ...current, compare: t.migration.chooseBoth }));
      return;
    }
    try {
      setComparison(compareSnapshots(files.before, files.after, { intended, locale }));
      setErrors({});
    } catch (error) {
      setErrors({
        compare: error instanceof SnapshotMismatchError ? error.message : t.common.error,
      });
    }
  };

  const toggle = (item: IntendedChange) =>
    setIntended((current) =>
      current.includes(item) ? current.filter((i) => i !== item) : [...current, item],
    );

  return (
    <section class="panel" aria-labelledby="compare-title">
      <h2 id="compare-title">{t.migration.compareTitle}</h2>
      <form onSubmit={run}>
        {(['before', 'after'] as const).map((side) => (
          <div class="field" key={side}>
            <label for={`snap-${side}`}>{t.migration[side]}</label>
            <input
              id={`snap-${side}`}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void pick(side, e.currentTarget.files)}
              aria-invalid={errors[side] !== undefined}
              aria-describedby={errors[side] === undefined ? undefined : `snap-${side}-error`}
            />
            {errors[side] !== undefined && (
              <p class="field-error" id={`snap-${side}-error`} role="alert">
                {errors[side]}
              </p>
            )}
          </div>
        ))}
        <fieldset class="field">
          <legend>{t.migration.intended}</legend>
          <p class="hint">{t.migration.intendedHint}</p>
          {INTENDED_CHANGES.map((item) => (
            <label key={item} class="checkbox">
              <input
                type="checkbox"
                checked={intended.includes(item)}
                onChange={() => toggle(item)}
              />{' '}
              {t.migration.intendedOptions[item]}
            </label>
          ))}
        </fieldset>
        <button type="submit">{t.migration.compare}</button>
        {errors.compare !== undefined && (
          <p class="field-error" role="alert">
            {errors.compare}
          </p>
        )}
      </form>
      {comparison !== null && <ComparisonView comparison={comparison} />}
    </section>
  );
}

function ComparisonView({ comparison }: { comparison: Comparison }) {
  const { t } = useI18n();
  const groups = CLASS_ORDER.map((cls) => ({
    cls,
    changes: comparison.changes.filter((c) => c.classification === cls),
  })).filter((g) => g.changes.length > 0);
  return (
    <div class="comparison" aria-live="polite">
      <h3>{t.migration.changes}</h3>
      {groups.length === 0 && <p>{t.migration.noChanges}</p>}
      {groups.map(({ cls, changes }) => (
        <section key={cls} aria-labelledby={`cls-${cls}`}>
          <h4 id={`cls-${cls}`} class={`change-class change-${CLASS_STATUS[cls]}`}>
            {t.migration.classes[cls]} ({changes.length})
          </h4>
          <ul class="changes">
            {changes.map((c, i) => (
              <li key={i}>{c.summary}</li>
            ))}
          </ul>
        </section>
      ))}

      <h3>{t.migration.checklist}</h3>
      <ul class="checklist">
        {comparison.migrationChecklist.map((item) => (
          <li key={item.code} class={`check-${item.state}`}>
            <span class="check-state">{t.migration.states[item.state]}</span> {item.text}
          </li>
        ))}
      </ul>

      <details>
        <summary>{t.migration.dnsChecklist}</summary>
        <ul class="checklist">
          {comparison.dnsChecklist.map((item, i) => (
            <li key={i} class={`check-${item.state}`}>
              <span class="check-state">{t.migration.states[item.state]}</span>{' '}
              <span class="mono">{item.text}</span>
            </li>
          ))}
        </ul>
      </details>

      <details>
        <summary>{t.migration.rollback}</summary>
        <p class="muted small">{t.migration.rollbackNote}</p>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">TTL</th>
                <th scope="col">Type</th>
                <th scope="col">Value</th>
              </tr>
            </thead>
            <tbody>
              {comparison.rollback.map((r, i) => (
                <tr key={i}>
                  <td class="mono">{r.name}</td>
                  <td>{r.ttl ?? ''}</td>
                  <td>{r.type}</td>
                  <td class="mono">{r.values.join(' | ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <button
        type="button"
        class="button-secondary"
        onClick={() =>
          download(
            `comparison-${slug(comparison.target.hostname)}.md`,
            formatComparisonMarkdown(comparison),
            'text/markdown',
          )
        }
      >
        {t.migration.exportMarkdown}
      </button>
    </div>
  );
}

export function MigrationView() {
  const { t } = useI18n();
  return (
    <>
      <h1 tabIndex={-1}>{t.migration.title}</h1>
      <p class="lead">{t.migration.intro}</p>
      <TakeSnapshot />
      <CompareSnapshots />
    </>
  );
}
