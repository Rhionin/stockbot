import { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Title } from '@stockbot/ui/primitives';
import { hasQuickScanRequest, QUICK_SCAN_PARAM } from '@stockbot/shared/androidBridge';
import { useHouseholdSession } from './components/auth/householdSession';
import { HouseholdGate } from './components/auth/HouseholdGate';
import { InviteAcceptPage } from './components/auth/InviteAcceptPage';
import { ResetPasswordPage } from './components/auth/ResetPasswordPage';
import { SetupPage } from './components/auth/SetupPage';
import { DevicesPage } from './components/household/DevicesPage';
import { HouseholdPage } from './components/household/HouseholdPage';
import { HouseholdsPage } from './components/household/HouseholdsPage';
import { HouseholdSwitcher } from './components/household/HouseholdSwitcher';
import './components/household/household.css';
import './components/household/storeApp/storeApp.css';
import './components/household/kitPrint.css';
import { ScanAlertHost } from './components/queue/ScanAlertHost';
import { ScanQueuePage } from './components/queue/ScanQueuePage';
import { InventoryPage } from './components/inventory/InventoryPage';
import { PaneHost } from './components/inventory/PaneHost';
import { ItemRedirect } from './components/inventory/ItemRedirect';
import { ListViewProvider } from './components/inventory/ListViewProvider';
import { useListView } from './components/inventory/listViewContext';
import { ShoppingListPage } from './components/shopping/ShoppingListPage';
import { DiagnosticsPage } from './components/diagnostics/DiagnosticsPage';
import { SettingsPage } from './components/settings/SettingsPage';
import { CategoryPage } from './components/restock/CategoryPage';
import { SuggestionsPage } from './components/restock/SuggestionsPage';
import { GroupDetailPage } from './components/groups/GroupDetailPage';
import { HistoryPage } from './components/history/HistoryPage';
import { LedgerPage } from './components/history/LedgerPage';
import { AppMenu } from './components/shell/AppMenu';
import { ServerNoticeBanner } from './components/shell/ServerNoticeBanner';
import { CredentialsRevisionContext } from './credentialsRefresh';
import { RouterNavigation } from './sharedUi/RouterNavigation';
import { reportRoute } from './telemetry/client';
import { shellInfo } from './native/shell';
import './App.css';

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

function ScanQueueRoute() {
  const location = useLocation();
  const navigate = useNavigate();
  const [autoStartCamera] = useState(() => (
    hasQuickScanRequest(new URLSearchParams(location.search)) && shellInfo() !== null
  ));
  const hasLaunchParam = new URLSearchParams(location.search).has(QUICK_SCAN_PARAM);

  useEffect(() => {
    if (!hasLaunchParam) return;
    const params = new URLSearchParams(location.search);
    params.delete(QUICK_SCAN_PARAM);
    void navigate({ pathname: location.pathname, search: params.toString(), hash: location.hash }, {
      replace: true,
      state: location.state as unknown,
    });
  }, [hasLaunchParam, location, navigate]);

  // Let the pane seed its history from the URL after the launch flag is gone.
  if (hasLaunchParam) return null;
  return <PaneHost showPane><ScanQueuePage autoStartCamera={autoStartCamera} /></PaneHost>;
}

function SignedInApp() {
  const { pathname } = useLocation();
  const { auth } = useHouseholdSession();
  const [credentialsRevision, setCredentialsRevision] = useState(0);
  const notifyCredentialsChanged = useCallback(() => {
    setCredentialsRevision((current) => current + 1);
  }, []);

  return (
    <ListViewProvider>
    <CredentialsRevisionContext.Provider value={credentialsRevision}>
      <RouteTelemetry />
      <ScanAlertHost />
      <div className="app-shell" data-ui="app-shell">
          <header className="app-shell-header" data-ui="app-shell-header">
            <div className="app-header">
              <div className="app-header-brand">
                <Title order={3} size="h4" webHook="app-header-wordmark"><img className="app-header-mark" src="/mark.svg" alt="" width={28} height={28} />{"Stockbot"}</Title>
                <HouseholdSwitcher />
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
              <Routes>
                <Route path="/" element={<ScanQueueRoute key={`${auth?.user?.id ?? ''}\0${auth?.activeHouseholdId ?? ''}`} />} />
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
              </Routes>
            </div>
          </main>
        </div>
    </CredentialsRevisionContext.Provider>
    </ListViewProvider>
  );
}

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
