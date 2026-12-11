import React, { useEffect, useState } from 'react';
import { BrandOrbitalLogo } from './BrandOrbitalLogo.tsx';

interface AppSplashLoaderProps {
  /** Целевой процент готовности [0..100] */
  targetProgress: number;
  /** Готово ли приложение к показу (запускает плавный добег до 100% и fade-out) */
  isReady: boolean;
  /** Колбэк после полного завершения fade-out, чтобы размонтировать overlay */
  onFinished?: () => void;
}

/**
 * Лаконичный, плавный splash-экран загрузки AgentNexus:
 * чистый фон под текущую тему + фирменный 3D Canvas логотип + плавный прогресс в процентах.
 */
export const AppSplashLoader: React.FC<AppSplashLoaderProps> = ({
  targetProgress,
  isReady,
  onFinished,
}) => {
  const [displayProgress, setDisplayProgress] = useState(12);
  const [fadingOut, setFadingOut] = useState(false);

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (now - lastTs) / 1000));
      lastTs = now;

      setDisplayProgress((prev) => {
        const goal = isReady ? 100 : Math.min(92, Math.max(prev, targetProgress));
        if (prev >= goal) return prev;
        // Плавная, но живая скорость: быстрее добегает к 100% когда всё готово
        const speed = isReady ? 240 : 65;
        const next = Math.min(goal, prev + Math.max(18 * dt, (goal - prev) * dt * (isReady ? 10 : 3.2)) + speed * dt * 0.15);
        return next;
      });

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [targetProgress, isReady]);

  useEffect(() => {
    if (!isReady || displayProgress < 99.5) return;
    setFadingOut(true);
    const t = setTimeout(() => {
      onFinished?.();
    }, 220);
    return () => clearTimeout(t);
  }, [isReady, displayProgress, onFinished]);

  const pct = Math.min(100, Math.max(0, Math.round(displayProgress)));

  return (
    <div
      data-testid="app-splash-loader"
      role="status"
      aria-live="polite"
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#F8FAFC] dark:bg-[#0B0F19] transition-opacity duration-200 ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="flex flex-col items-center gap-5">
        <BrandOrbitalLogo variant="hero" size="lg" animated />

        <div className="flex flex-col items-center gap-2.5 w-44">
          <div className="w-full flex items-center justify-between text-xs">
            <span className="font-semibold tracking-tight text-slate-800 dark:text-slate-100">
              AgentNexus
            </span>
            <span
              data-testid="app-splash-percent"
              className="font-mono text-[11px] font-medium tabular-nums text-slate-500 dark:text-slate-400"
            >
              {pct}%
            </span>
          </div>

          <div
            data-testid="app-splash-progress-track"
            className="w-full h-1.5 rounded-full bg-slate-200/90 dark:bg-white/[0.08] overflow-hidden"
          >
            <div
              data-testid="app-splash-progress-fill"
              className="h-full rounded-full"
              style={{
                width: `${displayProgress.toFixed(1)}%`,
                background: 'linear-gradient(90deg, #0ea5e9 0%, #6366f1 55%, #f59e0b 100%)',
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
