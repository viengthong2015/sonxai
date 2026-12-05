/**
 * A records form rendered from its configuration: each attribute gets the input its type needs.
 * Used for profiles, form entries, the form builder preview and the attribute preview.
 * Labels are shown in the admin's language (English fallback); errors come from the server
 * (keyed by attribute id) and appear under their field.
 */
import { pickLocalized } from '../../lib/i18n';
import type { Localized } from '../../lib/types';
import { Toggle } from '../components/ui';
import { useAdminI18n, useAT } from '../i18n';
import type { RecAttribute, RecOptionSet, Values } from './api';

export interface FormFieldDef {
  attribute: RecAttribute;
  required: boolean;
  help?: Localized;
}

export interface FormSection {
  title?: Localized;
  fields: FormFieldDef[];
}

interface FieldProps {
  field: FormFieldDef;
  value: unknown;
  onChange: (v: unknown) => void;
  error?: string;
  optionSets: Map<number, RecOptionSet>;
  disabled?: boolean;
}

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

function Input({ field, value, onChange, error, optionSets, disabled }: FieldProps) {
  const at = useAT();
  const { lang } = useAdminI18n();
  const a = field.attribute;
  const id = `rec-field-${a.id}`;
  const described = error ? `${id}-error` : field.help && pickLocalized(field.help, lang) ? `${id}-help` : undefined;
  const common = { id, disabled, 'aria-invalid': !!error || undefined, 'aria-describedby': described, 'aria-required': field.required || undefined };
  const cls = `input ${error ? '!border-rose-400 focus:!ring-rose-300' : ''}`;
  const rules = a.rules ?? {};

  switch (a.value_type) {
    case 'long_text':
      return <textarea {...common} className={`${cls} min-h-[96px]`} rows={4} maxLength={rules.max_length ?? 5000} value={str(value)} onChange={(e) => onChange(e.target.value)} />;
    case 'integer':
    case 'number':
      return (
        <input
          {...common}
          className={cls}
          type="number"
          inputMode={a.value_type === 'integer' ? 'numeric' : 'decimal'}
          step={a.value_type === 'integer' ? 1 : rules.decimals !== undefined ? 10 ** -rules.decimals : 'any'}
          min={rules.min}
          max={rules.max}
          value={str(value)}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case 'date':
      return (
        <input
          {...common}
          className={cls}
          type="date"
          min={rules.min_date}
          max={rules.not_future ? new Date().toISOString().slice(0, 10) : rules.max_date}
          value={str(value)}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case 'email':
      return <input {...common} className={cls} type="email" autoComplete="off" value={str(value)} onChange={(e) => onChange(e.target.value)} />;
    case 'phone':
      return <input {...common} className={cls} type="tel" inputMode="tel" placeholder="+856 20 …" value={str(value)} onChange={(e) => onChange(e.target.value)} />;
    case 'yes_no':
      return (
        <div className="flex items-center gap-3">
          <Toggle checked={value === true} onChange={(v) => onChange(v)} disabled={disabled} label={value === true ? at('Yes') : value === false ? at('No') : at('Not answered')} />
          {value !== undefined && value !== null && !field.required && (
            <button type="button" className="text-xs text-slate-500 hover:underline" onClick={() => onChange(null)} disabled={disabled}>{at('Clear')}</button>
          )}
        </div>
      );
    case 'option':
    case 'multi_option': {
      const set = a.option_set_id ? optionSets.get(a.option_set_id) : undefined;
      const selected = a.value_type === 'multi_option' ? (Array.isArray(value) ? (value as string[]) : []) : [str(value)].filter(Boolean);
      // Deactivated options only appear when a record still holds them.
      const options = (set?.options ?? []).filter((o) => o.is_active || selected.includes(o.code));
      const label = (o: (typeof options)[number]) => `${pickLocalized(o.label, lang) || o.code}${o.is_active ? '' : ` (${at('no longer used')})`}`;
      if (a.value_type === 'multi_option') {
        return (
          <fieldset {...common} className="flex flex-wrap gap-x-5 gap-y-2 pt-1">
            {options.map((o) => (
              <label key={o.code} className="inline-flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  className="w-4 h-4 accent-brand-600"
                  checked={selected.includes(o.code)}
                  disabled={disabled}
                  onChange={(e) => onChange(e.target.checked ? [...selected, o.code] : selected.filter((c) => c !== o.code))}
                />
                {label(o)}
              </label>
            ))}
          </fieldset>
        );
      }
      if (options.length <= 5) {
        return (
          <div role="radiogroup" aria-labelledby={`${id}-label`} aria-describedby={described} className="flex flex-wrap gap-x-5 gap-y-2 pt-1">
            {options.map((o) => (
              <label key={o.code} className="inline-flex items-center gap-2 text-sm text-slate-700">
                <input type="radio" name={id} className="w-4 h-4 accent-brand-600" checked={selected[0] === o.code} disabled={disabled} onChange={() => onChange(o.code)} />
                {label(o)}
              </label>
            ))}
            {selected.length > 0 && !field.required && (
              <button type="button" className="text-xs text-slate-500 hover:underline" onClick={() => onChange(null)} disabled={disabled}>{at('Clear')}</button>
            )}
          </div>
        );
      }
      return (
        <select {...common} className={cls} value={selected[0] ?? ''} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">{at('Choose…')}</option>
          {options.map((o) => <option key={o.code} value={o.code}>{label(o)}</option>)}
        </select>
      );
    }
    default:
      return <input {...common} className={cls} type="text" maxLength={rules.max_length ?? 255} value={str(value)} onChange={(e) => onChange(e.target.value)} />;
  }
}

export function DynamicForm({
  sections,
  values,
  onChange,
  errors = {},
  optionSets = [],
  disabled,
}: {
  sections: FormSection[];
  values: Values;
  onChange: (next: Values) => void;
  errors?: Record<string, string>;
  optionSets?: RecOptionSet[];
  disabled?: boolean;
}) {
  const at = useAT();
  const { lang } = useAdminI18n();
  const sets = new Map(optionSets.map((s) => [s.id, s]));
  return (
    <div className="space-y-6">
      {sections.map((section, si) => (
        <section key={si} className={sections.length > 1 || pickLocalized(section.title, lang) ? 'rounded-2xl border border-slate-200 p-4 sm:p-5' : ''}>
          {pickLocalized(section.title, lang) && <h3 className="font-bold text-slate-900 mb-4">{pickLocalized(section.title, lang)}</h3>}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-5 gap-y-4">
            {section.fields.map((f) => {
              const key = String(f.attribute.id);
              const wide = f.attribute.value_type === 'long_text' || f.attribute.value_type === 'multi_option';
              const help = pickLocalized(f.help, lang) || pickLocalized(f.attribute.description, lang);
              return (
                <div key={key} className={wide ? 'md:col-span-2' : ''}>
                  <label id={`rec-field-${key}-label`} htmlFor={`rec-field-${key}`} className="label">
                    {pickLocalized(f.attribute.name, lang) || f.attribute.code}
                    {f.required && <span className="text-rose-600 ml-0.5" aria-hidden="true">*</span>}
                    {f.required && <span className="sr-only"> ({at('required')})</span>}
                  </label>
                  <Input field={f} value={values[key]} onChange={(v) => onChange({ ...values, [key]: v })} error={errors[key]} optionSets={sets} disabled={disabled} />
                  {errors[key] ? (
                    <p id={`rec-field-${key}-error`} className="text-xs text-rose-600 mt-1.5" role="alert">{errors[key]}</p>
                  ) : help ? (
                    <p id={`rec-field-${key}-help`} className="text-xs text-slate-500 mt-1.5">{help}</p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {Object.keys(errors).some((k) => !sections.some((s) => s.fields.some((f) => String(f.attribute.id) === k))) && (
        <p className="text-sm text-rose-600" role="alert">{at('Some values could not be saved. Reload and try again.')}</p>
      )}
    </div>
  );
}
