import { Session } from '../models/Session.js';
import { User } from '../models/User.js';
import { ACCESS_COOKIE } from '../lib/cookies.js';
import { ApiError } from '../lib/ApiError.js';
import { verifyAccessToken } from '../lib/tokens.js';

export async function authenticate(req, res, next) {
  try {
    const token = req.cookies[ACCESS_COOKIE];
    if (!token) throw new ApiError(401, 'AUTH_REQUIRED', 'Authentication is required');

    let payload;
    try {
      ({ payload } = await verifyAccessToken(token));
    } catch {
      throw new ApiError(401, 'AUTH_INVALID', 'Authentication is invalid or expired');
    }

    const session = await Session.findOne({
      _id: payload.sid,
      userId: payload.sub,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    }).select('_id');
    if (!session) throw new ApiError(401, 'SESSION_INVALID', 'Session is no longer active');

    const user = await User.findOne({ _id: payload.sub, disabledAt: null }).select(
      'name email',
    );
    if (!user) throw new ApiError(401, 'USER_UNAVAILABLE', 'Account is unavailable');

    req.auth = { userId: user._id, sessionId: session._id };
    req.user = user;
    return next();
  } catch (error) {
    return next(error);
  }
}
