import { createHash } from 'node:crypto';
import { IdempotencyRecord } from '../models/IdempotencyRecord.js';

const retentionMs = 24 * 60 * 60 * 1000;
const replayHeaders = ['ETag', 'Location'];

function requestHash(req) {
  return createHash('sha256')
    .update(JSON.stringify({
      method: req.method,
      path: req.originalUrl.split('?')[0],
      ifMatch: req.get('If-Match') ?? null,
      body: req.body ?? null,
    }))
    .digest('hex');
}

function conflict(res, code, message) {
  return res.status(409).json({ error: { code, message } });
}

async function replayOrReject(req, res, record, hash) {
  if (record.requestHash !== hash) {
    return conflict(res, 'IDEMPOTENCY_KEY_REUSED', 'This idempotency key was already used with a different request');
  }
  if (record.status !== 'completed') {
    if (Date.now() - record.createdAt.getTime() > 2 * 60 * 1000) {
      return conflict(
        res,
        'IDEMPOTENCY_OUTCOME_UNKNOWN',
        'Refresh the resource before retrying with a new idempotency key',
      );
    }
    return conflict(res, 'IDEMPOTENCY_IN_PROGRESS', 'A request with this idempotency key is still processing');
  }
  res.status(record.responseStatus);
  for (const [name, value] of Object.entries(record.responseHeaders ?? {})) {
    res.set(name, value);
  }
  res.set('Idempotency-Replayed', 'true');
  return res.json(record.responseBody);
}

export async function idempotency(req, res, next) {
  const key = req.get('Idempotency-Key');
  if (!key) return next();
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) {
    return res.status(400).json({
      error: { code: 'INVALID_IDEMPOTENCY_KEY', message: 'Idempotency-Key must be 8-128 safe characters' },
    });
  }
  if (!req.params.workspaceId || !req.auth?.userId) {
    return res.status(400).json({
      error: { code: 'IDEMPOTENCY_SCOPE_UNAVAILABLE', message: 'Workspace and authenticated actor are required' },
    });
  }

  const scope = `${req.method}:${req.originalUrl.split('?')[0]}`;
  const hash = requestHash(req);
  const identity = {
    workspaceId: req.params.workspaceId,
    actorId: req.auth.userId,
    scope,
    key,
  };
  const now = new Date();
  let record = await IdempotencyRecord.findOne(identity);
  if (record && record.expiresAt <= now) {
    await record.deleteOne();
    record = null;
  }
  if (record) return replayOrReject(req, res, record, hash);

  try {
    record = await IdempotencyRecord.create({
      ...identity,
      requestHash: hash,
      expiresAt: new Date(now.getTime() + retentionMs),
    });
  } catch (error) {
    if (error?.code !== 11000) return next(error);
    record = await IdempotencyRecord.findOne(identity);
    if (!record) return next(error);
    return replayOrReject(req, res, record, hash);
  }

  const sendJson = res.json.bind(res);
  res.json = (body) => {
    const status = res.statusCode;
    if (status < 200 || status >= 300) {
      return record.deleteOne()
        .then(() => sendJson(body))
        .catch(next);
    }
    const responseHeaders = {};
    for (const header of replayHeaders) {
      const value = res.get(header);
      if (value) responseHeaders[header] = value;
    }
    return IdempotencyRecord.updateOne(
      { _id: record._id, status: 'processing' },
      {
        $set: {
          status: 'completed',
          responseStatus: status,
          responseBody: JSON.parse(JSON.stringify(body)),
          responseHeaders,
        },
      },
    )
      .then(() => {
        res.set('Idempotency-Replayed', 'false');
        return sendJson(body);
      })
      .catch(next);
  };
  return next();
}
