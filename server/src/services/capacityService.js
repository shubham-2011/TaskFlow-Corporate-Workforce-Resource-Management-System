import mongoose from 'mongoose';
import { ApiError } from '../lib/ApiError.js';
import { withTransaction } from '../lib/withTransaction.js';
import { AuditEvent } from '../models/AuditEvent.js';
import { EmployeeSkill } from '../models/EmployeeSkill.js';
import { Holiday } from '../models/Holiday.js';
import { LeaveRequest } from '../models/LeaveRequest.js';
import { Membership } from '../models/Membership.js';
import { Task } from '../models/Task.js';
import { WorkSchedule } from '../models/WorkSchedule.js';

const isWorkspaceAdmin = (role) => ['super_admin', 'owner'].includes(role);

export function utcDayStart(value) {
  return new Date(Date.UTC(
    value.getUTCFullYear(),
    value.getUTCMonth(),
    value.getUTCDate(),
  ));
}

export function addUtcDays(date, days) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

export function computeAvailabilityWindow({
  schedule,
  holidayDateSet,
  approvedLeaves,
  fromDayStart,
  toDayStart,
}) {
  if (!schedule) {
    return {
      scheduledHours: 0,
      holidayHours: 0,
      approvedLeaveHours: 0,
      availableHours: 0,
    };
  }
  const workingSet = new Set(schedule.workingDays ?? []);
  const hoursPerDay = Number(schedule.hoursPerDay ?? 0);
  let scheduledHours = 0;
  let holidayHours = 0;
  let approvedLeaveHours = 0;

  for (
    let cursor = new Date(fromDayStart);
    cursor <= toDayStart;
    cursor = addUtcDays(cursor, 1)
  ) {
    if (!workingSet.has(cursor.getUTCDay())) continue;
    scheduledHours += hoursPerDay;
    const key = cursor.toISOString().slice(0, 10);
    if (holidayDateSet.has(key)) {
      holidayHours += hoursPerDay;
      continue;
    }
    const matchingLeave = approvedLeaves.find((leave) => (
      utcDayStart(leave.startDate) <= cursor && utcDayStart(leave.endDate) >= cursor
    ));
    if (matchingLeave) {
      approvedLeaveHours += matchingLeave.leaveType === 'half_day' ? hoursPerDay / 2 : hoursPerDay;
    }
  }

  return {
    scheduledHours,
    holidayHours,
    approvedLeaveHours,
    availableHours: Math.max(0, scheduledHours - holidayHours - approvedLeaveHours),
  };
}

export async function listSchedules({ workspaceId }) {
  const schedules = await WorkSchedule.find({ workspaceId })
    .populate('userId', 'name')
    .sort({ userId: 1 })
    .lean();
  return schedules.map((item) => ({
    _id: item._id.toString(),
    workspaceId: item.workspaceId.toString(),
    userId: item.userId?._id?.toString() ?? null,
    userName: item.userId?.name ?? 'Workspace default',
    workingDays: item.workingDays,
    hoursPerDay: item.hoursPerDay,
    updatedAt: item.updatedAt,
  }));
}

export async function upsertSchedule({ workspaceId, actorId, role, body }) {
  const targetUserId = body.userId ?? null;
  if (!targetUserId && !isWorkspaceAdmin(role)) {
    throw new ApiError(403, 'FORBIDDEN', 'Only workspace administrators can set the workspace default schedule');
  }
  if (targetUserId && !isWorkspaceAdmin(role)) {
    if (role === 'manager') {
      const isSelfOrReport = String(targetUserId) === String(actorId)
        || await Membership.exists({ workspaceId, userId: targetUserId, managerId: actorId, role: 'employee' });
      if (!isSelfOrReport) {
        throw new ApiError(403, 'FORBIDDEN', 'Managers can only update schedules for themselves or direct reports');
      }
    } else {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to update work schedules');
    }
  }
  if (targetUserId) {
    const memberExists = await Membership.exists({ workspaceId, userId: targetUserId });
    if (!memberExists) {
      throw new ApiError(404, 'MEMBER_NOT_FOUND', 'Workspace member was not found');
    }
  }

  return withTransaction(async (session) => {
    const schedule = await WorkSchedule.findOneAndUpdate(
      { workspaceId, userId: targetUserId },
      {
        $set: {
          workingDays: [...new Set(body.workingDays)].sort(),
          hoursPerDay: body.hoursPerDay,
          updatedBy: actorId,
        },
      },
      { upsert: true, returnDocument: 'after', runValidators: true, session },
    ).lean();
    await AuditEvent.create(
      [{ actorId, targetId: targetUserId, workspaceId, action: 'capacity.schedule_updated' }],
      { session },
    );
    return schedule;
  });
}

export async function listHolidays({ workspaceId }) {
  return Holiday.find({ workspaceId }).sort({ date: 1, _id: 1 }).limit(200).lean();
}

export async function createHoliday({ workspaceId, actorId, role, body }) {
  if (!isWorkspaceAdmin(role)) {
    throw new ApiError(403, 'FORBIDDEN', 'Only workspace administrators can manage holidays');
  }
  return withTransaction(async (session) => {
    const existing = await Holiday.findOne({ workspaceId, date: body.date }).session(session);
    if (existing) {
      throw new ApiError(409, 'HOLIDAY_EXISTS', 'A holiday already exists on this date');
    }
    const [holiday] = await Holiday.create(
      [{ workspaceId, date: body.date, name: body.name, createdBy: actorId }],
      { session },
    );
    await AuditEvent.create(
      [{ actorId, workspaceId, action: 'capacity.holiday_created' }],
      { session },
    );
    return holiday;
  });
}

export async function deleteHoliday({ workspaceId, holidayId, actorId, role }) {
  if (!isWorkspaceAdmin(role)) {
    throw new ApiError(403, 'FORBIDDEN', 'Only workspace administrators can manage holidays');
  }
  if (!mongoose.isValidObjectId(holidayId)) {
    throw new ApiError(404, 'HOLIDAY_NOT_FOUND', 'Holiday was not found');
  }
  return withTransaction(async (session) => {
    const deleted = await Holiday.findOneAndDelete({ _id: holidayId, workspaceId }, { session });
    if (!deleted) throw new ApiError(404, 'HOLIDAY_NOT_FOUND', 'Holiday was not found');
    await AuditEvent.create(
      [{ actorId, workspaceId, action: 'capacity.holiday_deleted' }],
      { session },
    );
  });
}

export async function listSkills({ workspaceId }) {
  const records = await EmployeeSkill.find({ workspaceId })
    .populate('userId', 'name')
    .lean();
  return records.map((item) => ({
    _id: item._id.toString(),
    workspaceId: item.workspaceId.toString(),
    userId: item.userId?._id?.toString() ?? item.userId?.toString(),
    userName: item.userId?.name ?? 'Workspace member',
    skills: item.skills,
    updatedAt: item.updatedAt,
  }));
}

export async function upsertMemberSkills({ workspaceId, memberId, actorId, role, body }) {
  if (!mongoose.isValidObjectId(memberId)) {
    throw new ApiError(404, 'MEMBER_NOT_FOUND', 'Workspace member was not found');
  }
  const membership = await Membership.findOne({ workspaceId, userId: memberId }).lean();
  if (!membership) throw new ApiError(404, 'MEMBER_NOT_FOUND', 'Workspace member was not found');

  const isSelf = String(memberId) === String(actorId);
  const isDirectManager = role === 'manager'
    && membership.role === 'employee'
    && String(membership.managerId) === String(actorId);
  if (!isSelf && !isWorkspaceAdmin(role) && !isDirectManager) {
    throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to update this member skills');
  }

  const normalizedSkills = [];
  const seen = new Set();
  for (const skill of body.skills) {
    const name = skill.name.trim().toLowerCase();
    if (!seen.has(name)) {
      seen.add(name);
      normalizedSkills.push({
        name,
        level: skill.level,
        verified: isWorkspaceAdmin(role) || isDirectManager ? Boolean(skill.verified) : false,
      });
    }
  }

  return withTransaction(async (session) => {
    const updated = await EmployeeSkill.findOneAndUpdate(
      { workspaceId, userId: memberId },
      { $set: { skills: normalizedSkills, updatedBy: actorId } },
      { upsert: true, returnDocument: 'after', runValidators: true, session },
    ).lean();
    await AuditEvent.create(
      [{ actorId, targetId: memberId, workspaceId, action: 'capacity.skills_updated' }],
      { session },
    );
    return updated;
  });
}

export async function getTeamWorkload({ workspaceId, actorId, role, query }) {
  const today = utcDayStart(new Date());
  const fromDayStart = query.from ? new Date(`${query.from}T00:00:00.000Z`) : today;
  const toDayStart = query.to ? new Date(`${query.to}T00:00:00.000Z`) : addUtcDays(today, 13);
  if (fromDayStart > toDayStart || toDayStart.getTime() - fromDayStart.getTime() > 90 * 24 * 60 * 60 * 1000) {
    throw new ApiError(400, 'INVALID_DATE_RANGE', 'Workload window must be valid and no longer than 90 days');
  }

  let memberFilter = { workspaceId };
  if (role === 'manager') {
    memberFilter = { workspaceId, $or: [{ userId: actorId }, { managerId: actorId, role: 'employee' }] };
  } else if (!isWorkspaceAdmin(role)) {
    memberFilter = { workspaceId, userId: actorId };
  }

  const memberships = await Membership.find(memberFilter)
    .populate('userId', 'name disabledAt')
    .limit(100)
    .lean();
  const activeMembers = memberships.filter((item) => item.userId && !item.userId.disabledAt);
  const memberIds = activeMembers.map((item) => item.userId._id);

  const [schedules, holidays, leaves, tasks, skills] = await Promise.all([
    WorkSchedule.find({ workspaceId, $or: [{ userId: null }, { userId: { $in: memberIds } }] }).lean(),
    Holiday.find({ workspaceId, date: { $gte: fromDayStart, $lte: toDayStart } }).lean(),
    LeaveRequest.find({
      workspaceId,
      employeeId: { $in: memberIds },
      status: 'approved',
      startDate: { $lte: toDayStart },
      endDate: { $gte: fromDayStart },
    })
      .select('employeeId leaveType startDate endDate')
      .lean(),
    Task.find({
      workspaceId,
      archivedAt: null,
      status: { $ne: 'completed' },
      assigneeId: { $in: memberIds },
    })
      .select('assigneeId estimateHours remainingEstimateHours isBlocked blockerReason dueDate')
      .lean(),
    EmployeeSkill.find({ workspaceId, userId: { $in: memberIds } }).lean(),
  ]);

  const defaultSchedule = schedules.find((item) => item.userId === null) ?? null;
  const scheduleByUserId = new Map(
    schedules.filter((item) => item.userId !== null).map((item) => [String(item.userId), item]),
  );
  const holidayDateSet = new Set(holidays.map((item) => item.date.toISOString().slice(0, 10)));
  const skillsByUserId = new Map(skills.map((item) => [String(item.userId), item.skills]));

  const data = activeMembers
    .map((membership) => {
      const userId = String(membership.userId._id);
      const schedule = scheduleByUserId.get(userId) ?? defaultSchedule;
      const userLeaves = leaves.filter((leave) => String(leave.employeeId) === userId);
      const userTasks = tasks.filter((task) => String(task.assigneeId) === userId);
      const availability = computeAvailabilityWindow({
        schedule,
        holidayDateSet,
        approvedLeaves: userLeaves,
        fromDayStart,
        toDayStart,
      });

      let assignedHours = 0;
      let missingEstimateCount = 0;
      let blockedCount = 0;
      for (const task of userTasks) {
        if (task.isBlocked) blockedCount += 1;
        const effort = task.remainingEstimateHours ?? task.estimateHours;
        if (effort == null) missingEstimateCount += 1;
        else assignedHours += effort;
      }

      const hasSufficientData = Boolean(schedule)
        && availability.availableHours > 0
        && missingEstimateCount === 0;
      const workloadPercent = schedule && availability.availableHours > 0
        ? Math.round((assignedHours / availability.availableHours) * 100)
        : null;

      return {
        userId,
        name: membership.userId.name,
        role: membership.role,
        jobTitle: membership.jobTitle ?? '',
        scheduleConfigured: Boolean(schedule),
        ...availability,
        assignedHours,
        openTasks: userTasks.length,
        blockedTasks: blockedCount,
        missingEstimateCount,
        workloadPercent,
        dataStatus: hasSufficientData ? 'sufficient' : 'insufficient_data',
        skills: skillsByUserId.get(userId) ?? [],
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name));

  return {
    data,
    window: {
      from: fromDayStart.toISOString().slice(0, 10),
      to: toDayStart.toISOString().slice(0, 10),
    },
    holidays: holidays.map((item) => ({
      _id: item._id.toString(),
      date: item.date.toISOString().slice(0, 10),
      name: item.name,
    })),
  };
}
