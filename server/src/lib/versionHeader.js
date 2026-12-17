import { ApiError } from './ApiError.js';

export function parseIfMatch(header, resource, resourceId) {
  if (!header) {
    throw new ApiError(
      428,
      'IF_MATCH_REQUIRED',
      `Send the ${resource} version in the If-Match header`,
    );
  }
  const match = /^"(task|project|leave|resource|handover|asset|licence|purchase_order)-([a-f\d]{24})-v(0|[1-9]\d*)"$/.exec(header);
  if (!match || match[1] !== resource || match[2] !== String(resourceId)) {
    throw new ApiError(400, 'INVALID_IF_MATCH', "If-Match must contain this resource's quoted ETag");
  }
  return Number(match[3]);
}

export function setVersionEtag(res, resource, resourceId, version) {
  res.setHeader('ETag', `"${resource}-${resourceId}-v${version}"`);
}
