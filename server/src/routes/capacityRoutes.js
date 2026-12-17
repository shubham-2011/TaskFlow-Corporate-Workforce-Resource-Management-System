import { Router } from 'express';
import {
  createHolidayController,
  deleteHolidayController,
  getTeamWorkloadController,
  listHolidaysController,
  listSchedulesController,
  listSkillsController,
  upsertMemberSkillsController,
  upsertScheduleController,
} from '../controllers/capacityController.js';
import { requireWorkspaceRole } from '../middleware/requireWorkspaceRole.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import {
  createHolidaySchema,
  upsertScheduleSchema,
  upsertSkillsSchema,
  workloadQuerySchema,
} from '../schemas/capacitySchemas.js';

const router = Router({ mergeParams: true });

router.get('/capacity/schedules', requireWorkspaceRole(), listSchedulesController);
router.put('/capacity/schedules', requireWorkspaceRole(), validateBody(upsertScheduleSchema), upsertScheduleController);
router.get('/capacity/holidays', requireWorkspaceRole(), listHolidaysController);
router.post('/capacity/holidays', requireWorkspaceRole('super_admin', 'owner'), validateBody(createHolidaySchema), createHolidayController);
router.delete('/capacity/holidays/:holidayId', requireWorkspaceRole('super_admin', 'owner'), deleteHolidayController);
router.get('/capacity/skills', requireWorkspaceRole(), listSkillsController);
router.put('/capacity/skills/:memberId', requireWorkspaceRole(), validateBody(upsertSkillsSchema), upsertMemberSkillsController);
router.get('/workload/team', requireWorkspaceRole(), validateQuery(workloadQuerySchema), getTeamWorkloadController);

export default router;
