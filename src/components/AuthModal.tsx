import { Eye, EyeOff, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, setAuthToken, type AuthStatusResponse } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { ASSETS, isDesktopPointer } from '../lib/utils';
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
  onAuthenticated,
}: AuthModalProps) {
  const { t, tRole } = useI18n();
  const needsBootstrap = Boolean(
    authStatus && !authStatus.hasAdmin && !authStatus.envAdminConfigured,
  );

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (open) {
      setPassword('');
      setConfirmPassword('');
      setShowPassword(false);
      setTouched({});
    }
  }, [open, needsBootstrap]);

  const errors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (needsBootstrap) {
      if (password.length < 8) {
        errs.password = 'Password must be at least 8 characters.';
      }
      if (confirmPassword !== password) {
        errs.confirmPassword = 'Passwords do not match.';
      }
    } else if (!password) {
      errs.password = 'Password is required.';
    }
    return errs;
  }, [needsBootstrap, password, confirmPassword]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    setTouched({ password: true, confirmPassword: true });
    if (Object.keys(errors).length > 0) {
      toast.error(Object.values(errors)[0]);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      if (needsBootstrap) {
        const res = await api.bootstrapAdmin({ password });
        setAuthToken(res.token);
        toast.success(`${res.user.name} (${tRole(res.user.role)})`);
        await onAuthenticated(res.user);
        onClose();
      } else {
        const res = await api.login({ password });
        setAuthToken(res.token);
        toast.success(`${res.user.name} (${tRole(res.user.role)})`);
        await onAuthenticated(res.user);
        onClose();
      }
      setPassword('');
      setConfirmPassword('');
      setTouched({});
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const modalTitle = needsBootstrap ? t('authClaimTitle') : t('committeeSignIn');
  const modalSubtitle = needsBootstrap ? t('authClaimSub') : t('authLoginSub');
  const infoText = needsBootstrap ? t('authClaimInfo') : t('authLoginInfo');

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
            priority
            className="w-11 h-11 rounded-lg object-cover object-center shrink-0 border border-amber-200 dark:border-stone-700"
          />
          <div className="text-base sm:text-xs text-stone-700 dark:text-stone-300 leading-relaxed">
            {infoText}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <Label htmlFor="auth-pass">
              {needsBootstrap ? t('choosePassword') : t('passwordLabel')}
            </Label>
            <div className="relative">
              <Input
                id="auth-pass"
                type={showPassword ? 'text' : 'password'}
                autoComplete={needsBootstrap ? 'new-password' : 'current-password'}
                required
                autoFocus={isDesktopPointer()}
                minLength={needsBootstrap ? 8 : 1}
                value={password}
                onBlur={() => setTouched((p) => ({ ...p, password: true }))}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className={
                  touched.password && errors.password ? 'border-red-500 pr-12' : 'pr-12'
                }
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-0.5 top-1/2 -translate-y-1/2 h-12 w-12 sm:h-9 sm:w-9 inline-flex items-center justify-center rounded-lg text-stone-500 hover:text-stone-700 dark:text-stone-400 dark:hover:text-stone-200 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-5 h-5 sm:w-4 sm:h-4" /> : <Eye className="w-5 h-5 sm:w-4 sm:h-4" />}
              </button>
            </div>
            <AnimatePresence initial={false}>
              {touched.password && errors.password && (
                <motion.p
                  key="auth-pass-err"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: 'easeOut' }}
                  className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 leading-snug animate-shake-x"
                >
                  {errors.password}
                </motion.p>
              )}
            </AnimatePresence>
          </div>

          {needsBootstrap && (
            <div>
              <Label htmlFor="auth-confirm-pass">{t('confirmNewPasswordLabel')}</Label>
              <Input
                id="auth-confirm-pass"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onBlur={() => setTouched((p) => ({ ...p, confirmPassword: true }))}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                className={
                  touched.confirmPassword && errors.confirmPassword ? 'border-red-500' : undefined
                }
              />
              <AnimatePresence initial={false}>
                {touched.confirmPassword && errors.confirmPassword && (
                  <motion.p
                    key="auth-confirm-err"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: 'easeOut' }}
                    className="text-[15px] sm:text-xs text-red-600 dark:text-red-400 mt-1.5 leading-snug animate-shake-x"
                  >
                    {errors.confirmPassword}
                  </motion.p>
                )}
              </AnimatePresence>
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-2">
            <Button variant="outline" onClick={onClose} className="w-full sm:w-auto">
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
              {needsBootstrap ? (
                <>
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  {submitting ? t('settingUp') : t('claimSuperAdminBtn')}
                </>
              ) : (
                <>
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Lock className="w-4 h-4" />
                  )}
                  {submitting ? t('signingIn') : t('signIn')}
                </>
              )}
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
