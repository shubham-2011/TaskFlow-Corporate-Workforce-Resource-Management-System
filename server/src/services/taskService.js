import mongoose from 'mongoose';
import { ApiError } from '../lib/ApiError.js';
import { withTransaction } from '../lib/withTransaction.js';
import { Membership, WORKSPACE_ROLES } from '../models/Membership.js';
import { LeaveRequest } from '../models/LeaveRequest.js';
import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';
import { TaskActivity } from '../models/TaskActivity.js';
import { TaskAssignment } from '../models/TaskAssignment.js';
import { TaskHandover } from '../models/TaskHandover.js';
import { User } from '../models/User.js';
import { parseIfMatch } from '../lib/versionHeader.js';

const canManageTasks = (role) => ['super_admin', 'owner'].includes(role);
const canAssignTasks = (role) => ['super_admin', 'owner', 'manager'].includes(role);
const canWorkOnTasks = (role) => ['super_admin', 'owner', 'employee'].includes(role);

export async function getAccessibleTask({ workspaceId, taskId, userId, role }) {
  if (!mongoose.isValidObjectId(taskId)) {
    throw new ApiError(404, 'TASK_NOT_FOUND', 'Task was not found');
  }
  const task = await Task.findOne({ _id: taskId, workspaceId }).lean();
  if (!task) throw new ApiError(404, 'TASK_NOT_FOUND', 'Task was not found');
  if (canManageTasks(role) || task.createdBy.equals(userId) || task.assigneeId?.equals(userId)) {
    return task;
  }
  if (
    task.projectId &&
    (await Project.exists({
      _id: task.projectId,
      workspaceId,
      memberIds: userId,
    }))
  ) {
    return task;
  }
  throw new ApiError(404, 'TASK_NOT_FOUND', 'Task was not found');
}

async function getProjectForTask({ workspaceId, projectId, userId, role, session }) {
  if (!projectId) return null;
  const project = await Project.findOne({
    _id: projectId,
    workspaceId,
    status: 'active',
  }).session(session);
  if (!project) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Active project was not found');
  if (!canManageTasks(role) && !project.memberIds.some((id) => id.equals(userId))) {
    throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Active project was not found');
  }
  return project;
}

async function validateAssignee({ workspaceId, assigneeId, project, dueDate, session }) {
  if (!assigneeId) return;
  const membership = await Membership.findOne({ workspaceId, userId: assigneeId })
    .select('role')
    .session(session)
    .lean();
  if (!membership) {
    throw new ApiError(400, 'ASSIGNEE_NOT_IN_WORKSPACE', 'Assignee must belong to this workspace');
  }
  if (!WORKSPACE_ROLES.includes(membership.role)) {
    throw new ApiError(400, 'ASSIGNEE_ROLE_REQUIRED', 'Assignee must have an assigned workspace role');
  }
  const activeUser = await User.exists({ _id: assigneeId, disabledAt: null }).session(session);
  if (!activeUser) {
    throw new ApiError(400, 'ASSIGNEE_INACTIVE', 'Assignee must be an active user');
  }
  if (project && !project.memberIds.some((id) => id.equals(assigneeId))) {
    throw new ApiError(400, 'ASSIGNEE_NOT_IN_PROJECT', 'Assignee must be a member of this project');
  }
  const availabilityDate = dueDate ?? new Date();
  const hasApprovedLeave = await LeaveRequest.exists({
    workspaceId,
    employeeId: assigneeId,
    status: 'approved',
    startDate: { $lte: availabilityDate },
    endDate: { $gte: availabilityDate },
  }).session(session);
  if (hasApprovedLeave) {
    throw new ApiError(409, 'ASSIGNEE_ON_LEAVE', 'Assignee has approved leave on the task date');
  }
}

function activityChanges(before, after, fields) {
  const changes = {};
  for (const field of fields) {
    const oldValue = before[field] == null ? null : String(before[field]);
    const newValue = after[field] == null ? null : String(after[field]);
    if (oldValue !== newValue) changes[field] = { from: oldValue, to: newValue };
  }
  return Object.keys(changes).length ? changes : null;
}

export async function listTasks({ workspaceId, userId, role, filters }) {
  const query = { workspaceId, archivedAt: null };
  if (filters.projectId) query.projectId = filters.projectId;
  if (filters.status) query.status = filters.status;
  if (filters.priority) query.priority = filters.priority;
  if (filters.assigneeId) query.assigneeId = filters.assigneeId;
  if (filters.dueBefore || filters.dueAfter) {
    query.dueDate = {};
    if (filters.dueBefore) query.dueDate.$lte = filters.dueBefore;
    if (filters.dueAfter) query.dueDate.$gte = filters.dueAfter;
  }
  if (!canManageTasks(role)) {
    const memberProjects = await Project.find({ workspaceId, memberIds: userId }).distinct('_id');
    query.$or = [
      { createdBy: userId },
      { assigneeId: userId },
      { projectId: { $in: memberProjects } },
    ];
  }

  const sortDirection = filters.sortOrder === 'asc' ? 1 : -1;
  const [data, total] = await Promise.all([
    Task.find(query)
      .sort({ [filters.sortBy]: sortDirection, _id: 1 })
      .skip((filters.page - 1) * filters.limit)
      .limit(filters.limit)
      .lean(),
    Task.countDocuments(query),
  ]);
  return { data, total };
}

export async function getTask({ workspaceId, taskId, userId, role }) {
  return getAccessibleTask({ workspaceId, taskId, userId, role });
}

export async function createTask({ workspaceId, userId, role, body }) {
  if (!canWorkOnTasks(role)) {
    throw new ApiError(403, 'FORBIDDEN', 'Only employees and workspace administrators can create tasks');
  }
  return withTransaction(async (session) => {
    const project = await getProjectForTask({
      workspaceId,
      projectId: body.projectId,
      userId,
      role,
      session,
    });
    if (
      !canManageTasks(role) &&
      body.assigneeId &&
      String(body.assigneeId) !== String(userId)
    ) {
      throw new ApiError(403, 'FORBIDDEN', 'Only a manager can assign tasks to another member');
    }
    await validateAssignee({
      workspaceId,
      assigneeId: body.assigneeId,
      project,
      dueDate: body.dueDate,
      session,
    });

    const now = new Date();
    const [task] = await Task.create(
      [
        {
          ...body,
          workspaceId,
          createdBy: userId,
          completedAt: body.status === 'completed' ? now : null,
          completedBy: body.status === 'completed' ? userId : null,
        },
      ],
      { session },
    );
    if (task.assigneeId) {
      await TaskAssignment.create(
        [
          {
            workspaceId,
            taskId: task._id,
            priorAssigneeId: null,
            assigneeId: task.assigneeId,
            assignedBy: userId,
            reason: 'Initial assignment',
            taskVersion: task.version,
            status: 'active',
            startedAt: now,
          },
        ],
        { session },
      );
    }
    await TaskActivity.create(
      [
        {
          workspaceId,
          taskId: task._id,
          actorId: userId,
          action: 'task.created',
        },
      ],
      { session },
    );
    return task;
  });
}

async function updateTask({
  workspaceId,
  taskId,
  userId,
  role,
  version,
  updates,
  action,
  assignmentReason = '',
  requireHandover = false,
  handoverPayload = null,
}) {
  return withTransaction(async (session) => {
    const current = await Task.findOne({ _id: taskId, workspaceId }).session(session);
    if (!current) throw new ApiError(404, 'TASK_NOT_FOUND', 'Task was not found');
    if (current.version !== version) {
      throw new ApiError(409, 'TASK_VERSION_CONFLICT', 'Task has changed; reload before saving');
    }

    const projectId = updates.projectId === undefined ? current.projectId : updates.projectId;
    const project = await getProjectForTask({
      workspaceId,
      projectId,
      userId,
      role,
      session,
    });
    const assigneeId =
      updates.assigneeId === undefined ? current.assigneeId : updates.assigneeId;
    const dueDate = updates.dueDate === undefined ? current.dueDate : updates.dueDate;
    if (role === 'manager' && action === 'task.assignee_changed' && assigneeId) {
      const directReport = await Membership.exists({
        workspaceId,
        userId: assigneeId,
        managerId: userId,
        role: 'employee',
      }).session(session);
      if (!directReport) {
        throw new ApiError(403, 'FORBIDDEN', 'Managers can only assign tasks to their direct employee reports');
      }
    }
    const projectChanged =
      updates.projectId !== undefined &&
      String(updates.projectId ?? '') !== String(current.projectId ?? '');
    if (updates.assigneeId !== undefined || projectChanged || updates.dueDate !== undefined) {
      await validateAssignee({ workspaceId, assigneeId, project, dueDate, session });
    }

    const assigneeChanged = updates.assigneeId !== undefined
      && String(updates.assigneeId ?? '') !== String(current.assigneeId ?? '');
    if (requireHandover && assigneeChanged && assigneeId && !handoverPayload) {
      throw new ApiError(
        400,
        'HANDOVER_REQUIRED',
        'A handover summary (pendingWork and nextAction) is required for this task transfer',
      );
    }

    const now = new Date();
    const setUpdates = { ...updates };
    if (updates.status !== undefined && updates.status !== current.status) {
      if (updates.status === 'completed') {
        setUpdates.completedAt = now;
        setUpdates.completedBy = userId;
      } else if (current.status === 'completed') {
        setUpdates.completedAt = null;
        setUpdates.completedBy = null;
      }
    }

    const updated = await Task.findOneAndUpdate(
      { _id: taskId, workspaceId, version },
      { $set: setUpdates, $inc: { version: 1 } },
      { returnDocument: 'after', runValidators: true, session },
    );
    if (!updated) {
      throw new ApiError(409, 'TASK_VERSION_CONFLICT', 'Task has changed; reload before saving');
    }

    if (assigneeChanged) {
      await TaskAssignment.updateMany(
        { workspaceId, taskId, status: 'active' },
        { $set: { status: 'ended', endedAt: now } },
        { session },
      );

      let createdHandover = null;
      if (handoverPayload && assigneeId) {
        const [handover] = await TaskHandover.create(
          [
            {
              workspaceId,
              taskId,
              fromUserId: current.assigneeId ?? null,
              toUserId: assigneeId,
              createdBy: userId,
              reason: handoverPayload.reason || assignmentReason || '',
              completedWork: handoverPayload.completedWork ?? '',
              pendingWork: handoverPayload.pendingWork,
              blockers: handoverPayload.blockers ?? '',
              nextAction: handoverPayload.nextAction,
              riskLevel: handoverPayload.riskLevel ?? 'standard',
              status: 'pending',
            },
          ],
          { session },
        );
        createdHandover = handover;
      }

      const [assignment] = await TaskAssignment.create(
        [
          {
            workspaceId,
            taskId,
            priorAssigneeId: current.assigneeId ?? null,
            assigneeId: assigneeId ?? null,
            assignedBy: userId,
            reason: assignmentReason || (assigneeId ? 'Task reassigned' : 'Task unassigned'),
            taskVersion: updated.version,
            status: assigneeId ? 'active' : 'ended',
            startedAt: now,
            endedAt: assigneeId ? null : now,
            handoverId: createdHandover?._id ?? null,
          },
        ],
        { session },
      );
      if (createdHandover) {
        createdHandover.assignmentId = assignment._id;
        await createdHandover.save({ session });
      }
    }

    await TaskActivity.create(
      [
        {
          workspaceId,
          taskId,
          actorId: userId,
          action,
          changes: activityChanges(current, updated, Object.keys(updates)),
        },
      ],
      { session },
    );
    return updated;
  });
}

export async function updateTaskFields({ workspaceId, taskId, userId, role, ifMatch, body }) {
  if (!canWorkOnTasks(role)) {
    throw new ApiError(403, 'FORBIDDEN', 'This workspace role cannot edit task details');
  }
  const current = await getAccessibleTask({ workspaceId, taskId, userId, role });
  if (!canManageTasks(role) && !current.createdBy.equals(userId)) {
    throw new ApiError(403, 'FORBIDDEN', 'Only the task creator or a workspace administrator can edit task details');
  }
  if (
    !canManageTasks(role) &&
    body.assigneeId !== undefined &&
    body.assigneeId &&
    String(body.assigneeId) !== String(userId)
  ) {
    throw new ApiError(403, 'FORBIDDEN', 'Only a manager can assign tasks to another member');
  }
  return updateTask({
    workspaceId,
    taskId,
    userId,
    role,
    version: parseIfMatch(ifMatch, 'task', taskId),
    updates: body,
    action: 'task.updated',
  });
}

export async function updateTaskStatus({ workspaceId, taskId, userId, role, ifMatch, status }) {
  if (!canWorkOnTasks(role)) {
    throw new ApiError(403, 'FORBIDDEN', 'This workspace role cannot update task status');
  }
  const current = await getAccessibleTask({ workspaceId, taskId, userId, role });
  if (
    !canManageTasks(role) &&
    !current.createdBy.equals(userId) &&
    !current.assigneeId?.equals(userId)
  ) {
    throw new ApiError(403, 'FORBIDDEN', 'Only the task creator, assignee, or a workspace administrator can change status');
  }
  return updateTask({
    workspaceId,
    taskId,
    userId,
    role,
    version: parseIfMatch(ifMatch, 'task', taskId),
    updates: { status },
    action: 'task.status_changed',
  });
}

export async function updateTaskAssignee({
  workspaceId,
  taskId,
  userId,
  role,
  ifMatch,
  assigneeId,
  reason = '',
  requireHandover = false,
  handover = null,
}) {
  if (!canAssignTasks(role)) {
    throw new ApiError(403, 'FORBIDDEN', 'Only an authorized manager or workspace administrator can reassign tasks');
  }
  await getAccessibleTask({ workspaceId, taskId, userId, role });
  return updateTask({
    workspaceId,
    taskId,
    userId,
    role,
    version: parseIfMatch(ifMatch, 'task', taskId),
    updates: { assigneeId },
    action: 'task.assignee_changed',
    assignmentReason: reason,
    requireHandover,
    handoverPayload: handover,
  });
}

export async function archiveTask({ workspaceId, taskId, userId, role, ifMatch }) {
  if (!canWorkOnTasks(role)) {
    throw new ApiError(403, 'FORBIDDEN', 'This workspace role cannot archive tasks');
  }
  const current = await getAccessibleTask({ workspaceId, taskId, userId, role });
  if (!canManageTasks(role) && !current.createdBy.equals(userId)) {
    throw new ApiError(403, 'FORBIDDEN', 'Only the task creator or a workspace administrator can archive this task');
  }
  const version = parseIfMatch(ifMatch, 'task', taskId);
  return withTransaction(async (session) => {
    const now = new Date();
    const task = await Task.findOneAndUpdate(
      { _id: taskId, workspaceId, version },
      { $set: { archivedAt: now }, $inc: { version: 1 } },
      { returnDocument: 'after', session },
    );
    if (!task) {
      throw new ApiError(409, 'TASK_VERSION_CONFLICT', 'Task has changed; reload before saving');
    }
    await TaskAssignment.updateMany(
      { workspaceId, taskId, status: 'active' },
      { $set: { status: 'ended', endedAt: now } },
      { session },
    );
    await TaskActivity.create(
      [{ workspaceId, taskId, actorId: userId, action: 'task.archived' }],
      { session },
    );
    return task;
  });
}

export async function getTaskActivity({ workspaceId, taskId, userId, role }) {
  await getAccessibleTask({ workspaceId, taskId, userId, role });
  return TaskActivity.find({ workspaceId, taskId })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
}
