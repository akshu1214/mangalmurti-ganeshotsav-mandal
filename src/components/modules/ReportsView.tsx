import { Download, FileSpreadsheet, FileText, HeartHandshake, Receipt } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  exportDonationsReport,
  exportExpensesReport,
  exportToCSV,
  exportToExcel,
  exportToPDF,
  type ExportFormat,
} from '../../lib/exports';
import { useI18n } from '../../lib/i18n';
import {
  formatDate,
  formatINR,
  getAllPastAndCurrentYears,
  PAYMENT_METHOD_OPTIONS,
  useAutoCurrentYear,
} from '../../lib/utils';
import type { MandalSnapshot, PaymentMethod } from '../../types/mandal';
import { Reveal } from '../ui/Reveal';
import {
  AnimatedCounter,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  PaginationBar,
  SegmentedTabs,
  Select,
} from '../ui/primitives';

interface ReportsViewProps {
  snapshot: MandalSnapshot;
}

type ReportTab = 'financial' | 'donations' | 'expenses' | 'members';

export function ReportsView({ snapshot }: ReportsViewProps) {
  const { t, lang, tStatus } = useI18n();
  const { settings, members, donations, expenses, festivalYears = [] } = snapshot;
  const currentYear = useAutoCurrentYear();

  const [tab, setTab] = useState<ReportTab>('financial');
  const [yearFilter, setYearFilter] = useState<string>('All');
  const [paymentFilter, setPaymentFilter] = useState<'All' | PaymentMethod>('All');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [exportFormat, setExportFormat] = useState<ExportFormat>('excel');
  const [exportingKind, setExportingKind] = useState<'donations' | 'expenses' | 'quick' | null>(null);
  const [page, setPage] = useState(1);
  const exportInFlightRef = useRef(false);
  const PAGE_SIZE = 20;

  useEffect(() => {
    setPage(1);
  }, [tab, yearFilter, paymentFilter, startDate, endDate]);

  const availableYears = useMemo(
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

  const filteredDonations = useMemo(() => {
    return donations.filter((d) => {
      const yr = String(d.festivalYear || Number(d.date.slice(0, 4)));
      if (yearFilter !== 'All' && yr !== yearFilter) return false;
      if (paymentFilter !== 'All' && d.paymentMethod !== paymentFilter) return false;
      if (startDate && d.date < startDate) return false;
      if (endDate && d.date > endDate) return false;
      return true;
    });
  }, [donations, yearFilter, paymentFilter, startDate, endDate]);

  const filteredExpenses = useMemo(() => {
    return expenses.filter((e) => {
      const yr = String(e.festivalYear || Number(e.date.slice(0, 4)));
      if (yearFilter !== 'All' && yr !== yearFilter) return false;
      if (paymentFilter !== 'All' && e.paymentMethod !== paymentFilter) return false;
      if (startDate && e.date < startDate) return false;
      if (endDate && e.date > endDate) return false;
      return true;
    });
  }, [expenses, yearFilter, paymentFilter, startDate, endDate]);

  // Monthly Financial Summary
  const monthlySummary = useMemo(() => {
    const map = new Map<string, { period: string; income: number; expense: number; net: number }>();
    const touch = (ym: string) => {
      if (!map.has(ym)) {
        map.set(ym, { period: ym, income: 0, expense: 0, net: 0 });
      }
      return map.get(ym)!;
    };
    filteredDonations
      .filter((d) => d.status === 'Completed')
      .forEach((d) => {
        touch(d.date.slice(0, 7)).income += d.amount;
      });
    filteredExpenses
      .filter((e) => e.status === 'Approved')
      .forEach((e) => {
        touch(e.date.slice(0, 7)).expense += e.amount;
      });
    return Array.from(map.values())
      .sort((a, b) => a.period.localeCompare(b.period))
      .map((row) => ({ ...row, net: row.income - row.expense }));
  }, [filteredDonations, filteredExpenses]);

  const paymentMethodData = useMemo(() => {
    const map = new Map<string, number>();
    filteredDonations
      .filter((d) => d.status === 'Completed')
      .forEach((d) => map.set(d.paymentMethod, (map.get(d.paymentMethod) || 0) + d.amount));
    return Array.from(map.entries()).map(([name, value]) => ({ name, value }));
  }, [filteredDonations]);

  const totalIncome = useMemo(
    () =>
      filteredDonations
        .filter((d) => d.status === 'Completed')
        .reduce((s, d) => s + d.amount, 0),
    [filteredDonations],
  );
  const totalExpense = useMemo(
    () =>
      filteredExpenses
        .filter((e) => e.status === 'Approved')
        .reduce((s, e) => s + e.amount, 0),
    [filteredExpenses],
  );

  const activeTotal =
    tab === 'financial'
      ? monthlySummary.length
      : tab === 'donations'
        ? filteredDonations.length
        : tab === 'expenses'
          ? filteredExpenses.length
          : members.length;
  const totalPages = Math.max(1, Math.ceil(activeTotal / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;

  const pagedMonthly = useMemo(
    () => monthlySummary.slice(pageStart, pageStart + PAGE_SIZE),
    [monthlySummary, pageStart],
  );
  const pagedDonations = useMemo(
    () => filteredDonations.slice(pageStart, pageStart + PAGE_SIZE),
    [filteredDonations, pageStart],
  );
  const pagedExpenses = useMemo(
    () => filteredExpenses.slice(pageStart, pageStart + PAGE_SIZE),
    [filteredExpenses, pageStart],
  );
  const pagedMembers = useMemo(
    () => members.slice(pageStart, pageStart + PAGE_SIZE),
    [members, pageStart],
  );

  const buildReportExportData = (): {
    filename: string;
    title: string;
    headers: string[];
    rows: (string | number)[][];
    summary: string[];
  } => {
    const rangeLabel = [
      yearFilter === 'All' ? 'All Years' : `Year ${yearFilter}`,
      paymentFilter === 'All' ? 'All Payments' : paymentFilter,
      startDate || endDate ? `${startDate || '...'} to ${endDate || '...'}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    const fileTag = `${yearFilter === 'All' ? 'AllYears' : yearFilter}${paymentFilter === 'All' ? '' : `_${paymentFilter.replace(/\s+/g, '')}`}`;
    if (tab === 'donations') {
      return {
        filename: `Mandal_Donations_${fileTag}`,
        title: `${settings.mandalName} — Donation Report`,
        headers: ['Receipt No', 'Year', 'Date', 'Donor Name', 'Payment', 'Status', 'Amount (INR)'],
        rows: filteredDonations.map((d) => [
          d.receiptNo,
          d.festivalYear || Number(d.date.slice(0, 4)),
          d.date,
          d.donorName,
          d.paymentMethod,
          d.status,
          d.amount,
        ]),
        summary: [
          `Filter: ${rangeLabel}`,
          `Total Completed Donations: Rs. ${totalIncome.toLocaleString('en-IN')} (${filteredDonations.length} entries)`,
        ],
      };
    }
    if (tab === 'expenses') {
      return {
        filename: `Mandal_Expenses_${fileTag}`,
        title: `${settings.mandalName} — Expense Report`,
        headers: ['Year', 'Date', 'Title', 'Vendor', 'Payment', 'Status', 'Amount (INR)'],
        rows: filteredExpenses.map((e) => [
          e.festivalYear || Number(e.date.slice(0, 4)),
          e.date,
          e.title,
          e.vendorName,
          e.paymentMethod,
          e.status,
          e.amount,
        ]),
        summary: [
          `Filter: ${rangeLabel}`,
          `Total Approved Expenses: Rs. ${totalExpense.toLocaleString('en-IN')} (${filteredExpenses.length} entries)`,
        ],
      };
    }
    if (tab === 'members') {
      return {
        filename: `Mandal_Members_Directory`,
        title: `${settings.mandalName} — Member Report`,
        headers: ['Member ID', 'Name', 'Role', 'Designation', 'Joined', 'Status'],
        rows: members.map((m) => [
          m.memberCode,
          m.name,
          m.role,
          m.designation,
          m.joiningDate,
          m.status,
        ]),
        summary: [`Total Registered Members: ${members.length}`],
      };
    }
    return {
      filename: `Mandal_Financial_Summary_${fileTag}`,
      title: `${settings.mandalName} — Monthly Financial Statement`,
      headers: ['Month', 'Donations Collected (INR)', 'Approved Expenses (INR)', 'Net Surplus / Deficit (INR)'],
      rows: monthlySummary.map((r) => [r.period, r.income, r.expense, r.net]),
      summary: [
        `Filter: ${rangeLabel}`,
        `Total Income: Rs. ${totalIncome.toLocaleString('en-IN')}  |  Approved Expenses: Rs. ${totalExpense.toLocaleString('en-IN')}  |  Net Balance: Rs. ${(totalIncome - totalExpense).toLocaleString('en-IN')}`,
      ],
    };
  };

  const handleExportDonations = async (overrideFormat?: ExportFormat) => {
    if (exportInFlightRef.current) return;
    const fmt = overrideFormat ?? exportFormat;
    if (startDate && endDate && startDate > endDate) {
      toast.error('From Date cannot be later than To Date.');
      return;
    }
    if (filteredDonations.length === 0) {
      toast.info('No donation records match the selected year or date range.');
      return;
    }
    exportInFlightRef.current = true;
    setExportingKind('donations');
    try {
      const res = await exportDonationsReport(filteredDonations, settings, fmt, {
        year: yearFilter,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        paymentMethod: paymentFilter,
      });
      toast.success(
        `Exported ${res.count} donation record(s) as ${fmt.toUpperCase()} (${formatINR(res.total)})`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Donation export failed');
    } finally {
      exportInFlightRef.current = false;
      setExportingKind(null);
    }
  };

  const handleExportExpenses = async (overrideFormat?: ExportFormat) => {
    if (exportInFlightRef.current) return;
    const fmt = overrideFormat ?? exportFormat;
    if (startDate && endDate && startDate > endDate) {
      toast.error('From Date cannot be later than To Date.');
      return;
    }
    if (filteredExpenses.length === 0) {
      toast.info('No expense records match the selected year or date range.');
      return;
    }
    exportInFlightRef.current = true;
    setExportingKind('expenses');
    try {
      const res = await exportExpensesReport(filteredExpenses, settings, fmt, {
        year: yearFilter,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        paymentMethod: paymentFilter,
      });
      toast.success(
        `Exported ${res.count} expense record(s) as ${fmt.toUpperCase()} (${formatINR(res.total)})`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Expense export failed');
    } finally {
      exportInFlightRef.current = false;
      setExportingKind(null);
    }
  };

  const handleExport = async (format: ExportFormat) => {
    if (exportInFlightRef.current) return;
    if (tab === 'donations') {
      await handleExportDonations(format);
      return;
    }
    if (tab === 'expenses') {
      await handleExportExpenses(format);
      return;
    }
    exportInFlightRef.current = true;
    setExportingKind('quick');
    const data = buildReportExportData();
    try {
      if (format === 'csv') {
        exportToCSV(data.filename, data.headers, data.rows);
        toast.success('Exported CSV report');
      } else if (format === 'excel') {
        await exportToExcel(data.filename, tab.toUpperCase(), data.headers, data.rows);
        toast.success('Exported Excel (.xlsx) workbook');
      } else {
        await exportToPDF(
          data.filename,
          data.title,
          `Generated on ${new Date().toLocaleDateString('en-IN')} · Reg. ${settings.registrationNumber}`,
          data.headers,
          data.rows,
          data.summary,
        );
        toast.success('Downloaded PDF report');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    } finally {
      exportInFlightRef.current = false;
      setExportingKind(null);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-[26px] sm:text-2xl font-bold leading-tight text-stone-900 dark:text-stone-50">
            {t('reportsTitle')}
          </h1>
          <p className="text-base sm:text-sm text-stone-500 dark:text-stone-400 mt-1 leading-relaxed">
            {t('reportsSub')}
          </p>
        </div>

        <div className="grid grid-cols-1 min-[400px]:grid-cols-3 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-2 w-full sm:w-auto">
          <Button
            variant="outline"
            size="sm"
            disabled={exportingKind !== null}
            onClick={() => void handleExport('csv')}
            className="px-3"
          >
            <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span className="truncate">{t('exportCsv')}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={exportingKind !== null}
            onClick={() => void handleExport('excel')}
            className="px-3"
          >
            <FileSpreadsheet className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span className="truncate">{t('exportExcel')}</span>
          </Button>
          <Button
            size="sm"
            disabled={exportingKind !== null}
            onClick={() => void handleExport('pdf')}
            className="px-3"
          >
            <FileText className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span className="truncate">{t('exportPdf')}</span>
          </Button>
        </div>
      </div>

      {/* Filter Bar — Year, Payment & Date Range */}
      <Card>
        <CardContent className="p-3.5 sm:p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div>
            <Label htmlFor="rep-year">Year · वर्ष</Label>
            <Select
              id="rep-year"
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              className="font-mono"
            >
              <option value="All">{t('allYears')}</option>
              {availableYears.map((yr) => (
                <option key={yr} value={String(yr)}>
                  {yr}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="rep-pay">Payment · पेमेंट प्रकार</Label>
            <Select
              id="rep-pay"
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value as 'All' | PaymentMethod)}
            >
              <option value="All">All Payments</option>
              {PAYMENT_METHOD_OPTIONS.map((pm) => (
                <option key={pm} value={pm}>
                  {pm}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="rep-start">{t('fromDate')}</Label>
            <Input
              id="rep-start"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="rep-end">{t('toDate')}</Label>
            <Input
              id="rep-end"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      {/* Separate Donation & Expense Export Panel */}
      <Card>
        <CardContent className="p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-end justify-between gap-3.5">
          <div className="flex flex-col sm:flex-row sm:items-end gap-3 flex-1">
            <div className="w-full sm:w-48 shrink-0">
              <Label htmlFor="rep-format">Export Format · फाइल प्रकार</Label>
              <Select
                id="rep-format"
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
              >
                <option value="excel">Excel (.xlsx)</option>
                <option value="csv">CSV (.csv)</option>
                <option value="pdf">PDF (.pdf)</option>
              </Select>
            </div>
            <p className="text-[15px] sm:text-xs text-stone-500 dark:text-stone-400 leading-relaxed pb-1">
              Download separate, formatted reports with totals from actual database records for the selected year and date range.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <Button
              type="button"
              onClick={() => void handleExportDonations()}
              disabled={exportingKind !== null || filteredDonations.length === 0}
              className="rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white border-emerald-700"
            >
              <HeartHandshake className="w-4 h-4 shrink-0" />
              <span>
                {exportingKind === 'donations'
                  ? 'Exporting...'
                  : `Export Donations (${filteredDonations.length})`}
              </span>
            </Button>

            <Button
              type="button"
              onClick={() => void handleExportExpenses()}
              disabled={exportingKind !== null || filteredExpenses.length === 0}
              className="rounded-xl bg-saffron-600 hover:bg-saffron-700 text-white"
            >
              <Receipt className="w-4 h-4 shrink-0" />
              <span>
                {exportingKind === 'expenses'
                  ? 'Exporting...'
                  : `Export Expenses (${filteredExpenses.length})`}
              </span>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Report Selector Tabs */}
      <SegmentedTabs
        value={tab}
        onChange={setTab}
        options={[
          { value: 'financial', label: t('tabFinancial') },
          { value: 'donations', label: t('tabDonationReport'), count: filteredDonations.length },
          { value: 'expenses', label: t('tabExpenseReport'), count: filteredExpenses.length },
          { value: 'members', label: t('tabMemberReport'), count: members.length },
        ]}
      />

      {/* Financial Summary Strip (Interactive Tilt & Animated Counters) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
        <Card interactive tilt>
          <CardContent className="p-4">
            <p className="text-base sm:text-xs font-medium text-stone-500 dark:text-stone-400">
              {t('totalCollectedIncome')}
            </p>
            <p className="font-mono tabular-nums text-[28px] min-[375px]:text-[30px] sm:text-xl font-bold text-emerald-700 dark:text-emerald-400 mt-1 leading-tight">
              <AnimatedCounter value={totalIncome} format={formatINR} />
            </p>
            <p className="text-[15px] sm:text-xs text-stone-500 dark:text-stone-400 mt-1.5 sm:mt-1">
              <AnimatedCounter value={filteredDonations.length} /> {t('kpiReceipts')}
            </p>
          </CardContent>
        </Card>
        <Card interactive tilt>
          <CardContent className="p-4">
            <p className="text-base sm:text-xs font-medium text-stone-500 dark:text-stone-400">
              {t('approvedExpensesLabel')}
            </p>
            <p className="font-mono tabular-nums text-[28px] min-[375px]:text-[30px] sm:text-xl font-bold text-vermilion-600 dark:text-red-400 mt-1 leading-tight">
              <AnimatedCounter value={totalExpense} format={formatINR} />
            </p>
            <p className="text-[15px] sm:text-xs text-stone-500 dark:text-stone-400 mt-1.5 sm:mt-1">
              <AnimatedCounter value={filteredExpenses.length} /> {t('navExpenses')}
            </p>
          </CardContent>
        </Card>
        <Card interactive tilt>
          <CardContent className="p-4">
            <p className="text-base sm:text-xs font-medium text-stone-500 dark:text-stone-400">
              {t('remainingBalanceLabel')}
            </p>
            <p className="font-mono tabular-nums text-[28px] min-[375px]:text-[30px] sm:text-xl font-bold text-stone-900 dark:text-stone-50 mt-1 leading-tight">
              <AnimatedCounter value={totalIncome - totalExpense} format={formatINR} />
            </p>
            <p className="text-[15px] sm:text-xs text-stone-500 dark:text-stone-400 mt-1.5 sm:mt-1">
              <AnimatedCounter value={monthlySummary.length} /> {lang === 'mr' ? 'महिने' : 'months'}
            </p>
          </CardContent>
        </Card>
        <Card interactive tilt className="sm:col-span-2 lg:col-span-1">
          <CardContent className="p-4">
            <p className="text-base sm:text-xs font-medium text-stone-500 dark:text-stone-400 mb-2.5 sm:mb-2">
              {t('chartPaymentMethods')}
            </p>
            <div className="space-y-2 sm:space-y-1">
              {paymentMethodData.length === 0 ? (
                <p className="text-base sm:text-xs text-stone-400">—</p>
              ) : (
                paymentMethodData.map((item) => (
                  <div key={item.name} className="flex items-center justify-between gap-2 text-[15px] sm:text-xs">
                    <span className="text-stone-600 dark:text-stone-300 truncate">{item.name}</span>
                    <span className="font-mono tabular-nums font-semibold text-stone-900 dark:text-stone-100 shrink-0">
                      <AnimatedCounter value={item.value} format={formatINR} />
                    </span>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Report Data Table / Mobile Cards */}
      <Reveal direction="up" delay={60}>
        <Card>
          <CardHeader>
            <div className="min-w-0">
              <CardTitle className="text-[20px] sm:text-base">
                {tab === 'financial' && t('tabFinancial')}
                {tab === 'donations' && t('tabDonationReport')}
                {tab === 'expenses' && t('tabExpenseReport')}
                {tab === 'members' && t('tabMemberReport')}
              </CardTitle>
              <p className="text-[15px] sm:text-xs text-stone-500 dark:text-stone-400 mt-1 tabular-nums leading-relaxed break-words">
                {t('totalCollectedIncome')}: {formatINR(totalIncome)} · {t('approvedExpensesLabel')}:{' '}
                {formatINR(totalExpense)} · {t('remainingBalanceLabel')}:{' '}
                {formatINR(totalIncome - totalExpense)}
              </p>
            </div>
          </CardHeader>

        {/* Mobile Card Lists */}
        <div className="md:hidden divide-y divide-stone-200/70 dark:divide-stone-800/80">
          {tab === 'financial' &&
            (pagedMonthly.length === 0 ? (
              <p className="p-6 text-center text-base text-stone-500">
                {lang === 'mr' ? 'निवडलेल्या कालावधीत नोंदी नाहीत.' : 'No financial entries in this range.'}
              </p>
            ) : (
              pagedMonthly.map((r) => (
                <div key={r.period} className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono tabular-nums text-[18px] font-semibold text-stone-900 dark:text-stone-100">
                      {r.period}
                    </span>
                    <span className="font-mono tabular-nums text-[20px] font-bold text-stone-900 dark:text-stone-50">
                      {formatINR(r.net)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[15px]">
                    <span className="text-stone-500">{t('kpiDonations')}</span>
                    <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                      +{formatINR(r.income)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[15px]">
                    <span className="text-stone-500">{t('approvedExpensesLabel')}</span>
                    <span className="font-mono tabular-nums text-vermilion-600 dark:text-red-400 font-semibold">
                      -{formatINR(r.expense)}
                    </span>
                  </div>
                </div>
              ))
            ))}

          {tab === 'donations' &&
            (pagedDonations.length === 0 ? (
              <p className="p-6 text-center text-base text-stone-500">
                {lang === 'mr' ? 'कोणतीही देणगी आढळली नाही.' : 'No donations match the filters.'}
              </p>
            ) : (
              pagedDonations.map((d) => (
                <div key={d.id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0">
                      <p className="text-[19px] font-semibold text-stone-900 dark:text-stone-100 leading-snug break-words">
                        {d.donorName}
                      </p>
                      <p className="text-[15px] font-mono text-stone-500 mt-0.5">
                        {d.receiptNo} · {formatDate(d.date)}
                      </p>
                    </div>
                    <span className="font-mono tabular-nums text-[20px] font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                      {formatINR(d.amount)}
                    </span>
                  </div>
                  <p className="text-[15px] text-stone-500 dark:text-stone-400">
                    {d.paymentMethod} · {d.festivalYear || d.date.slice(0, 4)}
                  </p>
                </div>
              ))
            ))}

          {tab === 'expenses' &&
            (pagedExpenses.length === 0 ? (
              <p className="p-6 text-center text-base text-stone-500">
                {lang === 'mr' ? 'कोणताही खर्च आढळला नाही.' : 'No expenses match the filters.'}
              </p>
            ) : (
              pagedExpenses.map((e) => (
                <div key={e.id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0">
                      <p className="text-[19px] font-semibold text-stone-900 dark:text-stone-100 leading-snug break-words">
                        {e.title}
                      </p>
                      <p className="text-[15px] text-stone-500 mt-0.5">
                        {e.vendorName} · {formatDate(e.date)}
                      </p>
                    </div>
                    <span className="font-mono tabular-nums text-[20px] font-bold text-vermilion-600 dark:text-red-400 shrink-0">
                      {formatINR(e.amount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[15px] text-stone-500">
                    <span>
                      {e.paymentMethod} · {e.festivalYear || e.date.slice(0, 4)}
                    </span>
                    <span className="font-semibold text-stone-700 dark:text-stone-300">
                      {tStatus(e.status)}
                    </span>
                  </div>
                </div>
              ))
            ))}

          {tab === 'members' &&
            (pagedMembers.length === 0 ? (
              <p className="p-6 text-center text-base text-stone-500">
                {lang === 'mr' ? 'कोणताही सदस्य आढळला नाही.' : 'No members recorded.'}
              </p>
            ) : (
              pagedMembers.map((m) => (
                <div key={m.id} className="p-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[19px] font-semibold text-stone-900 dark:text-stone-100 leading-snug truncate">
                      {m.name}
                    </span>
                    <span className="font-mono text-[15px] font-semibold text-saffron-700 dark:text-amber-400 shrink-0">
                      {m.memberCode}
                    </span>
                  </div>
                  <p className="text-[15px] text-stone-600 dark:text-stone-300">
                    {m.designation} · {m.role}
                  </p>
                  <div className="flex items-center justify-between text-[15px] text-stone-500 pt-0.5">
                    <span className="font-mono">{formatDate(m.joiningDate)}</span>
                    <span className="font-medium">{tStatus(m.status)}</span>
                  </div>
                </div>
              ))
            ))}
        </div>

        {/* Desktop Tables */}
        <div className="hidden md:block overflow-x-auto">
          {tab === 'financial' && (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-stone-200/80 dark:border-stone-800 text-xs font-medium text-stone-500">
                  <th className="py-3 px-5">{lang === 'mr' ? 'महिना' : 'Month'}</th>
                  <th className="py-3 px-4 text-right">{t('kpiDonations')}</th>
                  <th className="py-3 px-4 text-right">{t('approvedExpensesLabel')}</th>
                  <th className="py-3 px-5 text-right">{t('remainingBalanceLabel')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800/80 text-sm">
                {pagedMonthly.map((r) => (
                  <tr key={r.period} className="premium-table-row">
                    <td className="py-3 px-5 font-mono tabular-nums">{r.period}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatINR(r.income)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-vermilion-600 dark:text-red-400">
                      {formatINR(r.expense)}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums font-semibold">
                      {formatINR(r.net)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'donations' && (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-stone-200/80 dark:border-stone-800 text-xs font-medium text-stone-500">
                  <th className="py-3 px-5">{t('colReceiptDate')}</th>
                  <th className="py-3 px-4">Year</th>
                  <th className="py-3 px-4">{t('date')}</th>
                  <th className="py-3 px-4">{t('colDonor')}</th>
                  <th className="py-3 px-4">{t('colMethod')}</th>
                  <th className="py-3 px-5 text-right">{t('colAmount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800/80 text-sm">
                {pagedDonations.map((d) => (
                  <tr key={d.id} className="premium-table-row">
                    <td className="py-3 px-5 font-mono text-xs">{d.receiptNo}</td>
                    <td className="py-3 px-4 font-mono text-xs">{d.festivalYear || d.date.slice(0, 4)}</td>
                    <td className="py-3 px-4 font-mono text-xs">{formatDate(d.date)}</td>
                    <td className="py-3 px-4 font-medium">{d.donorName}</td>
                    <td className="py-3 px-4 text-xs">{d.paymentMethod}</td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                      {formatINR(d.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'expenses' && (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-stone-200/80 dark:border-stone-800 text-xs font-medium text-stone-500">
                  <th className="py-3 px-5">Year</th>
                  <th className="py-3 px-4">{t('date')}</th>
                  <th className="py-3 px-4">{lang === 'mr' ? 'खर्च' : 'Expense'}</th>
                  <th className="py-3 px-4">{t('colMethod')}</th>
                  <th className="py-3 px-4">{t('colVendor')}</th>
                  <th className="py-3 px-4">{t('status')}</th>
                  <th className="py-3 px-5 text-right">{t('colAmount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800/80 text-sm">
                {pagedExpenses.map((e) => (
                  <tr key={e.id} className="premium-table-row">
                    <td className="py-3 px-5 font-mono text-xs">{e.festivalYear || e.date.slice(0, 4)}</td>
                    <td className="py-3 px-4 font-mono text-xs">{formatDate(e.date)}</td>
                    <td className="py-3 px-4 font-medium">{e.title}</td>
                    <td className="py-3 px-4 text-xs">{e.paymentMethod}</td>
                    <td className="py-3 px-4 text-xs">{e.vendorName}</td>
                    <td className="py-3 px-4 text-xs">{tStatus(e.status)}</td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums font-semibold text-vermilion-600 dark:text-red-400">
                      {formatINR(e.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'members' && (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-stone-200/80 dark:border-stone-800 text-xs font-medium text-stone-500">
                  <th className="py-3 px-5">{t('colId')}</th>
                  <th className="py-3 px-4">{t('colMember')}</th>
                  <th className="py-3 px-4">{t('colRoleDesig')}</th>
                  <th className="py-3 px-4">{t('committeeDesignation')}</th>
                  <th className="py-3 px-4">{t('colJoined')}</th>
                  <th className="py-3 px-5">{t('status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800/80 text-sm">
                {pagedMembers.map((m) => (
                  <tr key={m.id} className="premium-table-row">
                    <td className="py-3 px-5 font-mono text-xs">{m.memberCode}</td>
                    <td className="py-3 px-4 font-medium">{m.name}</td>
                    <td className="py-3 px-4 text-xs">{m.role}</td>
                    <td className="py-3 px-4 text-xs">{m.designation}</td>
                    <td className="py-3 px-4 font-mono text-xs">{formatDate(m.joiningDate)}</td>
                    <td className="py-3 px-5 text-xs">{tStatus(m.status)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <PaginationBar
          page={safePage}
          totalPages={totalPages}
          totalItems={activeTotal}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
        />
        </Card>
      </Reveal>
    </div>
  );
}
