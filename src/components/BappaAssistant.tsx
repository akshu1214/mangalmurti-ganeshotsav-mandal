import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Edit3,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MoreHorizontal,
  PanelLeft,
  Paperclip,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  KeyRound,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ApiError, api, streamBappaConversationMessage } from '../lib/api';
import {
  abortDetachedRun,
  generateClientRequestId,
  loadPersistedActiveConvId,
  loadPersistedChatExpanded,
  loadPersistedChatOpen,
  loadPersistedDraft,
  loadPersistedScrollTop,
  loadPersistedSidebarOpen,
  mapServerStatusToPhase,
  registerDetachedRun,
  savePersistedActiveConvId,
  savePersistedChatExpanded,
  savePersistedChatOpen,
  savePersistedDraft,
  savePersistedScrollTop,
  savePersistedSidebarOpen,
  settleDetachedRun,
  type BappaRequestPhase,
} from '../lib/bappaChatStore';
import { useI18n } from '../lib/i18n';
import { ASSETS, cn, compressImageToDataUrl, formatDate, formatINR, readFileAsDataUrl } from '../lib/utils';
import {
  sanitizeNameInput,
  sanitizeNumberInput,
  sanitizePhoneInput,
  validateExtractedRecord,
} from '../lib/validation';
import type {
  AiActionPlan,
  AiConversation,
  AiExtractedRecordItem,
  AiMessage,
  AiRecordModule,
  AuthUser,
  MandalSnapshot,
  NavSection,
  PaymentMethod,
} from '../types/mandal';
import { Button, Input, Select } from './ui/primitives';

interface BrowserSpeechRecognitionEvent {
  resultIndex?: number;
  results: ArrayLike<{
    isFinal?: boolean;
    0: { transcript: string };
  }>;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface BappaAssistantProps {
  snapshot: MandalSnapshot | null;
  currentUser: AuthUser | null;
  onRefresh: () => Promise<void>;
  onRequireAuth: (mode?: 'login' | 'reset') => void;
  onNavigate: (section: NavSection) => void;
}

interface QueuedAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
  kind: 'image' | 'pdf' | 'excel' | 'csv' | 'word' | 'other';
  supported: boolean;
}

type VoiceLangCode = 'auto' | 'mr-IN' | 'hi-IN' | 'en-IN';
type InputVoiceLang = 'mr-IN' | 'hi-IN' | 'en-IN';

const ACCEPTED_FILE_EXTENSIONS =
  '.pdf,.docx,.xlsx,.xls,.csv,.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel';

const MAX_FILE_BYTES = 4.2 * 1024 * 1024;

const MODULE_LABELS: Record<AiRecordModule, { label: string; nav: NavSection }> = {
  donation: { label: 'Donations', nav: 'donations' },
  expense: { label: 'Expenses', nav: 'expenses' },
  member: { label: 'Members', nav: 'members' },
  event: { label: 'Events', nav: 'dashboard' },
  gallery: { label: 'Gallery', nav: 'gallery' },
  document: { label: 'Documents', nav: 'gallery' },
  inventory: { label: 'Inventory', nav: 'dashboard' },
  task: { label: 'Tasks', nav: 'dashboard' },
  visitor: { label: 'Visitors', nav: 'dashboard' },
  volunteer: { label: 'Volunteers', nav: 'dashboard' },
};

const SECTION_LABELS: Record<NavSection, string> = {
  dashboard: 'Dashboard',
  members: 'Members',
  donations: 'Donations',
  monthly: 'Monthly Donations',
  expenses: 'Expenses',
  yearly: 'Year-Wise History',
  gallery: 'Gallery & Docs',
  reports: 'Reports',
  admin: 'Admin',
};

function detectClientFileKind(
  fileName: string,
  mimeType: string,
): { kind: QueuedAttachment['kind']; supported: boolean } {
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  const mime = mimeType.toLowerCase();
  if (['jpg', 'jpeg', 'png', 'webp'].includes(ext) || /^image\/(jpeg|jpg|png|webp)$/.test(mime)) {
    return { kind: 'image', supported: true };
  }
  if (ext === 'pdf' || mime === 'application/pdf') return { kind: 'pdf', supported: true };
  if (
    ['xlsx', 'xls'].includes(ext) ||
    mime.includes('spreadsheetml') ||
    mime === 'application/vnd.ms-excel'
  ) {
    return { kind: 'excel', supported: true };
  }
  if (ext === 'csv' || mime === 'text/csv' || mime === 'application/csv') {
    return { kind: 'csv', supported: true };
  }
  if (
    ext === 'docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return { kind: 'word', supported: true };
  }
  return { kind: 'other', supported: false };
}

function formatMessageTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatRelativeActivity(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const diffMs = Date.now() - dt.getTime();
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d ago`;
  return formatDate(iso.slice(0, 10));
}

function groupConversationsByDate(
  conversations: AiConversation[],
): Array<{ label: string; items: AiConversation[] }> {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 86_400_000;

  const buckets: Record<string, AiConversation[]> = {
    Today: [],
    Yesterday: [],
    'Previous 7 Days': [],
    'Previous 30 Days': [],
    Older: [],
  };

  for (const conv of conversations) {
    const ts = new Date(conv.updatedAt || conv.createdAt).getTime();
    if (ts >= startOfToday) {
      buckets.Today.push(conv);
    } else if (ts >= startOfToday - dayMs) {
      buckets.Yesterday.push(conv);
    } else if (ts >= startOfToday - 7 * dayMs) {
      buckets['Previous 7 Days'].push(conv);
    } else if (ts >= startOfToday - 30 * dayMs) {
      buckets['Previous 30 Days'].push(conv);
    } else {
      buckets.Older.push(conv);
    }
  }

  return Object.entries(buckets)
    .filter(([, items]) => items.length > 0)
    .map(([label, items]) => ({ label, items }));
}

function detectSpeechLang(text: string, preferred: VoiceLangCode): string {
  if (preferred !== 'auto') return preferred;
  const hasDevanagari = /[\u0900-\u097F]/.test(text);
  if (hasDevanagari) {
    const marathiHints = /(आहे|आहेत|मध्ये|वर्गणी|खर्च|मंडळ|देणगी|तुम्ही|कृपया|हवे|झाली|करू)/;
    return marathiHints.test(text) ? 'mr-IN' : 'hi-IN';
  }
  return 'en-IN';
}

/**
 * Sweet, warm, charming little animated Bappa mascot SVG.
 * Uses gentle compositor-only motion (float, ear wiggle, eye blink, joyful smile)
 * and respects prefers-reduced-motion.
 */
function CuteBappaMascot({
  size = 'lg',
  mood = 'happy',
  interactive = false,
}: {
  size?: 'sm' | 'md' | 'lg';
  mood?: 'happy' | 'blinking' | 'thinking';
  interactive?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const [joyTap, setJoyTap] = useState(false);

  const dim =
    size === 'lg' ? 'w-24 h-24 sm:w-28 sm:h-28' : size === 'md' ? 'w-10 h-10' : 'w-7 h-7';

  const triggerJoy = () => {
    if (!interactive) return;
    setJoyTap(true);
    window.setTimeout(() => setJoyTap(false), 900);
  };

  return (
    <motion.div
      onClick={triggerJoy}
      animate={
        reduceMotion
          ? undefined
          : joyTap
            ? { y: [0, -8, 0], rotate: [0, -5, 5, 0], scale: [1, 1.07, 1] }
            : { y: size === 'lg' ? [0, -5, 0] : [0, -1.5, 0] }
      }
      transition={
        joyTap
          ? { duration: 0.55, ease: 'easeInOut' }
          : { duration: 3.4, repeat: Infinity, ease: 'easeInOut' }
      }
      className={cn(
        'relative inline-flex items-center justify-center select-none shrink-0',
        dim,
        interactive && 'cursor-pointer',
      )}
      aria-hidden="true"
    >
      {/* Warm radiant halo behind the large greeting mascot */}
      {size === 'lg' && (
        <motion.div
          animate={reduceMotion ? undefined : { scale: [1, 1.08, 1], opacity: [0.45, 0.72, 0.45] }}
          transition={{ duration: 3.6, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute inset-1 rounded-full bg-gradient-to-tr from-[#FFB26B]/60 via-[#FFD6A5]/70 to-[#FF8A3D]/45 blur-md"
        />
      )}

      <svg
        viewBox="0 0 120 120"
        className="relative w-full h-full drop-shadow-[0_6px_14px_rgba(217,119,6,0.22)]"
        fill="none"
      >
        <defs>
          <linearGradient id="bappaFaceGrad" x1="20" y1="22" x2="100" y2="108" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFE1C2" />
            <stop offset="55%" stopColor="#FFC796" />
            <stop offset="100%" stopColor="#F5A86E" />
          </linearGradient>
          <linearGradient id="bappaEarGrad" x1="12" y1="36" x2="40" y2="84" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFC08A" />
            <stop offset="100%" stopColor="#EA8E52" />
          </linearGradient>
          <linearGradient id="bappaCrownGrad" x1="40" y1="10" x2="80" y2="38" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFD86B" />
            <stop offset="55%" stopColor="#F59E0B" />
            <stop offset="100%" stopColor="#D97706" />
          </linearGradient>
          <linearGradient id="bappaDhotiGrad" x1="36" y1="90" x2="84" y2="115" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FF7A2F" />
            <stop offset="100%" stopColor="#D9480F" />
          </linearGradient>
        </defs>

        {/* Soft circular peach backdrop */}
        <circle cx="60" cy="63" r="50" fill="#FFF7EC" stroke="#F6C28B" strokeWidth="2.2" />

        {/* Cute Ears with gentle wiggle */}
        <motion.g
          animate={reduceMotion ? undefined : { rotate: [0, -3.5, 0, 2, 0] }}
          transition={{ duration: 4.2, repeat: Infinity, ease: 'easeInOut' }}
          style={{ transformOrigin: '34px 58px' }}
        >
          <ellipse cx="25" cy="60" rx="16" ry="22" transform="rotate(-14 25 60)" fill="url(#bappaEarGrad)" stroke="#C8662B" strokeWidth="1.6" />
          <ellipse cx="26" cy="61" rx="9.5" ry="13.5" transform="rotate(-14 26 61)" fill="#FFDCC2" opacity="0.85" />
        </motion.g>
        <motion.g
          animate={reduceMotion ? undefined : { rotate: [0, 3.5, 0, -2, 0] }}
          transition={{ duration: 4.2, repeat: Infinity, ease: 'easeInOut' }}
          style={{ transformOrigin: '86px 58px' }}
        >
          <ellipse cx="95" cy="60" rx="16" ry="22" transform="rotate(14 95 60)" fill="url(#bappaEarGrad)" stroke="#C8662B" strokeWidth="1.6" />
          <ellipse cx="94" cy="61" rx="9.5" ry="13.5" transform="rotate(14 94 61)" fill="#FFDCC2" opacity="0.85" />
        </motion.g>

        {/* Little festive body / shawl */}
        <path
          d="M36 96 C38 84 82 84 84 96 C80 106 40 106 36 96 Z"
          fill="url(#bappaDhotiGrad)"
        />
        {/* Golden garland across chest */}
        <path
          d="M42 90 Q60 103 78 90"
          stroke="#FCD34D"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray="1 6"
        />

        {/* Chubby warm head */}
        <ellipse cx="60" cy="60" rx="31" ry="29" fill="url(#bappaFaceGrad)" stroke="#C8662B" strokeWidth="1.7" />

        {/* Tiny royal golden Mukut (crown) */}
        <path
          d="M41 36 L46 21 L54 27 L60 13 L66 27 L74 21 L79 36 Z"
          fill="url(#bappaCrownGrad)"
          stroke="#B45309"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <rect x="40" y="34" width="40" height="6" rx="3" fill="#F59E0B" stroke="#B45309" strokeWidth="1.4" />
        <circle cx="60" cy="24" r="3" fill="#FFFBEB" />
        <circle cx="49" cy="30" r="1.8" fill="#FEF3C7" />
        <circle cx="71" cy="30" r="1.8" fill="#FEF3C7" />

        {/* Sacred vermilion Tilak on forehead */}
        <path d="M55 44 Q60 46.5 65 44" stroke="#DC2626" strokeWidth="2.1" strokeLinecap="round" />
        <path d="M56 48 Q60 50.2 64 48" stroke="#DC2626" strokeWidth="1.9" strokeLinecap="round" />
        <circle cx="60" cy="52" r="2.1" fill="#E11D48" />

        {/* Rosy sweet blush cheeks */}
        <ellipse cx="40.5" cy="66.5" rx="5.8" ry="3.4" fill="#FB7185" opacity="0.45" />
        <ellipse cx="79.5" cy="66.5" rx="5.8" ry="3.4" fill="#FB7185" opacity="0.45" />

        {/* Adorable Expressive Eyes (happy curved arcs when tapped/smiling, sparkling wide eyes normally) */}
        {joyTap ? (
          <>
            <path d="M41 59 Q46 53 51 59" stroke="#3B1D14" strokeWidth="2.6" strokeLinecap="round" fill="none" />
            <path d="M69 59 Q74 53 79 59" stroke="#3B1D14" strokeWidth="2.6" strokeLinecap="round" fill="none" />
          </>
        ) : (
          <motion.g
            animate={
              reduceMotion || mood === 'thinking'
                ? undefined
                : { scaleY: [1, 1, 0.12, 1, 1] }
            }
            transition={{
              duration: 4.8,
              repeat: Infinity,
              times: [0, 0.46, 0.49, 0.52, 1],
              ease: 'easeInOut',
            }}
            style={{ transformOrigin: '60px 58px' }}
          >
            <circle cx="46" cy="58.5" r="4.5" fill="#361810" />
            <circle cx="47.5" cy="56.8" r="1.6" fill="#FFFFFF" />
            <circle cx="44.6" cy="60.1" r="0.8" fill="#FFFFFF" opacity="0.85" />

            <circle cx="74" cy="58.5" r="4.5" fill="#361810" />
            <circle cx="75.5" cy="56.8" r="1.6" fill="#FFFFFF" />
            <circle cx="72.6" cy="60.1" r="0.8" fill="#FFFFFF" opacity="0.85" />
          </motion.g>
        )}

        {/* Cute tiny tusks */}
        <path d="M47 71 Q45 75.5 48.5 76.5" stroke="#FFFDF7" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M73 71 Q74.5 73.8 72.5 74.8" stroke="#FFFDF7" strokeWidth="2.6" strokeLinecap="round" />

        {/* Sweet curved baby trunk with gentle happy curl */}
        <path
          d="M55 62 C55 72 56 80 62 84 C67 87 74 84 74 79 C74 75.5 70.5 74.5 69 77"
          fill="#F9B581"
          stroke="#C8662B"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M55 62 C54 74 56 82 62.5 85 C67.5 87.5 74.5 84.5 74.5 79"
          stroke="#C8662B"
          strokeWidth="1.9"
          strokeLinecap="round"
          fill="none"
        />

        {/* Little modak held sweetly on the right when size is lg */}
        {size === 'lg' && (
          <g transform="translate(76, 86)">
            <path
              d="M8 14 C2 14 1 9 4 6 L8 0 L12 6 C15 9 14 14 8 14 Z"
              fill="#FFF4D6"
              stroke="#D97706"
              strokeWidth="1.3"
            />
            <path d="M8 1 L8 13" stroke="#F59E0B" strokeWidth="0.9" opacity="0.65" />
          </g>
        )}
      </svg>
    </motion.div>
  );
}

/**
 * Lovely, warm, welcoming greeting hero shown when opening a fresh conversation.
 */
function BappaWelcomeHero({
  canEdit,
  onSelectPrompt,
}: {
  canEdit: boolean;
  onSelectPrompt: (prompt: string) => void;
}) {
  const reduceMotion = useReducedMotion();

  const starterPrompts = [
    {
      label: '2025 मध्ये किती वर्गणी जमा झाली?',
      sub: 'Marathi · Yearly collection',
    },
    {
      label: 'पिछले साल कितना खर्च हुआ?',
      sub: 'Hindi · Expense summary',
    },
    {
      label: 'Show all donations above ₹5,000',
      sub: 'English · Live ledger lookup',
    },
    canEdit
      ? {
          label: 'Add ₹5,000 donation from Rahul Patil in 2026',
          sub: 'Smart draft · Review before saving',
        }
      : {
          label: 'Show current Mandal balance and summary',
          sub: 'English · Read-only financial overview',
        },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
      className="my-auto py-3 px-1 sm:px-3"
    >
      {/* Soft saffron & peach greeting card — ZERO scrollbars inside */}
      <div className="relative overflow-hidden rounded-3xl border border-[#F3C89C] dark:border-amber-800/60 bg-gradient-to-br from-[#FFF6EA] via-[#FFECD6] to-[#FDE2C4] dark:from-[#291E16] dark:via-[#241A13] dark:to-[#1F1712] px-5 py-6 sm:px-7 sm:py-7 text-center shadow-[0_12px_34px_-16px_rgba(217,119,6,0.38)]">
        {/* Subtle floating hearts & golden sparkles (gentle, tasteful, never busy) */}
        {!reduceMotion && (
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
            <motion.span
              animate={{ y: [0, -8, 0], opacity: [0.45, 0.9, 0.45], rotate: [-6, 6, -6] }}
              transition={{ duration: 4.2, repeat: Infinity, ease: 'easeInOut' }}
              className="absolute left-6 top-6 text-sm sm:text-base select-none"
            >
              ✨
            </motion.span>
            <motion.span
              animate={{ y: [0, -10, 0], opacity: [0.4, 0.85, 0.4], scale: [0.95, 1.08, 0.95] }}
              transition={{ duration: 4.8, repeat: Infinity, delay: 0.7, ease: 'easeInOut' }}
              className="absolute right-7 top-7 text-sm sm:text-base select-none"
            >
              🧡
            </motion.span>
            <motion.span
              animate={{ y: [0, -7, 0], opacity: [0.35, 0.78, 0.35] }}
              transition={{ duration: 5.1, repeat: Infinity, delay: 1.4, ease: 'easeInOut' }}
              className="absolute left-12 bottom-7 text-xs sm:text-sm select-none"
            >
              🧡
            </motion.span>
            <motion.span
              animate={{ y: [0, -9, 0], opacity: [0.4, 0.85, 0.4], rotate: [5, -5, 5] }}
              transition={{ duration: 4.5, repeat: Infinity, delay: 0.4, ease: 'easeInOut' }}
              className="absolute right-11 bottom-8 text-xs sm:text-sm select-none"
            >
              ✨
            </motion.span>
          </div>
        )}

        {/* Animated Sweet Bappa Mascot */}
        <div className="relative flex justify-center mb-3">
          <CuteBappaMascot size="lg" interactive />
        </div>

        {/* Friendly Short Greeting */}
        <div className="relative max-w-lg mx-auto space-y-2 sm:space-y-1.5">
          <p className="text-sm sm:text-xs font-medium text-[#B85114] dark:text-amber-300/90">
            Mangalmurti Ganeshotsav Mandal · Prakashnagar, Sangli
          </p>
          <p className="text-[18px] sm:text-base font-semibold sm:font-medium leading-relaxed text-[#431E0C] dark:text-amber-50">
            Hey there! 🧡🙏 I&apos;m Bappa, your Mandal helper! ✨
          </p>
        </div>
      </div>

      {/* Starter Prompt Grid */}
      <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {starterPrompts.map((item) => (
          <button
            key={item.label}
            type="button"
            onClick={() => onSelectPrompt(item.label)}
            className="group text-left rounded-2xl border border-[#E5D5BC] dark:border-stone-800 bg-[#FBF6EB] dark:bg-[#1E1A16] hover:border-saffron-400 dark:hover:border-amber-600/70 hover:bg-[#FFF9F0] dark:hover:bg-[#251F19] px-4 py-3.5 sm:px-3.5 sm:py-3 shadow-2xs hover:shadow-sm hover:-translate-y-0.5 transition-all cursor-pointer"
          >
            <p className="text-base sm:text-[13px] font-semibold sm:font-medium text-stone-800 dark:text-stone-100 leading-snug">
              {item.label}
            </p>
            <p className="text-sm sm:text-[11px] text-stone-500 dark:text-stone-400 mt-1">{item.sub}</p>
          </button>
        ))}
      </div>
    </motion.div>
  );
}

export function BappaAssistant({
  snapshot,
  currentUser,
  onRefresh,
  onRequireAuth,
  onNavigate,
}: BappaAssistantProps) {
  const { lang } = useI18n();
  const reduceMotion = useReducedMotion();

  // Persistent UI open/expanded/sidebar state — NEVER auto-closes on refresh, tab switch, or navigation
  const [open, setOpen] = useState<boolean>(() => loadPersistedChatOpen());
  const [expanded, setExpanded] = useState<boolean>(() => loadPersistedChatExpanded());
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => loadPersistedSidebarOpen());
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Conversations & History State
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [archivedCount, setArchivedCount] = useState(0);
  const [showArchived, setShowArchived] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [activeConversationId, setActiveConversationId] = useState<string | null>(() =>
    loadPersistedActiveConvId(),
  );
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  // Conversation management menus & modals
  const [menuOpenConvId, setMenuOpenConvId] = useState<string | null>(null);
  const [renamingConvId, setRenamingConvId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteTargetConv, setDeleteTargetConv] = useState<AiConversation | null>(null);
  const [deletingConv, setDeletingConv] = useState(false);
  const [clearAllStep, setClearAllStep] = useState<0 | 1 | 2>(0);
  const [clearingAll, setClearingAll] = useState(false);

  // Composer, Streaming & Attachments (input draft persists across tab switches & reloads)
  const [input, setInput] = useState<string>(() =>
    loadPersistedDraft(loadPersistedActiveConvId()),
  );
  const [queuedAttachments, setQueuedAttachments] = useState<QueuedAttachment[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [requestPhase, setRequestPhase] = useState<BappaRequestPhase>('idle');
  const [unreadCompleted, setUnreadCompleted] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ label: string; percent: number } | null>(
    null,
  );
  const abortControllerRef = useRef<AbortController | null>(null);
  const inFlightSubmitRef = useRef(false);
  const activeRequestIdRef = useRef<string | null>(null);
  const explicitStopRef = useRef(false);
  const pollingTimerRef = useRef<number | null>(null);
  const activeConvIdRef = useRef<string | null>(activeConversationId);
  const openRef = useRef<boolean>(open);
  const streamingTextRef = useRef('');
  const prevAuthUserIdRef = useRef<string | undefined>(currentUser?.id);
  const hasSeenAuthUserRef = useRef<boolean>(Boolean(currentUser?.id));
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const shouldAutoScrollRef = useRef<boolean>(true);
  const restoredScrollForConvRef = useRef<string | null>(null);

  useEffect(() => {
    openRef.current = open;
    savePersistedChatOpen(open);
    if (open) {
      setUnreadCompleted(false);
    }
  }, [open]);

  useEffect(() => {
    savePersistedChatExpanded(expanded);
  }, [expanded]);

  useEffect(() => {
    savePersistedSidebarOpen(sidebarOpen);
  }, [sidebarOpen]);

  useEffect(() => {
    activeConvIdRef.current = activeConversationId;
    savePersistedActiveConvId(activeConversationId);
  }, [activeConversationId]);

  useEffect(() => {
    savePersistedDraft(activeConversationId, input);
  }, [activeConversationId, input]);

  useEffect(() => {
    streamingTextRef.current = streamingText;
  }, [streamingText]);

  const stopPolling = useCallback(() => {
    if (pollingTimerRef.current !== null) {
      window.clearTimeout(pollingTimerRef.current);
      pollingTimerRef.current = null;
    }
  }, []);

  const syncConversationFromServer = useCallback(
    async (
      convId: string,
    ): Promise<{
      settled: boolean;
      isRunning: boolean;
      failed: boolean;
      phase: BappaRequestPhase;
    }> => {
      try {
        const res = await api.getConversationMessages(convId);
        const safeMsgs = (res.messages || []).map((m) => ({
          ...m,
          content: typeof m.content === 'string' ? m.content : '',
        }));
        const phase = mapServerStatusToPhase(
          res.requestStatus || res.conversation.lastRequestStatus,
          Boolean(res.isRunning),
        );
        const stillRunning = phase === 'processing';

        if (activeConvIdRef.current === convId) {
          setMessages(safeMsgs);
          setRequestPhase(phase);
        }
        setConversations((prev) => {
          const exists = prev.some((c) => c.id === res.conversation.id);
          if (!exists) return [res.conversation, ...prev];
          return prev
            .map((c) => (c.id === res.conversation.id ? { ...c, ...res.conversation } : c))
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        });

        if (!stillRunning) {
          settleDetachedRun(convId, phase);
          if (activeConvIdRef.current === convId) {
            setStreaming(false);
            setStreamingText('');
            setUploadProgress(null);
          }
          if (!openRef.current && phase === 'completed') {
            setUnreadCompleted(true);
          }
        }
        return { settled: !stillRunning, isRunning: stillRunning, failed: false, phase };
      } catch {
        return { settled: false, isRunning: false, failed: true, phase: 'processing' };
      }
    },
    [],
  );

  // Editing extracted records inline
  const [editingRowKey, setEditingRowKey] = useState<string | null>(null);
  const [archiveSourceFiles, setArchiveSourceFiles] = useState(true);

  // Strictly ONE single Confirm Pop Alert when saving/importing extracted records
  const [confirmAlert, setConfirmAlert] = useState<{
    messageId: string;
    records: AiExtractedRecordItem[];
    sourceFiles: Array<{ fileName: string; year?: number }>;
  } | null>(null);
  const [confirmingSave, setConfirmingSave] = useState(false);

  // Automatic CRUD & File Action Plan execution state
  const [executingPlanId, setExecutingPlanId] = useState<string | null>(null);
  const [expandedExtractedMsgIds, setExpandedExtractedMsgIds] = useState<Record<string, boolean>>(
    {},
  );

  // Voice Input & Voice Playback
  const [inputVoiceLang, setInputVoiceLang] = useState<InputVoiceLang>(
    lang === 'mr' ? 'mr-IN' : 'en-IN',
  );
  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);

  const [voiceOutputLang, setVoiceOutputLang] = useState<VoiceLangCode>('auto');
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [speechPaused, setSpeechPaused] = useState(false);

  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) || null,
    [conversations, activeConversationId],
  );

  const groupedConversations = useMemo(
    () => groupConversationsByDate(conversations),
    [conversations],
  );

  // Auto-resize composer textarea cleanly WITHOUT ever showing an inner scrollbar
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(40, el.scrollHeight)}px`;
  }, [input, interimTranscript, open]);

  // Load conversation list
  const fetchConversations = useCallback(
    async (opts?: { q?: string; archived?: boolean }) => {
      setLoadingHistory(true);
      try {
        const res = await api.listConversations({
          q: opts?.q ?? historySearch,
          archived: opts?.archived ?? showArchived,
        });
        setConversations(res.conversations);
        setArchivedCount(res.archivedCount);
      } catch {
        // Keep current list on transient error
      } finally {
        setLoadingHistory(false);
      }
    },
    [historySearch, showArchived],
  );

  const pollConversationUntilSettled = useCallback(
    (convId: string, attempt = 0) => {
      stopPolling();
      // Poll up to 90 × 2s = 3 minutes so returning after 30s or 2+ minutes reliably recovers the response
      if (attempt >= 90 || explicitStopRef.current) {
        if (activeConvIdRef.current === convId) {
          setStreaming(false);
          setStreamingText('');
          setUploadProgress(null);
          if (!explicitStopRef.current) {
            setRequestPhase('failed');
          }
        }
        return;
      }
      pollingTimerRef.current = window.setTimeout(async () => {
        const result = await syncConversationFromServer(convId);
        if (result.settled || explicitStopRef.current) {
          stopPolling();
          void fetchConversations();
          return;
        }
        if (activeConvIdRef.current === convId) {
          pollConversationUntilSettled(convId, attempt + 1);
        }
      }, 2000);
    },
    [stopPolling, syncConversationFromServer, fetchConversations],
  );

  // Reload conversations when panel opens, auth user changes, or search/archived changes
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void fetchConversations();
    }, 140);
    return () => window.clearTimeout(timer);
  }, [open, currentUser?.id, showArchived, historySearch, fetchConversations]);

  // Only reset active thread when genuinely switching BETWEEN two different signed-in accounts
  // (or logging out from a signed-in user). NEVER wipe restored state on initial /api/auth/me hydration!
  useEffect(() => {
    const prevId = prevAuthUserIdRef.current;
    const nextId = currentUser?.id;
    prevAuthUserIdRef.current = nextId;

    if (nextId) {
      const switchedDifferentAccount = hasSeenAuthUserRef.current && prevId && prevId !== nextId;
      hasSeenAuthUserRef.current = true;
      if (!switchedDifferentAccount) return;
    } else {
      if (!hasSeenAuthUserRef.current || !prevId) return;
      hasSeenAuthUserRef.current = false;
    }

    stopPolling();
    setActiveConversationId(null);
    setMessages([]);
    setStreaming(false);
    setStreamingText('');
    setRequestPhase('idle');
    setInput(loadPersistedDraft(null));
  }, [currentUser?.id, stopPolling]);

  // Restore active conversation and immediately sync real server status (works across refresh & remount)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const targetConvId = activeConvIdRef.current || loadPersistedActiveConvId();
    if (!targetConvId) return;

    if (!activeConvIdRef.current) {
      setActiveConversationId(targetConvId);
    }
    void syncConversationFromServer(targetConvId).then((res) => {
      if (res.isRunning && activeConvIdRef.current === targetConvId) {
        setStreaming(true);
        setRequestPhase('processing');
        pollConversationUntilSettled(targetConvId);
      }
    });
  }, [syncConversationFromServer, pollConversationUntilSettled]);

  // Auto-sync when returning from another browser tab, minimized window, mobile app switch, focus, or reconnect
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResumeSync = () => {
      if (document.visibilityState === 'hidden') return;
      const convId = activeConvIdRef.current || loadPersistedActiveConvId();
      if (!convId) return;
      void syncConversationFromServer(convId).then((res) => {
        if (res.isRunning && activeConvIdRef.current === convId) {
          setStreaming(true);
          setRequestPhase('processing');
          pollConversationUntilSettled(convId);
        } else if (res.settled) {
          void fetchConversations();
        }
      });
    };
    document.addEventListener('visibilitychange', handleResumeSync);
    window.addEventListener('focus', handleResumeSync);
    window.addEventListener('pageshow', handleResumeSync);
    window.addEventListener('online', handleResumeSync);
    return () => {
      document.removeEventListener('visibilitychange', handleResumeSync);
      window.removeEventListener('focus', handleResumeSync);
      window.removeEventListener('pageshow', handleResumeSync);
      window.removeEventListener('online', handleResumeSync);
    };
  }, [syncConversationFromServer, pollConversationUntilSettled, fetchConversations]);

  // Restore saved scroll position when returning to a conversation; otherwise auto-scroll only if near bottom
  useEffect(() => {
    if (!open || !timelineRef.current) return;
    const el = timelineRef.current;
    if (
      activeConversationId &&
      messages.length > 0 &&
      restoredScrollForConvRef.current !== activeConversationId
    ) {
      restoredScrollForConvRef.current = activeConversationId;
      const savedScroll = loadPersistedScrollTop(activeConversationId);
      if (savedScroll !== null) {
        window.requestAnimationFrame(() => {
          el.scrollTop = savedScroll;
        });
        return;
      }
    }
    if (shouldAutoScrollRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, streamingText, streaming, uploadProgress, open, activeConversationId]);

  // Clean up speech & local polling on unmount — DO NOT abort active server AI requests or close chat!
  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      stopPolling();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [stopPolling]);

  // Escape ONLY closes inner modals/popups/menus — NEVER auto-closes Bappa's Assistant!
  useEffect(() => {
    if (!confirmAlert && !deleteTargetConv && clearAllStep === 0 && !menuOpenConvId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmAlert && !confirmingSave) {
        setConfirmAlert(null);
        return;
      }
      if (deleteTargetConv && !deletingConv) {
        setDeleteTargetConv(null);
        return;
      }
      if (clearAllStep > 0 && !clearingAll) {
        setClearAllStep(0);
        return;
      }
      if (menuOpenConvId) {
        setMenuOpenConvId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    confirmAlert,
    confirmingSave,
    deleteTargetConv,
    deletingConv,
    clearAllStep,
    clearingAll,
    menuOpenConvId,
  ]);

  const stopSpeechPlayback = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMsgId(null);
    setSpeechPaused(false);
  }, []);

  const closeChatExplicitly = useCallback(() => {
    stopSpeechPlayback();
    setMobileSidebarOpen(false);
    setOpen(false);
  }, [stopSpeechPlayback]);

  // Navigating from a chat action keeps Bappa's Assistant OPEN on desktop and mobile
  const handleNavigateFromChat = useCallback(
    (target: NavSection) => {
      setMobileSidebarOpen(false);
      onNavigate(target);
    },
    [onNavigate],
  );

  const handleToggleSpeech = (msg: AiMessage) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      toast.info('Voice playback is not supported in this browser.');
      return;
    }

    const synth = window.speechSynthesis;
    if (speakingMsgId === msg.id) {
      if (speechPaused) {
        synth.resume();
        setSpeechPaused(false);
      } else {
        synth.pause();
        setSpeechPaused(true);
      }
      return;
    }

    synth.cancel();
    const cleanText = String(msg.content || '')
      .replace(/[#*_`>]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleanText) return;

    const utterance = new SpeechSynthesisUtterance(cleanText);
    const targetLang = detectSpeechLang(cleanText, voiceOutputLang);
    utterance.lang = targetLang;
    utterance.rate = 0.98;

    const voices = synth.getVoices();
    const matchedVoice =
      voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(targetLang.slice(0, 2).toLowerCase()));
    if (matchedVoice) {
      utterance.voice = matchedVoice;
    }

    utterance.onend = () => {
      setSpeakingMsgId(null);
      setSpeechPaused(false);
    };
    utterance.onerror = () => {
      setSpeakingMsgId(null);
      setSpeechPaused(false);
    };

    setSpeakingMsgId(msg.id);
    setSpeechPaused(false);
    synth.speak(utterance);
  };

  const toggleVoiceInput = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      setInterimTranscript('');
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechCtor) {
      toast.info('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }

    try {
      const rec = new SpeechCtor();
      rec.lang = inputVoiceLang;
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;

      rec.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        const startIdx = event.resultIndex ?? 0;
        for (let i = startIdx; i < event.results.length; i++) {
          const result = event.results[i];
          const text = result?.[0]?.transcript || '';
          if (result?.isFinal) {
            finalChunk += text;
          } else {
            interimChunk += text;
          }
        }
        setInterimTranscript(interimChunk);
        if (finalChunk.trim()) {
          setInput((prev) => (prev.trim() ? `${prev.trim()} ${finalChunk.trim()}` : finalChunk.trim()));
          setInterimTranscript('');
        }
      };

      rec.onerror = (event) => {
        setListening(false);
        setInterimTranscript('');
        if (event.error === 'not-allowed') {
          toast.error('Microphone permission denied. Please allow mic access.');
        }
      };
      rec.onend = () => {
        setListening(false);
        setInterimTranscript('');
      };

      recognitionRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      toast.error('Could not start voice recognition.');
    }
  };

  const openConversation = async (convId: string) => {
    stopPolling();
    stopSpeechPlayback();
    restoredScrollForConvRef.current = null;
    setActiveConversationId(convId);
    setInput(loadPersistedDraft(convId));
    setMobileSidebarOpen(false);
    setMenuOpenConvId(null);
    setLoadingMessages(true);
    setStreaming(false);
    setStreamingText('');
    setRequestPhase('idle');
    try {
      const res = await api.getConversationMessages(convId);
      setMessages(
        (res.messages || []).map((m) => ({
          ...m,
          content: typeof m.content === 'string' ? m.content : '',
        })),
      );
      const phase = mapServerStatusToPhase(
        res.requestStatus || res.conversation.lastRequestStatus,
        Boolean(res.isRunning),
      );
      setRequestPhase(phase);
      if (phase === 'processing') {
        setStreaming(true);
        pollConversationUntilSettled(convId);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load conversation.');
    } finally {
      setLoadingMessages(false);
    }
  };

  const handleNewChat = () => {
    // Detach UI from previous thread WITHOUT killing an in-flight server generation or closing chat
    stopPolling();
    stopSpeechPlayback();
    restoredScrollForConvRef.current = null;
    shouldAutoScrollRef.current = true;
    setActiveConversationId(null);
    setInput(loadPersistedDraft(null));
    setMessages([]);
    setStreaming(false);
    setStreamingText('');
    setRequestPhase('idle');
    setUploadProgress(null);
    setQueuedAttachments([]);
    setMobileSidebarOpen(false);
    setMenuOpenConvId(null);
    window.setTimeout(() => composerRef.current?.focus(), 80);
  };

  const handleRenameSubmit = async (convId: string) => {
    const clean = renameDraft.trim();
    if (!clean) {
      setRenamingConvId(null);
      return;
    }
    try {
      const { conversation } = await api.updateConversation(convId, { title: clean });
      setConversations((prev) => prev.map((c) => (c.id === convId ? { ...c, ...conversation } : c)));
      toast.success('Chat renamed');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to rename chat.');
    } finally {
      setRenamingConvId(null);
    }
  };

  const handleArchiveToggle = async (conv: AiConversation) => {
    setMenuOpenConvId(null);
    const nextArchived = !Boolean(conv.archivedAt);
    try {
      await api.updateConversation(conv.id, { archived: nextArchived });
      if (activeConversationId === conv.id) {
        setActiveConversationId(null);
        setMessages([]);
      }
      toast.success(nextArchived ? 'Conversation archived' : 'Conversation restored');
      await fetchConversations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update conversation.');
    }
  };

  const handleCopyConversation = async (conv: AiConversation) => {
    setMenuOpenConvId(null);
    try {
      const msgs =
        activeConversationId === conv.id
          ? messages
          : (await api.getConversationMessages(conv.id)).messages;
      const transcript = msgs
        .filter((m) => typeof m.content === 'string' && m.content.trim().length > 0)
        .map((m) => `${m.role === 'user' ? 'You' : "Bappa's Assistant"}:\n${m.content}`)
        .join('\n\n---\n\n');
      await navigator.clipboard.writeText(transcript || conv.title);
      toast.success('Conversation copied');
    } catch {
      toast.error('Could not copy conversation.');
    }
  };

  const executeDeleteConversation = async () => {
    if (!deleteTargetConv || deletingConv) return;
    setDeletingConv(true);
    try {
      await api.deleteConversation(deleteTargetConv.id);
      if (activeConversationId === deleteTargetConv.id) {
        setActiveConversationId(null);
        setMessages([]);
      }
      setDeleteTargetConv(null);
      toast.success('Conversation deleted');
      await fetchConversations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete conversation.');
    } finally {
      setDeletingConv(false);
    }
  };

  const executeClearAllHistory = async () => {
    if (clearingAll) return;
    setClearingAll(true);
    try {
      await api.clearAllConversations(showArchived);
      setActiveConversationId(null);
      setMessages([]);
      setClearAllStep(0);
      toast.success('Chat history cleared');
      await fetchConversations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to clear history.');
    } finally {
      setClearingAll(false);
    }
  };

  const queueFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const remainingSlots = Math.max(0, 5 - queuedAttachments.length);
    if (remainingSlots === 0) {
      toast.info('You can attach up to 5 files per message.');
      return;
    }

    const toProcess = files.slice(0, remainingSlots);
    const added: QueuedAttachment[] = [];

    for (const file of toProcess) {
      const { kind, supported } = detectClientFileKind(file.name, file.type);
      const isImage = kind === 'image' || file.type.startsWith('image/');
      if (!isImage && file.size > MAX_FILE_BYTES) {
        toast.error(`"${file.name}" is larger than 4.2 MB.`);
        continue;
      }
      try {
        const dataUrl = isImage
          ? await compressImageToDataUrl(file, {
              maxDimension: 1400,
              quality: 0.82,
              maxOutputBytes: 1.8 * 1024 * 1024,
            })
          : await readFileAsDataUrl(file, MAX_FILE_BYTES);
        added.push({
          id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fileName: file.name,
          mimeType: isImage && dataUrl.startsWith('data:image/jpeg') ? 'image/jpeg' : file.type || 'application/octet-stream',
          sizeBytes: Math.round((dataUrl.length * 3) / 4),
          dataUrl,
          kind,
          supported,
        });
        if (!supported) {
          toast.info(
            `"${file.name}" is an unsupported format. Send it and Bappa will guide you on converting it to PDF, DOCX, XLSX, CSV, or JPG/PNG.`,
          );
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `Could not read "${file.name}".`);
      }
    }

    if (added.length > 0) {
      setOpen(true);
      setQueuedAttachments((prev) => [...prev, ...added]);
    }
  };

  const sendMessage = async (overridePrompt?: string) => {
    const trimmed = (overridePrompt ?? input).trim();
    const filesToSend = overridePrompt ? [] : queuedAttachments;
    if ((!trimmed && filesToSend.length === 0) || streaming || inFlightSubmitRef.current) return;

    inFlightSubmitRef.current = true;
    explicitStopRef.current = false;
    shouldAutoScrollRef.current = true;
    stopPolling();
    stopSpeechPlayback();
    setStreaming(true);
    setStreamingText('');
    setRequestPhase('processing');

    const requestId = generateClientRequestId();
    activeRequestIdRef.current = requestId;

    let convId = activeConversationId;
    const tempUserId = `temp-u-${Date.now()}`;
    const optimisticUserMsg: AiMessage = {
      id: tempUserId,
      conversationId: convId || 'pending',
      role: 'user',
      content:
        trimmed ||
        `Analyze and extract records from ${filesToSend.map((f) => f.fileName).join(', ')}`,
      attachments:
        filesToSend.length > 0
          ? filesToSend.map((f) => ({
              id: f.id,
              fileName: f.fileName,
              mimeType: f.mimeType,
              sizeBytes: f.sizeBytes,
              kind: f.kind,
              previewDataUrl: f.kind === 'image' ? f.dataUrl : undefined,
            }))
          : undefined,
      clientRequestId: requestId,
      status: 'complete',
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, optimisticUserMsg]);
    if (!overridePrompt) {
      setInput('');
      setQueuedAttachments([]);
    }

    let progressTimer: number | undefined;
    if (filesToSend.length > 0) {
      setUploadProgress({
        label: `Reading ${filesToSend.length} file${filesToSend.length > 1 ? 's' : ''} with Bappa...`,
        percent: 26,
      });
      progressTimer = window.setInterval(() => {
        setUploadProgress((prev) =>
          prev ? { ...prev, percent: Math.min(92, prev.percent + 8) } : null,
        );
      }, 420);
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    let handoffToPolling = false;

    try {
      if (!convId) {
        const created = await api.createConversation();
        convId = created.conversation.id;
        setActiveConversationId(convId);
        activeConvIdRef.current = convId;
        setConversations((prev) => [created.conversation, ...prev]);
      }
      registerDetachedRun(convId, requestId, controller);

      const streamOutcome = await streamBappaConversationMessage({
        url: `/api/ai/conversations/${convId}/messages`,
        signal: controller.signal,
        body: {
          message: trimmed,
          lang,
          requestId,
          targetYear: new Date().getFullYear(),
          attachments: filesToSend.map((f) => ({
            fileName: f.fileName,
            mimeType: f.mimeType,
            dataUrl: f.dataUrl,
            sizeBytes: f.sizeBytes,
          })),
        },
        onMeta: ({ conversation, userMessage }) => {
          setActiveConversationId(conversation.id);
          activeConvIdRef.current = conversation.id;
          setConversations((prev) => {
            const exists = prev.some((c) => c.id === conversation.id);
            if (!exists) return [conversation, ...prev];
            return prev
              .map((c) => (c.id === conversation.id ? { ...c, ...conversation } : c))
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          });
          if (userMessage) {
            const safeUserMsg = {
              ...userMessage,
              content: typeof userMessage.content === 'string' ? userMessage.content : '',
            };
            setMessages((prev) => {
              const hasReal = prev.some((m) => m.id === safeUserMsg.id);
              if (hasReal) return prev;
              return prev.map((m) => (m.id === tempUserId ? safeUserMsg : m));
            });
          }
        },
        onPending: ({ conversation }) => {
          handoffToPolling = true;
          pollConversationUntilSettled(conversation.id);
        },
        onDelta: (chunk) => {
          if (progressTimer) {
            window.clearInterval(progressTimer);
            progressTimer = undefined;
            setUploadProgress(null);
          }
          if (typeof chunk === 'string' && chunk) {
            setStreamingText((prev) => prev + chunk);
          }
        },
        onDone: ({ conversation, assistantMessage }) => {
          const safeAssistantMsg: AiMessage = {
            ...assistantMessage,
            content:
              typeof assistantMessage.content === 'string' && assistantMessage.content.trim()
                ? assistantMessage.content
                : lang === 'mr'
                  ? '🙏 खरं सांगायचं तर मला याचं उत्तर माहीत नाही. 🧡'
                  : "🙏 Honestly, I don't know the answer to that! 🧡",
          };
          const settledPhase: BappaRequestPhase =
            safeAssistantMsg.status === 'error'
              ? 'failed'
              : safeAssistantMsg.status === 'stopped'
                ? 'stopped'
                : 'completed';
          settleDetachedRun(conversation.id, settledPhase);
          setRequestPhase(settledPhase);
          setStreamingText('');
          setMessages((prev) => {
            if (prev.some((m) => m.id === safeAssistantMsg.id)) return prev;
            return [...prev, safeAssistantMsg];
          });
          if (!openRef.current && settledPhase === 'completed') {
            setUnreadCompleted(true);
          }
          setConversations((prev) =>
            prev
              .map((c) =>
                c.id === conversation.id
                  ? {
                      ...c,
                      ...conversation,
                      lastMessagePreview: safeAssistantMsg.content.slice(0, 90),
                    }
                  : c,
              )
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
          );
        },
      });

      // Stream ended early without `done` (e.g., mobile backgrounding / proxy disconnect) — keep polling server!
      if (!streamOutcome.receivedDone && convId && !explicitStopRef.current) {
        handoffToPolling = true;
        const syncNow = await syncConversationFromServer(convId);
        if (!syncNow.settled) {
          pollConversationUntilSettled(convId);
        } else {
          handoffToPolling = false;
        }
      }
    } catch (err) {
      const isClientAbort = (err as { name?: string })?.name === 'AbortError';
      const isValidationError = err instanceof ApiError && err.status >= 400 && err.status < 500;

      if (isClientAbort && explicitStopRef.current) {
        const partial = streamingTextRef.current.trim();
        if (partial) {
          setMessages((prev) => [
            ...prev,
            {
              id: `stopped-${Date.now()}`,
              conversationId: convId || 'stopped',
              role: 'assistant',
              content: partial,
              status: 'stopped',
              createdAt: new Date().toISOString(),
            },
          ]);
        }
        setStreamingText('');
      } else if (!isValidationError && convId && !explicitStopRef.current) {
        // Network/tab-switch interruption: server keeps processing, so sync & poll instead of showing a fake error!
        handoffToPolling = true;
        const syncNow = await syncConversationFromServer(convId);
        if (!syncNow.settled) {
          pollConversationUntilSettled(convId);
        } else {
          handoffToPolling = false;
        }
      } else {
        const msg = err instanceof Error ? err.message : 'Unable to reach Bappa Assistant.';
        if (convId) settleDetachedRun(convId, 'failed');
        setRequestPhase('failed');
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            conversationId: convId || 'error',
            role: 'assistant',
            content: msg,
            status: 'error',
            createdAt: new Date().toISOString(),
          },
        ]);
        setStreamingText('');
      }
    } finally {
      if (progressTimer) window.clearInterval(progressTimer);
      inFlightSubmitRef.current = false;
      abortControllerRef.current = null;
      if (!handoffToPolling) {
        setUploadProgress(null);
        setStreaming(false);
        activeRequestIdRef.current = null;
      }
      void fetchConversations();
    }
  };

  const handleRegenerate = async () => {
    if (!activeConversationId || streaming || inFlightSubmitRef.current) return;
    inFlightSubmitRef.current = true;
    explicitStopRef.current = false;
    shouldAutoScrollRef.current = true;
    stopPolling();
    stopSpeechPlayback();
    setStreaming(true);
    setStreamingText('');
    setRequestPhase('processing');

    const convId = activeConversationId;
    const requestId = generateClientRequestId();
    activeRequestIdRef.current = requestId;

    // Optimistically remove trailing assistant message
    setMessages((prev) => {
      if (prev.length > 0 && prev[prev.length - 1].role === 'assistant') {
        return prev.slice(0, -1);
      }
      return prev;
    });

    const controller = new AbortController();
    abortControllerRef.current = controller;
    registerDetachedRun(convId, requestId, controller);
    let handoffToPolling = false;

    try {
      const outcome = await streamBappaConversationMessage({
        url: `/api/ai/conversations/${convId}/regenerate`,
        signal: controller.signal,
        body: { lang, requestId },
        onDelta: (chunk) => setStreamingText((prev) => prev + chunk),
        onDone: ({ conversation, assistantMessage }) => {
          const settledPhase: BappaRequestPhase =
            assistantMessage.status === 'error'
              ? 'failed'
              : assistantMessage.status === 'stopped'
                ? 'stopped'
                : 'completed';
          settleDetachedRun(conversation.id, settledPhase);
          setRequestPhase(settledPhase);
          setStreamingText('');
          setMessages((prev) => {
            if (prev.some((m) => m.id === assistantMessage.id)) return prev;
            return [...prev, assistantMessage];
          });
          if (!openRef.current && settledPhase === 'completed') {
            setUnreadCompleted(true);
          }
          setConversations((prev) =>
            prev.map((c) => (c.id === conversation.id ? { ...c, ...conversation } : c)),
          );
        },
      });
      if (!outcome.receivedDone && !explicitStopRef.current) {
        handoffToPolling = true;
        const syncNow = await syncConversationFromServer(convId);
        if (!syncNow.settled) {
          pollConversationUntilSettled(convId);
        } else {
          handoffToPolling = false;
        }
      }
    } catch (err) {
      const isClientAbort = (err as { name?: string })?.name === 'AbortError';
      if (!isClientAbort && !explicitStopRef.current) {
        handoffToPolling = true;
        const syncNow = await syncConversationFromServer(convId);
        if (!syncNow.settled) {
          pollConversationUntilSettled(convId);
        } else {
          handoffToPolling = false;
          settleDetachedRun(convId, 'failed');
          setRequestPhase('failed');
          toast.error(err instanceof Error ? err.message : 'Could not regenerate response.');
        }
      }
      setStreamingText('');
    } finally {
      inFlightSubmitRef.current = false;
      abortControllerRef.current = null;
      if (!handoffToPolling) {
        setStreaming(false);
        activeRequestIdRef.current = null;
      }
    }
  };

  const handleStopGenerating = () => {
    explicitStopRef.current = true;
    stopPolling();
    const convId = activeConvIdRef.current;
    const reqId = convId
      ? abortDetachedRun(convId) || activeRequestIdRef.current || undefined
      : activeRequestIdRef.current || undefined;
    abortControllerRef.current?.abort();
    setStreaming(false);
    setRequestPhase('stopped');
    setUploadProgress(null);
    if (convId) {
      void api.stopConversationGeneration(convId, reqId).catch(() => {});
    }
  };

  const handleCopyMessage = async (msg: AiMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedMsgId(msg.id);
      window.setTimeout(() => setCopiedMsgId((curr) => (curr === msg.id ? null : curr)), 1800);
    } catch {
      toast.error('Failed to copy text.');
    }
  };

  const updateExtractedRecord = (
    messageId: string,
    recordId: string,
    updater: (row: AiExtractedRecordItem) => AiExtractedRecordItem,
  ) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId || !m.extractedRecords) return m;
        return {
          ...m,
          extractedRecords: m.extractedRecords.map((r) => (r.id === recordId ? updater(r) : r)),
        };
      }),
    );
  };

  // Opens strictly ONE single Confirm Pop Alert before committing extracted records
  const requestSingleConfirmSave = (msg: AiMessage) => {
    if (confirmAlert || confirmingSave) return;
    if (!currentUser || !snapshot) {
      toast.info('Please sign in to save records to the Mandal database.');
      onRequireAuth();
      return;
    }

    const records = msg.extractedRecords || [];
    const selected = records.filter((r) => r.approved && !r.imported);
    if (selected.length === 0) {
      toast.info('Select at least one valid record to save.');
      return;
    }

    // Validate every selected row with Smart Validation
    const invalidRows = selected.filter(
      (r) => validateExtractedRecord(r, lang).status !== 'valid',
    );
    if (invalidRows.length > 0) {
      toast.error(
        `Please fix ${invalidRows.length} invalid/incomplete row(s) or uncheck them before confirming.`,
      );
      return;
    }

    const sourceFileMap = new Map<string, number>();
    for (const r of selected) {
      if (r.sourceFileName) {
        sourceFileMap.set(r.sourceFileName, r.festivalYear);
      }
    }

    setConfirmAlert({
      messageId: msg.id,
      records: selected,
      sourceFiles: Array.from(sourceFileMap.entries()).map(([fileName, year]) => ({
        fileName,
        year,
      })),
    });
  };

  const executeConfirmedImport = async () => {
    if (!confirmAlert || confirmingSave) return;
    setConfirmingSave(true);
    try {
      const res = await api.commitAiImportedRecords({
        conversationId: activeConversationId || undefined,
        messageId: confirmAlert.messageId,
        archiveSourceFiles: archiveSourceFiles ? confirmAlert.sourceFiles : [],
        records: confirmAlert.records,
      });

      const savedIds = new Set(confirmAlert.records.map((r) => r.id));
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== confirmAlert.messageId || !m.extractedRecords) return m;
          return {
            ...m,
            importSummary: res.summary,
            extractedRecords: m.extractedRecords.map((r) =>
              savedIds.has(r.id) ? { ...r, imported: true } : r,
            ),
          };
        }),
      );

      setConfirmAlert(null);
      toast.success(res.summary || `Saved ${res.totalSaved} record(s) to Mandal ledger.`);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save selected records.');
    } finally {
      setConfirmingSave(false);
    }
  };

  const handleActionPlanDecision = async (
    msg: AiMessage,
    plan: AiActionPlan,
    decision: 'confirm' | 'cancel',
  ) => {
    if (executingPlanId) return;

    if (decision === 'confirm' && !currentUser) {
      toast.info('Please sign in with your committee account to confirm database changes.');
      onRequireAuth();
      return;
    }

    const convId = msg.conversationId || activeConversationId;
    if (!convId || convId === 'pending') {
      toast.error('Conversation context is missing. Please retry your request.');
      return;
    }

    setExecutingPlanId(plan.id);
    try {
      const res = await api.executeAiAction({
        conversationId: convId,
        messageId: msg.id,
        actionPlanId: plan.id,
        decision,
      });

      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== msg.id || !m.actionPlans) return m;
          return {
            ...m,
            actionPlans: m.actionPlans.map((p) => (p.id === plan.id ? res.plan : p)),
            importSummary:
              decision === 'confirm' && res.ok && plan.sourceFiles?.length
                ? res.summary
                : m.importSummary,
          };
        }),
      );

      if (decision === 'cancel') {
        toast.info(res.summary || 'Action cancelled. No changes were made.');
      } else if (res.ok && res.verified === true && (res.affectedCount ?? 0) > 0) {
        toast.success(res.summary || 'Database action completed and verified.');
        await onRefresh();
        try {
          const freshChat = await api.getConversationMessages(convId);
          setMessages(freshChat.messages);
        } catch {
          // Non-fatal: app snapshot is already refreshed
        }
      } else {
        toast.error(res.summary || 'Action could not be verified in the database.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to execute action.');
    } finally {
      setExecutingPlanId(null);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files?.length) {
      void queueFiles(e.dataTransfer.files);
    }
  };

  // Sidebar content reused for desktop panel & mobile slide-in drawer
  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-[#F4EBD9] dark:bg-[#171310] border-r border-[#E2D3BA] dark:border-stone-800">
      {/* Top: New Chat + Search */}
      <div className="p-3 space-y-2.5 border-b border-[#E2D3BA]/80 dark:border-stone-800 shrink-0">
        <button
          type="button"
          onClick={handleNewChat}
          className="w-full h-12 sm:h-10 rounded-xl bg-gradient-to-r from-saffron-600 to-orange-500 hover:from-saffron-700 hover:to-orange-600 text-white text-base sm:text-xs font-semibold flex items-center justify-center gap-2 shadow-xs hover:shadow-md transition-all cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
          New Chat
        </button>

        <div className="relative">
          <Search className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={historySearch}
            onChange={(e) => setHistorySearch(e.target.value)}
            placeholder="Search chats..."
            className="w-full h-12 sm:h-9 pl-9 sm:pl-8 pr-9 sm:pr-7 rounded-xl bg-[#FBF6EB] dark:bg-[#211C17] border border-[#DFD1B8] dark:border-stone-700 text-base sm:text-xs text-stone-800 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-saffron-500/35"
          />
          {historySearch && (
            <button
              type="button"
              onClick={() => setHistorySearch('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-stone-400 hover:text-stone-600 cursor-pointer"
            >
              <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            </button>
          )}
        </div>

        {/* Active / Archived Switch */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#EAE0CC] dark:bg-stone-900/90">
          <button
            type="button"
            onClick={() => setShowArchived(false)}
            className={cn(
              'min-h-[44px] sm:min-h-0 py-2 sm:py-1.5 text-[15px] sm:text-[11px] font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap',
              !showArchived
                ? 'bg-[#FBF6EB] dark:bg-[#26201A] text-stone-900 dark:text-stone-50 shadow-2xs'
                : 'text-stone-600 dark:text-stone-400 hover:text-stone-900',
            )}
          >
            Recent
          </button>
          <button
            type="button"
            onClick={() => setShowArchived(true)}
            className={cn(
              'min-h-[44px] sm:min-h-0 py-2 sm:py-1.5 text-[15px] sm:text-[11px] font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap',
              showArchived
                ? 'bg-[#FBF6EB] dark:bg-[#26201A] text-stone-900 dark:text-stone-50 shadow-2xs'
                : 'text-stone-600 dark:text-stone-400 hover:text-stone-900',
            )}
          >
            Archived{archivedCount > 0 ? ` (${archivedCount})` : ''}
          </button>
        </div>
      </div>

      {/* Chronological Conversation List */}
      <div className="flex-1 overflow-y-auto px-2 py-2.5 space-y-4">
        {loadingHistory && conversations.length === 0 ? (
          <div className="py-10 flex flex-col items-center justify-center text-stone-400 gap-2 text-[15px] sm:text-xs">
            <Loader2 className="w-5 h-5 sm:w-4 sm:h-4 animate-spin" />
            <span>Loading chats...</span>
          </div>
        ) : groupedConversations.length === 0 ? (
          <div className="px-3 py-8 text-center text-[15px] sm:text-xs text-stone-500 dark:text-stone-400 space-y-1.5">
            <p className="font-semibold text-stone-700 dark:text-stone-300">
              {showArchived ? 'No archived chats' : historySearch ? 'No matching chats' : 'No saved chats yet'}
            </p>
            <p className="text-sm sm:text-[11px] leading-relaxed">
              {showArchived
                ? 'Archived conversations appear here.'
                : 'Start chatting with Bappa and your history is saved automatically.'}
            </p>
          </div>
        ) : (
          groupedConversations.map((group) => (
            <div key={group.label} className="space-y-1">
              <p className="px-2.5 text-sm sm:text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                {group.label}
              </p>
              {group.items.map((conv) => {
                const isActive = conv.id === activeConversationId;
                const isRenaming = renamingConvId === conv.id;
                const menuOpen = menuOpenConvId === conv.id;

                return (
                  <div key={conv.id} className="relative">
                    {isRenaming ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleRenameSubmit(conv.id);
                        }}
                        className="flex items-center gap-1 px-2 py-1"
                      >
                        <input
                          autoFocus
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => void handleRenameSubmit(conv.id)}
                          maxLength={80}
                          className="flex-1 h-11 sm:h-8 px-2.5 sm:px-2 rounded-lg bg-white dark:bg-stone-900 border border-saffron-400 text-base sm:text-xs text-stone-900 dark:text-stone-100 focus:outline-none"
                        />
                      </form>
                    ) : (
                      <div
                        className={cn(
                          'group flex items-center gap-1.5 rounded-xl px-2.5 py-2.5 sm:py-2 transition-colors',
                          isActive
                            ? 'bg-[#FFE7CB] dark:bg-amber-900/35 text-[#66260B] dark:text-amber-100 font-medium'
                            : 'text-stone-700 dark:text-stone-300 hover:bg-[#ECE1CC] dark:hover:bg-stone-800/70',
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => void openConversation(conv.id)}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <p className="text-base sm:text-xs truncate leading-snug">{conv.title || 'New Chat'}</p>
                          <p className="text-sm sm:text-[10px] text-stone-500 dark:text-stone-400 truncate mt-0.5 tabular-nums">
                            {formatRelativeActivity(conv.updatedAt)}
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenuOpenConvId(menuOpen ? null : conv.id);
                          }}
                          aria-label={`Options for ${conv.title}`}
                          className={cn(
                            'h-10 w-10 sm:h-auto sm:w-auto sm:p-1.5 inline-flex items-center justify-center rounded-lg text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-black/5 dark:hover:bg-white/10 transition-opacity cursor-pointer shrink-0',
                            menuOpen || isActive ? 'opacity-100' : 'opacity-70 sm:opacity-0 sm:group-hover:opacity-100',
                          )}
                        >
                          <MoreHorizontal className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                      </div>
                    )}

                    {/* Three-dot Conversation Actions Menu */}
                    <AnimatePresence>
                      {menuOpen && (
                        <motion.div
                          initial={{ opacity: 0, scale: 0.95, y: -4 }}
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.96, y: -4 }}
                          transition={{ duration: 0.14 }}
                          className="absolute right-2 top-12 sm:top-10 z-30 w-52 sm:w-44 rounded-xl border border-[#DFD1B8] dark:border-stone-700 bg-[#FBF6EB] dark:bg-[#221D18] shadow-lg py-1 text-[15px] sm:text-xs"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setMenuOpenConvId(null);
                              setRenamingConvId(conv.id);
                              setRenameDraft(conv.title);
                            }}
                            className="w-full px-3.5 py-2.5 sm:px-3 sm:py-2 text-left flex items-center gap-2 text-stone-700 dark:text-stone-200 hover:bg-saffron-50 dark:hover:bg-stone-800 cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                            Rename Chat
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleArchiveToggle(conv)}
                            className="w-full px-3.5 py-2.5 sm:px-3 sm:py-2 text-left flex items-center gap-2 text-stone-700 dark:text-stone-200 hover:bg-saffron-50 dark:hover:bg-stone-800 cursor-pointer"
                          >
                            {conv.archivedAt ? (
                              <>
                                <ArchiveRestore className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                Restore Chat
                              </>
                            ) : (
                              <>
                                <Archive className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                Archive Chat
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyConversation(conv)}
                            className="w-full px-3.5 py-2.5 sm:px-3 sm:py-2 text-left flex items-center gap-2 text-stone-700 dark:text-stone-200 hover:bg-saffron-50 dark:hover:bg-stone-800 cursor-pointer"
                          >
                            <Copy className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                            Copy Conversation
                          </button>
                          <div className="my-1 border-t border-[#E6DAC4] dark:border-stone-800" />
                          <button
                            type="button"
                            onClick={() => {
                              setMenuOpenConvId(null);
                              setDeleteTargetConv(conv);
                            }}
                            className="w-full px-3.5 py-2.5 sm:px-3 sm:py-2 text-left flex items-center gap-2 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                            Delete Chat
                          </button>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>

      {/* Bottom: Clear All History */}
      {conversations.length > 0 && (
        <div className="p-2.5 border-t border-[#E2D3BA]/80 dark:border-stone-800 shrink-0">
          <button
            type="button"
            onClick={() => setClearAllStep(1)}
            className="w-full min-h-[48px] sm:min-h-0 py-2.5 sm:py-2 px-3 rounded-xl text-[15px] sm:text-[11px] font-medium text-stone-600 dark:text-stone-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50/70 dark:hover:bg-red-950/30 flex items-center justify-center gap-2 sm:gap-1.5 transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            Clear All {showArchived ? 'Archived' : 'History'}
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Hidden Multi-File & Camera Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ACCEPTED_FILE_EXTENSIONS}
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) void queueFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) void queueFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* 1. SINGLE Confirm Pop-Alert for Saving/Importing Extracted Records */}
      <AnimatePresence>
        {confirmAlert && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !confirmingSave) setConfirmAlert(null);
            }}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="bappa-confirm-import-title"
            className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-stone-950/60 backdrop-blur-[2px]"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="w-full max-w-md rounded-2xl border border-[#E5CFAF] dark:border-stone-700 bg-[#FBF6EB] dark:bg-[#1B1714] shadow-2xl overflow-hidden"
            >
              <div className="h-1.5 festive-hairline" />
              <div className="p-5 space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-saffron-100 dark:bg-saffron-600/20 text-saffron-700 dark:text-amber-400 flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3
                      id="bappa-confirm-import-title"
                      className="text-[20px] sm:text-base font-bold text-stone-900 dark:text-stone-50 leading-snug"
                    >
                      Confirm Saving {confirmAlert.records.length} Record
                      {confirmAlert.records.length > 1 ? 's' : ''}
                    </h3>
                    <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 mt-1 leading-relaxed">
                      New entries will be added cleanly to the Mangalmurti Mandal database without
                      overwriting existing records.
                    </p>
                  </div>
                </div>

                <div className="rounded-xl bg-[#F3EBDC] dark:bg-[#120F0D] border border-[#E2D3BA] dark:border-stone-800 p-3.5 space-y-2 text-[15px] sm:text-xs">
                  {confirmAlert.records.slice(0, 6).map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-2">
                      <span className="truncate text-stone-800 dark:text-stone-200">
                        <strong className="uppercase text-xs sm:text-[10px] text-saffron-700 dark:text-amber-400 mr-1.5">
                          {r.module}
                        </strong>
                        {r.personOrVendor || r.title} ({r.festivalYear})
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                        {r.amount > 0 ? formatINR(r.amount) : formatDate(r.date)}
                      </span>
                    </div>
                  ))}
                  {confirmAlert.records.length > 6 && (
                    <p className="text-sm sm:text-[11px] text-stone-500 pt-1 border-t border-[#E2D3BA] dark:border-stone-800">
                      + {confirmAlert.records.length - 6} more approved records
                    </p>
                  )}
                </div>

                {confirmAlert.sourceFiles.length > 0 && (
                  <label className="flex items-center gap-2.5 text-[15px] sm:text-xs text-stone-700 dark:text-stone-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={archiveSourceFiles}
                      onChange={(e) => setArchiveSourceFiles(e.target.checked)}
                      className="w-5 h-5 sm:w-4 sm:h-4 rounded border-stone-300 accent-saffron-600 shrink-0"
                    />
                    Also log source file in Mandal Documents archive
                  </label>
                )}

                <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-1">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={confirmingSave}
                    onClick={() => setConfirmAlert(null)}
                    className="w-full sm:w-auto"
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    disabled={confirmingSave}
                    onClick={() => void executeConfirmedImport()}
                    className="w-full sm:w-auto"
                  >
                    {confirmingSave ? (
                      <Loader2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    )}
                    {confirmingSave ? 'Saving...' : 'Confirm & Save'}
                  </Button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 2. Delete Single Conversation Confirmation Dialog (Exact Required Wording) */}
      <AnimatePresence>
        {deleteTargetConv && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !deletingConv) setDeleteTargetConv(null);
            }}
            role="alertdialog"
            aria-modal="true"
            className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-stone-950/60 backdrop-blur-[2px]"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 6 }}
              className="w-full max-w-sm rounded-2xl border border-[#DFD1B8] dark:border-stone-700 bg-[#FBF6EB] dark:bg-[#1B1714] p-5 shadow-2xl space-y-4"
            >
              <div className="space-y-1.5">
                <h3 className="text-[20px] sm:text-base font-bold text-stone-900 dark:text-stone-50">
                  Delete Chat
                </h3>
                <p className="text-base sm:text-xs leading-relaxed text-stone-600 dark:text-stone-300">
                  Are you sure you want to delete this conversation? Its messages and associated
                  chat attachments will be permanently removed.
                </p>
              </div>
              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={deletingConv}
                  onClick={() => setDeleteTargetConv(null)}
                  className="w-full sm:w-auto"
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={deletingConv}
                  onClick={() => void executeDeleteConversation()}
                  className="w-full sm:w-auto"
                >
                  {deletingConv ? <Loader2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 animate-spin" /> : null}
                  Delete
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 3. Clear All History Two-Step Confirmation Dialog */}
      <AnimatePresence>
        {clearAllStep > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !clearingAll) setClearAllStep(0);
            }}
            role="alertdialog"
            aria-modal="true"
            className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-stone-950/60 backdrop-blur-[2px]"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 6 }}
              className="w-full max-w-sm rounded-2xl border border-[#DFD1B8] dark:border-stone-700 bg-[#FBF6EB] dark:bg-[#1B1714] p-5 shadow-2xl space-y-4"
            >
              <div className="space-y-1.5">
                <h3 className="text-[20px] sm:text-base font-bold text-stone-900 dark:text-stone-50">
                  {clearAllStep === 1 ? 'Clear All Chat History?' : 'Final Confirmation'}
                </h3>
                <p className="text-base sm:text-xs leading-relaxed text-stone-600 dark:text-stone-300">
                  {clearAllStep === 1
                    ? 'This will permanently remove all conversations in this list along with their messages and chat attachments. Mandal ledger records will not be affected.'
                    : 'Please confirm once more — deleted chat history cannot be recovered.'}
                </p>
              </div>
              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={clearingAll}
                  onClick={() => setClearAllStep(0)}
                >
                  Cancel
                </Button>
                {clearAllStep === 1 ? (
                  <Button variant="destructive" size="sm" onClick={() => setClearAllStep(2)}>
                    Continue
                  </Button>
                ) : (
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={clearingAll}
                    onClick={() => void executeClearAllHistory()}
                  >
                    {clearingAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    Delete All
                  </Button>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 4. ChatGPT-Style Sliding Bappa's Assistant Panel */}
      <AnimatePresence>
        {open && (
          <motion.section
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
            onDragEnter={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) setDragActive(false);
            }}
            onDrop={handleDrop}
            aria-label="Bappa's Assistant"
            className={cn(
              'fixed z-50 flex flex-col overflow-hidden bg-[#FBF6EB] dark:bg-[#1B1714] border border-[#E2CFAF] dark:border-stone-700 shadow-2xl transition-[width,height] duration-200',
              expanded
                ? 'inset-0 sm:inset-4 rounded-none sm:rounded-3xl'
                : 'inset-0 sm:inset-auto sm:bottom-24 sm:right-6 w-full sm:w-[min(860px,calc(100vw-3rem))] h-[100dvh] sm:h-[min(680px,calc(100dvh-132px))] rounded-none sm:rounded-3xl',
            )}
          >
            {/* Top Header Bar */}
            <header className="bg-gradient-to-r from-[#EA580C] via-[#F97316] to-[#F59E0B] px-2.5 sm:px-4 py-2.5 pt-safe text-white flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1 sm:gap-2 min-w-0">
                {/* Mobile Back button -> explicit user minimize/close */}
                <button
                  type="button"
                  onClick={closeChatExplicitly}
                  aria-label="Back and minimize chat"
                  title="Back / Minimize"
                  className="sm:hidden h-12 w-12 inline-flex items-center justify-center rounded-xl hover:bg-white/20 active:bg-white/25 transition-colors cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-6 h-6" />
                </button>

                {/* Sidebar toggle (mobile drawer / desktop collapse) */}
                <button
                  type="button"
                  onClick={() => {
                    if (window.innerWidth < 768) {
                      setMobileSidebarOpen((v) => !v);
                    } else {
                      setSidebarOpen((v) => !v);
                    }
                  }}
                  aria-label="Toggle chat history sidebar"
                  title="Chat History"
                  className="h-12 w-12 sm:h-9 sm:w-9 inline-flex items-center justify-center rounded-xl hover:bg-white/20 active:bg-white/25 transition-colors cursor-pointer shrink-0"
                >
                  <PanelLeft className="w-5 h-5 sm:w-4 sm:h-4" />
                </button>

                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 sm:w-9 sm:h-9 rounded-full bg-[#FFF7EC] ring-2 ring-white/50 flex items-center justify-center shrink-0 overflow-hidden shadow-xs">
                    <CuteBappaMascot size="md" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-[18px] sm:text-sm font-bold leading-tight truncate">
                      Bappa&apos;s Assistant
                    </h2>
                    <p className="text-[13px] sm:text-[11px] text-orange-50/95 truncate flex items-center gap-1.5">
                      {requestPhase === 'processing' || streaming ? (
                        <>
                          <span className="inline-block w-2 h-2 rounded-full bg-amber-200 animate-pulse shrink-0" />
                          <span>Processing response…</span>
                        </>
                      ) : requestPhase === 'failed' ? (
                        <>
                          <span className="inline-block w-2 h-2 rounded-full bg-red-200 shrink-0" />
                          <span>Failed — tap Retry below</span>
                        </>
                      ) : requestPhase === 'completed' ? (
                        <>
                          <span className="inline-block w-2 h-2 rounded-full bg-emerald-200 shrink-0" />
                          <span>
                            {activeConversation?.title && activeConversation.title !== 'New Chat'
                              ? `Completed · ${activeConversation.title}`
                              : 'Completed'}
                          </span>
                        </>
                      ) : activeConversation?.title && activeConversation.title !== 'New Chat' ? (
                        <span>{activeConversation.title}</span>
                      ) : (
                        <span>Mangalmurti Mandal Helper · Marathi, Hindi &amp; English</span>
                      )}
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                {/* Voice playback language selector */}
                <select
                  aria-label="Voice response language"
                  title="Voice playback language"
                  value={voiceOutputLang}
                  onChange={(e) => setVoiceOutputLang(e.target.value as VoiceLangCode)}
                  className="hidden sm:block h-8 rounded-lg bg-white/18 hover:bg-white/25 text-white text-[11px] font-medium px-2 focus:outline-none cursor-pointer"
                >
                  <option value="auto" className="text-stone-900">
                    Voice: Auto
                  </option>
                  <option value="mr-IN" className="text-stone-900">
                    मराठी
                  </option>
                  <option value="hi-IN" className="text-stone-900">
                    हिन्दी
                  </option>
                  <option value="en-IN" className="text-stone-900">
                    English
                  </option>
                </select>

                <button
                  type="button"
                  onClick={handleNewChat}
                  aria-label="Start new conversation"
                  title="New Chat"
                  className="h-12 w-12 sm:h-9 sm:w-9 inline-flex items-center justify-center rounded-xl hover:bg-white/20 active:bg-white/25 transition-colors cursor-pointer"
                >
                  <Plus className="w-5 h-5 sm:w-4 sm:h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setExpanded((e) => !e)}
                  aria-label={expanded ? 'Restore window size' : 'Expand assistant'}
                  title={expanded ? 'Compact view' : 'Expand view'}
                  className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-xl hover:bg-white/20 transition-colors cursor-pointer"
                >
                  {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>

                <button
                  type="button"
                  onClick={closeChatExplicitly}
                  aria-label="Close Bappa Assistant"
                  title="Close"
                  className="h-12 w-12 sm:h-9 sm:w-9 inline-flex items-center justify-center rounded-xl hover:bg-white/20 active:bg-white/25 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5 sm:w-4 sm:h-4" />
                </button>
              </div>
            </header>

            {/* Body: Collapsible Left History Sidebar + Main ChatGPT Workspace */}
            <div className="relative flex flex-1 min-h-0 overflow-hidden">
              {/* Desktop Collapsible Left Sidebar */}
              <AnimatePresence initial={false}>
                {sidebarOpen && (
                  <motion.aside
                    initial={{ width: 0, opacity: 0 }}
                    animate={{ width: 248, opacity: 1 }}
                    exit={{ width: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                    className="hidden md:block shrink-0 h-full overflow-hidden"
                  >
                    <div className="w-[248px] h-full">{renderSidebarContent()}</div>
                  </motion.aside>
                )}
              </AnimatePresence>

              {/* Mobile Slide-In Sidebar Drawer */}
              <AnimatePresence>
                {mobileSidebarOpen && (
                  <>
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      onClick={() => setMobileSidebarOpen(false)}
                      className="md:hidden absolute inset-0 z-30 bg-stone-950/45 backdrop-blur-[1px]"
                    />
                    <motion.aside
                      initial={{ x: '-100%' }}
                      animate={{ x: 0 }}
                      exit={{ x: '-100%' }}
                      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                      className="md:hidden absolute inset-y-0 left-0 z-40 w-[270px] max-w-[82%] shadow-2xl"
                    >
                      {renderSidebarContent()}
                    </motion.aside>
                  </>
                )}
              </AnimatePresence>

              {/* Main Conversation Workspace */}
              <div className="relative flex-1 flex flex-col min-w-0 min-h-0 bg-[#F7F0E3] dark:bg-[#14110E]">
                {/* Drag & Drop File Overlay */}
                <AnimatePresence>
                  {dragActive && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="absolute inset-0 z-30 bg-saffron-600/92 backdrop-blur-xs flex flex-col items-center justify-center text-white p-6 text-center pointer-events-none"
                    >
                      <div className="w-14 h-14 rounded-2xl bg-white/20 flex items-center justify-center mb-3">
                        <Upload className="w-7 h-7" />
                      </div>
                      <p className="text-base font-semibold">Drop files for Bappa to read</p>
                      <p className="text-xs text-orange-100 mt-1">
                        PDF, Word (.docx), Excel (.xlsx/.xls), CSV, or Bill/Register photos
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Outer Scrollable Timeline — Individual text cards NEVER scroll */}
                <div
                  ref={timelineRef}
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                    shouldAutoScrollRef.current = distFromBottom < 120;
                    if (activeConvIdRef.current) {
                      savePersistedScrollTop(activeConvIdRef.current, el.scrollTop);
                    }
                  }}
                  onClick={() => menuOpenConvId && setMenuOpenConvId(null)}
                  className="flex-1 overflow-y-auto touch-scroll px-3.5 sm:px-5 py-4 flex flex-col gap-4"
                >
                  {loadingMessages ? (
                    <div className="my-auto py-12 flex flex-col items-center justify-center gap-2 text-stone-500 text-xs">
                      <Loader2 className="w-5 h-5 animate-spin text-saffron-600" />
                      <span>Loading conversation...</span>
                    </div>
                  ) : messages.length === 0 && !streaming ? (
                    <BappaWelcomeHero
                      canEdit={currentUser?.role === 'Super Admin'}
                      onSelectPrompt={(prompt) => void sendMessage(prompt)}
                    />
                  ) : (
                    <>
                      {messages.map((msg, msgIdx) => {
                        const isUser = msg.role === 'user';
                        const isLastAssistant =
                          !isUser &&
                          msgIdx === messages.length - 1 &&
                          !streaming;
                        const isSpeakingThis = speakingMsgId === msg.id;

                        return (
                          <motion.div
                            key={msg.id}
                            initial={{ opacity: 0, y: 10, scale: 0.985 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                            className={cn(
                              'flex flex-col gap-2',
                              isUser ? 'items-end' : 'items-start',
                            )}
                          >
                            <div
                              className={cn(
                                'flex items-start gap-2.5 max-w-[95%] sm:max-w-[88%]',
                                isUser ? 'flex-row-reverse' : 'flex-row',
                              )}
                            >
                              {!isUser && (
                                <div className="w-8 h-8 rounded-full bg-[#FFF4E3] dark:bg-amber-950/60 border border-[#F0C698] dark:border-amber-800/60 flex items-center justify-center shrink-0 mt-0.5 shadow-2xs">
                                  <CuteBappaMascot size="sm" />
                                </div>
                              )}

                              <div className="flex flex-col gap-1.5 min-w-0">
                                {/* User Attachments Preview inside Message */}
                                {msg.attachments && msg.attachments.length > 0 && (
                                  <div
                                    className={cn(
                                      'flex flex-wrap gap-1.5',
                                      isUser ? 'justify-end' : 'justify-start',
                                    )}
                                  >
                                    {msg.attachments.map((att) => (
                                      <div
                                        key={att.id}
                                        className="flex items-center gap-2 rounded-xl border border-[#E5D3B8] dark:border-stone-700 bg-[#FBF6EB] dark:bg-[#221C17] px-2.5 py-1.5 text-[11px] text-stone-700 dark:text-stone-200 max-w-[240px]"
                                      >
                                        {att.previewDataUrl ? (
                                          <img
                                            src={att.previewDataUrl}
                                            alt={att.fileName}
                                            referrerPolicy="no-referrer"
                                            className="w-7 h-7 rounded-md object-cover shrink-0"
                                          />
                                        ) : att.kind === 'excel' || att.kind === 'csv' ? (
                                          <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                                        ) : (
                                          <FileText className="w-4 h-4 text-saffron-600 shrink-0" />
                                        )}
                                        <span className="truncate font-medium">{att.fileName}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {/* Chat Text Card — Strictly overflow-visible, NO internal scrollbars */}
                                <div
                                  className={cn(
                                    'rounded-2xl px-4 py-3.5 sm:py-3 text-base sm:text-sm leading-relaxed whitespace-pre-wrap break-words overflow-visible',
                                    isUser
                                      ? 'bg-gradient-to-br from-saffron-600 to-orange-500 text-white rounded-tr-xs shadow-xs'
                                      : msg.status === 'error'
                                        ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900 rounded-tl-xs'
                                        : 'bg-[#FBF6EB] dark:bg-[#1E1A16] text-stone-800 dark:text-stone-100 border border-[#E5D6BD] dark:border-stone-800 rounded-tl-xs shadow-2xs',
                                  )}
                                >
                                  {msg.content}
                                </div>

                                {/* Verified DB Sources + Navigation Button + Message Action Controls */}
                                {!isUser && msg.status !== 'error' && (
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1 text-sm sm:text-[11px] text-stone-500 dark:text-stone-400">
                                    <span className="tabular-nums">
                                      {formatMessageTime(msg.createdAt)}
                                    </span>

                                    {msg.verifiedSources && msg.verifiedSources.length > 0 && (
                                      <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                                        · Verified: {msg.verifiedSources.join(' · ')}
                                      </span>
                                    )}

                                    <div className="flex flex-wrap items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => void handleCopyMessage(msg)}
                                        className="inline-flex items-center gap-1.5 sm:gap-1 min-h-[38px] sm:min-h-0 px-2.5 py-1 sm:px-1.5 sm:py-0.5 rounded-md hover:bg-black/5 dark:hover:bg-white/10 hover:text-stone-800 dark:hover:text-stone-100 transition-colors cursor-pointer"
                                        title="Copy response"
                                      >
                                        {copiedMsgId === msg.id ? (
                                          <Check className="w-4 h-4 sm:w-3 sm:h-3 text-emerald-600" />
                                        ) : (
                                          <Copy className="w-4 h-4 sm:w-3 sm:h-3" />
                                        )}
                                        <span>{copiedMsgId === msg.id ? 'Copied' : 'Copy'}</span>
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() => handleToggleSpeech(msg)}
                                        className="inline-flex items-center gap-1.5 sm:gap-1 min-h-[38px] sm:min-h-0 px-2.5 py-1 sm:px-1.5 sm:py-0.5 rounded-md hover:bg-black/5 dark:hover:bg-white/10 hover:text-stone-800 dark:hover:text-stone-100 transition-colors cursor-pointer"
                                        title={
                                          isSpeakingThis
                                            ? speechPaused
                                              ? 'Resume voice'
                                              : 'Pause voice'
                                            : 'Listen to response'
                                        }
                                      >
                                        {isSpeakingThis ? (
                                          speechPaused ? (
                                            <Play className="w-4 h-4 sm:w-3 sm:h-3 text-saffron-600" />
                                          ) : (
                                            <Pause className="w-4 h-4 sm:w-3 sm:h-3 text-saffron-600" />
                                          )
                                        ) : (
                                          <Volume2 className="w-4 h-4 sm:w-3 sm:h-3" />
                                        )}
                                        <span>
                                          {isSpeakingThis
                                            ? speechPaused
                                              ? 'Resume'
                                              : 'Pause'
                                            : 'Listen'}
                                        </span>
                                      </button>

                                      {isSpeakingThis && (
                                        <button
                                          type="button"
                                          onClick={stopSpeechPlayback}
                                          className="inline-flex items-center gap-1.5 sm:gap-1 min-h-[38px] sm:min-h-0 px-2.5 py-1 sm:px-1.5 sm:py-0.5 rounded-md text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                          title="Stop voice"
                                        >
                                          <Square className="w-3.5 h-3.5 sm:w-2.5 sm:h-2.5 fill-current" />
                                          <span>Stop</span>
                                        </button>
                                      )}

                                      {isLastAssistant && activeConversationId && (
                                        <button
                                          type="button"
                                          onClick={() => void handleRegenerate()}
                                          className="inline-flex items-center gap-1.5 sm:gap-1 min-h-[38px] sm:min-h-0 px-2.5 py-1 sm:px-1.5 sm:py-0.5 rounded-md hover:bg-black/5 dark:hover:bg-white/10 hover:text-stone-800 dark:hover:text-stone-100 transition-colors cursor-pointer"
                                          title="Regenerate response"
                                        >
                                          <RefreshCw className="w-4 h-4 sm:w-3 sm:h-3" />
                                          <span>Regenerate</span>
                                        </button>
                                      )}
                                    </div>

                                    {msg.navigateTo &&
                                      !msg.actionPlans?.length &&
                                      !msg.selectionPrompt &&
                                      !msg.authRequired && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            handleNavigateFromChat(msg.navigateTo!);
                                          }}
                                          className="inline-flex items-center gap-1 min-h-[38px] sm:min-h-0 font-semibold text-saffron-700 dark:text-amber-400 hover:underline cursor-pointer"
                                        >
                                          Open {SECTION_LABELS[msg.navigateTo]}
                                          <ArrowUpRight className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                        </button>
                                      )}
                                  </div>
                                )}

                                {/* Retry action for real failed assistant messages */}
                                {!isUser && msg.status === 'error' && (
                                  <div className="flex flex-wrap items-center gap-2 px-1 text-sm sm:text-[11px]">
                                    <span className="text-red-600 dark:text-red-400 font-medium">
                                      Request failed
                                    </span>
                                    <button
                                      type="button"
                                      disabled={streaming}
                                      onClick={() => {
                                        const prevUser = [...messages.slice(0, msgIdx)]
                                          .reverse()
                                          .find((m) => m.role === 'user');
                                        if (prevUser?.content) {
                                          void sendMessage(prevUser.content);
                                        }
                                      }}
                                      className="inline-flex items-center gap-1 min-h-[38px] sm:min-h-0 px-2.5 py-1 sm:px-2 sm:py-0.5 rounded-md border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 font-semibold transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                      <RefreshCw className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                                      <span>Retry</span>
                                    </button>
                                  </div>
                                )}

                                {isUser && (
                                  <span className="text-xs sm:text-[10px] text-stone-400 text-right px-1 tabular-nums">
                                    {formatMessageTime(msg.createdAt)}
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Sign-In Required Instruction Card (when guest asks to Add / Update / Delete) */}
                            {!isUser && msg.authRequired && !currentUser && (
                              <div className="w-full rounded-2xl border border-saffron-300 dark:border-amber-700/70 bg-[#FFF7EA] dark:bg-amber-950/25 p-4 shadow-xs space-y-3 overflow-visible">
                                <div className="flex items-start gap-2.5">
                                  <div className="w-9 h-9 sm:w-8 sm:h-8 rounded-xl bg-saffron-100 dark:bg-amber-900/60 text-saffron-700 dark:text-amber-300 flex items-center justify-center shrink-0 mt-0.5">
                                    <Lock className="w-5 h-5 sm:w-4 sm:h-4" />
                                  </div>
                                  <div className="min-w-0 flex-1 space-y-1.5">
                                    <p className="text-[17px] sm:text-[13px] font-bold text-stone-900 dark:text-stone-50">
                                      Sign In Required · साइन इन आवश्यक आहे
                                    </p>
                                    <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-300 leading-relaxed">
                                      1. Click <strong>Sign In Now</strong> below and enter your committee email &amp; password.
                                      <br />
                                      2. <strong>Forgot password?</strong> Click <strong>Reset Password (OTP)</strong> to get a 6-digit OTP on your registered mobile number.
                                      <br />
                                      3. Once signed in, send your add, update, or delete command again.
                                    </p>
                                  </div>
                                </div>
                                <div className="flex flex-col sm:flex-row sm:justify-end gap-2 pt-1">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => onRequireAuth('reset')}
                                    className="px-4 sm:px-3.5 justify-center bg-white dark:bg-[#1B1714]"
                                  >
                                    <KeyRound className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                    Reset Password (OTP)
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    onClick={() => onRequireAuth('login')}
                                    className="px-4 justify-center"
                                  >
                                    <Lock className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                    Sign In Now · साइन इन करा
                                  </Button>
                                </div>
                              </div>
                            )}

                            {/* Multi-Record Disambiguation Selection Card (when multiple records match Delete/Update) */}
                            {!isUser &&
                              msg.selectionPrompt &&
                              msg.selectionPrompt.options.length > 0 && (
                                <div className="w-full rounded-2xl border border-amber-300 dark:border-amber-700/70 bg-[#FFF9EE] dark:bg-[#1E1A16] p-4 shadow-xs space-y-2.5 overflow-visible">
                                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-black/10 dark:border-white/10">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <div className="w-8 h-8 sm:w-7 sm:h-7 rounded-lg bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                                        <Search className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                      </div>
                                      <div className="min-w-0">
                                        <p className="text-[17px] sm:text-[13px] font-bold text-stone-900 dark:text-stone-50 leading-snug">
                                          Select the exact {msg.selectionPrompt.module} to{' '}
                                          {msg.selectionPrompt.operation}
                                        </p>
                                        <p className="text-sm sm:text-[11px] text-stone-500 dark:text-stone-400">
                                          {msg.selectionPrompt.totalMatched} matching database record
                                          {msg.selectionPrompt.totalMatched === 1 ? '' : 's'} found
                                        </p>
                                      </div>
                                    </div>
                                  </div>

                                  <div className="space-y-2">
                                    {msg.selectionPrompt.options.map((opt) => (
                                      <div
                                        key={opt.id}
                                        className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#E5D3B8] dark:border-stone-700 bg-white/85 dark:bg-[#161310] px-3.5 py-2.5 sm:px-3 sm:py-2"
                                      >
                                        <div className="min-w-0 flex-1">
                                          <p className="text-base sm:text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                                            {opt.label}
                                          </p>
                                          <p className="text-sm sm:text-[11px] text-stone-500 dark:text-stone-400 truncate">
                                            {opt.sublabel}
                                          </p>
                                        </div>
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant={
                                            msg.selectionPrompt?.operation === 'delete'
                                              ? 'outline'
                                              : 'secondary'
                                          }
                                          disabled={streaming}
                                          onClick={() => void sendMessage(opt.selectPrompt)}
                                          className={cn(
                                            'sm:h-8 px-4 sm:px-3 sm:text-[11px] shrink-0',
                                            msg.selectionPrompt?.operation === 'delete' &&
                                              'border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/40',
                                          )}
                                        >
                                          {msg.selectionPrompt?.operation === 'delete' ? (
                                            <Trash2 className="w-4 h-4 sm:w-3 sm:h-3" />
                                          ) : (
                                            <Edit3 className="w-4 h-4 sm:w-3 sm:h-3" />
                                          )}
                                          Select
                                        </Button>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                            {/* Automatic CRUD & File Action Plan Confirmation Cards (ZERO inner scrollbars) */}
                            {msg.actionPlans && msg.actionPlans.length > 0 && (
                              <div className="w-full space-y-3 overflow-visible">
                                {msg.actionPlans.map((plan) => {
                                  const isBusy = executingPlanId === plan.id;
                                  const isPending = plan.status === 'pending';
                                  const isExecuted = plan.status === 'executed';
                                  const isCancelled = plan.status === 'cancelled';
                                  const isFailed = plan.status === 'failed';
                                  const opLabel =
                                    plan.operation === 'create'
                                      ? 'Create Record'
                                      : plan.operation === 'update'
                                        ? 'Update Record'
                                        : plan.operation === 'bulk_update'
                                          ? 'Bulk Update'
                                          : plan.operation === 'delete'
                                            ? 'Delete Record'
                                            : 'Bulk Delete';
                                  const confirmLabel =
                                    plan.operation === 'create'
                                      ? plan.affectedCount > 1
                                        ? `Confirm & Add (${plan.affectedCount})`
                                        : 'Confirm & Add'
                                      : plan.operation === 'update' || plan.operation === 'bulk_update'
                                        ? plan.affectedCount > 1
                                          ? `Confirm Update (${plan.affectedCount})`
                                          : 'Confirm Update'
                                        : plan.affectedCount > 1
                                          ? `Confirm Delete (${plan.affectedCount})`
                                          : 'Confirm Delete';
                                  const remainingCount = Math.max(
                                    0,
                                    plan.affectedCount - plan.targets.length,
                                  );

                                  return (
                                    <div
                                      key={plan.id}
                                      className={cn(
                                        'w-full rounded-2xl border p-3.5 sm:p-4 shadow-xs space-y-3 overflow-visible transition-colors',
                                        isExecuted
                                          ? 'border-emerald-300 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/20'
                                          : isCancelled
                                            ? 'border-stone-300 dark:border-stone-700 bg-stone-100/70 dark:bg-stone-900/50'
                                            : plan.isDestructive || isFailed
                                              ? 'border-red-300 dark:border-red-800/70 bg-red-50/60 dark:bg-red-950/25'
                                              : plan.operation === 'update' ||
                                                  plan.operation === 'bulk_update'
                                                ? 'border-amber-300 dark:border-amber-700/70 bg-[#FFF8EB] dark:bg-amber-950/20'
                                                : 'border-[#E5C69A] dark:border-amber-800/60 bg-[#FBF6EB] dark:bg-[#1E1A16]',
                                      )}
                                    >
                                      {/* Header */}
                                      <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-black/10 dark:border-white/10">
                                        <div className="flex items-start gap-2.5 min-w-0">
                                          <div
                                            className={cn(
                                              'w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5',
                                              isExecuted
                                                ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300'
                                                : isCancelled
                                                  ? 'bg-stone-200 dark:bg-stone-800 text-stone-600 dark:text-stone-300'
                                                  : plan.isDestructive || isFailed
                                                    ? 'bg-red-100 dark:bg-red-900/60 text-red-600 dark:text-red-300'
                                                    : 'bg-saffron-100 dark:bg-amber-900/50 text-saffron-700 dark:text-amber-300',
                                            )}
                                          >
                                            {isExecuted ? (
                                              <CheckCircle2 className="w-4 h-4" />
                                            ) : isCancelled ? (
                                              <XCircle className="w-4 h-4" />
                                            ) : plan.isDestructive || isFailed ? (
                                              <AlertTriangle className="w-4 h-4" />
                                            ) : (
                                              <Database className="w-4 h-4" />
                                            )}
                                          </div>
                                          <div className="min-w-0">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                              <span
                                                className={cn(
                                                  'text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-md',
                                                  plan.isDestructive
                                                    ? 'bg-red-100 dark:bg-red-900/50 text-red-700 dark:text-red-300'
                                                    : plan.operation === 'update' ||
                                                        plan.operation === 'bulk_update'
                                                      ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300'
                                                      : 'bg-saffron-100 dark:bg-amber-900/50 text-saffron-800 dark:text-amber-200',
                                                )}
                                              >
                                                {opLabel}
                                              </span>
                                              <span className="text-sm sm:text-[11px] font-mono font-semibold text-stone-600 dark:text-stone-300 tabular-nums">
                                                {plan.affectedCount}{' '}
                                                {plan.affectedCount === 1 ? 'record' : 'records'}
                                              </span>
                                            </div>
                                            <p className="text-[17px] sm:text-[13px] font-bold text-stone-900 dark:text-stone-50 mt-1 sm:mt-0.5 leading-snug">
                                              {plan.title}
                                            </p>
                                            {plan.criteriaSummary && (
                                              <p className="text-sm sm:text-[11px] text-stone-600 dark:text-stone-400 mt-0.5">
                                                Scope: {plan.criteriaSummary}
                                              </p>
                                            )}
                                          </div>
                                        </div>
                                      </div>

                                      {/* Warning / Summary Message */}
                                      {plan.warningMessage && isPending && (
                                        <p
                                          className={cn(
                                            'text-[15px] sm:text-xs leading-relaxed rounded-xl px-3.5 py-2.5 sm:px-3 sm:py-2 border',
                                            plan.isDestructive
                                              ? 'bg-red-100/70 dark:bg-red-950/50 border-red-200 dark:border-red-900/60 text-red-800 dark:text-red-200 font-medium'
                                              : 'bg-white/70 dark:bg-black/20 border-black/5 dark:border-white/10 text-stone-700 dark:text-stone-200',
                                          )}
                                        >
                                          {plan.warningMessage}
                                        </p>
                                      )}

                                      {/* Source Files Info */}
                                      {plan.sourceFiles && plan.sourceFiles.length > 0 && (
                                        <div className="flex flex-wrap items-center gap-1.5 text-sm sm:text-[11px] text-stone-600 dark:text-stone-300">
                                          <FileSpreadsheet className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-saffron-600 shrink-0" />
                                          <span className="font-medium">Source:</span>
                                          {plan.sourceFiles.map((sf, idx) => (
                                            <span
                                              key={`${sf.fileName}-${idx}`}
                                              className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-stone-800 border border-black/10 dark:border-stone-700 font-mono text-xs sm:text-[10px]"
                                            >
                                              {sf.fileName}
                                              {sf.year ? ` (${sf.year})` : ''}
                                            </span>
                                          ))}
                                        </div>
                                      )}

                                      {/* Affected Records Preview (inline, zero inner scrollbars) */}
                                      {plan.targets.length > 0 && (
                                        <div className="space-y-2 sm:space-y-1.5">
                                          {plan.targets.slice(0, 12).map((target, tIdx) => {
                                            const diffKeys = target.proposedValues
                                              ? Object.keys(target.proposedValues)
                                              : [];
                                            return (
                                              <div
                                                key={`${target.id || target.label}-${tIdx}`}
                                                className="rounded-xl border border-black/10 dark:border-white/10 bg-white/80 dark:bg-[#171310] px-3.5 py-2.5 sm:px-3 sm:py-2 text-[15px] sm:text-xs space-y-1"
                                              >
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                  <div className="min-w-0">
                                                    <span className="font-semibold text-stone-900 dark:text-stone-100">
                                                      {target.label}
                                                    </span>
                                                    {target.sublabel && (
                                                      <span className="text-sm sm:text-[11px] text-stone-500 dark:text-stone-400 ml-1.5">
                                                        · {target.sublabel}
                                                      </span>
                                                    )}
                                                  </div>
                                                  <div className="flex items-center gap-1.5 text-sm sm:text-[11px] shrink-0">
                                                    <span className="font-mono uppercase font-semibold text-saffron-700 dark:text-amber-400">
                                                      {MODULE_LABELS[target.module]?.label ||
                                                        target.module}
                                                      {target.festivalYear
                                                        ? ` · ${target.festivalYear}`
                                                        : ''}
                                                    </span>
                                                    {typeof target.amount === 'number' &&
                                                      target.amount > 0 && (
                                                        <span className="font-mono tabular-nums font-bold text-stone-900 dark:text-stone-100">
                                                          · {formatINR(target.amount)}
                                                        </span>
                                                      )}
                                                  </div>
                                                </div>

                                                {/* Before -> After diff rows for updates */}
                                                {diffKeys.length > 0 && (
                                                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                                                    {diffKeys.map((field) => {
                                                      const oldVal = target.currentValues?.[field];
                                                      const newVal = target.proposedValues?.[field];
                                                      const fmtVal = (v: string | number | undefined) =>
                                                        v === undefined || v === ''
                                                          ? '—'
                                                          : field === 'amount' &&
                                                              typeof v === 'number'
                                                            ? formatINR(v)
                                                            : String(v);
                                                      return (
                                                        <span
                                                          key={field}
                                                          className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 px-2 py-0.5 text-sm sm:text-[11px] text-stone-800 dark:text-stone-100"
                                                        >
                                                          <span className="font-medium text-stone-500 dark:text-stone-400">
                                                            {field}:
                                                          </span>
                                                          {oldVal !== undefined && (
                                                            <>
                                                              <span className="line-through text-stone-400 font-mono">
                                                                {fmtVal(oldVal)}
                                                              </span>
                                                              <ArrowRight className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-saffron-600 shrink-0" />
                                                            </>
                                                          )}
                                                          <span className="font-semibold font-mono text-emerald-700 dark:text-emerald-400">
                                                            {fmtVal(newVal)}
                                                          </span>
                                                        </span>
                                                      );
                                                    })}
                                                  </div>
                                                )}

                                                {target.matchedBy && (
                                                  <p className="text-xs sm:text-[10px] text-stone-500 dark:text-stone-400">
                                                    Match: {target.matchedBy}
                                                  </p>
                                                )}
                                                {target.conflictNote && (
                                                  <p className="text-sm sm:text-[11px] text-amber-800 dark:text-amber-300 font-medium">
                                                    ⚠ {target.conflictNote}
                                                  </p>
                                                )}
                                              </div>
                                            );
                                          })}
                                          {(plan.targets.length > 12 || remainingCount > 0) && (
                                            <p className="text-sm sm:text-[11px] text-stone-600 dark:text-stone-400 px-1 font-medium tabular-nums">
                                              +{' '}
                                              {Math.max(0, plan.targets.length - 12) +
                                                remainingCount}{' '}
                                              more matching record(s) included in this operation
                                            </p>
                                          )}
                                        </div>
                                      )}

                                      {/* Permission Notice */}
                                      {isPending && !plan.hasPermission && (
                                        <div className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 px-3.5 py-2.5 sm:px-3 sm:py-2 text-sm sm:text-[11px] text-amber-900 dark:text-amber-200">
                                          <Lock className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0 mt-0.5" />
                                          <span>
                                            {plan.permissionReason ||
                                              'Sign in with an authorized committee role to execute this action.'}
                                          </span>
                                        </div>
                                      )}

                                      {/* Footer: Pending Confirmation Buttons OR Terminal Result */}
                                      {isPending ? (
                                        <div className="flex flex-col-reverse sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-end gap-2 pt-2 border-t border-black/10 dark:border-white/10">
                                          <Button
                                            type="button"
                                            variant="secondary"
                                            size="sm"
                                            disabled={isBusy}
                                            onClick={() =>
                                              void handleActionPlanDecision(msg, plan, 'cancel')
                                            }
                                            className="px-4 sm:px-3.5"
                                          >
                                            Cancel
                                          </Button>

                                          {!currentUser ? (
                                            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-1.5">
                                              <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() => onRequireAuth('reset')}
                                                className="px-3.5 sm:px-3"
                                              >
                                                <KeyRound className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                                Reset OTP
                                              </Button>
                                              <Button
                                                type="button"
                                                size="sm"
                                                onClick={() => onRequireAuth('login')}
                                                className="px-4"
                                              >
                                                <Lock className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                                Sign In to Confirm
                                              </Button>
                                            </div>
                                          ) : (
                                            <Button
                                              type="button"
                                              size="sm"
                                              disabled={isBusy || !plan.hasPermission}
                                              onClick={() =>
                                                void handleActionPlanDecision(msg, plan, 'confirm')
                                              }
                                              className={cn(
                                                'px-4',
                                                plan.isDestructive
                                                  ? 'bg-red-600 hover:bg-red-700 text-white border-red-600'
                                                  : '',
                                              )}
                                            >
                                              {isBusy ? (
                                                <Loader2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 animate-spin" />
                                              ) : plan.isDestructive ? (
                                                <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                              ) : (
                                                <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                              )}
                                              {isBusy ? 'Executing...' : confirmLabel}
                                            </Button>
                                          )}
                                        </div>
                                      ) : (
                                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/10 dark:border-white/10 text-[15px] sm:text-xs">
                                          <span
                                            className={cn(
                                              'font-semibold flex items-center gap-1.5',
                                              isExecuted
                                                ? 'text-emerald-700 dark:text-emerald-400'
                                                : isCancelled
                                                  ? 'text-stone-600 dark:text-stone-400'
                                                  : 'text-red-700 dark:text-red-400',
                                            )}
                                          >
                                            {isExecuted ? (
                                              <CheckCircle2 className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
                                            ) : isCancelled ? (
                                              <XCircle className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
                                            ) : (
                                              <AlertTriangle className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
                                            )}
                                            <span>
                                              {plan.executionSummary ||
                                                (isExecuted
                                                  ? 'Action completed.'
                                                  : isCancelled
                                                    ? 'Cancelled.'
                                                    : 'Action failed.')}
                                            </span>
                                          </span>

                                          {isExecuted &&
                                            plan.module !== 'mixed' &&
                                            MODULE_LABELS[plan.module] && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  handleNavigateFromChat(
                                                    MODULE_LABELS[plan.module as AiRecordModule].nav,
                                                  );
                                                }}
                                                className="inline-flex items-center gap-1 font-semibold text-saffron-700 dark:text-amber-400 hover:underline cursor-pointer shrink-0"
                                              >
                                                View in{' '}
                                                {MODULE_LABELS[plan.module as AiRecordModule].label}
                                                <ArrowUpRight className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                              </button>
                                            )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {/* Extracted Records Preview Card (Collapsible when Action Plan is already active, ZERO inner scrollbars) */}
                            {msg.extractedRecords && msg.extractedRecords.length > 0 && (
                              msg.actionPlans &&
                              msg.actionPlans.length > 0 &&
                              !expandedExtractedMsgIds[msg.id] ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedExtractedMsgIds((prev) => ({
                                      ...prev,
                                      [msg.id]: true,
                                    }))
                                  }
                                    className="inline-flex items-center gap-1.5 text-[15px] sm:text-[11px] font-medium text-stone-600 dark:text-stone-400 hover:text-saffron-700 dark:hover:text-amber-400 px-2.5 py-2 sm:px-2 sm:py-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
                                >
                                  <ChevronDown className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                  Show all {msg.extractedRecords.length} extracted file row(s)
                                </button>
                              ) : (
                              <div className="w-full rounded-2xl border border-[#E5C69A] dark:border-amber-800/60 bg-[#FBF6EB] dark:bg-[#1E1A16] p-4 shadow-xs space-y-3 overflow-visible">
                                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E8DAC2] dark:border-stone-800">
                                  <div>
                                    <p className="text-[17px] sm:text-[13px] font-bold text-stone-900 dark:text-stone-50">
                                      Extracted Records Preview ({msg.extractedRecords.length})
                                    </p>
                                    <p className="text-sm sm:text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
                                      Review, edit, or toggle rows before confirming save.
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    {msg.importSummary && (
                                      <span className="inline-flex items-center gap-1 text-[15px] sm:text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                        <CheckCircle2 className="w-4 h-4" />
                                        {msg.importSummary}
                                      </span>
                                    )}
                                    {msg.actionPlans && msg.actionPlans.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedExtractedMsgIds((prev) => ({
                                            ...prev,
                                            [msg.id]: false,
                                          }))
                                        }
                                        className="inline-flex items-center gap-1 text-sm sm:text-[11px] font-medium text-stone-500 hover:text-stone-800 dark:hover:text-stone-200 cursor-pointer"
                                      >
                                        <ChevronUp className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                        Hide
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {/* Each Extracted Row — expands cleanly inline, no inner scroll */}
                                <div className="space-y-2.5">
                                  {msg.extractedRecords.map((row, rowIndex) => {
                                    const rowKey = `${msg.id}:${row.id}`;
                                    const isEditingRow = editingRowKey === rowKey;
                                    const validation = validateExtractedRecord(row, lang);

                                    return (
                                      <div
                                        key={row.id}
                                        className={cn(
                                          'rounded-xl border p-3.5 sm:p-3 text-[15px] sm:text-xs space-y-2 transition-colors',
                                          row.imported
                                            ? 'border-emerald-300/80 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/20'
                                            : validation.status === 'valid'
                                              ? 'border-[#E6D6BC] dark:border-stone-800 bg-[#F6EFE1] dark:bg-[#171310]'
                                              : validation.status === 'duplicate'
                                                ? 'border-amber-300 dark:border-amber-700/70 bg-amber-50/60 dark:bg-amber-950/20'
                                                : 'border-red-300 dark:border-red-800/70 bg-red-50/50 dark:bg-red-950/20',
                                        )}
                                      >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <label className="flex items-center gap-2.5 sm:gap-2 min-w-0 cursor-pointer">
                                            <input
                                              type="checkbox"
                                              checked={row.approved}
                                              disabled={row.imported}
                                              onChange={(e) =>
                                                updateExtractedRecord(msg.id, row.id, (prev) => ({
                                                  ...prev,
                                                  approved: e.target.checked,
                                                }))
                                              }
                                              className="w-5 h-5 sm:w-4 sm:h-4 rounded border-stone-400 accent-saffron-600 shrink-0"
                                            />
                                            <span className="font-semibold text-stone-900 dark:text-stone-100 truncate">
                                              #{rowIndex + 1} · {row.personOrVendor || row.title || 'Untitled'}
                                            </span>
                                          </label>

                                          <div className="flex items-center gap-2 text-sm sm:text-[11px] shrink-0">
                                            <span className="font-mono uppercase font-semibold text-saffron-700 dark:text-amber-400">
                                              {MODULE_LABELS[row.module].label} · {row.festivalYear}
                                            </span>
                                            <span aria-hidden="true">·</span>
                                            {row.imported ? (
                                              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                                Saved
                                              </span>
                                            ) : validation.status === 'valid' ? (
                                              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                                Valid
                                              </span>
                                            ) : validation.status === 'duplicate' ? (
                                              <span className="font-semibold text-amber-700 dark:text-amber-400">
                                                Duplicate
                                              </span>
                                            ) : (
                                              <span className="font-semibold text-red-600 dark:text-red-400">
                                                {validation.status === 'incomplete'
                                                  ? 'Incomplete'
                                                  : 'Invalid'}
                                              </span>
                                            )}

                                            {!row.imported && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setEditingRowKey(isEditingRow ? null : rowKey)
                                                }
                                                className="inline-flex items-center gap-1 min-h-[38px] sm:min-h-0 px-2.5 py-1 sm:px-2 sm:py-0.5 rounded-md border border-[#DFCEB2] dark:border-stone-700 bg-[#FBF6EB] dark:bg-stone-900 text-stone-700 dark:text-stone-200 hover:border-saffron-400 cursor-pointer"
                                              >
                                                <Edit3 className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                                                {isEditingRow ? 'Done' : 'Edit'}
                                              </button>
                                            )}
                                          </div>
                                        </div>

                                        {isEditingRow ? (
                                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-2 pt-1">
                                            <div>
                                              <label className="text-sm sm:text-[11px] text-stone-500 block mb-1 sm:mb-0.5">
                                                Section
                                              </label>
                                              <Select
                                                value={row.module}
                                                onChange={(e) =>
                                                  updateExtractedRecord(msg.id, row.id, (prev) => ({
                                                    ...prev,
                                                    module: e.target.value as AiRecordModule,
                                                  }))
                                                }
                                                className="h-12 sm:h-8 text-base sm:text-xs"
                                              >
                                                <option value="donation">Donations</option>
                                                <option value="expense">Expenses</option>
                                                <option value="member">Members</option>
                                                <option value="event">Events</option>
                                                <option value="document">Documents</option>
                                              </Select>
                                            </div>
                                            <div>
                                              <label className="text-sm sm:text-[11px] text-stone-500 block mb-1 sm:mb-0.5">
                                                Festival Year
                                              </label>
                                              <Input
                                                type="text"
                                                inputMode="numeric"
                                                value={String(row.festivalYear)}
                                                onChange={(e) => {
                                                  const yr = Number(
                                                    sanitizeNumberInput(e.target.value, 4, false),
                                                  );
                                                  updateExtractedRecord(msg.id, row.id, (prev) => ({
                                                    ...prev,
                                                    festivalYear: yr || prev.festivalYear,
                                                  }));
                                                }}
                                                className="h-12 sm:h-8 text-base sm:text-xs font-mono"
                                              />
                                            </div>
                                            <div>
                                              <label className="text-sm sm:text-[11px] text-stone-500 block mb-1 sm:mb-0.5">
                                                Name / Donor / Vendor
                                              </label>
                                              <Input
                                                value={row.personOrVendor}
                                                onChange={(e) =>
                                                  updateExtractedRecord(msg.id, row.id, (prev) => ({
                                                    ...prev,
                                                    personOrVendor: sanitizeNameInput(
                                                      e.target.value,
                                                      true,
                                                    ),
                                                  }))
                                                }
                                                className="h-12 sm:h-8 text-base sm:text-xs"
                                              />
                                            </div>
                                            <div>
                                              <label className="text-sm sm:text-[11px] text-stone-500 block mb-1 sm:mb-0.5">
                                                Title / Item
                                              </label>
                                              <Input
                                                value={row.title}
                                                onChange={(e) =>
                                                  updateExtractedRecord(msg.id, row.id, (prev) => ({
                                                    ...prev,
                                                    title: e.target.value,
                                                  }))
                                                }
                                                className="h-12 sm:h-8 text-base sm:text-xs"
                                              />
                                            </div>
                                            <div>
                                              <label className="text-sm sm:text-[11px] text-stone-500 block mb-1 sm:mb-0.5">
                                                Amount (₹)
                                              </label>
                                              <Input
                                                type="text"
                                                inputMode="decimal"
                                                value={row.amount > 0 ? String(row.amount) : ''}
                                                onChange={(e) => {
                                                  const clean = sanitizeNumberInput(
                                                    e.target.value,
                                                    9,
                                                    true,
                                                  );
                                                  updateExtractedRecord(msg.id, row.id, (prev) => ({
                                                    ...prev,
                                                    amount: Number(clean) || 0,
                                                  }));
                                                }}
                                                className="h-12 sm:h-8 text-base sm:text-xs font-mono"
                                              />
                                            </div>
                                            <div>
                                              <label className="text-sm sm:text-[11px] text-stone-500 block mb-1 sm:mb-0.5">
                                                Mobile (10 digits)
                                              </label>
                                              <Input
                                                type="tel"
                                                inputMode="numeric"
                                                value={row.phone}
                                                onChange={(e) =>
                                                  updateExtractedRecord(msg.id, row.id, (prev) => ({
                                                    ...prev,
                                                    phone: sanitizePhoneInput(e.target.value),
                                                  }))
                                                }
                                                className="h-12 sm:h-8 text-base sm:text-xs font-mono"
                                              />
                                            </div>
                                            <div>
                                              <label className="text-sm sm:text-[11px] text-stone-500 block mb-1 sm:mb-0.5">
                                                Date
                                              </label>
                                              <Input
                                                type="date"
                                                value={row.date}
                                                onChange={(e) =>
                                                  updateExtractedRecord(msg.id, row.id, (prev) => ({
                                                    ...prev,
                                                    date: e.target.value,
                                                  }))
                                                }
                                                className="h-12 sm:h-8 text-base sm:text-xs"
                                              />
                                            </div>
                                            <div>
                                              <label className="text-sm sm:text-[11px] text-stone-500 block mb-1 sm:mb-0.5">
                                                Payment Mode
                                              </label>
                                              <Select
                                                value={row.paymentMethod}
                                                onChange={(e) =>
                                                  updateExtractedRecord(msg.id, row.id, (prev) => ({
                                                    ...prev,
                                                    paymentMethod: e.target.value as PaymentMethod,
                                                  }))
                                                }
                                                className="h-12 sm:h-8 text-base sm:text-xs"
                                              >
                                                {(
                                                  [
                                                    'Cash',
                                                    'UPI',
                                                    'Bank Transfer',
                                                    'Cheque',
                                                    'Other',
                                                  ] as const
                                                ).map((pm) => (
                                                  <option key={pm} value={pm}>
                                                    {pm}
                                                  </option>
                                                ))}
                                              </Select>
                                            </div>
                                          </div>
                                        ) : (
                                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm sm:text-[11px] text-stone-600 dark:text-stone-300">
                                            {row.amount > 0 && (
                                              <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                                                {formatINR(row.amount)}
                                              </span>
                                            )}
                                            <span className="font-mono">{formatDate(row.date)}</span>
                                            <span>{row.paymentMethod}</span>
                                            {row.category && <span>· {row.category}</span>}
                                            {row.referenceNo && (
                                              <span className="font-mono">
                                                · Ref {row.referenceNo}
                                              </span>
                                            )}
                                            {row.phone && (
                                              <span className="font-mono">· {row.phone}</span>
                                            )}
                                          </div>
                                        )}

                                        {/* Validation or Duplicate Reasons (Preserving Original Values) */}
                                        {row.isDuplicate && row.duplicateReason && (
                                          <p className="text-sm sm:text-[11px] text-amber-800 dark:text-amber-300">
                                            Duplicate check: {row.duplicateReason}
                                          </p>
                                        )}
                                        {validation.issues.length > 0 && (
                                          <div className="space-y-0.5 text-sm sm:text-[11px] text-red-700 dark:text-red-300">
                                            {validation.issues.map((iss, idx) => (
                                              <p key={`${iss.field}-${idx}`}>
                                                Row #{rowIndex + 1} · {iss.field} (
                                                <span className="font-mono">{iss.originalValue}</span>
                                                ): {iss.reason}
                                              </p>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>

                                {/* Footer Actions for Extracted Records */}
                                {msg.extractedRecords.some((r) => !r.imported) ? (
                                  <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-2.5 pt-2 border-t border-[#E8DAC2] dark:border-stone-800">
                                    <span className="text-sm sm:text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                                      {
                                        msg.extractedRecords.filter((r) => r.approved && !r.imported)
                                          .length
                                      }{' '}
                                      of {msg.extractedRecords.filter((r) => !r.imported).length}{' '}
                                      selected to save
                                    </span>
                                    <Button
                                      size="sm"
                                      onClick={() => requestSingleConfirmSave(msg)}
                                      className="px-4"
                                    >
                                      <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                      Confirm & Save Selected
                                    </Button>
                                  </div>
                                ) : (
                                  <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#E8DAC2] dark:border-stone-800 text-xs">
                                    {Array.from(
                                      new Set(msg.extractedRecords.map((r) => r.module)),
                                    ).map((mod) => (
                                      <button
                                        key={mod}
                                        type="button"
                                        onClick={() => {
                                          handleNavigateFromChat(MODULE_LABELS[mod].nav);
                                        }}
                                        className="inline-flex items-center gap-1 font-semibold text-saffron-700 dark:text-amber-400 hover:underline cursor-pointer"
                                      >
                                        View in {MODULE_LABELS[mod].label}
                                        <ArrowUpRight className="w-3.5 h-3.5" />
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                              )
                            )}
                          </motion.div>
                        );
                      })}

                      {/* Live Upload / File Analysis Progress */}
                      {uploadProgress && (
                        <div className="rounded-2xl border border-[#E5C69A] dark:border-amber-800/60 bg-[#FBF6EB] dark:bg-[#1E1A16] p-3.5 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-2 font-medium text-stone-800 dark:text-stone-100">
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-saffron-600" />
                              {uploadProgress.label}
                            </span>
                            <span className="font-mono tabular-nums text-saffron-700 dark:text-amber-400">
                              {uploadProgress.percent}%
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[#E9DCC5] dark:bg-stone-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-saffron-600 to-amber-500 transition-all duration-300"
                              style={{ width: `${uploadProgress.percent}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {/* Live Streaming Assistant Response or Typing Indicator */}
                      {streaming && (
                        <motion.div
                          initial={{ opacity: 0, y: 8, scale: 0.985 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                          className="flex items-start gap-2.5 max-w-[92%] sm:max-w-[88%]"
                        >
                          <div className="w-8 h-8 rounded-full bg-[#FFF4E3] dark:bg-amber-950/60 border border-[#F0C698] dark:border-amber-800/60 flex items-center justify-center shrink-0 mt-0.5">
                            <CuteBappaMascot size="sm" mood="thinking" />
                          </div>
                          <div className="rounded-2xl rounded-tl-xs px-4 py-3.5 sm:py-3 bg-[#FBF6EB] dark:bg-[#1E1A16] border border-[#E5D6BD] dark:border-stone-800 text-base sm:text-sm leading-relaxed text-stone-800 dark:text-stone-100 whitespace-pre-wrap break-words overflow-visible shadow-2xs">
                            {streamingText ? (
                              streamingText
                            ) : (
                              <span className="inline-flex items-center gap-2 text-stone-500 dark:text-stone-400">
                                <Sparkles className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-saffron-500 animate-pulse shrink-0" />
                                <span className="inline-flex items-center gap-1" aria-hidden="true">
                                  <span
                                    className="w-1.5 h-1.5 rounded-full bg-saffron-500 bappa-typing-dot"
                                    style={{ animationDelay: '0ms' }}
                                  />
                                  <span
                                    className="w-1.5 h-1.5 rounded-full bg-amber-500 bappa-typing-dot"
                                    style={{ animationDelay: '160ms' }}
                                  />
                                  <span
                                    className="w-1.5 h-1.5 rounded-full bg-orange-400 bappa-typing-dot"
                                    style={{ animationDelay: '320ms' }}
                                  />
                                </span>
                                <span>Processing… Bappa is preparing your response</span>
                              </span>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </>
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Queued Attachment Chips Above Composer */}
                {queuedAttachments.length > 0 && (
                  <div className="px-3.5 sm:px-5 pt-2 pb-1 flex flex-wrap gap-2 bg-[#FBF6EB] dark:bg-[#1B1714] border-t border-[#E6D7BE] dark:border-stone-800">
                    {queuedAttachments.map((att) => (
                      <div
                        key={att.id}
                        className={cn(
                          'inline-flex items-center gap-2 rounded-xl border px-3 py-2 sm:px-2.5 sm:py-1.5 text-sm sm:text-xs max-w-[250px]',
                          att.supported
                            ? 'border-[#E2CFAF] dark:border-stone-700 bg-[#F3EBDC] dark:bg-[#241E19] text-stone-800 dark:text-stone-100'
                            : 'border-amber-400 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200',
                        )}
                      >
                        {att.kind === 'image' ? (
                          <ImageIcon className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-saffron-600 shrink-0" />
                        ) : att.kind === 'excel' || att.kind === 'csv' ? (
                          <FileSpreadsheet className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <FileText className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-saffron-600 shrink-0" />
                        )}
                        <span className="truncate font-medium">{att.fileName}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setQueuedAttachments((prev) => prev.filter((item) => item.id !== att.id))
                          }
                          aria-label={`Remove ${att.fileName}`}
                          className="p-1 text-stone-400 hover:text-red-600 cursor-pointer shrink-0"
                        >
                          <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* ChatGPT-Style Bottom Composer (Auto-growing, ZERO scrollbar inside input) */}
                <div className="p-3 sm:p-4 pb-safe bg-[#FBF6EB] dark:bg-[#1B1714] border-t border-[#E6D7BE] dark:border-stone-800 shrink-0">
                  {listening && (
                    <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-orange-50 dark:bg-amber-950/40 border border-orange-200 dark:border-amber-800/60 px-3.5 py-2 sm:px-3 sm:py-1.5 text-[15px] sm:text-xs text-saffron-800 dark:text-amber-200">
                      <span className="inline-flex items-center gap-2 truncate">
                        <Mic className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-saffron-600 animate-pulse shrink-0" />
                        <span className="truncate">
                          {interimTranscript
                            ? `Hearing: "${interimTranscript}"`
                            : `Listening (${inputVoiceLang === 'mr-IN' ? 'मराठी' : inputVoiceLang === 'hi-IN' ? 'हिन्दी' : 'English'})...`}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={toggleVoiceInput}
                        className="text-sm sm:text-[11px] font-semibold text-red-600 hover:underline cursor-pointer shrink-0"
                      >
                        Stop
                      </button>
                    </div>
                  )}

                  <div className="rounded-2xl border border-[#DFCBB0] dark:border-stone-700 bg-[#F4EBD9]/75 dark:bg-[#14110E] focus-within:border-saffron-500 focus-within:ring-2 focus-within:ring-saffron-500/20 transition-all p-2">
                    <textarea
                      ref={composerRef}
                      rows={1}
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void sendMessage();
                        }
                      }}
                      placeholder="Ask Bappa anything in Marathi, Hindi, or English..."
                      className="w-full bg-transparent px-2 py-2 sm:py-1.5 text-base sm:text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none resize-none overflow-hidden leading-relaxed"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 mt-1 border-t border-[#E6D8C0]/70 dark:border-stone-800/80">
                      <div className="flex flex-wrap items-center gap-1">
                        {currentUser?.role === 'Super Admin' && (
                          <>
                            <button
                              type="button"
                              onClick={() => fileInputRef.current?.click()}
                              disabled={streaming}
                              title="Upload PDF, Word, Excel, CSV, or Image"
                              aria-label="Upload file"
                              className="h-12 w-12 sm:h-9 sm:w-9 rounded-xl inline-flex items-center justify-center text-stone-600 dark:text-stone-300 hover:bg-[#EBDDC6] dark:hover:bg-stone-800 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <Paperclip className="w-5 h-5 sm:w-4 sm:h-4" />
                            </button>

                            <button
                              type="button"
                              onClick={() => cameraInputRef.current?.click()}
                              disabled={streaming}
                              title="Scan receipt or register with camera"
                              aria-label="Capture photo with camera"
                              className="h-12 w-12 sm:h-9 sm:w-9 rounded-xl inline-flex items-center justify-center text-stone-600 dark:text-stone-300 hover:bg-[#EBDDC6] dark:hover:bg-stone-800 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <Camera className="w-5 h-5 sm:w-4 sm:h-4" />
                            </button>
                          </>
                        )}

                        {/* Voice Input Language Toggle + Mic */}
                        <div className="inline-flex items-center rounded-xl bg-[#ECE0CA] dark:bg-stone-800/80 p-0.5">
                          <select
                            aria-label="Voice input language"
                            value={inputVoiceLang}
                            onChange={(e) => setInputVoiceLang(e.target.value as InputVoiceLang)}
                            className="h-11 sm:h-8 bg-transparent pl-2.5 sm:pl-2 pr-1 text-base sm:text-[11px] font-medium text-stone-700 dark:text-stone-200 focus:outline-none cursor-pointer"
                          >
                            <option value="mr-IN">मराठी</option>
                            <option value="hi-IN">हिन्दी</option>
                            <option value="en-IN">EN</option>
                          </select>
                          <button
                            type="button"
                            onClick={toggleVoiceInput}
                            disabled={streaming}
                            title={listening ? 'Stop voice input' : 'Speak to Bappa'}
                            aria-label={listening ? 'Stop voice input' : 'Start voice input'}
                            className={cn(
                              'h-11 w-11 sm:h-8 sm:w-8 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer',
                              listening
                                ? 'bg-red-600 text-white'
                                : 'text-stone-700 dark:text-stone-200 hover:bg-white/70 dark:hover:bg-stone-700',
                            )}
                          >
                            {listening ? <MicOff className="w-5 h-5 sm:w-4 sm:h-4" /> : <Mic className="w-5 h-5 sm:w-4 sm:h-4" />}
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {streaming ? (
                          <button
                            type="button"
                            onClick={handleStopGenerating}
                            className="h-12 sm:h-9 px-4 sm:px-3.5 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-base sm:text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
                          >
                            <Square className="w-3.5 h-3.5 sm:w-3 sm:h-3 fill-current" />
                            Stop
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void sendMessage()}
                            disabled={!input.trim() && queuedAttachments.length === 0}
                            aria-label="Send message"
                            className="h-12 sm:h-9 px-4 sm:px-3.5 rounded-xl bg-gradient-to-r from-saffron-600 to-orange-500 hover:from-saffron-700 hover:to-orange-600 text-white text-base sm:text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs disabled:opacity-45 disabled:cursor-not-allowed transition-all cursor-pointer whitespace-nowrap"
                          >
                            <Send className="w-5 h-5 sm:w-3.5 sm:h-3.5" />
                            <span className="hidden sm:inline">Send</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* 5. Elevated Floating "Ask Bappa 🧡" Toggle Button (Accessible on Every Page) */}
      <motion.button
        type="button"
        onClick={() => {
          if (open) {
            closeChatExplicitly();
          } else {
            setUnreadCompleted(false);
            setOpen(true);
          }
        }}
        animate={
          reduceMotion || open
            ? undefined
            : { y: [0, -6, 0] }
        }
        transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
        whileHover={{ scale: 1.05, y: -2 }}
        whileTap={{ scale: 0.94 }}
        aria-label={open ? 'Close Bappa Assistant' : 'Ask Bappa'}
        className={cn(
          'fixed bottom-[88px] lg:bottom-7 right-3.5 sm:right-6 z-40 group flex items-center gap-3 rounded-full pl-2 pr-5 py-2 min-h-[56px] text-white shadow-[0_18px_36px_-8px_rgba(234,88,12,0.65),0_0_0_4px_rgba(251,146,60,0.22)] border border-amber-200/85 bg-gradient-to-r from-[#DC4F09] via-[#F97316] to-[#F59E0B] hover:from-[#C84304] hover:to-[#E08A08] transition-all cursor-pointer',
          open && 'hidden sm:flex',
        )}
      >
        {!open && !reduceMotion && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -inset-1.5 rounded-full bg-gradient-to-r from-orange-400/35 via-amber-300/35 to-saffron-500/35 blur-lg animate-bappa-glow"
          />
        )}
        <span className="relative w-11 h-11 rounded-full overflow-hidden ring-2 ring-white/95 bg-[#FFF6EA] shrink-0 shadow-sm">
          <img
            src={ASSETS.emblem}
            alt="Bappa"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover object-center transition-transform duration-300 group-hover:scale-105"
          />
        </span>
        <span className="relative text-[15px] sm:text-[13.5px] font-bold tracking-tight whitespace-nowrap">
          {open ? 'Bappa Open' : 'Ask Bappa 🧡'}
        </span>
      </motion.button>
    </>
  );
}
