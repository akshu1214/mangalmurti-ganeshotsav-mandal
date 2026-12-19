import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type {
  AiAttachmentMeta,
  AiConversation,
  AiExtractedRecordItem,
  AiMessage,
  AiRecordModule,
  EventType,
  NavSection,
  PaymentMethod,
  RolePermissions,
} from '../src/types/mandal.ts';
import {
  executeAiActionPlan,
  prepareCreateActionPlan,
  prepareDeleteActionPlan,
  prepareFileActionPlan,
  prepareUpdateActionPlan,
  searchDonationsInDb,
  searchEventsTool,
  searchExpensesInDb,
  searchInventoryInDb,
  searchPendingApprovalsInDb,
  searchTasksInDb,
  searchVisitorsInDb,
  searchVolunteersInDb,
} from './aiCrudEngine.ts';
import { getPermissionsForRole, maskEmail, maskPhone } from './auth.ts';
import {
  buildPoliteFallbackReply,
  extractRecordsFromFileWithBappa,
  generateConversationTitle,
  isGeminiConfigured,
  normalizeHistoryItems,
  runBappaAgentTurn,
  type BappaMultiExtractCandidate,
  type BappaToolHandlers,
} from './gemini.ts';
import {
  appendAuditLog,
  cleanupDeletedRecordReferences,
  flushDatabaseStorage,
  generateNextMemberCode,
  generateNextReceiptNo,
  isSuppressedByTombstone,
  loadDatabase,
  nextId,
  recordDeletionTombstones,
  reloadFreshDatabaseForMutation,
  saveDatabase,
  verifyRecordsDeleted,
  withDatabaseMutationLock,
  type MandalDatabase,
  type StoredUser,
} from './store.ts';
import {
  checkRecordDuplicate,
  computeYearLedgers,
  ensureFestivalYearExists,
  parseDocxBuffer,
  parseSpreadsheetBuffer,
} from './yearLedger.ts';

export interface AiAuthedRequest extends Request {
  authUser?: StoredUser;
  authToken?: string;
}

interface MountDeps {
  attachOptionalAuth: (req: AiAuthedRequest, res: Response, next: NextFunction) => void;
  requirePermission: (
    permission: keyof RolePermissions,
  ) => (req: AiAuthedRequest, res: Response, next: NextFunction) => void;
  buildAssistantContextSummary: (db: MandalDatabase, canViewSensitivePII: boolean) => string;
}

const VALID_MODULES: AiRecordModule[] = ['donation', 'expense', 'member', 'document'];
const VALID_SECTIONS: NavSection[] = [
  'dashboard',
  'members',
  'donations',
  'expenses',
  'yearly',
  'gallery',
  'reports',
  'admin',
];
const VALID_PAYMENT_METHODS: PaymentMethod[] = ['Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Other'];
const VALID_EVENT_TYPES: EventType[] = [
  'Aarti',
  'Cultural',
  'Competition',
  'Prasad & Annadan',
  'Procession',
  'Meeting',
];

const MAX_UPLOAD_BASE64_CHARS = 6_200_000; // ~4.5 MB decoded

const createYearSchema = z.object({
  year: z.number().int().min(1980).max(2100),
  useAutoCarryForward: z.boolean().default(true),
  openingBalance: z.number().finite().min(-1_000_000_000).max(1_000_000_000).optional(),
  notes: z.string().trim().max(300).optional(),
});

const updateYearSchema = z.object({
  useAutoCarryForward: z.boolean(),
  openingBalance: z.number().finite().min(-1_000_000_000).max(1_000_000_000).optional(),
  notes: z.string().trim().max(300).optional(),
});

const yearlyImportSchema = z.object({
  fileName: z.string().trim().min(1).max(180),
  dataUrl: z.string().min(20).max(MAX_UPLOAD_BASE64_CHARS),
  targetYear: z.number().int().min(1980).max(2100),
  dryRun: z.boolean().default(true),
  lang: z.enum(['en', 'mr']).default('en'),
});

const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
});

const updateConversationSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  archived: z.boolean().optional(),
});

const chatAttachmentInputSchema = z.object({
  fileName: z.string().trim().min(1).max(180),
  mimeType: z.string().trim().max(120).optional().default(''),
  dataUrl: z.string().min(10).max(MAX_UPLOAD_BASE64_CHARS),
  sizeBytes: z.number().int().nonnegative().max(10_000_000).optional().default(0),
});

const sendMessageSchema = z.object({
  message: z.preprocess(
    (v) => (typeof v === 'string' ? v : ''),
    z.string().trim().max(4000),
  ),
  lang: z.enum(['en', 'mr']).catch('en').default('en'),
  targetYear: z.number().int().min(1980).max(2100).optional(),
  stream: z.boolean().optional().default(true),
  requestId: z.string().trim().min(6).max(80).optional(),
  attachments: z.array(chatAttachmentInputSchema).max(5).optional().default([]),
  history: z.unknown().optional(),
});

interface ActiveConversationRun {
  convId: string;
  ownerId: string;
  requestId: string;
  abortController: AbortController;
  explicitStop: boolean;
  startedAt: number;
}

const activeConversationRuns = new Map<string, ActiveConversationRun>();
const STALE_PENDING_TIMEOUT_MS = 180_000;

function hasActiveRunForConversation(convId: string, requestId?: string | null): boolean {
  for (const run of activeConversationRuns.values()) {
    if (run.convId === convId && (!requestId || run.requestId === requestId)) {
      return true;
    }
  }
  return false;
}

const importRecordItemSchema = z.object({
  id: z.string().trim().min(1).max(80),
  module: z.enum(['donation', 'expense', 'member', 'document']),
  festivalYear: z.number().int().min(1980).max(2100),
  title: z.string().trim().max(160),
  personOrVendor: z.string().trim().max(140).default(''),
  phone: z.string().trim().max(30).default(''),
  amount: z.number().finite().min(0).max(100_000_000).default(0),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentMethod: z.enum(['Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Other']).default('Cash'),
  category: z.string().trim().max(80).default('General'),
  purposeOrDescription: z.string().trim().max(500).default(''),
  referenceNo: z.string().trim().max(80).default(''),
  roleOrDesignation: z.string().trim().max(80).optional(),
  venue: z.string().trim().max(140).optional(),
  startTime: z.string().trim().max(10).optional(),
  endTime: z.string().trim().max(10).optional(),
  approved: z.boolean().default(true),
  sourceFileName: z.string().trim().max(180).optional(),
});

const commitAiImportSchema = z.object({
  conversationId: z.string().trim().max(80).optional(),
  messageId: z.string().trim().max(80).optional(),
  archiveSourceFiles: z
    .array(
      z.object({
        fileName: z.string().trim().min(1).max(180),
        year: z.number().int().min(1980).max(2100).optional(),
      }),
    )
    .max(5)
    .optional(),
  records: z.array(importRecordItemSchema).min(1).max(120),
});

const executeActionSchema = z.object({
  conversationId: z.string().trim().min(1).max(80),
  messageId: z.string().trim().min(1).max(80),
  actionPlanId: z.string().trim().min(1).max(80),
  decision: z.enum(['confirm', 'cancel']),
});

function resolveChatOwnerId(req: AiAuthedRequest): string {
  if (req.authUser) {
    return `user:${req.authUser.id}`;
  }
  const rawSession = String(req.headers['x-bappa-session'] || '').trim();
  if (/^[A-Za-z0-9_-]{8,64}$/.test(rawSession)) {
    return `guest:${rawSession}`;
  }
  return 'guest:preview';
}

function detectFileKind(
  fileName: string,
  mimeType: string,
): { kind: AiAttachmentMeta['kind']; supported: boolean; ext: string } {
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  const mime = mimeType.toLowerCase();

  if (['jpg', 'jpeg', 'png', 'webp'].includes(ext) || /^image\/(jpeg|jpg|png|webp)$/.test(mime)) {
    return { kind: 'image', supported: true, ext };
  }
  if (ext === 'pdf' || mime === 'application/pdf') {
    return { kind: 'pdf', supported: true, ext: 'pdf' };
  }
  if (
    ['xlsx', 'xls'].includes(ext) ||
    mime.includes('spreadsheetml') ||
    mime === 'application/vnd.ms-excel'
  ) {
    return { kind: 'excel', supported: true, ext };
  }
  if (ext === 'csv' || mime === 'text/csv' || mime === 'application/csv') {
    return { kind: 'csv', supported: true, ext: 'csv' };
  }
  if (
    ext === 'docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return { kind: 'word', supported: true, ext: 'docx' };
  }
  return { kind: 'other', supported: false, ext };
}

function decodeDataUrl(dataUrl: string): { mimeType: string; base64: string; buffer: Buffer } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  const mimeType = match[1].trim();
  const base64 = match[2].replace(/\s+/g, '');
  return { mimeType, base64, buffer: Buffer.from(base64, 'base64') };
}

function sanitizePersonName(raw: string): string {
  const cleaned = raw.replace(/\d+/g, '').replace(/\s+/g, ' ').trim();
  return cleaned || 'Devotee';
}

function sanitizePhone(raw: string): string {
  const cleaned = raw.replace(/[^0-9+\-\s]/g, '').trim();
  return cleaned.length >= 6 ? cleaned.slice(0, 24) : '';
}

function mapDocCategory(
  raw: string,
): 'Permission / NOC' | 'Financial Bill' | 'Registration' | 'Meeting Minutes' | 'Insurance' | 'Other' {
  const lower = raw.toLowerCase();
  if (lower.includes('noc') || lower.includes('perm') || lower.includes('police') || lower.includes('bmc')) {
    return 'Permission / NOC';
  }
  if (lower.includes('bill') || lower.includes('audit') || lower.includes('finan') || lower.includes('report')) {
    return 'Financial Bill';
  }
  if (lower.includes('reg')) return 'Registration';
  if (lower.includes('min')) return 'Meeting Minutes';
  if (lower.includes('insur')) return 'Insurance';
  return 'Other';
}

function buildToolsForRequest(
  db: MandalDatabase,
  perms: RolePermissions,
  isAuthenticated: boolean,
  todayYmd: string,
  fileRecordsPool: AiExtractedRecordItem[],
  sourceFiles: Array<{ fileName: string; year?: number; kind?: string }>,
): BappaToolHandlers {
  const canViewSensitivePII = perms.canViewSensitivePII;

  return {
    searchDonations: (args) => {
      const res = searchDonationsInDb(db, args, {
        maskPhoneFn: canViewSensitivePII ? undefined : maskPhone,
      });
      return { label: res.label, data: res.data };
    },

    searchExpenses: (args) => {
      const res = searchExpensesInDb(db, args);
      return { label: res.label, data: res.data };
    },

    getYearSummary: (args) => {
      const all = computeYearLedgers(db);
      const year = typeof args.year === 'number' ? Math.trunc(args.year) : undefined;
      if (year) {
        const found = all.find((y) => y.year === year);
        return {
          label: `Year-Wise Report (${year})`,
          data: found
            ? { found: true, summary: found }
            : { found: false, availableYears: all.map((y) => y.year) },
        };
      }
      return {
        label: 'Year-Wise Financial Ledger (All Years)',
        data: {
          yearsCount: all.length,
          years: all,
        },
      };
    },

    searchMembers: (args) => {
      const q = String(args.query || '').trim().toLowerCase();
      const statusQ = String(args.status || '').trim().toLowerCase();
      const matches = db.members.filter((m) => {
        if (statusQ && m.status.toLowerCase() !== statusQ) return false;
        if (q) {
          const hay = `${m.name} ${m.role} ${m.designation} ${m.memberCode}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      return {
        label: 'Mandal Members Directory',
        data: {
          totalMembersInDb: db.members.length,
          matchedCount: matches.length,
          members: matches.slice(0, 25).map((m) => ({
            id: m.id,
            memberCode: m.memberCode,
            name: m.name,
            role: m.role,
            designation: m.designation,
            status: m.status,
            phone: canViewSensitivePII ? m.phone : maskPhone(m.phone),
            email: canViewSensitivePII ? m.email : maskEmail(m.email),
            joiningDate: m.joiningDate,
          })),
        },
      };
    },

    searchGallery: (args) => {
      const q = String(args.query || '').trim().toLowerCase();
      const year = typeof args.year === 'number' ? Math.trunc(args.year) : undefined;
      const mediaType =
        args.mediaType === 'photo' || args.mediaType === 'video' ? args.mediaType : undefined;
      const matches = db.gallery.filter((item) => {
        if (year && item.year !== year) return false;
        if (mediaType && item.mediaType !== mediaType) return false;
        if (q) {
          const hay = `${item.title} ${item.eventName} ${item.description} ${item.uploadedBy}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      return {
        label: 'Mandal Gallery Archive',
        data: {
          totalGalleryItems: db.gallery.length,
          matchedCount: matches.length,
          items: matches.slice(0, 20).map((item) => ({
            id: item.id,
            title: item.title,
            mediaType: item.mediaType,
            year: item.year,
            eventName: item.eventName,
            description: item.description,
            uploadedBy: item.uploadedBy,
          })),
        },
      };
    },

    searchDocuments: (args) => {
      const q = String(args.query || '').trim().toLowerCase();
      const year = typeof args.year === 'number' ? Math.trunc(args.year) : undefined;
      const matches = db.documents.filter((doc) => {
        if (year && doc.year !== year) return false;
        if (q) {
          const hay =
            `${doc.title} ${doc.category} ${doc.documentNo} ${doc.issuedBy} ${doc.notes || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      return {
        label: 'Mandal Permissions & Documents Archive',
        data: {
          totalDocumentsInDb: db.documents.length,
          matchedCount: matches.length,
          documents: matches.slice(0, 20).map((doc) => ({
            id: doc.id,
            title: doc.title,
            category: doc.category,
            year: doc.year,
            documentNo: doc.documentNo,
            issuedBy: doc.issuedBy,
            issueDate: doc.issueDate,
            expiryDate: doc.expiryDate,
            notes: doc.notes,
          })),
        },
      };
    },

    searchEvents: (args) => searchEventsTool(db, args),

    searchInventory: (args) => searchInventoryInDb(db, args),

    searchTasks: (args) => searchTasksInDb(db, args),

    searchVisitors: (args) => searchVisitorsInDb(db, args),

    searchVolunteers: (args) =>
      searchVolunteersInDb(db, args, {
        maskPhoneFn: canViewSensitivePII ? undefined : maskPhone,
      }),

    searchPendingApprovals: () => searchPendingApprovalsInDb(db),

    prepareCreateAction: (args) =>
      prepareCreateActionPlan(db, perms, isAuthenticated, args, todayYmd),

    prepareUpdateAction: (args) =>
      prepareUpdateActionPlan(db, perms, isAuthenticated, args, todayYmd),

    prepareDeleteAction: (args) =>
      prepareDeleteActionPlan(db, perms, isAuthenticated, args, todayYmd),

    prepareFileAction: (args) =>
      prepareFileActionPlan(db, perms, isAuthenticated, fileRecordsPool, args, sourceFiles),

    openSection: (args) => {
      const section: NavSection = VALID_SECTIONS.includes(args.section as NavSection)
        ? (args.section as NavSection)
        : 'dashboard';
      return {
        label: `Navigation: ${section}`,
        section,
        data: { ok: true, section },
      };
    },
  };
}

function hydrateCandidatesToItems(
  db: MandalDatabase,
  candidates: BappaMultiExtractCandidate[],
  sourceFileName?: string,
  seenKeys?: Set<string>,
): AiExtractedRecordItem[] {
  return candidates.map((c) => {
    const dup = checkRecordDuplicate(
      db,
      {
        module: c.module,
        festivalYear: c.festivalYear,
        title: c.title,
        personOrVendor: c.personOrVendor,
        amount: c.amount,
        date: c.date,
        referenceNo: c.referenceNo,
      },
      seenKeys,
    );
    return {
      ...c,
      id: nextId('ext'),
      isDuplicate: dup.isDuplicate,
      duplicateReason: dup.duplicateReason,
      approved: !dup.isDuplicate && c.missingFields.length === 0,
      sourceFileName: sourceFileName || undefined,
    };
  });
}

export function createAiAndYearRouter(deps: MountDeps): Router {
  const router = Router();

  // =========================================================
  // 1. YEAR-WISE FINANCIAL RECORDS ROUTES
  // =========================================================
  router.post(
    '/years',
    deps.requirePermission('canRecordDonation'),
    (req: AiAuthedRequest, res: Response) => {
      const parsed = createYearSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid year details.' });
        return;
      }
      const db = loadDatabase();
      if (db.festivalYears.some((y) => y.year === parsed.data.year)) {
        res.status(409).json({ error: `Festival year ${parsed.data.year} already exists.` });
        return;
      }
      const cfg = {
        year: parsed.data.year,
        useAutoCarryForward: parsed.data.useAutoCarryForward,
        openingBalance: parsed.data.useAutoCarryForward ? undefined : (parsed.data.openingBalance ?? 0),
        notes: parsed.data.notes || undefined,
        createdAt: new Date().toISOString(),
      };
      db.festivalYears.push(cfg);
      db.festivalYears.sort((a, b) => a.year - b.year);
      appendAuditLog(db, {
        actorName: req.authUser!.name,
        actorRole: req.authUser!.role,
        action: 'CREATE',
        module: 'Year-Wise Ledger',
        summary: `Added festival year ${cfg.year} (${cfg.useAutoCarryForward ? 'auto carry-forward' : `opening ₹${(cfg.openingBalance ?? 0).toLocaleString('en-IN')}`})`,
      });
      saveDatabase(db);
      res.status(201).json({ festivalYear: cfg });
    },
  );

  router.put(
    '/years/:year',
    deps.requirePermission('canApproveExpense'),
    (req: AiAuthedRequest, res: Response) => {
      const yearNum = Number.parseInt(String(req.params.year), 10);
      if (!Number.isInteger(yearNum) || yearNum < 1980 || yearNum > 2100) {
        res.status(400).json({ error: 'Invalid festival year.' });
        return;
      }
      const parsed = updateYearSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input.' });
        return;
      }
      const db = loadDatabase();
      ensureFestivalYearExists(db, yearNum);
      const target = db.festivalYears.find((y) => y.year === yearNum)!;
      target.useAutoCarryForward = parsed.data.useAutoCarryForward;
      target.openingBalance = parsed.data.useAutoCarryForward
        ? undefined
        : (parsed.data.openingBalance ?? 0);
      target.notes = parsed.data.notes || undefined;

      appendAuditLog(db, {
        actorName: req.authUser!.name,
        actorRole: req.authUser!.role,
        action: 'UPDATE',
        module: 'Year-Wise Ledger',
        summary: `Updated ${yearNum} opening balance (${target.useAutoCarryForward ? 'auto carry-forward' : `₹${(target.openingBalance ?? 0).toLocaleString('en-IN')}`})`,
      });
      saveDatabase(db);
      res.json({ festivalYear: target });
    },
  );

  router.delete(
    '/years/:year',
    deps.requirePermission('canManageSettings'),
    async (req: AiAuthedRequest, res: Response) => {
      const yearNum = Number.parseInt(String(req.params.year), 10);
      if (!Number.isInteger(yearNum) || yearNum < 1980 || yearNum > 2100) {
        res.status(400).json({ error: 'Invalid festival year.' });
        return;
      }

      const db = loadDatabase();
      const matchesYear = (rec: { festivalYear?: number; date?: string }) =>
        (rec.festivalYear || Number(rec.date?.slice(0, 4))) === yearNum;

      const removedDonations = db.donations.filter(matchesYear);
      const removedExpenses = db.expenses.filter(matchesYear);
      const deletedDonations = removedDonations.length;
      const deletedExpenses = removedExpenses.length;
      const hadYearConfig = db.festivalYears.some((y) => y.year === yearNum);

      if (!hadYearConfig && deletedDonations === 0 && deletedExpenses === 0) {
        res.status(404).json({ error: `No records or ledger found for year ${yearNum}.` });
        return;
      }

      const removedDonationIds = removedDonations.map((d) => d.id);
      const removedExpenseIds = removedExpenses.map((e) => e.id);

      recordDeletionTombstones(db, [
        ...removedDonations.map((d) => ({
          id: d.id,
          module: 'donation' as const,
          festivalYear: d.festivalYear,
          title: d.donorName,
          personOrVendor: d.donorName,
          amount: d.amount,
          date: d.date,
          referenceNo: d.receiptNo,
        })),
        ...removedExpenses.map((e) => ({
          id: e.id,
          module: 'expense' as const,
          festivalYear: e.festivalYear,
          title: e.title,
          personOrVendor: e.vendorName,
          amount: e.amount,
          date: e.date,
        })),
      ]);

      db.donations = db.donations.filter((d) => !matchesYear(d));
      db.expenses = db.expenses.filter((e) => !matchesYear(e));
      db.festivalYears = db.festivalYears.filter((y) => y.year !== yearNum);

      cleanupDeletedRecordReferences(db, [...removedDonationIds, ...removedExpenseIds]);

      const currentYear = new Date().getFullYear();
      if (db.festivalYears.length === 0 || (yearNum === currentYear && !db.festivalYears.some((y) => y.year === currentYear))) {
        db.festivalYears.push({
          year: currentYear,
          openingBalance: 0,
          useAutoCarryForward: true,
          notes: `Ganeshotsav ${currentYear} financial year`,
          createdAt: new Date().toISOString(),
        });
        db.festivalYears.sort((a, b) => a.year - b.year);
      }

      appendAuditLog(db, {
        actorName: req.authUser!.name,
        actorRole: req.authUser!.role,
        action: 'DELETE',
        module: 'Year-Wise Ledger',
        summary: `Permanently deleted festival year ${yearNum} (${deletedDonations} donation(s) & ${deletedExpenses} expense(s) removed)`,
      });
      saveDatabase(db);

      try {
        await flushDatabaseStorage();
        const check = await verifyRecordsDeleted({
          donations: removedDonationIds,
          expenses: removedExpenseIds,
        });
        if (!check.ok) {
          res.status(500).json({
            error: `Permanent deletion verification failed for year ${yearNum}. Some records remained in the database.`,
            remaining: check.remaining,
          });
          return;
        }
      } catch (err) {
        res.status(503).json({
          error: err instanceof Error ? err.message : 'Failed to verify permanent year deletion.',
        });
        return;
      }

      res.json({
        ok: true,
        verified: true,
        year: yearNum,
        deletedDonations,
        deletedExpenses,
      });
    },
  );

  router.post(
    '/yearly/import',
    deps.requirePermission('canRecordDonation'),
    async (req: AiAuthedRequest, res: Response) => {
      const parsed = yearlyImportSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid import payload.' });
        return;
      }

      const { fileName, dataUrl, targetYear, dryRun, lang } = parsed.data;
      const fileInfo = detectFileKind(fileName, '');
      const decoded = decodeDataUrl(dataUrl);
      if (!decoded) {
        res.status(400).json({ error: 'Invalid base64 file payload.' });
        return;
      }

      const mimeInfo = detectFileKind(fileName, decoded.mimeType);
      const kind = fileInfo.supported ? fileInfo.kind : mimeInfo.kind;
      if (!fileInfo.supported && !mimeInfo.supported) {
        res.status(400).json({
          error:
            'Unsupported file format. Please upload Excel (.xlsx, .xls), CSV (.csv), Word (.docx), or PDF (.pdf).',
        });
        return;
      }

      const db = loadDatabase();
      const todayYmd = new Date().toISOString().slice(0, 10);
      const seenKeys = new Set<string>();
      let extractedItems: AiExtractedRecordItem[] = [];
      let summary = '';

      try {
        if (kind === 'excel' || kind === 'csv') {
          const parsedSheet = parseSpreadsheetBuffer(decoded.buffer, fileName, targetYear);
          if (parsedSheet.deterministicRows.length > 0) {
            extractedItems = parsedSheet.deterministicRows
              .filter((r) => r.module === 'donation' || r.module === 'expense')
              .map((r) => {
                const dup = checkRecordDuplicate(
                  db,
                  { ...r, festivalYear: targetYear },
                  seenKeys,
                );
                return {
                  ...r,
                  id: nextId('yimp'),
                  festivalYear: targetYear,
                  isDuplicate: dup.isDuplicate,
                  duplicateReason: dup.duplicateReason,
                  approved: !dup.isDuplicate,
                };
              });
            summary = `Parsed ${extractedItems.length} financial rows across ${parsedSheet.sheetNames.length} sheet(s).`;
          } else if (isGeminiConfigured() && parsedSheet.textForAI.trim()) {
            const aiRes = await extractRecordsFromFileWithBappa({
              fileName,
              mimeType: decoded.mimeType,
              extractedTextContent: parsedSheet.textForAI,
              defaultYear: targetYear,
              todayYmd,
              lang,
            });
            extractedItems = hydrateCandidatesToItems(
              db,
              aiRes.records.map((r) => ({ ...r, festivalYear: targetYear })),
              fileName,
              seenKeys,
            );
            summary = aiRes.summary;
          }
        } else if (kind === 'word') {
          const rawText = await parseDocxBuffer(decoded.buffer);
          if (!rawText) {
            res.status(400).json({ error: 'Word document appears empty or unreadable.' });
            return;
          }
          if (!isGeminiConfigured()) {
            res.status(503).json({
              error: 'Gemini AI is required to parse unstructured Word (.docx) documents.',
            });
            return;
          }
          const aiRes = await extractRecordsFromFileWithBappa({
            fileName,
            mimeType: decoded.mimeType,
            extractedTextContent: rawText,
            defaultYear: targetYear,
            todayYmd,
            lang,
          });
          extractedItems = hydrateCandidatesToItems(
            db,
            aiRes.records.map((r) => ({ ...r, festivalYear: targetYear })),
            fileName,
            seenKeys,
          );
          summary = aiRes.summary;
        } else {
          // PDF or image
          if (!isGeminiConfigured()) {
            res.status(503).json({
              error: 'Gemini AI is required to extract financial rows from PDF or scanned files.',
            });
            return;
          }
          const aiRes = await extractRecordsFromFileWithBappa({
            fileName,
            mimeType: decoded.mimeType,
            base64Data: decoded.base64,
            defaultYear: targetYear,
            todayYmd,
            lang,
          });
          extractedItems = hydrateCandidatesToItems(
            db,
            aiRes.records.map((r) => ({ ...r, festivalYear: targetYear })),
            fileName,
            seenKeys,
          );
          summary = aiRes.summary;
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Unable to parse the uploaded historical file.';
        res.status(500).json({ error: message });
        return;
      }

      const blockedDeletedPreview = extractedItems.filter((i) =>
        isSuppressedByTombstone(db, {
          module: i.module,
          festivalYear: targetYear,
          title: i.title,
          personOrVendor: i.personOrVendor,
          amount: i.amount,
          date: i.date,
          referenceNo: i.referenceNo,
        }),
      );
      const blockedDeletedIdsPreview = new Set(blockedDeletedPreview.map((i) => i.id));
      const duplicateCount = extractedItems.filter(
        (i) => i.isDuplicate && !blockedDeletedIdsPreview.has(i.id),
      ).length;
      const validNonDuplicates = extractedItems.filter(
        (i) =>
          !i.isDuplicate &&
          !blockedDeletedIdsPreview.has(i.id) &&
          i.amount > 0 &&
          (i.module === 'donation' || i.module === 'expense'),
      );

      if (dryRun) {
        res.json({
          dryRun: true,
          targetYear,
          summary,
          totalFound: extractedItems.length,
          readyToImportCount: validNonDuplicates.length,
          duplicateCount,
          blockedDeletedCount: blockedDeletedPreview.length,
          rows: extractedItems.map((i) =>
            blockedDeletedIdsPreview.has(i.id)
              ? { ...i, isDuplicate: true, duplicateReason: 'Previously permanently deleted' }
              : i,
          ),
        });
        return;
      }

      // Re-sync fresh DB state after async file/AI parsing so concurrent deletes are NEVER overwritten
      const commitCounts = await withDatabaseMutationLock(async () => {
        const freshDb = await reloadFreshDatabaseForMutation();
        ensureFestivalYearExists(freshDb, targetYear);
        const perms = getPermissionsForRole(req.authUser!.role);
        const currentYear = new Date().getFullYear();
        let importedDonations = 0;
        let importedExpenses = 0;
        let skippedDuplicatesOnCommit = 0;
        let blockedDeletedOnCommit = 0;

        for (const item of validNonDuplicates) {
          if (
            isSuppressedByTombstone(freshDb, {
              module: item.module,
              festivalYear: targetYear,
              title: item.title,
              personOrVendor: item.personOrVendor,
              amount: item.amount,
              date: item.date,
              referenceNo: item.referenceNo,
            })
          ) {
            blockedDeletedOnCommit++;
            continue;
          }
          const dupCheck = checkRecordDuplicate(freshDb, { ...item, festivalYear: targetYear });
          if (dupCheck.isDuplicate) {
            skippedDuplicatesOnCommit++;
            continue;
          }
          if (item.module === 'donation') {
            const donorName = sanitizePersonName(item.personOrVendor || item.title);
            const receiptNo =
              item.referenceNo.trim() || generateNextReceiptNo(freshDb.donations, targetYear);
            freshDb.donations.unshift({
              id: nextId('don'),
              receiptNo,
              festivalYear: targetYear,
              donorName,
              donorPhone: sanitizePhone(item.phone),
              amount: Math.round(item.amount),
              date: item.date,
              paymentMethod: item.paymentMethod,
              category: item.category || 'Vargani',
              purpose: item.purposeOrDescription || `Historical Import (${fileName})`,
              status: 'Completed',
              notes: `Imported from ${fileName}`,
              recordedBy: req.authUser!.name,
              createdAt: new Date().toISOString(),
            });
            importedDonations++;
          } else if (item.module === 'expense' && perms.canSubmitExpense) {
            const autoApprove = perms.canApproveExpense || targetYear < currentYear;
            freshDb.expenses.unshift({
              id: nextId('exp'),
              title: item.title || 'Historical Expense',
              festivalYear: targetYear,
              amount: Math.round(item.amount),
              date: item.date,
              category: item.category || 'General',
              description: item.purposeOrDescription || `Imported from ${fileName}`,
              vendorName: sanitizePersonName(item.personOrVendor || 'Vendor'),
              vendorPhone: sanitizePhone(item.phone) || undefined,
              paymentMethod: item.paymentMethod,
              status: autoApprove ? 'Approved' : 'Pending',
              submittedBy: req.authUser!.name,
              approvedBy: autoApprove ? req.authUser!.name : undefined,
              approvedAt: autoApprove ? new Date().toISOString() : undefined,
              createdAt: new Date().toISOString(),
            });
            importedExpenses++;
          }
        }

        appendAuditLog(freshDb, {
          actorName: req.authUser!.name,
          actorRole: req.authUser!.role,
          action: 'CREATE',
          module: 'Year-Wise Import',
          summary: `Imported ${importedDonations} donations & ${importedExpenses} expenses for ${targetYear} from "${fileName}" (${duplicateCount + skippedDuplicatesOnCommit} duplicates skipped, ${blockedDeletedPreview.length + blockedDeletedOnCommit} previously deleted blocked)`,
        });
        saveDatabase(freshDb);
        await flushDatabaseStorage();
        return {
          importedDonations,
          importedExpenses,
          duplicateCount: duplicateCount + skippedDuplicatesOnCommit,
          blockedDeletedCount: blockedDeletedPreview.length + blockedDeletedOnCommit,
        };
      });

      res.status(201).json({
        dryRun: false,
        targetYear,
        importedCount: commitCounts.importedDonations + commitCounts.importedExpenses,
        importedDonations: commitCounts.importedDonations,
        importedExpenses: commitCounts.importedExpenses,
        duplicateCount: commitCounts.duplicateCount,
        blockedDeletedCount: commitCounts.blockedDeletedCount,
      });
    },
  );

  // =========================================================
  // 2. PERSISTENT CHAT HISTORY ROUTES (PER-USER ISOLATION)
  // =========================================================
  router.get('/ai/conversations', deps.attachOptionalAuth, (req: AiAuthedRequest, res: Response) => {
    const ownerId = resolveChatOwnerId(req);
    const q = String(req.query.q || '').trim().toLowerCase();
    const includeArchived = req.query.archived === 'true';
    const db = loadDatabase();

    const owned = db.aiConversations.filter((c) => {
      if (c.userId !== ownerId) return false;
      const isArchived = Boolean(c.archivedAt);
      return includeArchived ? isArchived : !isArchived;
    });

    const msgByConv = new Map<string, AiMessage[]>();
    for (const m of db.aiMessages) {
      const list = msgByConv.get(m.conversationId) || [];
      list.push(m);
      msgByConv.set(m.conversationId, list);
    }

    const filtered = owned
      .filter((c) => {
        if (!q) return true;
        if (c.title.toLowerCase().includes(q)) return true;
        const msgs = msgByConv.get(c.id) || [];
        return msgs.some((m) => m.content.toLowerCase().includes(q));
      })
      .map((c) => {
        const msgs = msgByConv.get(c.id) || [];
        const last = msgs[msgs.length - 1];
        return {
          ...c,
          messageCount: msgs.length,
          lastMessagePreview: last ? last.content.slice(0, 90) : '',
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const archivedCount = db.aiConversations.filter(
      (c) => c.userId === ownerId && Boolean(c.archivedAt),
    ).length;

    res.json({ conversations: filtered, archivedCount });
  });

  router.post(
    '/ai/conversations',
    deps.attachOptionalAuth,
    (req: AiAuthedRequest, res: Response) => {
      const parsed = createConversationSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid conversation title.' });
        return;
      }
      const ownerId = resolveChatOwnerId(req);
      const db = loadDatabase();
      const now = new Date().toISOString();
      const conv: AiConversation = {
        id: nextId('chat'),
        userId: ownerId,
        title: parsed.data.title || 'New Chat',
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      };
      db.aiConversations.unshift(conv);
      saveDatabase(db);
      res.status(201).json({ conversation: { ...conv, messageCount: 0, lastMessagePreview: '' } });
    },
  );

  router.get(
    '/ai/conversations/:id/messages',
    deps.attachOptionalAuth,
    (req: AiAuthedRequest, res: Response) => {
      const ownerId = resolveChatOwnerId(req);
      const db = loadDatabase();
      const conv = db.aiConversations.find(
        (c) => c.id === req.params.id && c.userId === ownerId,
      );
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      const messages = db.aiMessages
        .filter((m) => m.conversationId === conv.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((m) => ({
          ...m,
          content: typeof m.content === 'string' ? m.content : '',
        }));
      const isCurrentlyActive = hasActiveRunForConversation(conv.id, conv.pendingRequestId);
      const pendingAgeMs = conv.pendingStartedAt
        ? Date.now() - Date.parse(conv.pendingStartedAt)
        : Number.POSITIVE_INFINITY;
      const responseConv =
        conv.pendingRequestId &&
        !isCurrentlyActive &&
        (Number.isNaN(pendingAgeMs) || pendingAgeMs > STALE_PENDING_TIMEOUT_MS)
          ? {
              ...conv,
              pendingRequestId: null,
              pendingStartedAt: null,
              lastRequestStatus:
                conv.lastRequestStatus === 'pending' ? 'error' : conv.lastRequestStatus,
              lastRequestError:
                conv.lastRequestError ||
                'Previous request was interrupted before finishing. You can retry below.',
            }
          : conv;

      const requestStatus = isCurrentlyActive
        ? 'processing'
        : responseConv.lastRequestStatus === 'pending'
          ? 'processing'
          : responseConv.lastRequestStatus === 'complete'
            ? 'completed'
            : responseConv.lastRequestStatus === 'error'
              ? 'failed'
              : responseConv.lastRequestStatus === 'stopped'
                ? 'stopped'
                : 'idle';

      res.json({
        conversation: responseConv,
        messages,
        isRunning: isCurrentlyActive,
        requestStatus,
      });
    },
  );

  router.patch(
    '/ai/conversations/:id',
    deps.attachOptionalAuth,
    (req: AiAuthedRequest, res: Response) => {
      const parsed = updateConversationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid update payload.' });
        return;
      }
      const ownerId = resolveChatOwnerId(req);
      const db = loadDatabase();
      const conv = db.aiConversations.find(
        (c) => c.id === req.params.id && c.userId === ownerId,
      );
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      if (parsed.data.title !== undefined) {
        conv.title = parsed.data.title;
      }
      if (parsed.data.archived !== undefined) {
        conv.archivedAt = parsed.data.archived ? new Date().toISOString() : null;
      }
      conv.updatedAt = new Date().toISOString();
      saveDatabase(db);
      res.json({ conversation: conv });
    },
  );

  router.delete(
    '/ai/conversations/:id',
    deps.attachOptionalAuth,
    (req: AiAuthedRequest, res: Response) => {
      const ownerId = resolveChatOwnerId(req);
      const db = loadDatabase();
      const idx = db.aiConversations.findIndex(
        (c) => c.id === req.params.id && c.userId === ownerId,
      );
      if (idx === -1) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      const [removed] = db.aiConversations.splice(idx, 1);
      db.aiMessages = db.aiMessages.filter((m) => m.conversationId !== removed.id);
      saveDatabase(db);
      res.json({ ok: true });
    },
  );

  router.delete(
    '/ai/conversations',
    deps.attachOptionalAuth,
    (req: AiAuthedRequest, res: Response) => {
      const ownerId = resolveChatOwnerId(req);
      const includeArchived = req.query.all === 'true';
      const db = loadDatabase();
      const toDeleteIds = new Set(
        db.aiConversations
          .filter((c) => c.userId === ownerId && (includeArchived || !c.archivedAt))
          .map((c) => c.id),
      );
      db.aiConversations = db.aiConversations.filter((c) => !toDeleteIds.has(c.id));
      db.aiMessages = db.aiMessages.filter((m) => !toDeleteIds.has(m.conversationId));
      saveDatabase(db);
      res.json({ ok: true, deletedCount: toDeleteIds.size });
    },
  );

  // =========================================================
  // 3. CHATGPT-STYLE STREAMING MESSAGE + MULTI-FILE EXTRACTION
  // =========================================================
  const handleConversationTurn = async (
    req: AiAuthedRequest,
    res: Response,
    options: { regenerate?: boolean },
  ) => {
    const ownerId = resolveChatOwnerId(req);
    const db = loadDatabase();
    let conv = db.aiConversations.find(
      (c) => c.id === req.params.id && c.userId === ownerId,
    );

    let userPrompt = '';
    let lang: 'en' | 'mr' = 'en';
    let targetYear = new Date().getFullYear();
    let wantsStream = true;
    let clientRequestId: string | undefined;
    let rawAttachments: z.infer<typeof chatAttachmentInputSchema>[] = [];

    if (options.regenerate) {
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      lang = req.body?.lang === 'mr' ? 'mr' : 'en';
      if (typeof req.body?.requestId === 'string' && req.body.requestId.trim().length >= 6) {
        clientRequestId = req.body.requestId.trim().slice(0, 80);
      }
      const convMsgs = db.aiMessages
        .filter((m) => m.conversationId === conv!.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      if (convMsgs.length === 0) {
        res.status(400).json({ error: 'No messages to regenerate.' });
        return;
      }
      // Remove trailing assistant message if present
      const last = convMsgs[convMsgs.length - 1];
      if (last.role === 'assistant') {
        db.aiMessages = db.aiMessages.filter((m) => m.id !== last.id);
        convMsgs.pop();
      }
      const lastUser = [...convMsgs].reverse().find((m) => m.role === 'user');
      if (!lastUser) {
        res.status(400).json({ error: 'No user prompt found to regenerate.' });
        return;
      }
      userPrompt = lastUser.content;
      const runId = clientRequestId || nextId('req');
      clientRequestId = runId;
      conv.pendingRequestId = runId;
      conv.pendingStartedAt = new Date().toISOString();
      conv.lastRequestStatus = 'pending';
      conv.lastRequestError = null;
      saveDatabase(db);
    } else {
      const parsed = sendMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid message.' });
        return;
      }
      userPrompt = parsed.data.message;
      lang = parsed.data.lang;
      targetYear = parsed.data.targetYear ?? new Date().getFullYear();
      wantsStream = parsed.data.stream;
      clientRequestId = parsed.data.requestId;
      rawAttachments = parsed.data.attachments;

      if (!userPrompt && rawAttachments.length === 0) {
        res.status(400).json({
          error:
            lang === 'mr'
              ? 'कृपया तुमचा प्रश्न लिहा किंवा फाइल जोडा — मी मदतीसाठी तयार आहे! 🧡'
              : 'Please type a message or attach a file — Bappa is ready to help! 🧡',
        });
        return;
      }

      if (!conv) {
        const now = new Date().toISOString();
        conv = {
          id: req.params.id && req.params.id !== 'new' ? req.params.id : nextId('chat'),
          userId: ownerId,
          title: 'New Chat',
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
        };
        db.aiConversations.unshift(conv);
      }

      // Idempotency check: prevent duplicate submission if same requestId already exists or is running
      if (clientRequestId) {
        const convMsgs = db.aiMessages
          .filter((m) => m.conversationId === conv!.id)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const dupUserIdx = convMsgs.findIndex((m) => m.clientRequestId === clientRequestId);
        const dupRunActive = activeConversationRuns.has(`${conv.id}:${clientRequestId}`);
        if (dupUserIdx !== -1 || dupRunActive) {
          const dupUserMsg = dupUserIdx !== -1 ? convMsgs[dupUserIdx] : null;
          const dupAssistantMsg =
            dupUserIdx !== -1
              ? convMsgs.slice(dupUserIdx + 1).find((m) => m.role === 'assistant') || null
              : null;
          if (wantsStream) {
            res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.setHeader('Connection', 'keep-alive');
            res.flushHeaders?.();
            try {
              res.write(
                `event: meta\ndata: ${JSON.stringify({ conversation: conv, userMessage: dupUserMsg })}\n\n`,
              );
              if (dupAssistantMsg) {
                res.write(
                  `event: done\ndata: ${JSON.stringify({ conversation: conv, assistantMessage: dupAssistantMsg })}\n\n`,
                );
              } else {
                res.write(
                  `event: pending\ndata: ${JSON.stringify({ conversation: conv, requestId: clientRequestId })}\n\n`,
                );
              }
              res.end();
            } catch {
              // Socket already closed
            }
          } else {
            res.json({
              duplicate: true,
              conversation: conv,
              userMessage: dupUserMsg,
              assistantMessage: dupAssistantMsg,
              isRunning: dupRunActive,
            });
          }
          return;
        }
      }
    }

    if (!isGeminiConfigured()) {
      res.status(503).json({
        error: 'Gemini AI is not configured on this server. Please set GEMINI_API_KEY in Secrets.',
      });
      return;
    }

    // Set up SSE if requested (safe against dropped tabs / mobile backgrounding)
    const sendSse = (event: string, payload: unknown) => {
      if (!wantsStream || res.writableEnded || res.destroyed) return;
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      } catch {
        // Client disconnected — continue processing server-side and persist result
      }
    };

    const runId = clientRequestId || nextId('req');
    const runKey = `${conv.id}:${runId}`;
    const abortController = new AbortController();
    const runEntry: ActiveConversationRun = {
      convId: conv.id,
      ownerId,
      requestId: runId,
      abortController,
      explicitStop: false,
      startedAt: Date.now(),
    };
    activeConversationRuns.set(runKey, runEntry);

    // IMPORTANT: Do NOT abort on res.on('close')!
    // Users switching browser tabs, minimizing, or switching mobile apps must NOT cancel server-side generation.

    if (wantsStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
    }

    const todayYmd = new Date().toISOString().slice(0, 10);
    const existingMessages = db.aiMessages
      .filter((m) => m.conversationId === conv!.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const attachmentMetas: AiAttachmentMeta[] = [];
    const extractedRecords: AiExtractedRecordItem[] = [];
    const unsupportedFiles: string[] = [];
    const fileSummaries: string[] = [];
    const inconsistenciesAll: string[] = [];
    const seenKeys = new Set<string>();

    // Save user message first (for non-regenerate turns)
    let savedUserMsg: AiMessage | null = null;
    if (!options.regenerate) {
      for (const att of rawAttachments) {
        const info = detectFileKind(att.fileName, att.mimeType);
        const meta: AiAttachmentMeta = {
          id: nextId('att'),
          fileName: att.fileName,
          mimeType: att.mimeType || 'application/octet-stream',
          sizeBytes: att.sizeBytes,
          kind: info.kind,
          previewDataUrl: info.kind === 'image' && att.dataUrl.length < 300_000 ? att.dataUrl : undefined,
        };
        attachmentMetas.push(meta);
        if (!info.supported) {
          unsupportedFiles.push(att.fileName);
        }
      }

      savedUserMsg = {
        id: nextId('msg'),
        conversationId: conv.id,
        role: 'user',
        content:
          userPrompt ||
          (lang === 'mr'
            ? `${attachmentMetas.map((a) => a.fileName).join(', ')} मधील नोंदी वाचा व तपासा`
            : `Analyze and extract records from ${attachmentMetas.map((a) => a.fileName).join(', ')}`),
        attachments: attachmentMetas.length > 0 ? attachmentMetas : undefined,
        clientRequestId: runId,
        status: 'complete',
        createdAt: new Date().toISOString(),
      };

      // Auto-title on first user message BEFORE taking the write lock
      let generatedTitle: string | undefined;
      if (existingMessages.length === 0 && (conv.title === 'New Chat' || !conv.title)) {
        generatedTitle = await generateConversationTitle(savedUserMsg.content);
      }

      const convSnapshot = conv;
      const userMsgToSave = savedUserMsg;
      const persistResult = await withDatabaseMutationLock(async () => {
        const freshDb = await reloadFreshDatabaseForMutation();
        let targetConv = freshDb.aiConversations.find(
          (c) => c.id === convSnapshot.id && c.userId === ownerId,
        );
        if (!targetConv) {
          targetConv = {
            ...convSnapshot,
            title: generatedTitle || convSnapshot.title,
          };
          freshDb.aiConversations.unshift(targetConv);
        } else if (generatedTitle && (targetConv.title === 'New Chat' || !targetConv.title)) {
          targetConv.title = generatedTitle;
        }
        // Double-check race-free idempotency inside write lock
        const raceDup = freshDb.aiMessages.find(
          (m) => m.conversationId === targetConv!.id && m.clientRequestId === runId,
        );
        if (raceDup) {
          return { conv: targetConv, duplicate: true };
        }
        freshDb.aiMessages.push(userMsgToSave);
        targetConv.updatedAt = userMsgToSave.createdAt;
        targetConv.pendingRequestId = runId;
        targetConv.pendingStartedAt = userMsgToSave.createdAt;
        targetConv.lastRequestStatus = 'pending';
        targetConv.lastRequestError = null;
        saveDatabase(freshDb);
        await flushDatabaseStorage();
        return { conv: targetConv, duplicate: false };
      });
      if (persistResult.duplicate) {
        activeConversationRuns.delete(runKey);
        if (wantsStream) {
          sendSse('pending', { conversation: persistResult.conv, requestId: runId });
          if (!res.writableEnded && !res.destroyed) res.end();
        } else {
          res.json({ duplicate: true, conversation: persistResult.conv, isRunning: true });
        }
        return;
      }
      conv = persistResult.conv;
    }

    sendSse('meta', {
      conversation: conv,
      userMessage: savedUserMsg,
      requestId: runId,
    });

    try {
      // Process supported uploaded files
      if (!options.regenerate && rawAttachments.length > 0) {
        for (const att of rawAttachments) {
          const info = detectFileKind(att.fileName, att.mimeType);
          if (!info.supported) continue;
          const decoded = decodeDataUrl(att.dataUrl);
          if (!decoded) continue;

          if (info.kind === 'excel' || info.kind === 'csv') {
            const parsedSheet = parseSpreadsheetBuffer(decoded.buffer, att.fileName, targetYear);
            if (parsedSheet.textForAI.trim()) {
              const aiRes = await extractRecordsFromFileWithBappa({
                fileName: att.fileName,
                mimeType: decoded.mimeType,
                extractedTextContent: parsedSheet.textForAI,
                userPrompt,
                defaultYear: targetYear,
                todayYmd,
                lang,
              });
              const hydrated = hydrateCandidatesToItems(db, aiRes.records, att.fileName, seenKeys);
              extractedRecords.push(...hydrated);
              fileSummaries.push(
                `File "${att.fileName}" (${aiRes.documentPurpose}, sheets: ${parsedSheet.sheetNames.join(', ')}): ${aiRes.summary}`,
              );
              inconsistenciesAll.push(...aiRes.inconsistencies);
            }
          } else if (info.kind === 'word') {
            const rawText = await parseDocxBuffer(decoded.buffer);
            if (rawText) {
              const aiRes = await extractRecordsFromFileWithBappa({
                fileName: att.fileName,
                mimeType: decoded.mimeType,
                extractedTextContent: rawText,
                userPrompt,
                defaultYear: targetYear,
                todayYmd,
                lang,
              });
              const hydrated = hydrateCandidatesToItems(db, aiRes.records, att.fileName, seenKeys);
              extractedRecords.push(...hydrated);
              fileSummaries.push(`File "${att.fileName}" (${aiRes.documentPurpose}): ${aiRes.summary}`);
              inconsistenciesAll.push(...aiRes.inconsistencies);
            }
          } else if (info.kind === 'pdf' || info.kind === 'image') {
            const aiRes = await extractRecordsFromFileWithBappa({
              fileName: att.fileName,
              mimeType: decoded.mimeType,
              base64Data: decoded.base64,
              userPrompt,
              defaultYear: targetYear,
              todayYmd,
              lang,
            });
            const hydrated = hydrateCandidatesToItems(db, aiRes.records, att.fileName, seenKeys);
            extractedRecords.push(...hydrated);
            fileSummaries.push(`File "${att.fileName}" (${aiRes.documentPurpose}): ${aiRes.summary}`);
            inconsistenciesAll.push(...aiRes.inconsistencies);
          }
        }
      }

      const perms = getPermissionsForRole(req.authUser?.role ?? null);
      const contextSummary = deps.buildAssistantContextSummary(db, perms.canViewSensitivePII);

      // Pool of extracted file records: current upload OR latest uploaded file in this conversation (for follow-up commands)
      const latestPriorFileMsg = [...existingMessages]
        .reverse()
        .find((m) => m.extractedRecords && m.extractedRecords.length > 0);
      const fileRecordsPool: AiExtractedRecordItem[] =
        extractedRecords.length > 0
          ? extractedRecords
          : latestPriorFileMsg?.extractedRecords || [];
      const sourceFilesMeta =
        attachmentMetas.length > 0
          ? attachmentMetas.map((a) => ({ fileName: a.fileName, year: targetYear, kind: a.kind }))
          : latestPriorFileMsg?.attachments?.map((a) => ({
              fileName: a.fileName,
              year: targetYear,
              kind: a.kind,
            })) || [];

      const tools = buildToolsForRequest(
        db,
        perms,
        Boolean(req.authUser),
        todayYmd,
        fileRecordsPool,
        sourceFilesMeta,
      );

      const historyForModel = normalizeHistoryItems(
        existingMessages
          .filter((m) => m.status !== 'error' && typeof m.content === 'string' && m.content.trim().length > 0)
          .slice(-14)
          .map((m) => {
            let text = m.content;
            if (m.role === 'assistant') {
              const ctxParts: string[] = [];
              if (m.selectionPrompt && m.selectionPrompt.options.length > 0) {
                const opts = m.selectionPrompt.options
                  .slice(0, 6)
                  .map((o) => `${o.id}:${o.label}`)
                  .join('; ');
                ctxParts.push(
                  `pending_selection(op=${m.selectionPrompt.operation}, module=${m.selectionPrompt.module}, options=[${opts}])`,
                );
              }
              const pendingPlans = (m.actionPlans || []).filter((p) => p.status === 'pending');
              if (pendingPlans.length > 0) {
                const pDesc = pendingPlans
                  .map((p) => `${p.operation}:${p.module}(${p.affectedCount})`)
                  .join(', ');
                ctxParts.push(`pending_confirmation=[${pDesc}]`);
              }
              if (ctxParts.length > 0) {
                text = `${text}\n[Context: ${ctxParts.join(' | ')}]`;
              }
            }
            return {
              role: m.role,
              text,
            };
          }),
        14,
      );

      let attachmentContextNote = '';
      if (unsupportedFiles.length > 0) {
        attachmentContextNote += `\n[SYSTEM NOTE: The user attached unsupported file(s): ${unsupportedFiles.join(', ')}. Explain politely that supported formats are PDF, Word (.docx), Excel (.xlsx/.xls), CSV, and JPG/PNG/WebP images, and suggest exporting/converting those files to one of those formats.]`;
      }
      if (fileSummaries.length > 0) {
        const dupCount = extractedRecords.filter((r) => r.isDuplicate).length;
        attachmentContextNote += `\n[SYSTEM NOTE: Document extraction completed.\n${fileSummaries.join('\n')}\nTotal extracted records available for file actions: ${extractedRecords.length} (${dupCount} potential duplicates flagged).\nInconsistencies detected: ${inconsistenciesAll.length > 0 ? inconsistenciesAll.join('; ') : 'None'}.\nIMPORTANT: If the user gave a specific action instruction with this file (such as Add/Import into a specific year, Update existing records, Delete duplicates, or Remove matching records from DB), call \`prepare_file_action\` right now so a dedicated Action Confirmation Card is prepared! Otherwise summarize clearly what was found per module, highlight duplicates/uncertain fields, and tell them they can review/edit the extracted records below and click Confirm to save.]`;
      } else if (fileRecordsPool.length > 0) {
        attachmentContextNote += `\n[SYSTEM NOTE: This conversation has ${fileRecordsPool.length} previously extracted file record(s) ready in memory. If the user asks to Add, Update, Import to a year, or Delete matching/duplicate records from the uploaded file, call \`prepare_file_action\`.]`;
      }

      const effectivePrompt =
        savedUserMsg?.content || userPrompt || 'Analyze the uploaded Mandal files.';

      const turnResult = await runBappaAgentTurn({
        message: effectivePrompt,
        history: historyForModel,
        lang,
        todayYmd,
        contextSummary,
        userRole: req.authUser?.role ?? 'Guest (Read-Only Preview)',
        isAuthenticated: Boolean(req.authUser),
        attachmentContextNote: attachmentContextNote || undefined,
        tools,
        abortSignal: abortController.signal,
        onTextChunk: (chunk) => {
          sendSse('delta', { text: chunk });
        },
      });

      // Merge any tool-prepared drafts with file-extracted records
      if (turnResult.preparedDrafts.length > 0) {
        extractedRecords.push(...hydrateCandidatesToItems(db, turnResult.preparedDrafts, undefined, seenKeys));
      }

      // If Gemini prepared a file/CRUD action plan on a non-file turn (or explicit file action), avoid showing duplicate raw extraction review table when a cleaner action plan already covers it, EXCEPT keep extractedRecords on file upload turns so follow-up commands can still reference them!
      const assistantMsg: AiMessage = {
        id: nextId('msg'),
        conversationId: conv.id,
        role: 'assistant',
        content: turnResult.reply,
        extractedRecords: extractedRecords.length > 0 ? extractedRecords : undefined,
        actionPlans: turnResult.actionPlans.length > 0 ? turnResult.actionPlans : undefined,
        selectionPrompt: turnResult.selectionPrompt,
        navigateTo:
          turnResult.actionPlans.length > 0 || turnResult.selectionPrompt || turnResult.authRequired
            ? undefined
            : turnResult.navigateTo,
        verifiedSources:
          turnResult.verifiedSources.length > 0 ? turnResult.verifiedSources : undefined,
        authRequired: turnResult.authRequired || undefined,
        status: abortController.signal.aborted ? 'stopped' : 'complete',
        createdAt: new Date().toISOString(),
      };

      // Re-sync fresh DB state after Gemini finishes so NO record deleted during streaming is EVER overwritten!
      // Only persist the assistant message if the parent conversation still exists.
      const finalStatus =
        runEntry.explicitStop || abortController.signal.aborted ? 'stopped' : 'complete';
      assistantMsg.status = finalStatus;

      const savedConv = await withDatabaseMutationLock(async () => {
        const freshDb = await reloadFreshDatabaseForMutation();
        const freshConv = freshDb.aiConversations.find(
          (c) => c.id === conv!.id && c.userId === ownerId,
        );
        if (freshConv) {
          freshDb.aiMessages.push(assistantMsg);
          freshConv.updatedAt = assistantMsg.createdAt;
          if (!freshConv.pendingRequestId || freshConv.pendingRequestId === runId) {
            freshConv.pendingRequestId = null;
            freshConv.pendingStartedAt = null;
            freshConv.lastRequestStatus = finalStatus;
            freshConv.lastRequestError = null;
          }
          saveDatabase(freshDb);
          await flushDatabaseStorage();
        }
        return freshConv;
      });

      if (wantsStream) {
        sendSse('done', {
          conversation: savedConv || conv,
          assistantMessage: assistantMsg,
        });
        if (!res.writableEnded && !res.destroyed) res.end();
      } else {
        res.json({
          conversation: savedConv || conv,
          userMessage: savedUserMsg,
          assistantMessage: assistantMsg,
        });
      }
    } catch (error) {
      const rawMsg = error instanceof Error ? error.message : '';
      const isUserStop = runEntry.explicitStop || rawMsg.toLowerCase().includes('stopped by user');
      if (!isUserStop) {
        console.error('[Bappa Assistant Turn Error]', error);
      }
      const friendlyMessage = isUserStop
        ? 'Generation stopped.'
        : buildPoliteFallbackReply(userPrompt, lang);
      const fallbackAssistantMsg: AiMessage = {
        id: nextId('msg'),
        conversationId: conv.id,
        role: 'assistant',
        content: friendlyMessage,
        status: isUserStop ? 'stopped' : 'error',
        createdAt: new Date().toISOString(),
      };
      let updatedConv: AiConversation = conv;
      try {
        const persisted = await withDatabaseMutationLock(async () => {
          const freshDb = await reloadFreshDatabaseForMutation();
          const freshConv = freshDb.aiConversations.find(
            (c) => c.id === conv!.id && c.userId === ownerId,
          );
          if (freshConv) {
            if (!isUserStop) {
              freshDb.aiMessages.push(fallbackAssistantMsg);
              freshConv.updatedAt = fallbackAssistantMsg.createdAt;
            }
            if (!freshConv.pendingRequestId || freshConv.pendingRequestId === runId) {
              freshConv.pendingRequestId = null;
              freshConv.pendingStartedAt = null;
              freshConv.lastRequestStatus = isUserStop ? 'stopped' : 'error';
              freshConv.lastRequestError = isUserStop
                ? null
                : rawMsg || 'Request failed before completion.';
            }
            saveDatabase(freshDb);
            await flushDatabaseStorage();
          }
          return freshConv;
        });
        if (persisted) updatedConv = persisted;
      } catch (saveErr) {
        console.error('Failed to save fallback AI message:', saveErr);
      }
      if (wantsStream) {
        if (isUserStop) {
          sendSse('error', { error: friendlyMessage, stopped: true });
        } else {
          sendSse('done', {
            conversation: updatedConv,
            assistantMessage: fallbackAssistantMsg,
          });
        }
        if (!res.writableEnded && !res.destroyed) res.end();
      } else {
        res.json({
          conversation: updatedConv,
          userMessage: savedUserMsg,
          assistantMessage: fallbackAssistantMsg,
        });
      }
    } finally {
      activeConversationRuns.delete(runKey);
    }
  };

  router.post(
    '/ai/conversations/:id/messages',
    deps.attachOptionalAuth,
    (req: AiAuthedRequest, res: Response) => {
      void handleConversationTurn(req, res, { regenerate: false });
    },
  );

  router.post(
    '/ai/conversations/:id/regenerate',
    deps.attachOptionalAuth,
    (req: AiAuthedRequest, res: Response) => {
      void handleConversationTurn(req, res, { regenerate: true });
    },
  );

  router.post(
    '/ai/conversations/:id/stop',
    deps.attachOptionalAuth,
    async (req: AiAuthedRequest, res: Response) => {
      const ownerId = resolveChatOwnerId(req);
      const convId = req.params.id;
      const requestedId =
        typeof req.body?.requestId === 'string' && req.body.requestId.trim()
          ? req.body.requestId.trim()
          : undefined;

      let stoppedCount = 0;
      for (const run of activeConversationRuns.values()) {
        if (
          run.convId === convId &&
          run.ownerId === ownerId &&
          (!requestedId || run.requestId === requestedId)
        ) {
          run.explicitStop = true;
          run.abortController.abort();
          stoppedCount++;
        }
      }

      await withDatabaseMutationLock(async () => {
        const freshDb = await reloadFreshDatabaseForMutation();
        const freshConv = freshDb.aiConversations.find(
          (c) => c.id === convId && c.userId === ownerId,
        );
        if (freshConv && freshConv.pendingRequestId) {
          if (!requestedId || freshConv.pendingRequestId === requestedId) {
            freshConv.pendingRequestId = null;
            freshConv.pendingStartedAt = null;
            freshConv.lastRequestStatus = 'stopped';
            freshConv.lastRequestError = null;
            saveDatabase(freshDb);
            await flushDatabaseStorage();
          }
        }
      });

      res.json({ ok: true, stopped: stoppedCount > 0 });
    },
  );

  // =========================================================
  // 4. CONTROLLED MULTI-MODULE IMPORT FROM AI CHAT (CONFIRMED)
  // =========================================================
  router.post(
    '/ai/import-records',
    deps.attachOptionalAuth,
    (req: AiAuthedRequest, res: Response) => {
      if (!req.authUser) {
        res.status(401).json({ error: 'Please sign in with your committee account to save records.' });
        return;
      }
      const parsed = commitAiImportSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid records payload.' });
        return;
      }

      const db = loadDatabase();
      const perms = getPermissionsForRole(req.authUser.role);
      const currentYear = new Date().getFullYear();

      const approvedItems = parsed.data.records.filter((r) => r.approved);
      if (approvedItems.length === 0) {
        res.status(400).json({ error: 'No approved records selected for import.' });
        return;
      }

      const counts = {
        donation: 0,
        expense: 0,
        member: 0,
        event: 0,
        document: 0,
        skippedDuplicates: 0,
        blockedDeleted: 0,
        skippedUnauthorized: 0,
      };
      const importedIds = new Set<string>();

      for (const item of approvedItems) {
        if (
          isSuppressedByTombstone(db, {
            module: item.module,
            festivalYear: item.festivalYear,
            title: item.title,
            personOrVendor: item.personOrVendor,
            amount: item.amount,
            date: item.date,
            referenceNo: item.referenceNo,
          })
        ) {
          counts.blockedDeleted++;
          continue;
        }
        const dup = checkRecordDuplicate(db, {
          module: item.module,
          festivalYear: item.festivalYear,
          title: item.title,
          personOrVendor: item.personOrVendor,
          amount: item.amount,
          date: item.date,
          referenceNo: item.referenceNo,
        });
        if (dup.isDuplicate) {
          counts.skippedDuplicates++;
          continue;
        }

        if (item.module === 'donation') {
          if (!perms.canRecordDonation) {
            counts.skippedUnauthorized++;
            continue;
          }
          if (item.amount <= 0) continue;
          ensureFestivalYearExists(db, item.festivalYear);
          const receiptNo =
            item.referenceNo.trim() || generateNextReceiptNo(db.donations, item.festivalYear);
          db.donations.unshift({
            id: nextId('don'),
            receiptNo,
            festivalYear: item.festivalYear,
            donorName: sanitizePersonName(item.personOrVendor || item.title),
            donorPhone: sanitizePhone(item.phone),
            amount: Math.round(item.amount),
            date: item.date,
            paymentMethod: item.paymentMethod,
            category: item.category || 'Vargani',
            purpose: item.purposeOrDescription || 'Ganeshotsav Seva',
            status: 'Completed',
            notes: item.sourceFileName ? `Imported via Bappa's Assistant (${item.sourceFileName})` : "Added via Bappa's Assistant",
            recordedBy: req.authUser.name,
            createdAt: new Date().toISOString(),
          });
          counts.donation++;
          importedIds.add(item.id);
        } else if (item.module === 'expense') {
          if (!perms.canSubmitExpense) {
            counts.skippedUnauthorized++;
            continue;
          }
          if (item.amount <= 0) continue;
          ensureFestivalYearExists(db, item.festivalYear);
          const autoApprove = perms.canApproveExpense || item.festivalYear < currentYear;
          db.expenses.unshift({
            id: nextId('exp'),
            title: item.title || 'Mandal Expense',
            festivalYear: item.festivalYear,
            amount: Math.round(item.amount),
            date: item.date,
            category: item.category || 'General',
            description: item.purposeOrDescription || (item.sourceFileName ? `Imported from ${item.sourceFileName}` : ''),
            vendorName: sanitizePersonName(item.personOrVendor || 'Vendor'),
            vendorPhone: sanitizePhone(item.phone) || undefined,
            paymentMethod: item.paymentMethod,
            status: autoApprove ? 'Approved' : 'Pending',
            submittedBy: req.authUser.name,
            approvedBy: autoApprove ? req.authUser.name : undefined,
            approvedAt: autoApprove ? new Date().toISOString() : undefined,
            createdAt: new Date().toISOString(),
          });
          counts.expense++;
          importedIds.add(item.id);
        } else if (item.module === 'member') {
          if (!perms.canManageMembers) {
            counts.skippedUnauthorized++;
            continue;
          }
          const cleanName = sanitizePersonName(item.personOrVendor || item.title);
          db.members.unshift({
            id: nextId('mem'),
            memberCode: generateNextMemberCode(db.members),
            name: cleanName,
            phone: sanitizePhone(item.phone),
            email: '',
            address: '',
            role: sanitizePersonName(item.roleOrDesignation || 'Committee Member'),
            designation: item.purposeOrDescription || item.roleOrDesignation || 'Karyakarta',
            joiningDate: item.date,
            status: 'Active',
            notes: item.sourceFileName ? `Imported from ${item.sourceFileName}` : "Added via Bappa's Assistant",
            createdAt: new Date().toISOString(),
          });
          counts.member++;
          importedIds.add(item.id);
        } else if (item.module === 'document') {
          if (!perms.canManageDocuments) {
            counts.skippedUnauthorized++;
            continue;
          }
          db.documents.unshift({
            id: nextId('doc'),
            title: item.title || item.sourceFileName || 'Mandal Document',
            category: mapDocCategory(item.category),
            year: item.festivalYear,
            documentNo: item.referenceNo || `DOC-${item.festivalYear}-${db.documents.length + 1}`,
            issuedBy: item.personOrVendor || 'Mandal Office',
            issueDate: item.date,
            fileName: item.sourceFileName,
            notes: item.purposeOrDescription || "Archived via Bappa's Assistant",
            uploadedBy: req.authUser.name,
            createdAt: new Date().toISOString(),
          });
          counts.document++;
          importedIds.add(item.id);
        }
      }

      // Archive original file reference in documents if requested & permitted
      if (parsed.data.archiveSourceFiles && perms.canManageDocuments) {
        for (const sf of parsed.data.archiveSourceFiles) {
          const yr = sf.year || currentYear;
          const refTitle = `Import Source: ${sf.fileName}`;
          if (!db.documents.some((d) => d.title === refTitle && d.year === yr)) {
            db.documents.unshift({
              id: nextId('doc'),
              title: refTitle,
              category: 'Financial Bill',
              year: yr,
              documentNo: `AI-IMP-${yr}-${db.documents.length + 1}`,
              issuedBy: "Bappa's Assistant Import",
              issueDate: new Date().toISOString().slice(0, 10),
              fileName: sf.fileName,
              notes: `Original reference file imported by ${req.authUser.name}`,
              uploadedBy: req.authUser.name,
              createdAt: new Date().toISOString(),
            });
          }
        }
      }

      const totalSaved =
        counts.donation + counts.expense + counts.member + counts.event + counts.document;

      const summaryParts: string[] = [];
      if (counts.donation) summaryParts.push(`${counts.donation} donation(s)`);
      if (counts.expense) summaryParts.push(`${counts.expense} expense(s)`);
      if (counts.member) summaryParts.push(`${counts.member} member(s)`);
      if (counts.event) summaryParts.push(`${counts.event} event(s)`);
      if (counts.document) summaryParts.push(`${counts.document} document(s)`);
      const summaryText =
        totalSaved > 0
          ? `Imported ${summaryParts.join(', ')}${counts.skippedDuplicates ? ` (${counts.skippedDuplicates} duplicate(s) skipped)` : ''}${counts.blockedDeleted ? ` (${counts.blockedDeleted} previously deleted blocked)` : ''}.`
          : counts.skippedUnauthorized > 0
            ? `Your role (${req.authUser.role}) does not have write permission for the selected modules.`
            : counts.blockedDeleted > 0
              ? `Blocked ${counts.blockedDeleted} record(s) that were previously permanently deleted.`
              : 'No new records were imported (all selected items were already present).';

      // Mark imported state on saved chat message
      if (parsed.data.messageId) {
        const ownerId = resolveChatOwnerId(req);
        const msg = db.aiMessages.find((m) => m.id === parsed.data.messageId);
        const conv = msg ? db.aiConversations.find((c) => c.id === msg.conversationId) : undefined;
        if (msg && conv && conv.userId === ownerId) {
          if (msg.extractedRecords) {
            msg.extractedRecords = msg.extractedRecords.map((r) =>
              importedIds.has(r.id) ? { ...r, imported: true } : r,
            );
          }
          msg.importSummary = summaryText;
        }
      }

      if (totalSaved > 0) {
        appendAuditLog(db, {
          actorName: req.authUser.name,
          actorRole: req.authUser.role,
          action: 'CREATE',
          module: "Bappa's Assistant",
          summary: summaryText,
        });
      }

      saveDatabase(db);
      res.status(totalSaved > 0 ? 201 : 200).json({
        ok: totalSaved > 0,
        totalSaved,
        counts,
        summary: summaryText,
      });
    },
  );

  // =========================================================
  // 5. CONFIRMED AUTOMATIC CRUD EXECUTION (CREATE / UPDATE / DELETE / BULK / FILE)
  // =========================================================
  router.post(
    '/ai/execute-action',
    deps.attachOptionalAuth,
    async (req: AiAuthedRequest, res: Response) => {
      const parsed = executeActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid action execution request.' });
        return;
      }

      const { conversationId, messageId, actionPlanId, decision } = parsed.data;
      const ownerId = resolveChatOwnerId(req);
      const db = loadDatabase();

      const conv = db.aiConversations.find((c) => c.id === conversationId && c.userId === ownerId);
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }

      const msg = db.aiMessages.find((m) => m.id === messageId && m.conversationId === conv.id);
      const plan = msg?.actionPlans?.find((p) => p.id === actionPlanId);
      if (!msg || !plan) {
        res.status(404).json({ error: 'Action plan not found.' });
        return;
      }

      if (decision === 'cancel') {
        if (plan.status === 'pending') {
          plan.status = 'cancelled';
          plan.executionSummary = 'Cancelled by user. No database changes were made.';
          saveDatabase(db);
        }
        res.json({ ok: true, plan, summary: plan.executionSummary || 'Cancelled.' });
        return;
      }

      if (!req.authUser) {
        res.status(401).json({
          error: 'Please sign in with your committee account to execute database actions.',
        });
        return;
      }

      const result = executeAiActionPlan(db, req.authUser, plan);
      saveDatabase(db);

      // Flush and verify ALL successful mutations (create / update / delete) before reporting success
      let verified = false;
      if (result.ok) {
        try {
          await flushDatabaseStorage();
          if (result.deletedChecks && Object.keys(result.deletedChecks).length > 0) {
            const verification = await verifyRecordsDeleted(result.deletedChecks);
            if (!verification.ok) {
              plan.status = 'failed';
              plan.executionSummary =
                'Permanent deletion verification failed. Some records remained in the database.';
              saveDatabase(db);
              res.status(500).json({
                ok: false,
                verified: false,
                error: plan.executionSummary,
                remaining: verification.remaining,
                plan,
              });
              return;
            }
          }
          verified = true;
        } catch (err) {
          plan.status = 'failed';
          plan.executionSummary =
            err instanceof Error
              ? err.message
              : 'Failed to persist and verify database changes.';
          saveDatabase(db);
          res.status(503).json({
            ok: false,
            verified: false,
            error: plan.executionSummary,
            plan,
          });
          return;
        }
      }

      res.status(result.statusCode).json({
        ok: result.ok,
        verified,
        error: result.ok ? undefined : result.summary,
        plan,
        summary: result.summary,
        affectedCount: result.affectedCount,
        skippedDuplicates: result.skippedDuplicates,
        skippedUnauthorized: result.skippedUnauthorized,
      });
    },
  );

  return router;
}
