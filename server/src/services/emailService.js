import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { ApiError } from '../lib/ApiError.js';

export function assertEmailConfigured() {
  if (!env.SMTP_HOST || !env.SMTP_FROM || Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASS)) {
    throw new ApiError(503, 'EMAIL_NOT_CONFIGURED', 'Password recovery email is not configured');
  }
}

export async function sendPasswordResetEmail(email, resetUrl) {
  assertEmailConfigured();

  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE === 'true',
    ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } } : {}),
  });
  await transport.sendMail({
    from: env.SMTP_FROM,
    to: email,
    subject: 'Reset your TaskFlow password',
    text: `Use this link to reset your TaskFlow password. It expires in 30 minutes:\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
  });
}
