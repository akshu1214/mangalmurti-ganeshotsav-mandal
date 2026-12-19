import { cn } from '../../lib/utils';

interface ParticleSpec {
  left: string;
  top: string;
  size: string;
  delay: string;
  duration: string;
  opacity: number;
  tone: string;
  sparkle?: boolean;
}

const AMBIENT_PARTICLES: ParticleSpec[] = [
  { left: '6%', top: '18%', size: '5px', delay: '0s', duration: '11s', opacity: 0.3, tone: 'bg-amber-400' },
  { left: '14%', top: '44%', size: '10px', delay: '-2s', duration: '5.5s', opacity: 0.26, tone: 'text-amber-400', sparkle: true },
  { left: '18%', top: '66%', size: '4px', delay: '-3s', duration: '14s', opacity: 0.24, tone: 'bg-saffron-400' },
  { left: '28%', top: '32%', size: '6px', delay: '-5s', duration: '13s', opacity: 0.22, tone: 'bg-amber-300' },
  { left: '42%', top: '80%', size: '4px', delay: '-2s', duration: '12s', opacity: 0.25, tone: 'bg-orange-400' },
  { left: '56%', top: '20%', size: '5px', delay: '-7s', duration: '15s', opacity: 0.24, tone: 'bg-amber-300' },
  { left: '68%', top: '14%', size: '9px', delay: '-3.5s', duration: '6.2s', opacity: 0.25, tone: 'text-saffron-400', sparkle: true },
  { left: '74%', top: '54%', size: '4px', delay: '-4s', duration: '13.5s', opacity: 0.28, tone: 'bg-saffron-400' },
  { left: '84%', top: '28%', size: '6px', delay: '-1s', duration: '12.5s', opacity: 0.24, tone: 'bg-amber-400' },
  { left: '91%', top: '48%', size: '11px', delay: '-1.5s', duration: '5.8s', opacity: 0.24, tone: 'text-amber-300', sparkle: true },
  { left: '93%', top: '74%', size: '4px', delay: '-6s', duration: '14.5s', opacity: 0.24, tone: 'bg-orange-300' },
];

const HERO_PARTICLES: ParticleSpec[] = [
  { left: '8%', top: '76%', size: '5px', delay: '0s', duration: '8s', opacity: 0.62, tone: 'bg-amber-200' },
  { left: '16%', top: '28%', size: '11px', delay: '-1.4s', duration: '4.4s', opacity: 0.58, tone: 'text-amber-200', sparkle: true },
  { left: '24%', top: '62%', size: '3.5px', delay: '-2.5s', duration: '9.5s', opacity: 0.48, tone: 'bg-amber-300' },
  { left: '36%', top: '82%', size: '4px', delay: '-4s', duration: '10.5s', opacity: 0.52, tone: 'bg-orange-200' },
  { left: '48%', top: '24%', size: '3px', delay: '-1.2s', duration: '8.8s', opacity: 0.48, tone: 'bg-yellow-200' },
  { left: '58%', top: '18%', size: '10px', delay: '-2.8s', duration: '4.8s', opacity: 0.52, tone: 'text-yellow-100', sparkle: true },
  { left: '64%', top: '74%', size: '5px', delay: '-5.5s', duration: '9.2s', opacity: 0.56, tone: 'bg-amber-200' },
  { left: '78%', top: '26%', size: '4px', delay: '-3s', duration: '10s', opacity: 0.5, tone: 'bg-amber-300' },
  { left: '86%', top: '42%', size: '12px', delay: '-0.8s', duration: '5.1s', opacity: 0.54, tone: 'text-amber-200', sparkle: true },
  { left: '90%', top: '70%', size: '4.5px', delay: '-6s', duration: '8.5s', opacity: 0.54, tone: 'bg-orange-200' },
];

/**
 * Lightweight, pure-CSS floating golden festive particles & twinkling 4-point sparkles.
 * Uses only GPU-composited transform & opacity keyframes (no canvas / RAF loops)
 * and automatically hides for reduced-motion users and printing.
 */
export function FestiveParticles({
  variant = 'ambient',
  className,
}: {
  variant?: 'ambient' | 'hero';
  className?: string;
}) {
  const particles = variant === 'hero' ? HERO_PARTICLES : AMBIENT_PARTICLES;

  return (
    <div
      aria-hidden="true"
      className={cn(
        'festive-particles pointer-events-none overflow-hidden select-none motion-reduce:hidden',
        variant === 'ambient' ? 'fixed inset-0 z-0 dark:opacity-60' : 'absolute inset-0 z-[1]',
        className,
      )}
    >
      {particles.map((p, idx) =>
        p.sparkle ? (
          <svg
            key={idx}
            viewBox="0 0 24 24"
            fill="currentColor"
            className={cn('absolute festive-sparkle', p.tone)}
            style={{
              left: p.left,
              top: p.top,
              width: p.size,
              height: p.size,
              opacity: p.opacity,
              animationDelay: p.delay,
              animationDuration: p.duration,
            }}
          >
            <path d="M12 1l2.3 8.7L23 12l-8.7 2.3L12 23l-2.3-8.7L1 12l8.7-2.3L12 1z" />
          </svg>
        ) : (
          <span
            key={idx}
            className={cn(
              'absolute rounded-full festive-particle',
              p.tone,
              variant === 'hero'
                ? 'shadow-[0_0_8px_2px_rgba(251,191,36,0.45)]'
                : 'shadow-[0_0_10px_2px_rgba(245,158,11,0.3)]',
            )}
            style={{
              left: p.left,
              top: p.top,
              width: p.size,
              height: p.size,
              opacity: p.opacity,
              animationDelay: p.delay,
              animationDuration: p.duration,
            }}
          />
        ),
      )}
    </div>
  );
}
