import { setVersionEtag } from '../lib/versionHeader.js';
import {
  assignAsset,
  assignLicenceSeat,
  createAsset,
  createLicence,
  listAssets,
  listLicences,
  listPurchaseOrders,
  returnAsset,
  revokeLicenceSeat,
  updateAsset,
} from '../services/inventoryService.js';

export async function listAssetsController(req, res, next) {
  try {
    const data = await listAssets({
      workspaceId: req.params.workspaceId,
      userId: req.auth.userId,
      role: req.membership.role,
    });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function createAssetController(req, res, next) {
  try {
    const data = await createAsset({
      workspaceId: req.params.workspaceId,
      actorId: req.auth.userId,
      role: req.membership.role,
      body: req.validatedBody,
    });
    setVersionEtag(res, 'asset', data._id, data.version);
    return res.status(201).json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function updateAssetController(req, res, next) {
  try {
    const data = await updateAsset({
      workspaceId: req.params.workspaceId,
      assetId: req.params.assetId,
      actorId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
      body: req.validatedBody,
    });
    setVersionEtag(res, 'asset', data._id, data.version);
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function assignAssetController(req, res, next) {
  try {
    const result = await assignAsset({
      workspaceId: req.params.workspaceId,
      assetId: req.params.assetId,
      actorId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
      body: req.validatedBody,
    });
    setVersionEtag(res, 'asset', result.asset._id, result.asset.version);
    return res.status(201).json({ data: result });
  } catch (error) {
    return next(error);
  }
}

export async function returnAssetController(req, res, next) {
  try {
    const result = await returnAsset({
      workspaceId: req.params.workspaceId,
      assignmentId: req.params.assignmentId,
      actorId: req.auth.userId,
      role: req.membership.role,
      body: req.validatedBody,
    });
    return res.json({ data: result });
  } catch (error) {
    return next(error);
  }
}

export async function listLicencesController(req, res, next) {
  try {
    const data = await listLicences({
      workspaceId: req.params.workspaceId,
      userId: req.auth.userId,
      role: req.membership.role,
    });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function createLicenceController(req, res, next) {
  try {
    const data = await createLicence({
      workspaceId: req.params.workspaceId,
      actorId: req.auth.userId,
      role: req.membership.role,
      body: req.validatedBody,
    });
    setVersionEtag(res, 'licence', data._id, data.version);
    return res.status(201).json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function assignLicenceSeatController(req, res, next) {
  try {
    const result = await assignLicenceSeat({
      workspaceId: req.params.workspaceId,
      licenceId: req.params.licenceId,
      actorId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
      body: req.validatedBody,
    });
    setVersionEtag(res, 'licence', result.licence._id, result.licence.version);
    return res.status(201).json({ data: result });
  } catch (error) {
    return next(error);
  }
}

export async function revokeLicenceSeatController(req, res, next) {
  try {
    const result = await revokeLicenceSeat({
      workspaceId: req.params.workspaceId,
      assignmentId: req.params.assignmentId,
      actorId: req.auth.userId,
      role: req.membership.role,
    });
    return res.json({ data: result });
  } catch (error) {
    return next(error);
  }
}

export async function listPurchaseOrdersController(req, res, next) {
  try {
    const data = await listPurchaseOrders({
      workspaceId: req.params.workspaceId,
      role: req.membership.role,
    });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}
