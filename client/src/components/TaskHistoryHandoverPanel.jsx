import { useEffect, useState } from 'react';
import { api } from '../services/api';

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Something went wrong. Please try again.';
}

function handoverEtag(handover) {
  return `"handover-${handover._id}-v${handover.version}"`;
}

export default function TaskHistoryHandoverPanel({
  workspaceId,
  task,
  user,
  role,
  eligibleAssignees = [],
}) {
  const [assignments, setAssignments] = useState([]);
  const [handovers, setHandovers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [clarificationDrafts, setClarificationDrafts] = useState({});
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    toUserId: '',
    reason: '',
    completedWork: '',
    pendingWork: '',
    blockers: '',
    nextAction: '',
    riskLevel: task.priority === 'high' || task.priority === 'critical' ? 'high' : 'standard',
  });

  const isWorkspaceAdmin = ['super_admin', 'owner'].includes(role);
  const canCreateHandover = Boolean(task.assigneeId) && (
    ['super_admin', 'owner', 'manager'].includes(role)
    || String(task.createdBy) === String(user?.id)
    || String(task.assigneeId) === String(user?.id)
  );

  async function loadData() {
    setLoading(true);
    setError('');
    try {
      const [assignmentsRes, handoversRes] = await Promise.all([
        api.get(`/workspaces/${workspaceId}/tasks/${task._id}/assignments`),
        api.get(`/workspaces/${workspaceId}/tasks/${task._id}/handovers`),
      ]);
      setAssignments(assignmentsRes.data.data);
      setHandovers(handoversRes.data.data);
    } catch (loadError) {
      setError(requestMessage(loadError));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, task._id, task.version]);

  async function handleCreateHandover(event) {
    event.preventDefault();
    setBusyId('create');
    setError('');
    setNotice('');
    try {
      await api.post(`/workspaces/${workspaceId}/tasks/${task._id}/handovers`, form);
      setForm({
        toUserId: '',
        reason: '',
        completedWork: '',
        pendingWork: '',
        blockers: '',
        nextAction: '',
        riskLevel: task.priority === 'high' || task.priority === 'critical' ? 'high' : 'standard',
      });
      setShowForm(false);
      setNotice('Handover created.');
      await loadData();
    } catch (createError) {
      setError(requestMessage(createError));
    } finally {
      setBusyId('');
    }
  }

  async function handleAccept(handover) {
    setBusyId(handover._id);
    setError('');
    setNotice('');
    try {
      await api.post(
        `/workspaces/${workspaceId}/handovers/${handover._id}/accept`,
        {},
        { headers: { 'If-Match': handoverEtag(handover) } },
      );
      setNotice('Handover accepted.');
      await loadData();
    } catch (acceptError) {
      setError(requestMessage(acceptError));
      if (acceptError.response?.status === 409) await loadData();
    } finally {
      setBusyId('');
    }
  }

  async function handleClarify(handover) {
    const note = (clarificationDrafts[handover._id] ?? '').trim();
    if (!note) return;
    setBusyId(handover._id);
    setError('');
    setNotice('');
    try {
      await api.post(
        `/workspaces/${workspaceId}/handovers/${handover._id}/clarifications`,
        { note },
        { headers: { 'If-Match': handoverEtag(handover) } },
      );
      setClarificationDrafts((prev) => ({ ...prev, [handover._id]: '' }));
      setNotice('Clarification requested.');
      await loadData();
    } catch (clarifyError) {
      setError(requestMessage(clarifyError));
      if (clarifyError.response?.status === 409) await loadData();
    } finally {
      setBusyId('');
    }
  }

  return (
    <section className="task-activity-panel task-handover-panel" aria-label={`Assignments and handovers for ${task.title}`}>
      <div className="panel-heading">
        <h3>Assignment history & handovers</h3>
        {canCreateHandover && (
          <button
            className="text-button"
            type="button"
            onClick={() => setShowForm((open) => !open)}
          >
            {showForm ? 'Close handover form' : 'Create handover'}
          </button>
        )}
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="member-notice" role="status">{notice}</p>}

      {showForm && (
        <form className="inline-form handover-form" onSubmit={handleCreateHandover}>
          <label>
            Replacement employee
            <select
              required
              value={form.toUserId}
              disabled={eligibleAssignees.length === 0}
              onChange={(event) => setForm({ ...form, toUserId: event.target.value })}
            >
              <option value="">
                {eligibleAssignees.length > 0 ? 'Choose a replacement' : 'No eligible replacements'}
              </option>
              {eligibleAssignees.map((member) => (
                <option key={member.user.id} value={member.user.id}>{member.user.name}</option>
              ))}
            </select>
          </label>
          <label>
            Pending work
            <textarea
              required
              minLength={2}
              maxLength={2000}
              rows={2}
              value={form.pendingWork}
              onChange={(event) => setForm({ ...form, pendingWork: event.target.value })}
            />
          </label>
          <label>
            Next action
            <input
              required
              minLength={2}
              maxLength={1000}
              value={form.nextAction}
              onChange={(event) => setForm({ ...form, nextAction: event.target.value })}
            />
          </label>
          <label>
            Completed work <span className="optional-label">Optional</span>
            <input
              maxLength={2000}
              value={form.completedWork}
              onChange={(event) => setForm({ ...form, completedWork: event.target.value })}
            />
          </label>
          <label>
            Blockers <span className="optional-label">Optional</span>
            <input
              maxLength={2000}
              value={form.blockers}
              onChange={(event) => setForm({ ...form, blockers: event.target.value })}
            />
          </label>
          <label>
            Reason & risk
            <div className="handover-inline-row">
              <input
                maxLength={500}
                placeholder="Handover reason (optional)"
                value={form.reason}
                onChange={(event) => setForm({ ...form, reason: event.target.value })}
              />
              <select
                value={form.riskLevel}
                onChange={(event) => setForm({ ...form, riskLevel: event.target.value })}
              >
                <option value="standard">Standard risk</option>
                <option value="high">High risk</option>
              </select>
            </div>
          </label>
          <div className="form-actions">
            <button
              className="primary-button compact-button"
              type="submit"
              disabled={busyId === 'create' || eligibleAssignees.length === 0}
            >
              {busyId === 'create' ? 'Saving…' : 'Save handover'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="muted-copy">Loading assignment history…</p>
      ) : (
        <div className="handover-sections">
          <div>
            <h4>Ownership periods</h4>
            {assignments.length === 0 ? (
              <p className="muted-copy">No recorded assignment periods yet.</p>
            ) : (
              <ol>
                {assignments.map((item) => (
                  <li key={item.id}>
                    <strong>
                      {item.priorAssigneeName ? `${item.priorAssigneeName} → ` : ''}
                      {item.assigneeName ?? 'Unassigned'}
                    </strong>
                    <span>
                      {' '}· {item.status} · by {item.assignedByName} · {new Date(item.startedAt).toLocaleString()}
                      {item.endedAt ? ` (ended ${new Date(item.endedAt).toLocaleString()})` : ''}
                    </span>
                    {item.reason && <span> · {item.reason}</span>}
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div>
            <h4>Handovers</h4>
            {handovers.length === 0 ? (
              <p className="muted-copy">No handovers recorded for this task.</p>
            ) : (
              <div className="handover-list">
                {handovers.map((item) => {
                  const isSelfHandover = item.fromUserId && item.fromUserId === item.toUserId;
                  const canAcknowledge = !isSelfHandover && item.status !== 'accepted'
                    && (item.toUserId === user?.id || (isWorkspaceAdmin && item.fromUserId !== user?.id));
                  return (
                    <article className="handover-card" key={item._id}>
                      <div className="handover-card-head">
                        <strong>
                          {item.fromUserName ? `${item.fromUserName} → ` : ''}
                          {item.toUserName ?? 'Replacement'}
                        </strong>
                        <span className={`leave-status handover-status-${item.status}`}>
                          {item.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      {isSelfHandover && (
                        <p className="form-error" role="alert">
                          This handover has no replacement because the sender and recipient are the same. Create a new handover with a different assignee.
                        </p>
                      )}
                      <p><strong>Pending:</strong> {item.pendingWork}</p>
                      <p><strong>Next action:</strong> {item.nextAction}</p>
                      {item.completedWork && <p><strong>Completed:</strong> {item.completedWork}</p>}
                      {item.blockers && <p><strong>Blockers:</strong> {item.blockers}</p>}
                      {item.clarificationNote && (
                        <p className="form-error"><strong>Clarification:</strong> {item.clarificationNote}</p>
                      )}
                      {item.acknowledgedAt && (
                        <p className="muted-copy">
                          Accepted by {item.acknowledgedByName ?? 'assignee'} on {new Date(item.acknowledgedAt).toLocaleString()}
                        </p>
                      )}
                      {canAcknowledge && (
                        <div className="handover-actions">
                          <button
                            className="approve-button"
                            type="button"
                            disabled={busyId === item._id}
                            onClick={() => handleAccept(item)}
                          >
                            Accept handover
                          </button>
                          {item.status === 'pending' && (
                            <div className="handover-clarify-box">
                              <input
                                type="text"
                                maxLength={1000}
                                placeholder="Clarification question"
                                value={clarificationDrafts[item._id] ?? ''}
                                onChange={(event) => setClarificationDrafts((prev) => ({
                                  ...prev,
                                  [item._id]: event.target.value,
                                }))}
                              />
                              <button
                                className="text-button"
                                type="button"
                                disabled={busyId === item._id || !(clarificationDrafts[item._id] ?? '').trim()}
                                onClick={() => handleClarify(item)}
                              >
                                Request clarification
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
