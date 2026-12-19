import { Pencil, Plus, Search, Trash2, Users } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import {
  getAllPastAndCurrentYears,
  isDesktopPointer,
  todayYmd,
  useAutoCurrentYear,
  useDebouncedValue,
} from '../../lib/utils';
import {
  sanitizeNameInput,
  sanitizePhoneInput,
  validateName,
  validatePhone,
} from '../../lib/validation';
import { triggerConfetti } from '../../lib/motion';
import type { MandalSnapshot, Member } from '../../types/mandal';
import { Reveal } from '../ui/Reveal';
import {
  AnimatedCounter,
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Label,
  Modal,
  PaginationBar,
  Select,
} from '../ui/primitives';

interface MembersViewProps {
  snapshot: MandalSnapshot;
  onRefresh: () => Promise<void>;
  onRequireAuth: () => void;
  openCreateSignal?: number;
  onConsumeCreateSignal?: () => void;
}

interface MemberFormState {
  name: string;
  phone: string;
  role: string;
  responsibility: string;
}

const EMPTY_FORM: MemberFormState = {
  name: '',
  phone: '',
  role: '',
  responsibility: '',
};

export function MembersView({
  snapshot,
  onRefresh,
  onRequireAuth,
  openCreateSignal,
  onConsumeCreateSignal,
}: MembersViewProps) {
  const { members, permissions, festivalYears = [] } = snapshot;
  const currentYear = useAutoCurrentYear();

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [yearFilter, setYearFilter] = useState<string>('All');
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [form, setForm] = useState<MemberFormState>(EMPTY_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState<Member | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inFlightRef = useRef(false);
  const handledSignalRef = useRef(0);
  const PAGE_SIZE = 18;

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, yearFilter]);
  const latestRef = useRef({
    canManageMembers: permissions.canManageMembers,
    onRequireAuth,
    onConsumeCreateSignal,
  });
  latestRef.current = {
    canManageMembers: permissions.canManageMembers,
    onRequireAuth,
    onConsumeCreateSignal,
  };

  useEffect(() => {
    if (!openCreateSignal || openCreateSignal <= 0 || openCreateSignal === handledSignalRef.current) {
      return;
    }
    handledSignalRef.current = openCreateSignal;
    latestRef.current.onConsumeCreateSignal?.();
    if (!latestRef.current.canManageMembers) {
      latestRef.current.onRequireAuth();
    } else {
      setEditing(null);
      setForm(EMPTY_FORM);
      setErrors({});
      setModalOpen(true);
    }
  }, [openCreateSignal]);

  const availableYears = useMemo(
    () =>
      getAllPastAndCurrentYears(
        [
          ...festivalYears.map((y) => y.year),
          ...members.map((m) => Number(m.joiningDate?.slice(0, 4))),
        ],
        currentYear,
      ),
    [festivalYears, members, currentYear],
  );

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return members.filter((m) => {
      const yr = m.joiningDate?.slice(0, 4) || '';
      if (yearFilter !== 'All' && yr !== yearFilter) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.role.toLowerCase().includes(q) ||
        m.designation.toLowerCase().includes(q) ||
        m.phone.toLowerCase().includes(q)
      );
    });
  }, [members, debouncedSearch, yearFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedMembers = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage],
  );

  const openAdd = () => {
    if (!permissions.canManageMembers) {
      onRequireAuth();
      return;
    }
    setEditing(null);
    setForm(EMPTY_FORM);
    setErrors({});
    setModalOpen(true);
  };

  const openEdit = (m: Member) => {
    if (!permissions.canManageMembers) {
      onRequireAuth();
      return;
    }
    setEditing(m);
    setForm({
      name: m.name,
      phone: m.phone || '',
      role: m.role && m.role !== 'Member' ? m.role : '',
      responsibility: m.designation || '',
    });
    setErrors({});
    setModalOpen(true);
  };

  const requestDelete = (m: Member) => {
    if (!permissions.canManageMembers) {
      onRequireAuth();
      return;
    }
    setDeleting(m);
  };

  const liveValidation = useMemo(() => {
    const nameErr = validateName(form.name, 'Name');
    const phoneErr = form.phone.trim() ? validatePhone(form.phone, false) : null;
    const roleErr = form.role.trim()
      ? validateName(form.role, 'Role', { required: false, allowAmpersand: true })
      : null;

    const cleanName = form.name.trim().toLowerCase();
    const cleanPhoneDigits = form.phone.replace(/\D/g, '').slice(-10);
    const duplicateErr =
      cleanName.length >= 2 &&
      members.some((m) => {
        if (editing && m.id === editing.id) return false;
        const sameName = m.name.trim().toLowerCase() === cleanName;
        const mDigits = (m.phone || '').replace(/\D/g, '').slice(-10);
        const samePhone = cleanPhoneDigits.length === 10 && mDigits === cleanPhoneDigits;
        return sameName && (!cleanPhoneDigits || !mDigits || samePhone);
      })
        ? 'A member with this name/mobile already exists.'
        : null;

    const isFormValid = !nameErr && !phoneErr && !roleErr && !duplicateErr;
    return {
      nameErr: nameErr || duplicateErr,
      phoneErr,
      roleErr,
      isFormValid,
    };
  }, [form.name, form.phone, form.role, members, editing]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    const errs: Record<string, string> = {};

    if (liveValidation.nameErr) errs.name = liveValidation.nameErr;
    if (liveValidation.phoneErr) errs.phone = liveValidation.phoneErr;
    if (liveValidation.roleErr) errs.role = liveValidation.roleErr;

    setErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0]);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const payload = {
        name: form.name.trim(),
        phone: form.phone.trim(),
        role: form.role.trim() || 'Member',
        designation: form.responsibility.trim(),
        email: editing?.email || '',
        address: editing?.address || '',
        joiningDate: editing?.joiningDate || todayYmd(),
        status: editing?.status || ('Active' as const),
      };

      if (editing) {
        await api.updateMember(editing.id, payload);
        toast.success(`Updated ${payload.name}`);
      } else {
        await api.createMember(payload);
        triggerConfetti({ count: 52 });
        toast.success(`Added ${payload.name}`);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save member');
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting || inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const deletedId = deleting.id;
      await api.deleteMember(deletedId);
      if (editing?.id === deletedId) {
        setEditing(null);
        setModalOpen(false);
      }
      toast.success(`Removed ${deleting.name}`);
      setDeleting(null);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete member');
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const fieldRing = (value: string, err: string | null) => {
    if (!value.trim() && !err) return '';
    if (err) return 'border-red-500 dark:border-red-500 focus-visible:ring-red-500/30';
    return 'border-emerald-500 dark:border-emerald-500 focus-visible:ring-emerald-500/30';
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Minimal Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-[26px] sm:text-3xl font-bold tracking-tight leading-tight text-[#5A1818] dark:text-stone-50">
            Members
          </h1>
          <p className="text-base sm:text-sm text-stone-600 dark:text-stone-400 mt-1">
            मंडळ सदस्य ·{' '}
            <span className="font-mono font-semibold text-stone-900 dark:text-stone-100">
              <AnimatedCounter value={members.length} />
            </span>
          </p>
        </div>

        {permissions.canManageMembers && (
          <Button
            onClick={openAdd}
            className="w-full sm:w-auto rounded-xl px-5 bg-saffron-600 hover:bg-saffron-700 text-white shadow-sm"
          >
            <Plus className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" />
            <span>Add member · सदस्य जोडा</span>
          </Button>
        )}
      </div>

      {/* Search + Year Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
        <div className="relative w-full sm:max-w-sm">
          <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search members · सदस्य शोधा..."
            className="pl-10 rounded-xl bg-white dark:bg-[#1B1714] border-stone-200/90 dark:border-stone-800"
          />
        </div>
        <Select
          aria-label="Filter by Year"
          value={yearFilter}
          onChange={(e) => setYearFilter(e.target.value)}
          className="w-full sm:w-36 rounded-xl font-mono"
        >
          <option value="All">All Years</option>
          {availableYears.map((yr) => (
            <option key={yr} value={String(yr)}>
              {yr}
            </option>
          ))}
        </Select>
      </div>

      {/* Minimal Attractive Cards Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#1B1714]">
          <EmptyState
            icon={<Users className="w-5 h-5" />}
            title="No members found · सदस्य आढळले नाहीत"
            description={
              permissions.canManageMembers
                ? "Tap 'Add member' to add a Mandal member in seconds."
                : 'No members match the current search or year filter.'
            }
            action={
              permissions.canManageMembers ? (
                <Button onClick={openAdd} className="rounded-xl">
                  <Plus className="w-4 h-4" />
                  Add member · सदस्य जोडा
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-4">
        <Reveal direction="up" delay={30}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
          {pagedMembers.map((m, idx) => {
            const subParts = [
              m.role && m.role !== 'Member' ? m.role : '',
              m.designation,
              m.phone,
            ].filter(Boolean);

            return (
              <div
                key={m.id}
                style={{ animationDelay: `${Math.min((idx % 6) * 45, 240)}ms` }}
                className="group smooth-hover-card card-festive-sheen stagger-card-in rounded-2xl border border-stone-200/90 dark:border-stone-800 bg-white dark:bg-[#1B1714] px-4 py-4 sm:px-5 sm:py-4 shadow-[0_2px_10px_-4px_rgba(43,22,8,0.08)] dark:shadow-[0_4px_14px_-6px_rgba(0,0,0,0.42)] hover:border-saffron-300/80 dark:hover:border-amber-700/60 flex items-center justify-between gap-3 min-w-0"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-[19px] sm:text-[15px] font-semibold leading-snug text-stone-900 dark:text-stone-50 truncate">
                    {m.name}
                  </p>
                  {subParts.length > 0 && (
                    <p className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 truncate mt-1 leading-snug">
                      {subParts.join(' · ')}
                    </p>
                  )}
                </div>

                {permissions.canManageMembers && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEdit(m)}
                      aria-label={`Edit ${m.name}`}
                      title="Edit · संपादित करा"
                      className="h-12 w-12 sm:h-9 sm:w-9 rounded-xl inline-flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 active:scale-95 transition-all cursor-pointer"
                    >
                      <Pencil className="w-5 h-5 sm:w-4 sm:h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => requestDelete(m)}
                      aria-label={`Delete ${m.name}`}
                      title="Delete · हटवा"
                      className="h-12 w-12 sm:h-9 sm:w-9 rounded-xl inline-flex items-center justify-center text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 active:scale-95 transition-all cursor-pointer"
                    >
                      <Trash2 className="w-5 h-5 sm:w-4 sm:h-4" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        </Reveal>
        {totalPages > 1 && (
          <div className="rounded-2xl border border-stone-200/80 dark:border-stone-800 bg-white dark:bg-[#1B1714] overflow-hidden">
            <PaginationBar
              page={safePage}
              totalPages={totalPages}
              totalItems={filtered.length}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
            />
          </div>
        )}
        </div>
      )}

      {/* Minimal Add / Edit Member Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit member · सदस्य संपादित करा' : 'Add member · सदस्य जोडा'}
        maxWidth="md"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
            <Button
              variant="outline"
              onClick={() => setModalOpen(false)}
              className="w-full sm:w-auto rounded-xl"
            >
              Cancel · रद्द करा
            </Button>
            <Button
              type="submit"
              form="member-form"
              disabled={submitting || !liveValidation.isFormValid}
              className="w-full sm:w-auto rounded-xl px-5"
            >
              {submitting ? 'Saving...' : 'Save · जतन करा'}
            </Button>
          </div>
        }
      >
        <form id="member-form" onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <Label htmlFor="m-name">Name · नाव *</Label>
            <Input
              id="m-name"
              required
              autoFocus={isDesktopPointer()}
              value={form.name}
              onChange={(e) => {
                setForm({ ...form, name: sanitizeNameInput(e.target.value) });
                if (errors.name) setErrors((p) => ({ ...p, name: '' }));
              }}
              placeholder="e.g. A. B. Patil / राजेश कुलकर्णी"
              className={`rounded-xl ${fieldRing(form.name, form.name ? liveValidation.nameErr : errors.name || null)}`}
            />
            {(errors.name || (form.name && liveValidation.nameErr)) && (
              <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 animate-shake-x">
                {errors.name || liveValidation.nameErr}
              </p>
            )}
          </div>

          <div>
            <Label htmlFor="m-phone">Phone · फोन (10-digit Indian mobile)</Label>
            <Input
              id="m-phone"
              type="tel"
              inputMode="numeric"
              value={form.phone}
              onChange={(e) => {
                setForm({ ...form, phone: sanitizePhoneInput(e.target.value) });
                if (errors.phone) setErrors((p) => ({ ...p, phone: '' }));
              }}
              placeholder="e.g. 9820123456"
              className={`rounded-xl font-mono ${fieldRing(form.phone, form.phone ? liveValidation.phoneErr : errors.phone || null)}`}
            />
            {(errors.phone || (form.phone && liveValidation.phoneErr)) && (
              <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5">
                {errors.phone || liveValidation.phoneErr}
              </p>
            )}
          </div>

          <div>
            <Label htmlFor="m-role">Role · पद (अध्यक्ष, खजिनदार)</Label>
            <Input
              id="m-role"
              value={form.role}
              onChange={(e) => {
                setForm({ ...form, role: sanitizeNameInput(e.target.value, true) });
                if (errors.role) setErrors((p) => ({ ...p, role: '' }));
              }}
              placeholder="e.g. President, Treasurer, Volunteer"
              className={`rounded-xl ${fieldRing(form.role, form.role ? liveValidation.roleErr : errors.role || null)}`}
            />
            {(errors.role || (form.role && liveValidation.roleErr)) && (
              <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5">
                {errors.role || liveValidation.roleErr}
              </p>
            )}
          </div>

          <div>
            <Label htmlFor="m-resp">Responsibility · जबाबदारी</Label>
            <Input
              id="m-resp"
              value={form.responsibility}
              onChange={(e) => setForm({ ...form, responsibility: e.target.value })}
              placeholder="e.g. Decoration, Aarti, Collection"
              className="rounded-xl"
            />
          </div>

        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={handleDelete}
        loading={submitting}
        title="Delete member · सदस्य हटवा"
        description={`Remove "${deleting?.name}" from Mandal members?`}
      />
    </div>
  );
}
