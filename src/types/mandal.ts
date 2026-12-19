export type UserRole =
  | 'Super Admin'
  | 'Treasurer'
  | 'Secretary'
  | 'Committee Member'
  | 'Viewer';

export type NavSection =
  | 'dashboard'
  | 'members'
  | 'donations'
  | 'monthly'
  | 'expenses'
  | 'yearly'
  | 'gallery'
  | 'reports'
  | 'admin';

export interface FestivalYearConfig {
  year: number;
  openingBalance?: number;
  useAutoCarryForward: boolean;
  notes?: string;
  createdAt: string;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  designation: string;
  active: boolean;
  createdAt: string;
  lastLoginAt?: string;
}

export interface MandalSettings {
  mandalName: string;
  tagline: string;
  registrationNumber: string;
  address: string;
  contactPhone: string;
  contactEmail: string;
  festivalName: string;
  festivalStartDate: string; // YYYY-MM-DD
  festivalEndDate: string; // YYYY-MM-DD
  annualBudget: number;
  upiId: string;
}

export type MembershipStatus = 'Active' | 'Inactive' | 'Honorary';

export interface Member {
  id: string;
  memberCode: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  role: string;
  designation: string;
  joiningDate: string;
  status: MembershipStatus;
  photoUrl?: string;
  bloodGroup?: string;
  notes?: string;
  createdAt: string;
}

export type PaymentMethod = 'Cash' | 'UPI' | 'Bank Transfer' | 'Cheque' | 'Other';
export type DonationStatus = 'Completed' | 'Pending';

export interface Donation {
  id: string;
  receiptNo: string;
  festivalYear: number;
  donorName: string;
  donorPhone: string;
  donorEmail?: string;
  donorAddress?: string;
  memberId?: string;
  amount: number;
  date: string;
  paymentMethod: PaymentMethod;
  category: string;
  purpose: string;
  status: DonationStatus;
  notes?: string;
  recordedBy: string;
  createdAt: string;
}

export type ExpenseStatus = 'Pending' | 'Approved' | 'Rejected';

export interface Expense {
  id: string;
  title: string;
  festivalYear: number;
  quantity?: number;
  unitPrice?: number;
  amount: number;
  date: string;
  category: string;
  description: string;
  vendorName: string;
  vendorPhone?: string;
  paymentMethod: PaymentMethod;
  status: ExpenseStatus;
  billUrl?: string;
  billName?: string;
  submittedBy: string;
  approvedBy?: string;
  approvedAt?: string;
  rejectionReason?: string;
  createdAt: string;
}

export type EventType =
  | 'Aarti'
  | 'Cultural'
  | 'Competition'
  | 'Prasad & Annadan'
  | 'Procession'
  | 'Meeting';

export type EventStatus = 'Upcoming' | 'Ongoing' | 'Completed' | 'Cancelled';

export interface FestivalEvent {
  id: string;
  name: string;
  type: EventType;
  date: string;
  startTime: string;
  endTime: string;
  venue: string;
  description: string;
  budget: number;
  actualSpend: number;
  expectedAttendance: number;
  actualAttendance: number;
  coordinator: string;
  status: EventStatus;
  isDailyAarti?: boolean;
  createdAt: string;
}

export type OwnershipType = 'Owned' | 'Rented' | 'Borrowed';
export type AssetCondition = 'Excellent' | 'Good' | 'Needs Repair' | 'Damaged';

export interface InventoryHistoryEntry {
  id: string;
  date: string;
  action: string;
  quantityDelta: number;
  note: string;
  by: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  category: string;
  quantity: number;
  unit: string;
  minStock: number;
  ownership: OwnershipType;
  vendorOrOwner?: string;
  purchaseDate: string;
  cost: number;
  condition: AssetCondition;
  location: string;
  notes?: string;
  history: InventoryHistoryEntry[];
  createdAt: string;
}

export type TaskPriority = 'Urgent' | 'High' | 'Medium' | 'Low';
export type TaskStatus = 'Pending' | 'In Progress' | 'Completed';

export interface TaskUpdate {
  id: string;
  date: string;
  author: string;
  note: string;
}

export interface CommitteeTask {
  id: string;
  title: string;
  description: string;
  deadline: string;
  priority: TaskPriority;
  status: TaskStatus;
  assigneeIds: string[];
  category: string;
  notes?: string;
  updates: TaskUpdate[];
  createdBy: string;
  createdAt: string;
}

export interface VisitorLog {
  id: string;
  date: string;
  dailyCount: number;
  vipName?: string;
  vipDesignation?: string;
  vipArrivalTime?: string;
  escortMember?: string;
  specialArrangements?: string;
  prasadDistributed: number;
  notes?: string;
  createdAt: string;
}

export type VolunteerStatus = 'Active' | 'On Duty' | 'Completed';

export interface Volunteer {
  id: string;
  name: string;
  phone: string;
  email?: string;
  ageGroup: string;
  skills: string;
  availability: string;
  assignedDuty: string;
  status: VolunteerStatus;
  joinedDate: string;
  createdAt: string;
}

export type MediaType = 'photo' | 'video';

export interface GalleryItem {
  id: string;
  title: string;
  mediaType: MediaType;
  url: string;
  year: number;
  eventName: string;
  description: string;
  uploadedBy: string;
  uploadedAt: string;
}

export interface MandalDocument {
  id: string;
  title: string;
  category: 'Permission / NOC' | 'Financial Bill' | 'Registration' | 'Meeting Minutes' | 'Insurance' | 'Other';
  year: number;
  documentNo: string;
  issuedBy: string;
  issueDate: string;
  expiryDate?: string;
  fileUrl?: string;
  fileName?: string;
  notes?: string;
  uploadedBy: string;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  timestamp: string;
  actorName: string;
  actorRole: UserRole | 'System';
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'APPROVE' | 'REJECT' | 'AUTH' | 'BACKUP';
  module: string;
  summary: string;
}

export interface MandalSnapshot {
  settings: MandalSettings;
  festivalYears: FestivalYearConfig[];
  members: Member[];
  donations: Donation[];
  expenses: Expense[];
  events: FestivalEvent[];
  inventory: InventoryItem[];
  tasks: CommitteeTask[];
  visitors: VisitorLog[];
  volunteers: Volunteer[];
  gallery: GalleryItem[];
  documents: MandalDocument[];
  auditLogs?: AuditLog[];
  users?: AuthUser[];
  permissions: RolePermissions;
}

export interface RolePermissions {
  canManageMembers: boolean;
  canRecordDonation: boolean;
  canEditDonation: boolean;
  canDeleteDonation: boolean;
  canSubmitExpense: boolean;
  canApproveExpense: boolean;
  canDeleteExpense: boolean;
  canManageEvents: boolean;
  canManageInventory: boolean;
  canManageTasks: boolean;
  canManageVisitors: boolean;
  canManageGallery: boolean;
  canManageDocuments: boolean;
  canViewAuditLogs: boolean;
  canManageUsers: boolean;
  canManageSettings: boolean;
  canViewSensitivePII: boolean;
}

export type AiRecordModule =
  | 'donation'
  | 'expense'
  | 'member'
  | 'event'
  | 'gallery'
  | 'document'
  | 'inventory'
  | 'task'
  | 'visitor'
  | 'volunteer';

export interface AiAttachmentMeta {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'pdf' | 'excel' | 'csv' | 'word' | 'other';
  previewDataUrl?: string;
  documentId?: string;
}

export type AiCrudOperation = 'create' | 'update' | 'delete' | 'bulk_update' | 'bulk_delete';

export interface AiActionTargetPreview {
  id?: string;
  module: AiRecordModule;
  label: string;
  sublabel?: string;
  festivalYear?: number;
  amount?: number;
  currentValues?: Record<string, string | number>;
  proposedValues?: Record<string, string | number>;
  matchedBy?: string;
  conflictNote?: string;
}

export interface AiActionPlan {
  id: string;
  operation: AiCrudOperation;
  module: AiRecordModule | 'mixed';
  isDestructive: boolean;
  isBulk: boolean;
  title: string;
  warningMessage: string;
  criteriaSummary?: string;
  affectedCount: number;
  targets: AiActionTargetPreview[];
  targetIds: string[];
  createPayload?: AiExtractedRecordItem[];
  updatePatch?: Record<string, string | number>;
  perRecordUpdates?: Array<{
    id: string;
    module: AiRecordModule;
    patch: Record<string, string | number>;
  }>;
  sourceFiles?: Array<{ fileName: string; year?: number; kind?: string }>;
  permissionRequired: keyof RolePermissions;
  hasPermission: boolean;
  permissionReason?: string;
  status: 'pending' | 'executed' | 'cancelled' | 'failed';
  executionSummary?: string;
  executedAt?: string;
}

export interface AiExtractedRecordItem {
  id: string;
  module: AiRecordModule;
  festivalYear: number;
  title: string;
  personOrVendor: string;
  phone: string;
  amount: number;
  date: string;
  paymentMethod: PaymentMethod;
  category: string;
  purposeOrDescription: string;
  referenceNo: string;
  roleOrDesignation?: string;
  venue?: string;
  startTime?: string;
  endTime?: string;
  quantity?: number;
  unit?: string;
  location?: string;
  url?: string;
  mediaType?: MediaType;
  dailyCount?: number;
  prasadDistributed?: number;
  priority?: TaskPriority;
  skills?: string;
  availability?: string;
  isDuplicate: boolean;
  duplicateReason?: string;
  uncertainFields: string[];
  missingFields: string[];
  approved: boolean;
  imported?: boolean;
  sourceFileName?: string;
  sourceSheetOrPage?: string;
  intendedOperation?: 'add' | 'update' | 'delete';
  matchedRecordId?: string;
  matchedRecordSummary?: string;
  conflictNote?: string;
}

export interface AiConversation {
  id: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string | null;
  lastMessagePreview?: string;
  messageCount?: number;
  pendingRequestId?: string | null;
  pendingStartedAt?: string | null;
  lastRequestStatus?: 'idle' | 'pending' | 'complete' | 'error' | 'stopped';
  lastRequestError?: string | null;
}

export interface AiDisambiguationOption {
  id: string;
  module: AiRecordModule;
  label: string;
  sublabel: string;
  amount?: number;
  festivalYear?: number;
  selectPrompt: string;
}

export interface AiDisambiguationPrompt {
  operation: 'delete' | 'update';
  module: AiRecordModule | 'mixed';
  query: string;
  totalMatched: number;
  options: AiDisambiguationOption[];
}

export interface AiMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: AiAttachmentMeta[];
  extractedRecords?: AiExtractedRecordItem[];
  actionPlans?: AiActionPlan[];
  selectionPrompt?: AiDisambiguationPrompt;
  importSummary?: string;
  navigateTo?: NavSection;
  verifiedSources?: string[];
  authRequired?: boolean;
  clientRequestId?: string;
  status: 'complete' | 'error' | 'stopped';
  createdAt: string;
}

