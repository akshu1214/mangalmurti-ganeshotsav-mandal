import { AlertTriangle, KeyRound, Lock, ShieldCheck, Smartphone } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { api, setAuthToken, type AuthStatusResponse } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { ASSETS } from '../lib/utils';
import {
  sanitizeNameInput,
  sanitizePhoneInput,
  validateEmail,
  validateName,
  validatePhone,
} from '../lib/validation';
import type { AuthUser } from '../types/mandal';
import { Button, Input, Label, Modal, SafeImage } from './ui/primitives';

export type AuthModalMode = 'login' | 'reset';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  authStatus: AuthStatusResponse | null;
  initialMode?: AuthModalMode;
  onAuthenticated: (user: AuthUser) => Promise<void>;
}

export function AuthModal({
  open,
  onClose,
  authStatus,
  initialMode = 'login',
  onAuthenticated,
}: AuthModalProps) {
  const { t, tRole } = useI18n();
  const needsBootstrap = Boolean(
    authStatus && !authStatus.hasAdmin && !authStatus.envAdminConfigured,
  );

  const [mode, setMode] = useState<AuthModalMode>(initialMode);
  const [name, setName] = useState('');
  const [designation, setDesignation] = useState('Mandal Adhyaksha');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);

  // OTP Reset state
  const [resetStep, setResetStep] = useState<'request' | 'verify'>('request');
  const [maskedPhone, setMaskedPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setTouched({});
      setPassword('');
      setResetStep('request');
      setMaskedPhone('');
      setOtpCode('');
      setNewPassword('');
      setConfirmPassword('');
      setResendCooldown(0);
      if (needsBootstrap) {
        setDesignation('Mandal Adhyaksha');
      }
    }
  }, [open, initialMode, needsBootstrap]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const switchMode = (nextMode: AuthModalMode) => {
    setMode(nextMode);
    setTouched({});
    setPassword('');
    setResetStep('request');
    setMaskedPhone('');
    setOtpCode('');
    setNewPassword('');
    setConfirmPassword('');
  };

  const loginOrBootstrapErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (needsBootstrap) {
      const nameErr = validateName(name, 'Full name');
      if (nameErr) errs.name = nameErr;
      const desigErr = validateName(designation, 'Designation', { allowAmpersand: true });
      if (desigErr) errs.designation = desigErr;
      if (phone.trim()) {
        const phoneErr = validatePhone(phone, false);
        if (phoneErr) errs.phone = phoneErr;
      }
    }
    const emailErr = validateEmail(email);
    if (emailErr) errs.email = emailErr;
    if (!password || (needsBootstrap && password.length < 8)) {
      errs.password = needsBootstrap
        ? 'Password must be at least 8 characters.'
        : 'Password is required.';
    }
    return errs;
  }, [needsBootstrap, name, designation, phone, email, password]);

  const resetErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    const phoneErr = validatePhone(phone, true);
    if (phoneErr) errs.phone = phoneErr;
    if (email.trim()) {
      const emailErr = validateEmail(email, false);
      if (emailErr) errs.email = emailErr;
    }
    if (resetStep === 'verify') {
      if (!/^\d{6}$/.test(otpCode.trim())) {
        errs.otpCode = 'Enter the 6-digit OTP sent to your mobile.';
      }
      if (newPassword.length < 8) {
        errs.newPassword = 'New password must be at least 8 characters.';
      }
      if (confirmPassword !== newPassword) {
        errs.confirmPassword = 'Passwords do not match.';
      }
    }
    return errs;
  }, [phone, email, resetStep, otpCode, newPassword, confirmPassword]);

  const handleLoginOrBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({ name: true, designation: true, phone: true, email: true, password: true });
    if (Object.keys(loginOrBootstrapErrors).length > 0) {
      toast.error('Please fix the highlighted fields.');
      return;
    }
    setSubmitting(true);
    try {
      if (needsBootstrap) {
        const res = await api.bootstrapAdmin({
          name: name.trim(),
          email: email.trim(),
          phone: phone.trim() || undefined,
          password,
          designation: designation.trim(),
        });
        setAuthToken(res.token);
        toast.success(`${res.user.name} (${tRole(res.user.role)})`);
        await onAuthenticated(res.user);
        onClose();
      } else {
        const res = await api.login({ email: email.trim(), password });
        setAuthToken(res.token);
        toast.success(`${res.user.name} (${tRole(res.user.role)})`);
        await onAuthenticated(res.user);
        onClose();
      }
      setPassword('');
      setTouched({});
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setTouched((prev) => ({ ...prev, phone: true, email: true }));
    if (resetErrors.phone || resetErrors.email) {
      toast.error(resetErrors.phone || resetErrors.email);
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.sendResetOtp({
        phone: phone.trim(),
        email: email.trim() || undefined,
      });
      setMaskedPhone(res.maskedPhone);
      setResetStep('verify');
      setResendCooldown(res.resendCooldownSeconds || 60);
      toast.success(`6-digit OTP sent to ${res.maskedPhone}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not send OTP.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyAndReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({
      phone: true,
      email: true,
      otpCode: true,
      newPassword: true,
      confirmPassword: true,
    });
    if (Object.keys(resetErrors).length > 0) {
      toast.error(Object.values(resetErrors)[0]);
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.resetPasswordWithOtp({
        phone: phone.trim(),
        email: email.trim() || undefined,
        otp: otpCode.trim(),
        newPassword,
      });
      toast.success(res.message || 'Password reset successfully.');
      if (res.email) {
        setEmail(res.email);
      }
      switchMode('login');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not reset password.');
    } finally {
      setSubmitting(false);
    }
  };

  const modalTitle = needsBootstrap
    ? t('authClaimTitle')
    : mode === 'reset'
      ? t('authResetTitle')
      : t('committeeSignIn');

  const modalSubtitle = needsBootstrap
    ? t('authClaimSub')
    : mode === 'reset'
      ? t('authResetSub')
      : t('authLoginSub');

  const infoText = needsBootstrap
    ? t('authClaimInfo')
    : mode === 'reset'
      ? t('authResetInfo')
      : t('authLoginInfo');

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={modalTitle}
      subtitle={modalSubtitle}
      maxWidth="sm"
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3 p-3 rounded-lg bg-orange-50/70 dark:bg-orange-950/20 border border-orange-200/80 dark:border-orange-900/40">
          <SafeImage
            src={ASSETS.emblem}
            alt="UtsavMandala Crest"
            className="w-11 h-11 rounded-lg object-cover object-center shrink-0 border border-amber-200 dark:border-stone-700"
          />
          <div className="text-xs text-stone-700 dark:text-stone-300 leading-relaxed">
            {infoText}
          </div>
        </div>

        {!needsBootstrap && mode === 'reset' ? (
          <div className="space-y-4">
            {authStatus && authStatus.smsOtpConfigured === false && (
              <div className="flex items-start gap-2.5 p-3 rounded-lg border border-amber-300 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div className="leading-relaxed">
                  <strong>SMS gateway setup required:</strong> Configure Twilio (
                  <span className="font-mono text-[11px]">TWILIO_ACCOUNT_SID</span>,{' '}
                  <span className="font-mono text-[11px]">TWILIO_AUTH_TOKEN</span>,{' '}
                  <span className="font-mono text-[11px]">TWILIO_FROM_NUMBER</span>) or{' '}
                  <span className="font-mono text-[11px]">FAST2SMS_API_KEY</span> in Secrets to
                  deliver live SMS OTPs.
                </div>
              </div>
            )}

            {resetStep === 'request' ? (
              <form onSubmit={handleSendOtp} className="space-y-4" noValidate>
                <div>
                  <Label htmlFor="reset-phone">{t('mobileNumberLabel')}</Label>
                  <Input
                    id="reset-phone"
                    type="tel"
                    inputMode="numeric"
                    required
                    value={phone}
                    onBlur={() => setTouched((p) => ({ ...p, phone: true }))}
                    onChange={(e) => setPhone(sanitizePhoneInput(e.target.value))}
                    placeholder="e.g. 9822041184"
                    className={touched.phone && resetErrors.phone ? 'border-red-500' : undefined}
                  />
                  {touched.phone && resetErrors.phone && (
                    <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                      {resetErrors.phone}
                    </p>
                  )}
                </div>

                <div>
                  <Label htmlFor="reset-email">{t('optionalEmailLabel')}</Label>
                  <Input
                    id="reset-email"
                    type="email"
                    value={email}
                    onBlur={() => setTouched((p) => ({ ...p, email: true }))}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="member@mandal.org"
                    className={touched.email && resetErrors.email ? 'border-red-500' : undefined}
                  />
                  {touched.email && resetErrors.email && (
                    <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                      {resetErrors.email}
                    </p>
                  )}
                </div>

                <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => switchMode('login')}
                    className="w-full sm:w-auto"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    {t('backToSignIn')}
                  </Button>
                  <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
                    <Smartphone className="w-4 h-4" />
                    {submitting ? t('sendingOtp') : t('sendOtpBtn')}
                  </Button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleVerifyAndReset} className="space-y-4" noValidate>
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/25 px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <span className="text-emerald-900 dark:text-emerald-200">
                    OTP sent to <strong className="font-mono">{maskedPhone}</strong>
                  </span>
                  <button
                    type="button"
                    disabled={resendCooldown > 0 || submitting}
                    onClick={() => void handleSendOtp()}
                    className="font-semibold text-saffron-700 dark:text-amber-400 hover:underline disabled:opacity-50 disabled:no-underline cursor-pointer"
                  >
                    {resendCooldown > 0 ? `${t('resendOtpBtn')} (${resendCooldown}s)` : t('resendOtpBtn')}
                  </button>
                </div>

                <div>
                  <Label htmlFor="reset-otp">{t('otpCodeLabel')}</Label>
                  <Input
                    id="reset-otp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={otpCode}
                    onBlur={() => setTouched((p) => ({ ...p, otpCode: true }))}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    className={
                      touched.otpCode && resetErrors.otpCode
                        ? 'border-red-500 font-mono tracking-widest'
                        : 'font-mono tracking-widest'
                    }
                  />
                  {touched.otpCode && resetErrors.otpCode && (
                    <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                      {resetErrors.otpCode}
                    </p>
                  )}
                </div>

                <div>
                  <Label htmlFor="reset-new-pass">{t('newPasswordLabel')}</Label>
                  <Input
                    id="reset-new-pass"
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onBlur={() => setTouched((p) => ({ ...p, newPassword: true }))}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className={
                      touched.newPassword && resetErrors.newPassword ? 'border-red-500' : undefined
                    }
                  />
                  {touched.newPassword && resetErrors.newPassword && (
                    <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                      {resetErrors.newPassword}
                    </p>
                  )}
                </div>

                <div>
                  <Label htmlFor="reset-confirm-pass">{t('confirmNewPasswordLabel')}</Label>
                  <Input
                    id="reset-confirm-pass"
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onBlur={() => setTouched((p) => ({ ...p, confirmPassword: true }))}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className={
                      touched.confirmPassword && resetErrors.confirmPassword
                        ? 'border-red-500'
                        : undefined
                    }
                  />
                  {touched.confirmPassword && resetErrors.confirmPassword && (
                    <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                      {resetErrors.confirmPassword}
                    </p>
                  )}
                </div>

                <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setResetStep('request')}
                    className="w-full sm:w-auto"
                  >
                    Change Number
                  </Button>
                  <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
                    <KeyRound className="w-4 h-4" />
                    {submitting ? t('resettingPassword') : t('verifyAndResetBtn')}
                  </Button>
                </div>
              </form>
            )}
          </div>
        ) : (
          <form onSubmit={handleLoginOrBootstrapSubmit} className="space-y-4" noValidate>
            {needsBootstrap && (
              <>
                <div>
                  <Label htmlFor="auth-name">{t('adminFullName')}</Label>
                  <Input
                    id="auth-name"
                    required
                    value={name}
                    onBlur={() => setTouched((p) => ({ ...p, name: true }))}
                    onChange={(e) => setName(sanitizeNameInput(e.target.value))}
                    placeholder="e.g. Rajeshwar Kulkarni"
                    className={
                      touched.name && loginOrBootstrapErrors.name ? 'border-red-500' : undefined
                    }
                  />
                  {touched.name && loginOrBootstrapErrors.name && (
                    <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                      {loginOrBootstrapErrors.name}
                    </p>
                  )}
                </div>
                <div>
                  <Label htmlFor="auth-desig">{t('committeeDesignation')}</Label>
                  <Input
                    id="auth-desig"
                    required
                    value={designation}
                    onBlur={() => setTouched((p) => ({ ...p, designation: true }))}
                    onChange={(e) => setDesignation(sanitizeNameInput(e.target.value, true))}
                    placeholder="e.g. Mandal Adhyaksha"
                    className={
                      touched.designation && loginOrBootstrapErrors.designation
                        ? 'border-red-500'
                        : undefined
                    }
                  />
                  {touched.designation && loginOrBootstrapErrors.designation && (
                    <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                      {loginOrBootstrapErrors.designation}
                    </p>
                  )}
                </div>
                <div>
                  <Label htmlFor="auth-phone">{t('optionalMobileLabel')}</Label>
                  <Input
                    id="auth-phone"
                    type="tel"
                    inputMode="numeric"
                    value={phone}
                    onBlur={() => setTouched((p) => ({ ...p, phone: true }))}
                    onChange={(e) => setPhone(sanitizePhoneInput(e.target.value))}
                    placeholder="e.g. 9822041184"
                    className={
                      touched.phone && loginOrBootstrapErrors.phone ? 'border-red-500' : undefined
                    }
                  />
                  {touched.phone && loginOrBootstrapErrors.phone && (
                    <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                      {loginOrBootstrapErrors.phone}
                    </p>
                  )}
                </div>
              </>
            )}

            <div>
              <Label htmlFor="auth-email">{t('emailAddress')}</Label>
              <Input
                id="auth-email"
                type="email"
                required
                value={email}
                onBlur={() => setTouched((p) => ({ ...p, email: true }))}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@mandal.org"
                className={
                  touched.email && loginOrBootstrapErrors.email ? 'border-red-500' : undefined
                }
              />
              {touched.email && loginOrBootstrapErrors.email && (
                <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                  {loginOrBootstrapErrors.email}
                </p>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="auth-pass">
                  {needsBootstrap ? t('choosePassword') : t('passwordLabel')}
                </Label>
                {!needsBootstrap && (
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    className="text-xs font-semibold text-saffron-700 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    {t('resetPasswordOtp')}
                  </button>
                )}
              </div>
              <Input
                id="auth-pass"
                type="password"
                required
                minLength={needsBootstrap ? 8 : 1}
                value={password}
                onBlur={() => setTouched((p) => ({ ...p, password: true }))}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className={
                  touched.password && loginOrBootstrapErrors.password
                    ? 'border-red-500'
                    : undefined
                }
              />
              {touched.password && loginOrBootstrapErrors.password && (
                <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                  {loginOrBootstrapErrors.password}
                </p>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-2">
              <Button variant="outline" onClick={onClose} className="w-full sm:w-auto">
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
                {needsBootstrap ? (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    {submitting ? t('settingUp') : t('claimSuperAdminBtn')}
                  </>
                ) : (
                  <>
                    <Lock className="w-4 h-4" />
                    {submitting ? t('signingIn') : t('signIn')}
                  </>
                )}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
