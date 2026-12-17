import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { api } from '../services/api';
import Sidebar from './Sidebar';
import Topbar from './Topbar';

const WorkspaceContext = createContext(null);

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Unable to load your workspaces.';
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('useWorkspace must be used inside AppLayout');
  return context;
}

function AppShell({ user, onLogout, logoutError }) {
  const { workspaces, workspaceId, setWorkspaceId, workspace, workspaceError } = useWorkspace();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);

  return (
    <div className={`app-layout${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
      <Sidebar
        role={workspace?.role}
        workspace={workspace}
        collapsed={sidebarCollapsed}
        mobileOpen={mobileNavigationOpen}
        onNavigate={() => setMobileNavigationOpen(false)}
      />
      {mobileNavigationOpen && (
        <button
          className="app-sidebar-overlay"
          type="button"
          onClick={() => setMobileNavigationOpen(false)}
          aria-label="Close navigation"
        />
      )}
      <div className="app-main-column">
        <Topbar
          user={user}
          workspace={workspace}
          workspaces={workspaces}
          workspaceId={workspaceId}
          onWorkspaceChange={setWorkspaceId}
          onMenuClick={() => {
            if (window.matchMedia?.('(max-width: 850px)').matches) {
              setMobileNavigationOpen((open) => !open);
            } else {
              setSidebarCollapsed((collapsed) => !collapsed);
            }
          }}
          onLogout={onLogout}
        />
        {workspaceError && <div className="app-shell-error" role="alert">{workspaceError}</div>}
        {logoutError && <div className="app-shell-error" role="alert">{logoutError}</div>}
        <main className="app-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export default function AppLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [workspaces, setWorkspaces] = useState([]);
  const [workspaceId, setWorkspaceId] = useState('');
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [workspaceError, setWorkspaceError] = useState('');
  const [logoutError, setLogoutError] = useState('');

  useEffect(() => {
    let active = true;
    api.get('/workspaces')
      .then(({ data }) => {
        if (!active) return;
        const available = data.data;
        setWorkspaces(available);
        setWorkspaceId((current) => current || available[0]?.id || '');
      })
      .catch((error) => {
        if (active) setWorkspaceError(requestMessage(error));
      })
      .finally(() => {
        if (active) setWorkspaceLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const workspace = useMemo(
    () => workspaces.find((item) => item.id === workspaceId),
    [workspaces, workspaceId],
  );
  const contextValue = useMemo(
    () => ({
      workspaces,
      workspaceId,
      setWorkspaceId,
      workspace,
      workspaceLoading,
      workspaceError,
    }),
    [workspaces, workspaceId, workspace, workspaceLoading, workspaceError],
  );
  const handleLogout = useCallback(async () => {
    setLogoutError('');
    try {
      await logout();
      navigate('/login');
    } catch (error) {
      setLogoutError(requestMessage(error));
    }
  }, [logout, navigate]);

  return (
    <WorkspaceContext.Provider value={contextValue}>
      <AppShell
        user={user}
        onLogout={handleLogout}
        logoutError={logoutError}
      />
    </WorkspaceContext.Provider>
  );
}
