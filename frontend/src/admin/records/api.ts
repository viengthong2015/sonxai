/** Types and data hooks for Records and Data setup (backend: /api/admin/records). */
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import type { Localized } from '../../lib/types';

export const R = '/admin/records';

export type ValueType = 'text' | 'long_text' | 'integer' | 'number' | 'date' | 'email' | 'phone' | 'yes_no' | 'option' | 'multi_option';
export const VALUE_TYPES: ValueType[] = ['text', 'long_text', 'integer', 'number', 'date', 'email', 'phone', 'yes_no', 'option', 'multi_option'];
export const OPTION_TYPES: ValueType[] = ['option', 'multi_option'];

export interface Rules {
  max_length?: number;
  min?: number;
  max?: number;
  decimals?: number;
  min_date?: string;
  max_date?: string;
  not_future?: boolean;
}

export interface RecAttribute {
  id: number;
  code: string;
  name: Localized;
  description: Localized;
  value_type: ValueType;
  option_set_id: number | null;
  rules: Rules;
  is_archived: boolean;
  usage?: { profiles: number; forms: number; values: boolean };
}

export interface RecOption {
  id?: number;
  code: string;
  label: Localized;
  is_active: boolean;
}

export interface RecOptionSet {
  id: number;
  code: string;
  name: Localized;
  options: RecOption[];
}

export interface PersonType {
  id: number;
  code: string;
  name: Localized;
  icon: string;
  sort_order: number;
  person_count: number;
}

export interface ProfileItem {
  attribute_id: number;
  required: boolean;
  unique: boolean;
  show_in_list: boolean;
  searchable: boolean;
  is_title: boolean;
  attribute: RecAttribute;
}

export interface DatasetField {
  id?: number;
  attribute_id: number;
  required: boolean;
  help: Localized;
  attribute: RecAttribute;
}

export interface DatasetSection {
  id?: number;
  title: Localized;
  fields: DatasetField[];
}

export interface Dataset {
  id: number;
  code: string;
  name: Localized;
  description: Localized;
  person_type_id: number;
  repeat: 'once' | 'many';
  is_active: boolean;
  entry_count: number;
  sections: DatasetSection[];
}

export type Values = Record<string, unknown>;

export interface PersonRow {
  id: number;
  display_name: string;
  columns: Record<string, string>;
  updated_at: string;
  is_archived: boolean;
}

export interface PersonList {
  items: PersonRow[];
  total: number;
  page: number;
  pages: number;
  columns: { attribute_id: number; name: Localized }[];
}

export interface PersonForm {
  dataset_id: number;
  name: Localized;
  repeat: 'once' | 'many';
  entries: number;
  last_entry_date: string | null;
}

export interface Person {
  id: number;
  person_type_id: number;
  values: Values;
  display_name: string;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
  forms?: PersonForm[];
}

export interface Entry {
  id: number;
  person_id: number;
  dataset_id: number;
  entry_date: string;
  values: Values;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
}

export interface HistoryItem {
  id: number;
  kind: 'person' | 'entry';
  record_id: number;
  action: 'create' | 'update' | 'archive' | 'restore' | 'delete';
  changes: Record<string, [unknown, unknown]>;
  user: string | null;
  at: string;
}

/* ---------------------------------------------------------------- structure */
export const useAttributes = () => useQuery({ queryKey: ['rec', 'attributes'], queryFn: () => api.get<RecAttribute[]>(`${R}/attributes`) });
export const useOptionSets = () => useQuery({ queryKey: ['rec', 'option-sets'], queryFn: () => api.get<RecOptionSet[]>(`${R}/option-sets`) });
export const usePersonTypes = () => useQuery({ queryKey: ['rec', 'person-types'], queryFn: () => api.get<PersonType[]>(`${R}/person-types`) });
export const useProfile = (typeId: number | undefined) =>
  useQuery({ queryKey: ['rec', 'profile', typeId], queryFn: () => api.get<ProfileItem[]>(`${R}/person-types/${typeId}/profile`), enabled: !!typeId });
export const useDatasets = () => useQuery({ queryKey: ['rec', 'datasets'], queryFn: () => api.get<Dataset[]>(`${R}/datasets`) });

/* ---------------------------------------------------------------- data */
export function usePersons(typeId: number | undefined, params: Record<string, string>) {
  const search = new URLSearchParams(params).toString();
  return useQuery({
    queryKey: ['rec', 'persons', typeId, search],
    queryFn: () => api.get<PersonList>(`${R}/person-types/${typeId}/persons?${search}`),
    enabled: !!typeId,
    placeholderData: keepPreviousData,
  });
}
export const usePerson = (id: number) => useQuery({ queryKey: ['rec', 'person', id], queryFn: () => api.get<Person>(`${R}/persons/${id}`), enabled: Number.isFinite(id) });
export const useEntries = (personId: number, datasetId: number) =>
  useQuery({ queryKey: ['rec', 'entries', personId, datasetId], queryFn: () => api.get<Entry[]>(`${R}/persons/${personId}/entries?dataset_id=${datasetId}`) });
export const useHistory = (personId: number, enabled = true) =>
  useQuery({ queryKey: ['rec', 'history', personId], queryFn: () => api.get<HistoryItem[]>(`${R}/persons/${personId}/history`), enabled });

/** Refresh every records query after a change. */
export function useRefreshRecords() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['rec'] });
}

/** Field errors from a 422 response: { "<attribute id>": "message" }. */
export function fieldErrors(e: unknown): Record<string, string> {
  if (e instanceof ApiError && e.detail && typeof e.detail === 'object' && 'errors' in e.detail) {
    const errors = (e.detail as { errors: unknown }).errors;
    if (errors && typeof errors === 'object') return errors as Record<string, string>;
  }
  return {};
}

export const isConflict = (e: unknown) => e instanceof ApiError && e.status === 409;
