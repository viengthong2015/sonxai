/**
 * Users & Roles on the screens: what the signed-in user may do (GET /auth/me → permissions, from
 * their role; "*" = everything). The server checks every action itself; screens only hide what it
 * would refuse anyway. The codes match backend/app/access.py.
 */
import type { ReactNode } from 'react';
import { useMe } from './auth';
import { EmptyState } from './components/ui';
import { useAT } from './i18n';

export type Permission =
  | 'dashboard.view'
  | 'stats.view'
  | 'pages.view' | 'pages.create' | 'pages.edit' | 'pages.delete'
  | 'activities.view' | 'activities.create' | 'activities.edit' | 'activities.delete'
  | 'applications.view' | 'applications.edit' | 'applications.delete'
  | 'records.view' | 'records.create' | 'records.edit' | 'records.delete' | 'records.setup'
  | 'settings.view' | 'settings.edit'
  | 'translations.view' | 'translations.edit'
  | 'languages.view' | 'languages.edit'
  | 'publish.view' | 'publish.publish'
  | 'users.view' | 'users.create' | 'users.edit' | 'users.delete';

/** Any of these lets a user pick or upload images and use the Auto-translate buttons. */
export const CONTENT_EDITING: Permission[] = ['pages.create', 'pages.edit', 'activities.create', 'activities.edit', 'settings.edit'];
/** Any of these lets a user open the draft preview of the website. */
export const CONTENT_VIEWING: Permission[] = ['pages.view', 'activities.view', 'settings.view', 'translations.view', 'publish.view'];

export type Can = ((code: Permission, scope?: { personTypeId?: number; datasetId?: number }) => boolean) & {
  /** True when any of the codes is granted. */
  any: (codes: Permission[]) => boolean;
};

export function useCan(): Can {
  const me = useMe();
  const granted = new Set(me.data?.permissions ?? []);
  const can = ((code: Permission, scope?: { personTypeId?: number; datasetId?: number }) => {
    if (granted.has('*') || granted.has(code)) return true;
    // Records roles may also be limited to one person type or form.
    if (scope?.personTypeId !== undefined && granted.has(`${code}:type:${scope.personTypeId}`)) return true;
    if (scope?.datasetId !== undefined && granted.has(`${code}:dataset:${scope.datasetId}`)) return true;
    return false;
  }) as Can;
  can.any = (codes) => codes.some((c) => can(c));
  return can;
}

/** Shows the page only to users allowed any of `need`; others see why they cannot. */
export function RequirePermission({ need, children }: { need: Permission[]; children: ReactNode }) {
  const can = useCan();
  const at = useAT();
  if (can.any(need)) return <>{children}</>;
  return (
    <EmptyState
      icon="fa-solid fa-lock"
      title={at('You do not have access to this page')}
      text={at('Your role does not include it. Ask an administrator if you need it.')}
    />
  );
}
