import mongoose from 'mongoose';
import { ApiError } from '../lib/ApiError.js';
import { withTransaction } from '../lib/withTransaction.js';
import { AuditEvent } from '../models/AuditEvent.js';
import { Membership } from '../models/Membership.js';
import { Project } from '../models/Project.js';
import { listTasks } from './taskService.js';

const canManageProjects = (role) => ['super_admin', 'owner', 'manager'].includes(role);

function assertCanManage(role) {
  if (!canManageProjects(role)) {
    throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to manage projects');
  }
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function assertWorkspaceUsers(workspaceId, userIds, session) {
  const uniqueIds = [...new Set(userIds.map(String))];
  if (uniqueIds.length === 0) return uniqueIds;

  const count = await Membership.countDocuments({
    workspaceId,
    userId: { $in: uniqueIds },
  }).session(session);
  if (count !== uniqueIds.length) {
    throw new ApiError(400, 'MEMBER_NOT_IN_WORKSPACE', 'All project members must belong to this workspace');
  }
  return uniqueIds;
}

async function assertProjectManager(workspaceId, managerId, session) {
  const membership = await Membership.findOne({
    workspaceId,
    userId: managerId,
    role: { $in: ['super_admin', 'owner', 'manager'] },
  })
    .select('_id')
    .session(session);
  if (!membership) {
    throw new ApiError(400, 'INVALID_PROJECT_MANAGER', 'Project manager must have a manager role in this workspace');
  }
}

export async function listProjects({
  workspaceId,
  userId,
  role,
  filters,
}) {
  const query = { workspaceId, status: filters.status };
  if (!canManageProjects(role)) query.memberIds = userId;
  if (filters.search) query.name = new RegExp(escapeRegex(filters.search), 'i');

  const sortDirection = filters.sortOrder === 'asc' ? 1 : -1;
  const [data, total] = await Promise.all([
    Project.find(query)
      .sort({ [filters.sortBy]: sortDirection, _id: 1 })
      .skip((filters.page - 1) * filters.limit)
      .limit(filters.limit)
      .lean(),
    Project.countDocuments(query),
  ]);
  return { data, total };
}

export async function getProject({ workspaceId, projectId, userId, role }) {
  if (!mongoose.isValidObjectId(projectId)) {
    throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project was not found');
  }
  const project = await Project.findOne({ _id: projectId, workspaceId }).lean();
  if (!project) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project was not found');
  if (!canManageProjects(role) && !project.memberIds.some((id) => id.equals(userId))) {
    throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project was not found');
  }
  return project;
}

export async function createProject({ workspaceId, userId, body }) {
  return withTransaction(async (session) => {
    const managerId = body.managerId ?? userId.toString();
    const memberIds = await assertWorkspaceUsers(
      workspaceId,
      [...body.memberIds, managerId, userId.toString()],
      session,
    );
    await assertProjectManager(workspaceId, managerId, session);
    if (body.startDate && body.dueDate && body.dueDate < body.startDate) {
      throw new ApiError(400, 'INVALID_PROJECT_DATES', 'Due date must be on or after the start date');
    }

    const [project] = await Project.create(
      [
        {
          workspaceId,
          name: body.name,
          description: body.description,
          managerId,
          memberIds,
          startDate: body.startDate ?? null,
          dueDate: body.dueDate ?? null,
          createdBy: userId,
        },
      ],
      { session },
    );
    await AuditEvent.create(
      [{ actorId: userId, workspaceId, action: 'project.created' }],
      { session },
    );
    return project;
  });
}

export async function updateProject({
  workspaceId,
  projectId,
  userId,
  role,
  version,
  body,
}) {
  assertCanManage(role);
  if (!mongoose.isValidObjectId(projectId)) {
    throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project was not found');
  }

  return withTransaction(async (session) => {
    const current = await Project.findOne({ _id: projectId, workspaceId }).session(session);
    if (!current) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project was not found');
    if (current.version !== version) {
      throw new ApiError(409, 'PROJECT_VERSION_CONFLICT', 'Project has changed; reload before saving');
    }

    const updates = { ...body };
    const managerId = updates.managerId ?? current.managerId.toString();
    if (updates.managerId) {
      await assertProjectManager(workspaceId, managerId, session);
    }
    if (updates.memberIds) {
      updates.memberIds = await assertWorkspaceUsers(
        workspaceId,
        [...updates.memberIds, managerId],
        session,
      );
    } else if (updates.managerId) {
      updates.memberIds = await assertWorkspaceUsers(
        workspaceId,
        [...current.memberIds.map(String), managerId],
        session,
      );
    }

    const startDate = updates.startDate === undefined ? current.startDate : updates.startDate;
    const dueDate = updates.dueDate === undefined ? current.dueDate : updates.dueDate;
    if (startDate && dueDate && dueDate < startDate) {
      throw new ApiError(400, 'INVALID_PROJECT_DATES', 'Due date must be on or after the start date');
    }

    const project = await Project.findOneAndUpdate(
      { _id: projectId, workspaceId, version },
      { $set: updates, $inc: { version: 1 } },
      { returnDocument: 'after', runValidators: true, session },
    );
    if (!project) {
      throw new ApiError(409, 'PROJECT_VERSION_CONFLICT', 'Project has changed; reload before saving');
    }
    await AuditEvent.create(
      [
        {
          actorId: userId,
          workspaceId,
          action: updates.status === 'archived' ? 'project.archived' : 'project.updated',
        },
      ],
      { session },
    );
    return project;
  });
}

export async function archiveProject({ workspaceId, projectId, userId, role, version }) {
  assertCanManage(role);
  if (!mongoose.isValidObjectId(projectId)) {
    throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project was not found');
  }

  return withTransaction(async (session) => {
    const project = await Project.findOneAndUpdate(
      { _id: projectId, workspaceId, version },
      { $set: { status: 'archived' }, $inc: { version: 1 } },
      { returnDocument: 'after', runValidators: true, session },
    );
    if (!project) {
      const exists = await Project.exists({ _id: projectId, workspaceId }).session(session);
      if (!exists) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project was not found');
      throw new ApiError(409, 'PROJECT_VERSION_CONFLICT', 'Project has changed; reload before saving');
    }
    await AuditEvent.create(
      [{ actorId: userId, workspaceId, action: 'project.archived' }],
      { session },
    );
    return project;
  });
}

export async function listProjectTasks({ workspaceId, projectId, userId, role, filters }) {
  const project = await getProject({ workspaceId, projectId, userId, role });
  return listTasks({
    workspaceId,
    projectId: project._id,
    userId,
    role,
    filters: { ...filters, projectId: project._id.toString() },
  });
}
