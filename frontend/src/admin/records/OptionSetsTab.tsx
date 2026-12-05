/** Option sets: the lists behind dropdown and choice-list attributes. Options in use can only be deactivated. */
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../../lib/api';
import { pickLocalized, SOURCE_LANG } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import { EmptyState, ErrorBlock, LoadingBlock, Modal, Spinner, Toggle, useConfirm } from '../components/ui';
import { useAdminI18n, useAT } from '../i18n';
import { R, useOptionSets, useRefreshRecords, type RecOption, type RecOptionSet } from './api';

interface Draft {
  id?: number;
  code: string;
  name: string;
  base?: RecOptionSet;
  options: (RecOption & { labelEn: string })[];
}

const codeFrom = (s: string) => s.normalize('NFKD').replace(/[^\x00-\x7f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50);

function OptionSetModal({ draft: initial, onClose }: { draft: Draft | null; onClose: () => void }) {
  const at = useAT();
  const toast = useToast();
  const refresh = useRefreshRecords();
  const [draft, setDraft] = useState<Draft | null>(initial);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDraft(initial);
    setError(null);
  }, [initial]);

  const save = useMutation({
    mutationFn: (d: Draft) => {
      const body = {
        code: d.code,
        name: { ...(d.base?.name ?? {}), [SOURCE_LANG]: d.name },
        options: d.options.map((o) => ({ ...(o.id ? { id: o.id } : {}), code: o.code, label: { ...o.label, [SOURCE_LANG]: o.labelEn }, is_active: o.is_active })),
      };
      return d.id ? api.put(`${R}/option-sets/${d.id}`, body) : api.post(`${R}/option-sets`, body);
    },
    onSuccess: () => {
      refresh();
      toast(at('Option set saved'));
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  if (!draft) return null;
  const setOption = (i: number, patch: Partial<Draft['options'][number]>) => setDraft({ ...draft, options: draft.options.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
  const move = (i: number, d: -1 | 1) => {
    const options = [...draft.options];
    [options[i], options[i + d]] = [options[i + d], options[i]];
    setDraft({ ...draft, options });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    save.mutate(draft);
  };

  return (
    <Modal open onClose={onClose} title={draft.id ? at('Edit option set') : at('New option set')} size="lg">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="label" htmlFor="set-name">{at('Name')}</label>
            <input
              id="set-name"
              className="input"
              required
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value, ...(draft.id ? {} : { code: codeFrom(e.target.value) }) })}
              placeholder={at('e.g. Grades')}
            />
          </div>
          <div>
            <label className="label" htmlFor="set-code">{at('Code')}</label>
            <input id="set-code" className="input font-mono text-sm" required pattern="[a-z][a-z0-9_]{0,49}" value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value.toLowerCase() })} />
          </div>
        </div>
        <div>
          <span className="label">{at('Options')}</span>
          <div className="space-y-2">
            {draft.options.map((o, i) => (
              <div key={o.id ?? `new-${i}`} className={`flex flex-wrap items-center gap-2 rounded-xl border px-2 py-2 ${o.is_active ? 'border-slate-200' : 'border-slate-200 bg-slate-50'}`}>
                <input
                  className="input !w-auto flex-1 min-w-[140px]"
                  required
                  value={o.labelEn}
                  aria-label={at('Label')}
                  placeholder={at('Label')}
                  onChange={(e) => setOption(i, { labelEn: e.target.value, ...(o.id ? {} : { code: codeFrom(e.target.value) || `option_${i + 1}` }) })}
                />
                <input className="input !w-32 font-mono text-xs" required pattern="[A-Za-z0-9_\-]{1,50}" value={o.code} aria-label={at('Code')} onChange={(e) => setOption(i, { code: e.target.value })} />
                <Toggle checked={o.is_active} onChange={(v) => setOption(i, { is_active: v })} label={<span className="text-xs text-slate-600">{at('Active')}</span>} />
                <button type="button" className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label={at('Move up')}><i className="fa-solid fa-arrow-up text-xs" /></button>
                <button type="button" className="icon-btn" disabled={i === draft.options.length - 1} onClick={() => move(i, 1)} aria-label={at('Move down')}><i className="fa-solid fa-arrow-down text-xs" /></button>
                <button type="button" className="icon-btn hover:!text-rose-600" onClick={() => setDraft({ ...draft, options: draft.options.filter((_, j) => j !== i) })} aria-label={at('Remove')}><i className="fa-solid fa-trash text-xs" /></button>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="mt-2 w-full py-2 rounded-xl border border-dashed border-slate-300 text-sm font-semibold text-slate-500 hover:border-brand-500 hover:text-brand-700"
            onClick={() => setDraft({ ...draft, options: [...draft.options, { code: `option_${draft.options.length + 1}`, label: {}, labelEn: '', is_active: true }] })}
          >
            <i className="fa-solid fa-plus mr-1.5" /> {at('Add option')}
          </button>
          <p className="text-xs text-slate-500 mt-2">{at('Records store the code. An option that records use cannot be removed: switch off Active instead, and old records keep showing it.')}</p>
        </div>
        {error && <p className="text-sm text-rose-600 whitespace-pre-line" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>{at('Cancel')}</button>
          <button className="btn-primary" disabled={save.isPending}>{save.isPending && <Spinner className="w-4 h-4" />} {at('Save')}</button>
        </div>
      </form>
    </Modal>
  );
}

export function OptionSetsTab() {
  const at = useAT();
  const toast = useToast();
  const confirm = useConfirm();
  const refresh = useRefreshRecords();
  const { lang } = useAdminI18n();
  const q = useOptionSets();
  const [editing, setEditing] = useState<Draft | null>(null);
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`${R}/option-sets/${id}`),
    onSuccess: () => refresh(),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (q.isPending) return <LoadingBlock />;
  if (q.isError) return <ErrorBlock message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const open = (s?: RecOptionSet) =>
    setEditing(
      s
        ? { id: s.id, code: s.code, name: s.name[SOURCE_LANG] ?? '', base: s, options: s.options.map((o) => ({ ...o, labelEn: o.label[SOURCE_LANG] ?? '' })) }
        : { code: '', name: '', options: [{ code: 'option_1', label: {}, labelEn: '', is_active: true }] },
    );
  return (
    <section className="card">
      <div className="px-4 py-3 flex items-center gap-3 border-b border-slate-100">
        <p className="flex-1 text-sm text-slate-500">{at('Lists of choices used by dropdown and choice-list attributes, for example Grades or Blood groups.')}</p>
        <button className="btn-primary !py-1.5" onClick={() => open()}><i className="fa-solid fa-plus" /> {at('New option set')}</button>
      </div>
      {q.data.length === 0 ? (
        <div className="p-4"><EmptyState icon="fa-solid fa-list-ul" title={at('No option sets yet')} /></div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {q.data.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="flex-1 min-w-[200px]">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-900">{pickLocalized(s.name, lang)}</span>
                  <code className="text-xs bg-slate-100 rounded px-1.5 py-0.5 text-slate-600">{s.code}</code>
                </div>
                <p className="text-xs text-slate-500 mt-1 truncate">
                  {s.options.filter((o) => o.is_active).map((o) => pickLocalized(o.label, lang)).join(' · ')}
                  {s.options.some((o) => !o.is_active) && ` · ${at('{n} inactive', { n: s.options.filter((o) => !o.is_active).length })}`}
                </p>
              </div>
              <button className="icon-btn" onClick={() => open(s)} aria-label={at('Edit')}><i className="fa-solid fa-pen" /></button>
              <button
                className="icon-btn hover:!text-rose-600"
                aria-label={at('Delete')}
                onClick={async () => {
                  const ok = await confirm({ title: at('Delete “{name}”?', { name: pickLocalized(s.name, lang) }), message: at('This cannot be undone.'), confirmLabel: at('Delete'), danger: true });
                  if (ok) remove.mutate(s.id);
                }}
              >
                <i className="fa-solid fa-trash" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <OptionSetModal draft={editing} onClose={() => setEditing(null)} />
    </section>
  );
}
