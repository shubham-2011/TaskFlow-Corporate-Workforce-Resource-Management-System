import { parseIfMatch, setVersionEtag } from '../lib/versionHeader.js';
import {
  archiveProject,
  createProject,
  getProject,
  listProjectTasks,
  listProjects,
  updateProject,
} from '../services/projectService.js';

function pagination(page, limit, total) {
  return {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
  };
}

export async function listProjectsController(req, res, next) {
  try {
    const result = await listProjects({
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

export async function getProjectController(req, res, next) {
  try {
    const project = await getProject({
      workspaceId: req.params.workspaceId,
      projectId: req.params.projectId,
      userId: req.auth.userId,
      role: req.membership.role,
    });
    setVersionEtag(res, 'project', project._id, project.version);
    return res.json({ data: project });
  } catch (error) {
    return next(error);
  }
}

export async function createProjectController(req, res, next) {
  try {
    const project = await createProject({
      workspaceId: req.params.workspaceId,
      userId: req.auth.userId,
      body: req.validatedBody,
    });
    setVersionEtag(res, 'project', project._id, project.version);
    return res.status(201).json({ data: project });
  } catch (error) {
    return next(error);
  }
}

export async function updateProjectController(req, res, next) {
  try {
    const project = await updateProject({
      workspaceId: req.params.workspaceId,
      projectId: req.params.projectId,
      userId: req.auth.userId,
      role: req.membership.role,
      version: parseIfMatch(req.get('If-Match'), 'project', req.params.projectId),
      body: req.validatedBody,
    });
    setVersionEtag(res, 'project', project._id, project.version);
    return res.json({ data: project });
  } catch (error) {
    return next(error);
  }
}

export async function archiveProjectController(req, res, next) {
  try {
    const project = await archiveProject({
      workspaceId: req.params.workspaceId,
      projectId: req.params.projectId,
      userId: req.auth.userId,
      role: req.membership.role,
      version: parseIfMatch(req.get('If-Match'), 'project', req.params.projectId),
    });
    setVersionEtag(res, 'project', project._id, project.version);
    return res.json({ data: project });
  } catch (error) {
    return next(error);
  }
}

export async function listProjectTasksController(req, res, next) {
  try {
    const result = await listProjectTasks({
      workspaceId: req.params.workspaceId,
      projectId: req.params.projectId,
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
