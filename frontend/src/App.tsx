import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { BrowserSentryStarter, SentryRoutes } from './telemetry/sentry';
import { Loader, Title } from '@stockbot/ui/primitives';
import { useHouseholdSession } from './components/auth/householdSession';
import { HouseholdGate } from './components/auth/HouseholdGate';
import { InviteAcceptPage } from './components/auth/InviteAcceptPage';
import { ResetPasswordPage } from './components/auth/ResetPasswordPage';
import { SetupPage } from './components/auth/SetupPage';
import './components/household/household.css';
import { ScanAlertHost } from './components/queue/ScanAlertHost';
import { ScanQueuePage } from './components/queue/ScanQueuePage';
import { PaneHost } from './components/inventory/PaneHost';
import { ItemRedirect } from './components/inventory/ItemRedirect';
import { ListViewProvider } from './components/inventory/ListViewProvider';
import { useListView } from './components/inventory/listViewContext';
import { AppMenu } from './components/shell/AppMenu';
import { ServerNoticeBanner } from './components/shell/ServerNoticeBanner';
import { CredentialsRevisionContext } from './credentialsRefresh';
import { RouterNavigation } from './sharedUi/RouterNavigation';
import { reportRoute } from './telemetry/client';
import './App.css';

const DevicesPage = lazy(() => import('./components/household/DevicesPage').then((m) => ({ default: m.DevicesPage })));
const HouseholdPage = lazy(() => import('./components/household/HouseholdPage').then((m) => ({ default: m.HouseholdPage })));
const HouseholdsPage = lazy(() => import('./components/household/HouseholdsPage').then((m) => ({ default: m.HouseholdsPage })));
const InventoryPage = lazy(() => import('./components/inventory/InventoryPage').then((m) => ({ default: m.InventoryPage })));
const ShoppingListPage = lazy(() => import('./components/shopping/ShoppingListPage').then((m) => ({ default: m.ShoppingListPage })));
const DiagnosticsPage = lazy(() => import('./components/diagnostics/DiagnosticsPage').then((m) => ({ default: m.DiagnosticsPage })));
const SettingsPage = lazy(() => import('./components/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const CategoryPage = lazy(() => import('./components/restock/CategoryPage').then((m) => ({ default: m.CategoryPage })));
const SuggestionsPage = lazy(() => import('./components/restock/SuggestionsPage').then((m) => ({ default: m.SuggestionsPage })));
const GroupDetailPage = lazy(() => import('./components/groups/GroupDetailPage').then((m) => ({ default: m.GroupDetailPage })));
const HistoryPage = lazy(() => import('./components/history/HistoryPage').then((m) => ({ default: m.HistoryPage })));
const LedgerPage = lazy(() => import('./components/history/LedgerPage').then((m) => ({ default: m.LedgerPage })));

function RouteTelemetry() {
  const { pathname } = useLocation();
  useEffect(() => {
    reportRoute(pathname);
  }, [pathname]);
  return null;
}

function InventoryNavLink() {
  const location = useLocation();
  const navigate = useNavigate();
  const listView = useListView();
  const onInventory = location.pathname === '/inventory';
  if (onInventory) {
    return (
      <a
        href="/inventory"
        className="app-nav-link active"
        aria-current="page"
        onClick={(event) => {
          event.preventDefault();
          listView.requestReset();
          void navigate('/inventory', { replace: true });
        }}
      >
        Inventory
      </a>
    );
  }
  return <NavLink to={listView.rememberedUrl('/inventory')} className="app-nav-link">Inventory</NavLink>;
}

function SignedInApp() {
  const { pathname } = useLocation();
  const { auth } = useHouseholdSession();
  const hasNoHousehold = auth?.kind === 'account' && auth.households.length === 0;
  const [credentialsRevision, setCredentialsRevision] = useState(0);
  const notifyCredentialsChanged = useCallback(() => {
    setCredentialsRevision((current) => current + 1);
  }, []);

  return (
    <ListViewProvider>
    <CredentialsRevisionContext.Provider value={credentialsRevision}>
      <RouteTelemetry />
      <BrowserSentryStarter />
      <ScanAlertHost />
      <div className="app-shell" data-ui="app-shell">
          <header className="app-shell-header" data-ui="app-shell-header">
            <div className="app-header" data-testid="app-header">
              <div className="app-header-brand">
                <Title order={3} size="h4" webHook="app-header-wordmark"><img className="app-header-mark" src="/mark.svg" alt="" width={28} height={28} />{"Stockbot"}</Title>
              </div>
              <nav aria-label="Sections" className="app-nav">
                <NavLink to="/" end className="app-nav-link">Scan Queue</NavLink>
                <InventoryNavLink />
                <NavLink to="/history" className="app-nav-link">History</NavLink>
                <NavLink to="/shopping" className="app-nav-link">Shopping List</NavLink>
              </nav>
              <div className="app-header-menu">
                <AppMenu onCredentialsChanged={notifyCredentialsChanged} />
              </div>
            </div>
          </header>
          <main className="app-shell-main" data-ui="app-shell-main">
            {pathname !== '/' && <ServerNoticeBanner shell />}
            <div className="page-frame">
              <Suspense fallback={<Loader aria-label="Loading page" />}>
              <TracedRoutes>
                <Route path="/" element={hasNoHousehold ? <Navigate to="/households" replace /> : <PaneHost showPane><ScanQueuePage /></PaneHost>} />
                <Route path="/inventory" element={<InventoryPage key={auth?.activeHouseholdId ?? ''} />} />
                <Route path="/inventory/categories/:id" element={<PaneHost showPane><CategoryPage /></PaneHost>} />
                <Route path="/inventory/:itemId/history" element={<ItemRedirect history />} />
                <Route path="/items/:itemId" element={<ItemRedirect />} />
                <Route path="/history" element={<PaneHost showPane><LedgerPage /></PaneHost>} />
                <Route path="/shopping" element={<PaneHost showPane><ShoppingListPage /></PaneHost>} />
                <Route path="/diagnostics" element={<DiagnosticsPage />} />
                <Route path="/household" element={<HouseholdPage />} />
                <Route path="/households" element={<HouseholdsPage />} />
                <Route path="/devices" element={<DevicesPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/settings/categories" element={<SuggestionsPage />} />
                <Route path="/groups" element={<Navigate to="/inventory?filter=groups" replace />} />
                <Route path="/groups/suggestions" element={<Navigate to="/inventory?review=1" replace />} />
                <Route path="/groups/:id" element={<PaneHost showPane><GroupDetailPage /></PaneHost>} />
                <Route path="/groups/:groupId/history" element={<PaneHost showPane><HistoryPage /></PaneHost>} />
              </TracedRoutes>
              </Suspense>
            </div>
          </main>
        </div>
    </CredentialsRevisionContext.Provider>
    </ListViewProvider>
  );
}

const TracedRoutes = SentryRoutes(Routes);

function PublicEntry() {
  const { pathname } = useLocation();
  const inviteCode = /^\/invite\/([^/]+)$/.exec(pathname)?.[1];
  if (pathname === '/setup') return <SetupPage />;
  if (inviteCode !== undefined) return <InviteAcceptPage code={decodeURIComponent(inviteCode)} />;
  const resetCode = /^\/reset\/([^/]+)$/.exec(pathname)?.[1];
  if (resetCode !== undefined) return <ResetPasswordPage code={decodeURIComponent(resetCode)} />;
  return (
    <HouseholdGate>
      <SignedInApp />
    </HouseholdGate>
  );
}

function App() {
  return (
    <BrowserRouter>
      <RouterNavigation>
        <PublicEntry />
      </RouterNavigation>
    </BrowserRouter>
  );
}

export default App
