import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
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
import { PageBack } from './components/shell/PageBack';
import { RouterNavigation } from './sharedUi/RouterNavigation';
import { reportRoute } from './telemetry/client';
import './App.css';

const loadDevicesPage = () => import('./components/household/DevicesPage');
const loadHouseholdPage = () => import('./components/household/HouseholdPage');
const loadHouseholdsPage = () => import('./components/household/HouseholdsPage');
const loadInventoryPage = () => import('./components/inventory/InventoryPage');
const loadShoppingListPage = () => import('./components/shopping/ShoppingListPage');
const loadDiagnosticsPage = () => import('./components/diagnostics/DiagnosticsPage');
const loadSettingsPage = () => import('./components/settings/SettingsPage');
const loadWhatsNewPage = () => import('./whatsNew/WhatsNewPage');
const loadCategoryPage = () => import('./components/restock/CategoryPage');
const loadSuggestionsPage = () => import('./components/restock/SuggestionsPage');
const loadGroupDetailPage = () => import('./components/groups/GroupDetailPage');
const loadHistoryPage = () => import('./components/history/HistoryPage');
const loadLedgerPage = () => import('./components/history/LedgerPage');
const routeLoaders = [
  loadDevicesPage,
  loadHouseholdPage,
  loadHouseholdsPage,
  loadInventoryPage,
  loadShoppingListPage,
  loadDiagnosticsPage,
  loadSettingsPage,
  loadCategoryPage,
  loadSuggestionsPage,
  loadGroupDetailPage,
  loadHistoryPage,
  loadLedgerPage,
];

// Fetch the route chunks right after the landing page paints so navigating
// still works if the connection drops afterwards.
function usePrefetchRoutes() {
  useEffect(() => {
    void Promise.allSettled(routeLoaders.map((load) => load())).then(() => {
      document.documentElement.dataset['routesPrefetched'] = 'true';
    });
  }, []);
}

const DevicesPage = lazy(() => loadDevicesPage().then((m) => ({ default: m.DevicesPage })));
const HouseholdPage = lazy(() => loadHouseholdPage().then((m) => ({ default: m.HouseholdPage })));
const HouseholdsPage = lazy(() => loadHouseholdsPage().then((m) => ({ default: m.HouseholdsPage })));
const InventoryPage = lazy(() => loadInventoryPage().then((m) => ({ default: m.InventoryPage })));
const ShoppingListPage = lazy(() => loadShoppingListPage().then((m) => ({ default: m.ShoppingListPage })));
const DiagnosticsPage = lazy(() => loadDiagnosticsPage().then((m) => ({ default: m.DiagnosticsPage })));
const SettingsPage = lazy(() => loadSettingsPage().then((m) => ({ default: m.SettingsPage })));
const WhatsNewPage = lazy(() => loadWhatsNewPage().then((m) => ({ default: m.WhatsNewPage })));
const CategoryPage = lazy(() => loadCategoryPage().then((m) => ({ default: m.CategoryPage })));
const SuggestionsPage = lazy(() => loadSuggestionsPage().then((m) => ({ default: m.SuggestionsPage })));
const GroupDetailPage = lazy(() => loadGroupDetailPage().then((m) => ({ default: m.GroupDetailPage })));
const HistoryPage = lazy(() => loadHistoryPage().then((m) => ({ default: m.HistoryPage })));
const LedgerPage = lazy(() => loadLedgerPage().then((m) => ({ default: m.LedgerPage })));

function RouteTelemetry() {
  const { pathname } = useLocation();
  useEffect(() => {
    reportRoute(pathname);
  }, [pathname]);
  return null;
}

function NavIcon({ children }: { children: ReactNode }) {
  return (
    <svg className="app-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

const scanIcon = <NavIcon><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16" /></NavIcon>;
const inventoryIcon = <NavIcon><path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8" /></NavIcon>;
const historyIcon = <NavIcon><path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3 2" /></NavIcon>;
const shoppingIcon = <NavIcon><path d="M3 4h2l2.4 11h10.2L20 7H6M9 20h.01M17 20h.01" /></NavIcon>;

/** True while the on-screen keyboard covers a large part of the viewport. */
function useKeyboardOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return undefined;
    const update = () => { setOpen(viewport.height < window.innerHeight * 0.75); };
    viewport.addEventListener('resize', update);
    return () => { viewport.removeEventListener('resize', update); };
  }, []);
  return open;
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
        {inventoryIcon}Inventory
      </a>
    );
  }
  return <NavLink to={listView.rememberedUrl('/inventory')} className="app-nav-link">{inventoryIcon}Inventory</NavLink>;
}

function SignedInApp() {
  const { pathname } = useLocation();
  const { auth } = useHouseholdSession();
  usePrefetchRoutes();
  const keyboardOpen = useKeyboardOpen();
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
      <div className="app-shell" data-ui="app-shell" data-keyboard-open={keyboardOpen ? '' : undefined}>
          <header className="app-shell-header" data-ui="app-shell-header">
            <div className="app-header" data-testid="app-header">
              <div className="app-header-brand">
                <Title order={3} size="h4" webHook="app-header-wordmark"><img className="app-header-mark" src="/mark.svg" alt="" width={28} height={28} />{"Stockbot"}</Title>
              </div>
              <nav aria-label="Sections" className="app-nav">
                <NavLink to="/" end className="app-nav-link">{scanIcon}Scan Queue</NavLink>
                <InventoryNavLink />
                <NavLink to="/history" className="app-nav-link">{historyIcon}History</NavLink>
                <NavLink to="/shopping" className="app-nav-link">{shoppingIcon}Shopping List</NavLink>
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
              <PageBack />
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
                <Route path="/whats-new" element={<WhatsNewPage />} />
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
