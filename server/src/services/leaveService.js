import mongoose from 'mongoose';
import { ApiError } from '../lib/ApiError.js';
import { withTransaction } from '../lib/withTransaction.js';
import { parseIfMatch } from '../lib/versionHeader.js';
import { AuditEvent } from '../models/AuditEvent.js';
import { EmployeeSkill } from '../models/EmployeeSkill.js';
import { Holiday } from '../models/Holiday.js';
import { LeaveEvent } from '../models/LeaveEvent.js';
import { LeaveRequest } from '../models/LeaveRequest.js';
import { Membership } from '../models/Membership.js';
import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';
import { User } from '../models/User.js';
import { WorkSchedule } from '../models/WorkSchedule.js';
import { computeAvailabilityWindow } from './capacityService.js';
import { enqueueNotifications } from './notificationOutboxService.js';
import {
  claimActiveDelegation,
  findActiveDelegation,
  getActiveDelegateIds,
  getActiveDelegatorIds,
} from './approvalDelegationService.js';

const APPROVER_ROLES = ['super_admin', 'owner', 'manager'];
const TASK_WORKER_ROLES = ['super_admin', 'owner', 'employee'];

function utcDayStart(value) {
  return new Date(Date.UTC(
    value.getUTCFullYear(),
    value.getUTCMonth(),
    value.getUTCDate(),
  ));
}

function addUtcDays(date, days) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

async function getLeaveCoverCandidates({ workspaceId, userId, role, request, tasks }) {
  if (!['manager', 'super_admin', 'owner'].includes(role)) return new Map();

  const membershipQuery = role === 'manager'
    ? { workspaceId, managerId: userId, role: 'employee' }
    : { workspaceId, role: { $in: TASK_WORKER_ROLES }, userId: { $ne: request.employeeId } };
  const memberships = await Membership.find(membershipQuery)
    .select('userId role')
    .lean();
  if (memberships.length === 0) return new Map();

  const userIds = memberships.map((membership) => membership.userId);
  const windowStart = utcDayStart(new Date());
  const windowEnd = utcDayStart(request.endDate) > windowStart ? utcDayStart(request.endDate) : addUtcDays(windowStart, 7);
  const [activeUsers, workloadTasks, approvedLeaves, projects, schedules, holidays, candidateSkills, windowLeaves] = await Promise.all([
    User.find({ _id: { $in: userIds }, disabledAt: null })
      .select('name')
      .lean(),
    Task.find({
      workspaceId,
      assigneeId: { $in: userIds },
      archivedAt: null,
      status: { $ne: 'completed' },
    })
      .select('assigneeId dueDate estimateHours remainingEstimateHours')
      .lean(),
    LeaveRequest.find({
      workspaceId,
      employeeId: { $in: userIds },
      status: 'approved',
      startDate: { $lte: request.endDate },
      endDate: { $gte: request.startDate },
    })
      .select('employeeId')
      .lean(),
    Project.find({
      workspaceId,
      _id: { $in: tasks.map((task) => task.projectId).filter(Boolean) },
    })
      .select('memberIds')
      .lean(),
    WorkSchedule.find({ workspaceId, $or: [{ userId: null }, { userId: { $in: userIds } }] }).lean(),
    Holiday.find({ workspaceId, date: { $gte: windowStart, $lte: windowEnd } }).lean(),
    EmployeeSkill.find({ workspaceId, userId: { $in: userIds } }).lean(),
    LeaveRequest.find({
      workspaceId,
      employeeId: { $in: userIds },
      status: 'approved',
      startDate: { $lte: windowEnd },
      endDate: { $gte: windowStart },
    })
      .select('employeeId leaveType startDate endDate')
      .lean(),
  ]);
  const activeUsersById = new Map(activeUsers.map((user) => [String(user._id), user]));
  const unavailableIds = new Set(approvedLeaves.map((leave) => String(leave.employeeId)));
  const projectMembersById = new Map(projects.map((project) => [
    String(project._id),
    new Set(project.memberIds.map(String)),
  ]));
  const defaultSchedule = schedules.find((item) => item.userId === null) ?? null;
  const scheduleByUserId = new Map(
    schedules.filter((item) => item.userId !== null).map((item) => [String(item.userId), item]),
  );
  const holidayDateSet = new Set(holidays.map((item) => item.date.toISOString().slice(0, 10)));
  const skillsByUserId = new Map(
    candidateSkills.map((item) => [
      String(item.userId),
      new Set((item.skills ?? []).map((skill) => skill.name.toLowerCase())),
    ]),
  );
  const today = utcDayStart(new Date());
  const dueSoonEnd = addUtcDays(today, 7);
  const workloadByUserId = new Map();

  for (const membership of memberships) {
    const userIdString = String(membership.userId);
    if (!activeUsersById.has(userIdString) || unavailableIds.has(userIdString)) continue;
    const schedule = scheduleByUserId.get(userIdString) ?? defaultSchedule;
    const userWindowLeaves = windowLeaves.filter((leave) => String(leave.employeeId) === userIdString);
    const availability = computeAvailabilityWindow({
      schedule,
      holidayDateSet,
      approvedLeaves: userWindowLeaves,
      fromDayStart: windowStart,
      toDayStart: windowEnd,
    });
    workloadByUserId.set(userIdString, {
      userId: userIdString,
      name: activeUsersById.get(userIdString).name,
      role: membership.role,
      openTasks: 0,
      overdueTasks: 0,
      dueSoonTasks: 0,
      assignedHours: 0,
      missingEstimateCount: 0,
      scheduleConfigured: Boolean(schedule),
      availableHours: availability.availableHours,
    });
  }

  for (const task of workloadTasks) {
    const workload = workloadByUserId.get(String(task.assigneeId));
    if (!workload) continue;
    workload.openTasks += 1;
    if (task.dueDate && task.dueDate < today) workload.overdueTasks += 1;
    else if (task.dueDate && task.dueDate < dueSoonEnd) workload.dueSoonTasks += 1;
    const effort = task.remainingEstimateHours ?? task.estimateHours;
    if (effort == null) workload.missingEstimateCount += 1;
    else workload.assignedHours += effort;
  }

  const candidatesByTaskId = new Map();
  for (const task of tasks) {
    const projectMembers = task.projectId
      ? projectMembersById.get(String(task.projectId)) ?? new Set()
      : null;
    const taskAssigneeId = String(task.assigneeId);
    const proposedHours = task.remainingEstimateHours ?? task.estimateHours ?? null;
    const requiredSkills = (task.requiredSkills ?? []).map((skill) => skill.toLowerCase());
    const candidates = [...workloadByUserId.values()]
      .filter((candidate) => (
        candidate.userId !== taskAssigneeId
        && (!projectMembers || projectMembers.has(candidate.userId))
      ))
      .map((candidate) => {
        const loadPoints = candidate.openTasks
          + (2 * candidate.overdueTasks)
          + candidate.dueSoonTasks;
        const heuristicFit = Math.max(0, 100 - (5 * loadPoints));

        const candidateSkillSet = skillsByUserId.get(candidate.userId) ?? new Set();
        const skillMatch = requiredSkills.length === 0
          ? 100
          : Math.round(
            (requiredSkills.filter((skill) => candidateSkillSet.has(skill)).length / requiredSkills.length) * 100,
          );
        const deadlineFit = Math.max(0, Math.min(100, 100 - (25 * candidate.overdueTasks) - (10 * candidate.dueSoonTasks)));
        const projectFamiliarity = projectMembers ? 100 : 50;

        const hasSufficientCapacityData = candidate.scheduleConfigured
          && candidate.availableHours > 0
          && proposedHours != null
          && candidate.missingEstimateCount === 0;
        const capacityFit = hasSufficientCapacityData
          ? Math.max(
            0,
            Math.min(
              100,
              Math.round(
                (100 * (candidate.availableHours - (candidate.assignedHours + proposedHours)))
                  / candidate.availableHours,
              ),
            ),
          )
          : null;
        const capacityRecommendationFit = capacityFit != null
          ? Math.round(
            (0.35 * skillMatch)
              + (0.30 * capacityFit)
              + (0.20 * deadlineFit)
              + (0.15 * projectFamiliarity),
          )
          : null;

        return {
          userId: candidate.userId,
          name: candidate.name,
          role: candidate.role,
          openTasks: candidate.openTasks,
          overdueTasks: candidate.overdueTasks,
          dueSoonTasks: candidate.dueSoonTasks,
          loadPoints,
          recommendationFit: capacityRecommendationFit ?? heuristicFit,
          capacityFactors: {
            mode: capacityRecommendationFit != null ? 'capacity_aware' : 'workload_heuristic',
            dataStatus: capacityRecommendationFit != null ? 'sufficient' : 'insufficient_data',
            availableHours: candidate.availableHours,
            assignedHours: candidate.assignedHours,
            proposedHours,
            skillMatch,
            capacityFit,
            deadlineFit,
            projectFamiliarity,
          },
        };
      })
      .sort((left, right) => (
        right.recommendationFit - left.recommendationFit
        || left.overdueTasks - right.overdueTasks
        || left.openTasks - right.openTasks
        || left.userId.localeCompare(right.userId)
      ));
    candidatesByTaskId.set(String(task._id), candidates);
  }

  return candidatesByTaskId;
}

async function findApprover({ workspaceId, employeeId, membership, session }) {
  if (membership.managerId) {
    const manager = await Membership.findOne({
      workspaceId,
      userId: membership.managerId,
      role: { $in: APPROVER_ROLES },
    }).session(session);
    const activeManager =
      manager && (await User.exists({ _id: manager.userId, disabledAt: null }).session(session));
    if (!activeManager || String(manager.userId) === String(employeeId)) {
      throw new ApiError(409, 'APPROVER_UNAVAILABLE', 'Assigned manager cannot approve this request');
    }
    return manager.userId;
  }

  const candidates = await Membership.find({
    workspaceId,
    userId: { $ne: employeeId },
    role: { $in: APPROVER_ROLES },
  })
    .select('userId')
    .session(session);
  const activeCandidates = [];
  for (const candidate of candidates) {
    if (await User.exists({ _id: candidate.userId, disabledAt: null }).session(session)) {
      activeCandidates.push(candidate.userId);
    }
  }
  if (activeCandidates.length !== 1) {
    throw new ApiError(
      409,
      'APPROVER_REQUIRED',
      'Assign one active manager to this employee before submitting leave',
    );
  }
  return activeCandidates[0];
}

async function assertCanView(request, userId, role) {
  const isDirectApprover = String(request.approverId) === String(userId);
  const delegation = !isDirectApprover && role === 'manager' && request.approverId
    && request.status === 'pending'
    ? await findActiveDelegation({
      workspaceId: request.workspaceId,
      scope: 'leave',
      delegatorId: request.approverId,
      delegateId: userId,
    })
    : null;
  if (
    String(request.employeeId) !== String(userId) &&
    !isDirectApprover &&
    !delegation &&
    !(role === 'super_admin' && request.status === 'pending')
  ) {
    throw new ApiError(404, 'LEAVE_REQUEST_NOT_FOUND', 'Leave request was not found');
  }
}

function serializeEvent(event) {
  return {
    id: event._id.toString(),
    action: event.action,
    actorId: event.actorId.toString(),
    delegatedFromId: event.delegatedFromId?.toString() ?? null,
    delegationId: event.delegationId?.toString() ?? null,
    createdAt: event.createdAt,
  };
}

export async function createLeaveRequest({ workspaceId, employeeId, body }) {
  return withTransaction(async (session) => {
    const [request] = await LeaveRequest.create(
      [
        {
          workspaceId,
          employeeId,
          leaveType: body.leaveType,
          startDate: body.startDate,
          endDate: body.endDate,
          halfDayPeriod: body.halfDayPeriod ?? null,
          reason: body.reason,
        },
      ],
      { session },
    );
    await LeaveEvent.create(
      [
        {
          workspaceId,
          leaveRequestId: request._id,
          actorId: employeeId,
          action: 'created',
        },
      ],
      { session },
    );
    await AuditEvent.create(
      [{ actorId: employeeId, workspaceId, action: 'leave.created' }],
      { session },
    );
    return LeaveRequest.findById(request._id)
      .select('+reason +decisionReason')
      .session(session);
  });
}

export async function listLeaveRequests({ workspaceId, userId, role, filters }) {
  const delegatedApproverIds = role === 'manager'
    ? await getActiveDelegatorIds({ workspaceId, scope: 'leave', delegateId: userId })
    : [];
  const query = {
    workspaceId,
    $or: [
      { employeeId: userId },
      { approverId: userId },
      ...(delegatedApproverIds.length
        ? [{ approverId: { $in: delegatedApproverIds }, status: 'pending' }]
        : []),
      ...(role === 'super_admin' ? [{ status: 'pending' }] : []),
    ],
  };
  if (filters.status) query.status = filters.status;
  const [requests, total] = await Promise.all([
    LeaveRequest.find(query)
      .select('+reason +decisionReason')
      .populate('employeeId', 'name')
      .populate('approverId', 'name')
      .sort({ createdAt: -1, _id: 1 })
      .skip((filters.page - 1) * filters.limit)
      .limit(filters.limit)
      .lean(),
    LeaveRequest.countDocuments(query),
  ]);
  const data = requests.map((request) => ({
    ...request,
    employeeName: request.employeeId?.name ?? 'Former employee',
    employeeId: request.employeeId?._id?.toString() ?? request.employeeId?.toString(),
    approverName: request.approverId?.name ?? null,
    approverId: request.approverId?._id?.toString() ?? request.approverId?.toString() ?? null,
  }));
  return { data, total };
}

export async function getLeaveRequest({ workspaceId, requestId, userId, role }) {
  if (!mongoose.isValidObjectId(requestId)) {
    throw new ApiError(404, 'LEAVE_REQUEST_NOT_FOUND', 'Leave request was not found');
  }
  const request = await LeaveRequest.findOne({ _id: requestId, workspaceId })
    .select('+reason +decisionReason')
    .lean();
  if (!request) {
    throw new ApiError(404, 'LEAVE_REQUEST_NOT_FOUND', 'Leave request was not found');
  }
  await assertCanView(request, userId, role);
  return request;
}

export async function submitLeaveRequest({ workspaceId, requestId, userId, ifMatch }) {
  const version = parseIfMatch(ifMatch, 'leave', requestId);
  return withTransaction(async (session) => {
    const request = await LeaveRequest.findOne({ _id: requestId, workspaceId })
      .select('+reason +decisionReason')
      .session(session);
    if (!request || String(request.employeeId) !== String(userId)) {
      throw new ApiError(404, 'LEAVE_REQUEST_NOT_FOUND', 'Leave request was not found');
    }
    if (request.version !== version) {
      throw new ApiError(409, 'LEAVE_VERSION_CONFLICT', 'Leave request has changed; reload before submitting');
    }
    if (request.status !== 'draft') {
      throw new ApiError(409, 'LEAVE_STATE_CONFLICT', 'Only a draft leave request can be submitted');
    }

    const membership = await Membership.findOneAndUpdate(
      { workspaceId, userId },
      { $inc: { revision: 1 } },
      { returnDocument: 'after', session },
    );
    if (!membership) {
      throw new ApiError(404, 'WORKSPACE_NOT_FOUND', 'Workspace was not found');
    }
    const approverId = await findApprover({
      workspaceId,
      employeeId: userId,
      membership,
      session,
    });
    const overlap = await LeaveRequest.exists({
      workspaceId,
      employeeId: userId,
      _id: { $ne: request._id },
      status: { $in: ['pending', 'approved'] },
      startDate: { $lte: request.endDate },
      endDate: { $gte: request.startDate },
    }).session(session);
    if (overlap) {
      throw new ApiError(409, 'LEAVE_DATE_OVERLAP', 'This request overlaps another pending or approved leave');
    }

    const submitted = await LeaveRequest.findOneAndUpdate(
      { _id: request._id, workspaceId, status: 'draft', version },
      {
        $set: { status: 'pending', approverId, submittedAt: new Date() },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', runValidators: true, session },
    )
      .select('+reason +decisionReason')
      .lean();
    if (!submitted) {
      throw new ApiError(409, 'LEAVE_VERSION_CONFLICT', 'Leave request has changed; reload before submitting');
    }
    const [event] = await LeaveEvent.create(
      [{ workspaceId, leaveRequestId: request._id, actorId: userId, action: 'submitted' }],
      { session },
    );
    const delegateIds = await getActiveDelegateIds({
      workspaceId,
      scope: 'leave',
      delegatorId: approverId,
    });
    const activeApprovers = await User.find({
      _id: { $in: [approverId, ...delegateIds] },
      disabledAt: null,
    }).select('_id').session(session);
    await enqueueNotifications({
      session,
      workspaceId,
      recipientIds: activeApprovers.map((approver) => approver._id),
      sourceEventId: event._id,
      type: 'leave_request.submitted',
      resourceType: 'leave_request',
      resourceId: request._id,
      title: 'Leave request review',
      message: 'A leave request is waiting for your review.',
    });
    await AuditEvent.create(
      [{ actorId: userId, workspaceId, action: 'leave.submitted' }],
      { session },
    );
    return submitted;
  });
}

export async function decideLeaveRequest({
  workspaceId,
  requestId,
  userId,
  role,
  ifMatch,
  decision,
  reason,
}) {
  const version = parseIfMatch(ifMatch, 'leave', requestId);
  return withTransaction(async (session) => {
    const request = await LeaveRequest.findOne({ _id: requestId, workspaceId }).session(session);
    if (!request) {
      throw new ApiError(404, 'LEAVE_REQUEST_NOT_FOUND', 'Leave request was not found');
    }
    if (String(request.employeeId) === String(userId)) {
      throw new ApiError(403, 'SELF_APPROVAL_FORBIDDEN', 'You cannot approve or reject your own leave');
    }
    const isDirectApprover = String(request.approverId) === String(userId);
    const delegation = !isDirectApprover && role === 'manager'
      ? await findActiveDelegation({
        workspaceId,
        scope: 'leave',
        delegatorId: request.approverId,
        delegateId: userId,
        session,
      })
      : null;
    const claimedDelegation = delegation
      ? await claimActiveDelegation({
        workspaceId,
        delegationId: delegation._id,
        delegateId: userId,
        session,
      })
      : null;
    const isSuperAdminOverride = role === 'super_admin'
      && String(request.approverId) !== String(userId);
    if (!isDirectApprover && !claimedDelegation && role !== 'super_admin') {
      throw new ApiError(403, 'NOT_ASSIGNED_APPROVER', 'This leave request is assigned to another approver');
    }
    const approverMembership = await Membership.findOne({
      workspaceId,
      userId,
      role: { $in: APPROVER_ROLES },
    }).session(session);
    if (!approverMembership) {
      throw new ApiError(403, 'FORBIDDEN', 'You no longer have permission to approve this leave');
    }
    if (request.status !== 'pending') {
      throw new ApiError(409, 'LEAVE_STATE_CONFLICT', 'Only pending leave requests can be decided');
    }
    if (request.version !== version) {
      throw new ApiError(409, 'LEAVE_VERSION_CONFLICT', 'Leave request has changed; reload before deciding');
    }

    const status = decision === 'approve' ? 'approved' : 'rejected';
    const updated = await LeaveRequest.findOneAndUpdate(
      { _id: request._id, workspaceId, status: 'pending', version },
      {
        $set: {
          status,
          decidedById: userId,
          decisionReason: reason,
          approvedAt: decision === 'approve' ? new Date() : null,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', runValidators: true, session },
    )
      .select('+reason +decisionReason')
      .lean();
    if (!updated) {
      throw new ApiError(409, 'LEAVE_VERSION_CONFLICT', 'Leave request has changed; reload before deciding');
    }
    const [event] = await LeaveEvent.create(
      [{
        workspaceId,
        leaveRequestId: request._id,
        actorId: userId,
        delegatedFromId: claimedDelegation ? request.approverId : null,
        delegationId: claimedDelegation?._id ?? null,
        action: status,
        details: reason,
      }],
      { session },
    );
    const activeEmployee = await User.exists({ _id: request.employeeId, disabledAt: null }).session(session);
    await enqueueNotifications({
      session,
      workspaceId,
      recipientIds: activeEmployee ? [request.employeeId] : [],
      sourceEventId: event._id,
      type: `leave_request.${status}`,
      resourceType: 'leave_request',
      resourceId: request._id,
      title: 'Leave request update',
      message: `Your leave request was ${status}.`,
    });
    await AuditEvent.create(
      [{
        actorId: userId,
        workspaceId,
        action: claimedDelegation
          ? `leave.${status}_delegated`
          : isSuperAdminOverride
            ? `leave.${status}_override`
            : `leave.${status}`,
      }],
      { session },
    );
    return updated;
  });
}

export async function cancelLeaveRequest({ workspaceId, requestId, userId, ifMatch }) {
  const version = parseIfMatch(ifMatch, 'leave', requestId);
  return withTransaction(async (session) => {
    const request = await LeaveRequest.findOneAndUpdate(
      {
        _id: requestId,
        workspaceId,
        employeeId: userId,
        status: { $in: ['draft', 'pending'] },
        version,
      },
      { $set: { status: 'cancelled' }, $inc: { version: 1 } },
      { returnDocument: 'after', runValidators: true, session },
    )
      .select('+reason +decisionReason')
      .lean();
    if (!request) {
      const exists = await LeaveRequest.exists({ _id: requestId, workspaceId, employeeId: userId }).session(session);
      if (!exists) {
        throw new ApiError(404, 'LEAVE_REQUEST_NOT_FOUND', 'Leave request was not found');
      }
      throw new ApiError(409, 'LEAVE_STATE_CONFLICT', 'This leave request can no longer be cancelled');
    }
    await LeaveEvent.create(
      [{ workspaceId, leaveRequestId: request._id, actorId: userId, action: 'cancelled' }],
      { session },
    );
    await AuditEvent.create(
      [{ actorId: userId, workspaceId, action: 'leave.cancelled' }],
      { session },
    );
    return request;
  });
}

export async function getLeaveImpact({ workspaceId, requestId, userId, role }) {
  const request = await getLeaveRequest({ workspaceId, requestId, userId, role });
  const tasks = await Task.find({
    workspaceId,
    assigneeId: request.employeeId,
    archivedAt: null,
    status: { $ne: 'completed' },
    dueDate: { $gte: request.startDate, $lte: request.endDate },
  })
    .select('title status priority dueDate projectId assigneeId version estimateHours remainingEstimateHours requiredSkills')
    .sort({ dueDate: 1, _id: 1 })
    .limit(100)
    .lean();
  const candidatesByTaskId = await getLeaveCoverCandidates({
    workspaceId,
    userId,
    role,
    request,
    tasks,
  });
  return {
    leaveRequestId: request._id.toString(),
    employeeId: request.employeeId.toString(),
    leavePeriod: { startDate: request.startDate, endDate: request.endDate },
    tasks: tasks.map((task) => ({
      ...task,
      recommendedAction: 'manager_review',
      eligibleCandidates: candidatesByTaskId.get(String(task._id)) ?? [],
    })),
    reassignmentRequiresManagerConfirmation: true,
  };
}

export async function getLeaveEvents({ workspaceId, requestId, userId, role }) {
  await getLeaveRequest({ workspaceId, requestId, userId, role });
  const events = await LeaveEvent.find({ workspaceId, leaveRequestId: requestId })
    .sort({ createdAt: 1, _id: 1 })
    .limit(100)
    .lean();
  return events.map(serializeEvent);
}
