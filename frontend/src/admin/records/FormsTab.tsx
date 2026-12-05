/**
 * Forms (datasets): what staff fill in for a person — once (Registration) or many times
 * (Health check). The builder arranges attributes in sections; the preview shows the real form.
 */
import { useMutation } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { pickLocalized, SOURCE_LANG } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import { Badge, EmptyState, ErrorBlock, LoadingBlock, Spinner, Toggle, useConfirm } from '../components/ui';
import { useAdminI18n, useAT } from '../i18n';
import { R, useAttributes, useDatasets, useOptionSets, usePersonTypes, useRefreshRecords, type Dataset, type DatasetSection } from './api';
import { TypeBadge } from './AttributesTab';
import { DynamicForm } from './DynamicForm';

interface Draft {
  id?: number;
  code: string;
  name: string;
  description: string;
  person_type_id: number;
  repeat: 'once' | 'many';
  is_active: boolean;
  sections: DatasetSection[];
  base?: Dataset;
}

function Builder({ draft: initial, onDone }: { draft: Draft; onDone: () => void }) {
  const at = useAT();
  const toast = useToast();
  const refresh = useRefreshRecords();
  const { lang } = useAdminI18n();
  const attrs = useAttributes();
  const sets = useOptionSets();
  const types = usePersonTypes();
  const [d, setD] = useState<Draft>(initial);
  const [preview, setPreview] = useState<Record<string, unknown>>({});
  const [error, setError] = useState<string | null>(null);
  const used = useMemo(() => new Set(d.sections.flatMap((s) => s.fields.map((f) => f.attribute_id))), [d.sections]);
  const available = (attrs.data ?? []).filter((a) => !a.is_archived && !used.has(a.id));
  const hasEntries = (d.base?.entry_count ?? 0) > 0;

  const save = useMutation({
    mutationFn: () => {
      const body = {
        code: d.code,
        name: { ...(d.base?.name ?? {}), [SOURCE_LANG]: d.name },
        description: { ...(d.base?.description ?? {}), [SOURCE_LANG]: d.description },
        person_type_id: d.person_type_id,
        repeat: d.repeat,
        is_active: d.is_active,
        sections: d.sections.map((s) => ({ title: s.title, fields: s.fields.map((f) => ({ attribute_id: f.attribute_id, required: f.required, help: f.help })) })),
      };
      return d.id ? api.put(`${R}/datasets/${d.id}`, body) : api.post(`${R}/datasets`, body);
    },
    onSuccess: () => {
      refresh();
      toast(at('Form saved'));
      onDone();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const setSection = (i: number, s: DatasetSection) => setD({ ...d, sections: d.sections.map((x, j) => (j === i ? s : x)) });
  const moveIn = <T,>(list: T[], i: number, dir: -1 | 1) => {
    const next = [...list];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    return next;
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[1fr_360px] gap-5 items-start">
      <div className="space-y-4 min-w-0">
        <section className="card p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label" htmlFor="ds-name">{at('Form name')}</label>
              <input
                id="ds-name"
                className="input"
                required
                value={d.name}
                placeholder={at('e.g. Health check')}
                onChange={(e) => setD({ ...d, name: e.target.value, ...(d.id ? {} : { code: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50) }) })}
              />
            </div>
            <div>
              <label className="label" htmlFor="ds-code">{at('Code')}</label>
              <input id="ds-code" className="input font-mono text-sm" pattern="[a-z][a-z0-9_]{0,49}" value={d.code} onChange={(e) => setD({ ...d, code: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="ds-type">{at('For')}</label>
              <select id="ds-type" className="input" disabled={hasEntries} value={d.person_type_id} onChange={(e) => setD({ ...d, person_type_id: Number(e.target.value) })}>
                {types.data?.map((t) => <option key={t.id} value={t.id}>{pickLocalized(t.name, lang)}</option>)}
              </select>
            </div>
            <div>
              <span className="label">{at('Filled in')}</span>
              <div className="inline-flex gap-1 bg-slate-100 p-1 rounded-lg" role="radiogroup" aria-label={at('Filled in')}>
                {(['once', 'many'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    aria-checked={d.repeat === r}
                    onClick={() => setD({ ...d, repeat: r })}
                    className={`px-3 py-1 rounded-md text-sm font-semibold ${d.repeat === r ? 'bg-white shadow-sm text-brand-800' : 'text-slate-500'}`}
                  >
                    {r === 'once' ? at('Once per person') : at('Many times (dated)')}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div>
            <label className="label" htmlFor="ds-desc">{at('Description')}</label>
            <input id="ds-desc" className="input" value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} placeholder={at('What this form is for')} />
          </div>
          <Toggle checked={d.is_active} onChange={(v) => setD({ ...d, is_active: v })} label={at('Form is on (staff can add entries)')} />
        </section>

        {d.sections.map((s, si) => (
          <section key={si} className="card">
            <div className="px-4 py-3 flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/60">
              <input
                className="input !w-auto flex-1 min-w-[180px] font-semibold"
                value={s.title[SOURCE_LANG] ?? ''}
                aria-label={at('Section title')}
                placeholder={at('Section title')}
                onChange={(e) => setSection(si, { ...s, title: { ...s.title, [SOURCE_LANG]: e.target.value } })}
              />
              <button className="icon-btn" disabled={si === 0} onClick={() => setD({ ...d, sections: moveIn(d.sections, si, -1) })} aria-label={at('Move up')}><i className="fa-solid fa-arrow-up text-xs" /></button>
              <button className="icon-btn" disabled={si === d.sections.length - 1} onClick={() => setD({ ...d, sections: moveIn(d.sections, si, 1) })} aria-label={at('Move down')}><i className="fa-solid fa-arrow-down text-xs" /></button>
              <button className="icon-btn hover:!text-rose-600" onClick={() => setD({ ...d, sections: d.sections.filter((_, j) => j !== si) })} aria-label={at('Remove section')}><i className="fa-solid fa-trash text-xs" /></button>
            </div>
            <ul className="divide-y divide-slate-100">
              {s.fields.map((f, fi) => (
                <li key={f.attribute_id} className="px-4 py-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">{pickLocalized(f.attribute.name, lang)}</span>
                    <TypeBadge type={f.attribute.value_type} />
                    {f.attribute.is_archived && <span title={at('Hidden from forms. The values people already have are kept.')}><Badge tone="amber">{at('Archived')}</Badge></span>}
                    <span className="flex-1" />
                    <Toggle checked={f.required} onChange={(v) => setSection(si, { ...s, fields: s.fields.map((x, j) => (j === fi ? { ...x, required: v } : x)) })} label={<span className="text-xs text-slate-600">{at('Required')}</span>} />
                    <button className="icon-btn" disabled={fi === 0} onClick={() => setSection(si, { ...s, fields: moveIn(s.fields, fi, -1) })} aria-label={at('Move up')}><i className="fa-solid fa-arrow-up text-xs" /></button>
                    <button className="icon-btn" disabled={fi === s.fields.length - 1} onClick={() => setSection(si, { ...s, fields: moveIn(s.fields, fi, 1) })} aria-label={at('Move down')}><i className="fa-solid fa-arrow-down text-xs" /></button>
                    <button className="icon-btn hover:!text-rose-600" onClick={() => setSection(si, { ...s, fields: s.fields.filter((_, j) => j !== fi) })} aria-label={at('Remove')}><i className="fa-solid fa-xmark" /></button>
                  </div>
                  <input
                    className="input !py-1.5 text-sm"
                    value={f.help[SOURCE_LANG] ?? ''}
                    aria-label={at('Help text')}
                    placeholder={at('Help text (optional)')}
                    onChange={(e) => setSection(si, { ...s, fields: s.fields.map((x, j) => (j === fi ? { ...x, help: { ...x.help, [SOURCE_LANG]: e.target.value } } : x)) })}
                  />
                </li>
              ))}
              <li className="px-4 py-3">
                <select
                  className="input"
                  value=""
                  aria-label={at('Add field')}
                  onChange={(e) => {
                    const a = available.find((x) => x.id === Number(e.target.value));
                    if (a) setSection(si, { ...s, fields: [...s.fields, { attribute_id: a.id, attribute: a, required: false, help: {} }] });
                  }}
                >
                  <option value="">{available.length ? at('Add field…') : at('All attributes are already on this form')}</option>
                  {available.map((a) => <option key={a.id} value={a.id}>{pickLocalized(a.name, lang)} ({a.code})</option>)}
                </select>
              </li>
            </ul>
          </section>
        ))}
        <button
          type="button"
          className="w-full py-2.5 rounded-xl border border-dashed border-slate-300 text-sm font-semibold text-slate-500 hover:border-brand-500 hover:text-brand-700"
          onClick={() => setD({ ...d, sections: [...d.sections, { title: { [SOURCE_LANG]: '' }, fields: [] }] })}
        >
          <i className="fa-solid fa-plus mr-1.5" /> {at('Add section')}
        </button>
        {error && <p className="text-sm text-rose-600 whitespace-pre-line" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onDone}>{at('Cancel')}</button>
          <button type="button" className="btn-primary" disabled={save.isPending || !d.name.trim()} onClick={() => { setError(null); save.mutate(); }}>
            {save.isPending && <Spinner className="w-4 h-4" />} {at('Save form')}
          </button>
        </div>
      </div>
      <aside className="card p-4 xl:sticky xl:top-24">
        <div className="text-xs font-bold text-slate-500 mb-3"><i className="fa-solid fa-eye mr-1.5" />{at('Preview')}</div>
        <h3 className="font-bold text-slate-900 mb-3">{d.name || at('New form')}</h3>
        <DynamicForm sections={d.sections.map((s) => ({ ...s, fields: s.fields.filter((f) => !f.attribute.is_archived) }))} values={preview} onChange={setPreview} optionSets={sets.data ?? []} />
      </aside>
    </div>
  );
}

export function FormsTab() {
  const at = useAT();
  const toast = useToast();
  const confirm = useConfirm();
  const refresh = useRefreshRecords();
  const { lang } = useAdminI18n();
  const q = useDatasets();
  const types = usePersonTypes();
  const [editing, setEditing] = useState<Draft | null>(null);
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`${R}/datasets/${id}`),
    onSuccess: () => refresh(),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (q.isPending || types.isPending) return <LoadingBlock />;
  if (q.isError) return <ErrorBlock message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  if (editing) return <Builder draft={editing} onDone={() => setEditing(null)} />;
  const typeName = (id: number) => pickLocalized(types.data?.find((t) => t.id === id)?.name, lang);
  const open = (d?: Dataset) =>
    setEditing(
      d
        ? { id: d.id, code: d.code, name: d.name[SOURCE_LANG] ?? '', description: d.description[SOURCE_LANG] ?? '', person_type_id: d.person_type_id, repeat: d.repeat, is_active: d.is_active, sections: d.sections, base: d }
        : { code: '', name: '', description: '', person_type_id: types.data?.[0]?.id ?? 0, repeat: 'once', is_active: true, sections: [{ title: { [SOURCE_LANG]: '' }, fields: [] }] },
    );
  return (
    <section className="card">
      <div className="px-4 py-3 flex items-center gap-3 border-b border-slate-100">
        <p className="flex-1 text-sm text-slate-500">{at('Forms staff fill in for a person, for example Registration (once) or Health check (many times).')}</p>
        <button className="btn-primary !py-1.5" onClick={() => open()}><i className="fa-solid fa-plus" /> {at('New form')}</button>
      </div>
      {q.data.length === 0 ? (
        <div className="p-4"><EmptyState icon="fa-solid fa-table-list" title={at('No forms yet')} /></div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {q.data.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="flex-1 min-w-[200px]">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-slate-900">{pickLocalized(d.name, lang)}</span>
                  <Badge tone="sky">{typeName(d.person_type_id)}</Badge>
                  <Badge tone="slate">{d.repeat === 'once' ? at('Once') : at('Many times')}</Badge>
                  {!d.is_active && <Badge tone="amber">{at('Off')}</Badge>}
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  {at('{n} fields', { n: d.sections.reduce((n, s) => n + s.fields.length, 0) })} · {at('{n} entries', { n: d.entry_count })}
                </p>
              </div>
              <button className="icon-btn" onClick={() => open(d)} aria-label={at('Edit')}><i className="fa-solid fa-pen" /></button>
              {d.entry_count === 0 && (
                <button
                  className="icon-btn hover:!text-rose-600"
                  aria-label={at('Delete')}
                  onClick={async () => {
                    const ok = await confirm({ title: at('Delete “{name}”?', { name: pickLocalized(d.name, lang) }), message: at('This cannot be undone.'), confirmLabel: at('Delete'), danger: true });
                    if (ok) remove.mutate(d.id);
                  }}
                >
                  <i className="fa-solid fa-trash" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
