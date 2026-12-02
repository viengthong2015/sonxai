/**
 * Visitor statistics: how many people visit the public website.
 *
 * Periods: Today (per hour), Last 7 days and Last 30 days (per day). One filter row scopes
 * everything below it: summary cards, the column chart (one measure at a time, never two
 * scales), the table of counts and the most visited pages.
 * Counting is privacy-friendly (backend/app/visits.py): a visitor is counted once per day.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../lib/api';
import { pickLocalized, SOURCE_LANG } from '../lib/i18n';
import type { Menu } from '../lib/types';
import { ErrorBlock, LoadingBlock, PageTitle } from './components/ui';
import { useAdminI18n, useAT, type AT } from './i18n';
import { useActivities } from './activities/api';

type Period = 'today' | '7d' | '30d';
type Measure = 'visitors' | 'pageviews';

interface Counts {
  visitors: number;
  pageviews: number;
}
interface Bucket extends Counts {
  key: string; // "HH:00" or "YYYY-MM-DD"
}
export interface VisitorStats {
  period: Period;
  granularity: 'hour' | 'day';
  utc_offset_hours: number;
  today: string;
  today_totals: Counts;
  totals: Counts;
  previous: Counts;
  series: Bucket[];
  top_pages: (Counts & { path: string })[];
}

/** The series colour: brand blue 500 (validated: lightness band, chroma, ≥ 3:1 on white). */
const SERIES = '#3355C4';
const GRID = '#E2E8F0'; // slate-200: one step off the white card
const TRACK = '#EEF2FB'; // lapis-50: meter track, same ramp as the series

export function useVisitorStats(period: Period) {
  return useQuery({
    queryKey: ['visitor-stats', period],
    queryFn: () => api.get<VisitorStats>(`/admin/stats?period=${period}`),
    placeholderData: keepPreviousData,
    refetchInterval: period === 'today' ? 60_000 : false,
  });
}

/* ---------------------------------------------------------------- formatting */
function useFormat() {
  const { locale } = useAdminI18n();
  return useMemo(() => {
    const num = new Intl.NumberFormat(locale);
    const parse = (key: string) => {
      const [y, m, d] = key.split('-').map(Number);
      return new Date(y, m - 1, d);
    };
    const dayShort = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
    const dayLong = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' });
    return {
      n: (v: number) => num.format(v),
      dayShort: (key: string) => dayShort.format(parse(key)),
      dayLong: (key: string) => dayLong.format(parse(key)),
      weekday: (key: string) => weekday.format(parse(key)),
    };
  }, [locale]);
}

function deltaText(at: AT, now: number, before: number): { icon: string; text: string } | null {
  if (before === 0 && now === 0) return null;
  if (before === 0) return { icon: 'fa-solid fa-arrow-up', text: at('new') };
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return { icon: 'fa-solid fa-equals', text: '0%' };
  return { icon: pct > 0 ? 'fa-solid fa-arrow-up' : 'fa-solid fa-arrow-down', text: `${pct > 0 ? '+' : ''}${pct}%` };
}

/* ---------------------------------------------------------------- stat tile */
function StatTile({ icon, label, value, sub, delta }: { icon: string; label: string; value: string; sub?: string; delta?: { icon: string; text: string; vs: string } | null }) {
  return (
    <div className="card p-5">
      <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wider">
        <i className={`${icon} text-brand-600`} /> {label}
      </div>
      <div className="mt-2 text-3xl font-extrabold text-slate-900 tabular-nums leading-tight">{value}</div>
      {delta && (
        <div className="mt-1 text-xs text-slate-600">
          <i className={`${delta.icon} mr-1`} />
          <span className="font-semibold">{delta.text}</span> <span className="text-slate-500">{delta.vs}</span>
        </div>
      )}
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

/* ---------------------------------------------------------------- column chart */
function niceScale(max: number): { top: number; ticks: number[] } {
  if (max <= 0) return { top: 4, ticks: [0, 1, 2, 3, 4] };
  const rough = max / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= rough) ?? 10 * pow;
  const stepInt = Math.max(1, Math.round(step));
  const top = Math.ceil(max / stepInt) * stepInt;
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += stepInt) ticks.push(v);
  return { top, ticks };
}

/** Column with a 4px rounded data end and a square base. */
function columnPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}A${r},${r} 0 0 1 ${x + r},${y}H${x + w - r}A${r},${r} 0 0 1 ${x + w},${y + r}V${y + h}Z`;
}

interface ChartPoint {
  key: string;
  axisLabel: string;
  title: string;
  value: number;
  visitors: number;
  pageviews: number;
}

function ColumnChart({ points, measure, labelEvery, ariaLabel }: { points: ChartPoint[]; measure: Measure; labelEvery: number; ariaLabel: string }) {
  const at = useAT();
  const f = useFormat();
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const H = 260;
  const m = { top: 22, right: 8, bottom: 28, left: 40 };
  const innerW = Math.max(10, width - m.left - m.right);
  const innerH = H - m.top - m.bottom;
  const max = Math.max(0, ...points.map((p) => p.value));
  const { top, ticks } = niceScale(max);
  const band = innerW / Math.max(1, points.length);
  const barW = Math.max(2, Math.min(24, band - 4));
  const y = (v: number) => m.top + innerH - (v / top) * innerH;
  const maxIndex = max > 0 ? points.findIndex((p) => p.value === max) : -1;
  const act = active !== null ? points[active] : null;

  return (
    <div ref={boxRef} className="relative" onMouseLeave={() => setActive(null)}>
      <svg width={width} height={H} role="img" aria-label={ariaLabel} className="block select-none">
        {/* gridlines and y ticks: hairline, solid, recessive */}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.left} x2={width - m.right} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} shapeRendering="crispEdges" />
            <text x={m.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-slate-400" fontSize={11}>
              {f.n(t)}
            </text>
          </g>
        ))}
        {points.map((p, i) => {
          const cx = m.left + band * i + band / 2;
          const h = (p.value / top) * innerH;
          return (
            <g key={p.key}>
              {p.value > 0 && (
                <path
                  d={columnPath(cx - barW / 2, y(p.value), barW, h)}
                  fill={SERIES}
                  style={{ filter: active === i ? 'brightness(1.18)' : undefined, transition: 'filter 120ms' }}
                />
              )}
              {/* direct label: the busiest bar only */}
              {i === maxIndex && (
                <text x={cx} y={y(p.value) - 6} textAnchor="middle" className="fill-slate-700" fontSize={11} fontWeight={700}>
                  {f.n(p.value)}
                </text>
              )}
              {i % labelEvery === 0 || i === points.length - 1 ? (
                <text x={cx} y={H - 8} textAnchor="middle" className="fill-slate-500" fontSize={11}>
                  {p.axisLabel}
                </text>
              ) : null}
              {/* hit target: the whole band, bigger than the mark; same on focus as on hover */}
              <rect
                x={m.left + band * i}
                y={m.top}
                width={band}
                height={innerH}
                fill="transparent"
                tabIndex={0}
                aria-label={`${p.title}: ${at('{n} visitors', { n: f.n(p.visitors) })}, ${at('{n} page views', { n: f.n(p.pageviews) })}`}
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                className="outline-none focus-visible:stroke-brand-600"
                strokeWidth={1}
              />
            </g>
          );
        })}
        {/* baseline */}
        <line x1={m.left} x2={width - m.right} y1={y(0)} y2={y(0)} stroke="#CBD5E1" strokeWidth={1} shapeRendering="crispEdges" />
      </svg>

      {act && active !== null && (
        <div
          className="pointer-events-none absolute z-10 rounded-xl bg-white shadow-lg border border-slate-200 px-3 py-2 text-xs whitespace-nowrap"
          style={{
            left: Math.min(Math.max(m.left + band * active + band / 2, 90), width - 90),
            top: Math.max(0, y(act.value) - 70),
            transform: 'translateX(-50%)',
          }}
        >
          <div className="text-slate-500 mb-1">{act.title}</div>
          <div className="flex items-center gap-2">
            <span className="inline-block w-3 h-0.5 rounded" style={{ background: measure === 'visitors' ? SERIES : '#94A3B8' }} />
            <span className="font-bold text-slate-900 tabular-nums">{f.n(act.visitors)}</span>
            <span className="text-slate-500">{at('visitors')}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-block w-3 h-0.5 rounded" style={{ background: measure === 'pageviews' ? SERIES : '#94A3B8' }} />
            <span className="font-bold text-slate-900 tabular-nums">{f.n(act.pageviews)}</span>
            <span className="text-slate-500">{at('page views')}</span>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- page */
export function StatsPage() {
  const at = useAT();
  const f = useFormat();
  const [params, setParams] = useSearchParams();
  const p = params.get('period');
  const period: Period = p === 'today' || p === '30d' ? p : '7d';
  const [measure, setMeasure] = useState<Measure>('visitors');
  const [showTable, setShowTable] = useState(false);
  const q = useVisitorStats(period);
  const menus = useQuery({ queryKey: ['menus'], queryFn: () => api.get<Menu[]>('/admin/menus') });

  const periods: { id: Period; label: string }[] = [
    { id: 'today', label: at('Today') },
    { id: '7d', label: at('Last 7 days') },
    { id: '30d', label: at('Last 30 days') },
  ];

  const activities = useActivities();
  const pageName = (path: string) => {
    if (path.startsWith('/activities/')) {
      const a = activities.data?.find((x) => `/activities/${x.slug}` === path);
      return a ? `${pickLocalized(a.title, SOURCE_LANG)} (${at('activity')})` : path;
    }
    const list = menus.data ?? [];
    const menu = path === '/' ? list.find((x) => x.is_home) : list.find((x) => `/${x.slug}` === path);
    return menu ? pickLocalized(menu.label, SOURCE_LANG) : path;
  };

  if (q.isPending) return <LoadingBlock />;
  if (q.isError) return <ErrorBlock message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const s = q.data;
  const hourly = s.granularity === 'hour';

  const points: ChartPoint[] = s.series.map((b) => ({
    key: b.key,
    axisLabel: hourly ? b.key.slice(0, 2) : s.period === '7d' ? `${f.weekday(b.key)} ${b.key.slice(8)}` : f.dayShort(b.key),
    title: hourly ? `${f.dayLong(s.today)} · ${b.key}` : f.dayLong(b.key),
    value: b[measure],
    visitors: b.visitors,
    pageviews: b.pageviews,
  }));
  const labelEvery = hourly ? 3 : s.period === '7d' ? 1 : 5;
  const busiest = s.series.reduce<Bucket | null>((best, b) => (b.visitors > (best?.visitors ?? 0) ? b : best), null);
  const days = s.series.length;
  const vs = hourly ? at('vs yesterday at this time') : at('vs the previous {n} days', { n: days });
  const empty = s.totals.pageviews === 0;
  const maxTop = Math.max(1, ...s.top_pages.map((t) => t.visitors));
  const periodLabel = periods.find((x) => x.id === period)!.label;

  return (
    <>
      <PageTitle
        title={at('Visitor statistics')}
        subtitle={at('How many people visit the public website. Each visitor is counted once per day; no personal data is stored.')}
      />

      {/* One filter row above everything it scopes */}
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <div className="inline-flex gap-1 bg-slate-100 p-1 rounded-xl" role="tablist" aria-label={at('Period')}>
          {periods.map((x) => (
            <button
              key={x.id}
              role="tab"
              aria-selected={period === x.id}
              onClick={() => setParams({ period: x.id }, { replace: true })}
              className={`px-4 py-1.5 rounded-lg text-sm font-semibold transition ${period === x.id ? 'bg-white shadow-sm text-brand-800' : 'text-slate-500 hover:text-slate-800'}`}
            >
              {x.label}
            </button>
          ))}
        </div>
        <span className="text-xs text-slate-500">
          {hourly ? at('Updated every minute. Times are school time (UTC+{n}).', { n: s.utc_offset_hours }) : at('Days are counted in school time (UTC+{n}).', { n: s.utc_offset_hours })}
        </span>
      </div>

      <div className={`transition-opacity ${q.isPlaceholderData ? 'opacity-60' : ''}`}>
        {/* Summary cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
          <StatTile icon="fa-solid fa-sun" label={at('Visitors today')} value={f.n(s.today_totals.visitors)} sub={at('{n} page views today', { n: f.n(s.today_totals.pageviews) })} />
          <StatTile
            icon="fa-solid fa-users"
            label={at('Visitors · {period}', { period: periodLabel })}
            value={f.n(s.totals.visitors)}
            delta={(() => {
              const d = deltaText(at, s.totals.visitors, s.previous.visitors);
              return d && { ...d, vs };
            })()}
          />
          <StatTile
            icon="fa-solid fa-file-lines"
            label={at('Page views · {period}', { period: periodLabel })}
            value={f.n(s.totals.pageviews)}
            delta={(() => {
              const d = deltaText(at, s.totals.pageviews, s.previous.pageviews);
              return d && { ...d, vs };
            })()}
          />
          {hourly ? (
            <StatTile
              icon="fa-solid fa-clock"
              label={at('Busiest hour')}
              value={busiest ? busiest.key : '–'}
              sub={busiest ? at('{n} visitors', { n: f.n(busiest.visitors) }) : at('No visits yet today')}
            />
          ) : (
            <StatTile
              icon="fa-solid fa-chart-simple"
              label={at('Average per day')}
              value={f.n(Math.round((s.totals.visitors / days) * 10) / 10)}
              sub={busiest ? at('Busiest: {day} ({n} visitors)', { day: f.dayShort(busiest.key), n: f.n(busiest.visitors) }) : undefined}
            />
          )}
        </div>

        {/* Trend chart */}
        <section className="card p-5 mb-6">
          <div className="flex flex-wrap items-center gap-3 mb-3">
            <div className="flex-1 min-w-[200px]">
              <h2 className="font-bold text-slate-900">
                {measure === 'visitors' ? (hourly ? at('Visitors per hour') : at('Visitors per day')) : hourly ? at('Page views per hour') : at('Page views per day')}
              </h2>
              <p className="text-xs text-slate-500">{at('Point at a column to see its numbers.')}</p>
            </div>
            <div className="inline-flex gap-1 bg-slate-100 p-1 rounded-lg text-xs font-semibold" role="group" aria-label={at('Show')}>
              {(['visitors', 'pageviews'] as const).map((x) => (
                <button
                  key={x}
                  onClick={() => setMeasure(x)}
                  aria-pressed={measure === x}
                  className={`px-3 py-1 rounded-md ${measure === x ? 'bg-white shadow-sm text-brand-800' : 'text-slate-500 hover:text-slate-800'}`}
                >
                  {x === 'visitors' ? at('Visitors') : at('Page views')}
                </button>
              ))}
            </div>
          </div>
          {empty && (
            <p className="mb-2 text-sm text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
              <i className="fa-solid fa-circle-info mr-1.5 text-slate-400" />
              {at('No visits recorded in this period yet. Counting starts when people open the public website.')}
            </p>
          )}
          <ColumnChart
            points={points}
            measure={measure}
            labelEvery={labelEvery}
            ariaLabel={at('{title}: {n} in total', {
              title: measure === 'visitors' ? at('Visitors') : at('Page views'),
              n: f.n(measure === 'visitors' ? s.totals.visitors : s.totals.pageviews),
            })}
          />

          {/* Table view: every number without hovering */}
          <button className="mt-3 text-sm font-semibold text-brand-700 hover:underline" onClick={() => setShowTable((v) => !v)} aria-expanded={showTable}>
            <i className={`fa-solid fa-chevron-right text-[10px] mr-1.5 transition-transform ${showTable ? 'rotate-90' : ''}`} />
            {hourly ? at('Hourly visitor counts') : at('Daily visitor counts')}
          </button>
          {showTable && (
            <div className="mt-2 max-h-80 overflow-y-auto rounded-xl border border-slate-100">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-500 text-xs uppercase tracking-wide sticky top-0">
                  <tr>
                    <th className="text-left font-semibold px-3 py-2">{hourly ? at('Hour') : at('Date')}</th>
                    <th className="text-right font-semibold px-3 py-2">{at('Visitors')}</th>
                    <th className="text-right font-semibold px-3 py-2">{at('Page views')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[...s.series].reverse().map((b) => (
                    <tr key={b.key}>
                      <td className="px-3 py-1.5 text-slate-700">{hourly ? b.key : f.dayLong(b.key)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums font-semibold text-slate-900">{f.n(b.visitors)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-700">{f.n(b.pageviews)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50">
                  <tr>
                    <td className="px-3 py-2 font-bold text-slate-900">{at('Total')}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-bold text-slate-900">{f.n(s.totals.visitors)}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-bold text-slate-900">{f.n(s.totals.pageviews)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>

        {/* Most visited pages: ranked meter list, one hue */}
        <section className="card p-5">
          <h2 className="font-bold text-slate-900 mb-3">{at('Most visited pages')}</h2>
          {s.top_pages.length === 0 ? (
            <p className="text-sm text-slate-500">{at('No visits recorded in this period yet. Counting starts when people open the public website.')}</p>
          ) : (
            <ul className="space-y-3">
              {s.top_pages.map((t) => (
                <li key={t.path} className="grid grid-cols-1 sm:grid-cols-[minmax(140px,220px)_1fr_auto] items-center gap-x-4 gap-y-1">
                  <span className="text-sm font-semibold text-slate-800 truncate" title={t.path}>{pageName(t.path)}</span>
                  <div className="h-2.5 rounded-full overflow-hidden" style={{ background: TRACK }}>
                    <div className="h-full rounded-full" style={{ width: `${(t.visitors / maxTop) * 100}%`, background: SERIES }} />
                  </div>
                  <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
                    <span className="font-bold text-slate-900">{f.n(t.visitors)}</span> {at('visitors')} · {f.n(t.pageviews)} {at('views')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <p className="mt-4 text-xs text-slate-500">
        {at('Visitors who use “Do Not Track”, search-engine robots and the admin preview are not counted.')}{' '}
        <Link to="/admin/help#help-stats" className="text-brand-700 hover:underline">{at('How visitors are counted')}</Link>
      </p>
    </>
  );
}
