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
