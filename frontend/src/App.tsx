import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { RequireAuth, SessionWatcher } from './admin/auth';
import { AdminI18nOutlet } from './admin/i18n';
import type { Permission } from './admin/permissions';
import { ActivityPage } from './public/activities/ActivityPage';
import { NotFound, PageView } from './public/PageView';
import { FullPageSpinner, PublicLayout } from './public/PublicLayout';

/** Admin screens are code-split so website visitors never download the editor. */
function lazyNamed<M extends Record<string, unknown>>(loader: () => Promise<M>, name: keyof M) {
  return lazy(() => loader().then((m) => ({ default: m[name] as ComponentType })));
}

/** An admin screen shown only to users whose role allows any of `need` (Users & Roles). The
 * server refuses the screen's data anyway; this explains why instead of showing errors. */
function lazyAdmin<M extends Record<string, unknown>>(loader: () => Promise<M>, name: keyof M, need: Permission[]) {
  return lazy(() =>
    Promise.all([loader(), import('./admin/permissions')]).then(([m, { RequirePermission }]) => {
      const Page = m[name] as ComponentType;
      return { default: () => <RequirePermission need={need}><Page /></RequirePermission> };
    }),
  );
}

const AdminLayout = lazyNamed(() => import('./admin/AdminLayout'), 'AdminLayout');
const LoginPage = lazyNamed(() => import('./admin/LoginPage'), 'LoginPage');
// The Dashboard, or the first screen the user's role allows.
const AdminHome = lazy(() =>
  Promise.all([import('./admin/AdminLayout'), import('./admin/DashboardPage')]).then(([layout, dash]) => ({
    default: () => <layout.AdminHome dashboard={<dash.DashboardPage />} />,
  })),
);
const RequirePreview = lazy(() =>
  import('./admin/permissions').then(({ RequirePermission, CONTENT_VIEWING }) => ({
    default: ({ children }: { children: ReactNode }) => <RequirePermission need={CONTENT_VIEWING}>{children}</RequirePermission>,
  })),
);
const MenusPage = lazyAdmin(() => import('./admin/MenusPage'), 'MenusPage', ['pages.view']);
const PageEditor = lazyAdmin(() => import('./admin/PageEditor'), 'PageEditor', ['pages.view']);
const ApplicationsPage = lazyAdmin(() => import('./admin/ApplicationsPage'), 'ApplicationsPage', ['applications.view']);
const SettingsPage = lazyAdmin(() => import('./admin/SettingsPage'), 'SettingsPage', ['settings.view']);
const PublishPage = lazyAdmin(() => import('./admin/PublishPage'), 'PublishPage', ['publish.view']);
const UsersPage = lazyAdmin(() => import('./admin/UsersPage'), 'UsersPage', ['users.view']);
const TranslationsPage = lazyAdmin(() => import('./admin/TranslationsPage'), 'TranslationsPage', ['translations.view']);
const LanguagesPage = lazyAdmin(() => import('./admin/LanguagesPage'), 'LanguagesPage', ['languages.view']);
const HelpPage = lazyNamed(() => import('./admin/HelpPage'), 'HelpPage');
const StatsPage = lazyAdmin(() => import('./admin/StatsPage'), 'StatsPage', ['stats.view']);
const RecordsSetupPage = lazyAdmin(() => import('./admin/records/SetupPage'), 'SetupPage', ['records.setup']);
const RecordsPage = lazyAdmin(() => import('./admin/records/RecordsPage'), 'RecordsPage', ['records.view']);
const PersonPage = lazyAdmin(() => import('./admin/records/PersonPage'), 'PersonPage', ['records.view']);
const ActivitiesPage = lazyAdmin(() => import('./admin/activities/ActivitiesPage'), 'ActivitiesPage', ['activities.view']);
const ActivityEditor = lazyAdmin(() => import('./admin/activities/ActivityEditor'), 'ActivityEditor', ['activities.view']);

export default function App() {
  return (
    <>
      <SessionWatcher />
      <Suspense fallback={<FullPageSpinner />}>
        <Routes>
          {/* Admin (with the staff member's admin-panel language) */}
          <Route element={<AdminI18nOutlet />}>
            <Route path="/admin/login" element={<LoginPage />} />
            <Route
              path="/admin/preview"
              element={
                <RequireAuth>
                  <RequirePreview>
                    <PublicLayout mode="preview" />
                  </RequirePreview>
                </RequireAuth>
              }
            >
              <Route index element={<PageView />} />
              <Route path="activities/:slug" element={<ActivityPage />} />
              <Route path=":slug" element={<PageView />} />
              <Route path="*" element={<NotFound />} />
            </Route>
            <Route
              path="/admin"
              element={
                <RequireAuth>
                  <AdminLayout />
                </RequireAuth>
              }
            >
              <Route index element={<AdminHome />} />
              <Route path="menus" element={<MenusPage />} />
              <Route path="menus/:id" element={<PageEditor />} />
              <Route path="applications" element={<ApplicationsPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="translations" element={<TranslationsPage />} />
              <Route path="languages" element={<LanguagesPage />} />
              <Route path="publish" element={<PublishPage />} />
              <Route path="users" element={<UsersPage />} />
              <Route path="help" element={<HelpPage />} />
              <Route path="stats" element={<StatsPage />} />
              <Route path="records" element={<RecordsPage />} />
              <Route path="records/persons/:id" element={<PersonPage />} />
              <Route path="records/setup" element={<RecordsSetupPage />} />
              <Route path="activities" element={<ActivitiesPage />} />
              <Route path="activities/:id" element={<ActivityEditor />} />
              <Route path="*" element={<Navigate to="/admin" replace />} />
            </Route>
          </Route>

          {/* Public website (published content only) */}
          <Route element={<PublicLayout mode="live" />}>
            <Route index element={<PageView />} />
            <Route path="activities/:slug" element={<ActivityPage />} />
            <Route path=":slug" element={<PageView />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </Suspense>
    </>
  );
}
