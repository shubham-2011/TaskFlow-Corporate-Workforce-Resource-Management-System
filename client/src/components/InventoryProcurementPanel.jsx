import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';

function requestMessage(error) {
  return error.response?.data?.error?.message ?? 'Unable to load inventory.';
}

function formatDate(value) {
  if (!value) return 'Not set';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleDateString();
}

function formatDateTime(value) {
  if (!value) return 'Unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleString();
}

const assetCategories = [
  { value: 'hardware', label: 'Hardware' },
  { value: 'software', label: 'Software' },
  { value: 'access', label: 'Access' },
  { value: 'cloud', label: 'Cloud' },
  { value: 'other', label: 'Other' },
];

export default function InventoryProcurementPanel({ workspaceId, role }) {
  const canManageInventory = ['it_admin', 'super_admin'].includes(role);
  const canSeePOs = ['finance', 'procurement', 'it_admin', 'super_admin', 'owner'].includes(role);

  const [assets, setAssets] = useState([]);
  const [licences, setLicences] = useState([]);
  const [orders, setOrders] = useState([]);
  const [resourceRequests, setResourceRequests] = useState([]);
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [assetForm, setAssetForm] = useState({
    assetTag: '',
    name: '',
    serialNumber: '',
    category: 'hardware',
    notes: '',
  });
  const [licenceForm, setLicenceForm] = useState({
    name: '',
    vendor: '',
    totalSeats: '5',
    renewalDate: '',
    notes: '',
  });
  const [assignTargets, setAssignTargets] = useState({});
  const [assignmentRequestLinks, setAssignmentRequestLinks] = useState({});
  const [returnOptions, setReturnOptions] = useState({});
  const [maintenanceNotes, setMaintenanceNotes] = useState({});
  const [resourceActionBusyId, setResourceActionBusyId] = useState('');
  const [resourceOrderDrafts, setResourceOrderDrafts] = useState({});
  const [resourceReceiptNotes, setResourceReceiptNotes] = useState({});
  const [activeTab, setActiveTab] = useState('assets');
  const [assetSearch, setAssetSearch] = useState('');
  const [assetStatusFilter, setAssetStatusFilter] = useState('');
  const [licenceSearch, setLicenceSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('');
  const [orderSearch, setOrderSearch] = useState('');

  const visibleAssets = assets.filter((asset) => {
    const search = assetSearch.trim().toLowerCase();
    const matchesSearch = !search || [
      asset.assetTag,
      asset.name,
      asset.category,
      asset.assignedToName,
      asset.serialNumber,
    ].some((value) => String(value ?? '').toLowerCase().includes(search));
    return matchesSearch && (!assetStatusFilter || asset.status === assetStatusFilter);
  });
  const visibleLicences = licences.filter((licence) => (
    `${licence.name} ${licence.vendor}`.toLowerCase().includes(licenceSearch.trim().toLowerCase())
  ));
  const visibleOrders = orders.filter((order) => (
    (!orderStatusFilter || order.status === orderStatusFilter)
    && `${order.vendor} ${order.orderReference ?? ''}`.toLowerCase().includes(orderSearch.trim().toLowerCase())
  ));
  const fulfillableRequests = resourceRequests.filter((request) => (
    ['approved', 'ordered'].includes(request.status)
  ));
  const availableAssetCount = assets.filter((asset) => asset.status === 'available').length;
  const assignedAssetCount = assets.filter((asset) => asset.status === 'assigned').length;
  const maintenanceAssetCount = assets.filter((asset) => asset.status === 'maintenance').length;
  const availableSeatCount = licences.reduce((total, licence) => total + licence.availableSeats, 0);
  const totalSeatCount = licences.reduce((total, licence) => total + licence.totalSeats, 0);
  const canSeeAllInventory = canManageInventory || ['owner', 'procurement', 'finance'].includes(role);
  const currentTab = activeTab === 'orders' && !canSeePOs ? 'assets' : activeTab;

  async function loadInventory() {
    if (!workspaceId) return;
    setLoading(true);
    setError('');
    try {
      const [assetsRes, licencesRes, membersRes, ordersRes, requestsRes] = await Promise.all([
        api.get(`/workspaces/${workspaceId}/resources`),
        api.get(`/workspaces/${workspaceId}/licences`),
        api.get(`/workspaces/${workspaceId}/members`),
        canSeePOs ? api.get(`/workspaces/${workspaceId}/purchase-orders`) : Promise.resolve(null),
        api.get(`/workspaces/${workspaceId}/resource-requests`, { params: { limit: 100 } }),
      ]);
      setAssets(assetsRes.data.data);
      setLicences(licencesRes.data.data);
      setMembers(membersRes.data.data);
      setOrders(ordersRes?.data.data ?? []);
      setResourceRequests(requestsRes.data.data);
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
      setAssetForm({
        assetTag: '',
        name: '',
        serialNumber: '',
        category: 'hardware',
        notes: '',
      });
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
        {
          assigneeId,
          requestId: assignmentRequestLinks[`asset:${asset._id}`] || null,
          notes: 'Assigned from Inventory & procurement.',
        },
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
        renewalDate: licenceForm.renewalDate || null,
      });
      setLicenceForm({
        name: '',
        vendor: '',
        totalSeats: '5',
        renewalDate: '',
        notes: '',
      });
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
        {
          assigneeId,
          requestId: assignmentRequestLinks[`licence:${licence._id}`] || null,
          notes: 'Licence seat assigned from Inventory & procurement.',
        },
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

  async function runResourceAction(request, action, body = {}) {
    setError('');
    setNotice('');
    setResourceActionBusyId(request._id);
    try {
      await api.post(
        `/workspaces/${workspaceId}/resource-requests/${request._id}/${action}`,
        body,
        { headers: { 'If-Match': `"resource-${request._id}-v${request.version}"` } },
      );
      setNotice(action === 'receipts'
        ? 'Purchase marked received.'
        : action === 'fulfillments'
          ? 'Resource request marked fulfilled.'
          : 'Purchase order recorded.');
      await loadInventory();
    } catch (actionError) {
      setError(requestMessage(actionError));
      if (actionError.response?.status === 409) await loadInventory();
    } finally {
      setResourceActionBusyId('');
    }
  }

  const tabs = [
    { id: 'assets', label: `Assets (${assets.length})` },
    { id: 'licences', label: `Software licences (${licences.length})` },
    ...(canSeePOs ? [{ id: 'orders', label: `Purchase orders (${orders.length})` }] : []),
  ];

  return (
    <section className="inventory-panel" aria-labelledby="inventory-heading">
      <header className="inventory-panel-heading">
        <div>
          <h2 id="inventory-heading">Inventory overview</h2>
          <p>Allocation and seat changes use the existing transactional workflows. Records are limited to the data your workspace role can view.</p>
        </div>
      </header>

      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="account-success" role="status">{notice}</p>}

      {loading ? (
        <p className="empty-state" role="status">Loading inventory…</p>
      ) : (
        <>
          <div className="inventory-overview-grid">
            <article className="inventory-metric-card">
              <span>{canSeeAllInventory ? 'Assets in view' : 'Assigned assets'}</span>
              <strong>{assets.length}</strong>
              <small>Existing API returns up to 100</small>
            </article>
            {canSeeAllInventory ? (
              <>
                <article className="inventory-metric-card">
                  <span>Available assets</span>
                  <strong>{availableAssetCount}</strong>
                  <small>Within the returned inventory</small>
                </article>
                <article className="inventory-metric-card">
                  <span>Assigned / maintenance</span>
                  <strong>{assignedAssetCount} / {maintenanceAssetCount}</strong>
                  <small>Within the returned inventory</small>
                </article>
                <article className="inventory-metric-card">
                  <span>Available licence seats</span>
                  <strong>{availableSeatCount}</strong>
                  <small>Of {totalSeatCount} tracked seats in view</small>
                </article>
              </>
            ) : (
              <article className="inventory-metric-card">
                <span>Assigned licences</span>
                <strong>{licences.length}</strong>
                <small>Only your assigned licence records</small>
              </article>
            )}
            {canSeePOs && (
              <article className="inventory-metric-card">
                <span>Purchase orders in view</span>
                <strong>{orders.length}</strong>
                <small>Existing API returns up to 100</small>
              </article>
            )}
          </div>

          {canManageInventory && (
            <section className="inventory-request-queue" aria-labelledby="inventory-request-queue-heading">
              <div className="inventory-request-queue-heading">
                <div>
                  <h3 id="inventory-request-queue-heading">Resource request fulfilment queue</h3>
                  <p>Approved and ordered requests that are ready to receive inventory.</p>
                </div>
                <Link className="text-button" to="/resources">Open resource requests</Link>
              </div>
              {fulfillableRequests.length ? (
                <div className="inventory-request-queue-list">
                  {fulfillableRequests.slice(0, 6).map((request) => (
                    <article key={request._id}>
                      <div>
                        <strong>{request.description}</strong>
                        <span>{request.requesterName} · {request.category} · Qty {request.quantity}</span>
                      </div>
                      <div className="inventory-request-actions">
                        <span className={`inventory-status-badge inventory-status-${request.status}`}>
                          {request.status.replace(/_/g, ' ')}
                        </span>
                        {resourceActionBusyId !== request._id && request.status === 'approved' && request.requiresPurchase && (
                          <div className="inventory-order-action">
                            <input
                              type="text"
                              aria-label={`Vendor for ${request.description}`}
                              placeholder="Vendor"
                              value={resourceOrderDrafts[request._id]?.vendor ?? ''}
                              onChange={(event) => setResourceOrderDrafts((current) => ({
                                ...current,
                                [request._id]: {
                                  ...(current[request._id] ?? {}),
                                  vendor: event.target.value,
                                },
                              }))}
                            />
                            <input
                              type="number"
                              min="0"
                              aria-label={`Order amount for ${request.description}`}
                              placeholder="Amount"
                              value={resourceOrderDrafts[request._id]?.amount ?? ''}
                              onChange={(event) => setResourceOrderDrafts((current) => ({
                                ...current,
                                [request._id]: {
                                  ...(current[request._id] ?? {}),
                                  amount: event.target.value,
                                },
                              }))}
                            />
                            <button
                              className="secondary-button"
                              type="button"
                              disabled={
                                !(resourceOrderDrafts[request._id]?.vendor ?? '').trim()
                                || (resourceOrderDrafts[request._id]?.amount ?? '') === ''
                              }
                              onClick={() => runResourceAction(request, 'orders', {
                                vendor: resourceOrderDrafts[request._id].vendor,
                                amount: Number(resourceOrderDrafts[request._id].amount),
                                orderReference: '',
                              })}
                            >
                              Record order
                            </button>
                          </div>
                        )}
                        {resourceActionBusyId !== request._id && request.status === 'ordered' && (
                          <div className="inventory-request-action-row">
                            <input
                              type="text"
                              aria-label={`Receipt notes for ${request.description}`}
                              placeholder="Receipt notes"
                              value={resourceReceiptNotes[request._id] ?? ''}
                              onChange={(event) => setResourceReceiptNotes((current) => ({
                                ...current,
                                [request._id]: event.target.value,
                              }))}
                            />
                            <button
                              className="secondary-button"
                              type="button"
                              onClick={() => runResourceAction(request, 'receipts', {
                                notes: resourceReceiptNotes[request._id] ?? 'Received in inventory',
                              })}
                            >
                              Mark received
                            </button>
                          </div>
                        )}
                        {resourceActionBusyId !== request._id
                          && request.status === 'approved'
                          && (!request.requiresPurchase || request.receivedAt) && (
                          <button
                            className="secondary-button"
                            type="button"
                            onClick={() => runResourceAction(request, 'fulfillments', {
                              details: 'Fulfilled and recorded in inventory.',
                            })}
                          >
                            Mark fulfilled
                          </button>
                        )}
                        {resourceActionBusyId === request._id && <small>Updating…</small>}
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="empty-state">No approved resource requests are waiting for fulfilment.</p>
              )}
            </section>
          )}

          <nav className="inventory-tabs" aria-label="Inventory sections">
            {tabs.map((tab) => (
              <button
                className={`inventory-tab${currentTab === tab.id ? ' is-active' : ''}`}
                type="button"
                key={tab.id}
                aria-pressed={currentTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {currentTab === 'assets' && (
            <section className="inventory-section" aria-labelledby="inventory-assets-heading">
              <div className="inventory-section-heading">
                <div>
                  <h3 id="inventory-assets-heading">Asset inventory</h3>
                  <p>{canSeeAllInventory ? 'Workspace assets visible to your role.' : 'Assets assigned to you.'}</p>
                </div>
                <div className="inventory-filters">
                  <label>
                    <span className="visually-hidden">Search assets</span>
                    <input
                      type="search"
                      value={assetSearch}
                      onChange={(event) => setAssetSearch(event.target.value)}
                      placeholder="Search assets"
                    />
                  </label>
                  <label>
                    <span className="visually-hidden">Filter assets by status</span>
                    <select value={assetStatusFilter} onChange={(event) => setAssetStatusFilter(event.target.value)}>
                      <option value="">All statuses</option>
                      <option value="available">Available</option>
                      <option value="assigned">Assigned</option>
                      <option value="maintenance">Maintenance</option>
                      <option value="retired">Retired</option>
                    </select>
                  </label>
                </div>
              </div>

              {canManageInventory && (
                <form className="inline-form inventory-create-form" onSubmit={handleCreateAsset}>
                  <input
                    required
                    minLength={2}
                    maxLength={60}
                    aria-label="Asset tag"
                    placeholder="Asset tag (e.g. LAP-001)"
                    value={assetForm.assetTag}
                    onChange={(event) => setAssetForm({ ...assetForm, assetTag: event.target.value })}
                  />
                  <input
                    required
                    minLength={2}
                    maxLength={160}
                    aria-label="Asset name"
                    placeholder="Asset name"
                    value={assetForm.name}
                    onChange={(event) => setAssetForm({ ...assetForm, name: event.target.value })}
                  />
                  <select
                    aria-label="Asset category"
                    value={assetForm.category}
                    onChange={(event) => setAssetForm({ ...assetForm, category: event.target.value })}
                  >
                    {assetCategories.map((category) => (
                      <option key={category.value} value={category.value}>{category.label}</option>
                    ))}
                  </select>
                  <input
                    maxLength={100}
                    aria-label="Serial number, optional"
                    placeholder="Serial number (optional)"
                    value={assetForm.serialNumber}
                    onChange={(event) => setAssetForm({ ...assetForm, serialNumber: event.target.value })}
                  />
                  <input
                    maxLength={1000}
                    aria-label="Asset notes, optional"
                    placeholder="Notes (optional)"
                    value={assetForm.notes}
                    onChange={(event) => setAssetForm({ ...assetForm, notes: event.target.value })}
                  />
                  <button className="secondary-button" type="submit">Add asset</button>
                </form>
              )}

              {assets.length === 0 ? (
                <p className="empty-state">No assets are available in your authorized inventory view.</p>
              ) : visibleAssets.length === 0 ? (
                <p className="empty-state">No assets match these filters.</p>
              ) : (
                <div className="inventory-card-grid">
                  {visibleAssets.map((asset) => (
                    <article className="inventory-item-card" key={asset._id}>
                      <div className="inventory-item-heading">
                        <div>
                          <span className="inventory-item-kicker">{asset.assetTag} · {asset.category}</span>
                          <h4>{asset.name}</h4>
                        </div>
                        <span className={`inventory-status-badge inventory-status-${asset.status}`}>
                          {asset.status}
                        </span>
                      </div>
                      <dl className="inventory-item-details">
                        {asset.serialNumber && <div><dt>Serial number</dt><dd>{asset.serialNumber}</dd></div>}
                        {asset.assignedToName && <div><dt>Assigned to</dt><dd>{asset.assignedToName}</dd></div>}
                        <div><dt>Updated</dt><dd>{formatDate(asset.updatedAt)}</dd></div>
                      </dl>
                      {asset.notes && <p className="inventory-item-note">{asset.notes}</p>}

                      {canManageInventory && asset.status === 'available' && (
                        <div className="inventory-action-group">
                          <label>
                            <span>Link resource request</span>
                            <select
                              value={assignmentRequestLinks[`asset:${asset._id}`] ?? ''}
                              onChange={(event) => {
                                const requestId = event.target.value;
                                const linkedRequest = resourceRequests.find((request) => request._id === requestId);
                                setAssignmentRequestLinks((prev) => ({
                                  ...prev,
                                  [`asset:${asset._id}`]: requestId,
                                }));
                                if (linkedRequest?.requesterId) {
                                  setAssignTargets((prev) => ({
                                    ...prev,
                                    [`asset:${asset._id}`]: linkedRequest.requesterId,
                                  }));
                                }
                              }}
                            >
                              <option value="">No linked request</option>
                              {fulfillableRequests.map((request) => (
                                <option key={request._id} value={request._id}>
                                  {request.requesterName} · {request.description}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            <span>Assign to</span>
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
                          </label>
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
                        <div className="inventory-action-group">
                          <label>
                            <span>Return status</span>
                            <select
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
                          </label>
                          <input
                            maxLength={500}
                            aria-label={`Return condition for ${asset.assetTag}, optional`}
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
                        <div className="inventory-action-group">
                          <input
                            maxLength={500}
                            aria-label={`Maintenance note for ${asset.assetTag}, optional`}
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
                        <details className="inventory-history">
                          <summary>Maintenance history ({asset.maintenanceHistory.length})</summary>
                          <ul>
                            {asset.maintenanceHistory.slice(0, 5).map((event) => (
                              <li key={event.id}>
                                <strong>{event.fromStatus} to {event.toStatus}</strong>
                                <span>{event.actorName} · {formatDateTime(event.createdAt)}</span>
                                {event.note && <small>{event.note}</small>}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {currentTab === 'licences' && (
            <section className="inventory-section" aria-labelledby="inventory-licences-heading">
              <div className="inventory-section-heading">
                <div>
                  <h3 id="inventory-licences-heading">Software licences</h3>
                  <p>{canSeeAllInventory ? 'Seat counts and active allocations from the authorized licence records.' : 'Licence records for seats assigned to you.'}</p>
                </div>
                <label className="inventory-search">
                  <span className="visually-hidden">Search software licences</span>
                  <input
                    type="search"
                    value={licenceSearch}
                    onChange={(event) => setLicenceSearch(event.target.value)}
                    placeholder="Search licences"
                  />
                </label>
              </div>
              {canManageInventory && (
                <form className="inline-form inventory-create-form" onSubmit={handleCreateLicence}>
                  <input
                    required
                    minLength={2}
                    maxLength={160}
                    aria-label="Software name"
                    placeholder="Software name"
                    value={licenceForm.name}
                    onChange={(event) => setLicenceForm({ ...licenceForm, name: event.target.value })}
                  />
                  <input
                    required
                    minLength={2}
                    maxLength={120}
                    aria-label="Licence vendor"
                    placeholder="Vendor"
                    value={licenceForm.vendor}
                    onChange={(event) => setLicenceForm({ ...licenceForm, vendor: event.target.value })}
                  />
                  <input
                    required
                    type="number"
                    min={1}
                    max={100000}
                    aria-label="Total licence seats"
                    placeholder="Seats"
                    value={licenceForm.totalSeats}
                    onChange={(event) => setLicenceForm({ ...licenceForm, totalSeats: event.target.value })}
                  />
                  <label>
                    <span>Renewal date (optional)</span>
                    <input
                      type="date"
                      value={licenceForm.renewalDate}
                      onChange={(event) => setLicenceForm({ ...licenceForm, renewalDate: event.target.value })}
                    />
                  </label>
                  <input
                    maxLength={1000}
                    aria-label="Licence notes, optional"
                    placeholder="Notes (optional)"
                    value={licenceForm.notes}
                    onChange={(event) => setLicenceForm({ ...licenceForm, notes: event.target.value })}
                  />
                  <button className="secondary-button" type="submit">Add licence</button>
                </form>
              )}
              {licences.length === 0 ? (
                <p className="empty-state">No software licences are available in your authorized view.</p>
              ) : visibleLicences.length === 0 ? (
                <p className="empty-state">No licences match this search.</p>
              ) : (
                <div className="inventory-card-grid">
                  {visibleLicences.map((licence) => (
                    <article className="inventory-item-card" key={licence._id}>
                      <div className="inventory-item-heading">
                        <div>
                          <span className="inventory-item-kicker">SOFTWARE LICENCE</span>
                          <h4>{licence.name}</h4>
                          <span className="muted-copy">{licence.vendor}</span>
                        </div>
                        <span className="inventory-seat-count">
                          {licence.availableSeats} / {licence.totalSeats} available
                        </span>
                      </div>
                      <dl className="inventory-item-details">
                        <div><dt>Assigned seats</dt><dd>{licence.totalSeats - licence.availableSeats}</dd></div>
                        <div><dt>Renewal date</dt><dd>{formatDate(licence.renewalDate)}</dd></div>
                      </dl>
                      {licence.notes && <p className="inventory-item-note">{licence.notes}</p>}
                      {canManageInventory && licence.availableSeats > 0 && (
                        <div className="inventory-action-group">
                          <label>
                            <span>Link resource request</span>
                            <select
                              value={assignmentRequestLinks[`licence:${licence._id}`] ?? ''}
                              onChange={(event) => {
                                const requestId = event.target.value;
                                const linkedRequest = resourceRequests.find((request) => request._id === requestId);
                                setAssignmentRequestLinks((prev) => ({
                                  ...prev,
                                  [`licence:${licence._id}`]: requestId,
                                }));
                                if (linkedRequest?.requesterId) {
                                  setAssignTargets((prev) => ({
                                    ...prev,
                                    [`licence:${licence._id}`]: linkedRequest.requesterId,
                                  }));
                                }
                              }}
                            >
                              <option value="">No linked request</option>
                              {fulfillableRequests.map((request) => (
                                <option key={request._id} value={request._id}>
                                  {request.requesterName} · {request.description}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            <span>Allocate seat to</span>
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
                          </label>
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
                      {licence.activeAssignments?.length > 0 && (
                        <ul className="inventory-assignees">
                          {licence.activeAssignments.map((seat) => (
                            <li key={seat._id}>
                              <span>{seat.assigneeName} · assigned {formatDate(seat.assignedAt)}</span>
                              {canManageInventory && (
                                <button
                                  className="text-button"
                                  type="button"
                                  onClick={() => handleRevokeSeat(seat._id)}
                                >
                                  Revoke seat
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {currentTab === 'orders' && canSeePOs && (
            <section className="inventory-section" aria-labelledby="inventory-orders-heading">
              <div className="inventory-section-heading">
                <div>
                  <h3 id="inventory-orders-heading">Purchase orders</h3>
                  <p>Purchase order visibility follows your workspace role. Currency is not represented by the current API.</p>
                </div>
                <div className="inventory-filters">
                  <label>
                    <span className="visually-hidden">Search purchase orders</span>
                    <input
                      type="search"
                      value={orderSearch}
                      onChange={(event) => setOrderSearch(event.target.value)}
                      placeholder="Search vendor or reference"
                    />
                  </label>
                  <label>
                    <span className="visually-hidden">Filter purchase orders by status</span>
                    <select value={orderStatusFilter} onChange={(event) => setOrderStatusFilter(event.target.value)}>
                      <option value="">All statuses</option>
                      <option value="ordered">Ordered</option>
                      <option value="received">Received</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </label>
                </div>
              </div>
              {orders.length === 0 ? (
                <p className="empty-state">No purchase orders are available in your authorized view.</p>
              ) : visibleOrders.length === 0 ? (
                <p className="empty-state">No purchase orders match these filters.</p>
              ) : (
                <div className="inventory-card-grid">
                  {visibleOrders.map((order) => (
                    <article className="inventory-item-card" key={order._id}>
                      <div className="inventory-item-heading">
                        <div>
                          <span className="inventory-item-kicker">PURCHASE ORDER</span>
                          <h4>{order.vendor}</h4>
                        </div>
                        <span className={`inventory-status-badge inventory-status-${order.status}`}>
                          {order.status}
                        </span>
                      </div>
                      <dl className="inventory-item-details">
                        <div><dt>Amount</dt><dd>{order.amount}</dd></div>
                        <div><dt>Reference</dt><dd>{order.orderReference || 'Not provided'}</dd></div>
                        <div><dt>Ordered</dt><dd>{formatDateTime(order.orderedAt)}</dd></div>
                        <div><dt>Ordered by</dt><dd>{order.orderedBy?.name ?? 'Former member'}</dd></div>
                        <div><dt>Received</dt><dd>{formatDateTime(order.receivedAt)}</dd></div>
                        {order.receivedAt && <div><dt>Received by</dt><dd>{order.receivedBy?.name ?? 'Former member'}</dd></div>}
                      </dl>
                      {order.status === 'ordered'
                        && resourceRequests.find((request) => request._id === order.requestId)
                        && ['procurement', 'it_admin', 'super_admin'].includes(role) && (
                        <button
                          className="secondary-button"
                          type="button"
                          disabled={resourceActionBusyId === order.requestId}
                          onClick={() => {
                            const request = resourceRequests.find((item) => item._id === order.requestId);
                            if (request) runResourceAction(request, 'receipts', { notes: 'Received in inventory' });
                          }}
                        >
                          Mark received
                        </button>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </section>
  );
}
