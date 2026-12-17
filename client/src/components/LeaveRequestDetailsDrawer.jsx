import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Unable to load leave request history.';
}

function formatDate(value) {
  if (!value) return 'Unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Unavailable'
    : date.toLocaleDateString(undefined, { timeZone: 'UTC' });
}

function formatAction(action) {
  return action.replace(/_/g, ' ');
}

export default function LeaveRequestDetailsDrawer({
  request,
  workspaceId,
  user,
  onClose,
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
      api.get(`/workspaces/${workspaceId}/leave-requests/${request._id}`),
      api.get(`/workspaces/${workspaceId}/leave-requests/${request._id}/events`),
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

  return (
    <div
      className="task-drawer-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        className="task-detail-drawer leave-details-drawer"
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="leave-details-title"
        onKeyDown={handleKeyDown}
      >
        <header className="task-drawer-header">
          <div>
            <p className="eyebrow">LEAVE REQUEST</p>
            <h2 id="leave-details-title">
              {request.employeeId === user?.id ? 'Your request' : request.employeeName}
            </h2>
          </div>
          <button
            ref={closeButtonRef}
            className="task-drawer-close"
            type="button"
            aria-label="Close leave request details"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="task-drawer-content">
          <section className="leave-details-card">
            <div className="leave-card-heading">
              <div>
                <strong>{detail.leaveType?.replace(/_/g, ' ')}</strong>
                <span>
                  {formatDate(detail.startDate)} – {formatDate(detail.endDate)}
                  {detail.halfDayPeriod ? ` · ${detail.halfDayPeriod}` : ''}
                </span>
              </div>
              <span className={`leave-status leave-status-${detail.status}`}>{detail.status}</span>
            </div>
            <dl className="leave-details-metadata">
              <div>
                <dt>Approver</dt>
                <dd>{detail.approverName || (detail.approverId ? 'Assigned approver' : 'Not assigned')}</dd>
              </div>
              <div>
                <dt>Submitted</dt>
                <dd>{detail.submittedAt ? formatDate(detail.submittedAt) : 'Not submitted'}</dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd>{formatDate(detail.createdAt)}</dd>
              </div>
              <div>
                <dt>Last updated</dt>
                <dd>{formatDate(detail.updatedAt)}</dd>
              </div>
            </dl>
            {detail.reason && (
              <div className="leave-private-reason">
                <strong>Private reason</strong>
                <p>{detail.reason}</p>
              </div>
            )}
            {detail.decisionReason && (
              <p className="leave-decision-note">
                <strong>Decision note:</strong> {detail.decisionReason}
              </p>
            )}
          </section>

          <section className="leave-details-card" aria-labelledby="leave-event-history-heading">
            <h3 id="leave-event-history-heading">Decision and request history</h3>
            {loading ? (
              <p className="muted-copy">Loading request history…</p>
            ) : error ? (
              <div className="leave-history-error" role="alert">
                <p>{error}</p>
                <button className="secondary-button" type="button" onClick={() => setRetry((value) => value + 1)}>
                  Retry
                </button>
              </div>
            ) : events.length ? (
              <ol className="leave-event-list">
                {events.map((event) => (
                  <li key={event.id}>
                    <span className="leave-event-marker" aria-hidden="true" />
                    <div>
                      <strong>{formatAction(event.action)}</strong>
                      <span>
                        {event.actorId === user?.id
                          ? 'You'
                          : event.delegatedFromId
                            ? 'Authorized delegate'
                            : 'Authorized workspace reviewer'}
                        {' · '}{new Date(event.createdAt).toLocaleString()}
                      </span>
                      {event.delegatedFromId && <small>Action recorded under approval delegation.</small>}
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="muted-copy">No request events are available.</p>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
