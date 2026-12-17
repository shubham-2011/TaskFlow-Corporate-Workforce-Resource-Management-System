import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';

const stages = [
  { key: 'request', label: 'Employee request', type: 'approval' },
  { key: 'manager_review', label: 'Manager review', type: 'approval' },
  { key: 'it_review', label: 'IT review', type: 'approval' },
  { key: 'finance_review', label: 'Finance / procurement', type: 'approval' },
  { key: 'ordering', label: 'Ordering', type: 'fulfillment' },
  { key: 'receiving', label: 'Receiving', type: 'fulfillment' },
  { key: 'fulfillment', label: 'IT allocation / fulfilment', type: 'fulfillment' },
];

const reviewStages = ['manager_review', 'it_review', 'finance_review'];

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Unable to load request details.';
}

function containsCredentialPattern(value) {
  return /(?:password|api[-_ ]?key|secret|access[-_ ]?token|credential)\s*[:=]\s*\S+/i.test(value ?? '');
}

function safeText(value) {
  if (!value) return 'Not provided';
  return containsCredentialPattern(value)
    ? 'Hidden because this text may contain a credential.'
    : value;
}

function formatDate(value) {
  if (!value) return 'Not set';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleDateString();
}

function formatStatus(status) {
  return status?.replace(/_/g, ' ') ?? 'Unknown';
}

function getStageState(stage, request, events) {
  if (stage.key === 'request') {
    return request.status === 'draft' ? 'current' : 'complete';
  }
  if (stage.key === 'manager_review' && !request.managerId
    && !events.some((event) => event.stage === 'manager_review')) {
    return 'skipped';
  }
  if (stage.key === 'finance_review' && !request.requiresPurchase) return 'skipped';
  if (stage.key === 'ordering') {
    if (!request.requiresPurchase) return 'skipped';
    if (request.orderedAt || request.purchaseOrderId) return 'complete';
    return request.status === 'approved' ? 'current' : 'pending';
  }
  if (stage.key === 'receiving') {
    if (!request.requiresPurchase) return 'skipped';
    if (request.receivedAt) return 'complete';
    return request.status === 'ordered' ? 'current' : 'pending';
  }
  if (stage.key === 'fulfillment') {
    if (request.status === 'fulfilled') return 'complete';
    if (request.status === 'rejected' || request.status === 'cancelled') return 'skipped';
    if (request.status === 'approved' && (!request.requiresPurchase || request.receivedAt)) return 'current';
    return 'pending';
  }

  const currentStage = request.status === 'needs_information'
    ? request.resumeStage
    : request.status;
  if (currentStage === stage.key) return 'current';
  const stageEvents = events.filter((event) => event.stage === stage.key);
  if (stageEvents.some((event) => event.action === 'rejected') && request.status === 'rejected') {
    return 'rejected';
  }
  if (stageEvents.some((event) => event.action === 'approved')) return 'complete';
  const currentIndex = reviewStages.indexOf(currentStage);
  const stageIndex = reviewStages.indexOf(stage.key);
  if (
    currentIndex > stageIndex
    || ['approved', 'ordered', 'fulfilled'].includes(request.status)
  ) return 'complete';
  if (request.status === 'rejected' && stageEvents.length) return 'rejected';
  return 'pending';
}

export default function ResourceRequestDetailsDrawer({
  request,
  workspaceId,
  onClose,
  onEdit,
  canEdit = false,
}) {
  const closeButtonRef = useRef(null);
  const drawerRef = useRef(null);
  const [detail, setDetail] = useState(request);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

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
      api.get(`/workspaces/${workspaceId}/resource-requests/${request._id}`),
      api.get(`/workspaces/${workspaceId}/resource-requests/${request._id}/events`),
    ])
      .then(([detailResponse, eventsResponse]) => {
        if (!active) return;
        setDetail({ ...request, ...detailResponse.data.data });
        setEvents(eventsResponse.data.data);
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
  }, [workspaceId, request, retry]);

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

  const latestInformationRequest = [...events]
    .reverse()
    .find((event) => event.action === 'information_requested');
  const latestInformationResponse = latestInformationRequest
    ? [...events].reverse().find((event) => (
      event.action === 'information_submitted'
      && new Date(event.createdAt) >= new Date(latestInformationRequest.createdAt)
    ))
    : null;

  return (
    <div
      className="task-drawer-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        className="task-detail-drawer resource-request-drawer"
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="resource-request-detail-title"
        onKeyDown={handleKeyDown}
      >
        <header className="task-drawer-header">
          <div>
            <p className="eyebrow">RESOURCE REQUEST</p>
            <h2 id="resource-request-detail-title">{safeText(detail.description)}</h2>
          </div>
          <button
            ref={closeButtonRef}
            className="task-drawer-close"
            type="button"
            aria-label="Close resource request details"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="task-drawer-content">
          <section className="resource-detail-card">
            <div className="resource-card-heading">
              <div>
                <strong>{detail.requesterName ?? 'Workspace member'}</strong>
                <span>{detail.category?.replace(/_/g, ' ')} · Quantity {detail.quantity}</span>
              </div>
              <span className={`leave-status resource-status-${detail.status}`}>
                {formatStatus(detail.status)}
              </span>
            </div>
            <div className="resource-source-person">
              <span className="resource-source-avatar" aria-hidden="true">
                {detail.requesterName?.charAt(0)?.toUpperCase() ?? 'U'}
              </span>
              <div>
                <small>Requested by</small>
                <strong>{detail.requesterName ?? 'Workspace member'}</strong>
                <span>Manager: {detail.managerName ?? 'Not assigned'}</span>
              </div>
            </div>
            {!loading && latestInformationRequest && (
              <div className={`resource-information-thread ${latestInformationResponse ? 'is-answered' : ''}`}>
                <div className="resource-information-request">
                  <small>Information requested by {latestInformationRequest.actorName}</small>
                  <p>{safeText(latestInformationRequest.comment)}</p>
                  <time>{new Date(latestInformationRequest.createdAt).toLocaleString()}</time>
                </div>
                {latestInformationResponse ? (
                  <div className="resource-information-response">
                    <small>Response from {detail.requesterName}</small>
                    <p>{safeText(latestInformationResponse.comment) || 'Additional details submitted for review.'}</p>
                    <time>{new Date(latestInformationResponse.createdAt).toLocaleString()}</time>
                  </div>
                ) : (
                  <div className="resource-information-awaiting">
                    <span>Waiting for the requester to update and resubmit</span>
                    {canEdit && onEdit && (
                      <button className="secondary-button" type="button" onClick={onEdit}>
                        Edit &amp; resubmit
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            <dl className="resource-detail-metadata">
              <div><dt>Needed by</dt><dd>{formatDate(detail.neededBy)}</dd></div>
              <div><dt>Estimated cost</dt><dd>{detail.estimatedCost == null ? 'Not provided' : detail.estimatedCost}</dd></div>
              <div><dt>Manager</dt><dd>{detail.managerName ?? 'Not assigned'}</dd></div>
              <div><dt>Purchase required</dt><dd>{detail.requiresPurchase ? 'Yes' : 'No'}</dd></div>
              <div><dt>Project</dt><dd>{detail.projectName ?? 'Not linked'}</dd></div>
              <div><dt>Task</dt><dd>{detail.taskTitle ?? 'Not linked'}</dd></div>
              <div><dt>Created</dt><dd>{formatDate(detail.createdAt)}</dd></div>
              <div><dt>Updated</dt><dd>{formatDate(detail.updatedAt)}</dd></div>
              {detail.orderReference && <div><dt>Order reference</dt><dd>{safeText(detail.orderReference)}</dd></div>}
            </dl>
            <div className="resource-detail-justification">
              <strong>Request details</strong>
              <p>{safeText(detail.description)}</p>
              <strong>Business justification</strong>
              <p>{safeText(detail.businessJustification)}</p>
            </div>
          </section>

          <section className="resource-detail-card" aria-labelledby="resource-workflow-heading">
            <h3 id="resource-workflow-heading">Approval and fulfilment workflow</h3>
            {loading ? (
              <p className="muted-copy">Loading workflow history…</p>
            ) : error ? (
              <div className="resource-detail-error" role="alert">
                <p>{error}</p>
                <button className="secondary-button" type="button" onClick={() => setRetry((value) => value + 1)}>
                  Retry
                </button>
              </div>
            ) : (
              <>
                <div className="resource-workflow-group">
                  <h4>Approval</h4>
                  <ol className="resource-workflow-track">
                    {stages.filter((stage) => stage.type === 'approval').map((stage) => {
                      const state = getStageState(stage, detail, events);
                      return (
                        <li className={`resource-workflow-step is-${state}`} key={stage.key}>
                          <span className="resource-workflow-marker" aria-hidden="true" />
                          <div>
                            <strong>{stage.label}</strong>
                            <small>{state === 'skipped' ? 'Not required' : formatStatus(state)}</small>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
                <div className="resource-workflow-group is-fulfillment">
                  <h4>Fulfilment</h4>
                  <ol className="resource-workflow-track">
                    {stages.filter((stage) => stage.type === 'fulfillment').map((stage) => {
                      const state = getStageState(stage, detail, events);
                      return (
                        <li className={`resource-workflow-step is-${state}`} key={stage.key}>
                          <span className="resource-workflow-marker" aria-hidden="true" />
                          <div>
                            <strong>{stage.label}</strong>
                            <small>{state === 'skipped' ? 'Not required' : formatStatus(state)}</small>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
                <div className="resource-event-history">
                  <h4>Status history</h4>
                  {events.length ? (
                    <ol>
                      {events.map((event) => (
                        <li key={event.id}>
                          <div>
                            <strong>{formatStatus(event.action)}</strong>
                            <span>
                              {event.actorName} · {event.actorRole?.replace(/_/g, ' ')}
                              {event.stage ? ` · ${formatStatus(event.stage)}` : ''}
                              {event.delegatedFromName ? ` · delegated from ${event.delegatedFromName}` : ''}
                              {event.isOverride ? ' · Super Admin override' : ''}
                            </span>
                            {event.comment && (
                              <small>
                                {containsCredentialPattern(event.comment)
                                  ? 'Comment hidden because it may contain a credential.'
                                  : event.comment}
                              </small>
                            )}
                          </div>
                          <time>{new Date(event.createdAt).toLocaleString()}</time>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="muted-copy">No request events are available.</p>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
