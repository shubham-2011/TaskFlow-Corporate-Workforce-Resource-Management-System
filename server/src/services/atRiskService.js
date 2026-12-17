import { LeaveRequest } from '../models/LeaveRequest.js';
import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';

const canViewWorkspaceTasks = (role) => ['super_admin', 'owner'].includes(role);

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

function overlapsDate(date, startDate, endDate) {
  const timestamp = date.getTime();
  return timestamp >= startDate.getTime() && timestamp <= endDate.getTime();
}

export async function listAtRiskTasks({ workspaceId, userId, role, filters, now = new Date() }) {
  const today = utcDayStart(now);
  const dueSoonEnd = addUtcDays(today, 7);
  const visibleLeaveQuery = {
    workspaceId,
    status: { $in: ['pending', 'approved'] },
    endDate: { $gte: today },
    $or: [
      { employeeId: userId },
      { approverId: userId },
      ...(role === 'super_admin' ? [{ status: 'pending' }] : []),
    ],
  };
  const visibleLeaveRequests = await LeaveRequest.find(visibleLeaveQuery)
    .select('employeeId status startDate endDate')
    .sort({ startDate: 1, _id: 1 })
    .lean();

  const riskQueries = [];
  if (!filters.riskType || filters.riskType === 'overdue') {
    riskQueries.push({ dueDate: { $lt: today } });
  }
  if (!filters.riskType || filters.riskType === 'due_soon') {
    riskQueries.push({ dueDate: { $gte: today, $lt: dueSoonEnd } });
  }
  if (!filters.riskType || filters.riskType === 'leave_overlap') {
    for (const leave of visibleLeaveRequests) {
      riskQueries.push({
        assigneeId: leave.employeeId,
        dueDate: { $gte: leave.startDate, $lte: leave.endDate },
      });
    }
  }

  if (riskQueries.length === 0) {
    return {
      data: [],
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total: 0,
        totalPages: 0,
      },
      window: {
        today: today.toISOString().slice(0, 10),
        dueSoonThrough: addUtcDays(today, 6).toISOString().slice(0, 10),
      },
    };
  }

  const taskQuery = {
    workspaceId,
    archivedAt: null,
    status: { $ne: 'completed' },
    dueDate: { $ne: null },
    $and: [{ $or: riskQueries }],
  };
  if (filters.projectId) taskQuery.projectId = filters.projectId;
  if (filters.assigneeId) taskQuery.assigneeId = filters.assigneeId;
  if (!canViewWorkspaceTasks(role)) {
    const memberProjects = await Project.find({ workspaceId, memberIds: userId }).distinct('_id');
    taskQuery.$or = [
      { createdBy: userId },
      { assigneeId: userId },
      { projectId: { $in: memberProjects } },
    ];
  }

  const [tasks, total] = await Promise.all([
    Task.find(taskQuery)
      .select('title status priority dueDate projectId assigneeId createdBy version')
      .populate('assigneeId', 'name')
      .populate('projectId', 'name')
      .sort({ dueDate: 1, _id: 1 })
      .skip((filters.page - 1) * filters.limit)
      .limit(filters.limit)
      .lean(),
    Task.countDocuments(taskQuery),
  ]);

  const data = tasks.map((task) => {
    const reasons = [];
    if (task.dueDate < today) reasons.push('overdue');
    else if (task.dueDate < dueSoonEnd) reasons.push('due_soon');

    for (const leave of visibleLeaveRequests) {
      const assigneeId = task.assigneeId?._id ?? task.assigneeId;
      if (
        String(assigneeId) === String(leave.employeeId)
        && overlapsDate(task.dueDate, leave.startDate, leave.endDate)
      ) {
        reasons.push(leave.status === 'approved' ? 'approved_leave_overlap' : 'pending_leave_overlap');
      }
    }

    return {
      _id: task._id,
      title: task.title,
      status: task.status,
      priority: task.priority,
      dueDate: task.dueDate,
      projectId: task.projectId?._id ?? null,
      projectName: task.projectId?.name ?? null,
      assigneeId: task.assigneeId?._id?.toString() ?? null,
      assigneeName: task.assigneeId?.name ?? null,
      version: task.version,
      riskReasons: [...new Set(reasons)],
    };
  });

  return {
    data,
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: Math.ceil(total / filters.limit),
    },
    window: {
      today: today.toISOString().slice(0, 10),
      dueSoonThrough: addUtcDays(today, 6).toISOString().slice(0, 10),
    },
  };
}
