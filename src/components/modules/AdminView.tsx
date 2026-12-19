import { AlertTriangle, Check, DatabaseBackup, Lock, Shield, Trash2, UserCog } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, type HealthStatusResponse } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { formatDateTime } from '../../lib/utils';
import {
  sanitizeNumberInput,
  sanitizePhoneInput,
  validateAmount,
  validatePhone,
} from '../../lib/validation';
import { triggerConfetti } from '../../lib/motion';
import type { AuthUser, MandalSettings, MandalSnapshot } from '../../types/mandal';
import { Reveal } from '../ui/Reveal';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Modal,
  PaginationBar,
  SegmentedTabs,
} from '../ui/primitives';

interface AdminViewProps {
  snapshot: MandalSnapshot;
  currentUser: AuthUser | null;
  onRefresh: () => Promise<void>;
  onRequireAuth: () => void;
}

const ACCESS_ROWS: { capability: string; admin: boolean; visitor: boolean }[] = [
  { capability: 'View Dashboard, Ledgers, Gallery & Reports', admin: true, visitor: true },
  { capability: 'Export / Print Receipts & Financial Reports', admin: true, visitor: true },
  { capability: 'Add, Edit & Delete Donations / Expenses', admin: true, visitor: false },
  { capability: 'Add, Edit & Delete Mandal Members', admin: true, visitor: false },
  { capability: 'Upload Photos, Videos & Official Documents', admin: true, visitor: false },
  { capability: 'Add Festival Years & Import Excel / PDF Files', admin: true, visitor: false },
  { capability: 'Edit Mandal Settings, Audit Logs & JSON Backup', admin: true, visitor: false },
];

export function AdminView({ snapshot, currentUser, onRefresh, onRequireAuth }: AdminViewProps) {
  const { lang, t, tRole } = useI18n();
  const { permissions, settings, auditLogs = [] } = snapshot;

  const [tab, setTab] = useState<'settings' | 'access' | 'audit'>('settings');
  const [settingsForm, setSettingsForm] = useState<MandalSettings>(settings);
  const [budgetStr, setBudgetStr] = useState(String(settings.annualBudget));
  const [settingsErrors, setSettingsErrors] = useState<Record<string, string>>({});
  const [savingSettings, setSavingSettings] = useState(false);

  const [health, setHealth] = useState<HealthStatusResponse | null>(null);
  const [purgeModalOpen, setPurgeModalOpen] = useState(false);
  const [purgeConfirmText, setPurgeConfirmText] = useState('');
  const [purging, setPurging] = useState(false);
  const [auditPage, setAuditPage] = useState(1);
  const inFlightRef = useRef(false);
  const AUDIT_PAGE_SIZE = 20;

  const auditTotalPages = Math.max(1, Math.ceil(auditLogs.length / AUDIT_PAGE_SIZE));
  const safeAuditPage = Math.min(auditPage, auditTotalPages);
  const pagedAuditLogs = useMemo(
    () => auditLogs.slice((safeAuditPage - 1) * AUDIT_PAGE_SIZE, safeAuditPage * AUDIT_PAGE_SIZE),
    [auditLogs, safeAuditPage],
  );

  useEffect(() => {
    setSettingsForm(settings);
    setBudgetStr(String(settings.annualBudget));
  }, [settings]);

  useEffect(() => {
    if (!permissions.canManageSettings) return;
    let active = true;
    api
      .getHealth()
      .then((res) => {
        if (active) setHealth(res);
      })
      .catch(() => {
        // Ignore transient health check error
      });
    return () => {
      active = false;
    };
  }, [permissions.canManageSettings]);

  const totalBusinessRecords =
    snapshot.donations.length +
    snapshot.expenses.length +
    snapshot.members.length +
    snapshot.gallery.length +
    snapshot.documents.length;

  const handlePurgeAllData = async () => {
    if (inFlightRef.current) return;
    if (!permissions.canManageSettings) {
      onRequireAuth();
      return;
    }
    if (purgeConfirmText.trim().toUpperCase() !== 'DELETE ALL') {
      toast.error('Please type DELETE ALL to confirm permanent deletion.');
      return;
    }
    inFlightRef.current = true;
    setPurging(true);
    try {
      const res = await api.purgeAllData();
      toast.success(
        lang === 'mr'
          ? `सर्व ${res.totalDeleted} नोंदी कायमस्वरूपी हटवल्या गेल्या.`
          : `Permanently deleted ${res.totalDeleted} record(s) from the database.`,
      );
      setPurgeModalOpen(false);
      setPurgeConfirmText('');
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Permanent deletion failed');
    } finally {
      inFlightRef.current = false;
      setPurging(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    if (!permissions.canManageSettings) {
      onRequireAuth();
      return;
    }

    const errs: Record<string, string> = {};
    if (settingsForm.mandalName.trim().length < 2) {
      errs.mandalName = 'Mandal name must be at least 2 characters.';
    }
    const phoneErr = validatePhone(settingsForm.contactPhone, true);
    if (phoneErr) errs.contactPhone = phoneErr;
    const budgetErr = validateAmount(budgetStr, 'Annual budget');
    if (budgetErr) errs.annualBudget = budgetErr;

    setSettingsErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0]);
      return;
    }

    inFlightRef.current = true;
    setSavingSettings(true);
    try {
      await api.updateSettings({
        ...settingsForm,
        annualBudget: Number(budgetStr),
      });
      triggerConfetti({ count: 50 });
      toast.success('Mandal profile & festival settings updated');
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update settings');
    } finally {
      inFlightRef.current = false;
      setSavingSettings(false);
    }
  };

  const handleBackup = async () => {
    if (inFlightRef.current) return;
    if (!permissions.canManageSettings) {
      onRequireAuth();
      return;
    }
    inFlightRef.current = true;
    try {
      const backup = await api.downloadBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mandal-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Full database backup JSON downloaded');
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Backup download failed');
    } finally {
      inFlightRef.current = false;
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-[26px] sm:text-2xl font-bold leading-tight text-stone-900 dark:text-stone-50">
            {t('adminTitle')}
          </h1>
          <p className="text-base sm:text-sm text-stone-500 dark:text-stone-400 mt-1 leading-relaxed">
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
          { value: 'settings', label: t('tabSettings') },
          { value: 'access', label: lang === 'mr' ? 'प्रवेश धोरण' : 'Access Policy' },
          {
            value: 'audit',
            label: t('tabAudit'),
            count: permissions.canViewAuditLogs ? auditLogs.length : undefined,
          },
        ]}
      />

      {tab === 'settings' && (
        <div className="space-y-5">
          {permissions.canManageSettings && health?.storageWarning && (
            <div className="flex items-start gap-3 p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300/80 dark:border-amber-800/70 text-[15px] sm:text-xs text-amber-950 dark:text-amber-200">
              <AlertTriangle className="w-5 h-5 sm:w-4 sm:h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <div className="space-y-1">
                <p className="font-semibold">Database Persistence Notice</p>
                <p className="leading-relaxed">{health.storageWarning}</p>
              </div>
            </div>
          )}

          <Reveal direction="up" delay={20}>
          <Card>
            <CardHeader>
              <div>
                <CardTitle className="text-[20px] sm:text-base">{t('mandalProfileTitle')}</CardTitle>
                <p className="text-[15px] sm:text-xs text-stone-500 dark:text-stone-400 mt-1 leading-relaxed">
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
                      <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 sm:mt-1">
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
                      <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 sm:mt-1">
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
                      <p className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 sm:mt-1">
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
                  <p className="text-[15px] sm:text-xs text-stone-500 leading-relaxed">
                    {lang === 'mr'
                      ? 'मंडळ सेटिंग्ज बदलण्यासाठी मुख्य प्रशासक म्हणून साइन इन करा.'
                      : 'Sign in as Super Admin to edit Mandal configuration.'}
                  </p>
                )}
              </form>
            </CardContent>
          </Card>
          </Reveal>

          {permissions.canManageSettings && (
            <Card className="border-red-200/80 dark:border-red-900/50">
              <CardHeader>
                <div>
                  <CardTitle className="text-[20px] sm:text-base text-red-700 dark:text-red-400">
                    {lang === 'mr' ? 'कायमस्वरूपी डेटा व्यवस्थापन' : 'Permanent Data Management'}
                  </CardTitle>
                  <p className="text-[15px] sm:text-xs text-stone-500 dark:text-stone-400 mt-1 leading-relaxed">
                    {lang === 'mr'
                      ? 'सर्व देणग्या, खर्च, सदस्य, गॅलरी, कागदपत्रे आणि ऐतिहासिक वर्षे कायमस्वरूपी हटवा. प्रशासक खाते आणि मंडळ सेटिंग्ज सुरक्षित राहतील.'
                      : 'Permanently erase all Donations, Expenses, Members, Gallery items, Documents, and Historical Years from the database. Admin login, settings, and tables stay intact.'}
                  </p>
                </div>
              </CardHeader>
              <CardContent className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="text-[15px] sm:text-xs text-stone-600 dark:text-stone-400 space-y-1.5 leading-relaxed">
                  <p>
                    {lang === 'mr' ? 'सध्याच्या नोंदी:' : 'Current records in database:'}{' '}
                    <span className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                      {snapshot.donations.length} donations · {snapshot.expenses.length} expenses ·{' '}
                      {snapshot.members.length} members · {snapshot.gallery.length} gallery ·{' '}
                      {snapshot.documents.length} documents
                    </span>
                  </p>
                  <p>
                    {lang === 'mr'
                      ? 'एकदा हटवलेला डेटा कधीही आपोआप परत येणार नाही.'
                      : 'Deleted data is permanently removed at the database level and will never auto-restore.'}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => {
                    setPurgeConfirmText('');
                    setPurgeModalOpen(true);
                  }}
                  disabled={totalBusinessRecords === 0 && snapshot.festivalYears.length <= 1}
                  className="w-full sm:w-auto shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                  {lang === 'mr' ? 'सर्व डेटा कायमस्वरूपी हटवा' : 'Delete All Records'}
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {tab === 'access' && (
        <Reveal direction="up" delay={20}>
        <Card>
          <CardHeader>
            <div>
              <CardTitle className="text-[20px] sm:text-base">
                {lang === 'mr' ? 'प्रशासक व प्रेक्षक प्रवेश धोरण' : 'Super Admin & Visitor Access Policy'}
              </CardTitle>
              <p className="text-[15px] sm:text-xs text-stone-500 dark:text-stone-400 mt-1 leading-relaxed">
                {lang === 'mr'
                  ? 'फक्त मुख्य प्रशासक ADMIN_PASSCODE पासवर्डने साइन इन करू शकतात; इतर सर्व प्रेक्षक फक्त माहिती पाहू शकतात.'
                  : 'Only Super Admin signs in using ADMIN_PASSCODE. No signup is needed — all other visitors have view-only access.'}
              </p>
            </div>
          </CardHeader>

          <CardContent className="pt-0 pb-4">
            <div className="flex items-start gap-2.5 p-3.5 sm:p-3 rounded-lg bg-orange-50/70 dark:bg-orange-950/20 border border-orange-200/80 dark:border-orange-900/40 text-[15px] sm:text-xs text-stone-700 dark:text-stone-300">
              <Shield className="w-5 h-5 sm:w-4 sm:h-4 shrink-0 mt-0.5 text-saffron-600 dark:text-amber-400" />
              <div className="leading-relaxed">
                {lang === 'mr'
                  ? 'प्रशासक पासवर्ड बदलण्यासाठी Vercel Environment Variables किंवा .env.local मधील ADMIN_PASSCODE अपडेट करून पुन्हा डिप्लॉय करा.'
                  : 'To change the Super Admin sign-in password, update ADMIN_PASSCODE in your Vercel Environment Variables (or .env.local) and redeploy.'}
              </div>
            </div>
          </CardContent>

          {/* Mobile Access Policy Cards */}
          <div className="md:hidden divide-y divide-stone-200/70 dark:divide-stone-800/80 border-t border-stone-200/80 dark:border-stone-800">
            {ACCESS_ROWS.map((row) => (
              <div key={row.capability} className="px-4 py-3.5 space-y-2">
                <p className="text-base font-semibold text-stone-800 dark:text-stone-200 leading-snug">
                  {row.capability}
                </p>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[15px]">
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium">
                    <Check className="w-4 h-4" />
                    {lang === 'mr' ? 'मुख्य प्रशासक' : 'Super Admin'}
                  </span>
                  <span
                    className={
                      row.visitor
                        ? 'inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium'
                        : 'text-stone-400 dark:text-stone-500'
                    }
                  >
                    {row.visitor ? <Check className="w-4 h-4" /> : null}
                    {lang === 'mr' ? 'प्रेक्षक' : 'Visitors'}: {row.visitor ? 'Allowed' : 'View Only'}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Access Policy Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-y border-stone-200/80 dark:border-stone-800 text-xs font-medium text-stone-500">
                  <th className="py-3 px-5">{lang === 'mr' ? 'अधिकार' : 'Capability'}</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">
                    {lang === 'mr' ? 'मुख्य प्रशासक' : 'Super Admin'}
                  </th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">
                    {lang === 'mr' ? 'प्रेक्षक (Visitor)' : 'Visitors'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200/70 dark:divide-stone-800/80 text-sm">
                {ACCESS_ROWS.map((row) => (
                  <tr key={row.capability} className="premium-table-row">
                    <td className="py-3 px-5 font-medium text-stone-800 dark:text-stone-200">
                      {row.capability}
                    </td>
                    <td className="py-3 px-4 text-center">
                      {row.admin ? (
                        <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mx-auto" />
                      ) : (
                        <span className="text-stone-300 dark:text-stone-700">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center">
                      {row.visitor ? (
                        <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mx-auto" />
                      ) : (
                        <span className="text-stone-300 dark:text-stone-700">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        </Reveal>
      )}

      {tab === 'audit' && (
        <Reveal direction="up" delay={20}>
        <Card>
          <CardHeader>
            <div>
              <CardTitle className="text-[20px] sm:text-base">{t('auditTrailTitle')}</CardTitle>
              <p className="text-[15px] sm:text-xs text-stone-500 dark:text-stone-400 mt-1 leading-relaxed">
                {t('auditTrailSub')}
              </p>
            </div>
          </CardHeader>
          {!permissions.canViewAuditLogs ? (
            <CardContent className="py-10 text-center space-y-3.5">
              <UserCog className="w-9 h-9 mx-auto text-saffron-600" />
              <p className="text-base sm:text-sm font-semibold">
                {lang === 'mr'
                  ? 'केवळ मुख्य प्रशासकासाठी मर्यादित'
                  : 'Restricted to Super Admin'}
              </p>
              <Button size="sm" onClick={onRequireAuth}>
                {t('committeeSignIn')}
              </Button>
            </CardContent>
          ) : (
            <>
              <div className="md:hidden divide-y divide-stone-200/70 dark:divide-stone-800/80">
                {pagedAuditLogs.map((log) => (
                  <div key={log.id} className="p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[15px] font-semibold text-saffron-700 dark:text-amber-400">
                        {log.action} · {log.module}
                      </span>
                      <span className="font-mono tabular-nums text-sm text-stone-500">
                        {formatDateTime(log.timestamp)}
                      </span>
                    </div>
                    <p className="text-base text-stone-800 dark:text-stone-200 leading-relaxed">
                      {log.summary}
                    </p>
                    <p className="text-[15px] text-stone-500">
                      {log.actorName} · {log.actorRole}
                    </p>
                  </div>
                ))}
              </div>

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
                    {pagedAuditLogs.map((log) => (
                      <tr key={log.id} className="premium-table-row">
                        <td className="py-3 px-5 font-mono tabular-nums text-xs text-stone-500 whitespace-nowrap">
                          {formatDateTime(log.timestamp)}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <span className="font-medium text-stone-900 dark:text-stone-100">
                            {log.actorName}
                          </span>
                          <span className="text-stone-500"> · {log.actorRole}</span>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-saffron-700 dark:text-amber-400">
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

              <PaginationBar
                page={safeAuditPage}
                totalPages={auditTotalPages}
                totalItems={auditLogs.length}
                pageSize={AUDIT_PAGE_SIZE}
                onPageChange={setAuditPage}
              />
            </>
          )}
        </Card>
        </Reveal>
      )}
      <Modal
        open={purgeModalOpen}
        onClose={() => {
          if (!purging) setPurgeModalOpen(false);
        }}
        title={lang === 'mr' ? 'सर्व डेटा कायमस्वरूपी हटवायचा का?' : 'Permanently Delete All Records?'}
      >
        <div className="space-y-4">
          <p className="text-base sm:text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
            {lang === 'mr'
              ? 'ही क्रिया पूर्ववत करता येत नाही. प्रशासक लॉगिन, सेटिंग्ज आणि डेटाबेस रचना सुरक्षित राहील.'
              : 'This permanently erases all business records from the database and cannot be undone. Admin login, Mandal settings, and tables are preserved.'}
          </p>
          <div className="rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 p-3.5 sm:p-3 text-[15px] sm:text-xs text-red-800 dark:text-red-300 space-y-1.5 leading-relaxed">
            <p className="font-semibold">Records to be permanently erased:</p>
            <p className="font-mono">
              {snapshot.donations.length} Donations · {snapshot.expenses.length} Expenses ·{' '}
              {snapshot.members.length} Members · {snapshot.gallery.length} Gallery ·{' '}
              {snapshot.documents.length} Documents · Historical Year Ledgers
            </p>
          </div>
          <div>
            <Label htmlFor="purge-confirm-input">
              Type <span className="font-mono font-bold text-red-600">DELETE ALL</span> to confirm
            </Label>
            <Input
              id="purge-confirm-input"
              value={purgeConfirmText}
              onChange={(e) => setPurgeConfirmText(e.target.value)}
              placeholder="DELETE ALL"
              autoComplete="off"
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPurgeModalOpen(false)}
              disabled={purging}
              className="w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handlePurgeAllData}
              disabled={purging || purgeConfirmText.trim().toUpperCase() !== 'DELETE ALL'}
              className="w-full sm:w-auto"
            >
              {purging ? 'Deleting...' : 'Permanently Delete All'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
