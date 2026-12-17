import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Unable to load contextual indicators.';
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Unavailable'
    : date.toLocaleDateString(undefined, { timeZone: 'UTC' });
}

export default function PerformanceIndicatorsSection({ workspaceId, members, role, user, projects = [] }) {
  const isWorkspaceAdmin = ['super_admin', 'owner'].includes(role);
  const subjects = role === 'manager'
    ? members.filter((member) => member.role === 'employee' && member.managerId === user?.id)
    : isWorkspaceAdmin
      ? members
      : members.filter((member) => member.user.id === user?.id);

  const [memberId, setMemberId] = useState('');
  const [from, setFrom] = useState(() => {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() - 29);
    return date.toISOString().slice(0, 10);
  });
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [projectProgress, setProjectProgress] = useState({});
  const indicatorData = result?.data ?? [];
  const totals = indicatorData.reduce((summary, item) => ({
    members: summary.members + 1,
    openTasks: summary.openTasks + item.current.openTasks,
    overdueTasks: summary.overdueTasks + item.current.overdueTasks,
    dueSoonTasks: summary.dueSoonTasks + item.current.dueSoonTasks,
    pendingHandovers: summary.pendingHandovers + item.current.pendingHandovers,
    completedTasks: summary.completedTasks + item.period.completedTasks,
    reassignedIn: summary.reassignedIn + item.period.reassignedInCount,
    reassignedOut: summary.reassignedOut + item.period.reassignedOutCount,
    onTimeNumerator: summary.onTimeNumerator + item.period.onTimeCompletion.numerator,
    onTimeDenominator: summary.onTimeDenominator + item.period.onTimeCompletion.denominator,
    legacyCompleted: summary.legacyCompleted + item.period.legacyCompletedWithoutTimestamp,
  }), {
    members: 0,
    openTasks: 0,
    overdueTasks: 0,
    dueSoonTasks: 0,
    pendingHandovers: 0,
    completedTasks: 0,
    reassignedIn: 0,
    reassignedOut: 0,
    onTimeNumerator: 0,
    onTimeDenominator: 0,
    legacyCompleted: 0,
  });
  const onTimeRate = totals.onTimeDenominator
    ? Math.round((totals.onTimeNumerator / totals.onTimeDenominator) * 100)
    : null;
  const largestOpenTaskCount = Math.max(0, ...indicatorData.map((item) => item.current.openTasks));
  const largestCompletionCount = Math.max(0, ...indicatorData.map((item) => item.period.completedTasks));
  const minimumFromDate = new Date(`${to}T00:00:00.000Z`);
  minimumFromDate.setUTCDate(minimumFromDate.getUTCDate() - 364);
  const minFrom = minimumFromDate.toISOString().slice(0, 10);

  useEffect(() => {
    if (!workspaceId || !from || !to) return undefined;
    let active = true;
    setLoading(true);
    setError('');
    api.get(`/workspaces/${workspaceId}/performance`, {
      params: {
        from,
        to,
        ...(memberId ? { memberId } : {}),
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
  }, [workspaceId, memberId, from, to]);

  useEffect(() => {
    const reportProjects = projects.slice(0, 4);
    if (!workspaceId || !reportProjects.length) {
      setProjectProgress({});
      return undefined;
    }
    let active = true;
    setProjectProgress(Object.fromEntries(
      reportProjects.map((project) => [project._id, { state: 'loading' }]),
    ));
    Promise.all(reportProjects.map(async (project) => {
      try {
        const { data } = await api.get(
          `/workspaces/${workspaceId}/projects/${project._id}/tasks`,
          { params: { page: 1, limit: 100 } },
        );
        const tasks = data.data ?? [];
        const total = data.pagination?.total;
        if (!Number.isInteger(total) || tasks.length < total) {
          return [project._id, {
            state: 'incomplete',
            message: 'Task data is incomplete or exceeds the 100-task reporting limit; progress is not calculated.',
          }];
        }
        return [project._id, {
          state: 'complete',
          total,
          completed: tasks.filter((task) => task.status === 'completed').length,
        }];
      } catch (requestError) {
        return [project._id, {
          state: 'error',
          message: requestError.response?.data?.error?.message ?? 'Project task data could not be loaded.',
        }];
      }
    })).then((entries) => {
      if (active) setProjectProgress(Object.fromEntries(entries));
    });
    return () => {
      active = false;
    };
  }, [workspaceId, projects]);

  return (
    <section className="phase-subpanel performance-report" aria-labelledby="performance-indicators-heading">
      <header className="performance-report-heading">
        <div>
          <p className="eyebrow">WORKFORCE REPORTING</p>
          <h2 id="performance-indicators-heading">Task completion & workload</h2>
          <p>
            Factual counts for your authorized member scope. These indicators are not an automated score or employee ranking.
            Private leave information is excluded.
          </p>
        </div>
      </header>

      <div className="feedback-filters performance-report-filters">
        {(isWorkspaceAdmin || role === 'manager') && (
          <label>
            Member scope
            <select value={memberId} onChange={(event) => setMemberId(event.target.value)}>
              <option value="">All visible members</option>
              {subjects.map((member) => (
                <option key={member.user.id} value={member.user.id}>{member.user.name}</option>
              ))}
            </select>
          </label>
        )}
        <label>
          From
          <input
            type="date"
            value={from}
            min={minFrom}
            max={to}
            onChange={(event) => setFrom(event.target.value)}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={to}
            min={from}
            max={new Date().toISOString().slice(0, 10)}
            onChange={(event) => setTo(event.target.value)}
          />
        </label>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      {loading ? (
        <div className="performance-loading" role="status" aria-label="Loading analytics">
          <span />
          <span />
          <span />
        </div>
      ) : indicatorData.length ? (
        <>
          <p className="performance-report-period">
            {formatDate(result.period.from)} – {formatDate(result.period.to)}
            {' · '}{totals.members} member record(s) in this authorized response
          </p>

          <div className="performance-summary-grid" aria-label="Task analytics summary">
            <article className="performance-summary-card">
              <span>Open tasks now</span>
              <strong>{totals.openTasks}</strong>
              <small>Across members in this response</small>
            </article>
            <article className="performance-summary-card is-risk">
              <span>Overdue tasks</span>
              <strong>{totals.overdueTasks}</strong>
              <small>Current open work</small>
            </article>
            <article className="performance-summary-card">
              <span>Completed in period</span>
              <strong>{totals.completedTasks}</strong>
              <small>From {formatDate(result.period.from)}</small>
            </article>
            <article className="performance-summary-card">
              <span>On-time completion</span>
              <strong>{onTimeRate === null ? 'Insufficient data' : `${onTimeRate}%`}</strong>
              <small>
                {totals.onTimeNumerator}/{totals.onTimeDenominator} completed tasks with due dates
              </small>
            </article>
            <article className="performance-summary-card">
              <span>Due soon</span>
              <strong>{totals.dueSoonTasks}</strong>
              <small>Current tasks due within 7 days</small>
            </article>
            <article className="performance-summary-card">
              <span>Open handovers</span>
              <strong>{totals.pendingHandovers}</strong>
              <small>Pending or clarification requested</small>
            </article>
          </div>

          <div className="performance-chart-grid">
            <figure className="performance-chart-card">
              <figcaption>
                <strong>Current open workload</strong>
                <span>Relative bar lengths are within this response, not a ranking.</span>
              </figcaption>
              <div className="performance-chart-bars">
                {indicatorData.map((item) => {
                  const width = largestOpenTaskCount
                    ? (item.current.openTasks / largestOpenTaskCount) * 100
                    : 0;
                  return (
                    <div className="performance-chart-row" key={`open-${item.memberId}`}>
                      <div><span>{item.name}</span><strong>{item.current.openTasks}</strong></div>
                      <div
                        className="performance-chart-track"
                        role="img"
                        aria-label={`${item.name}: ${item.current.openTasks} open tasks`}
                      >
                        <span style={{ width: `${width}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </figure>

            <figure className="performance-chart-card">
              <figcaption>
                <strong>Task completions in period</strong>
                <span>Historical completion count; task complexity is not represented.</span>
              </figcaption>
              <div className="performance-chart-bars">
                {indicatorData.map((item) => {
                  const width = largestCompletionCount
                    ? (item.period.completedTasks / largestCompletionCount) * 100
                    : 0;
                  return (
                    <div className="performance-chart-row" key={`completed-${item.memberId}`}>
                      <div><span>{item.name}</span><strong>{item.period.completedTasks}</strong></div>
                      <div
                        className="performance-chart-track is-completed"
                        role="img"
                        aria-label={`${item.name}: ${item.period.completedTasks} tasks completed in the period`}
                      >
                        <span style={{ width: `${width}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </figure>
          </div>

          <section className="performance-member-section" aria-labelledby="performance-member-details">
            <div className="performance-member-heading">
              <h3 id="performance-member-details">Member-level context</h3>
              <span>Listed alphabetically; not ranked</span>
            </div>
            <div className="performance-member-grid">
              {indicatorData.map((item) => (
                <article className="performance-member-card" key={item.memberId}>
                  <div className="performance-member-title">
                    <div>
                      <h4>{item.name}</h4>
                      <span>{item.jobTitle || item.role.replace(/_/g, ' ')}</span>
                    </div>
                    {!item.active && <span className="performance-inactive-badge">Inactive member</span>}
                  </div>
                  <dl>
                    <div><dt>Open · overdue · due soon</dt><dd>{item.current.openTasks} · {item.current.overdueTasks} · {item.current.dueSoonTasks}</dd></div>
                    <div><dt>Completed in period</dt><dd>{item.period.completedTasks}</dd></div>
                    <div>
                      <dt>On-time completion</dt>
                      <dd>
                        {item.period.onTimeCompletion.ratePercent === null
                          ? `Insufficient data (${item.period.onTimeCompletion.numerator}/${item.period.onTimeCompletion.denominator})`
                          : `${item.period.onTimeCompletion.ratePercent}% (${item.period.onTimeCompletion.numerator}/${item.period.onTimeCompletion.denominator})`}
                      </dd>
                    </div>
                    <div><dt>Reassigned in / out</dt><dd>{item.period.reassignedInCount} / {item.period.reassignedOutCount}</dd></div>
                    <div><dt>Open handovers</dt><dd>{item.current.pendingHandovers}</dd></div>
                  </dl>
                </article>
              ))}
            </div>
          </section>

          <section className="performance-project-section" aria-labelledby="performance-project-heading">
            <div className="performance-member-heading">
              <h3 id="performance-project-heading">Project performance</h3>
              <span>Up to four projects from the current authorized project list</span>
            </div>
            {projects.length === 0 ? (
              <p className="empty-state">No projects are available in your authorized scope.</p>
            ) : (
              <div className="performance-project-grid">
                {projects.slice(0, 4).map((project) => {
                  const progress = projectProgress[project._id];
                  const percent = progress?.state === 'complete' && progress.total > 0
                    ? Math.round((progress.completed / progress.total) * 100)
                    : null;
                  return (
                    <article className="performance-project-card" key={project._id}>
                      <div className="performance-member-title">
                        <div>
                          <h4>{project.name}</h4>
                          <span>{project.status?.replace(/_/g, ' ') ?? 'Status unavailable'}</span>
                        </div>
                        <Link className="text-button" to={`/projects/${project._id}`}>Open project</Link>
                      </div>
                      {!progress || progress.state === 'loading' ? (
                        <p className="muted-copy">Loading complete task data…</p>
                      ) : progress.state !== 'complete' ? (
                        <p className="muted-copy" role={progress.state === 'error' ? 'alert' : undefined}>
                          {progress.message}
                        </p>
                      ) : progress.total === 0 ? (
                        <p className="muted-copy">No tasks; progress is not calculated.</p>
                      ) : (
                        <>
                          <div
                            className="performance-project-progress"
                            role="progressbar"
                            aria-label={`${project.name} task completion`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={percent}
                          >
                            <span style={{ width: `${percent}%` }} />
                          </div>
                          <p className="muted-copy">
                            {percent}% · {progress.completed} of {progress.total} tasks completed
                          </p>
                        </>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="performance-data-limitations" aria-labelledby="performance-data-limitations-heading">
            <h3 id="performance-data-limitations-heading">Data availability &amp; interpretation</h3>
            <p>
              Project progress appears only when the full task set is available (up to 100 tasks per project).
              The current APIs do not provide effort-hour utilization, currency-normalized resource expenditure,
              approval turnaround aggregates, or priority distribution. Private leave details are not included in this report.
              Workspace-wide and manager responses are limited to 100 member records; totals summarize the records returned.
            </p>
            {result.limitations?.length > 0 && (
              <ul className="muted-copy">
                {result.limitations.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
            {totals.legacyCompleted > 0 && (
              <p className="muted-copy">
                {totals.legacyCompleted} completed task(s) without completion timestamps are excluded from period completion metrics.
              </p>
            )}
          </section>
        </>
      ) : (
        <p className="empty-state">No members or task metrics are available in your authorized scope for this period.</p>
      )}
    </section>
  );
}
