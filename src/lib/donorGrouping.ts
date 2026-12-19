import type { Donation, PaymentMethod } from '../types/mandal';
import { formatDate } from './utils';

export interface GroupedDonor {
  key: string;
  donorName: string;
  donorPhone: string;
  memberId?: string;
  entries: Donation[];
  entryCount: number;
  completedAmount: number;
  pendingAmount: number;
  totalAmount: number;
  hasCompleted: boolean;
  hasPending: boolean;
  earliestDate: string;
  latestDate: string;
  paymentMethods: PaymentMethod[];
  festivalYears: number[];
  latestReceiptNo: string;
  latestCreatedAt: string;
}

export function normalizeDonorName(name: string): string {
  return (name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeDonorPhone(phone?: string): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

function compareEntriesNewestFirst(a: Donation, b: Donation): number {
  const dateDiff = (b.date || '').localeCompare(a.date || '');
  if (dateDiff !== 0) return dateDiff;
  return (b.createdAt || '').localeCompare(a.createdAt || '');
}

function buildGroup(key: string, entries: Donation[]): GroupedDonor {
  const sorted = [...entries].sort(compareEntriesNewestFirst);
  const latest = sorted[0];
  const oldest = sorted[sorted.length - 1];

  let completedAmount = 0;
  let pendingAmount = 0;
  let hasCompleted = false;
  let hasPending = false;
  let bestPhone = '';
  let bestMemberId: string | undefined;
  const methodSet = new Set<PaymentMethod>();
  const yearSet = new Set<number>();

  for (const d of sorted) {
    if (d.status === 'Pending') {
      pendingAmount += d.amount;
      hasPending = true;
    } else {
      completedAmount += d.amount;
      hasCompleted = true;
    }
    if (!bestPhone && d.donorPhone && d.donorPhone.trim()) {
      bestPhone = d.donorPhone.trim();
    }
    if (!bestMemberId && d.memberId) {
      bestMemberId = d.memberId;
    }
    if (d.paymentMethod) {
      methodSet.add(d.paymentMethod);
    }
    const yr = d.festivalYear || Number((d.date || '').slice(0, 4));
    if (Number.isFinite(yr) && yr > 0) {
      yearSet.add(yr);
    }
  }

  return {
    key,
    donorName: latest.donorName.trim() || 'Unknown Donor',
    donorPhone: bestPhone,
    memberId: bestMemberId,
    entries: sorted,
    entryCount: sorted.length,
    completedAmount,
    pendingAmount,
    totalAmount: completedAmount + pendingAmount,
    hasCompleted,
    hasPending,
    earliestDate: oldest.date,
    latestDate: latest.date,
    paymentMethods: Array.from(methodSet),
    festivalYears: Array.from(yearSet).sort((a, b) => b - a),
    latestReceiptNo: latest.receiptNo || '',
    latestCreatedAt: latest.createdAt || '',
  };
}

/**
 * Groups individual donation records belonging to the same person without
 * modifying any stored records.
 *
 * Rules:
 * - Matching `memberId` always groups together.
 * - Otherwise, donations with the same normalized name (case/whitespace
 *   insensitive, preserving Devanagari/Unicode characters) merge together
 *   unless they carry two different non-empty phone numbers (prevents mixing
 *   different people who share a common name).
 * - Returns groups sorted by latest donation date descending.
 */
export function groupDonationsByDonor(donations: Donation[]): GroupedDonor[] {
  const memberBuckets = new Map<string, Donation[]>();
  const nameBuckets = new Map<string, Donation[]>();
  const fallbackGroups: GroupedDonor[] = [];

  for (const d of donations) {
    if (d.memberId && d.memberId.trim()) {
      const mk = `member:${d.memberId.trim()}`;
      const list = memberBuckets.get(mk);
      if (list) list.push(d);
      else memberBuckets.set(mk, [d]);
      continue;
    }

    const normName = normalizeDonorName(d.donorName);
    if (!normName) {
      fallbackGroups.push(buildGroup(`id:${d.id}`, [d]));
      continue;
    }

    const list = nameBuckets.get(normName);
    if (list) list.push(d);
    else nameBuckets.set(normName, [d]);
  }

  const groups: GroupedDonor[] = [...fallbackGroups];

  for (const [mk, entries] of memberBuckets.entries()) {
    groups.push(buildGroup(mk, entries));
  }

  for (const [normName, entries] of nameBuckets.entries()) {
    const distinctPhones = new Set<string>();
    for (const e of entries) {
      const p = normalizeDonorPhone(e.donorPhone);
      if (p) distinctPhones.add(p);
    }

    if (distinctPhones.size <= 1) {
      // Safe to merge all entries under this name (even if some monthly entries omitted phone)
      const phoneTag = distinctPhones.size === 1 ? `|p:${Array.from(distinctPhones)[0]}` : '';
      groups.push(buildGroup(`name:${normName}${phoneTag}`, entries));
    } else {
      // Multiple distinct phone numbers share this name — split by phone to avoid mixing people
      const byPhone = new Map<string, Donation[]>();
      for (const e of entries) {
        const p = normalizeDonorPhone(e.donorPhone) || 'nophone';
        const list = byPhone.get(p);
        if (list) list.push(e);
        else byPhone.set(p, [e]);
      }
      for (const [p, phoneEntries] of byPhone.entries()) {
        groups.push(buildGroup(`name:${normName}|p:${p}`, phoneEntries));
      }
    }
  }

  return groups.sort((a, b) => {
    const dateDiff = (b.latestDate || '').localeCompare(a.latestDate || '');
    if (dateDiff !== 0) return dateDiff;
    return (b.latestCreatedAt || '').localeCompare(a.latestCreatedAt || '');
  });
}

export function formatDonorDateSpan(earliestDate: string, latestDate: string): string {
  if (!earliestDate || !latestDate || earliestDate === latestDate) {
    return formatDate(latestDate || earliestDate);
  }
  return `${formatDate(earliestDate)} – ${formatDate(latestDate)}`;
}

export const MONTH_SHORT_LABELS_EN = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

export const MONTH_SHORT_LABELS_MR = [
  'जाने', 'फेब्रु', 'मार्च', 'एप्रिल', 'मे', 'जून',
  'जुलै', 'ऑग', 'सप्टें', 'ऑक्टो', 'नोव्हें', 'डिसें',
] as const;

export interface MonthlyMemberMatrixRow {
  key: string;
  name: string;
  isRegisteredMember: boolean;
  memberCode?: string;
  months: number[]; // length 12, index 0 = Jan .. 11 = Dec
  total: number;
  entryCount: number;
}

export interface MonthlyMemberMatrix {
  year: number;
  rows: MonthlyMemberMatrixRow[];
  monthTotals: number[]; // length 12
  grandTotal: number;
  memberRowCount: number;
  nonMemberRowCount: number;
  pendingCount: number;
  pendingAmount: number;
}

interface MemberLike {
  id: string;
  memberCode?: string;
  name: string;
  phone?: string;
}

/**
 * Builds a yearly Jan–Dec tabular matrix of donations per member (and optionally
 * non-member donors) using Completed donations only so totals match the financial summary.
 * Matches donations to registered members by `memberId` first, then by normalized name
 * (respecting phone conflicts when two members share the same name).
 */
export function buildMonthlyMemberMatrix(
  members: MemberLike[],
  donations: Donation[],
  year: number,
  options?: {
    includeNonMembers?: boolean;
  },
): MonthlyMemberMatrix {
  const includeNonMembers = Boolean(options?.includeNonMembers);

  const memberById = new Map<string, MemberLike>();
  const membersByName = new Map<string, MemberLike[]>();
  const rowMap = new Map<string, MonthlyMemberMatrixRow>();

  for (const m of members) {
    memberById.set(m.id, m);
    const norm = normalizeDonorName(m.name);
    if (norm) {
      const list = membersByName.get(norm);
      if (list) list.push(m);
      else membersByName.set(norm, [m]);
    }
    rowMap.set(`member:${m.id}`, {
      key: `member:${m.id}`,
      name: m.name.trim() || m.memberCode || 'Unnamed Member',
      isRegisteredMember: true,
      memberCode: m.memberCode,
      months: new Array<number>(12).fill(0),
      total: 0,
      entryCount: 0,
    });
  }

  let pendingCount = 0;
  let pendingAmount = 0;
  const nonMemberKeys = new Set<string>();
  const nonMemberRowMap = new Map<string, MonthlyMemberMatrixRow>();

  const matchMember = (d: Donation): MemberLike | null => {
    if (d.memberId && memberById.has(d.memberId)) {
      return memberById.get(d.memberId)!;
    }
    const normName = normalizeDonorName(d.donorName);
    if (!normName) return null;
    const candidates = membersByName.get(normName);
    if (!candidates || candidates.length === 0) return null;
    const donorPhone = normalizeDonorPhone(d.donorPhone);
    if (candidates.length === 1) {
      const mPhone = normalizeDonorPhone(candidates[0].phone);
      // Avoid merging if both have explicit non-matching phone numbers
      if (donorPhone && mPhone && donorPhone !== mPhone) return null;
      return candidates[0];
    }
    if (donorPhone) {
      const byPhone = candidates.find((c) => normalizeDonorPhone(c.phone) === donorPhone);
      if (byPhone) return byPhone;
    }
    return null;
  };

  for (const d of donations) {
    const rawDate = d.date || '';
    const entryYear = Number(rawDate.slice(0, 4)) || d.festivalYear;
    if (entryYear !== year) continue;

    const monthNum = Number(rawDate.slice(5, 7));
    const monthIdx = Number.isFinite(monthNum) && monthNum >= 1 && monthNum <= 12 ? monthNum - 1 : -1;
    if (monthIdx < 0) continue;

    const matchedMember = matchMember(d);

    if (d.status === 'Pending') {
      if (matchedMember || includeNonMembers) {
        pendingCount += 1;
        pendingAmount += d.amount;
      }
      continue;
    }

    if (matchedMember) {
      const row = rowMap.get(`member:${matchedMember.id}`);
      if (row) {
        row.months[monthIdx] += d.amount;
        row.total += d.amount;
        row.entryCount += 1;
      }
      continue;
    }

    const normName = normalizeDonorName(d.donorName);
    const normPhone = normalizeDonorPhone(d.donorPhone);
    const donorKey = normName
      ? `donor:${normName}${normPhone ? `|p:${normPhone}` : ''}`
      : `donor-id:${d.id}`;
    nonMemberKeys.add(donorKey);

    if (!includeNonMembers) continue;

    let donorRow = nonMemberRowMap.get(donorKey);
    if (!donorRow) {
      donorRow = {
        key: donorKey,
        name: (d.donorName || 'Unknown Donor').trim(),
        isRegisteredMember: false,
        months: new Array<number>(12).fill(0),
        total: 0,
        entryCount: 0,
      };
      nonMemberRowMap.set(donorKey, donorRow);
    }
    donorRow.months[monthIdx] += d.amount;
    donorRow.total += d.amount;
    donorRow.entryCount += 1;
  }

  const memberRows = Array.from(rowMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  );
  const nonMemberRows = includeNonMembers
    ? Array.from(nonMemberRowMap.values()).sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
      )
    : [];

  const rows = [...memberRows, ...nonMemberRows];
  const monthTotals = new Array<number>(12).fill(0);
  let grandTotal = 0;

  for (const r of rows) {
    for (let i = 0; i < 12; i += 1) {
      monthTotals[i] += r.months[i];
    }
    grandTotal += r.total;
  }

  return {
    year,
    rows,
    monthTotals,
    grandTotal,
    memberRowCount: memberRows.length,
    nonMemberRowCount: nonMemberKeys.size,
    pendingCount,
    pendingAmount,
  };
}

