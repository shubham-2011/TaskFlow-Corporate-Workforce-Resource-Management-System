import { useEffect, useState } from 'react';
import { api } from '../services/api';

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Unable to load inventory.';
}

export default function InventoryProcurementPanel({ workspaceId, role }) {
  const canManageInventory = ['it_admin', 'super_admin'].includes(role);
  const canSeePOs = ['finance', 'procurement', 'it_admin', 'super_admin', 'owner'].includes(role);

  const [assets, setAssets] = useState([]);
  const [licences, setLicences] = useState([]);
  const [orders, setOrders] = useState([]);
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [assetForm, setAssetForm] = useState({ assetTag: '', name: '', serialNumber: '', category: 'hardware' });
  const [licenceForm, setLicenceForm] = useState({ name: '', vendor: '', totalSeats: '5' });
  const [assignTargets, setAssignTargets] = useState({});
  const [returnOptions, setReturnOptions] = useState({});
  const [maintenanceNotes, setMaintenanceNotes] = useState({});

  async function loadInventory() {
    if (!workspaceId) return;
    setLoading(true);
    setError('');
    try {
      const [assetsRes, licencesRes, membersRes, ordersRes] = await Promise.all([
        api.get(`/workspaces/${workspaceId}/resources`),
        api.get(`/workspaces/${workspaceId}/licences`),
        api.get(`/workspaces/${workspaceId}/members`),
        canSeePOs ? api.get(`/workspaces/${workspaceId}/purchase-orders`) : Promise.resolve(null),
      ]);
      setAssets(assetsRes.data.data);
      setLicences(licencesRes.data.data);
      setMembers(membersRes.data.data);
      setOrders(ordersRes?.data.data ?? []);
    } catch (loadError) {
      setError(requestMessage(loadError));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadInventory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, role]);

  async function handleCreateAsset(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    try {
      await api.post(`/workspaces/${workspaceId}/resources`, {
        ...assetForm,
        serialNumber: assetForm.serialNumber || null,
      });
      setAssetForm({ assetTag: '', name: '', serialNumber: '', category: 'hardware' });
      setNotice('Asset added to inventory.');
      await loadInventory();
    } catch (createError) {
      setError(requestMessage(createError));
    }
  }

  async function handleAssignAsset(asset) {
    const assigneeId = assignTargets[`asset:${asset._id}`];
    if (!assigneeId) return;
    setError('');
    setNotice('');
    try {
      await api.post(
        `/workspaces/${workspaceId}/resources/${asset._id}/assignments`,
        { assigneeId },
        { headers: { 'If-Match': `"asset-${asset._id}-v${asset.version}"` } },
      );
      setNotice(`Assigned ${asset.assetTag}.`);
      await loadInventory();
    } catch (assignError) {
      setError(requestMessage(assignError));
      if (assignError.response?.status === 409) await loadInventory();
    }
  }

  async function handleReturnAsset(asset) {
    if (!asset.activeAssignmentId) return;
    setError('');
    setNotice('');
    try {
      await api.post(
        `/workspaces/${workspaceId}/assignments/${asset.activeAssignmentId}/returns`,
        returnOptions[asset._id] ?? {},
      );
      setNotice(`Returned ${asset.assetTag}.`);
      await loadInventory();
    } catch (returnError) {
      setError(requestMessage(returnError));
    }
  }

  async function handleAssetStatus(asset, status) {
    setError('');
    setNotice('');
    try {
      await api.patch(
        `/workspaces/${workspaceId}/resources/${asset._id}`,
        { status, maintenanceNote: maintenanceNotes[asset._id] ?? '' },
        { headers: { 'If-Match': `"asset-${asset._id}-v${asset.version}"` } },
      );
      setNotice(status === 'maintenance' ? 'Asset sent for maintenance.' : 'Asset maintenance completed.');
      await loadInventory();
    } catch (statusError) {
      setError(requestMessage(statusError));
      if (statusError.response?.status === 409) await loadInventory();
    }
  }

  async function handleCreateLicence(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    try {
      await api.post(`/workspaces/${workspaceId}/licences`, {
        ...licenceForm,
        totalSeats: Number(licenceForm.totalSeats),
      });
      setLicenceForm({ name: '', vendor: '', totalSeats: '5' });
      setNotice('Software licence created.');
      await loadInventory();
    } catch (createError) {
      setError(requestMessage(createError));
    }
  }

  async function handleAssignSeat(licence) {
    const assigneeId = assignTargets[`licence:${licence._id}`];
    if (!assigneeId) return;
    setError('');
    setNotice('');
    try {
      await api.post(
        `/workspaces/${workspaceId}/licences/${licence._id}/assignments`,
        { assigneeId },
        { headers: { 'If-Match': `"licence-${licence._id}-v${licence.version}"` } },
      );
      setNotice(`Assigned seat for ${licence.name}.`);
      await loadInventory();
    } catch (assignError) {
      setError(requestMessage(assignError));
      if (assignError.response?.status === 409) await loadInventory();
    }
  }

  async function handleRevokeSeat(assignmentId) {
    setError('');
    setNotice('');
    try {
      await api.post(`/workspaces/${workspaceId}/licence-assignments/${assignmentId}/revocations`, {});
      setNotice('Licence seat revoked.');
      await loadInventory();
    } catch (revokeError) {
      setError(requestMessage(revokeError));
    }
  }

  return (
    <section className="account-card resource-list" aria-labelledby="inventory-heading">
      <div className="resource-list-heading">
        <div>
          <h2 id="inventory-heading">Tracked inventory, software licences & purchase orders</h2>
          <p className="account-help">Atomic allocation prevents double-booking assets or overselling licence seats.</p>
        </div>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="account-success" role="status">{notice}</p>}

      {loading ? (
        <p className="empty-state">Loading inventory…</p>
      ) : (
        <div className="phase-grid">
          <article className="phase-card">
            <h3>Assets ({assets.length})</h3>
            {canManageInventory && (
              <form className="inline-form" onSubmit={handleCreateAsset}>
                <input
                  required
                  minLength={2}
                  maxLength={60}
                  placeholder="Asset tag (e.g. LAP-001)"
                  value={assetForm.assetTag}
                  onChange={(event) => setAssetForm({ ...assetForm, assetTag: event.target.value })}
                />
                <input
                  required
                  minLength={2}
                  maxLength={160}
                  placeholder="Asset name"
                  value={assetForm.name}
                  onChange={(event) => setAssetForm({ ...assetForm, name: event.target.value })}
                />
                <input
                  maxLength={100}
                  placeholder="Serial number (optional)"
                  value={assetForm.serialNumber}
                  onChange={(event) => setAssetForm({ ...assetForm, serialNumber: event.target.value })}
                />
                <button className="secondary-button" type="submit">Add asset</button>
              </form>
            )}
            {assets.length === 0 ? (
              <p className="muted-copy">No tracked assets.</p>
            ) : (
              <div className="handover-list">
                {assets.map((asset) => (
                  <div className="handover-card" key={asset._id}>
                    <strong>{asset.assetTag} · {asset.name}</strong>
                    <span className="muted-copy">
                      Status: {asset.status}
                      {asset.assignedToName ? ` · Assigned to ${asset.assignedToName}` : ''}
                    </span>
                    {canManageInventory && asset.status === 'available' && (
                      <div className="handover-actions">
                        <select
                          value={assignTargets[`asset:${asset._id}`] ?? ''}
                          onChange={(event) => setAssignTargets((prev) => ({
                            ...prev,
                            [`asset:${asset._id}`]: event.target.value,
                          }))}
                        >
                          <option value="">Select member</option>
                          {members.filter((item) => item.user.active).map((item) => (
                            <option key={item.user.id} value={item.user.id}>{item.user.name}</option>
                          ))}
                        </select>
                        <button
                          className="text-button"
                          type="button"
                          disabled={!assignTargets[`asset:${asset._id}`]}
                          onClick={() => handleAssignAsset(asset)}
                        >
                          Assign
                        </button>
                      </div>
                    )}
                    {canManageInventory && asset.status === 'assigned' && asset.activeAssignmentId && (
                      <div className="handover-actions">
                        <select
                          aria-label={`Return status for ${asset.assetTag}`}
                          value={returnOptions[asset._id]?.nextStatus ?? 'available'}
                          onChange={(event) => setReturnOptions((current) => ({
                            ...current,
                            [asset._id]: {
                              ...(current[asset._id] ?? {}),
                              nextStatus: event.target.value,
                            },
                          }))}
                        >
                          <option value="available">Available</option>
                          <option value="maintenance">Needs maintenance</option>
                          <option value="retired">Retired</option>
                        </select>
                        <input
                          maxLength={500}
                          placeholder="Return condition (optional)"
                          value={returnOptions[asset._id]?.returnCondition ?? ''}
                          onChange={(event) => setReturnOptions((current) => ({
                            ...current,
                            [asset._id]: {
                              ...(current[asset._id] ?? {}),
                              returnCondition: event.target.value,
                            },
                          }))}
                        />
                        <button className="text-button" type="button" onClick={() => handleReturnAsset(asset)}>
                          Mark returned
                        </button>
                      </div>
                    )}
                    {canManageInventory && ['available', 'maintenance'].includes(asset.status) && (
                      <div className="handover-actions">
                        <input
                          maxLength={500}
                          placeholder="Maintenance note (optional)"
                          value={maintenanceNotes[asset._id] ?? ''}
                          onChange={(event) => setMaintenanceNotes((current) => ({
                            ...current,
                            [asset._id]: event.target.value,
                          }))}
                        />
                        <button
                          className="text-button"
                          type="button"
                          onClick={() => handleAssetStatus(
                            asset,
                            asset.status === 'maintenance' ? 'available' : 'maintenance',
                          )}
                        >
                          {asset.status === 'maintenance' ? 'Complete maintenance' : 'Start maintenance'}
                        </button>
                      </div>
                    )}
                    {asset.maintenanceHistory?.length > 0 && (
                      <div className="muted-copy">
                        <strong>Maintenance history</strong>
                        <ul>
                          {asset.maintenanceHistory.slice(0, 5).map((event) => (
                            <li key={event.id}>
                              {event.fromStatus} to {event.toStatus} by {event.actorName}
                              {event.note ? ` · ${event.note}` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </article>

          <article className="phase-card">
            <h3>Software licences ({licences.length})</h3>
            {canManageInventory && (
              <form className="inline-form" onSubmit={handleCreateLicence}>
                <input
                  required
                  minLength={2}
                  maxLength={160}
                  placeholder="Software name"
                  value={licenceForm.name}
                  onChange={(event) => setLicenceForm({ ...licenceForm, name: event.target.value })}
                />
                <input
                  required
                  minLength={2}
                  maxLength={120}
                  placeholder="Vendor"
                  value={licenceForm.vendor}
                  onChange={(event) => setLicenceForm({ ...licenceForm, vendor: event.target.value })}
                />
                <input
                  required
                  type="number"
                  min={1}
                  max={100000}
                  placeholder="Seats"
                  value={licenceForm.totalSeats}
                  onChange={(event) => setLicenceForm({ ...licenceForm, totalSeats: event.target.value })}
                />
                <button className="secondary-button" type="submit">Add licence</button>
              </form>
            )}
            {licences.length === 0 ? (
              <p className="muted-copy">No tracked licences.</p>
            ) : (
              <div className="handover-list">
                {licences.map((licence) => (
                  <div className="handover-card" key={licence._id}>
                    <strong>{licence.name} ({licence.vendor})</strong>
                    <span className="muted-copy">{licence.availableSeats} / {licence.totalSeats} seats available</span>
                    {canManageInventory && licence.availableSeats > 0 && (
                      <div className="handover-actions">
                        <select
                          value={assignTargets[`licence:${licence._id}`] ?? ''}
                          onChange={(event) => setAssignTargets((prev) => ({
                            ...prev,
                            [`licence:${licence._id}`]: event.target.value,
                          }))}
                        >
                          <option value="">Select member</option>
                          {members.filter((item) => item.user.active).map((item) => (
                            <option key={item.user.id} value={item.user.id}>{item.user.name}</option>
                          ))}
                        </select>
                        <button
                          className="text-button"
                          type="button"
                          disabled={!assignTargets[`licence:${licence._id}`]}
                          onClick={() => handleAssignSeat(licence)}
                        >
                          Allocate seat
                        </button>
                      </div>
                    )}
                    {licence.activeAssignments?.map((seat) => (
                      <div className="handover-card-head" key={seat._id}>
                        <span>{seat.assigneeName}</span>
                        {canManageInventory && (
                          <button
                            className="text-button"
                            type="button"
                            onClick={() => handleRevokeSeat(seat._id)}
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </article>

          {canSeePOs && (
            <article className="phase-card">
              <h3>Purchase orders ({orders.length})</h3>
              {orders.length === 0 ? (
                <p className="muted-copy">No purchase orders recorded.</p>
              ) : (
                <div className="handover-list">
                  {orders.map((po) => (
                    <div className="handover-card" key={po._id}>
                      <strong>{po.vendor} · ${po.amount}</strong>
                      <span className="muted-copy">Status: {po.status} {po.orderReference ? `· Ref ${po.orderReference}` : ''}</span>
                    </div>
                  ))}
                </div>
              )}
            </article>
          )}
        </div>
      )}
    </section>
  );
}
