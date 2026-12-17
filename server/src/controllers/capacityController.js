import {
  createHoliday,
  deleteHoliday,
  getTeamWorkload,
  listHolidays,
  listSchedules,
  listSkills,
  upsertMemberSkills,
  upsertSchedule,
} from '../services/capacityService.js';

export async function listSchedulesController(req, res, next) {
  try {
    const data = await listSchedules({ workspaceId: req.params.workspaceId });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function upsertScheduleController(req, res, next) {
  try {
    const data = await upsertSchedule({
      workspaceId: req.params.workspaceId,
      actorId: req.auth.userId,
      role: req.membership.role,
      body: req.validatedBody,
    });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function listHolidaysController(req, res, next) {
  try {
    const data = await listHolidays({ workspaceId: req.params.workspaceId });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function createHolidayController(req, res, next) {
  try {
    const data = await createHoliday({
      workspaceId: req.params.workspaceId,
      actorId: req.auth.userId,
      role: req.membership.role,
      body: req.validatedBody,
    });
    return res.status(201).json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function deleteHolidayController(req, res, next) {
  try {
    await deleteHoliday({
      workspaceId: req.params.workspaceId,
      holidayId: req.params.holidayId,
      actorId: req.auth.userId,
      role: req.membership.role,
    });
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
}

export async function listSkillsController(req, res, next) {
  try {
    const data = await listSkills({ workspaceId: req.params.workspaceId });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function upsertMemberSkillsController(req, res, next) {
  try {
    const data = await upsertMemberSkills({
      workspaceId: req.params.workspaceId,
      memberId: req.params.memberId,
      actorId: req.auth.userId,
      role: req.membership.role,
      body: req.validatedBody,
    });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function getTeamWorkloadController(req, res, next) {
  try {
    const result = await getTeamWorkload({
      workspaceId: req.params.workspaceId,
      actorId: req.auth.userId,
      role: req.membership.role,
      query: req.validatedQuery,
    });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}
