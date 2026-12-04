import { formatDateTime, formatPercent, useI18n } from '../i18n.js';

export interface HourBucket {
  hour: string;
  up: number;
  down: number;
  unknown: number;
  maintenance: number;
}

const HOUR = 3_600_000;

/**
 * One bar per hour: its height is the share of judged checks that were up. Hours with no
 * verdict (only unknown or maintenance probes, or none at all) are drawn as a low grey mark,
 * so a gap in measurement never looks like an outage. The same data is offered as a table.
 */
export function AvailabilityChart({
  rollups,
  from,
  to,
  summary,
}: {
  rollups: HourBucket[];
  from: number;
  to: number;
  summary: string;
}) {
  const { t, locale } = useI18n();
  const byHour = new Map(rollups.map((r) => [Date.parse(r.hour), r]));
  const start = Math.floor(from / HOUR) * HOUR;
  const hours: { at: number; bucket: HourBucket | undefined }[] = [];
  for (let at = start; at < to; at += HOUR) hours.push({ at, bucket: byHour.get(at) });
  const width = hours.length;

  return (
    <figure class="chart">
      <figcaption>{t.monitoring.hourly}</figcaption>
      <svg
        viewBox={`0 0 ${width} 40`}
        preserveAspectRatio="none"
        class="chart-svg"
        role="img"
        aria-label={summary}
      >
        {hours.map(({ at, bucket }, i) => {
          const judged = (bucket?.up ?? 0) + (bucket?.down ?? 0);
          if (judged === 0)
            return (
              <rect
                key={at}
                x={i + 0.1}
                y={36}
                width={0.8}
                height={4}
                class={bucket?.maintenance ? 'bar-maintenance' : 'bar-empty'}
              />
            );
          const ratio = (bucket?.up ?? 0) / judged;
          return (
            <g key={at}>
              <rect
                x={i + 0.1}
                y={40 - 40 * ratio}
                width={0.8}
                height={40 * ratio}
                class="bar-up"
              />
              {ratio < 1 && (
                <rect x={i + 0.1} y={0} width={0.8} height={40 * (1 - ratio)} class="bar-down" />
              )}
            </g>
          );
        })}
      </svg>
      <details>
        <summary>{t.monitoring.chartTable}</summary>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">{t.monitoring.hour}</th>
                <th scope="col" class="num">
                  {t.monitoring.up}
                </th>
                <th scope="col" class="num">
                  {t.monitoring.down}
                </th>
                <th scope="col" class="num">
                  {t.monitoring.unknownProbes}
                </th>
                <th scope="col" class="num">
                  {t.monitoring.inMaintenance}
                </th>
                <th scope="col" class="num">
                  {t.monitoring.availability}
                </th>
              </tr>
            </thead>
            <tbody>
              {rollups.map((r) => (
                <tr key={r.hour}>
                  <td>{formatDateTime(r.hour, locale)}</td>
                  <td class="num">{r.up}</td>
                  <td class="num">{r.down}</td>
                  <td class="num">{r.unknown}</td>
                  <td class="num">{r.maintenance}</td>
                  <td class="num">
                    {formatPercent(
                      r.up + r.down === 0 ? null : r.up / (r.up + r.down),
                      locale,
                      '—',
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
