import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import LeaveRequestDetailsDrawer from './LeaveRequestDetailsDrawer';
import { api } from '../services/api';

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Unable to load leave approvals.';
}

function leaveEtag(request) {
  return `"leave-${request._id}-v${request.version}"`;
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Unavailable'
    : date.toLocaleDateString(undefined, { timeZone: 'UTC' });
}

export default function UnifiedLeaveApprovals({ workspaceId, user, role }) {
  const [requests, setRequests] = useState([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [reasons, setReasons] = useState({});
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [busyRequestId, setBusyRequestId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);

  const canAccessQueue = ['manager', 'owner', 'super_admin'].includes(role);

  useEffect(() => {
    if (!workspaceId || !canAccessQueue) {
      setRequests([]);
      setLoading(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError('');
    api.get(`/workspaces/${workspaceId}/leave-requests`, {
      params: { status: 'pending', page, limit: 100 },
    })
      .then(({ data }) => {
        if (!active) return;
        setRequests(data.data);
        setTotalPages(data.pagination?.totalPages ?? 1);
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
  }, [workspaceId, role, page, refresh, canAccessQueue]);

  async function decide(request, decision) {
    const reason = reasons[request._id] ?? '';
    if (decision === 'reject' && !reason.trim()) {
      setError('A reason is required to reject a leave request.');
      return;
    }
    setError('');
    setNotice('');
    setBusyRequestId(request._id);
    try {
      await api.post(
        `/workspaces/${workspaceId}/leave-requests/${request._id}/${decision}`,
        { reason },
        { headers: { 'If-Match': leaveEtag(request) } },
      );
      setNotice(`Leave request ${decision === 'approve' ? 'approved' : 'rejected'}.`);
      setReasons((current) => ({ ...current, [request._id]: '' }));
      setRefresh((value) => value + 1);
      if (selectedRequest?._id === request._id) setSelectedRequest(null);
    } catch (actionError) {
      setError(requestMessage(actionError));
      if (actionError.response?.status === 409) setRefresh((value) => value + 1);
    } finally {
      setBusyRequestId('');
    }
  }

  if (!canAccessQueue) return null;

  const reviewableRequests = requests.filter((request) => (
    request.employeeId !== user?.id
    && (
      role === 'super_admin'
      || request.approverId === user?.id
      || role === 'manager'
    )
  ));

  return (
    <section className="account-card unified-approval-section" aria-labelledby="leave-approval-queue-title">
      <div className="resource-list-heading">
        <div>
          <h2 id="leave-approval-queue-title">Pending leave approvals</h2>
          <p className="account-help">
            Requests are limited to your authorized approval queue. Review leave impact in Leave Management before deciding.
          </p>
        </div>
        <Link className="text-button" to="/leave">Open Leave Management</Link>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="account-success" role="status">{notice}</p>}
      {loading ? (
        <p className="empty-state">Loading authorized leave approvals…</p>
      ) : reviewableRequests.length === 0 ? (
        <p className="empty-state">No leave requests are waiting for your review.</p>
      ) : (
        <div className="unified-approval-list">
          {reviewableRequests.map((request) => {
            const busy = busyRequestId === request._id;
            const delegated = role === 'manager' && request.approverId !== user?.id;
            return (
              <article className="unified-approval-card" key={request._id}>
                <div className="unified-approval-heading">
                  <div>
                    <strong>{request.employeeName ?? 'Workspace member'}</strong>
                    <span>
                      {request.leaveType?.replace(/_/g, ' ')} · {formatDate(request.startDate)} – {formatDate(request.endDate)}
                    </span>
                  </div>
                  <span className="leave-status leave-status-pending">Pending</span>
                </div>
                <div className="unified-approval-meta">
                  <span>Approver: {request.approverName ?? 'Assigned reviewer'}</span>
                  {delegated && <span className="delegated-review-label">Delegated review</span>}
                </div>
                <div className="unified-approval-actions">
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => setSelectedRequest(request)}
                  >
                    Details &amp; history
                  </button>
                  <textarea
                    aria-label={`Decision reason for ${request.employeeName ?? 'employee'}'s leave request`}
                    maxLength={1000}
                    rows={2}
                    placeholder="Decision note (required to reject)"
                    value={reasons[request._id] ?? ''}
                    onChange={(event) => setReasons((current) => ({
                      ...current,
                      [request._id]: event.target.value,
                    }))}
                  />
                  <div className="resource-actions">
                    <button
                      className="approve-button"
                      type="button"
                      disabled={busy}
                      onClick={() => decide(request, 'approve')}
                    >
                      Approve
                    </button>
                    <button
                      className="reject-button"
                      type="button"
                      disabled={busy || !(reasons[request._id] ?? '').trim()}
                      onClick={() => decide(request, 'reject')}
                    >
                      Reject
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {totalPages > 1 && (
        <div className="resource-pagination" aria-label="Leave approvals pages">
          <button
            className="secondary-button"
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => setPage((value) => value - 1)}
          >
            Previous
          </button>
          <span>Page {page} of {totalPages}</span>
          <button
            className="secondary-button"
            type="button"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((value) => value + 1)}
          >
            Next
          </button>
        </div>
      )}
      {selectedRequest && (
        <LeaveRequestDetailsDrawer
          request={selectedRequest}
          workspaceId={workspaceId}
          user={user}
          onClose={() => setSelectedRequest(null)}
        />
      )}
    </section>
  );
}
