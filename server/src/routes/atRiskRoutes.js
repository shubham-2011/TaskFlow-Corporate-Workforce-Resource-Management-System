import { Router } from 'express';
import { listAtRiskTasksController } from '../controllers/atRiskController.js';
import { requireWorkspaceRole } from '../middleware/requireWorkspaceRole.js';
import { validateQuery } from '../middleware/validate.js';
import { atRiskQuerySchema } from '../schemas/atRiskSchemas.js';

const router = Router({ mergeParams: true });

router.get('/', requireWorkspaceRole(), validateQuery(atRiskQuerySchema), listAtRiskTasksController);

export default router;
