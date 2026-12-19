import type {
  AuthUser,
  Donation,
  Expense,
  GalleryItem,
  MandalDocument,
  MandalSnapshot,
  RolePermissions,
} from '../types/mandal';

// Hold Bearer token strictly in memory (never in localStorage or sessionStorage)
let sessionToken: string | null = null;

export function setAuthToken(token: string | null): void {
  sessionToken = token;
}

export function getAuthToken(): string | null {
  return sessionToken;
}

export class ApiError extends Error {
  status: number;
  isTimeout?: boolean;
  isNetwork?: boolean;
  constructor(message: string, status: number, opts?: { isTimeout?: boolean; isNetwork?: boolean }) {
    super(message);
    this.status = status;
    this.isTimeout = opts?.isTimeout;
    this.isNetwork = opts?.isNetwork;
  }
}

interface RequestOptions extends RequestInit {
  timeoutMs?: number;
  retries?: number;
}

const DEFAULT_TIMEOUT_MS = 18_000;
const LONG_TIMEOUT_MS = 55_000;

function withCacheBust(path: string): string {
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}_t=${Date.now()}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal | null,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiError(
        'Request timed out on slow connection. Please tap Retry.',
        408,
        { isTimeout: true },
      );
    }
    if (externalSignal?.aborted) {
      const abortErr = new Error('Request cancelled');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    throw new ApiError(
      'Unable to reach the server. Please check your mobile internet and try again.',
      0,
      { isNetwork: true },
    );
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function request<T>(path: string, init: RequestOptions = {}): Promise<T> {
  const { timeoutMs, retries, signal, ...fetchInit } = init;
  const method = (fetchInit.method || 'GET').toUpperCase();
  const effectiveTimeout =
    timeoutMs ??
    (path.includes('/import') || path.includes('/ai/') || path.includes('/bappa-assistant/')
      ? LONG_TIMEOUT_MS
      : DEFAULT_TIMEOUT_MS);
  const maxRetries = retries ?? (method === 'GET' ? 1 : 0);

  const headers = new Headers(fetchInit.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (sessionToken) {
    headers.set('Authorization', `Bearer ${sessionToken}`);
  }
  if (path.startsWith('/api/ai/')) {
    headers.set('X-Bappa-Session', getGuestChatSessionId());
  }
  if (fetchInit.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetchWithTimeout(
        path,
        {
          ...fetchInit,
          headers,
          credentials: 'include',
          cache: 'no-store',
        },
        effectiveTimeout,
        signal,
      );

      const text = await res.text();
      let json: Record<string, unknown> = {};
      if (text) {
        try {
          json = JSON.parse(text) as Record<string, unknown>;
        } catch {
          json = { error: text };
        }
      }

      if (!res.ok) {
        const message =
          typeof json.error === 'string' && json.error
            ? json.error
            : `Request failed with status ${res.status}`;
        // Retry once on transient 502/503/504 for GET requests
        if (attempt < maxRetries && [502, 503, 504].includes(res.status)) {
          await new Promise((r) => window.setTimeout(r, 450 * (attempt + 1)));
          continue;
        }
        throw new ApiError(message, res.status);
      }

      return json as T;
    } catch (err) {
      lastError = err;
      if ((err as { name?: string })?.name === 'AbortError') {
        throw err;
      }
      const isRetryable =
        err instanceof ApiError && (err.isTimeout || err.isNetwork);
      if (attempt < maxRetries && isRetryable) {
        await new Promise((r) => window.setTimeout(r, 450 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new ApiError('Request failed', 0);
}

export interface AuthStatusResponse {
  hasAdmin: boolean;
  envAdminConfigured: boolean;
  emailOtpConfigured?: boolean;
  smsOtpConfigured?: boolean;
  authenticated: boolean;
  user: AuthUser | null;
  permissions: RolePermissions;
}

export interface AuthLoginResponse {
  token: string;
  user: AuthUser;
  permissions: RolePermissions;
}

export interface HealthStatusResponse {
  ok: boolean;
  supabaseConfigured: boolean;
  supabaseHydrated?: boolean;
  storageMode?: 'supabase' | 'ephemeral-tmp' | 'local-file';
  storageWarning?: string | null;
  geminiConfigured: boolean;
  emailOtpConfigured: boolean;
  smsOtpConfigured: boolean;
  runtime: string;
}

export interface BappaChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface BappaExtractedRecord {
  recordType: 'donation' | 'expense' | 'document';
  title: string;
  personOrVendor: string;
  phone: string;
  amount: number;
  date: string;
  paymentMethod: 'UPI' | 'Cash' | 'Bank Transfer' | 'Cheque' | 'Other';
  category: string;
  purposeOrDescription: string;
  referenceNo: string;
  confidenceSummary: string;
}

export const api = {
  getAuthStatus: (signal?: AbortSignal) =>
    request<AuthStatusResponse>(withCacheBust('/api/auth/status'), { signal }),
  bootstrapAdmin: (payload: {
    password: string;
    name?: string;
    email?: string;
    phone?: string;
    designation?: string;
  }) =>
    request<AuthLoginResponse>('/api/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  sendResetOtp: (payload: { channel: 'email' | 'sms'; email?: string; phone?: string }) =>
    request<{
      ok: boolean;
      channel: 'email' | 'sms';
      maskedDestination: string;
      maskedPhone?: string;
      expiresInSeconds: number;
      resendCooldownSeconds: number;
    }>('/api/auth/forgot-password/send-otp', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  resetPasswordWithOtp: (payload: {
    channel: 'email' | 'sms';
    email?: string;
    phone?: string;
    otp: string;
    newPassword: string;
  }) =>
    request<{ ok: boolean; email: string; message: string }>('/api/auth/forgot-password/reset', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { password: string; email?: string }) =>
    request<AuthLoginResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getHealth: (signal?: AbortSignal) =>
    request<HealthStatusResponse>(withCacheBust('/api/health'), { signal }),
  getSnapshot: (signal?: AbortSignal) =>
    request<MandalSnapshot>(withCacheBust('/api/snapshot'), { signal }),
  updateSettings: (payload: unknown) =>
    request('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),
  downloadBackup: () => request<Record<string, unknown>>('/api/backup'),
  purgeAllData: () =>
    request<{
      ok: boolean;
      totalDeleted: number;
      deletedCounts: Record<string, number>;
    }>('/api/admin/purge-all-data', {
      method: 'POST',
      body: JSON.stringify({ confirm: 'DELETE_ALL_DATA' }),
    }),

  // Members
  createMember: (payload: unknown) =>
    request('/api/members', { method: 'POST', body: JSON.stringify(payload) }),
  updateMember: (id: string, payload: unknown) =>
    request(`/api/members/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteMember: (id: string) => request(`/api/members/${id}`, { method: 'DELETE' }),

  // Donations
  createDonation: (payload: unknown) =>
    request<{ donation: Donation }>('/api/donations', { method: 'POST', body: JSON.stringify(payload) }),
  updateDonation: (id: string, payload: unknown) =>
    request<{ donation: Donation }>(`/api/donations/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteDonation: (id: string) => request(`/api/donations/${id}`, { method: 'DELETE' }),

  // Expenses
  createExpense: (payload: unknown) =>
    request<{ expense: Expense }>('/api/expenses', { method: 'POST', body: JSON.stringify(payload) }),
  updateExpense: (id: string, payload: unknown) =>
    request(`/api/expenses/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  reviewExpense: (id: string, payload: { status: 'Approved' | 'Rejected'; rejectionReason?: string }) =>
    request(`/api/expenses/${id}/review`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteExpense: (id: string) => request(`/api/expenses/${id}`, { method: 'DELETE' }),

  // Events
  createEvent: (payload: unknown) =>
    request('/api/events', { method: 'POST', body: JSON.stringify(payload) }),
  updateEvent: (id: string, payload: unknown) =>
    request(`/api/events/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteEvent: (id: string) => request(`/api/events/${id}`, { method: 'DELETE' }),

  // Inventory
  createInventory: (payload: unknown) =>
    request('/api/inventory', { method: 'POST', body: JSON.stringify(payload) }),
  updateInventory: (id: string, payload: unknown) =>
    request(`/api/inventory/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  adjustInventory: (id: string, payload: { quantityDelta: number; action: string; note: string }) =>
    request(`/api/inventory/${id}/adjust`, { method: 'POST', body: JSON.stringify(payload) }),
  deleteInventory: (id: string) => request(`/api/inventory/${id}`, { method: 'DELETE' }),

  // Tasks
  createTask: (payload: unknown) =>
    request('/api/tasks', { method: 'POST', body: JSON.stringify(payload) }),
  updateTask: (id: string, payload: unknown) =>
    request(`/api/tasks/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  addTaskUpdate: (id: string, note: string) =>
    request(`/api/tasks/${id}/updates`, { method: 'POST', body: JSON.stringify({ note }) }),
  deleteTask: (id: string) => request(`/api/tasks/${id}`, { method: 'DELETE' }),

  // Visitors & Volunteers
  createVisitor: (payload: unknown) =>
    request('/api/visitors', { method: 'POST', body: JSON.stringify(payload) }),
  updateVisitor: (id: string, payload: unknown) =>
    request(`/api/visitors/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteVisitor: (id: string) => request(`/api/visitors/${id}`, { method: 'DELETE' }),

  createVolunteer: (payload: unknown) =>
    request('/api/volunteers', { method: 'POST', body: JSON.stringify(payload) }),
  updateVolunteer: (id: string, payload: unknown) =>
    request(`/api/volunteers/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteVolunteer: (id: string) => request(`/api/volunteers/${id}`, { method: 'DELETE' }),

  // Gallery & Documents
  createGalleryItem: (payload: unknown) =>
    request<{ item: GalleryItem }>('/api/gallery', { method: 'POST', body: JSON.stringify(payload) }),
  updateGalleryItem: (id: string, payload: unknown) =>
    request<{ item: GalleryItem }>(`/api/gallery/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteGalleryItem: (id: string) => request(`/api/gallery/${id}`, { method: 'DELETE' }),

  createDocument: (payload: unknown) =>
    request<{ document: MandalDocument }>('/api/documents', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateDocument: (id: string, payload: unknown) =>
    request<{ document: MandalDocument }>(`/api/documents/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteDocument: (id: string) => request(`/api/documents/${id}`, { method: 'DELETE' }),

  // Admin Users
  createUser: (payload: unknown) =>
    request('/api/admin/users', { method: 'POST', body: JSON.stringify(payload) }),
  updateUser: (id: string, payload: unknown) =>
    request(`/api/admin/users/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteUser: (id: string) => request(`/api/admin/users/${id}`, { method: 'DELETE' }),

  // Year-Wise Financial Management
  createFestivalYear: (payload: {
    year: number;
    useAutoCarryForward: boolean;
    openingBalance?: number;
    notes?: string;
  }) =>
    request<{ festivalYear: import('../types/mandal').FestivalYearConfig }>('/api/years', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateFestivalYear: (
    year: number,
    payload: { useAutoCarryForward: boolean; openingBalance?: number; notes?: string },
  ) =>
    request<{ festivalYear: import('../types/mandal').FestivalYearConfig }>(`/api/years/${year}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteFestivalYear: (year: number) =>
    request<{
      ok: boolean;
      year: number;
      deletedDonations: number;
      deletedExpenses: number;
    }>(`/api/years/${year}`, { method: 'DELETE' }),
  importYearlyRecords: (payload: {
    fileName: string;
    dataUrl: string;
    targetYear: number;
    dryRun: boolean;
    lang: 'en' | 'mr';
  }) =>
    request<{
      dryRun: boolean;
      targetYear: number;
      summary?: string;
      totalFound?: number;
      readyToImportCount?: number;
      duplicateCount: number;
      importedCount?: number;
      importedDonations?: number;
      importedExpenses?: number;
      rows?: import('../types/mandal').AiExtractedRecordItem[];
    }>('/api/yearly/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Persistent Chat History (Bappa's Assistant)
  listConversations: (params?: { q?: string; archived?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.archived) qs.set('archived', 'true');
    const query = qs.toString();
    return request<{
      conversations: import('../types/mandal').AiConversation[];
      archivedCount: number;
    }>(withCacheBust(`/api/ai/conversations${query ? `?${query}` : ''}`));
  },
  createConversation: (title?: string) =>
    request<{ conversation: import('../types/mandal').AiConversation }>('/api/ai/conversations', {
      method: 'POST',
      body: JSON.stringify(title ? { title } : {}),
    }),
  getConversationMessages: (id: string) =>
    request<{
      conversation: import('../types/mandal').AiConversation;
      messages: import('../types/mandal').AiMessage[];
      isRunning?: boolean;
      requestStatus?: 'idle' | 'processing' | 'completed' | 'failed' | 'stopped';
    }>(withCacheBust(`/api/ai/conversations/${id}/messages`)),
  stopConversationGeneration: (id: string, requestId?: string) =>
    request<{ ok: boolean; stopped: boolean }>(`/api/ai/conversations/${id}/stop`, {
      method: 'POST',
      body: JSON.stringify(requestId ? { requestId } : {}),
    }),
  updateConversation: (id: string, payload: { title?: string; archived?: boolean }) =>
    request<{ conversation: import('../types/mandal').AiConversation }>(
      `/api/ai/conversations/${id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    ),
  deleteConversation: (id: string) =>
    request<{ ok: boolean }>(`/api/ai/conversations/${id}`, { method: 'DELETE' }),
  clearAllConversations: (includeArchived = false) =>
    request<{ ok: boolean; deletedCount: number }>(
      `/api/ai/conversations${includeArchived ? '?all=true' : ''}`,
      { method: 'DELETE' },
    ),
  commitAiImportedRecords: (payload: {
    conversationId?: string;
    messageId?: string;
    archiveSourceFiles?: Array<{ fileName: string; year?: number }>;
    records: import('../types/mandal').AiExtractedRecordItem[];
  }) =>
    request<{
      ok: boolean;
      totalSaved: number;
      counts: Record<string, number>;
      summary: string;
    }>('/api/ai/import-records', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  executeAiAction: (payload: {
    conversationId: string;
    messageId: string;
    actionPlanId: string;
    decision: 'confirm' | 'cancel';
  }) =>
    request<{
      ok: boolean;
      verified?: boolean;
      plan: import('../types/mandal').AiActionPlan;
      summary: string;
      affectedCount?: number;
      skippedDuplicates?: number;
      skippedUnauthorized?: number;
    }>('/api/ai/execute-action', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Legacy extract helper
  bappaExtract: (payload: { fileName: string; dataUrl: string; lang: 'en' | 'mr' }) =>
    request<{ extracted: BappaExtractedRecord }>('/api/bappa-assistant/extract', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

// Persistent browser session ID for guest preview chat history (strictly separate from authenticated user IDs)
const GUEST_SESSION_KEY = 'mangalmurti-bappa-guest-session';
export function getGuestChatSessionId(): string {
  if (typeof window === 'undefined') return 'preview';
  let id = window.localStorage.getItem(GUEST_SESSION_KEY);
  if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
    id = `sess_${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
    window.localStorage.setItem(GUEST_SESSION_KEY, id);
  }
  return id;
}

export async function streamBappaConversationMessage(params: {
  url: string;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  onMeta?: (payload: {
    conversation: import('../types/mandal').AiConversation;
    userMessage: import('../types/mandal').AiMessage | null;
    requestId?: string;
  }) => void;
  onPending?: (payload: {
    conversation: import('../types/mandal').AiConversation;
    requestId?: string;
  }) => void;
  onDelta?: (text: string) => void;
  onDone?: (payload: {
    conversation: import('../types/mandal').AiConversation;
    assistantMessage: import('../types/mandal').AiMessage;
  }) => void;
}): Promise<{ receivedDone: boolean; receivedPending: boolean }> {
  const headers = new Headers({
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    'X-Requested-With': 'XMLHttpRequest',
    'X-Bappa-Session': getGuestChatSessionId(),
  });
  if (sessionToken) {
    headers.set('Authorization', `Bearer ${sessionToken}`);
  }

  const res = await fetchWithTimeout(
    params.url,
    {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify({ ...params.body, stream: true }),
    },
    150_000,
    params.signal,
  );

  if (!res.ok) {
    const text = await res.text();
    let msg = `Request failed (${res.status})`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) msg = parsed.error;
    } catch {
      if (text) msg = text;
    }
    throw new ApiError(msg, res.status);
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error('Streaming is not supported in this browser.');
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let receivedDone = false;
  let receivedPending = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx = buffer.indexOf('\n\n');
    while (sepIdx !== -1) {
      const rawEvent = buffer.slice(0, sepIdx).trim();
      buffer = buffer.slice(sepIdx + 2);

      if (rawEvent) {
        let eventName = 'message';
        let dataStr = '';
        for (const line of rawEvent.split('\n')) {
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataStr += line.slice(5).trim();
          }
        }
        if (dataStr) {
          const parsed = JSON.parse(dataStr) as Record<string, unknown>;
          if (eventName === 'meta') {
            params.onMeta?.(
              parsed as {
                conversation: import('../types/mandal').AiConversation;
                userMessage: import('../types/mandal').AiMessage | null;
                requestId?: string;
              },
            );
          } else if (eventName === 'pending') {
            receivedPending = true;
            params.onPending?.(
              parsed as {
                conversation: import('../types/mandal').AiConversation;
                requestId?: string;
              },
            );
          } else if (eventName === 'delta' && typeof parsed.text === 'string') {
            params.onDelta?.(parsed.text);
          } else if (eventName === 'done') {
            receivedDone = true;
            params.onDone?.(
              parsed as {
                conversation: import('../types/mandal').AiConversation;
                assistantMessage: import('../types/mandal').AiMessage;
              },
            );
          } else if (eventName === 'error') {
            throw new Error(String(parsed.error || 'Bappa Assistant encountered an error.'));
          }
        }
      }
      sepIdx = buffer.indexOf('\n\n');
    }
  }

  return { receivedDone, receivedPending };
}

