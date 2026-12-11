import React, { useEffect, useRef } from 'react';
import { OrbitalVariant, renderBrandOrbitalFrame } from '../services/brandOrbitalRenderer.ts';

export type BrandLogoVariant = OrbitalVariant;
export type BrandLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface BrandOrbitalLogoProps {
  variant?: BrandLogoVariant;
  size?: BrandLogoSize;
  sizePx?: number;
  animated?: boolean;
  className?: string;
  alt?: string;
}

const SIZE_PX: Record<BrandLogoSize, number> = {
  xs: 18,
  sm: 24,
  md: 36,
  lg: 92,
  xl: 156,
};

/**
 * 100% Canvas-компонент фирменного 3D-орбитального логотипа и лоадера AgentNexus.
 *
 * - `hero`: полноразмерный 3D-атом (4 объёмные орбиты, 4 светящихся шара-молекулы с плазменными
 *   шлейфами, микро-частицы, Z-сортированная неоновая монограмма AN с искрой + 3D-отклик на мышь).
 * - `loader`: компактный 3D-лоадер (3 контрастные орбиты, 3 быстрых 3D-шара со шлейфами,
 *   пульсирующее неоновое ядро — идеально читается от 14px до 36px на любой теме).
 * - `badge`: статичный Retina 3D-рендер логотипа на Canvas без растрового фона (0% CPU).
 */
export const BrandOrbitalLogo: React.FC<BrandOrbitalLogoProps> = ({
  variant = 'badge',
  size = 'md',
  sizePx,
  animated = true,
  className = '',
  alt = 'AgentNexus',
}) => {
  const px = sizePx ?? SIZE_PX[size];
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerTargetRef = useRef({ x: 0, y: 0 });
  const pointerSmoothRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const shouldAnimate = animated && variant !== 'badge' && !prefersReduced;

    const setupCanvasDpr = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const targetW = Math.max(1, Math.round(px * dpr));
      const targetH = Math.max(1, Math.round(px * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    setupCanvasDpr();

    // Статичный однократный рендер для badge или reduced-motion
    if (!shouldAnimate) {
      renderBrandOrbitalFrame({
        ctx,
        size: px,
        timeSec: 0,
        variant,
        animated: false,
      });
      return;
    }

    let rafId = 0;
    let isVisible = true;
    let isTabVisible = document.visibilityState !== 'hidden';
    let lastTs = performance.now();
    let elapsedSec = 0;

    // Интерактивный 3D-наклон при движении курсора на hero-экране
    const onPointerMove = (e: PointerEvent) => {
      if (variant !== 'hero') return;
      const rect = canvas.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const maxDist = Math.max(260, rect.width * 2.2);
      const nx = Math.max(-1, Math.min(1, (e.clientX - cx) / maxDist));
      const ny = Math.max(-1, Math.min(1, (e.clientY - cy) / maxDist));
      pointerTargetRef.current.x = nx;
      pointerTargetRef.current.y = -ny;
    };

    const onPointerLeave = () => {
      pointerTargetRef.current.x = 0;
      pointerTargetRef.current.y = 0;
    };

    const tick = (now: number) => {
      rafId = 0;
      if (!isVisible || !isTabVisible) return;

      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      elapsedSec += dt;

      // Плавная интерполяция параллакса
      const smooth = pointerSmoothRef.current;
      const target = pointerTargetRef.current;
      const ease = 1 - Math.exp(-dt * 5.5);
      smooth.x += (target.x - smooth.x) * ease;
      smooth.y += (target.y - smooth.y) * ease;

      setupCanvasDpr();
      renderBrandOrbitalFrame({
        ctx,
        size: px,
        timeSec: elapsedSec,
        variant,
        animated: true,
        pointerX: smooth.x,
        pointerY: smooth.y,
      });

      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (!rafId && isVisible && isTabVisible) {
        lastTs = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const onVisibility = () => {
      isTabVisible = document.visibilityState !== 'hidden';
      if (isTabVisible) startLoop();
      else stopLoop();
    };

    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          isVisible = entries[0]?.isIntersecting ?? true;
          if (isVisible) startLoop();
          else stopLoop();
        },
        { threshold: 0.01 }
      );
      io.observe(canvas);
    }

    document.addEventListener('visibilitychange', onVisibility);
    if (variant === 'hero') {
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('pointerleave', onPointerLeave, { passive: true });
    }

    // Первый кадр сразу, чтобы не было пустого мигания при монтировании
    renderBrandOrbitalFrame({
      ctx,
      size: px,
      timeSec: 0,
      variant,
      animated: true,
    });
    startLoop();

    return () => {
      stopLoop();
      io?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      if (variant === 'hero') {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerleave', onPointerLeave);
      }
    };
  }, [px, variant, animated]);

  return (
    <span
      role={variant === 'loader' ? 'status' : 'img'}
      aria-label={alt}
      data-testid={variant === 'loader' ? 'brand-orbital-loader' : variant === 'hero' ? 'brand-orbital-hero' : 'brand-orbital-badge'}
      className={`relative inline-flex items-center justify-center shrink-0 select-none ${className}`}
      style={{ width: px, height: px }}
    >
      <canvas
        ref={canvasRef}
        width={px}
        height={px}
        className="block w-full h-full"
        style={{ width: px, height: px }}
      />
    </span>
  );
};
