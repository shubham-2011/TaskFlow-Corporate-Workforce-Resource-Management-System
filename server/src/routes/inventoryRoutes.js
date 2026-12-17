import { Router } from 'express';
import {
  assignAssetController,
  assignLicenceSeatController,
  createAssetController,
  createLicenceController,
  listAssetsController,
  listLicencesController,
  listPurchaseOrdersController,
  returnAssetController,
  revokeLicenceSeatController,
  updateAssetController,
} from '../controllers/inventoryController.js';
import { requireWorkspaceRole } from '../middleware/requireWorkspaceRole.js';
import { idempotency } from '../middleware/idempotency.js';
import { validateBody } from '../middleware/validate.js';
import {
  assignAssetSchema,
  assignLicenceSchema,
  createAssetSchema,
  createLicenceSchema,
  returnAssetSchema,
  updateAssetSchema,
} from '../schemas/inventorySchemas.js';

const router = Router({ mergeParams: true });

router.get('/resources', requireWorkspaceRole(), listAssetsController);
router.post('/resources', requireWorkspaceRole('it_admin', 'super_admin'), validateBody(createAssetSchema), idempotency, createAssetController);
router.patch('/resources/:assetId', requireWorkspaceRole('it_admin', 'super_admin'), validateBody(updateAssetSchema), updateAssetController);
router.post('/resources/:assetId/assignments', requireWorkspaceRole('it_admin', 'super_admin'), validateBody(assignAssetSchema), idempotency, assignAssetController);
router.post('/assignments/:assignmentId/returns', requireWorkspaceRole('it_admin', 'super_admin'), validateBody(returnAssetSchema), idempotency, returnAssetController);

router.get('/licences', requireWorkspaceRole(), listLicencesController);
router.post('/licences', requireWorkspaceRole('it_admin', 'super_admin'), validateBody(createLicenceSchema), idempotency, createLicenceController);
router.post('/licences/:licenceId/assignments', requireWorkspaceRole('it_admin', 'super_admin'), validateBody(assignLicenceSchema), idempotency, assignLicenceSeatController);
router.post('/licence-assignments/:assignmentId/revocations', requireWorkspaceRole('it_admin', 'super_admin'), idempotency, revokeLicenceSeatController);

router.get('/purchase-orders', requireWorkspaceRole(), listPurchaseOrdersController);

export default router;
