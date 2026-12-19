// Lightweight UI & request-lifecycle state kept OUTSIDE React so tab switching,
// mobile app switching, re-renders, or reloads never lose open state, drafts,
// scroll position, or ongoing request status. No business records or secrets are stored here.

export type BappaRequestPhase = 'idle' | 'processing' | 'completed' | 'failed' | 'stopped';

const KEYS = {
  open: 'bappa-chat-open',
  expanded: 'bappa-chat-expanded',
  sidebarOpen: 'bappa-chat-sidebar-open',
  activeConvId: 'bappa-chat-active-conv-id',
  draftPrefix: 'bappa-chat-draft:',
  scrollPrefix: 'bappa-chat-scroll:',
  pendingReqPrefix: 'bappa-chat-pending-req:',
};

function safeGet(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

function safeRemove(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore restrictions
  }
}

export function loadPersistedChatOpen(): boolean {
  return safeGet(KEYS.open) === '1';
}

export function savePersistedChatOpen(open: boolean): void {
  safeSet(KEYS.open, open ? '1' : '0');
}

export function loadPersistedChatExpanded(): boolean {
  return safeGet(KEYS.expanded) === '1';
}

export function savePersistedChatExpanded(expanded: boolean): void {
  safeSet(KEYS.expanded, expanded ? '1' : '0');
}

export function loadPersistedSidebarOpen(): boolean {
  const raw = safeGet(KEYS.sidebarOpen);
  if (raw === null) return true;
  return raw === '1';
}

export function savePersistedSidebarOpen(sidebarOpen: boolean): void {
  safeSet(KEYS.sidebarOpen, sidebarOpen ? '1' : '0');
}

export function loadPersistedActiveConvId(): string | null {
  const val = safeGet(KEYS.activeConvId);
  return val && val.trim() ? val.trim() : null;
}

export function savePersistedActiveConvId(convId: string | null): void {
  if (convId && convId.trim()) {
    safeSet(KEYS.activeConvId, convId.trim());
  } else {
    safeRemove(KEYS.activeConvId);
  }
}

export function loadPersistedDraft(convId: string | null): string {
  return safeGet(`${KEYS.draftPrefix}${convId || '__new__'}`) ?? '';
}

export function savePersistedDraft(convId: string | null, draft: string): void {
  const key = `${KEYS.draftPrefix}${convId || '__new__'}`;
  if (draft) {
    safeSet(key, draft);
  } else {
    safeRemove(key);
  }
}

export function loadPersistedScrollTop(convId: string | null): number | null {
  if (!convId) return null;
  const raw = safeGet(`${KEYS.scrollPrefix}${convId}`);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function savePersistedScrollTop(convId: string | null, scrollTop: number): void {
  if (!convId) return;
  safeSet(`${KEYS.scrollPrefix}${convId}`, String(Math.max(0, Math.round(scrollTop))));
}

export function savePendingRequestId(convId: string, requestId: string | null): void {
  const key = `${KEYS.pendingReqPrefix}${convId}`;
  if (requestId) {
    safeSet(key, requestId);
  } else {
    safeRemove(key);
  }
}

export function loadPendingRequestId(convId: string): string | null {
  return safeGet(`${KEYS.pendingReqPrefix}${convId}`);
}

export function mapServerStatusToPhase(
  status?: string | null,
  isRunning?: boolean,
): BappaRequestPhase {
  if (isRunning || status === 'pending') return 'processing';
  if (status === 'complete') return 'completed';
  if (status === 'error') return 'failed';
  if (status === 'stopped') return 'stopped';
  return 'idle';
}

// Module-level active request registry independent of React component mount lifecycle.
interface DetachedRunEntry {
  convId: string;
  requestId: string;
  startedAt: number;
  phase: BappaRequestPhase;
  abortController: AbortController | null;
}

const detachedRuns = new Map<string, DetachedRunEntry>();

export function registerDetachedRun(
  convId: string,
  requestId: string,
  abortController: AbortController | null,
): void {
  detachedRuns.set(convId, {
    convId,
    requestId,
    startedAt: Date.now(),
    phase: 'processing',
    abortController,
  });
  savePendingRequestId(convId, requestId);
}

export function getDetachedRun(convId: string): DetachedRunEntry | null {
  return detachedRuns.get(convId) ?? null;
}

export function settleDetachedRun(convId: string, phase: BappaRequestPhase): void {
  detachedRuns.delete(convId);
  if (phase !== 'processing') {
    savePendingRequestId(convId, null);
  }
}

export function abortDetachedRun(convId: string): string | undefined {
  const entry = detachedRuns.get(convId);
  const reqId = entry?.requestId ?? loadPendingRequestId(convId) ?? undefined;
  entry?.abortController?.abort();
  detachedRuns.delete(convId);
  savePendingRequestId(convId, null);
  return reqId;
}

export function generateClientRequestId(): string {
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
