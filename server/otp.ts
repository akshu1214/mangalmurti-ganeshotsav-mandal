import crypto from 'node:crypto';
import nodemailer from 'nodemailer';

export type OtpChannel = 'email' | 'sms';

export interface StoredOtpChallenge {
  userId: string;
  channel: OtpChannel;
  target: string;
  otpSalt: string;
  otpHash: string;
  expiresAt: number;
  resendAvailableAt: number;
  attempts: number;
}

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_MAX_ATTEMPTS = 5;

export function normalizeIndianPhone10(raw: string | undefined | null): string {
  if (!raw) return '';
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

export function formatIndianE164(raw: string): string {
  const ten = normalizeIndianPhone10(raw);
  return ten.length === 10 ? `+91${ten}` : raw.trim();
}

export function isSmsOtpConfigured(): boolean {
  const hasTwilio = Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_FROM_NUMBER?.trim(),
  );
  const hasFast2Sms = Boolean(process.env.FAST2SMS_API_KEY?.trim());
  return hasTwilio || hasFast2Sms;
}

export function getConfiguredEmailProvider(): 'gmail' | 'smtp' | 'brevo' | 'resend' | null {
  if (process.env.GMAIL_USER?.trim() && process.env.GMAIL_APP_PASSWORD?.trim()) {
    return 'gmail';
  }
  if (
    process.env.SMTP_HOST?.trim() &&
    process.env.SMTP_USER?.trim() &&
    process.env.SMTP_PASS?.trim()
  ) {
    return 'smtp';
  }
  if (process.env.BREVO_API_KEY?.trim() && process.env.BREVO_SENDER_EMAIL?.trim()) {
    return 'brevo';
  }
  if (process.env.RESEND_API_KEY?.trim()) {
    return 'resend';
  }
  return null;
}

export function isEmailOtpConfigured(): boolean {
  return getConfiguredEmailProvider() !== null;
}

function hashOtpWithSalt(
  userId: string,
  channel: OtpChannel,
  target: string,
  otp: string,
  salt: string,
): string {
  return crypto
    .scryptSync(`${userId}:${channel}:${target}:${otp}`, salt, 32)
    .toString('hex');
}

function pruneExpiredChallenges(store: StoredOtpChallenge[], now: number): void {
  for (let i = store.length - 1; i >= 0; i -= 1) {
    if (!store[i] || store[i].expiresAt <= now) {
      store.splice(i, 1);
    }
  }
}

export function createOtpChallenge(
  store: StoredOtpChallenge[],
  userId: string,
  channel: OtpChannel,
  target: string,
):
  | { ok: true; otp: string; expiresInSeconds: number; resendCooldownSeconds: number }
  | { ok: false; retryAfterSeconds: number; error: string } {
  const now = Date.now();
  pruneExpiredChallenges(store, now);

  const existingIdx = store.findIndex((c) => c.userId === userId && c.channel === channel);
  if (existingIdx !== -1 && store[existingIdx].resendAvailableAt > now) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((store[existingIdx].resendAvailableAt - now) / 1000),
    );
    return {
      ok: false,
      retryAfterSeconds,
      error: `Please wait ${retryAfterSeconds} seconds before requesting another OTP.`,
    };
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const otpSalt = crypto.randomBytes(16).toString('hex');
  const challenge: StoredOtpChallenge = {
    userId,
    channel,
    target,
    otpSalt,
    otpHash: hashOtpWithSalt(userId, channel, target, otp, otpSalt),
    expiresAt: now + OTP_TTL_MS,
    resendAvailableAt: now + OTP_RESEND_COOLDOWN_MS,
    attempts: 0,
  };

  if (existingIdx !== -1) {
    store[existingIdx] = challenge;
  } else {
    store.push(challenge);
  }

  return {
    ok: true,
    otp,
    expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
    resendCooldownSeconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
  };
}

export function clearOtpChallenge(
  store: StoredOtpChallenge[],
  userId: string,
  channel: OtpChannel,
): void {
  for (let i = store.length - 1; i >= 0; i -= 1) {
    if (store[i].userId === userId && store[i].channel === channel) {
      store.splice(i, 1);
    }
  }
}

export function verifyOtpChallenge(
  store: StoredOtpChallenge[],
  userId: string,
  channel: OtpChannel,
  target: string,
  otpInput: string,
): { ok: true } | { ok: false; error: string } {
  const now = Date.now();
  pruneExpiredChallenges(store, now);

  const idx = store.findIndex((c) => c.userId === userId && c.channel === channel);
  if (idx === -1) {
    return {
      ok: false,
      error:
        channel === 'email'
          ? 'No active OTP found. Please request a new OTP to your registered email.'
          : 'No active OTP found. Please request a new OTP to your registered mobile number.',
    };
  }

  const challenge = store[idx];
  if (now > challenge.expiresAt) {
    store.splice(idx, 1);
    return {
      ok: false,
      error: 'This OTP has expired. Please request a fresh OTP.',
    };
  }
  if (challenge.target !== target) {
    return {
      ok: false,
      error:
        channel === 'email'
          ? 'Email address does not match the OTP request.'
          : 'Mobile number does not match the OTP request.',
    };
  }
  if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
    store.splice(idx, 1);
    return {
      ok: false,
      error: 'Too many invalid OTP attempts. Please request a new OTP.',
    };
  }

  const providedHash = hashOtpWithSalt(
    userId,
    channel,
    target,
    otpInput.trim(),
    challenge.otpSalt,
  );
  const a = Buffer.from(providedHash, 'hex');
  const b = Buffer.from(challenge.otpHash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    challenge.attempts += 1;
    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - challenge.attempts);
    if (remaining === 0) {
      store.splice(idx, 1);
      return {
        ok: false,
        error: 'Too many invalid OTP attempts. Please request a new OTP.',
      };
    }
    return {
      ok: false,
      error: `Invalid OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
    };
  }

  // Single-use OTP: delete immediately upon verified match
  store.splice(idx, 1);
  return { ok: true };
}

function stripHeaderControls(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendEmailOtp(params: {
  toEmail: string;
  userName: string;
  otp: string;
  mandalName: string;
}): Promise<{ provider: 'gmail' | 'smtp' | 'brevo' | 'resend' }> {
  const provider = getConfiguredEmailProvider();
  if (!provider) {
    throw new Error(
      'Free Email OTP is not configured yet. Add GMAIL_USER and GMAIL_APP_PASSWORD (free Gmail App Password) in your environment variables.',
    );
  }

  const safeMandal = stripHeaderControls(params.mandalName || 'Mangalmurti Mandal');
  const safeRecipient = stripHeaderControls(params.toEmail);
  const safeUserName = escapeHtml(params.userName || 'Committee Member');
  const safeMandalHtml = escapeHtml(safeMandal);
  const safeOtp = escapeHtml(params.otp);

  const subject = `${params.otp} is your password reset OTP — ${safeMandal}`;
  const textBody = [
    `Namaskar ${params.userName || 'Committee Member'},`,
    '',
    `Your one-time password (OTP) to reset your account password for ${safeMandal} is:`,
    '',
    `    ${params.otp}`,
    '',
    'This code is valid for 10 minutes and can only be used once.',
    'If you did not request a password reset, please ignore this email.',
    '',
    `— ${safeMandal}`,
  ].join('\n');

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; background: #fffbf5; border: 1px solid #f5d0a9; border-radius: 12px; overflow: hidden;">
      <div style="background: linear-gradient(135deg, #c2410c, #ea580c); padding: 20px 24px; color: #ffffff;">
        <div style="font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; opacity: 0.9;">Password Reset Verification</div>
        <div style="font-size: 18px; font-weight: 700; margin-top: 4px;">${safeMandalHtml}</div>
      </div>
      <div style="padding: 24px; color: #292524; line-height: 1.6; font-size: 14px;">
        <p style="margin: 0 0 12px;">Namaskar <strong>${safeUserName}</strong>,</p>
        <p style="margin: 0 0 16px;">Use the 6-digit verification code below to reset your password:</p>
        <div style="background: #fff7ed; border: 2px dashed #ea580c; border-radius: 10px; padding: 16px; text-align: center; margin: 0 0 16px;">
          <span style="font-family: 'Courier New', monospace; font-size: 32px; font-weight: 800; letter-spacing: 0.25em; color: #9a3412;">${safeOtp}</span>
        </div>
        <p style="margin: 0 0 8px; font-size: 13px; color: #57534e;">This OTP expires in <strong>10 minutes</strong> and can only be used once. Never share this code with anyone.</p>
        <p style="margin: 0; font-size: 12px; color: #78716c;">If you did not request a password reset, you can safely ignore this email.</p>
      </div>
    </div>
  `.trim();

  if (provider === 'gmail') {
    const gmailUser = stripHeaderControls(process.env.GMAIL_USER!.trim());
    // Google displays App Passwords in 4-char space-separated groups; strip spaces safely
    const gmailPass = process.env.GMAIL_APP_PASSWORD!.replace(/\s+/g, '').trim();
    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: gmailUser, pass: gmailPass },
    });
    await transporter.sendMail({
      from: `"${safeMandal.replace(/"/g, '')}" <${gmailUser}>`,
      to: safeRecipient,
      subject,
      text: textBody,
      html: htmlBody,
    });
    return { provider: 'gmail' };
  }

  if (provider === 'smtp') {
    const host = stripHeaderControls(process.env.SMTP_HOST!.trim());
    const portRaw = Number.parseInt(process.env.SMTP_PORT?.trim() || '587', 10);
    const port = Number.isFinite(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : 587;
    const user = stripHeaderControls(process.env.SMTP_USER!.trim());
    const pass = process.env.SMTP_PASS!.trim();
    const fromEmail = stripHeaderControls(process.env.SMTP_FROM?.trim() || user);

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    });
    await transporter.sendMail({
      from: fromEmail.includes('<') ? fromEmail : `"${safeMandal.replace(/"/g, '')}" <${fromEmail}>`,
      to: safeRecipient,
      subject,
      text: textBody,
      html: htmlBody,
    });
    return { provider: 'smtp' };
  }

  if (provider === 'brevo') {
    const apiKey = process.env.BREVO_API_KEY!.trim();
    const senderEmail = stripHeaderControls(process.env.BREVO_SENDER_EMAIL!.trim());
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: safeMandal, email: senderEmail },
        to: [{ email: safeRecipient, name: params.userName || safeRecipient }],
        subject,
        textContent: textBody,
        htmlContent: htmlBody,
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Brevo email delivery failed (${res.status}): ${errText.slice(0, 180)}`);
    }
    return { provider: 'brevo' };
  }

  // Resend API
  const resendKey = process.env.RESEND_API_KEY!.trim();
  const resendFrom = stripHeaderControls(
    process.env.RESEND_FROM?.trim() || `${safeMandal.replace(/[<>"]/g, '')} <onboarding@resend.dev>`,
  );
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: resendFrom,
      to: [safeRecipient],
      subject,
      text: textBody,
      html: htmlBody,
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Resend email delivery failed (${res.status}): ${errText.slice(0, 180)}`);
  }
  return { provider: 'resend' };
}

export async function sendSmsOtp(
  phone10: string,
  otp: string,
  mandalName: string,
): Promise<{ provider: 'twilio' | 'fast2sms' }> {
  const twilioSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const twilioToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const twilioFrom = process.env.TWILIO_FROM_NUMBER?.trim();

  if (twilioSid && twilioToken && twilioFrom) {
    const toE164 = formatIndianE164(phone10);
    const body = new URLSearchParams({
      To: toE164,
      From: twilioFrom,
      Body: `${otp} is your OTP to reset your password for ${mandalName}. Valid for 10 minutes. Do not share this code with anyone.`,
    });
    const authHeader = Buffer.from(`${twilioSid}:${twilioToken}`, 'utf8').toString('base64');
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      },
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Twilio SMS delivery failed (${res.status}): ${errText.slice(0, 180)}`);
    }
    return { provider: 'twilio' };
  }

  const fast2SmsKey = process.env.FAST2SMS_API_KEY?.trim();
  if (fast2SmsKey) {
    const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: fast2SmsKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        route: 'otp',
        variables_values: otp,
        numbers: phone10,
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Fast2SMS delivery failed (${res.status}): ${errText.slice(0, 180)}`);
    }
    return { provider: 'fast2sms' };
  }

  throw new Error(
    'SMS OTP service is not configured yet. You can use free Email OTP instead, or add Twilio / Fast2SMS keys in your environment variables.',
  );
}
