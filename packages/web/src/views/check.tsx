import { useEffect, useRef, useState } from 'preact/hooks';
import type { CheckResult, Report, ScanProfile } from '@site-doctor/core';
import { ApiError, fetchReport, streamScan, type ServerInfo } from '../api.js';
import { ReportView } from '../components/report.js';
import { StatusBadge } from '../components/result.js';
import { useI18n, type Strings } from '../i18n.js';

type Phase =
  | { kind: 'idle' }
  | { kind: 'running'; total: number; results: CheckResult[]; titles: Map<string, string> }
  | { kind: 'done'; report: Report; storedAs: string | null }
  | { kind: 'error'; message: string };

function errorMessage(error: unknown, t: Strings): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return t.scan.rateLimited(error.retryAfter ?? 600);
    if (error.status === 503) return t.scan.busy;
    return t.targetErrors[error.code] ?? error.message;
  }
  return t.scan.network;
}

const lines = (value: string) =>
  value
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);

export function CheckView({ profile, info }: { profile: ScanProfile; info: ServerInfo | null }) {
  const { t, locale } = useI18n();
  const copy = profile === 'site' ? t.site : t.email;
  const [target, setTarget] = useState('');
  const [extra, setExtra] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [fieldError, setFieldError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const resultsHeading = useRef<HTMLDivElement>(null);

  useEffect(() => () => controller.current?.abort(), []);
  // A stored report follows the interface language: the server re-renders it.
  useEffect(() => {
    if (phase.kind !== 'done' || phase.storedAs === null || phase.report.locale === locale) return;
    const id = phase.storedAs;
    fetchReport(id, locale)
      .then((report) =>
        setPhase((current) =>
          current.kind === 'done' && current.storedAs === id ? { ...current, report } : current,
        ),
      )
      .catch(() => undefined);
  }, [locale, phase]);

  const submit = async (event: Event) => {
    event.preventDefault();
    if (target.trim() === '') {
      setFieldError(t.targetErrors.empty ?? '');
      return;
    }
    setFieldError(null);
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    let latest: CheckResult[] = [];
    let finished = false;
    setPhase({ kind: 'running', total: 0, results: [], titles: new Map() });
    try {
      await streamScan(
        {
          target: target.trim(),
          profile,
          lang: locale,
          ...(profile === 'email'
            ? { selectors: lines(extra).slice(0, 5) }
            : { urls: lines(extra).slice(0, 10) }),
        },
        abort.signal,
        (event) => {
          if (event.type === 'started') {
            setPhase({
              kind: 'running',
              total: event.checks.length,
              results: [],
              titles: new Map(event.checks.map((c) => [c.id, c.title])),
            });
          } else if (event.type === 'result') {
            latest = [...latest, event.result];
            const results = latest;
            setPhase((current) => (current.kind === 'running' ? { ...current, results } : current));
          } else {
            finished = true;
            setPhase({ kind: 'done', report: event.report, storedAs: event.storedAs ?? null });
            requestAnimationFrame(() => resultsHeading.current?.querySelector('h2')?.focus());
          }
        },
      );
      // The connection ended cleanly but without the report (a restart or a proxy timeout);
      // without this the page would show a scan in progress for ever.
      if (!finished && !abort.signal.aborted)
        setPhase({ kind: 'error', message: t.scan.interrupted });
    } catch (error) {
      if (abort.signal.aborted) return;
      if (error instanceof ApiError && error.status === 400) {
        setFieldError(errorMessage(error, t));
        setPhase({ kind: 'idle' });
      } else {
        setPhase({ kind: 'error', message: errorMessage(error, t) });
      }
    }
  };

  const stop = () => {
    controller.current?.abort();
    setPhase({ kind: 'error', message: t.scan.cancelled });
  };

  const running = phase.kind === 'running';
  return (
    <>
      <h1 tabIndex={-1}>{copy.title}</h1>
      <p class="lead">{copy.intro}</p>
      <form class="scan-form" onSubmit={(e) => void submit(e)} noValidate>
        <div class="field">
          <label for="target">
            {copy.field} <span class="required">({t.common.required})</span>
          </label>
          <p class="hint" id="target-hint">
            {copy.hint}
          </p>
          <div class="input-row">
            <input
              id="target"
              name="target"
              type="text"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="off"
              spellcheck={false}
              value={target}
              onInput={(e) => setTarget(e.currentTarget.value)}
              aria-describedby={fieldError === null ? 'target-hint' : 'target-hint target-error'}
              aria-invalid={fieldError !== null}
              disabled={running}
              maxLength={2048}
            />
            {running ? (
              <button type="button" class="button-secondary" onClick={stop}>
                {t.scan.cancel}
              </button>
            ) : (
              <button type="submit">{copy.submit}</button>
            )}
          </div>
          {fieldError !== null && (
            <p class="field-error" id="target-error" role="alert">
              {fieldError}
            </p>
          )}
        </div>
        {profile === 'email' ? (
          <div class="field">
            <label for="extra">{t.email.selectors}</label>
            <p class="hint" id="extra-hint">
              {t.email.selectorsHint}
            </p>
            <input
              id="extra"
              type="text"
              value={extra}
              onInput={(e) => setExtra(e.currentTarget.value)}
              aria-describedby="extra-hint"
              disabled={running}
              spellcheck={false}
            />
          </div>
        ) : (
          <details class="more-options">
            <summary>{t.site.more}</summary>
            <div class="field">
              <label for="extra">{t.site.extraPages}</label>
              <p class="hint" id="extra-hint">
                {t.site.extraPagesHint}
              </p>
              <textarea
                id="extra"
                rows={3}
                value={extra}
                onInput={(e) => setExtra(e.currentTarget.value)}
                aria-describedby="extra-hint"
                disabled={running}
                spellcheck={false}
              />
            </div>
          </details>
        )}
      </form>

      <div aria-live="polite" class="visually-hidden">
        {phase.kind === 'running' && phase.total > 0 && phase.results.length % 10 === 0
          ? t.scan.running(phase.results.length, phase.total)
          : ''}
      </div>

      {phase.kind === 'running' && <Progress phase={phase} t={t} />}
      {phase.kind === 'error' && (
        <p class="notice notice-warn" role="alert">
          {phase.message}
        </p>
      )}
      {phase.kind === 'done' && (
        <div ref={resultsHeading}>
          <ReportView
            report={phase.report}
            storedAs={phase.storedAs}
            {...(info === null ? {} : { retentionDays: info.reportRetentionDays })}
          />
        </div>
      )}
    </>
  );
}

function Progress({ phase, t }: { phase: Extract<Phase, { kind: 'running' }>; t: Strings }) {
  const done = new Set(phase.results.map((r) => r.id));
  const pending = [...phase.titles].filter(([id]) => !done.has(id));
  return (
    <section class="progress" aria-label={t.scan.running(phase.results.length, phase.total)}>
      <p class="progress-label">{t.scan.running(phase.results.length, phase.total)}</p>
      <progress max={Math.max(phase.total, 1)} value={phase.results.length} />
      <ul class="progress-list">
        {phase.results.map((r) => (
          <li key={r.id}>
            <StatusBadge status={r.status} /> {r.title}
          </li>
        ))}
        {pending.map(([id, title]) => (
          <li key={id} class="muted">
            <span class="spinner" aria-hidden="true" /> {title}
          </li>
        ))}
      </ul>
    </section>
  );
}
