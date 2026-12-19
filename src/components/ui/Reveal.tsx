import React from 'react';
import { useRevealOnScroll } from '../../lib/motion';
import { cn } from '../../lib/utils';

interface RevealProps {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  direction?: 'up' | 'left' | 'right' | 'scale' | 'none';
}

/**
 * Scroll-triggered reveal container powered by IntersectionObserver.
 * Uses GPU-composited transform & opacity CSS transitions with zero scroll listeners.
 */
export function Reveal({
  children,
  className,
  delay = 0,
  direction = 'up',
}: RevealProps) {
  const { ref, visible } = useRevealOnScroll<HTMLDivElement>();

  return (
    <div
      ref={ref}
      className={cn(
        'reveal-item',
        `reveal-${direction}`,
        visible && 'reveal-visible',
        className,
      )}
      style={delay > 0 ? { transitionDelay: `${delay}ms` } : undefined}
    >
      {children}
    </div>
  );
}
