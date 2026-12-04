import { useEffect, useState } from 'preact/hooks';
import type { Report } from '@site-doctor/core';
import { ApiError, fetchReport } from '../api.js';
import { ReportView } from '../components/report.js';
import { useI18n } from '../i18n.js';

export function StoredReportView({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const [state, setState] = useState<{ report: Report } | { error: string } | null>(null);

  useEffect(() => {
    let current = true;
    fetchReport(id, locale)
      .then((report) => current && setState({ report }))
      .catch(
        (error: unknown) =>
          current &&
          setState({
            error:
              error instanceof ApiError && error.status === 404
                ? t.report.notFound
                : t.scan.network,
          }),
      );
    return () => {
      current = false;
    };
  }, [id, locale, t]);

  if (state === null) return <p aria-busy="true">{t.report.loading}</p>;
  if ('error' in state) {
    return (
      <>
        <h1 tabIndex={-1}>{t.report.notFound}</h1>
        <p class="notice notice-warn">{state.error}</p>
      </>
    );
  }
  return (
    <>
      <h1 tabIndex={-1} class="visually-hidden">
        {t.report.title(state.report.target.hostname)}
      </h1>
      <ReportView report={state.report} storedAs={id} />
    </>
  );
}
