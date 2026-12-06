/**
 * Translations → Label translate → Data collection: the wording of the records screens set up
 * under Data setup (person types, attributes, dropdown options, forms, sections and help).
 * Each change is saved through the same setup endpoint that Data setup uses. Every item is read
 * again just before it is saved and only the edited language is changed on that fresh copy, so
 * setup changes someone made meanwhile (a new field, a switched-off option) are kept.
 */
import { useMutation } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api, errorMessage } from '../../lib/api';
import { pickLocalized, SOURCE_LANG } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import type { Localized } from '../../lib/types';
import { ErrorBlock, LoadingBlock } from '../components/ui';
import { useAT } from '../i18n';
import { useCan } from '../permissions';
import { TranslationTable, type Row } from '../languageTools';
import { R, useAttributes, useDatasets, useOptionSets, usePersonTypes, useRefreshRecords, type Dataset, type PersonType, type RecAttribute, type RecOptionSet } from './api';

export function RecordsLabels({ code, onDirty }: { code: string; onDirty?: (dirty: boolean) => void }) {
  const at = useAT();
  const can = useCan();
  const toast = useToast();
  const refresh = useRefreshRecords();
  const types = usePersonTypes();
  const attrs = useAttributes();
  const sets = useOptionSets();
  const forms = useDatasets();
  const queries = [types, attrs, sets, forms];

  /** Every translatable text, keyed so the save can find its owner again. */
  const texts = useMemo(() => {
    const out: { key: string; text: Localized; context: string }[] = [];
    const add = (key: string, text: Localized, context: string) => {
      if ((text[SOURCE_LANG] ?? '').trim()) out.push({ key, text, context });
    };
    const en = (t: Localized) => pickLocalized(t, SOURCE_LANG);
    for (const t of types.data ?? []) add(`type:${t.id}`, t.name, at('Person type'));
    for (const a of attrs.data ?? []) {
      add(`attr:${a.id}:name`, a.name, at('Attribute'));
      add(`attr:${a.id}:description`, a.description, `${at('Attribute')} · ${en(a.name)} · ${at('Description')}`);
    }
    for (const s of sets.data ?? []) {
      add(`set:${s.id}`, s.name, at('Option set'));
      for (const o of s.options) add(`opt:${s.id}:${o.code}`, o.label, `${at('Option')} · ${en(s.name)}`);
    }
    for (const d of forms.data ?? []) {
      add(`form:${d.id}:name`, d.name, at('Form'));
      add(`form:${d.id}:description`, d.description, `${at('Form')} · ${en(d.name)} · ${at('Description')}`);
      d.sections.forEach((s, i) => {
        add(`form:${d.id}:section:${i}`, s.title, `${at('Section')} · ${en(d.name)}`);
        for (const f of s.fields) add(`form:${d.id}:help:${i}:${f.attribute_id}`, f.help, `${at('Help')} · ${en(d.name)} · ${en(f.attribute.name)}`);
      });
    }
    return out;
  }, [types.data, attrs.data, sets.data, forms.data, at]);

  const rows = useMemo<Row[]>(() => texts.map((t) => ({ key: t.key, english: t.text[SOURCE_LANG] ?? '', context: t.context })), [texts]);
  const saved = useMemo(() => Object.fromEntries(texts.map((t) => [t.key, t.text[code] ?? ''])), [texts, code]);

  const save = useMutation({
    mutationFn: async (next: Record<string, string>) => {
      const changed = (key: string) => key in saved && (next[key] ?? '') !== saved[key];
      /** The text with this language replaced when its row was edited. */
      const apply = (key: string, text: Localized) => (changed(key) ? { ...text, [code]: next[key] ?? '' } : text);
      const any = (prefix: string) => Object.keys(saved).some((k) => (k === prefix || k.startsWith(`${prefix}:`)) && changed(k));

      const en = (t: Localized) => t[SOURCE_LANG] ?? '';
      const stale = (name: Localized) =>
        new Error(at('Someone changed “{name}” while you were translating. Reload the page, then translate it again.', { name: en(name) }));

      if ((types.data ?? []).some((t) => any(`type:${t.id}`))) {
        const fresh = await api.get<PersonType[]>(`${R}/person-types`);
        for (const t of fresh) {
          if (any(`type:${t.id}`)) await api.put(`${R}/person-types/${t.id}`, { code: t.code, name: apply(`type:${t.id}`, t.name), icon: t.icon });
        }
      }
      for (const { id } of attrs.data ?? []) {
        if (!any(`attr:${id}`)) continue;
        const a = await api.get<RecAttribute>(`${R}/attributes/${id}`);
        await api.put(`${R}/attributes/${id}`, {
          code: a.code,
          name: apply(`attr:${id}:name`, a.name),
          description: apply(`attr:${id}:description`, a.description),
          value_type: a.value_type,
          option_set_id: a.option_set_id,
          rules: a.rules,
        });
      }
      for (const { id } of sets.data ?? []) {
        if (!any(`set:${id}`) && !any(`opt:${id}`)) continue;
        const set = await api.get<RecOptionSet>(`${R}/option-sets/${id}`);
        await api.put(`${R}/option-sets/${id}`, {
          code: set.code,
          name: apply(`set:${id}`, set.name),
          options: set.options.map((o) => ({ ...(o.id ? { id: o.id } : {}), code: o.code, label: apply(`opt:${id}:${o.code}`, o.label), is_active: o.is_active })),
        });
      }
      for (const cached of forms.data ?? []) {
        const id = cached.id;
        if (!any(`form:${id}`)) continue;
        const d = await api.get<Dataset>(`${R}/datasets/${id}`);
        // Section rows are matched by position: refuse if the sections changed meanwhile.
        const sameSections = d.sections.length === cached.sections.length && d.sections.every((s, i) => en(s.title) === en(cached.sections[i].title));
        if (!sameSections && Object.keys(saved).some((k) => (k.startsWith(`form:${id}:section:`) || k.startsWith(`form:${id}:help:`)) && changed(k))) throw stale(cached.name);
        await api.put(`${R}/datasets/${id}`, {
          code: d.code,
          name: apply(`form:${id}:name`, d.name),
          description: apply(`form:${id}:description`, d.description),
          person_type_id: d.person_type_id,
          repeat: d.repeat,
          is_active: d.is_active,
          sections: d.sections.map((s, i) => ({
            title: sameSections ? apply(`form:${id}:section:${i}`, s.title) : s.title,
            fields: s.fields.map((f) => ({ attribute_id: f.attribute_id, required: f.required, help: sameSections ? apply(`form:${id}:help:${i}:${f.attribute_id}`, f.help) : f.help })),
          })),
        });
      }
    },
    onSuccess: () => toast(at('Saved. The Records screens use the new wording right away.')),
    onError: (e) => toast(errorMessage(e), 'error'),
    // Reload either way: after a partial failure the table shows what was really saved.
    onSettled: () => refresh(),
  });

  const failed = queries.find((q) => q.isError);
  if (failed) return <ErrorBlock message={errorMessage(failed.error)} onRetry={() => queries.forEach((q) => q.refetch())} />;
  if (queries.some((q) => q.isPending)) return <LoadingBlock />;
  return (
    <TranslationTable
      code={code}
      rows={rows}
      saved={saved}
      saving={save.isPending}
      savedMessage={at('The field names, dropdown options, form names and help text that staff see under Records.')}
      onSave={(next) => save.mutate(next)}
      onDirty={onDirty}
      // Saved through Data setup, so it needs that permission (not translations.edit).
      canSave={can('records.setup')}
    />
  );
}
