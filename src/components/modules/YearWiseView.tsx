import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpRight,
  CalendarRange,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  History,
  IndianRupee,
  Loader2,
  Plus,
  Search,
  Trash2,
  TrendingUp,
  Upload,
  Users,
  Wallet,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { formatDonorDateSpan, groupDonationsByDonor } from '../../lib/donorGrouping';
import { useI18n } from '../../lib/i18n';
import {
  cn,
  formatDate,
  formatINR,
  formatNumber,
  getAllPastAndCurrentYears,
  readFileAsDataUrl,
  useAutoCurrentYear,
  useDebouncedValue,
} from '../../lib/utils';
import {
  sanitizeNumberInput,
  validateExtractedRecord,
  validateYear,
} from '../../lib/validation';
import { triggerConfetti } from '../../lib/motion';
import type {
  AiExtractedRecordItem,
  Donation,
  MandalSnapshot,
  PaymentMethod,
} from '../../types/mandal';
import { Reveal } from '../ui/Reveal';
import {
  AnimatedCounter,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Label,
  Modal,
  PaginationBar,
  Select,
} from '../ui/primitives';

interface YearWiseViewProps {
  snapshot: MandalSnapshot;
  onRefresh: () => Promise<void>;
  onRequireAuth: () => void;
}

interface ComputedYearLedger {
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

export function YearWiseView({ snapshot, onRefresh, onRequireAuth }: YearWiseViewProps) {
  const { lang } = useI18n();
  const reducedMotion = useReducedMotion();
  const { donations, expenses, festivalYears = [], settings, permissions } = snapshot;
  const currentYear = useAutoCurrentYear();

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [activeTab, setActiveTab] = useState<'ledger' | 'comparison'>('ledger');

  const allDropdownYears = useMemo(
    () =>
      getAllPastAndCurrentYears(
        [
          ...festivalYears.map((y) => y.year),
          ...donations.map((d) => d.festivalYear || Number(d.date.slice(0, 4))),
          ...expenses.map((e) => e.festivalYear || Number(e.date.slice(0, 4))),
        ],
        currentYear,
      ),
    [festivalYears, donations, expenses, currentYear],
  );

  // Compute chronological year-wise financial ledger 100% from real DB records
  const yearLedgers = useMemo<ComputedYearLedger[]>(() => {
    const yearSet = new Set<number>([currentYear, selectedYear, ...festivalYears.map((y) => y.year)]);
    donations.forEach((d) => yearSet.add(d.festivalYear || Number(d.date.slice(0, 4)) || currentYear));
    expenses.forEach((e) => yearSet.add(e.festivalYear || Number(e.date.slice(0, 4)) || currentYear));
    const sortedYears = Array.from(yearSet).sort((a, b) => a - b);
    const cfgMap = new Map(festivalYears.map((y) => [y.year, y]));

    const result: ComputedYearLedger[] = [];
    let prevClosing = 0;
    let prevCollection: number | null = null;

    for (const year of sortedYears) {
      const cfg = cfgMap.get(year);
      const useAutoCarryForward = cfg ? cfg.useAutoCarryForward : true;
      const openingBalance =
        !useAutoCarryForward && typeof cfg?.openingBalance === 'number'
          ? cfg.openingBalance
          : result.length === 0
            ? (cfg?.openingBalance ?? 0)
            : prevClosing;

      const yDon = donations.filter((d) => (d.festivalYear || Number(d.date.slice(0, 4))) === year);
      const completedDon = yDon.filter((d) => d.status === 'Completed');
      const pendingDon = yDon.filter((d) => d.status === 'Pending');

      const totalCollection = completedDon.reduce((s, d) => s + d.amount, 0);
      const cashCollection = completedDon
        .filter((d) => d.paymentMethod === 'Cash')
        .reduce((s, d) => s + d.amount, 0);
      const onlineCollection = completedDon
        .filter((d) => d.paymentMethod !== 'Cash')
        .reduce((s, d) => s + d.amount, 0);
      const pendingCollection = pendingDon.reduce((s, d) => s + d.amount, 0);

      const uniqueDonors = new Set(yDon.map((d) => d.donorName.trim().toLowerCase()).filter(Boolean))
        .size;
      const averageDonation =
        completedDon.length > 0 ? Math.round(totalCollection / completedDon.length) : 0;

      const yExp = expenses.filter((e) => (e.festivalYear || Number(e.date.slice(0, 4))) === year);
      const approvedExp = yExp.filter((e) => e.status === 'Approved');
      const pendingExp = yExp.filter((e) => e.status === 'Pending');
      const totalExpenses = approvedExp.reduce((s, e) => s + e.amount, 0);
      const pendingExpenses = pendingExp.reduce((s, e) => s + e.amount, 0);

      const closingBalance = openingBalance + totalCollection - totalExpenses;
      const yoyDelta = prevCollection !== null ? totalCollection - prevCollection : null;
      const yoyPct =
        prevCollection !== null && prevCollection > 0
          ? Math.round(((totalCollection - prevCollection) / prevCollection) * 1000) / 10
          : null;

      result.push({
        year,
        useAutoCarryForward,
        configuredOpeningBalance: cfg?.openingBalance,
        openingBalance,
        donationCount: yDon.length,
        totalCollection,
        cashCollection,
        onlineCollection,
        pendingCollection,
        uniqueDonors,
        averageDonation,
        expenseCount: yExp.length,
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

    return result;
  }, [festivalYears, donations, expenses, currentYear, selectedYear]);

  const latestYear = yearLedgers[yearLedgers.length - 1]?.year ?? currentYear;

  const activeLedger = useMemo(
    () => yearLedgers.find((y) => y.year === selectedYear) || yearLedgers[yearLedgers.length - 1],
    [yearLedgers, selectedYear],
  );

  // Filters & sorting for strictly-scoped selectedYear donations
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [paymentFilter, setPaymentFilter] = useState<'All' | PaymentMethod>('All');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [sortBy, setSortBy] = useState<'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc'>(
    'date-desc',
  );
  const [donationViewMode, setDonationViewMode] = useState<'grouped' | 'individual'>('grouped');
  const [page, setPage] = useState(1);
  const inFlightRef = useRef(false);
  const PAGE_SIZE = 20;

  useEffect(() => {
    setPage(1);
  }, [selectedYear, debouncedSearch, paymentFilter, minAmount, maxAmount, sortBy, donationViewMode]);

  const yearDonations = useMemo(() => {
    const yr = activeLedger?.year ?? selectedYear;
    const q = debouncedSearch.trim().toLowerCase();
    const min = minAmount ? Number(minAmount) : null;
    const max = maxAmount ? Number(maxAmount) : null;

    return donations
      .filter((d) => (d.festivalYear || Number(d.date.slice(0, 4))) === yr)
      .filter((d) => {
        if (paymentFilter !== 'All' && d.paymentMethod !== paymentFilter) return false;
        if (min !== null && Number.isFinite(min) && d.amount < min) return false;
        if (max !== null && Number.isFinite(max) && d.amount > max) return false;
        if (q) {
          const hay = `${d.donorName} ${d.receiptNo} ${d.paymentMethod} ${d.purpose}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'date-asc') return a.date.localeCompare(b.date);
        if (sortBy === 'amount-desc') return b.amount - a.amount;
        if (sortBy === 'amount-asc') return a.amount - b.amount;
        return b.date.localeCompare(a.date);
      });
  }, [donations, activeLedger, selectedYear, debouncedSearch, paymentFilter, minAmount, maxAmount, sortBy]);

  const groupedYearDonations = useMemo(() => {
    const groups = groupDonationsByDonor(yearDonations);
    return [...groups].sort((a, b) => {
      const aAmt = a.hasCompleted ? a.completedAmount : a.pendingAmount;
      const bAmt = b.hasCompleted ? b.completedAmount : b.pendingAmount;
      if (sortBy === 'date-asc') return a.earliestDate.localeCompare(b.earliestDate);
      if (sortBy === 'amount-desc') return bAmt - aAmt;
      if (sortBy === 'amount-asc') return aAmt - bAmt;
      return b.latestDate.localeCompare(a.latestDate);
    });
  }, [yearDonations, sortBy]);

  const displayCount =
    donationViewMode === 'grouped' ? groupedYearDonations.length : yearDonations.length;
  const totalPages = Math.max(1, Math.ceil(displayCount / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedYearDonations = useMemo(
    () => yearDonations.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [yearDonations, safePage],
  );
  const pagedGroupedYearDonations = useMemo(
    () => groupedYearDonations.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [groupedYearDonations, safePage],
  );

  // Multi-Year Individual Donor History Modal
  const [selectedDonorName, setSelectedDonorName] = useState<string | null>(null);
  const donorHistory = useMemo(() => {
    if (!selectedDonorName) return [];
    const target = selectedDonorName.trim().toLowerCase();
    return donations
      .filter((d) => d.donorName.trim().toLowerCase() === target)
      .sort((a, b) => b.festivalYear - a.festivalYear || b.date.localeCompare(a.date));
  }, [donations, selectedDonorName]);

  // Add Year Modal
  const [addYearOpen, setAddYearOpen] = useState(false);
  const [newYearStr, setNewYearStr] = useState(String((latestYear || 2026) + 1));
  const [newYearAutoCarry, setNewYearAutoCarry] = useState(true);
  const [newYearOpening, setNewYearOpening] = useState('');
  const [newYearNotes, setNewYearNotes] = useState('');
  const [yearError, setYearError] = useState<string | null>(null);
  const [savingYear, setSavingYear] = useState(false);

  // Opening Balance Editor Modal
  const [openingModalOpen, setOpeningModalOpen] = useState(false);
  const [editAutoCarry, setEditAutoCarry] = useState(true);
  const [editOpeningVal, setEditOpeningVal] = useState('');
  const [editYearNotes, setEditYearNotes] = useState('');

  // Permanent Delete Year Modal
  const [deletingYear, setDeletingYear] = useState<number | null>(null);
  const [deletingYearBusy, setDeletingYearBusy] = useState(false);

  const handleDeleteYear = async () => {
    if (deletingYear === null || inFlightRef.current) return;
    if (!permissions.canManageSettings) {
      onRequireAuth();
      return;
    }
    inFlightRef.current = true;
    setDeletingYearBusy(true);
    try {
      const res = await api.deleteFestivalYear(deletingYear);
      toast.success(
        lang === 'mr'
          ? `वर्ष ${res.year} कायमस्वरूपी हटवले (${res.deletedDonations} देणग्या, ${res.deletedExpenses} खर्च).`
          : `Permanently deleted ${res.year} ledger (${res.deletedDonations} donations, ${res.deletedExpenses} expenses removed).`,
      );
      setDeletingYear(null);
      setSelectedYear(currentYear);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete festival year');
    } finally {
      inFlightRef.current = false;
      setDeletingYearBusy(false);
    }
  };

  // Historical Import Modal (Excel, CSV, Word, PDF)
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importDataUrl, setImportDataUrl] = useState('');
  const [importParsing, setImportParsing] = useState(false);
  const [importCommitting, setImportCommitting] = useState(false);
  const [importSummary, setImportSummary] = useState('');
  const [importRows, setImportRows] = useState<AiExtractedRecordItem[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleCreateYear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    if (!permissions.canRecordDonation) {
      onRequireAuth();
      return;
    }
    const err = validateYear(newYearStr, lang);
    if (err) {
      setYearError(err);
      return;
    }
    const yearNum = Number(newYearStr);
    if (yearLedgers.some((y) => y.year === yearNum)) {
      setYearError(
        lang === 'mr' ? `वर्ष ${yearNum} आधीच अस्तित्वात आहे.` : `Year ${yearNum} already exists.`,
      );
      return;
    }
    setYearError(null);
    inFlightRef.current = true;
    setSavingYear(true);
    try {
      await api.createFestivalYear({
        year: yearNum,
        useAutoCarryForward: newYearAutoCarry,
        openingBalance: newYearAutoCarry ? undefined : Number(newYearOpening) || 0,
        notes: newYearNotes.trim() || undefined,
      });
      triggerConfetti();
      toast.success(
        lang === 'mr' ? `उत्सव वर्ष ${yearNum} जोडले गेले.` : `Added festival year ${yearNum}`,
      );
      setSelectedYear(yearNum);
      setAddYearOpen(false);
      setNewYearNotes('');
      setNewYearOpening('');
      await onRefresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create year');
    } finally {
      inFlightRef.current = false;
      setSavingYear(false);
    }
  };

  const openOpeningEditor = () => {
    if (!activeLedger) return;
    if (!permissions.canApproveExpense) {
      onRequireAuth();
      return;
    }
    setEditAutoCarry(activeLedger.useAutoCarryForward);
    setEditOpeningVal(String(activeLedger.configuredOpeningBalance ?? activeLedger.openingBalance));
    setEditYearNotes(activeLedger.notes || '');
    setOpeningModalOpen(true);
  };

  const handleSaveOpening = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLedger || inFlightRef.current) return;
    inFlightRef.current = true;
    setSavingYear(true);
    try {
      await api.updateFestivalYear(activeLedger.year, {
        useAutoCarryForward: editAutoCarry,
        openingBalance: editAutoCarry ? undefined : Number(editOpeningVal) || 0,
        notes: editYearNotes.trim() || undefined,
      });
      toast.success(
        lang === 'mr'
          ? `${activeLedger.year} ची प्रारंभिक शिल्लक अद्यतनित केली.`
          : `Updated ${activeLedger.year} opening balance`,
      );
      setOpeningModalOpen(false);
      await onRefresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to update opening balance');
    } finally {
      inFlightRef.current = false;
      setSavingYear(false);
    }
  };

  // Export selected year to Excel (.xlsx)
  const handleExportExcel = async () => {
    if (!activeLedger || inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const XLSX = await import('xlsx');
      const rows = yearDonations.map((d) => ({
        'Donor Name': d.donorName,
        Date: formatDate(d.date),
        'Festival Year': d.festivalYear,
        'Amount (INR)': d.amount,
        Payment: d.paymentMethod,
        'Receipt No.': d.receiptNo,
        Status: d.status,
        Purpose: d.purpose,
      }));
      const summaryRows = [
        { Metric: 'Mandal', Value: settings.mandalName },
        { Metric: 'Festival Year', Value: activeLedger.year },
        { Metric: 'Opening Balance (INR)', Value: activeLedger.openingBalance },
        { Metric: 'Total Donations Collected (INR)', Value: activeLedger.totalCollection },
        { Metric: 'Cash Donations (INR)', Value: activeLedger.cashCollection },
        { Metric: 'Online / Bank Donations (INR)', Value: activeLedger.onlineCollection },
        { Metric: 'Total Approved Expenses (INR)', Value: activeLedger.totalExpenses },
        { Metric: 'Closing Balance (INR)', Value: activeLedger.closingBalance },
        { Metric: 'Unique Donors', Value: activeLedger.uniqueDonors },
        { Metric: 'Average Donation (INR)', Value: activeLedger.averageDonation },
        { Metric: 'Pending Collection (INR)', Value: activeLedger.pendingCollection },
      ];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), `Donations_${activeLedger.year}`);
      XLSX.writeFile(wb, `Mandal_Collection_${activeLedger.year}.xlsx`);
      toast.success(`Exported ${activeLedger.year} Excel report`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to export Excel report');
    } finally {
      inFlightRef.current = false;
    }
  };

  // Export selected year to PDF
  const handleExportPDF = async () => {
    if (!activeLedger || inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ]);
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      doc.setFontSize(15);
      doc.setTextColor(90, 24, 24);
      doc.text(settings.mandalName, 14, 16);
      doc.setFontSize(10);
      doc.setTextColor(90, 80, 70);
      doc.text(`Year-Wise Financial Collection Report — Festival Year ${activeLedger.year}`, 14, 22);

      autoTable(doc, {
        startY: 27,
        head: [['Financial Metric', 'Amount / Count']],
        body: [
          ['Opening Balance', formatINR(activeLedger.openingBalance)],
          ['Total Donations Collected', formatINR(activeLedger.totalCollection)],
          ['Cash Donations', formatINR(activeLedger.cashCollection)],
          ['Online / Bank Donations', formatINR(activeLedger.onlineCollection)],
          ['Total Approved Expenses', formatINR(activeLedger.totalExpenses)],
          ['Closing Balance', formatINR(activeLedger.closingBalance)],
          ['Total Donations / Unique Donors', `${activeLedger.donationCount} / ${activeLedger.uniqueDonors}`],
          ['Average Donation', formatINR(activeLedger.averageDonation)],
          ['Pending Collection', formatINR(activeLedger.pendingCollection)],
        ],
        theme: 'grid',
        headStyles: { fillColor: [234, 88, 12] },
        styles: { fontSize: 9 },
      });

      const nextY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 95;
      autoTable(doc, {
        startY: nextY + 8,
        head: [['Donor Name', 'Date', 'Amount', 'Payment', 'Receipt No.']],
        body: yearDonations.map((d) => [
          d.donorName,
          formatDate(d.date),
          formatINR(d.amount),
          d.paymentMethod,
          d.receiptNo,
        ]),
        theme: 'striped',
        headStyles: { fillColor: [90, 24, 24] },
        styles: { fontSize: 8.5 },
      });

      doc.save(`Mandal_Collection_${activeLedger.year}.pdf`);
      toast.success(`Exported ${activeLedger.year} PDF report`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to export PDF report');
    } finally {
      inFlightRef.current = false;
    }
  };

  // Historical File Selection & Dry-Run Validation
  const handleSelectImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!permissions.canRecordDonation) {
      onRequireAuth();
      return;
    }

    setImportParsing(true);
    setImportFileName(file.name);
    setImportRows([]);
    setImportSummary('');
    try {
      const dataUrl = await readFileAsDataUrl(file, 4.5 * 1024 * 1024);
      setImportDataUrl(dataUrl);
      const preview = await api.importYearlyRecords({
        fileName: file.name,
        dataUrl,
        targetYear: activeLedger?.year ?? selectedYear,
        dryRun: true,
        lang,
      });
      setImportRows(preview.rows || []);
      setImportSummary(
        preview.summary ||
          `Detected ${preview.totalFound ?? 0} rows (${preview.duplicateCount} duplicates).`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to parse file');
    } finally {
      setImportParsing(false);
    }
  };

  const validatedImportRows = useMemo(
    () =>
      importRows.map((row, idx) => ({
        rowNumber: idx + 1,
        row,
        validation: validateExtractedRecord(row, lang),
      })),
    [importRows, lang],
  );

  const handleCommitImport = async () => {
    if (inFlightRef.current) return;
    if (!permissions.canRecordDonation) {
      onRequireAuth();
      return;
    }
    const validSelected = validatedImportRows
      .filter((r) => r.row.approved && r.validation.status === 'valid')
      .map((r) => r.row);
    if (validSelected.length === 0) {
      toast.error(
        lang === 'mr'
          ? 'आयात करण्यासाठी कोणतीही वैध नोंद निवडलेली नाही.'
          : 'No valid non-duplicate rows selected to import.',
      );
      return;
    }
    inFlightRef.current = true;
    setImportCommitting(true);
    try {
      const res = await api.commitAiImportedRecords({
        archiveSourceFiles: importFileName
          ? [{ fileName: importFileName, year: activeLedger?.year ?? selectedYear }]
          : undefined,
        records: validSelected,
      });
      toast.success(res.summary);
      setImportModalOpen(false);
      setImportRows([]);
      setImportFileName('');
      setImportDataUrl('');
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Import failed');
    } finally {
      inFlightRef.current = false;
      setImportCommitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Primary Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] sm:text-3xl font-bold leading-tight tracking-tight text-[#5A1818] dark:text-stone-50">
            {lang === 'mr' ? 'वर्षनिहाय संकलन व देणगी इतिहास' : 'Year-Wise Collection & History'}
          </h1>
          <p className="text-base sm:text-sm text-stone-600 dark:text-stone-400 mt-1 leading-relaxed">
            {settings.mandalName} ·{' '}
            {lang === 'mr'
              ? 'प्रत्येक उत्सव वर्षाचे अचूक स्वतंत्र हिशोब व तुलना'
              : 'Dedicated financial ledgers, carry-forward balances & multi-year comparison'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {permissions.canRecordDonation && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setNewYearStr(String((latestYear || 2026) + 1));
                setYearError(null);
                setAddYearOpen(true);
              }}
            >
              <Plus className="w-4 h-4" />
              {lang === 'mr' ? 'वर्ष जोडा' : 'Add Year'}
            </Button>
          )}
          {permissions.canRecordDonation && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setImportModalOpen(true)}
            >
              <Upload className="w-4 h-4" />
              {lang === 'mr' ? 'ऐतिहासिक आयात' : 'Import File'}
            </Button>
          )}
          {permissions.canManageSettings && activeLedger && (
            <Button
              variant="outline"
              size="sm"
              className="text-red-600 dark:text-red-400 border-red-200 dark:border-red-900/50 hover:bg-red-50 dark:hover:bg-red-950/30"
              onClick={() => setDeletingYear(activeLedger.year)}
            >
              <Trash2 className="w-4 h-4" />
              {lang === 'mr' ? `${activeLedger.year} हटवा` : `Delete ${activeLedger.year}`}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={handleExportExcel}>
            <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            Excel
          </Button>
          <Button variant="primary" size="sm" onClick={handleExportPDF}>
            <Download className="w-4 h-4" />
            PDF
          </Button>
        </div>
      </div>

      {/* Year Selector Strip + View Mode Toggle */}
      <Card>
        <CardContent className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-2">
            <div className="flex items-center gap-2 mr-1">
              <CalendarRange className="w-5 h-5 sm:w-4 sm:h-4 text-saffron-600 dark:text-amber-400" />
              <span className="text-base sm:text-xs font-semibold text-stone-700 dark:text-stone-300">
                {lang === 'mr' ? 'उत्सव वर्ष:' : 'Festival Year:'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:gap-1.5">
              {yearLedgers.map((item) => {
                const active = activeLedger?.year === item.year;
                return (
                  <button
                    key={item.year}
                    type="button"
                    onClick={() => {
                      setSelectedYear(item.year);
                      setActiveTab('ledger');
                    }}
                    className={cn(
                      'px-4 sm:px-3.5 min-h-[48px] sm:min-h-0 sm:py-1.5 rounded-lg text-base sm:text-xs font-semibold font-mono transition-all cursor-pointer border',
                      active
                        ? 'bg-saffron-600 text-white border-saffron-600 shadow-xs'
                        : 'bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 border-stone-200 dark:border-stone-800 hover:border-saffron-400',
                    )}
                  >
                    {item.year}
                  </button>
                );
              })}
            </div>
            <Select
              aria-label="Select festival year"
              value={String(activeLedger?.year ?? selectedYear)}
              onChange={(e) => {
                setSelectedYear(Number(e.target.value));
                setActiveTab('ledger');
              }}
              className="w-32 sm:w-28 h-12 sm:h-9 text-base sm:text-xs font-mono"
            >
              {allDropdownYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </Select>
          </div>

          <div className="grid grid-cols-2 sm:inline-flex p-1 rounded-lg bg-stone-100 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 w-full md:w-auto">
            <button
              type="button"
              onClick={() => setActiveTab('ledger')}
              className={cn(
                'relative px-3 min-h-[48px] sm:min-h-0 sm:py-1.5 rounded-md text-base sm:text-xs font-semibold transition-colors cursor-pointer',
                activeTab === 'ledger'
                  ? 'text-saffron-700 dark:text-amber-300'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200',
              )}
            >
              {activeTab === 'ledger' && (
                <motion.span
                  layoutId="yearwise-tab-pill"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="absolute inset-0 rounded-md bg-white dark:bg-[#1B1714] shadow-xs"
                />
              )}
              <span className="relative z-10">
                {lang === 'mr' ? `${activeLedger?.year} हिशोब` : `${activeLedger?.year} Ledger`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('comparison')}
              className={cn(
                'relative px-3 min-h-[48px] sm:min-h-0 sm:py-1.5 rounded-md text-base sm:text-xs font-semibold transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5',
                activeTab === 'comparison'
                  ? 'text-saffron-700 dark:text-amber-300'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200',
              )}
            >
              {activeTab === 'comparison' && (
                <motion.span
                  layoutId="yearwise-tab-pill"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="absolute inset-0 rounded-md bg-white dark:bg-[#1B1714] shadow-xs"
                />
              )}
              <TrendingUp className="relative z-10 w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span className="relative z-10 truncate">{lang === 'mr' ? 'वर्ष तुलना' : 'Comparison'}</span>
            </button>
          </div>
        </CardContent>
      </Card>

      {activeTab === 'ledger' && activeLedger && (
        <>
          {/* 10-Metric Year-Wise Collection Dashboard */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
            <Card interactive tilt>
              <CardContent className="p-4">
                <div className="flex items-center justify-between text-base sm:text-xs font-medium text-stone-500">
                  <span>{lang === 'mr' ? 'एकूण देणगी संकलन' : 'Total Collection'}</span>
                  <IndianRupee className="w-5 h-5 sm:w-4 sm:h-4 text-emerald-600 shrink-0" />
                </div>
                <div className="mt-1.5 text-[28px] min-[375px]:text-[30px] sm:text-xl font-bold font-mono text-emerald-700 dark:text-emerald-400 tabular-nums leading-tight">
                  <AnimatedCounter value={activeLedger.totalCollection} format={formatINR} />
                </div>
                <div className="text-[15px] sm:text-[11px] text-stone-500 mt-1.5 sm:mt-1">
                  <AnimatedCounter value={activeLedger.donationCount} format={(n) => formatNumber(Math.round(n))} />{' '}
                  {lang === 'mr' ? 'देणग्या' : 'donations'}
                  {activeLedger.yoyPct !== null && (
                    <span
                      className={cn(
                        'ml-1.5 font-semibold',
                        activeLedger.yoyDelta && activeLedger.yoyDelta >= 0
                          ? 'text-emerald-600'
                          : 'text-red-600',
                      )}
                    >
                      ({activeLedger.yoyDelta && activeLedger.yoyDelta >= 0 ? '+' : ''}
                      <AnimatedCounter
                        value={activeLedger.yoyPct}
                        format={(n) => `${Math.round(n * 10) / 10}%`}
                      />
                      )
                    </span>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card interactive tilt>
              <CardContent className="p-4">
                <div className="flex items-center justify-between text-base sm:text-xs font-medium text-stone-500">
                  <span>{lang === 'mr' ? 'रोख विरुद्ध ऑनलाईन' : 'Cash vs Online'}</span>
                  <Wallet className="w-5 h-5 sm:w-4 sm:h-4 text-saffron-600 shrink-0" />
                </div>
                <div className="mt-2 sm:mt-1.5 text-[18px] sm:text-sm font-semibold font-mono text-stone-900 dark:text-stone-100 tabular-nums">
                  {lang === 'mr' ? 'रोख:' : 'Cash:'}{' '}
                  <AnimatedCounter value={activeLedger.cashCollection} format={formatINR} />
                </div>
                <div className="text-[18px] sm:text-sm font-semibold font-mono text-saffron-700 dark:text-amber-400 tabular-nums mt-1 sm:mt-0.5">
                  {lang === 'mr' ? 'ऑनलाईन:' : 'Online:'}{' '}
                  <AnimatedCounter value={activeLedger.onlineCollection} format={formatINR} />
                </div>
              </CardContent>
            </Card>

            <Card interactive tilt>
              <CardContent className="p-4">
                <div className="flex items-center justify-between text-base sm:text-xs font-medium text-stone-500">
                  <span>{lang === 'mr' ? 'एकूण खर्च' : 'Total Expenses'}</span>
                  <FileText className="w-5 h-5 sm:w-4 sm:h-4 text-vermilion-600 shrink-0" />
                </div>
                <div className="mt-1.5 text-[28px] min-[375px]:text-[30px] sm:text-xl font-bold font-mono text-vermilion-600 dark:text-red-400 tabular-nums leading-tight">
                  <AnimatedCounter value={activeLedger.totalExpenses} format={formatINR} />
                </div>
                <div className="text-[15px] sm:text-[11px] text-stone-500 mt-1.5 sm:mt-1">
                  <AnimatedCounter value={activeLedger.expenseCount} format={(n) => formatNumber(Math.round(n))} />{' '}
                  {lang === 'mr' ? 'खर्च नोंदी' : 'expense entries'}
                </div>
              </CardContent>
            </Card>

            <Card interactive tilt>
              <CardContent className="p-4">
                <div className="flex items-center justify-between text-base sm:text-xs font-medium text-stone-500">
                  <span>{lang === 'mr' ? 'प्रारंभिक शिल्लक' : 'Opening Balance'}</span>
                  {permissions.canApproveExpense && (
                    <button
                      type="button"
                      onClick={openOpeningEditor}
                      aria-label="Edit opening balance"
                      className="h-12 w-12 sm:h-8 sm:w-8 -mr-2 -my-2 rounded-lg inline-flex items-center justify-center hover:bg-stone-100 dark:hover:bg-stone-800 text-stone-500 hover:text-saffron-600 cursor-pointer"
                      title={lang === 'mr' ? 'प्रारंभिक शिल्लक संपादित करा' : 'Edit opening balance'}
                    >
                      <Edit3 className="w-5 h-5 sm:w-3.5 sm:h-3.5" />
                    </button>
                  )}
                </div>
                <div className="mt-1.5 text-[28px] min-[375px]:text-[30px] sm:text-xl font-bold font-mono text-stone-900 dark:text-stone-100 tabular-nums leading-tight">
                  <AnimatedCounter value={activeLedger.openingBalance} format={formatINR} />
                </div>
                <div className="text-[15px] sm:text-[11px] text-stone-500 mt-1.5 sm:mt-1">
                  {activeLedger.useAutoCarryForward
                    ? lang === 'mr'
                      ? 'मागील वर्षातून पुढे आलेली'
                      : 'Auto carried forward'
                    : lang === 'mr'
                      ? 'निश्चित केलेली शिल्लक'
                      : 'Manual opening balance'}
                </div>
              </CardContent>
            </Card>

            <Card interactive tilt className="border-saffron-300/80 dark:border-amber-800/60">
              <CardContent className="p-4">
                <div className="flex items-center justify-between text-base sm:text-xs font-medium text-stone-500">
                  <span>{lang === 'mr' ? 'अंतिम शिल्लक' : 'Closing Balance'}</span>
                  <CheckCircle2 className="w-5 h-5 sm:w-4 sm:h-4 text-saffron-600 shrink-0" />
                </div>
                <div className="mt-1.5 text-[28px] min-[375px]:text-[30px] sm:text-xl font-bold font-mono text-saffron-700 dark:text-amber-300 tabular-nums leading-tight">
                  <AnimatedCounter value={activeLedger.closingBalance} format={formatINR} />
                </div>
                <div className="text-[15px] sm:text-[11px] text-stone-500 mt-1.5 sm:mt-1">
                  {lang === 'mr' ? 'पुढील वर्षासाठी शिल्लक' : 'Carried to next year'}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Secondary Donor & Pending Metrics Strip */}
          <Reveal direction="up" delay={40}>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <Card interactive>
              <CardContent className="p-4 sm:p-3.5 flex items-center justify-between">
                <div>
                  <p className="text-base sm:text-xs font-medium text-stone-500">
                    {lang === 'mr' ? 'एकूण स्वतंत्र देणगीदार' : 'Unique Donors'}
                  </p>
                  <p className="text-[24px] sm:text-lg font-bold font-mono text-stone-900 dark:text-stone-100 mt-0.5">
                    <AnimatedCounter value={activeLedger.uniqueDonors} format={(n) => formatNumber(Math.round(n))} />
                  </p>
                </div>
                <Users className="w-6 h-6 sm:w-5 sm:h-5 text-amber-600 shrink-0" />
              </CardContent>
            </Card>

            <Card interactive>
              <CardContent className="p-4 sm:p-3.5 flex items-center justify-between">
                <div>
                  <p className="text-base sm:text-xs font-medium text-stone-500">
                    {lang === 'mr' ? 'सरासरी देणगी' : 'Average Donation'}
                  </p>
                  <p className="text-[24px] sm:text-lg font-bold font-mono text-stone-900 dark:text-stone-100 mt-0.5">
                    <AnimatedCounter value={activeLedger.averageDonation} format={formatINR} />
                  </p>
                </div>
                <IndianRupee className="w-6 h-6 sm:w-5 sm:h-5 text-saffron-600 shrink-0" />
              </CardContent>
            </Card>

            <Card interactive>
              <CardContent className="p-4 sm:p-3.5 flex items-center justify-between">
                <div>
                  <p className="text-base sm:text-xs font-medium text-stone-500">
                    {lang === 'mr' ? 'प्रलंबित संकलन' : 'Pending Collection'}
                  </p>
                  <p className="text-[24px] sm:text-lg font-bold font-mono text-amber-700 dark:text-amber-400 mt-0.5">
                    <AnimatedCounter value={activeLedger.pendingCollection} format={formatINR} />
                  </p>
                </div>
                <History className="w-6 h-6 sm:w-5 sm:h-5 text-amber-600 shrink-0" />
              </CardContent>
            </Card>
          </div>
          </Reveal>

          {/* Donation History Filters & Table */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-[20px] sm:text-base">
                    {lang === 'mr'
                      ? `${activeLedger.year} देणगी इतिहास नोंदवही`
                      : `${activeLedger.year} Donation History`}
                  </CardTitle>
                  <p className="text-[15px] sm:text-xs text-stone-500 mt-1 leading-relaxed">
                    {lang === 'mr'
                      ? 'कोणत्याही देणगीदाराच्या नावावर क्लिक करून त्यांचा सर्व वर्षांचा इतिहास पहा.'
                      : 'Click any donor name to view their complete multi-year contribution history.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <span className="text-[15px] sm:text-xs font-mono text-stone-500">
                    {donationViewMode === 'grouped'
                      ? `${groupedYearDonations.length} ${lang === 'mr' ? 'देणगीदार' : 'donors'}${
                          groupedYearDonations.length !== yearDonations.length
                            ? ` (${yearDonations.length})`
                            : ''
                        }`
                      : `${yearDonations.length} ${lang === 'mr' ? 'नोंदी' : 'records'}`}
                  </span>
                  <div
                    role="tablist"
                    aria-label="Year donation view mode"
                    className="inline-flex items-center p-0.5 rounded-lg bg-stone-100/90 dark:bg-stone-900/80 border border-stone-200/80 dark:border-stone-800"
                  >
                    {(
                      [
                        { id: 'grouped', label: lang === 'mr' ? 'देणगीदारानुसार' : 'By Donor' },
                        { id: 'individual', label: lang === 'mr' ? 'सर्व नोंदी' : 'All Entries' },
                      ] as const
                    ).map(({ id, label }) => {
                      const active = donationViewMode === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setDonationViewMode(id)}
                          className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-white dark:bg-[#231C17] text-[#5A1818] dark:text-amber-200 shadow-xs border border-amber-200/70 dark:border-amber-800/50'
                              : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200 border border-transparent'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Filter Bar */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-3">
                <div className="relative sm:col-span-2">
                  <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={
                      lang === 'mr'
                        ? 'देणगीदार किंवा पावती क्र. शोधा...'
                        : 'Search donor name or receipt no...'
                    }
                    className="pl-9 h-12 sm:h-9 text-base sm:text-xs"
                  />
                </div>
                <Select
                  value={paymentFilter}
                  onChange={(e) => setPaymentFilter(e.target.value as 'All' | PaymentMethod)}
                  className="h-12 sm:h-9 text-base sm:text-xs"
                >
                  <option value="All">
                    {lang === 'mr' ? 'सर्व पेमेंट पद्धती' : 'All Payments'}
                  </option>
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Cheque">Cheque</option>
                  <option value="Other">Other</option>
                </Select>
                <div className="grid grid-cols-2 gap-2 sm:gap-1.5">
                  <Input
                    value={minAmount}
                    onChange={(e) => setMinAmount(sanitizeNumberInput(e.target.value, 8, false))}
                    placeholder="Min ₹"
                    className="h-12 sm:h-9 text-base sm:text-xs font-mono"
                    inputMode="numeric"
                  />
                  <Input
                    value={maxAmount}
                    onChange={(e) => setMaxAmount(sanitizeNumberInput(e.target.value, 8, false))}
                    placeholder="Max ₹"
                    className="h-12 sm:h-9 text-base sm:text-xs font-mono"
                    inputMode="numeric"
                  />
                </div>
                <div className="relative">
                  <ArrowUpDown className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Select
                    value={sortBy}
                    onChange={(e) =>
                      setSortBy(
                        e.target.value as 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc',
                      )
                    }
                    className="h-12 sm:h-9 text-base sm:text-xs pl-8"
                  >
                    <option value="date-desc">Date: Newest</option>
                    <option value="date-asc">Date: Oldest</option>
                    <option value="amount-desc">Amount: High → Low</option>
                    <option value="amount-asc">Amount: Low → High</option>
                  </Select>
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-0">
              {yearDonations.length === 0 ? (
                <EmptyState
                  icon={<CalendarRange className="w-5 h-5" />}
                  title={
                    lang === 'mr'
                      ? `${activeLedger.year} मध्ये जुळणारी देणगी नाही`
                      : `No donations recorded for ${activeLedger.year}`
                  }
                  description={
                    lang === 'mr'
                      ? 'नवीन देणगी जोडा किंवा Excel/PDF/Word मधून मागील वर्षाचे रेकॉर्ड आयात करा.'
                      : 'Record a donation for this year or import historical records from Excel, PDF, or Word.'
                  }
                />
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-stone-50 dark:bg-stone-900/60 border-y border-stone-200 dark:border-stone-800 text-xs text-stone-600 dark:text-stone-400">
                        <tr>
                          <th className="text-left font-semibold px-4 py-3">
                            {lang === 'mr' ? 'देणगीदाराचे नाव' : 'Donor Name'}
                          </th>
                          <th className="text-left font-semibold px-4 py-3">
                            {lang === 'mr' ? 'तारीख' : 'Date'}
                          </th>
                          <th className="text-right font-semibold px-4 py-3">
                            {lang === 'mr' ? 'रक्कम' : 'Amount'}
                          </th>
                          <th className="text-left font-semibold px-4 py-3">
                            {lang === 'mr' ? 'पेमेंट' : 'Payment'}
                          </th>
                          <th className="text-left font-semibold px-4 py-3">
                            {donationViewMode === 'grouped'
                              ? lang === 'mr'
                                ? 'पावत्या / क्र.'
                                : 'Receipts'
                              : lang === 'mr'
                                ? 'पावती क्र.'
                                : 'Receipt No.'}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800">
                        {donationViewMode === 'grouped'
                          ? pagedGroupedYearDonations.map((g) => (
                              <tr key={g.key} className="premium-table-row">
                                <td className="px-4 py-3">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedDonorName(g.donorName)}
                                    className="font-semibold text-stone-900 dark:text-stone-100 hover:text-saffron-700 dark:hover:text-amber-400 hover:underline text-left cursor-pointer"
                                  >
                                    {g.donorName}
                                  </button>
                                  {g.entryCount > 1 && (
                                    <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded-full bg-saffron-100 dark:bg-saffron-900/40 text-saffron-800 dark:text-amber-300 font-semibold tabular-nums">
                                      {g.entryCount} {lang === 'mr' ? 'देणग्या' : 'entries'}
                                    </span>
                                  )}
                                  {!g.hasCompleted && g.hasPending && (
                                    <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 font-semibold">
                                      Pending
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-3 font-mono text-xs text-stone-600 dark:text-stone-400 whitespace-nowrap">
                                  {formatDonorDateSpan(g.earliestDate, g.latestDate)}
                                </td>
                                <td className="px-4 py-3 text-right font-mono font-bold tabular-nums">
                                  <span
                                    className={
                                      g.hasCompleted
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-amber-700 dark:text-amber-400'
                                    }
                                  >
                                    {formatINR(g.hasCompleted ? g.completedAmount : g.pendingAmount)}
                                  </span>
                                  {g.hasCompleted && g.hasPending && (
                                    <span className="block text-[10.5px] font-semibold text-amber-700 dark:text-amber-400">
                                      +{formatINR(g.pendingAmount)} Pending
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-xs text-stone-700 dark:text-stone-300">
                                  {g.paymentMethods.join(', ')}
                                </td>
                                <td className="px-4 py-3 font-mono text-xs text-stone-600 dark:text-stone-400">
                                  {g.entryCount > 1
                                    ? `${g.entryCount} ${lang === 'mr' ? 'पावत्या' : 'receipts'}`
                                    : g.latestReceiptNo}
                                </td>
                              </tr>
                            ))
                          : pagedYearDonations.map((d: Donation) => (
                              <tr key={d.id} className="premium-table-row">
                                <td className="px-4 py-3">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedDonorName(d.donorName)}
                                    className="font-semibold text-stone-900 dark:text-stone-100 hover:text-saffron-700 dark:hover:text-amber-400 hover:underline text-left cursor-pointer"
                                  >
                                    {d.donorName}
                                  </button>
                                  {d.status === 'Pending' && (
                                    <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 font-semibold">
                                      Pending
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-3 font-mono text-xs text-stone-600 dark:text-stone-400">
                                  {formatDate(d.date)}
                                </td>
                                <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                                  {formatINR(d.amount)}
                                </td>
                                <td className="px-4 py-3 text-xs text-stone-700 dark:text-stone-300">
                                  {d.paymentMethod}
                                </td>
                                <td className="px-4 py-3 font-mono text-xs text-stone-600 dark:text-stone-400">
                                  {d.receiptNo}
                                </td>
                              </tr>
                            ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Responsive Cards */}
                  <div className="md:hidden divide-y divide-stone-200/80 dark:divide-stone-800">
                    {donationViewMode === 'grouped'
                      ? pagedGroupedYearDonations.map((g) => (
                          <div key={g.key} className="p-4 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => setSelectedDonorName(g.donorName)}
                                className="font-semibold text-[19px] text-stone-900 dark:text-stone-100 hover:underline text-left leading-snug break-words block max-w-full cursor-pointer py-0.5"
                              >
                                {g.donorName}
                              </button>
                              <p className="text-[15px] text-stone-500 mt-0.5 font-mono truncate">
                                {g.entryCount > 1
                                  ? `${g.entryCount} ${lang === 'mr' ? 'देणग्या' : 'entries'} · ${formatDonorDateSpan(g.earliestDate, g.latestDate)}`
                                  : `${formatDate(g.latestDate)} · ${g.paymentMethods[0] || ''} · #${g.latestReceiptNo}`}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <div
                                className={`font-mono font-bold text-[20px] ${
                                  g.hasCompleted
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                {formatINR(g.hasCompleted ? g.completedAmount : g.pendingAmount)}
                              </div>
                              {g.hasCompleted && g.hasPending && (
                                <span className="text-xs font-mono text-amber-700 dark:text-amber-400 font-semibold block">
                                  +{formatINR(g.pendingAmount)} Pending
                                </span>
                              )}
                              {!g.hasCompleted && g.hasPending && (
                                <span className="text-sm text-amber-700 font-semibold">Pending</span>
                              )}
                            </div>
                          </div>
                        ))
                      : pagedYearDonations.map((d) => (
                          <div key={d.id} className="p-4 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => setSelectedDonorName(d.donorName)}
                                className="font-semibold text-[19px] text-stone-900 dark:text-stone-100 hover:underline text-left leading-snug break-words block max-w-full cursor-pointer py-0.5"
                              >
                                {d.donorName}
                              </button>
                              <p className="text-[15px] text-stone-500 mt-0.5 font-mono truncate">
                                {formatDate(d.date)} · {d.paymentMethod} · #{d.receiptNo}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-mono font-bold text-[20px] text-emerald-700 dark:text-emerald-400">
                                {formatINR(d.amount)}
                              </div>
                              {d.status === 'Pending' && (
                                <span className="text-sm text-amber-700 font-semibold">Pending</span>
                              )}
                            </div>
                          </div>
                        ))}
                  </div>

                  <PaginationBar
                    page={safePage}
                    totalPages={totalPages}
                    totalItems={displayCount}
                    pageSize={PAGE_SIZE}
                    onPageChange={setPage}
                  />
                </>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {/* YEAR COMPARISON VIEW */}
      {activeTab === 'comparison' && (
        <div className="space-y-6">
          {/* Interactive Year Comparison Bar Chart (100% live DB records) */}
          <Reveal direction="up" delay={40}>
          <Card>
            <CardHeader>
              <CardTitle className="text-[20px] sm:text-base">
                {lang === 'mr'
                  ? 'वर्षनिहाय संकलन व खर्च तुलना आलेख'
                  : 'Year-Wise Collection vs Expenses'}
              </CardTitle>
              <p className="text-[15px] sm:text-xs text-stone-500 mt-1 leading-relaxed">
                {lang === 'mr'
                  ? 'प्रत्यक्ष डेटाबेस नोंदींवर आधारित वार्षिक जमा-खर्च तुलना'
                  : 'Calculated directly from verified database records for every festival year'}
              </p>
            </CardHeader>
            <CardContent className="h-72 sm:h-80">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={yearLedgers} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
                  <XAxis dataKey="year" tick={{ fontSize: 12 }} />
                  <YAxis
                    tickFormatter={(v) => `₹${Math.round(Number(v) / 1000)}k`}
                    tick={{ fontSize: 11 }}
                  />
                  <Tooltip
                    formatter={(value: unknown, name: unknown) => [
                      formatINR(Number(value) || 0),
                      name === 'totalCollection'
                        ? lang === 'mr'
                          ? 'एकूण संकलन'
                          : 'Donations'
                        : lang === 'mr'
                          ? 'एकूण खर्च'
                          : 'Expenses',
                    ]}
                  />
                  <Bar
                    dataKey="totalCollection"
                    name="totalCollection"
                    fill="#ea580c"
                    radius={[6, 6, 0, 0]}
                    isAnimationActive={!reducedMotion}
                    animationBegin={80}
                    animationDuration={750}
                    animationEasing="ease-out"
                  />
                  <Bar
                    dataKey="totalExpenses"
                    name="totalExpenses"
                    fill="#b91c1c"
                    radius={[6, 6, 0, 0]}
                    isAnimationActive={!reducedMotion}
                    animationBegin={200}
                    animationDuration={750}
                    animationEasing="ease-out"
                  />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
          </Reveal>

          {/* Year-by-Year Comparison Table / Cards */}
          <Card>
            <CardHeader>
              <CardTitle className="text-[20px] sm:text-base">
                {lang === 'mr' ? 'वार्षिक तुलनात्मक तक्ता' : 'Annual Financial Comparison'}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {/* Mobile Cards for Annual Financial Comparison */}
              <div className="md:hidden divide-y divide-stone-200/80 dark:divide-stone-800">
                {yearLedgers.map((y) => (
                  <button
                    key={y.year}
                    type="button"
                    onClick={() => {
                      setSelectedYear(y.year);
                      setActiveTab('ledger');
                    }}
                    className="w-full text-left p-4 space-y-3 hover:bg-amber-50/50 dark:hover:bg-stone-900/40 active:bg-amber-50/80 transition-colors cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[20px] font-bold text-stone-900 dark:text-stone-100">
                        {y.year}
                      </span>
                      {y.yoyDelta === null ? (
                        <span className="text-[15px] text-stone-400 font-mono">Base year</span>
                      ) : y.yoyDelta >= 0 ? (
                        <span className="inline-flex items-center gap-0.5 text-[15px] font-mono text-emerald-700 dark:text-emerald-400 font-semibold">
                          <ArrowUpRight className="w-4 h-4" />+{formatINR(y.yoyDelta)}
                          {y.yoyPct !== null ? ` (+${y.yoyPct}%)` : ''}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-0.5 text-[15px] font-mono text-red-600 dark:text-red-400 font-semibold">
                          <ArrowDownRight className="w-4 h-4" />
                          {formatINR(y.yoyDelta)}
                          {y.yoyPct !== null ? ` (${y.yoyPct}%)` : ''}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2.5">
                      <div className="rounded-lg bg-stone-50 dark:bg-stone-900/60 px-3 py-2">
                        <span className="text-sm text-stone-500 block">Opening</span>
                        <span className="font-mono tabular-nums text-[17px] font-semibold text-stone-700 dark:text-stone-300">
                          {formatINR(y.openingBalance)}
                        </span>
                      </div>
                      <div className="rounded-lg bg-stone-50 dark:bg-stone-900/60 px-3 py-2">
                        <span className="text-sm text-stone-500 block">Closing Balance</span>
                        <span className="font-mono tabular-nums text-[17px] font-bold text-saffron-700 dark:text-amber-300">
                          {formatINR(y.closingBalance)}
                        </span>
                      </div>
                      <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/25 px-3 py-2">
                        <span className="text-sm text-stone-500 block">Collection</span>
                        <span className="font-mono tabular-nums text-[17px] font-bold text-emerald-700 dark:text-emerald-400">
                          {formatINR(y.totalCollection)}
                        </span>
                      </div>
                      <div className="rounded-lg bg-red-50/70 dark:bg-red-950/25 px-3 py-2">
                        <span className="text-sm text-stone-500 block">Expenses</span>
                        <span className="font-mono tabular-nums text-[17px] font-bold text-vermilion-600 dark:text-red-400">
                          {formatINR(y.totalExpenses)}
                        </span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-stone-50 dark:bg-stone-900/60 border-y border-stone-200 dark:border-stone-800 text-xs text-stone-600 dark:text-stone-400">
                    <tr>
                      <th className="text-left font-semibold px-4 py-3">Year</th>
                      <th className="text-right font-semibold px-4 py-3">Opening</th>
                      <th className="text-right font-semibold px-4 py-3">Collection</th>
                      <th className="text-right font-semibold px-4 py-3">Expenses</th>
                      <th className="text-right font-semibold px-4 py-3">Closing Balance</th>
                      <th className="text-right font-semibold px-4 py-3">YoY Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800">
                    {yearLedgers.map((y) => (
                      <tr
                        key={y.year}
                        onClick={() => {
                          setSelectedYear(y.year);
                          setActiveTab('ledger');
                        }}
                        className="premium-table-row cursor-pointer"
                      >
                        <td className="px-4 py-3 font-mono font-bold text-stone-900 dark:text-stone-100">
                          {y.year}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-stone-600 dark:text-stone-400">
                          {formatINR(y.openingBalance)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                          {formatINR(y.totalCollection)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-vermilion-600 dark:text-red-400">
                          {formatINR(y.totalExpenses)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-saffron-700 dark:text-amber-300">
                          {formatINR(y.closingBalance)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs">
                          {y.yoyDelta === null ? (
                            <span className="text-stone-400">—</span>
                          ) : y.yoyDelta >= 0 ? (
                            <span className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-400 font-semibold">
                              <ArrowUpRight className="w-3.5 h-3.5" />+{formatINR(y.yoyDelta)}
                              {y.yoyPct !== null ? ` (+${y.yoyPct}%)` : ''}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-0.5 text-red-600 dark:text-red-400 font-semibold">
                              <ArrowDownRight className="w-3.5 h-3.5" />
                              {formatINR(y.yoyDelta)}
                              {y.yoyPct !== null ? ` (${y.yoyPct}%)` : ''}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* MULTI-YEAR INDIVIDUAL DONOR HISTORY MODAL */}
      <Modal
        open={Boolean(selectedDonorName)}
        onClose={() => setSelectedDonorName(null)}
        title={selectedDonorName || ''}
        subtitle={
          lang === 'mr'
            ? 'सर्व उत्सव वर्षांतील संपूर्ण देणगी इतिहास'
            : 'Complete donation history across all festival years'
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/50 p-4 sm:p-3.5 flex items-center justify-between gap-3">
            <div>
              <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400">
                {lang === 'mr' ? 'सर्व वर्षांची एकूण देणगी' : 'Lifetime Contribution'}
              </p>
              <p className="text-[26px] sm:text-xl font-bold font-mono text-emerald-700 dark:text-emerald-400 leading-tight mt-0.5">
                {formatINR(
                  donorHistory
                    .filter((d) => d.status === 'Completed')
                    .reduce((s, d) => s + d.amount, 0),
                )}
              </p>
            </div>
            <div className="text-right text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 font-mono shrink-0">
              {donorHistory.length} {lang === 'mr' ? 'पावत्या' : 'receipts'}
            </div>
          </div>

          <div className="divide-y divide-stone-200 dark:divide-stone-800 max-h-80 overflow-y-auto">
            {donorHistory.map((d) => (
              <div key={d.id} className="py-3 sm:py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm sm:text-xs font-bold px-2 py-0.5 rounded bg-saffron-100 dark:bg-saffron-900/30 text-saffron-700 dark:text-amber-300">
                      {d.festivalYear}
                    </span>
                    <span className="text-[15px] sm:text-xs font-mono text-stone-500">#{d.receiptNo}</span>
                  </div>
                  <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1">
                    {formatDate(d.date)} · {d.paymentMethod} · {d.purpose}
                  </p>
                </div>
                <span className="font-mono font-bold text-[18px] sm:text-sm text-emerald-700 dark:text-emerald-400 shrink-0">
                  {formatINR(d.amount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </Modal>

      {/* ADD FESTIVAL YEAR MODAL */}
      <Modal
        open={addYearOpen}
        onClose={() => setAddYearOpen(false)}
        title={lang === 'mr' ? 'नवीन उत्सव वर्ष जोडा' : 'Add Festival Year'}
        subtitle={
          lang === 'mr'
            ? 'मागील किंवा आगामी कोणत्याही वर्षाची नोंदवही तयार करा.'
            : 'Add any previous or future festival year to track separately.'
        }
      >
        <form onSubmit={handleCreateYear} className="space-y-4">
          <div>
            <Label>{lang === 'mr' ? 'वर्ष (उदा. 2021 किंवा 2027) *' : 'Festival Year *'}</Label>
            <Input
              value={newYearStr}
              onChange={(e) => {
                const v = sanitizeNumberInput(e.target.value, 4, false);
                setNewYearStr(v);
                setYearError(validateYear(v, lang));
              }}
              inputMode="numeric"
              placeholder="2027"
              className={yearError ? 'border-red-500' : ''}
            />
            {yearError && <p className="text-[15px] sm:text-xs text-red-600 mt-1.5 sm:mt-1">{yearError}</p>}
          </div>

          <label className="flex items-center gap-3 py-1.5 text-base sm:text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={newYearAutoCarry}
              onChange={(e) => setNewYearAutoCarry(e.target.checked)}
              className="w-5 h-5 accent-saffron-600 shrink-0"
            />
            <span className="leading-snug">
              {lang === 'mr'
                ? 'मागील वर्षाची अंतिम शिल्लक आपोआप पुढे आणा'
                : 'Auto carry-forward closing balance from previous year'}
            </span>
          </label>

          {!newYearAutoCarry && (
            <div>
              <Label>{lang === 'mr' ? 'प्रारंभिक शिल्लक (₹)' : 'Manual Opening Balance (₹)'}</Label>
              <Input
                value={newYearOpening}
                onChange={(e) => setNewYearOpening(sanitizeNumberInput(e.target.value, 10, true))}
                inputMode="decimal"
                placeholder="0"
              />
            </div>
          )}

          <div>
            <Label>{lang === 'mr' ? 'टीप (ऐच्छिक)' : 'Notes (optional)'}</Label>
            <Input
              value={newYearNotes}
              onChange={(e) => setNewYearNotes(e.target.value)}
              placeholder={lang === 'mr' ? 'उत्सव विशेष नोंद...' : 'Festival year note...'}
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setAddYearOpen(false)} className="w-full sm:w-auto">
              {lang === 'mr' ? 'रद्द करा' : 'Cancel'}
            </Button>
            <Button type="submit" disabled={savingYear || Boolean(yearError)} className="w-full sm:w-auto">
              {savingYear ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              {lang === 'mr' ? 'वर्ष जतन करा' : 'Add Year'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* OPENING BALANCE EDITOR MODAL */}
      <Modal
        open={openingModalOpen}
        onClose={() => setOpeningModalOpen(false)}
        title={`${activeLedger?.year ?? ''} ${lang === 'mr' ? 'प्रारंभिक शिल्लक' : 'Opening Balance'}`}
      >
        <form onSubmit={handleSaveOpening} className="space-y-4">
          <label className="flex items-center gap-3 py-1.5 text-base sm:text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={editAutoCarry}
              onChange={(e) => setEditAutoCarry(e.target.checked)}
              className="w-5 h-5 accent-saffron-600 shrink-0"
            />
            <span className="leading-snug">
              {lang === 'mr'
                ? 'मागील वर्षाची अंतिम शिल्लक आपोआप पुढे आणा'
                : 'Auto carry-forward closing balance from previous year'}
            </span>
          </label>

          {!editAutoCarry && (
            <div>
              <Label>{lang === 'mr' ? 'प्रारंभिक शिल्लक (₹)' : 'Opening Balance (₹)'}</Label>
              <Input
                value={editOpeningVal}
                onChange={(e) => setEditOpeningVal(sanitizeNumberInput(e.target.value, 10, true))}
                inputMode="decimal"
              />
            </div>
          )}

          <div>
            <Label>{lang === 'mr' ? 'टीप' : 'Notes'}</Label>
            <Input value={editYearNotes} onChange={(e) => setEditYearNotes(e.target.value)} />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpeningModalOpen(false)} className="w-full sm:w-auto">
              {lang === 'mr' ? 'रद्द करा' : 'Cancel'}
            </Button>
            <Button type="submit" disabled={savingYear} className="w-full sm:w-auto">
              {savingYear && <Loader2 className="w-4 h-4 animate-spin" />}
              {lang === 'mr' ? 'जतन करा' : 'Save'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* HISTORICAL IMPORT MODAL (EXCEL / CSV / WORD / PDF WITH VALIDATION & DEDUP) */}
      <Modal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title={
          lang === 'mr'
            ? `${activeLedger?.year} ऐतिहासिक डेटा आयात`
            : `Import Historical Data (${activeLedger?.year})`
        }
        subtitle={
          lang === 'mr'
            ? 'Excel (.xlsx, .xls), CSV, Word (.docx) किंवा PDF अपलोड करा. डुप्लिकेट व अवैध नोंदी तपासल्या जातील.'
            : 'Upload Excel (.xlsx/.xls), CSV, Word (.docx), or PDF. Duplicates and invalid rows are flagged before saving.'
        }
        maxWidth="lg"
      >
        <div className="space-y-4">
          <div className="rounded-xl border-2 border-dashed border-stone-300 dark:border-stone-700 p-5 text-center space-y-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,.docx,.pdf"
              onChange={handleSelectImportFile}
              className="hidden"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              disabled={importParsing}
            >
              {importParsing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4" />
              )}
              {importParsing
                ? lang === 'mr'
                  ? 'फाइल वाचत आहे...'
                  : 'Analyzing file...'
                : lang === 'mr'
                  ? 'Excel / PDF / Word फाइल निवडा'
                  : 'Choose Excel / PDF / Word File'}
            </Button>
            {importFileName && (
              <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400">
                {importFileName} {importSummary ? `· ${importSummary}` : ''}
              </p>
            )}
          </div>

          {validatedImportRows.length > 0 && (
            <div className="space-y-3">
              {/* Validation Summary Counters */}
              <div className="flex flex-wrap gap-2 text-[15px] sm:text-xs">
                <span className="px-2.5 py-1 rounded-md bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 font-semibold">
                  Valid: {validatedImportRows.filter((r) => r.validation.status === 'valid').length}
                </span>
                <span className="px-2.5 py-1 rounded-md bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-semibold">
                  Duplicate:{' '}
                  {validatedImportRows.filter((r) => r.validation.status === 'duplicate').length}
                </span>
                <span className="px-2.5 py-1 rounded-md bg-red-100 dark:bg-red-950/50 text-red-800 dark:text-red-300 font-semibold">
                  Invalid / Incomplete:{' '}
                  {
                    validatedImportRows.filter(
                      (r) =>
                        r.validation.status === 'invalid' || r.validation.status === 'incomplete',
                    ).length
                  }
                </span>
              </div>

              <div className="max-h-72 overflow-y-auto border border-stone-200 dark:border-stone-800 rounded-xl divide-y divide-stone-200/80 dark:divide-stone-800">
                {validatedImportRows.map(({ rowNumber, row, validation }) => (
                  <div key={row.id} className="p-3.5 sm:p-3 text-[15px] sm:text-xs space-y-2.5 sm:space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex items-center gap-2.5 sm:gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={validation.status !== 'valid'}
                          checked={row.approved && validation.status === 'valid'}
                          onChange={(e) =>
                            setImportRows((prev) =>
                              prev.map((x) =>
                                x.id === row.id ? { ...x, approved: e.target.checked } : x,
                              ),
                            )
                          }
                          className="w-5 h-5 sm:w-4 sm:h-4 accent-saffron-600"
                        />
                        <span className="font-mono text-stone-400">#{rowNumber}</span>
                        <span className="uppercase font-semibold px-1.5 py-0.5 rounded bg-stone-100 dark:bg-stone-800">
                          {row.module}
                        </span>
                      </label>
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded font-semibold',
                          validation.status === 'valid'
                            ? 'bg-emerald-100 text-emerald-800'
                            : validation.status === 'duplicate'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-red-100 text-red-800',
                        )}
                      >
                        {validation.status}
                      </span>
                    </div>

                    {/* Inline editable fields so user can fix invalid rows without losing original info */}
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <Input
                        value={row.module === 'expense' ? row.title : row.personOrVendor}
                        onChange={(e) => {
                          const val = e.target.value;
                          setImportRows((prev) =>
                            prev.map((x) =>
                              x.id === row.id
                                ? row.module === 'expense'
                                  ? { ...x, title: val }
                                  : { ...x, personOrVendor: val }
                                : x,
                            ),
                          );
                        }}
                        className="h-12 sm:h-8 text-base sm:text-xs"
                        placeholder="Name / Title"
                      />
                      <Input
                        value={String(row.amount)}
                        onChange={(e) => {
                          const val = Number(sanitizeNumberInput(e.target.value, 9, true)) || 0;
                          setImportRows((prev) =>
                            prev.map((x) => (x.id === row.id ? { ...x, amount: val } : x)),
                          );
                        }}
                        inputMode="decimal"
                        className="h-12 sm:h-8 text-base sm:text-xs font-mono"
                        placeholder="Amount"
                      />
                      <Input
                        type="date"
                        value={row.date}
                        onChange={(e) => {
                          const val = e.target.value;
                          setImportRows((prev) =>
                            prev.map((x) => (x.id === row.id ? { ...x, date: val } : x)),
                          );
                        }}
                        className="h-12 sm:h-8 text-base sm:text-xs font-mono"
                      />
                      <Input
                        value={row.referenceNo}
                        onChange={(e) => {
                          const val = e.target.value;
                          setImportRows((prev) =>
                            prev.map((x) => (x.id === row.id ? { ...x, referenceNo: val } : x)),
                          );
                        }}
                        className="h-12 sm:h-8 text-base sm:text-xs font-mono"
                        placeholder="Receipt No."
                      />
                    </div>

                    {row.duplicateReason && (
                      <p className="text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                        {row.duplicateReason}
                      </p>
                    )}

                    {validation.issues.length > 0 && (
                      <div className="space-y-1 text-red-600 dark:text-red-400">
                        {validation.issues.map((iss, i) => (
                          <p key={i}>
                            Row {rowNumber} · {iss.field} (&ldquo;{iss.originalValue}&rdquo;):{' '}
                            {iss.reason}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setImportModalOpen(false)} className="w-full sm:w-auto">
              {lang === 'mr' ? 'बंद करा' : 'Close'}
            </Button>
            <Button
              type="button"
              onClick={handleCommitImport}
              disabled={
                importCommitting ||
                !importDataUrl ||
                validatedImportRows.filter((r) => r.row.approved && r.validation.status === 'valid')
                  .length === 0
              }
              className="w-full sm:w-auto"
            >
              {importCommitting && <Loader2 className="w-4 h-4 animate-spin" />}
              {lang === 'mr' ? 'वैध नोंदी आयात करा' : 'Import Valid Records'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Permanent Delete Year Modal */}
      <Modal
        open={deletingYear !== null}
        onClose={() => {
          if (!deletingYearBusy) setDeletingYear(null);
        }}
        title={
          lang === 'mr'
            ? `वर्ष ${deletingYear ?? ''} कायमस्वरूपी हटवायचे का?`
            : `Permanently Delete Year ${deletingYear ?? ''}?`
        }
      >
        <div className="space-y-4">
          <p className="text-base sm:text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
            {lang === 'mr'
              ? 'या वर्षातील सर्व देणग्या, खर्च आणि हिशोब नोंदी डेटाबेसमधून कायमस्वरूपी हटवल्या जातील.'
              : 'All donations, expenses, and opening balance settings for this year will be permanently deleted from the database.'}
          </p>
          <div className="rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 p-3.5 sm:p-3 text-[15px] sm:text-xs text-red-800 dark:text-red-300 leading-relaxed">
            This action cannot be undone. Deleted historical records will never be restored automatically.
          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeletingYear(null)}
              disabled={deletingYearBusy}
              className="w-full sm:w-auto"
            >
              {lang === 'mr' ? 'रद्द करा' : 'Cancel'}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleDeleteYear}
              disabled={deletingYearBusy}
              className="w-full sm:w-auto"
            >
              {deletingYearBusy
                ? lang === 'mr'
                  ? 'हटवत आहे...'
                  : 'Deleting...'
                : lang === 'mr'
                  ? 'कायमस्वरूपी हटवा'
                  : 'Permanently Delete'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
