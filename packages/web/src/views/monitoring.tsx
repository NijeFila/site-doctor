import { useCallback, useEffect, useState } from 'preact/hooks';
import { ApiError, download, request, type ServerInfo } from '../api.js';
import { AvailabilityChart, type HourBucket } from '../components/availability-chart.js';
import { formatDateTime, formatPercent, useI18n } from '../i18n.js';
import { href } from '../router.js';
import { parseStatusCodes } from '../status-codes.js';

interface Monitor {
  id: string;
  name: string;
  url: string;
  intervalSeconds: number;
  enabled: boolean;
  webhookUrl: string | null;
  acceptedStatuses: number[];
  state: 'pending' | 'up' | 'down' | 'unknown';
  lastProbeAt: string | null;
  certificate: { notAfter: string | null };
}

interface Summary {
  availability: number | null;
  coverage: number;
  ttfbAvgMs: number | null;
  probes: {
    up: number;
    down: number;
    unknown: number;
    maintenance: number;
    expected: number;
    missing: number;
  };
}

interface Incident {
  id: string;
  openedAt: string;
  resolvedAt: string | null;
  firstError: string | null;
  lastError: string | null;
}

interface Detail {
  monitor: Monitor;
  openIncident: Incident | null;
  summary: { day: Summary; week: Summary; month: Summary };
}

interface History {
  rollups: HourBucket[];
  incidents: Incident[];
  maintenance: { id: string; startsAt: string; endsAt: string; note: string | null }[];
  events: { id: string; at: string; kind: string; note: string | null }[];
}

const TOKEN_KEY = 'site-doctor:token';

function useToken(): [string | null, (token: string | null) => void] {
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem(TOKEN_KEY));
  const update = useCallback((value: string | null) => {
    if (value === null) sessionStorage.removeItem(TOKEN_KEY);
    else sessionStorage.setItem(TOKEN_KEY, value);
    setToken(value);
  }, []);
  return [token, update];
}

function StateLabel({ state }: { state: Monitor['state'] }) {
  const { t } = useI18n();
  const status = state === 'up' ? 'pass' : state === 'down' ? 'fail' : 'unavailable';
  const mark = state === 'up' ? '✓' : state === 'down' ? '✕' : '–';
  return (
    <span class={`badge badge-${status}`}>
      <span class="badge-mark" aria-hidden="true">
        {mark}
      </span>
      {t.monitoring.states[state]}
    </span>
  );
}

export function MonitoringView({ info, param }: { info: ServerInfo | null; param: string | null }) {
  const { t } = useI18n();
  const [token, setToken] = useToken();
  if (info !== null && !info.monitoring) {
    return (
      <>
        <h1 tabIndex={-1}>{t.monitoring.title}</h1>
        <p class="notice">{t.monitoring.disabled}</p>
      </>
    );
  }
  if (token === null) return <TokenForm onToken={setToken} />;
  return param === null ? (
    <MonitorList token={token} onSignOut={() => setToken(null)} />
  ) : (
    <MonitorDetail token={token} id={param} />
  );
}

function TokenForm({ onToken }: { onToken: (token: string) => void }) {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: Event) => {
    event.preventDefault();
    try {
      await request('/api/monitors', { token: value.trim() });
      onToken(value.trim());
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? t.monitoring.badToken : t.scan.network);
    }
  };
  return (
    <>
      <h1 tabIndex={-1}>{t.monitoring.title}</h1>
      <p class="lead">{t.monitoring.intro}</p>
      <form onSubmit={(e) => void submit(e)} class="panel">
        <div class="field">
          <label for="token">{t.monitoring.token}</label>
          <p class="hint" id="token-hint">
            {t.monitoring.tokenHint}
          </p>
          <input
            id="token"
            type="password"
            autoComplete="off"
            value={value}
            onInput={(e) => setValue(e.currentTarget.value)}
            aria-describedby="token-hint"
            aria-invalid={error !== null}
          />
          {error !== null && (
            <p class="field-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <button type="submit">{t.monitoring.signIn}</button>
      </form>
    </>
  );
}

function MonitorList({ token, onSignOut }: { token: string; onSignOut: () => void }) {
  const { t } = useI18n();
  const [monitors, setMonitors] = useState<Monitor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    request<{ monitors: Monitor[] }>('/api/monitors', { token })
      .then((r) => setMonitors(r.monitors))
      .catch(() => setError(t.common.error));
  }, [token, t]);
  useEffect(load, [load]);

  return (
    <>
      <h1 tabIndex={-1}>{t.monitoring.title}</h1>
      <div class="actions">
        <button type="button" class="button-secondary" onClick={onSignOut}>
          {t.monitoring.signOut}
        </button>
      </div>
      {error !== null && <p class="notice notice-warn">{error}</p>}
      {monitors === null ? (
        <p aria-busy="true">{t.common.loading}</p>
      ) : monitors.length === 0 ? (
        <p>{t.monitoring.empty}</p>
      ) : (
        <ul class="monitor-list">
          {monitors.map((m) => (
            <li key={m.id}>
              <a href={href('monitoring', m.id)} class="monitor-link">
                <span class="monitor-name">{m.name}</span>
                <span class="mono small muted">{m.url}</span>
              </a>
              <StateLabel state={m.state} />
            </li>
          ))}
        </ul>
      )}
      <CreateMonitor token={token} onCreated={load} />
    </>
  );
}

function CreateMonitor({ token, onCreated }: { token: string; onCreated: () => void }) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    name: '',
    url: '',
    intervalSeconds: '300',
    webhookUrl: '',
    acceptedStatuses: '',
  });
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusesError, setStatusesError] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (e: Event) =>
    setForm({ ...form, [key]: (e.currentTarget as HTMLInputElement).value });

  const submit = async (event: Event) => {
    event.preventDefault();
    setError(null);
    const statuses = parseStatusCodes(form.acceptedStatuses);
    if ('error' in statuses) {
      setStatusesError(t.monitoring.acceptedStatusesErrors[statuses.error] ?? t.common.error);
      document.getElementById('m-statuses')?.focus();
      return;
    }
    setStatusesError(null);
    try {
      const created = await request<{ webhookSecret: string | null }>('/api/monitors', {
        method: 'POST',
        token,
        body: JSON.stringify({
          name: form.name.trim(),
          url: form.url.trim(),
          intervalSeconds: Number(form.intervalSeconds),
          ...(form.webhookUrl.trim() === '' ? {} : { webhookUrl: form.webhookUrl.trim() }),
          ...(statuses.codes.length === 0 ? {} : { acceptedStatuses: statuses.codes }),
        }),
      });
      setSecret(created.webhookSecret);
      setForm({
        name: '',
        url: '',
        intervalSeconds: form.intervalSeconds,
        webhookUrl: '',
        acceptedStatuses: '',
      });
      onCreated();
    } catch (e) {
      setError(e instanceof ApiError ? (t.targetErrors[e.code] ?? e.message) : t.scan.network);
    }
  };

  return (
    <section class="panel" aria-labelledby="add-monitor">
      <h2 id="add-monitor">{t.monitoring.add}</h2>
      <form onSubmit={(e) => void submit(e)}>
        <div class="field">
          <label for="m-name">{t.monitoring.name}</label>
          <input id="m-name" required maxLength={120} value={form.name} onInput={set('name')} />
        </div>
        <div class="field">
          <label for="m-url">{t.monitoring.url}</label>
          <input
            id="m-url"
            required
            inputMode="url"
            spellcheck={false}
            value={form.url}
            onInput={set('url')}
          />
        </div>
        <div class="field">
          <label for="m-interval">
            {t.monitoring.interval} ({t.monitoring.seconds})
          </label>
          <input
            id="m-interval"
            type="number"
            min={30}
            max={86400}
            step={30}
            required
            value={form.intervalSeconds}
            onInput={set('intervalSeconds')}
          />
        </div>
        <div class="field">
          <label for="m-webhook">{t.monitoring.webhook}</label>
          <p class="hint" id="m-webhook-hint">
            {t.monitoring.webhookHint}
          </p>
          <input
            id="m-webhook"
            inputMode="url"
            spellcheck={false}
            value={form.webhookUrl}
            onInput={set('webhookUrl')}
            aria-describedby="m-webhook-hint"
          />
        </div>
        <div class="field">
          <label for="m-statuses">{t.monitoring.acceptedStatusesField}</label>
          <p class="hint" id="m-statuses-hint">
            {t.monitoring.acceptedStatusesHint}
          </p>
          <input
            id="m-statuses"
            autoComplete="off"
            spellcheck={false}
            value={form.acceptedStatuses}
            onInput={(e) => {
              set('acceptedStatuses')(e);
              setStatusesError(null);
            }}
            aria-describedby={
              statusesError === null ? 'm-statuses-hint' : 'm-statuses-hint m-statuses-error'
            }
            aria-invalid={statusesError !== null}
          />
          {statusesError !== null && (
            <p class="field-error" id="m-statuses-error" role="alert">
              {statusesError}
            </p>
          )}
        </div>
        <button type="submit">{t.monitoring.create}</button>
        {error !== null && (
          <p class="field-error" role="alert">
            {error}
          </p>
        )}
      </form>
      {secret !== null && (
        <div class="notice notice-ok" role="status">
          <p>{t.monitoring.secretOnce}</p>
          <code class="secret">{secret}</code>
        </div>
      )}
    </section>
  );
}

function SummaryTable({ detail }: { detail: Detail }) {
  const { t, locale } = useI18n();
  const windows: [string, Summary][] = [
    [t.monitoring.day, detail.summary.day],
    [t.monitoring.week, detail.summary.week],
    [t.monitoring.month, detail.summary.month],
  ];
  return (
    <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th scope="col" />
            {windows.map(([label]) => (
              <th key={label} scope="col" class="num">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">{t.monitoring.availability}</th>
            {windows.map(([label, s]) => (
              <td key={label} class="num">
                {formatPercent(s.availability, locale, t.monitoring.noData)}
              </td>
            ))}
          </tr>
          <tr>
            <th scope="row">{t.monitoring.coverage}</th>
            {windows.map(([label, s]) => (
              <td key={label} class="num">
                {formatPercent(s.coverage, locale, t.monitoring.noData)}
              </td>
            ))}
          </tr>
          <tr>
            <th scope="row">{t.monitoring.ttfb}</th>
            {windows.map(([label, s]) => (
              <td key={label} class="num">
                {s.ttfbAvgMs === null ? '—' : `${s.ttfbAvgMs} ms`}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function MonitorDetail({ token, id }: { token: string; id: string }) {
  const { t, locale } = useI18n();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [windowForm, setWindowForm] = useState({ startsAt: '', endsAt: '', note: '' });
  const [event, setEvent] = useState({ kind: 'deployment', note: '' });
  const [range] = useState(() => ({ to: Date.now(), from: Date.now() - 7 * 86_400_000 }));

  const base = `/api/monitors/${encodeURIComponent(id)}`;

  const load = useCallback(() => {
    Promise.all([
      request<Detail>(base, { token }),
      request<History>(`${base}/history?from=${range.from}&to=${range.to}`, { token }),
    ])
      .then(([d, h]) => {
        setDetail(d);
        setHistory(h);
      })
      .catch((e: unknown) =>
        setError(e instanceof ApiError && e.status === 404 ? t.report.notFound : t.common.error),
      );
  }, [base, token, range, t]);
  useEffect(load, [load]);

  if (error !== null) return <p class="notice notice-warn">{error}</p>;
  if (detail === null || history === null) return <p aria-busy="true">{t.common.loading}</p>;
  const m = detail.monitor;

  const addWindow = async (e: Event) => {
    e.preventDefault();
    await request(`${base}/maintenance`, {
      method: 'POST',
      token,
      body: JSON.stringify({
        startsAt: new Date(windowForm.startsAt).toISOString(),
        endsAt: new Date(windowForm.endsAt).toISOString(),
        ...(windowForm.note ? { note: windowForm.note } : {}),
      }),
    });
    setWindowForm({ startsAt: '', endsAt: '', note: '' });
    load();
  };
  const addEvent = async (e: Event) => {
    e.preventDefault();
    await request(`${base}/events`, {
      method: 'POST',
      token,
      body: JSON.stringify({ kind: event.kind, ...(event.note ? { note: event.note } : {}) }),
    });
    setEvent({ ...event, note: '' });
    load();
  };
  const exportCsv = async () => {
    const response = await fetch(`${base}/export?format=csv&from=${range.from}&to=${range.to}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (response.ok) download(`monitor-${id}.csv`, await response.blob());
  };
  const remove = async () => {
    if (!confirm(t.monitoring.confirmDelete)) return;
    await request(base, { method: 'DELETE', token });
    location.hash = href('monitoring');
  };

  const week = detail.summary.week;
  return (
    <>
      <p>
        <a href={href('monitoring')}>← {t.monitoring.back}</a>
      </p>
      <h1 tabIndex={-1}>{m.name}</h1>
      <p class="mono muted">{m.url}</p>
      <p>
        <StateLabel state={m.state} />
        {detail.openIncident !== null && (
          <span class="muted">
            {' '}
            {t.monitoring.open} {formatDateTime(detail.openIncident.openedAt, locale)} (
            {detail.openIncident.lastError})
          </span>
        )}
      </p>
      {m.acceptedStatuses.length > 0 && (
        <p class="muted small">
          {t.monitoring.acceptedStatuses}: {m.acceptedStatuses.join(', ')}
        </p>
      )}
      {m.certificate.notAfter !== null && (
        <p class="muted small">
          {t.monitoring.certificate}: {formatDateTime(m.certificate.notAfter, locale)}
        </p>
      )}
      <SummaryTable detail={detail} />
      <p class="muted small">{t.monitoring.coverageNote}</p>
      <AvailabilityChart
        rollups={history.rollups}
        from={range.from}
        to={range.to}
        summary={`${t.monitoring.availability} ${t.monitoring.week}: ${formatPercent(week.availability, locale, t.monitoring.noData)}; ${t.monitoring.coverage}: ${formatPercent(week.coverage, locale, t.monitoring.noData)}`}
      />

      <section aria-labelledby="incidents">
        <h2 id="incidents">{t.monitoring.incidents}</h2>
        {history.incidents.length === 0 ? (
          <p>{t.monitoring.noIncidents}</p>
        ) : (
          <ul class="plain-list">
            {history.incidents.map((i) => (
              <li key={i.id}>
                {formatDateTime(i.openedAt, locale)} –{' '}
                {i.resolvedAt === null
                  ? t.monitoring.ongoing
                  : formatDateTime(i.resolvedAt, locale)}{' '}
                <span class="mono small">{i.firstError}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="maintenance" class="panel">
        <h2 id="maintenance">{t.monitoring.maintenance}</h2>
        <ul class="plain-list">
          {history.maintenance.map((w) => (
            <li key={w.id}>
              {formatDateTime(w.startsAt, locale)} – {formatDateTime(w.endsAt, locale)} {w.note}
            </li>
          ))}
        </ul>
        <form onSubmit={(e) => void addWindow(e)} class="inline-form">
          <div class="field">
            <label for="w-start">{t.monitoring.from}</label>
            <input
              id="w-start"
              type="datetime-local"
              required
              value={windowForm.startsAt}
              onInput={(e) => setWindowForm({ ...windowForm, startsAt: e.currentTarget.value })}
            />
          </div>
          <div class="field">
            <label for="w-end">{t.monitoring.to}</label>
            <input
              id="w-end"
              type="datetime-local"
              required
              value={windowForm.endsAt}
              onInput={(e) => setWindowForm({ ...windowForm, endsAt: e.currentTarget.value })}
            />
          </div>
          <div class="field">
            <label for="w-note">{t.monitoring.note}</label>
            <input
              id="w-note"
              maxLength={500}
              value={windowForm.note}
              onInput={(e) => setWindowForm({ ...windowForm, note: e.currentTarget.value })}
            />
          </div>
          <button type="submit">{t.monitoring.addWindow}</button>
        </form>
      </section>

      <section aria-labelledby="events" class="panel">
        <h2 id="events">{t.monitoring.events}</h2>
        <ul class="plain-list">
          {history.events.map((ev) => (
            <li key={ev.id}>
              {formatDateTime(ev.at, locale)} · {t.monitoring.kinds[ev.kind] ?? ev.kind} {ev.note}
            </li>
          ))}
        </ul>
        <form onSubmit={(e) => void addEvent(e)} class="inline-form">
          <div class="field">
            <label for="e-kind">{t.monitoring.kind}</label>
            <select
              id="e-kind"
              value={event.kind}
              onChange={(e) => setEvent({ ...event, kind: e.currentTarget.value })}
            >
              {Object.entries(t.monitoring.kinds).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div class="field">
            <label for="e-note">{t.monitoring.note}</label>
            <input
              id="e-note"
              maxLength={500}
              value={event.note}
              onInput={(e) => setEvent({ ...event, note: e.currentTarget.value })}
            />
          </div>
          <button type="submit">{t.monitoring.addEvent}</button>
        </form>
      </section>

      <div class="actions">
        <button type="button" class="button-secondary" onClick={() => void exportCsv()}>
          {t.monitoring.exportCsv}
        </button>
        <button type="button" class="button-danger" onClick={() => void remove()}>
          {t.monitoring.delete}
        </button>
      </div>
    </>
  );
}
