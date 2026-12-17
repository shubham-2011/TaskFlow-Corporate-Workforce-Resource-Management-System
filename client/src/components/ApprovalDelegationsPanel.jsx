import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { api } from '../services/api';

const scopes = {
  leave: 'Leave approvals',
  resource_manager: 'Resource manager review',
};

function errorMessage(error) {
  return error.response?.data?.error?.message ?? 'Unable to update approval delegation.';
}

function localDateTime(value) {
  const adjusted = new Date(value.getTime() - value.getTimezoneOffset() * 60_000);
  return adjusted.toISOString().slice(0, 16);
}

function createDefaultForm(scope = 'leave') {
  const start = new Date(Date.now() + 2 * 60_000);
  const end = new Date(start.getTime() + 7 * 24 * 60 * 60_000);
  return {
    scope,
    delegateId: '',
    startsAt: localDateTime(start),
    endsAt: localDateTime(end),
  };
}

export default function ApprovalDelegationsPanel({ workspaceId, role }) {
  const { user } = useAuth();
  const allowedScopes = useMemo(() => {
    if (role === 'manager') return ['leave', 'resource_manager'];
    return [];
  }, [role]);
  const [members, setMembers] = useState([]);
  const [delegations, setDelegations] = useState([]);
  const [form, setForm] = useState(() => createDefaultForm(allowedScopes[0]));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!workspaceId || !allowedScopes.length) return undefined;
    let active = true;
    Promise.all([
      api.get(`/workspaces/${workspaceId}/approval-delegations`),
      api.get(`/workspaces/${workspaceId}/members`),
    ])
      .then(([delegationsResponse, membersResponse]) => {
        if (!active) return;
        setDelegations(delegationsResponse.data.data);
        setMembers(membersResponse.data.data);
        setError('');
      })
      .catch((loadError) => {
        if (active) setError(errorMessage(loadError));
      });
    return () => {
      active = false;
    };
  }, [workspaceId, allowedScopes]);

  const eligibleMembers = members.filter((member) => (
    member.user.active
    && member.user.id !== user?.id
    && member.role === 'manager'
  ));

  useEffect(() => {
    setForm(createDefaultForm(allowedScopes[0]));
  }, [allowedScopes, workspaceId]);

  async function refresh() {
    const { data } = await api.get(`/workspaces/${workspaceId}/approval-delegations`);
    setDelegations(data.data);
  }

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api.post(`/workspaces/${workspaceId}/approval-delegations`, {
        ...form,
        startsAt: new Date(form.startsAt).toISOString(),
        endsAt: new Date(form.endsAt).toISOString(),
      });
      setForm(createDefaultForm());
      await refresh();
      setNotice('Approval delegation created.');
    } catch (createError) {
      setError(errorMessage(createError));
    } finally {
      setSaving(false);
    }
  }

  async function revoke(delegationId) {
    setError('');
    setNotice('');
    try {
      await api.post(
        `/workspaces/${workspaceId}/approval-delegations/${delegationId}/revocations`,
        {},
      );
      await refresh();
      setNotice('Approval delegation revoked.');
    } catch (revokeError) {
      setError(errorMessage(revokeError));
    }
  }

  if (!allowedScopes.length || !workspaceId) return null;
  return (
    <section className="account-card" aria-labelledby="delegation-heading">
      <h2 id="delegation-heading">Approval delegation</h2>
      <p className="account-help">
        Delegations are limited to an eligible workspace approver and expire within 90 days.
        Delegates act only in the selected review scope.
      </p>
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="account-success" role="status">{notice}</p>}
      <form className="inline-form" onSubmit={submit}>
        <select
          aria-label="Delegation scope"
          value={form.scope}
          onChange={(event) => setForm({ ...form, scope: event.target.value, delegateId: '' })}
        >
          {allowedScopes.map((scope) => <option value={scope} key={scope}>{scopes[scope]}</option>)}
        </select>
        <select
          aria-label="Approval delegate"
          required
          value={form.delegateId}
          onChange={(event) => setForm({ ...form, delegateId: event.target.value })}
        >
          <option value="">Select eligible approver</option>
          {eligibleMembers.map((member) => (
            <option key={member.user.id} value={member.user.id}>
              {member.user.name} ({member.role})
            </option>
          ))}
        </select>
        <label>
          Starts
          <input
            type="datetime-local"
            required
            value={form.startsAt}
            onChange={(event) => setForm({ ...form, startsAt: event.target.value })}
          />
        </label>
        <label>
          Ends
          <input
            type="datetime-local"
            required
            value={form.endsAt}
            onChange={(event) => setForm({ ...form, endsAt: event.target.value })}
          />
        </label>
        <button className="secondary-button" type="submit" disabled={saving || !eligibleMembers.length}>
          {saving ? 'Saving…' : 'Create delegation'}
        </button>
      </form>
      {!delegations.length ? (
        <p className="muted-copy">No approval delegations recorded.</p>
      ) : (
        <div className="handover-list">
          {delegations.map((delegation) => {
            const now = Date.now();
            const status = delegation.revokedAt
              ? 'revoked'
              : new Date(delegation.endsAt).getTime() <= now
                ? 'expired'
                : new Date(delegation.startsAt).getTime() > now
                  ? 'scheduled'
                  : 'active';
            return (
              <article className="handover-card" key={delegation._id}>
                <strong>{scopes[delegation.scope]} · {status}</strong>
                <span className="muted-copy">
                  {delegation.delegatorName} delegated to {delegation.delegateName}
                  {' · '}{new Date(delegation.startsAt).toLocaleString()}
                  {' - '}{new Date(delegation.endsAt).toLocaleString()}
                </span>
                {delegation.canRevoke && status !== 'expired' && status !== 'revoked' && (
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => revoke(delegation._id)}
                  >
                    Revoke
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
