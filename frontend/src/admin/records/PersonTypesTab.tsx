/**
 * Person types (Student, Teacher, …) and their profile: the attributes every person of that type
 * has, in order, with Required / Unique / Show in list / Searchable / Title switches.
 */
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../../lib/api';
import { pickLocalized, SOURCE_LANG } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import { IconPicker } from '../components/IconPicker';
import { Badge, ErrorBlock, LoadingBlock, Modal, Spinner, Toggle } from '../components/ui';
import { useAdminI18n, useAT } from '../i18n';
import { R, useAttributes, useOptionSets, usePersonTypes, useProfile, useRefreshRecords, type PersonType, type ProfileItem } from './api';
import { TypeBadge } from './AttributesTab';
import { DynamicForm } from './DynamicForm';

const FLAGS = ['required', 'unique', 'show_in_list', 'searchable', 'is_title'] as const;
type Flag = (typeof FLAGS)[number];
const NOT_UNIQUE = ['multi_option', 'yes_no', 'long_text'];

function TypeModal({ editing, onClose }: { editing: PersonType | 'new' | null; onClose: (created?: PersonType) => void }) {
  const at = useAT();
  const refresh = useRefreshRecords();
  const [form, setForm] = useState({ code: '', name: '', icon: 'fa-solid fa-user' });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (editing === 'new') setForm({ code: '', name: '', icon: 'fa-solid fa-user' });
    else if (editing) setForm({ code: editing.code, name: editing.name[SOURCE_LANG] ?? '', icon: editing.icon });
    setError(null);
  }, [editing]);
  const save = useMutation({
    mutationFn: () => {
      const base = editing && editing !== 'new' ? editing.name : {};
      const body = { code: form.code, name: { ...base, [SOURCE_LANG]: form.name }, icon: form.icon };
      return editing && editing !== 'new' ? api.put<PersonType>(`${R}/person-types/${editing.id}`, body) : api.post<PersonType>(`${R}/person-types`, body);
    },
    onSuccess: (t) => {
      refresh();
      onClose(t);
    },
    onError: (e) => setError(errorMessage(e)),
  });
  if (!editing) return null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <Modal open onClose={() => onClose()} title={editing === 'new' ? at('New person type') : at('Edit person type')} size="md">
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="pt-name">{at('Name')}</label>
          <input
            id="pt-name"
            className="input"
            required
            value={form.name}
            placeholder={at('e.g. Parent')}
            onChange={(e) => setForm({ ...form, name: e.target.value, ...(editing === 'new' ? { code: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50) } : {}) })}
          />
        </div>
        <div>
          <label className="label" htmlFor="pt-code">{at('Code')}</label>
          <input id="pt-code" className="input font-mono text-sm" required pattern="[a-z][a-z0-9_]{0,49}" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
        </div>
        <div>
          <span className="label">{at('Icon')}</span>
          <IconPicker value={form.icon} onChange={(icon) => setForm({ ...form, icon })} />
        </div>
        {error && <p className="text-sm text-rose-600" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={() => onClose()}>{at('Cancel')}</button>
          <button className="btn-primary" disabled={save.isPending}>{save.isPending && <Spinner className="w-4 h-4" />} {at('Save')}</button>
        </div>
      </form>
    </Modal>
  );
}

function ProfileEditor({ type }: { type: PersonType }) {
  const at = useAT();
  const toast = useToast();
  const refresh = useRefreshRecords();
  const { lang } = useAdminI18n();
  const profile = useProfile(type.id);
  const attrs = useAttributes();
  const sets = useOptionSets();
  const [items, setItems] = useState<ProfileItem[] | null>(null);
  const [preview, setPreview] = useState<Record<string, unknown>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (profile.data) setItems(profile.data);
  }, [profile.data]);
  const save = useMutation({
    mutationFn: (list: ProfileItem[]) => api.put<ProfileItem[]>(`${R}/person-types/${type.id}/profile`, list.map(({ attribute: _a, ...rest }) => rest)),
    onSuccess: (data) => {
      setItems(data);
      setError(null);
      refresh();
      toast(at('Profile saved'));
    },
    onError: (e) => setError(errorMessage(e)),
  });
  if (profile.isPending || attrs.isPending || !items) return <LoadingBlock />;
  if (profile.isError) return <ErrorBlock message={errorMessage(profile.error)} onRetry={() => profile.refetch()} />;
  const dirty = JSON.stringify(items) !== JSON.stringify(profile.data);
  const used = new Set(items.map((i) => i.attribute_id));
  const available = (attrs.data ?? []).filter((a) => !a.is_archived && !used.has(a.id));
  const setFlag = (i: number, flag: Flag, v: boolean) => setItems(items.map((x, j) => (j === i ? { ...x, [flag]: v } : x)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...items];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setItems(next);
  };
  const flagLabel: Record<Flag, string> = {
    required: at('Required'),
    unique: at('Unique'),
    show_in_list: at('Show in list'),
    searchable: at('Searchable'),
    is_title: at('Title'),
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-5 items-start">
      <section className="card">
        <div className="px-4 py-3 flex flex-wrap items-center gap-3 border-b border-slate-100">
          <div className="flex-1 min-w-[200px]">
            <h3 className="font-bold text-slate-900">{at('Profile')}</h3>
            <p className="text-xs text-slate-500">{at('The information every {type} has. Title fields make up the name shown in lists.', { type: pickLocalized(type.name, lang) })}</p>
          </div>
          <button className="btn-primary !py-1.5" disabled={!dirty || save.isPending} onClick={() => save.mutate(items)}>
            {save.isPending ? <Spinner className="w-4 h-4" /> : <i className="fa-solid fa-floppy-disk" />} {at('Save profile')}
          </button>
        </div>
        {error && <p className="px-4 pt-3 text-sm text-rose-600" role="alert">{error}</p>}
        <ul className="divide-y divide-slate-100">
          {items.map((item, i) => (
            <li key={item.attribute_id} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-900">{pickLocalized(item.attribute.name, lang)}</span>
                <TypeBadge type={item.attribute.value_type} />
                {item.attribute.is_archived && <span title={at('Hidden from forms. The values people already have are kept.')}><Badge tone="amber">{at('Archived')}</Badge></span>}
                <span className="flex-1" />
                <button className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label={at('Move up')}><i className="fa-solid fa-arrow-up text-xs" /></button>
                <button className="icon-btn" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label={at('Move down')}><i className="fa-solid fa-arrow-down text-xs" /></button>
                <button className="icon-btn hover:!text-rose-600" onClick={() => setItems(items.filter((_, j) => j !== i))} aria-label={at('Remove')}><i className="fa-solid fa-xmark" /></button>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
                {FLAGS.filter((f) => f !== 'unique' || !NOT_UNIQUE.includes(item.attribute.value_type)).map((f) => (
                  <Toggle key={f} checked={item[f]} onChange={(v) => setFlag(i, f, v)} label={<span className="text-xs text-slate-600">{flagLabel[f]}</span>} />
                ))}
              </div>
            </li>
          ))}
          {items.length === 0 && <li className="px-4 py-6 text-sm text-slate-500 text-center">{at('No attributes in this profile yet.')}</li>}
        </ul>
        <div className="px-4 py-3 border-t border-slate-100">
          <label className="label" htmlFor="profile-add">{at('Add attribute')}</label>
          <select
            id="profile-add"
            className="input"
            value=""
            onChange={(e) => {
              const a = available.find((x) => x.id === Number(e.target.value));
              if (a) setItems([...items, { attribute_id: a.id, attribute: a, required: false, unique: false, show_in_list: false, searchable: false, is_title: false }]);
            }}
          >
            <option value="">{available.length ? at('Choose an attribute…') : at('All attributes are already in the profile')}</option>
            {available.map((a) => <option key={a.id} value={a.id}>{pickLocalized(a.name, lang)} ({a.code})</option>)}
          </select>
        </div>
      </section>
      <aside className="card p-4 xl:sticky xl:top-24">
        <div className="text-xs font-bold text-slate-500 mb-3"><i className="fa-solid fa-eye mr-1.5" />{at('Preview')}</div>
        <DynamicForm
          sections={[{ fields: items.filter((i) => !i.attribute.is_archived).map((i) => ({ attribute: i.attribute, required: i.required })) }]}
          values={preview}
          onChange={setPreview}
          optionSets={sets.data ?? []}
        />
      </aside>
    </div>
  );
}

export function PersonTypesTab() {
  const at = useAT();
  const { lang } = useAdminI18n();
  const types = usePersonTypes();
  const [selected, setSelected] = useState<number | null>(null);
  const [modal, setModal] = useState<PersonType | 'new' | null>(null);
  if (types.isPending) return <LoadingBlock />;
  if (types.isError) return <ErrorBlock message={errorMessage(types.error)} onRetry={() => types.refetch()} />;
  const current = types.data.find((t) => t.id === selected) ?? types.data[0];
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[220px_1fr] gap-5 items-start">
      <nav className="card p-2 space-y-0.5" aria-label={at('Person types')}>
        {types.data.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSelected(t.id)}
            aria-current={current?.id === t.id ? 'page' : undefined}
            className={`w-full text-left flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm ${current?.id === t.id ? 'bg-brand-50 text-brand-800 font-semibold' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            <i className={`${t.icon} w-4 text-center`} />
            <span className="flex-1 truncate">{pickLocalized(t.name, lang)}</span>
            <span className="text-xs text-slate-400 tabular-nums">{t.person_count}</span>
          </button>
        ))}
        <button type="button" onClick={() => setModal('new')} className="w-full text-left px-3 py-2 rounded-lg text-sm font-semibold text-brand-700 hover:bg-brand-50">
          <i className="fa-solid fa-plus mr-2" />{at('New person type')}
        </button>
      </nav>
      {current && (
        <div className="space-y-3 min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900"><i className={`${current.icon} mr-2 text-brand-600`} />{pickLocalized(current.name, lang)}</h2>
            <button className="icon-btn" onClick={() => setModal(current)} aria-label={at('Edit person type')}><i className="fa-solid fa-pen" /></button>
          </div>
          <ProfileEditor key={current.id} type={current} />
        </div>
      )}
      <TypeModal
        editing={modal}
        onClose={(created) => {
          setModal(null);
          if (created) setSelected(created.id);
        }}
      />
    </div>
  );
}
