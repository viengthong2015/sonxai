/**
 * Records: the registry of students, teachers, … — search, filter, open a person, add new ones
 * and export the list. What a user may do follows records.permissions (today: everything).
 */
import { useMutation } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../../lib/api';
import { pickLocalized } from '../../lib/i18n';
import { Badge, EmptyState, ErrorBlock, LoadingBlock, Modal, PageTitle, Spinner, Toggle, useDates } from '../components/ui';
import { useAdminI18n, useAT } from '../i18n';
import { fieldErrors, R, useDatasets, useOptionSets, usePersonTypes, usePersons, useProfile, useRefreshRecords, type Person, type PersonType, type Values } from './api';
import { DynamicForm } from './DynamicForm';
import { useCan } from './permissions';
import { useDiscardGuard, valuesChanged } from './useDiscardGuard';

function NewPersonModal({ type, open, onClose }: { type: PersonType; open: boolean; onClose: () => void }) {
  const at = useAT();
  const navigate = useNavigate();
  const refresh = useRefreshRecords();
  const { lang } = useAdminI18n();
  const profile = useProfile(type.id);
  const sets = useOptionSets();
  const [values, setValues] = useState<Values>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setValues({});
      setErrors({});
      setError(null);
    }
  }, [open]);
  const save = useMutation({
    mutationFn: () => api.post<Person>(`${R}/person-types/${type.id}/persons`, { values }),
    onSuccess: (p) => {
      refresh();
      navigate(`/admin/records/persons/${p.id}`);
    },
    onError: (e) => {
      setErrors(fieldErrors(e));
      setError(errorMessage(e));
    },
  });
  const close = useDiscardGuard(open && valuesChanged(values, {}), onClose);
  if (!open) return null;
  // Archived attributes are hidden from forms.
  const items = (profile.data ?? []).filter((i) => !i.attribute.is_archived);
  return (
    <Modal open onClose={close} title={at('New {type}', { type: pickLocalized(type.name, lang).toLowerCase() })} size="lg">
      {profile.isPending ? (
        <LoadingBlock />
      ) : !items.length ? (
        <EmptyState icon="fa-solid fa-id-card" title={at('This person type has no profile yet')} text={at('Add attributes to its profile under Data setup → Person types.')} />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            save.mutate();
          }}
          className="space-y-5"
        >
          <DynamicForm sections={[{ fields: items.map((i) => ({ attribute: i.attribute, required: i.required })) }]} values={values} onChange={setValues} errors={errors} optionSets={sets.data ?? []} />
          {error && !Object.keys(errors).length && <p className="text-sm text-rose-600" role="alert">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={close}>{at('Cancel')}</button>
            <button className="btn-primary" disabled={save.isPending}>{save.isPending && <Spinner className="w-4 h-4" />} {at('Save')}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function RecordsPage() {
  const at = useAT();
  const can = useCan();
  const { lang } = useAdminI18n();
  const { timeAgo } = useDates();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const types = usePersonTypes();
  const sets = useOptionSets();
  const typeId = Number(params.get('type')) || types.data?.[0]?.id;
  const type = types.data?.find((t) => t.id === typeId);
  const profile = useProfile(typeId);
  const datasets = useDatasets();
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [creating, setCreating] = useState(false);

  // Search as you type (after a short pause), kept in the address so the view can be shared.
  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get('q') ?? '') === search) return;
      const next = new URLSearchParams(params);
      if (search) next.set('q', search);
      else next.delete('q');
      next.delete('page');
      setParams(next, { replace: true });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const query = useMemo(() => {
    const q: Record<string, string> = {};
    params.forEach((v, k) => {
      if (k !== 'type' && v) q[k] = v;
    });
    return q;
  }, [params]);
  const list = usePersons(typeId, query);
  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };

  if (!can('records.view')) return <EmptyState icon="fa-solid fa-lock" title={at('You do not have permission to do this.')} />;
  if (types.isPending) return <LoadingBlock />;
  if (types.isError) return <ErrorBlock message={errorMessage(types.error)} onRetry={() => types.refetch()} />;
  const filters = (profile.data ?? []).filter((i) => i.attribute.value_type === 'option' || i.attribute.value_type === 'multi_option');
  const page = Number(params.get('page')) || 1;

  return (
    <>
      <PageTitle
        title={at('Records')}
        subtitle={at('Individual information about students and teachers. Only staff with permission can see it.')}
        actions={
          type && (
            <div className="flex gap-2">
              <details className="relative">
                <summary className="btn-secondary list-none cursor-pointer select-none [&::-webkit-details-marker]:hidden">
                  <i className="fa-solid fa-file-csv" /> {at('Export CSV')} <i className="fa-solid fa-chevron-down text-xs" />
                </summary>
                <div className="absolute right-0 mt-1 z-20 w-72 bg-white rounded-xl border border-slate-200 shadow-lg p-1">
                  <a className="block px-3 py-2 rounded-lg hover:bg-slate-50" href={`/api${R}/person-types/${type.id}/export.csv`} download>
                    <span className="block text-sm font-semibold text-slate-800">{at('Profiles')}</span>
                    <span className="block text-xs text-slate-500">{at('One row per person')}</span>
                  </a>
                  {(datasets.data ?? [])
                    .filter((d) => d.person_type_id === type.id)
                    .map((d) => (
                      <a key={d.id} className="block px-3 py-2 rounded-lg hover:bg-slate-50" href={`/api${R}/datasets/${d.id}/export.csv`} download>
                        <span className="block text-sm font-semibold text-slate-800">{pickLocalized(d.name, lang)}</span>
                        <span className="block text-xs text-slate-500">{at('One row per form entry')}</span>
                      </a>
                    ))}
                </div>
              </details>
              {can('records.create', { personTypeId: type.id }) && (
                <button className="btn-primary" onClick={() => setCreating(true)}>
                  <i className="fa-solid fa-plus" /> {at('New {type}', { type: pickLocalized(type.name, lang).toLowerCase() })}
                </button>
              )}
            </div>
          )
        }
      />

      <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-xl mb-4 w-fit" role="tablist" aria-label={at('Person types')}>
        {types.data.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={t.id === typeId}
            onClick={() => setParams({ type: String(t.id) }, { replace: true })}
            className={`px-4 py-1.5 rounded-lg text-sm font-semibold ${t.id === typeId ? 'bg-white shadow-sm text-brand-800' : 'text-slate-500 hover:text-slate-800'}`}
          >
            <i className={`${t.icon} mr-1.5`} />
            {pickLocalized(t.name, lang)} <span className="text-slate-400 font-normal tabular-nums">{t.person_count}</span>
          </button>
        ))}
      </div>

      <section className="card">
        <div className="px-4 py-3 flex flex-wrap items-center gap-3 border-b border-slate-100">
          <div className="relative flex-1 min-w-[200px]">
            <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm" />
            <input className="input !pl-10" placeholder={at('Search name or ID…')} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={at('Search')} />
          </div>
          {filters.map((f) => {
            const set = sets.data?.find((s) => s.id === f.attribute.option_set_id);
            return (
              <select key={f.attribute_id} className="input !w-auto" value={params.get(`f_${f.attribute_id}`) ?? ''} onChange={(e) => setParam(`f_${f.attribute_id}`, e.target.value)} aria-label={pickLocalized(f.attribute.name, lang)}>
                <option value="">{at('All')} · {pickLocalized(f.attribute.name, lang)}</option>
                {set?.options.map((o) => <option key={o.code} value={o.code}>{pickLocalized(o.label, lang)}</option>)}
              </select>
            );
          })}
          <Toggle checked={params.get('archived') === '1'} onChange={(v) => setParam('archived', v ? '1' : '')} label={<span className="text-sm text-slate-600">{at('Show archived')}</span>} />
        </div>

        {list.isPending ? (
          <LoadingBlock />
        ) : list.isError ? (
          <ErrorBlock message={errorMessage(list.error)} onRetry={() => list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <div className="p-4">
            <EmptyState icon="fa-solid fa-address-book" title={Object.keys(query).length ? at('No records match your search.') : at('No records yet')} />
          </div>
        ) : (
          <div className={`overflow-x-auto transition-opacity ${list.isPlaceholderData ? 'opacity-60' : ''}`}>
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-500 text-xs">
                <tr>
                  <th className="text-left font-semibold px-4 py-2">{at('Name')}</th>
                  {list.data.columns.map((c) => <th key={c.attribute_id} className="text-left font-semibold px-4 py-2 whitespace-nowrap">{pickLocalized(c.name, lang)}</th>)}
                  <th className="text-left font-semibold px-4 py-2">{at('Updated')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.data.items.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50 cursor-pointer" onClick={() => navigate(`/admin/records/persons/${row.id}`)}>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <Link to={`/admin/records/persons/${row.id}`} className="font-semibold text-slate-900 hover:text-brand-700" onClick={(e) => e.stopPropagation()}>
                        {row.display_name}
                      </Link>
                      {row.is_archived && <span className="ml-2"><Badge tone="amber">{at('Archived')}</Badge></span>}
                    </td>
                    {list.data.columns.map((c) => <td key={c.attribute_id} className="px-4 py-2.5 text-slate-700 whitespace-nowrap">{row.columns[String(c.attribute_id)]}</td>)}
                    <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{timeAgo(row.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && list.data.pages > 1 && (
          <div className="px-4 py-3 flex items-center justify-between border-t border-slate-100 text-sm text-slate-500">
            <span>{at('{n} records', { n: list.data.total })}</span>
            <div className="flex items-center gap-2">
              <button className="btn-secondary !py-1 !px-3" disabled={page <= 1} onClick={() => setParam('page', String(page - 1))}>{at('Previous')}</button>
              <span className="tabular-nums">{page} / {list.data.pages}</span>
              <button className="btn-secondary !py-1 !px-3" disabled={page >= list.data.pages} onClick={() => setParam('page', String(page + 1))}>{at('Next')}</button>
            </div>
          </div>
        )}
      </section>
      {type && <NewPersonModal type={type} open={creating} onClose={() => setCreating(false)} />}
    </>
  );
}
