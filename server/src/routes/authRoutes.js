import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  currentUser,
  changePassword,
  acceptInvitation,
  checkEmailAvailability,
  requestPasswordReset,
  getCsrfToken,
  login,
  logout,
  refresh,
  register,
  resetPassword,
  updateProfile,
} from '../controllers/authController.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateBody } from '../middleware/validate.js';
import {
  acceptInvitationSchema,
  changePasswordSchema,
  emailAvailabilitySchema,
  forgotPasswordSchema,
  loginSchema,
  profileSchema,
  registerSchema,
  resetPasswordSchema,
} from '../schemas/authSchemas.js';
import { env } from '../config/env.js';

const router = Router();
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.NODE_ENV === 'test' ? 100 : 10,
  standardHeaders: true,
  legacyHeaders: false,
});
const emailAvailabilityLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.NODE_ENV === 'test' ? 100 : 20,
  standardHeaders: true,
  legacyHeaders: false,
});
const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: env.NODE_ENV === 'test' ? 100 : 5,
  standardHeaders: true,
  legacyHeaders: false,
});

router.get('/csrf', getCsrfToken);
router.post(
  '/email-availability',
  emailAvailabilityLimiter,
  validateBody(emailAvailabilitySchema),
  checkEmailAvailability,
);
router.post('/register', authLimiter, validateBody(registerSchema), register);
router.post('/accept-invitation', authLimiter, validateBody(acceptInvitationSchema), acceptInvitation);
router.post('/login', authLimiter, validateBody(loginSchema), login);
router.post('/forgot-password', passwordResetLimiter, validateBody(forgotPasswordSchema), requestPasswordReset);
router.post('/reset-password', passwordResetLimiter, validateBody(resetPasswordSchema), resetPassword);
router.post('/refresh', authLimiter, refresh);
router.post('/logout', logout);
router.get('/me', authenticate, currentUser);
router.patch('/me', authenticate, validateBody(profileSchema), updateProfile);
router.post('/change-password', authenticate, validateBody(changePasswordSchema), changePassword);

export default router;
