import './server/loadEnv.ts';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  decodeTokenForRevocation,
  getPermissionsForRole,
  getSessionSecretSource,
  hashPassword,
  isSafeMediaUrl,
  logSessionSecretStartupWarning,
  maskAddress,
  maskEmail,
  maskPhone,
  parseSessionCookie,
  revokeToken,
  signToken,
  verifyPassword,
  verifyPlainPasscodeTimingSafe,
  verifyToken,
} from './server/auth.ts';
import {
  clearOtpChallenge,
  createOtpChallenge,
  formatIndianE164,
  isEmailOtpConfigured,
  isSmsOtpConfigured,
  normalizeIndianPhone10,
  sendEmailOtp,
  sendSmsOtp,
  verifyOtpChallenge,
} from './server/otp.ts';
import {
  appendAuditLog,
  cleanupDeletedRecordReferences,
  flushDatabaseStorage,
  generateNextMemberCode,
  generateNextReceiptNo,
  getDeletionPolicyDiagnostics,
  getOrCreatePersistentSessionSecret,
  getStorageDiagnostics,
  hasPendingDatabaseWrites,
  initDatabaseStorage,
  invalidateDatabaseCache,
  isSessionJtiRevoked,
  loadDatabase,
  nextId,
  purgeAllBusinessData,
  recordDeletionTombstones,
  recordRevokedSessionToken,
  reloadFreshDatabaseForMutation,
  saveDatabase,
  stripPasswordHash,
  syncDatabaseBeforeRequest,
  verifyAllBusinessDataPurged,
  verifyRecordsDeleted,
  withDatabaseMutationLock,
  type StoredUser,
} from './server/store.ts';
import { isSupabaseConfigured } from './server/supabaseStore.ts';
import {
  buildPoliteFallbackReply,
  extractDocumentWithBappa,
  isGeminiConfigured,
  normalizeHistoryItems,
  runBappaAgentTurn,
} from './server/gemini.ts';
import {
  prepareCreateActionPlan,
  prepareDeleteActionPlan,
  prepareUpdateActionPlan,
  searchDonationsInDb,
  searchEventsTool,
  searchExpensesInDb,
  searchInventoryInDb,
  searchPendingApprovalsInDb,
  searchTasksInDb,
  searchVisitorsInDb,
  searchVolunteersInDb,
} from './server/aiCrudEngine.ts';
import { createAiAndYearRouter } from './server/aiRoutes.ts';
import { computeYearLedgers, ensureFestivalYearExists } from './server/yearLedger.ts';
import type { RolePermissions, UserRole } from './src/types/mandal.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface AuthedRequest extends Request {
  authUser?: StoredUser;
  authToken?: string;
  authSource?: 'bearer' | 'cookie';
}

const ROLES = ['Super Admin', 'Treasurer', 'Secretary', 'Committee Member', 'Viewer'] as const;
const PAYMENT_METHODS = ['Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Other'] as const;

const DIGIT_RE = /\d/;
const LETTER_RE = /[A-Za-z\u0900-\u097F]/;

const strictRequiredName = (label: string, max = 100) =>
  z
    .string()
    .trim()
    .min(2, `${label} must be at least 2 characters`)
    .max(max)
    .refine((v) => !DIGIT_RE.test(v), { message: `${label} cannot contain numbers` });

const strictOptionalName = (label: string, max = 120) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .default('')
    .refine((v) => !v || !DIGIT_RE.test(v), { message: `${label} cannot contain numbers` });

function isValidIndianMobile(v: string): boolean {
  const digits = v.replace(/\D/g, '');
  const ten =
    digits.length === 12 && digits.startsWith('91')
      ? digits.slice(2)
      : digits.length === 11 && digits.startsWith('0')
        ? digits.slice(1)
        : digits;
  return /^[6-9]\d{9}$/.test(ten);
}

const strictRequiredPhone = z
  .string()
  .trim()
  .min(10, 'Enter a valid 10-digit Indian mobile number')
  .max(20)
  .refine((v) => !LETTER_RE.test(v), { message: 'Mobile number cannot contain letters' })
  .refine((v) => /^[0-9+\-\s]+$/.test(v), { message: 'Mobile number must contain digits only' })
  .refine((v) => isValidIndianMobile(v), {
    message: 'Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9',
  });

const strictOptionalPhone = z
  .string()
  .trim()
  .max(20)
  .optional()
  .default('')
  .refine((v) => !v || !LETTER_RE.test(v), { message: 'Mobile number cannot contain letters' })
  .refine((v) => !v || /^[0-9+\-\s]+$/.test(v), { message: 'Mobile number must contain digits only' })
  .refine((v) => !v || isValidIndianMobile(v), {
    message: 'Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9',
  });

const safeUrlSchema = z
  .string()
  .max(4_500_000)
  .optional()
  .refine((val) => isSafeMediaUrl(val), { message: 'Unsupported or unsafe media URL' });

const bootstrapSchema = z.object({
  name: strictOptionalName('Full name', 80),
  email: z.string().trim().email().max(120).optional().or(z.literal('')),
  phone: strictOptionalPhone,
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  designation: strictOptionalName('Designation', 80),
});

const sendResetOtpSchema = z
  .object({
    channel: z.enum(['email', 'sms']).optional(),
    phone: strictOptionalPhone,
    email: z.string().trim().email().max(120).optional().or(z.literal('')),
  })
  .superRefine((data, ctx) => {
    const channel = data.channel ?? (data.phone && !data.email ? 'sms' : 'email');
    if (channel === 'email' && !data.email) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Enter your registered account email address',
      });
    }
    if (channel === 'sms' && !data.phone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['phone'],
        message: 'Enter a valid 10-digit Indian mobile number',
      });
    }
  });

const resetPasswordWithOtpSchema = z
  .object({
    channel: z.enum(['email', 'sms']).optional(),
    phone: strictOptionalPhone,
    email: z.string().trim().email().max(120).optional().or(z.literal('')),
    otp: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'Enter a valid 6-digit OTP code'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
  })
  .superRefine((data, ctx) => {
    const channel = data.channel ?? (data.phone && !data.email ? 'sms' : 'email');
    if (channel === 'email' && !data.email) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Enter your registered account email address',
      });
    }
    if (channel === 'sms' && !data.phone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['phone'],
        message: 'Enter a valid 10-digit Indian mobile number',
      });
    }
  });

const loginSchema = z.object({
  email: z.string().trim().max(120).optional().default(''),
  password: z.string().min(1, 'Password is required').max(128),
});

const LOGIN_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const LOGIN_MAX_FAILURES = 10;
const loginFailuresByIp = new Map<string, { count: number; resetAt: number }>();

function getClientIpKey(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  const raw = Array.isArray(fwd) ? fwd[0] : typeof fwd === 'string' ? fwd.split(',')[0] : req.ip;
  return (raw || 'unknown').trim();
}

function checkLoginRateLimit(ipKey: string): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const now = Date.now();
  const entry = loginFailuresByIp.get(ipKey);
  if (!entry || entry.resetAt <= now) {
    loginFailuresByIp.delete(ipKey);
    return { allowed: true };
  }
  if (entry.count >= LOGIN_MAX_FAILURES) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true };
}

function recordLoginFailure(ipKey: string): void {
  const now = Date.now();
  const entry = loginFailuresByIp.get(ipKey);
  if (!entry || entry.resetAt <= now) {
    loginFailuresByIp.set(ipKey, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearLoginFailures(ipKey: string): void {
  loginFailuresByIp.delete(ipKey);
}

const settingsSchema = z.object({
  mandalName: z.string().trim().min(2).max(120),
  tagline: z.string().trim().min(2).max(160),
  registrationNumber: z.string().trim().max(80),
  address: z.string().trim().min(3).max(240),
  contactPhone: strictRequiredPhone,
  contactEmail: z.string().trim().email().max(120),
  festivalName: z.string().trim().min(2).max(80),
  festivalStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  festivalEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  annualBudget: z.number().finite().min(0).max(1_000_000_000),
  upiId: z.string().trim().max(100),
});

const memberSchema = z.object({
  name: strictRequiredName('Member name', 100),
  phone: strictOptionalPhone,
  email: z.string().trim().email().max(120).optional().or(z.literal('')).default(''),
  address: z.string().trim().max(240).optional().default(''),
  role: strictOptionalName('Role', 60).transform((v) => v || 'Member'),
  designation: z.string().trim().max(120).optional().default(''),
  joiningDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .default(() => new Date().toISOString().slice(0, 10)),
  status: z.enum(['Active', 'Inactive', 'Honorary']).optional().default('Active'),
  photoUrl: safeUrlSchema,
  bloodGroup: z.string().trim().max(10).optional(),
  notes: z.string().trim().max(500).optional(),
});

const donationSchema = z.object({
  donorName: strictRequiredName('Donor name', 120),
  donorPhone: strictOptionalPhone,
  donorEmail: z.string().trim().email().max(120).optional().or(z.literal('')),
  donorAddress: z.string().trim().max(240).optional(),
  memberId: z.string().trim().max(60).optional(),
  receiptNo: z.string().trim().max(60).optional(),
  festivalYear: z.number().int().min(1980).max(2100).optional(),
  amount: z.number().finite().positive().max(100_000_000),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentMethod: z.enum(PAYMENT_METHODS).optional().default('Cash'),
  category: z.string().trim().max(80).optional().default('Mandal General Fund'),
  purpose: z.string().trim().max(200).optional().default('Ganeshotsav Seva'),
  status: z.enum(['Completed', 'Pending']).optional().default('Completed'),
  notes: z.string().trim().max(400).optional(),
});

const expenseSchema = z.object({
  title: z.string().trim().min(2).max(140),
  festivalYear: z.number().int().min(1980).max(2100).optional(),
  quantity: z.number().finite().positive().max(100_000).optional(),
  unitPrice: z.number().finite().nonnegative().max(100_000_000).optional(),
  amount: z.number().finite().positive().max(100_000_000),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  category: z.string().trim().max(80).optional().default('General'),
  description: z.string().trim().max(600).optional().default(''),
  vendorName: strictOptionalName('Paid to / Vendor', 120),
  vendorPhone: strictOptionalPhone.optional(),
  paymentMethod: z.enum(PAYMENT_METHODS).optional().default('Cash'),
  billUrl: safeUrlSchema,
  billName: z.string().trim().max(140).optional(),
});

const expenseReviewSchema = z.object({
  status: z.enum(['Approved', 'Rejected']),
  rejectionReason: z.string().trim().max(300).optional(),
});

const eventSchema = z.object({
  name: z.string().trim().min(2).max(140),
  type: z.enum(['Aarti', 'Cultural', 'Competition', 'Prasad & Annadan', 'Procession', 'Meeting']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  venue: z.string().trim().min(2).max(140),
  description: z.string().trim().min(2).max(600),
  budget: z.number().finite().min(0).max(100_000_000),
  actualSpend: z.number().finite().min(0).max(100_000_000),
  expectedAttendance: z.number().int().min(0).max(1_000_000),
  actualAttendance: z.number().int().min(0).max(1_000_000),
  coordinator: z.string().trim().min(2).max(100),
  status: z.enum(['Upcoming', 'Ongoing', 'Completed', 'Cancelled']),
  isDailyAarti: z.boolean().optional(),
});

const inventorySchema = z.object({
  name: z.string().trim().min(2).max(140),
  category: z.string().trim().min(2).max(80),
  quantity: z.number().int().min(0).max(1_000_000),
  unit: z.string().trim().min(1).max(30),
  minStock: z.number().int().min(0).max(1_000_000),
  ownership: z.enum(['Owned', 'Rented', 'Borrowed']),
  vendorOrOwner: z.string().trim().max(120).optional(),
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  cost: z.number().finite().min(0).max(100_000_000),
  condition: z.enum(['Excellent', 'Good', 'Needs Repair', 'Damaged']),
  location: z.string().trim().min(2).max(140),
  notes: z.string().trim().max(400).optional(),
});

const inventoryAdjustSchema = z.object({
  quantityDelta: z.number().int().min(-100_000).max(100_000),
  action: z.string().trim().min(2).max(80),
  note: z.string().trim().min(2).max(300),
});

const taskSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().min(2).max(600),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  priority: z.enum(['Urgent', 'High', 'Medium', 'Low']),
  status: z.enum(['Pending', 'In Progress', 'Completed']),
  assigneeIds: z.array(z.string().trim().min(1)).max(20),
  category: z.string().trim().min(2).max(80),
  notes: z.string().trim().max(400).optional(),
});

const taskUpdateSchema = z.object({
  note: z.string().trim().min(2).max(400),
});

const visitorSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dailyCount: z.number().int().min(0).max(1_000_000),
  vipName: z.string().trim().max(120).optional(),
  vipDesignation: z.string().trim().max(120).optional(),
  vipArrivalTime: z.string().trim().max(20).optional(),
  escortMember: z.string().trim().max(100).optional(),
  specialArrangements: z.string().trim().max(400).optional(),
  prasadDistributed: z.number().int().min(0).max(1_000_000),
  notes: z.string().trim().max(400).optional(),
});

const volunteerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(6).max(30),
  email: z.string().trim().email().max(120).optional().or(z.literal('')),
  ageGroup: z.string().trim().min(2).max(30),
  skills: z.string().trim().min(2).max(160),
  availability: z.string().trim().min(2).max(100),
  assignedDuty: z.string().trim().min(2).max(140),
  status: z.enum(['Active', 'On Duty', 'Completed']),
  joinedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const gallerySchema = z.object({
  title: z.string().trim().min(2).max(140),
  mediaType: z.enum(['photo', 'video']),
  url: z
    .string()
    .trim()
    .min(1)
    .max(4_500_000)
    .refine((val) => isSafeMediaUrl(val), { message: 'Unsupported or unsafe media URL' }),
  year: z.number().int().min(1980).max(2100),
  eventName: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400),
});

const documentSchema = z.object({
  title: z.string().trim().min(2).max(160),
  category: z.enum([
    'Permission / NOC',
    'Financial Bill',
    'Registration',
    'Meeting Minutes',
    'Insurance',
    'Other',
  ]),
  year: z.number().int().min(1980).max(2100),
  documentNo: z.string().trim().min(2).max(80),
  issuedBy: z.string().trim().min(2).max(120),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
  fileUrl: safeUrlSchema,
  fileName: z.string().trim().max(140).optional(),
  notes: z.string().trim().max(400).optional(),
});

const createUserSchema = z.object({
  name: strictRequiredName('Full name', 100),
  email: z.string().trim().email().max(120),
  phone: strictOptionalPhone,
  password: z.string().min(8).max(128),
  role: z.enum(ROLES),
  designation: strictRequiredName('Designation', 80),
});

const updateUserSchema = z.object({
  name: strictRequiredName('Full name', 100).optional(),
  phone: strictOptionalPhone.optional(),
  role: z.enum(ROLES).optional(),
  designation: strictRequiredName('Designation', 80).optional(),
  active: z.boolean().optional(),
  password: z.string().min(8).max(128).optional(),
});

const assistantChatSchema = z.object({
  message: z.preprocess(
    (v) => (typeof v === 'string' ? v : ''),
    z.string().trim().max(4000),
  ),
  lang: z.enum(['en', 'mr']).catch('en').default('en'),
  history: z.unknown().optional(),
});

const assistantExtractSchema = z.object({
  fileName: z.string().trim().min(1).max(160),
  dataUrl: z
    .string()
    .min(20)
    .max(5_000_000)
    .regex(/^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,[A-Za-z0-9+/=]+$/, {
      message: 'Only PNG, JPEG, WebP images or PDF documents up to 3.5 MB are supported.',
    }),
  lang: z.enum(['en', 'mr']).default('en'),
});

function buildAssistantContextSummary(
  db: ReturnType<typeof loadDatabase>,
  canViewSensitivePII: boolean,
): string {
  const completedDonations = db.donations.filter((d) => d.status === 'Completed');
  const pendingDonations = db.donations.filter((d) => d.status === 'Pending');
  const totalDonations = completedDonations.reduce((sum, d) => sum + d.amount, 0);
  const pendingDonationTotal = pendingDonations.reduce((sum, d) => sum + d.amount, 0);

  const approvedExpenses = db.expenses.filter((e) => e.status === 'Approved');
  const pendingExpenses = db.expenses.filter((e) => e.status === 'Pending');
  const totalExpenses = approvedExpenses.reduce((sum, e) => sum + e.amount, 0);
  const pendingExpenseTotal = pendingExpenses.reduce((sum, e) => sum + e.amount, 0);
  const availableBalance = totalDonations - totalExpenses;

  const recentDonations = db.donations.slice(0, 8).map((d) => ({
    receiptNo: d.receiptNo,
    donorName: d.donorName,
    phone: canViewSensitivePII ? d.donorPhone : maskPhone(d.donorPhone),
    amount: d.amount,
    date: d.date,
    method: d.paymentMethod,
    category: d.category,
    status: d.status,
  }));

  const recentExpenses = db.expenses.slice(0, 8).map((e) => ({
    title: e.title,
    vendor: e.vendorName,
    amount: e.amount,
    date: e.date,
    category: e.category,
    status: e.status,
  }));

  const summary = {
    mandal: {
      name: db.settings.mandalName,
      address: db.settings.address,
      registrationNumber: db.settings.registrationNumber,
      upiId: db.settings.upiId,
      festivalName: db.settings.festivalName,
      festivalStartDate: db.settings.festivalStartDate,
      festivalEndDate: db.settings.festivalEndDate,
      annualBudget: db.settings.annualBudget,
    },
    financials: {
      completedDonationsCount: completedDonations.length,
      totalCompletedDonationsINR: totalDonations,
      pendingDonationsCount: pendingDonations.length,
      pendingDonationsTotalINR: pendingDonationTotal,
      approvedExpensesCount: approvedExpenses.length,
      totalApprovedExpensesINR: totalExpenses,
      pendingExpensesCount: pendingExpenses.length,
      pendingExpensesTotalINR: pendingExpenseTotal,
      availableBalanceINR: availableBalance,
      budgetUtilizationPct:
        db.settings.annualBudget > 0
          ? Math.round((totalExpenses / db.settings.annualBudget) * 100)
          : 0,
    },
    counts: {
      totalMembers: db.members.length,
      activeMembers: db.members.filter((m) => m.status === 'Active').length,
      galleryItems: db.gallery.length,
      documents: db.documents.length,
      festivalYearsTracked: db.festivalYears.map((y) => y.year),
    },
    yearWiseOverview: computeYearLedgers(db).map((y) => ({
      year: y.year,
      openingBalance: y.openingBalance,
      totalCollection: y.totalCollection,
      cashCollection: y.cashCollection,
      onlineCollection: y.onlineCollection,
      totalExpenses: y.totalExpenses,
      closingBalance: y.closingBalance,
      donationCount: y.donationCount,
    })),
    recentDonations,
    recentExpenses,
  };

  return JSON.stringify(summary);
}

function isSafeCookieMutationRequest(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }

  // Custom header cannot be attached cross-origin without an explicit CORS preflight
  const xRequestedWith = req.headers['x-requested-with'];
  if (typeof xRequestedWith === 'string' && xRequestedWith.toLowerCase() === 'xmlhttprequest') {
    return true;
  }

  // Fallback: verify Origin matches request host (respecting reverse proxy X-Forwarded-Host)
  const origin = req.headers.origin;
  const rawHost =
    (typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : undefined) || req.headers.host;

  if (typeof origin === 'string' && rawHost) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost === rawHost.toLowerCase()) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

function resolveAuthUser(req: AuthedRequest): StoredUser | undefined {
  let token: string | null = null;
  let source: 'bearer' | 'cookie' | undefined;

  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    token = header.slice('Bearer '.length).trim();
    source = 'bearer';
  } else {
    const cookieToken = parseSessionCookie(req.headers.cookie);
    if (cookieToken) {
      token = cookieToken;
      source = 'cookie';
    }
  }

  if (!token) return undefined;
  const db = loadDatabase();
  const persistedSecret =
    typeof db.authSessionSecret === 'string' && db.authSessionSecret.trim().length >= 32
      ? db.authSessionSecret.trim()
      : undefined;
  const payload = verifyToken(token, {
    persistentSecret: persistedSecret,
    isJtiRevoked: (jti) => isSessionJtiRevoked(db, jti),
  });
  if (!payload) return undefined;

  if (payload.userId === 'env-super-admin') {
    if (!process.env.ADMIN_PASSCODE?.trim()) {
      return undefined;
    }
    req.authToken = token;
    req.authSource = source;
    return {
      id: 'env-super-admin',
      name: 'Mandal Super Admin',
      email: 'admin@mandal.local',
      role: 'Super Admin',
      designation: 'Configured Administrator',
      active: true,
      createdAt: new Date().toISOString(),
      passwordHash: '',
    };
  }

  const user = db.users.find((u) => u.id === payload.userId && u.active);
  if (!user) return undefined;
  req.authToken = token;
  req.authSource = source;
  return user;
}

function resolveSigningSecret(db: ReturnType<typeof loadDatabase>): string | undefined {
  const source = getSessionSecretSource(db.authSessionSecret);
  if (source === 'env-session-secret' || source === 'env-admin-passcode') {
    return undefined;
  }
  return getOrCreatePersistentSessionSecret(db);
}

function attachOptionalAuth(req: AuthedRequest, _res: Response, next: NextFunction): void {
  req.authUser = resolveAuthUser(req);
  next();
}

function requirePermission(permission: keyof RolePermissions) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const user = resolveAuthUser(req);
    if (!user) {
      res.status(401).json({ error: 'Please sign in to perform this action.' });
      return;
    }
    const perms = getPermissionsForRole(user.role);
    if (!perms[permission]) {
      res.status(403).json({
        error: `Your role (${user.role}) does not have permission for this action.`,
      });
      return;
    }
    req.authUser = user;
    next();
  };
}

function formatZodError(err: z.ZodError): string {
  const first = err.issues[0];
  if (!first) return 'Invalid input provided.';
  return `${first.path.join('.') || 'Input'}: ${first.message}`;
}

export interface CreateAppOptions {
  serveFrontend?: boolean;
  serverless?: boolean;
}

export async function createApp(options: CreateAppOptions = {}) {
  const serveFrontend = options.serveFrontend ?? !process.env.VERCEL;
  const isServerless = options.serverless ?? Boolean(process.env.VERCEL);

  await initDatabaseStorage();

  const startupStorage = getStorageDiagnostics();
  let hasPersistedSecret = false;
  if (!startupStorage.supabaseConfigured || startupStorage.supabaseHydrated) {
    try {
      const startupDb = loadDatabase();
      hasPersistedSecret =
        typeof startupDb.authSessionSecret === 'string' &&
        startupDb.authSessionSecret.trim().length >= 32;
    } catch {
      hasPersistedSecret = false;
    }
  }
  logSessionSecretStartupWarning({
    hasPersistedSecret,
    storageMode: startupStorage.storageMode,
  });

  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '16mb' }));

  // Never cache live Mandal API responses in browsers or edge proxies
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  // Enforce CSRF protection on cookie-authenticated state-changing API requests
  app.use('/api', (req, res, next) => {
    const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
    const hasSessionCookie = Boolean(parseSessionCookie(req.headers.cookie));
    if (!hasBearer && hasSessionCookie && !isSafeCookieMutationRequest(req)) {
      res.status(403).json({
        error: 'Blocked cross-site state-changing request. Please reload the page and try again.',
      });
      return;
    }
    next();
  });

  // Whenever Supabase is configured (both Vercel serverless and standalone Node):
  // 1. Sync latest state from Supabase BEFORE every API route (blocking mutations if Supabase is unreachable)
  // 2. Flush queued Supabase writes BEFORE sending the HTTP response — if Supabase rejects the write,
  //    invalidate local cache and return HTTP 503 instead of falsely reporting success.
  if (isSupabaseConfigured()) {
    app.use('/api', async (req, res, next) => {
      if (req.path === '/health') {
        next();
        return;
      }

      const method = req.method.toUpperCase();
      const isMutation = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
      // Streaming AI & async import routes manage their own fine-grained locks around each DB read/write
      const managesOwnLock =
        /^\/ai\/conversations\/[^/]+\/(messages|regenerate)$/.test(req.path) ||
        req.path === '/yearly/import' ||
        req.path === '/auth/forgot-password/send-otp';

      const handleRequest = async () => {
        try {
          await syncDatabaseBeforeRequest(isMutation);
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : 'Unable to reach Supabase database. Please verify connection and retry.';
          res.status(503).json({ error: message });
          return;
        }

        // Intercept res.json so queued DB mutations are flushed and verified BEFORE headers/status are sent
        const origJson = res.json.bind(res);
        res.json = ((body?: unknown) => {
          if (!hasPendingDatabaseWrites()) {
            return origJson(body);
          }
          void flushDatabaseStorage()
            .then(() => {
              if (!res.headersSent) {
                origJson(body);
              }
            })
            .catch((flushErr) => {
              invalidateDatabaseCache();
              const errObj = flushErr as Error & { httpStatus?: number; conflict?: boolean };
              const message =
                errObj instanceof Error
                  ? errObj.message
                  : 'Database persistence failed. No changes were committed.';
              console.error('Supabase write flush error:', message);
              if (!res.headersSent) {
                res.status(errObj?.conflict ? 409 : 503);
                origJson({ error: message });
              }
            });
          return res;
        }) as Response['json'];

        // Also intercept res.end for streaming routes (SSE) that do not call res.json
        const origEnd = res.end.bind(res);
        let endCalled = false;
        res.end = ((...args: Parameters<Response['end']>) => {
          if (endCalled) return res;
          endCalled = true;
          if (!hasPendingDatabaseWrites()) {
            return origEnd(...args);
          }
          void flushDatabaseStorage()
            .catch((flushErr) => {
              invalidateDatabaseCache();
              console.error(
                'Supabase stream flush error:',
                flushErr instanceof Error ? flushErr.message : 'Unknown error',
              );
            })
            .finally(() => {
              origEnd(...args);
            });
          return res;
        }) as Response['end'];

        next();
      };

      if (isMutation && !managesOwnLock) {
        // Hold the mutation lock until the HTTP response finishes flushing to Supabase
        void withDatabaseMutationLock(
          () =>
            new Promise<void>((resolve) => {
              res.once('finish', resolve);
              res.once('close', resolve);
              res.once('error', resolve);
              void handleRequest().catch(() => resolve());
            }),
        );
      } else {
        await handleRequest();
      }
    });
  }

  // --- Health & Deployment Check ---
  app.get('/api/health', (_req, res) => {
    const storage = getStorageDiagnostics();
    res.json({
      ok: true,
      supabaseConfigured: storage.supabaseConfigured,
      supabaseHydrated: storage.supabaseHydrated,
      supabaseTable: storage.supabaseTable,
      lastHydratedUpdatedAt: storage.lastHydratedUpdatedAt,
      lastWriteVerifiedAt: storage.lastWriteVerifiedAt,
      storageMode: storage.storageMode,
      storageWarning:
        storage.storageMode === 'ephemeral-tmp'
          ? 'Vercel is running without SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY). Temporary /tmp storage resets after inactivity.'
          : storage.supabaseConfigured && !storage.supabaseHydrated
            ? 'Supabase is configured but currently unreachable. Verify SUPABASE_URL, SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY), and public.mandal_state table.'
            : null,
      geminiConfigured: isGeminiConfigured(),
      emailOtpConfigured: isEmailOtpConfigured(),
      smsOtpConfigured: isSmsOtpConfigured(),
      sessionSecretConfigured: Boolean(
        process.env.SESSION_SECRET?.trim() && process.env.SESSION_SECRET.trim().length >= 16,
      ),
      sessionSecretSource: (() => {
        if (storage.supabaseConfigured && !storage.supabaseHydrated) {
          return getSessionSecretSource(undefined);
        }
        try {
          return getSessionSecretSource(loadDatabase().authSessionSecret);
        } catch {
          return getSessionSecretSource(undefined);
        }
      })(),
      persistentRevocationEnabled: true,
      runtime: isServerless ? 'vercel-serverless' : 'node-server',
      deletionPolicy:
        storage.supabaseConfigured && !storage.supabaseHydrated
          ? {
              tombstoneLedgerEnabled: true,
              freshReadAfterWriteEnabled: true,
              zeroSeedRestoration: true,
              status: 'awaiting-supabase-hydration',
            }
          : getDeletionPolicyDiagnostics(loadDatabase()),
    });
  });

  // --- Authentication Routes ---
  app.get('/api/auth/status', attachOptionalAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const hasAdmin = db.users.some((u) => u.role === 'Super Admin' && u.active);
    const envAdminConfigured = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
    const user = req.authUser ? stripPasswordHash(req.authUser) : null;
    res.json({
      hasAdmin,
      envAdminConfigured,
      emailOtpConfigured: isEmailOtpConfigured(),
      smsOtpConfigured: isSmsOtpConfigured(),
      authenticated: Boolean(user),
      user,
      permissions: getPermissionsForRole(user?.role ?? null),
    });
  });

  app.post('/api/auth/bootstrap', (req, res) => {
    const db = loadDatabase();
    const envAdminConfigured = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
    if (envAdminConfigured) {
      res.status(403).json({
        error: 'An administrator passcode is configured via environment variables. Please sign in directly.',
      });
      return;
    }
    if (db.users.some((u) => u.role === 'Super Admin')) {
      res.status(409).json({
        error: 'Super Admin account has already been claimed. Please sign in with your credentials.',
      });
      return;
    }

    const parsed = bootstrapSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    const emailLower = (parsed.data.email || 'admin@mandal.local').toLowerCase();
    const adminName = parsed.data.name || 'Mandal Super Admin';
    const phone10 = normalizeIndianPhone10(parsed.data.phone);
    const newUser: StoredUser = {
      id: nextId('usr'),
      name: adminName,
      email: emailLower,
      phone: phone10.length === 10 ? formatIndianE164(phone10) : undefined,
      role: 'Super Admin',
      designation: parsed.data.designation || 'Mandal Adhyaksha',
      active: true,
      passwordHash: hashPassword(parsed.data.password),
      createdAt: new Date().toISOString(),
      lastLoginAt: new Date().toISOString(),
    };
    db.users.push(newUser);
    appendAuditLog(db, {
      actorName: newUser.name,
      actorRole: newUser.role,
      action: 'AUTH',
      module: 'Security',
      summary: `Initial Super Admin password claimed (${emailLower})`,
    });
    const signingSecret = resolveSigningSecret(db);
    saveDatabase(db);

    const token = signToken(newUser.id, newUser.role, signingSecret);
    res.append('Set-Cookie', buildSessionCookieHeader(token));
    res.status(201).json({
      token,
      user: stripPasswordHash(newUser),
      permissions: getPermissionsForRole(newUser.role),
    });
  });

  // Helper to resolve an active committee account strictly matched to a registered mobile number
  function findUserForRegisteredPhone(
    db: ReturnType<typeof loadDatabase>,
    phone10: string,
    emailFilter?: string,
  ): StoredUser | null {
    const emailLower = emailFilter?.trim().toLowerCase() || '';
    const candidates = db.users.filter((u) => u.active);
    const filtered = emailLower
      ? candidates.filter((u) => u.email.toLowerCase() === emailLower)
      : candidates;

    for (const u of filtered) {
      // 1. Direct registered mobile number on user account
      const userPhone10 = normalizeIndianPhone10(u.phone);
      if (userPhone10 && userPhone10 === phone10) {
        return u;
      }
      // 2. Registered mobile number on linked Mandal Member record with identical email
      const linkedMember = db.members.find(
        (m) => m.email && m.email.toLowerCase() === u.email.toLowerCase(),
      );
      if (linkedMember && normalizeIndianPhone10(linkedMember.phone) === phone10) {
        return u;
      }
      // 3. Fallback for Super Admin without a separate user.phone set yet: official Mandal contact phone
      if (
        u.role === 'Super Admin' &&
        !userPhone10 &&
        normalizeIndianPhone10(db.settings.contactPhone) === phone10
      ) {
        return u;
      }
    }
    return null;
  }

  app.post('/api/auth/forgot-password/send-otp', async (req, res) => {
    const parsed = sendResetOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    const channel =
      parsed.data.channel ?? (parsed.data.phone && !parsed.data.email ? 'sms' : 'email');
    const db = loadDatabase();
    if (!Array.isArray(db.otpChallenges)) {
      db.otpChallenges = [];
    }

    if (channel === 'email') {
      const emailLower = (parsed.data.email || '').trim().toLowerCase();
      const user = db.users.find((u) => u.active && u.email.toLowerCase() === emailLower);
      if (!user) {
        res.status(404).json({
          error:
            'No active committee account matches this email address. Please verify the email or contact your Super Admin.',
        });
        return;
      }

      if (!isEmailOtpConfigured()) {
        res.status(503).json({
          error:
            'Free Email OTP is not configured yet. Add GMAIL_USER and GMAIL_APP_PASSWORD (free Gmail App Password) in your environment variables.',
          emailNotConfigured: true,
        });
        return;
      }

      const challenge = createOtpChallenge(db.otpChallenges, user.id, 'email', user.email.toLowerCase());
      if (!challenge.ok) {
        res.status(429).json({
          error: challenge.error,
          retryAfterSeconds: challenge.retryAfterSeconds,
        });
        return;
      }

      saveDatabase(db);

      try {
        await sendEmailOtp({
          toEmail: user.email,
          userName: user.name,
          otp: challenge.otp,
          mandalName: db.settings.mandalName || 'Mangalmurti Mandal',
        });
      } catch (err) {
        await withDatabaseMutationLock(async () => {
          const freshDb = await reloadFreshDatabaseForMutation();
          if (Array.isArray(freshDb.otpChallenges)) {
            clearOtpChallenge(freshDb.otpChallenges, user.id, 'email');
            saveDatabase(freshDb);
            await flushDatabaseStorage();
          }
        });
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Unable to send Email OTP right now. Please try again shortly.',
        });
        return;
      }

      const maskedDestination = maskEmail(user.email);
      await withDatabaseMutationLock(async () => {
        const freshDb = await reloadFreshDatabaseForMutation();
        appendAuditLog(freshDb, {
          actorName: user.name,
          actorRole: user.role,
          action: 'AUTH',
          module: 'Security',
          summary: `Password reset OTP sent via Email to ${maskedDestination}`,
        });
        saveDatabase(freshDb);
        await flushDatabaseStorage();
      });

      res.json({
        ok: true,
        channel: 'email',
        maskedDestination,
        expiresInSeconds: challenge.expiresInSeconds,
        resendCooldownSeconds: challenge.resendCooldownSeconds,
      });
      return;
    }

    // SMS OTP channel
    const phone10 = normalizeIndianPhone10(parsed.data.phone);
    const user = findUserForRegisteredPhone(db, phone10, parsed.data.email || undefined);
    if (!user) {
      res.status(404).json({
        error:
          'No active account matches this registered mobile number. Please check your mobile number or ask a Super Admin to add it under Admin & Security → Users.',
      });
      return;
    }

    if (!isSmsOtpConfigured()) {
      res.status(503).json({
        error:
          'SMS OTP service is not configured yet. Switch to Free Email OTP or configure Twilio / Fast2SMS keys in your environment variables.',
        smsNotConfigured: true,
      });
      return;
    }

    const challenge = createOtpChallenge(db.otpChallenges, user.id, 'sms', phone10);
    if (!challenge.ok) {
      res.status(429).json({
        error: challenge.error,
        retryAfterSeconds: challenge.retryAfterSeconds,
      });
      return;
    }

    saveDatabase(db);

    try {
      await sendSmsOtp(phone10, challenge.otp, db.settings.mandalName || 'Mangalmurti Mandal');
    } catch (err) {
      await withDatabaseMutationLock(async () => {
        const freshDb = await reloadFreshDatabaseForMutation();
        if (Array.isArray(freshDb.otpChallenges)) {
          clearOtpChallenge(freshDb.otpChallenges, user.id, 'sms');
          saveDatabase(freshDb);
          await flushDatabaseStorage();
        }
      });
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to send SMS OTP right now. Please try again shortly.',
      });
      return;
    }

    const maskedDestination = maskPhone(phone10);
    await withDatabaseMutationLock(async () => {
      const freshDb = await reloadFreshDatabaseForMutation();
      appendAuditLog(freshDb, {
        actorName: user.name,
        actorRole: user.role,
        action: 'AUTH',
        module: 'Security',
        summary: `Password reset OTP sent via SMS to ${maskedDestination}`,
      });
      saveDatabase(freshDb);
      await flushDatabaseStorage();
    });

    res.json({
      ok: true,
      channel: 'sms',
      maskedDestination,
      maskedPhone: maskedDestination,
      expiresInSeconds: challenge.expiresInSeconds,
      resendCooldownSeconds: challenge.resendCooldownSeconds,
    });
  });

  app.post('/api/auth/forgot-password/reset', (req, res) => {
    const parsed = resetPasswordWithOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    const channel =
      parsed.data.channel ?? (parsed.data.phone && !parsed.data.email ? 'sms' : 'email');
    const db = loadDatabase();
    if (!Array.isArray(db.otpChallenges)) {
      db.otpChallenges = [];
    }

    let user: StoredUser | null = null;
    let target = '';
    let maskedDestination = '';

    if (channel === 'email') {
      const emailLower = (parsed.data.email || '').trim().toLowerCase();
      user = db.users.find((u) => u.active && u.email.toLowerCase() === emailLower) ?? null;
      if (user) {
        target = user.email.toLowerCase();
        maskedDestination = maskEmail(user.email);
      }
    } else {
      const phone10 = normalizeIndianPhone10(parsed.data.phone);
      user = findUserForRegisteredPhone(db, phone10, parsed.data.email || undefined);
      if (user) {
        target = phone10;
        maskedDestination = maskPhone(phone10);
      }
    }

    if (!user) {
      res.status(400).json({
        error:
          channel === 'email'
            ? 'Invalid email address or OTP verification failed.'
            : 'Invalid mobile number or OTP verification failed.',
      });
      return;
    }

    const check = verifyOtpChallenge(db.otpChallenges, user.id, channel, target, parsed.data.otp);
    if (!check.ok) {
      saveDatabase(db);
      res.status(400).json({ error: check.error });
      return;
    }

    user.passwordHash = hashPassword(parsed.data.newPassword);
    if (channel === 'sms' && !user.phone && target) {
      user.phone = formatIndianE164(target);
    }
    appendAuditLog(db, {
      actorName: user.name,
      actorRole: user.role,
      action: 'AUTH',
      module: 'Security',
      summary:
        channel === 'email'
          ? `Password reset verified via email OTP (${maskedDestination})`
          : `Password reset verified via mobile OTP (${maskedDestination})`,
    });
    saveDatabase(db);

    res.json({
      ok: true,
      email: user.email,
      message: 'Password reset successfully. Please sign in with your new password.',
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const ipKey = getClientIpKey(req);
    const rateCheck = checkLoginRateLimit(ipKey);
    if (!rateCheck.allowed) {
      res.status(429).json({
        error: `Too many failed sign-in attempts. Please try again in ${rateCheck.retryAfterSec} seconds.`,
      });
      return;
    }

    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    const db = loadDatabase();
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();

    // When ADMIN_PASSCODE is configured, ONLY that passcode can sign in as Super Admin
    if (envPasscode) {
      if (!verifyPlainPasscodeTimingSafe(parsed.data.password, envPasscode)) {
        recordLoginFailure(ipKey);
        res.status(401).json({ error: 'Incorrect admin password. Please try again.' });
        return;
      }

      clearLoginFailures(ipKey);
      const envUser: StoredUser = {
        id: 'env-super-admin',
        name: 'Mandal Super Admin',
        email: 'admin@mandal.local',
        role: 'Super Admin',
        designation: 'Super Admin',
        active: true,
        passwordHash: '',
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString(),
      };
      appendAuditLog(db, {
        actorName: envUser.name,
        actorRole: 'Super Admin',
        action: 'AUTH',
        module: 'Security',
        summary: 'Super Admin signed in via ADMIN_PASSCODE',
      });
      const signingSecret = resolveSigningSecret(db);
      saveDatabase(db);
      const token = signToken(envUser.id, 'Super Admin', signingSecret);
      res.append('Set-Cookie', buildSessionCookieHeader(token));
      res.json({
        token,
        user: stripPasswordHash(envUser),
        permissions: getPermissionsForRole('Super Admin'),
      });
      return;
    }

    // Preview fallback when ADMIN_PASSCODE is not yet configured: only the claimed Super Admin hash is accepted
    const superAdmin = db.users.find(
      (u) => u.active && u.role === 'Super Admin' && verifyPassword(parsed.data.password, u.passwordHash),
    );

    if (!superAdmin) {
      recordLoginFailure(ipKey);
      res.status(401).json({ error: 'Incorrect admin password. Please try again.' });
      return;
    }

    clearLoginFailures(ipKey);
    superAdmin.lastLoginAt = new Date().toISOString();
    appendAuditLog(db, {
      actorName: superAdmin.name,
      actorRole: superAdmin.role,
      action: 'AUTH',
      module: 'Security',
      summary: 'Super Admin signed in',
    });
    const signingSecret = resolveSigningSecret(db);
    saveDatabase(db);

    const token = signToken(superAdmin.id, superAdmin.role, signingSecret);
    res.append('Set-Cookie', buildSessionCookieHeader(token));
    res.json({
      token,
      user: stripPasswordHash(superAdmin),
      permissions: getPermissionsForRole(superAdmin.role),
    });
  });

  app.post('/api/auth/logout', attachOptionalAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const persistedSecret =
      typeof db.authSessionSecret === 'string' && db.authSessionSecret.trim().length >= 32
        ? db.authSessionSecret.trim()
        : undefined;
    let mutated = false;

    const tokensToRevoke: string[] = [];
    if (req.authToken) tokensToRevoke.push(req.authToken);
    const cookieToken = parseSessionCookie(req.headers.cookie);
    if (cookieToken && cookieToken !== req.authToken) tokensToRevoke.push(cookieToken);

    for (const tok of tokensToRevoke) {
      const entry = decodeTokenForRevocation(tok, persistedSecret);
      revokeToken(tok, entry?.jti);
      if (entry) {
        recordRevokedSessionToken(db, entry);
        mutated = true;
      }
    }

    if (req.authUser) {
      appendAuditLog(db, {
        actorName: req.authUser.name,
        actorRole: req.authUser.role,
        action: 'AUTH',
        module: 'Security',
        summary: `${req.authUser.name} signed out`,
      });
      mutated = true;
    }

    if (mutated) {
      saveDatabase(db);
    }
    res.append('Set-Cookie', buildClearSessionCookieHeader());
    res.json({ ok: true });
  });

  // --- Full Mandal Data Snapshot (with server-side PII protection) ---
  app.get('/api/snapshot', attachOptionalAuth, (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const role: UserRole | null = req.authUser?.role ?? null;
    const permissions = getPermissionsForRole(role);

    const members = permissions.canViewSensitivePII
      ? db.members
      : db.members.map((m) => ({
          ...m,
          phone: maskPhone(m.phone),
          email: maskEmail(m.email),
          address: maskAddress(m.address),
        }));

    const donations = permissions.canViewSensitivePII
      ? db.donations
      : db.donations.map((d) => ({
          ...d,
          donorPhone: maskPhone(d.donorPhone),
          donorEmail: d.donorEmail ? maskEmail(d.donorEmail) : undefined,
          donorAddress: d.donorAddress ? maskAddress(d.donorAddress) : undefined,
        }));

    const expenses = permissions.canViewSensitivePII
      ? db.expenses
      : db.expenses.map((e) => ({
          ...e,
          vendorPhone: e.vendorPhone ? maskPhone(e.vendorPhone) : undefined,
        }));

    const volunteers = permissions.canViewSensitivePII
      ? db.volunteers
      : db.volunteers.map((v) => ({
          ...v,
          phone: maskPhone(v.phone),
          email: v.email ? maskEmail(v.email) : undefined,
        }));

    res.json({
      settings: db.settings,
      festivalYears: db.festivalYears,
      members,
      donations,
      expenses,
      events: db.events,
      inventory: db.inventory,
      tasks: db.tasks,
      visitors: db.visitors,
      volunteers,
      gallery: db.gallery,
      documents: db.documents,
      auditLogs: permissions.canViewAuditLogs ? db.auditLogs : undefined,
      users: permissions.canManageUsers ? db.users.map(stripPasswordHash) : undefined,
      permissions,
    });
  });

  // --- Mandal Settings & Backup ---
  app.put('/api/settings', requirePermission('canManageSettings'), (req: AuthedRequest, res) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    db.settings = parsed.data;
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'UPDATE',
      module: 'Settings',
      summary: `Updated Mandal profile and festival schedule (${parsed.data.festivalName})`,
    });
    saveDatabase(db);
    res.json({ settings: db.settings });
  });

  app.get('/api/backup', requirePermission('canManageSettings'), (req: AuthedRequest, res) => {
    const db = loadDatabase();
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'BACKUP',
      module: 'Security',
      summary: 'Downloaded full Mandal database JSON backup',
    });
    saveDatabase(db);
    const {
      users: _users,
      otpChallenges: _otpChallenges,
      authSessionSecret: _authSessionSecret,
      revokedSessionTokens: _revokedSessionTokens,
      ...exportable
    } = db;
    res.json({
      exportedAt: new Date().toISOString(),
      exportedBy: req.authUser!.name,
      containsDeletionTombstones: true,
      backupPolicy:
        'Before restoring an older backup, preserve current deletionTombstones and remove any restored records matching tombstoned IDs or SHA-256 fingerprints.',
      data: exportable,
    });
  });

  // --- Permanent Bulk Data Deletion (Super Admin only; preserves users, auth, settings & schema) ---
  app.post('/api/admin/purge-all-data', requirePermission('canManageSettings'), async (req: AuthedRequest, res) => {
    const confirm = typeof req.body?.confirm === 'string' ? req.body.confirm.trim() : '';
    if (confirm !== 'DELETE_ALL_DATA') {
      res.status(400).json({
        error: 'Confirmation required. Send { "confirm": "DELETE_ALL_DATA" } to permanently erase all records.',
      });
      return;
    }

    const db = loadDatabase();
    const deletedCounts = purgeAllBusinessData(db);
    const totalDeleted =
      deletedCounts.donations +
      deletedCounts.expenses +
      deletedCounts.members +
      deletedCounts.gallery +
      deletedCounts.documents +
      deletedCounts.events +
      deletedCounts.inventory +
      deletedCounts.tasks +
      deletedCounts.visitors +
      deletedCounts.volunteers;

    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'DELETE',
      module: 'Database',
      summary: `Permanently purged all business records (${totalDeleted} records cleared across Donations, Expenses, Members, Gallery, Documents, and Historical Years; auth & settings preserved)`,
    });
    saveDatabase(db);

    try {
      await flushDatabaseStorage();
      const verification = await verifyAllBusinessDataPurged();
      if (!verification.ok) {
        res.status(500).json({
          error: 'Permanent purge verification failed. Some records remained in the database.',
          nonEmptyCounts: verification.nonEmptyCounts,
        });
        return;
      }
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Failed to verify permanent database purge.',
      });
      return;
    }

    res.json({
      ok: true,
      verified: true,
      totalDeleted,
      deletedCounts,
    });
  });

  // --- Members CRUD ---
  app.post('/api/members', requirePermission('canManageMembers'), (req: AuthedRequest, res) => {
    const parsed = memberSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const dupMember = db.members.find(
      (m) =>
        m.name.trim().toLowerCase() === parsed.data.name.trim().toLowerCase() &&
        (!parsed.data.phone || m.phone.replace(/\D/g, '') === parsed.data.phone.replace(/\D/g, '')),
    );
    if (dupMember) {
      res.status(409).json({
        error: `Member "${dupMember.name}" is already registered (${dupMember.memberCode}).`,
      });
      return;
    }
    const member = {
      id: nextId('mem'),
      memberCode: generateNextMemberCode(db.members),
      ...parsed.data,
      createdAt: new Date().toISOString(),
    };
    db.members.unshift(member);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'CREATE',
      module: 'Members',
      summary: `Added member ${member.name} (${member.memberCode} · ${member.designation})`,
    });
    saveDatabase(db);
    res.status(201).json({ member });
  });

  app.put('/api/members/:id', requirePermission('canManageMembers'), (req: AuthedRequest, res) => {
    const parsed = memberSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const idx = db.members.findIndex((m) => m.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    const updated = { ...db.members[idx], ...parsed.data };
    db.members[idx] = updated;
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'UPDATE',
      module: 'Members',
      summary: `Updated member ${updated.name} (${updated.memberCode})`,
    });
    saveDatabase(db);
    res.json({ member: updated });
  });

  app.delete('/api/members/:id', requirePermission('canManageMembers'), async (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const idx = db.members.findIndex((m) => m.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    const [removed] = db.members.splice(idx, 1);
    recordDeletionTombstones(db, [
      {
        id: removed.id,
        module: 'member',
        title: removed.name,
        personOrVendor: removed.name,
        date: removed.joiningDate,
        referenceNo: removed.memberCode,
      },
    ]);
    cleanupDeletedRecordReferences(db, [removed.id], [removed.id]);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'DELETE',
      module: 'Members',
      summary: `Removed member ${removed.name} (${removed.memberCode})`,
    });
    saveDatabase(db);

    try {
      await flushDatabaseStorage();
      const check = await verifyRecordsDeleted({ members: [removed.id] });
      if (!check.ok) {
        res.status(500).json({ error: 'Member deletion verification failed in database.' });
        return;
      }
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Failed to verify member deletion.',
      });
      return;
    }

    res.json({ ok: true, verified: true, deletedId: removed.id });
  });

  // --- Donations CRUD ---
  app.post('/api/donations', requirePermission('canRecordDonation'), (req: AuthedRequest, res) => {
    const parsed = donationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const festivalYear =
      parsed.data.festivalYear ?? (Number(parsed.data.date.slice(0, 4)) || new Date().getFullYear());
    ensureFestivalYearExists(db, festivalYear);
    const customReceipt = parsed.data.receiptNo?.trim();
    if (
      customReceipt &&
      db.donations.some(
        (d) =>
          d.festivalYear === festivalYear &&
          d.receiptNo.trim().toLowerCase() === customReceipt.toLowerCase(),
      )
    ) {
      res.status(409).json({
        error: `Receipt number "${customReceipt}" already exists for festival year ${festivalYear}.`,
      });
      return;
    }
    const donation = {
      id: nextId('don'),
      ...parsed.data,
      festivalYear,
      receiptNo: customReceipt || generateNextReceiptNo(db.donations, festivalYear),
      donorEmail: parsed.data.donorEmail || undefined,
      recordedBy: req.authUser!.name,
      createdAt: new Date().toISOString(),
    };
    db.donations.unshift(donation);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'CREATE',
      module: 'Donations',
      summary: `Recorded donation ${donation.receiptNo} (${festivalYear}, ₹${donation.amount.toLocaleString('en-IN')}) from ${donation.donorName}`,
    });
    saveDatabase(db);
    res.status(201).json({ donation });
  });

  app.put('/api/donations/:id', requirePermission('canEditDonation'), (req: AuthedRequest, res) => {
    const parsed = donationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const idx = db.donations.findIndex((d) => d.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Donation not found.' });
      return;
    }
    const festivalYear =
      parsed.data.festivalYear ??
      db.donations[idx].festivalYear ??
      (Number(parsed.data.date.slice(0, 4)) || new Date().getFullYear());
    ensureFestivalYearExists(db, festivalYear);
    const customReceipt = parsed.data.receiptNo?.trim();
    if (
      customReceipt &&
      db.donations.some(
        (d, i) =>
          i !== idx &&
          d.festivalYear === festivalYear &&
          d.receiptNo.trim().toLowerCase() === customReceipt.toLowerCase(),
      )
    ) {
      res.status(409).json({
        error: `Receipt number "${customReceipt}" already exists for festival year ${festivalYear}.`,
      });
      return;
    }
    const updated = {
      ...db.donations[idx],
      ...parsed.data,
      festivalYear,
      receiptNo: customReceipt || db.donations[idx].receiptNo,
      donorEmail: parsed.data.donorEmail || undefined,
    };
    db.donations[idx] = updated;
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'UPDATE',
      module: 'Donations',
      summary: `Updated donation ${updated.receiptNo} (${festivalYear}, ${updated.status}, ₹${updated.amount.toLocaleString('en-IN')})`,
    });
    saveDatabase(db);
    res.json({ donation: updated });
  });

  app.delete('/api/donations/:id', requirePermission('canDeleteDonation'), async (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const idx = db.donations.findIndex((d) => d.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Donation not found.' });
      return;
    }
    const [removed] = db.donations.splice(idx, 1);
    recordDeletionTombstones(db, [
      {
        id: removed.id,
        module: 'donation',
        festivalYear: removed.festivalYear,
        title: removed.donorName,
        personOrVendor: removed.donorName,
        amount: removed.amount,
        date: removed.date,
        referenceNo: removed.receiptNo,
      },
    ]);
    cleanupDeletedRecordReferences(db, [removed.id]);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'DELETE',
      module: 'Donations',
      summary: `Deleted donation ${removed.receiptNo} (₹${removed.amount.toLocaleString('en-IN')})`,
    });
    saveDatabase(db);

    try {
      await flushDatabaseStorage();
      const check = await verifyRecordsDeleted({ donations: [removed.id] });
      if (!check.ok) {
        res.status(500).json({ error: 'Donation deletion verification failed in database.' });
        return;
      }
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Failed to verify donation deletion.',
      });
      return;
    }

    res.json({ ok: true, verified: true, deletedId: removed.id });
  });

  // --- Expenses CRUD + Approval Workflow ---
  app.post('/api/expenses', requirePermission('canSubmitExpense'), (req: AuthedRequest, res) => {
    const parsed = expenseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const perms = getPermissionsForRole(req.authUser!.role);
    const festivalYear =
      parsed.data.festivalYear ?? (Number(parsed.data.date.slice(0, 4)) || new Date().getFullYear());
    ensureFestivalYearExists(db, festivalYear);
    const autoApprove = perms.canApproveExpense && req.body.autoApprove === true;
    const expense = {
      id: nextId('exp'),
      ...parsed.data,
      festivalYear,
      status: autoApprove ? ('Approved' as const) : ('Pending' as const),
      submittedBy: req.authUser!.name,
      approvedBy: autoApprove ? req.authUser!.name : undefined,
      approvedAt: autoApprove ? new Date().toISOString() : undefined,
      createdAt: new Date().toISOString(),
    };
    db.expenses.unshift(expense);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'CREATE',
      module: 'Expenses',
      summary: `Submitted expense "${expense.title}" (${festivalYear}, ₹${expense.amount.toLocaleString('en-IN')})`,
    });
    saveDatabase(db);
    res.status(201).json({ expense });
  });

  app.put('/api/expenses/:id', requirePermission('canApproveExpense'), (req: AuthedRequest, res) => {
    const parsed = expenseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const idx = db.expenses.findIndex((e) => e.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Expense not found.' });
      return;
    }
    const festivalYear =
      parsed.data.festivalYear ??
      db.expenses[idx].festivalYear ??
      (Number(parsed.data.date.slice(0, 4)) || new Date().getFullYear());
    ensureFestivalYearExists(db, festivalYear);
    const updated = { ...db.expenses[idx], ...parsed.data, festivalYear };
    db.expenses[idx] = updated;
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'UPDATE',
      module: 'Expenses',
      summary: `Updated expense "${updated.title}" (${festivalYear}, ₹${updated.amount.toLocaleString('en-IN')})`,
    });
    saveDatabase(db);
    res.json({ expense: updated });
  });

  app.patch('/api/expenses/:id/review', requirePermission('canApproveExpense'), (req: AuthedRequest, res) => {
    const parsed = expenseReviewSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const expense = db.expenses.find((e) => e.id === req.params.id);
    if (!expense) {
      res.status(404).json({ error: 'Expense not found.' });
      return;
    }
    expense.status = parsed.data.status;
    expense.approvedBy = req.authUser!.name;
    expense.approvedAt = new Date().toISOString();
    expense.rejectionReason =
      parsed.data.status === 'Rejected' ? parsed.data.rejectionReason || 'Rejected by committee' : undefined;

    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: parsed.data.status === 'Approved' ? 'APPROVE' : 'REJECT',
      module: 'Expenses',
      summary: `${parsed.data.status} expense "${expense.title}" (₹${expense.amount.toLocaleString('en-IN')})`,
    });
    saveDatabase(db);
    res.json({ expense });
  });

  app.delete('/api/expenses/:id', requirePermission('canDeleteExpense'), async (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const idx = db.expenses.findIndex((e) => e.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Expense not found.' });
      return;
    }
    const [removed] = db.expenses.splice(idx, 1);
    recordDeletionTombstones(db, [
      {
        id: removed.id,
        module: 'expense',
        festivalYear: removed.festivalYear,
        title: removed.title,
        personOrVendor: removed.vendorName,
        amount: removed.amount,
        date: removed.date,
      },
    ]);
    cleanupDeletedRecordReferences(db, [removed.id]);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'DELETE',
      module: 'Expenses',
      summary: `Deleted expense "${removed.title}" (₹${removed.amount.toLocaleString('en-IN')})`,
    });
    saveDatabase(db);

    try {
      await flushDatabaseStorage();
      const check = await verifyRecordsDeleted({ expenses: [removed.id] });
      if (!check.ok) {
        res.status(500).json({ error: 'Expense deletion verification failed in database.' });
        return;
      }
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Failed to verify expense deletion.',
      });
      return;
    }

    res.json({ ok: true, verified: true, deletedId: removed.id });
  });

  // --- Events CRUD ---
  app.post('/api/events', requirePermission('canManageEvents'), (req: AuthedRequest, res) => {
    const parsed = eventSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const event = {
      id: nextId('evt'),
      ...parsed.data,
      createdAt: new Date().toISOString(),
    };
    db.events.unshift(event);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'CREATE',
      module: 'Events',
      summary: `Scheduled event "${event.name}" on ${event.date}`,
    });
    saveDatabase(db);
    res.status(201).json({ event });
  });

  app.put('/api/events/:id', requirePermission('canManageEvents'), (req: AuthedRequest, res) => {
    const parsed = eventSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const idx = db.events.findIndex((e) => e.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }
    const updated = { ...db.events[idx], ...parsed.data };
    db.events[idx] = updated;
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'UPDATE',
      module: 'Events',
      summary: `Updated event "${updated.name}" (${updated.status})`,
    });
    saveDatabase(db);
    res.json({ event: updated });
  });

  app.delete('/api/events/:id', requirePermission('canManageEvents'), async (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const idx = db.events.findIndex((e) => e.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }
    const [removed] = db.events.splice(idx, 1);
    recordDeletionTombstones(db, [
      {
        id: removed.id,
        module: 'event',
        title: removed.name,
        date: removed.date,
      },
    ]);
    cleanupDeletedRecordReferences(db, [removed.id]);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'DELETE',
      module: 'Events',
      summary: `Removed event "${removed.name}"`,
    });
    saveDatabase(db);

    try {
      await flushDatabaseStorage();
      const check = await verifyRecordsDeleted({ events: [removed.id] });
      if (!check.ok) {
        res.status(500).json({ error: 'Event deletion verification failed in database.' });
        return;
      }
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Failed to verify event deletion.',
      });
      return;
    }

    res.json({ ok: true, verified: true, deletedId: removed.id });
  });

  // --- Inventory CRUD & Stock Adjustment ---
  app.post('/api/inventory', requirePermission('canManageInventory'), (req: AuthedRequest, res) => {
    const parsed = inventorySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const item = {
      id: nextId('inv'),
      ...parsed.data,
      history: [
        {
          id: nextId('ih'),
          date: new Date().toISOString().slice(0, 10),
          action: 'Initial Stock Entry',
          quantityDelta: parsed.data.quantity,
          note: `Added ${parsed.data.quantity} ${parsed.data.unit} (${parsed.data.ownership})`,
          by: req.authUser!.name,
        },
      ],
      createdAt: new Date().toISOString(),
    };
    db.inventory.unshift(item);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'CREATE',
      module: 'Inventory',
      summary: `Added asset "${item.name}" (${item.quantity} ${item.unit})`,
    });
    saveDatabase(db);
    res.status(201).json({ item });
  });

  app.put('/api/inventory/:id', requirePermission('canManageInventory'), (req: AuthedRequest, res) => {
    const parsed = inventorySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const idx = db.inventory.findIndex((i) => i.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Inventory item not found.' });
      return;
    }
    const prev = db.inventory[idx];
    const delta = parsed.data.quantity - prev.quantity;
    const history = [...prev.history];
    if (delta !== 0) {
      history.unshift({
        id: nextId('ih'),
        date: new Date().toISOString().slice(0, 10),
        action: delta > 0 ? 'Stock Added' : 'Stock Reduced',
        quantityDelta: delta,
        note: `Updated quantity from ${prev.quantity} to ${parsed.data.quantity}`,
        by: req.authUser!.name,
      });
    }
    const updated = { ...prev, ...parsed.data, history };
    db.inventory[idx] = updated;
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'UPDATE',
      module: 'Inventory',
      summary: `Updated asset "${updated.name}" (${updated.quantity} ${updated.unit})`,
    });
    saveDatabase(db);
    res.json({ item: updated });
  });

  app.post('/api/inventory/:id/adjust', requirePermission('canManageInventory'), (req: AuthedRequest, res) => {
    const parsed = inventoryAdjustSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const item = db.inventory.find((i) => i.id === req.params.id);
    if (!item) {
      res.status(404).json({ error: 'Inventory item not found.' });
      return;
    }
    const nextQty = item.quantity + parsed.data.quantityDelta;
    if (nextQty < 0) {
      res.status(400).json({ error: 'Stock quantity cannot drop below zero.' });
      return;
    }
    item.quantity = nextQty;
    item.history.unshift({
      id: nextId('ih'),
      date: new Date().toISOString().slice(0, 10),
      action: parsed.data.action,
      quantityDelta: parsed.data.quantityDelta,
      note: parsed.data.note,
      by: req.authUser!.name,
    });
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'UPDATE',
      module: 'Inventory',
      summary: `Adjusted "${item.name}" by ${parsed.data.quantityDelta > 0 ? '+' : ''}${parsed.data.quantityDelta} (now ${item.quantity})`,
    });
    saveDatabase(db);
    res.json({ item });
  });

  app.delete('/api/inventory/:id', requirePermission('canManageInventory'), async (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const idx = db.inventory.findIndex((i) => i.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Inventory item not found.' });
      return;
    }
    const [removed] = db.inventory.splice(idx, 1);
    recordDeletionTombstones(db, [
      {
        id: removed.id,
        module: 'inventory',
        title: removed.name,
        date: removed.purchaseDate,
      },
    ]);
    cleanupDeletedRecordReferences(db, [removed.id]);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'DELETE',
      module: 'Inventory',
      summary: `Deleted asset "${removed.name}"`,
    });
    saveDatabase(db);

    try {
      await flushDatabaseStorage();
      const check = await verifyRecordsDeleted({ inventory: [removed.id] });
      if (!check.ok) {
        res.status(500).json({ error: 'Inventory deletion verification failed in database.' });
        return;
      }
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Failed to verify inventory deletion.',
      });
      return;
    }

    res.json({ ok: true, verified: true, deletedId: removed.id });
  });

  // --- Tasks CRUD + Updates ---
  app.post('/api/tasks', requirePermission('canManageTasks'), (req: AuthedRequest, res) => {
    const parsed = taskSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const task = {
      id: nextId('tsk'),
      ...parsed.data,
      updates: [],
      createdBy: req.authUser!.name,
      createdAt: new Date().toISOString(),
    };
    db.tasks.unshift(task);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'CREATE',
      module: 'Tasks',
      summary: `Created task "${task.title}" (${task.priority})`,
    });
    saveDatabase(db);
    res.status(201).json({ task });
  });

  app.put('/api/tasks/:id', requirePermission('canManageTasks'), (req: AuthedRequest, res) => {
    const parsed = taskSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const idx = db.tasks.findIndex((t) => t.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    const updated = { ...db.tasks[idx], ...parsed.data };
    db.tasks[idx] = updated;
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'UPDATE',
      module: 'Tasks',
      summary: `Updated task "${updated.title}" → ${updated.status}`,
    });
    saveDatabase(db);
    res.json({ task: updated });
  });

  app.post('/api/tasks/:id/updates', requirePermission('canManageTasks'), (req: AuthedRequest, res) => {
    const parsed = taskUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const task = db.tasks.find((t) => t.id === req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    task.updates.unshift({
      id: nextId('tu'),
      date: new Date().toISOString().slice(0, 10),
      author: req.authUser!.name,
      note: parsed.data.note,
    });
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'UPDATE',
      module: 'Tasks',
      summary: `Posted progress note on "${task.title}"`,
    });
    saveDatabase(db);
    res.json({ task });
  });

  app.delete('/api/tasks/:id', requirePermission('canManageTasks'), async (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const idx = db.tasks.findIndex((t) => t.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    const [removed] = db.tasks.splice(idx, 1);
    recordDeletionTombstones(db, [
      {
        id: removed.id,
        module: 'task',
        title: removed.title,
        date: removed.deadline,
      },
    ]);
    cleanupDeletedRecordReferences(db, [removed.id]);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'DELETE',
      module: 'Tasks',
      summary: `Deleted task "${removed.title}"`,
    });
    saveDatabase(db);

    try {
      await flushDatabaseStorage();
      const check = await verifyRecordsDeleted({ tasks: [removed.id] });
      if (!check.ok) {
        res.status(500).json({ error: 'Task deletion verification failed in database.' });
        return;
      }
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Failed to verify task deletion.',
      });
      return;
    }

    res.json({ ok: true, verified: true, deletedId: removed.id });
  });

  // --- Visitors & VIP Logs ---
  app.post('/api/visitors', requirePermission('canManageVisitors'), (req: AuthedRequest, res) => {
    const parsed = visitorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const visitor = {
      id: nextId('vis'),
      ...parsed.data,
      createdAt: new Date().toISOString(),
    };
    db.visitors.unshift(visitor);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'CREATE',
      module: 'Visitors',
      summary: `Logged ${visitor.dailyCount.toLocaleString('en-IN')} devotees on ${visitor.date}`,
    });
    saveDatabase(db);
    res.status(201).json({ visitor });
  });

  app.put('/api/visitors/:id', requirePermission('canManageVisitors'), (req: AuthedRequest, res) => {
    const parsed = visitorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const idx = db.visitors.findIndex((v) => v.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Visitor log not found.' });
      return;
    }
    const updated = { ...db.visitors[idx], ...parsed.data };
    db.visitors[idx] = updated;
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'UPDATE',
      module: 'Visitors',
      summary: `Updated visitor log for ${updated.date}`,
    });
    saveDatabase(db);
    res.json({ visitor: updated });
  });

  app.delete('/api/visitors/:id', requirePermission('canManageVisitors'), async (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const idx = db.visitors.findIndex((v) => v.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Visitor log not found.' });
      return;
    }
    const [removed] = db.visitors.splice(idx, 1);
    recordDeletionTombstones(db, [
      {
        id: removed.id,
        module: 'visitor',
        title: removed.date,
        amount: removed.dailyCount,
        date: removed.date,
      },
    ]);
    cleanupDeletedRecordReferences(db, [removed.id]);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'DELETE',
      module: 'Visitors',
      summary: `Deleted visitor log for ${removed.date}`,
    });
    saveDatabase(db);

    try {
      await flushDatabaseStorage();
      const check = await verifyRecordsDeleted({ visitors: [removed.id] });
      if (!check.ok) {
        res.status(500).json({ error: 'Visitor log deletion verification failed in database.' });
        return;
      }
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Failed to verify visitor log deletion.',
      });
      return;
    }

    res.json({ ok: true, verified: true, deletedId: removed.id });
  });

  // --- Volunteers CRUD ---
  app.post('/api/volunteers', requirePermission('canManageVisitors'), (req: AuthedRequest, res) => {
    const parsed = volunteerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const volunteer = {
      id: nextId('vol'),
      ...parsed.data,
      email: parsed.data.email || undefined,
      createdAt: new Date().toISOString(),
    };
    db.volunteers.unshift(volunteer);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'CREATE',
      module: 'Volunteers',
      summary: `Registered volunteer ${volunteer.name} (${volunteer.assignedDuty})`,
    });
    saveDatabase(db);
    res.status(201).json({ volunteer });
  });

  app.put('/api/volunteers/:id', requirePermission('canManageVisitors'), (req: AuthedRequest, res) => {
    const parsed = volunteerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const idx = db.volunteers.findIndex((v) => v.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Volunteer not found.' });
      return;
    }
    const updated = {
      ...db.volunteers[idx],
      ...parsed.data,
      email: parsed.data.email || undefined,
    };
    db.volunteers[idx] = updated;
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'UPDATE',
      module: 'Volunteers',
      summary: `Updated volunteer ${updated.name} (${updated.status})`,
    });
    saveDatabase(db);
    res.json({ volunteer: updated });
  });

  app.delete('/api/volunteers/:id', requirePermission('canManageVisitors'), async (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const idx = db.volunteers.findIndex((v) => v.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Volunteer not found.' });
      return;
    }
    const [removed] = db.volunteers.splice(idx, 1);
    recordDeletionTombstones(db, [
      {
        id: removed.id,
        module: 'volunteer',
        title: removed.name,
        personOrVendor: removed.name,
      },
    ]);
    cleanupDeletedRecordReferences(db, [removed.id]);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'DELETE',
      module: 'Volunteers',
      summary: `Removed volunteer ${removed.name}`,
    });
    saveDatabase(db);

    try {
      await flushDatabaseStorage();
      const check = await verifyRecordsDeleted({ volunteers: [removed.id] });
      if (!check.ok) {
        res.status(500).json({ error: 'Volunteer deletion verification failed in database.' });
        return;
      }
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Failed to verify volunteer deletion.',
      });
      return;
    }

    res.json({ ok: true, verified: true, deletedId: removed.id });
  });

  // --- Gallery & Documents ---
  app.post('/api/gallery', requirePermission('canManageGallery'), (req: AuthedRequest, res) => {
    const parsed = gallerySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const item = {
      id: nextId('gal'),
      ...parsed.data,
      uploadedBy: req.authUser!.name,
      uploadedAt: new Date().toISOString(),
    };
    db.gallery.unshift(item);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'CREATE',
      module: 'Gallery',
      summary: `Uploaded ${item.mediaType} "${item.title}" (${item.year})`,
    });
    saveDatabase(db);
    res.status(201).json({ item });
  });

  app.put('/api/gallery/:id', requirePermission('canManageGallery'), (req: AuthedRequest, res) => {
    const parsed = gallerySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const idx = db.gallery.findIndex((g) => g.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    const updated = {
      ...db.gallery[idx],
      ...parsed.data,
    };
    db.gallery[idx] = updated;
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'UPDATE',
      module: 'Gallery',
      summary: `Updated ${updated.mediaType} "${updated.title}" (${updated.year})`,
    });
    saveDatabase(db);
    res.json({ item: updated });
  });

  app.delete('/api/gallery/:id', requirePermission('canManageGallery'), async (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const idx = db.gallery.findIndex((g) => g.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Media item not found.' });
      return;
    }
    const [removed] = db.gallery.splice(idx, 1);
    recordDeletionTombstones(db, [
      {
        id: removed.id,
        module: 'gallery',
        festivalYear: removed.year,
        title: removed.title,
        date: removed.uploadedAt ? removed.uploadedAt.slice(0, 10) : undefined,
      },
    ]);
    cleanupDeletedRecordReferences(db, [removed.id]);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'DELETE',
      module: 'Gallery',
      summary: `Removed media "${removed.title}"`,
    });
    saveDatabase(db);

    try {
      await flushDatabaseStorage();
      const check = await verifyRecordsDeleted({ gallery: [removed.id] });
      if (!check.ok) {
        res.status(500).json({ error: 'Gallery deletion verification failed in database.' });
        return;
      }
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Failed to verify gallery deletion.',
      });
      return;
    }

    res.json({ ok: true, verified: true, deletedId: removed.id });
  });

  app.post('/api/documents', requirePermission('canManageDocuments'), (req: AuthedRequest, res) => {
    const parsed = documentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const doc = {
      id: nextId('doc'),
      ...parsed.data,
      expiryDate: parsed.data.expiryDate || undefined,
      fileUrl: parsed.data.fileUrl || undefined,
      fileName: parsed.data.fileName || undefined,
      notes: parsed.data.notes || undefined,
      uploadedBy: req.authUser!.name,
      createdAt: new Date().toISOString(),
    };
    db.documents.unshift(doc);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'CREATE',
      module: 'Documents',
      summary: `Archived document "${doc.title}" (${doc.documentNo})`,
    });
    saveDatabase(db);
    res.status(201).json({ document: doc });
  });

  app.put('/api/documents/:id', requirePermission('canManageDocuments'), (req: AuthedRequest, res) => {
    const parsed = documentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }
    const db = loadDatabase();
    const idx = db.documents.findIndex((d) => d.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const updated = {
      ...db.documents[idx],
      ...parsed.data,
      expiryDate: parsed.data.expiryDate || undefined,
      fileUrl: parsed.data.fileUrl || undefined,
      fileName: parsed.data.fileName || undefined,
      notes: parsed.data.notes || undefined,
    };
    db.documents[idx] = updated;
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'UPDATE',
      module: 'Documents',
      summary: `Updated document "${updated.title}" (${updated.documentNo})`,
    });
    saveDatabase(db);
    res.json({ document: updated });
  });

  app.delete('/api/documents/:id', requirePermission('canManageDocuments'), async (req: AuthedRequest, res) => {
    const db = loadDatabase();
    const idx = db.documents.findIndex((d) => d.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const [removed] = db.documents.splice(idx, 1);
    recordDeletionTombstones(db, [
      {
        id: removed.id,
        module: 'document',
        festivalYear: removed.year,
        title: removed.title,
        personOrVendor: removed.issuedBy,
        date: removed.issueDate,
        referenceNo: removed.documentNo,
      },
    ]);
    cleanupDeletedRecordReferences(db, [removed.id]);
    appendAuditLog(db, {
      actorName: req.authUser!.name,
      actorRole: req.authUser!.role,
      action: 'DELETE',
      module: 'Documents',
      summary: `Deleted document "${removed.title}"`,
    });
    saveDatabase(db);

    try {
      await flushDatabaseStorage();
      const check = await verifyRecordsDeleted({ documents: [removed.id] });
      if (!check.ok) {
        res.status(500).json({ error: 'Document deletion verification failed in database.' });
        return;
      }
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Failed to verify document deletion.',
      });
      return;
    }

    res.json({ ok: true, verified: true, deletedId: removed.id });
  });

  // --- Admin User Management (Super Admin only) ---
  // Additional user signups/accounts are disabled — only Super Admin signs in via ADMIN_PASSCODE
  app.post('/api/admin/users', requirePermission('canManageUsers'), (_req: AuthedRequest, res) => {
    res.status(403).json({
      error: 'User accounts are disabled. Only Super Admin signs in using ADMIN_PASSCODE; all others are view-only visitors.',
    });
  });

  app.put('/api/admin/users/:id', requirePermission('canManageUsers'), (_req: AuthedRequest, res) => {
    res.status(403).json({
      error: 'User accounts are disabled. Update ADMIN_PASSCODE in environment variables to change the Admin password.',
    });
  });

  app.delete('/api/admin/users/:id', requirePermission('canManageUsers'), (_req: AuthedRequest, res) => {
    res.status(403).json({
      error: 'User accounts are disabled. Only Super Admin signs in using ADMIN_PASSCODE.',
    });
  });

  // --- Year-Wise Financial Ledger + Advanced Bappa's Assistant Routes ---
  app.use(
    '/api',
    createAiAndYearRouter({
      attachOptionalAuth,
      requirePermission,
      buildAssistantContextSummary,
    }),
  );

  // Backwards-compatible chat endpoint with strict history normalization (never fails on undefined text)
  app.post('/api/bappa-assistant/chat', attachOptionalAuth, async (req: AuthedRequest, res) => {
    const parsed = assistantChatSchema.safeParse(req.body ?? {});
    const message = parsed.success ? parsed.data.message : '';
    const lang = parsed.success ? parsed.data.lang : 'en';
    const cleanHistory = normalizeHistoryItems(parsed.success ? parsed.data.history : [], 14);

    if (!message) {
      res.json({
        reply:
          lang === 'mr'
            ? 'नमस्कार! 🧡 कृपया तुमचा प्रश्न लिहा — मी वर्गणी, खर्च, सदस्य आणि शिल्लक यामध्ये मदत करण्यासाठी तयार आहे!'
            : 'Hey there! 🧡 Please type a question about Donations, Expenses, Members, or Mandal Balance and I will gladly help!',
      });
      return;
    }

    if (!isGeminiConfigured()) {
      res.status(503).json({
        error: 'Gemini AI is not configured on this server. Please set GEMINI_API_KEY in Secrets.',
      });
      return;
    }

    try {
      const db = loadDatabase();
      const perms = getPermissionsForRole(req.authUser?.role ?? null);
      const todayYmd = new Date().toISOString().slice(0, 10);
      const contextSummary = buildAssistantContextSummary(db, perms.canViewSensitivePII);

      const turn = await runBappaAgentTurn({
        message,
        history: cleanHistory,
        lang,
        todayYmd,
        contextSummary,
        userRole: req.authUser?.role ?? 'Guest (Read-Only Preview)',
        isAuthenticated: Boolean(req.authUser),
        tools: {
          searchDonations: (args) => {
            const res = searchDonationsInDb(db, args, {
              maskPhoneFn: perms.canViewSensitivePII ? undefined : maskPhone,
            });
            return { label: res.label, data: res.data };
          },
          searchExpenses: (args) => {
            const res = searchExpensesInDb(db, args);
            return { label: res.label, data: res.data };
          },
          getYearSummary: (args) => {
            const ledgers = computeYearLedgers(db);
            const yr = typeof args.year === 'number' ? Math.trunc(args.year) : undefined;
            return {
              label: yr ? `Year-Wise Report (${yr})` : 'Year-Wise Report',
              data: yr
                ? { summary: ledgers.find((l) => l.year === yr) ?? null }
                : { years: ledgers },
            };
          },
          searchMembers: (args) => {
            const q = String(args.query || '').trim().toLowerCase();
            const list = db.members.filter(
              (m) => !q || `${m.name} ${m.role} ${m.designation}`.toLowerCase().includes(q),
            );
            return {
              label: 'Members Directory',
              data: {
                totalMembersInDb: db.members.length,
                members: list.slice(0, 20).map((m) => ({
                  id: m.id,
                  name: m.name,
                  role: m.role,
                  designation: m.designation,
                  status: m.status,
                })),
              },
            };
          },
          searchGallery: (args) => {
            const q = String(args.query || '').trim().toLowerCase();
            const yr = typeof args.year === 'number' ? Math.trunc(args.year) : undefined;
            const list = db.gallery.filter((item) => {
              if (yr && item.year !== yr) return false;
              if (!q) return true;
              return `${item.title} ${item.eventName} ${item.description}`.toLowerCase().includes(q);
            });
            return {
              label: 'Gallery Archive',
              data: { count: list.length, items: list.slice(0, 15) },
            };
          },
          searchDocuments: () => ({
            label: 'Permissions & Documents Archive',
            data: { count: db.documents.length, documents: db.documents.slice(0, 15) },
          }),
          searchEvents: (args) => searchEventsTool(db, args),
          searchInventory: (args) => searchInventoryInDb(db, args),
          searchTasks: (args) => searchTasksInDb(db, args),
          searchVisitors: (args) => searchVisitorsInDb(db, args),
          searchVolunteers: (args) =>
            searchVolunteersInDb(db, args, {
              maskPhoneFn: perms.canViewSensitivePII ? undefined : maskPhone,
            }),
          searchPendingApprovals: () => searchPendingApprovalsInDb(db),
          prepareCreateAction: (args) =>
            prepareCreateActionPlan(db, perms, Boolean(req.authUser), args, todayYmd),
          prepareUpdateAction: (args) =>
            prepareUpdateActionPlan(db, perms, Boolean(req.authUser), args, todayYmd),
          prepareDeleteAction: (args) =>
            prepareDeleteActionPlan(db, perms, Boolean(req.authUser), args, todayYmd),
          prepareFileAction: () => ({
            label: 'Action plan',
            data: { prepared: false, note: 'Open the full chat thread to confirm file actions.' },
          }),
          openSection: (args) => ({
            label: 'Navigation',
            section: 'dashboard',
            data: { ok: true, section: String(args.section || 'dashboard') },
          }),
        },
      });
      res.json({
        reply: turn.reply,
        actionPlans: turn.actionPlans,
        selectionPrompt: turn.selectionPrompt,
        authRequired: turn.authRequired,
      });
    } catch {
      res.json({ reply: buildPoliteFallbackReply(message, lang) });
    }
  });

  // Legacy single-shot extract endpoint (Admin only)
  app.post('/api/bappa-assistant/extract', requirePermission('canRecordDonation'), async (req: AuthedRequest, res) => {
    const parsed = assistantExtractSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: formatZodError(parsed.error) });
      return;
    }

    if (!isGeminiConfigured()) {
      res.status(503).json({
        error: 'Gemini AI is not configured on this server. Please set GEMINI_API_KEY in Secrets.',
      });
      return;
    }

    const match = parsed.data.dataUrl.match(
      /^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/,
    );
    if (!match) {
      res.status(400).json({
        error: 'Invalid file format. Please upload a PNG, JPEG, WebP image or PDF document.',
      });
      return;
    }

    const [, mimeType, base64Data] = match;
    if (base64Data.length > 4_800_000) {
      res.status(413).json({ error: 'File is too large. Please upload a file under 3.5 MB.' });
      return;
    }

    try {
      const extracted = await extractDocumentWithBappa({
        mimeType,
        base64Data,
        fileName: parsed.data.fileName,
        lang: parsed.data.lang,
        todayYmd: new Date().toISOString().slice(0, 10),
      });

      res.json({ extracted });
    } catch (error) {
      const status =
        typeof (error as { status?: number })?.status === 'number'
          ? (error as { status: number }).status
          : typeof (error as { statusCode?: number })?.statusCode === 'number'
            ? (error as { statusCode: number }).statusCode
            : 500;
      const safeStatus = status >= 400 && status < 600 ? status : 500;
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Could not extract data from this document right now.';
      res.status(safeStatus).json({ error: message });
    }
  });

  // Catch-all for unknown /api routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Centralized JSON error handler for /api so DB/sync errors never leak HTML stack traces
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'An unexpected server error occurred.';
    const status = message.toLowerCase().includes('supabase') ? 503 : 500;
    if (!res.headersSent) {
      res.status(status).json({ error: message });
    }
  });

  // --- Frontend Serving (Vite dev middleware or built dist/ when running standalone Node) ---
  if (serveFrontend) {
    if (process.env.NODE_ENV !== 'production') {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(__dirname, 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  return app;
}

async function startServer() {
  const app = await createApp({ serveFrontend: true, serverless: false });
  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`UtsavMandala server listening on http://localhost:${PORT} (0.0.0.0:${PORT})`);
  });
}

const isDirectEntry =
  !process.env.VERCEL &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectEntry) {
  startServer().catch((error) => {
    console.error('Fatal server startup error:', error);
    process.exit(1);
  });
}
