import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  exportDonationsReport,
  exportExpensesReport,
  type ExportFormat,
} from '../lib/exports';
import { formatINR } from '../lib/utils';
import type { Donation, Expense, MandalSettings, PaymentMethod } from '../types/mandal';
import { Button, Input, Label, Modal, Select } from './ui/primitives';

interface ExportReportModalProps {
  open: boolean;
  onClose: () => void;
  kind: 'donations' | 'expenses';
  donations?: Donation[];
  expenses?: Expense[];
  settings: MandalSettings;
  availableYears: number[];
  defaultYear?: string;
  defaultPayment?: 'All' | PaymentMethod;
}

export function ExportReportModal({
  open,
  onClose,
  kind,
  donations = [],
  expenses = [],
  settings,
  availableYears,
  defaultYear = 'All',
  defaultPayment = 'All',
}: ExportReportModalProps) {
  const [year, setYear] = useState<string>(defaultYear);
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [format, setFormat] = useState<ExportFormat>('excel');
  const [exporting, setExporting] = useState(false);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (open) {
      setYear(defaultYear);
      setStartDate('');
      setEndDate('');
    }
  }, [open, defaultYear]);

  const matchedDonations = useMemo(() => {
    if (kind !== 'donations') return [];
    return donations.filter((d) => {
      const yr = String(d.festivalYear || Number(d.date.slice(0, 4)));
      if (year !== 'All' && yr !== year) return false;
      if (defaultPayment !== 'All' && d.paymentMethod !== defaultPayment) return false;
      if (startDate && d.date < startDate) return false;
      if (endDate && d.date > endDate) return false;
      return true;
    });
  }, [kind, donations, year, defaultPayment, startDate, endDate]);

  const matchedExpenses = useMemo(() => {
    if (kind !== 'expenses') return [];
    return expenses.filter((e) => {
      const yr = String(e.festivalYear || Number(e.date.slice(0, 4)));
      if (year !== 'All' && yr !== year) return false;
      if (defaultPayment !== 'All' && e.paymentMethod !== defaultPayment) return false;
      if (startDate && e.date < startDate) return false;
      if (endDate && e.date > endDate) return false;
      return true;
    });
  }, [kind, expenses, year, defaultPayment, startDate, endDate]);

  const matchedCount = kind === 'donations' ? matchedDonations.length : matchedExpenses.length;
  const matchedTotal = useMemo(() => {
    if (kind === 'donations') {
      return matchedDonations.reduce((sum, d) => sum + d.amount, 0);
    }
    return matchedExpenses.reduce((sum, e) => sum + e.amount, 0);
  }, [kind, matchedDonations, matchedExpenses]);

  const handleDownload = async () => {
    if (inFlightRef.current) return;
    if (startDate && endDate && startDate > endDate) {
      toast.error('From Date cannot be later than To Date.');
      return;
    }
    if (matchedCount === 0) {
      toast.info(
        kind === 'donations'
          ? 'No donation records match the selected year or date range.'
          : 'No expense records match the selected year or date range.',
      );
      return;
    }

    inFlightRef.current = true;
    setExporting(true);
    try {
      const filters = {
        year,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        paymentMethod: defaultPayment,
      };
      if (kind === 'donations') {
        const res = await exportDonationsReport(matchedDonations, settings, format, filters);
        toast.success(
          `Exported ${res.count} donation record(s) as ${format.toUpperCase()} (${formatINR(res.total)})`,
        );
      } else {
        const res = await exportExpensesReport(matchedExpenses, settings, format, filters);
        toast.success(
          `Exported ${res.count} expense record(s) as ${format.toUpperCase()} (${formatINR(res.total)})`,
        );
      }
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to export report.');
    } finally {
      inFlightRef.current = false;
      setExporting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        kind === 'donations'
          ? 'Export Donations · देणगी अहवाल डाउनलोड'
          : 'Export Expenses · खर्च अहवाल डाउनलोड'
      }
      subtitle="Exports actual database records only with totals and formatted headings."
      maxWidth="md"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <Label htmlFor="exp-modal-year">Festival Year · उत्सव वर्ष</Label>
            <Select
              id="exp-modal-year"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="rounded-xl font-mono"
            >
              <option value="All">All Years</option>
              {availableYears.map((yr) => (
                <option key={yr} value={String(yr)}>
                  {yr}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label htmlFor="exp-modal-format">Export Format · फाइल प्रकार</Label>
            <Select
              id="exp-modal-format"
              value={format}
              onChange={(e) => setFormat(e.target.value as ExportFormat)}
              className="rounded-xl"
            >
              <option value="excel">Excel (.xlsx)</option>
              <option value="csv">CSV (.csv)</option>
              <option value="pdf">PDF (.pdf)</option>
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <Label htmlFor="exp-modal-from">From Date · सुरुवातीची तारीख</Label>
            <Input
              id="exp-modal-from"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-xl"
            />
          </div>
          <div>
            <Label htmlFor="exp-modal-to">To Date · शेवटची तारीख</Label>
            <Input
              id="exp-modal-to"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="rounded-xl"
            />
          </div>
        </div>

        {/* Live Matching Records Summary */}
        <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50/80 dark:bg-stone-900/50 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="text-base sm:text-xs text-stone-700 dark:text-stone-300 leading-snug">
            <span className="font-semibold text-stone-900 dark:text-stone-50">
              {matchedCount} {kind === 'donations' ? 'donation' : 'expense'} record(s)
            </span>{' '}
            matched from database
          </div>
          <span
            className={`font-mono tabular-nums text-[22px] sm:text-sm font-bold shrink-0 ${
              kind === 'donations'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-vermilion-600 dark:text-red-400'
            }`}
          >
            {formatINR(matchedTotal)}
          </span>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-1">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="w-full sm:w-auto rounded-xl"
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={exporting || matchedCount === 0}
            onClick={() => void handleDownload()}
            className="w-full sm:w-auto rounded-xl px-5"
          >
            {format === 'excel' ? (
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
            ) : format === 'pdf' ? (
              <FileText className="w-4 h-4 shrink-0" />
            ) : (
              <Download className="w-4 h-4 shrink-0" />
            )}
            <span>
              {exporting
                ? 'Exporting...'
                : kind === 'donations'
                  ? `Export Donations (${format.toUpperCase()})`
                  : `Export Expenses (${format.toUpperCase()})`}
            </span>
          </Button>
        </div>
      </div>
    </Modal>
  );
}
