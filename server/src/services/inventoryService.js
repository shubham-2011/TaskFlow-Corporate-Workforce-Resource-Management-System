import mongoose from 'mongoose';
import { ApiError } from '../lib/ApiError.js';
import { parseIfMatch } from '../lib/versionHeader.js';
import { withTransaction } from '../lib/withTransaction.js';
import { Asset } from '../models/Asset.js';
import { AssetAssignment } from '../models/AssetAssignment.js';
import { AssetMaintenanceEvent } from '../models/AssetMaintenanceEvent.js';
import { AuditEvent } from '../models/AuditEvent.js';
import { LicenceAssignment } from '../models/LicenceAssignment.js';
import { Membership } from '../models/Membership.js';
import { PurchaseOrder } from '../models/PurchaseOrder.js';
import { SoftwareLicence } from '../models/SoftwareLicence.js';
import { User } from '../models/User.js';

const canManageInventory = (role) => ['it_admin', 'super_admin'].includes(role);

function assertInventoryManager(role) {
  if (!canManageInventory(role)) {
    throw new ApiError(403, 'FORBIDDEN', 'Only IT administrators or workspace super admins can manage inventory');
  }
}

async function assertActiveAssignee(workspaceId, assigneeId, session) {
  const member = await Membership.exists({ workspaceId, userId: assigneeId }).session(session);
  if (!member) {
    throw new ApiError(400, 'ASSIGNEE_NOT_IN_WORKSPACE', 'Assignee must belong to this workspace');
  }
  const active = await User.exists({ _id: assigneeId, disabledAt: null }).session(session);
  if (!active) {
    throw new ApiError(400, 'ASSIGNEE_INACTIVE', 'Assignee must be an active user');
  }
}

export async function listAssets({ workspaceId, userId, role }) {
  const query = canManageInventory(role) || ['owner', 'procurement', 'finance'].includes(role)
    ? { workspaceId }
    : { workspaceId, assignedTo: userId };
  const [assets, activeAssignments] = await Promise.all([
    Asset.find(query)
      .populate('assignedTo', 'name email')
      .sort({ updatedAt: -1, _id: 1 })
      .limit(100)
      .lean(),
    AssetAssignment.find({ workspaceId, returnedAt: null })
      .select('assetId assigneeId assignedAt')
      .lean(),
  ]);
  const maintenanceEvents = assets.length
    ? await AssetMaintenanceEvent.find({
      workspaceId,
      assetId: { $in: assets.map((asset) => asset._id) },
    })
      .populate('actorId', 'name')
      .sort({ createdAt: -1, _id: -1 })
      .limit(1000)
      .lean()
    : [];
  const maintenanceByAsset = new Map();
  for (const event of maintenanceEvents) {
    const key = String(event.assetId);
    const history = maintenanceByAsset.get(key) ?? [];
    history.push({
      id: event._id.toString(),
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      note: event.note,
      actorName: event.actorId?.name ?? 'Former employee',
      createdAt: event.createdAt,
    });
    maintenanceByAsset.set(key, history);
  }
  const assignmentByAsset = new Map(activeAssignments.map((item) => [String(item.assetId), item._id.toString()]));
  return assets.map((asset) => ({
    ...asset,
    activeAssignmentId: assignmentByAsset.get(String(asset._id)) ?? null,
    maintenanceHistory: maintenanceByAsset.get(String(asset._id)) ?? [],
    assignedToName: asset.assignedTo?.name ?? null,
    assignedToId: asset.assignedTo?._id?.toString() ?? asset.assignedTo?.toString() ?? null,
  }));
}

export async function createAsset({ workspaceId, actorId, role, body }) {
  assertInventoryManager(role);
  return withTransaction(async (session) => {
    const tag = body.assetTag.trim().toUpperCase();
    const existingTag = await Asset.exists({ workspaceId, assetTag: tag }).session(session);
    if (existingTag) {
      throw new ApiError(409, 'ASSET_TAG_EXISTS', 'An asset with this tag already exists in this workspace');
    }
    const serial = body.serialNumber ? body.serialNumber.trim() : null;
    if (serial) {
      const existingSerial = await Asset.exists({ workspaceId, serialNumber: serial }).session(session);
      if (existingSerial) {
        throw new ApiError(409, 'ASSET_SERIAL_EXISTS', 'An asset with this serial number already exists');
      }
    }
    const [asset] = await Asset.create(
      [
        {
          workspaceId,
          assetTag: tag,
          serialNumber: serial || null,
          name: body.name,
          category: body.category,
          notes: body.notes,
          createdBy: actorId,
        },
      ],
      { session },
    );
    await AuditEvent.create(
      [{ actorId, workspaceId, action: 'inventory.asset_created' }],
      { session },
    );
    return asset;
  });
}

export async function updateAsset({ workspaceId, assetId, actorId, role, ifMatch, body }) {
  assertInventoryManager(role);
  if (!mongoose.isValidObjectId(assetId)) {
    throw new ApiError(404, 'ASSET_NOT_FOUND', 'Asset was not found');
  }
  const version = parseIfMatch(ifMatch, 'asset', assetId);
  return withTransaction(async (session) => {
    const current = await Asset.findOne({ _id: assetId, workspaceId }).session(session);
    if (!current) throw new ApiError(404, 'ASSET_NOT_FOUND', 'Asset was not found');
    const { maintenanceNote = '', ...updates } = body;
    if (body.status && current.status === 'assigned') {
      throw new ApiError(409, 'ASSET_ASSIGNED', 'Return an assigned asset before changing its status');
    }
    if (body.status && current.status === 'retired' && body.status !== 'retired') {
      throw new ApiError(409, 'ASSET_RETIRED', 'A retired asset cannot return to service');
    }
    if (current.version !== version) {
      throw new ApiError(409, 'ASSET_VERSION_CONFLICT', 'Asset changed elsewhere; reload before saving');
    }
    const maintenanceTransition = updates.status
      && updates.status !== current.status
      && (updates.status === 'maintenance' || current.status === 'maintenance');
    if (maintenanceNote.trim() && !maintenanceTransition) {
      throw new ApiError(400, 'MAINTENANCE_NOTE_REQUIRES_TRANSITION', 'A maintenance note must accompany a maintenance state transition');
    }
    const updated = await Asset.findOneAndUpdate(
      { _id: assetId, workspaceId, version },
      { $set: updates, $inc: { version: 1 } },
      { returnDocument: 'after', runValidators: true, session },
    );
    if (!updated) {
      throw new ApiError(409, 'ASSET_VERSION_CONFLICT', 'Asset changed elsewhere; reload before saving');
    }
    if (maintenanceTransition) {
      await AssetMaintenanceEvent.create(
        [{
          workspaceId,
          assetId: updated._id,
          actorId,
          fromStatus: current.status,
          toStatus: updated.status,
          note: maintenanceNote,
        }],
        { session },
      );
    }
    await AuditEvent.create(
      [{ actorId, workspaceId, action: 'inventory.asset_updated' }],
      { session },
    );
    return updated;
  });
}

export async function assignAsset({ workspaceId, assetId, actorId, role, ifMatch, body }) {
  assertInventoryManager(role);
  if (!mongoose.isValidObjectId(assetId)) {
    throw new ApiError(404, 'ASSET_NOT_FOUND', 'Asset was not found');
  }
  const version = parseIfMatch(ifMatch, 'asset', assetId);
  return withTransaction(async (session) => {
    await assertActiveAssignee(workspaceId, body.assigneeId, session);
    const updated = await Asset.findOneAndUpdate(
      { _id: assetId, workspaceId, status: 'available', version },
      { $set: { status: 'assigned', assignedTo: body.assigneeId }, $inc: { version: 1 } },
      { returnDocument: 'after', runValidators: true, session },
    );
    if (!updated) {
      const existing = await Asset.findOne({ _id: assetId, workspaceId }).select('status version').session(session);
      if (!existing) throw new ApiError(404, 'ASSET_NOT_FOUND', 'Asset was not found');
      if (existing.status !== 'available') {
        throw new ApiError(409, 'ASSET_NOT_AVAILABLE', 'This asset is not available for assignment');
      }
      throw new ApiError(409, 'ASSET_VERSION_CONFLICT', 'Asset changed elsewhere; reload before assigning');
    }
    const [assignment] = await AssetAssignment.create(
      [
        {
          workspaceId,
          assetId: updated._id,
          assigneeId: body.assigneeId,
          assignedBy: actorId,
          requestId: body.requestId ?? null,
          notes: body.notes ?? '',
        },
      ],
      { session },
    );
    await AuditEvent.create(
      [{ actorId, targetId: body.assigneeId, workspaceId, action: 'inventory.asset_assigned' }],
      { session },
    );
    return { asset: updated, assignment };
  });
}

export async function returnAsset({ workspaceId, assignmentId, actorId, role, body }) {
  assertInventoryManager(role);
  if (!mongoose.isValidObjectId(assignmentId)) {
    throw new ApiError(404, 'ASSIGNMENT_NOT_FOUND', 'Asset assignment was not found');
  }
  return withTransaction(async (session) => {
    const now = new Date();
    const nextStatus = body.nextStatus ?? 'available';
    const assignment = await AssetAssignment.findOneAndUpdate(
      { _id: assignmentId, workspaceId, returnedAt: null },
      { $set: { returnedAt: now, returnCondition: body.returnCondition ?? '' } },
      { returnDocument: 'after', session },
    );
    if (!assignment) {
      const exists = await AssetAssignment.exists({ _id: assignmentId, workspaceId }).session(session);
      if (!exists) throw new ApiError(404, 'ASSIGNMENT_NOT_FOUND', 'Asset assignment was not found');
      throw new ApiError(409, 'ASSET_ALREADY_RETURNED', 'This asset has already been returned');
    }
    const asset = await Asset.findOneAndUpdate(
      { _id: assignment.assetId, workspaceId, status: 'assigned' },
      { $set: { status: nextStatus, assignedTo: null }, $inc: { version: 1 } },
      { returnDocument: 'after', session },
    );
    if (!asset) {
      throw new ApiError(409, 'ASSET_STATE_CONFLICT', 'Asset state changed; reload before recording its return');
    }
    if (nextStatus === 'maintenance') {
      await AssetMaintenanceEvent.create(
        [{
          workspaceId,
          assetId: asset._id,
          actorId,
          fromStatus: 'assigned',
          toStatus: 'maintenance',
          note: body.returnCondition ?? '',
        }],
        { session },
      );
    }
    await AuditEvent.create(
      [{ actorId, targetId: assignment.assigneeId, workspaceId, action: 'inventory.asset_returned' }],
      { session },
    );
    return { asset, assignment };
  });
}

export async function listLicences({ workspaceId, userId, role }) {
  const canSeeAll = canManageInventory(role) || ['owner', 'procurement', 'finance'].includes(role);
  const assignmentFilter = canSeeAll
    ? { workspaceId, revokedAt: null }
    : { workspaceId, assigneeId: userId, revokedAt: null };
  const activeSeats = await LicenceAssignment.find(assignmentFilter)
    .populate('assigneeId', 'name email')
    .lean();
  const licenceQuery = { workspaceId };
  if (!canSeeAll) {
    licenceQuery._id = { $in: [...new Set(activeSeats.map((item) => String(item.licenceId)))] };
  }
  const licences = await SoftwareLicence.find(licenceQuery)
    .sort({ name: 1, _id: 1 })
    .limit(100)
    .lean();
  return licences.map((licence) => ({
    ...licence,
    activeAssignments: activeSeats
      .filter((item) => String(item.licenceId) === String(licence._id))
      .map((item) => ({
        _id: item._id.toString(),
        assigneeId: item.assigneeId?._id?.toString() ?? item.assigneeId?.toString(),
        assigneeName: item.assigneeId?.name ?? 'Member',
        assignedAt: item.assignedAt,
      })),
  }));
}

export async function createLicence({ workspaceId, actorId, role, body }) {
  assertInventoryManager(role);
  return withTransaction(async (session) => {
    const existing = await SoftwareLicence.exists({
      workspaceId,
      name: body.name,
      vendor: body.vendor,
    }).session(session);
    if (existing) {
      throw new ApiError(409, 'LICENCE_EXISTS', 'This software licence is already tracked');
    }
    const [licence] = await SoftwareLicence.create(
      [
        {
          workspaceId,
          name: body.name,
          vendor: body.vendor,
          totalSeats: body.totalSeats,
          availableSeats: body.totalSeats,
          renewalDate: body.renewalDate ?? null,
          notes: body.notes ?? '',
          createdBy: actorId,
        },
      ],
      { session },
    );
    await AuditEvent.create(
      [{ actorId, workspaceId, action: 'inventory.licence_created' }],
      { session },
    );
    return licence;
  });
}

export async function assignLicenceSeat({ workspaceId, licenceId, actorId, role, ifMatch, body }) {
  assertInventoryManager(role);
  if (!mongoose.isValidObjectId(licenceId)) {
    throw new ApiError(404, 'LICENCE_NOT_FOUND', 'Software licence was not found');
  }
  const version = parseIfMatch(ifMatch, 'licence', licenceId);
  return withTransaction(async (session) => {
    await assertActiveAssignee(workspaceId, body.assigneeId, session);
    const alreadyAssigned = await LicenceAssignment.exists({
      workspaceId,
      licenceId,
      assigneeId: body.assigneeId,
      revokedAt: null,
    }).session(session);
    if (alreadyAssigned) {
      throw new ApiError(409, 'LICENCE_ALREADY_ASSIGNED', 'This member already holds an active seat');
    }

    const updated = await SoftwareLicence.findOneAndUpdate(
      { _id: licenceId, workspaceId, availableSeats: { $gt: 0 }, version },
      { $inc: { availableSeats: -1, version: 1 } },
      { returnDocument: 'after', session },
    );
    if (!updated) {
      const existing = await SoftwareLicence.findOne({ _id: licenceId, workspaceId })
        .select('availableSeats version')
        .session(session);
      if (!existing) throw new ApiError(404, 'LICENCE_NOT_FOUND', 'Software licence was not found');
      if (existing.availableSeats <= 0) {
        throw new ApiError(409, 'NO_AVAILABLE_SEATS', 'No licence seats remain available');
      }
      throw new ApiError(409, 'LICENCE_VERSION_CONFLICT', 'Licence changed elsewhere; reload before assigning');
    }

    const [assignment] = await LicenceAssignment.create(
      [
        {
          workspaceId,
          licenceId: updated._id,
          assigneeId: body.assigneeId,
          assignedBy: actorId,
          requestId: body.requestId ?? null,
          notes: body.notes ?? '',
        },
      ],
      { session },
    );
    await AuditEvent.create(
      [{ actorId, targetId: body.assigneeId, workspaceId, action: 'inventory.licence_assigned' }],
      { session },
    );
    return { licence: updated, assignment };
  });
}

export async function revokeLicenceSeat({ workspaceId, assignmentId, actorId, role }) {
  assertInventoryManager(role);
  if (!mongoose.isValidObjectId(assignmentId)) {
    throw new ApiError(404, 'ASSIGNMENT_NOT_FOUND', 'Licence assignment was not found');
  }
  return withTransaction(async (session) => {
    const assignment = await LicenceAssignment.findOneAndUpdate(
      { _id: assignmentId, workspaceId, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { returnDocument: 'after', session },
    );
    if (!assignment) {
      const exists = await LicenceAssignment.exists({ _id: assignmentId, workspaceId }).session(session);
      if (!exists) throw new ApiError(404, 'ASSIGNMENT_NOT_FOUND', 'Licence assignment was not found');
      throw new ApiError(409, 'LICENCE_ALREADY_REVOKED', 'This licence seat has already been revoked');
    }
    const licence = await SoftwareLicence.findOneAndUpdate(
      { _id: assignment.licenceId, workspaceId },
      { $inc: { availableSeats: 1, version: 1 } },
      { returnDocument: 'after', session },
    );
    await AuditEvent.create(
      [{ actorId, targetId: assignment.assigneeId, workspaceId, action: 'inventory.licence_revoked' }],
      { session },
    );
    return { licence, assignment };
  });
}

export async function listPurchaseOrders({ workspaceId, role }) {
  if (!['finance', 'procurement', 'it_admin', 'super_admin', 'owner'].includes(role)) {
    throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to view purchase orders');
  }
  return PurchaseOrder.find({ workspaceId })
    .populate('orderedBy', 'name')
    .populate('receivedBy', 'name')
    .sort({ createdAt: -1, _id: 1 })
    .limit(100)
    .lean();
}
