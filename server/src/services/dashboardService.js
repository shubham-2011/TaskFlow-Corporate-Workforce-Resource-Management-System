import mongoose from 'mongoose';
import { Project } from '../models/Project.js';
import { Task } from '../models/Task.js';

const canViewWorkspaceSummary = (role) => ['super_admin', 'owner', 'manager'].includes(role);

export async function getDashboardSummary({ workspaceId, userId, role }) {
  const taskScope = { workspaceId, archivedAt: null };
  const projectScope = { workspaceId, status: 'active' };
  if (!canViewWorkspaceSummary(role)) {
    taskScope.assigneeId = userId;
    projectScope.memberIds = userId;
  }
  const aggregateScope = {
    ...taskScope,
    workspaceId: new mongoose.Types.ObjectId(workspaceId),
  };
  if (taskScope.assigneeId) {
    aggregateScope.assigneeId = new mongoose.Types.ObjectId(userId);
  }

  const now = new Date();
  const [total, completed, overdue, activeProjects, groupedStatuses] = await Promise.all([
    Task.countDocuments(taskScope),
    Task.countDocuments({ ...taskScope, status: 'completed' }),
    Task.countDocuments({
      ...taskScope,
      status: { $ne: 'completed' },
      dueDate: { $lt: now },
    }),
    Project.countDocuments(projectScope),
    Task.aggregate([
      { $match: aggregateScope },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
  ]);
  const tasksByStatus = { todo: 0, in_progress: 0, completed: 0 };
  for (const item of groupedStatuses) tasksByStatus[item._id] = item.count;

  return {
    totalTasks: total,
    openTasks: total - completed,
    completedTasks: completed,
    overdueTasks: overdue,
    activeProjects,
    tasksByStatus,
  };
}
