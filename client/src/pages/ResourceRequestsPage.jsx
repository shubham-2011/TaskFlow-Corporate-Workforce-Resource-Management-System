import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import ApprovalDelegationsPanel from '../components/ApprovalDelegationsPanel';
import NotificationInbox from '../components/NotificationInbox';
import PageHeader from '../components/PageHeader';
import ResourceRequestDetailsDrawer from '../components/ResourceRequestDetailsDrawer';
import UnifiedLeaveApprovals from '../components/UnifiedLeaveApprovals';
import { useWorkspace } from '../components/AppLayout';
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
  finance_review: 'Finance review',
  needs_information: 'Needs information',
  rejected: 'Rejected',
  approved: 'Approved',
  ordered: 'Ordered',
  fulfilled: 'Fulfilled',
  cancelled: 'Cancelled',
};

const credentialPattern = /(?:password|api[-_ ]?key|secret|access[-_ ]?token|credential)\s*[:=]\s*\S+/i;

function requestMessage(error) {
  const apiError = error.response?.data?.error;
  const details = Array.isArray(apiError?.details)
    ? apiError.details
      .map((detail) => {
        const path = Array.isArray(detail.path) ? detail.path.join('.') : '';
        return [path, detail.message].filter(Boolean).join(': ');
      })
      .filter(Boolean)
    : [];
  if (details.length) return `${apiError.message}: ${details.join('; ')}`;
  return apiError?.message ?? 'Something went wrong. Please try again.';
}

function requestEtag(request) {
  return `"resource-${request._id}-v${request.version}"`;
}

function containsCredentialPattern(value) {
  return credentialPattern.test(value ?? '');
}

function safeRequestText(value) {
  return containsCredentialPattern(value)
    ? 'Hidden because this text may contain a credential.'
    : value;
}

function toRequestBody(form) {
  return {
    category: form.category,
    description: form.description,
    quantity: Number(form.quantity),
    businessJustification: form.businessJustification,
    requiresPurchase: Boolean(form.requiresPurchase),
    ...(form.estimatedCost !== '' ? { estimatedCost: Number(form.estimatedCost) } : {}),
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
    requiresPurchase: false,
    estimatedCost: '',
    neededBy: '',
    projectId: '',
    taskId: '',
  };
}

export default function ResourceRequestsPage() {
  const { user } = useAuth();
  const {
    workspaces,
    workspaceId,
    workspace: activeWorkspace,
    workspaceLoading,
    workspaceError,
  } = useWorkspace();
  const [requests, setRequests] = useState([]);
  const [requestPagination, setRequestPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [projects, setProjects] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editingRequest, setEditingRequest] = useState(null);
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [page, setPage] = useState(1);
  const [comments, setComments] = useState({});
  const [informationResponses, setInformationResponses] = useState({});
  const [fulfillmentDetails, setFulfillmentDetails] = useState({});
  const [orderDrafts, setOrderDrafts] = useState({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyRequestId, setBusyRequestId] = useState('');
  const role = activeWorkspace?.role;
  const canRelateAnyTask = ['super_admin', 'owner', 'manager'].includes(role);
  const visibleTasks = tasks.filter((task) => (
    (!form.projectId || String(task.projectId) === form.projectId)
    && (
      canRelateAnyTask
      || (role === 'employee'
        && [task.assigneeId, task.createdBy].some((id) => String(id) === user?.id))
    )
  ));

  useEffect(() => {
    if (workspaceLoading) return undefined;
    if (!workspaceId) {
      setRequests([]);
      setRequestPagination({ page: 1, totalPages: 1, total: 0 });
      setPage(1);
      setProjects([]);
      setTasks([]);
      setLoading(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError('');
    api.get(`/workspaces/${workspaceId}/resource-requests`, {
      params: {
        page,
        limit: 20,
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(categoryFilter ? { category: categoryFilter } : {}),
      },
    })
      .then(({ data }) => {
        if (!active) return;
        setRequests(data.data);
        setRequestPagination(data.pagination ?? { page, totalPages: 1, total: data.data.length });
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
  }, [workspaceId, workspaceLoading, page, statusFilter, categoryFilter]);

  useEffect(() => {
    if (workspaceLoading) return undefined;
    if (!workspaceId) {
      setProjects([]);
      setTasks([]);
      return undefined;
    }
    let active = true;
    Promise.all([
      api.get(`/workspaces/${workspaceId}/projects`, { params: { limit: 100 } }),
      api.get(`/workspaces/${workspaceId}/tasks`, { params: { limit: 100 } }),
    ])
      .then(([projectResponse, taskResponse]) => {
        if (!active) return;
        setProjects(projectResponse.data.data);
        setTasks(taskResponse.data.data);
      })
      .catch((loadError) => {
        if (active) setError(requestMessage(loadError));
      });
    return () => {
      active = false;
    };
  }, [workspaceId, workspaceLoading]);

  async function refreshRequests() {
    const { data } = await api.get(`/workspaces/${workspaceId}/resource-requests`, {
      params: {
        page,
        limit: 20,
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(categoryFilter ? { category: categoryFilter } : {}),
      },
    });
    setRequests(data.data);
    setRequestPagination(data.pagination ?? { page, totalPages: 1, total: data.data.length });
  }

  function startEditing(request) {
    setEditingRequest(request);
    const hiddenSensitiveText = containsCredentialPattern(request.description)
      || containsCredentialPattern(request.businessJustification);
    setForm({
      category: categories.some((category) => category.value === request.category)
        ? request.category
        : 'other',
      description: containsCredentialPattern(request.description) ? '' : request.description,
      quantity: String(request.quantity),
      businessJustification: containsCredentialPattern(request.businessJustification)
        ? ''
        : request.businessJustification,
      requiresPurchase: Boolean(request.requiresPurchase),
      estimatedCost: request.estimatedCost != null ? String(request.estimatedCost) : '',
      neededBy: request.neededBy ? request.neededBy.slice(0, 10) : '',
      projectId: request.projectId ?? '',
      taskId: request.taskId ?? '',
    });
    setError(hiddenSensitiveText
      ? 'Existing request text that may contain credentials was hidden. Replace it with non-sensitive text before saving.'
      : '');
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
    if (
      containsCredentialPattern(form.description)
      || containsCredentialPattern(form.businessJustification)
    ) {
      setError('Do not enter passwords, API keys, tokens, secrets, or credentials in a resource request.');
      return;
    }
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
    if (Object.values(body).some((value) => (
      typeof value === 'string' && containsCredentialPattern(value)
    ))) {
      setError('Do not enter passwords, API keys, tokens, secrets, or credentials in workflow comments or details.');
      return false;
    }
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

  function canReview(request) {
    return (role === 'super_admin' && ['manager_review', 'it_review', 'finance_review'].includes(request.status))
      // The server only includes direct or actively delegated manager reviews in this role-scoped list.
      || (request.status === 'manager_review' && role === 'manager')
      || (request.status === 'it_review' && role === 'it_admin')
      || (request.status === 'finance_review' && ['finance', 'procurement'].includes(role));
  }

  return (
    <div className="account-page resource-page">
      <div className="account-content">
        <PageHeader
          eyebrow="WORKPLACE RESOURCES"
          title="Resource requests"
          description="Request hardware, software, access, or cloud resources. Approval is separate from fulfilment. Never enter passwords, API keys, or other credentials here."
          breadcrumbs={[
            { label: activeWorkspace?.name ?? 'Workspace', to: '/dashboard' },
            { label: 'Resource requests' },
          ]}
          actions={<Link className="secondary-button" to="/inventory">Inventory &amp; procurement</Link>}
        />
        {activeWorkspace && <NotificationInbox workspaceId={workspaceId} />}
        {!workspaceError && workspaces.length === 0 && !loading && (
          <p className="empty-state">Join a workspace before requesting resources.</p>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        {notice && <p className="account-success" role="status">{notice}</p>}

        {activeWorkspace && (
          <>
            <section className="resource-overview-grid" aria-label="Resource request overview">
              <article className="resource-overview-card">
                <span>Matching requests</span>
                <strong>{loading ? '—' : requestPagination.total}</strong>
                <small>Across your available request list</small>
              </article>
              <article className="resource-overview-card">
                <span>Manager reviews</span>
                <strong>{loading ? '—' : requests.filter((request) => request.status === 'manager_review' && canReview(request)).length}</strong>
                <small>On this page</small>
              </article>
              <article className="resource-overview-card">
                <span>IT reviews</span>
                <strong>{loading ? '—' : requests.filter((request) => request.status === 'it_review' && canReview(request)).length}</strong>
                <small>On this page</small>
              </article>
              <article className="resource-overview-card">
                <span>Finance / procurement</span>
                <strong>{loading ? '—' : requests.filter((request) => request.status === 'finance_review' && canReview(request)).length}</strong>
                <small>On this page</small>
              </article>
            </section>

            <section className="account-card resource-process-card" aria-labelledby="resource-process-heading">
              <div>
                <h2 id="resource-process-heading">Approval and fulfilment flow</h2>
                <p className="account-help">Approval decisions are separate from purchasing, receiving, and IT fulfilment. Stages only apply when relevant to the request.</p>
              </div>
              <ol className="resource-process-steps">
                <li className="is-approval">Employee request</li>
                <li className="is-approval">Manager review</li>
                <li className="is-approval">IT review</li>
                <li className="is-approval">Finance / procurement</li>
                <li className="is-fulfillment">Ordering</li>
                <li className="is-fulfillment">Receiving</li>
                <li className="is-fulfillment">IT allocation</li>
                <li className="is-fulfillment">Fulfilment</li>
              </ol>
            </section>

            <UnifiedLeaveApprovals workspaceId={workspaceId} user={user} role={role} />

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
                <p className="resource-form-help">
                  The current API supports hardware, software/licence, access, cloud, and other. API licences and training do not have separate category values.
                </p>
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
                <label>
                  <input
                    type="checkbox"
                    checked={form.requiresPurchase}
                    onChange={(event) => setForm({ ...form, requiresPurchase: event.target.checked })}
                  />
                  {' '}Requires purchase / finance approval
                </label>
                {form.requiresPurchase && (
                  <>
                    <label htmlFor="resource-estimated-cost">Estimated cost (optional)</label>
                    <input
                      id="resource-estimated-cost"
                      type="number"
                      min={0}
                      step="0.01"
                      value={form.estimatedCost}
                      onChange={(event) => setForm({ ...form, estimatedCost: event.target.value })}
                    />
                  </>
                )}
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

            <ApprovalDelegationsPanel workspaceId={workspaceId} role={role} />

            <section className="account-card resource-list" aria-labelledby="resource-list-heading">
              <div className="resource-list-heading">
                <div>
                  <h2 id="resource-list-heading">Resource requests and approvals</h2>
                  <p className="account-help">Your requests and role-authorized review or fulfilment work appear here. Request priority is not provided by the current API.</p>
                </div>
                <span className="task-count">{requestPagination.total} total</span>
              </div>
              <div className="resource-filter-bar">
                <label>
                  <span>Status</span>
                  <select
                    value={statusFilter}
                    onChange={(event) => {
                      setStatusFilter(event.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">All statuses</option>
                    {Object.entries(statuses).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Category</span>
                  <select
                    value={categoryFilter}
                    onChange={(event) => {
                      setCategoryFilter(event.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">All categories</option>
                    {categories.map((category) => (
                      <option key={category.value} value={category.value}>{category.label}</option>
                    ))}
                  </select>
                </label>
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
                            <strong>{safeRequestText(request.description)}</strong>
                            <span>{request.requesterName} · {categories.find((item) => item.value === request.category)?.label ?? 'Other'} · Qty {request.quantity}</span>
                          </div>
                          <span className={`leave-status resource-status-${request.status}`}>
                            {statuses[request.status] ?? request.status}
                          </span>
                        </div>
                        <p>{safeRequestText(request.businessJustification)}</p>
                        <div className="resource-meta">
                          {request.neededBy && <span>Needed by {new Date(request.neededBy).toLocaleDateString()}</span>}
                          {request.estimatedCost != null && <span>Estimated cost: {request.estimatedCost}</span>}
                          {request.projectName && <span>Project: {request.projectName}</span>}
                          {request.taskTitle && <span>Task: {request.taskTitle}</span>}
                          {request.managerName && <span>Manager: {request.managerName}</span>}
                          {request.requiresPurchase && <span>Purchase required</span>}
                        </div>
                        {role === 'manager' && request.status === 'manager_review' && request.managerId !== user?.id && (
                          <span className="delegated-review-label">Delegated manager review</span>
                        )}
                        <button
                          className="text-button"
                          type="button"
                          disabled={rowBusy}
                          onClick={() => setSelectedRequest(request)}
                        >
                          Details &amp; approval timeline
                        </button>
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
                            request.status === 'needs_information' ? (
                              <div className="resource-information-response-form">
                                <textarea
                                  aria-label={`Response to information request for ${request.description}`}
                                  maxLength={1000}
                                  rows={2}
                                  placeholder="Write a response to the reviewer"
                                  value={informationResponses[request._id] ?? ''}
                                  onChange={(event) => setInformationResponses({
                                    ...informationResponses,
                                    [request._id]: event.target.value,
                                  })}
                                />
                                <button
                                  className="secondary-button"
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={async () => {
                                    if (await runAction(request, 'submissions', {
                                      responseMessage: informationResponses[request._id] ?? '',
                                    })) {
                                      setInformationResponses((current) => ({ ...current, [request._id]: '' }));
                                    }
                                  }}
                                >
                                  Send response &amp; resubmit
                                </button>
                              </div>
                            ) : (
                              <button
                                className="secondary-button"
                                type="button"
                                disabled={rowBusy}
                                onClick={() => runAction(request, 'submissions')}
                              >
                                Submit request
                              </button>
                            )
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
                          {['procurement', 'finance', 'super_admin'].includes(role)
                            && !isOwner
                            && request.requiresPurchase
                            && request.status === 'approved'
                            && !request.receivedAt && (
                              <div className="resource-review-controls">
                                <input
                                  type="text"
                                  placeholder="Vendor name"
                                  value={orderDrafts[request._id]?.vendor ?? ''}
                                  onChange={(event) => setOrderDrafts((prev) => ({
                                    ...prev,
                                    [request._id]: { ...(prev[request._id] ?? {}), vendor: event.target.value },
                                  }))}
                                />
                                <input
                                  type="number"
                                  required
                                  min={0}
                                  placeholder="Order amount"
                                  value={orderDrafts[request._id]?.amount ?? ''}
                                  onChange={(event) => setOrderDrafts((prev) => ({
                                    ...prev,
                                    [request._id]: { ...(prev[request._id] ?? {}), amount: event.target.value },
                                  }))}
                                />
                                <input
                                  type="text"
                                  maxLength={120}
                                  placeholder="Order reference (optional)"
                                  value={orderDrafts[request._id]?.orderReference ?? ''}
                                  onChange={(event) => setOrderDrafts((prev) => ({
                                    ...prev,
                                    [request._id]: {
                                      ...(prev[request._id] ?? {}),
                                      orderReference: event.target.value,
                                    },
                                  }))}
                                />
                                <button
                                  className="secondary-button"
                                  type="button"
                                  disabled={rowBusy
                                    || !(orderDrafts[request._id]?.vendor ?? '').trim()
                                    || (orderDrafts[request._id]?.amount ?? '') === ''}
                                  onClick={() => runAction(request, 'orders', {
                                    vendor: orderDrafts[request._id]?.vendor ?? '',
                                    amount: Number(orderDrafts[request._id]?.amount),
                                    orderReference: orderDrafts[request._id]?.orderReference ?? '',
                                  })}
                                >
                                  Record order
                                </button>
                              </div>
                            )}
                          {['procurement', 'it_admin', 'super_admin'].includes(role)
                            && request.status === 'ordered' && (
                              <button
                                className="secondary-button"
                                type="button"
                                disabled={rowBusy}
                                onClick={() => runAction(request, 'receipts', { notes: 'Received in inventory' })}
                              >
                                Mark received
                              </button>
                            )}
                          {['it_admin', 'super_admin'].includes(role)
                            && !isOwner
                            && request.status === 'approved'
                            && (!request.requiresPurchase || Boolean(request.receivedAt)) && (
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
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
              {requestPagination.totalPages > 1 && (
                <div className="resource-pagination" aria-label="Resource request pages">
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={page <= 1 || loading}
                    onClick={() => setPage((value) => value - 1)}
                  >
                    Previous
                  </button>
                  <span>Page {page} of {requestPagination.totalPages}</span>
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={page >= requestPagination.totalPages || loading}
                    onClick={() => setPage((value) => value + 1)}
                  >
                    Next
                  </button>
                </div>
              )}
            </section>
            {selectedRequest && (
              <ResourceRequestDetailsDrawer
                request={selectedRequest}
                workspaceId={workspaceId}
                onClose={() => setSelectedRequest(null)}
                canEdit={selectedRequest.requesterId === user?.id}
                onEdit={() => {
                  startEditing(selectedRequest);
                  setSelectedRequest(null);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
