import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import TaskHistoryHandoverPanel from './TaskHistoryHandoverPanel';
import { api } from '../services/api';

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Unable to load task activity.';
}

export default function TaskDetailDrawer({
  task,
  workspaceId,
  members,
  projects = [],
  user,
  role,
  canEdit,
  canUpdateStatus,
  canAssign,
  eligibleAssignees,
  busy,
  message,
  onClose,
  onEdit,
  onStatusChange,
  onAssigneeChange,
}) {
  const closeButtonRef = useRef(null);
  const drawerRef = useRef(null);
  const [activity, setActivity] = useState([]);
  const [activityError, setActivityError] = useState('');
  const [activityLoading, setActivityLoading] = useState(true);
  const project = projects.find((item) => item._id === String(task.projectId));
  const assignee = members.find((member) => member.user?.id === String(task.assigneeId));

  useEffect(() => {
    const previousFocus = document.activeElement;
    closeButtonRef.current?.focus();
    return () => {
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [task._id]);

  useEffect(() => {
    let active = true;
    setActivity([]);
    setActivityError('');
    setActivityLoading(true);
    api.get(`/workspaces/${workspaceId}/tasks/${task._id}/activity`)
      .then(({ data }) => {
        if (active) setActivity(data.data);
      })
      .catch((error) => {
        if (active) setActivityError(requestMessage(error));
      })
      .finally(() => {
        if (active) setActivityLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId, task._id, task.version]);

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = drawerRef.current?.querySelectorAll(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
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
        className="task-detail-drawer"
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-drawer-title"
        onKeyDown={handleKeyDown}
      >
        <header className="task-drawer-header">
          <div>
            <p className="eyebrow">TASK DETAILS</p>
            <h2 id="task-drawer-title">{task.title}</h2>
          </div>
          <button
            ref={closeButtonRef}
            className="task-drawer-close"
            type="button"
            aria-label="Close task details"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="task-drawer-content">
          {message && <p className="task-row-message" role="status">{message}</p>}
          <section className="task-drawer-summary" aria-label="Task overview">
            <div className="task-drawer-badges">
              <span className={`priority priority-${task.priority}`}>{task.priority} priority</span>
              <span className={`task-status-pill task-status-pill-${task.status}`}>
                {task.status.replace(/_/g, ' ')}
              </span>
              {task.isBlocked && <span className="task-blocked-badge">Blocked</span>}
            </div>
            <p>{task.description || 'No task description.'}</p>
            <dl className="task-drawer-metadata">
              <div>
                <dt>Project</dt>
                <dd>
                  {task.projectId ? (
                    project
                      ? <Link to={`/projects/${task.projectId}`} onClick={onClose}>{project.name}</Link>
                      : <Link to={`/projects/${task.projectId}`} onClick={onClose}>Open project</Link>
                  ) : 'No project'}
                </dd>
              </div>
              <div>
                <dt>Assignee</dt>
                <dd>{assignee?.user?.name ?? (task.assigneeId ? 'Unavailable member' : 'Unassigned')}</dd>
              </div>
              <div>
                <dt>Due date</dt>
                <dd>{task.dueDate ? new Date(task.dueDate).toLocaleDateString() : 'Not set'}</dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd>{task.createdAt ? new Date(task.createdAt).toLocaleDateString() : 'Unavailable'}</dd>
              </div>
            </dl>
          </section>

          {(canEdit || canUpdateStatus || canAssign) && (
            <section className="task-drawer-actions" aria-label="Task actions">
              {canUpdateStatus && (
                <label>
                  Status
                  <select
                    value={task.status}
                    disabled={busy}
                    onChange={(event) => onStatusChange(task, event.target.value)}
                  >
                    <option value="todo">To do</option>
                    <option value="in_progress">In progress</option>
                    <option value="completed">Completed</option>
                  </select>
                </label>
              )}
              {canAssign && (
                <label>
                  Assignee
                  <select
                    value={task.assigneeId ?? ''}
                    disabled={busy}
                    onChange={(event) => onAssigneeChange(task, event.target.value)}
                  >
                    <option value="">Unassigned</option>
                    {eligibleAssignees.map((member) => (
                      <option key={member.user.id} value={member.user.id}>{member.user.name}</option>
                    ))}
                  </select>
                </label>
              )}
              {canEdit && (
                <button className="secondary-button" type="button" disabled={busy} onClick={() => onEdit(task)}>
                  Edit task
                </button>
              )}
            </section>
          )}

          <section className="task-drawer-activity" aria-labelledby="task-activity-heading">
            <h3 id="task-activity-heading">Activity history</h3>
            {activityLoading ? (
              <p className="muted-copy">Loading activity…</p>
            ) : activityError ? (
              <p className="form-error" role="alert">{activityError}</p>
            ) : activity.length === 0 ? (
              <p className="muted-copy">No activity recorded yet.</p>
            ) : (
              <ol>
                {activity.map((entry) => (
                  <li key={entry._id}>
                    <strong>{entry.action.replace(/\./g, ' ')}</strong>
                    <span>
                      {members.find((member) => member.user.id === String(entry.actorId))?.user.name ?? 'Workspace member'}
                      {' · '}
                      {new Date(entry.createdAt).toLocaleString()}
                    </span>
                    {entry.changes && (
                      <ul>
                        {Object.entries(entry.changes).map(([field, change]) => (
                          <li key={field}>{field}: {change.from ?? '—'} → {change.to ?? '—'}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>

          <TaskHistoryHandoverPanel
            workspaceId={workspaceId}
            task={task}
            user={user}
            role={role}
            eligibleAssignees={eligibleAssignees.filter(
              (member) => member.user.id !== String(task.assigneeId ?? ''),
            )}
          />
        </div>
      </aside>
    </div>
  );
}
