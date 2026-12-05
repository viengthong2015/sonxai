/**
 * One student, teacher, …: the profile (view / edit), the forms filled in for them, the change
 * history, and Archive / Delete permanently (only for archived records).
 */
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../../lib/api';
import { pickLocalized } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import { Badge, EmptyState, ErrorBlock, LoadingBlock, Spinner, useConfirm, useDates } from '../components/ui';
import { useAdminI18n, useAT } from '../i18n';
import {
  fieldErrors,
  isConflict,
  R,
  useAttributes,
  useDatasets,
  useEntries,
  useHistory,
  useOptionSets,
  usePerson,
  usePersonTypes,
  useProfile,
  useRefreshRecords,
  type Dataset,
  type Entry,
  type Person,
  type PersonForm,
  type Values,
} from './api';
import { displayValue } from './display';
import { DynamicForm } from './DynamicForm';
import { EntryEditor } from './EntryEditor';
import { useCan } from './permissions';
import { useDiscardGuard, valuesChanged } from './useDiscardGuard';

function ProfileCard({ person }: { person: Person }) {
  const at = useAT();
  const can = useCan();
  const toast = useToast();
  const refresh = useRefreshRecords();
  const { lang } = useAdminI18n();
  const profile = useProfile(person.person_type_id);
  const sets = useOptionSets();
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<Values>(person.values);
  // The record as it was when Edit was clicked: the save sends this version, so a change someone
  // else made meanwhile is reported (409) even if this page has reloaded the record since.
  const [base, setBase] = useState<{ values: Values; updated_at: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  useEffect(() => {
    if (!editing) setValues(person.values);
  }, [person.values, editing]);

  const save = useMutation({
    mutationFn: () => api.put<Person>(`${R}/persons/${person.id}`, { values, updated_at: base?.updated_at ?? person.updated_at }),
    onSuccess: () => {
      refresh();
      setEditing(false);
      setBase(null);
      setErrors({});
      setError(null);
      toast(at('Saved'));
    },
    onError: (e) => {
      setErrors(fieldErrors(e));
      setError(errorMessage(e));
      setConflict(isConflict(e));
    },
  });

  const stopEditing = () => {
    setEditing(false);
    setBase(null);
    setErrors({});
    setError(null);
  };
  const cancel = useDiscardGuard(editing && !!base && valuesChanged(values, base.values), stopEditing);

  if (profile.isPending) return <LoadingBlock />;
  if (profile.isError) return <ErrorBlock message={errorMessage(profile.error)} onRetry={() => profile.refetch()} />;
  const items = profile.data ?? [];
  const canEdit = can('records.edit', { personTypeId: person.person_type_id }) && !person.is_archived;

  return (
    <section className="card">
      <div className="px-5 py-3 flex items-center gap-3 border-b border-slate-100">
        <h2 className="flex-1 font-bold text-slate-900">{at('Profile')}</h2>
        {!editing && canEdit && (
          <button
            className="btn-secondary !py-1.5"
            onClick={() => {
              setValues(person.values);
              setBase({ values: person.values, updated_at: person.updated_at });
              setEditing(true);
            }}
          >
            <i className="fa-solid fa-pen" /> {at('Edit')}
          </button>
        )}
      </div>
      {editing ? (
        <form
          className="p-5 space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            save.mutate();
          }}
        >
          <DynamicForm sections={[{ fields: items.filter((i) => !i.attribute.is_archived).map((i) => ({ attribute: i.attribute, required: i.required })) }]} values={values} onChange={setValues} errors={errors} optionSets={sets.data ?? []} />
          {error && !Object.keys(errors).length && (
            <div className="text-sm text-rose-600 flex items-center gap-3" role="alert">
              <span>{error}</span>
              {conflict && (
                <button type="button" className="btn-secondary !py-1 !px-3 !text-xs" onClick={() => { stopEditing(); refresh(); }}>
                  {at('Reload')}
                </button>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={cancel}>{at('Cancel')}</button>
            <button className="btn-primary" disabled={save.isPending}>{save.isPending && <Spinner className="w-4 h-4" />} {at('Save')}</button>
          </div>
        </form>
      ) : (
        <dl className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
          {items.map((i) => (
            <div key={i.attribute_id}>
              <dt className="text-xs font-semibold text-slate-500">{pickLocalized(i.attribute.name, lang)}</dt>
              <dd className="text-slate-900">{displayValue(i.attribute, person.values[String(i.attribute_id)], sets.data ?? [], lang, at) || <span className="text-slate-400">—</span>}</dd>
            </div>
          ))}
          {items.length === 0 && <p className="text-sm text-slate-500">{at('This person type has no profile yet.')}</p>}
        </dl>
      )}
    </section>
  );
}

function FormPanel({ person, form, dataset }: { person: Person; form: PersonForm; dataset: Dataset }) {
  const at = useAT();
  const can = useCan();
  const { lang } = useAdminI18n();
  const { formatDate } = useDates();
  const entries = useEntries(person.id, dataset.id);
  const sets = useOptionSets();
  const [editing, setEditing] = useState<{ entry: Entry | null } | null>(null);
  const fields = dataset.sections.flatMap((s) => s.fields).slice(0, 3);
  const canCreate = can('records.create', { datasetId: dataset.id }) && dataset.is_active && !person.is_archived;
  const summary = (e: Entry) =>
    fields
      .map((f) => [pickLocalized(f.attribute.name, lang), displayValue(f.attribute, e.values[String(f.attribute_id)], sets.data ?? [], lang, at)])
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' · ');

  return (
    <section className="card">
      <div className="px-5 py-3 flex flex-wrap items-center gap-3 border-b border-slate-100">
        <div className="flex-1 min-w-[160px]">
          <h3 className="font-bold text-slate-900">{pickLocalized(form.name, lang)}</h3>
          <p className="text-xs text-slate-500">{form.repeat === 'once' ? at('Filled in once') : at('{n} entries', { n: form.entries })}</p>
        </div>
        {canCreate && (form.repeat === 'many' || form.entries === 0) && (
          <button className="btn-primary !py-1.5" onClick={() => setEditing({ entry: null })}>
            <i className="fa-solid fa-plus" /> {form.repeat === 'once' ? at('Fill in') : at('Add entry')}
          </button>
        )}
      </div>
      {entries.isPending ? (
        <div className="p-4"><Spinner className="w-4 h-4" /></div>
      ) : entries.data?.length ? (
        <ul className="divide-y divide-slate-100">
          {entries.data.map((e) => (
            <li key={e.id}>
              <button type="button" className="w-full text-left px-5 py-3 hover:bg-slate-50 flex flex-wrap items-center gap-3" onClick={() => setEditing({ entry: e })}>
                <span className="text-sm font-semibold text-slate-800 whitespace-nowrap">{form.repeat === 'once' ? at('Filled in on {date}', { date: formatDate(e.entry_date, false) }) : formatDate(e.entry_date, false)}</span>
                <span className="flex-1 text-sm text-slate-500 truncate">{summary(e)}</span>
                <i className="fa-solid fa-chevron-right text-xs text-slate-300" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 py-4 text-sm text-slate-500">{at('Not filled in yet.')}</p>
      )}
      <EntryEditor personId={person.id} dataset={dataset} entry={editing?.entry ?? null} open={!!editing} onClose={() => setEditing(null)} />
    </section>
  );
}

function HistoryList({ personId }: { personId: number }) {
  const at = useAT();
  const { lang } = useAdminI18n();
  const { formatDate } = useDates();
  const history = useHistory(personId);
  const attrs = useAttributes();
  const sets = useOptionSets();
  const name = (id: string) => (id === 'entry_date' ? at('Date') : pickLocalized(attrs.data?.find((a) => String(a.id) === id)?.name, lang) || id);
  const show = (id: string, v: unknown) => displayValue(attrs.data?.find((a) => String(a.id) === id), v, sets.data ?? [], lang, at) || '—';
  const label: Record<string, string> = { create: at('Created'), update: at('Changed'), archive: at('Archived'), restore: at('Restored'), delete: at('Deleted') };
  if (history.isPending) return <LoadingBlock />;
  return (
    <section className="card">
      <h2 className="px-5 py-3 font-bold text-slate-900 border-b border-slate-100">{at('History')}</h2>
      <ol className="divide-y divide-slate-100">
        {history.data?.map((h) => (
          <li key={h.id} className="px-5 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-800">{label[h.action]}{h.kind === 'entry' ? ` · ${at('form entry')}` : ''}</span>
              <span className="text-slate-500">{h.user ?? at('someone')} · {formatDate(h.at)}</span>
            </div>
            {Object.keys(h.changes).length > 0 && h.action === 'update' && (
              <ul className="mt-1 space-y-0.5 text-slate-600">
                {Object.entries(h.changes).map(([k, [before, after]]) => (
                  <li key={k}><span className="font-medium">{name(k)}:</span> {show(k, before)} → {show(k, after)}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function PersonPage() {
  const { id } = useParams();
  const personId = Number(id);
  const at = useAT();
  const can = useCan();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const refresh = useRefreshRecords();
  const { lang } = useAdminI18n();
  const q = usePerson(personId);
  const types = usePersonTypes();
  const datasets = useDatasets();
  const [showHistory, setShowHistory] = useState(false);

  const archive = useMutation({
    mutationFn: (archived: boolean) => api.post(`${R}/persons/${personId}/archive`, { archived }),
    onSuccess: () => refresh(),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`${R}/persons/${personId}`),
    onSuccess: () => {
      refresh();
      toast(at('Record deleted permanently'));
      navigate(`/admin/records?type=${q.data?.person_type_id ?? ''}`);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  if (q.isPending) return <LoadingBlock />;
  if (q.isError) return <ErrorBlock message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const p = q.data;
  const type = types.data?.find((t) => t.id === p.person_type_id);
  const scope = { personTypeId: p.person_type_id };

  return (
    <>
      <div className="mb-6">
        <Link to={`/admin/records?type=${p.person_type_id}`} className="text-sm font-semibold text-slate-500 hover:text-brand-700">
          <i className="fa-solid fa-arrow-left mr-1.5" /> {type ? pickLocalized(type.name, lang) : at('Records')}
        </Link>
        <div className="mt-3 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">{p.display_name}</h1>
              {type && <Badge tone="sky"><i className={`${type.icon} mr-1`} />{pickLocalized(type.name, lang)}</Badge>}
              {p.is_archived && <Badge tone="amber">{at('Archived')}</Badge>}
            </div>
            <p className="text-sm text-slate-500 mt-1">{at('Last changed by {name}', { name: p.updated_by ?? at('someone') })}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory}>
              <i className="fa-solid fa-clock-rotate-left" /> {at('History')}
            </button>
            {!p.is_archived && can('records.delete', scope) && (
              <button
                className="btn-secondary"
                disabled={archive.isPending}
                onClick={async () => {
                  const ok = await confirm({ title: at('Archive {name}?', { name: p.display_name }), message: at('The record is hidden from the list but kept. You can restore it later.'), confirmLabel: at('Archive') });
                  if (ok) archive.mutate(true);
                }}
              >
                <i className="fa-solid fa-box-archive" /> {at('Archive')}
              </button>
            )}
            {p.is_archived && can('records.edit', scope) && (
              <button className="btn-secondary" disabled={archive.isPending} onClick={() => archive.mutate(false)}>
                <i className="fa-solid fa-box-open" /> {at('Restore')}
              </button>
            )}
            {p.is_archived && can('records.delete', scope) && (
              <button
                className="btn-secondary hover:!text-rose-600"
                disabled={remove.isPending}
                onClick={async () => {
                  const ok = await confirm({
                    title: at('Delete {name} permanently?', { name: p.display_name }),
                    message: at('All information and form entries of this person are deleted. This cannot be undone.'),
                    confirmLabel: at('Delete permanently'),
                    danger: true,
                  });
                  if (ok) remove.mutate();
                }}
              >
                <i className="fa-solid fa-trash" /> {at('Delete permanently')}
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="space-y-5">
        {showHistory && <HistoryList personId={p.id} />}
        <ProfileCard person={p} />
        {datasets.isPending ? (
          <LoadingBlock />
        ) : !p.forms?.length ? (
          <EmptyState icon="fa-solid fa-table-list" title={at('No forms for this person type yet')} text={at('Create forms under Data setup → Forms.')} />
        ) : (
          p.forms.map((f) => {
            const d = datasets.data?.find((x) => x.id === f.dataset_id);
            return d ? <FormPanel key={f.dataset_id} person={p} form={f} dataset={d} /> : null;
          })
        )}
      </div>
    </>
  );
}
