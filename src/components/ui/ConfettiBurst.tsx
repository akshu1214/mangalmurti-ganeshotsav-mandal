import { useEffect, useRef } from 'react';
import { CONFETTI_EVENT, prefersReducedMotion, type ConfettiPayload } from '../../lib/motion';

interface ConfettiPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  rot: number;
  vRot: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
}

const FESTIVE_PALETTE = [
  '#ea580c', // saffron-600
  '#f97316', // orange-500
  '#f59e0b', // amber/marigold
  '#fbbf24', // golden yellow
  '#fde68a', // warm cream gold
  '#dc2626', // vermilion accent
];

/**
 * On-demand celebration confetti overlay.
 * Completely idle (zero rAF loop) until triggerConfetti() fires.
 * Cleans up canvas, rAF loop, and event listeners automatically.
 */
export function ConfettiBurst() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let pieces: ConfettiPiece[] = [];
    let lastTime = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, lastTime ? (now - lastTime) / 1000 : 0.016);
      lastTime = now;

      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      const alive: ConfettiPiece[] = [];
      for (const p of pieces) {
        p.life += dt;
        if (p.life >= p.maxLife) continue;
        p.vy += 680 * dt; // natural gravity
        p.vx *= 0.992;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vRot * dt;
        p.alpha = Math.max(0, 1 - Math.pow(p.life / p.maxLife, 1.6));

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
        alive.push(p);
      }

      pieces = alive;
      if (pieces.length > 0) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = 0;
        lastTime = 0;
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    };

    const handleConfetti = (ev: Event) => {
      if (prefersReducedMotion()) return;
      const detail = (ev as CustomEvent<ConfettiPayload>).detail || {};
      const originX = detail.x ?? window.innerWidth * 0.5;
      const originY = detail.y ?? window.innerHeight * 0.34;
      const count = Math.min(detail.count ?? 68, 120);

      resize();

      for (let i = 0; i < count; i++) {
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.15;
        const speed = 220 + Math.random() * 440;
        pieces.push({
          x: originX + (Math.random() - 0.5) * 40,
          y: originY + (Math.random() - 0.5) * 20,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 60,
          w: 6 + Math.random() * 5,
          h: 3.5 + Math.random() * 4.5,
          rot: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 14,
          color: FESTIVE_PALETTE[i % FESTIVE_PALETTE.length],
          alpha: 1,
          life: 0,
          maxLife: 1.2 + Math.random() * 0.75,
        });
      }

      if (!rafId) {
        lastTime = 0;
        rafId = requestAnimationFrame(tick);
      }
    };

    resize();
    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener(CONFETTI_EVENT, handleConfetti);

    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener(CONFETTI_EVENT, handleConfetti);
      if (rafId) cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 z-[70] pointer-events-none w-full h-full print:hidden motion-reduce:hidden"
    />
  );
}
