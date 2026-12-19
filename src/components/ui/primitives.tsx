import { cva, type VariantProps } from 'class-variance-authority';
import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Clock, X, XCircle } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import React, { useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '../../lib/i18n';
import { useCardTilt } from '../../lib/motion';
import { cn } from '../../lib/utils';

// --- Animated Counter (GPU-friendly ease-out number tweening) ---
export function AnimatedCounter({
  value,
  format = (n: number) => Math.round(n).toLocaleString('en-IN'),
  duration = 720,
  animateOnMount = true,
  className,
}: {
  value: number;
  format?: (n: number) => string;
  duration?: number;
  animateOnMount?: boolean;
  className?: string;
}) {
  const reducedMotion = useReducedMotion();
  const shouldCountFromZero = animateOnMount && !reducedMotion && value !== 0;
  const [display, setDisplay] = useState(shouldCountFromZero ? 0 : value);
  const prevRef = useRef(shouldCountFromZero ? 0 : value);

  useEffect(() => {
    if (reducedMotion || duration <= 0) {
      prevRef.current = value;
      setDisplay(value);
      return;
    }

    const from = prevRef.current;
    const to = value;
    if (from === to) return;

    let rafId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      // Natural ease-out cubic
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = from + (to - from) * eased;
      setDisplay(progress >= 1 ? to : next);
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        prevRef.current = to;
      }
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      prevRef.current = to;
    };
  }, [value, duration, reducedMotion]);

  return <span className={cn('tabular-nums', className)}>{format(display)}</span>;
}

// --- Button (Shadcn-style CVA with tactile press feedback) ---
const buttonVariants = cva(
  'group inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] sm:hover:-translate-y-[1.5px] sm:hover:shadow-md active:translate-y-0 active:scale-[0.965] active:duration-150 whitespace-nowrap shrink-0 cursor-pointer disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-saffron-600 [&_svg]:transition-transform [&_svg]:duration-300 [&_svg]:ease-[cubic-bezier(0.22,1,0.36,1)] sm:hover:[&_svg]:scale-105',
  {
    variants: {
      variant: {
        primary:
          'btn-festive-sheen bg-gradient-to-b from-saffron-500 to-saffron-600 text-white hover:from-saffron-600 hover:to-saffron-700 sm:hover:shadow-[0_10px_22px_-6px_rgba(234,88,12,0.48)] dark:from-saffron-500 dark:to-saffron-600 dark:hover:from-saffron-400 dark:hover:to-saffron-600 shadow-xs',
        secondary:
          'bg-stone-100 text-stone-900 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-100 dark:hover:bg-stone-700',
        outline:
          'border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-800 dark:text-stone-100 hover:bg-stone-50 dark:hover:bg-stone-800 hover:border-saffron-300 dark:hover:border-amber-700/60',
        ghost:
          'text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 sm:hover:shadow-none sm:hover:translate-y-0',
        destructive:
          'btn-festive-sheen bg-vermilion-600 text-white hover:bg-vermilion-700 sm:hover:shadow-[0_10px_22px_-6px_rgba(220,38,38,0.42)] dark:bg-red-600 dark:hover:bg-red-700',
        gold:
          'btn-festive-sheen bg-gradient-to-b from-marigold-500 to-marigold-600 text-white hover:from-marigold-600 hover:to-amber-700 sm:hover:shadow-[0_10px_22px_-6px_rgba(217,119,6,0.48)] dark:from-amber-400 dark:to-amber-500 dark:text-stone-950 dark:hover:from-amber-300 dark:hover:to-amber-400',
      },
      size: {
        sm: 'min-h-[48px] sm:min-h-0 h-12 sm:h-9 px-4 sm:px-3 text-base sm:text-xs font-semibold sm:font-medium',
        md: 'min-h-[48px] sm:min-h-0 h-12 sm:h-10 px-5 sm:px-4 text-base sm:text-sm font-semibold sm:font-medium',
        lg: 'min-h-[52px] sm:min-h-0 h-[52px] sm:h-11 px-6 sm:px-5 text-[17px] sm:text-sm font-semibold',
        icon: 'h-12 w-12 sm:h-10 sm:w-10 p-0',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

// --- Card (Crisp warm cream container with smooth hover lift, elevation & optional 3D tilt) ---
export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
  tilt?: boolean;
}

export function Card({ className, interactive = false, tilt = false, ...props }: CardProps) {
  const tiltRef = useCardTilt<HTMLDivElement>(tilt);

  return (
    <div
      ref={tiltRef}
      className={cn(
        'group rounded-xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#1B1714] text-stone-900 dark:text-stone-100 shadow-[0_2px_10px_-4px_rgba(43,22,8,0.08)] dark:shadow-[0_4px_14px_-6px_rgba(0,0,0,0.42)] transition-[box-shadow,border-color,transform,background-color] duration-350 ease-[cubic-bezier(0.16,1,0.3,1)] sm:hover:shadow-[0_14px_30px_-12px_rgba(234,88,12,0.2)] dark:sm:hover:shadow-[0_14px_30px_-12px_rgba(0,0,0,0.52)] sm:hover:-translate-y-0.5 min-w-0',
        interactive && 'card-festive-sheen',
        interactive &&
          !tilt &&
          'active:scale-[0.985] sm:hover:scale-[1.012] sm:hover:-translate-y-1 sm:hover:shadow-[0_18px_36px_-14px_rgba(234,88,12,0.28)] dark:sm:hover:shadow-[0_18px_36px_-14px_rgba(245,158,11,0.2)] hover:border-saffron-400/90 dark:hover:border-amber-500/45',
        interactive &&
          tilt &&
          'active:scale-[0.985] hover:border-saffron-400/90 dark:hover:border-amber-500/45 sm:hover:shadow-[0_18px_36px_-14px_rgba(234,88,12,0.28)] dark:sm:hover:shadow-[0_18px_36px_-14px_rgba(245,158,11,0.2)]',
        tilt && 'will-change-transform',
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 px-4 sm:px-5 py-3.5 sm:py-4 border-b border-stone-200/80 dark:border-stone-800',
        className,
      )}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      className={cn(
        'text-[19px] sm:text-base font-semibold tracking-tight leading-snug text-stone-900 dark:text-stone-50',
        className,
      )}
      {...props}
    />
  );
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-4 sm:p-5', className)} {...props} />;
}

// --- Form Controls ---
export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn(
        'block text-base sm:text-xs font-semibold sm:font-medium text-stone-800 dark:text-stone-200 mb-2 sm:mb-1.5 leading-snug',
        className,
      )}
      {...props}
    />
  );
}

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'w-full min-h-[48px] sm:min-h-0 h-12 sm:h-10 rounded-xl sm:rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#120F0D] px-3.5 sm:px-3 text-base sm:text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:border-saffron-600 dark:focus:border-saffron-500 focus:ring-2 focus:ring-saffron-500/20 dark:focus:ring-amber-400/20 focus:outline-none transition-all duration-200',
        className,
      )}
      {...props}
    />
  );
}

export function Select({ className, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'w-full min-h-[48px] sm:min-h-0 h-12 sm:h-10 rounded-xl sm:rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#120F0D] px-3.5 sm:px-3 text-base sm:text-sm text-stone-900 dark:text-stone-100 focus:border-saffron-600 dark:focus:border-saffron-500 focus:ring-2 focus:ring-saffron-500/20 dark:focus:ring-amber-400/20 focus:outline-none transition-all duration-200',
        className,
      )}
      {...props}
    />
  );
}

export function Textarea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'w-full rounded-xl sm:rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#120F0D] px-3.5 sm:px-3 py-3 sm:py-2.5 text-base sm:text-sm leading-relaxed text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 focus:border-saffron-600 dark:focus:border-saffron-500 focus:ring-2 focus:ring-saffron-500/20 dark:focus:ring-amber-400/20 focus:outline-none transition-all duration-200',
        className,
      )}
      {...props}
    />
  );
}

// --- Modal Dialog ---
interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl';
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = 'lg',
  footer,
  children,
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const widthClass = {
    sm: 'max-w-md',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
  }[maxWidth];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-stone-950/60 sm:backdrop-blur-[3px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className={cn(
              'relative w-full rounded-t-3xl sm:rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1B1714] text-stone-900 dark:text-stone-100 shadow-2xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col overflow-hidden',
              widthClass,
            )}
          >
            <div className="festive-hairline h-[2px] w-full shrink-0" aria-hidden="true" />
            <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0" aria-hidden="true">
              <span className="w-10 h-1.5 rounded-full bg-stone-300 dark:bg-stone-700" />
            </div>
            <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 sm:py-4 border-b border-stone-200 dark:border-stone-800 shrink-0">
              <div className="min-w-0">
                <h2 className="text-[20px] sm:text-lg font-semibold leading-snug text-stone-900 dark:text-stone-50">
                  {title}
                </h2>
                {subtitle && (
                  <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1 leading-relaxed line-clamp-2">
                    {subtitle}
                  </p>
                )}
              </div>
              <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close dialog" className="shrink-0 -mr-1">
                <X className="w-5 h-5 sm:w-4 sm:h-4" />
              </Button>
            </div>
            <div className={cn('p-4 sm:p-5 overflow-y-auto touch-scroll flex-1', !footer && 'pb-safe')}>
              {children}
            </div>
            {footer && (
              <div className="px-4 sm:px-5 py-3.5 border-t border-stone-200 dark:border-stone-800 bg-white dark:bg-[#1B1714] shrink-0 pb-safe">
                {footer}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// --- Confirm Delete Dialog ---
interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  loading?: boolean;
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
  loading = false,
}: ConfirmDialogProps) {
  const { t } = useI18n();
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="sm">
      <p className="text-base sm:text-sm text-stone-700 dark:text-stone-300 leading-relaxed">{description}</p>
      <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-3 mt-6">
        <Button variant="outline" onClick={onClose} disabled={loading} className="w-full sm:w-auto">
          {t('cancel')}
        </Button>
        <Button variant="destructive" onClick={onConfirm} disabled={loading} className="w-full sm:w-auto">
          {loading ? t('deleting') : confirmLabel || t('deleteRecord')}
        </Button>
      </div>
    </Modal>
  );
}

// --- Semantic Status Text (Zero-pill discipline: icon + plain readable text) ---
export function StatusLabel({
  status,
}: {
  status: string;
}) {
  const { tStatus } = useI18n();
  const label = tStatus(status);
  const normalized = status.toLowerCase();
  if (
    ['active', 'completed', 'approved', 'excellent', 'on duty', 'good'].includes(normalized)
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[15px] sm:text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (
    ['pending', 'in progress', 'upcoming', 'ongoing', 'needs repair', 'honorary', 'high', 'medium'].includes(
      normalized,
    )
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[15px] sm:text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
        <Clock className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (['rejected', 'cancelled', 'damaged', 'urgent', 'inactive'].includes(normalized)) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[15px] sm:text-xs font-medium text-red-700 dark:text-red-400 whitespace-nowrap">
        {normalized === 'urgent' ? (
          <AlertCircle className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
        ) : (
          <XCircle className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
        )}
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="text-[15px] sm:text-xs font-medium text-stone-600 dark:text-stone-400 whitespace-nowrap">
      {label}
    </span>
  );
}

// --- Empty State ---
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
      className="flex flex-col items-center justify-center text-center py-10 sm:py-14 px-5 sm:px-6"
    >
      <div className="relative mb-4">
        <span
          aria-hidden="true"
          className="absolute -inset-2 rounded-2xl border border-dashed border-saffron-300/70 dark:border-amber-700/50 animate-mandala-spin opacity-70"
        />
        <div className="relative w-14 h-14 sm:w-13 sm:h-13 rounded-xl bg-gradient-to-br from-saffron-50 to-amber-100/80 dark:from-saffron-600/20 dark:to-amber-600/15 text-saffron-600 dark:text-amber-400 flex items-center justify-center shadow-xs animate-empty-float">
          {icon}
        </div>
      </div>
      <h4 className="text-[20px] sm:text-base font-semibold leading-snug text-stone-900 dark:text-stone-100">{title}</h4>
      <p className="text-base sm:text-sm leading-relaxed text-stone-600 dark:text-stone-400 mt-1.5 max-w-md">{description}</p>
      {action && <div className="mt-5 w-full sm:w-auto flex justify-center">{action}</div>}
    </motion.div>
  );
}

// --- Safe Image with Zero-Broken-Image Fallback + Lazy Async Decoding ---
export function SafeImage({
  src,
  alt,
  className,
  fallbackTitle,
  priority = false,
}: {
  src?: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
  priority?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(priority);

  useEffect(() => {
    setFailed(false);
    setLoaded(priority);
  }, [src, priority]);

  if (!src || failed) {
    return (
      <div
        className={cn(
          'flex flex-col items-center justify-center bg-gradient-to-br from-orange-100 via-amber-50 to-red-50 dark:from-stone-800 dark:via-stone-900 dark:to-orange-950/40 text-saffron-700 dark:text-amber-400 p-4 text-center',
          className,
        )}
      >
        <svg viewBox="0 0 36 36" className="w-8 h-8 mb-1.5 opacity-80" fill="none">
          <circle cx="18" cy="18" r="16" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M18 8c3.5 0 6 2.5 6 6 0 2.5-1.4 4.2-3 5.2 1.2 1.2 1.8 2.8 1.4 4.5-.5 2.2-2.6 3.5-4.7 3.3-1.8-.2-3.2-1.4-3.7-3"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
        <span className="text-xs font-medium line-clamp-2">{fallbackTitle || alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={priority ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={() => setLoaded(true)}
      onError={() => setFailed(true)}
      className={cn(
        className,
        'transition-opacity duration-500 ease-out',
        loaded ? 'opacity-100' : 'opacity-0',
      )}
    />
  );
}

// --- Pagination Bar ---
export function PaginationBar({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (next: number) => void;
}) {
  const { t } = useI18n();
  if (totalItems === 0 || totalPages <= 1) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, totalItems);
  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-t border-stone-200/80 dark:border-stone-800 text-[15px] sm:text-xs text-stone-700 dark:text-stone-400">
      <span className="tabular-nums text-center sm:text-left">
        {t('showingRecords')} {start}–{end} {t('ofRecords')} {totalItems} {t('recordsLabel')}
      </span>
      <div className="flex items-center gap-2.5 w-full sm:w-auto justify-between sm:justify-end">
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="flex-1 sm:flex-initial"
        >
          <ChevronLeft className="w-5 h-5 sm:w-4 sm:h-4" />
          {t('previous')}
        </Button>
        <span className="font-mono tabular-nums px-2 shrink-0 text-base sm:text-xs font-semibold">
          {page} / {Math.max(1, totalPages)}
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="flex-1 sm:flex-initial"
        >
          {t('next')}
          <ChevronRight className="w-5 h-5 sm:w-4 sm:h-4" />
        </Button>
      </div>
    </div>
  );
}

// --- Segmented Filter Bar with Animated Sliding Indicator ---
export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const groupId = useId();
  return (
    <div className="inline-flex max-w-full overflow-x-auto no-scrollbar items-center gap-1 p-1 rounded-xl bg-stone-100 dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cn(
              'relative min-h-[48px] sm:min-h-0 px-3.5 sm:px-3 py-2.5 sm:py-1.5 text-base sm:text-xs font-semibold sm:font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer',
              active
                ? 'text-stone-900 dark:text-stone-50'
                : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200',
            )}
          >
            {active && (
              <motion.span
                layoutId={`segmented-active-${groupId}`}
                transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                className="absolute inset-0 rounded-lg bg-white dark:bg-[#1B1714] shadow-xs"
              />
            )}
            <span className="relative z-10 inline-flex items-center">
              {opt.label}
              {typeof opt.count === 'number' && (
                <span className="ml-1.5 font-mono tabular-nums text-sm sm:text-[11px] opacity-75">
                  {opt.count}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
