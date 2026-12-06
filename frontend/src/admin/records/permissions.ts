/**
 * What the signed-in user may do with records: the Users & Roles check (../permissions.tsx).
 * The server sends entries such as "records.edit", "records.edit:type:3" or "records.view:dataset:7".
 */
export { useCan } from '../permissions';

export type RecordAction = 'records.setup' | 'records.view' | 'records.create' | 'records.edit' | 'records.delete';
