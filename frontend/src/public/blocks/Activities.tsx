/**
 * Activities block: school activities as exercise-book cards.
 *  - latest3 / latest6: a strip of the newest activities (e.g. on the home page).
 *  - all: every activity grouped by month, with category, photo/video and school-year filters
 *    (kept in the address so a filtered view can be shared) and "Show more".
 */
import { useSearchParams } from 'react-router-dom';
import { spineClass } from '../../lib/colors';
import { useLang } from '../../lib/i18n';
import type { ActivityCard as Card, BlockData } from '../../lib/types';
import { ActivityCard } from '../activities/ActivityCard';
import { safeLocale, schoolYearLabel, useActivityPages, useLatestActivities, type ActivityFilters } from '../activities/useActivities';
import { SectionHeading } from './SectionHeading';

function Grid({ items }: { items: Card[] }) {
  return (
    <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-10 pt-2">
      {items.map((a) => (
        <li key={a.slug}>
          <ActivityCard activity={a} />
        </li>
      ))}
    </ul>
  );
}

function Latest({ limit, category }: { limit: 3 | 6; category?: string }) {
  const q = useLatestActivities(limit, category);
  const { ui } = useLang();
  if (q.isPending) return <div className="h-40" aria-busy="true" />;
  if (!q.data?.items.length) return <p className="text-ink-soft">{ui('act_none')}</p>;
  return <Grid items={q.data.items} />;
}

function AllActivities({ fixedCategory }: { fixedCategory?: string }) {
  const { t, ui, lang } = useLang();
  const [params, setParams] = useSearchParams();
  const filters: ActivityFilters = {
    category: fixedCategory || params.get('category') || undefined,
    type: (params.get('type') as ActivityFilters['type']) || 'all',
    year: params.get('year') || undefined,
  };
  const q = useActivityPages(filters);
  const first = q.data?.pages[0];
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const locale = safeLocale(lang);
  const monthFmt = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  // Group by month for the ruled-paper month headings.
  const groups: { key: string; label: string; items: Card[] }[] = [];
  for (const a of items) {
    const key = a.date.slice(0, 7);
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) {
      g = { key, label: monthFmt.format(new Date(`${key}-01T00:00:00`)), items: [] };
      groups.push(g);
    }
    g.items.push(a);
  }

  const chip = (active: boolean) =>
    `inline-flex items-center gap-2 whitespace-nowrap rounded-full border px-4 py-2 text-sm font-bold transition-colors ${
      active ? 'bg-lapis-700 border-lapis-700 text-white' : 'bg-white border-rule text-ink hover:border-lapis-300'
    }`;

  return (
    <>
      {/* One filter row above everything it scopes */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-3 mb-10">
        {!fixedCategory && first && first.categories.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1 -mx-5 px-5 sm:mx-0 sm:px-0 sm:flex-wrap" role="group" aria-label={ui('act_all')}>
            <button type="button" className={chip(!filters.category)} aria-pressed={!filters.category} onClick={() => setFilter('category', '')}>
              {ui('act_all')}
            </button>
            {first.categories.map((c) => (
              <button key={c.id} type="button" className={chip(filters.category === String(c.id))} aria-pressed={filters.category === String(c.id)} onClick={() => setFilter('category', String(c.id))}>
                <span className={`w-2.5 h-2.5 rounded-full ${spineClass(c.color)}`} aria-hidden="true" />
                {t(c.name)}
              </button>
            ))}
          </div>
        )}
        <div className="flex gap-2 lg:ml-auto">
          <select className="rounded-full border border-rule bg-white px-4 py-2 text-sm font-bold text-ink" value={filters.type} onChange={(e) => setFilter('type', e.target.value === 'all' ? '' : e.target.value)} aria-label={ui('act_all_media')}>
            <option value="all">{ui('act_all_media')}</option>
            <option value="photo">{ui('act_photos')}</option>
            <option value="video">{ui('act_videos')}</option>
          </select>
          {first && first.years.length > 1 && (
            <select className="rounded-full border border-rule bg-white px-4 py-2 text-sm font-bold text-ink" value={filters.year ?? ''} onChange={(e) => setFilter('year', e.target.value)} aria-label={ui('act_all_years')}>
              <option value="">{ui('act_all_years')}</option>
              {first.years.map((y) => <option key={y} value={y}>{schoolYearLabel(y)}</option>)}
            </select>
          )}
        </div>
      </div>

      <div className={`transition-opacity ${q.isPlaceholderData ? 'opacity-60' : ''}`}>
        {q.isPending ? (
          <div className="h-40" aria-busy="true" />
        ) : items.length === 0 ? (
          <p className="text-ink-soft">{filters.category || filters.year || filters.type !== 'all' ? ui('act_none_filtered') : ui('act_none')}</p>
        ) : (
          groups.map((g) => (
            <section key={g.key} className="mb-14 last:mb-0" aria-label={g.label}>
              <h3 className="text-2xl text-ink mb-6 flex items-center gap-4">
                <span className="whitespace-nowrap">{g.label}</span>
                <span className="flex-1 h-px bg-rule" aria-hidden="true" />
              </h3>
              <Grid items={g.items} />
            </section>
          ))
        )}
        {q.hasNextPage && (
          <div className="mt-12 text-center">
            <button type="button" className="btn-apply" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
              {ui('act_more')}
            </button>
          </div>
        )}
      </div>
    </>
  );
}

export function Activities({ data }: { data: BlockData }) {
  const show: string = data.show || 'latest3';
  const category = data.category ? String(data.category) : undefined;
  return (
    <section className={`py-16 lg:py-24 ${data.background === 'white' ? 'bg-white' : 'bg-mist'}`}>
      <div className="max-w-7xl mx-auto px-5 sm:px-8">
        <SectionHeading eyebrow={data.eyebrow} title={data.title} subtitle={data.subtitle} />
        {show === 'all' ? <AllActivities fixedCategory={category} /> : <Latest limit={show === 'latest6' ? 6 : 3} category={category} />}
      </div>
    </section>
  );
}
