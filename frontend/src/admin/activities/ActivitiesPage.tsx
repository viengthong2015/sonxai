/**
 * Activities: the list of school activities (photos, videos and their stories), and the
 * Categories tab. Each activity is published on its own; see ActivityEditor.
 */
import { useMutation } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { errorMessage } from '../../lib/api';
import { pickLocalized, SOURCE_LANG } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import { Badge, EmptyState, ErrorBlock, LoadingBlock, PageTitle, Spinner } from '../components/ui';
import { useAdminI18n, useAT } from '../i18n';
import { useCan } from '../permissions';
import { CategoriesManager } from './CategoriesManager';
import { createActivity, imageUrl, useActivities, useCategories, useRefreshActivities } from './api';

export function ActivitiesPage() {
  const at = useAT();
  const can = useCan();
  const toast = useToast();
  const navigate = useNavigate();
  const refresh = useRefreshActivities();
  const { locale } = useAdminI18n();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'categories' ? 'categories' : 'list';
  const q = useActivities();
  const cats = useCategories();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');

  const create = useMutation({
    mutationFn: () => createActivity(at('New activity')),
    onSuccess: (a) => {
      refresh();
      navigate(`/admin/activities/${a.id}`);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const dateFmt = useMemo(() => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }), [locale]);
  const catName = (id: number | null) => {
    const c = cats.data?.find((x) => x.id === id);
    return c ? pickLocalized(c.name, SOURCE_LANG) : '';
  };
  const s = search.trim().toLowerCase();
  const rows = (q.data ?? []).filter(
    (a) => (!category || String(a.category_id ?? '') === category) && (!s || pickLocalized(a.title, SOURCE_LANG).toLowerCase().includes(s)),
  );

  return (
    <>
      <PageTitle
        title={at('Activities')}
        subtitle={at('School events and activities with photos, videos and their stories. Each activity is published on its own.')}
        actions={
          can('activities.create') && (
            <button className="btn-primary" onClick={() => create.mutate()} disabled={create.isPending}>
              {create.isPending ? <Spinner className="w-4 h-4" /> : <i className="fa-solid fa-plus" />} {at('New activity')}
            </button>
          )
        }
      />

      <div className="flex gap-1 bg-slate-100 p-1 rounded-xl mb-5 w-fit" role="tablist" aria-label={at('Activities')}>
        {(
          [
            ['list', at('Activities')],
            ['categories', at('Categories')],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setParams(id === 'list' ? {} : { tab: id }, { replace: true })}
            className={`px-4 py-1.5 rounded-lg text-sm font-semibold ${tab === id ? 'bg-white shadow-sm text-brand-800' : 'text-slate-500 hover:text-slate-800'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'categories' ? (
        <CategoriesManager />
      ) : q.isPending ? (
        <LoadingBlock />
      ) : q.isError ? (
        <ErrorBlock message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : q.data.length === 0 ? (
        <EmptyState
          icon="fa-solid fa-camera-retro"
          title={at('No activities yet')}
          text={at('Add your first activity: give it a title and date, then add its photos and story.')}
          action={can('activities.create') ? <button className="btn-primary" onClick={() => create.mutate()}><i className="fa-solid fa-plus" /> {at('New activity')}</button> : undefined}
        />
      ) : (
        <section className="card">
          <div className="px-4 py-3 flex flex-wrap gap-3 border-b border-slate-100">
            <div className="relative flex-1 min-w-[200px]">
              <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm" />
              <input className="input !pl-10" placeholder={at('Search activities…')} value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <select className="input !w-auto" value={category} onChange={(e) => setCategory(e.target.value)} aria-label={at('Category')}>
              <option value="">{at('All categories')}</option>
              {cats.data?.map((c) => (
                <option key={c.id} value={c.id}>{pickLocalized(c.name, SOURCE_LANG)}</option>
              ))}
            </select>
          </div>
          <ul className="divide-y divide-slate-100">
            {rows.map((a) => (
              <li key={a.id}>
                <Link to={`/admin/activities/${a.id}`} className="flex items-center gap-4 px-4 py-3 hover:bg-slate-50">
                  <span className="w-20 h-14 rounded-lg overflow-hidden bg-slate-100 shrink-0 flex items-center justify-center">
                    {a.cover_image_id ? <img src={imageUrl(a.cover_image_id)} alt="" className="w-full h-full object-cover" loading="lazy" /> : <i className="fa-regular fa-image text-slate-300 text-xl" />}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-slate-900 truncate">{pickLocalized(a.title, SOURCE_LANG)}</span>
                      {a.is_published ? <Badge tone="green">{at('Published')}</Badge> : <Badge tone="amber">{at('Draft')}</Badge>}
                    </span>
                    <span className="block text-xs text-slate-500 mt-0.5">
                      {dateFmt.format(new Date(`${a.activity_date}T00:00:00`))}
                      {catName(a.category_id) && ` · ${catName(a.category_id)}`}
                    </span>
                  </span>
                  <span className="hidden sm:flex items-center gap-3 text-xs text-slate-500 tabular-nums">
                    <span title={at('Photos')}><i className="fa-regular fa-image mr-1" />{a.photo_count}</span>
                    <span title={at('Videos')}><i className="fa-solid fa-video mr-1" />{a.video_count}</span>
                  </span>
                  <i className="fa-solid fa-chevron-right text-xs text-slate-300" />
                </Link>
              </li>
            ))}
            {rows.length === 0 && <li className="px-4 py-8 text-center text-sm text-slate-500">{at('No activities match your search.')}</li>}
          </ul>
        </section>
      )}
    </>
  );
}
