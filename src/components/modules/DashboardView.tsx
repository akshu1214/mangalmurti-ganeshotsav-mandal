import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Clock,
  IndianRupee,
  Plus,
  Receipt,
  Users,
  Wallet,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { memo, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useI18n } from '../../lib/i18n';
import { useHeroParallax } from '../../lib/motion';
import {
  ASSETS,
  formatDate,
  formatINR,
  formatNumber,
  getAllPastAndCurrentYears,
  PAYMENT_METHOD_OPTIONS,
  useAutoCurrentYear,
} from '../../lib/utils';
import type { MandalSnapshot, NavSection, PaymentMethod } from '../../types/mandal';
import { FestiveParticles } from '../ui/FestiveParticles';
import { Reveal } from '../ui/Reveal';
import {
  AnimatedCounter,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  SafeImage,
  Select,
  StatusLabel,
} from '../ui/primitives';

interface DashboardViewProps {
  snapshot: MandalSnapshot;
  onNavigate: (section: NavSection) => void;
  onQuickAction: (action: 'donation' | 'expense' | 'member') => void;
}

const cardContainerVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.065, delayChildren: 0.04 },
  },
};

const cardItemVariants = {
  hidden: { opacity: 0, y: 12, scale: 0.985 },
  show: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] as const },
  },
};

// Isolated memoized countdown so 1-second ticks never re-render KPI cards or Recharts
const FestivalCountdown = memo(function FestivalCountdown({
  festivalName,
  festivalStartDate,
}: {
  festivalName: string;
  festivalStartDate: string;
}) {
  const { t } = useI18n();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let timer: number | null = null;
    const start = () => {
      if (timer !== null) return;
      timer = window.setInterval(() => {
        if (!document.hidden) setNow(Date.now());
      }, 1000);
    };
    const onVisibility = () => {
      if (!document.hidden) setNow(Date.now());
    };
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (timer !== null) window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const countdown = useMemo(() => {
    const target = new Date(`${festivalStartDate}T06:00:00`).getTime();
    const diff = Math.max(0, target - now);
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
    const minutes = Math.floor((diff / (1000 * 60)) % 60);
    const seconds = Math.floor((diff / 1000) % 60);
    return { days, hours, minutes, seconds, started: diff === 0 };
  }, [festivalStartDate, now]);

  return (
    <div className="bg-stone-950/80 sm:backdrop-blur-sm border border-amber-400/25 rounded-xl p-3.5 sm:p-5 w-full lg:w-auto lg:min-w-[280px] shrink-0">
      <div className="flex items-center justify-between gap-2 text-sm sm:text-xs text-amber-300 font-medium">
        <span className="truncate">
          {festivalName} {t('countdownLabel')}
        </span>
        <span className="font-mono tabular-nums shrink-0">{formatDate(festivalStartDate)}</span>
      </div>
      {countdown.started ? (
        <p className="text-lg sm:text-lg font-semibold text-white mt-2.5">{t('festivalUnderway')}</p>
      ) : (
        <div className="grid grid-cols-4 gap-2 sm:gap-2.5 mt-3 text-center">
          {[
            { label: t('days'), value: countdown.days },
            { label: t('hours'), value: countdown.hours },
            { label: t('mins'), value: countdown.minutes },
            { label: t('secs'), value: countdown.seconds },
          ].map((unit) => (
            <div
              key={unit.label}
              className="rounded-lg bg-white/10 border border-white/12 px-1.5 sm:px-2 py-2 sm:py-2.5 min-w-0 transition-colors hover:bg-white/15"
            >
              <motion.div
                key={unit.value}
                initial={{ opacity: 0.55, y: -3 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, ease: 'easeOut' }}
                className="font-mono tabular-nums text-[22px] sm:text-2xl font-bold text-white leading-none"
              >
                {String(unit.value).padStart(2, '0')}
              </motion.div>
              <div className="text-xs sm:text-[11px] text-stone-200 mt-1.5 truncate">
                {unit.label}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

export function DashboardView({
  snapshot,
  onNavigate,
  onQuickAction,
}: DashboardViewProps) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const heroParallaxRef = useHeroParallax<HTMLDivElement>(14);
  const { settings, members, donations, expenses, festivalYears = [] } = snapshot;
  const currentYear = useAutoCurrentYear();

  // All past years + auto-updates when a new calendar year begins
  const availableYears = useMemo(
    () =>
      getAllPastAndCurrentYears(
        [
          ...festivalYears.map((y) => y.year),
          ...donations.map((d) => d.festivalYear || Number(d.date.slice(0, 4))),
          ...expenses.map((e) => e.festivalYear || Number(e.date.slice(0, 4))),
        ],
        currentYear,
      ).map(String),
    [festivalYears, donations, expenses, currentYear],
  );

  const [selectedYear, setSelectedYear] = useState<string>('All');
  const [paymentFilter, setPaymentFilter] = useState<'All' | PaymentMethod>('All');

  const scopedDonations = useMemo(
    () =>
      donations.filter((d) => {
        const yr = String(d.festivalYear || Number(d.date.slice(0, 4)));
        if (selectedYear !== 'All' && yr !== selectedYear) return false;
        if (paymentFilter !== 'All' && d.paymentMethod !== paymentFilter) return false;
        return true;
      }),
    [donations, selectedYear, paymentFilter],
  );

  const scopedExpenses = useMemo(
    () =>
      expenses.filter((e) => {
        const yr = String(e.festivalYear || Number(e.date.slice(0, 4)));
        if (selectedYear !== 'All' && yr !== selectedYear) return false;
        if (paymentFilter !== 'All' && e.paymentMethod !== paymentFilter) return false;
        return true;
      }),
    [expenses, selectedYear, paymentFilter],
  );

  // Core KPI Calculations
  const metrics = useMemo(() => {
    const activeMembers = members.filter((m) => m.status === 'Active' || m.status === 'Honorary').length;
    const completedDonations = scopedDonations
      .filter((d) => d.status === 'Completed')
      .reduce((sum, d) => sum + d.amount, 0);
    const pendingDonations = scopedDonations
      .filter((d) => d.status === 'Pending')
      .reduce((sum, d) => sum + d.amount, 0);
    const approvedExpenses = scopedExpenses
      .filter((e) => e.status === 'Approved')
      .reduce((sum, e) => sum + e.amount, 0);
    const pendingExpenseItems = scopedExpenses.filter((e) => e.status === 'Pending');
    const pendingExpensesTotal = pendingExpenseItems.reduce((sum, e) => sum + e.amount, 0);
    const availableBalance = completedDonations - approvedExpenses;
    const budgetUsedPct =
      settings.annualBudget > 0 ? Math.min(100, Math.round((approvedExpenses / settings.annualBudget) * 100)) : 0;

    return {
      totalMembers: members.length,
      activeMembers,
      completedDonations,
      pendingDonations,
      approvedExpenses,
      pendingExpenseCount: pendingExpenseItems.length,
      pendingExpensesTotal,
      availableBalance,
      budgetUsedPct,
    };
  }, [members, scopedDonations, scopedExpenses, settings.annualBudget]);

  // Monthly Donations vs Expenses Chart Data
  const monthlyData = useMemo(() => {
    const map = new Map<string, { month: string; sortKey: string; donations: number; expenses: number }>();

    const touch = (ymd: string) => {
      const sortKey = ymd.slice(0, 7);
      if (!map.has(sortKey)) {
        const d = new Date(`${sortKey}-01T00:00:00`);
        const label = Number.isNaN(d.getTime())
          ? sortKey
          : d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
        map.set(sortKey, { month: label, sortKey, donations: 0, expenses: 0 });
      }
      return map.get(sortKey)!;
    };

    scopedDonations
      .filter((d) => d.status === 'Completed')
      .forEach((d) => {
        touch(d.date).donations += d.amount;
      });
    scopedExpenses
      .filter((e) => e.status === 'Approved')
      .forEach((e) => {
        touch(e.date).expenses += e.amount;
      });

    return Array.from(map.values())
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
      .slice(-6);
  }, [scopedDonations, scopedExpenses]);

  // Recent Transactions (Interleaved)
  const recentTransactions = useMemo(() => {
    const list = [
      ...scopedDonations.map((d) => ({
        id: d.id,
        kind: 'donation' as const,
        title: d.donorName,
        subtitle: `${d.paymentMethod} · ${d.festivalYear || d.date.slice(0, 4)}`,
        date: d.date,
        amount: d.amount,
        status: d.status,
      })),
      ...scopedExpenses.map((e) => ({
        id: e.id,
        kind: 'expense' as const,
        title: e.title,
        subtitle: `${e.paymentMethod} · ${e.festivalYear || e.date.slice(0, 4)}${e.vendorName ? ` · ${e.vendorName}` : ''}`,
        date: e.date,
        amount: e.amount,
        status: e.status,
      })),
    ];
    return list.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  }, [scopedDonations, scopedExpenses]);

  // Pending Approvals & Clearances
  const pendingItems = useMemo(() => {
    const list = [
      ...scopedExpenses
        .filter((e) => e.status === 'Pending')
        .map((e) => ({
          id: `exp-${e.id}`,
          kind: 'expense' as const,
          title: e.title,
          subtitle: `${e.vendorName} · ${formatDate(e.date)}`,
          amount: e.amount,
        })),
      ...scopedDonations
        .filter((d) => d.status === 'Pending')
        .map((d) => ({
          id: `don-${d.id}`,
          kind: 'donation' as const,
          title: d.donorName,
          subtitle: `${d.receiptNo} · ${formatDate(d.date)}`,
          amount: d.amount,
        })),
    ];
    return list.slice(0, 5);
  }, [scopedDonations, scopedExpenses]);

  // Active Mandal Committee Members
  const keyMembers = useMemo(
    () => members.filter((m) => m.status === 'Active' || m.status === 'Honorary').slice(0, 5),
    [members],
  );

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Hero Banner & Ganeshotsav Countdown */}
      <motion.div
        ref={heroParallaxRef}
        initial={{ opacity: 0, y: 10, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
        className="relative overflow-hidden rounded-2xl border border-amber-400/20 dark:border-stone-800 bg-[#240F05] min-h-[210px] sm:min-h-[275px] lg:min-h-[300px] flex items-center shadow-[0_18px_42px_-18px_rgba(43,22,8,0.45)]"
      >
        {/* Full-bleed Bappa portrait spanning the entire card, framed on mukut, tilak, and eyes */}
        <SafeImage
          src={ASSETS.heroMandap}
          alt="Ganpati Bappa on festive mandap sinhasan"
          priority
          className="absolute inset-0 w-full h-full object-cover object-[50%_35%]"
          fallbackTitle={settings.mandalName}
        />
        {/* Soft edge scrims keeping text & countdown legible while Bappa's face stays bright across the card */}
        <div className="absolute inset-0 bg-gradient-to-r from-[#240F05]/86 via-[#240F05]/30 to-[#240F05]/68" />
        <div className="festive-hairline absolute top-0 inset-x-0 h-[2px] z-20 pointer-events-none opacity-85" aria-hidden="true" />

        {/* Subtle floating golden particles over hero banner with gentle counter-parallax */}
        <div className="hero-parallax-layer-soft absolute inset-0 pointer-events-none z-[1]" aria-hidden="true">
          <FestiveParticles variant="hero" />
        </div>

        <div
          aria-hidden="true"
          className="hero-parallax-layer pointer-events-none absolute -right-10 -top-10 w-56 h-56 hidden md:block z-[2]"
        >
          <svg
            viewBox="0 0 180 180"
            className="w-full h-full text-amber-300/18 animate-mandala-spin"
            fill="none"
          >
            <circle cx="90" cy="90" r="78" stroke="currentColor" strokeWidth="1" strokeDasharray="4 6" />
            <circle cx="90" cy="90" r="56" stroke="currentColor" strokeWidth="1" />
            <path
              d="M90 14L104 60L150 44L120 82L166 90L120 98L150 136L104 120L90 166L76 120L30 136L60 98L14 90L60 82L30 44L76 60Z"
              stroke="currentColor"
              strokeWidth="0.9"
            />
          </svg>
        </div>

        <div className="relative z-10 w-full p-4 sm:p-6 lg:p-8 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5 lg:gap-6">
          <div className="max-w-xl lg:max-w-[430px] xl:max-w-[470px] min-w-0">
            <p className="text-sm sm:text-xs font-medium text-amber-300 tracking-wide truncate">
              {settings.festivalName} · Reg. {settings.registrationNumber}
            </p>
            <h1 className="text-[26px] sm:text-3xl font-bold text-white mt-1.5 leading-[1.2] break-words">
              {settings.mandalName}
            </h1>
            <p className="text-base sm:text-sm text-stone-100 mt-2 leading-relaxed">
              {t('heroDesc')}
            </p>

            {/* Quick Actions (Admin only) */}
            {(snapshot.permissions.canRecordDonation ||
              snapshot.permissions.canSubmitExpense ||
              snapshot.permissions.canManageMembers) && (
              <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2.5 mt-4 sm:mt-5">
                {snapshot.permissions.canRecordDonation && (
                  <Button variant="primary" size="sm" onClick={() => onQuickAction('donation')} className="w-full sm:w-auto">
                    <Plus className="w-5 h-5 sm:w-3.5 sm:h-3.5 shrink-0" />
                    <span className="truncate">{t('quickRecordDonation')}</span>
                  </Button>
                )}
                {snapshot.permissions.canSubmitExpense && (
                  <Button variant="gold" size="sm" onClick={() => onQuickAction('expense')} className="w-full sm:w-auto">
                    <Plus className="w-5 h-5 sm:w-3.5 sm:h-3.5 shrink-0" />
                    <span className="truncate">{t('quickAddExpense')}</span>
                  </Button>
                )}
                {snapshot.permissions.canManageMembers && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full sm:w-auto bg-white/15 text-white border-white/30 hover:bg-white/25 dark:bg-white/10 dark:text-white dark:border-white/25 dark:hover:bg-white/20"
                    onClick={() => onQuickAction('member')}
                  >
                    {t('quickAddMember')}
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Ganeshotsav Countdown Widget (isolated to avoid parent re-renders) */}
          <FestivalCountdown
            festivalName={settings.festivalName}
            festivalStartDate={settings.festivalStartDate}
          />
        </div>
      </motion.div>

      {/* Dynamic Year & Payment Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-base sm:text-xs font-semibold sm:font-medium text-stone-700 dark:text-stone-300">
          <Calendar className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-saffron-600 dark:text-amber-400 shrink-0" />
          <span>{t('festivalYearLabel')}</span>
        </div>
        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2.5 w-full sm:w-auto">
          <Select
            aria-label="Filter by Year"
            value={selectedYear}
            onChange={(e) => setSelectedYear(e.target.value)}
            className="w-full sm:w-36 h-12 sm:h-9 text-base sm:text-xs font-mono"
          >
            <option value="All">{t('allYearsFilter')}</option>
            {availableYears.map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by Payment Method"
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value as 'All' | PaymentMethod)}
            className="w-full sm:w-40 h-12 sm:h-9 text-base sm:text-xs"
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

      {/* 4 Primary Interactive KPI Cards (full-width readable figures on mobile, 2-col tablet, 4-col desktop) */}
      <motion.div
        variants={cardContainerVariants}
        initial="hidden"
        animate="show"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 sm:gap-4"
      >
        <motion.div variants={cardItemVariants}>
          <Card
            interactive
            tilt
            role="button"
            tabIndex={0}
            onClick={() => onNavigate('members')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onNavigate('members');
              }
            }}
            className="cursor-pointer h-full"
          >
            <CardContent className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-base sm:text-xs font-semibold sm:font-medium text-stone-600 dark:text-stone-400 truncate">
                  {t('kpiMembers')}
                </span>
                <div className="w-10 h-10 sm:w-9 sm:h-9 rounded-xl sm:rounded-lg bg-orange-50 dark:bg-orange-500/15 text-saffron-600 dark:text-saffron-400 flex items-center justify-center shrink-0 transition-transform duration-200 sm:group-hover:scale-110">
                  <Users className="w-5 h-5 sm:w-4 sm:h-4" />
                </div>
              </div>
              <div className="font-mono tabular-nums text-[28px] min-[375px]:text-[30px] sm:text-2xl font-bold leading-tight text-stone-900 dark:text-stone-50 mt-2 truncate">
                <AnimatedCounter value={metrics.totalMembers} format={(n) => formatNumber(Math.round(n))} />
              </div>
              <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1.5 truncate">
                {metrics.activeMembers} {t('kpiActiveHonorary')}
              </p>
            </CardContent>
          </Card>
        </motion.div>

        <motion.div variants={cardItemVariants}>
          <Card
            interactive
            tilt
            role="button"
            tabIndex={0}
            onClick={() => onNavigate('donations')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onNavigate('donations');
              }
            }}
            className="cursor-pointer h-full"
          >
            <CardContent className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-base sm:text-xs font-semibold sm:font-medium text-stone-600 dark:text-stone-400 truncate">
                  {t('kpiDonations')}
                </span>
                <div className="w-10 h-10 sm:w-9 sm:h-9 rounded-xl sm:rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0 transition-transform duration-200 sm:group-hover:scale-110">
                  <IndianRupee className="w-5 h-5 sm:w-4 sm:h-4" />
                </div>
              </div>
              <div className="font-mono tabular-nums text-[28px] min-[375px]:text-[30px] sm:text-2xl font-bold leading-tight text-emerald-700 dark:text-emerald-400 mt-2 truncate">
                <AnimatedCounter value={metrics.completedDonations} format={formatINR} />
              </div>
              <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1.5 tabular-nums truncate">
                {formatINR(metrics.pendingDonations)} {t('kpiPendingClearance')}
              </p>
            </CardContent>
          </Card>
        </motion.div>

        <motion.div variants={cardItemVariants}>
          <Card
            interactive
            tilt
            role="button"
            tabIndex={0}
            onClick={() => onNavigate('expenses')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onNavigate('expenses');
              }
            }}
            className="cursor-pointer h-full"
          >
            <CardContent className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-base sm:text-xs font-semibold sm:font-medium text-stone-600 dark:text-stone-400 truncate">
                  {t('kpiExpenses')}
                </span>
                <div className="w-10 h-10 sm:w-9 sm:h-9 rounded-xl sm:rounded-lg bg-red-50 dark:bg-red-500/15 text-vermilion-600 dark:text-red-400 flex items-center justify-center shrink-0 transition-transform duration-200 sm:group-hover:scale-110">
                  <Receipt className="w-5 h-5 sm:w-4 sm:h-4" />
                </div>
              </div>
              <div className="font-mono tabular-nums text-[28px] min-[375px]:text-[30px] sm:text-2xl font-bold leading-tight text-vermilion-600 dark:text-red-400 mt-2 truncate">
                <AnimatedCounter value={metrics.approvedExpenses} format={formatINR} />
              </div>
              <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1.5 tabular-nums truncate">
                {metrics.pendingExpenseCount} {t('kpiPendingApproval')}
              </p>
            </CardContent>
          </Card>
        </motion.div>

        <motion.div variants={cardItemVariants}>
          <Card
            interactive
            tilt
            role="button"
            tabIndex={0}
            onClick={() => onNavigate('reports')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onNavigate('reports');
              }
            }}
            className="cursor-pointer h-full"
          >
            <CardContent className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-base sm:text-xs font-semibold sm:font-medium text-stone-600 dark:text-stone-400 truncate">
                  {t('kpiBalance')}
                </span>
                <div className="w-10 h-10 sm:w-9 sm:h-9 rounded-xl sm:rounded-lg bg-amber-50 dark:bg-amber-500/15 text-marigold-600 dark:text-amber-400 flex items-center justify-center shrink-0 transition-transform duration-200 sm:group-hover:scale-110">
                  <Wallet className="w-5 h-5 sm:w-4 sm:h-4" />
                </div>
              </div>
              <div className="font-mono tabular-nums text-[28px] min-[375px]:text-[30px] sm:text-2xl font-bold leading-tight text-stone-900 dark:text-stone-50 mt-2 truncate">
                <AnimatedCounter value={metrics.availableBalance} format={formatINR} />
              </div>
              <div className="mt-2.5">
                <div className="flex items-center justify-between text-sm sm:text-[11px] text-stone-600 dark:text-stone-400 tabular-nums mb-1.5 gap-1">
                  <span className="truncate">{t('kpiAnnualBudgetUsed')}</span>
                  <span className="shrink-0 font-semibold">
                    <AnimatedCounter
                      value={metrics.budgetUsedPct}
                      format={(n) => `${Math.round(n)}%`}
                      duration={780}
                    />
                  </span>
                </div>
                <div className="h-2 sm:h-1.5 w-full rounded-full bg-stone-100 dark:bg-stone-800 overflow-hidden">
                  <motion.div
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: Math.max(0, Math.min(1, metrics.budgetUsedPct / 100)) }}
                    transition={{ duration: 0.72, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
                    className="h-full w-full origin-left rounded-full bg-gradient-to-r from-saffron-600 to-marigold-500 dark:from-saffron-500 dark:to-amber-400"
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      </motion.div>

      {/* Single Overview Graph (IntersectionObserver Scroll Reveal) */}
      <Reveal direction="up" delay={60}>
        <Card>
          <CardHeader className="px-4 sm:px-5">
            <div className="min-w-0">
              <CardTitle className="text-[20px] sm:text-base">{t('chartDonationsVsExpenses')}</CardTitle>
              <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1 leading-relaxed">
                {t('chartCashflowSub')}
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('reports')}>
              {t('fullReports')}
              <ArrowRight className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </Button>
          </CardHeader>
          <CardContent className="p-3 sm:p-5">
            <div className="h-[230px] sm:h-[290px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyData} margin={{ top: 8, right: 6, left: -12, bottom: 0 }}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="currentColor"
                    className="text-stone-200 dark:text-stone-800"
                  />
                  <XAxis dataKey="month" tick={{ fontSize: 12 }} stroke="#78716C" />
                  <YAxis
                    tick={{ fontSize: 12 }}
                    stroke="#78716C"
                    tickFormatter={(v) => `₹${Math.round(Number(v) / 1000)}k`}
                  />
                  <Tooltip
                    formatter={(value: unknown) => formatINR(Number(value))}
                    contentStyle={{
                      borderRadius: '10px',
                      border: '1px solid var(--border)',
                      backgroundColor: 'var(--card)',
                      color: 'var(--card-foreground)',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey="donations"
                    name={t('navDonations')}
                    fill="#EA580C"
                    radius={[5, 5, 0, 0]}
                    isAnimationActive={!reducedMotion}
                    animationBegin={100}
                    animationDuration={750}
                    animationEasing="ease-out"
                  />
                  <Bar
                    dataKey="expenses"
                    name={t('navExpenses')}
                    fill="#D97706"
                    radius={[5, 5, 0, 0]}
                    isAnimationActive={!reducedMotion}
                    animationBegin={220}
                    animationDuration={750}
                    animationEasing="ease-out"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </Reveal>

      {/* Bottom 3-Column Mandal Summary Feed (Scroll-Triggered Stagger) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
        {/* Recent Transactions */}
        <Reveal direction="up" delay={0} className="min-w-0">
          <Card className="h-full">
          <CardHeader>
            <CardTitle>{t('recentTransactions')}</CardTitle>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('donations')}>
              {t('ledger')}
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y divide-stone-200/80 dark:divide-stone-800">
              {recentTransactions.map((tx) => (
                <button
                  key={tx.id}
                  type="button"
                  onClick={() => onNavigate(tx.kind === 'donation' ? 'donations' : 'expenses')}
                  className="group/row w-full text-left flex items-center justify-between gap-3 px-4 sm:px-5 py-4 sm:py-3.5 min-h-[68px] sm:min-h-[60px] hover:bg-orange-50/60 dark:hover:bg-stone-900/55 active:bg-stone-100/80 dark:active:bg-stone-800/60 transition-all duration-200 sm:hover:translate-x-0.5 cursor-pointer"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                        tx.kind === 'donation'
                          ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                          : 'bg-red-50 dark:bg-red-500/15 text-vermilion-600 dark:text-red-400'
                      }`}
                    >
                      {tx.kind === 'donation' ? (
                        <ArrowDownLeft className="w-5 h-5 sm:w-4 sm:h-4" />
                      ) : (
                        <ArrowUpRight className="w-5 h-5 sm:w-4 sm:h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-[17px] sm:text-sm font-semibold sm:font-medium text-stone-900 dark:text-stone-100 truncate leading-snug">
                        {tx.title}
                      </p>
                      <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 truncate mt-0.5">
                        {tx.subtitle} · {formatDate(tx.date)}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div
                      className={`font-mono tabular-nums text-[18px] sm:text-sm font-bold sm:font-semibold ${
                        tx.kind === 'donation'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-vermilion-600 dark:text-red-400'
                      }`}
                    >
                      {tx.kind === 'donation' ? '+' : '-'}
                      {formatINR(tx.amount)}
                    </div>
                    <div className="mt-0.5 flex justify-end">
                      <StatusLabel status={tx.status} />
                    </div>
                  </div>
                </button>
              ))}
              {recentTransactions.length === 0 && (
                <div className="px-4 sm:px-5 py-8 text-center text-base sm:text-xs text-stone-600 dark:text-stone-400">
                  No transactions recorded yet.
                </div>
              )}
            </div>
          </CardContent>
          </Card>
        </Reveal>

        {/* Pending Approvals & Clearances */}
        <Reveal direction="up" delay={75} className="min-w-0">
          <Card className="h-full">
          <CardHeader>
            <CardTitle>{t('pendingApprovalsTitle')}</CardTitle>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('expenses')}>
              {t('navExpenses')}
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y divide-stone-200/80 dark:divide-stone-800">
              {pendingItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.kind === 'expense' ? 'expenses' : 'donations')}
                  className="w-full text-left px-4 sm:px-5 py-4 sm:py-3.5 min-h-[68px] sm:min-h-[60px] hover:bg-amber-50/60 dark:hover:bg-stone-900/55 active:bg-stone-100/80 dark:active:bg-stone-800/60 transition-all duration-200 sm:hover:translate-x-0.5 flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-9 h-9 sm:w-7 sm:h-7 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
                      <Clock className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[17px] sm:text-sm font-semibold sm:font-medium text-stone-900 dark:text-stone-100 truncate leading-snug">
                        {item.title}
                      </p>
                      <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 truncate mt-0.5">
                        {item.subtitle}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono tabular-nums text-[17px] sm:text-xs font-bold sm:font-semibold text-amber-700 dark:text-amber-400 shrink-0">
                    {formatINR(item.amount)}
                  </span>
                </button>
              ))}
              {pendingItems.length === 0 && (
                <div className="px-4 sm:px-5 py-8 text-center text-base sm:text-xs text-stone-600 dark:text-stone-400">
                  <CheckCircle2 className="w-6 h-6 sm:w-5 sm:h-5 mx-auto mb-2 text-emerald-600 dark:text-emerald-400 opacity-80" />
                  {t('noPendingApprovals')}
                </div>
              )}
            </div>
          </CardContent>
          </Card>
        </Reveal>

        {/* Mandal Committee Members */}
        <Reveal direction="up" delay={150} className="min-w-0">
          <Card className="h-full">
          <CardHeader>
            <CardTitle>{t('committeeMembersTitle')}</CardTitle>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('members')}>
              {t('allMembers')}
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y divide-stone-200/80 dark:divide-stone-800">
              {keyMembers.map((member) => (
                <button
                  key={member.id}
                  type="button"
                  onClick={() => onNavigate('members')}
                  className="w-full text-left px-4 sm:px-5 py-4 sm:py-3.5 min-h-[68px] sm:min-h-[60px] hover:bg-orange-50/60 dark:hover:bg-stone-900/55 active:bg-stone-100/80 dark:active:bg-stone-800/60 transition-all duration-200 sm:hover:translate-x-0.5 flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-[17px] sm:text-sm font-semibold sm:font-medium text-stone-900 dark:text-stone-100 truncate leading-snug">
                      {member.name}
                    </p>
                    <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 truncate mt-0.5">
                      {member.designation} · {member.role}
                    </p>
                  </div>
                  <span className="font-mono tabular-nums text-[15px] sm:text-xs font-medium text-saffron-700 dark:text-amber-400 shrink-0">
                    {member.memberCode}
                  </span>
                </button>
              ))}
            </div>
          </CardContent>
          </Card>
        </Reveal>
      </div>
    </div>
  );
}
