import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { api } from '../services/api';

const categories = [
  { value: 'hardware', label: 'Hardware' },
  { value: 'software', label: 'Software / licence' },
  { value: 'access', label: 'System access' },
  { value: 'cloud', label: 'Cloud resource' },
  { value: 'other', label: 'Other' },
];

const statuses = {
  draft: 'Draft',
  manager_review: 'Manager review',
  it_review: 'IT review',
  needs_information: 'Needs information',
  rejected: 'Rejected',
  approved: 'Approved',
  fulfilled: 'Fulfilled',
  cancelled: 'Cancelled',
};

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Something went wrong. Please try again.';
}

function requestEtag(request) {
  return `"resource-${request._id}-v${request.version}"`;
}

function toRequestBody(form) {
  return {
    category: form.category,
    description: form.description,
    quantity: Number(form.quantity),
    businessJustification: form.businessJustification,
    ...(form.neededBy ? { neededBy: form.neededBy } : {}),
    ...(form.projectId ? { projectId: form.projectId } : {}),
    ...(form.taskId ? { taskId: form.taskId } : {}),
  };
}

function emptyForm() {
  return {
    category: 'hardware',
    description: '',
    quantity: '1',
    businessJustification: '',
    neededBy: '',
    projectId: '',
    taskId: '',
  };
}

export default function ResourceRequestsPage() {
  const { user } = useAuth();
  const [workspaces, setWorkspaces] = useState([]);
  const [workspaceId, setWorkspaceId] = useState('');
  const [requests, setRequests] = useState([]);
  const [projects, setProjects] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editingRequest, setEditingRequest] = useState(null);
  const [comments, setComments] = useState({});
  const [fulfillmentDetails, setFulfillmentDetails] = useState({});
  const [events, setEvents] = useState({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyRequestId, setBusyRequestId] = useState('');
  const activeWorkspace = useMemo(
    () => workspaces.find((workspace) => workspace.id === workspaceId),
    [workspaces, workspaceId],
  );
  const role = activeWorkspace?.role;
  const visibleTasks = tasks.filter((task) => (
    !form.projectId || String(task.projectId) === form.projectId
  ));

  useEffect(() => {
    let active = true;
    api.get('/workspaces')
      .then(({ data }) => {
        if (!active) return;
        setWorkspaces(data.data);
        setWorkspaceId((current) => current || data.data[0]?.id || '');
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
      setRequests([]);
      setProjects([]);
      setTasks([]);
      return undefined;
    }
    let active = true;
    setLoading(true);
    Promise.all([
      api.get(`/workspaces/${workspaceId}/resource-requests`, { params: { limit: 100 } }),
      api.get(`/workspaces/${workspaceId}/projects`, { params: { limit: 100 } }),
      api.get(`/workspaces/${workspaceId}/tasks`, { params: { limit: 100 } }),
    ])
      .then(([requestResponse, projectResponse, taskResponse]) => {
        if (!active) return;
        setRequests(requestResponse.data.data);
        setProjects(projectResponse.data.data);
        setTasks(taskResponse.data.data);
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
  }, [workspaceId]);

  async function refreshRequests() {
    const { data } = await api.get(`/workspaces/${workspaceId}/resource-requests`, {
      params: { limit: 100 },
    });
    setRequests(data.data);
  }

  function startEditing(request) {
    setEditingRequest(request);
    setForm({
      category: request.category,
      description: request.description,
      quantity: String(request.quantity),
      businessJustification: request.businessJustification,
      neededBy: request.neededBy ? request.neededBy.slice(0, 10) : '',
      projectId: request.projectId ?? '',
      taskId: request.taskId ?? '',
    });
    setError('');
    setNotice('');
  }

  function stopEditing() {
    setEditingRequest(null);
    setForm(emptyForm());
  }

  async function saveDraft(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    setSaving(true);
    try {
      if (editingRequest) {
        await api.patch(
          `/workspaces/${workspaceId}/resource-requests/${editingRequest._id}`,
          toRequestBody(form),
          { headers: { 'If-Match': requestEtag(editingRequest) } },
        );
        setNotice('Draft updated.');
      } else {
        await api.post(
          `/workspaces/${workspaceId}/resource-requests`,
          toRequestBody(form),
        );
        setNotice('Request saved as a draft.');
      }
      stopEditing();
      await refreshRequests();
    } catch (saveError) {
      setError(requestMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function runAction(request, action, body = {}) {
    setError('');
    setNotice('');
    setBusyRequestId(request._id);
    try {
      await api.post(
        `/workspaces/${workspaceId}/resource-requests/${request._id}/${action}`,
        body,
        { headers: { 'If-Match': requestEtag(request) } },
      );
      await refreshRequests();
      setNotice('Request updated.');
      return true;
    } catch (actionError) {
      setError(requestMessage(actionError));
      if (actionError.response?.status === 409) {
        await refreshRequests().catch((refreshError) => setError(requestMessage(refreshError)));
      }
      return false;
    } finally {
      setBusyRequestId('');
    }
  }

  async function decide(request, decision) {
    const comment = comments[request._id] ?? '';
    if (['reject', 'request_information'].includes(decision) && !comment.trim()) {
      setError('Add a comment before rejecting or requesting information.');
      return;
    }
    if (await runAction(request, 'decisions', { decision, comment })) {
      setComments((current) => ({ ...current, [request._id]: '' }));
    }
  }

  async function loadEvents(request) {
    setBusyRequestId(request._id);
    setError('');
    try {
      const { data } = await api.get(
        `/workspaces/${workspaceId}/resource-requests/${request._id}/events`,
      );
      setEvents((current) => ({ ...current, [request._id]: data.data }));
    } catch (eventError) {
      setError(requestMessage(eventError));
    } finally {
      setBusyRequestId('');
    }
  }

  function canReview(request) {
    return (role === 'super_admin' && ['manager_review', 'it_review'].includes(request.status))
      || (request.status === 'manager_review' && role === 'manager' && request.managerId === user?.id)
      || (request.status === 'it_review' && role === 'it_admin');
  }

  return (
    <main className="account-page resource-page">
      <header className="account-header">
        <Link className="brand" to="/dashboard">TaskFlow</Link>
        <div className="account-header-actions">
          {workspaces.length > 1 && (
            <label className="workspace-picker">
              <span className="sr-only">Active workspace</span>
              <select value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)}>
                {workspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>{workspace.name}</option>
                ))}
              </select>
            </label>
          )}
          <Link className="text-button account-back-link" to="/dashboard">Back to workspace</Link>
        </div>
      </header>
      <div className="account-content">
        <p className="eyebrow">WORKPLACE RESOURCES</p>
        <h1>Resource requests</h1>
        <p className="intro">
          Request hardware, software, access, or cloud resources. Approval is separate from fulfilment.
          Never enter passwords, API keys, or other credentials here.
        </p>
        {workspaces.length === 0 && !loading && (
          <p className="empty-state">Join a workspace before requesting resources.</p>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        {notice && <p className="account-success" role="status">{notice}</p>}

        {activeWorkspace && (
          <>
            <section className="account-card" aria-labelledby="resource-form-heading">
              <h2 id="resource-form-heading">{editingRequest ? 'Edit request' : 'New resource request'}</h2>
              <form className="account-form resource-form" onSubmit={saveDraft}>
                <label htmlFor="resource-category">Category</label>
                <select
                  id="resource-category"
                  value={form.category}
                  onChange={(event) => setForm({ ...form, category: event.target.value })}
                >
                  {categories.map((category) => (
                    <option key={category.value} value={category.value}>{category.label}</option>
                  ))}
                </select>
                <label htmlFor="resource-description">What do you need?</label>
                <input
                  id="resource-description"
                  minLength={3}
                  maxLength={500}
                  required
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  placeholder="For example, a laptop for development"
                />
                <label htmlFor="resource-quantity">Quantity</label>
                <input
                  id="resource-quantity"
                  type="number"
                  min={1}
                  max={100}
                  required
                  value={form.quantity}
                  onChange={(event) => setForm({ ...form, quantity: event.target.value })}
                />
                <label htmlFor="resource-justification">Business justification</label>
                <textarea
                  id="resource-justification"
                  minLength={5}
                  maxLength={2000}
                  rows={3}
                  required
                  value={form.businessJustification}
                  onChange={(event) => setForm({ ...form, businessJustification: event.target.value })}
                />
                <label htmlFor="resource-needed-by">Needed by (optional)</label>
                <input
                  id="resource-needed-by"
                  type="date"
                  value={form.neededBy}
                  onChange={(event) => setForm({ ...form, neededBy: event.target.value })}
                />
                <label htmlFor="resource-project">Related project (optional)</label>
                <select
                  id="resource-project"
                  value={form.projectId}
                  onChange={(event) => setForm({ ...form, projectId: event.target.value, taskId: '' })}
                >
                  <option value="">No project selected</option>
                  {projects.map((project) => (
                    <option key={project._id} value={project._id}>{project.name}</option>
                  ))}
                </select>
                <label htmlFor="resource-task">Related task (optional)</label>
                <select
                  id="resource-task"
                  value={form.taskId}
                  onChange={(event) => setForm({ ...form, taskId: event.target.value })}
                >
                  <option value="">No task selected</option>
                  {visibleTasks.map((task) => (
                    <option key={task._id} value={task._id}>{task.title}</option>
                  ))}
                </select>
                <div className="form-actions">
                  {editingRequest && (
                    <button className="text-button" type="button" onClick={stopEditing}>Cancel edit</button>
                  )}
                  <button className="primary-button compact-button" disabled={saving}>
                    {saving ? 'Saving…' : editingRequest ? 'Save draft' : 'Save as draft'}
                  </button>
                </div>
              </form>
            </section>

            <section className="account-card resource-list" aria-labelledby="resource-list-heading">
              <div className="resource-list-heading">
                <div>
                  <h2 id="resource-list-heading">Requests and review queue</h2>
                  <p className="account-help">Your requests, assigned manager reviews, and IT actions appear here according to your workspace role.</p>
                </div>
                <span className="task-count">{requests.length} shown</span>
              </div>
              {loading ? (
                <p className="empty-state">Loading resource requests…</p>
              ) : requests.length === 0 ? (
                <p className="empty-state">No resource requests to show.</p>
              ) : (
                <div className="resource-request-list">
                  {requests.map((request) => {
                    const isOwner = request.requesterId === user?.id;
                    const reviewable = canReview(request) && !isOwner;
                    const rowBusy = busyRequestId === request._id;
                    return (
                      <article className="resource-request-card" key={request._id}>
                        <div className="resource-card-heading">
                          <div>
                            <strong>{request.description}</strong>
                            <span>{request.requesterName} · {categories.find((item) => item.value === request.category)?.label ?? request.category} · Qty {request.quantity}</span>
                          </div>
                          <span className={`leave-status resource-status-${request.status}`}>
                            {statuses[request.status] ?? request.status}
                          </span>
                        </div>
                        <p>{request.businessJustification}</p>
                        <div className="resource-meta">
                          {request.neededBy && <span>Needed by {new Date(request.neededBy).toLocaleDateString()}</span>}
                          {request.projectName && <span>Project: {request.projectName}</span>}
                          {request.taskTitle && <span>Task: {request.taskTitle}</span>}
                          {request.managerName && <span>Manager: {request.managerName}</span>}
                        </div>
                        {isOwner && ['draft', 'needs_information'].includes(request.status) && (
                          <button
                            className="text-button"
                            type="button"
                            disabled={rowBusy}
                            onClick={() => startEditing(request)}
                          >
                            Edit request
                          </button>
                        )}
                        <div className="resource-actions">
                          {isOwner && ['draft', 'needs_information'].includes(request.status) && (
                            <button
                              className="secondary-button"
                              type="button"
                              disabled={rowBusy}
                              onClick={() => runAction(request, 'submissions')}
                            >
                              {request.status === 'draft' ? 'Submit request' : 'Update & resubmit'}
                            </button>
                          )}
                          {isOwner && ['draft', 'manager_review', 'needs_information'].includes(request.status) && (
                            <button
                              className="text-button"
                              type="button"
                              disabled={rowBusy}
                              onClick={() => runAction(request, 'cancellations')}
                            >
                              Cancel request
                            </button>
                          )}
                          {reviewable && (
                            <div className="resource-review-controls">
                              <textarea
                                aria-label={`Review comment for ${request.requesterName}'s request`}
                                maxLength={1000}
                                rows={2}
                                placeholder="Comment (required for rejection or more information)"
                                value={comments[request._id] ?? ''}
                                onChange={(event) => setComments({
                                  ...comments,
                                  [request._id]: event.target.value,
                                })}
                              />
                              <div className="resource-actions">
                                <button
                                  className="approve-button"
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() => decide(request, 'approve')}
                                >
                                  {request.status === 'manager_review' ? 'Approve for IT review' : 'Approve'}
                                </button>
                                <button
                                  className="text-button"
                                  type="button"
                                  disabled={rowBusy || !(comments[request._id] ?? '').trim()}
                                  onClick={() => decide(request, 'request_information')}
                                >
                                  Request information
                                </button>
                                <button
                                  className="reject-button"
                                  type="button"
                                  disabled={rowBusy || !(comments[request._id] ?? '').trim()}
                                  onClick={() => decide(request, 'reject')}
                                >
                                  Reject
                                </button>
                              </div>
                            </div>
                          )}
                          {['it_admin', 'super_admin'].includes(role)
                            && !isOwner
                            && request.status === 'approved' && (
                              <div className="resource-review-controls">
                                <label htmlFor={`fulfillment-${request._id}`}>Fulfilment note (optional)</label>
                                <textarea
                                  id={`fulfillment-${request._id}`}
                                  maxLength={1000}
                                  rows={2}
                                  value={fulfillmentDetails[request._id] ?? ''}
                                  onChange={(event) => setFulfillmentDetails({
                                    ...fulfillmentDetails,
                                    [request._id]: event.target.value,
                                  })}
                                />
                                <button
                                  className="primary-button compact-button"
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() => runAction(request, 'fulfillments', {
                                    details: fulfillmentDetails[request._id] ?? '',
                                  })}
                                >
                                  Mark fulfilled
                                </button>
                              </div>
                            )}
                          <button
                            className="text-button"
                            type="button"
                            disabled={rowBusy}
                            onClick={() => loadEvents(request)}
                          >
                            {events[request._id] ? 'Refresh history' : 'View history'}
                          </button>
                        </div>
                        {events[request._id] && (
                          <ol className="resource-history">
                            {events[request._id].map((event) => (
                              <li key={event.id}>
                                <strong>{event.actorName}</strong> · {event.action.replace(/_/g, ' ')}
                                {event.isOverride && ' (admin override)'}
                                {event.comment && <span>{event.comment}</span>}
                                <time>{new Date(event.createdAt).toLocaleString()}</time>
                              </li>
                            ))}
                          </ol>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
