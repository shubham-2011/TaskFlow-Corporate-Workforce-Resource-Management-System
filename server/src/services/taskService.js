import mongoose from 'mongoose';
import { ApiError } from '../lib/ApiError.js';
import { withTransaction } from '../lib/withTransaction.js';
import { Membership } from '../models/Membership.js';
import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';
import { TaskActivity } from '../models/TaskActivity.js';
import { parseIfMatch } from '../lib/versionHeader.js';

const canManageTasks = (role) => ['super_admin', 'owner', 'manager'].includes(role);

async function getAccessibleTask({ workspaceId, taskId, userId, role }) {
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

async function validateAssignee({ workspaceId, assigneeId, project, session }) {
  if (!assigneeId) return;
  const membership = await Membership.exists({ workspaceId, userId: assigneeId }).session(session);
  if (!membership) {
    throw new ApiError(400, 'ASSIGNEE_NOT_IN_WORKSPACE', 'Assignee must belong to this workspace');
  }
  if (project && !project.memberIds.some((id) => id.equals(assigneeId))) {
    throw new ApiError(400, 'ASSIGNEE_NOT_IN_PROJECT', 'Assignee must be a member of this project');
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
    await validateAssignee({ workspaceId, assigneeId: body.assigneeId, project, session });

    const [task] = await Task.create(
      [
        {
          ...body,
          workspaceId,
          createdBy: userId,
        },
      ],
      { session },
    );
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

async function updateTask({ workspaceId, taskId, userId, role, version, updates, action }) {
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
    await validateAssignee({ workspaceId, assigneeId, project, session });

    const updated = await Task.findOneAndUpdate(
      { _id: taskId, workspaceId, version },
      { $set: updates, $inc: { version: 1 } },
      { returnDocument: 'after', runValidators: true, session },
    );
    if (!updated) {
      throw new ApiError(409, 'TASK_VERSION_CONFLICT', 'Task has changed; reload before saving');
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
  const current = await getAccessibleTask({ workspaceId, taskId, userId, role });
  if (!canManageTasks(role) && !current.createdBy.equals(userId)) {
    throw new ApiError(403, 'FORBIDDEN', 'Only the task creator or a manager can edit task details');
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
  const current = await getAccessibleTask({ workspaceId, taskId, userId, role });
  if (
    !canManageTasks(role) &&
    !current.createdBy.equals(userId) &&
    !current.assigneeId?.equals(userId)
  ) {
    throw new ApiError(403, 'FORBIDDEN', 'Only the task creator, assignee, or a manager can change status');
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

export async function updateTaskAssignee({ workspaceId, taskId, userId, role, ifMatch, assigneeId }) {
  if (!canManageTasks(role)) {
    throw new ApiError(403, 'FORBIDDEN', 'Only a manager can reassign tasks');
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
  });
}

export async function archiveTask({ workspaceId, taskId, userId, role, ifMatch }) {
  const current = await getAccessibleTask({ workspaceId, taskId, userId, role });
  if (!canManageTasks(role) && !current.createdBy.equals(userId)) {
    throw new ApiError(403, 'FORBIDDEN', 'Only the task creator or a manager can archive this task');
  }
  const version = parseIfMatch(ifMatch, 'task', taskId);
  return withTransaction(async (session) => {
    const task = await Task.findOneAndUpdate(
      { _id: taskId, workspaceId, version },
      { $set: { archivedAt: new Date() }, $inc: { version: 1 } },
      { returnDocument: 'after', session },
    );
    if (!task) {
      throw new ApiError(409, 'TASK_VERSION_CONFLICT', 'Task has changed; reload before saving');
    }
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
