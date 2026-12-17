import mongoose from 'mongoose';
import { ApiError } from '../lib/ApiError.js';
import { parseIfMatch } from '../lib/versionHeader.js';
import { withTransaction } from '../lib/withTransaction.js';
import { AuditEvent } from '../models/AuditEvent.js';
import { Membership } from '../models/Membership.js';
import { Project } from '../models/Project.js';
import { TaskActivity } from '../models/TaskActivity.js';
import { TaskAssignment } from '../models/TaskAssignment.js';
import { TaskHandover } from '../models/TaskHandover.js';
import { User } from '../models/User.js';
import { getAccessibleTask } from './taskService.js';

const canManageWorkspace = (role) => ['super_admin', 'owner'].includes(role);

function serializeAssignment(item) {
  return {
    id: item._id.toString(),
    workspaceId: item.workspaceId.toString(),
    taskId: item.taskId.toString(),
    priorAssigneeId: item.priorAssigneeId?._id?.toString() ?? item.priorAssigneeId?.toString() ?? null,
    priorAssigneeName: item.priorAssigneeId?.name ?? null,
    assigneeId: item.assigneeId?._id?.toString() ?? item.assigneeId?.toString() ?? null,
    assigneeName: item.assigneeId?.name ?? null,
    assignedBy: item.assignedBy?._id?.toString() ?? item.assignedBy?.toString() ?? null,
    assignedByName: item.assignedBy?.name ?? 'Former member',
    reason: item.reason ?? '',
    taskVersion: item.taskVersion,
    status: item.status,
    startedAt: item.startedAt,
    endedAt: item.endedAt ?? null,
    handoverId: item.handoverId?._id?.toString() ?? item.handoverId?.toString() ?? null,
  };
}

function serializeHandover(item) {
  return {
    _id: item._id.toString(),
    id: item._id.toString(),
    workspaceId: item.workspaceId.toString(),
    taskId: item.taskId.toString(),
    assignmentId: item.assignmentId?.toString() ?? null,
    fromUserId: item.fromUserId?._id?.toString() ?? item.fromUserId?.toString() ?? null,
    fromUserName: item.fromUserId?.name ?? null,
    toUserId: item.toUserId?._id?.toString() ?? item.toUserId?.toString() ?? null,
    toUserName: item.toUserId?.name ?? null,
    createdBy: item.createdBy?._id?.toString() ?? item.createdBy?.toString() ?? null,
    createdByName: item.createdBy?.name ?? 'Former member',
    reason: item.reason ?? '',
    completedWork: item.completedWork ?? '',
    pendingWork: item.pendingWork,
    blockers: item.blockers ?? '',
    nextAction: item.nextAction,
    riskLevel: item.riskLevel,
    status: item.status,
    clarificationNote: item.clarificationNote ?? '',
    acknowledgedBy: item.acknowledgedBy?._id?.toString() ?? item.acknowledgedBy?.toString() ?? null,
    acknowledgedByName: item.acknowledgedBy?.name ?? null,
    acknowledgedAt: item.acknowledgedAt ?? null,
    version: item.version,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

export async function listTaskAssignments({ workspaceId, taskId, userId, role }) {
  await getAccessibleTask({ workspaceId, taskId, userId, role });
  const assignments = await TaskAssignment.find({ workspaceId, taskId })
    .populate('priorAssigneeId', 'name')
    .populate('assigneeId', 'name')
    .populate('assignedBy', 'name')
    .sort({ startedAt: -1, _id: -1 })
    .limit(100)
    .lean();
  return assignments.map(serializeAssignment);
}

export async function listTaskHandovers({ workspaceId, taskId, userId, role }) {
  await getAccessibleTask({ workspaceId, taskId, userId, role });
  const handovers = await TaskHandover.find({ workspaceId, taskId })
    .populate('fromUserId', 'name')
    .populate('toUserId', 'name')
    .populate('createdBy', 'name')
    .populate('acknowledgedBy', 'name')
    .sort({ createdAt: -1, _id: -1 })
    .limit(50)
    .lean();
  return handovers.map(serializeHandover);
}

export async function createTaskHandover({ workspaceId, taskId, userId, role, body }) {
  const task = await getAccessibleTask({ workspaceId, taskId, userId, role });
  const canCreate = ['super_admin', 'owner', 'manager'].includes(role)
    || task.createdBy.equals(userId)
    || task.assigneeId?.equals(userId);
  if (!canCreate) {
    throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to create a handover for this task');
  }

  const toUserId = body.toUserId;
  if (!toUserId) {
    throw new ApiError(400, 'HANDOVER_RECIPIENT_REQUIRED', 'Assign the task or choose a replacement recipient first');
  }
  if (String(toUserId) === String(task.assigneeId ?? '')) {
    throw new ApiError(400, 'HANDOVER_RECIPIENT_IS_CURRENT_ASSIGNEE', 'Choose a replacement other than the current assignee');
  }

  return withTransaction(async (session) => {
    const recipientMembership = await Membership.findOne({ workspaceId, userId: toUserId })
      .select('role')
      .session(session)
      .lean();
    if (!recipientMembership) {
      throw new ApiError(400, 'ASSIGNEE_NOT_IN_WORKSPACE', 'Handover recipient must belong to this workspace');
    }
    if (role === 'manager') {
      const directReport = await Membership.exists({
        workspaceId,
        userId: toUserId,
        managerId: userId,
        role: 'employee',
      }).session(session);
      if (!directReport) {
        throw new ApiError(403, 'FORBIDDEN', 'Managers can only hand over tasks to their direct employee reports');
      }
    }
    const activeRecipient = await User.exists({ _id: toUserId, disabledAt: null }).session(session);
    if (!activeRecipient) {
      throw new ApiError(400, 'ASSIGNEE_INACTIVE', 'Handover recipient must be an active user');
    }
    if (task.projectId) {
      const inProject = await Project.exists({
        _id: task.projectId,
        workspaceId,
        memberIds: toUserId,
      }).session(session);
      if (!inProject) {
        throw new ApiError(400, 'ASSIGNEE_NOT_IN_PROJECT', 'Handover recipient must be a member of this project');
      }
    }

    const activeAssignment = await TaskAssignment.findOne({
      workspaceId,
      taskId,
      status: 'active',
      assigneeId: task.assigneeId,
    }).session(session);

    const [handover] = await TaskHandover.create(
      [
        {
          workspaceId,
          taskId,
          assignmentId: activeAssignment?._id ?? null,
          fromUserId: task.assigneeId ?? null,
          toUserId,
          createdBy: userId,
          reason: body.reason,
          completedWork: body.completedWork,
          pendingWork: body.pendingWork,
          blockers: body.blockers,
          nextAction: body.nextAction,
          riskLevel: body.riskLevel,
          status: 'pending',
        },
      ],
      { session },
    );

    if (activeAssignment && !activeAssignment.handoverId) {
      activeAssignment.handoverId = handover._id;
      await activeAssignment.save({ session });
    }

    await TaskActivity.create(
      [{ workspaceId, taskId, actorId: userId, action: 'handover.created' }],
      { session },
    );
    await AuditEvent.create(
      [{ actorId: userId, targetId: toUserId, workspaceId, action: 'task.handover_created' }],
      { session },
    );

    const populated = await TaskHandover.findById(handover._id)
      .populate('fromUserId', 'name')
      .populate('toUserId', 'name')
      .populate('createdBy', 'name')
      .populate('acknowledgedBy', 'name')
      .session(session)
      .lean();
    return serializeHandover(populated);
  });
}

async function getScopedHandover({ workspaceId, handoverId, session }) {
  if (!mongoose.isValidObjectId(handoverId)) {
    throw new ApiError(404, 'HANDOVER_NOT_FOUND', 'Handover record was not found');
  }
  const handover = await TaskHandover.findOne({ _id: handoverId, workspaceId }).session(session);
  if (!handover) {
    throw new ApiError(404, 'HANDOVER_NOT_FOUND', 'Handover record was not found');
  }
  return handover;
}

export async function updateHandover({ workspaceId, handoverId, userId, role, ifMatch, body }) {
  const version = parseIfMatch(ifMatch, 'handover', handoverId);
  return withTransaction(async (session) => {
    const current = await getScopedHandover({ workspaceId, handoverId, session });
    const canEdit = canManageWorkspace(role)
      || role === 'manager'
      || current.createdBy.equals(userId)
      || current.fromUserId?.equals(userId);
    if (!canEdit) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to update this handover');
    }
    if (current.status === 'accepted') {
      throw new ApiError(409, 'HANDOVER_STATE_CONFLICT', 'Accepted handovers are immutable');
    }
    if (current.version !== version) {
      throw new ApiError(409, 'HANDOVER_VERSION_CONFLICT', 'Handover has changed; reload before saving');
    }

    const updated = await TaskHandover.findOneAndUpdate(
      { _id: handoverId, workspaceId, version, status: { $in: ['pending', 'clarification_requested'] } },
      { $set: { ...body, status: 'pending' }, $inc: { version: 1 } },
      { returnDocument: 'after', runValidators: true, session },
    )
      .populate('fromUserId', 'name')
      .populate('toUserId', 'name')
      .populate('createdBy', 'name')
      .populate('acknowledgedBy', 'name')
      .lean();
    if (!updated) {
      throw new ApiError(409, 'HANDOVER_VERSION_CONFLICT', 'Handover has changed; reload before saving');
    }

    await TaskActivity.create(
      [{ workspaceId, taskId: current.taskId, actorId: userId, action: 'handover.updated' }],
      { session },
    );
    return serializeHandover(updated);
  });
}

export async function acceptHandover({ workspaceId, handoverId, userId, role, ifMatch }) {
  const version = parseIfMatch(ifMatch, 'handover', handoverId);
  return withTransaction(async (session) => {
    const current = await getScopedHandover({ workspaceId, handoverId, session });
    const isRecipient = current.toUserId.equals(userId);
    if (!isRecipient && !canManageWorkspace(role)) {
      throw new ApiError(403, 'FORBIDDEN', 'Only the replacement assignee or workspace administrator can accept this handover');
    }
    if (current.fromUserId?.equals(userId) && !isRecipient) {
      throw new ApiError(403, 'HANDOVER_SELF_ACKNOWLEDGE_FORBIDDEN', 'Outgoing owner cannot acknowledge their own handover');
    }
    if (!['pending', 'clarification_requested'].includes(current.status)) {
      throw new ApiError(409, 'HANDOVER_STATE_CONFLICT', 'This handover has already been accepted');
    }
    if (current.version !== version) {
      throw new ApiError(409, 'HANDOVER_VERSION_CONFLICT', 'Handover has changed; reload before accepting');
    }

    const updated = await TaskHandover.findOneAndUpdate(
      { _id: handoverId, workspaceId, version, status: { $in: ['pending', 'clarification_requested'] } },
      {
        $set: {
          status: 'accepted',
          acknowledgedBy: userId,
          acknowledgedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', runValidators: true, session },
    )
      .populate('fromUserId', 'name')
      .populate('toUserId', 'name')
      .populate('createdBy', 'name')
      .populate('acknowledgedBy', 'name')
      .lean();
    if (!updated) {
      throw new ApiError(409, 'HANDOVER_VERSION_CONFLICT', 'Handover has changed; reload before accepting');
    }

    await TaskActivity.create(
      [{ workspaceId, taskId: current.taskId, actorId: userId, action: 'handover.accepted' }],
      { session },
    );
    await AuditEvent.create(
      [{ actorId: userId, targetId: current.toUserId, workspaceId, action: 'task.handover_accepted' }],
      { session },
    );
    return serializeHandover(updated);
  });
}

export async function requestHandoverClarification({ workspaceId, handoverId, userId, role, ifMatch, note }) {
  const version = parseIfMatch(ifMatch, 'handover', handoverId);
  return withTransaction(async (session) => {
    const current = await getScopedHandover({ workspaceId, handoverId, session });
    const isRecipient = current.toUserId.equals(userId);
    if (!isRecipient && !canManageWorkspace(role)) {
      throw new ApiError(403, 'FORBIDDEN', 'Only the replacement assignee or workspace administrator can request clarification');
    }
    if (current.status !== 'pending') {
      throw new ApiError(409, 'HANDOVER_STATE_CONFLICT', 'Clarification can only be requested on a pending handover');
    }
    if (current.version !== version) {
      throw new ApiError(409, 'HANDOVER_VERSION_CONFLICT', 'Handover has changed; reload before continuing');
    }

    const updated = await TaskHandover.findOneAndUpdate(
      { _id: handoverId, workspaceId, version, status: 'pending' },
      {
        $set: {
          status: 'clarification_requested',
          clarificationNote: note,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', runValidators: true, session },
    )
      .populate('fromUserId', 'name')
      .populate('toUserId', 'name')
      .populate('createdBy', 'name')
      .populate('acknowledgedBy', 'name')
      .lean();
    if (!updated) {
      throw new ApiError(409, 'HANDOVER_VERSION_CONFLICT', 'Handover has changed; reload before continuing');
    }

    await TaskActivity.create(
      [{ workspaceId, taskId: current.taskId, actorId: userId, action: 'handover.clarification_requested' }],
      { session },
    );
    return serializeHandover(updated);
  });
}
