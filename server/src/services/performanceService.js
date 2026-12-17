import mongoose from 'mongoose';
import { ApiError } from '../lib/ApiError.js';
import { withTransaction } from '../lib/withTransaction.js';
import { AuditEvent } from '../models/AuditEvent.js';
import { LeaveRequest } from '../models/LeaveRequest.js';
import { Membership } from '../models/Membership.js';
import { PerformanceFeedback } from '../models/PerformanceFeedback.js';
import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';
import { TaskAssignment } from '../models/TaskAssignment.js';
import { TaskHandover } from '../models/TaskHandover.js';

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

function utcDayStart(value) {
  return new Date(Date.UTC(
    value.getUTCFullYear(),
    value.getUTCMonth(),
    value.getUTCDate(),
  ));
}

function utcDayEnd(value) {
  return new Date(Date.UTC(
    value.getUTCFullYear(),
    value.getUTCMonth(),
    value.getUTCDate(),
    23,
    59,
    59,
    999,
  ));
}

function addUtcDays(date, days) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

function countOverlapDays(leave, fromDayStart, toDayStart) {
  if (leave.leaveType === 'half_day') {
    const day = utcDayStart(leave.startDate);
    return day >= fromDayStart && day <= toDayStart ? 0.5 : 0;
  }
  const start = utcDayStart(leave.startDate) > fromDayStart ? utcDayStart(leave.startDate) : fromDayStart;
  const end = utcDayStart(leave.endDate) < toDayStart ? utcDayStart(leave.endDate) : toDayStart;
  if (end < start) return 0;
  return Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1;
}

export async function getPerformanceIndicators({ workspaceId, actorId, role, query }) {
  const now = new Date();
  const todayStart = utcDayStart(now);
  const dueSoonEnd = addUtcDays(todayStart, 7);
  const defaultFrom = addUtcDays(todayStart, -29);
  const from = query.from ? new Date(`${query.from}T00:00:00.000Z`) : defaultFrom;
  const to = query.to ? new Date(`${query.to}T23:59:59.999Z`) : utcDayEnd(todayStart);
  if (from > to || to.getTime() - from.getTime() > 366 * 24 * 60 * 60 * 1000) {
    throw new ApiError(400, 'INVALID_DATE_RANGE', 'Performance date range must be valid and no longer than 365 days');
  }

  let memberships;
  if (query.memberId) {
    const membership = await getSubjectMembership(workspaceId, query.memberId);
    assertCanReadFeedback({ actorId, role, membership });
    memberships = [await Membership.findById(membership._id).populate('userId', 'name disabledAt').lean()];
  } else if (isWorkspaceAdmin(role)) {
    memberships = await Membership.find({ workspaceId })
      .populate('userId', 'name disabledAt')
      .limit(100)
      .lean();
  } else if (role === 'manager') {
    memberships = await Membership.find({ workspaceId, managerId: actorId, role: 'employee' })
      .populate('userId', 'name disabledAt')
      .limit(100)
      .lean();
  } else {
    memberships = await Membership.find({ workspaceId, userId: actorId })
      .populate('userId', 'name disabledAt')
      .limit(1)
      .lean();
  }

  memberships = memberships
    .filter((item) => item?.userId)
    .sort((left, right) => (
      (left.userId.name ?? '').localeCompare(right.userId.name ?? '')
      || String(left.userId._id).localeCompare(String(right.userId._id))
    ));

  const targetIds = memberships.map((item) => item.userId._id);
  const fromDayStart = utcDayStart(from);
  const toDayStart = utcDayStart(to);

  const [
    openTasks,
    completedInPeriodTasks,
    legacyCompletedTasks,
    reassignmentsIn,
    reassignmentsOut,
    openHandovers,
    approvedLeaves,
  ] = targetIds.length === 0
    ? [[], [], [], [], [], [], []]
    : await Promise.all([
      Task.find({
        workspaceId,
        archivedAt: null,
        status: { $ne: 'completed' },
        assigneeId: { $in: targetIds },
      })
        .select('assigneeId dueDate')
        .lean(),
      Task.find({
        workspaceId,
        archivedAt: null,
        status: 'completed',
        completedAt: { $gte: from, $lte: to },
        $or: [
          { completedBy: { $in: targetIds } },
          { completedBy: null, assigneeId: { $in: targetIds } },
        ],
      })
        .select('assigneeId completedBy completedAt dueDate')
        .lean(),
      Task.find({
        workspaceId,
        archivedAt: null,
        status: 'completed',
        completedAt: null,
        assigneeId: { $in: targetIds },
      })
        .select('assigneeId')
        .lean(),
      TaskAssignment.find({
        workspaceId,
        assigneeId: { $in: targetIds },
        priorAssigneeId: { $ne: null },
        startedAt: { $gte: from, $lte: to },
      })
        .select('assigneeId')
        .lean(),
      TaskAssignment.find({
        workspaceId,
        priorAssigneeId: { $in: targetIds },
        startedAt: { $gte: from, $lte: to },
      })
        .select('priorAssigneeId')
        .lean(),
      TaskHandover.find({
        workspaceId,
        toUserId: { $in: targetIds },
        status: { $in: ['pending', 'clarification_requested'] },
      })
        .select('toUserId status')
        .lean(),
      LeaveRequest.find({
        workspaceId,
        employeeId: { $in: targetIds },
        status: 'approved',
        startDate: { $lte: toDayStart },
        endDate: { $gte: fromDayStart },
      })
        .select('employeeId leaveType startDate endDate')
        .lean(),
    ]);

  if (
    isWorkspaceAdmin(role)
    && targetIds.some((id) => String(id) !== String(actorId))
  ) {
    await AuditEvent.create({
      actorId,
      workspaceId,
      targetId: query.memberId ?? null,
      action: 'performance.indicators_read',
    });
  }

  const indicators = memberships.map((membership) => {
    const memberId = String(membership.userId._id);
    const memberOpen = openTasks.filter((task) => String(task.assigneeId) === memberId);
    const overdueCount = memberOpen.filter((task) => task.dueDate && task.dueDate < todayStart).length;
    const dueSoonCount = memberOpen.filter(
      (task) => task.dueDate && task.dueDate >= todayStart && task.dueDate < dueSoonEnd,
    ).length;

    const memberCompleted = completedInPeriodTasks.filter((task) => {
      const ownerId = task.completedBy ?? task.assigneeId;
      return ownerId && String(ownerId) === memberId;
    });
    const completedWithDueDate = memberCompleted.filter((task) => task.dueDate != null);
    const onTimeNumerator = completedWithDueDate.filter(
      (task) => task.completedAt <= utcDayEnd(task.dueDate),
    ).length;
    const onTimeDenominator = completedWithDueDate.length;

    const legacyCompletedWithoutTimestamp = legacyCompletedTasks.filter(
      (task) => String(task.assigneeId) === memberId,
    ).length;

    const reassignedInCount = reassignmentsIn.filter(
      (item) => String(item.assigneeId) === memberId,
    ).length;
    const reassignedOutCount = reassignmentsOut.filter(
      (item) => String(item.priorAssigneeId) === memberId,
    ).length;

    const memberHandovers = openHandovers.filter((item) => String(item.toUserId) === memberId);
    const approvedLeaveDays = approvedLeaves
      .filter((leave) => String(leave.employeeId) === memberId)
      .reduce((sum, leave) => sum + countOverlapDays(leave, fromDayStart, toDayStart), 0);

    return {
      memberId,
      name: membership.userId.name,
      role: membership.role,
      jobTitle: membership.jobTitle ?? '',
      active: !membership.userId.disabledAt,
      current: {
        openTasks: memberOpen.length,
        overdueTasks: overdueCount,
        dueSoonTasks: dueSoonCount,
        pendingHandovers: memberHandovers.length,
      },
      period: {
        completedTasks: memberCompleted.length,
        onTimeCompletion: {
          numerator: onTimeNumerator,
          denominator: onTimeDenominator,
          ratePercent: onTimeDenominator > 0
            ? Math.round((onTimeNumerator / onTimeDenominator) * 100)
            : null,
        },
        reassignedInCount,
        reassignedOutCount,
        approvedLeaveDays,
        legacyCompletedWithoutTimestamp,
      },
    };
  });

  return {
    data: indicators,
    period: { from: from.toISOString(), to: to.toISOString() },
    limitations: [
      'Contextual indicators are not an automated score or employee ranking.',
      'Completed-task and on-time counts reflect only tasks completed after completion timestamps were enabled.',
      'Task complexity, external blockers, and unrecorded effort estimates are not captured here.',
    ],
  };
}
