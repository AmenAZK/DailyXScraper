import React, { useEffect, useRef, useState } from 'react';

export type RevealVariant = 'up' | 'scale' | 'slide-right' | 'blur-in' | 'rule-draw';

interface RevealProps {
  children: React.ReactNode;
  delayMs?: number;
  variant?: RevealVariant;
  className?: string;
}

/**
 * Editorial scroll choreography wrapper using IntersectionObserver.
 * Supports directional reveals, soft blur-focus entrances, scale blooms,
 * and broadsheet ink rule-draw animations.
 */
export const Reveal: React.FC<RevealProps> = ({
  children,
  delayMs = 0,
  variant = 'up',
  className = '',
}) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.unobserve(el);
            break;
          }
        }
      },
      { threshold: 0.05, rootMargin: '0px 0px -28px 0px' },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={`reveal-block reveal-${variant} ${visible ? 'is-visible' : ''} ${className}`.trim()}
      style={delayMs > 0 ? { transitionDelay: `${Math.min(delayMs, 420)}ms` } : undefined}
    >
      {children}
    </div>
  );
};

export function usePageScrollProgress(): { progress: number; scrolled: boolean } {
  const [state, setState] = useState({ progress: 0, scrolled: false });

  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const doc = document.documentElement;
        const scrollTop = window.scrollY || doc.scrollTop || 0;
        const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
        const pct = Math.min(100, Math.max(0, (scrollTop / maxScroll) * 100));
        // Expose clamped scroll depth to CSS for subtle masthead parallax without React churn
        doc.style.setProperty('--scroll-y', `${Math.min(scrollTop, 360)}px`);
        setState((prev) =>
          Math.abs(prev.progress - pct) < 0.15 && prev.scrolled === (scrollTop > 220)
            ? prev
            : { progress: pct, scrolled: scrollTop > 220 },
        );
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  return state;
}
