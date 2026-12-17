import { ApiError } from '../lib/ApiError.js';
import { Membership } from '../models/Membership.js';
import { User } from '../models/User.js';

const MANAGER_ROLES = ['super_admin', 'owner', 'manager'];

export async function assertActiveWorkspaceManager({ workspaceId, managerId, session }) {
  if (!managerId) return;
  const membership = await Membership.findOne({
    workspaceId,
    userId: managerId,
    role: { $in: MANAGER_ROLES },
  })
    .select('_id')
    .session(session);
  const activeUser = membership && await User.exists({ _id: managerId, disabledAt: null }).session(session);
  if (!activeUser) {
    throw new ApiError(400, 'INVALID_MANAGER', 'Manager must be an active manager in this workspace');
  }
}

export async function assertNoReportingCycle({ workspaceId, userId, managerId, session }) {
  if (!managerId) return;
  const reportingLines = await Membership.find({ workspaceId })
    .select('userId managerId')
    .session(session)
    .lean();
  const managersByUser = new Map(
    reportingLines.map((line) => [line.userId.toString(), line.managerId?.toString() ?? null]),
  );
  const targetId = userId.toString();
  let currentManagerId = managerId.toString();
  const visited = new Set();
  while (currentManagerId) {
    if (currentManagerId === targetId) {
      throw new ApiError(400, 'REPORTING_CYCLE', 'Reporting changes cannot create a management cycle');
    }
    if (visited.has(currentManagerId)) {
      throw new ApiError(409, 'REPORTING_HIERARCHY_INVALID', 'Existing reporting data contains a cycle');
    }
    visited.add(currentManagerId);
    currentManagerId = managersByUser.get(currentManagerId) ?? null;
  }
}
