import crypto from 'node:crypto';

const OTP_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_MAX_ATTEMPTS = 5;

interface OtpChallenge {
  userId: string;
  phone10: string;
  otpHash: string;
  expiresAt: number;
  resendAvailableAt: number;
  attempts: number;
}

const activeChallenges = new Map<string, OtpChallenge>();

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

function hashOtp(userId: string, phone10: string, otp: string): string {
  return crypto
    .createHmac('sha256', OTP_SECRET)
    .update(`${userId}:${phone10}:${otp}`)
    .digest('hex');
}

export function createOtpChallenge(
  userId: string,
  phone10: string,
):
  | { ok: true; otp: string; expiresInSeconds: number; resendCooldownSeconds: number }
  | { ok: false; retryAfterSeconds: number; error: string } {
  const now = Date.now();
  const existing = activeChallenges.get(userId);
  if (existing && existing.resendAvailableAt > now) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resendAvailableAt - now) / 1000));
    return {
      ok: false,
      retryAfterSeconds,
      error: `Please wait ${retryAfterSeconds} seconds before requesting another OTP.`,
    };
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const challenge: OtpChallenge = {
    userId,
    phone10,
    otpHash: hashOtp(userId, phone10, otp),
    expiresAt: now + OTP_TTL_MS,
    resendAvailableAt: now + OTP_RESEND_COOLDOWN_MS,
    attempts: 0,
  };
  activeChallenges.set(userId, challenge);

  return {
    ok: true,
    otp,
    expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
    resendCooldownSeconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
  };
}

export function clearOtpChallenge(userId: string): void {
  activeChallenges.delete(userId);
}

export function verifyOtpChallenge(
  userId: string,
  phone10: string,
  otpInput: string,
): { ok: true } | { ok: false; error: string } {
  const challenge = activeChallenges.get(userId);
  if (!challenge) {
    return {
      ok: false,
      error: 'No active OTP found. Please request a new OTP to your registered mobile number.',
    };
  }
  if (Date.now() > challenge.expiresAt) {
    activeChallenges.delete(userId);
    return {
      ok: false,
      error: 'This OTP has expired. Please request a fresh OTP.',
    };
  }
  if (challenge.phone10 !== phone10) {
    return {
      ok: false,
      error: 'Mobile number does not match the OTP request.',
    };
  }
  if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
    activeChallenges.delete(userId);
    return {
      ok: false,
      error: 'Too many invalid OTP attempts. Please request a new OTP.',
    };
  }

  const providedHash = hashOtp(userId, phone10, otpInput.trim());
  const a = Buffer.from(providedHash, 'hex');
  const b = Buffer.from(challenge.otpHash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    challenge.attempts += 1;
    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - challenge.attempts);
    if (remaining === 0) {
      activeChallenges.delete(userId);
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
  activeChallenges.delete(userId);
  return { ok: true };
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
    'SMS OTP service is not configured yet. Please add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER (or FAST2SMS_API_KEY) in Secrets.',
  );
}
