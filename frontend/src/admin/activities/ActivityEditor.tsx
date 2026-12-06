/**
 * Edit one activity: details (title, date, category, summary, story), settings (Draft /
 * Published, parents' consent, layout) and its photos and videos.
 * Text is written in English here; other languages are done in Translations → Content translate.
 */
import { useMutation } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessage } from '../../lib/api';
import { pickLocalized, SOURCE_LANG } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import type { ActivityLayout, AdminActivity } from '../../lib/types';
import { RichTextEditor } from '../components/RichTextEditor';
import { Badge, ErrorBlock, LoadingBlock, Spinner, Toggle, useConfirm } from '../components/ui';
import { msg, useAT } from '../i18n';
import { useCan } from '../permissions';
import { deleteActivity, saveActivity, useActivity, useCategories, useRefreshActivities } from './api';
import { MediaManager } from './MediaManager';

export const LAYOUTS: { id: ActivityLayout; name: string; text: string }[] = [
  { id: 'gallery', name: msg('Gallery'), text: msg('A grid of photos; captions show in the viewer. Best for many photos.') },
  { id: 'story', name: msg('Photo story'), text: msg('Photos and their stories alternate down the page. Best for a few photos with text.') },
  { id: 'highlight', name: msg('Highlight'), text: msg('One large photo beside the story, the rest in a grid below.') },
  { id: 'slideshow', name: msg('Slideshow'), text: msg('One big photo at a time with its caption, swipe to the next.') },
];

/** A tiny drawing of each layout for the picker. */
function LayoutSketch({ id }: { id: ActivityLayout }) {
  const box = 'bg-slate-300 rounded-[2px]';
  const line = 'bg-slate-200 rounded-full h-1';
  if (id === 'gallery')
    return (
      <div className="grid grid-cols-3 gap-0.5 w-full h-full">
        {Array.from({ length: 6 }, (_, i) => <span key={i} className={box} />)}
      </div>
    );
  if (id === 'story')
    return (
      <div className="flex flex-col gap-1 w-full h-full">
        {[0, 1].map((r) => (
          <div key={r} className={`flex gap-1 flex-1 ${r ? 'flex-row-reverse' : ''}`}>
            <span className={`${box} w-1/2`} />
            <span className="flex-1 flex flex-col gap-0.5 justify-center"><span className={line} /><span className={`${line} w-2/3`} /></span>
          </div>
        ))}
      </div>
    );
  if (id === 'highlight')
    return (
      <div className="flex flex-col gap-0.5 w-full h-full">
        <div className="flex gap-1 flex-[2]"><span className={`${box} w-2/3`} /><span className="flex-1 flex flex-col gap-0.5 justify-center"><span className={line} /><span className={line} /></span></div>
        <div className="grid grid-cols-4 gap-0.5 flex-1">{Array.from({ length: 4 }, (_, i) => <span key={i} className={box} />)}</div>
      </div>
    );
  return (
    <div className="flex flex-col gap-0.5 w-full h-full">
      <span className={`${box} flex-[3]`} />
      <div className="grid grid-cols-5 gap-0.5 flex-1">{Array.from({ length: 5 }, (_, i) => <span key={i} className={box} />)}</div>
    </div>
  );
}

interface Form {
  title: string;
  activity_date: string;
  category_id: number | null;
  summary: string;
  story: string;
  layout: ActivityLayout;
  consent_confirmed: boolean;
  is_published: boolean;
}

const toForm = (a: AdminActivity): Form => ({
  title: a.title[SOURCE_LANG] ?? '',
  activity_date: a.activity_date,
  category_id: a.category_id,
  summary: a.summary[SOURCE_LANG] ?? '',
  story: a.story_html[SOURCE_LANG] ?? '',
  layout: a.layout,
  consent_confirmed: a.consent_confirmed,
  is_published: a.is_published,
});

export function ActivityEditor() {
  const can = useCan();
  const { id } = useParams();
  const activityId = Number(id);
  const at = useAT();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const refresh = useRefreshActivities();
  const q = useActivity(activityId);
  const cats = useCategories();
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Load the form once per activity; later refetches (after photo uploads) keep unsaved edits.
  useEffect(() => {
    if (q.data && (!form || q.data.id !== activityId)) setForm(toForm(q.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data?.id]);

  const saved = useMemo(() => (q.data ? toForm(q.data) : null), [q.data]);
  const dirty = !!form && !!saved && JSON.stringify(form) !== JSON.stringify(saved);
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const save = useMutation({
    mutationFn: (f: Form) => {
      const a = q.data!;
      return saveActivity(a.id, {
        title: { ...a.title, [SOURCE_LANG]: f.title },
        summary: { ...a.summary, [SOURCE_LANG]: f.summary },
        story_html: { ...a.story_html, [SOURCE_LANG]: f.story },
        activity_date: f.activity_date,
        category_id: f.category_id,
        layout: f.layout,
        consent_confirmed: f.consent_confirmed,
        is_published: f.is_published,
      });
    },
    onSuccess: (a) => {
      setError(null);
      setForm(toForm(a));
      refresh(a.id);
      toast(a.is_published ? at('Saved. The activity is live on the website.') : at('Saved as a draft. Visitors cannot see it yet.'));
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const remove = useMutation({
    mutationFn: () => deleteActivity(activityId),
    onSuccess: () => {
      refresh();
      toast(at('Activity deleted'));
      navigate('/admin/activities');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  if (q.isPending || (!form && !q.isError)) return <LoadingBlock />;
  if (q.isError || !form) return <ErrorBlock message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const a = q.data;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });

  return (
    <>
      <div className="mb-6">
        <Link to="/admin/activities" className="text-sm font-semibold text-slate-500 hover:text-brand-700">
          <i className="fa-solid fa-arrow-left mr-1.5" /> {at('All activities')}
        </Link>
        <div className="mt-3 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight truncate">{form.title || at('New activity')}</h1>
              {a.is_published ? <Badge tone="green">{at('Published')}</Badge> : <Badge tone="amber">{at('Draft')}</Badge>}
              {dirty && <Badge tone="sky">{at('Unsaved')}</Badge>}
            </div>
            <p className="text-sm text-slate-500 mt-1">/activities/{a.slug}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a href={`/admin/preview/activities/${a.id}`} target="_blank" rel="noopener" className="btn-secondary"><i className="fa-solid fa-eye" /> {at('Preview')}</a>
            {can('activities.edit') && <button className="btn-primary" disabled={!dirty || save.isPending} onClick={() => save.mutate(form)}>
              {save.isPending ? <Spinner className="w-4 h-4" /> : <i className="fa-solid fa-floppy-disk" />} {at('Save')}
            </button>}
          </div>
        </div>
      </div>

      {error && (
        <div className="mb-5 rounded-xl bg-rose-50 border border-rose-100 px-4 py-3 text-sm text-rose-800" role="alert">
          <i className="fa-solid fa-circle-exclamation mr-2" />{error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-6 items-start mb-6">
        {/* Details */}
        <section className="card p-5 space-y-4">
          <h2 className="font-bold text-slate-900">{at('Details')}</h2>
          <div>
            <label className="label" htmlFor="act-title">{at('Title')}</label>
            <input id="act-title" className="input" maxLength={300} value={form.title} onChange={(e) => set('title', e.target.value)} placeholder={at('e.g. Sports day 2026')} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label" htmlFor="act-date">{at('Date')}</label>
              <input id="act-date" type="date" className="input" value={form.activity_date} onChange={(e) => set('activity_date', e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="act-cat">{at('Category')}</label>
              <select id="act-cat" className="input" value={form.category_id ?? ''} onChange={(e) => set('category_id', e.target.value ? Number(e.target.value) : null)}>
                <option value="">{at('No category')}</option>
                {cats.data?.map((c) => <option key={c.id} value={c.id}>{pickLocalized(c.name, SOURCE_LANG)}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="label" htmlFor="act-summary">{at('Summary')}</label>
            <textarea id="act-summary" className="input min-h-[72px]" maxLength={300} rows={2} value={form.summary} onChange={(e) => set('summary', e.target.value)} placeholder={at('One or two sentences shown on the activity card.')} />
          </div>
          <div>
            <span className="label">{at('Story')}</span>
            <RichTextEditor value={form.story} onChange={(v) => set('story', v)} placeholder={at('What happened? Who took part? What did the students learn?')} />
          </div>
          <p className="text-xs text-slate-500"><i className="fa-solid fa-language mr-1" />{at('Write in English here. Other languages: Translations → Content translate → Activities.')}</p>
        </section>

        {/* Settings */}
        <section className="card p-5 space-y-5">
          <h2 className="font-bold text-slate-900">{at('Settings')}</h2>
          <div>
            <span className="label">{at('Status')}</span>
            <div className="inline-flex gap-1 bg-slate-100 p-1 rounded-lg" role="radiogroup" aria-label={at('Status')}>
              {([false, true] as const).map((pub) => (
                <button
                  key={String(pub)}
                  type="button"
                  role="radio"
                  aria-checked={form.is_published === pub}
                  onClick={() => set('is_published', pub)}
                  className={`px-3 py-1 rounded-md text-sm font-semibold ${form.is_published === pub ? 'bg-white shadow-sm text-brand-800' : 'text-slate-500'}`}
                >
                  {pub ? at('Published') : at('Draft')}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500 mt-1.5">{at('Published activities and their changes show on the website as soon as you save.')}</p>
          </div>
          <div className="rounded-xl bg-amber-50 border border-amber-100 p-3">
            <Toggle checked={form.consent_confirmed} onChange={(v) => set('consent_confirmed', v)} label={<span className="text-sm text-amber-900">{at('Parents agreed to these photos being published')}</span>} />
            <p className="text-xs text-amber-800 mt-1.5">{at('Required before publishing. Do not write children’s full names in captions.')}</p>
          </div>
          <div>
            <span className="label">{at('Layout')}</span>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={at('Layout')}>
              {LAYOUTS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  role="radio"
                  aria-checked={form.layout === l.id}
                  title={at(l.text)}
                  onClick={() => set('layout', l.id)}
                  className={`rounded-xl border p-2 text-left transition ${form.layout === l.id ? 'border-brand-600 bg-brand-50 ring-2 ring-brand-500/20' : 'border-slate-200 hover:border-slate-300'}`}
                >
                  <span className="block h-12 mb-1.5"><LayoutSketch id={l.id} /></span>
                  <span className="block text-xs font-semibold text-slate-800">{at(l.name)}</span>
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500 mt-1.5">{at(LAYOUTS.find((l) => l.id === form.layout)!.text)}</p>
          </div>
          {can('activities.delete') && <button
            className="text-sm font-semibold text-rose-600 hover:underline"
            disabled={remove.isPending}
            onClick={async () => {
              const ok = await confirm({
                title: at('Delete this activity?'),
                message: at('Its photos are deleted too. This cannot be undone.'),
                confirmLabel: at('Delete'),
                danger: true,
              });
              if (ok) remove.mutate();
            }}
          >
            <i className="fa-solid fa-trash mr-1.5" />{at('Delete activity')}
          </button>}
        </section>
      </div>

      {can('activities.edit') ? (
        <MediaManager activity={a} />
      ) : (
        <p className="mt-6 text-sm text-slate-500"><i className="fa-solid fa-lock mr-1.5" />{at('Your role can view this activity but not change it. Use Preview to see its photos and videos.')}</p>
      )}
    </>
  );
}
