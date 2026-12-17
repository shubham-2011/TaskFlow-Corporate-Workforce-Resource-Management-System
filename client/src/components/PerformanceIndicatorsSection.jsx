import { useEffect, useState } from 'react';
import { api } from '../services/api';

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Unable to load contextual indicators.';
}

export default function PerformanceIndicatorsSection({ workspaceId, members, role, user }) {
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

  return (
    <section className="phase-subpanel" aria-labelledby="performance-indicators-heading">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">CONTEXTUAL TASK INDICATORS</p>
          <h2 id="performance-indicators-heading">Bounded workload & completion context</h2>
          <p className="muted-copy">
            Displays factual task counts, completion ratios with numerators/denominators, and approved leave days for context. Never ranks employees.
          </p>
        </div>
      </div>

      <div className="feedback-filters">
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
          <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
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
        <p className="empty-state">Loading contextual indicators…</p>
      ) : result?.data?.length ? (
        <>
          <div className="phase-grid">
            {result.data.map((item) => (
              <article className="phase-card" key={item.memberId}>
                <div className="handover-card-head">
                  <strong>{item.name}</strong>
                  <span className="role-badge">{item.jobTitle || item.role.replace(/_/g, ' ')}</span>
                </div>
                <div className="performance-indicators-grid">
                  <div className="indicator-card">
                    <span>Current open</span>
                    <strong>{item.current.openTasks}</strong>
                    <small>{item.current.overdueTasks} overdue · {item.current.dueSoonTasks} due soon</small>
                  </div>
                  <div className="indicator-card">
                    <span>Completed in period</span>
                    <strong>{item.period.completedTasks}</strong>
                    <small>
                      On-time: {item.period.onTimeCompletion.ratePercent !== null
                        ? `${item.period.onTimeCompletion.ratePercent}% (${item.period.onTimeCompletion.numerator}/${item.period.onTimeCompletion.denominator})`
                        : `N/A (${item.period.onTimeCompletion.numerator}/${item.period.onTimeCompletion.denominator})`}
                    </small>
                  </div>
                  <div className="indicator-card">
                    <span>Reassignments</span>
                    <strong>+{item.period.reassignedInCount} / -{item.period.reassignedOutCount}</strong>
                    <small>{item.current.pendingHandovers} open handover(s)</small>
                  </div>
                  <div className="indicator-card">
                    <span>Approved leave</span>
                    <strong>{item.period.approvedLeaveDays}d</strong>
                    <small>
                      {item.period.legacyCompletedWithoutTimestamp > 0
                        ? `${item.period.legacyCompletedWithoutTimestamp} pre-rollout completed excluded`
                        : 'Bounded UTC calendar days'}
                    </small>
                  </div>
                </div>
              </article>
            ))}
          </div>
          {result.limitations?.length > 0 && (
            <ul className="muted-copy">
              {result.limitations.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="empty-state">No members in your authorized scope for this period.</p>
      )}
    </section>
  );
}
