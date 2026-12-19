import {
  ArrowLeft,
  BarChart3,
  Bell,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Clock,
  Image as ImageIcon,
  IndianRupee,
  Languages,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Moon,
  Receipt,
  RefreshCw,
  Shield,
  Sun,
  TableProperties,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Toaster, toast } from 'sonner';
import type { AuthModalMode } from './components/AuthModal';
import { DashboardView } from './components/modules/DashboardView';
import { ConfettiBurst } from './components/ui/ConfettiBurst';
import { FestiveParticles } from './components/ui/FestiveParticles';
import { Button, SafeImage } from './components/ui/primitives';
import { api, setAuthToken, type AuthStatusResponse } from './lib/api';
import { useI18n, type TranslationKey } from './lib/i18n';
import { installGlobalButtonRipples } from './lib/motion';
import { ASSETS, cn, formatINR } from './lib/utils';
import type { AuthUser, MandalSnapshot, NavSection } from './types/mandal';

// Lazy-load secondary modules & heavy PDF/Excel/AI bundles for fast mobile startup
const AuthModal = lazy(() =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal })),
);
const BappaAssistant = lazy(() =>
  import('./components/BappaAssistant').then((m) => ({ default: m.BappaAssistant })),
);
const AdminView = lazy(() =>
  import('./components/modules/AdminView').then((m) => ({ default: m.AdminView })),
);
const DonationsView = lazy(() =>
  import('./components/modules/DonationsView').then((m) => ({ default: m.DonationsView })),
);
const ExpensesView = lazy(() =>
  import('./components/modules/ExpensesView').then((m) => ({ default: m.ExpensesView })),
);
const GalleryView = lazy(() =>
  import('./components/modules/GalleryView').then((m) => ({ default: m.GalleryView })),
);
const MembersView = lazy(() =>
  import('./components/modules/MembersView').then((m) => ({ default: m.MembersView })),
);
const MonthlyDonationsView = lazy(() =>
  import('./components/modules/MonthlyDonationsView').then((m) => ({ default: m.MonthlyDonationsView })),
);
const ReportsView = lazy(() =>
  import('./components/modules/ReportsView').then((m) => ({ default: m.ReportsView })),
);
const YearWiseView = lazy(() =>
  import('./components/modules/YearWiseView').then((m) => ({ default: m.YearWiseView })),
);

function SectionSkeleton() {
  return (
    <div className="space-y-5 animate-subtle-pop">
      <div className="h-10 w-56 rounded-xl bg-stone-200/80 dark:bg-stone-800/80 skeleton-shimmer" />
      <div className="h-36 rounded-2xl bg-stone-200/75 dark:bg-stone-800/75 skeleton-shimmer" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-28 rounded-2xl bg-stone-200/80 dark:bg-stone-800/80 skeleton-shimmer"
            style={{ ['--shimmer-delay' as string]: `${i * 120}ms` }}
          />
        ))}
      </div>
    </div>
  );
}

interface NavItem {
  id: NavSection;
  labelKey: TranslationKey;
  icon: React.ComponentType<{ className?: string }>;
  groupKey: TranslationKey;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', labelKey: 'navDashboard', icon: LayoutDashboard, groupKey: 'groupOverview' },
  { id: 'members', labelKey: 'navMembers', icon: Users, groupKey: 'groupPeopleFinance' },
  { id: 'donations', labelKey: 'navDonations', icon: IndianRupee, groupKey: 'groupPeopleFinance' },
  { id: 'monthly', labelKey: 'navMonthly', icon: TableProperties, groupKey: 'groupPeopleFinance' },
  { id: 'expenses', labelKey: 'navExpenses', icon: Receipt, groupKey: 'groupPeopleFinance' },
  { id: 'yearly', labelKey: 'navYearly', icon: CalendarRange, groupKey: 'groupPeopleFinance' },
  { id: 'gallery', labelKey: 'navGallery', icon: ImageIcon, groupKey: 'groupArchiveGov' },
  { id: 'reports', labelKey: 'navReports', icon: BarChart3, groupKey: 'groupArchiveGov' },
  { id: 'admin', labelKey: 'navAdmin', icon: Shield, groupKey: 'groupArchiveGov' },
];

const NAV_GROUPS: TranslationKey[] = [
  'groupOverview',
  'groupPeopleFinance',
  'groupArchiveGov',
];

const MOBILE_BOTTOM_TABS: {
  id: NavSection;
  labelKey: TranslationKey;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'dashboard', labelKey: 'navDashboard', icon: LayoutDashboard },
  { id: 'members', labelKey: 'navMembers', icon: Users },
  { id: 'donations', labelKey: 'navDonations', icon: IndianRupee },
  { id: 'expenses', labelKey: 'navExpenses', icon: Receipt },
];

const VALID_NAV_SECTIONS: NavSection[] = [
  'dashboard',
  'members',
  'donations',
  'monthly',
  'expenses',
  'yearly',
  'gallery',
  'reports',
  'admin',
];

interface MandalHistoryState {
  __mandalSection?: NavSection;
  __mandalRoot?: boolean;
  __mandalDepth?: number;
  __mandalMenuOpen?: boolean;
  __bappaChatOpen?: boolean;
}

function isValidNavSection(value: unknown): value is NavSection {
  return typeof value === 'string' && VALID_NAV_SECTIONS.includes(value as NavSection);
}

function getInitialSection(): NavSection {
  if (typeof window === 'undefined') return 'dashboard';
  try {
    const st = window.history.state as MandalHistoryState | null;
    if (st && isValidNavSection(st.__mandalSection)) {
      return st.__mandalSection;
    }
  } catch {
    // Ignore restricted history API environments
  }
  return 'dashboard';
}

export default function App() {
  const { lang, setLang, t, tRole } = useI18n();
  const [section, setSection] = useState<NavSection>(getInitialSection);
  const sectionRef = useRef<NavSection>(section);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const menuHistoryPushedRef = useRef(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement | null>(null);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('utsavmandala-theme') === 'dark';
  });

  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('login');

  const [snapshot, setSnapshot] = useState<MandalSnapshot | null>(null);
  const snapshotRef = useRef<MandalSnapshot | null>(null);
  snapshotRef.current = snapshot;
  const loadAbortRef = useRef<AbortController | null>(null);
  const lastNavTimeRef = useRef(0);
  const lastBackTimeRef = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createSignals, setCreateSignals] = useState({
    donation: 0,
    expense: 0,
    member: 0,
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      window.localStorage.setItem('utsavmandala-theme', 'dark');
    } else {
      root.classList.remove('dark');
      window.localStorage.setItem('utsavmandala-theme', 'light');
    }
  }, [darkMode]);

  // Close notifications dropdown on outside click
  useEffect(() => {
    if (!notificationsOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotificationsOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [notificationsOpen]);

  // Prevent background body scroll when mobile drawer is open
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileMenuOpen]);

  // Install single delegated JS button ripple listener across the entire app
  useEffect(() => {
    return installGlobalButtonRipples();
  }, []);

  const navigateTo = useCallback((target: NavSection) => {
    const now = Date.now();
    // Prevent accidental rapid double-taps from pushing duplicate history states
    if (target === sectionRef.current && now - lastNavTimeRef.current < 240 && !menuHistoryPushedRef.current) {
      return;
    }
    lastNavTimeRef.current = now;

    setNotificationsOpen(false);
    const wasMenuOpen = menuHistoryPushedRef.current;
    if (wasMenuOpen) {
      menuHistoryPushedRef.current = false;
    }
    setMobileMenuOpen(false);

    if (target === sectionRef.current) {
      if (wasMenuOpen && typeof window !== 'undefined') {
        try {
          const st = window.history.state as MandalHistoryState | null;
          if (st?.__mandalMenuOpen) {
            window.history.back();
          }
        } catch {
          // Ignore restricted history API environments
        }
      }
      return;
    }

    sectionRef.current = target;
    setSection(target);

    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
      try {
        const st =
          window.history.state && typeof window.history.state === 'object'
            ? (window.history.state as MandalHistoryState)
            : {};
        const currentDepth = typeof st.__mandalDepth === 'number' ? st.__mandalDepth : 0;
        const menuOverlaySteps = st.__mandalMenuOpen ? 1 : 0;
        const chatOverlayActive = Boolean(st.__bappaChatOpen);

        if (target === 'dashboard') {
          const stepsToRoot = currentDepth + menuOverlaySteps + (chatOverlayActive ? 1 : 0);
          if (stepsToRoot > 0) {
            window.history.go(-stepsToRoot);
          } else {
            window.history.replaceState(
              { __mandalSection: 'dashboard', __mandalRoot: true, __mandalDepth: 0 },
              '',
            );
          }
        } else if (st.__mandalMenuOpen || chatOverlayActive) {
          const nextDepth = currentDepth + 1;
          window.history.replaceState(
            { __mandalSection: target, __mandalDepth: nextDepth },
            '',
          );
        } else {
          const nextDepth = currentDepth + 1;
          window.history.pushState(
            { __mandalSection: target, __mandalDepth: nextDepth },
            '',
          );
        }
      } catch {
        // Ignore restricted history API environments
      }
    }
  }, []);

  const handleHeaderBack = useCallback(() => {
    const now = Date.now();
    // Guard against accidental double-taps on the Back button
    if (now - lastBackTimeRef.current < 260) return;
    lastBackTimeRef.current = now;

    if (typeof window !== 'undefined') {
      try {
        const st = window.history.state as MandalHistoryState | null;
        if (typeof st?.__mandalDepth === 'number' && st.__mandalDepth > 0) {
          window.history.back();
          return;
        }
      } catch {
        // Ignore restricted history API environments
      }
    }
    navigateTo('dashboard');
  }, [navigateTo]);

  // Browser & device Back button navigation across all tabs -> previous tab -> Dashboard -> exit
  useEffect(() => {
    if (typeof window === 'undefined') return;

    try {
      const existing =
        window.history.state && typeof window.history.state === 'object'
          ? (window.history.state as MandalHistoryState)
          : {};
      if (!isValidNavSection(existing.__mandalSection)) {
        window.history.replaceState(
          {
            ...existing,
            __mandalSection: sectionRef.current,
            __mandalRoot: sectionRef.current === 'dashboard',
            __mandalDepth: 0,
          },
          '',
        );
      }
    } catch {
      // Ignore restricted history API environments
    }

    const handlePopState = (event: PopStateEvent) => {
      const st =
        event.state && typeof event.state === 'object'
          ? (event.state as MandalHistoryState)
          : null;

      setNotificationsOpen(false);

      if (menuHistoryPushedRef.current && !st?.__mandalMenuOpen) {
        menuHistoryPushedRef.current = false;
        setMobileMenuOpen(false);
      }

      if (st && isValidNavSection(st.__mandalSection)) {
        if (st.__mandalSection !== sectionRef.current) {
          sectionRef.current = st.__mandalSection;
          setSection(st.__mandalSection);
          window.scrollTo({ top: 0, behavior: 'auto' });
        }
      } else if (sectionRef.current !== 'dashboard') {
        sectionRef.current = 'dashboard';
        setSection('dashboard');
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Pressing Back while mobile menu drawer is open closes the drawer first
  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (mobileMenuOpen) {
      if (!menuHistoryPushedRef.current) {
        try {
          const currentState =
            window.history.state && typeof window.history.state === 'object'
              ? (window.history.state as MandalHistoryState)
              : {};
          window.history.pushState({ ...currentState, __mandalMenuOpen: true }, '');
          menuHistoryPushedRef.current = true;
        } catch {
          // Ignore restricted history API environments
        }
      }
      return;
    }

    if (menuHistoryPushedRef.current) {
      menuHistoryPushedRef.current = false;
      try {
        const st = window.history.state as MandalHistoryState | null;
        if (st?.__mandalMenuOpen) {
          window.history.back();
        }
      } catch {
        // Ignore restricted history API environments
      }
    }
  }, [mobileMenuOpen]);

  // Global keyboard navigation (Escape closes overlays, Alt+1..6 switches primary sections)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNotificationsOpen(false);
        setMobileMenuOpen(false);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const shortcuts: Record<string, NavSection> = {
          '1': 'dashboard',
          '2': 'members',
          '3': 'donations',
          '4': 'expenses',
          '5': 'yearly',
          '6': 'reports',
          '7': 'monthly',
        };
        if (shortcuts[e.key]) {
          e.preventDefault();
          navigateTo(shortcuts[e.key]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigateTo]);

  const loadAll = useCallback(async () => {
    // Cancel any previous in-flight load to prevent stale race overwrites on mobile
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;

    if (!snapshotRef.current) {
      setLoading(true);
    }
    setError(null);
    try {
      const [statusRes, snapRes] = await Promise.all([
        api.getAuthStatus(controller.signal),
        api.getSnapshot(controller.signal),
      ]);
      if (controller.signal.aborted) return;
      setAuthStatus(statusRes);
      setCurrentUser(statusRes.user);
      setSnapshot(snapRes);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return;
      }
      const message = err instanceof Error ? err.message : 'Unable to reach Mandal server.';
      if (snapshotRef.current) {
        // Keep current visible data instead of blanking the mobile screen on transient refresh failure
        toast.error(message, {
          action: {
            label: 'Retry',
            onClick: () => void loadAll(),
          },
        });
      } else {
        setError(message);
      }
    } finally {
      if (loadAbortRef.current === controller) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadAll();
    return () => {
      loadAbortRef.current?.abort();
    };
  }, [loadAll]);

  // Live Actionable Notifications derived from real Ganpati Mandal records
  const liveNotifications = useMemo(() => {
    if (!snapshot) return [];
    const items: {
      id: string;
      title: string;
      detail: string;
      section: NavSection;
      tone: 'warning' | 'info';
    }[] = [];

    const pendingExpenses = snapshot.expenses.filter((e) => e.status === 'Pending');
    pendingExpenses.slice(0, 4).forEach((exp) => {
      items.push({
        id: `exp-${exp.id}`,
        title: exp.title,
        detail: `${formatINR(exp.amount)} · ${t('kpiPendingApproval')}`,
        section: 'expenses',
        tone: 'warning',
      });
    });

    const pendingDonations = snapshot.donations.filter((d) => d.status === 'Pending');
    pendingDonations.slice(0, 4).forEach((don) => {
      items.push({
        id: `don-${don.id}`,
        title: don.donorName,
        detail: `${formatINR(don.amount)} · ${t('kpiPendingClearance')}`,
        section: 'donations',
        tone: 'info',
      });
    });

    return items;
  }, [snapshot, t]);

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore network error on logout
    }
    setAuthToken(null);
    setCurrentUser(null);
    if (sectionRef.current === 'admin') {
      navigateTo('dashboard');
    }
    toast.success(t('signedOutToast'));
    await loadAll();
  };

  const handleRequireAuth = useCallback((mode: AuthModalMode = 'login') => {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  }, []);

  const consumeMemberSignal = useCallback(() => {
    setCreateSignals((prev) => (prev.member === 0 ? prev : { ...prev, member: 0 }));
  }, []);

  const consumeDonationSignal = useCallback(() => {
    setCreateSignals((prev) => (prev.donation === 0 ? prev : { ...prev, donation: 0 }));
  }, []);

  const consumeExpenseSignal = useCallback(() => {
    setCreateSignals((prev) => (prev.expense === 0 ? prev : { ...prev, expense: 0 }));
  }, []);

  const handleQuickAction = useCallback(
    (action: 'donation' | 'expense' | 'member') => {
      const targetMap: Record<typeof action, NavSection> = {
        donation: 'donations',
        expense: 'expenses',
        member: 'members',
      };
      navigateTo(targetMap[action]);
      setCreateSignals((prev) => ({ ...prev, [action]: Date.now() }));
    },
    [navigateTo],
  );

  const activeNavKey = NAV_ITEMS.find((n) => n.id === section)?.labelKey || 'navDashboard';
  const activeNavLabel = t(activeNavKey);

  const renderSidebarContent = (collapsed: boolean, isMobile = false) => (
    <div className="flex flex-col h-full bg-[#FFF2E0] dark:bg-[#19120D] border-r border-[#EBBD89] dark:border-amber-900/40 transition-colors duration-200">
      <div
        className={cn(
          'relative py-4 flex items-center bg-gradient-to-r from-[#EA580C] via-[#F97316] to-[#F59E0B] text-white shadow-sm shrink-0 overflow-hidden',
          isMobile && 'pt-safe',
          collapsed ? 'px-3 justify-center' : 'px-4 justify-between gap-2',
        )}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[1px] bg-gradient-to-r from-transparent via-amber-200/80 to-transparent"
        />
        <button
          type="button"
          onClick={() => {
            navigateTo('dashboard');
          }}
          className="group/brand flex items-center gap-3 text-left cursor-pointer min-w-0"
          title={t('appName')}
        >
          <SafeImage
            src={ASSETS.emblem}
            alt="Mangalmurti Ganeshotsav Mandal"
            priority
            className="w-9 h-9 rounded-lg object-cover object-center ring-2 ring-white/80 shadow-xs shrink-0 transition-transform duration-300 group-hover/brand:scale-105"
          />
          {!collapsed && (
            <div className="min-w-0">
              <div className={cn('font-display font-bold tracking-tight text-white truncate', isMobile ? 'text-[19px] leading-tight' : 'text-base')}>
                {t('appName')}
              </div>
              <div className={cn('text-orange-50/95 truncate', isMobile ? 'text-[13px] mt-0.5' : 'text-[11px]')}>
                {t('appSubtitle')}
              </div>
            </div>
          )}
        </button>

        {isMobile ? (
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="h-12 w-12 -mr-1.5 flex items-center justify-center rounded-xl text-white/90 hover:bg-white/20 active:scale-95 transition-transform cursor-pointer shrink-0"
            aria-label="Close navigation"
          >
            <X className="w-6 h-6" />
          </button>
        ) : (
          !collapsed && (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              className="p-1.5 rounded-lg text-white/85 hover:text-white hover:bg-white/20 transition-colors cursor-pointer shrink-0"
              aria-label={t('collapseSidebar')}
              title={t('collapseSidebar')}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )
        )}
      </div>

      {!isMobile && collapsed && (
        <div className="px-2 pt-2 flex justify-center shrink-0">
          <button
            type="button"
            onClick={() => setSidebarCollapsed(false)}
            className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer"
            aria-label={t('expandSidebar')}
            title={t('expandSidebar')}
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5" aria-label="Main navigation">
        {NAV_GROUPS.map((groupKey) => (
          <div key={groupKey}>
            {!collapsed && (
              <div className={cn('px-3 mb-2 font-semibold text-[#9A4A1C] dark:text-amber-400/75', isMobile ? 'text-sm' : 'text-[11px]')}>
                {t(groupKey)}
              </div>
            )}
            <div className={cn(isMobile ? 'space-y-1' : 'space-y-0.5')}>
              {NAV_ITEMS.filter(
                (item) =>
                  item.groupKey === groupKey &&
                  (item.id !== 'admin' ||
                    Boolean(snapshot?.permissions.canManageSettings || snapshot?.permissions.canManageUsers)),
              ).map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                const label = t(item.labelKey);
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={collapsed ? label : undefined}
                    onClick={() => {
                      navigateTo(item.id);
                    }}
                    className={cn(
                      'group relative w-full flex items-center rounded-xl font-medium transition-all duration-200 whitespace-nowrap cursor-pointer',
                      isMobile
                        ? 'min-h-[50px] gap-3.5 px-3.5 py-2.5 text-base font-semibold'
                        : collapsed
                          ? 'justify-center px-2 py-2.5 text-sm'
                          : 'gap-3 px-3 py-2.5 text-sm sm:hover:translate-x-0.5',
                      active
                        ? 'text-white dark:text-white'
                        : 'text-[#6B3716] dark:text-stone-400 hover:bg-[#F7D7B2]/75 dark:hover:bg-stone-800/70 hover:text-[#3A1A06] dark:hover:text-stone-100',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId={isMobile ? 'mobile-nav-active' : 'desktop-nav-active'}
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-gradient-to-r from-[#EA580C] via-[#F97316] to-[#F59E0B] shadow-sm shadow-orange-600/25"
                      />
                    )}
                    <Icon
                      className={cn(
                        'relative z-10 shrink-0 transition-transform duration-200 group-hover:scale-110',
                        isMobile ? 'w-5 h-5' : 'w-4 h-4',
                        active
                          ? 'text-white'
                          : 'text-[#B45309] dark:text-stone-500',
                      )}
                    />
                    {!collapsed && <span className="relative z-10 truncate">{label}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Sidebar Account Footer */}
      <div className={cn('p-3.5 border-t border-[#EBBF8B]/80 dark:border-[#3A281D] shrink-0 space-y-2.5', isMobile && 'pb-safe')}>
        {isMobile && (
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#EBBF8B]/60 dark:border-[#3A281D]">
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="flex-1 h-12 px-3.5 rounded-xl bg-white/75 dark:bg-stone-900/70 border border-[#EBBF8B]/80 dark:border-stone-800 text-base font-semibold text-[#5A2D0C] dark:text-stone-200 inline-flex items-center justify-center gap-2.5 active:scale-95 transition-transform cursor-pointer"
            >
              {darkMode ? <Sun className="w-5 h-5 text-amber-400" /> : <Moon className="w-5 h-5 text-saffron-600" />}
              <span>{darkMode ? t('lightMode') : t('darkMode')}</span>
            </button>
          </div>
        )}
        {currentUser ? (
          collapsed ? (
            <div className="flex justify-center">
              <Button
                variant="ghost"
                size="icon"
                onClick={handleLogout}
                title={`${currentUser.name} · ${t('signOut')}`}
                aria-label={t('signOut')}
              >
                <LogOut className="w-4 h-4" />
              </Button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className={cn('font-semibold text-stone-900 dark:text-stone-100 truncate', isMobile ? 'text-base' : 'text-xs')}>
                  {currentUser.name}
                </p>
                <p className={cn('text-saffron-700 dark:text-amber-400 truncate', isMobile ? 'text-sm' : 'text-[11px]')}>
                  {tRole(currentUser.role)}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                onClick={handleLogout}
                title={t('signOut')}
                aria-label={t('signOut')}
              >
                <LogOut className="w-5 h-5 sm:w-4 sm:h-4" />
              </Button>
            </div>
          )
        ) : (
          <div className={collapsed ? 'flex flex-col items-center gap-1.5' : 'space-y-1.5'}>
            <Button
              variant="primary"
              size={collapsed ? 'icon' : isMobile ? 'md' : 'sm'}
              className={collapsed ? 'mx-auto' : 'w-full'}
              onClick={() => {
                setMobileMenuOpen(false);
                handleRequireAuth('login');
              }}
              title={t('committeeSignIn')}
            >
              <Lock className="w-3.5 h-3.5" />
              {!collapsed &&
                (authStatus && !authStatus.hasAdmin && !authStatus.envAdminConfigured
                  ? t('setupSuperAdmin')
                  : t('committeeSignIn'))}
            </Button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-[100dvh] bg-[var(--background)] text-[var(--foreground)] flex">
        <FestiveParticles variant="ambient" />
        <ConfettiBurst />
        <Toaster
          position="top-center"
          richColors
          closeButton
          toastOptions={{
            className: 'border border-saffron-200/80 dark:border-amber-900/50 font-sans',
            duration: 3200,
          }}
        />

        {/* Desktop Collapsible Sidebar */}
        <motion.aside
          initial={false}
          animate={{ width: sidebarCollapsed ? 72 : 256 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="relative z-10 hidden lg:block shrink-0 sticky top-0 h-screen overflow-hidden"
        >
          {renderSidebarContent(sidebarCollapsed, false)}
        </motion.aside>

        {/* Mobile Slide-In Drawer Sidebar with Swipe-Left Gesture */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 z-50 lg:hidden flex bg-stone-950/60"
              onClick={(e) => {
                if (e.target === e.currentTarget) setMobileMenuOpen(false);
              }}
            >
              <motion.div
                initial={{ x: -288 }}
                animate={{ x: 0 }}
                exit={{ x: -288 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                drag="x"
                dragConstraints={{ left: -288, right: 0 }}
                dragElastic={0.08}
                onDragEnd={(_e, info) => {
                  if (info.offset.x < -70 || info.velocity.x < -300) {
                    setMobileMenuOpen(false);
                  }
                }}
                className="w-72 max-w-[85vw] h-full shadow-2xl"
              >
                {renderSidebarContent(false, true)}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main Content Shell */}
        <div className="relative z-10 flex-1 min-w-0 flex flex-col">
          {/* Clean Contextual Top Bar */}
          <header className="sticky top-0 z-30 pt-safe bg-[#FFF3E3]/[0.98] dark:bg-[#19120D]/[0.98] lg:backdrop-blur-md border-b border-[#EBBF8B] dark:border-amber-900/40 px-2.5 sm:px-6 transition-colors duration-200">
            <div className="festive-hairline absolute top-0 inset-x-0 h-[2px] pointer-events-none" aria-hidden="true" />
            <div className="h-[60px] sm:h-15 flex items-center justify-between gap-1.5 sm:gap-3">
            <div className="flex items-center gap-1 sm:gap-3 min-w-0">
              {section !== 'dashboard' ? (
                <button
                  type="button"
                  onClick={handleHeaderBack}
                  className="h-12 w-12 lg:h-9 lg:w-9 -ml-1 lg:ml-0 flex items-center justify-center rounded-xl lg:rounded-lg text-[#7C2D12] dark:text-amber-200 hover:bg-[#F7DCBC] dark:hover:bg-amber-900/30 active:scale-95 transition-transform cursor-pointer shrink-0"
                  aria-label="Go back"
                  title="Back"
                >
                  <ArrowLeft className="w-6 h-6 lg:w-4 lg:h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(true)}
                  className="lg:hidden h-12 w-12 -ml-1 flex items-center justify-center rounded-xl text-[#7C2D12] dark:text-amber-200 hover:bg-[#F7DCBC] dark:hover:bg-amber-900/30 active:scale-95 transition-transform cursor-pointer shrink-0"
                  aria-label="Open menu"
                >
                  <Menu className="w-6 h-6" />
                </button>
              )}
              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="font-display font-semibold text-[#B45309] dark:text-amber-400 hidden md:inline whitespace-nowrap">
                  {t('appName')}
                </span>
                <span className="text-[#E0A76B] dark:text-amber-800 hidden md:inline">/</span>
                <span className="font-display font-bold text-[#431E0C] dark:text-amber-50 truncate text-[18px] sm:text-base">
                  {activeNavLabel}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1 sm:gap-2 shrink-0">
              {/* Bilingual Marathi / English Segmented Switch with Smooth Sliding Pill */}
              <div
                className="inline-flex items-center p-0.5 rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-100 dark:bg-stone-900"
                role="group"
                aria-label="Language switcher"
              >
                <button
                  type="button"
                  onClick={() => setLang('en')}
                  className={cn(
                    'relative min-h-[40px] sm:min-h-[32px] px-2 sm:px-2.5 py-1.5 rounded-md text-[13px] sm:text-xs font-semibold sm:font-medium transition-colors whitespace-nowrap cursor-pointer',
                    lang === 'en'
                      ? 'text-stone-900 dark:text-stone-50'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200',
                  )}
                >
                  {lang === 'en' && (
                    <motion.span
                      layoutId="lang-switch-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-md bg-white dark:bg-[#1B1714] shadow-xs"
                    />
                  )}
                  <span className="relative z-10">EN</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLang('mr')}
                  className={cn(
                    'relative min-h-[40px] sm:min-h-[32px] px-2 sm:px-2.5 py-1.5 rounded-md text-[13px] sm:text-xs font-semibold sm:font-medium transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1',
                    lang === 'mr'
                      ? 'text-white'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200',
                  )}
                >
                  {lang === 'mr' && (
                    <motion.span
                      layoutId="lang-switch-pill"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-md bg-gradient-to-r from-saffron-600 to-marigold-500 shadow-xs"
                    />
                  )}
                  <Languages className="relative z-10 w-3.5 h-3.5 hidden sm:inline" />
                  <span className="relative z-10">मराठी</span>
                </button>
              </div>

              {/* Sliding Live Notifications Panel */}
              <div className="relative" ref={notifRef}>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setNotificationsOpen((prev) => !prev)}
                  aria-label={t('notificationsTitle')}
                  aria-expanded={notificationsOpen}
                  title={t('notificationsTitle')}
                  className="relative h-12 w-12 sm:h-10 sm:w-10"
                >
                  <Bell className="w-5 h-5 sm:w-4 sm:h-4 transition-transform duration-200 group-hover:rotate-12" />
                  {liveNotifications.length > 0 && (
                    <span className="absolute top-1.5 right-1.5 min-w-4 h-4 px-1 rounded-full bg-vermilion-600 text-white font-mono text-[11px] font-bold flex items-center justify-center leading-none animate-badge-pulse">
                      {liveNotifications.length > 9 ? '9+' : liveNotifications.length}
                    </span>
                  )}
                </Button>

                <AnimatePresence>
                  {notificationsOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -8, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.97 }}
                      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                      className="fixed sm:absolute left-3 right-3 sm:left-auto sm:right-0 top-[calc(4rem+env(safe-area-inset-top,0px))] sm:top-auto sm:mt-2 sm:w-80 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1B1714] shadow-xl overflow-hidden z-40"
                    >
                      <div className="px-4 py-3.5 sm:py-3 border-b border-stone-200/80 dark:border-stone-800 flex items-center justify-between">
                        <span className="text-base sm:text-xs font-semibold text-stone-900 dark:text-stone-100">
                          {t('notificationsTitle')}
                        </span>
                        <span className="font-mono text-sm sm:text-[11px] font-semibold text-stone-500">
                          {liveNotifications.length}
                        </span>
                      </div>
                      <div className="max-h-80 overflow-y-auto touch-scroll divide-y divide-stone-100 dark:divide-stone-800/80">
                        {liveNotifications.length === 0 ? (
                          <p className="px-4 py-6 text-center text-base sm:text-xs text-stone-600 dark:text-stone-400">
                            {t('noNotifications')}
                          </p>
                        ) : (
                          liveNotifications.map((item, idx) => (
                            <motion.button
                              key={item.id}
                              type="button"
                              initial={{ opacity: 0, x: 8 }}
                              animate={{ opacity: 1, x: 0 }}
                              transition={{ duration: 0.18, delay: Math.min(idx * 0.04, 0.24) }}
                              onClick={() => {
                                navigateTo(item.section);
                              }}
                              className="w-full text-left px-4 py-3.5 sm:py-3 min-h-[54px] sm:min-h-[48px] hover:bg-stone-50 dark:hover:bg-stone-900/60 transition-colors flex items-start gap-3 sm:gap-2.5 cursor-pointer"
                            >
                              <div
                                className={cn(
                                  'w-8 h-8 sm:w-7 sm:h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5',
                                  item.tone === 'warning'
                                    ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400'
                                    : 'bg-orange-50 dark:bg-orange-500/15 text-saffron-600 dark:text-amber-300',
                                )}
                              >
                                <Clock className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                              </div>
                              <div className="min-w-0">
                                <p className="text-base sm:text-xs font-semibold sm:font-medium text-stone-900 dark:text-stone-100 truncate">
                                  {item.title}
                                </p>
                                <p className="text-sm sm:text-[11px] text-stone-600 dark:text-stone-400 mt-0.5 truncate">
                                  {item.detail}
                                </p>
                              </div>
                            </motion.button>
                          ))
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <Button
                variant="ghost"
                size="icon"
                onClick={() => setDarkMode((d) => !d)}
                aria-label={darkMode ? t('lightMode') : t('darkMode')}
                title={darkMode ? t('lightMode') : t('darkMode')}
                className="hidden sm:inline-flex h-10 w-10 overflow-hidden"
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={darkMode ? 'sun' : 'moon'}
                    initial={{ opacity: 0, rotate: -45, scale: 0.7 }}
                    animate={{ opacity: 1, rotate: 0, scale: 1 }}
                    exit={{ opacity: 0, rotate: 45, scale: 0.7 }}
                    transition={{ duration: 0.18, ease: 'easeOut' }}
                    className="inline-flex items-center justify-center"
                  >
                    {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                  </motion.span>
                </AnimatePresence>
              </Button>

              {currentUser ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => navigateTo('admin')}
                  className="h-12 sm:h-9 px-3 sm:px-3"
                >
                  <Shield className="w-5 h-5 sm:w-3.5 sm:h-3.5 text-saffron-600 dark:text-amber-400" />
                  <span className="hidden sm:inline max-w-[120px] truncate">{currentUser.name}</span>
                  <span className="text-stone-400 hidden md:inline">· {tRole(currentUser.role)}</span>
                </Button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    onClick={() => handleRequireAuth('login')}
                    aria-label={t('signIn')}
                    className="h-12 sm:h-9 px-3 sm:px-3 text-sm sm:text-xs"
                  >
                    <Lock className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    <span className="hidden min-[400px]:inline">
                      {authStatus && !authStatus.hasAdmin && !authStatus.envAdminConfigured
                        ? t('setupAdmin')
                        : t('signIn')}
                    </span>
                  </Button>
                </div>
              )}
            </div>
            </div>
          </header>

          {/* Read-Only Preview Banner (Unauthenticated Users Only) */}
          {!loading && !error && !currentUser && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              className="px-3 sm:px-6 pt-3 sm:pt-4"
            >
              <div className="max-w-[1400px] mx-auto rounded-xl border border-amber-200/90 dark:border-amber-900/50 bg-amber-50/85 dark:bg-amber-950/30 glass-warm shadow-[0_2px_10px_-6px_rgba(217,119,6,0.2)] px-4 py-3 sm:py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-[15px] sm:text-xs leading-relaxed">
                <span className="text-stone-800 dark:text-stone-200">
                  <strong>{t('readOnlyTitle')}</strong> —{' '}
                  {authStatus && !authStatus.hasAdmin && !authStatus.envAdminConfigured
                    ? t('readOnlyDescBootstrap')
                    : t('readOnlyDescLogin')}
                </span>
                <div className="flex items-center gap-3 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleRequireAuth('login')}
                    className="text-base sm:text-xs font-semibold text-saffron-700 dark:text-amber-400 hover:underline py-1.5 sm:py-1 cursor-pointer"
                  >
                    {authStatus && !authStatus.hasAdmin && !authStatus.envAdminConfigured
                      ? t('claimSuperAdminArrow')
                      : t('signInArrow')}
                  </button>
                </div>
              </div>
            </motion.div>
          )}

          {/* Main Viewport with Smooth Page Transitions */}
          <main className="flex-1 p-3 sm:p-5 lg:p-6 pb-mobile-nav lg:pb-8">
            <div className="max-w-[1400px] mx-auto w-full min-w-0">
              {loading ? (
                <div className="space-y-6">
                  <div className="h-52 rounded-xl bg-stone-200/80 dark:bg-stone-800/80 skeleton-shimmer" />
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                    {[1, 2, 3, 4].map((i) => (
                      <div
                        key={i}
                        className="h-28 rounded-xl bg-stone-200/80 dark:bg-stone-800/80 skeleton-shimmer"
                      />
                    ))}
                  </div>
                  <div className="h-80 rounded-xl bg-stone-200/80 dark:bg-stone-800/80 skeleton-shimmer" />
                </div>
              ) : error || !snapshot ? (
                <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-[#1B1714] p-8 text-center space-y-3">
                  <p className="text-base font-semibold text-red-700 dark:text-red-400">
                    Unable to load Mandal records
                  </p>
                  <p className="text-sm text-stone-600 dark:text-stone-400">
                    {error || 'Please check the server connection and try again.'}
                  </p>
                  <Button onClick={loadAll}>
                    <RefreshCw className="w-4 h-4" />
                    {t('retry')}
                  </Button>
                </div>
              ) : (
                <motion.div
                  key={section}
                  initial={{ opacity: 0, y: 12, scale: 0.992 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                >
                  <Suspense fallback={<SectionSkeleton />}>
                    {section === 'dashboard' && (
                      <DashboardView
                        snapshot={snapshot}
                        onNavigate={navigateTo}
                        onQuickAction={handleQuickAction}
                      />
                    )}
                    {section === 'members' && (
                      <MembersView
                        snapshot={snapshot}
                        onRefresh={loadAll}
                        onRequireAuth={handleRequireAuth}
                        openCreateSignal={createSignals.member}
                        onConsumeCreateSignal={consumeMemberSignal}
                      />
                    )}
                    {section === 'donations' && (
                      <DonationsView
                        snapshot={snapshot}
                        onRefresh={loadAll}
                        onRequireAuth={handleRequireAuth}
                        openCreateSignal={createSignals.donation}
                        onConsumeCreateSignal={consumeDonationSignal}
                      />
                    )}
                    {section === 'monthly' && <MonthlyDonationsView snapshot={snapshot} />}
                    {section === 'expenses' && (
                      <ExpensesView
                        snapshot={snapshot}
                        onRefresh={loadAll}
                        onRequireAuth={handleRequireAuth}
                        openCreateSignal={createSignals.expense}
                        onConsumeCreateSignal={consumeExpenseSignal}
                      />
                    )}
                    {section === 'yearly' && (
                      <YearWiseView
                        snapshot={snapshot}
                        onRefresh={loadAll}
                        onRequireAuth={handleRequireAuth}
                      />
                    )}
                    {section === 'gallery' && (
                      <GalleryView
                        snapshot={snapshot}
                        onRefresh={loadAll}
                        onRequireAuth={handleRequireAuth}
                      />
                    )}
                    {section === 'reports' && <ReportsView snapshot={snapshot} />}
                    {section === 'admin' && (
                      <AdminView
                        snapshot={snapshot}
                        currentUser={currentUser}
                        onRefresh={loadAll}
                        onRequireAuth={() => handleRequireAuth('login')}
                      />
                    )}
                  </Suspense>
                </motion.div>
              )}
            </div>
          </main>
        </div>

        {/* Compact Mobile Bottom Navigation Bar */}
        <nav
          aria-label="Mobile quick navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 pb-safe bg-[#FFF3E3]/[0.98] dark:bg-[#19120D]/[0.98] border-t border-[#EBBF8B] dark:border-[#3A281D] shadow-[0_-4px_16px_-6px_rgba(43,22,8,0.12)] grid grid-cols-5 items-center px-1"
        >
          {MOBILE_BOTTOM_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => navigateTo(tab.id)}
                className={cn(
                  'relative flex flex-col items-center justify-center min-h-[60px] py-2 gap-1 text-[12px] font-semibold transition-colors active:scale-95 cursor-pointer min-w-0',
                  active
                    ? 'text-[#C2410C] dark:text-amber-400'
                    : 'text-[#7C4724] dark:text-stone-400',
                )}
              >

                {active && (
                  <motion.span
                    layoutId="mobile-bottom-indicator"
                    transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                    className="absolute top-0 left-2 right-2 h-[3px] rounded-full bg-gradient-to-r from-[#EA580C] to-[#F59E0B] dark:from-amber-400 dark:to-saffron-400 shadow-[0_2px_8px_-1px_rgba(234,88,12,0.45)]"
                  />
                )}
                <Icon
                  className={cn(
                    'w-[22px] h-[22px] shrink-0 transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]',
                    active && 'scale-110 -translate-y-0.5',
                  )}
                />
                <span className="truncate max-w-full px-0.5 leading-tight">{t(tab.labelKey)}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex flex-col items-center justify-center min-h-[60px] py-2 gap-1 text-[12px] font-semibold text-[#7C4724] dark:text-stone-400 active:scale-95 cursor-pointer min-w-0"
          >
            <Menu className="w-[22px] h-[22px] shrink-0" />
            <span className="truncate max-w-full px-0.5 leading-tight">{t('mobileMenuLabel')}</span>
          </button>
        </nav>

        {/* Bappa's Assistant Floating AI Chatbot (Lazy-loaded, Fixed on Every Page) */}
        <Suspense fallback={null}>
          <BappaAssistant
            snapshot={snapshot}
            currentUser={currentUser}
            onRefresh={loadAll}
            onRequireAuth={handleRequireAuth}
            onNavigate={navigateTo}
          />
        </Suspense>

        {/* Sign In / Create Account / First-Run Super Admin Modal */}
        {authModalOpen && (
          <Suspense fallback={null}>
            <AuthModal
              open={authModalOpen}
              onClose={() => setAuthModalOpen(false)}
              authStatus={authStatus}
              initialMode={authModalMode}
              onAuthenticated={async (user) => {
                setCurrentUser(user);
                await loadAll();
              }}
            />
          </Suspense>
        )}
      </div>
    </MotionConfig>
  );
}
