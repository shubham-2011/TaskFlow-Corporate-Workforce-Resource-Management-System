import { Link } from 'react-router-dom';

function UserAvatar({ name }) {
  const initials = name
    ?.trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase() || 'U';
  return <span className="topbar-avatar" aria-hidden="true">{initials}</span>;
}

export default function Topbar({
  user,
  workspace,
  workspaces,
  workspaceId,
  onWorkspaceChange,
  onMenuClick,
  onLogout,
}) {
  return (
    <header className="app-topbar">
      <div className="topbar-leading">
        <button className="topbar-menu-button" type="button" onClick={onMenuClick} aria-label="Toggle navigation">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        {workspaces.length > 0 ? (
          <label className="topbar-workspace-picker">
            <span className="sr-only">Active workspace</span>
            <select value={workspaceId} onChange={(event) => onWorkspaceChange(event.target.value)}>
              {workspaces.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
            </select>
          </label>
        ) : (
          <span className="topbar-empty-workspace">No workspace</span>
        )}
      </div>
      <div className="topbar-actions">
        <label className="topbar-search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m16 16 4 4" />
          </svg>
          <input type="search" readOnly aria-label="Global search is not available" placeholder="Search TaskFlow" />
          <span className="topbar-search-hint">Soon</span>
        </label>
        <Link className="topbar-icon-link" to="/resources" aria-label="Notifications">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
            <path d="M10 21h4" />
          </svg>
        </Link>
        <details className="topbar-profile">
          <summary aria-label="Open user menu">
            <UserAvatar name={user?.name} />
            <span className="topbar-profile-copy">
              <strong>{user?.name ?? 'User'}</strong>
              <small>{workspace?.role?.replace(/_/g, ' ') ?? 'Member'}</small>
            </span>
            <svg className="topbar-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="m4 6 4 4 4-4" />
            </svg>
          </summary>
          <div className="topbar-profile-menu">
            <Link to="/account">Account settings</Link>
            <button type="button" onClick={onLogout}>Sign out</button>
          </div>
        </details>
      </div>
    </header>
  );
}
