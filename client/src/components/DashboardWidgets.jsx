import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Unable to load dashboard data.';
}

function formatDate(value) {
  if (!value) return 'No due date';
  return new Date(value).toLocaleDateString(undefined, { timeZone: 'UTC' });
}

function taskReviewPath(task) {
  const search = new URLSearchParams();
  if (task.projectId) search.set('project', task.projectId);
  if (task.assigneeId) search.set('assigneeId', task.assigneeId);
  const query = search.toString();
  return `/tasks${query ? `?${query}` : ''}`;
}

export function DashboardWelcome({ workspaceName, user, role, actions }) {
  const firstName = user?.name?.trim().split(/\s+/)[0];
  const descriptions = {
    employee: 'Here are your assignments, upcoming deadlines, and personal requests.',
    manager: 'Review team workload, deadlines, and approvals that need your attention.',
    owner: 'A current view of workspace activity and the workflows assigned to you.',
    super_admin: 'A current view of workspace activity and its review queues.',
    it_admin: 'Review IT resource requests, inventory availability, and your assigned work.',
    finance: 'Review finance approvals and the latest purchase activity.',
    procurement: 'Review procurement approvals and the latest purchase activity.',
  };

  return (
    <header className="dashboard-welcome">
      <div className="dashboard-welcome-copy">
        <p className="dashboard-workspace-name">{workspaceName || 'Workspace'}</p>
        <h1>{firstName ? `Welcome back, ${firstName}.` : 'Workspace overview'}</h1>
        <p>{descriptions[role] ?? 'A focused view of current work and workspace activity.'}</p>
      </div>
      {actions && <div className="dashboard-welcome-actions">{actions}</div>}
    </header>
  );
}

export function DashboardStatCard({ label, value, helper, tone = 'blue', loading = false }) {
  return (
    <article className={`dashboard-stat-card dashboard-stat-card-${tone}`} aria-label={label}>
      <span className="dashboard-stat-label">{label}</span>
      {loading ? (
        <span className="dashboard-stat-skeleton" aria-label="Loading metric" />
      ) : (
        <strong className="dashboard-stat-value">{value ?? '—'}</strong>
      )}
      {helper && <span className="dashboard-stat-helper">{helper}</span>}
    </article>
  );
}

export function DashboardSectionHeader({ eyebrow, title, description, action }) {
  return (
    <div className="dashboard-section-header">
      <div>
        {eyebrow && <span className="dashboard-section-eyebrow">{eyebrow}</span>}
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {action && <div className="dashboard-section-action">{action}</div>}
    </div>
  );
}

export function DashboardSkeleton({ count = 3, variant = 'card' }) {
  return (
    <div className={`dashboard-skeleton-list dashboard-skeleton-${variant}`} role="status">
      <span className="sr-only">Loading dashboard data</span>
      {Array.from({ length: count }, (_, index) => (
        <span className="dashboard-skeleton-block" key={index} />
      ))}
    </div>
  );
}

export function DashboardEmptyState({ title, description, action }) {
  return (
    <div className="dashboard-empty-state">
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}

export function TaskStatusChart({ summary, loading }) {
  const statusItems = [
    { key: 'todo', label: 'To do' },
    { key: 'in_progress', label: 'In progress' },
    { key: 'completed', label: 'Completed' },
  ];

  return (
    <section className="dashboard-card" aria-label="Task status">
      <DashboardSectionHeader
        eyebrow="TASK ANALYTICS"
        title="Task status"
        description="Counts use the role-scoped dashboard summary."
      />
      {loading ? (
        <DashboardSkeleton count={3} variant="rows" />
      ) : !summary ? (
        <DashboardEmptyState title="Task metrics unavailable" description="The dashboard summary could not be loaded." />
      ) : summary.totalTasks === 0 ? (
        <DashboardEmptyState title="No tasks to analyze yet" description="Task status totals will appear when tasks are created." />
      ) : (
        <div className="dashboard-status-chart">
          {statusItems.map(({ key, label }) => {
            const count = summary.tasksByStatus?.[key] ?? 0;
            const total = summary.totalTasks;
            const percent = total ? Math.min(100, (count / total) * 100) : 0;
            return (
              <div className="dashboard-status-row" key={key}>
                <span>{label}</span>
                <div
                  className="dashboard-status-track"
                  role="meter"
                  aria-label={`${label} tasks`}
                  aria-valuemin={0}
                  aria-valuemax={total}
                  aria-valuenow={count}
                >
                  <span className={`dashboard-status-fill dashboard-status-fill-${key}`} style={{ width: `${percent}%` }} />
                </div>
                <strong>{count}</strong>
              </div>
            );
          })}
          <p className="dashboard-chart-footnote">{summary.totalTasks} tasks in this role's dashboard scope</p>
        </div>
      )}
    </section>
  );
}

export function PriorityBreakdown() {
  return (
    <section className="dashboard-card" aria-label="Priority breakdown">
      <DashboardSectionHeader eyebrow="TASK ANALYTICS" title="Priority breakdown" />
      <DashboardEmptyState
        title="Priority totals aren’t available"
        description="The dashboard summary does not aggregate priorities. A paginated task page is not used to estimate workspace-wide totals."
      />
    </section>
  );
}

export function ProjectOverviewCard({ project, managerName, memberNames = [], progress }) {
  const projectProgress = progress?.state === 'complete' && progress.total > 0
    ? Math.round((progress.completed / progress.total) * 100)
    : 0;
  const memberCount = project.memberIds?.length ?? 0;
  const visibleMemberNames = memberNames.slice(0, 3);
  const remainingMembers = Math.max(0, memberCount - visibleMemberNames.length);

  return (
    <article className="dashboard-project-card">
      <div className="dashboard-project-card-heading">
        <div>
          <span className={`dashboard-project-status dashboard-project-status-${project.status}`}>
            {project.status?.replace(/_/g, ' ')}
          </span>
          <h3>{project.name}</h3>
        </div>
        <Link to={`/projects/${project._id}`} aria-label={`Open ${project.name} project`}>Open</Link>
      </div>
      <div className="dashboard-project-meta">
        {managerName && <span>Manager: {managerName}</span>}
        <span>
          {visibleMemberNames.length
            ? `Team: ${visibleMemberNames.join(', ')}${remainingMembers ? ` +${remainingMembers}` : ''}`
            : `${memberCount} members`}
        </span>
        {project.dueDate && <span>Due {formatDate(project.dueDate)}</span>}
      </div>
      <div className="dashboard-project-progress">
        <div className="dashboard-project-progress-label">
          <span>Task progress</span>
          {progress?.state === 'complete' && progress.total > 0 && <strong>{projectProgress}%</strong>}
        </div>
        {progress?.state === 'loading' ? (
          <span className="dashboard-project-progress-skeleton" aria-label="Loading project progress" />
        ) : progress?.state === 'complete' && progress.total > 0 ? (
          <>
            <div className="dashboard-progress-track" role="meter" aria-label={`${project.name} task progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={projectProgress}>
              <span style={{ width: `${projectProgress}%` }} />
            </div>
            <small>{progress.completed} of {progress.total} tasks completed</small>
          </>
        ) : progress?.state === 'complete' ? (
          <small>No tasks in this project yet.</small>
        ) : (
          <small className="dashboard-insufficient-data">
            {progress?.message ?? 'Progress unavailable because task data is incomplete.'}
          </small>
        )}
      </div>
    </article>
  );
}

export function WorkforceCapacityCard({ state }) {
  const records = state?.data?.data ?? [];
  return (
    <section className="dashboard-card" aria-label="Workforce capacity">
      <DashboardSectionHeader
        eyebrow="WORKFORCE"
        title="Capacity and workload"
        description="Role-scoped workload from the current capacity window; not a workspace-wide utilization total."
      />
      {state?.loading ? (
        <DashboardSkeleton count={3} variant="rows" />
      ) : state?.error ? (
        <p className="form-error" role="alert">{state.error}</p>
      ) : records.length === 0 ? (
        <DashboardEmptyState title="No workload records available" description="Capacity data is unavailable for this role or workspace." />
      ) : (
        <div className="dashboard-workforce-list">
          {records.slice(0, 5).map((member) => {
            const sufficient = member.dataStatus === 'sufficient' && member.workloadPercent !== null;
            return (
              <article className="dashboard-workforce-row" key={member.userId}>
                <div className="dashboard-workforce-person">
                  <strong>{member.name}</strong>
                  <span>{member.role?.replace(/_/g, ' ')}</span>
                </div>
                <div className="dashboard-workforce-effort">
                  <span>{member.assignedHours}h assigned</span>
                  <span>{member.availableHours}h available</span>
                </div>
                <span className={`dashboard-data-status${sufficient ? ' is-sufficient' : ''}`}>
                  {sufficient ? `${member.workloadPercent}% load` : 'Insufficient data'}
                </span>
                {!sufficient && member.missingEstimateCount > 0 && (
                  <small>{member.missingEstimateCount} task estimate(s) missing</small>
                )}
              </article>
            );
          })}
          {records.length === 100 && (
            <p className="dashboard-chart-footnote">The workload API caps this response at 100 members; this list may be partial.</p>
          )}
        </div>
      )}
    </section>
  );
}

export function DashboardQueueCard({
  title,
  eyebrow,
  href,
  linkLabel,
  items = [],
  loading,
  error,
  emptyTitle,
  partial,
  count,
}) {
  return (
    <section className="dashboard-card" aria-label={title}>
      <DashboardSectionHeader
        eyebrow={eyebrow}
        title={title}
        action={<Link to={href}>{linkLabel}</Link>}
      />
      {loading ? (
        <DashboardSkeleton count={2} variant="rows" />
      ) : error ? (
        <p className="form-error" role="alert">{error}</p>
      ) : (
        <>
          {count !== undefined && (
            <p className="dashboard-queue-count">
              {partial && count > 0 ? `At least ${count}` : count} {count === 1 ? 'request' : 'requests'}
              {partial && <span> — current page only</span>}
            </p>
          )}
          {items.length === 0 ? (
            <DashboardEmptyState title={emptyTitle} description={partial ? 'More items may be available in the paginated queue.' : undefined} />
          ) : (
            <ul className="dashboard-queue-list">
              {items.slice(0, 4).map((item) => (
                <li key={item.id}>
                  <div>
                    <strong>{item.title}</strong>
                    {item.detail && <span>{item.detail}</span>}
                  </div>
                  {item.status && <span className="dashboard-queue-status">{item.status.replace(/_/g, ' ')}</span>}
                </li>
              ))}
            </ul>
          )}
          {partial && items.length > 0 && (
            <p className="dashboard-chart-footnote">Results are paginated; the count shown is a lower bound.</p>
          )}
        </>
      )}
    </section>
  );
}

export function AtRiskTaskList({ workspaceId, projects = [], compact = false }) {
  const [riskType, setRiskType] = useState('');
  const [projectId, setProjectId] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!workspaceId) {
      setResult(null);
      setLoading(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError('');
    api.get(`/workspaces/${workspaceId}/at-risk`, {
      params: {
        ...(!compact && riskType ? { riskType } : {}),
        ...(!compact && projectId ? { projectId } : {}),
        page: compact ? 1 : page,
        limit: compact ? 5 : 20,
      },
    })
      .then(({ data }) => {
        if (active) setResult(data);
      })
      .catch((requestError) => {
        if (active) {
          setResult(null);
          setError(requestMessage(requestError));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId, riskType, projectId, page, compact]);

  const reasonLabels = {
    overdue: 'Overdue',
    due_soon: 'Due within 7 days',
    pending_leave_overlap: 'Pending leave overlaps due date',
    approved_leave_overlap: 'Approved leave overlaps due date',
  };
  const tasks = result?.data ?? [];
  const totalPages = result?.pagination?.totalPages ?? 0;

  return (
    <section className={`dashboard-card dashboard-at-risk${compact ? ' is-compact' : ''}`} aria-label="At-risk tasks">
      <DashboardSectionHeader
        eyebrow="WORK AT RISK"
        title={compact ? 'Needs attention' : 'At-risk tasks'}
        description={compact ? 'Deadlines and leave overlaps from the existing risk service.' : 'Review overdue, due-soon, and leave-affected tasks. Tasks are never reassigned automatically.'}
        action={compact ? <Link to="/at-risk">View all</Link> : undefined}
      />
      {!compact && (
        <div className="dashboard-risk-filters">
          <label>
            Risk
            <select value={riskType} onChange={(event) => { setPage(1); setRiskType(event.target.value); }}>
              <option value="">All at-risk work</option>
              <option value="overdue">Overdue</option>
              <option value="due_soon">Due within 7 days</option>
              <option value="leave_overlap">Leave overlap</option>
            </select>
          </label>
          <label>
            Project
            <select value={projectId} onChange={(event) => { setPage(1); setProjectId(event.target.value); }}>
              <option value="">All projects</option>
              {projects.map((project) => <option key={project._id} value={project._id}>{project.name}</option>)}
            </select>
          </label>
        </div>
      )}
      {error ? (
        <p className="form-error" role="alert">Unable to load at-risk work. {error}</p>
      ) : loading ? (
        <DashboardSkeleton count={compact ? 3 : 5} variant="rows" />
      ) : tasks.length ? (
        <>
          <div className="dashboard-risk-list">
            {tasks.map((task) => (
              <article className="dashboard-risk-row" key={task._id}>
                <div className="dashboard-risk-task">
                  <strong>{task.title}</strong>
                  <span>{task.projectName || 'Workspace task'} · {task.assigneeName ? `Assigned to ${task.assigneeName}` : 'Unassigned'}</span>
                  <span>{task.priority} priority · due {formatDate(task.dueDate)}</span>
                </div>
                <div className="dashboard-risk-reasons">
                  {(task.riskReasons ?? []).map((reason) => (
                    <span className={`dashboard-risk-tag dashboard-risk-tag-${reason}`} key={reason}>
                      {reasonLabels[reason] ?? 'Needs review'}
                    </span>
                  ))}
                </div>
                <Link className="dashboard-risk-link" to={taskReviewPath(task)}>Review task</Link>
              </article>
            ))}
          </div>
          {compact ? (
            result?.pagination?.total > tasks.length && (
              <p className="dashboard-chart-footnote">
                Showing {tasks.length} of {result.pagination.total} at-risk tasks.
              </p>
            )
          ) : (
            <div className="dashboard-risk-pagination">
              <span>{result?.pagination?.total ?? tasks.length} at-risk task(s)</span>
              {totalPages > 1 && (
                <div>
                  <button className="text-button" type="button" disabled={page <= 1 || loading} onClick={() => setPage((current) => current - 1)}>Previous</button>
                  <span>Page {page} of {totalPages}</span>
                  <button className="text-button" type="button" disabled={page >= totalPages || loading} onClick={() => setPage((current) => current + 1)}>Next</button>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <DashboardEmptyState title="No at-risk tasks" description="No tasks match the current risk filters." />
      )}
    </section>
  );
}
