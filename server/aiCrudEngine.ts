import type {
  AiActionPlan,
  AiActionTargetPreview,
  AiDisambiguationPrompt,
  AiExtractedRecordItem,
  AiRecordModule,
  Donation,
  DonationStatus,
  AssetCondition,
  EventType,
  Expense,
  ExpenseStatus,
  MediaType,
  MembershipStatus,
  OwnershipType,
  PaymentMethod,
  RolePermissions,
  TaskPriority,
  TaskStatus,
  VolunteerStatus,
} from '../src/types/mandal.ts';
import { getPermissionsForRole } from './auth.ts';
import {
  appendAuditLog,
  cleanupDeletedRecordReferences,
  generateNextMemberCode,
  generateNextReceiptNo,
  nextId,
  recordDeletionTombstones,
  type MandalDatabase,
  type RecordCollectionKey,
  type StoredUser,
  type TombstoneRecordDescriptor,
} from './store.ts';
import { checkRecordDuplicate, ensureFestivalYearExists } from './yearLedger.ts';

const VALID_MODULES: AiRecordModule[] = [
  'donation',
  'expense',
  'member',
  'event',
  'gallery',
  'document',
  'inventory',
  'task',
  'visitor',
  'volunteer',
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
const VALID_TASK_PRIORITIES: TaskPriority[] = ['Urgent', 'High', 'Medium', 'Low'];
const VALID_TASK_STATUSES: TaskStatus[] = ['Pending', 'In Progress', 'Completed'];
const VALID_VOLUNTEER_STATUSES: VolunteerStatus[] = ['Active', 'On Duty', 'Completed'];
const VALID_INV_OWNERSHIP: OwnershipType[] = ['Owned', 'Rented', 'Borrowed'];
const VALID_INV_CONDITIONS: AssetCondition[] = ['Excellent', 'Good', 'Needs Repair', 'Damaged'];

function isSafeMediaUrl(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  if (s.startsWith('/') && !s.startsWith('//')) return true;
  try {
    const parsed = new URL(s);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function normalizePaymentMethod(raw: unknown): PaymentMethod | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const s = raw.trim().toLowerCase();
  if (s === 'cash' || s.includes('रोख') || s.includes('नगद')) return 'Cash';
  if (s.includes('upi') || s.includes('gpay') || s.includes('phonepe') || s.includes('paytm')) {
    return 'UPI';
  }
  if (s.includes('bank') || s.includes('neft') || s.includes('rtgs') || s.includes('imps') || s.includes('online')) {
    return 'Bank Transfer';
  }
  if (s.includes('cheq') || s.includes('check')) return 'Cheque';
  if (VALID_PAYMENT_METHODS.includes(raw.trim() as PaymentMethod)) {
    return raw.trim() as PaymentMethod;
  }
  return 'Other';
}

function sanitizePersonName(raw: string): string {
  return raw.replace(/\d+/g, '').replace(/\s+/g, ' ').trim();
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

function formatINRSimple(n: number): string {
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

export function requiredPermissionFor(
  module: AiRecordModule | 'mixed',
  op: 'create' | 'update' | 'delete',
): keyof RolePermissions {
  if (module === 'donation') {
    if (op === 'create') return 'canRecordDonation';
    if (op === 'update') return 'canEditDonation';
    return 'canDeleteDonation';
  }
  if (module === 'expense') {
    if (op === 'create') return 'canSubmitExpense';
    if (op === 'update') return 'canApproveExpense';
    return 'canDeleteExpense';
  }
  if (module === 'member') return 'canManageMembers';
  if (module === 'event') return 'canManageEvents';
  if (module === 'gallery') return 'canManageGallery';
  if (module === 'document') return 'canManageDocuments';
  if (module === 'inventory') return 'canManageInventory';
  if (module === 'task') return 'canManageTasks';
  if (module === 'visitor' || module === 'volunteer') return 'canManageVisitors';
  if (op === 'delete') return 'canDeleteDonation';
  if (op === 'update') return 'canEditDonation';
  return 'canRecordDonation';
}

function canExecuteForModule(
  perms: RolePermissions,
  module: AiRecordModule,
  op: 'create' | 'update' | 'delete',
): boolean {
  if (module === 'expense' && op === 'update') {
    return perms.canApproveExpense || perms.canSubmitExpense;
  }
  const key = requiredPermissionFor(module, op);
  return Boolean(perms[key]);
}

function moduleDisplayName(mod: AiRecordModule | 'mixed'): string {
  switch (mod) {
    case 'donation':
      return 'Donations';
    case 'expense':
      return 'Expenses';
    case 'member':
      return 'Members';
    case 'event':
      return 'Events';
    case 'gallery':
      return 'Gallery';
    case 'document':
      return 'Documents';
    case 'inventory':
      return 'Inventory';
    case 'task':
      return 'Tasks';
    case 'visitor':
      return 'Visitors';
    case 'volunteer':
      return 'Volunteers';
    default:
      return 'Mandal Records';
  }
}

// =========================================================================
// MULTILINGUAL (MARATHI / HINDI / ENGLISH / MIXED) SEARCH & MATCHING ENGINE
// =========================================================================

const DEVANAGARI_VOWELS: Record<string, string> = {
  'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u', 'ऋ': 'ri',
  'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ॲ': 'a', 'ऍ': 'e',
};

const DEVANAGARI_MATRAS: Record<string, string> = {
  'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'a', '्': '',
  'ं': 'n', 'ँ': 'n', 'ः': 'h', '़': '',
};

const DEVANAGARI_CONSONANTS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'bh': 'bh', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'ळ': 'l', 'व': 'v',
  'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
};

const DEVANAGARI_DIGITS: Record<string, string> = {
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
  '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
};

export function transliterateDevanagariToLatin(input: string): string {
  if (!input) return '';
  let out = '';
  const chars = Array.from(input);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (DEVANAGARI_DIGITS[ch] !== undefined) {
      out += DEVANAGARI_DIGITS[ch];
      continue;
    }
    if (DEVANAGARI_VOWELS[ch] !== undefined) {
      out += DEVANAGARI_VOWELS[ch];
      continue;
    }
    if (DEVANAGARI_CONSONANTS[ch] !== undefined) {
      const base = DEVANAGARI_CONSONANTS[ch];
      const next = chars[i + 1];
      if (next && DEVANAGARI_MATRAS[next] !== undefined) {
        out += base + DEVANAGARI_MATRAS[next];
        i++;
      } else {
        // Add inherent schwa 'a' only when followed by another Devanagari letter (not end of word)
        const isWordEnd = !next || /[\s,.;:!?'"()\-/]/.test(next);
        out += isWordEnd ? base : `${base}a`;
      }
      continue;
    }
    if (DEVANAGARI_MATRAS[ch] !== undefined) {
      out += DEVANAGARI_MATRAS[ch];
      continue;
    }
    out += ch;
  }
  return out;
}

export function phoneticNormalizeToken(token: string): string {
  let t = token.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!t) return '';
  // Normalize common English <-> Hindi/Marathi phonetic equivalents
  t = t
    .replace(/ck/g, 'k')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c/g, 'k')
    .replace(/q/g, 'k')
    .replace(/ph/g, 'f')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/sh/g, 's')
    .replace(/ee|ea|ie/g, 'i')
    .replace(/oo|ou|yu/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/([a-z])\1+/g, '$1'); // collapse doubled letters (classic -> klasik)
  return t;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 2) return 3;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[b.length];
}

const SEARCH_NOISE_WORDS = new Set([
  'the', 'a', 'an', 'of', 'for', 'from', 'by', 'to', 'in', 'on', 'at', 'my', 'this', 'that', 'is', 'want', 'i',
  'record', 'records', 'entry', 'entries', 'item', 'items', 'please', 'plz', 'pls', 'kindly', 'new', 'naya', 'nayi', 'navin',
  'donation', 'donations', 'vargani', 'dengi', 'chanda', 'jama', 'donor',
  'expense', 'expenses', 'kharch', 'bill', 'bills',
  'member', 'members', 'karyakarta', 'sadasya',
  'event', 'events', 'program', 'programs', 'aarti',
  'gallery', 'photo', 'photos', 'video', 'videos', 'image', 'images', 'media',
  'document', 'documents', 'dastavej', 'permission', 'permissions', 'noc',
  'inventory', 'asset', 'assets', 'saman', 'samagri', 'stock',
  'task', 'tasks', 'kaam', 'kam',
  'visitor', 'visitors', 'footfall', 'darshan',
  'volunteer', 'volunteers', 'sevak', 'swayamsevak',
  'pending', 'approval', 'approvals',
  'add', 'create', 'insert', 'save', 'jodo', 'jod', 'banao', 'karna', 'hai', 'haye',
  'delete', 'remove', 'erase', 'drop', 'cancel', 'clear', 'hatav', 'hatava', 'hatao', 'kadha', 'kadh', 'mitao', 'nikalo', 'saaf', 'khatam',
  'permanently', 'permanent', 'parmanently', 'completely', 'totally', 'forever', 'hamesha', 'kayam', 'kayamche',
  'all', 'everything', 'saare', 'sare', 'saari', 'sari', 'sabhi', 'sab', 'sagle', 'sagale', 'sarva', 'pura', 'pure', 'puri',
  'update', 'edit', 'change', 'modify', 'badal', 'badlo', 'sudharo',
  'search', 'find', 'show', 'dikhao', 'batao', 'khojo',
  'chi', 'cha', 'che', 'chya', 'madhil', 'madhle', 'madhe', 'la', 'ne',
  'ka', 'ki', 'ke', 'ko', 'se', 'mein', 'me', 'wala', 'wali', 'wale', 'kar', 'karo', 'kara', 'kijiye', 'dijiye',
]);

export function cleanSearchQuery(raw: string): string {
  const withoutPossessive = raw
    .replace(/['’]s\b/gi, '')
    .replace(/["'“”‘’()[\]{},!?]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!withoutPossessive) return '';

  const latinized = /[\u0900-\u097F]/.test(withoutPossessive)
    ? transliterateDevanagariToLatin(withoutPossessive)
    : withoutPossessive;

  const words = latinized
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^[-.:/]+|[-.:/]+$/g, ''))
    .filter(Boolean);

  const meaningful = words.filter((w) => !SEARCH_NOISE_WORDS.has(w));
  return (meaningful.length > 0 ? meaningful : words).join(' ').trim();
}

function tokenMatchesHaystack(rawToken: string, hayWords: string[], hayPhoneticWords: string[], rawHayLower: string): boolean {
  const tok = rawToken.toLowerCase();
  if (!tok) return true;
  if (rawHayLower.includes(tok)) return true;

  const phonTok = phoneticNormalizeToken(tok);
  if (!phonTok) return false;

  for (let i = 0; i < hayWords.length; i++) {
    const hw = hayWords[i];
    const hpw = hayPhoneticWords[i];
    if (hw === tok || hpw === phonTok) return true;
    // Allow prefix match for roots like "classic" <-> "classical" (min 4 chars)
    if (phonTok.length >= 4 && hpw.length >= 4) {
      if (hpw.startsWith(phonTok) || phonTok.startsWith(hpw)) return true;
    }
    // Allow 1-character phonetic typo/transliteration variance (e.g. mujik vs musik) when starting letter matches
    if (
      phonTok.length >= 4 &&
      hpw.length >= 4 &&
      phonTok[0] === hpw[0] &&
      levenshtein(phonTok, hpw) <= 1
    ) {
      return true;
    }
    // For longer tokens (>= 7 chars), allow distance <= 2 only when starting letter matches (handles Devanagari schwa variance)
    if (
      phonTok.length >= 7 &&
      hpw.length >= 7 &&
      phonTok[0] === hpw[0] &&
      levenshtein(phonTok, hpw) <= 2
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Strict, accurate multilingual matcher:
 * - Supports English, Marathi, Hindi, Hinglish, and Devanagari-to-Latin transliteration.
 * - Requires ALL meaningful query tokens to match the record fields so multi-word queries
 *   like "Classic Music" NEVER falsely match unrelated records like "Classical Percussion".
 */
export function matchesSearchQuery(fields: Array<string | number | undefined | null>, rawQuery: string): boolean {
  const q = rawQuery.trim();
  if (!q) return true;

  const combinedRaw = fields
    .filter((f) => f !== undefined && f !== null && String(f).trim() !== '')
    .map((f) => String(f))
    .join(' ');
  const combinedLower = combinedRaw.toLowerCase();

  // Direct fast substring hit on raw text (covers exact Devanagari, receipt numbers, IDs, etc.)
  const qLower = q.toLowerCase();
  if (combinedLower.includes(qLower)) return true;

  // Transliterate both haystack and query if Devanagari is present
  const hayLatin = /[\u0900-\u097F]/.test(combinedRaw)
    ? `${combinedLower} ${transliterateDevanagariToLatin(combinedRaw).toLowerCase()}`
    : combinedLower;

  const cleaned = cleanSearchQuery(q);
  if (!cleaned) return true;
  if (hayLatin.includes(cleaned)) return true;

  const queryTokens = cleaned.split(/\s+/).filter(Boolean);
  if (queryTokens.length === 0) return true;

  const hayWords = hayLatin
    .split(/[^a-z0-9]+/)
    .map((w) => w.trim())
    .filter(Boolean);
  const hayPhoneticWords = hayWords.map(phoneticNormalizeToken);

  return queryTokens.every((tok) => tokenMatchesHaystack(tok, hayWords, hayPhoneticWords, hayLatin));
}

export function searchDonationsInDb(
  db: MandalDatabase,
  args: Record<string, unknown>,
  options?: { maskPhoneFn?: (p: string) => string },
): {
  label: string;
  matches: Donation[];
  data: Record<string, unknown>;
} {
  const rawQuery = String(args.query || args.donorName || args.title || '').trim();
  const year =
    typeof args.year === 'number' && Number.isFinite(args.year) ? Math.trunc(args.year) : undefined;
  const minAmount = typeof args.minAmount === 'number' ? args.minAmount : undefined;
  const maxAmount = typeof args.maxAmount === 'number' ? args.maxAmount : undefined;
  const methodQ = String(args.paymentMethod || '').trim().toLowerCase();
  const statusQ = String(args.status || '').trim().toLowerCase();
  const receiptQ = String(args.receiptNo || '').trim().toLowerCase();

  const matches = db.donations.filter((d) => {
    if (year && d.festivalYear !== year) return false;
    if (minAmount !== undefined && d.amount < minAmount) return false;
    if (maxAmount !== undefined && d.amount > maxAmount) return false;
    if (methodQ && !d.paymentMethod.toLowerCase().includes(methodQ)) return false;
    if (statusQ && d.status.toLowerCase() !== statusQ) return false;
    if (receiptQ && !d.receiptNo.toLowerCase().includes(receiptQ) && d.id.toLowerCase() !== receiptQ) {
      return false;
    }
    if (rawQuery) {
      const ok = matchesSearchQuery(
        [
          d.id,
          d.donorName,
          d.receiptNo,
          d.purpose,
          d.category,
          d.notes,
          d.donorPhone,
          d.recordedBy,
          d.paymentMethod,
          d.date,
          d.festivalYear,
        ],
        rawQuery,
      );
      if (!ok) return false;
    }
    return true;
  });

  const completed = matches.filter((d) => d.status === 'Completed');
  const totalCompletedINR = completed.reduce((s, d) => s + d.amount, 0);
  const totalAllINR = matches.reduce((s, d) => s + d.amount, 0);

  return {
    label: `Donations ledger${year ? ` (${year})` : ''}`,
    matches,
    data: {
      matchedCount: matches.length,
      completedCount: completed.length,
      verifiedCompletedTotalINR: totalCompletedINR,
      verifiedAllMatchedTotalINR: totalAllINR,
      records: matches.slice(0, 25).map((d) => ({
        id: d.id,
        receiptNo: d.receiptNo,
        festivalYear: d.festivalYear,
        donorName: d.donorName,
        phone: options?.maskPhoneFn ? options.maskPhoneFn(d.donorPhone) : d.donorPhone,
        amount: d.amount,
        date: d.date,
        paymentMethod: d.paymentMethod,
        category: d.category,
        purpose: d.purpose,
        notes: d.notes || '',
        status: d.status,
      })),
    },
  };
}

export function searchExpensesInDb(
  db: MandalDatabase,
  args: Record<string, unknown>,
): {
  label: string;
  matches: Expense[];
  data: Record<string, unknown>;
} {
  const rawQuery = String(args.query || args.title || args.vendorName || '').trim();
  const year =
    typeof args.year === 'number' && Number.isFinite(args.year) ? Math.trunc(args.year) : undefined;
  const statusQ = String(args.status || '').trim().toLowerCase();
  const minAmount = typeof args.minAmount === 'number' ? args.minAmount : undefined;

  const matches = db.expenses.filter((e) => {
    if (year && e.festivalYear !== year) return false;
    if (statusQ && e.status.toLowerCase() !== statusQ) return false;
    if (minAmount !== undefined && e.amount < minAmount) return false;
    if (rawQuery) {
      const ok = matchesSearchQuery(
        [
          e.id,
          e.title,
          e.vendorName,
          e.category,
          e.description,
          e.submittedBy,
          e.billName,
          e.paymentMethod,
          e.date,
          e.festivalYear,
        ],
        rawQuery,
      );
      if (!ok) return false;
    }
    return true;
  });

  const approved = matches.filter((e) => e.status === 'Approved');
  return {
    label: `Expenses ledger${year ? ` (${year})` : ''}`,
    matches,
    data: {
      matchedCount: matches.length,
      approvedCount: approved.length,
      verifiedApprovedTotalINR: approved.reduce((s, e) => s + e.amount, 0),
      verifiedAllMatchedTotalINR: matches.reduce((s, e) => s + e.amount, 0),
      records: matches.slice(0, 25).map((e) => ({
        id: e.id,
        title: e.title,
        festivalYear: e.festivalYear,
        vendorName: e.vendorName,
        category: e.category,
        description: e.description,
        amount: e.amount,
        date: e.date,
        paymentMethod: e.paymentMethod,
        status: e.status,
      })),
    },
  };
}

export function searchEventsTool(
  db: MandalDatabase,
  args: Record<string, unknown>,
): { label: string; data: Record<string, unknown> } {
  const q = String(args.query || '').trim();
  const year = typeof args.year === 'number' ? Math.trunc(args.year) : undefined;
  const statusQ = String(args.status || '').trim().toLowerCase();

  const matches = db.events.filter((ev) => {
    if (year && Number(ev.date.slice(0, 4)) !== year) return false;
    if (statusQ && ev.status.toLowerCase() !== statusQ) return false;
    if (q) {
      if (!matchesSearchQuery([ev.id, ev.name, ev.type, ev.venue, ev.coordinator, ev.description], q)) {
        return false;
      }
    }
    return true;
  });

  return {
    label: `Events schedule${year ? ` (${year})` : ''}`,
    data: {
      totalEventsInDb: db.events.length,
      matchedCount: matches.length,
      events: matches.slice(0, 25).map((ev) => ({
        id: ev.id,
        name: ev.name,
        type: ev.type,
        date: ev.date,
        startTime: ev.startTime,
        endTime: ev.endTime,
        venue: ev.venue,
        budget: ev.budget,
        actualSpend: ev.actualSpend,
        status: ev.status,
        coordinator: ev.coordinator,
      })),
    },
  };
}

export function searchInventoryInDb(
  db: MandalDatabase,
  args: Record<string, unknown>,
): { label: string; data: Record<string, unknown> } {
  const q = String(args.query || '').trim();
  const conditionQ = String(args.condition || '').trim().toLowerCase();
  const ownershipQ = String(args.ownership || '').trim().toLowerCase();
  const matches = db.inventory.filter((it) => {
    if (conditionQ && it.condition.toLowerCase() !== conditionQ) return false;
    if (ownershipQ && it.ownership.toLowerCase() !== ownershipQ) return false;
    if (q) {
      if (!matchesSearchQuery([it.id, it.name, it.category, it.location, it.vendorOrOwner, it.notes], q)) {
        return false;
      }
    }
    return true;
  });
  return {
    label: 'Mandal Inventory & Assets',
    data: {
      totalInventoryInDb: db.inventory.length,
      matchedCount: matches.length,
      lowStockCount: matches.filter((it) => it.quantity <= it.minStock).length,
      items: matches.slice(0, 25).map((it) => ({
        id: it.id,
        name: it.name,
        category: it.category,
        quantity: it.quantity,
        unit: it.unit,
        ownership: it.ownership,
        condition: it.condition,
        location: it.location,
        cost: it.cost,
      })),
    },
  };
}

export function searchTasksInDb(
  db: MandalDatabase,
  args: Record<string, unknown>,
): { label: string; data: Record<string, unknown> } {
  const q = String(args.query || '').trim();
  const statusQ = String(args.status || '').trim().toLowerCase();
  const priorityQ = String(args.priority || '').trim().toLowerCase();
  const matches = db.tasks.filter((t) => {
    if (statusQ && t.status.toLowerCase() !== statusQ) return false;
    if (priorityQ && t.priority.toLowerCase() !== priorityQ) return false;
    if (q) {
      if (!matchesSearchQuery([t.id, t.title, t.description, t.category, t.notes, t.createdBy], q)) {
        return false;
      }
    }
    return true;
  });
  return {
    label: 'Committee Tasks',
    data: {
      totalTasksInDb: db.tasks.length,
      matchedCount: matches.length,
      pendingCount: matches.filter((t) => t.status === 'Pending').length,
      tasks: matches.slice(0, 25).map((t) => ({
        id: t.id,
        title: t.title,
        deadline: t.deadline,
        priority: t.priority,
        status: t.status,
        category: t.category,
        description: t.description,
      })),
    },
  };
}

export function searchVisitorsInDb(
  db: MandalDatabase,
  args: Record<string, unknown>,
): { label: string; data: Record<string, unknown> } {
  const q = String(args.query || '').trim();
  const year = typeof args.year === 'number' ? Math.trunc(args.year) : undefined;
  const matches = db.visitors.filter((v) => {
    if (year && Number(v.date.slice(0, 4)) !== year) return false;
    if (q) {
      if (!matchesSearchQuery([v.id, v.date, v.vipName, v.vipDesignation, v.escortMember, v.notes], q)) {
        return false;
      }
    }
    return true;
  });
  return {
    label: `Visitor & Footfall Logs${year ? ` (${year})` : ''}`,
    data: {
      totalVisitorLogsInDb: db.visitors.length,
      matchedCount: matches.length,
      totalFootfall: matches.reduce((s, v) => s + v.dailyCount, 0),
      totalPrasadDistributed: matches.reduce((s, v) => s + v.prasadDistributed, 0),
      logs: matches.slice(0, 25).map((v) => ({
        id: v.id,
        date: v.date,
        dailyCount: v.dailyCount,
        vipName: v.vipName,
        vipDesignation: v.vipDesignation,
        prasadDistributed: v.prasadDistributed,
        notes: v.notes,
      })),
    },
  };
}

export function searchVolunteersInDb(
  db: MandalDatabase,
  args: Record<string, unknown>,
  options?: { maskPhoneFn?: (p: string) => string },
): { label: string; data: Record<string, unknown> } {
  const q = String(args.query || '').trim();
  const statusQ = String(args.status || '').trim().toLowerCase();
  const matches = db.volunteers.filter((vol) => {
    if (statusQ && vol.status.toLowerCase() !== statusQ) return false;
    if (q) {
      if (!matchesSearchQuery([vol.id, vol.name, vol.skills, vol.assignedDuty, vol.availability, vol.ageGroup], q)) {
        return false;
      }
    }
    return true;
  });
  return {
    label: 'Volunteers Roster',
    data: {
      totalVolunteersInDb: db.volunteers.length,
      matchedCount: matches.length,
      volunteers: matches.slice(0, 25).map((vol) => ({
        id: vol.id,
        name: vol.name,
        phone: options?.maskPhoneFn ? options.maskPhoneFn(vol.phone) : vol.phone,
        skills: vol.skills,
        availability: vol.availability,
        assignedDuty: vol.assignedDuty,
        status: vol.status,
      })),
    },
  };
}

export function searchPendingApprovalsInDb(db: MandalDatabase): {
  label: string;
  data: Record<string, unknown>;
} {
  const pendingExpenses = db.expenses.filter((e) => e.status === 'Pending');
  const pendingDonations = db.donations.filter((d) => d.status === 'Pending');
  const pendingTasks = db.tasks.filter((t) => t.status === 'Pending');
  return {
    label: 'Pending Approvals',
    data: {
      totalPendingCount: pendingExpenses.length + pendingDonations.length,
      pendingExpensesCount: pendingExpenses.length,
      pendingExpensesTotalINR: pendingExpenses.reduce((s, e) => s + e.amount, 0),
      pendingExpenses: pendingExpenses.slice(0, 20).map((e) => ({
        id: e.id,
        title: e.title,
        amount: e.amount,
        date: e.date,
        vendorName: e.vendorName,
        festivalYear: e.festivalYear,
      })),
      pendingDonationsCount: pendingDonations.length,
      pendingDonationsTotalINR: pendingDonations.reduce((s, d) => s + d.amount, 0),
      pendingDonations: pendingDonations.slice(0, 20).map((d) => ({
        id: d.id,
        donorName: d.donorName,
        amount: d.amount,
        date: d.date,
        receiptNo: d.receiptNo,
        festivalYear: d.festivalYear,
      })),
      pendingTasksCount: pendingTasks.length,
    },
  };
}

function buildSignInRequiredResult(operationLabel: string): {
  label: string;
  data: Record<string, unknown>;
} {
  return {
    label: 'Sign-In Required',
    data: {
      prepared: false,
      requiresSignIn: true,
      operation: operationLabel,
      instructions:
        'The user is NOT signed in yet. Do NOT prepare or execute any add/update/delete action. Politely tell them in their language that they need to sign in first before adding, updating, or deleting Mandal records, and give clear step-by-step Sign In instructions: (1) Click the "Sign In Now" button right below this message (or click "Sign In" in the top-right header), (2) Enter their committee email and password (or create the Super Admin account if setting up for the first time), and (3) Once signed in, send the request again.',
    },
  };
}

export function prepareCreateActionPlan(
  db: MandalDatabase,
  perms: RolePermissions,
  isAuthenticated: boolean,
  args: Record<string, unknown>,
  todayYmd: string,
): {
  label: string;
  plan?: AiActionPlan;
  data: Record<string, unknown>;
} {
  if (!isAuthenticated) {
    return buildSignInRequiredResult('add/create');
  }

  const mod: AiRecordModule = VALID_MODULES.includes(args.module as AiRecordModule)
    ? (args.module as AiRecordModule)
    : 'donation';
  const currentYear = Number(todayYmd.slice(0, 4)) || new Date().getFullYear();

  const rawDate = typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date.trim())
    ? args.date.trim()
    : '';
  const dateStr = rawDate || todayYmd;
  const year =
    typeof args.festivalYear === 'number' && args.festivalYear >= 1980 && args.festivalYear <= 2100
      ? Math.trunc(args.festivalYear)
      : Number(dateStr.slice(0, 4)) || currentYear;
  const method: PaymentMethod = normalizePaymentMethod(args.paymentMethod) || 'Cash';
  const rawAmt = typeof args.amount === 'number' ? args.amount : Number(args.amount);
  const amount = Number.isFinite(rawAmt) && rawAmt > 0 ? Math.round(rawAmt * 100) / 100 : 0;
  const rawQty = typeof args.quantity === 'number' ? args.quantity : Number(args.quantity);
  const quantity = Number.isFinite(rawQty) && rawQty > 0 ? Math.round(rawQty) : 0;
  const rawDaily = typeof args.dailyCount === 'number' ? args.dailyCount : Number(args.dailyCount);
  const dailyCount = Number.isFinite(rawDaily) && rawDaily >= 0 ? Math.round(rawDaily) : -1;
  const rawPrasad = typeof args.prasadDistributed === 'number' ? args.prasadDistributed : Number(args.prasadDistributed);
  const prasadDistributed = Number.isFinite(rawPrasad) && rawPrasad >= 0 ? Math.round(rawPrasad) : 0;
  const personOrVendor = String(args.personOrVendor || '').trim();
  const rawTitle = String(args.title || '').trim();
  const rawUrl = String(args.url || '').trim();
  const rawPhone = sanitizePhone(String(args.phone || ''));
  const title = rawTitle || personOrVendor;

  const missingFields: string[] = [];
  if (mod === 'donation') {
    if (!personOrVendor) missingFields.push('donorName');
    if (amount <= 0) missingFields.push('amount');
  } else if (mod === 'expense') {
    if (!rawTitle && !personOrVendor) missingFields.push('expenseTitle');
    if (amount <= 0) missingFields.push('amount');
  } else if (mod === 'member') {
    if (!personOrVendor && !rawTitle) missingFields.push('memberName');
  } else if (mod === 'event') {
    if (!rawTitle) missingFields.push('eventName');
    if (!rawDate) missingFields.push('date (YYYY-MM-DD)');
  } else if (mod === 'gallery') {
    if (!rawTitle) missingFields.push('title');
    if (!isSafeMediaUrl(rawUrl)) missingFields.push('valid http(s) media URL');
  } else if (mod === 'document') {
    if (!rawTitle) missingFields.push('documentTitle');
  } else if (mod === 'inventory') {
    if (!rawTitle) missingFields.push('itemName');
    if (quantity <= 0) missingFields.push('quantity');
  } else if (mod === 'task') {
    if (!rawTitle) missingFields.push('taskTitle');
    if (!rawDate && typeof args.deadline !== 'string') missingFields.push('deadline (YYYY-MM-DD)');
  } else if (mod === 'visitor') {
    if (!rawDate) missingFields.push('date (YYYY-MM-DD)');
    if (dailyCount <= 0 && !personOrVendor) missingFields.push('dailyCount or vipName');
  } else if (mod === 'volunteer') {
    if (!personOrVendor && !rawTitle) missingFields.push('volunteerName');
    if (!rawPhone) missingFields.push('phone');
  }

  if (missingFields.length > 0) {
    return {
      label: `More details needed for ${mod}`,
      data: {
        prepared: false,
        needsFollowUp: true,
        module: mod,
        missingFields,
        instruction:
          'Required details are missing. Ask ONE short, friendly question in the user language to collect ONLY the missing field(s). Do NOT guess or fabricate missing values, and do NOT save anything yet.',
      },
    };
  }

  const resolvedDeadline =
    typeof args.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.deadline.trim())
      ? args.deadline.trim()
      : dateStr;
  const mediaType: MediaType = args.mediaType === 'video' ? 'video' : 'photo';
  const taskPriority: TaskPriority = VALID_TASK_PRIORITIES.includes(args.priority as TaskPriority)
    ? (args.priority as TaskPriority)
    : 'Medium';

  const dup = checkRecordDuplicate(db, {
    module: mod,
    festivalYear: year,
    title: title || 'New Record',
    personOrVendor: personOrVendor || title,
    amount,
    date: mod === 'task' ? resolvedDeadline : dateStr,
    referenceNo: String(args.referenceNo || '').trim(),
  });

  const item: AiExtractedRecordItem = {
    id: nextId('actrec'),
    module: mod,
    festivalYear: year,
    title: title || 'New Record',
    personOrVendor: personOrVendor || title,
    phone: rawPhone,
    amount,
    date: mod === 'task' ? resolvedDeadline : dateStr,
    paymentMethod: method,
    category: String(args.category || (mod === 'donation' ? 'Vargani' : mod === 'event' ? 'Cultural' : 'General')).trim(),
    purposeOrDescription: String(args.purposeOrDescription || 'Ganeshotsav Seva').trim(),
    referenceNo: String(args.referenceNo || '').trim(),
    roleOrDesignation: args.roleOrDesignation ? String(args.roleOrDesignation).trim() : undefined,
    venue: args.venue ? String(args.venue).trim() : undefined,
    startTime: typeof args.startTime === 'string' ? args.startTime : undefined,
    endTime: typeof args.endTime === 'string' ? args.endTime : undefined,
    quantity: quantity > 0 ? quantity : undefined,
    unit: args.unit ? String(args.unit).trim() : undefined,
    location: args.location ? String(args.location).trim() : undefined,
    url: rawUrl || undefined,
    mediaType,
    dailyCount: dailyCount >= 0 ? dailyCount : undefined,
    prasadDistributed: prasadDistributed >= 0 ? prasadDistributed : undefined,
    priority: taskPriority,
    skills: args.skills ? String(args.skills).trim() : undefined,
    availability: args.availability ? String(args.availability).trim() : undefined,
    isDuplicate: dup.isDuplicate,
    duplicateReason: dup.duplicateReason,
    uncertainFields: [],
    missingFields: [],
    approved: true,
    intendedOperation: 'add',
  };

  const permKey = requiredPermissionFor(mod, 'create');
  const hasPermission = isAuthenticated && canExecuteForModule(perms, mod, 'create');

  const proposedValues: Record<string, string | number> =
    mod === 'donation'
      ? {
          Donor: item.personOrVendor,
          Amount: formatINRSimple(item.amount),
          Payment: item.paymentMethod,
          Year: item.festivalYear,
          Date: item.date,
        }
      : mod === 'expense'
        ? {
            Expense: item.title,
            Amount: formatINRSimple(item.amount),
            Payment: item.paymentMethod,
            Year: item.festivalYear,
            Date: item.date,
            ...(item.personOrVendor && item.personOrVendor !== item.title
              ? { 'Paid To': item.personOrVendor }
              : {}),
          }
        : mod === 'member'
          ? {
              Member: item.personOrVendor,
              Role: item.roleOrDesignation || 'Committee Member',
              ...(item.phone ? { Mobile: item.phone } : {}),
            }
          : mod === 'event'
            ? {
                Event: item.title,
                Date: item.date,
                Type: item.category,
                Venue: item.venue || db.settings.address || 'Main Mandap',
                ...(item.amount > 0 ? { Budget: formatINRSimple(item.amount) } : {}),
              }
            : mod === 'gallery'
              ? {
                  Title: item.title,
                  Type: item.mediaType || 'photo',
                  Year: item.festivalYear,
                  URL: item.url || '',
                }
              : mod === 'inventory'
                ? {
                    Item: item.title,
                    Quantity: `${item.quantity} ${item.unit || 'pcs'}`,
                    Category: item.category,
                    Location: item.location || 'Main Storage',
                  }
                : mod === 'task'
                  ? {
                      Task: item.title,
                      Deadline: item.date,
                      Priority: item.priority || 'Medium',
                      Status: 'Pending',
                    }
                  : mod === 'visitor'
                    ? {
                        Date: item.date,
                        'Daily Footfall': item.dailyCount || 0,
                        ...(personOrVendor ? { VIP: personOrVendor } : {}),
                        ...(item.prasadDistributed ? { Prasad: item.prasadDistributed } : {}),
                      }
                    : mod === 'volunteer'
                      ? {
                          Volunteer: item.personOrVendor,
                          Phone: item.phone,
                          Skills: item.skills || 'General Seva',
                          Duty: item.roleOrDesignation || 'To Be Assigned',
                        }
                      : {
                          Document: item.title,
                          Year: item.festivalYear,
                          Date: item.date,
                        };

  const label =
    mod === 'donation'
      ? `${item.personOrVendor} · ${formatINRSimple(item.amount)}`
      : mod === 'expense'
        ? `${item.title} · ${formatINRSimple(item.amount)}`
        : mod === 'inventory'
          ? `${item.title} (${item.quantity} ${item.unit || 'pcs'})`
          : mod === 'visitor'
            ? `${item.date} · ${item.dailyCount || 0} visitors`
            : mod === 'volunteer'
              ? `${item.personOrVendor} · ${item.phone}`
              : item.title;

  const plan: AiActionPlan = {
    id: nextId('plan'),
    operation: 'create',
    module: mod,
    isDestructive: false,
    isBulk: false,
    title: `Add ${mod.charAt(0).toUpperCase() + mod.slice(1)}`,
    warningMessage: dup.isDuplicate
      ? `A similar ${mod} record already exists (${dup.duplicateReason}). Please review before confirming.`
      : `Ready to save this new ${mod} entry to the Mandal database.`,
    criteriaSummary: `${moduleDisplayName(mod)} · Year ${year}`,
    affectedCount: 1,
    targets: [
      {
        module: mod,
        label,
        sublabel: `${item.date} · ${item.paymentMethod}`,
        festivalYear: year,
        amount: item.amount,
        proposedValues,
        conflictNote: dup.isDuplicate ? dup.duplicateReason : undefined,
      },
    ],
    targetIds: [],
    createPayload: [item],
    permissionRequired: permKey,
    hasPermission,
    permissionReason: !isAuthenticated
      ? 'Sign in with your committee account to confirm and save.'
      : !hasPermission
        ? `Your role does not have permission to add ${moduleDisplayName(mod)}.`
        : undefined,
    status: 'pending',
  };

  return {
    label: `Prepared ${mod} creation for confirmation`,
    plan,
    data: {
      prepared: true,
      actionPlanId: plan.id,
      awaitingUserConfirmation: true,
      isDuplicate: dup.isDuplicate,
      duplicateReason: dup.duplicateReason,
      hasPermission,
      recordPreview: proposedValues,
    },
  };
}

export function prepareUpdateActionPlan(
  db: MandalDatabase,
  perms: RolePermissions,
  isAuthenticated: boolean,
  args: Record<string, unknown>,
  todayYmd: string,
): {
  label: string;
  plan?: AiActionPlan;
  selectionPrompt?: AiDisambiguationPrompt;
  data: Record<string, unknown>;
} {
  if (!isAuthenticated) {
    return buildSignInRequiredResult('update/edit');
  }

  const mod: AiRecordModule = VALID_MODULES.includes(args.module as AiRecordModule)
    ? (args.module as AiRecordModule)
    : 'donation';
  const currentYear = Number(todayYmd.slice(0, 4)) || new Date().getFullYear();

  const recordIds = Array.isArray(args.recordIds)
    ? args.recordIds.map((x) => String(x).trim()).filter(Boolean)
    : [];
  const rawQueryInput = String(args.query || args.donorName || args.title || '').trim();
  const cleanedRawQuery = cleanSearchQuery(rawQueryInput);
  const rawQuery = cleanedRawQuery ? rawQueryInput : '';
  const query = rawQuery.toLowerCase();
  const receiptNo = String(args.receiptNo || '').trim().toLowerCase();
  const year = typeof args.year === 'number' && Number.isFinite(args.year) ? Math.trunc(args.year) : undefined;
  const onlyPastYears = Boolean(args.onlyPastYears);
  const allRecords = Boolean(args.allRecords);
  const statusFilter = String(args.statusFilter || '').trim().toLowerCase();
  const paymentFilter = normalizePaymentMethod(args.paymentFilter);

  // Guard: If the user gave an incomplete update command with no target at all (e.g., "Update expense")
  if (
    recordIds.length === 0 &&
    !rawQuery &&
    !receiptNo &&
    !year &&
    !onlyPastYears &&
    !allRecords &&
    !statusFilter &&
    !paymentFilter
  ) {
    return {
      label: `Clarify which ${mod} to update`,
      data: {
        prepared: false,
        needsFollowUp: true,
        reason: 'missing_target',
        module: mod,
        instruction: `The user did not specify which ${mod} record to update. Ask ONE short, friendly question: "Which ${mod} would you like to update? Please provide its name${mod === 'donation' ? ' or receipt number' : ''}." Do NOT modify or list all records blindly.`,
      },
    };
  }

  // Extract requested patch fields
  const rawUpdates = (args.updates && typeof args.updates === 'object'
    ? (args.updates as Record<string, unknown>)
    : args) as Record<string, unknown>;

  const patch: Record<string, string | number> = {};
  if (rawUpdates.newAmount !== undefined || rawUpdates.amount !== undefined) {
    const val = Number(rawUpdates.newAmount ?? rawUpdates.amount);
    if (Number.isFinite(val) && val > 0) patch.amount = Math.round(val * 100) / 100;
  }
  const newPayment = normalizePaymentMethod(rawUpdates.newPaymentMethod ?? rawUpdates.paymentMethod);
  if (newPayment) patch.paymentMethod = newPayment;
  if (typeof (rawUpdates.newStatus ?? rawUpdates.status) === 'string') {
    const s = String(rawUpdates.newStatus ?? rawUpdates.status).trim();
    if (s) patch.status = s;
  }
  if (typeof (rawUpdates.newDate ?? rawUpdates.date) === 'string') {
    const d = String(rawUpdates.newDate ?? rawUpdates.date).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) patch.date = d;
  }
  if (typeof rawUpdates.newDeadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawUpdates.newDeadline.trim())) {
    patch.deadline = rawUpdates.newDeadline.trim();
  }
  if (rawUpdates.newFestivalYear !== undefined || rawUpdates.festivalYear !== undefined) {
    const y = Number(rawUpdates.newFestivalYear ?? rawUpdates.festivalYear);
    if (Number.isInteger(y) && y >= 1980 && y <= 2100) patch.festivalYear = y;
  }
  if (typeof rawUpdates.newName === 'string' && rawUpdates.newName.trim()) {
    patch.name = rawUpdates.newName.trim();
  }
  if (typeof rawUpdates.newTitle === 'string' && rawUpdates.newTitle.trim()) {
    patch.title = rawUpdates.newTitle.trim();
  }
  if (typeof rawUpdates.newPhone === 'string' && rawUpdates.newPhone.trim()) {
    patch.phone = sanitizePhone(rawUpdates.newPhone);
  }
  if (typeof rawUpdates.newVendor === 'string' && rawUpdates.newVendor.trim()) {
    patch.vendorName = rawUpdates.newVendor.trim();
  }
  if (typeof rawUpdates.newRole === 'string' && rawUpdates.newRole.trim()) {
    patch.role = rawUpdates.newRole.trim();
  }
  if (typeof rawUpdates.newDesignation === 'string' && rawUpdates.newDesignation.trim()) {
    patch.designation = rawUpdates.newDesignation.trim();
  }
  if (typeof rawUpdates.newNotes === 'string' && rawUpdates.newNotes.trim()) {
    patch.notes = rawUpdates.newNotes.trim();
  }
  if (rawUpdates.newQuantity !== undefined) {
    const qVal = Number(rawUpdates.newQuantity);
    if (Number.isFinite(qVal) && qVal >= 0) patch.quantity = Math.round(qVal);
  }
  if (typeof rawUpdates.newLocation === 'string' && rawUpdates.newLocation.trim()) {
    patch.location = rawUpdates.newLocation.trim();
  }
  if (typeof rawUpdates.newPriority === 'string' && VALID_TASK_PRIORITIES.includes(rawUpdates.newPriority as TaskPriority)) {
    patch.priority = rawUpdates.newPriority;
  }
  if (rawUpdates.newDailyCount !== undefined) {
    const dc = Number(rawUpdates.newDailyCount);
    if (Number.isFinite(dc) && dc >= 0) patch.dailyCount = Math.round(dc);
  }
  if (rawUpdates.newPrasadDistributed !== undefined) {
    const pr = Number(rawUpdates.newPrasadDistributed);
    if (Number.isFinite(pr) && pr >= 0) patch.prasadDistributed = Math.round(pr);
  }
  if (typeof rawUpdates.newAssignedDuty === 'string' && rawUpdates.newAssignedDuty.trim()) {
    patch.assignedDuty = rawUpdates.newAssignedDuty.trim();
  }
  if (typeof rawUpdates.newVenue === 'string' && rawUpdates.newVenue.trim()) {
    patch.venue = rawUpdates.newVenue.trim();
  }
  if (typeof rawUpdates.newEventType === 'string' && VALID_EVENT_TYPES.includes(rawUpdates.newEventType as EventType)) {
    patch.eventType = rawUpdates.newEventType;
  }
  if (typeof rawUpdates.newUrl === 'string' && isSafeMediaUrl(rawUpdates.newUrl)) {
    patch.url = rawUpdates.newUrl.trim();
  }

  const targets: AiActionTargetPreview[] = [];
  const targetIds: string[] = [];

  if (mod === 'donation') {
    const matched = db.donations.filter((d) => {
      if (recordIds.length > 0 && !recordIds.includes(d.id)) return false;
      if (year && d.festivalYear !== year) return false;
      if (onlyPastYears && d.festivalYear >= currentYear) return false;
      if (statusFilter && d.status.toLowerCase() !== statusFilter) return false;
      if (paymentFilter && d.paymentMethod !== paymentFilter) return false;
      if (receiptNo && !d.receiptNo.toLowerCase().includes(receiptNo)) return false;
      if (rawQuery) {
        if (
          !matchesSearchQuery(
            [
              d.id,
              d.donorName,
              d.receiptNo,
              d.donorPhone,
              d.purpose,
              d.category,
              d.notes,
              d.recordedBy,
              d.paymentMethod,
            ],
            rawQuery,
          )
        ) {
          return false;
        }
      }
      return true;
    });

    for (const d of matched) {
      targetIds.push(d.id);
      if (targets.length < 30) {
        const currentValues: Record<string, string | number> = {};
        const proposedValues: Record<string, string | number> = {};
        if (patch.amount !== undefined) {
          currentValues.Amount = formatINRSimple(d.amount);
          proposedValues.Amount = formatINRSimple(Number(patch.amount));
        }
        if (patch.paymentMethod) {
          currentValues.Payment = d.paymentMethod;
          proposedValues.Payment = String(patch.paymentMethod);
        }
        if (patch.status) {
          currentValues.Status = d.status;
          proposedValues.Status = String(patch.status);
        }
        if (patch.festivalYear) {
          currentValues.Year = d.festivalYear;
          proposedValues.Year = Number(patch.festivalYear);
        }
        if (patch.date) {
          currentValues.Date = d.date;
          proposedValues.Date = String(patch.date);
        }
        if (patch.name) {
          currentValues.Donor = d.donorName;
          proposedValues.Donor = String(patch.name);
        }
        if (patch.phone) {
          currentValues.Mobile = d.donorPhone || '—';
          proposedValues.Mobile = String(patch.phone);
        }
        targets.push({
          id: d.id,
          module: 'donation',
          label: `${d.donorName} · ${formatINRSimple(d.amount)}`,
          sublabel: `Receipt ${d.receiptNo} · ${d.date} · ${d.paymentMethod} · ${d.festivalYear}`,
          festivalYear: d.festivalYear,
          amount: d.amount,
          currentValues,
          proposedValues,
        });
      }
    }
  } else if (mod === 'expense') {
    const matched = db.expenses.filter((e) => {
      if (recordIds.length > 0 && !recordIds.includes(e.id)) return false;
      if (year && e.festivalYear !== year) return false;
      if (onlyPastYears && e.festivalYear >= currentYear) return false;
      if (statusFilter && e.status.toLowerCase() !== statusFilter) return false;
      if (paymentFilter && e.paymentMethod !== paymentFilter) return false;
      if (rawQuery) {
        if (
          !matchesSearchQuery(
            [e.id, e.title, e.vendorName, e.category, e.description, e.submittedBy, e.billName],
            rawQuery,
          )
        ) {
          return false;
        }
      }
      return true;
    });

    for (const e of matched) {
      targetIds.push(e.id);
      if (targets.length < 30) {
        const currentValues: Record<string, string | number> = {};
        const proposedValues: Record<string, string | number> = {};
        if (patch.amount !== undefined) {
          currentValues.Amount = formatINRSimple(e.amount);
          proposedValues.Amount = formatINRSimple(Number(patch.amount));
        }
        if (patch.paymentMethod) {
          currentValues.Payment = e.paymentMethod;
          proposedValues.Payment = String(patch.paymentMethod);
        }
        if (patch.status) {
          currentValues.Status = e.status;
          proposedValues.Status = String(patch.status);
        }
        if (patch.festivalYear) {
          currentValues.Year = e.festivalYear;
          proposedValues.Year = Number(patch.festivalYear);
        }
        if (patch.date) {
          currentValues.Date = e.date;
          proposedValues.Date = String(patch.date);
        }
        if (patch.title) {
          currentValues.Title = e.title;
          proposedValues.Title = String(patch.title);
        }
        if (patch.vendorName) {
          currentValues['Paid To'] = e.vendorName || '—';
          proposedValues['Paid To'] = String(patch.vendorName);
        }
        targets.push({
          id: e.id,
          module: 'expense',
          label: `${e.title} · ${formatINRSimple(e.amount)}`,
          sublabel: `${e.date} · ${e.paymentMethod} · ${e.status} · ${e.festivalYear}`,
          festivalYear: e.festivalYear,
          amount: e.amount,
          currentValues,
          proposedValues,
        });
      }
    }
  } else if (mod === 'member') {
    const matched = db.members.filter((m) => {
      if (recordIds.length > 0 && !recordIds.includes(m.id)) return false;
      if (statusFilter && m.status.toLowerCase() !== statusFilter) return false;
      if (query) {
        const hay = `${m.name} ${m.memberCode} ${m.role} ${m.designation} ${m.phone}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
    for (const m of matched) {
      targetIds.push(m.id);
      if (targets.length < 30) {
        const currentValues: Record<string, string | number> = {};
        const proposedValues: Record<string, string | number> = {};
        if (patch.name) {
          currentValues.Name = m.name;
          proposedValues.Name = String(patch.name);
        }
        if (patch.phone) {
          currentValues.Mobile = m.phone || '—';
          proposedValues.Mobile = String(patch.phone);
        }
        if (patch.role) {
          currentValues.Role = m.role;
          proposedValues.Role = String(patch.role);
        }
        if (patch.designation) {
          currentValues.Responsibility = m.designation;
          proposedValues.Responsibility = String(patch.designation);
        }
        if (patch.status) {
          currentValues.Status = m.status;
          proposedValues.Status = String(patch.status);
        }
        targets.push({
          id: m.id,
          module: 'member',
          label: `${m.name} (${m.memberCode})`,
          sublabel: `${m.role} · ${m.status}`,
          currentValues,
          proposedValues,
        });
      }
    }
  } else if (mod === 'event') {
    const matched = db.events.filter((ev) => {
      if (recordIds.length > 0 && !recordIds.includes(ev.id)) return false;
      if (year && Number(ev.date.slice(0, 4)) !== year) return false;
      if (statusFilter && ev.status.toLowerCase() !== statusFilter) return false;
      if (query) {
        const hay = `${ev.name} ${ev.venue} ${ev.type}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
    for (const ev of matched) {
      targetIds.push(ev.id);
      if (targets.length < 30) {
        const currentValues: Record<string, string | number> = {};
        const proposedValues: Record<string, string | number> = {};
        if (patch.title) {
          currentValues.Name = ev.name;
          proposedValues.Name = String(patch.title);
        }
        if (patch.date) {
          currentValues.Date = ev.date;
          proposedValues.Date = String(patch.date);
        }
        if (patch.amount !== undefined) {
          currentValues.Budget = formatINRSimple(ev.budget);
          proposedValues.Budget = formatINRSimple(Number(patch.amount));
        }
        if (patch.status) {
          currentValues.Status = ev.status;
          proposedValues.Status = String(patch.status);
        }
        targets.push({
          id: ev.id,
          module: 'event',
          label: ev.name,
          sublabel: `${ev.date} · ${ev.venue} · ${ev.status}`,
          currentValues,
          proposedValues,
        });
      }
    }
  } else if (mod === 'gallery') {
    const matched = db.gallery.filter((g) => {
      if (recordIds.length > 0 && !recordIds.includes(g.id)) return false;
      if (year && g.year !== year) return false;
      if (onlyPastYears && g.year >= currentYear) return false;
      if (rawQuery && !matchesSearchQuery([g.id, g.title, g.eventName, g.description], rawQuery)) return false;
      return true;
    });
    for (const g of matched) {
      targetIds.push(g.id);
      if (targets.length < 30) {
        const currentValues: Record<string, string | number> = {};
        const proposedValues: Record<string, string | number> = {};
        if (patch.title) { currentValues.Title = g.title; proposedValues.Title = String(patch.title); }
        if (patch.festivalYear) { currentValues.Year = g.year; proposedValues.Year = Number(patch.festivalYear); }
        if (patch.url) { currentValues.URL = g.url; proposedValues.URL = String(patch.url); }
        if (patch.notes) { currentValues.Description = g.description; proposedValues.Description = String(patch.notes); }
        targets.push({ id: g.id, module: 'gallery', label: g.title, sublabel: `${g.mediaType} · ${g.year}`, festivalYear: g.year, currentValues, proposedValues });
      }
    }
  } else if (mod === 'inventory') {
    const matched = db.inventory.filter((it) => {
      if (recordIds.length > 0 && !recordIds.includes(it.id)) return false;
      if (statusFilter && it.condition.toLowerCase() !== statusFilter) return false;
      if (rawQuery && !matchesSearchQuery([it.id, it.name, it.category, it.location, it.vendorOrOwner], rawQuery)) return false;
      return true;
    });
    for (const it of matched) {
      targetIds.push(it.id);
      if (targets.length < 30) {
        const currentValues: Record<string, string | number> = {};
        const proposedValues: Record<string, string | number> = {};
        if (patch.title || patch.name) { currentValues.Item = it.name; proposedValues.Item = String(patch.title || patch.name); }
        if (patch.quantity !== undefined) { currentValues.Quantity = it.quantity; proposedValues.Quantity = Number(patch.quantity); }
        if (patch.location) { currentValues.Location = it.location; proposedValues.Location = String(patch.location); }
        if (patch.amount !== undefined) { currentValues.Cost = formatINRSimple(it.cost); proposedValues.Cost = formatINRSimple(Number(patch.amount)); }
        if (patch.status) { currentValues.Condition = it.condition; proposedValues.Condition = String(patch.status); }
        targets.push({ id: it.id, module: 'inventory', label: `${it.name} (${it.quantity} ${it.unit})`, sublabel: `${it.category} · ${it.location}`, currentValues, proposedValues });
      }
    }
  } else if (mod === 'task') {
    const matched = db.tasks.filter((t) => {
      if (recordIds.length > 0 && !recordIds.includes(t.id)) return false;
      if (statusFilter && t.status.toLowerCase() !== statusFilter) return false;
      if (rawQuery && !matchesSearchQuery([t.id, t.title, t.category, t.description], rawQuery)) return false;
      return true;
    });
    for (const t of matched) {
      targetIds.push(t.id);
      if (targets.length < 30) {
        const currentValues: Record<string, string | number> = {};
        const proposedValues: Record<string, string | number> = {};
        if (patch.title) { currentValues.Title = t.title; proposedValues.Title = String(patch.title); }
        if (patch.status) { currentValues.Status = t.status; proposedValues.Status = String(patch.status); }
        if (patch.priority) { currentValues.Priority = t.priority; proposedValues.Priority = String(patch.priority); }
        if (patch.deadline || patch.date) { currentValues.Deadline = t.deadline; proposedValues.Deadline = String(patch.deadline || patch.date); }
        targets.push({ id: t.id, module: 'task', label: t.title, sublabel: `${t.priority} · ${t.status} · Due ${t.deadline}`, currentValues, proposedValues });
      }
    }
  } else if (mod === 'visitor') {
    const matched = db.visitors.filter((v) => {
      if (recordIds.length > 0 && !recordIds.includes(v.id)) return false;
      if (year && Number(v.date.slice(0, 4)) !== year) return false;
      if (rawQuery && !matchesSearchQuery([v.id, v.date, v.vipName, v.vipDesignation, v.notes], rawQuery)) return false;
      return true;
    });
    for (const v of matched) {
      targetIds.push(v.id);
      if (targets.length < 30) {
        const currentValues: Record<string, string | number> = {};
        const proposedValues: Record<string, string | number> = {};
        if (patch.dailyCount !== undefined) { currentValues['Daily Count'] = v.dailyCount; proposedValues['Daily Count'] = Number(patch.dailyCount); }
        if (patch.prasadDistributed !== undefined) { currentValues.Prasad = v.prasadDistributed; proposedValues.Prasad = Number(patch.prasadDistributed); }
        if (patch.notes) { currentValues.Notes = v.notes || '—'; proposedValues.Notes = String(patch.notes); }
        targets.push({ id: v.id, module: 'visitor', label: `${v.date} · ${v.dailyCount} visitors`, sublabel: v.vipName || 'Regular Darshan', currentValues, proposedValues });
      }
    }
  } else if (mod === 'volunteer') {
    const matched = db.volunteers.filter((vol) => {
      if (recordIds.length > 0 && !recordIds.includes(vol.id)) return false;
      if (statusFilter && vol.status.toLowerCase() !== statusFilter) return false;
      if (rawQuery && !matchesSearchQuery([vol.id, vol.name, vol.skills, vol.assignedDuty, vol.phone], rawQuery)) return false;
      return true;
    });
    for (const vol of matched) {
      targetIds.push(vol.id);
      if (targets.length < 30) {
        const currentValues: Record<string, string | number> = {};
        const proposedValues: Record<string, string | number> = {};
        if (patch.name) { currentValues.Name = vol.name; proposedValues.Name = String(patch.name); }
        if (patch.phone) { currentValues.Phone = vol.phone; proposedValues.Phone = String(patch.phone); }
        if (patch.assignedDuty || patch.designation) { currentValues.Duty = vol.assignedDuty; proposedValues.Duty = String(patch.assignedDuty || patch.designation); }
        if (patch.status) { currentValues.Status = vol.status; proposedValues.Status = String(patch.status); }
        targets.push({ id: vol.id, module: 'volunteer', label: vol.name, sublabel: `${vol.assignedDuty} · ${vol.status}`, currentValues, proposedValues });
      }
    }
  } else if (mod === 'document') {
    const matched = db.documents.filter((doc) => {
      if (recordIds.length > 0 && !recordIds.includes(doc.id)) return false;
      if (year && doc.year !== year) return false;
      if (onlyPastYears && doc.year >= currentYear) return false;
      if (query) {
        const hay = `${doc.title} ${doc.documentNo} ${doc.issuedBy}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
    for (const doc of matched) {
      targetIds.push(doc.id);
      if (targets.length < 30) {
        const currentValues: Record<string, string | number> = {};
        const proposedValues: Record<string, string | number> = {};
        if (patch.title) {
          currentValues.Title = doc.title;
          proposedValues.Title = String(patch.title);
        }
        if (patch.festivalYear) {
          currentValues.Year = doc.year;
          proposedValues.Year = Number(patch.festivalYear);
        }
        targets.push({
          id: doc.id,
          module: 'document',
          label: doc.title,
          sublabel: `${doc.documentNo} · ${doc.year}`,
          festivalYear: doc.year,
          currentValues,
          proposedValues,
        });
      }
    }
  }

  if (targetIds.length === 0) {
    return {
      label: `No matching ${mod} records found to update`,
      data: {
        prepared: false,
        matchedCount: 0,
        message: `No matching ${mod} records were found in the database for the given criteria.`,
      },
    };
  }

  // If the user didn't specify WHAT to update (e.g. "सभी पुराने खर्च अपडेट करो")
  if (Object.keys(patch).length === 0) {
    return {
      label: `Clarification needed for ${targetIds.length} ${mod} record(s)`,
      data: {
        prepared: false,
        needsFollowUp: true,
        reason: 'missing_update_fields',
        matchedCount: targetIds.length,
        sampleRecords: targets.slice(0, 8).map((t) => ({ id: t.id, label: t.label, sublabel: t.sublabel })),
        instruction:
          'We found matching records, but the user has not specified WHICH field to update (e.g., new amount, payment method, status like Approved/Completed, or year). Tell the user the exact matched count and ask one short clarifying question.',
      },
    };
  }

  const isExplicitBulk = allRecords || onlyPastYears || Boolean(year && !query && !receiptNo) || recordIds.length > 1;
  if (targetIds.length > 1 && !isExplicitBulk) {
    const selectionPrompt: AiDisambiguationPrompt = {
      operation: 'update',
      module: mod,
      query: rawQuery || receiptNo || mod,
      totalMatched: targetIds.length,
      options: targets.slice(0, 10).map((t) => ({
        id: t.id || '',
        module: mod,
        label: t.label,
        sublabel: t.sublabel || '',
        amount: t.amount,
        festivalYear: t.festivalYear,
        selectPrompt: `Update ${mod} record ${t.id} (${t.label})`,
      })),
    };
    return {
      label: `Multiple matching ${mod} records found`,
      selectionPrompt,
      data: {
        prepared: false,
        ambiguous: true,
        matchedCount: targetIds.length,
        candidates: targets.slice(0, 10).map((t) => ({ id: t.id, label: t.label, sublabel: t.sublabel })),
        instruction:
          'Multiple records matched this query. List the matching records concisely (with dates/amounts/receipts) and ask the user which specific one to update (they can click a record below or reply with receipt/year).',
      },
    };
  }

  const isBulk = targetIds.length > 1 || isExplicitBulk;
  const permKey = requiredPermissionFor(mod, 'update');
  const hasPermission = isAuthenticated && canExecuteForModule(perms, mod, 'update');

  const criteriaParts: string[] = [moduleDisplayName(mod)];
  if (year) criteriaParts.push(`Year ${year}`);
  if (onlyPastYears) criteriaParts.push(`Past years (< ${currentYear})`);
  if (paymentFilter) criteriaParts.push(paymentFilter);
  if (statusFilter) criteriaParts.push(`Status: ${statusFilter}`);
  if (query) criteriaParts.push(`Match: "${query}"`);
  criteriaParts.push(`${targetIds.length} record${targetIds.length === 1 ? '' : 's'}`);

  const plan: AiActionPlan = {
    id: nextId('plan'),
    operation: isBulk ? 'bulk_update' : 'update',
    module: mod,
    isDestructive: false,
    isBulk,
    title: isBulk
      ? `Update ${targetIds.length} ${moduleDisplayName(mod)}`
      : `Update ${mod.charAt(0).toUpperCase() + mod.slice(1)}`,
    warningMessage: isBulk
      ? `Review carefully: ${targetIds.length} ${moduleDisplayName(mod).toLowerCase()} record(s) will be updated in the database.`
      : `Review the updated field values below before confirming.`,
    criteriaSummary: criteriaParts.join(' · '),
    affectedCount: targetIds.length,
    targets,
    targetIds,
    updatePatch: patch,
    permissionRequired: permKey,
    hasPermission,
    permissionReason: !isAuthenticated
      ? 'Sign in with your committee account to confirm and update.'
      : !hasPermission
        ? `Your role does not have permission to update ${moduleDisplayName(mod)}.`
        : undefined,
    status: 'pending',
  };

  return {
    label: `Prepared ${isBulk ? 'bulk ' : ''}update for ${targetIds.length} ${mod} record(s)`,
    plan,
    data: {
      prepared: true,
      actionPlanId: plan.id,
      awaitingUserConfirmation: true,
      affectedCount: targetIds.length,
      isBulk,
      criteriaSummary: plan.criteriaSummary,
      patch,
      hasPermission,
      preview: targets.slice(0, 8),
    },
  };
}

export function prepareDeleteActionPlan(
  db: MandalDatabase,
  perms: RolePermissions,
  isAuthenticated: boolean,
  args: Record<string, unknown>,
  todayYmd: string,
): {
  label: string;
  plan?: AiActionPlan;
  selectionPrompt?: AiDisambiguationPrompt;
  data: Record<string, unknown>;
} {
  if (!isAuthenticated) {
    return buildSignInRequiredResult('delete/remove');
  }

  const isAllModulesDelete = args.module === 'all' || args.module === 'mixed';
  const mod: AiRecordModule = VALID_MODULES.includes(args.module as AiRecordModule)
    ? (args.module as AiRecordModule)
    : 'donation';
  const currentYear = Number(todayYmd.slice(0, 4)) || new Date().getFullYear();

  if (isAllModulesDelete) {
    const countsByMod: Record<AiRecordModule, number> = {
      donation: db.donations.length,
      expense: db.expenses.length,
      member: db.members.length,
      event: db.events.length,
      gallery: db.gallery.length,
      document: db.documents.length,
      inventory: db.inventory.length,
      task: db.tasks.length,
      visitor: db.visitors.length,
      volunteer: db.volunteers.length,
    };
    const totalAll = Object.values(countsByMod).reduce((s, n) => s + n, 0);

    if (totalAll === 0) {
      return {
        label: 'Database is already empty',
        data: {
          prepared: false,
          matchedCount: 0,
          message: 'There are currently no records in the database to delete.',
        },
      };
    }

    // When the user says only "delete everything" or "sab delete karo", ask WHICH module they mean first!
    if (args.confirmAllModules !== true) {
      const options: AiDisambiguationPrompt['options'] = [];
      const modDefs: Array<{ mod: AiRecordModule; label: string; count: number; cmd: string }> = [
        { mod: 'donation', label: 'Donations', count: countsByMod.donation, cmd: 'Delete all donations' },
        { mod: 'expense', label: 'Expenses', count: countsByMod.expense, cmd: 'Delete all expenses' },
        { mod: 'member', label: 'Members', count: countsByMod.member, cmd: 'Delete all members' },
        { mod: 'event', label: 'Events', count: countsByMod.event, cmd: 'Delete all events' },
        { mod: 'gallery', label: 'Gallery', count: countsByMod.gallery, cmd: 'Delete all gallery items' },
        { mod: 'document', label: 'Documents', count: countsByMod.document, cmd: 'Delete all documents' },
        { mod: 'inventory', label: 'Inventory', count: countsByMod.inventory, cmd: 'Delete all inventory items' },
        { mod: 'task', label: 'Tasks', count: countsByMod.task, cmd: 'Delete all tasks' },
        { mod: 'visitor', label: 'Visitors', count: countsByMod.visitor, cmd: 'Delete all visitor logs' },
        { mod: 'volunteer', label: 'Volunteers', count: countsByMod.volunteer, cmd: 'Delete all volunteers' },
      ];
      for (const m of modDefs) {
        if (m.count > 0) {
          options.push({
            id: `mod-${m.mod}`,
            module: m.mod,
            label: `${m.label} (${m.count})`,
            sublabel: `Permanently delete all ${m.count} ${m.label.toLowerCase()} record(s)`,
            selectPrompt: m.cmd,
          });
        }
      }
      const selectionPrompt: AiDisambiguationPrompt = {
        operation: 'delete',
        module: 'mixed',
        query: 'all',
        totalMatched: totalAll,
        options,
      };
      return {
        label: 'Clarify which module to delete',
        selectionPrompt,
        data: {
          prepared: false,
          needsClarification: true,
          reason: 'missing_module',
          countsByModule: countsByMod,
          totalRecords: totalAll,
          instruction:
            'The user asked to delete everything without specifying a module. DO NOT prepare a full database wipe and DO NOT call open_section. Ask the user warmly which specific module they want to permanently delete, showing the exact record count for each non-empty module.',
        },
      };
    }

    const allTargetIds: string[] = [];
    const allTargets: AiActionTargetPreview[] = [];
    for (const d of db.donations) {
      allTargetIds.push(d.id);
      if (allTargets.length < 30) {
        allTargets.push({ id: d.id, module: 'donation', label: `${d.donorName} · ${formatINRSimple(d.amount)}`, sublabel: `Donation · ${d.receiptNo} · ${d.festivalYear}`, festivalYear: d.festivalYear, amount: d.amount });
      }
    }
    for (const e of db.expenses) {
      allTargetIds.push(e.id);
      if (allTargets.length < 30) {
        allTargets.push({ id: e.id, module: 'expense', label: `${e.title} · ${formatINRSimple(e.amount)}`, sublabel: `Expense · ${e.date} · ${e.festivalYear}`, festivalYear: e.festivalYear, amount: e.amount });
      }
    }
    for (const m of db.members) {
      allTargetIds.push(m.id);
      if (allTargets.length < 30) {
        allTargets.push({ id: m.id, module: 'member', label: `${m.name} (${m.memberCode})`, sublabel: `Member · ${m.role}` });
      }
    }
    for (const ev of db.events) {
      allTargetIds.push(ev.id);
      if (allTargets.length < 30) {
        allTargets.push({ id: ev.id, module: 'event', label: ev.name, sublabel: `Event · ${ev.date}` });
      }
    }
    for (const g of db.gallery) {
      allTargetIds.push(g.id);
      if (allTargets.length < 30) {
        allTargets.push({ id: g.id, module: 'gallery', label: g.title, sublabel: `Gallery · ${g.mediaType} · ${g.year}`, festivalYear: g.year });
      }
    }
    for (const doc of db.documents) {
      allTargetIds.push(doc.id);
      if (allTargets.length < 30) {
        allTargets.push({ id: doc.id, module: 'document', label: doc.title, sublabel: `Document · ${doc.documentNo} · ${doc.year}`, festivalYear: doc.year });
      }
    }
    for (const it of db.inventory) {
      allTargetIds.push(it.id);
      if (allTargets.length < 30) {
        allTargets.push({ id: it.id, module: 'inventory', label: `${it.name} (${it.quantity} ${it.unit})`, sublabel: `Inventory · ${it.category}` });
      }
    }
    for (const t of db.tasks) {
      allTargetIds.push(t.id);
      if (allTargets.length < 30) {
        allTargets.push({ id: t.id, module: 'task', label: t.title, sublabel: `Task · ${t.deadline}` });
      }
    }
    for (const v of db.visitors) {
      allTargetIds.push(v.id);
      if (allTargets.length < 30) {
        allTargets.push({ id: v.id, module: 'visitor', label: `${v.date} · ${v.dailyCount} visitors`, sublabel: 'Visitor Log' });
      }
    }
    for (const vol of db.volunteers) {
      allTargetIds.push(vol.id);
      if (allTargets.length < 30) {
        allTargets.push({ id: vol.id, module: 'volunteer', label: vol.name, sublabel: `Volunteer · ${vol.assignedDuty}` });
      }
    }

    const hasPerm = isAuthenticated && Boolean(perms.canManageSettings);
    const plan: AiActionPlan = {
      id: nextId('plan'),
      operation: 'bulk_delete',
      module: 'mixed',
      isDestructive: true,
      isBulk: true,
      title: `Permanently Delete All ${allTargetIds.length} Records`,
      warningMessage: `⚠️ Permanently delete ALL ${allTargetIds.length} records across all Mandal modules? User accounts & settings will be preserved. This action cannot be undone.`,
      criteriaSummary: `ALL Mandal Records · ${allTargetIds.length} total`,
      affectedCount: allTargetIds.length,
      targets: allTargets,
      targetIds: allTargetIds,
      permissionRequired: 'canManageSettings',
      hasPermission: hasPerm,
      permissionReason: !isAuthenticated
        ? 'Sign in as Super Admin to permanently erase all records.'
        : !hasPerm
          ? 'Only Super Admin can permanently delete all Mandal records.'
          : undefined,
      status: 'pending',
    };
    return {
      label: `Prepared permanent deletion of all ${allTargetIds.length} records`,
      plan,
      data: {
        prepared: true,
        actionPlanId: plan.id,
        awaitingUserConfirmation: true,
        isDestructive: true,
        isBulk: true,
        affectedCount: allTargetIds.length,
        hasPermission: hasPerm,
        preview: allTargets.slice(0, 8),
      },
    };
  }

  const recordIds = Array.isArray(args.recordIds)
    ? args.recordIds.map((x) => String(x).trim()).filter(Boolean)
    : [];
  const deleteAll = Boolean(args.deleteAll);
  const rawQueryInput = String(args.query || args.donorName || args.title || '').trim();
  const cleanedRaw = cleanSearchQuery(rawQueryInput);
  const noiseOnlyPattern = /^(all|every|saare|sare|saari|sari|sabhi|sab|sagle|sagale|sarva|permanently|permanent|everything|delete|remove|clear|hatao|mitao|nikalo|from|in|of|the|my|our|donations?|expenses?|members?|events?|gallery|photos?|images?|pictures?|pics?|snapshots?|videos?|clips?|media|documents?|inventory|tasks?|visitors?|volunteers?)$/i;
  const mediaTypeFilter =
    args.mediaType === 'photo' || args.mediaType === 'video' ? args.mediaType : undefined;
  const rawQuery = !cleanedRaw || (deleteAll && noiseOnlyPattern.test(cleanedRaw)) || (cleanedRaw === rawQueryInput.toLowerCase() && noiseOnlyPattern.test(cleanedRaw))
    ? ''
    : rawQueryInput;
  const query = rawQuery.toLowerCase();
  const receiptNo = String(args.receiptNo || '').trim().toLowerCase();
  const year = typeof args.year === 'number' && Number.isFinite(args.year) ? Math.trunc(args.year) : undefined;
  const onlyPastYears = Boolean(args.onlyPastYears);
  const onlyDuplicates = Boolean(args.onlyDuplicates);
  const statusFilter = String(args.statusFilter || '').trim().toLowerCase();
  const paymentFilter = normalizePaymentMethod(args.paymentFilter);

  // CRITICAL: Incomplete delete command guard — e.g. "Delete donation", "Donation delete karo", "Delete expense"
  // NEVER search for a donor named "Delete donation" or prepare a bulk wipe!
  if (
    recordIds.length === 0 &&
    !rawQuery &&
    !receiptNo &&
    !year &&
    !onlyPastYears &&
    !onlyDuplicates &&
    !deleteAll &&
    !statusFilter &&
    !paymentFilter
  ) {
    const clarifyPrompt =
      mod === 'donation'
        ? 'Which donation would you like to delete? Please provide the donor name or receipt number.'
        : mod === 'expense'
          ? 'Which expense would you like to delete? Please provide the expense title or vendor name.'
          : mod === 'member'
            ? 'Which member would you like to delete? Please provide the member name or code.'
            : mod === 'event'
              ? 'Which event would you like to delete? Please provide the event name or date.'
              : mod === 'visitor'
                ? 'Which visitor log would you like to delete? Please provide the date or VIP name.'
                : `Which ${mod} record would you like to delete? Please provide its name or title.`;
    return {
      label: `Clarify which ${mod} to delete`,
      data: {
        prepared: false,
        needsFollowUp: true,
        needsClarification: true,
        reason: 'missing_target',
        module: mod,
        message: clarifyPrompt,
        instruction: `The user did not specify which ${mod} record to delete. Ask ONE short, friendly question matching their language (English equivalent: "${clarifyPrompt}"). Do NOT search or delete anything yet, and do NOT call open_section.`,
      },
    };
  }

  const targets: AiActionTargetPreview[] = [];
  const targetIds: string[] = [];

  if (mod === 'donation') {
    let matched = db.donations.filter((d) => {
      if (recordIds.length > 0 && !recordIds.includes(d.id)) return false;
      if (year && d.festivalYear !== year) return false;
      if (onlyPastYears && d.festivalYear >= currentYear) return false;
      if (statusFilter && d.status.toLowerCase() !== statusFilter) return false;
      if (paymentFilter && d.paymentMethod !== paymentFilter) return false;
      if (receiptNo && !d.receiptNo.toLowerCase().includes(receiptNo) && d.id.toLowerCase() !== receiptNo) {
        return false;
      }
      if (rawQuery) {
        if (
          !matchesSearchQuery(
            [
              d.id,
              d.donorName,
              d.receiptNo,
              d.donorPhone,
              d.purpose,
              d.category,
              d.notes,
              d.recordedBy,
              d.paymentMethod,
            ],
            rawQuery,
          )
        ) {
          return false;
        }
      }
      return true;
    });

    if (onlyDuplicates) {
      const seen = new Set<string>();
      const dups: typeof matched = [];
      const chronological = [...matched].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      for (const d of chronological) {
        const key = `${d.festivalYear}|${d.donorName.trim().toLowerCase()}|${d.amount}|${d.date}`;
        if (seen.has(key)) {
          dups.push(d);
        } else {
          seen.add(key);
        }
      }
      matched = dups;
    }

    for (const d of matched) {
      targetIds.push(d.id);
      if (targets.length < 30) {
        targets.push({
          id: d.id,
          module: 'donation',
          label: `${d.donorName} · ${formatINRSimple(d.amount)}`,
          sublabel: `Receipt ${d.receiptNo} · ${d.date} · ${d.paymentMethod} · ${d.festivalYear}`,
          festivalYear: d.festivalYear,
          amount: d.amount,
        });
      }
    }
  } else if (mod === 'expense') {
    let matched = db.expenses.filter((e) => {
      if (recordIds.length > 0 && !recordIds.includes(e.id)) return false;
      if (year && e.festivalYear !== year) return false;
      if (onlyPastYears && e.festivalYear >= currentYear) return false;
      if (statusFilter && e.status.toLowerCase() !== statusFilter) return false;
      if (paymentFilter && e.paymentMethod !== paymentFilter) return false;
      if (rawQuery) {
        if (
          !matchesSearchQuery(
            [e.id, e.title, e.vendorName, e.category, e.description, e.submittedBy, e.billName],
            rawQuery,
          )
        ) {
          return false;
        }
      }
      return true;
    });

    if (onlyDuplicates) {
      const seen = new Set<string>();
      const dups: typeof matched = [];
      const chronological = [...matched].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      for (const e of chronological) {
        const key = `${e.festivalYear}|${e.title.trim().toLowerCase()}|${e.amount}|${e.date}`;
        if (seen.has(key)) dups.push(e);
        else seen.add(key);
      }
      matched = dups;
    }

    for (const e of matched) {
      targetIds.push(e.id);
      if (targets.length < 30) {
        targets.push({
          id: e.id,
          module: 'expense',
          label: `${e.title} · ${formatINRSimple(e.amount)}`,
          sublabel: `${e.vendorName ? `${e.vendorName} · ` : ''}${e.date} · ${e.paymentMethod} · ${e.festivalYear}`,
          festivalYear: e.festivalYear,
          amount: e.amount,
        });
      }
    }
  } else if (mod === 'member') {
    const matched = db.members.filter((m) => {
      if (recordIds.length > 0 && !recordIds.includes(m.id)) return false;
      if (statusFilter && m.status.toLowerCase() !== statusFilter) return false;
      if (rawQuery) {
        if (
          !matchesSearchQuery(
            [m.id, m.name, m.memberCode, m.role, m.designation, m.phone, m.email, m.notes],
            rawQuery,
          )
        ) {
          return false;
        }
      }
      return true;
    });
    for (const m of matched) {
      targetIds.push(m.id);
      if (targets.length < 30) {
        targets.push({
          id: m.id,
          module: 'member',
          label: `${m.name} (${m.memberCode})`,
          sublabel: `${m.role} · ${m.phone || 'No phone'}`,
        });
      }
    }
  } else if (mod === 'event') {
    const matched = db.events.filter((ev) => {
      if (recordIds.length > 0 && !recordIds.includes(ev.id)) return false;
      if (year && Number(ev.date.slice(0, 4)) !== year) return false;
      if (statusFilter && ev.status.toLowerCase() !== statusFilter) return false;
      if (rawQuery) {
        if (!matchesSearchQuery([ev.id, ev.name, ev.venue, ev.type, ev.coordinator, ev.description], rawQuery)) {
          return false;
        }
      }
      return true;
    });
    for (const ev of matched) {
      targetIds.push(ev.id);
      if (targets.length < 30) {
        targets.push({
          id: ev.id,
          module: 'event',
          label: ev.name,
          sublabel: `${ev.date} · ${ev.venue}`,
        });
      }
    }
  } else if (mod === 'gallery') {
    const matched = db.gallery.filter((g) => {
      if (recordIds.length > 0 && !recordIds.includes(g.id)) return false;
      if (mediaTypeFilter && g.mediaType !== mediaTypeFilter) return false;
      if (year && g.year !== year) return false;
      if (onlyPastYears && g.year >= currentYear) return false;
      if (rawQuery) {
        if (
          !matchesSearchQuery(
            [g.id, g.title, g.eventName, g.description, g.mediaType, g.uploadedBy, g.year],
            rawQuery,
          )
        ) {
          return false;
        }
      }
      return true;
    });
    for (const g of matched) {
      targetIds.push(g.id);
      if (targets.length < 30) {
        targets.push({
          id: g.id,
          module: 'gallery',
          label: g.title,
          sublabel: `${g.mediaType.toUpperCase()} · ${g.eventName} · ${g.year}`,
          festivalYear: g.year,
        });
      }
    }
  } else if (mod === 'inventory') {
    const matched = db.inventory.filter((it) => {
      if (recordIds.length > 0 && !recordIds.includes(it.id)) return false;
      if (statusFilter && it.condition.toLowerCase() !== statusFilter) return false;
      if (rawQuery && !matchesSearchQuery([it.id, it.name, it.category, it.location, it.vendorOrOwner, it.notes], rawQuery)) {
        return false;
      }
      return true;
    });
    for (const it of matched) {
      targetIds.push(it.id);
      if (targets.length < 30) {
        targets.push({ id: it.id, module: 'inventory', label: `${it.name} (${it.quantity} ${it.unit})`, sublabel: `${it.category} · ${it.ownership} · ${it.location}` });
      }
    }
  } else if (mod === 'task') {
    const matched = db.tasks.filter((t) => {
      if (recordIds.length > 0 && !recordIds.includes(t.id)) return false;
      if (statusFilter && t.status.toLowerCase() !== statusFilter) return false;
      if (rawQuery && !matchesSearchQuery([t.id, t.title, t.category, t.description, t.notes], rawQuery)) {
        return false;
      }
      return true;
    });
    for (const t of matched) {
      targetIds.push(t.id);
      if (targets.length < 30) {
        targets.push({ id: t.id, module: 'task', label: t.title, sublabel: `${t.priority} · ${t.status} · Due ${t.deadline}` });
      }
    }
  } else if (mod === 'visitor') {
    const matched = db.visitors.filter((v) => {
      if (recordIds.length > 0 && !recordIds.includes(v.id)) return false;
      if (year && Number(v.date.slice(0, 4)) !== year) return false;
      if (rawQuery && !matchesSearchQuery([v.id, v.date, v.vipName, v.vipDesignation, v.escortMember, v.notes], rawQuery)) {
        return false;
      }
      return true;
    });
    for (const v of matched) {
      targetIds.push(v.id);
      if (targets.length < 30) {
        targets.push({ id: v.id, module: 'visitor', label: `${v.date} · ${v.dailyCount} visitors`, sublabel: v.vipName || 'Regular Darshan' });
      }
    }
  } else if (mod === 'volunteer') {
    const matched = db.volunteers.filter((vol) => {
      if (recordIds.length > 0 && !recordIds.includes(vol.id)) return false;
      if (statusFilter && vol.status.toLowerCase() !== statusFilter) return false;
      if (rawQuery && !matchesSearchQuery([vol.id, vol.name, vol.skills, vol.assignedDuty, vol.phone], rawQuery)) {
        return false;
      }
      return true;
    });
    for (const vol of matched) {
      targetIds.push(vol.id);
      if (targets.length < 30) {
        targets.push({ id: vol.id, module: 'volunteer', label: vol.name, sublabel: `${vol.assignedDuty} · ${vol.phone}` });
      }
    }
  } else if (mod === 'document') {
    const matched = db.documents.filter((doc) => {
      if (recordIds.length > 0 && !recordIds.includes(doc.id)) return false;
      if (year && doc.year !== year) return false;
      if (onlyPastYears && doc.year >= currentYear) return false;
      if (rawQuery) {
        if (
          !matchesSearchQuery(
            [doc.id, doc.title, doc.documentNo, doc.issuedBy, doc.fileName, doc.notes],
            rawQuery,
          )
        ) {
          return false;
        }
      }
      return true;
    });
    for (const doc of matched) {
      targetIds.push(doc.id);
      if (targets.length < 30) {
        targets.push({
          id: doc.id,
          module: 'document',
          label: doc.title,
          sublabel: `${doc.documentNo} · ${doc.year}`,
          festivalYear: doc.year,
        });
      }
    }
  }

  if (targetIds.length === 0) {
    const notFoundHindi =
      mod === 'donation'
        ? 'मुझे इस नाम से कोई donation record नहीं मिला। कृपया नाम या receipt number check करें।'
        : mod === 'expense'
          ? 'मुझे इस नाम से कोई expense record नहीं मिला। कृपया खर्च का नाम या vendor name check करें।'
          : `मुझे इस नाम से कोई ${mod} record नहीं मिला। कृपया नाम या विवरण check करें।`;
    return {
      label: `No matching ${mod} records found to delete`,
      data: {
        prepared: false,
        notFound: true,
        module: mod,
        searchedQuery: rawQuery || receiptNo || '',
        matchedCount: 0,
        message: onlyDuplicates
          ? `No duplicate ${moduleDisplayName(mod).toLowerCase()} were found in the database.`
          : notFoundHindi,
        instruction:
          mod === 'donation'
            ? 'No matching donation record was found in the database. Do NOT call open_section and do NOT guess or force-match another donor. Clearly inform the user — in Hindi/Hinglish use the exact message: "मुझे इस नाम से कोई donation record नहीं मिला। कृपया नाम या receipt number check करें।" (or the exact equivalent in Marathi/English matching their language).'
            : `No matching ${mod} record was found in the database. Do NOT call open_section and do NOT guess or delete an unrelated record. Clearly tell the user in their language that no matching ${mod} record was found and ask them to verify the name or reference.`,
      },
    };
  }

  const isExplicitBulk =
    deleteAll ||
    onlyDuplicates ||
    onlyPastYears ||
    Boolean(year && !query && !receiptNo && recordIds.length === 0) ||
    recordIds.length > 1;

  // When multiple records match (e.g., "Remove Rahul Patil's donation"), display them and ask user to select the exact one
  if (targetIds.length > 1 && !isExplicitBulk) {
    const selectionPrompt: AiDisambiguationPrompt = {
      operation: 'delete',
      module: mod,
      query: rawQuery || receiptNo || mod,
      totalMatched: targetIds.length,
      options: targets.slice(0, 10).map((t) => ({
        id: t.id || '',
        module: mod,
        label: t.label,
        sublabel: t.sublabel || '',
        amount: t.amount,
        festivalYear: t.festivalYear,
        selectPrompt: `Delete ${mod} record ${t.id} (${t.label})`,
      })),
    };
    return {
      label: `Multiple matching ${mod} records found (${targetIds.length})`,
      selectionPrompt,
      data: {
        prepared: false,
        ambiguous: true,
        module: mod,
        matchedCount: targetIds.length,
        candidates: targets.slice(0, 10).map((t) => ({
          id: t.id,
          label: t.label,
          sublabel: t.sublabel,
          festivalYear: t.festivalYear,
          amount: t.amount,
        })),
        instruction:
          'Multiple matching records were found in the database. List EVERY matched record clearly (with Donor/Title, Amount, Date, Receipt No, Festival Year) and ask the user to select the exact record to delete (they can click one of the options shown below or reply with the year/receipt number). Do NOT call open_section.',
      },
    };
  }

  const isBulk = targetIds.length > 1 || deleteAll || onlyDuplicates || onlyPastYears;
  const permKey = requiredPermissionFor(mod, 'delete');
  const hasPermission = isAuthenticated && canExecuteForModule(perms, mod, 'delete');

  const criteriaParts: string[] = [moduleDisplayName(mod)];
  if (deleteAll && !year && !query) criteriaParts.push('ALL Records');
  if (year) criteriaParts.push(`Year ${year}`);
  if (onlyPastYears) criteriaParts.push(`Past years (< ${currentYear})`);
  if (onlyDuplicates) criteriaParts.push('Duplicates only');
  if (paymentFilter) criteriaParts.push(paymentFilter);
  if (statusFilter) criteriaParts.push(`Status: ${statusFilter}`);
  if (rawQuery) criteriaParts.push(`Match: "${rawQuery}"`);
  criteriaParts.push(`Total ${targetIds.length} record${targetIds.length === 1 ? '' : 's'}`);

  const totalAmountAffected = targets.reduce((s, t) => s + (t.amount || 0), 0);
  const modLabel = moduleDisplayName(mod);

  const warningMessage = isBulk
    ? `⚠️ Permanently delete ${targetIds.length} ${modLabel} record(s)?${year ? ` (Year ${year})` : deleteAll ? ' This will permanently remove ALL matching records from the database.' : ''} This action cannot be undone.`
    : `⚠️ Permanently delete this ${mod} record (${targets[0]?.label})? This action cannot be undone.`;

  const plan: AiActionPlan = {
    id: nextId('plan'),
    operation: isBulk ? 'bulk_delete' : 'delete',
    module: mod,
    isDestructive: true,
    isBulk,
    title: isBulk ? `Delete ${targetIds.length} ${modLabel}` : `Delete ${mod.charAt(0).toUpperCase() + mod.slice(1)}`,
    warningMessage,
    criteriaSummary: criteriaParts.join(' · '),
    affectedCount: targetIds.length,
    targets,
    targetIds,
    permissionRequired: permKey,
    hasPermission,
    permissionReason: !isAuthenticated
      ? 'Sign in with your committee account to confirm deletion.'
      : !hasPermission
        ? `Your role does not have permission to delete ${modLabel}.`
        : undefined,
    status: 'pending',
  };

  return {
    label: `Prepared ${isBulk ? 'bulk ' : ''}deletion of ${targetIds.length} ${mod} record(s)`,
    plan,
    data: {
      prepared: true,
      actionPlanId: plan.id,
      awaitingUserConfirmation: true,
      isDestructive: true,
      isBulk,
      affectedCount: targetIds.length,
      totalAmountPreviewINR: totalAmountAffected,
      criteriaSummary: plan.criteriaSummary,
      hasPermission,
      preview: targets.slice(0, 8),
      instruction:
        'An exact match was found and the Delete Confirmation Card is ready below. Show the exact record details clearly (Name/Title, Amount, Date, Payment Method, Receipt No, Festival Year) and ask the user to click Confirm Delete below to permanently remove it. Do NOT say it is already deleted, and do NOT call open_section.',
    },
  };
}

export function prepareFileActionPlan(
  db: MandalDatabase,
  perms: RolePermissions,
  isAuthenticated: boolean,
  sourceRecords: AiExtractedRecordItem[],
  args: Record<string, unknown>,
  sourceFiles?: Array<{ fileName: string; year?: number; kind?: string }>,
): {
  label: string;
  plan?: AiActionPlan;
  data: Record<string, unknown>;
} {
  if (!isAuthenticated) {
    return buildSignInRequiredResult('file add/update/delete');
  }

  if (!sourceRecords || sourceRecords.length === 0) {
    return {
      label: 'No uploaded file records available',
      data: {
        prepared: false,
        error: 'No uploaded file records are available in this conversation. Ask the user to attach the PDF, Excel, Word, CSV, or image file first.',
      },
    };
  }

  const rawOp = String(args.operation || 'add').toLowerCase();
  const op: 'add' | 'update' | 'delete_matching' | 'delete_duplicates' =
    rawOp === 'update'
      ? 'update'
      : rawOp === 'delete_matching' || rawOp === 'delete'
        ? 'delete_matching'
        : rawOp === 'delete_duplicates'
          ? 'delete_duplicates'
          : 'add';

  const moduleFilter = VALID_MODULES.includes(args.moduleFilter as AiRecordModule)
    ? (args.moduleFilter as AiRecordModule)
    : undefined;
  const overrideYear =
    typeof args.overrideYear === 'number' && args.overrideYear >= 1980 && args.overrideYear <= 2100
      ? Math.trunc(args.overrideYear)
      : undefined;

  const scoped = sourceRecords
    .filter((r) => (!moduleFilter ? true : r.module === moduleFilter))
    .map((r) => (overrideYear ? { ...r, festivalYear: overrideYear } : r));

  if (scoped.length === 0) {
    return {
      label: 'No matching records in uploaded file',
      data: {
        prepared: false,
        matchedCount: 0,
        message: `The uploaded file did not contain any ${moduleFilter || ''} records.`,
      },
    };
  }

  // Helper to match an extracted file row to an existing DB record
  const findExistingMatch = (
    item: AiExtractedRecordItem,
  ): { id: string; label: string; sublabel: string; matchedBy: string; existingRecord: Record<string, unknown> } | null => {
    const cleanName = (item.personOrVendor || item.title || '').trim().toLowerCase();
    const cleanTitle = (item.title || '').trim().toLowerCase();
    const cleanRef = (item.referenceNo || '').trim().toLowerCase();

    if (item.module === 'donation') {
      const byRef = cleanRef
        ? db.donations.find(
            (d) => d.receiptNo.trim().toLowerCase() === cleanRef && d.festivalYear === item.festivalYear,
          )
        : undefined;
      if (byRef) {
        return {
          id: byRef.id,
          label: `${byRef.donorName} · ${formatINRSimple(byRef.amount)}`,
          sublabel: `Receipt ${byRef.receiptNo} · ${byRef.date} · ${byRef.festivalYear}`,
          matchedBy: `Receipt ${byRef.receiptNo}`,
          existingRecord: byRef as unknown as Record<string, unknown>,
        };
      }
      const byNameAndYear = db.donations.find(
        (d) =>
          d.festivalYear === item.festivalYear &&
          d.donorName.trim().toLowerCase() === cleanName &&
          (d.date === item.date || d.amount === item.amount || !item.date),
      );
      if (byNameAndYear) {
        return {
          id: byNameAndYear.id,
          label: `${byNameAndYear.donorName} · ${formatINRSimple(byNameAndYear.amount)}`,
          sublabel: `Receipt ${byNameAndYear.receiptNo} · ${byNameAndYear.date} · ${byNameAndYear.festivalYear}`,
          matchedBy: `Donor & ${byNameAndYear.festivalYear}`,
          existingRecord: byNameAndYear as unknown as Record<string, unknown>,
        };
      }
      return null;
    }

    if (item.module === 'expense') {
      const byMatch = db.expenses.find(
        (e) =>
          e.festivalYear === item.festivalYear &&
          e.title.trim().toLowerCase() === cleanTitle &&
          (e.date === item.date || e.amount === item.amount || e.vendorName.trim().toLowerCase() === cleanName),
      );
      if (byMatch) {
        return {
          id: byMatch.id,
          label: `${byMatch.title} · ${formatINRSimple(byMatch.amount)}`,
          sublabel: `${byMatch.date} · ${byMatch.paymentMethod} · ${byMatch.festivalYear}`,
          matchedBy: `Expense & ${byMatch.festivalYear}`,
          existingRecord: byMatch as unknown as Record<string, unknown>,
        };
      }
      return null;
    }

    if (item.module === 'member') {
      const byMember = db.members.find((m) => m.name.trim().toLowerCase() === cleanName);
      if (byMember) {
        return {
          id: byMember.id,
          label: `${byMember.name} (${byMember.memberCode})`,
          sublabel: `${byMember.role} · ${byMember.phone || 'No phone'}`,
          matchedBy: 'Member Name',
          existingRecord: byMember as unknown as Record<string, unknown>,
        };
      }
      return null;
    }

    if (item.module === 'event') {
      const byEvent = db.events.find(
        (ev) => ev.name.trim().toLowerCase() === cleanTitle && ev.date === item.date,
      );
      if (byEvent) {
        return {
          id: byEvent.id,
          label: byEvent.name,
          sublabel: `${byEvent.date} · ${byEvent.venue}`,
          matchedBy: 'Event Name & Date',
          existingRecord: byEvent as unknown as Record<string, unknown>,
        };
      }
      return null;
    }

    const byDoc = db.documents.find(
      (doc) =>
        doc.year === item.festivalYear &&
        ((cleanRef && doc.documentNo.trim().toLowerCase() === cleanRef) ||
          doc.title.trim().toLowerCase() === cleanTitle),
    );
    if (byDoc) {
      return {
        id: byDoc.id,
        label: byDoc.title,
        sublabel: `${byDoc.documentNo} · ${byDoc.year}`,
        matchedBy: 'Document Title/Ref',
        existingRecord: byDoc as unknown as Record<string, unknown>,
      };
    }
    return null;
  };

  const modulesSet = new Set(scoped.map((r) => r.module));
  const planModule: AiRecordModule | 'mixed' = modulesSet.size === 1 ? scoped[0].module : 'mixed';

  if (op === 'add') {
    const validToAdd: AiExtractedRecordItem[] = [];
    let skippedDuplicates = 0;
    let skippedInvalid = 0;
    const targets: AiActionTargetPreview[] = [];

    const seenInBatch = new Set<string>();
    for (const item of scoped) {
      const isFinancial = item.module === 'donation' || item.module === 'expense';
      if (isFinancial && item.amount <= 0) {
        skippedInvalid++;
        continue;
      }
      const dup = checkRecordDuplicate(
        db,
        {
          module: item.module,
          festivalYear: item.festivalYear,
          title: item.title,
          personOrVendor: item.personOrVendor,
          amount: item.amount,
          date: item.date,
          referenceNo: item.referenceNo,
        },
        seenInBatch,
      );
      if (dup.isDuplicate) {
        skippedDuplicates++;
        continue;
      }
      validToAdd.push({ ...item, approved: true, intendedOperation: 'add' });
      if (targets.length < 30) {
        targets.push({
          module: item.module,
          label:
            item.module === 'donation'
              ? `${item.personOrVendor || item.title} · ${formatINRSimple(item.amount)}`
              : item.module === 'expense'
                ? `${item.title} · ${formatINRSimple(item.amount)}`
                : item.title || item.personOrVendor,
          sublabel: `${item.module.toUpperCase()} · ${item.date} · ${item.paymentMethod} · ${item.festivalYear}`,
          festivalYear: item.festivalYear,
          amount: item.amount,
          conflictNote:
            item.missingFields.length > 0
              ? `Missing: ${item.missingFields.join(', ')}`
              : item.uncertainFields.length > 0
                ? `Verify: ${item.uncertainFields.join(', ')}`
                : undefined,
        });
      }
    }

    if (validToAdd.length === 0) {
      return {
        label: 'No new valid records to add from file',
        data: {
          prepared: false,
          affectedCount: 0,
          skippedDuplicates,
          skippedInvalid,
          message: `All ${scoped.length} record(s) from the uploaded file were either duplicates (${skippedDuplicates}) or missing required values (${skippedInvalid}).`,
        },
      };
    }

    const permKey = requiredPermissionFor(planModule, 'create');
    const hasPermission =
      isAuthenticated &&
      Array.from(modulesSet).every((m) => canExecuteForModule(perms, m, 'create'));

    const plan: AiActionPlan = {
      id: nextId('plan'),
      operation: 'create',
      module: planModule,
      isDestructive: false,
      isBulk: validToAdd.length > 1,
      title: `Import ${validToAdd.length} Record(s) from File`,
      warningMessage: `Ready to add ${validToAdd.length} verified record(s) from the uploaded file${overrideYear ? ` into ${overrideYear}` : ''}.${skippedDuplicates ? ` ${skippedDuplicates} duplicate(s) automatically excluded.` : ''}${skippedInvalid ? ` ${skippedInvalid} incomplete row(s) excluded.` : ''}`,
      criteriaSummary: [
        moduleDisplayName(planModule),
        overrideYear ? `Target Year ${overrideYear}` : null,
        `${validToAdd.length} to add`,
        skippedDuplicates ? `${skippedDuplicates} duplicate skipped` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      affectedCount: validToAdd.length,
      targets,
      targetIds: [],
      createPayload: validToAdd,
      sourceFiles,
      permissionRequired: permKey,
      hasPermission,
      permissionReason: !isAuthenticated
        ? 'Sign in with your committee account to confirm and import.'
        : !hasPermission
          ? 'Your role does not have write permission for all modules in this file.'
          : undefined,
      status: 'pending',
    };

    return {
      label: `Prepared file import of ${validToAdd.length} record(s)`,
      plan,
      data: {
        prepared: true,
        actionPlanId: plan.id,
        awaitingUserConfirmation: true,
        affectedCount: validToAdd.length,
        skippedDuplicates,
        skippedInvalid,
        criteriaSummary: plan.criteriaSummary,
        hasPermission,
      },
    };
  }

  if (op === 'update') {
    const perRecordUpdates: Array<{
      id: string;
      module: AiRecordModule;
      patch: Record<string, string | number>;
    }> = [];
    const targets: AiActionTargetPreview[] = [];
    const targetIds: string[] = [];
    let unmatchedCount = 0;

    for (const item of scoped) {
      const found = findExistingMatch(item);
      if (!found) {
        unmatchedCount++;
        continue;
      }
      if (targetIds.includes(found.id)) continue;

      const patch: Record<string, string | number> = {};
      const currentValues: Record<string, string | number> = {};
      const proposedValues: Record<string, string | number> = {};

      if (item.module === 'donation' || item.module === 'expense') {
        const curAmt = Number(found.existingRecord.amount || 0);
        if (item.amount > 0 && item.amount !== curAmt) {
          patch.amount = item.amount;
          currentValues.Amount = formatINRSimple(curAmt);
          proposedValues.Amount = formatINRSimple(item.amount);
        }
        const curPay = String(found.existingRecord.paymentMethod || '');
        if (item.paymentMethod && item.paymentMethod !== curPay) {
          patch.paymentMethod = item.paymentMethod;
          currentValues.Payment = curPay;
          proposedValues.Payment = item.paymentMethod;
        }
        const curYear = Number(found.existingRecord.festivalYear || 0);
        if (overrideYear && overrideYear !== curYear) {
          patch.festivalYear = overrideYear;
          currentValues.Year = curYear;
          proposedValues.Year = overrideYear;
        }
        if (item.phone && item.module === 'donation' && item.phone !== String(found.existingRecord.donorPhone || '')) {
          patch.phone = item.phone;
          currentValues.Mobile = String(found.existingRecord.donorPhone || '—');
          proposedValues.Mobile = item.phone;
        }
      } else if (item.module === 'member') {
        if (item.phone && item.phone !== String(found.existingRecord.phone || '')) {
          patch.phone = item.phone;
          currentValues.Mobile = String(found.existingRecord.phone || '—');
          proposedValues.Mobile = item.phone;
        }
        if (item.roleOrDesignation && item.roleOrDesignation !== String(found.existingRecord.role || '')) {
          patch.role = item.roleOrDesignation;
          currentValues.Role = String(found.existingRecord.role || '—');
          proposedValues.Role = item.roleOrDesignation;
        }
      }

      if (Object.keys(patch).length === 0) continue;

      targetIds.push(found.id);
      perRecordUpdates.push({ id: found.id, module: item.module, patch });
      if (targets.length < 30) {
        targets.push({
          id: found.id,
          module: item.module,
          label: found.label,
          sublabel: found.sublabel,
          festivalYear: item.festivalYear,
          currentValues,
          proposedValues,
          matchedBy: found.matchedBy,
        });
      }
    }

    if (perRecordUpdates.length === 0) {
      return {
        label: 'No existing records needed updating from uploaded file',
        data: {
          prepared: false,
          affectedCount: 0,
          unmatchedCount,
          message:
            unmatchedCount > 0
              ? `Could not match ${unmatchedCount} row(s) to existing database records, or all matched rows already had identical values.`
              : 'All matched records in the database already match the uploaded file values.',
        },
      };
    }

    const permKey = requiredPermissionFor(planModule, 'update');
    const hasPermission =
      isAuthenticated &&
      Array.from(modulesSet).every((m) => canExecuteForModule(perms, m, 'update'));

    const plan: AiActionPlan = {
      id: nextId('plan'),
      operation: perRecordUpdates.length > 1 ? 'bulk_update' : 'update',
      module: planModule,
      isDestructive: false,
      isBulk: perRecordUpdates.length > 1,
      title: `Update ${perRecordUpdates.length} Record(s) from File`,
      warningMessage: `Review changes: ${perRecordUpdates.length} existing record(s) matched the uploaded file and will be updated.${unmatchedCount ? ` (${unmatchedCount} unmatched row(s) will not be overwritten.)` : ''}`,
      criteriaSummary: `${moduleDisplayName(planModule)} · ${perRecordUpdates.length} matched for update`,
      affectedCount: perRecordUpdates.length,
      targets,
      targetIds,
      perRecordUpdates,
      sourceFiles,
      permissionRequired: permKey,
      hasPermission,
      permissionReason: !isAuthenticated
        ? 'Sign in with your committee account to confirm updates.'
        : !hasPermission
          ? 'Your role does not have permission to update these records.'
          : undefined,
      status: 'pending',
    };

    return {
      label: `Prepared file-based update for ${perRecordUpdates.length} record(s)`,
      plan,
      data: {
        prepared: true,
        actionPlanId: plan.id,
        awaitingUserConfirmation: true,
        affectedCount: perRecordUpdates.length,
        unmatchedCount,
        hasPermission,
      },
    };
  }

  // op === 'delete_matching' or 'delete_duplicates'
  const targets: AiActionTargetPreview[] = [];
  const targetIds: string[] = [];

  for (const item of scoped) {
    const found = findExistingMatch(item);
    if (!found) continue;
    if (targetIds.includes(found.id)) continue;
    targetIds.push(found.id);
    if (targets.length < 30) {
      targets.push({
        id: found.id,
        module: item.module,
        label: found.label,
        sublabel: found.sublabel,
        festivalYear: item.festivalYear,
        matchedBy: found.matchedBy,
      });
    }
  }

  if (targetIds.length === 0) {
    return {
      label: 'No matching existing records found to delete from file',
      data: {
        prepared: false,
        affectedCount: 0,
        message: 'None of the rows in the uploaded file matched existing database records.',
      },
    };
  }

  const permKey = requiredPermissionFor(planModule, 'delete');
  const hasPermission =
    isAuthenticated &&
    Array.from(modulesSet).every((m) => canExecuteForModule(perms, m, 'delete'));

  const plan: AiActionPlan = {
    id: nextId('plan'),
    operation: targetIds.length > 1 ? 'bulk_delete' : 'delete',
    module: planModule,
    isDestructive: true,
    isBulk: targetIds.length > 1,
    title:
      op === 'delete_duplicates'
        ? `Delete ${targetIds.length} Duplicate Record(s)`
        : `Delete ${targetIds.length} Matched Record(s) from File`,
    warningMessage: `⚠️ Permanently delete ${targetIds.length} existing database record(s) that matched the uploaded file? This action cannot be undone.`,
    criteriaSummary: `${moduleDisplayName(planModule)} · ${targetIds.length} matched existing record(s)`,
    affectedCount: targetIds.length,
    targets,
    targetIds,
    sourceFiles,
    permissionRequired: permKey,
    hasPermission,
    permissionReason: !isAuthenticated
      ? 'Sign in with your committee account to confirm deletion.'
      : !hasPermission
        ? 'Your role does not have permission to delete these records.'
        : undefined,
    status: 'pending',
  };

  return {
    label: `Prepared file-based deletion of ${targetIds.length} record(s)`,
    plan,
    data: {
      prepared: true,
      actionPlanId: plan.id,
      awaitingUserConfirmation: true,
      isDestructive: true,
      affectedCount: targetIds.length,
      hasPermission,
    },
  };
}

export interface ExecuteActionResult {
  ok: boolean;
  statusCode: number;
  summary: string;
  affectedCount: number;
  skippedDuplicates: number;
  skippedUnauthorized: number;
  deletedChecks?: Partial<Record<RecordCollectionKey, string[]>>;
}

export function executeAiActionPlan(
  db: MandalDatabase,
  authUser: StoredUser,
  plan: AiActionPlan,
): ExecuteActionResult {
  if (plan.status === 'executed') {
    return {
      ok: false,
      statusCode: 409,
      summary: 'This action has already been executed.',
      affectedCount: 0,
      skippedDuplicates: 0,
      skippedUnauthorized: 0,
    };
  }
  if (plan.status === 'cancelled') {
    return {
      ok: false,
      statusCode: 409,
      summary: 'This action was cancelled.',
      affectedCount: 0,
      skippedDuplicates: 0,
      skippedUnauthorized: 0,
    };
  }

  const perms = getPermissionsForRole(authUser.role);
  const currentYear = new Date().getFullYear();

  // ---- 1. CREATE ----
  if (plan.operation === 'create') {
    const items = (plan.createPayload || []).filter((r) => r.approved !== false);
    if (items.length === 0) {
      plan.status = 'failed';
      plan.executionSummary = 'No valid records to create.';
      return { ok: false, statusCode: 400, summary: plan.executionSummary, affectedCount: 0, skippedDuplicates: 0, skippedUnauthorized: 0 };
    }

    const counts: Record<AiRecordModule, number> = {
      donation: 0,
      expense: 0,
      member: 0,
      event: 0,
      gallery: 0,
      document: 0,
      inventory: 0,
      task: 0,
      visitor: 0,
      volunteer: 0,
    };
    let skippedDuplicates = 0;
    let skippedUnauthorized = 0;

    for (const item of items) {
      if (!canExecuteForModule(perms, item.module, 'create')) {
        skippedUnauthorized++;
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
      if (dup.isDuplicate && items.length > 1) {
        skippedDuplicates++;
        continue;
      }

      if (item.module === 'donation') {
        if (item.amount <= 0) continue;
        ensureFestivalYearExists(db, item.festivalYear);
        const receiptNo = item.referenceNo.trim() || generateNextReceiptNo(db.donations, item.festivalYear);
        db.donations.unshift({
          id: nextId('don'),
          receiptNo,
          festivalYear: item.festivalYear,
          donorName: sanitizePersonName(item.personOrVendor || item.title) || 'Devotee',
          donorPhone: sanitizePhone(item.phone),
          amount: Math.round(item.amount * 100) / 100,
          date: item.date,
          paymentMethod: item.paymentMethod,
          category: item.category || 'Vargani',
          purpose: item.purposeOrDescription || 'Ganeshotsav Seva',
          status: 'Completed',
          notes: item.sourceFileName
            ? `Added via Bappa's Assistant (${item.sourceFileName})`
            : "Added via Bappa's Assistant",
          recordedBy: authUser.name,
          createdAt: new Date().toISOString(),
        });
        counts.donation++;
      } else if (item.module === 'expense') {
        if (item.amount <= 0) continue;
        ensureFestivalYearExists(db, item.festivalYear);
        const autoApprove = perms.canApproveExpense || item.festivalYear < currentYear;
        db.expenses.unshift({
          id: nextId('exp'),
          title: item.title || 'Mandal Expense',
          festivalYear: item.festivalYear,
          amount: Math.round(item.amount * 100) / 100,
          date: item.date,
          category: item.category || 'General',
          description: item.purposeOrDescription || (item.sourceFileName ? `Imported from ${item.sourceFileName}` : ''),
          vendorName: sanitizePersonName(item.personOrVendor || '') || 'Vendor',
          vendorPhone: sanitizePhone(item.phone) || undefined,
          paymentMethod: item.paymentMethod,
          status: autoApprove ? 'Approved' : 'Pending',
          submittedBy: authUser.name,
          approvedBy: autoApprove ? authUser.name : undefined,
          approvedAt: autoApprove ? new Date().toISOString() : undefined,
          createdAt: new Date().toISOString(),
        });
        counts.expense++;
      } else if (item.module === 'member') {
        db.members.unshift({
          id: nextId('mem'),
          memberCode: generateNextMemberCode(db.members),
          name: sanitizePersonName(item.personOrVendor || item.title) || 'Member',
          phone: sanitizePhone(item.phone),
          email: '',
          address: '',
          role: sanitizePersonName(item.roleOrDesignation || 'Committee Member') || 'Committee Member',
          designation: item.purposeOrDescription || item.roleOrDesignation || 'Karyakarta',
          joiningDate: item.date,
          status: 'Active',
          notes: "Added via Bappa's Assistant",
          createdAt: new Date().toISOString(),
        });
        counts.member++;
      } else if (item.module === 'event') {
        const evType: EventType = VALID_EVENT_TYPES.includes(item.category as EventType)
          ? (item.category as EventType)
          : 'Cultural';
        db.events.unshift({
          id: nextId('evt'),
          name: item.title || 'Mandal Event',
          type: evType,
          date: item.date,
          startTime: item.startTime || '19:00',
          endTime: item.endTime || '21:00',
          venue: item.venue || db.settings.address || 'Main Mandap',
          description: item.purposeOrDescription || 'Ganeshotsav event',
          budget: Math.round(item.amount),
          actualSpend: 0,
          expectedAttendance: 200,
          actualAttendance: 0,
          coordinator: authUser.name,
          status: 'Upcoming',
          createdAt: new Date().toISOString(),
        });
        counts.event++;
      } else if (item.module === 'gallery') {
        if (!item.url || !isSafeMediaUrl(item.url)) continue;
        db.gallery.unshift({
          id: nextId('gal'),
          title: item.title || 'Gallery Media',
          mediaType: item.mediaType === 'video' ? 'video' : 'photo',
          url: item.url.trim(),
          year: item.festivalYear,
          eventName: item.category || `Ganeshotsav ${item.festivalYear}`,
          description: item.purposeOrDescription || '',
          uploadedBy: authUser.name,
          uploadedAt: new Date().toISOString(),
        });
        counts.gallery++;
      } else if (item.module === 'inventory') {
        const qty = Math.max(1, Math.round(item.quantity || 1));
        db.inventory.unshift({
          id: nextId('inv'),
          name: item.title || 'Inventory Item',
          category: item.category || 'General',
          quantity: qty,
          unit: item.unit || 'pcs',
          minStock: 1,
          ownership: VALID_INV_OWNERSHIP.includes(item.roleOrDesignation as OwnershipType)
            ? (item.roleOrDesignation as OwnershipType)
            : 'Owned',
          vendorOrOwner: item.personOrVendor || undefined,
          purchaseDate: item.date,
          cost: Math.round(item.amount || 0),
          condition: 'Good',
          location: item.location || 'Main Storage',
          notes: item.purposeOrDescription || "Added via Bappa's Assistant",
          history: [
            {
              id: nextId('ih'),
              date: item.date,
              action: 'Created',
              quantityDelta: qty,
              note: `Added ${qty} ${item.unit || 'pcs'} via Bappa's Assistant`,
              by: authUser.name,
            },
          ],
          createdAt: new Date().toISOString(),
        });
        counts.inventory++;
      } else if (item.module === 'task') {
        db.tasks.unshift({
          id: nextId('tsk'),
          title: item.title || 'Committee Task',
          description: item.purposeOrDescription || '',
          deadline: item.date,
          priority: VALID_TASK_PRIORITIES.includes(item.priority as TaskPriority) ? (item.priority as TaskPriority) : 'Medium',
          status: 'Pending',
          assigneeIds: [],
          category: item.category || 'General',
          notes: "Added via Bappa's Assistant",
          updates: [],
          createdBy: authUser.name,
          createdAt: new Date().toISOString(),
        });
        counts.task++;
      } else if (item.module === 'visitor') {
        db.visitors.unshift({
          id: nextId('vis'),
          date: item.date,
          dailyCount: Math.max(0, Math.round(item.dailyCount || 0)),
          vipName: item.personOrVendor && item.personOrVendor !== item.title ? item.personOrVendor : undefined,
          vipDesignation: item.roleOrDesignation || undefined,
          prasadDistributed: Math.max(0, Math.round(item.prasadDistributed || 0)),
          notes: item.purposeOrDescription || undefined,
          createdAt: new Date().toISOString(),
        });
        counts.visitor++;
      } else if (item.module === 'volunteer') {
        if (!item.phone) continue;
        db.volunteers.unshift({
          id: nextId('vol'),
          name: sanitizePersonName(item.personOrVendor || item.title) || 'Volunteer',
          phone: sanitizePhone(item.phone),
          email: '',
          ageGroup: '18-35',
          skills: item.skills || 'General Seva',
          availability: item.availability || 'Flexible',
          assignedDuty: item.roleOrDesignation || 'General Support',
          status: 'Active',
          joinedDate: item.date,
          createdAt: new Date().toISOString(),
        });
        counts.volunteer++;
      } else if (item.module === 'document') {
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
          uploadedBy: authUser.name,
          createdAt: new Date().toISOString(),
        });
        counts.document++;
      }
    }

    // Archive original file reference if provided
    if (plan.sourceFiles && plan.sourceFiles.length > 0 && perms.canManageDocuments) {
      for (const sf of plan.sourceFiles) {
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
            notes: `Original uploaded file processed by ${authUser.name}`,
            uploadedBy: authUser.name,
            createdAt: new Date().toISOString(),
          });
        }
      }
    }

    const total = Object.values(counts).reduce((s, n) => s + n, 0);
    if (total === 0) {
      const msg =
        skippedUnauthorized > 0
          ? `Permission denied: your role (${authUser.role}) cannot add these records.`
          : 'No new records were added (all records were already present or invalid).';
      plan.status = 'failed';
      plan.executionSummary = msg;
      return {
        ok: false,
        statusCode: skippedUnauthorized > 0 ? 403 : 200,
        summary: msg,
        affectedCount: 0,
        skippedDuplicates,
        skippedUnauthorized,
      };
    }

    const parts: string[] = [];
    if (counts.donation) parts.push(`${counts.donation} donation(s)`);
    if (counts.expense) parts.push(`${counts.expense} expense(s)`);
    if (counts.member) parts.push(`${counts.member} member(s)`);
    if (counts.event) parts.push(`${counts.event} event(s)`);
    if (counts.gallery) parts.push(`${counts.gallery} gallery item(s)`);
    if (counts.document) parts.push(`${counts.document} document(s)`);
    if (counts.inventory) parts.push(`${counts.inventory} inventory item(s)`);
    if (counts.task) parts.push(`${counts.task} task(s)`);
    if (counts.visitor) parts.push(`${counts.visitor} visitor log(s)`);
    if (counts.volunteer) parts.push(`${counts.volunteer} volunteer(s)`);
    const summary = `Successfully saved ${parts.join(', ')}${skippedDuplicates ? ` (${skippedDuplicates} duplicate(s) skipped)` : ''}.`;

    appendAuditLog(db, {
      actorName: authUser.name,
      actorRole: authUser.role,
      action: 'CREATE',
      module: "Bappa's Assistant",
      summary,
    });

    plan.status = 'executed';
    plan.executionSummary = summary;
    plan.executedAt = new Date().toISOString();
    return { ok: true, statusCode: 201, summary, affectedCount: total, skippedDuplicates, skippedUnauthorized };
  }

  // ---- 2. UPDATE / BULK_UPDATE ----
  if (plan.operation === 'update' || plan.operation === 'bulk_update') {
    const entries: Array<{ id: string; module: AiRecordModule; patch: Record<string, string | number> }> =
      plan.perRecordUpdates && plan.perRecordUpdates.length > 0
        ? plan.perRecordUpdates
        : plan.targetIds.map((id) => ({
            id,
            module: plan.module === 'mixed' ? 'donation' : plan.module,
            patch: plan.updatePatch || {},
          }));

    let updatedCount = 0;
    let skippedUnauthorized = 0;

    for (const entry of entries) {
      if (!canExecuteForModule(perms, entry.module, 'update')) {
        skippedUnauthorized++;
        continue;
      }
      const p = entry.patch;

      if (entry.module === 'donation') {
        const rec = db.donations.find((d) => d.id === entry.id);
        if (!rec) continue;
        if (typeof p.amount === 'number' && p.amount > 0) rec.amount = Math.round(p.amount * 100) / 100;
        if (typeof p.paymentMethod === 'string') {
          const pm = normalizePaymentMethod(p.paymentMethod);
          if (pm) rec.paymentMethod = pm;
        }
        if (p.status === 'Completed' || p.status === 'Pending') {
          rec.status = p.status as DonationStatus;
        }
        if (typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date)) rec.date = p.date;
        if (typeof p.festivalYear === 'number' && p.festivalYear >= 1980 && p.festivalYear <= 2100) {
          rec.festivalYear = p.festivalYear;
          ensureFestivalYearExists(db, p.festivalYear);
        }
        if (typeof p.name === 'string' && p.name.trim()) rec.donorName = sanitizePersonName(p.name) || rec.donorName;
        if (typeof p.phone === 'string') rec.donorPhone = sanitizePhone(p.phone);
        if (typeof p.notes === 'string') rec.notes = p.notes;
        updatedCount++;
      } else if (entry.module === 'expense') {
        const rec = db.expenses.find((e) => e.id === entry.id);
        if (!rec) continue;
        if (typeof p.amount === 'number' && p.amount > 0) rec.amount = Math.round(p.amount * 100) / 100;
        if (typeof p.paymentMethod === 'string') {
          const pm = normalizePaymentMethod(p.paymentMethod);
          if (pm) rec.paymentMethod = pm;
        }
        if (p.status === 'Approved' || p.status === 'Pending' || p.status === 'Rejected') {
          if (p.status === 'Approved' || p.status === 'Rejected') {
            if (perms.canApproveExpense) {
              rec.status = p.status as ExpenseStatus;
              rec.approvedBy = authUser.name;
              rec.approvedAt = new Date().toISOString();
            }
          } else {
            rec.status = 'Pending';
          }
        }
        if (typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date)) rec.date = p.date;
        if (typeof p.festivalYear === 'number' && p.festivalYear >= 1980 && p.festivalYear <= 2100) {
          rec.festivalYear = p.festivalYear;
          ensureFestivalYearExists(db, p.festivalYear);
        }
        if (typeof p.title === 'string' && p.title.trim()) rec.title = p.title.trim();
        if (typeof p.vendorName === 'string' && p.vendorName.trim()) rec.vendorName = sanitizePersonName(p.vendorName) || rec.vendorName;
        if (typeof p.notes === 'string') rec.description = p.notes;
        updatedCount++;
      } else if (entry.module === 'member') {
        const rec = db.members.find((m) => m.id === entry.id);
        if (!rec) continue;
        if (typeof p.name === 'string' && p.name.trim()) rec.name = sanitizePersonName(p.name) || rec.name;
        if (typeof p.phone === 'string') rec.phone = sanitizePhone(p.phone);
        if (typeof p.role === 'string' && p.role.trim()) rec.role = p.role.trim();
        if (typeof p.designation === 'string' && p.designation.trim()) rec.designation = p.designation.trim();
        if (p.status === 'Active' || p.status === 'Inactive' || p.status === 'Honorary') {
          rec.status = p.status as MembershipStatus;
        }
        updatedCount++;
      } else if (entry.module === 'event') {
        const rec = db.events.find((ev) => ev.id === entry.id);
        if (!rec) continue;
        if (typeof p.title === 'string' && p.title.trim()) rec.name = p.title.trim();
        if (typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date)) rec.date = p.date;
        if (typeof p.venue === 'string' && p.venue.trim()) rec.venue = p.venue.trim();
        if (typeof p.eventType === 'string' && VALID_EVENT_TYPES.includes(p.eventType as EventType)) {
          rec.type = p.eventType as EventType;
        }
        if (typeof p.amount === 'number' && p.amount >= 0) rec.budget = Math.round(p.amount);
        if (p.status === 'Upcoming' || p.status === 'Ongoing' || p.status === 'Completed' || p.status === 'Cancelled') {
          rec.status = p.status;
        }
        updatedCount++;
      } else if (entry.module === 'gallery') {
        const rec = db.gallery.find((g) => g.id === entry.id);
        if (!rec) continue;
        if (typeof p.title === 'string' && p.title.trim()) rec.title = p.title.trim();
        if (typeof p.festivalYear === 'number' && p.festivalYear >= 1980 && p.festivalYear <= 2100) rec.year = p.festivalYear;
        if (typeof p.url === 'string' && isSafeMediaUrl(p.url)) rec.url = p.url.trim();
        if (typeof p.notes === 'string') rec.description = p.notes;
        updatedCount++;
      } else if (entry.module === 'inventory') {
        const rec = db.inventory.find((it) => it.id === entry.id);
        if (!rec) continue;
        if (typeof (p.title ?? p.name) === 'string' && String(p.title ?? p.name).trim()) rec.name = String(p.title ?? p.name).trim();
        if (typeof p.quantity === 'number' && p.quantity >= 0) rec.quantity = Math.round(p.quantity);
        if (typeof p.location === 'string' && p.location.trim()) rec.location = p.location.trim();
        if (typeof p.amount === 'number' && p.amount >= 0) rec.cost = Math.round(p.amount);
        if (typeof p.status === 'string' && VALID_INV_CONDITIONS.includes(p.status as AssetCondition)) {
          rec.condition = p.status as AssetCondition;
        }
        updatedCount++;
      } else if (entry.module === 'task') {
        const rec = db.tasks.find((t) => t.id === entry.id);
        if (!rec) continue;
        if (typeof p.title === 'string' && p.title.trim()) rec.title = p.title.trim();
        if (typeof p.status === 'string' && VALID_TASK_STATUSES.includes(p.status as TaskStatus)) rec.status = p.status as TaskStatus;
        if (typeof p.priority === 'string' && VALID_TASK_PRIORITIES.includes(p.priority as TaskPriority)) rec.priority = p.priority as TaskPriority;
        if (typeof (p.deadline ?? p.date) === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(String(p.deadline ?? p.date))) {
          rec.deadline = String(p.deadline ?? p.date);
        }
        updatedCount++;
      } else if (entry.module === 'visitor') {
        const rec = db.visitors.find((v) => v.id === entry.id);
        if (!rec) continue;
        if (typeof p.dailyCount === 'number' && p.dailyCount >= 0) rec.dailyCount = Math.round(p.dailyCount);
        if (typeof p.prasadDistributed === 'number' && p.prasadDistributed >= 0) rec.prasadDistributed = Math.round(p.prasadDistributed);
        if (typeof p.notes === 'string') rec.notes = p.notes;
        updatedCount++;
      } else if (entry.module === 'volunteer') {
        const rec = db.volunteers.find((vol) => vol.id === entry.id);
        if (!rec) continue;
        if (typeof p.name === 'string' && p.name.trim()) rec.name = sanitizePersonName(p.name) || rec.name;
        if (typeof p.phone === 'string') rec.phone = sanitizePhone(p.phone) || rec.phone;
        if (typeof (p.assignedDuty ?? p.designation) === 'string' && String(p.assignedDuty ?? p.designation).trim()) {
          rec.assignedDuty = String(p.assignedDuty ?? p.designation).trim();
        }
        if (typeof p.status === 'string' && VALID_VOLUNTEER_STATUSES.includes(p.status as VolunteerStatus)) {
          rec.status = p.status as VolunteerStatus;
        }
        updatedCount++;
      } else if (entry.module === 'document') {
        const rec = db.documents.find((doc) => doc.id === entry.id);
        if (!rec) continue;
        if (typeof p.title === 'string' && p.title.trim()) rec.title = p.title.trim();
        if (typeof p.festivalYear === 'number' && p.festivalYear >= 1980 && p.festivalYear <= 2100) {
          rec.year = p.festivalYear;
        }
        updatedCount++;
      }
    }

    if (updatedCount === 0) {
      const msg =
        skippedUnauthorized > 0
          ? `Permission denied: your role (${authUser.role}) cannot update these records.`
          : 'No matching records remained in the database to update.';
      plan.status = 'failed';
      plan.executionSummary = msg;
      return {
        ok: false,
        statusCode: skippedUnauthorized > 0 ? 403 : 404,
        summary: msg,
        affectedCount: 0,
        skippedDuplicates: 0,
        skippedUnauthorized,
      };
    }

    const summary = `Successfully updated ${updatedCount} ${moduleDisplayName(plan.module).toLowerCase()} record(s).`;
    appendAuditLog(db, {
      actorName: authUser.name,
      actorRole: authUser.role,
      action: 'UPDATE',
      module: "Bappa's Assistant",
      summary: `${summary}${plan.criteriaSummary ? ` (${plan.criteriaSummary})` : ''}`,
    });

    plan.status = 'executed';
    plan.executionSummary = summary;
    plan.executedAt = new Date().toISOString();
    return { ok: true, statusCode: 200, summary, affectedCount: updatedCount, skippedDuplicates: 0, skippedUnauthorized };
  }

  // ---- 3. DELETE / BULK_DELETE ----
  const idSet = new Set(plan.targetIds);
  const modulesToCheck: AiRecordModule[] =
    plan.module === 'mixed'
      ? VALID_MODULES
      : [plan.module];

  let deletedCount = 0;
  let skippedUnauthorized = 0;
  const allDeletedIds: string[] = [];
  const deletedMemberIds: string[] = [];
  const deletedChecks: Partial<Record<RecordCollectionKey, string[]>> = {};
  const tombstones: TombstoneRecordDescriptor[] = [];

  for (const mod of modulesToCheck) {
    if (mod === 'donation') {
      const matched = db.donations.filter((d) => idSet.has(d.id));
      if (matched.length === 0) continue;
      if (!canExecuteForModule(perms, mod, 'delete')) {
        skippedUnauthorized += matched.length;
        continue;
      }
      const ids = matched.map((d) => d.id);
      tombstones.push(
        ...matched.map((d) => ({
          id: d.id,
          module: 'donation' as const,
          festivalYear: d.festivalYear,
          title: d.donorName,
          personOrVendor: d.donorName,
          amount: d.amount,
          date: d.date,
          referenceNo: d.receiptNo,
        })),
      );
      db.donations = db.donations.filter((d) => !idSet.has(d.id));
      deletedChecks.donations = ids;
      allDeletedIds.push(...ids);
      deletedCount += matched.length;
    } else if (mod === 'expense') {
      const matched = db.expenses.filter((e) => idSet.has(e.id));
      if (matched.length === 0) continue;
      if (!canExecuteForModule(perms, mod, 'delete')) {
        skippedUnauthorized += matched.length;
        continue;
      }
      const ids = matched.map((e) => e.id);
      tombstones.push(
        ...matched.map((e) => ({
          id: e.id,
          module: 'expense' as const,
          festivalYear: e.festivalYear,
          title: e.title,
          personOrVendor: e.vendorName,
          amount: e.amount,
          date: e.date,
        })),
      );
      db.expenses = db.expenses.filter((e) => !idSet.has(e.id));
      deletedChecks.expenses = ids;
      allDeletedIds.push(...ids);
      deletedCount += matched.length;
    } else if (mod === 'member') {
      const matched = db.members.filter((m) => idSet.has(m.id));
      if (matched.length === 0) continue;
      if (!canExecuteForModule(perms, mod, 'delete')) {
        skippedUnauthorized += matched.length;
        continue;
      }
      const ids = matched.map((m) => m.id);
      tombstones.push(
        ...matched.map((m) => ({
          id: m.id,
          module: 'member' as const,
          title: m.name,
          personOrVendor: m.name,
          date: m.joiningDate,
          referenceNo: m.memberCode,
        })),
      );
      db.members = db.members.filter((m) => !idSet.has(m.id));
      deletedChecks.members = ids;
      deletedMemberIds.push(...ids);
      allDeletedIds.push(...ids);
      deletedCount += matched.length;
    } else if (mod === 'event') {
      const matched = db.events.filter((ev) => idSet.has(ev.id));
      if (matched.length === 0) continue;
      if (!canExecuteForModule(perms, mod, 'delete')) {
        skippedUnauthorized += matched.length;
        continue;
      }
      const ids = matched.map((ev) => ev.id);
      tombstones.push(
        ...matched.map((ev) => ({
          id: ev.id,
          module: 'event' as const,
          title: ev.name,
          date: ev.date,
        })),
      );
      db.events = db.events.filter((ev) => !idSet.has(ev.id));
      deletedChecks.events = ids;
      allDeletedIds.push(...ids);
      deletedCount += matched.length;
    } else if (mod === 'gallery') {
      const matched = db.gallery.filter((g) => idSet.has(g.id));
      if (matched.length === 0) continue;
      if (!canExecuteForModule(perms, mod, 'delete')) {
        skippedUnauthorized += matched.length;
        continue;
      }
      const ids = matched.map((g) => g.id);
      tombstones.push(
        ...matched.map((g) => ({
          id: g.id,
          module: 'gallery' as const,
          festivalYear: g.year,
          title: g.title,
          date: g.uploadedAt ? g.uploadedAt.slice(0, 10) : undefined,
        })),
      );
      db.gallery = db.gallery.filter((g) => !idSet.has(g.id));
      deletedChecks.gallery = ids;
      allDeletedIds.push(...ids);
      deletedCount += matched.length;
    } else if (mod === 'inventory') {
      const matched = db.inventory.filter((it) => idSet.has(it.id));
      if (matched.length === 0) continue;
      if (!canExecuteForModule(perms, mod, 'delete')) {
        skippedUnauthorized += matched.length;
        continue;
      }
      const ids = matched.map((it) => it.id);
      tombstones.push(
        ...matched.map((it) => ({
          id: it.id,
          module: 'inventory' as const,
          title: it.name,
          date: it.purchaseDate,
        })),
      );
      db.inventory = db.inventory.filter((it) => !idSet.has(it.id));
      deletedChecks.inventory = ids;
      allDeletedIds.push(...ids);
      deletedCount += matched.length;
    } else if (mod === 'task') {
      const matched = db.tasks.filter((t) => idSet.has(t.id));
      if (matched.length === 0) continue;
      if (!canExecuteForModule(perms, mod, 'delete')) {
        skippedUnauthorized += matched.length;
        continue;
      }
      const ids = matched.map((t) => t.id);
      tombstones.push(
        ...matched.map((t) => ({
          id: t.id,
          module: 'task' as const,
          title: t.title,
          date: t.deadline,
        })),
      );
      db.tasks = db.tasks.filter((t) => !idSet.has(t.id));
      deletedChecks.tasks = ids;
      allDeletedIds.push(...ids);
      deletedCount += matched.length;
    } else if (mod === 'visitor') {
      const matched = db.visitors.filter((v) => idSet.has(v.id));
      if (matched.length === 0) continue;
      if (!canExecuteForModule(perms, mod, 'delete')) {
        skippedUnauthorized += matched.length;
        continue;
      }
      const ids = matched.map((v) => v.id);
      tombstones.push(
        ...matched.map((v) => ({
          id: v.id,
          module: 'visitor' as const,
          title: v.date,
          amount: v.dailyCount,
          date: v.date,
        })),
      );
      db.visitors = db.visitors.filter((v) => !idSet.has(v.id));
      deletedChecks.visitors = ids;
      allDeletedIds.push(...ids);
      deletedCount += matched.length;
    } else if (mod === 'volunteer') {
      const matched = db.volunteers.filter((vol) => idSet.has(vol.id));
      if (matched.length === 0) continue;
      if (!canExecuteForModule(perms, mod, 'delete')) {
        skippedUnauthorized += matched.length;
        continue;
      }
      const ids = matched.map((vol) => vol.id);
      tombstones.push(
        ...matched.map((vol) => ({
          id: vol.id,
          module: 'volunteer' as const,
          title: vol.name,
          personOrVendor: vol.name,
        })),
      );
      db.volunteers = db.volunteers.filter((vol) => !idSet.has(vol.id));
      deletedChecks.volunteers = ids;
      allDeletedIds.push(...ids);
      deletedCount += matched.length;
    } else if (mod === 'document') {
      const matched = db.documents.filter((doc) => idSet.has(doc.id));
      if (matched.length === 0) continue;
      if (!canExecuteForModule(perms, mod, 'delete')) {
        skippedUnauthorized += matched.length;
        continue;
      }
      const ids = matched.map((doc) => doc.id);
      tombstones.push(
        ...matched.map((doc) => ({
          id: doc.id,
          module: 'document' as const,
          festivalYear: doc.year,
          title: doc.title,
          personOrVendor: doc.issuedBy,
          date: doc.issueDate,
          referenceNo: doc.documentNo,
        })),
      );
      db.documents = db.documents.filter((doc) => !idSet.has(doc.id));
      deletedChecks.documents = ids;
      allDeletedIds.push(...ids);
      deletedCount += matched.length;
    }
  }

  if (deletedCount === 0) {
    const msg =
      skippedUnauthorized > 0
        ? `Permission denied: your role (${authUser.role}) cannot delete ${moduleDisplayName(plan.module)}.`
        : 'No matching records remained in the database to delete.';
    plan.status = 'failed';
    plan.executionSummary = msg;
    return {
      ok: false,
      statusCode: skippedUnauthorized > 0 ? 403 : 404,
      summary: msg,
      affectedCount: 0,
      skippedDuplicates: 0,
      skippedUnauthorized,
    };
  }

  // Record non-PII deletion tombstones so old backups/imports can never resurrect deleted records
  recordDeletionTombstones(db, tombstones);

  // Clean up dangling references (donations.memberId, tasks.assigneeIds, stale AI pending plans)
  cleanupDeletedRecordReferences(db, allDeletedIds, deletedMemberIds);

  // If a bulk delete emptied all donations & expenses, also clear empty historical years so no phantom opening balance remains
  if (
    plan.operation === 'bulk_delete' &&
    db.donations.length === 0 &&
    db.expenses.length === 0
  ) {
    db.festivalYears = [
      {
        year: currentYear,
        openingBalance: 0,
        useAutoCarryForward: true,
        notes: `Ganeshotsav ${currentYear} financial year`,
        createdAt: new Date().toISOString(),
      },
    ];
    if (plan.module === 'mixed') {
      db.events = [];
      db.inventory = [];
      db.tasks = [];
      db.visitors = [];
      db.volunteers = [];
    }
  }

  const summary = `Permanently deleted ${deletedCount} ${moduleDisplayName(plan.module).toLowerCase()} record(s) from the database.`;
  appendAuditLog(db, {
    actorName: authUser.name,
    actorRole: authUser.role,
    action: 'DELETE',
    module: "Bappa's Assistant",
    summary: `${summary}${plan.criteriaSummary ? ` (${plan.criteriaSummary})` : ''}`,
  });

  plan.status = 'executed';
  plan.executionSummary = summary;
  plan.executedAt = new Date().toISOString();
  return {
    ok: true,
    statusCode: 200,
    summary,
    affectedCount: deletedCount,
    skippedDuplicates: 0,
    skippedUnauthorized,
    deletedChecks,
  };
}
