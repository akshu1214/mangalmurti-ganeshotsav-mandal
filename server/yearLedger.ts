import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import type {
  AiExtractedRecordItem,
  AiRecordModule,
  PaymentMethod,
} from '../src/types/mandal.ts';
import type { MandalDatabase } from './store.ts';

export interface YearLedgerSummary {
  year: number;
  useAutoCarryForward: boolean;
  configuredOpeningBalance?: number;
  openingBalance: number;
  donationCount: number;
  totalCollection: number;
  cashCollection: number;
  onlineCollection: number;
  pendingCollection: number;
  uniqueDonors: number;
  averageDonation: number;
  expenseCount: number;
  totalExpenses: number;
  pendingExpenses: number;
  closingBalance: number;
  yoyDelta: number | null;
  yoyPct: number | null;
  notes?: string;
}

export function ensureFestivalYearExists(db: MandalDatabase, year: number): boolean {
  if (!Number.isInteger(year) || year < 1980 || year > 2100) return false;
  if (db.festivalYears.some((y) => y.year === year)) return false;
  db.festivalYears.push({
    year,
    useAutoCarryForward: true,
    createdAt: new Date().toISOString(),
  });
  db.festivalYears.sort((a, b) => a.year - b.year);
  return true;
}

export function computeYearLedgers(db: MandalDatabase): YearLedgerSummary[] {
  const yearSet = new Set<number>(db.festivalYears.map((y) => y.year));
  for (const d of db.donations) {
    yearSet.add(d.festivalYear || Number(d.date.slice(0, 4)) || new Date().getFullYear());
  }
  for (const e of db.expenses) {
    yearSet.add(e.festivalYear || Number(e.date.slice(0, 4)) || new Date().getFullYear());
  }

  const sortedYears = Array.from(yearSet).sort((a, b) => a - b);
  const configMap = new Map(db.festivalYears.map((c) => [c.year, c]));

  const summaries: YearLedgerSummary[] = [];
  let prevClosing = 0;
  let prevCollection: number | null = null;

  for (const year of sortedYears) {
    const cfg = configMap.get(year);
    const useAutoCarryForward = cfg ? cfg.useAutoCarryForward : true;
    const openingBalance =
      !useAutoCarryForward && typeof cfg?.openingBalance === 'number'
        ? cfg.openingBalance
        : summaries.length === 0
          ? (cfg?.openingBalance ?? 0)
          : prevClosing;

    const yearDonations = db.donations.filter(
      (d) => (d.festivalYear || Number(d.date.slice(0, 4))) === year,
    );
    const completedDonations = yearDonations.filter((d) => d.status === 'Completed');
    const pendingDonations = yearDonations.filter((d) => d.status === 'Pending');

    const totalCollection = completedDonations.reduce((sum, d) => sum + d.amount, 0);
    const cashCollection = completedDonations
      .filter((d) => d.paymentMethod === 'Cash')
      .reduce((sum, d) => sum + d.amount, 0);
    const onlineCollection = completedDonations
      .filter((d) => d.paymentMethod !== 'Cash')
      .reduce((sum, d) => sum + d.amount, 0);
    const pendingCollection = pendingDonations.reduce((sum, d) => sum + d.amount, 0);

    const uniqueDonorSet = new Set(
      yearDonations.map((d) => d.donorName.trim().toLowerCase()).filter(Boolean),
    );
    const averageDonation =
      completedDonations.length > 0 ? Math.round(totalCollection / completedDonations.length) : 0;

    const yearExpenses = db.expenses.filter(
      (e) => (e.festivalYear || Number(e.date.slice(0, 4))) === year,
    );
    const approvedExpenses = yearExpenses.filter((e) => e.status === 'Approved');
    const pendingExpensesList = yearExpenses.filter((e) => e.status === 'Pending');
    const totalExpenses = approvedExpenses.reduce((sum, e) => sum + e.amount, 0);
    const pendingExpenses = pendingExpensesList.reduce((sum, e) => sum + e.amount, 0);

    const closingBalance = openingBalance + totalCollection - totalExpenses;

    const yoyDelta = prevCollection !== null ? totalCollection - prevCollection : null;
    const yoyPct =
      prevCollection !== null && prevCollection > 0
        ? Math.round(((totalCollection - prevCollection) / prevCollection) * 1000) / 10
        : null;

    summaries.push({
      year,
      useAutoCarryForward,
      configuredOpeningBalance: cfg?.openingBalance,
      openingBalance,
      donationCount: yearDonations.length,
      totalCollection,
      cashCollection,
      onlineCollection,
      pendingCollection,
      uniqueDonors: uniqueDonorSet.size,
      averageDonation,
      expenseCount: yearExpenses.length,
      totalExpenses,
      pendingExpenses,
      closingBalance,
      yoyDelta,
      yoyPct,
      notes: cfg?.notes,
    });

    prevClosing = closingBalance;
    prevCollection = totalCollection;
  }

  return summaries;
}

function normKey(s: string | undefined): string {
  return (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function checkRecordDuplicate(
  db: MandalDatabase,
  item: {
    module: AiRecordModule;
    festivalYear: number;
    title: string;
    personOrVendor: string;
    amount: number;
    date: string;
    referenceNo?: string;
  },
  seenKeys?: Set<string>,
): { isDuplicate: boolean; duplicateReason?: string } {
  const ref = normKey(item.referenceNo);
  const name = normKey(item.personOrVendor || item.title);

  if (item.module === 'donation') {
    if (ref) {
      const byRef = db.donations.find(
        (d) => d.festivalYear === item.festivalYear && normKey(d.receiptNo) === ref,
      );
      if (byRef) {
        return {
          isDuplicate: true,
          duplicateReason: `Receipt ${byRef.receiptNo} already exists in ${item.festivalYear}`,
        };
      }
    }
    const byTuple = db.donations.find(
      (d) =>
        d.festivalYear === item.festivalYear &&
        normKey(d.donorName) === name &&
        d.date === item.date &&
        Math.round(d.amount) === Math.round(item.amount),
    );
    if (byTuple) {
      return {
        isDuplicate: true,
        duplicateReason: `Matches existing donation ${byTuple.receiptNo} (${byTuple.donorName})`,
      };
    }
  } else if (item.module === 'expense') {
    const titleKey = normKey(item.title);
    const byTuple = db.expenses.find(
      (e) =>
        e.festivalYear === item.festivalYear &&
        normKey(e.title) === titleKey &&
        e.date === item.date &&
        Math.round(e.amount) === Math.round(item.amount),
    );
    if (byTuple) {
      return {
        isDuplicate: true,
        duplicateReason: `Matches existing expense "${byTuple.title}" on ${byTuple.date}`,
      };
    }
  } else if (item.module === 'member') {
    const byMember = db.members.find((m) => normKey(m.name) === name);
    if (byMember) {
      return {
        isDuplicate: true,
        duplicateReason: `Member "${byMember.name}" already exists (${byMember.memberCode})`,
      };
    }
  } else if (item.module === 'event') {
    const titleKey = normKey(item.title);
    const byEvent = db.events.find((ev) => normKey(ev.name) === titleKey && ev.date === item.date);
    if (byEvent) {
      return {
        isDuplicate: true,
        duplicateReason: `Event "${byEvent.name}" on ${byEvent.date} already exists`,
      };
    }
  } else if (item.module === 'document' && ref) {
    const byDoc = db.documents.find((doc) => normKey(doc.documentNo) === ref);
    if (byDoc) {
      return {
        isDuplicate: true,
        duplicateReason: `Document ${byDoc.documentNo} already exists`,
      };
    }
  } else if (item.module === 'gallery') {
    const titleKey = normKey(item.title);
    const byGal = db.gallery.find((g) => normKey(g.title) === titleKey && g.year === item.festivalYear);
    if (byGal) {
      return {
        isDuplicate: true,
        duplicateReason: `Gallery item "${byGal.title}" (${byGal.year}) already exists`,
      };
    }
  } else if (item.module === 'inventory') {
    const titleKey = normKey(item.title);
    const byInv = db.inventory.find((inv) => normKey(inv.name) === titleKey);
    if (byInv) {
      return {
        isDuplicate: true,
        duplicateReason: `Inventory item "${byInv.name}" already exists`,
      };
    }
  } else if (item.module === 'task') {
    const titleKey = normKey(item.title);
    const byTask = db.tasks.find((t) => normKey(t.title) === titleKey && t.deadline === item.date);
    if (byTask) {
      return {
        isDuplicate: true,
        duplicateReason: `Task "${byTask.title}" (due ${byTask.deadline}) already exists`,
      };
    }
  } else if (item.module === 'visitor') {
    const byVis = db.visitors.find((v) => v.date === item.date && normKey(v.vipName) === normKey(item.personOrVendor));
    if (byVis) {
      return {
        isDuplicate: true,
        duplicateReason: `Visitor log on ${byVis.date} already exists`,
      };
    }
  } else if (item.module === 'volunteer') {
    const byVol = db.volunteers.find((v) => normKey(v.name) === name);
    if (byVol) {
      return {
        isDuplicate: true,
        duplicateReason: `Volunteer "${byVol.name}" already exists`,
      };
    }
  }

  if (seenKeys) {
    const key = `${item.module}|${item.festivalYear}|${ref || `${name}|${item.date}|${Math.round(item.amount)}`}`;
    if (seenKeys.has(key)) {
      return { isDuplicate: true, duplicateReason: 'Duplicate row inside uploaded file' };
    }
    seenKeys.add(key);
  }

  return { isDuplicate: false };
}

function normalizePayment(raw: unknown): PaymentMethod {
  const s = String(raw || '').toLowerCase();
  if (s.includes('upi') || s.includes('gpay') || s.includes('phonepe') || s.includes('paytm')) return 'UPI';
  if (s.includes('bank') || s.includes('neft') || s.includes('rtgs') || s.includes('online')) return 'Bank Transfer';
  if (s.includes('cheq') || s.includes('check')) return 'Cheque';
  if (s.includes('cash') || s.includes('रोख')) return 'Cash';
  return 'Cash';
}

function parseFlexibleDate(raw: unknown, defaultYear: number): string {
  if (typeof raw === 'number' && raw > 25000 && raw < 80000) {
    // Excel serial date
    const utcDays = Math.floor(raw - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    return `${dmy[3]}-${mm}-${dd}`;
  }
  const parsed = new Date(s);
  if (s && !Number.isNaN(parsed.getTime()) && parsed.getFullYear() >= 1980 && parsed.getFullYear() <= 2100) {
    return parsed.toISOString().slice(0, 10);
  }
  return `${defaultYear}-09-01`;
}

function parseAmount(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(Math.abs(raw));
  const cleaned = String(raw || '')
    .replace(/[₹,\s]/g, '')
    .replace(/rs\.?/gi, '')
    .trim();
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

export interface ParsedSpreadsheetResult {
  sheetNames: string[];
  textForAI: string;
  deterministicRows: Omit<AiExtractedRecordItem, 'id' | 'isDuplicate' | 'duplicateReason' | 'approved'>[];
}

export function parseSpreadsheetBuffer(
  buffer: Buffer,
  fileName: string,
  defaultYear: number,
): ParsedSpreadsheetResult {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheetNames = wb.SheetNames || [];
  const textParts: string[] = [];
  const deterministicRows: Omit<
    AiExtractedRecordItem,
    'id' | 'isDuplicate' | 'duplicateReason' | 'approved'
  >[] = [];

  for (const sheetName of sheetNames) {
    const sheet = wb.Sheets[sheetName];
    if (!sheet) continue;
    const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });
    if (csv.trim()) {
      textParts.push(`=== SHEET: ${sheetName} ===\n${csv.slice(0, 18000)}`);
    }

    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
    const lowerSheet = sheetName.toLowerCase();
    const sheetHintExpense =
      lowerSheet.includes('expense') || lowerSheet.includes('kharch') || lowerSheet.includes('bill');
    const sheetHintMember =
      lowerSheet.includes('member') || lowerSheet.includes('committee') || lowerSheet.includes('karyakarta');

    for (const row of rows.slice(0, 200)) {
      const entries = Object.entries(row).map(([k, v]) => [k.toLowerCase().trim(), v] as const);
      const findVal = (keys: string[]) => {
        for (const [k, v] of entries) {
          if (keys.some((pat) => k.includes(pat)) && String(v ?? '').trim() !== '') {
            return v;
          }
        }
        return '';
      };

      const amount = parseAmount(findVal(['amount', 'रक्कम', 'rupee', 'rs', 'total', 'vargani', 'donation', 'kharch']));
      const donorOrName = String(
        findVal(['donor', 'name', 'नाव', 'देणगीदार', 'member', 'vendor', 'paid to', 'party']),
      ).trim();
      const titleVal = String(findVal(['title', 'expense', 'item', 'particular', 'description', 'खर्च'])).trim();
      const dateRaw = findVal(['date', 'तारीख', 'dt']);
      const yearRaw = Number(findVal(['year', 'वर्ष']));
      const receiptVal = String(findVal(['receipt', 'pavati', 'पावती', 'bill no', 'ref'])).trim();
      const phoneVal = String(findVal(['phone', 'mobile', 'contact', 'फोन'])).trim();
      const paymentVal = findVal(['payment', 'mode', 'method', 'पद्धत', 'type']);
      const categoryVal = String(findVal(['category', 'purpose', 'head', 'विभाग'])).trim();
      const roleVal = String(findVal(['role', 'designation', 'पद'])).trim();
      const rowTypeRaw = String(findVal(['record type', 'module', 'ledger', 'jama/kharch'])).toLowerCase();

      if (sheetHintMember || (roleVal && amount === 0 && donorOrName)) {
        if (!donorOrName) continue;
        deterministicRows.push({
          module: 'member',
          festivalYear: defaultYear,
          title: donorOrName,
          personOrVendor: donorOrName,
          phone: phoneVal,
          amount: 0,
          date: parseFlexibleDate(dateRaw, defaultYear),
          paymentMethod: 'Cash',
          category: 'Member',
          purposeOrDescription: '',
          referenceNo: '',
          roleOrDesignation: roleVal || 'Committee Member',
          uncertainFields: [],
          missingFields: phoneVal ? [] : ['phone'],
          sourceFileName: fileName,
          sourceSheetOrPage: sheetName,
        });
        continue;
      }

      if (amount <= 0 || (!donorOrName && !titleVal)) continue;

      const isExpense =
        rowTypeRaw.includes('expense') ||
        rowTypeRaw.includes('kharch') ||
        sheetHintExpense ||
        (!donorOrName && Boolean(titleVal));

      const dateStr = parseFlexibleDate(dateRaw, defaultYear);
      const rowYear =
        Number.isInteger(yearRaw) && yearRaw >= 1980 && yearRaw <= 2100
          ? yearRaw
          : Number(dateStr.slice(0, 4)) || defaultYear;

      deterministicRows.push({
        module: isExpense ? 'expense' : 'donation',
        festivalYear: rowYear,
        title: isExpense ? titleVal || donorOrName : donorOrName || titleVal,
        personOrVendor: donorOrName || titleVal,
        phone: phoneVal,
        amount,
        date: dateStr,
        paymentMethod: normalizePayment(paymentVal),
        category: categoryVal || (isExpense ? 'General' : 'Vargani'),
        purposeOrDescription: titleVal && !isExpense ? titleVal : categoryVal || 'Ganeshotsav Seva',
        referenceNo: receiptVal,
        uncertainFields: [],
        missingFields: dateRaw ? [] : ['date'],
        sourceFileName: fileName,
        sourceSheetOrPage: sheetName,
      });
    }
  }

  return {
    sheetNames,
    textForAI: textParts.join('\n\n'),
    deterministicRows,
  };
}

export async function parseDocxBuffer(buffer: Buffer): Promise<string> {
  const result = await mammoth.extractRawText({ buffer });
  return (result.value || '').trim();
}
