/** Categories of activities: name, colour (the site's accent colours), icon and order. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../../lib/api';
import { COLOR_OPTIONS, spineClass } from '../../lib/colors';
import { pickLocalized, SOURCE_LANG } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import type { ActivityCategory } from '../../lib/types';
import { IconPicker } from '../components/IconPicker';
import { ErrorBlock, LoadingBlock, Modal, Spinner, useConfirm } from '../components/ui';
import { useAT } from '../i18n';
import { useCan } from '../permissions';
import { useCategories, useRefreshActivities } from './api';

type Draft = { id?: number; name: string; color: string; icon: string; nameAll: ActivityCategory['name'] };

function CategoryModal({ editing, onClose }: { editing: Draft | null; onClose: () => void }) {
  const at = useAT();
  const toast = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState<Draft | null>(editing);
  useEffect(() => setForm(editing), [editing]);
  const save = useMutation({
    mutationFn: (d: Draft) => {
      const body = { name: { ...d.nameAll, [SOURCE_LANG]: d.name }, color: d.color, icon: d.icon };
      return d.id ? api.put(`/admin/activity-categories/${d.id}`, body) : api.post('/admin/activity-categories', body);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activity-categories'] });
      toast(at('Category saved'));
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (!form) return null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(form);
  };
  return (
    <Modal open onClose={onClose} title={form.id ? at('Edit category') : at('New category')} size="md">
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="cat-name">{at('Name')}</label>
          <input id="cat-name" className="input" required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <p className="text-xs text-slate-500 mt-1">{at('In English. Translate it under Translations → Label translate.')}</p>
        </div>
        <div>
          <span className="label">{at('Colour')}</span>
          <div className="flex flex-wrap gap-2 pt-1">
            {COLOR_OPTIONS.map((c) => (
              <button
                key={c.value}
                type="button"
                title={at(c.label)}
                aria-label={at(c.label)}
                aria-pressed={form.color === c.value}
                onClick={() => setForm({ ...form, color: c.value })}
                className={`w-8 h-8 rounded-full ${c.swatch} ring-offset-2 ${form.color === c.value ? 'ring-2 ring-slate-800' : 'hover:scale-110'}`}
              />
            ))}
          </div>
        </div>
        <div>
          <span className="label">{at('Icon')}</span>
          <IconPicker value={form.icon} onChange={(icon) => setForm({ ...form, icon })} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={onClose}>{at('Cancel')}</button>
          <button className="btn-primary" disabled={save.isPending}>{save.isPending && <Spinner className="w-4 h-4" />} {at('Save')}</button>
        </div>
      </form>
    </Modal>
  );
}

export function CategoriesManager() {
  const at = useAT();
  const can = useCan();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const refresh = useRefreshActivities();
  const q = useCategories();
  const [editing, setEditing] = useState<Draft | null>(null);

  const reorder = useMutation({
    mutationFn: (ids: number[]) => api.post('/admin/activity-categories/reorder', { ids }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['activity-categories'] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/admin/activity-categories/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['activity-categories'] });
      refresh();
      toast(at('Category deleted'));
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  if (q.isPending) return <LoadingBlock />;
  if (q.isError) return <ErrorBlock message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const list = q.data;
  const move = (i: number, d: -1 | 1) => {
    const ids = list.map((c) => c.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    reorder.mutate(ids);
  };

  return (
    <section className="card">
      <div className="px-4 py-3 flex items-center gap-3 border-b border-slate-100">
        <p className="flex-1 text-sm text-slate-500">{at('Visitors filter activities by these categories. The colour is used on the activity cards.')}</p>
        {can('activities.create') && <button className="btn-primary !py-1.5" onClick={() => setEditing({ name: '', color: 'brand', icon: 'fa-solid fa-star', nameAll: {} })}>
          <i className="fa-solid fa-plus" /> {at('New category')}
        </button>}
      </div>
      <ul className="divide-y divide-slate-100">
        {list.map((c, i) => (
          <li key={c.id} className="flex items-center gap-3 px-4 py-2.5">
            <span className={`w-1.5 h-8 rounded-full ${spineClass(c.color)}`} aria-hidden="true" />
            <i className={`${c.icon} w-5 text-center text-slate-500`} aria-hidden="true" />
            <span className="flex-1 font-semibold text-slate-800">{pickLocalized(c.name, SOURCE_LANG)}</span>
            {can('activities.edit') && (
              <>
                <button className="icon-btn" disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)} aria-label={at('Move up')}><i className="fa-solid fa-arrow-up text-xs" /></button>
                <button className="icon-btn" disabled={i === list.length - 1 || reorder.isPending} onClick={() => move(i, 1)} aria-label={at('Move down')}><i className="fa-solid fa-arrow-down text-xs" /></button>
                <button className="icon-btn" aria-label={at('Edit')} onClick={() => setEditing({ id: c.id, name: c.name[SOURCE_LANG] ?? '', color: c.color, icon: c.icon, nameAll: c.name })}><i className="fa-solid fa-pen" /></button>
              </>
            )}
            {can('activities.delete') && <button
              className="icon-btn hover:!text-rose-600"
              aria-label={at('Delete')}
              onClick={async () => {
                const ok = await confirm({
                  title: at('Delete “{name}”?', { name: pickLocalized(c.name, SOURCE_LANG) }),
                  message: at('Activities in this category keep their photos and become uncategorised.'),
                  confirmLabel: at('Delete'),
                  danger: true,
                });
                if (ok) remove.mutate(c.id);
              }}
            >
              <i className="fa-solid fa-trash" />
            </button>}
          </li>
        ))}
      </ul>
      <CategoryModal editing={editing} onClose={() => setEditing(null)} />
    </section>
  );
}
