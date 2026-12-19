import {
  CheckCircle2,
  ChevronRight,
  Clock,
  Download,
  HeartHandshake,
  Layers,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { motion } from 'motion/react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { formatDonorDateSpan, groupDonationsByDonor, type GroupedDonor } from '../../lib/donorGrouping';
import { downloadDonationReceiptPDF } from '../../lib/exports';
import { useI18n } from '../../lib/i18n';
import {
  formatDate,
  formatINR,
  getAllPastAndCurrentYears,
  isDesktopPointer,
  todayYmd,
  useAutoCurrentYear,
  useDebouncedValue,
} from '../../lib/utils';
import {
  sanitizeNameInput,
  sanitizeNumberInput,
  sanitizePhoneInput,
  validateAmount,
  validateDate,
  validateName,
  validatePhone,
  validateReceiptNo,
} from '../../lib/validation';
import { triggerConfetti } from '../../lib/motion';
import type { Donation, DonationStatus, MandalSnapshot, Member, PaymentMethod } from '../../types/mandal';
import { ExportReportModal } from '../ExportReportModal';
import { Reveal } from '../ui/Reveal';
import {
  AnimatedCounter,
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Label,
  Modal,
  PaginationBar,
  Select,
  Textarea,
} from '../ui/primitives';

interface DonationsViewProps {
  snapshot: MandalSnapshot;
  onRefresh: () => Promise<void>;
  onRequireAuth: () => void;
  openCreateSignal?: number;
  onConsumeCreateSignal?: () => void;
}

const PAYMENT_METHODS: PaymentMethod[] = ['Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Other'];

type DonorType = 'member' | 'other';

interface DonationFormState {
  donorType: DonorType;
  memberId: string;
  donorName: string;
  donorPhone: string;
  donorEmail: string;
  donorAddress: string;
  category: string;
  amount: string;
  paymentMethod: PaymentMethod;
  date: string;
  festivalYear: string;
  receiptNo: string;
  notes: string;
  status: DonationStatus;
}

const EMPTY_FORM: DonationFormState = {
  donorType: 'other',
  memberId: '',
  donorName: '',
  donorPhone: '',
  donorEmail: '',
  donorAddress: '',
  category: 'Mandal General Fund',
  amount: '',
  paymentMethod: 'Cash',
  date: todayYmd(),
  festivalYear: todayYmd().slice(0, 4),
  receiptNo: '',
  notes: '',
  status: 'Completed',
};

export function DonationsView({
  snapshot,
  onRefresh,
  onRequireAuth,
  openCreateSignal,
  onConsumeCreateSignal,
}: DonationsViewProps) {
  const { lang } = useI18n();
  const { donations, members = [], settings, permissions, festivalYears = [] } = snapshot;

  const sortedMembers = useMemo(
    () =>
      [...members].sort((a, b) =>
        (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }),
      ),
    [members],
  );

  const currentYear = useAutoCurrentYear();
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [yearFilter, setYearFilter] = useState<string>('All');
  const [paymentFilter, setPaymentFilter] = useState<'All' | PaymentMethod>('All');
  const [viewMode, setViewMode] = useState<'grouped' | 'individual'>('grouped');
  const [activeDonorKey, setActiveDonorKey] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Donation | null>(null);
  const [form, setForm] = useState<DonationFormState>(EMPTY_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [receiptDonation, setReceiptDonation] = useState<Donation | null>(null);
  const [deleting, setDeleting] = useState<Donation | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [nameSuggestionsOpen, setNameSuggestionsOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const inFlightRef = useRef(false);
  const PAGE_SIZE = 18;

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, yearFilter, paymentFilter, viewMode]);

  const availableYears = useMemo(
    () =>
      getAllPastAndCurrentYears(
        [
          ...festivalYears.map((y) => y.year),
          ...donations.map((d) => d.festivalYear || Number(d.date.slice(0, 4))),
        ],
        currentYear,
      ),
    [festivalYears, donations, currentYear],
  );

  const selectedMember = useMemo(
    () => (form.memberId ? sortedMembers.find((m) => m.id === form.memberId) || null : null),
    [sortedMembers, form.memberId],
  );

  const duplicateNameCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of sortedMembers) {
      const key = (m.name || '').trim().replace(/\s+/g, ' ').toLowerCase();
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
  }, [sortedMembers]);

  const memberSuggestions = useMemo(() => {
    if (form.donorType !== 'member') return [];
    const q = form.donorName.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!q) return sortedMembers.slice(0, 8);
    const qDigits = q.replace(/\D/g, '');
    const startsWithMatches: Member[] = [];
    const containsMatches: Member[] = [];
    for (const m of sortedMembers) {
      const mName = (m.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const mPhoneDigits = (m.phone || '').replace(/\D/g, '');
      const isPrefix = mName.startsWith(q);
      const isSub = !isPrefix && mName.includes(q);
      const isPhoneMatch = !isPrefix && !isSub && qDigits.length >= 3 && mPhoneDigits.includes(qDigits);
      if (isPrefix) startsWithMatches.push(m);
      else if (isSub || isPhoneMatch) containsMatches.push(m);
    }
    return [...startsWithMatches, ...containsMatches].slice(0, 12);
  }, [sortedMembers, form.donorType, form.donorName]);

  const liveValidation = useMemo(() => {
    const fy = Number(form.festivalYear) || Number(form.date.slice(0, 4)) || new Date().getFullYear();
    const existingReceipts = donations
      .filter((d) => d.festivalYear === fy && d.id !== editing?.id)
      .map((d) => d.receiptNo);
    const errs: Record<string, string> = {};
    const nameErr = validateName(form.donorName, 'Donor name', { required: true, allowAmpersand: true, lang });
    if (nameErr) errs.donorName = nameErr;
    if (form.donorPhone.trim()) {
      const pErr = validatePhone(form.donorPhone, false, lang);
      if (pErr) errs.donorPhone = pErr;
    }
    const amtErr = validateAmount(form.amount, 'Amount', lang);
    if (amtErr) errs.amount = amtErr;
    const dErr = validateDate(form.date, true, { allowFuture: true, lang });
    if (dErr) errs.date = dErr;
    if (form.receiptNo.trim()) {
      const rErr = validateReceiptNo(form.receiptNo, existingReceipts, { required: false, lang });
      if (rErr) errs.receiptNo = rErr;
    }
    return { errs, isValid: Object.keys(errs).length === 0 };
  }, [form, donations, editing, lang]);

  const handledSignalRef = useRef(0);
  const latestRef = useRef({
    canRecordDonation: permissions.canRecordDonation,
    onRequireAuth,
    onConsumeCreateSignal,
  });
  latestRef.current = {
    canRecordDonation: permissions.canRecordDonation,
    onRequireAuth,
    onConsumeCreateSignal,
  };

  useEffect(() => {
    if (!openCreateSignal || openCreateSignal <= 0 || openCreateSignal === handledSignalRef.current) {
      return;
    }
    handledSignalRef.current = openCreateSignal;
    latestRef.current.onConsumeCreateSignal?.();
    if (!latestRef.current.canRecordDonation) {
      latestRef.current.onRequireAuth();
    } else {
      setEditing(null);
      const hasMembers = sortedMembers.length > 0;
      setForm({
        ...EMPTY_FORM,
        donorType: hasMembers ? 'member' : 'other',
        category: hasMembers ? 'Monthly Member Donation' : 'Mandal General Fund',
        date: todayYmd(),
      });
      setErrors({});
      setNameSuggestionsOpen(false);
      setHighlightedIdx(-1);
      setModalOpen(true);
    }
  }, [openCreateSignal, sortedMembers.length]);

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return donations.filter((d) => {
      const yr = String(d.festivalYear || Number(d.date.slice(0, 4)));
      if (yearFilter !== 'All' && yr !== yearFilter) return false;
      if (paymentFilter !== 'All' && d.paymentMethod !== paymentFilter) return false;
      if (!q) return true;
      return (
        d.donorName.toLowerCase().includes(q) ||
        d.receiptNo.toLowerCase().includes(q) ||
        d.paymentMethod.toLowerCase().includes(q) ||
        (d.notes && d.notes.toLowerCase().includes(q)) ||
        d.donorPhone.toLowerCase().includes(q)
      );
    });
  }, [donations, debouncedSearch, yearFilter, paymentFilter]);

  const groupedDonors = useMemo(() => groupDonationsByDonor(filtered), [filtered]);
  const activeDonorGroup = useMemo(
    () => (activeDonorKey ? groupedDonors.find((g) => g.key === activeDonorKey) || null : null),
    [activeDonorKey, groupedDonors],
  );

  const displayCount = viewMode === 'grouped' ? groupedDonors.length : filtered.length;
  const totalPages = Math.max(1, Math.ceil(displayCount / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedDonations = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage],
  );
  const pagedGroupedDonors = useMemo(
    () => groupedDonors.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [groupedDonors, safePage],
  );

  const totalCollected = useMemo(
    () => filtered.filter((d) => d.status === 'Completed').reduce((s, d) => s + d.amount, 0),
    [filtered],
  );

  const pendingStats = useMemo(() => {
    const pendingList = filtered.filter((d) => d.status === 'Pending');
    return {
      count: pendingList.length,
      amount: pendingList.reduce((s, d) => s + d.amount, 0),
    };
  }, [filtered]);

  const findMemberForGroup = (group: GroupedDonor): Member | null => {
    if (group.memberId) {
      const byId = sortedMembers.find((m) => m.id === group.memberId);
      if (byId) return byId;
    }
    const normName = (group.donorName || '').trim().replace(/\s+/g, ' ').toLowerCase();
    if (!normName) return null;
    const groupDigits = (group.donorPhone || '').replace(/\D/g, '').slice(-10);
    const candidates = sortedMembers.filter(
      (m) => (m.name || '').trim().replace(/\s+/g, ' ').toLowerCase() === normName,
    );
    if (candidates.length === 1) {
      const mDigits = (candidates[0].phone || '').replace(/\D/g, '').slice(-10);
      if (groupDigits && mDigits && groupDigits !== mDigits) return null;
      return candidates[0];
    }
    if (groupDigits) {
      return (
        candidates.find((c) => (c.phone || '').replace(/\D/g, '').slice(-10) === groupDigits) || null
      );
    }
    return null;
  };

  const handleSelectMember = (memberId: string) => {
    const member = sortedMembers.find((m) => m.id === memberId);
    if (!member) {
      setForm((prev) => ({
        ...prev,
        memberId: '',
        donorName: '',
        donorPhone: '',
        donorEmail: '',
        donorAddress: '',
      }));
      return;
    }
    setForm((prev) => ({
      ...prev,
      donorType: 'member',
      memberId: member.id,
      donorName: member.name || '',
      donorPhone: sanitizePhoneInput(member.phone || ''),
      donorEmail: member.email || '',
      donorAddress: member.address || '',
    }));
    setErrors((prev) => ({
      ...prev,
      donorName: '',
      donorPhone: '',
    }));
    setNameSuggestionsOpen(false);
    setHighlightedIdx(-1);
  };

  const handleDonorTypeChange = (nextType: DonorType) => {
    if (nextType === form.donorType) return;
    if (nextType === 'member') {
      setForm((prev) => ({
        ...prev,
        donorType: 'member',
        category:
          prev.category === 'Mandal General Fund' ? 'Monthly Member Donation' : prev.category,
      }));
    } else {
      setForm((prev) => ({
        ...prev,
        donorType: 'other',
        category:
          prev.category === 'Monthly Member Donation' ? 'Mandal General Fund' : prev.category,
        memberId: '',
        donorEmail: '',
        donorAddress: '',
      }));
    }
    setErrors((prev) => ({ ...prev, donorName: '', donorPhone: '' }));
    setNameSuggestionsOpen(false);
    setHighlightedIdx(-1);
  };

  const openAdd = () => {
    if (!permissions.canRecordDonation) {
      onRequireAuth();
      return;
    }
    const hasMembers = sortedMembers.length > 0;
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      donorType: hasMembers ? 'member' : 'other',
      category: hasMembers ? 'Monthly Member Donation' : 'Mandal General Fund',
      date: todayYmd(),
      festivalYear: yearFilter !== 'All' ? yearFilter : String(currentYear),
    });
    setErrors({});
    setNameSuggestionsOpen(false);
    setHighlightedIdx(-1);
    setModalOpen(true);
  };

  const openAddForDonor = (group: GroupedDonor) => {
    if (!permissions.canRecordDonation) {
      onRequireAuth();
      return;
    }
    const matchedMember = findMemberForGroup(group);
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      donorType: matchedMember ? 'member' : 'other',
      memberId: matchedMember?.id || '',
      donorName: matchedMember ? matchedMember.name : group.donorName,
      donorPhone: sanitizePhoneInput(matchedMember?.phone || group.donorPhone || ''),
      donorEmail: matchedMember?.email || '',
      donorAddress: matchedMember?.address || '',
      category: matchedMember ? 'Monthly Member Donation' : 'Mandal General Fund',
      date: todayYmd(),
      festivalYear: yearFilter !== 'All' ? yearFilter : String(currentYear),
    });
    setErrors({});
    setNameSuggestionsOpen(false);
    setHighlightedIdx(-1);
    setModalOpen(true);
  };

  const openEdit = (d: Donation) => {
    if (!permissions.canEditDonation) {
      onRequireAuth();
      return;
    }
    const matchedMember = d.memberId ? sortedMembers.find((m) => m.id === d.memberId) : undefined;
    setEditing(d);
    setForm({
      donorType: matchedMember ? 'member' : 'other',
      memberId: matchedMember?.id || '',
      donorName: d.donorName,
      donorPhone: d.donorPhone || '',
      donorEmail: d.donorEmail || matchedMember?.email || '',
      donorAddress: d.donorAddress || matchedMember?.address || '',
      category: d.category || (matchedMember ? 'Monthly Member Donation' : 'Mandal General Fund'),
      amount: String(d.amount),
      paymentMethod: d.paymentMethod,
      date: d.date,
      festivalYear: String(d.festivalYear || Number(d.date.slice(0, 4)) || new Date().getFullYear()),
      receiptNo: d.receiptNo || '',
      notes: d.notes || '',
      status: d.status || 'Completed',
    });
    setErrors({});
    setNameSuggestionsOpen(false);
    setHighlightedIdx(-1);
    setModalOpen(true);
  };

  const requestDelete = (d: Donation) => {
    if (!permissions.canDeleteDonation) {
      onRequireAuth();
      return;
    }
    setDeleting(d);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    setErrors(liveValidation.errs);
    if (!liveValidation.isValid) {
      toast.error(Object.values(liveValidation.errs)[0]);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const payload = {
        memberId: form.donorType === 'member' && form.memberId ? form.memberId : undefined,
        donorName: form.donorName.trim(),
        donorPhone: form.donorPhone.trim(),
        donorEmail: form.donorEmail.trim() || undefined,
        donorAddress: form.donorAddress.trim() || undefined,
        amount: Number(form.amount),
        paymentMethod: form.paymentMethod,
        date: form.date,
        festivalYear: Number(form.festivalYear) || Number(form.date.slice(0, 4)) || new Date().getFullYear(),
        receiptNo: form.receiptNo.trim() || undefined,
        notes: form.notes.trim() || undefined,
        category:
          form.category ||
          (form.donorType === 'member' ? 'Monthly Member Donation' : 'Mandal General Fund'),
        purpose: editing?.purpose || 'Ganeshotsav Seva',
        status: form.status,
      };

      if (editing) {
        await api.updateDonation(editing.id, payload);
        toast.success(`Updated donation from ${payload.donorName}`);
      } else {
        await api.createDonation(payload);
        triggerConfetti();
        toast.success(`Saved donation from ${payload.donorName}`);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save donation');
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting || inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const deletedId = deleting.id;
      await api.deleteDonation(deletedId);
      if (receiptDonation?.id === deletedId) setReceiptDonation(null);
      if (editing?.id === deletedId) {
        setEditing(null);
        setModalOpen(false);
      }
      toast.success(`Deleted donation ${deleting.receiptNo}`);
      setDeleting(null);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete donation');
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Minimal Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-[26px] sm:text-3xl font-bold tracking-tight leading-tight text-[#5A1818] dark:text-stone-50">
            Donations
          </h1>
          <div className="mt-1 space-y-1 sm:space-y-0">
            <p className="text-base sm:text-sm text-stone-600 dark:text-stone-400 tabular-nums leading-relaxed">
              {viewMode === 'grouped'
                ? `देणगी नोंदी · ${groupedDonors.length} ${lang === 'mr' ? 'देणगीदार' : groupedDonors.length === 1 ? 'donor' : 'donors'}${
                    groupedDonors.length !== filtered.length ? ` (${filtered.length} ${lang === 'mr' ? 'नोंदी' : 'entries'})` : ''
                  }`
                : `देणगी नोंदी · ${filtered.length}`}
              <span className="hidden sm:inline">
                {' '}·{' '}
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  <AnimatedCounter value={totalCollected} format={formatINR} />
                </span>
              </span>
              {pendingStats.count > 0 && (
                <span className="block sm:inline text-[15px] sm:text-sm mt-0.5 sm:mt-0">
                  <span className="hidden sm:inline"> · </span>
                  <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                    <AnimatedCounter value={pendingStats.count} /> Pending (
                    <AnimatedCounter value={pendingStats.amount} format={formatINR} />)
                  </span>
                </span>
              )}
            </p>
            <div className="sm:hidden font-mono tabular-nums text-[28px] font-bold leading-tight text-emerald-700 dark:text-emerald-400">
              <AnimatedCounter value={totalCollected} format={formatINR} />
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
          <Button
            type="button"
            variant="outline"
            onClick={() => setExportModalOpen(true)}
            className="w-full sm:w-auto rounded-xl px-4"
          >
            <Download className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
            <span>Export Donations</span>
          </Button>
          {permissions.canRecordDonation && (
            <Button
              onClick={openAdd}
              className="w-full sm:w-auto rounded-xl px-5 bg-saffron-600 hover:bg-saffron-700 text-white shadow-sm"
            >
              <Plus className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
              <span>Add donation · देणगी जोडा</span>
            </Button>
          )}
        </div>
      </div>

      {/* Search + Year & Payment Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
        <div className="relative w-full sm:max-w-sm">
          <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search donations · देणगी शोधा..."
            className="pl-10 rounded-xl bg-white dark:bg-[#1B1714] border-stone-200/90 dark:border-stone-800"
          />
        </div>
        <div className="grid grid-cols-2 sm:flex items-center gap-2.5">
          <Select
            aria-label="Filter by Year"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="w-full sm:w-36 rounded-xl font-mono"
          >
            <option value="All">All Years</option>
            {availableYears.map((yr) => (
              <option key={yr} value={String(yr)}>
                {yr}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by Payment Method"
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value as 'All' | PaymentMethod)}
            className="w-full sm:w-40 rounded-xl"
          >
            <option value="All">All Payments</option>
            {PAYMENT_METHODS.map((pm) => (
              <option key={pm} value={pm}>
                {pm}
              </option>
            ))}
          </Select>
        </div>

        {/* View Mode Switch: By Donor (Default) vs All Individual Entries */}
        <div
          role="tablist"
          aria-label="Donation view mode"
          className="inline-flex items-center p-1 rounded-xl bg-stone-100/90 dark:bg-stone-900/80 border border-stone-200/80 dark:border-stone-800 sm:ml-auto shrink-0 self-start sm:self-auto"
        >
          {(
            [
              { id: 'grouped', label: lang === 'mr' ? 'देणगीदारानुसार' : 'By Donor', Icon: Users },
              { id: 'individual', label: lang === 'mr' ? 'सर्व नोंदी' : 'All Entries', Icon: Layers },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = viewMode === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setViewMode(id)}
                className={`relative inline-flex items-center gap-1.5 px-3.5 sm:px-3 py-2 sm:py-1.5 rounded-lg text-[14px] sm:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'text-[#5A1818] dark:text-amber-200'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="donations-view-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-lg bg-white dark:bg-[#231C17] shadow-xs border border-amber-200/80 dark:border-amber-800/50"
                  />
                )}
                <Icon className="w-3.5 h-3.5 relative z-10 shrink-0" />
                <span className="relative z-10">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Minimal Attractive Donation Cards */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#1B1714]">
          <EmptyState
            icon={<HeartHandshake className="w-5 h-5" />}
            title="No donations found · देणगी आढळली नाही"
            description={
              permissions.canRecordDonation
                ? "Tap 'Add donation' to quickly record a devotee contribution."
                : 'No donations match the current search or filter.'
            }
            action={
              permissions.canRecordDonation ? (
                <Button onClick={openAdd} className="rounded-xl">
                  <Plus className="w-4 h-4" />
                  Add donation · देणगी जोडा
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-4">
        <Reveal direction="up" delay={30}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
          {viewMode === 'grouped'
            ? pagedGroupedDonors.map((group, idx) => {
                if (group.entryCount === 1) {
                  const d = group.entries[0];
                  return (
                    <div
                      key={group.key}
                      style={{ animationDelay: `${Math.min((idx % 6) * 45, 240)}ms` }}
                      className="smooth-hover-card card-festive-sheen stagger-card-in rounded-2xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#1B1714] px-4 py-4 sm:px-5 sm:py-4 shadow-[0_2px_10px_-4px_rgba(43,22,8,0.08)] dark:shadow-[0_4px_14px_-6px_rgba(0,0,0,0.42)] hover:border-saffron-300/80 dark:hover:border-amber-700/60 flex flex-col justify-between gap-3 min-w-0"
                    >
                      <div className="flex items-start justify-between gap-3 min-w-0">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                            <p className="text-[19px] sm:text-[15px] font-semibold leading-snug text-stone-900 dark:text-stone-50 truncate">
                              {d.donorName}
                            </p>
                            {d.status === 'Pending' && (
                              <span className="inline-flex items-center gap-1 text-sm sm:text-[11px] font-semibold text-amber-700 dark:text-amber-400 shrink-0">
                                <Clock className="w-4 h-4 sm:w-3 sm:h-3" />
                                Pending
                              </span>
                            )}
                          </div>
                          <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1 truncate leading-snug">
                            {formatDate(d.date)} · {d.paymentMethod}
                            {d.receiptNo ? ` · ${d.receiptNo}` : ''}
                          </p>
                          {d.notes && (
                            <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1 line-clamp-2 sm:line-clamp-1 leading-relaxed">
                              {d.notes}
                            </p>
                          )}
                        </div>
                        <span
                          className={`font-mono tabular-nums text-[22px] sm:text-base font-bold shrink-0 leading-tight ${
                            d.status === 'Pending'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {formatINR(d.amount)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between pt-2.5 border-t border-stone-100 dark:border-stone-800/80">
                        <span className="text-sm sm:text-[11px] font-mono text-stone-500 dark:text-stone-400 truncate">
                          {d.donorPhone || d.receiptNo}
                        </span>
                        <div className="flex items-center gap-1 shrink-0 -mr-1">
                          <button
                            type="button"
                            onClick={() => setReceiptDonation(d)}
                            aria-label={`Receipt for ${d.donorName}`}
                            title="Receipt · पावती"
                            className="h-12 w-12 sm:h-9 sm:w-9 rounded-xl inline-flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 active:scale-95 transition-all cursor-pointer"
                          >
                            <Printer className="w-5 h-5 sm:w-4 sm:h-4" />
                          </button>
                          {permissions.canEditDonation && (
                            <button
                              type="button"
                              onClick={() => openEdit(d)}
                              aria-label={`Edit ${d.donorName}`}
                              title="Edit · संपादित करा"
                              className="h-12 w-12 sm:h-9 sm:w-9 rounded-xl inline-flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 active:scale-95 transition-all cursor-pointer"
                            >
                              <Pencil className="w-5 h-5 sm:w-4 sm:h-4" />
                            </button>
                          )}
                          {permissions.canDeleteDonation && (
                            <button
                              type="button"
                              onClick={() => requestDelete(d)}
                              aria-label={`Delete ${d.donorName}`}
                              title="Delete · हटवा"
                              className="h-12 w-12 sm:h-9 sm:w-9 rounded-xl inline-flex items-center justify-center text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 active:scale-95 transition-all cursor-pointer"
                            >
                              <Trash2 className="w-5 h-5 sm:w-4 sm:h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                }

                const primaryAmount = group.hasCompleted ? group.completedAmount : group.pendingAmount;
                const primaryIsPending = !group.hasCompleted && group.hasPending;

                return (
                  <div
                    key={group.key}
                    style={{ animationDelay: `${Math.min((idx % 6) * 45, 240)}ms` }}
                    className="group smooth-hover-card card-festive-sheen stagger-card-in rounded-2xl border border-amber-200/85 dark:border-amber-800/50 bg-gradient-to-br from-white via-white to-amber-50/40 dark:from-[#1B1714] dark:via-[#1B1714] dark:to-amber-950/15 px-4 py-4 sm:px-5 sm:py-4 shadow-[0_2px_12px_-4px_rgba(234,88,12,0.12)] dark:shadow-[0_4px_14px_-6px_rgba(0,0,0,0.45)] hover:border-saffron-400/85 dark:hover:border-amber-600/70 flex flex-col justify-between gap-3 min-w-0"
                  >
                    <button
                      type="button"
                      onClick={() => setActiveDonorKey(group.key)}
                      className="text-left flex items-start justify-between gap-3 min-w-0 w-full cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                          <p className="text-[19px] sm:text-[15px] font-semibold leading-snug text-stone-900 dark:text-stone-50 truncate group-hover:text-[#5A1818] dark:group-hover:text-amber-300 transition-colors">
                            {group.donorName}
                          </p>
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-saffron-100/90 dark:bg-saffron-900/40 text-saffron-800 dark:text-amber-300 text-xs sm:text-[11px] font-semibold tabular-nums shrink-0">
                            {group.entryCount} {lang === 'mr' ? 'देणग्या' : 'donations'}
                          </span>
                        </div>
                        <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1 truncate leading-snug">
                          {formatDonorDateSpan(group.earliestDate, group.latestDate)}
                        </p>
                        <p className="text-[14px] sm:text-[11px] text-stone-500 dark:text-stone-400 mt-0.5 truncate">
                          {group.paymentMethods.join(' · ')}
                          {group.festivalYears.length > 1 ? ` · ${group.festivalYears.join(', ')}` : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <span
                          className={`font-mono tabular-nums text-[22px] sm:text-base font-bold leading-tight block ${
                            primaryIsPending
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {formatINR(primaryAmount)}
                        </span>
                        {group.hasCompleted && group.hasPending && (
                          <span className="inline-flex items-center justify-end gap-1 text-xs sm:text-[10.5px] font-mono font-semibold text-amber-700 dark:text-amber-400 mt-0.5">
                            <Clock className="w-3 h-3 shrink-0" />
                            +{formatINR(group.pendingAmount)} Pending
                          </span>
                        )}
                        {primaryIsPending && (
                          <span className="inline-flex items-center justify-end gap-1 text-xs sm:text-[10.5px] font-semibold text-amber-700 dark:text-amber-400 mt-0.5">
                            <Clock className="w-3 h-3 shrink-0" />
                            Pending
                          </span>
                        )}
                      </div>
                    </button>

                    <div className="flex items-center justify-between pt-2.5 border-t border-amber-100/90 dark:border-stone-800/80 gap-2">
                      <span className="text-sm sm:text-[11px] font-mono text-stone-500 dark:text-stone-400 truncate">
                        {group.donorPhone || group.latestReceiptNo}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveDonorKey(group.key)}
                        className="inline-flex items-center gap-1 min-h-[40px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-xl text-sm sm:text-xs font-semibold text-saffron-700 dark:text-amber-300 hover:bg-saffron-100/70 dark:hover:bg-amber-950/50 active:scale-95 transition-all cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        <span>{lang === 'mr' ? `${group.entryCount} नोंदी पहा` : `View ${group.entryCount} entries`}</span>
                        <ChevronRight className="w-4 h-4 sm:w-3.5 sm:h-3.5 transition-transform group-hover:translate-x-0.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            : pagedDonations.map((d, idx) => (
                <div
                  key={d.id}
                  style={{ animationDelay: `${Math.min((idx % 6) * 45, 240)}ms` }}
                  className="smooth-hover-card card-festive-sheen stagger-card-in rounded-2xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#1B1714] px-4 py-4 sm:px-5 sm:py-4 shadow-[0_2px_10px_-4px_rgba(43,22,8,0.08)] dark:shadow-[0_4px_14px_-6px_rgba(0,0,0,0.42)] hover:border-saffron-300/80 dark:hover:border-amber-700/60 flex flex-col justify-between gap-3 min-w-0"
                >
                  <div className="flex items-start justify-between gap-3 min-w-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                        <p className="text-[19px] sm:text-[15px] font-semibold leading-snug text-stone-900 dark:text-stone-50 truncate">
                          {d.donorName}
                        </p>
                        {d.status === 'Pending' && (
                          <span className="inline-flex items-center gap-1 text-sm sm:text-[11px] font-semibold text-amber-700 dark:text-amber-400 shrink-0">
                            <Clock className="w-4 h-4 sm:w-3 sm:h-3" />
                            Pending
                          </span>
                        )}
                      </div>
                      <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1 truncate leading-snug">
                        {formatDate(d.date)} · {d.paymentMethod}
                        {d.receiptNo ? ` · ${d.receiptNo}` : ''}
                      </p>
                      {d.notes && (
                        <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1 line-clamp-2 sm:line-clamp-1 leading-relaxed">
                          {d.notes}
                        </p>
                      )}
                    </div>
                    <span
                      className={`font-mono tabular-nums text-[22px] sm:text-base font-bold shrink-0 leading-tight ${
                        d.status === 'Pending'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {formatINR(d.amount)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-2.5 border-t border-stone-100 dark:border-stone-800/80">
                    <span className="text-sm sm:text-[11px] font-mono text-stone-500 dark:text-stone-400 truncate">
                      {d.donorPhone || d.receiptNo}
                    </span>
                    <div className="flex items-center gap-1 shrink-0 -mr-1">
                      <button
                        type="button"
                        onClick={() => setReceiptDonation(d)}
                        aria-label={`Receipt for ${d.donorName}`}
                        title="Receipt · पावती"
                        className="h-12 w-12 sm:h-9 sm:w-9 rounded-xl inline-flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 active:scale-95 transition-all cursor-pointer"
                      >
                        <Printer className="w-5 h-5 sm:w-4 sm:h-4" />
                      </button>
                      {permissions.canEditDonation && (
                        <button
                          type="button"
                          onClick={() => openEdit(d)}
                          aria-label={`Edit ${d.donorName}`}
                          title="Edit · संपादित करा"
                          className="h-12 w-12 sm:h-9 sm:w-9 rounded-xl inline-flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 active:scale-95 transition-all cursor-pointer"
                        >
                          <Pencil className="w-5 h-5 sm:w-4 sm:h-4" />
                        </button>
                      )}
                      {permissions.canDeleteDonation && (
                        <button
                          type="button"
                          onClick={() => requestDelete(d)}
                          aria-label={`Delete ${d.donorName}`}
                          title="Delete · हटवा"
                          className="h-12 w-12 sm:h-9 sm:w-9 rounded-xl inline-flex items-center justify-center text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 active:scale-95 transition-all cursor-pointer"
                        >
                          <Trash2 className="w-5 h-5 sm:w-4 sm:h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
        </div>
        </Reveal>
        {totalPages > 1 && (
          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#1B1714] overflow-hidden">
            <PaginationBar
              page={safePage}
              totalPages={totalPages}
              totalItems={displayCount}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
            />
          </div>
        )}
        </div>
      )}

      {/* Minimal Add / Edit Donation Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit donation · देणगी संपादित करा' : 'Add donation · देणगी जोडा'}
        maxWidth="lg"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
            <Button
              variant="outline"
              onClick={() => setModalOpen(false)}
              className="w-full sm:w-auto rounded-xl"
            >
              Cancel · रद्द करा
            </Button>
            <Button
              type="submit"
              form="donation-form"
              disabled={submitting || !liveValidation.isValid}
              className="w-full sm:w-auto rounded-xl px-5"
            >
              {submitting ? 'Saving...' : 'Save donation · देणगी जतन करा'}
            </Button>
          </div>
        }
      >
        <form id="donation-form" onSubmit={handleSubmit} noValidate className="space-y-4">
          {/* Donor Type Toggle: Member vs Other Donor */}
          <div className="space-y-2">
            <Label>
              {lang === 'mr' ? 'देणगीदार प्रकार · Donor type' : 'Donor type · देणगीदार प्रकार'}
            </Label>
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-stone-100/90 dark:bg-stone-900/80 border border-stone-200/80 dark:border-stone-800">
              {(
                [
                  { id: 'member', label: lang === 'mr' ? 'सभासद (Member)' : 'Member · सभासद', Icon: UserCheck },
                  { id: 'other', label: lang === 'mr' ? 'इतर देणगीदार' : 'Other Donor · इतर', Icon: HeartHandshake },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = form.donorType === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleDonorTypeChange(id)}
                    className={`relative inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg text-[14px] sm:text-xs font-semibold transition-all cursor-pointer ${
                      active
                        ? 'bg-white dark:bg-[#231C17] text-[#5A1818] dark:text-amber-200 shadow-xs border border-amber-200/80 dark:border-amber-800/50'
                        : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200 border border-transparent'
                    }`}
                  >
                    <Icon className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional Member Name Dropdown (no Member ID, not mandatory) */}
          {form.donorType === 'member' && sortedMembers.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="d-member">
                {lang === 'mr' ? 'सभासद निवडा (ऐच्छिक)' : 'Select member (optional) · सभासद निवडा'}
              </Label>
              <Select
                id="d-member"
                value={form.memberId}
                onChange={(e) => handleSelectMember(e.target.value)}
                className={`rounded-xl ${selectedMember ? 'border-emerald-500/80' : ''}`}
              >
                <option value="">
                  {lang === 'mr'
                    ? '— सभासदाचे नाव निवडा किंवा खाली टाइप करा —'
                    : '— Select member or type name below —'}
                </option>
                {sortedMembers.map((m) => {
                  const normKey = (m.name || '').trim().replace(/\s+/g, ' ').toLowerCase();
                  const hasDup = (duplicateNameCounts.get(normKey) || 0) > 1;
                  return (
                    <option key={m.id} value={m.id}>
                      {hasDup && m.phone ? `${m.name} (${m.phone})` : m.name}
                    </option>
                  );
                })}
              </Select>
            </div>
          )}

          {/* Donor Name with Live Member Autocomplete Suggestions */}
          <div className="relative">
            <Label htmlFor="d-name">Donor name · देणगीदाराचे नाव *</Label>
            <Input
              id="d-name"
              required
              autoComplete="off"
              autoFocus={isDesktopPointer()}
              role={form.donorType === 'member' ? 'combobox' : undefined}
              aria-expanded={
                form.donorType === 'member' && nameSuggestionsOpen && memberSuggestions.length > 0
              }
              aria-autocomplete={form.donorType === 'member' ? 'list' : undefined}
              aria-controls={form.donorType === 'member' ? 'donor-member-suggestions' : undefined}
              value={form.donorName}
              onFocus={() => {
                if (form.donorType === 'member' && sortedMembers.length > 0) {
                  setNameSuggestionsOpen(true);
                  setHighlightedIdx(-1);
                }
              }}
              onBlur={() => {
                setNameSuggestionsOpen(false);
                setHighlightedIdx(-1);
              }}
              onKeyDown={(e) => {
                if (form.donorType !== 'member' || !nameSuggestionsOpen || memberSuggestions.length === 0) {
                  return;
                }
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setHighlightedIdx((prev) => (prev + 1) % memberSuggestions.length);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setHighlightedIdx((prev) => (prev <= 0 ? memberSuggestions.length - 1 : prev - 1));
                } else if (e.key === 'Enter' && highlightedIdx >= 0) {
                  e.preventDefault();
                  const chosen = memberSuggestions[highlightedIdx];
                  if (chosen) handleSelectMember(chosen.id);
                } else if (e.key === 'Escape') {
                  setNameSuggestionsOpen(false);
                  setHighlightedIdx(-1);
                }
              }}
              onChange={(e) => {
                const v = sanitizeNameInput(e.target.value, true);
                setForm((prev) => {
                  const stillSameMember =
                    prev.memberId &&
                    selectedMember &&
                    v.trim().toLowerCase() === selectedMember.name.trim().toLowerCase();
                  return {
                    ...prev,
                    donorName: v,
                    memberId: stillSameMember ? prev.memberId : '',
                  };
                });
                setErrors((p) => ({
                  ...p,
                  donorName: validateName(v, 'Donor name', { required: true, allowAmpersand: true, lang }) || '',
                }));
                if (form.donorType === 'member' && sortedMembers.length > 0) {
                  setNameSuggestionsOpen(true);
                  setHighlightedIdx(-1);
                }
              }}
              placeholder={
                form.donorType === 'member'
                  ? lang === 'mr'
                    ? 'सभासदाचे नाव टाइप करा (सूचना दिसतील)...'
                    : 'Type member name for suggestions...'
                  : 'e.g. A. B. Patil / सुरेश पाटील'
              }
              className={`rounded-xl ${
                errors.donorName
                  ? 'border-red-500 focus:border-red-500'
                  : form.donorName.trim() && !liveValidation.errs.donorName
                    ? 'border-emerald-500/80'
                    : ''
              }`}
            />

            {form.donorType === 'member' &&
              nameSuggestionsOpen &&
              memberSuggestions.length > 0 && (
                <div
                  id="donor-member-suggestions"
                  role="listbox"
                  className="absolute left-0 right-0 top-full mt-1.5 z-50 max-h-56 overflow-y-auto rounded-xl border border-amber-200/90 dark:border-amber-800/60 bg-white dark:bg-[#1E1915] shadow-[0_14px_34px_-10px_rgba(43,22,8,0.28)] dark:shadow-[0_14px_34px_-10px_rgba(0,0,0,0.65)] py-1"
                >
                  {memberSuggestions.map((m, idx) => {
                    const isHighlighted = idx === highlightedIdx;
                    const isSelected = m.id === form.memberId;
                    const subParts = [m.phone, m.designation, m.address].filter(Boolean);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected || isHighlighted}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleSelectMember(m.id);
                        }}
                        onMouseEnter={() => setHighlightedIdx(idx)}
                        className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-2.5 transition-colors cursor-pointer ${
                          isHighlighted
                            ? 'bg-saffron-50 dark:bg-amber-950/45'
                            : 'hover:bg-saffron-50/70 dark:hover:bg-amber-950/30'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-[15px] sm:text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                            {m.name}
                          </p>
                          {subParts.length > 0 && (
                            <p className="text-[13px] sm:text-xs text-stone-500 dark:text-stone-400 truncate mt-0.5">
                              {subParts.join(' · ')}
                            </p>
                          )}
                        </div>
                        {isSelected && (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

            {errors.donorName && (
              <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 animate-shake-x">{errors.donorName}</p>
            )}

            {form.donorType === 'member' && selectedMember && (
              <div className="mt-2 rounded-xl border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/55 dark:bg-emerald-950/20 px-3.5 py-2 text-[13px] sm:text-xs text-stone-700 dark:text-stone-300 space-y-0.5">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-300">
                  <UserCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {lang === 'mr' ? 'सभासद माहिती आपोआप भरली आहे' : 'Auto-filled from member profile'}
                  </span>
                </div>
                {(selectedMember.email || selectedMember.address) && (
                  <p className="text-stone-600 dark:text-stone-400 break-words">
                    {[selectedMember.email, selectedMember.address].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="d-phone">Mobile · मोबाईल (10 digits)</Label>
              <Input
                id="d-phone"
                type="tel"
                inputMode="numeric"
                value={form.donorPhone}
                onChange={(e) => {
                  const v = sanitizePhoneInput(e.target.value);
                  setForm({ ...form, donorPhone: v });
                  setErrors((p) => ({
                    ...p,
                    donorPhone: v.trim() ? validatePhone(v, false, lang) || '' : '',
                  }));
                }}
                placeholder="e.g. 9820123456"
                className={`rounded-xl font-mono ${
                  errors.donorPhone
                    ? 'border-red-500 focus:border-red-500'
                    : form.donorPhone.trim() && !liveValidation.errs.donorPhone
                      ? 'border-emerald-500/80'
                      : ''
                }`}
              />
              {errors.donorPhone && (
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 animate-shake-x">{errors.donorPhone}</p>
              )}
            </div>

            <div>
              <Label htmlFor="d-amount">Amount (₹) · रक्कम *</Label>
              <Input
                id="d-amount"
                type="text"
                inputMode="decimal"
                required
                value={form.amount}
                onChange={(e) => {
                  const v = sanitizeNumberInput(e.target.value, 9, true);
                  setForm({ ...form, amount: v });
                  setErrors((p) => ({
                    ...p,
                    amount: validateAmount(v, 'Amount', lang) || '',
                  }));
                }}
                placeholder="e.g. 1100 or 2500.50"
                className={`rounded-xl font-mono tabular-nums ${
                  errors.amount
                    ? 'border-red-500 focus:border-red-500'
                    : form.amount.trim() && !liveValidation.errs.amount
                      ? 'border-emerald-500/80'
                      : ''
                }`}
              />
              {errors.amount && (
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5">{errors.amount}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="d-mode">Payment mode · पैसे भरण्याची पद्धत</Label>
              <Select
                id="d-mode"
                value={form.paymentMethod}
                onChange={(e) =>
                  setForm({ ...form, paymentMethod: e.target.value as PaymentMethod })
                }
                className="rounded-xl"
              >
                {PAYMENT_METHODS.map((pm) => (
                  <option key={pm} value={pm}>
                    {pm.toUpperCase()}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <Label htmlFor="d-date">Date · तारीख *</Label>
              <Input
                id="d-date"
                type="date"
                required
                value={form.date}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  const nextYear = nextDate.length >= 4 ? nextDate.slice(0, 4) : form.festivalYear;
                  setForm({ ...form, date: nextDate, festivalYear: nextYear });
                  setErrors((p) => ({
                    ...p,
                    date: validateDate(nextDate, true, { allowFuture: true, lang }) || '',
                  }));
                }}
                className={`rounded-xl ${errors.date ? 'border-red-500' : ''}`}
              />
              {errors.date && (
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5">{errors.date}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="d-receipt">Receipt no. · पावती क्रमांक</Label>
              <Input
                id="d-receipt"
                value={form.receiptNo}
                onChange={(e) => {
                  const v = e.target.value;
                  setForm({ ...form, receiptNo: v });
                  const fy = Number(form.festivalYear) || new Date().getFullYear();
                  const existingReceipts = donations
                    .filter((d) => d.festivalYear === fy && d.id !== editing?.id)
                    .map((d) => d.receiptNo);
                  setErrors((p) => ({
                    ...p,
                    receiptNo: v.trim()
                      ? validateReceiptNo(v, existingReceipts, { required: false, lang }) || ''
                      : '',
                  }));
                }}
                placeholder="Auto-generated if blank"
                className={`rounded-xl font-mono ${errors.receiptNo ? 'border-red-500' : ''}`}
              />
              {errors.receiptNo && (
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5">{errors.receiptNo}</p>
              )}
            </div>

            <div>
              <Label htmlFor="d-year">Festival Year · उत्सव वर्ष</Label>
              <Select
                id="d-year"
                value={form.festivalYear}
                onChange={(e) => setForm({ ...form, festivalYear: e.target.value })}
                className="rounded-xl font-mono"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div>
            <Label htmlFor="d-note">Note · नोंद</Label>
            <Textarea
              id="d-note"
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Optional note..."
              className="rounded-xl"
            />
          </div>

          {/* Pending / Completed Donation Status Action */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50/80 dark:bg-stone-900/50 px-4 py-3">
            <div className="flex items-center gap-2 text-base sm:text-xs">
              {form.status === 'Pending' ? (
                <>
                  <Clock className="w-5 h-5 sm:w-4 sm:h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span className="font-semibold text-amber-800 dark:text-amber-300">
                    Pending Donation · प्रलंबित देणगी
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-5 h-5 sm:w-4 sm:h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="font-semibold text-emerald-800 dark:text-emerald-300">
                    Completed Donation · पूर्ण देणगी
                  </span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() =>
                setForm((prev) => ({
                  ...prev,
                  status: prev.status === 'Pending' ? 'Completed' : 'Pending',
                }))
              }
              className={`inline-flex items-center justify-center gap-2 min-h-[48px] sm:min-h-0 sm:h-9 px-4 sm:px-3.5 rounded-xl text-base sm:text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                form.status === 'Pending'
                  ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50'
                  : 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50'
              }`}
            >
              {form.status === 'Pending' ? (
                <>
                  <CheckCircle2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                  <span>Remove Pending · प्रलंबित काढा</span>
                </>
              ) : (
                <>
                  <Clock className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                  <span>Set Pending · प्रलंबित करा</span>
                </>
              )}
            </button>
          </div>
        </form>
      </Modal>

      {/* Clean Donation Receipt Modal */}
      <Modal
        open={Boolean(receiptDonation)}
        onClose={() => setReceiptDonation(null)}
        title="Donation Receipt · देणगी पावती"
        subtitle={receiptDonation ? receiptDonation.receiptNo : undefined}
        maxWidth="md"
      >
        {receiptDonation && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/40 dark:bg-amber-950/15 p-5 space-y-3.5">
              <div className="text-center border-b border-amber-200/80 dark:border-amber-900/50 pb-3.5">
                <p className="text-[19px] sm:text-base font-bold leading-snug text-[#5A1818] dark:text-amber-300">
                  {settings.mandalName}
                </p>
                <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1">
                  {settings.address}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 text-[15px] sm:text-xs">
                <div>
                  <span className="text-stone-500 block">Receipt No.</span>
                  <span className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                    {receiptDonation.receiptNo}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-stone-500 block">Date</span>
                  <span className="font-mono text-stone-900 dark:text-stone-100">
                    {formatDate(receiptDonation.date)}
                  </span>
                </div>
                <div>
                  <span className="text-stone-500 block">Donor</span>
                  <span className="font-semibold text-stone-900 dark:text-stone-100">
                    {receiptDonation.donorName}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-stone-500 block">Mode</span>
                  <span className="text-stone-900 dark:text-stone-100">
                    {receiptDonation.paymentMethod}
                  </span>
                </div>
              </div>
              <div className="rounded-xl bg-white dark:bg-[#1B1714] border border-amber-200/70 dark:border-stone-800 px-4 py-3.5 flex items-center justify-between gap-2">
                <span className="text-base sm:text-xs text-stone-600 dark:text-stone-400">Amount · रक्कम</span>
                <span className="font-mono tabular-nums text-[26px] sm:text-xl font-bold text-emerald-700 dark:text-emerald-400">
                  {formatINR(receiptDonation.amount)}
                </span>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
              <Button
                variant="outline"
                onClick={() => setReceiptDonation(null)}
                className="w-full sm:w-auto rounded-xl"
              >
                Close
              </Button>
              <Button
                onClick={async () => {
                  try {
                    await downloadDonationReceiptPDF(receiptDonation, settings);
                    toast.success(`Downloaded receipt ${receiptDonation.receiptNo}`);
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : 'Failed to download receipt PDF');
                  }
                }}
                className="w-full sm:w-auto rounded-xl"
              >
                <Printer className="w-4 h-4" />
                Download PDF
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Combined Donor History Modal (Individual Monthly / Repeat Entries) */}
      <Modal
        open={Boolean(activeDonorGroup)}
        onClose={() => setActiveDonorKey(null)}
        title={activeDonorGroup ? activeDonorGroup.donorName : ''}
        subtitle={
          activeDonorGroup
            ? [
                activeDonorGroup.donorPhone || undefined,
                `${activeDonorGroup.entryCount} ${lang === 'mr' ? 'देणग्या' : activeDonorGroup.entryCount === 1 ? 'donation' : 'donations'}`,
              ]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
        maxWidth="lg"
        footer={
          activeDonorGroup ? (
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <Button
                variant="outline"
                onClick={() => setActiveDonorKey(null)}
                className="w-full sm:w-auto rounded-xl"
              >
                Close · बंद करा
              </Button>
              {permissions.canRecordDonation && (
                <Button
                  onClick={() => openAddForDonor(activeDonorGroup)}
                  className="w-full sm:w-auto rounded-xl"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add donation · देणगी जोडा</span>
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {activeDonorGroup && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-amber-200/90 dark:border-amber-800/60 bg-amber-50/55 dark:bg-amber-950/20 p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[14px] sm:text-xs text-stone-600 dark:text-stone-400">
                  {yearFilter === 'All'
                    ? lang === 'mr'
                      ? 'एकूण देणगी'
                      : 'Total Contribution'
                    : lang === 'mr'
                      ? `${yearFilter} मधील एकूण देणगी`
                      : `Total in ${yearFilter}`}
                </p>
                <p
                  className={`font-mono tabular-nums text-[28px] sm:text-2xl font-bold leading-tight mt-0.5 ${
                    activeDonorGroup.hasCompleted
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {formatINR(
                    activeDonorGroup.hasCompleted
                      ? activeDonorGroup.completedAmount
                      : activeDonorGroup.pendingAmount,
                  )}
                </p>
                {activeDonorGroup.hasCompleted && activeDonorGroup.hasPending && (
                  <p className="text-[13px] sm:text-xs font-mono font-semibold text-amber-700 dark:text-amber-400 mt-0.5">
                    + {formatINR(activeDonorGroup.pendingAmount)} Pending
                  </p>
                )}
              </div>
              <div className="text-right text-[14px] sm:text-xs text-stone-600 dark:text-stone-400">
                <p className="font-semibold text-stone-800 dark:text-stone-200 tabular-nums">
                  {activeDonorGroup.entryCount} {lang === 'mr' ? 'पावत्या' : 'entries'}
                </p>
                <p className="font-mono mt-0.5">
                  {formatDonorDateSpan(activeDonorGroup.earliestDate, activeDonorGroup.latestDate)}
                </p>
              </div>
            </div>

            <div className="divide-y divide-stone-200/80 dark:divide-stone-800 max-h-[52vh] overflow-y-auto pr-1">
              {activeDonorGroup.entries.map((d) => (
                <div
                  key={d.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-mono text-[15px] sm:text-xs font-semibold text-stone-900 dark:text-stone-100">
                        {formatDate(d.date)}
                      </span>
                      <span className="text-[14px] sm:text-xs text-stone-500 dark:text-stone-400">
                        {d.paymentMethod}
                      </span>
                      {d.receiptNo && (
                        <span className="font-mono text-[13px] sm:text-[11px] text-stone-500 dark:text-stone-400">
                          · {d.receiptNo}
                        </span>
                      )}
                      {d.status === 'Pending' && (
                        <span className="inline-flex items-center gap-1 text-xs sm:text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                          <Clock className="w-3 h-3" />
                          Pending
                        </span>
                      )}
                    </div>
                    {d.notes && (
                      <p className="text-[14px] sm:text-xs text-stone-600 dark:text-stone-400 mt-0.5 leading-snug">
                        {d.notes}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                    <span
                      className={`font-mono tabular-nums text-[19px] sm:text-sm font-bold ${
                        d.status === 'Pending'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {formatINR(d.amount)}
                    </span>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => setReceiptDonation(d)}
                        aria-label={`Receipt ${d.receiptNo}`}
                        title="Receipt · पावती"
                        className="h-10 w-10 sm:h-8 sm:w-8 rounded-lg inline-flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 active:scale-95 transition-all cursor-pointer"
                      >
                        <Printer className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                      </button>
                      {permissions.canEditDonation && (
                        <button
                          type="button"
                          onClick={() => openEdit(d)}
                          aria-label={`Edit ${d.receiptNo}`}
                          title="Edit · संपादित करा"
                          className="h-10 w-10 sm:h-8 sm:w-8 rounded-lg inline-flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 active:scale-95 transition-all cursor-pointer"
                        >
                          <Pencil className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                      )}
                      {permissions.canDeleteDonation && (
                        <button
                          type="button"
                          onClick={() => requestDelete(d)}
                          aria-label={`Delete ${d.receiptNo}`}
                          title="Delete · हटवा"
                          className="h-10 w-10 sm:h-8 sm:w-8 rounded-lg inline-flex items-center justify-center text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 active:scale-95 transition-all cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        loading={submitting}
        title="Delete donation · देणगी हटवा"
        description={`Delete donation from "${deleting?.donorName}" (${deleting ? formatINR(deleting.amount) : ''})?`}
      />

      <ExportReportModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        kind="donations"
        donations={donations}
        settings={settings}
        availableYears={availableYears}
        defaultYear={yearFilter}
        defaultPayment={paymentFilter}
      />
    </div>
  );
}
