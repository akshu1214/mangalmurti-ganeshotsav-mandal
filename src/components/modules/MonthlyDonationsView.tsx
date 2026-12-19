import { CalendarDays, Download, FileSpreadsheet, FileText, Search, Users } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  buildMonthlyMemberMatrix,
  MONTH_SHORT_LABELS_EN,
  MONTH_SHORT_LABELS_MR,
} from '../../lib/donorGrouping';
import { exportToCSV, exportToExcel, exportToPDF, type ExportFormat } from '../../lib/exports';
import { useI18n } from '../../lib/i18n';
import {
  DONATION_TYPE_OPTIONS,
  formatINR,
  getAllPastAndCurrentYears,
  PAYMENT_METHOD_OPTIONS,
  useAutoCurrentYear,
  useDebouncedValue,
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
  Select,
} from '../ui/primitives';

interface MonthlyDonationsViewProps {
  snapshot: MandalSnapshot;
}

export function MonthlyDonationsView({ snapshot }: MonthlyDonationsViewProps) {
  const { lang } = useI18n();
  const { settings, members, donations, festivalYears = [] } = snapshot;
  const currentYear = useAutoCurrentYear();

  const availableYears = useMemo(
    () =>
      getAllPastAndCurrentYears(
        [
          ...festivalYears.map((y) => y.year),
          ...donations.map((d) => Number((d.date || '').slice(0, 4)) || d.festivalYear),
        ],
        currentYear,
      ),
    [festivalYears, donations, currentYear],
  );

  const [selectedYear, setSelectedYear] = useState<number>(() =>
    availableYears.includes(currentYear) ? currentYear : availableYears[0] || currentYear,
  );
  const [paymentFilter, setPaymentFilter] = useState<'All' | PaymentMethod>('All');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [page, setPage] = useState(1);
  const exportInFlightRef = useRef(false);
  const PAGE_SIZE = 25;

  useEffect(() => {
    if (!availableYears.includes(selectedYear) && availableYears.length > 0) {
      setSelectedYear(availableYears.includes(currentYear) ? currentYear : availableYears[0]);
    }
  }, [availableYears, selectedYear, currentYear]);

  useEffect(() => {
    setPage(1);
  }, [selectedYear, paymentFilter, categoryFilter, debouncedSearch]);

  const filteredDonations = useMemo(
    () =>
      donations.filter((d) => {
        if (paymentFilter !== 'All' && d.paymentMethod !== paymentFilter) return false;
        if (categoryFilter !== 'All' && (d.category || 'Mandal General Fund') !== categoryFilter) {
          return false;
        }
        return true;
      }),
    [donations, paymentFilter, categoryFilter],
  );

  // Strictly registered members only
  const fullMatrix = useMemo(
    () =>
      buildMonthlyMemberMatrix(members, filteredDonations, selectedYear, {
        includeNonMembers: false,
      }),
    [members, filteredDonations, selectedYear],
  );

  const visibleRows = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return fullMatrix.rows;
    return fullMatrix.rows.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.memberCode && r.memberCode.toLowerCase().includes(q)),
    );
  }, [fullMatrix.rows, debouncedSearch]);

  // Footer totals reflect the visible rows so rows & footer always reconcile to the exact rupee
  const visibleMonthTotals = useMemo(() => {
    const totals = new Array<number>(12).fill(0);
    for (const r of visibleRows) {
      for (let i = 0; i < 12; i += 1) {
        totals[i] += r.months[i];
      }
    }
    return totals;
  }, [visibleRows]);

  const visibleGrandTotal = useMemo(
    () => visibleMonthTotals.reduce((s, v) => s + v, 0),
    [visibleMonthTotals],
  );

  const monthLabels = lang === 'mr' ? MONTH_SHORT_LABELS_MR : MONTH_SHORT_LABELS_EN;

  const activeContributorsCount = useMemo(
    () => visibleRows.filter((r) => r.total > 0).length,
    [visibleRows],
  );

  const highestMonth = useMemo(() => {
    let bestIdx = -1;
    let bestVal = 0;
    visibleMonthTotals.forEach((v, i) => {
      if (v > bestVal) {
        bestVal = v;
        bestIdx = i;
      }
    });
    return { index: bestIdx, value: bestVal };
  }, [visibleMonthTotals]);

  const totalPages = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pagedRows = useMemo(
    () => visibleRows.slice(pageStart, pageStart + PAGE_SIZE),
    [visibleRows, pageStart],
  );

  const handleExport = async (format: ExportFormat) => {
    if (exportInFlightRef.current) return;
    if (visibleRows.length === 0) {
      toast.info(
        lang === 'mr'
          ? 'निर्यात करण्यासाठी कोणतीही नोंद उपलब्ध नाही.'
          : 'No rows available to export.',
      );
      return;
    }
    exportInFlightRef.current = true;
    setExporting(format);
    try {
      const headers = ['Sr. No.', 'Name', ...MONTH_SHORT_LABELS_EN, 'Total (INR)'];
      const rows: (string | number)[][] = visibleRows.map((r, i) => [
        i + 1,
        r.name,
        ...r.months,
        r.total,
      ]);
      const footerRow: (string | number)[] = [
        '',
        'TOTAL',
        ...visibleMonthTotals,
        visibleGrandTotal,
      ];
      const tag = `${selectedYear}${paymentFilter === 'All' ? '' : `_${paymentFilter.replace(/\s+/g, '')}`}`;
      const filename = `Member_Monthly_Donations_${tag}`;
      const title = `${settings.mandalName} — Member Monthly Donations (${selectedYear})`;
      const summary = [
        `Year: ${selectedYear}  |  Type: ${categoryFilter === 'All' ? 'All Types' : categoryFilter}  |  Payment: ${paymentFilter === 'All' ? 'All Payments' : paymentFilter}  |  Members: ${visibleRows.length}`,
        `Grand Total (Completed Donations): Rs. ${visibleGrandTotal.toLocaleString('en-IN')}${
          fullMatrix.pendingCount > 0
            ? `  |  Excluded Pending: Rs. ${fullMatrix.pendingAmount.toLocaleString('en-IN')} (${fullMatrix.pendingCount})`
            : ''
        }`,
      ];

      if (format === 'csv') {
        exportToCSV(filename, headers, rows, footerRow);
        toast.success(`Exported ${selectedYear} Monthly Donations CSV`);
      } else if (format === 'excel') {
        await exportToExcel(filename, `Monthly ${selectedYear}`, headers, rows, {
          title,
          subtitle: summary.join('  |  '),
          footerRow,
          columnWidths: [8, 26, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 14],
        });
        toast.success(`Exported ${selectedYear} Monthly Donations Excel (.xlsx)`);
      } else {
        await exportToPDF(
          filename,
          title,
          `Generated on ${new Date().toLocaleDateString('en-IN')} · Reg. ${settings.registrationNumber}`,
          headers,
          rows,
          summary,
          {
            footerRow,
            rightAlignColumns: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
          },
        );
        toast.success(`Downloaded ${selectedYear} Monthly Donations PDF`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    } finally {
      exportInFlightRef.current = false;
      setExporting(null);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header + Dedicated Export Buttons */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-[26px] sm:text-3xl font-bold tracking-tight leading-tight text-[#5A1818] dark:text-stone-50">
            {lang === 'mr' ? 'मासिक सदस्य देणगी' : 'Monthly Member Donations'}
          </h1>
          <p className="text-base sm:text-sm text-stone-600 dark:text-stone-400 mt-1 leading-relaxed">
            {lang === 'mr'
              ? `${selectedYear} मधील सदस्यनिहाय जानेवारी ते डिसेंबर देणगी तक्ता व महिन्यांची एकूण रक्कम`
              : `Yearly Jan–Dec tabular breakdown of member donations and monthly totals (${selectedYear})`}
          </p>
        </div>

        <div className="grid grid-cols-1 min-[420px]:grid-cols-3 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-2 w-full lg:w-auto shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={exporting !== null || visibleRows.length === 0}
            onClick={() => void handleExport('csv')}
            className="rounded-xl px-3.5"
          >
            <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span>{exporting === 'csv' ? 'Exporting...' : 'Export CSV'}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={exporting !== null || visibleRows.length === 0}
            onClick={() => void handleExport('excel')}
            className="rounded-xl px-3.5"
          >
            <FileSpreadsheet className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span>{exporting === 'excel' ? 'Exporting...' : 'Export Excel'}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={exporting !== null || visibleRows.length === 0}
            onClick={() => void handleExport('pdf')}
            className="rounded-xl px-3.5"
          >
            <FileText className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span>{exporting === 'pdf' ? 'Exporting...' : 'Export PDF'}</span>
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-end gap-3 sm:gap-4">
          <div className="flex-1 min-w-0">
            <Label htmlFor="mm-search">
              {lang === 'mr' ? 'सभासद शोधा' : 'Search Member'}
            </Label>
            <div className="relative">
              <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                id="mm-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  lang === 'mr' ? 'सभासदाचे नाव किंवा क्र. शोधा...' : 'Search member name or ID...'
                }
                className="pl-10 rounded-xl"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 lg:flex items-end gap-3">
            <div className="w-full sm:w-auto lg:w-28">
              <Label htmlFor="mm-year">{lang === 'mr' ? 'वर्ष' : 'Year'}</Label>
              <Select
                id="mm-year"
                value={String(selectedYear)}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="font-mono rounded-xl"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={String(yr)}>
                    {yr}
                  </option>
                ))}
              </Select>
            </div>
            <div className="w-full sm:w-auto lg:w-52">
              <Label htmlFor="mm-type">{lang === 'mr' ? 'देणगी प्रकार' : 'Donation Type'}</Label>
              <Select
                id="mm-type"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-xl"
              >
                <option value="All">{lang === 'mr' ? 'सर्व प्रकार' : 'All Types'}</option>
                {DONATION_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {lang === 'mr' ? opt.labelMr : opt.labelEn}
                  </option>
                ))}
              </Select>
            </div>
            <div className="w-full sm:w-auto lg:w-40">
              <Label htmlFor="mm-pay">{lang === 'mr' ? 'पेमेंट प्रकार' : 'Payment Mode'}</Label>
              <Select
                id="mm-pay"
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value as 'All' | PaymentMethod)}
                className="rounded-xl"
              >
                <option value="All">All Payments</option>
                {PAYMENT_METHOD_OPTIONS.map((pm) => (
                  <option key={pm} value={pm}>
                    {pm}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 sm:gap-4">
        <Card interactive tilt>
          <CardContent className="p-4">
            <p className="text-base sm:text-xs font-medium text-stone-500 dark:text-stone-400">
              {lang === 'mr' ? `${selectedYear} एकूण देणगी` : `Total in ${selectedYear}`}
            </p>
            <p className="font-mono tabular-nums text-[28px] sm:text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1 leading-tight">
              <AnimatedCounter value={visibleGrandTotal} format={formatINR} />
            </p>
            {fullMatrix.pendingCount > 0 && (
              <p className="text-[13px] sm:text-[11px] font-medium text-amber-700 dark:text-amber-400 mt-1">
                {lang === 'mr'
                  ? `${fullMatrix.pendingCount} प्रलंबित (${formatINR(fullMatrix.pendingAmount)}) वगळले`
                  : `${fullMatrix.pendingCount} pending (${formatINR(fullMatrix.pendingAmount)}) excluded`}
              </p>
            )}
          </CardContent>
        </Card>

        <Card interactive tilt>
          <CardContent className="p-4 flex items-center justify-between gap-2">
            <div>
              <p className="text-base sm:text-xs font-medium text-stone-500 dark:text-stone-400">
                {lang === 'mr' ? 'सक्रिय देणगी देणारे' : 'Contributing Rows'}
              </p>
              <p className="font-mono tabular-nums text-[28px] sm:text-2xl font-bold text-stone-900 dark:text-stone-50 mt-1 leading-tight">
                <AnimatedCounter value={activeContributorsCount} />
                <span className="text-base sm:text-sm font-normal text-stone-500">
                  {' '}/ {visibleRows.length}
                </span>
              </p>
            </div>
            <Users className="w-6 h-6 sm:w-5 sm:h-5 text-saffron-600 shrink-0" />
          </CardContent>
        </Card>

        <Card interactive tilt>
          <CardContent className="p-4 flex items-center justify-between gap-2">
            <div>
              <p className="text-base sm:text-xs font-medium text-stone-500 dark:text-stone-400">
                {lang === 'mr' ? 'सर्वाधिक संकलन महिना' : 'Highest Month'}
              </p>
              <p className="font-mono tabular-nums text-[24px] sm:text-xl font-bold text-[#5A1818] dark:text-amber-300 mt-1 leading-tight">
                {highestMonth.index >= 0
                  ? `${monthLabels[highestMonth.index]} · ${formatINR(highestMonth.value)}`
                  : '—'}
              </p>
            </div>
            <CalendarDays className="w-6 h-6 sm:w-5 sm:h-5 text-amber-600 shrink-0" />
          </CardContent>
        </Card>
      </div>

      {/* Yearly Tabular Matrix */}
      <Reveal direction="up" delay={40}>
        <Card className="overflow-hidden">
          <CardHeader className="pb-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <CardTitle className="text-[20px] sm:text-base">
                  {lang === 'mr'
                    ? `सदस्य मासिक देणगी तक्ता (${selectedYear})`
                    : `Member Monthly Donation Table (${selectedYear})`}
                </CardTitle>
                <p className="text-[14px] sm:text-xs text-stone-500 dark:text-stone-400 mt-1">
                  {lang === 'mr'
                    ? 'सर्व महिने पाहण्यासाठी तक्ता आडवा स्क्रोल करा. नाव आणि एकूण रक्कम नेहमी दिसतील.'
                    : 'Scroll horizontally on smaller screens to view all months. Name and Total columns stay pinned.'}
                </p>
              </div>
              <span className="text-[14px] sm:text-xs font-mono text-stone-500 shrink-0">
                {visibleRows.length} {lang === 'mr' ? 'नोंदी' : visibleRows.length === 1 ? 'row' : 'rows'}
              </span>
            </div>
          </CardHeader>

          <div className="overflow-x-auto">
            {visibleRows.length === 0 ? (
              <p className="p-8 text-center text-base sm:text-sm text-stone-500">
                {members.length === 0
                  ? lang === 'mr'
                    ? 'अद्याप कोणतेही नोंदणीकृत सभासद नाहीत. मासिक सदस्य देणगी पाहण्यासाठी प्रथम सभासद जोडा.'
                    : 'No registered members yet. Add members first to track monthly member donations.'
                  : lang === 'mr'
                    ? `${selectedYear} साठी जुळणारे सभासद आढळले नाहीत.`
                    : `No matching members found for ${selectedYear}.`}
              </p>
            ) : (
              <table className="w-full min-w-[980px] text-left border-collapse">
                <thead>
                  <tr className="bg-saffron-50/90 dark:bg-amber-950/25 border-y border-stone-200/90 dark:border-stone-800 text-[11px] sm:text-xs font-semibold text-[#5A1818] dark:text-amber-200">
                    <th className="py-3 px-3 w-14 min-w-[56px] max-w-[56px] text-center sticky left-0 z-20 bg-saffron-50 dark:bg-[#241B15] border-r border-stone-200/70 dark:border-stone-800">
                      {lang === 'mr' ? 'अ.क्र.' : 'Sr. No.'}
                    </th>
                    <th className="py-3 px-3.5 min-w-[165px] max-w-[220px] sticky left-14 z-20 bg-saffron-50 dark:bg-[#241B15] border-r border-stone-200/80 dark:border-stone-800 shadow-[2px_0_6px_-4px_rgba(0,0,0,0.12)]">
                      {lang === 'mr' ? 'नाव' : 'Name'}
                    </th>
                    {monthLabels.map((mLabel, mIdx) => (
                      <th
                        key={MONTH_SHORT_LABELS_EN[mIdx]}
                        className="py-3 px-2.5 text-right whitespace-nowrap min-w-[68px]"
                      >
                        {mLabel}
                      </th>
                    ))}
                    <th className="py-3 px-3.5 text-right whitespace-nowrap min-w-[98px] sticky right-0 z-20 bg-saffron-50 dark:bg-[#241B15] border-l border-stone-200/80 dark:border-stone-800 shadow-[-2px_0_6px_-4px_rgba(0,0,0,0.12)]">
                      {lang === 'mr' ? 'एकूण' : 'Total'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800/80 text-xs sm:text-[13px]">
                  {pagedRows.map((row, idx) => (
                    <tr key={row.key} className="premium-table-row group">
                      <td className="py-2.5 px-3 w-14 min-w-[56px] max-w-[56px] text-center font-mono tabular-nums text-stone-500 dark:text-stone-400 sticky left-0 z-10 bg-white dark:bg-[#1B1714] group-hover:bg-amber-50/40 dark:group-hover:bg-[#231D18] border-r border-stone-200/60 dark:border-stone-800/80">
                        {pageStart + idx + 1}
                      </td>
                      <td className="py-2.5 px-3.5 sticky left-14 z-10 bg-white dark:bg-[#1B1714] group-hover:bg-amber-50/40 dark:group-hover:bg-[#231D18] border-r border-stone-200/70 dark:border-stone-800/80 shadow-[2px_0_6px_-4px_rgba(0,0,0,0.08)]">
                        <span className="font-medium text-stone-900 dark:text-stone-100 block truncate max-w-[200px]">
                          {row.name}
                        </span>
                        {!row.isRegisteredMember && (
                          <span className="text-[10px] font-medium text-stone-500 dark:text-stone-400">
                            {lang === 'mr' ? 'देणगीदार' : 'Donor'}
                          </span>
                        )}
                      </td>
                      {row.months.map((amt, mIdx) => (
                        <td
                          key={MONTH_SHORT_LABELS_EN[mIdx]}
                          className={`py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap ${
                            amt > 0
                              ? 'text-stone-900 dark:text-stone-100 font-medium'
                              : 'text-stone-300 dark:text-stone-600'
                          }`}
                        >
                          {amt > 0 ? amt.toLocaleString('en-IN') : '—'}
                        </td>
                      ))}
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-bold whitespace-nowrap sticky right-0 z-10 bg-white dark:bg-[#1B1714] group-hover:bg-amber-50/40 dark:group-hover:bg-[#231D18] border-l border-stone-200/70 dark:border-stone-800/80 shadow-[-2px_0_6px_-4px_rgba(0,0,0,0.08)] text-emerald-700 dark:text-emerald-400">
                        {formatINR(row.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-amber-50/90 dark:bg-amber-950/30 border-t-2 border-amber-300/80 dark:border-amber-800/70 text-xs sm:text-[13px] font-bold text-[#5A1818] dark:text-amber-200">
                    <td className="py-3 px-3 w-14 min-w-[56px] max-w-[56px] sticky left-0 z-20 bg-amber-50 dark:bg-[#261C14] border-r border-amber-200/70 dark:border-amber-800/60" />
                    <td className="py-3 px-3.5 sticky left-14 z-20 bg-amber-50 dark:bg-[#261C14] border-r border-amber-200/80 dark:border-amber-800/60 shadow-[2px_0_6px_-4px_rgba(0,0,0,0.12)] whitespace-nowrap">
                      {lang === 'mr' ? 'महिन्याची एकूण रक्कम' : 'Total of Month'}
                    </td>
                    {visibleMonthTotals.map((mTotal, mIdx) => (
                      <td
                        key={MONTH_SHORT_LABELS_EN[mIdx]}
                        className="py-3 px-2.5 text-right font-mono tabular-nums whitespace-nowrap"
                      >
                        {mTotal > 0 ? mTotal.toLocaleString('en-IN') : '—'}
                      </td>
                    ))}
                    <td className="py-3 px-3.5 text-right font-mono tabular-nums whitespace-nowrap sticky right-0 z-20 bg-amber-100/90 dark:bg-[#2D2016] border-l border-amber-300/80 dark:border-amber-800/70 shadow-[-2px_0_6px_-4px_rgba(0,0,0,0.12)] text-emerald-800 dark:text-emerald-300">
                      {formatINR(visibleGrandTotal)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>

          {totalPages > 1 && (
            <PaginationBar
              page={safePage}
              totalPages={totalPages}
              totalItems={visibleRows.length}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
            />
          )}
        </Card>
      </Reveal>
    </div>
  );
}
