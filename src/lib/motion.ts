import { useEffect, useRef, useState } from 'react';

export const CONFETTI_EVENT = 'mandal:confetti';

export interface ConfettiPayload {
  x?: number;
  y?: number;
  count?: number;
}

/**
 * Checks the user's OS/browser reduced-motion accessibility preference.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Triggers a brief festive saffron/gold confetti celebration burst.
 * Safe no-op under prefers-reduced-motion or non-browser environments.
 */
export function triggerConfetti(payload: ConfettiPayload = {}): void {
  if (typeof window === 'undefined' || prefersReducedMotion()) return;
  window.dispatchEvent(new CustomEvent<ConfettiPayload>(CONFETTI_EVENT, { detail: payload }));
}

/**
 * IntersectionObserver-powered scroll reveal hook.
 * Zero continuous scroll event listeners; automatically disconnects once visible.
 */
export function useRevealOnScroll<T extends HTMLElement>(
  options: { threshold?: number; rootMargin?: string; once?: boolean } = {},
) {
  const { threshold = 0.08, rootMargin = '0px 0px -24px 0px', once = true } = options;
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState<boolean>(() => prefersReducedMotion());

  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    if (prefersReducedMotion() || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            if (once) observer.unobserve(entry.target);
          } else if (!once) {
            setVisible(false);
          }
        }
      },
      { threshold, rootMargin },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [threshold, rootMargin, once, visible]);

  return { ref, visible };
}

/**
 * Lightweight pointer-tracked 3D card tilt with smooth damped interpolation (lerp).
 * Updates direct DOM transforms (zero React re-renders), stops RAF loop immediately
 * when settled, and disables automatically on touch devices & reduced motion.
 */
export function useCardTilt<T extends HTMLElement>(enabled: boolean, maxDeg = 3.8) {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || prefersReducedMotion()) return;
    const isFinePointer = window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
    if (!isFinePointer) return;

    const el = ref.current;
    if (!el) return;

    let rafId = 0;
    let curRx = 0;
    let curRy = 0;
    let curY = 0;
    let curScale = 1;
    let tgtRx = 0;
    let tgtRy = 0;
    let tgtY = 0;
    let tgtScale = 1;
    let hovering = false;

    const prevTransition = el.style.transition;

    const tick = () => {
      const ease = hovering ? 0.14 : 0.1;
      curRx += (tgtRx - curRx) * ease;
      curRy += (tgtRy - curRy) * ease;
      curY += (tgtY - curY) * ease;
      curScale += (tgtScale - curScale) * ease;

      const done =
        Math.abs(tgtRx - curRx) < 0.02 &&
        Math.abs(tgtRy - curRy) < 0.02 &&
        Math.abs(tgtY - curY) < 0.04 &&
        Math.abs(tgtScale - curScale) < 0.0005;

      if (done) {
        curRx = tgtRx;
        curRy = tgtRy;
        curY = tgtY;
        curScale = tgtScale;
        if (!hovering) {
          el.style.transform = '';
          el.style.transition = prevTransition;
          rafId = 0;
          return;
        }
      }

      el.style.transform = `perspective(950px) rotateX(${curRx.toFixed(2)}deg) rotateY(${curRy.toFixed(2)}deg) translate3d(0, ${curY.toFixed(2)}px, 0) scale(${curScale.toFixed(4)})`;
      rafId = done ? 0 : requestAnimationFrame(tick);
    };

    const ensureLoop = () => {
      if (!rafId) rafId = requestAnimationFrame(tick);
    };

    const handleEnter = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      hovering = true;
      // Disable CSS transform transition while RAF smoothly drives transform
      el.style.transition = 'box-shadow 380ms cubic-bezier(0.22, 1, 0.36, 1), border-color 320ms cubic-bezier(0.22, 1, 0.36, 1), background-color 280ms ease';
      tgtY = -3;
      tgtScale = 1.012;
      ensureLoop();
    };

    const handleMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = (e.clientX - rect.left) / rect.width;
      const py = (e.clientY - rect.top) / rect.height;
      hovering = true;
      tgtRx = (0.5 - py) * maxDeg * 2;
      tgtRy = (px - 0.5) * maxDeg * 2;
      tgtY = -3;
      tgtScale = 1.012;
      ensureLoop();
    };

    const handleLeave = () => {
      hovering = false;
      tgtRx = 0;
      tgtRy = 0;
      tgtY = 0;
      tgtScale = 1;
      ensureLoop();
    };

    el.addEventListener('pointerenter', handleEnter, { passive: true });
    el.addEventListener('pointermove', handleMove, { passive: true });
    el.addEventListener('pointerleave', handleLeave, { passive: true });

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      el.removeEventListener('pointerenter', handleEnter);
      el.removeEventListener('pointermove', handleMove);
      el.removeEventListener('pointerleave', handleLeave);
      el.style.transform = '';
      el.style.transition = prevTransition;
    };
  }, [enabled, maxDeg]);

  return ref;
}

/**
 * Gentle pointer-driven micro-parallax for decorative hero elements (e.g. mandala motif).
 * Updates CSS custom properties (--px, --py) on the container with damped lerp.
 * Desktop fine-pointer only; zero continuous RAF loops when settled; respects reduced motion.
 */
export function useHeroParallax<T extends HTMLElement>(maxOffsetPx = 14) {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || prefersReducedMotion()) return;
    const isFinePointer = window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
    if (!isFinePointer) return;

    const el = ref.current;
    if (!el) return;

    let rafId = 0;
    let curX = 0;
    let curY = 0;
    let tgtX = 0;
    let tgtY = 0;

    const tick = () => {
      curX += (tgtX - curX) * 0.08;
      curY += (tgtY - curY) * 0.08;
      const done = Math.abs(tgtX - curX) < 0.05 && Math.abs(tgtY - curY) < 0.05;
      if (done) {
        curX = tgtX;
        curY = tgtY;
      }
      el.style.setProperty('--hero-px', `${curX.toFixed(2)}px`);
      el.style.setProperty('--hero-py', `${curY.toFixed(2)}px`);
      rafId = done ? 0 : requestAnimationFrame(tick);
    };

    const ensureLoop = () => {
      if (!rafId) rafId = requestAnimationFrame(tick);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      tgtX = nx * maxOffsetPx * 2;
      tgtY = ny * maxOffsetPx * 2;
      ensureLoop();
    };

    const onLeave = () => {
      tgtX = 0;
      tgtY = 0;
      ensureLoop();
    };

    el.addEventListener('pointermove', onMove, { passive: true });
    el.addEventListener('pointerleave', onLeave, { passive: true });

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
      el.style.removeProperty('--hero-px');
      el.style.removeProperty('--hero-py');
    };
  }, [maxOffsetPx]);

  return ref;
}

let rippleListenerActive = false;

/**
 * Installs a single delegated pointerdown ripple listener for all buttons.
 * Uses a singleton guard to prevent duplicate initialization and cleans up DOM nodes automatically.
 */
export function installGlobalButtonRipples(): () => void {
  if (typeof document === 'undefined' || rippleListenerActive) {
    return () => {};
  }
  rippleListenerActive = true;

  const onPointerDown = (e: PointerEvent) => {
    if (prefersReducedMotion()) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const btn = target.closest('button, [role="button"]') as HTMLElement | null;
    if (!btn || btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true') return;
    if (btn.classList.contains('no-ripple')) return;

    const rect = btn.getBoundingClientRect();
    if (rect.width < 18 || rect.height < 18) return;

    // Ensure button creates a containing block without overriding fixed/sticky/absolute positioning
    // and WITHOUT setting overflow: hidden on the button itself (which clips outer glows & badges).
    const pos = window.getComputedStyle(btn).position;
    if (pos === 'static') {
      btn.style.position = 'relative';
    }

    const layer = document.createElement('span');
    layer.className = 'btn-ripple-layer';
    layer.setAttribute('aria-hidden', 'true');

    const size = Math.max(rect.width, rect.height) * 1.45;
    const wave = document.createElement('span');
    wave.className = 'btn-ripple-wave';
    wave.style.width = `${size}px`;
    wave.style.height = `${size}px`;
    wave.style.left = `${e.clientX - rect.left - size / 2}px`;
    wave.style.top = `${e.clientY - rect.top - size / 2}px`;

    layer.appendChild(wave);
    btn.appendChild(layer);

    const removeLayer = () => {
      layer.remove();
    };
    wave.addEventListener('animationend', removeLayer, { once: true });
    // Safety fallback cleanup if animationend doesn't fire (e.g. element hidden mid-animation)
    window.setTimeout(removeLayer, 650);
  };

  document.addEventListener('pointerdown', onPointerDown, { passive: true });

  return () => {
    document.removeEventListener('pointerdown', onPointerDown);
    rippleListenerActive = false;
  };
}
