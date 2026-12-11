import {
  Check,
  DatabaseBackup,
  Lock,
  Plus,
  Shield,
  Trash2,
  UserCog,
} from 'lucide-react';
import React, { useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { triggerDownload } from '../../lib/exports';
import { useI18n } from '../../lib/i18n';
import { formatDateTime } from '../../lib/utils';
import {
  sanitizeNameInput,
  sanitizeNumberInput,
  sanitizePhoneInput,
  validateEmail,
  validateName,
  validatePhone,
  validateRequiredText,
} from '../../lib/validation';
import type { AuthUser, MandalSettings, MandalSnapshot, UserRole } from '../../types/mandal';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Input,
  Label,
  Modal,
  SegmentedTabs,
  Select,
  StatusLabel,
} from '../ui/primitives';

interface AdminViewProps {
  snapshot: MandalSnapshot;
  currentUser: AuthUser | null;
  onRefresh: () => Promise<void>;
  onRequireAuth: () => void;
}

const ROLES: UserRole[] = [
  'Super Admin',
  'Treasurer',
  'Secretary',
  'Committee Member',
  'Viewer',
];

const RBAC_MATRIX: { capability: string; roles: Record<UserRole, boolean> }[] = [
  {
    capability: 'Manage Users, Roles & Settings',
    roles: {
      'Super Admin': true,
      Treasurer: false,
      Secretary: false,
      'Committee Member': false,
      Viewer: false,
    },
  },
  {
    capability: 'Approve / Reject & Edit Expenses',
    roles: {
      'Super Admin': true,
      Treasurer: true,
      Secretary: false,
      'Committee Member': false,
      Viewer: false,
    },
  },
  {
    capability: 'Edit / Delete Donations',
    roles: {
      'Super Admin': true,
      Treasurer: true,
      Secretary: false,
      'Committee Member': false,
      Viewer: false,
    },
  },
  {
    capability: 'Record New Donations & Submit Expenses',
    roles: {
      'Super Admin': true,
      Treasurer: true,
      Secretary: true,
      'Committee Member': true,
      Viewer: false,
    },
  },
  {
    capability: 'Manage Mandal Members',
    roles: {
      'Super Admin': true,
      Treasurer: false,
      Secretary: true,
      'Committee Member': false,
      Viewer: false,
    },
  },
  {
    capability: 'Manage Gallery & Documents',
    roles: {
      'Super Admin': true,
      Treasurer: false,
      Secretary: true,
      'Committee Member': true,
      Viewer: false,
    },
  },
  {
    capability: 'View Unmasked PII & Audit Logs',
    roles: {
      'Super Admin': true,
      Treasurer: true,
      Secretary: false,
      'Committee Member': false,
      Viewer: false,
    },
  },
];

export function AdminView({ snapshot, currentUser, onRefresh, onRequireAuth }: AdminViewProps) {
  const { t, tRole, lang } = useI18n();
  const { permissions, settings, users = [], auditLogs = [] } = snapshot;

  const [tab, setTab] = useState<'rbac' | 'users' | 'settings' | 'audit'>('rbac');
  const [settingsForm, setSettingsForm] = useState<MandalSettings>(settings);
  const [budgetStr, setBudgetStr] = useState(String(settings.annualBudget));
  const [settingsErrors, setSettingsErrors] = useState<Record<string, string>>({});
  const [savingSettings, setSavingSettings] = useState(false);

  const [userModal, setUserModal] = useState(false);
  const [userForm, setUserForm] = useState({
    name: '',
    email: '',
    phone: '',
    password: '',
    role: 'Committee Member' as UserRole,
    designation: '',
  });
  const [userErrors, setUserErrors] = useState<Record<string, string>>({});
  const [editingPhoneUser, setEditingPhoneUser] = useState<AuthUser | null>(null);
  const [phoneDraft, setPhoneDraft] = useState('');
  const [deletingUser, setDeletingUser] = useState<AuthUser | null>(null);
  const [submitting, setSubmitting] = useState(false);

  React.useEffect(() => {
    setSettingsForm(settings);
    setBudgetStr(String(settings.annualBudget));
  }, [settings]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const nameErr = validateRequiredText(settingsForm.mandalName, 'Mandal Name', 2);
    if (nameErr) errs.mandalName = nameErr;
    const phoneErr = validatePhone(settingsForm.contactPhone, true);
    if (phoneErr) errs.contactPhone = phoneErr;
    if (!budgetStr.trim() || !/^\d+$/.test(budgetStr.trim())) {
      errs.annualBudget = 'Annual budget must contain numbers only.';
    }
    setSettingsErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0]);
      return;
    }

    setSavingSettings(true);
    try {
      await api.updateSettings({
        ...settingsForm,
        annualBudget: Number(budgetStr) || 0,
      });
      toast.success('Mandal profile & festival settings updated');
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update settings');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const nameErr = validateName(userForm.name, 'Full Name');
    if (nameErr) errs.name = nameErr;
    const desigErr = validateName(userForm.designation, 'Designation', { allowAmpersand: true });
    if (desigErr) errs.designation = desigErr;
    const emailErr = validateEmail(userForm.email, true);
    if (emailErr) errs.email = emailErr;
    if (userForm.phone.trim()) {
      const phoneErr = validatePhone(userForm.phone, false);
      if (phoneErr) errs.phone = phoneErr;
    }
    if (userForm.password.length < 8) {
      errs.password = 'Password must be at least 8 characters.';
    }
    setUserErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0]);
      return;
    }

    setSubmitting(true);
    try {
      await api.createUser({
        ...userForm,
        phone: userForm.phone.trim() || undefined,
      });
      toast.success(`Created ${userForm.role} account for ${userForm.name}`);
      setUserModal(false);
      setUserErrors({});
      setUserForm({
        name: '',
        email: '',
        phone: '',
        password: '',
        role: 'Committee Member',
        designation: '',
      });
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create user');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveUserPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPhoneUser) return;
    if (phoneDraft.trim()) {
      const phoneErr = validatePhone(phoneDraft, false);
      if (phoneErr) {
        toast.error(phoneErr);
        return;
      }
    }
    setSubmitting(true);
    try {
      await api.updateUser(editingPhoneUser.id, { phone: phoneDraft.trim() });
      toast.success(`Updated mobile number for ${editingPhoneUser.name}`);
      setEditingPhoneUser(null);
      setPhoneDraft('');
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update mobile number');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRoleChange = async (user: AuthUser, nextRole: UserRole) => {
    try {
      await api.updateUser(user.id, { role: nextRole });
      toast.success(`Updated ${user.name} role to ${nextRole}`);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update role');
    }
  };

  const handleToggleActive = async (user: AuthUser) => {
    try {
      await api.updateUser(user.id, { active: !user.active });
      toast.success(`${user.name} is now ${user.active ? 'suspended' : 'active'}`);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update user status');
    }
  };

  const handleDeleteUser = async () => {
    if (!deletingUser) return;
    setSubmitting(true);
    try {
      await api.deleteUser(deletingUser.id);
      toast.success(`Removed account ${deletingUser.name}`);
      setDeletingUser(null);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete account');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBackup = async () => {
    try {
      const backup = await api.downloadBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      triggerDownload(blob, `UtsavMandala_Backup_${new Date().toISOString().slice(0, 10)}.json`);
      toast.success('Database backup downloaded');
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Backup download failed');
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-stone-900 dark:text-stone-50">
            {t('adminTitle')}
          </h1>
          <p className="text-xs sm:text-sm text-stone-500 dark:text-stone-400 mt-0.5">
            {currentUser
              ? `${t('signedInAs')} ${currentUser.name} (${tRole(currentUser.role)})`
              : t('adminPreviewSub')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {permissions.canManageSettings && (
            <Button variant="outline" onClick={handleBackup} className="w-full sm:w-auto">
              <DatabaseBackup className="w-4 h-4" />
              {t('downloadBackup')}
            </Button>
          )}
          {!currentUser && (
            <Button onClick={onRequireAuth} className="w-full sm:w-auto">
              <Lock className="w-4 h-4" />
              {t('committeeSignIn')}
            </Button>
          )}
        </div>
      </div>

      <SegmentedTabs
        value={tab}
        onChange={setTab}
        options={[
          { value: 'rbac', label: t('tabRbac') },
          {
            value: 'users',
            label: t('tabUsers'),
            count: permissions.canManageUsers ? users.length : undefined,
          },
          { value: 'settings', label: t('tabSettings') },
          {
            value: 'audit',
            label: t('tabAudit'),
            count: permissions.canViewAuditLogs ? auditLogs.length : undefined,
          },
        ]}
      />

      {tab === 'rbac' && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t('rbacMatrixTitle')}</CardTitle>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                {t('rbacMatrixSub')}
              </p>
            </div>
          </CardHeader>
          {/* Mobile RBAC Cards */}
          <div className="md:hidden divide-y divide-stone-200/70 dark:divide-stone-800/80">
            {RBAC_MATRIX.map((row) => (
              <div key={row.capability} className="p-4 space-y-2">
                <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                  {row.capability}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {ROLES.filter((r) => row.roles[r]).map((r) => (
                    <span
                      key={r}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    >
                      <Check className="w-3 h-3" />
                      {tRole(r)}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Desktop RBAC Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-stone-200/80 dark:border-stone-800 text-xs font-medium text-stone-500">
                  <th className="py-3 px-5">{lang === 'mr' ? 'अधिकार' : 'Capability'}</th>
                  {ROLES.map((r) => (
                    <th key={r} className="py-3 px-3 text-center whitespace-nowrap">
                      {tRole(r)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800/80 text-sm">
                {RBAC_MATRIX.map((row) => (
                  <tr key={row.capability}>
                    <td className="py-3 px-5 font-medium text-stone-800 dark:text-stone-200">
                      {row.capability}
                    </td>
                    {ROLES.map((r) => (
                      <td key={r} className="py-3 px-3 text-center">
                        {row.roles[r] ? (
                          <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mx-auto" />
                        ) : (
                          <span className="text-stone-300 dark:text-stone-700">—</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === 'users' && (
        <Card>
          <CardHeader>
            <div className="min-w-0">
              <CardTitle>{t('authorizedAccountsTitle')}</CardTitle>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                {lang === 'mr'
                  ? 'खजिनदार, सचिव, समिती सदस्य आणि प्रेक्षक खाती तयार करा'
                  : 'Assign Treasurer, Secretary, Committee Member, and Viewer credentials'}
              </p>
            </div>
            {permissions.canManageUsers && (
              <Button
                size="sm"
                onClick={() => {
                  setUserErrors({});
                  setUserModal(true);
                }}
                className="shrink-0"
              >
                <Plus className="w-4 h-4" />
                {t('createAccountBtn')}
              </Button>
            )}
          </CardHeader>

          {!permissions.canManageUsers ? (
            <CardContent className="py-10 text-center space-y-3">
              <Shield className="w-8 h-8 mx-auto text-saffron-600" />
              <p className="text-sm font-medium">Super Admin access required</p>
              <p className="text-xs text-stone-500 max-w-md mx-auto">
                Sign in as a Super Admin to create committee user accounts, change roles, or revoke
                access.
              </p>
              <Button size="sm" onClick={onRequireAuth}>
                Sign In as Super Admin
              </Button>
            </CardContent>
          ) : (
            <>
              {/* Mobile Users Cards */}
              <div className="md:hidden divide-y divide-stone-200/70 dark:divide-stone-800/80">
                {users.map((u) => (
                  <div key={u.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                          {u.name}
                        </p>
                        <p className="text-xs text-stone-500 break-all">
                          {u.email} · {u.designation}
                          {u.phone ? ` · ${u.phone}` : ''}
                        </p>
                      </div>
                      <StatusLabel status={u.active ? 'Active' : 'Inactive'} />
                    </div>
                    <Select
                      value={u.role}
                      onChange={(e) => handleRoleChange(u, e.target.value as UserRole)}
                      disabled={currentUser?.id === u.id}
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {tRole(r)}
                        </option>
                      ))}
                    </Select>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
                      <span className="font-mono tabular-nums">
                        {formatDateTime(u.lastLoginAt)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setEditingPhoneUser(u);
                            setPhoneDraft(u.phone || '');
                          }}
                        >
                          {u.phone ? 'Edit Mobile' : 'Add Mobile'}
                        </Button>
                        {currentUser?.id !== u.id && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleToggleActive(u)}
                            >
                              {u.active ? 'Suspend' : 'Activate'}
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => setDeletingUser(u)}
                              className="text-red-600 hover:text-red-700 dark:text-red-400"
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Users Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-stone-200/80 dark:border-stone-800 text-xs font-medium text-stone-500">
                      <th className="py-3 px-5">User</th>
                      <th className="py-3 px-4">Role</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Last Sign In</th>
                      <th className="py-3 px-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800/80 text-sm">
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td className="py-3 px-5">
                          <div className="font-medium text-stone-900 dark:text-stone-100">
                            {u.name}
                          </div>
                          <div className="text-xs text-stone-500">
                            {u.email} · {u.designation}
                            {u.phone ? ` · ${u.phone}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <Select
                            value={u.role}
                            onChange={(e) => handleRoleChange(u, e.target.value as UserRole)}
                            className="h-8 text-xs w-44"
                            disabled={currentUser?.id === u.id}
                          >
                            {ROLES.map((r) => (
                              <option key={r} value={r}>
                                {tRole(r)}
                              </option>
                            ))}
                          </Select>
                        </td>
                        <td className="py-3 px-4">
                          <StatusLabel status={u.active ? 'Active' : 'Inactive'} />
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-stone-500">
                          {formatDateTime(u.lastLoginAt)}
                        </td>
                        <td className="py-3 px-5">
                          <div className="flex items-center justify-end gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setEditingPhoneUser(u);
                                setPhoneDraft(u.phone || '');
                              }}
                            >
                              {u.phone ? 'Edit Mobile' : 'Add Mobile'}
                            </Button>
                            {currentUser?.id !== u.id && (
                              <>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => handleToggleActive(u)}
                                >
                                  {u.active ? 'Suspend' : 'Activate'}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => setDeletingUser(u)}
                                  className="text-red-600 hover:text-red-700 dark:text-red-400"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      )}

      {tab === 'settings' && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t('mandalProfileTitle')}</CardTitle>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                {lang === 'mr'
                  ? 'देणगी पावत्या, उलटगणती आणि आर्थिक अहवालांमध्ये वापरली जाणारी माहिती'
                  : 'Used across donation receipts, countdown widget, and financial reports'}
              </p>
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveSettings} noValidate className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="s-name">Mandal Name</Label>
                  <Input
                    id="s-name"
                    value={settingsForm.mandalName}
                    onChange={(e) => {
                      setSettingsForm({ ...settingsForm, mandalName: e.target.value });
                      if (settingsErrors.mandalName) setSettingsErrors((p) => ({ ...p, mandalName: '' }));
                    }}
                    disabled={!permissions.canManageSettings}
                  />
                  {settingsErrors.mandalName && (
                    <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                      {settingsErrors.mandalName}
                    </p>
                  )}
                </div>
                <div>
                  <Label htmlFor="s-reg">Trust Registration Number</Label>
                  <Input
                    id="s-reg"
                    value={settingsForm.registrationNumber}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, registrationNumber: e.target.value })
                    }
                    disabled={!permissions.canManageSettings}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="s-tag">Tagline</Label>
                  <Input
                    id="s-tag"
                    value={settingsForm.tagline}
                    onChange={(e) => setSettingsForm({ ...settingsForm, tagline: e.target.value })}
                    disabled={!permissions.canManageSettings}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="s-addr">Mandal Office / Mandap Address</Label>
                  <Input
                    id="s-addr"
                    value={settingsForm.address}
                    onChange={(e) => setSettingsForm({ ...settingsForm, address: e.target.value })}
                    disabled={!permissions.canManageSettings}
                  />
                </div>
                <div>
                  <Label htmlFor="s-fest">Upcoming Festival Title</Label>
                  <Input
                    id="s-fest"
                    value={settingsForm.festivalName}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, festivalName: e.target.value })
                    }
                    disabled={!permissions.canManageSettings}
                  />
                </div>
                <div>
                  <Label htmlFor="s-budget">Annual Festival Budget (₹, numbers only)</Label>
                  <Input
                    id="s-budget"
                    type="text"
                    inputMode="numeric"
                    value={budgetStr}
                    onChange={(e) => {
                      const clean = sanitizeNumberInput(e.target.value, 10);
                      setBudgetStr(clean);
                      setSettingsForm({
                        ...settingsForm,
                        annualBudget: Number(clean) || 0,
                      });
                      if (settingsErrors.annualBudget) {
                        setSettingsErrors((p) => ({ ...p, annualBudget: '' }));
                      }
                    }}
                    disabled={!permissions.canManageSettings}
                  />
                  {settingsErrors.annualBudget && (
                    <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                      {settingsErrors.annualBudget}
                    </p>
                  )}
                </div>
                <div>
                  <Label htmlFor="s-start">Festival Start Date (Countdown Target)</Label>
                  <Input
                    id="s-start"
                    type="date"
                    value={settingsForm.festivalStartDate}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, festivalStartDate: e.target.value })
                    }
                    disabled={!permissions.canManageSettings}
                  />
                </div>
                <div>
                  <Label htmlFor="s-end">Visarjan End Date</Label>
                  <Input
                    id="s-end"
                    type="date"
                    value={settingsForm.festivalEndDate}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, festivalEndDate: e.target.value })
                    }
                    disabled={!permissions.canManageSettings}
                  />
                </div>
                <div>
                  <Label htmlFor="s-phone">Contact Phone (digits only)</Label>
                  <Input
                    id="s-phone"
                    type="tel"
                    inputMode="tel"
                    value={settingsForm.contactPhone}
                    onChange={(e) => {
                      setSettingsForm({
                        ...settingsForm,
                        contactPhone: sanitizePhoneInput(e.target.value),
                      });
                      if (settingsErrors.contactPhone) {
                        setSettingsErrors((p) => ({ ...p, contactPhone: '' }));
                      }
                    }}
                    disabled={!permissions.canManageSettings}
                  />
                  {settingsErrors.contactPhone && (
                    <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                      {settingsErrors.contactPhone}
                    </p>
                  )}
                </div>
                <div>
                  <Label htmlFor="s-upi">Official Mandal UPI ID</Label>
                  <Input
                    id="s-upi"
                    value={settingsForm.upiId}
                    onChange={(e) => setSettingsForm({ ...settingsForm, upiId: e.target.value })}
                    disabled={!permissions.canManageSettings}
                  />
                </div>
              </div>

              {permissions.canManageSettings ? (
                <div className="flex justify-end pt-2">
                  <Button type="submit" disabled={savingSettings} className="w-full sm:w-auto">
                    {savingSettings ? t('saving') : t('saveSettingsBtn')}
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-stone-500">
                  {lang === 'mr'
                    ? 'मंडळ सेटिंग्ज बदलण्यासाठी मुख्य प्रशासक म्हणून साइन इन करा.'
                    : 'Sign in as Super Admin to edit Mandal configuration.'}
                </p>
              )}
            </form>
          </CardContent>
        </Card>
      )}

      {tab === 'audit' && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t('auditTrailTitle')}</CardTitle>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                {t('auditTrailSub')}
              </p>
            </div>
          </CardHeader>
          {!permissions.canViewAuditLogs ? (
            <CardContent className="py-10 text-center space-y-3">
              <UserCog className="w-8 h-8 mx-auto text-saffron-600" />
              <p className="text-sm font-medium">
                {lang === 'mr'
                  ? 'केवळ मुख्य प्रशासक व खजिनदारांसाठी मर्यादित'
                  : 'Restricted to Super Admin & Treasurer'}
              </p>
              <Button size="sm" onClick={onRequireAuth}>
                {t('committeeSignIn')}
              </Button>
            </CardContent>
          ) : (
            <>
              {/* Mobile Audit Cards */}
              <div className="md:hidden divide-y divide-stone-200/70 dark:divide-stone-800/80">
                {auditLogs.map((log) => (
                  <div key={log.id} className="p-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-saffron-700 dark:text-amber-400">
                        {log.action} · {log.module}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-stone-500">
                        {formatDateTime(log.timestamp)}
                      </span>
                    </div>
                    <p className="text-xs text-stone-800 dark:text-stone-200">{log.summary}</p>
                    <p className="text-[11px] text-stone-500">
                      {log.actorName} · {log.actorRole}
                    </p>
                  </div>
                ))}
              </div>

              {/* Desktop Audit Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-stone-200/80 dark:border-stone-800 text-xs font-medium text-stone-500">
                      <th className="py-3 px-5">Timestamp</th>
                      <th className="py-3 px-4">Actor &amp; Role</th>
                      <th className="py-3 px-4">Action</th>
                      <th className="py-3 px-5">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800/80 text-sm">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-3 px-5 font-mono tabular-nums text-xs text-stone-500 whitespace-nowrap">
                          {formatDateTime(log.timestamp)}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <span className="font-medium text-stone-900 dark:text-stone-100">
                            {log.actorName}
                          </span>
                          <span className="text-stone-500"> · {log.actorRole}</span>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-saffron-700 dark:text-amber-400 whitespace-nowrap">
                          {log.action} · {log.module}
                        </td>
                        <td className="py-3 px-5 text-xs text-stone-700 dark:text-stone-300">
                          {log.summary}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      )}

      {/* Create Committee User Modal */}
      <Modal
        open={userModal}
        onClose={() => setUserModal(false)}
        title="Create Committee User Account"
        subtitle="Passwords are salted and hashed with scrypt on the server."
        maxWidth="md"
      >
        <form onSubmit={handleCreateUser} noValidate className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="u-name">Full Name (letters only) *</Label>
              <Input
                id="u-name"
                required
                value={userForm.name}
                onChange={(e) => {
                  setUserForm({ ...userForm, name: sanitizeNameInput(e.target.value) });
                  if (userErrors.name) setUserErrors((p) => ({ ...p, name: '' }));
                }}
                placeholder="e.g. Suresh Kulkarni"
              />
              {userErrors.name && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">{userErrors.name}</p>
              )}
            </div>
            <div>
              <Label htmlFor="u-desig">Designation (letters only) *</Label>
              <Input
                id="u-desig"
                required
                value={userForm.designation}
                onChange={(e) => {
                  setUserForm({ ...userForm, designation: sanitizeNameInput(e.target.value, true) });
                  if (userErrors.designation) setUserErrors((p) => ({ ...p, designation: '' }));
                }}
                placeholder="e.g. Chief Treasurer"
              />
              {userErrors.designation && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                  {userErrors.designation}
                </p>
              )}
            </div>
            <div>
              <Label htmlFor="u-email">Email *</Label>
              <Input
                id="u-email"
                type="email"
                required
                value={userForm.email}
                onChange={(e) => {
                  setUserForm({ ...userForm, email: e.target.value });
                  if (userErrors.email) setUserErrors((p) => ({ ...p, email: '' }));
                }}
              />
              {userErrors.email && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">{userErrors.email}</p>
              )}
            </div>
            <div>
              <Label htmlFor="u-role">Assigned Role *</Label>
              <Select
                id="u-role"
                value={userForm.role}
                onChange={(e) => setUserForm({ ...userForm, role: e.target.value as UserRole })}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {tRole(r)}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="u-phone">Mobile Number (for OTP reset)</Label>
              <Input
                id="u-phone"
                type="tel"
                inputMode="numeric"
                value={userForm.phone}
                onChange={(e) => {
                  setUserForm({ ...userForm, phone: sanitizePhoneInput(e.target.value) });
                  if (userErrors.phone) setUserErrors((p) => ({ ...p, phone: '' }));
                }}
                placeholder="e.g. 9822041184"
              />
              {userErrors.phone && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">{userErrors.phone}</p>
              )}
            </div>
            <div>
              <Label htmlFor="u-pass">{t('choosePassword')}</Label>
              <Input
                id="u-pass"
                type="password"
                minLength={8}
                required
                value={userForm.password}
                onChange={(e) => {
                  setUserForm({ ...userForm, password: e.target.value });
                  if (userErrors.password) setUserErrors((p) => ({ ...p, password: '' }));
                }}
              />
              {userErrors.password && (
                <p className="text-xs text-red-600 dark:text-red-400 mt-1">{userErrors.password}</p>
              )}
            </div>
          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-2">
            <Button variant="outline" onClick={() => setUserModal(false)} className="w-full sm:w-auto">
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
              {submitting ? t('saving') : t('createAccountBtn')}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(editingPhoneUser)}
        onClose={() => setEditingPhoneUser(null)}
        title="Update Registered Mobile Number"
        subtitle={
          editingPhoneUser
            ? `Used for SMS OTP password reset for ${editingPhoneUser.name} (${editingPhoneUser.email}).`
            : undefined
        }
        maxWidth="sm"
      >
        <form onSubmit={handleSaveUserPhone} noValidate className="space-y-4">
          <div>
            <Label htmlFor="edit-user-phone">10-Digit Mobile Number</Label>
            <Input
              id="edit-user-phone"
              type="tel"
              inputMode="numeric"
              value={phoneDraft}
              onChange={(e) => setPhoneDraft(sanitizePhoneInput(e.target.value))}
              placeholder="e.g. 9822041184"
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-2">
            <Button
              variant="outline"
              onClick={() => setEditingPhoneUser(null)}
              className="w-full sm:w-auto"
            >
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
              {submitting ? t('saving') : lang === 'mr' ? 'जतन करा' : 'Save Mobile'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deletingUser)}
        onClose={() => setDeletingUser(null)}
        onConfirm={handleDeleteUser}
        loading={submitting}
        title="Delete User Account"
        description={`Permanently revoke login access for ${deletingUser?.name} (${deletingUser?.role})?`}
      />
    </div>
  );
}
