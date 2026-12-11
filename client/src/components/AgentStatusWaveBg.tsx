import React, { useEffect, useRef } from 'react';

interface AgentStatusWaveBgProps {
  /** Насколько мягкое свечение выступает за границы контейнера шутки (px) */
  bleedX?: number;
  bleedY?: number;
  className?: string;
}

/**
 * 100% Canvas органический переливающийся ambient-градиент (эффект жидкого свечения
 * без явных линий и рамок), мягко выходящий за границы контейнера шутки.
 * Адаптируется под светлую/тёмную тему, Retina DPR, ResizeObserver и prefers-reduced-motion.
 */
export const AgentStatusWaveBg: React.FC<AgentStatusWaveBgProps> = ({
  bleedX = 52,
  bleedY = 30,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let cssW = 280;
    let cssH = 64;
    let isDark = document.documentElement.classList.contains('dark');
    let isTabVisible = document.visibilityState !== 'hidden';
    let rafId = 0;
    let startTs = performance.now();

    const resize = () => {
      const parent = canvas.parentElement;
      const baseW = Math.max(120, Math.floor(parent?.clientWidth || 240));
      const baseH = Math.max(28, Math.floor(parent?.clientHeight || 32));
      cssW = baseW + bleedX * 2;
      cssH = baseH + bleedY * 2;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const tw = Math.max(1, Math.round(cssW * dpr));
      const th = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== tw || canvas.height !== th) {
        canvas.width = tw;
        canvas.height = th;
      }
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    // 5 мягких органических световых пятен (траектории Лиссажу) в фирменной палитре AgentNexus
    const blobs = [
      {
        rgbLight: [56, 189, 248] as const,   // cyan
        rgbDark: [56, 189, 248] as const,
        alphaLight: 0.30,
        alphaDark: 0.34,
        fx: 0.62,
        fy: 0.85,
        px: 0.0,
        py: 0.4,
        baseX: 0.24,
        spanX: 0.16,
        rxRatio: 0.34,
        ryRatio: 0.48,
      },
      {
        rgbLight: [99, 102, 241] as const,   // indigo
        rgbDark: [129, 140, 248] as const,
        alphaLight: 0.26,
        alphaDark: 0.34,
        fx: 0.48,
        fy: 0.72,
        px: 1.7,
        py: 2.1,
        baseX: 0.48,
        spanX: 0.20,
        rxRatio: 0.38,
        ryRatio: 0.50,
      },
      {
        rgbLight: [168, 85, 247] as const,   // violet
        rgbDark: [192, 132, 252] as const,
        alphaLight: 0.24,
        alphaDark: 0.30,
        fx: 0.54,
        fy: 0.64,
        px: 3.1,
        py: 0.9,
        baseX: 0.64,
        spanX: 0.18,
        rxRatio: 0.34,
        ryRatio: 0.46,
      },
      {
        rgbLight: [251, 146, 60] as const,   // amber
        rgbDark: [251, 146, 60] as const,
        alphaLight: 0.27,
        alphaDark: 0.30,
        fx: 0.44,
        fy: 0.78,
        px: 4.5,
        py: 3.2,
        baseX: 0.76,
        spanX: 0.15,
        rxRatio: 0.32,
        ryRatio: 0.46,
      },
      {
        rgbLight: [244, 114, 182] as const,  // warm rose highlight
        rgbDark: [244, 114, 182] as const,
        alphaLight: 0.18,
        alphaDark: 0.22,
        fx: 0.71,
        fy: 0.52,
        px: 2.4,
        py: 4.8,
        baseX: 0.38,
        spanX: 0.22,
        rxRatio: 0.28,
        ryRatio: 0.42,
      },
    ];

    const drawFrame = (now: number) => {
      const t = prefersReduced ? 1.8 : (now - startTs) / 1000;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      // Используем screen на тёмной теме для яркого неонового слияния и source-over на светлой для чистых пастелей
      ctx.globalCompositeOperation = isDark ? 'screen' : 'source-over';

      const innerW = Math.max(80, cssW - bleedX * 2);
      const innerH = Math.max(20, cssH - bleedY * 2);

      for (const b of blobs) {
        const cx = bleedX + innerW * (b.baseX + Math.sin(t * b.fx + b.px) * b.spanX);
        const cy = bleedY + innerH * (0.5 + Math.cos(t * b.fy + b.py) * 0.26);
        const breathe = 0.9 + 0.16 * Math.sin(t * (b.fx + 0.35) + b.py);
        const rx = Math.max(46, innerW * b.rxRatio * breathe);
        const ry = Math.max(22, cssH * b.ryRatio * breathe);

        const [r, g, bl] = isDark ? b.rgbDark : b.rgbLight;
        const a = isDark ? b.alphaDark : b.alphaLight;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1, ry / rx);

        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
        grad.addColorStop(0, `rgba(${r}, ${g}, ${bl}, ${a.toFixed(3)})`);
        grad.addColorStop(0.42, `rgba(${r}, ${g}, ${bl}, ${(a * 0.52).toFixed(3)})`);
        grad.addColorStop(0.74, `rgba(${r}, ${g}, ${bl}, ${(a * 0.14).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${r}, ${g}, ${bl}, 0)`);

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, rx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Плавная эллиптическая альфа-маска гарантирует alpha === 0 на всех 4 краях canvas
      // — градиент никогда не упирается в прямоугольные границы!
      ctx.save();
      ctx.globalCompositeOperation = 'destination-in';
      const maskRx = cssW * 0.49;
      const maskRy = cssH * 0.48;
      ctx.translate(cssW / 2, cssH / 2);
      ctx.scale(1, maskRy / maskRx);
      const maskGrad = ctx.createRadialGradient(0, 0, maskRx * 0.18, 0, 0, maskRx);
      maskGrad.addColorStop(0.0, 'rgba(0, 0, 0, 1)');
      maskGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0.88)');
      maskGrad.addColorStop(0.82, 'rgba(0, 0, 0, 0.28)');
      maskGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = maskGrad;
      ctx.beginPath();
      ctx.arc(0, 0, maskRx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.globalCompositeOperation = 'source-over';
    };

    const tick = (now: number) => {
      rafId = 0;
      if (!isTabVisible) return;
      drawFrame(now);
      if (!prefersReduced) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const startLoop = () => {
      if (!rafId && isTabVisible && !prefersReduced) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    resize();
    drawFrame(performance.now());
    startLoop();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      ro = new ResizeObserver(() => {
        resize();
        drawFrame(performance.now());
      });
      ro.observe(canvas.parentElement);
    }

    const mo = new MutationObserver(() => {
      const nextDark = document.documentElement.classList.contains('dark');
      if (nextDark !== isDark) {
        isDark = nextDark;
        drawFrame(performance.now());
      }
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    const onVis = () => {
      isTabVisible = document.visibilityState !== 'hidden';
      if (isTabVisible) startLoop();
      else stopLoop();
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      stopLoop();
      ro?.disconnect();
      mo.disconnect();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [bleedX, bleedY]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="agent-status-wave-canvas"
      aria-hidden="true"
      style={{
        left: -bleedX,
        top: -bleedY,
      }}
      className={`pointer-events-none absolute block ${className}`}
    />
  );
};
