import mongoose from 'mongoose';
import { ApiError } from '../lib/ApiError.js';
import { withTransaction } from '../lib/withTransaction.js';
import { AuditEvent } from '../models/AuditEvent.js';
import { Membership } from '../models/Membership.js';
import { PerformanceFeedback } from '../models/PerformanceFeedback.js';
import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';

const isWorkspaceAdmin = (role) => ['super_admin', 'owner'].includes(role);

async function getSubjectMembership(workspaceId, employeeId, session) {
  if (!mongoose.isValidObjectId(employeeId)) {
    throw new ApiError(404, 'MEMBER_NOT_FOUND', 'Workspace member was not found');
  }
  const membership = await Membership.findOne({ workspaceId, userId: employeeId }).session(session);
  if (!membership) throw new ApiError(404, 'MEMBER_NOT_FOUND', 'Workspace member was not found');
  return membership;
}

function assertCanReadFeedback({ actorId, role, membership }) {
  if (String(actorId) === String(membership.userId)) return;
  if (isWorkspaceAdmin(role)) return;
  if (role === 'manager' && String(membership.managerId) === String(actorId)) return;
  throw new ApiError(403, 'FORBIDDEN', 'You cannot access this employee feedback');
}

export async function listMemberFeedback({
  workspaceId,
  employeeId,
  actorId,
  role,
  query,
}) {
  const membership = await getSubjectMembership(workspaceId, employeeId);
  assertCanReadFeedback({ actorId, role, membership });

  const now = new Date();
  const defaultFrom = new Date(now);
  defaultFrom.setUTCDate(defaultFrom.getUTCDate() - 364);
  const from = query.from ? new Date(`${query.from}T00:00:00.000Z`) : defaultFrom;
  const to = query.to ? new Date(`${query.to}T23:59:59.999Z`) : now;
  if (from > to || to.getTime() - from.getTime() > 366 * 24 * 60 * 60 * 1000) {
    throw new ApiError(400, 'INVALID_DATE_RANGE', 'Feedback date range must be valid and no longer than 365 days');
  }

  const match = {
    workspaceId: new mongoose.Types.ObjectId(workspaceId),
    employeeId: membership.userId,
    createdAt: { $gte: from, $lte: to },
  };
  const [data, total, aggregate] = await Promise.all([
    PerformanceFeedback.find(match)
      .populate('authorId', 'name')
      .populate('taskId', 'title')
      .populate('projectId', 'name')
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    PerformanceFeedback.countDocuments(match),
    PerformanceFeedback.aggregate([
      { $match: match },
      { $group: { _id: null, count: { $sum: 1 }, averageRating: { $avg: '$rating' } } },
    ]),
  ]);
  if (isWorkspaceAdmin(role) && String(actorId) !== String(membership.userId)) {
    await AuditEvent.create({
      actorId,
      workspaceId,
      targetId: membership.userId,
      action: 'performance.feedback_read',
    });
  }

  const summary = aggregate[0]
    ? {
      count: aggregate[0].count,
      averageRating: Math.round(aggregate[0].averageRating * 10) / 10,
    }
    : { count: 0, averageRating: null };
  return {
    data,
    summary,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
    period: { from: from.toISOString(), to: to.toISOString() },
  };
}

export async function createMemberFeedback({
  workspaceId,
  employeeId,
  actorId,
  role,
  body,
}) {
  return withTransaction(async (session) => {
    const membership = await getSubjectMembership(workspaceId, employeeId, session);
    if (isWorkspaceAdmin(role)) {
      if (!body.reason) {
        throw new ApiError(400, 'ADMIN_REASON_REQUIRED', 'A reason is required for workspace-admin feedback');
      }
    } else if (
      role !== 'manager'
      || String(membership.managerId) !== String(actorId)
      || membership.role !== 'employee'
    ) {
      throw new ApiError(403, 'FORBIDDEN', 'Managers can only give feedback to their direct employee reports');
    }

    let taskId = body.taskId ?? null;
    let projectId = body.projectId ?? null;
    if (taskId) {
      const task = await Task.findOne({ _id: taskId, workspaceId }).session(session);
      if (!task) throw new ApiError(404, 'TASK_NOT_FOUND', 'Related task was not found');
      if (
        !task.assigneeId?.equals(membership.userId)
        && !task.createdBy.equals(membership.userId)
      ) {
        throw new ApiError(400, 'TASK_NOT_RELATED_TO_EMPLOYEE', 'Related task must belong to this employee');
      }
      if (projectId && String(projectId) !== String(task.projectId ?? '')) {
        throw new ApiError(400, 'PROJECT_TASK_MISMATCH', 'Related project does not match the task');
      }
      projectId = task.projectId ?? projectId;
    }
    if (projectId) {
      const project = await Project.findOne({ _id: projectId, workspaceId })
        .select('memberIds')
        .session(session);
      if (!project) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Related project was not found');
      if (!project.memberIds.some((id) => id.equals(membership.userId))) {
        throw new ApiError(400, 'PROJECT_NOT_RELATED_TO_EMPLOYEE', 'Related project must include this employee');
      }
      if (
        role === 'manager'
        && !project.memberIds.some((id) => id.equals(actorId))
      ) {
        throw new ApiError(403, 'FORBIDDEN', 'Managers can only reference projects they belong to');
      }
    }

    const [feedback] = await PerformanceFeedback.create(
      [{
        workspaceId,
        employeeId: membership.userId,
        authorId: actorId,
        taskId,
        projectId,
        category: body.category,
        rating: body.rating,
        evidence: body.evidence,
        expectation: body.expectation,
        impact: body.impact,
        nextAction: body.nextAction,
        reviewAt: body.reviewAt ?? null,
        adminReason: isWorkspaceAdmin(role) ? body.reason : null,
      }],
      { session },
    );
    await AuditEvent.create([{
      actorId,
      workspaceId,
      targetId: membership.userId,
      action: 'performance.feedback_created',
    }], { session });
    return feedback;
  });
}

export async function respondToFeedback({ workspaceId, feedbackId, actorId, message }) {
  if (!mongoose.isValidObjectId(feedbackId)) {
    throw new ApiError(404, 'FEEDBACK_NOT_FOUND', 'Feedback was not found');
  }
  return withTransaction(async (session) => {
    const feedback = await PerformanceFeedback.findOneAndUpdate(
      { _id: feedbackId, workspaceId, employeeId: actorId },
      { $push: { responses: { authorId: actorId, message, createdAt: new Date() } } },
      { returnDocument: 'after', runValidators: true, session },
    );
    if (!feedback) throw new ApiError(404, 'FEEDBACK_NOT_FOUND', 'Feedback was not found');
    await AuditEvent.create([{
      actorId,
      workspaceId,
      targetId: feedback.employeeId,
      action: 'performance.feedback_responded',
    }], { session });
    return feedback;
  });
}
