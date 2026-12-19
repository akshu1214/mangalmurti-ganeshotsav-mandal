/**
 * Smart Form Validation & Data Accuracy Utilities (English, Marathi & Hindi).
 * Shared across manual forms, Bappa's Assistant chat entries, and PDF/Word/Excel imports.
 */

export type ValidationLang = 'en' | 'mr' | 'hi';

const DIGIT_REGEX = /\d/;
const LETTER_REGEX = /[A-Za-z\u0900-\u097F]/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

function pickMsg(lang: ValidationLang, en: string, mr: string, hi: string): string {
  if (lang === 'mr') return mr;
  if (lang === 'hi') return hi;
  return en;
}

/**
 * Normalizes a phone string into its 10-digit Indian mobile number if +91 / 91 / 0 prefix is present.
 */
export function extractIndianMobileDigits(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

/**
 * Strips numbers and invalid symbols from person/designation names while preserving
 * English, Marathi, and Hindi Devanagari letters, spaces, dots (initials like "A. B. Patil"), hyphens, and apostrophes.
 */
export function sanitizeNameInput(value: string, allowAmpersand = false): string {
  const disallowed = allowAmpersand
    ? /[^A-Za-z\u0900-\u097F\s.'&-]/g
    : /[^A-Za-z\u0900-\u097F\s.'-]/g;
  return value.replace(disallowed, '').replace(/\s{2,}/g, ' ');
}

/**
 * Keeps only digits for Indian mobile input (up to 10 digits, or +91 prefix).
 */
export function sanitizePhoneInput(value: string): string {
  const trimmed = value.trimStart();
  if (trimmed.startsWith('+')) {
    const digits = trimmed.replace(/\D/g, '').slice(0, 12);
    return `+${digits}`;
  }
  return value.replace(/\D/g, '').slice(0, 10);
}

/**
 * Strips letters and invalid symbols from numeric/monetary amounts while allowing up to 2 decimal places.
 */
export function sanitizeNumberInput(value: string, maxDigits = 10, allowDecimals = true): string {
  if (!allowDecimals) {
    return value.replace(/[^0-9]/g, '').slice(0, maxDigits);
  }
  const cleaned = value.replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  const whole = (parts[0] || '').slice(0, maxDigits);
  if (parts.length === 1) return whole;
  const frac = parts.slice(1).join('').slice(0, 2);
  return `${whole}.${frac}`;
}

/**
 * Formats a YYYY-MM-DD date string into consistent Indian DD/MM/YYYY format.
 */
export function formatIndianDate(ymd: string | undefined): string {
  if (!ymd) return '—';
  const clean = ymd.includes('T') ? ymd.slice(0, 10) : ymd.trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return ymd;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * 1. Name Validation:
 * - Letters (English, Marathi, Hindi), spaces, initials ("A. B. Patil"), hyphens, apostrophes only.
 * - Rejects digits and special symbols.
 */
export function validateName(
  value: string,
  label = 'Name',
  options: { required?: boolean; allowAmpersand?: boolean; lang?: ValidationLang } = {},
): string | null {
  const { required = true, allowAmpersand = false, lang = 'en' } = options;
  const trimmed = value.trim();
  if (!trimmed) {
    return required
      ? pickMsg(lang, `${label} is required.`, `${label} आवश्यक आहे.`, `${label} आवश्यक है।`)
      : null;
  }
  if (DIGIT_REGEX.test(trimmed)) {
    return pickMsg(
      lang,
      `${label} cannot contain numbers.`,
      `${label} मध्ये अंक (संख्या) वापरू नका.`,
      `${label} में संख्याएँ नहीं हो सकतीं।`,
    );
  }
  const allowedPattern = allowAmpersand
    ? /^[A-Za-z\u0900-\u097F\s.'&-]+$/
    : /^[A-Za-z\u0900-\u097F\s.'-]+$/;
  if (!allowedPattern.test(trimmed)) {
    return pickMsg(
      lang,
      `${label} must contain letters, spaces, or initials only (e.g. A. B. Patil).`,
      `${label} मध्ये फक्त अक्षरे, स्पेस किंवा आद्याक्षरे (उदा. A. B. Patil) वापरा.`,
      `${label} में केवल अक्षर, स्पेस या आद्याक्षर (जैसे A. B. Patil) लिखें।`,
    );
  }
  const letterCount = (trimmed.match(/[A-Za-z\u0900-\u097F]/g) || []).length;
  if (letterCount < 2) {
    return pickMsg(
      lang,
      `${label} must have at least 2 letters.`,
      `${label} मध्ये किमान २ अक्षरे असणे आवश्यक आहे.`,
      `${label} में कम से कम 2 अक्षर होने चाहिए।`,
    );
  }
  return null;
}

/**
 * 2. Indian Mobile Number Validation:
 * - Digits only (optional +91 prefix), strictly 10 digits starting with 6, 7, 8, or 9.
 */
export function validatePhone(
  value: string,
  required = true,
  lang: ValidationLang = 'en',
): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return required
      ? pickMsg(lang, 'Mobile number is required.', 'मोबाईल क्रमांक आवश्यक आहे.', 'मोबाइल नंबर आवश्यक है।')
      : null;
  }
  if (LETTER_REGEX.test(trimmed)) {
    return pickMsg(
      lang,
      'Mobile number cannot contain letters.',
      'मोबाईल क्रमांकामध्ये अक्षरे वापरू नका.',
      'मोबाइल नंबर में अक्षर नहीं हो सकते।',
    );
  }
  if (!/^[0-9+\-\s]+$/.test(trimmed)) {
    return pickMsg(
      lang,
      'Mobile number must contain digits only.',
      'मोबाईल क्रमांकामध्ये फक्त अंक वापरा.',
      'मोबाइल नंबर में केवल अंक होने चाहिए।',
    );
  }
  const tenDigits = extractIndianMobileDigits(trimmed);
  if (tenDigits.length !== 10) {
    return pickMsg(
      lang,
      'Enter a valid 10-digit Indian mobile number.',
      'कृपया अचूक १० अंकी भारतीय मोबाईल क्रमांक टाका.',
      'कृपया सही 10 अंकों का भारतीय मोबाइल नंबर दर्ज करें।',
    );
  }
  if (!INDIAN_MOBILE_REGEX.test(tenDigits)) {
    return pickMsg(
      lang,
      'Indian mobile number must start with 6, 7, 8, or 9.',
      'भारतीय मोबाईल क्रमांक 6, 7, 8 किंवा 9 ने सुरू झाला पाहिजे.',
      'भारतीय मोबाइल नंबर 6, 7, 8 या 9 से शुरू होना चाहिए।',
    );
  }
  return null;
}

/**
 * 3. Amount Validation:
 * - Positive numeric value up to 2 decimal places. Rejects zero, negative, letters, and symbols.
 */
export function validateAmount(
  value: string | number,
  label = 'Amount',
  lang: ValidationLang = 'en',
): string | null {
  const raw = String(value).trim();
  if (!raw) {
    return pickMsg(lang, `${label} is required.`, `${label} आवश्यक आहे.`, `${label} आवश्यक है।`);
  }
  if (LETTER_REGEX.test(raw)) {
    return pickMsg(
      lang,
      `${label} must contain numbers only (no letters).`,
      `${label} मध्ये फक्त अंक टाका (अक्षरे नको).`,
      `${label} में केवल संख्याएँ लिखें (अक्षर नहीं)।`,
    );
  }
  if (raw.startsWith('-')) {
    return pickMsg(
      lang,
      `${label} cannot be negative.`,
      `${label} ऋण (negative) असू शकत नाही.`,
      `${label} ऋणात्मक (negative) नहीं हो सकता।`,
    );
  }
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    return pickMsg(
      lang,
      `${label} must be a valid amount with up to 2 decimal places.`,
      `${label} वैध रक्कम असावी (कमाल २ दशांश स्थानांपर्यंत).`,
      `${label} एक वैध राशि होनी चाहिए (अधिकतम 2 दशमलव स्थान)।`,
    );
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    return pickMsg(
      lang,
      `${label} must be greater than ₹0.`,
      `${label} ₹० पेक्षा जास्त असणे आवश्यक आहे.`,
      `${label} ₹0 से अधिक होना चाहिए।`,
    );
  }
  if (num > 100_000_000) {
    return pickMsg(
      lang,
      `${label} exceeds the maximum allowed limit.`,
      `${label} कमाल मर्यादेपेक्षा जास्त आहे.`,
      `${label} अधिकतम सीमा से अधिक है।`,
    );
  }
  return null;
}

/**
 * 4. Date Validation:
 * - Valid real calendar YYYY-MM-DD date; rejects future dates for historical records unless permitted.
 */
export function validateDate(
  value: string,
  required = true,
  options: { allowFuture?: boolean; lang?: ValidationLang } = {},
): string | null {
  const { allowFuture = false, lang = 'en' } = options;
  const trimmed = value.trim();
  if (!trimmed) {
    return required
      ? pickMsg(lang, 'Date is required.', 'तारीख आवश्यक आहे.', 'तारीख आवश्यक है।')
      : null;
  }
  if (!DATE_REGEX.test(trimmed)) {
    return pickMsg(
      lang,
      'Select a valid date (DD/MM/YYYY).',
      'कृपया वैध तारीख निवडा (DD/MM/YYYY).',
      'कृपया सही तारीख चुनें (DD/MM/YYYY)।',
    );
  }
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return pickMsg(
      lang,
      'Invalid calendar date.',
      'अवैध तारीख आहे.',
      'अमान्य कैलेंडर तिथि।',
    );
  }
  if (!allowFuture) {
    const today = new Date().toISOString().slice(0, 10);
    if (trimmed > today) {
      return pickMsg(
        lang,
        'Future date is not allowed for completed transactions.',
        'भविष्यातील तारीख व्यवहारासाठी ग्राह्य नाही.',
        'पूर्ण लेनदेन के लिए भविष्य की तिथि मान्य नहीं है।',
      );
    }
  }
  return null;
}

/**
 * 5. Receipt Number Validation (format + optional duplicate check).
 */
export function validateReceiptNo(
  value: string,
  existingReceipts: string[] = [],
  options: { required?: boolean; lang?: ValidationLang } = {},
): string | null {
  const { required = false, lang = 'en' } = options;
  const trimmed = value.trim();
  if (!trimmed) {
    return required
      ? pickMsg(lang, 'Receipt number is required.', 'पावती क्रमांक आवश्यक आहे.', 'रसीद संख्या आवश्यक है।')
      : null;
  }
  if (!/^[A-Za-z0-9\-/]{2,40}$/.test(trimmed)) {
    return pickMsg(
      lang,
      'Receipt number may only use letters, digits, - or /.',
      'पावती क्रमांकात फक्त अक्षरे, अंक, - किंवा / वापरा.',
      'रसीद संख्या में केवल अक्षर, अंक, - या / का उपयोग करें।',
    );
  }
  const lower = trimmed.toLowerCase();
  if (existingReceipts.some((r) => r.trim().toLowerCase() === lower)) {
    return pickMsg(
      lang,
      `Receipt number "${trimmed}" already exists.`,
      `पावती क्रमांक "${trimmed}" आधीच नोंदवलेला आहे.`,
      `रसीद संख्या "${trimmed}" पहले से मौजूद है।`,
    );
  }
  return null;
}

/**
 * 6. Expense Category Validation (supports custom English, Marathi, Hindi names).
 */
export function validateCategoryName(
  value: string,
  existingCategories: string[] = [],
  options: { checkDuplicate?: boolean; lang?: ValidationLang } = {},
): string | null {
  const { checkDuplicate = false, lang = 'en' } = options;
  const trimmed = value.trim();
  if (!trimmed) {
    return pickMsg(
      lang,
      'Category name is required.',
      'खर्च प्रकार (Category) आवश्यक आहे.',
      'व्यय श्रेणी का नाम आवश्यक है।',
    );
  }
  if (!LETTER_REGEX.test(trimmed) || trimmed.length < 2) {
    return pickMsg(
      lang,
      'Enter a meaningful category name (English, Marathi, or Hindi).',
      'अर्थपूर्ण श्रेणीचे नाव टाका (मराठी, हिंदी किंवा इंग्रजी).',
      'एक सार्थक श्रेणी नाम दर्ज करें (मराठी, हिंदी या अंग्रेजी)।',
    );
  }
  if (checkDuplicate) {
    const lower = trimmed.toLowerCase();
    if (existingCategories.some((c) => c.trim().toLowerCase() === lower)) {
      return pickMsg(
        lang,
        `Category "${trimmed}" already exists.`,
        `"${trimmed}" ही श्रेणी आधीच अस्तित्वात आहे.`,
        `श्रेणी "${trimmed}" पहले से मौजूद है।`,
      );
    }
  }
  return null;
}

/**
 * Validates a 4-digit year.
 */
export function validateYear(value: string | number, lang: ValidationLang = 'en'): string | null {
  const raw = String(value).trim();
  if (!/^\d{4}$/.test(raw)) {
    return pickMsg(
      lang,
      'Enter a valid 4-digit year (numbers only).',
      'वैध ४ अंकी वर्ष टाका.',
      'मान्य 4 अंकों का वर्ष दर्ज करें।',
    );
  }
  const num = Number(raw);
  if (num < 1980 || num > 2100) {
    return pickMsg(
      lang,
      'Year must be between 1980 and 2100.',
      'वर्ष 1980 ते 2100 दरम्यान असावे.',
      'वर्ष 1980 और 2100 के बीच होना चाहिए।',
    );
  }
  return null;
}

/**
 * Validates an email address.
 */
export function validateEmail(
  value: string,
  required = true,
  lang: ValidationLang = 'en',
): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return required
      ? pickMsg(lang, 'Email address is required.', 'ईमेल पत्ता आवश्यक आहे.', 'ईमेल पता आवश्यक है।')
      : null;
  }
  if (!EMAIL_REGEX.test(trimmed)) {
    return pickMsg(
      lang,
      'Enter a valid email address (e.g. name@example.in).',
      'वैध ईमेल पत्ता टाका (उदा. name@example.in).',
      'मान्य ईमेल पता दर्ज करें (उदा. name@example.in)।',
    );
  }
  return null;
}

/**
 * Validates descriptive text fields (title, responsibility, purpose, address).
 */
export function validateRequiredText(
  value: string,
  label: string,
  minLength = 2,
  lang: ValidationLang = 'en',
): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return pickMsg(lang, `${label} is required.`, `${label} आवश्यक आहे.`, `${label} आवश्यक है।`);
  }
  if (trimmed.length < minLength) {
    return pickMsg(
      lang,
      `${label} must be at least ${minLength} characters.`,
      `${label} किमान ${minLength} अक्षरांचे असावे.`,
      `${label} कम से कम ${minLength} अक्षरों का होना चाहिए।`,
    );
  }
  return null;
}

export interface RowValidationIssue {
  field: string;
  originalValue: string;
  reason: string;
}

/**
 * Validates an extracted import row (PDF, Word, Excel, CSV, or Chatbot draft)
 * without ever discarding original values.
 */
export function validateExtractedRecord(
  row: {
    module:
      | 'donation'
      | 'expense'
      | 'member'
      | 'event'
      | 'gallery'
      | 'document'
      | 'inventory'
      | 'task'
      | 'visitor'
      | 'volunteer';
    title: string;
    personOrVendor: string;
    phone: string;
    amount: number;
    date: string;
    referenceNo?: string;
    isDuplicate?: boolean;
  },
  lang: ValidationLang = 'en',
): {
  status: 'valid' | 'invalid' | 'duplicate' | 'incomplete';
  issues: RowValidationIssue[];
} {
  const issues: RowValidationIssue[] = [];

  if (row.module === 'donation') {
    const nameErr = validateName(row.personOrVendor || row.title, 'Donor name', {
      required: true,
      allowAmpersand: true,
      lang,
    });
    if (nameErr) {
      issues.push({
        field: 'Donor Name',
        originalValue: row.personOrVendor || row.title || '(empty)',
        reason: nameErr,
      });
    }
    const amtErr = validateAmount(row.amount, 'Amount', lang);
    if (amtErr) {
      issues.push({ field: 'Amount', originalValue: String(row.amount), reason: amtErr });
    }
    if (row.phone) {
      const phoneErr = validatePhone(row.phone, false, lang);
      if (phoneErr) {
        issues.push({ field: 'Mobile', originalValue: row.phone, reason: phoneErr });
      }
    }
    const dateErr = validateDate(row.date, true, { allowFuture: true, lang });
    if (dateErr) {
      issues.push({ field: 'Date', originalValue: row.date || '(empty)', reason: dateErr });
    }
  } else if (row.module === 'expense') {
    const titleErr = validateRequiredText(row.title, 'Expense title', 2, lang);
    if (titleErr) {
      issues.push({ field: 'Title', originalValue: row.title || '(empty)', reason: titleErr });
    }
    const amtErr = validateAmount(row.amount, 'Amount', lang);
    if (amtErr) {
      issues.push({ field: 'Amount', originalValue: String(row.amount), reason: amtErr });
    }
    if (row.personOrVendor) {
      const vErr = validateName(row.personOrVendor, 'Vendor / Paid to', {
        required: false,
        allowAmpersand: true,
        lang,
      });
      if (vErr) {
        issues.push({ field: 'Vendor', originalValue: row.personOrVendor, reason: vErr });
      }
    }
    if (row.phone) {
      const phoneErr = validatePhone(row.phone, false, lang);
      if (phoneErr) {
        issues.push({ field: 'Mobile', originalValue: row.phone, reason: phoneErr });
      }
    }
    const dateErr = validateDate(row.date, true, { allowFuture: true, lang });
    if (dateErr) {
      issues.push({ field: 'Date', originalValue: row.date || '(empty)', reason: dateErr });
    }
  } else if (row.module === 'member') {
    const nameErr = validateName(row.personOrVendor || row.title, 'Member name', {
      required: true,
      lang,
    });
    if (nameErr) {
      issues.push({
        field: 'Member Name',
        originalValue: row.personOrVendor || row.title || '(empty)',
        reason: nameErr,
      });
    }
    if (row.phone) {
      const phoneErr = validatePhone(row.phone, false, lang);
      if (phoneErr) {
        issues.push({ field: 'Mobile', originalValue: row.phone, reason: phoneErr });
      }
    }
  } else if (row.module === 'event') {
    const titleErr = validateRequiredText(row.title, 'Event name', 2, lang);
    if (titleErr) {
      issues.push({ field: 'Event Name', originalValue: row.title || '(empty)', reason: titleErr });
    }
    const dateErr = validateDate(row.date, true, { allowFuture: true, lang });
    if (dateErr) {
      issues.push({ field: 'Date', originalValue: row.date || '(empty)', reason: dateErr });
    }
  }

  if (row.isDuplicate) {
    return { status: 'duplicate', issues };
  }
  if (issues.length > 0) {
    const hasMissing = issues.some((i) => i.originalValue === '(empty)' || i.originalValue === '0');
    return { status: hasMissing ? 'incomplete' : 'invalid', issues };
  }
  return { status: 'valid', issues: [] };
}
