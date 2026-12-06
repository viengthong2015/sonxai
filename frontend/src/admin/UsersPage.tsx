/**
 * Users & Roles: the accounts that can sign in to this admin panel, and the roles that decide
 * which menus each account sees and what it may do there. The server enforces every rule
 * (backend/app/access.py); this screen only hides what it would refuse.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../lib/api';
import { useToast } from '../lib/toast';
import type { PermissionArea, Role, User } from '../lib/types';
import { useMe } from './auth';
import { Badge, EmptyState, ErrorBlock, LoadingBlock, Modal, PageTitle, Spinner, Toggle, useConfirm, useDates } from './components/ui';
import { msg, useAdminI18n, useAT } from './i18n';
import { useCan } from './permissions';

type Tab = 'users' | 'roles';

const useUsers = () => useQuery({ queryKey: ['users'], queryFn: () => api.get<User[]>('/admin/users') });
const useRoles = () => useQuery({ queryKey: ['roles'], queryFn: () => api.get<Role[]>('/admin/roles') });
const usePermissionAreas = () => useQuery({ queryKey: ['permission-areas'], queryFn: () => api.get<PermissionArea[]>('/admin/permissions'), staleTime: Infinity });

/** Nobody can hand out more than they have: what the signed-in user may give to others. */
function useGrantable() {
  const me = useMe();
  return useMemo(() => {
    const mine = new Set(me.data?.permissions ?? []);
    const full = mine.has('*');
    return {
      full,
      code: (code: string) => full || mine.has(code),
      role: (role: Pick<Role, 'permissions'> | null | undefined) => full || (!!role && !role.permissions.includes('*') && role.permissions.every((c) => mine.has(c))),
    };
  }, [me.data?.permissions]);
}

function roleName(role: { name: string; is_system: boolean }, at: (s: string) => string) {
  return role.is_system ? at('Administrator') : role.name;
}

/* ================================================================ users */
function UserModal({ open, onClose, user }: { open: boolean; onClose: () => void; user: User | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const me = useMe();
  const at = useAT();
  const roles = useRoles();
  const grant = useGrantable();
  const { languages } = useAdminI18n();
  const [form, setForm] = useState({ username: '', full_name: '', password: '', is_active: true, role_id: '', language: '' });
  const [error, setError] = useState<string | null>(null);
  const isSelf = user?.id === me.data?.id;

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm({
      username: user?.username ?? '',
      full_name: user?.full_name ?? '',
      password: '',
      is_active: user?.is_active ?? true,
      role_id: user?.role ? String(user.role.id) : '',
      language: user?.language ?? '',
    });
  }, [open, user]);

  const save = useMutation({
    mutationFn: () => {
      const common = { full_name: form.full_name, role_id: Number(form.role_id), language: form.language || null };
      return user
        ? api.put<User>(`/admin/users/${user.id}`, { ...common, is_active: form.is_active, password: form.password || null })
        : api.post<User>('/admin/users', { ...common, username: form.username, password: form.password });
    },
    onSuccess: (saved) => {
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['roles'] });
      if (saved.id === me.data?.id) qc.invalidateQueries({ queryKey: ['me'] });
      toast(user ? at('User updated') : at('User created'));
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    save.mutate();
  };

  // Roles this user may be given: those within the signed-in user's own permissions (and the current one).
  const choices = (roles.data ?? []).filter((r) => grant.role(r) || String(r.id) === form.role_id);

  return (
    <Modal open={open} onClose={onClose} title={user ? at('Edit {name}', { name: user.username }) : at('New user')} size="sm">
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="u-username">{at('Username')}</label>
          <input id="u-username" className="input" required minLength={3} maxLength={64} pattern="[A-Za-z0-9_.\-]+" disabled={!!user} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="u-name">{at('Full name')}</label>
          <input id="u-name" className="input" maxLength={120} value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="u-role">{at('Role')}</label>
          <select id="u-role" className="input" required disabled={isSelf} value={form.role_id} onChange={(e) => setForm({ ...form, role_id: e.target.value })}>
            <option value="" disabled>{at('Choose a role…')}</option>
            {choices.map((r) => (
              <option key={r.id} value={r.id}>{roleName(r, at)}</option>
            ))}
          </select>
          <p className="text-xs text-slate-400 mt-1">
            {isSelf ? at('You cannot change your own role.') : at('The role decides which menus this person sees and what they may do there.')}
          </p>
        </div>
        <div>
          <label className="label" htmlFor="u-lang">{at('Language')}</label>
          <select id="u-lang" className="input" value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })}>
            <option value="">{at('Not set (the language last used in that browser)')}</option>
            {languages.map((l) => (
              <option key={l.code} value={l.code} lang={l.code}>{l.name}</option>
            ))}
          </select>
          <p className="text-xs text-slate-400 mt-1">{at('The admin panel opens in this language when they sign in. They can change it themselves at the top of the screen.')}</p>
        </div>
        {!isSelf && (
          <div>
            <label className="label" htmlFor="u-password">{user ? at('Reset password') : at('Password')}</label>
            <input id="u-password" type="password" className="input" required={!user} minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder={user ? at('Leave empty to keep the current password') : at('At least 8 characters.')} autoComplete="new-password" />
          </div>
        )}
        {user && !isSelf && <Toggle checked={form.is_active} onChange={(v) => setForm({ ...form, is_active: v })} label={at('Account active (can sign in)')} />}
        {isSelf && <p className="text-xs text-slate-500">{at('To change your own password, use the account menu in the top-right corner.')}</p>}
        {error && <p className="text-sm text-rose-600 whitespace-pre-line" role="alert">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={onClose}>{at('Cancel')}</button>
          <button className="btn-primary" disabled={save.isPending}>{save.isPending && <Spinner className="w-4 h-4" />} {at('Save')}</button>
        </div>
      </form>
    </Modal>
  );
}

function UsersTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const me = useMe();
  const can = useCan();
  const at = useAT();
  const { timeAgo } = useDates();
  const { languages } = useAdminI18n();
  const users = useUsers();
  const roles = useRoles();
  const grant = useGrantable();
  const [editing, setEditing] = useState<User | null>(null);
  const [open, setOpen] = useState(false);

  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/admin/users/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['roles'] });
      toast(at('User removed'));
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const roleById = new Map((roles.data ?? []).map((r) => [r.id, r]));
  // Someone whose role may do more than you is not yours to change.
  const manageable = (u: User) => grant.full || (!!u.role && grant.role(roleById.get(u.role.id)));

  if (users.isPending) return <LoadingBlock />;
  if (users.isError) return <ErrorBlock message={errorMessage(users.error)} onRetry={() => users.refetch()} />;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <p className="text-sm text-slate-500 flex-1 min-w-[200px]">{at('People who can sign in to this admin panel. Each one has a role.')}</p>
        {can('users.create') && (
          <button className="btn-primary" onClick={() => { setEditing(null); setOpen(true); }}>
            <i className="fa-solid fa-user-plus" /> {at('Add user')}
          </button>
        )}
      </div>
      <div className="card divide-y divide-slate-100">
        {users.data.map((u) => {
          const lang = languages.find((l) => l.code === u.language);
          const mine = manageable(u);
          return (
            <div key={u.id} className="flex items-center gap-3 px-4 py-3.5">
              <span className={`w-10 h-10 rounded-full text-white text-sm font-bold flex items-center justify-center shrink-0 ${u.is_active ? 'bg-lapis-700' : 'bg-slate-300'}`}>
                {(u.full_name || u.username).slice(0, 1).toUpperCase()}
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-slate-900">{u.full_name || u.username}</span>
                  <span className="text-sm text-slate-400">@{u.username}</span>
                  {u.id === me.data?.id && <Badge tone="green">{at('You')}</Badge>}
                  {!u.is_active && <Badge tone="rose">{at('Disabled')}</Badge>}
                </div>
                <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5">
                  {u.role ? (
                    <span className={u.role.is_system ? 'font-semibold text-violet-700' : 'font-semibold text-slate-700'}>
                      <i className="fa-solid fa-user-tag mr-1" />
                      {roleName(u.role, at)}
                    </span>
                  ) : (
                    <span className="font-semibold text-amber-700"><i className="fa-solid fa-triangle-exclamation mr-1" />{at('No role: cannot do anything')}</span>
                  )}
                  {lang && <span><i className="fa-solid fa-language mr-1" />{lang.name}</span>}
                  <span className="text-slate-400">{at('Last sign-in {when}', { when: timeAgo(u.last_login_at) })}</span>
                </div>
              </div>
              {can('users.edit') && mine && (
                <button className="icon-btn" aria-label={at('Edit')} title={at('Edit')} onClick={() => { setEditing(u); setOpen(true); }}><i className="fa-solid fa-pen" /></button>
              )}
              {can('users.delete') && mine && u.id !== me.data?.id && (
                <button
                  className="icon-btn hover:!text-rose-600"
                  aria-label={at('Delete')}
                  title={at('Delete')}
                  onClick={async () => {
                    if (await confirm({ title: at('Remove {name}?', { name: u.username }), message: at('They will no longer be able to sign in.'), confirmLabel: at('Remove'), danger: true })) remove.mutate(u.id);
                  }}
                >
                  <i className="fa-solid fa-trash" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <UserModal open={open} onClose={() => setOpen(false)} user={editing} />
    </>
  );
}

/* ================================================================ roles */
const ACTION_LABEL: Record<string, string> = {
  view: msg('View'),
  create: msg('Create'),
  edit: msg('Edit'),
  delete: msg('Delete'),
  publish: msg('Publish'),
  manage: msg('Manage'),
};
const COLUMNS = ['view', 'create', 'edit', 'delete'];

/** Which menus a role opens and what it may do there, as a grid of check boxes. */
function PermissionGrid({ areas, value, onChange }: { areas: PermissionArea[]; value: Set<string>; onChange: (next: Set<string>) => void }) {
  const at = useAT();
  const grant = useGrantable();
  const toggle = (area: PermissionArea, action: string, code: string, on: boolean) => {
    const next = new Set(value);
    const view = area.actions.find((a) => a.action === 'view')?.code;
    if (on) {
      next.add(code);
      if (view) next.add(view); // creating, changing or deleting needs the menu itself
    } else if (action === 'view') {
      area.actions.forEach((a) => next.delete(a.code)); // no menu, nothing to do there
    } else {
      next.delete(code);
    }
    onChange(next);
  };
  const cell = (area: PermissionArea, action: string, code: string) => {
    const allowed = grant.code(code);
    return (
      <label className={`inline-flex items-center gap-1.5 ${allowed ? 'cursor-pointer' : 'opacity-40 cursor-not-allowed'}`} title={allowed ? undefined : at('You cannot give a permission you do not have yourself.')}>
        <input
          type="checkbox"
          className="w-4 h-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
          checked={value.has(code)}
          disabled={!allowed}
          onChange={(e) => toggle(area, action, code, e.target.checked)}
          aria-label={`${at(area.label)}: ${at(ACTION_LABEL[action] ?? action)}`}
        />
        {!COLUMNS.includes(action) && <span className="text-xs font-semibold text-slate-600">{at(ACTION_LABEL[action] ?? action)}</span>}
      </label>
    );
  };
  return (
    <div className="overflow-x-auto -mx-1">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs font-bold uppercase tracking-wider text-slate-500 border-b border-slate-100">
            <th className="py-2 px-1">{at('Menu')}</th>
            {COLUMNS.map((c) => <th key={c} className="py-2 px-2 text-center">{at(ACTION_LABEL[c])}</th>)}
            <th className="py-2 px-2">{at('Other')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {areas.map((area) => (
            <tr key={area.key}>
              <td className="py-2 px-1 font-semibold text-slate-800 whitespace-nowrap">{at(area.label)}</td>
              {COLUMNS.map((c) => {
                const a = area.actions.find((x) => x.action === c);
                return <td key={c} className="py-2 px-2 text-center">{a ? cell(area, a.action, a.code) : <span className="text-slate-300">—</span>}</td>;
              })}
              <td className="py-2 px-2 whitespace-nowrap">
                {area.actions.filter((a) => !COLUMNS.includes(a.action)).map((a) => <span key={a.code} className="mr-3">{cell(area, a.action, a.code)}</span>)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RoleModal({ open, onClose, role }: { open: boolean; onClose: () => void; role: Role | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const at = useAT();
  const areas = usePermissionAreas();
  const grant = useGrantable();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [codes, setCodes] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setName(role?.name ?? '');
    setDescription(role?.description ?? '');
    setCodes(new Set(role?.permissions ?? []));
  }, [open, role]);

  const save = useMutation({
    mutationFn: () => {
      const body = { name, description, permissions: [...codes] };
      return role ? api.put<Role>(`/admin/roles/${role.id}`, body) : api.post<Role>('/admin/roles', body);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['roles'] });
      qc.invalidateQueries({ queryKey: ['users'] });
      // The signed-in user's own role may have changed: refresh what the screens show them.
      qc.invalidateQueries({ queryKey: ['me'] });
      toast(role ? at('Role saved') : at('Role created'));
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const all = (areas.data ?? []).flatMap((a) => a.actions.map((x) => x.code)).filter(grant.code);
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={role ? at('Edit role “{name}”', { name: role.name }) : at('New role')}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>{at('Cancel')}</button>
          <button type="submit" form="role-form" className="btn-primary" disabled={save.isPending}>{save.isPending && <Spinner className="w-4 h-4" />} {at('Save')}</button>
        </>
      }
    >
      <form
        id="role-form"
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          save.mutate();
        }}
      >
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="label" htmlFor="r-name">{at('Name')}</label>
            <input id="r-name" className="input" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder={at('e.g. Teacher, Website editor')} />
          </div>
          <div>
            <label className="label" htmlFor="r-desc">{at('Description')}</label>
            <input id="r-desc" className="input" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
        </div>
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <h4 className="font-bold text-slate-900 flex-1">{at('Permissions')}</h4>
            <button type="button" className="btn-secondary !py-1 !text-xs" onClick={() => setCodes(new Set(all))}>{at('Select all')}</button>
            <button type="button" className="btn-secondary !py-1 !text-xs" onClick={() => setCodes(new Set())}>{at('Clear')}</button>
          </div>
          <p className="text-xs text-slate-500 mb-3">{at('“View” shows the menu in the sidebar. The other boxes allow adding, changing and removing things there. The User manual is open to everyone.')}</p>
          {areas.isPending ? <LoadingBlock /> : areas.isError ? <ErrorBlock message={errorMessage(areas.error)} onRetry={() => areas.refetch()} /> : <PermissionGrid areas={areas.data} value={codes} onChange={setCodes} />}
        </div>
        {error && <p className="text-sm text-rose-600 whitespace-pre-line" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

function RolesTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const can = useCan();
  const at = useAT();
  const roles = useRoles();
  const areas = usePermissionAreas();
  const grant = useGrantable();
  const [editing, setEditing] = useState<Role | null>(null);
  const [open, setOpen] = useState(false);

  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/admin/roles/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['roles'] });
      toast(at('Role deleted'));
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  /** The menus a role opens, for the summary under its name. */
  const menus = (r: Role) => (areas.data ?? []).filter((a) => a.actions.some((x) => r.permissions.includes(x.code))).map((a) => at(a.label));

  if (roles.isPending) return <LoadingBlock />;
  if (roles.isError) return <ErrorBlock message={errorMessage(roles.error)} onRetry={() => roles.refetch()} />;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <p className="text-sm text-slate-500 flex-1 min-w-[200px]">{at('A role decides which menus its users see and what they may do there.')}</p>
        {can('users.create') && (
          <button className="btn-primary" onClick={() => { setEditing(null); setOpen(true); }}>
            <i className="fa-solid fa-plus" /> {at('New role')}
          </button>
        )}
      </div>
      {roles.data.length === 1 && (
        <div className="mb-4">
          <EmptyState icon="fa-solid fa-user-tag" title={at('Only the Administrator role so far')} text={at('Make a role for each kind of work, such as “Teacher” for Records or “Website editor” for pages and activities.')} />
        </div>
      )}
      <div className="card divide-y divide-slate-100">
        {roles.data.map((r) => {
          const list = menus(r);
          const mine = grant.role(r);
          return (
            <div key={r.id} className="flex items-start gap-3 px-4 py-3.5">
              <span className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${r.is_system ? 'bg-violet-50 text-violet-600' : 'bg-brand-50 text-brand-600'}`}>
                <i className={r.is_system ? 'fa-solid fa-crown' : 'fa-solid fa-user-tag'} />
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-slate-900">{roleName(r, at)}</span>
                  {r.is_system && <Badge tone="violet">{at('Built in')}</Badge>}
                  <span className="text-xs text-slate-400">{r.user_count === 1 ? at('1 user') : at('{n} users', { n: r.user_count })}</span>
                </div>
                {(r.is_system || r.description) && (
                  <div className="text-sm text-slate-500">{r.is_system ? at('Full access to everything, including users and roles. Cannot be changed.') : r.description}</div>
                )}
                {!r.is_system && (
                  <div className="text-xs text-slate-500 mt-1">
                    {list.length ? list.join(' · ') : <span className="text-amber-700">{at('No permissions yet: its users cannot do anything.')}</span>}
                  </div>
                )}
              </div>
              {!r.is_system && can('users.edit') && mine && (
                <button className="icon-btn" aria-label={at('Edit')} title={at('Edit')} onClick={() => { setEditing(r); setOpen(true); }}><i className="fa-solid fa-pen" /></button>
              )}
              {!r.is_system && can('users.delete') && mine && (
                <button
                  className="icon-btn hover:!text-rose-600"
                  aria-label={at('Delete')}
                  title={at('Delete')}
                  onClick={async () => {
                    if (await confirm({ title: at('Delete the role “{name}”?', { name: r.name }), message: at('Roles that people still have cannot be deleted: give them another role first.'), confirmLabel: at('Delete'), danger: true })) remove.mutate(r.id);
                  }}
                >
                  <i className="fa-solid fa-trash" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <RoleModal open={open} onClose={() => setOpen(false)} role={editing} />
    </>
  );
}

/* ================================================================ page */
export function UsersPage() {
  const at = useAT();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'roles' ? 'roles' : 'users';
  const tabs: { id: Tab; icon: string; label: string }[] = [
    { id: 'users', icon: 'fa-solid fa-users', label: at('Users') },
    { id: 'roles', icon: 'fa-solid fa-user-tag', label: at('Roles') },
  ];
  return (
    <>
      <PageTitle title={at('Users & Roles')} subtitle={at('Who can sign in, and what each person may see and do.')} />
      <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-xl mb-5 w-fit" role="tablist" aria-label={at('Users & Roles')}>
        {tabs.map((x) => (
          <button
            key={x.id}
            role="tab"
            aria-selected={tab === x.id}
            onClick={() => setParams(x.id === 'users' ? {} : { tab: x.id }, { replace: true })}
            className={`px-4 py-1.5 rounded-lg text-sm font-semibold ${tab === x.id ? 'bg-white shadow-sm text-brand-800' : 'text-slate-500 hover:text-slate-800'}`}
          >
            <i className={`${x.icon} mr-1.5`} />
            {x.label}
          </button>
        ))}
      </div>
      {tab === 'users' ? <UsersTab /> : <RolesTab />}
    </>
  );
}
