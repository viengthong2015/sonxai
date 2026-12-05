/** Showing stored record values as people read them (option labels, Yes/No, dates). */
import { pickLocalized } from '../../lib/i18n';
import type { AT } from '../i18n';
import type { RecAttribute, RecOptionSet } from './api';

export function displayValue(attr: RecAttribute | undefined, value: unknown, sets: RecOptionSet[], lang: string, at: AT): string {
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return '';
  if (!attr) return String(value);
  if (attr.value_type === 'yes_no') return value ? at('Yes') : at('No');
  if (attr.value_type === 'option' || attr.value_type === 'multi_option') {
    const set = sets.find((s) => s.id === attr.option_set_id);
    const label = (code: unknown) => {
      const o = set?.options.find((x) => x.code === code);
      return o ? pickLocalized(o.label, lang) || o.code : String(code);
    };
    return Array.isArray(value) ? value.map(label).join(', ') : label(value);
  }
  return String(value);
}
