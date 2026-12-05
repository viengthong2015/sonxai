/**
 * What the signed-in user may do with records. The server decides (GET /auth/me → permissions);
 * screens only hide what is not allowed. "*" = everything (no roles yet). When roles arrive the
 * server sends entries such as "records.edit", "records.edit:type:3" or "records.view:dataset:7".
 */
import { useMe } from '../auth';

export type RecordAction = 'records.setup' | 'records.view' | 'records.create' | 'records.edit' | 'records.delete';

export function useCan() {
  const me = useMe();
  const granted = new Set(me.data?.permissions ?? []);
  return (action: RecordAction, scope?: { personTypeId?: number; datasetId?: number }) => {
    if (granted.has('*') || granted.has(action)) return true;
    if (scope?.personTypeId !== undefined && granted.has(`${action}:type:${scope.personTypeId}`)) return true;
    if (scope?.datasetId !== undefined && granted.has(`${action}:dataset:${scope.datasetId}`)) return true;
    return false;
  };
}
