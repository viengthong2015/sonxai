/** Attributes: the pieces of information records can hold, each with a type and rules. */
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../../lib/api';
import { pickLocalized, SOURCE_LANG } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import { Badge, EmptyState, ErrorBlock, LoadingBlock, Modal, Spinner, useConfirm } from '../components/ui';
import { msg, useAdminI18n, useAT } from '../i18n';
import { OPTION_TYPES, R, useAttributes, useOptionSets, useRefreshRecords, VALUE_TYPES, type RecAttribute, type Rules, type ValueType } from './api';
import { DynamicForm } from './DynamicForm';

export const TYPE_LABELS: Record<ValueType, string> = {
  text: msg('Text'),
  long_text: msg('Long text'),
  integer: msg('Whole number'),
  number: msg('Number'),
  date: msg('Date'),
  email: msg('Email'),
  phone: msg('Phone number'),
  yes_no: msg('Yes / No'),
  option: msg('Dropdown (one choice)'),
  multi_option: msg('Choice list (several)'),
};

const TYPE_ICONS: Record<ValueType, string> = {
  text: 'fa-solid fa-font',
  long_text: 'fa-solid fa-align-left',
  integer: 'fa-solid fa-hashtag',
  number: 'fa-solid fa-calculator',
  date: 'fa-regular fa-calendar',
  email: 'fa-regular fa-envelope',
  phone: 'fa-solid fa-phone',
  yes_no: 'fa-solid fa-toggle-on',
  option: 'fa-solid fa-caret-down',
  multi_option: 'fa-regular fa-square-check',
};

export function TypeBadge({ type }: { type: ValueType }) {
  const at = useAT();
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
      <i className={TYPE_ICONS[type]} aria-hidden="true" /> {at(TYPE_LABELS[type])}
    </span>
  );
}

const slug = (s: string) =>
  s.normalize('NFKD').replace(/[^\x00-\x7f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'a_$1').slice(0, 50);

interface Draft {
  id?: number;
  code: string;
  name: string;
  description: string;
  value_type: ValueType;
  option_set_id: number | null;
  rules: Rules;
  locked: boolean; // has values: code, type and option set are fixed
  base?: RecAttribute;
}

const num = (v: string) => (v.trim() === '' ? undefined : Number(v));

function RuleFields({ draft, set }: { draft: Draft; set: (r: Rules) => void }) {
  const at = useAT();
  const r = draft.rules;
  const field = (key: keyof Rules, label: string, type: 'number' | 'date') => (
    <div>
      <label className="label" htmlFor={`rule-${key}`}>{label}</label>
      <input
        id={`rule-${key}`}
        className="input"
        type={type}
        value={(r[key] as string | number | undefined) ?? ''}
        onChange={(e) => set({ ...r, [key]: type === 'number' ? num(e.target.value) : e.target.value || undefined })}
      />
    </div>
  );
  switch (draft.value_type) {
    case 'text':
    case 'long_text':
      return <div className="grid grid-cols-2 gap-4">{field('max_length', at('Maximum length'), 'number')}</div>;
    case 'integer':
      return <div className="grid grid-cols-2 gap-4">{field('min', at('Smallest value'), 'number')}{field('max', at('Largest value'), 'number')}</div>;
    case 'number':
      return (
        <div className="grid grid-cols-3 gap-4">
          {field('min', at('Smallest value'), 'number')}
          {field('max', at('Largest value'), 'number')}
          {field('decimals', at('Decimals'), 'number')}
        </div>
      );
    case 'date':
      return (
        <div className="grid grid-cols-2 gap-4">
          {field('min_date', at('Earliest date'), 'date')}
          {field('max_date', at('Latest date'), 'date')}
          <label className="col-span-2 inline-flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="w-4 h-4 accent-brand-600" checked={!!r.not_future} onChange={(e) => set({ ...r, not_future: e.target.checked || undefined })} />
            {at('Not in the future (e.g. date of birth)')}
          </label>
        </div>
      );
    default:
      return null;
  }
}

function AttributeModal({ draft: initial, onClose }: { draft: Draft | null; onClose: () => void }) {
  const at = useAT();
  const toast = useToast();
  const refresh = useRefreshRecords();
  const sets = useOptionSets();
  const [draft, setDraft] = useState<Draft | null>(initial);
  const [codeTouched, setCodeTouched] = useState(false);
  const [preview, setPreview] = useState<Record<string, unknown>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDraft(initial);
    setCodeTouched(!!initial?.id);
    setPreview({});
    setError(null);
  }, [initial]);

  const save = useMutation({
    mutationFn: (d: Draft) => {
      const body = {
        code: d.code,
        name: { ...(d.base?.name ?? {}), [SOURCE_LANG]: d.name },
        description: { ...(d.base?.description ?? {}), [SOURCE_LANG]: d.description },
        value_type: d.value_type,
        option_set_id: OPTION_TYPES.includes(d.value_type) ? d.option_set_id : null,
        rules: Object.fromEntries(Object.entries(d.rules).filter(([, v]) => v !== undefined && v !== '')),
      };
      return d.id ? api.put(`${R}/attributes/${d.id}`, body) : api.post(`${R}/attributes`, body);
    },
    onSuccess: () => {
      refresh();
      toast(at('Attribute saved'));
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  if (!draft) return null;
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const isOption = OPTION_TYPES.includes(draft.value_type);
  const previewAttr: RecAttribute = {
    id: draft.id ?? 0,
    code: draft.code,
    name: { [SOURCE_LANG]: draft.name || at('New attribute') },
    description: { [SOURCE_LANG]: draft.description },
    value_type: draft.value_type,
    option_set_id: draft.option_set_id,
    rules: draft.rules,
    is_archived: false,
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    save.mutate(draft);
  };

  return (
    <Modal open onClose={onClose} title={draft.id ? at('Edit attribute') : at('New attribute')} size="lg">
      <form onSubmit={submit} className="grid grid-cols-1 lg:grid-cols-[1fr_260px] gap-6">
        <div className="space-y-4">
          <div>
            <label className="label" htmlFor="attr-name">{at('Name')}</label>
            <input
              id="attr-name"
              className="input"
              required
              maxLength={300}
              value={draft.name}
              onChange={(e) => set({ name: e.target.value, ...(codeTouched || draft.locked ? {} : { code: slug(e.target.value) }) })}
              placeholder={at('e.g. Date of birth')}
            />
          </div>
          <div>
            <label className="label" htmlFor="attr-code">{at('Code')}</label>
            <input
              id="attr-code"
              className="input font-mono text-sm"
              required
              pattern="[a-z][a-z0-9_]{0,49}"
              disabled={draft.locked}
              value={draft.code}
              onChange={(e) => {
                setCodeTouched(true);
                set({ code: e.target.value.toLowerCase() });
              }}
            />
            <p className="text-xs text-slate-500 mt-1">{at('Lowercase letters, numbers and _. Used in exports.')}</p>
          </div>
          <div>
            <label className="label" htmlFor="attr-desc">{at('Description')}</label>
            <input id="attr-desc" className="input" maxLength={1000} value={draft.description} onChange={(e) => set({ description: e.target.value })} placeholder={at('Shown as help under the field')} />
          </div>
          <div>
            <label className="label" htmlFor="attr-type">{at('Type')}</label>
            <select
              id="attr-type"
              className="input"
              disabled={draft.locked}
              value={draft.value_type}
              onChange={(e) => {
                set({ value_type: e.target.value as ValueType, rules: {} });
                setPreview({});
              }}
            >
              {VALUE_TYPES.map((t) => <option key={t} value={t}>{at(TYPE_LABELS[t])}</option>)}
            </select>
            {draft.locked && <p className="text-xs text-amber-700 mt-1">{at('Records already hold values, so the code, type and option set cannot change. Create a new attribute instead.')}</p>}
          </div>
          {isOption && (
            <div>
              <label className="label" htmlFor="attr-set">{at('Option set')}</label>
              <select id="attr-set" className="input" required disabled={draft.locked} value={draft.option_set_id ?? ''} onChange={(e) => set({ option_set_id: e.target.value ? Number(e.target.value) : null })}>
                <option value="">{at('Choose…')}</option>
                {sets.data?.map((s) => <option key={s.id} value={s.id}>{pickLocalized(s.name, SOURCE_LANG)} ({s.options.length})</option>)}
              </select>
              {!sets.data?.length && <p className="text-xs text-slate-500 mt-1">{at('Create an option set first, on the Option sets tab.')}</p>}
            </div>
          )}
          <RuleFields draft={draft} set={(rules) => set({ rules })} />
          {error && <p className="text-sm text-rose-600 whitespace-pre-line" role="alert">{error}</p>}
        </div>
        <aside className="rounded-2xl bg-slate-50 border border-slate-100 p-4 self-start">
          <div className="text-xs font-bold text-slate-500 mb-3"><i className="fa-solid fa-eye mr-1.5" />{at('Preview')}</div>
          <DynamicForm sections={[{ fields: [{ attribute: previewAttr, required: false }] }]} values={preview} onChange={setPreview} optionSets={sets.data ?? []} />
        </aside>
        <div className="lg:col-span-2 flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>{at('Cancel')}</button>
          <button className="btn-primary" disabled={save.isPending}>{save.isPending && <Spinner className="w-4 h-4" />} {at('Save')}</button>
        </div>
      </form>
    </Modal>
  );
}

export function AttributesTab() {
  const at = useAT();
  const toast = useToast();
  const confirm = useConfirm();
  const refresh = useRefreshRecords();
  const { lang } = useAdminI18n();
  const q = useAttributes();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Draft | null>(null);

  const act = useMutation({
    mutationFn: ({ a, kind }: { a: RecAttribute; kind: 'archive' | 'restore' | 'delete' }) =>
      kind === 'delete' ? api.del(`${R}/attributes/${a.id}`) : api.post(`${R}/attributes/${a.id}/archive`, { archived: kind === 'archive' }),
    onSuccess: () => refresh(),
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  if (q.isPending) return <LoadingBlock />;
  if (q.isError) return <ErrorBlock message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const s = search.trim().toLowerCase();
  const rows = q.data.filter((a) => !s || a.code.includes(s) || pickLocalized(a.name, lang).toLowerCase().includes(s));
  const open = (a?: RecAttribute) =>
    setEditing(
      a
        ? { id: a.id, code: a.code, name: a.name[SOURCE_LANG] ?? '', description: a.description[SOURCE_LANG] ?? '', value_type: a.value_type, option_set_id: a.option_set_id, rules: a.rules ?? {}, locked: !!a.usage?.values, base: a }
        : { code: '', name: '', description: '', value_type: 'text', option_set_id: null, rules: {}, locked: false },
    );

  return (
    <section className="card">
      <div className="px-4 py-3 flex flex-wrap items-center gap-3 border-b border-slate-100">
        <div className="relative flex-1 min-w-[200px]">
          <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm" />
          <input className="input !pl-10" placeholder={at('Search attributes…')} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <button className="btn-primary !py-1.5" onClick={() => open()}><i className="fa-solid fa-plus" /> {at('New attribute')}</button>
      </div>
      {q.data.length === 0 ? (
        <div className="p-4">
          <EmptyState icon="fa-solid fa-tag" title={at('No attributes yet')} text={at('Start with the information you collect most, such as Student ID, name and date of birth.')} />
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.map((a) => (
            <li key={a.id} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${a.is_archived ? 'bg-slate-50/80' : ''}`}>
              <div className="flex-1 min-w-[200px]">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`font-semibold ${a.is_archived ? 'text-slate-400' : 'text-slate-900'}`}>{pickLocalized(a.name, lang)}</span>
                  <code className="text-xs bg-slate-100 rounded px-1.5 py-0.5 text-slate-600">{a.code}</code>
                  {a.is_archived && <Badge tone="amber">{at('Archived')}</Badge>}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                  <TypeBadge type={a.value_type} />
                  <span>{at('In {n} profiles', { n: a.usage?.profiles ?? 0 })} · {at('In {n} forms', { n: a.usage?.forms ?? 0 })}</span>
                  {a.usage?.values && <span><i className="fa-solid fa-database mr-1" />{at('Has values')}</span>}
                </div>
              </div>
              <button className="icon-btn" onClick={() => open(a)} aria-label={at('Edit')} title={at('Edit')}><i className="fa-solid fa-pen" /></button>
              <button
                className="icon-btn"
                onClick={() => act.mutate({ a, kind: a.is_archived ? 'restore' : 'archive' })}
                aria-label={a.is_archived ? at('Restore') : at('Archive')}
                title={a.is_archived ? at('Restore') : at('Archive')}
              >
                <i className={a.is_archived ? 'fa-solid fa-box-open' : 'fa-solid fa-box-archive'} />
              </button>
              {!a.usage?.values && !a.usage?.profiles && !a.usage?.forms && (
                <button
                  className="icon-btn hover:!text-rose-600"
                  aria-label={at('Delete')}
                  title={at('Delete')}
                  onClick={async () => {
                    const ok = await confirm({ title: at('Delete “{name}”?', { name: pickLocalized(a.name, lang) }), message: at('This cannot be undone.'), confirmLabel: at('Delete'), danger: true });
                    if (ok) act.mutate({ a, kind: 'delete' });
                  }}
                >
                  <i className="fa-solid fa-trash" />
                </button>
              )}
            </li>
          ))}
          {rows.length === 0 && <li className="px-4 py-8 text-center text-sm text-slate-500">{at('No attributes match your search.')}</li>}
        </ul>
      )}
      <AttributeModal draft={editing} onClose={() => setEditing(null)} />
    </section>
  );
}
