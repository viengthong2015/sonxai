/** Fill in or edit one form entry for a person. */
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { pickLocalized } from '../../lib/i18n';
import { Modal, Spinner, useConfirm } from '../components/ui';
import { useAdminI18n, useAT } from '../i18n';
import { fieldErrors, isConflict, R, useOptionSets, useRefreshRecords, type Dataset, type Entry, type Values } from './api';
import { DynamicForm } from './DynamicForm';
import { useCan } from './permissions';
import { useDiscardGuard, valuesChanged } from './useDiscardGuard';

export function EntryEditor({ personId, dataset, entry, open, onClose }: { personId: number; dataset: Dataset; entry: Entry | null; open: boolean; onClose: () => void }) {
  const at = useAT();
  const can = useCan();
  const confirm = useConfirm();
  const refresh = useRefreshRecords();
  const { lang } = useAdminI18n();
  const sets = useOptionSets();
  const [values, setValues] = useState<Values>({});
  const [date, setDate] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [startDate, setStartDate] = useState('');
  useEffect(() => {
    if (!open) return;
    const first = entry?.entry_date ?? new Date().toISOString().slice(0, 10);
    setValues(entry?.values ?? {});
    setDate(first);
    setStartDate(first);
    setErrors({});
    setError(null);
    setConflict(false);
  }, [open, entry]);

  const save = useMutation({
    mutationFn: () =>
      entry
        ? api.put(`${R}/entries/${entry.id}`, { values, entry_date: date, updated_at: entry.updated_at })
        : api.post(`${R}/persons/${personId}/entries`, { dataset_id: dataset.id, entry_date: date, values }),
    onSuccess: () => {
      refresh();
      onClose();
    },
    onError: (e) => {
      setErrors(fieldErrors(e));
      setError(errorMessage(e));
      setConflict(isConflict(e) && !!entry);
    },
  });
  const remove = useMutation({
    mutationFn: () => api.del(`${R}/entries/${entry!.id}`),
    onSuccess: () => {
      refresh();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const dirty = open && (valuesChanged(values, entry?.values ?? {}) || date !== startDate);
  const close = useDiscardGuard(dirty, onClose);
  if (!open) return null;
  const editable = entry ? can('records.edit', { datasetId: dataset.id }) : can('records.create', { datasetId: dataset.id });

  return (
    <Modal open onClose={close} title={pickLocalized(dataset.name, lang)} size="lg">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          save.mutate();
        }}
        className="space-y-5"
      >
        {dataset.repeat === 'many' && (
          <div className="max-w-xs">
            <label className="label" htmlFor="entry-date">{at('Date')}</label>
            <input id="entry-date" type="date" className="input" required value={date} onChange={(e) => setDate(e.target.value)} disabled={!editable} />
          </div>
        )}
        <DynamicForm
          // Archived attributes are hidden from forms; their values stay on the entry.
          sections={dataset.sections
            .map((s) => ({ title: s.title, fields: s.fields.filter((f) => !f.attribute.is_archived).map((f) => ({ attribute: f.attribute, required: f.required, help: f.help })) }))
            .filter((s) => s.fields.length > 0)}
          values={values}
          onChange={setValues}
          errors={errors}
          optionSets={sets.data ?? []}
          disabled={!editable}
        />
        {error && !Object.keys(errors).length && (
          <div className="text-sm text-rose-600 flex items-center gap-3" role="alert">
            <span>{error}</span>
            {conflict && <button type="button" className="btn-secondary !py-1 !px-3 !text-xs" onClick={() => { refresh(); onClose(); }}>{at('Reload')}</button>}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {entry && can('records.delete', { datasetId: dataset.id }) && (
            <button
              type="button"
              className="btn-secondary hover:!text-rose-600 mr-auto"
              disabled={remove.isPending}
              onClick={async () => {
                const ok = await confirm({ title: at('Delete this entry?'), message: at('This cannot be undone.'), confirmLabel: at('Delete'), danger: true });
                if (ok) remove.mutate();
              }}
            >
              <i className="fa-solid fa-trash" /> {at('Delete entry')}
            </button>
          )}
          <button type="button" className="btn-secondary" onClick={close}>{at('Cancel')}</button>
          {editable && <button className="btn-primary" disabled={save.isPending}>{save.isPending && <Spinner className="w-4 h-4" />} {at('Save')}</button>}
        </div>
      </form>
    </Modal>
  );
}
