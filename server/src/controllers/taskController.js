import { setVersionEtag } from '../lib/versionHeader.js';
import {
  archiveTask,
  createTask,
  getTask,
  getTaskActivity,
  listTasks,
  updateTaskAssignee,
  updateTaskFields,
  updateTaskStatus,
} from '../services/taskService.js';

function pagination(page, limit, total) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

export async function listTasksController(req, res, next) {
  try {
    const result = await listTasks({
      workspaceId: req.params.workspaceId,
      userId: req.auth.userId,
      role: req.membership.role,
      filters: req.validatedQuery,
    });
    return res.json({
      data: result.data,
      pagination: pagination(req.validatedQuery.page, req.validatedQuery.limit, result.total),
    });
  } catch (error) {
    return next(error);
  }
}

export async function getTaskController(req, res, next) {
  try {
    const task = await getTask({
      workspaceId: req.params.workspaceId,
      taskId: req.params.taskId,
      userId: req.auth.userId,
      role: req.membership.role,
    });
    setVersionEtag(res, 'task', task._id, task.version);
    return res.json({ data: task });
  } catch (error) {
    return next(error);
  }
}

export async function createTaskController(req, res, next) {
  try {
    const task = await createTask({
      workspaceId: req.params.workspaceId,
      userId: req.auth.userId,
      role: req.membership.role,
      body: req.validatedBody,
    });
    setVersionEtag(res, 'task', task._id, task.version);
    return res.status(201).json({ data: task });
  } catch (error) {
    return next(error);
  }
}

export async function updateTaskController(req, res, next) {
  try {
    const task = await updateTaskFields({
      workspaceId: req.params.workspaceId,
      taskId: req.params.taskId,
      userId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
      body: req.validatedBody,
    });
    setVersionEtag(res, 'task', task._id, task.version);
    return res.json({ data: task });
  } catch (error) {
    return next(error);
  }
}

export async function updateTaskStatusController(req, res, next) {
  try {
    const task = await updateTaskStatus({
      workspaceId: req.params.workspaceId,
      taskId: req.params.taskId,
      userId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
      status: req.validatedBody.status,
    });
    setVersionEtag(res, 'task', task._id, task.version);
    return res.json({ data: task });
  } catch (error) {
    return next(error);
  }
}

export async function updateTaskAssigneeController(req, res, next) {
  try {
    const task = await updateTaskAssignee({
      workspaceId: req.params.workspaceId,
      taskId: req.params.taskId,
      userId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
      assigneeId: req.validatedBody.assigneeId,
      reason: req.validatedBody.reason,
      requireHandover: req.validatedBody.requireHandover,
      handover: req.validatedBody.handover,
    });
    setVersionEtag(res, 'task', task._id, task.version);
    return res.json({ data: task });
  } catch (error) {
    return next(error);
  }
}

export async function archiveTaskController(req, res, next) {
  try {
    const task = await archiveTask({
      workspaceId: req.params.workspaceId,
      taskId: req.params.taskId,
      userId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
    });
    setVersionEtag(res, 'task', task._id, task.version);
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
}

export async function getTaskActivityController(req, res, next) {
  try {
    const data = await getTaskActivity({
      workspaceId: req.params.workspaceId,
      taskId: req.params.taskId,
      userId: req.auth.userId,
      role: req.membership.role,
    });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}
