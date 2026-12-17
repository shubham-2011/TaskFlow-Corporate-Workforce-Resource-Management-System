import { Link, useLocation } from 'react-router-dom';

const iconPaths = {
  overview: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
  tasks: <><path d="M9 6h11M9 12h11M9 18h11" /><path d="m3.5 6 .8.8L6 5M3.5 12l.8.8L6 11M3.5 18l.8.8L6 17" /></>,
  risk: <><path d="M12 3 2.8 19h18.4L12 3Z" /><path d="M12 9v4m0 3h.01" /></>,
  projects: <><path d="M4 5h16v14H4z" /><path d="M8 5V3h8v2M8 10h8m-8 4h5" /></>,
  people: <><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="10" cy="7" r="4" /><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></>,
  capacity: <><path d="M4 19V5m0 14h17" /><path d="m7 15 4-4 3 2 6-7" /></>,
  performance: <><path d="M4 19V5m0 14h17" /><path d="M8 15v-3m4 3V8m4 7V5m4 10v-6" /></>,
  leave: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></>,
  resources: <><path d="M4 7h16v13H4z" /><path d="M8 7V4h8v3m-8 5h8" /></>,
  inventory: <><path d="M3 7h18v13H3z" /><path d="M3 7l2-4h14l2 4M8 11h8m-8 4h5" /></>,
  account: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
};

function Icon({ name }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {iconPaths[name]}
    </svg>
  );
}

function isActive(pathname, to) {
  return pathname === to || pathname.startsWith(`${to}/`);
}

export default function Sidebar({
  role,
  workspace,
  collapsed,
  mobileOpen,
  onNavigate,
}) {
  const { pathname } = useLocation();
  const isCollapsed = collapsed && !mobileOpen;
  const canManageWorkforce = ['super_admin', 'owner', 'manager'].includes(role);
  const groups = [
    {
      label: 'Workspace',
      items: [
        { label: 'Overview', to: '/dashboard', icon: 'overview' },
      ],
    },
    {
      label: 'Work',
      items: [
        { label: 'My Tasks', to: '/tasks', icon: 'tasks' },
        { label: 'At-risk work', to: '/at-risk', icon: 'risk' },
        { label: 'Projects', to: '/projects', icon: 'projects' },
      ],
    },
    {
      label: 'People & planning',
      items: [
        ...(canManageWorkforce ? [{ label: 'Employees', to: '/team', icon: 'people' }] : []),
        ...(canManageWorkforce ? [{ label: 'Workforce planning', to: '/capacity', icon: 'capacity' }] : []),
        ...(canManageWorkforce ? [{ label: 'Reports & analytics', to: '/performance', icon: 'performance' }] : []),
        { label: 'Leave management', to: '/leave', icon: 'leave' },
      ],
    },
    {
      label: 'Operations',
      items: [
        { label: 'Resource requests', to: '/resources', icon: 'resources' },
        { label: 'Inventory & procurement', to: '/inventory', icon: 'inventory' },
      ],
    },
  ];

  return (
    <aside className={`app-sidebar${isCollapsed ? ' is-collapsed' : ''}${mobileOpen ? ' is-mobile-open' : ''}`} aria-label="Primary navigation">
      <Link className="app-brand" to="/dashboard" onClick={onNavigate} aria-label="TaskFlow overview">
        <span className="app-brand-mark" aria-hidden="true">T</span>
        {!isCollapsed && <span>TaskFlow</span>}
      </Link>
      {!isCollapsed && workspace && (
        <div className="sidebar-workspace">
          <span className="sidebar-workspace-label">WORKSPACE</span>
          <strong title={workspace.name}>{workspace.name}</strong>
        </div>
      )}
      <nav className="sidebar-navigation" aria-label="Workspace sections">
        {groups.map((group) => {
          if (group.items.length === 0) return null;
          return (
            <div className="sidebar-group" key={group.label}>
              {!isCollapsed && <p className="sidebar-group-label">{group.label}</p>}
              {group.items.map((item) => {
                const active = isActive(pathname, item.to);
                return (
                  <Link
                    className={`sidebar-link${active ? ' is-active' : ''}`}
                    to={item.to}
                    key={item.to}
                    onClick={onNavigate}
                    title={isCollapsed ? item.label : undefined}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon name={item.icon} />
                    {!isCollapsed && <span>{item.label}</span>}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </nav>
      <div className="sidebar-bottom">
        <Link
          className={`sidebar-link${isActive(pathname, '/account') ? ' is-active' : ''}`}
          to="/account"
          onClick={onNavigate}
          title={isCollapsed ? 'Settings & account' : undefined}
          aria-current={isActive(pathname, '/account') ? 'page' : undefined}
        >
          <Icon name="account" />
          {!isCollapsed && <span>Settings &amp; account</span>}
        </Link>
      </div>
    </aside>
  );
}
