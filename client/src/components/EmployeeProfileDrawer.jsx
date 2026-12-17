import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';

const rolesWithWorkspaceInventoryVisibility = [
  'super_admin',
  'owner',
  'it_admin',
  'procurement',
  'finance',
];

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Unable to load employee details.';
}

function formatDate(value) {
  if (!value) return 'Unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleDateString();
}

function roleLabel(role) {
  return role?.replace(/_/g, ' ') ?? 'Role not assigned';
}

async function loadFirstPage(path, params) {
  const { data } = await api.get(path, { params: { ...params, page: 1, limit: 100 } });
  return {
    items: data.data,
    total: data.pagination?.total ?? data.data.length,
  };
}

export default function EmployeeProfileDrawer({
  member,
  members,
  workspaceId,
  role,
  onClose,
}) {
  const closeButtonRef = useRef(null);
  const drawerRef = useRef(null);
  const [details, setDetails] = useState({
    projects: [],
    tasks: [],
    assets: [],
    taskTotal: 0,
    projectsLimited: false,
    tasksLimited: false,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const canViewWorkspaceAssets = rolesWithWorkspaceInventoryVisibility.includes(role);
  const directReports = members.filter((candidate) => candidate.managerId === member.user.id);
  const manager = members.find((candidate) => candidate.user.id === member.managerId);

  useEffect(() => {
    const previousFocus = document.activeElement;
    closeButtonRef.current?.focus();
    return () => {
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([
      loadFirstPage(`/workspaces/${workspaceId}/projects`, { status: 'active' }),
      loadFirstPage(`/workspaces/${workspaceId}/projects`, { status: 'archived' }),
      loadFirstPage(`/workspaces/${workspaceId}/tasks`, { assigneeId: member.user.id }),
      canViewWorkspaceAssets
        ? api.get(`/workspaces/${workspaceId}/resources`).then(({ data }) => data.data)
        : Promise.resolve(null),
    ])
      .then(([activeProjects, archivedProjects, taskResult, assets]) => {
        if (!active) return;
        const projects = [...activeProjects.items, ...archivedProjects.items]
          .filter((project) => project.memberIds?.some(
            (memberId) => String(memberId) === member.user.id,
          ));
        setDetails({
          projects,
          tasks: taskResult.items,
          assets: (assets ?? []).filter((asset) => asset.assignedToId === member.user.id),
          taskTotal: taskResult.total,
          projectsLimited: activeProjects.total > activeProjects.items.length
            || archivedProjects.total > archivedProjects.items.length,
          tasksLimited: taskResult.total > taskResult.items.length,
        });
      })
      .catch((loadError) => {
        if (active) setError(requestMessage(loadError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId, member.user.id, canViewWorkspaceAssets, retry]);

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = drawerRef.current?.querySelectorAll(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled])',
    );
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div
      className="task-drawer-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        className="task-detail-drawer employee-profile-drawer"
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="employee-profile-title"
        onKeyDown={handleKeyDown}
      >
        <header className="task-drawer-header">
          <div>
            <p className="eyebrow">EMPLOYEE PROFILE</p>
            <h2 id="employee-profile-title">{member.user.name}</h2>
          </div>
          <button
            ref={closeButtonRef}
            className="task-drawer-close"
            type="button"
            aria-label="Close employee profile"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="task-drawer-content">
          <section className="employee-profile-card">
            <div className="employee-profile-identity">
              <span className="employee-directory-avatar employee-profile-avatar" aria-hidden="true">
                {member.user.name.trim().charAt(0).toUpperCase()}
              </span>
              <div>
                <strong>{member.jobTitle || roleLabel(member.role)}</strong>
                <span>{member.user.email}</span>
              </div>
              <span className={`employee-status-badge${member.user.active ? ' is-active' : ' is-inactive'}`}>
                {member.user.active ? 'Active' : 'Inactive'}
              </span>
            </div>
            <dl className="employee-profile-fields">
              <div>
                <dt>Workspace role</dt>
                <dd>{roleLabel(member.role)}</dd>
              </div>
              <div>
                <dt>Job title</dt>
                <dd>{member.jobTitle || 'Not specified'}</dd>
              </div>
              <div>
                <dt>Reports to</dt>
                <dd>{manager?.user.name ?? (member.managerId ? 'Unavailable' : 'Not assigned')}</dd>
              </div>
              <div>
                <dt>Workspace member since</dt>
                <dd>{formatDate(member.joinedAt)}</dd>
              </div>
              <div>
                <dt>Direct reports</dt>
                <dd>{directReports.length}</dd>
              </div>
            </dl>
          </section>

          {loading ? (
            <p className="employee-profile-state" role="status">Loading assigned work and resources…</p>
          ) : error ? (
            <div className="employee-profile-state employee-profile-error" role="alert">
              <p>{error}</p>
              <button className="secondary-button" type="button" onClick={() => setRetry((value) => value + 1)}>
                Retry
              </button>
            </div>
          ) : (
            <>
              <section className="employee-profile-section" aria-labelledby="employee-projects-title">
                <div className="employee-profile-section-heading">
                  <h3 id="employee-projects-title">Assigned projects</h3>
                  <span>{details.projects.length}{details.projectsLimited ? '+' : ''}</span>
                </div>
                {details.projects.length ? (
                  <ul className="employee-profile-list">
                    {details.projects.slice(0, 8).map((project) => (
                      <li key={project._id}>
                        <Link to={`/projects/${project._id}`} onClick={onClose}>{project.name}</Link>
                        <span className={`project-status-badge project-status-${project.status}`}>
                          {project.status?.replace(/_/g, ' ')}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted-copy">No assigned projects are visible in the available project data.</p>
                )}
                {details.projectsLimited && (
                  <p className="employee-profile-limitation">
                    The existing API returned only the first 100 projects per status; this list may be incomplete.
                  </p>
                )}
                {role === 'manager' && (
                  <p className="employee-profile-limitation">
                    Project visibility follows your existing workspace access.
                  </p>
                )}
              </section>

              <section className="employee-profile-section" aria-labelledby="employee-tasks-title">
                <div className="employee-profile-section-heading">
                  <h3 id="employee-tasks-title">Assigned tasks</h3>
                  <span>{details.taskTotal}</span>
                </div>
                {details.tasks.length ? (
                  <>
                    <ul className="employee-profile-list">
                      {details.tasks.slice(0, 8).map((task) => (
                        <li key={task._id}>
                          <span>
                            <strong>{task.title}</strong>
                            <small>{task.status.replace(/_/g, ' ')} · {task.priority} priority</small>
                          </span>
                          <time dateTime={task.dueDate ?? undefined}>
                            {task.dueDate ? formatDate(task.dueDate) : 'No due date'}
                          </time>
                        </li>
                      ))}
                    </ul>
                    <Link
                      className="employee-profile-link"
                      to={`/tasks?assigneeId=${encodeURIComponent(member.user.id)}`}
                      onClick={onClose}
                    >
                      View tasks
                    </Link>
                  </>
                ) : (
                  <p className="muted-copy">No assigned tasks are visible in the available task data.</p>
                )}
                {(details.tasks.length > 8 || details.tasksLimited) && (
                  <p className="employee-profile-limitation">
                    Showing the first 8 of {details.taskTotal} tasks.
                    {details.tasksLimited && ' The existing API page contains up to 100, so additional tasks may be omitted.'}
                  </p>
                )}
                {role === 'manager' && (
                  <p className="employee-profile-limitation">
                    Task visibility follows your existing workspace access.
                  </p>
                )}
              </section>

              <section className="employee-profile-section" aria-labelledby="employee-assets-title">
                <div className="employee-profile-section-heading">
                  <h3 id="employee-assets-title">Allocated assets</h3>
                  {canViewWorkspaceAssets && <span>{details.assets.length}</span>}
                </div>
                {canViewWorkspaceAssets ? (
                  details.assets.length ? (
                    <ul className="employee-profile-list">
                      {details.assets.map((asset) => (
                        <li key={asset._id}>
                          <span>
                            <strong>{asset.name}</strong>
                            <small>{asset.assetTag}</small>
                          </span>
                          <span className={`asset-status asset-status-${asset.status}`}>
                            {asset.status?.replace(/_/g, ' ')}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="muted-copy">No allocated assets were returned for this employee.</p>
                  )
                ) : (
                  <p className="muted-copy">
                    Another employee’s asset allocations are not available to your role through the existing inventory API.
                  </p>
                )}
                {canViewWorkspaceAssets && (
                  <p className="employee-profile-limitation">
                    Asset details reflect records returned by the existing inventory endpoint.
                  </p>
                )}
              </section>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
