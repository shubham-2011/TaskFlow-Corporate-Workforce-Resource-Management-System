import mongoose from 'mongoose';
import { Membership } from '../models/Membership.js';
import { ApiError } from '../lib/ApiError.js';

export function requireWorkspaceRole(...allowedRoles) {
  return async (req, res, next) => {
    try {
      const { workspaceId } = req.params;
      if (!mongoose.isValidObjectId(workspaceId)) {
        throw new ApiError(404, 'WORKSPACE_NOT_FOUND', 'Workspace was not found');
      }

      const membership = await Membership.findOne({
        workspaceId,
        userId: req.auth.userId,
      });
      if (!membership) {
        throw new ApiError(404, 'WORKSPACE_NOT_FOUND', 'Workspace was not found');
      }
      if (allowedRoles.length > 0 && !allowedRoles.includes(membership.role)) {
        throw new ApiError(403, 'FORBIDDEN', 'You do not have permission for this action');
      }

      req.membership = membership;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}
