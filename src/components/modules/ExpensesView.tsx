import { Check, Download, Pencil, Plus, Receipt, Search, Trash2 } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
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
  validateAmount,
  validateDate,
  validateName,
  validateRequiredText,
} from '../../lib/validation';
import { triggerConfetti } from '../../lib/motion';
import type { Expense, MandalSnapshot, PaymentMethod } from '../../types/mandal';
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

interface ExpensesViewProps {
  snapshot: MandalSnapshot;
  onRefresh: () => Promise<void>;
  onRequireAuth: () => void;
  openCreateSignal?: number;
  onConsumeCreateSignal?: () => void;
}

const PAYMENT_METHODS: PaymentMethod[] = ['Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Other'];

interface ExpenseFormState {
  title: string;
  date: string;
  festivalYear: string;
  quantity: string;
  unitPrice: string;
  paymentMethod: PaymentMethod;
  paidTo: string;
  notes: string;
}

const EMPTY_FORM: ExpenseFormState = {
  title: '',
  date: todayYmd(),
  festivalYear: todayYmd().slice(0, 4),
  quantity: '1',
  unitPrice: '',
  paymentMethod: 'Cash',
  paidTo: '',
  notes: '',
};

export function ExpensesView({
  snapshot,
  onRefresh,
  onRequireAuth,
  openCreateSignal,
  onConsumeCreateSignal,
}: ExpensesViewProps) {
  const { lang } = useI18n();
  const { expenses, settings, permissions, festivalYears = [] } = snapshot;
  const currentYear = useAutoCurrentYear();

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [yearFilter, setYearFilter] = useState<string>('All');
  const [paymentFilter, setPaymentFilter] = useState<'All' | PaymentMethod>('All');
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [form, setForm] = useState<ExpenseFormState>(EMPTY_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState<Expense | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const inFlightRef = useRef(false);
  const PAGE_SIZE = 18;

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, yearFilter, paymentFilter]);

  const availableYears = useMemo(
    () =>
      getAllPastAndCurrentYears(
        [
          ...festivalYears.map((y) => y.year),
          ...expenses.map((e) => e.festivalYear || Number(e.date.slice(0, 4))),
        ],
        currentYear,
      ),
    [festivalYears, expenses, currentYear],
  );

  const liveValidation = useMemo(() => {
    const errs: Record<string, string> = {};
    const tErr = validateRequiredText(form.title, 'Title', 2, lang);
    if (tErr) errs.title = tErr;
    const dErr = validateDate(form.date, true, { allowFuture: true, lang });
    if (dErr) errs.date = dErr;
    const qErr = validateAmount(form.quantity, 'Quantity', lang);
    if (qErr) errs.quantity = qErr;
    const pErr = validateAmount(form.unitPrice, 'Unit price', lang);
    if (pErr) errs.unitPrice = pErr;
    if (form.paidTo.trim()) {
      const vErr = validateName(form.paidTo, 'Paid to', { required: false, allowAmpersand: true, lang });
      if (vErr) errs.paidTo = vErr;
    }
    return { errs, isValid: Object.keys(errs).length === 0 };
  }, [form, lang]);

  const handledSignalRef = useRef(0);
  const latestRef = useRef({
    canSubmitExpense: permissions.canSubmitExpense,
    onRequireAuth,
    onConsumeCreateSignal,
  });
  latestRef.current = {
    canSubmitExpense: permissions.canSubmitExpense,
    onRequireAuth,
    onConsumeCreateSignal,
  };

  useEffect(() => {
    if (!openCreateSignal || openCreateSignal <= 0 || openCreateSignal === handledSignalRef.current) {
      return;
    }
    handledSignalRef.current = openCreateSignal;
    latestRef.current.onConsumeCreateSignal?.();
    if (!latestRef.current.canSubmitExpense) {
      latestRef.current.onRequireAuth();
    } else {
      setEditing(null);
      setForm({ ...EMPTY_FORM, date: todayYmd() });
      setErrors({});
      setModalOpen(true);
    }
  }, [openCreateSignal]);

  const computedTotal = useMemo(() => {
    const qty = Number(form.quantity) || 0;
    const price = Number(form.unitPrice) || 0;
    return qty * price;
  }, [form.quantity, form.unitPrice]);

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return expenses.filter((e) => {
      const yr = String(e.festivalYear || Number(e.date.slice(0, 4)));
      if (yearFilter !== 'All' && yr !== yearFilter) return false;
      if (paymentFilter !== 'All' && e.paymentMethod !== paymentFilter) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        e.vendorName.toLowerCase().includes(q) ||
        e.paymentMethod.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q)
      );
    });
  }, [expenses, debouncedSearch, yearFilter, paymentFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedExpenses = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage],
  );

  const totalSpent = useMemo(
    () => filtered.filter((e) => e.status === 'Approved').reduce((s, e) => s + e.amount, 0),
    [filtered],
  );

  const openAdd = () => {
    if (!permissions.canSubmitExpense) {
      onRequireAuth();
      return;
    }
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      date: todayYmd(),
      festivalYear: yearFilter !== 'All' ? yearFilter : String(currentYear),
    });
    setErrors({});
    setModalOpen(true);
  };

  const openEdit = (exp: Expense) => {
    if (!permissions.canApproveExpense && !permissions.canSubmitExpense) {
      onRequireAuth();
      return;
    }
    const qty = exp.quantity && exp.quantity > 0 ? exp.quantity : 1;
    const unit =
      exp.unitPrice !== undefined && exp.unitPrice > 0
        ? exp.unitPrice
        : Math.round(exp.amount / qty);
    setEditing(exp);
    setForm({
      title: exp.title,
      date: exp.date,
      festivalYear: String(exp.festivalYear || Number(exp.date.slice(0, 4)) || currentYear),
      quantity: String(qty),
      unitPrice: String(unit),
      paymentMethod: exp.paymentMethod,
      paidTo: exp.vendorName || '',
      notes: exp.description || '',
    });
    setErrors({});
    setModalOpen(true);
  };

  const requestDelete = (exp: Expense) => {
    if (!permissions.canDeleteExpense) {
      onRequireAuth();
      return;
    }
    setDeleting(exp);
  };

  const handleQuickApprove = async (exp: Expense) => {
    if (!permissions.canApproveExpense) {
      onRequireAuth();
      return;
    }
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      await api.reviewExpense(exp.id, { status: 'Approved' });
      triggerConfetti({ count: 48 });
      toast.success(`Approved ${exp.title}`);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Approval failed');
    } finally {
      inFlightRef.current = false;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    setErrors(liveValidation.errs);
    if (!liveValidation.isValid) {
      toast.error(Object.values(liveValidation.errs)[0]);
      return;
    }

    const qtyNum = Number(form.quantity);
    const priceNum = Number(form.unitPrice);
    const totalAmount = Math.round(qtyNum * priceNum * 100) / 100;

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const payload = {
        title: form.title.trim(),
        date: form.date,
        festivalYear: Number(form.festivalYear) || Number(form.date.slice(0, 4)) || new Date().getFullYear(),
        quantity: qtyNum,
        unitPrice: priceNum,
        amount: totalAmount,
        paymentMethod: form.paymentMethod,
        vendorName: form.paidTo.trim(),
        description: form.notes.trim(),
        category: editing?.category || 'General',
        autoApprove: permissions.canApproveExpense,
      };

      if (editing) {
        await api.updateExpense(editing.id, payload);
        toast.success(`Updated ${payload.title}`);
      } else {
        await api.createExpense(payload);
        triggerConfetti({ count: 48 });
        toast.success(`Saved expense ${payload.title}`);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save expense');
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
      await api.deleteExpense(deletedId);
      if (editing?.id === deletedId) {
        setEditing(null);
        setModalOpen(false);
      }
      toast.success(`Deleted ${deleting.title}`);
      setDeleting(null);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete expense');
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
            Expenses
          </h1>
          <div className="mt-1 space-y-1 sm:space-y-0">
            <p className="text-base sm:text-sm text-stone-600 dark:text-stone-400 tabular-nums leading-relaxed">
              खर्च नोंदी · {filtered.length}
              <span className="hidden sm:inline">
                {' '}·{' '}
                <span className="font-mono font-semibold text-vermilion-600 dark:text-red-400">
                  <AnimatedCounter value={totalSpent} format={formatINR} />
                </span>
              </span>
            </p>
            <div className="sm:hidden font-mono tabular-nums text-[28px] font-bold leading-tight text-vermilion-600 dark:text-red-400">
              <AnimatedCounter value={totalSpent} format={formatINR} />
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
            <span>Export Expenses</span>
          </Button>
          {permissions.canSubmitExpense && (
            <Button
              onClick={openAdd}
              className="w-full sm:w-auto rounded-xl px-5 bg-saffron-600 hover:bg-saffron-700 text-white shadow-sm"
            >
              <Plus className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
              <span>Add expense · खर्च जोडा</span>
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
            placeholder="Search expenses · खर्च शोधा..."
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
      </div>

      {/* Minimal Attractive Expense Cards */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#1B1714]">
          <EmptyState
            icon={<Receipt className="w-5 h-5" />}
            title="No expenses found · खर्च आढळला नाही"
            description={
              permissions.canSubmitExpense
                ? "Tap 'Add expense' to quickly log a Mandal expense."
                : 'No expenses match the current search or filter.'
            }
            action={
              permissions.canSubmitExpense ? (
                <Button onClick={openAdd} className="rounded-xl">
                  <Plus className="w-4 h-4" />
                  Add expense · खर्च जोडा
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-4">
        <Reveal direction="up" delay={30}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
          {pagedExpenses.map((exp, idx) => (
            <div
              key={exp.id}
              style={{ animationDelay: `${Math.min((idx % 6) * 45, 240)}ms` }}
              className="smooth-hover-card card-festive-sheen stagger-card-in rounded-2xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#1B1714] px-4 py-4 sm:px-5 sm:py-4 shadow-[0_2px_10px_-4px_rgba(43,22,8,0.08)] dark:shadow-[0_4px_14px_-6px_rgba(0,0,0,0.42)] hover:border-saffron-300/80 dark:hover:border-amber-700/60 flex flex-col justify-between gap-3 min-w-0"
            >
              <div className="flex items-start justify-between gap-3 min-w-0">
                <div className="min-w-0 flex-1">
                  <p className="text-[19px] sm:text-[15px] font-semibold leading-snug text-stone-900 dark:text-stone-50 truncate">
                    {exp.title}
                  </p>
                  <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1 truncate leading-snug">
                    {formatDate(exp.date)} · {exp.paymentMethod}
                    {exp.quantity && exp.quantity > 1 && exp.unitPrice
                      ? ` · ${exp.quantity} × ${formatINR(exp.unitPrice)}`
                      : ''}
                  </p>
                  {(exp.vendorName || exp.description) && (
                    <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1 line-clamp-2 sm:line-clamp-1 leading-relaxed">
                      {[exp.vendorName, exp.description].filter(Boolean).join(' — ')}
                    </p>
                  )}
                </div>
                <span className="font-mono tabular-nums text-[22px] sm:text-base font-bold text-vermilion-600 dark:text-red-400 shrink-0 leading-tight">
                  {formatINR(exp.amount)}
                </span>
              </div>

              <div className="flex items-center justify-between pt-2.5 border-t border-stone-100 dark:border-stone-800/80">
                <span className="text-sm sm:text-[11px] font-medium text-stone-500 dark:text-stone-400 truncate">
                  {exp.status === 'Pending'
                    ? 'Pending approval'
                    : exp.status === 'Rejected'
                      ? 'Rejected'
                      : exp.vendorName || exp.paymentMethod}
                </span>

                <div className="flex items-center gap-1 shrink-0 -mr-1">
                  {exp.status === 'Pending' && permissions.canApproveExpense && (
                    <button
                      type="button"
                      onClick={() => void handleQuickApprove(exp)}
                      aria-label={`Approve ${exp.title}`}
                      title="Approve · मंजूर करा"
                      className="h-12 w-12 sm:h-9 sm:w-9 rounded-xl inline-flex items-center justify-center text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 active:scale-95 transition-all cursor-pointer"
                    >
                      <Check className="w-5 h-5 sm:w-4 sm:h-4" />
                    </button>
                  )}
                  {permissions.canApproveExpense && (
                    <button
                      type="button"
                      onClick={() => openEdit(exp)}
                      aria-label={`Edit ${exp.title}`}
                      title="Edit · संपादित करा"
                      className="h-12 w-12 sm:h-9 sm:w-9 rounded-xl inline-flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 active:scale-95 transition-all cursor-pointer"
                    >
                      <Pencil className="w-5 h-5 sm:w-4 sm:h-4" />
                    </button>
                  )}
                  {permissions.canDeleteExpense && (
                    <button
                      type="button"
                      onClick={() => requestDelete(exp)}
                      aria-label={`Delete ${exp.title}`}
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
              totalItems={filtered.length}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
            />
          </div>
        )}
        </div>
      )}

      {/* Minimal Add / Edit Expense Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit expense · खर्च संपादित करा' : 'Add expense · खर्च जोडा'}
        maxWidth="lg"
        footer={
          <div className="space-y-3">
            <div className="flex items-center justify-between text-base sm:text-sm">
              <span className="font-semibold sm:font-medium text-stone-700 dark:text-stone-300">Total · एकूण</span>
              <span className="font-mono tabular-nums font-bold text-vermilion-600 dark:text-red-400 text-[24px] sm:text-base">
                ₹
                {computedTotal.toLocaleString('en-IN', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
            </div>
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
                form="expense-form"
                disabled={submitting || !liveValidation.isValid}
                className="w-full sm:w-auto rounded-xl px-5"
              >
                {submitting ? 'Saving...' : 'Save expense · खर्च जतन करा'}
              </Button>
            </div>
          </div>
        }
      >
        <form id="expense-form" onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <Label htmlFor="e-title">Title · खर्चाचे नाव *</Label>
            <Input
              id="e-title"
              required
              autoFocus={isDesktopPointer()}
              value={form.title}
              onChange={(e) => {
                setForm({ ...form, title: e.target.value });
                if (errors.title) setErrors((p) => ({ ...p, title: '' }));
              }}
              placeholder="e.g. Flowers & Garland, Prasad, Lighting"
              className="rounded-xl"
            />
            {errors.title && (
              <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5">{errors.title}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="e-date">Date · तारीख *</Label>
              <Input
                id="e-date"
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

            <div>
              <Label htmlFor="e-qty">Quantity · प्रमाण *</Label>
              <Input
                id="e-qty"
                type="text"
                inputMode="decimal"
                required
                value={form.quantity}
                onChange={(e) => {
                  const v = sanitizeNumberInput(e.target.value, 6, true);
                  setForm({ ...form, quantity: v });
                  setErrors((p) => ({
                    ...p,
                    quantity: validateAmount(v, 'Quantity', lang) || '',
                  }));
                }}
                placeholder="1"
                className={`rounded-xl font-mono tabular-nums ${
                  errors.quantity
                    ? 'border-red-500'
                    : form.quantity.trim() && !liveValidation.errs.quantity
                      ? 'border-emerald-500/80'
                      : ''
                }`}
              />
              {errors.quantity && (
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5">{errors.quantity}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="e-price">Unit price (₹) · दर *</Label>
              <Input
                id="e-price"
                type="text"
                inputMode="decimal"
                required
                value={form.unitPrice}
                onChange={(e) => {
                  const v = sanitizeNumberInput(e.target.value, 9, true);
                  setForm({ ...form, unitPrice: v });
                  setErrors((p) => ({
                    ...p,
                    unitPrice: validateAmount(v, 'Unit price', lang) || '',
                  }));
                }}
                placeholder="e.g. 500 or 1250.50"
                className={`rounded-xl font-mono tabular-nums ${
                  errors.unitPrice
                    ? 'border-red-500'
                    : form.unitPrice.trim() && !liveValidation.errs.unitPrice
                      ? 'border-emerald-500/80'
                      : ''
                }`}
              />
              {errors.unitPrice && (
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5">{errors.unitPrice}</p>
              )}
            </div>

            <div>
              <Label htmlFor="e-mode">Payment mode · पैसे भरण्याची पद्धत</Label>
              <Select
                id="e-mode"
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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="e-paidto">Paid to · कोणाला दिले</Label>
              <Input
                id="e-paidto"
                value={form.paidTo}
                onChange={(e) => {
                  const v = sanitizeNameInput(e.target.value, true);
                  setForm({ ...form, paidTo: v });
                  setErrors((p) => ({
                    ...p,
                    paidTo: v.trim()
                      ? validateName(v, 'Paid to', { required: false, allowAmpersand: true, lang }) || ''
                      : '',
                  }));
                }}
                placeholder="e.g. Ganesh Florists"
                className={`rounded-xl ${errors.paidTo ? 'border-red-500' : ''}`}
              />
              {errors.paidTo && (
                <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5">{errors.paidTo}</p>
              )}
            </div>

            <div>
              <Label htmlFor="e-year">Festival Year · वर्ष</Label>
              <Select
                id="e-year"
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
            <Label htmlFor="e-note">Note · नोंद</Label>
            <Textarea
              id="e-note"
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Optional note..."
              className="rounded-xl"
            />
          </div>

        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        loading={submitting}
        title="Delete expense · खर्च हटवा"
        description={`Delete "${deleting?.title}" (${deleting ? formatINR(deleting.amount) : ''})?`}
      />

      <ExportReportModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        kind="expenses"
        expenses={expenses}
        settings={settings}
        availableYears={availableYears}
        defaultYear={yearFilter}
        defaultPayment={paymentFilter}
      />
    </div>
  );
}
