import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { api } from '../services/api';

const taskStatuses = [
  { value: 'todo', label: 'To do' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'completed', label: 'Completed' },
];
const priorities = ['low', 'medium', 'high', 'critical'];

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Something went wrong. Please try again.';
}

function StatCard({ label, value, tone = 'default' }) {
  return (
    <article className={`stat-card stat-card-${tone}`}>
      <span>{label}</span>
      <strong>{value ?? '—'}</strong>
    </article>
  );
}

export default function DashboardPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [workspaces, setWorkspaces] = useState([]);
  const [workspaceId, setWorkspaceId] = useState('');
  const [projects, setProjects] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [summary, setSummary] = useState(null);
  const [projectFilter, setProjectFilter] = useState('');
  const [statusDrafts, setStatusDrafts] = useState({});
  const [rowMessages, setRowMessages] = useState({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [creatingProject, setCreatingProject] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [projectForm, setProjectForm] = useState({ name: '', description: '' });
  const [taskForm, setTaskForm] = useState({
    title: '',
    projectId: '',
    priority: 'medium',
    dueDate: '',
  });
  const workspace = useMemo(
    () => workspaces.find((item) => item.id === workspaceId),
    [workspaces, workspaceId],
  );
  const canManageProjects = ['super_admin', 'owner', 'manager'].includes(workspace?.role);

  useEffect(() => {
    let active = true;
    api.get('/v1/workspaces')
      .then(({ data }) => {
        if (!active) return;
        const available = data.data;
        setWorkspaces(available);
        setWorkspaceId((current) => current || available[0]?.id || '');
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
  }, []);

  useEffect(() => {
    if (!workspaceId) {
      setProjects([]);
      setTasks([]);
      setSummary(null);
      return undefined;
    }

    let active = true;
    setLoading(true);
    const taskParams = projectFilter ? { projectId: projectFilter } : {};
    Promise.all([
      api.get(`/v1/workspaces/${workspaceId}/projects`),
      api.get(`/v1/workspaces/${workspaceId}/tasks`, { params: taskParams }),
      api.get(`/v1/workspaces/${workspaceId}/dashboard/summary`),
    ])
      .then(([projectResponse, taskResponse, summaryResponse]) => {
        if (!active) return;
        setProjects(projectResponse.data.data);
        setTasks(taskResponse.data.data);
        setSummary(summaryResponse.data.data);
        setError('');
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
  }, [workspaceId, projectFilter]);

  async function refreshData() {
    if (!workspaceId) return;
    const taskParams = projectFilter ? { projectId: projectFilter } : {};
    const [projectResponse, taskResponse, summaryResponse] = await Promise.all([
      api.get(`/v1/workspaces/${workspaceId}/projects`),
      api.get(`/v1/workspaces/${workspaceId}/tasks`, { params: taskParams }),
      api.get(`/v1/workspaces/${workspaceId}/dashboard/summary`),
    ]);
    setProjects(projectResponse.data.data);
    setTasks(taskResponse.data.data);
    setSummary(summaryResponse.data.data);
  }

  async function handleLogout() {
    try {
      await logout();
      navigate('/login');
    } catch (logoutError) {
      setError(requestMessage(logoutError));
    }
  }

  async function handleCreateProject(event) {
    event.preventDefault();
    setError('');
    try {
      await api.post(`/v1/workspaces/${workspaceId}/projects`, projectForm);
      setProjectForm({ name: '', description: '' });
      setCreatingProject(false);
    } catch (createError) {
      setError(requestMessage(createError));
      return;
    }
    try {
      await refreshData();
    } catch (refreshError) {
      setError(`Project created, but the workspace could not be refreshed: ${requestMessage(refreshError)}`);
    }
  }

  async function handleCreateTask(event) {
    event.preventDefault();
    setError('');
    try {
      await api.post(`/v1/workspaces/${workspaceId}/tasks`, {
        title: taskForm.title,
        projectId: taskForm.projectId || null,
        priority: taskForm.priority,
        dueDate: taskForm.dueDate || null,
        assigneeId: user.id,
      });
      setTaskForm({ title: '', projectId: projectFilter, priority: 'medium', dueDate: '' });
      setCreatingTask(false);
    } catch (createError) {
      setError(requestMessage(createError));
      return;
    }
    try {
      await refreshData();
    } catch (refreshError) {
      setError(`Task created, but the workspace could not be refreshed: ${requestMessage(refreshError)}`);
    }
  }

  async function saveTaskStatus(task, status) {
    setStatusDrafts((drafts) => ({ ...drafts, [task._id]: status }));
    setRowMessages((messages) => ({ ...messages, [task._id]: '' }));
    try {
      const { data } = await api.patch(
        `/v1/workspaces/${workspaceId}/tasks/${task._id}/status`,
        { status },
        { headers: { 'If-Match': `"${task.version}"` } },
      );
      setTasks((current) => current.map((item) => (item._id === task._id ? data.data : item)));
      setStatusDrafts((drafts) => {
        const next = { ...drafts };
        delete next[task._id];
        return next;
      });
      setRowMessages((messages) => ({ ...messages, [task._id]: '' }));
      try {
        await refreshData();
      } catch (refreshError) {
        setRowMessages((messages) => ({
          ...messages,
          [task._id]: `Status saved, but the workspace could not be refreshed: ${requestMessage(refreshError)}`,
        }));
      }
    } catch (updateError) {
      if (updateError.response?.status === 409) {
        try {
          await refreshData();
          setRowMessages((messages) => ({
            ...messages,
            [task._id]: 'This task changed elsewhere. Your selection is saved; review the latest task and retry.',
          }));
        } catch (refreshError) {
          setRowMessages((messages) => ({ ...messages, [task._id]: requestMessage(refreshError) }));
        }
      } else {
        setRowMessages((messages) => ({ ...messages, [task._id]: requestMessage(updateError) }));
      }
    }
  }

  const visibleTasks = tasks.filter((task) => !task.archivedAt);

  return (
    <main className="dashboard-page">
      <header className="dashboard-header">
        <Link className="brand" to="/dashboard">TaskFlow</Link>
        <div className="header-actions">
          {workspaces.length > 0 && (
            <label className="workspace-picker">
              <span className="sr-only">Active workspace</span>
              <select
                value={workspaceId}
                onChange={(event) => {
                  setWorkspaceId(event.target.value);
                  setProjectFilter('');
                  setTaskForm((form) => ({ ...form, projectId: '' }));
                }}
              >
                {workspaces.map((item) => (
                  <option value={item.id} key={item.id}>{item.name}</option>
                ))}
              </select>
            </label>
          )}
          <button className="text-button" onClick={handleLogout}>Sign out</button>
        </div>
      </header>

      <div className="dashboard-shell">
        <aside className="dashboard-sidebar">
          <p className="eyebrow">WORKSPACE</p>
          <h2>{workspace?.name ?? 'Your team'}</h2>
          <p className="muted-copy">A focused view of projects and team work.</p>
          <div className="sidebar-divider" />
          <p className="eyebrow">PROJECTS</p>
          <button
            className={`project-nav-item ${projectFilter ? '' : 'is-selected'}`}
            onClick={() => setProjectFilter('')}
          >
            <span className="project-dot all-projects-dot" />
            All tasks
          </button>
          {projects.map((project) => (
            <button
              className={`project-nav-item ${projectFilter === project._id ? 'is-selected' : ''}`}
              key={project._id}
              onClick={() => {
                setProjectFilter(project._id);
                setTaskForm((form) => ({ ...form, projectId: project._id }));
              }}
            >
              <span className="project-dot" />
              <span className="project-nav-name">{project.name}</span>
            </button>
          ))}
          {canManageProjects && (
            <button className="sidebar-add" onClick={() => setCreatingProject((open) => !open)}>
              <span aria-hidden="true">+</span> New project
            </button>
          )}
        </aside>

        <section className="dashboard-main">
          <div className="welcome-row">
            <div>
              <p className="eyebrow">TEAM OVERVIEW</p>
              <h1>Good work starts with clarity, {user?.name?.split(' ')[0]}.</h1>
              <p className="intro">Here’s what’s moving across your workspace today.</p>
            </div>
            <button className="primary-button compact-button" onClick={() => setCreatingTask(true)} disabled={!workspaceId}>
              <span aria-hidden="true">+</span> Create task
            </button>
          </div>

          {error && <p className="form-error" role="alert">{error}</p>}

          {!loading && workspaces.length === 0 && (
            <section className="empty-panel">
              <span className="empty-icon" aria-hidden="true">↗</span>
              <h2>You’re ready to join a workspace</h2>
              <p>Your account is active. Ask a workspace admin to add you to their team.</p>
            </section>
          )}

          {workspaceId && (
            <>
              <div className="stats-grid">
                <StatCard label="Active projects" value={summary?.activeProjects} />
                <StatCard label="Open tasks" value={summary?.openTasks} tone="indigo" />
                <StatCard label="Completed" value={summary?.completedTasks} tone="green" />
                <StatCard label="Overdue" value={summary?.overdueTasks} tone="rose" />
              </div>

              {creatingProject && (
                <form className="inline-form project-create-form" onSubmit={handleCreateProject}>
                  <div>
                    <h2>Start a project</h2>
                    <p className="muted-copy">Give the team a clear place to organize related work.</p>
                  </div>
                  <label>
                    Project name
                    <input
                      required
                      minLength={2}
                      maxLength={120}
                      value={projectForm.name}
                      onChange={(event) => setProjectForm({ ...projectForm, name: event.target.value })}
                    />
                  </label>
                  <label>
                    Description <span className="optional-label">Optional</span>
                    <input
                      maxLength={2000}
                      value={projectForm.description}
                      onChange={(event) => setProjectForm({ ...projectForm, description: event.target.value })}
                    />
                  </label>
                  <div className="form-actions">
                    <button className="text-button" type="button" onClick={() => setCreatingProject(false)}>Cancel</button>
                    <button className="primary-button compact-button" type="submit">Create project</button>
                  </div>
                </form>
              )}

              {creatingTask && (
                <form className="inline-form task-create-form" onSubmit={handleCreateTask}>
                  <div>
                    <h2>Add a task</h2>
                    <p className="muted-copy">Tasks are assigned to you by default. Managers can reassign them.</p>
                  </div>
                  <label className="task-title-field">
                    Task title
                    <input
                      required
                      minLength={2}
                      maxLength={160}
                      autoFocus
                      value={taskForm.title}
                      onChange={(event) => setTaskForm({ ...taskForm, title: event.target.value })}
                    />
                  </label>
                  <div className="task-form-grid">
                    <label>
                      Project
                      <select
                        value={taskForm.projectId}
                        onChange={(event) => setTaskForm({ ...taskForm, projectId: event.target.value })}
                      >
                        <option value="">No project</option>
                        {projects.map((project) => (
                          <option key={project._id} value={project._id}>{project.name}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Priority
                      <select
                        value={taskForm.priority}
                        onChange={(event) => setTaskForm({ ...taskForm, priority: event.target.value })}
                      >
                        {priorities.map((priority) => (
                          <option key={priority} value={priority}>{priority}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Due date
                      <input
                        type="date"
                        value={taskForm.dueDate}
                        onChange={(event) => setTaskForm({ ...taskForm, dueDate: event.target.value })}
                      />
                    </label>
                  </div>
                  <div className="form-actions">
                    <button className="text-button" type="button" onClick={() => setCreatingTask(false)}>Cancel</button>
                    <button className="primary-button compact-button" type="submit">Add task</button>
                  </div>
                </form>
              )}

              <section className="task-panel">
                <div className="panel-heading">
                  <div>
                    <p className="eyebrow">WORK QUEUE</p>
                    <h2>{projectFilter ? projects.find((item) => item._id === projectFilter)?.name : 'Your tasks'}</h2>
                  </div>
                  <span className="task-count">{visibleTasks.length} tasks</span>
                </div>

                {loading ? (
                  <p className="empty-state">Loading your workspace…</p>
                ) : visibleTasks.length === 0 ? (
                  <div className="empty-state task-empty">
                    <strong>No tasks here yet</strong>
                    <span>Create a task to give your next step a home.</span>
                  </div>
                ) : (
                  <div className="task-list">
                    {visibleTasks.map((task) => {
                      const draftStatus = statusDrafts[task._id];
                      const hasDraft = draftStatus && draftStatus !== task.status;
                      return (
                        <article className="task-row" key={task._id}>
                          <div className={`task-status-mark status-${task.status}`} aria-hidden="true" />
                          <div className="task-details">
                            <strong>{task.title}</strong>
                            <div className="task-meta">
                              <span className={`priority priority-${task.priority}`}>{task.priority}</span>
                              {task.dueDate && (
                                <span>Due {new Date(task.dueDate).toLocaleDateString()}</span>
                              )}
                              {task.projectId && (
                                <span className="task-project-name">
                                  {projects.find((item) => item._id === task.projectId)?.name}
                                </span>
                              )}
                            </div>
                            {rowMessages[task._id] && (
                              <p className="task-row-message" role="status">{rowMessages[task._id]}</p>
                            )}
                          </div>
                          <div className="task-actions">
                            <select
                              aria-label={`Status for ${task.title}`}
                              value={draftStatus ?? task.status}
                              onChange={(event) => saveTaskStatus(task, event.target.value)}
                            >
                              {taskStatuses.map((status) => (
                                <option key={status.value} value={status.value}>{status.label}</option>
                              ))}
                            </select>
                            {hasDraft && (
                              <button className="retry-button" onClick={() => saveTaskStatus(task, draftStatus)}>
                                Retry
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
