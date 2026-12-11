import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface BottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  /** Tailwind max-width class on desktop (sm+), e.g. 'sm:max-w-md' */
  maxWidthClass?: string;
  /** Additional classes for the scrollable body container */
  bodyClassName?: string;
  /** Hide default header (use when custom header is rendered inside children) */
  hideHeader?: boolean;
  testId?: string;
  zIndexClass?: string;
}

// Reference-counted body scroll lock so nested/overlapping modals never break scrolling
let activeSheetLocks = 0;
let savedBodyOverflow = '';

function lockBodyScroll() {
  if (typeof document === 'undefined') return;
  if (activeSheetLocks === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  activeSheetLocks += 1;
}

function unlockBodyScroll() {
  if (typeof document === 'undefined' || activeSheetLocks === 0) return;
  activeSheetLocks -= 1;
  if (activeSheetLocks === 0) {
    document.body.style.overflow = savedBodyOverflow;
  }
}

function isInteractiveElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest('button, a, input, textarea, select, label, [role="button"], [contenteditable="true"]')
  );
}

/**
 * Адаптивное модальное окно (всегда рендерится через createPortal в document.body,
 * чтобы затемнение гарантированно накрывало весь экран поверх любых sticky/blur контейнеров):
 * - На мобильных (< 640px): нативный Bottom Sheet с плавным выездом/уездом снизу и свайпом за ручку/шапку.
 * - На десктопе (sm+): центрированная модалка с плавным scale + opacity (без сдвига вниз).
 */
export const BottomSheet: React.FC<BottomSheetProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  headerRight,
  children,
  maxWidthClass = 'sm:max-w-md',
  bodyClassName = 'px-4 pb-5 pt-1 sm:px-5 sm:pb-5',
  hideHeader = false,
  testId = 'bottom-sheet',
  zIndexClass = 'z-[120]',
}) => {
  const [rendered, setRendered] = useState(isOpen);
  const [entered, setEntered] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const renderedRef = useRef<boolean>(isOpen);
  const closingRef = useRef<boolean>(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const touchStateRef = useRef<{
    tracking: boolean;
    dragging: boolean;
    startY: number;
    startTime: number;
  }>({ tracking: false, dragging: false, startY: 0, startTime: 0 });

  useEffect(() => {
    const updateBp = () => setIsMobileViewport(window.innerWidth < 640);
    updateBp();
    window.addEventListener('resize', updateBp);
    return () => window.removeEventListener('resize', updateBp);
  }, []);

  // Lock background page scroll while rendered
  useEffect(() => {
    if (!rendered) return;
    lockBodyScroll();
    return () => unlockBodyScroll();
  }, [rendered]);

  // Clean two-phase enter & exit lifecycle (never re-runs on `rendered` change)
  useEffect(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    if (isOpen) {
      closingRef.current = false;
      renderedRef.current = true;
      setRendered(true);
      setDragY(0);
      setIsDragging(false);

      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setEntered(true);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        if (raf2) cancelAnimationFrame(raf2);
      };
    } else if (renderedRef.current) {
      setEntered(false);
      closeTimerRef.current = setTimeout(() => {
        renderedRef.current = false;
        closingRef.current = false;
        setRendered(false);
        setDragY(0);
        setIsDragging(false);
      }, 240);
      return () => {
        if (closeTimerRef.current) {
          clearTimeout(closeTimerRef.current);
          closeTimerRef.current = null;
        }
      };
    }
  }, [isOpen]);

  const triggerClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setEntered(false);
    setIsDragging(false);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      renderedRef.current = false;
      closingRef.current = false;
      setRendered(false);
      setDragY(0);
      onCloseRef.current();
    }, 220);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        triggerClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, triggerClose]);

  // Drag-to-dismiss ONLY from drag handle or non-interactive header area (never from scrollable body/buttons!)
  const handleDragTouchStart = (e: React.TouchEvent) => {
    if (!isMobileViewport || e.touches.length !== 1) return;
    if (isInteractiveElement(e.target)) return;
    touchStateRef.current = {
      tracking: true,
      dragging: false,
      startY: e.touches[0].clientY,
      startTime: performance.now(),
    };
  };

  const handleDragTouchMove = (e: React.TouchEvent) => {
    const st = touchStateRef.current;
    if (!st.tracking || e.touches.length !== 1) return;
    const dy = e.touches[0].clientY - st.startY;

    // Require 8px dead-zone before entering drag mode so normal taps are never disturbed
    if (!st.dragging) {
      if (dy > 8) {
        st.dragging = true;
        setIsDragging(true);
      } else {
        return;
      }
    }

    if (dy <= 0) {
      setDragY(Math.max(-14, dy * 0.14));
      return;
    }
    setDragY(dy);
  };

  const handleDragTouchEnd = () => {
    const st = touchStateRef.current;
    if (!st.tracking) return;
    const wasDragging = st.dragging;
    st.tracking = false;
    st.dragging = false;

    if (!wasDragging) return;
    setIsDragging(false);

    const dt = Math.max(16, performance.now() - st.startTime);
    const velocity = dragY / dt;
    const sheetH = sheetRef.current?.clientHeight || 360;
    const threshold = Math.min(120, sheetH * 0.25);

    if (dragY > threshold || (dragY > 36 && velocity > 0.45)) {
      triggerClose();
    } else {
      setDragY(0);
    }
  };

  if (!rendered || typeof document === 'undefined') return null;

  const backdropOpacity = !entered
    ? 0
    : Math.max(0.12, 1 - Math.max(0, dragY) / 380);

  // Mobile: smooth bottom slide-up/down; Desktop: smooth center scale+fade (no downward slide)
  const sheetStyle: React.CSSProperties = isMobileViewport
    ? {
        transform: !entered
          ? 'translate3d(0, 100%, 0)'
          : dragY !== 0
            ? `translate3d(0, ${dragY}px, 0)`
            : 'translate3d(0, 0, 0)',
        transition: isDragging
          ? 'none'
          : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
      }
    : {
        opacity: entered ? 1 : 0,
        transform: entered ? 'scale(1) translate3d(0, 0, 0)' : 'scale(0.96) translate3d(0, 6px, 0)',
        transition: 'opacity 190ms ease, transform 210ms cubic-bezier(0.22, 1, 0.36, 1)',
      };

  const isClosing = !entered && !isOpen;

  return createPortal(
    <div
      data-testid={`${testId}-backdrop`}
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) triggerClose();
      }}
      className={`fixed inset-0 ${zIndexClass} flex items-end sm:items-center justify-center sm:p-4 ${
        isClosing ? 'pointer-events-none' : ''
      }`}
    >
      {/* Full-viewport dim backdrop */}
      <div
        aria-hidden="true"
        onClick={triggerClose}
        className="fixed inset-0 bg-black/50 backdrop-blur-[2px]"
        style={{
          opacity: backdropOpacity,
          transition: isDragging ? 'none' : 'opacity 220ms ease',
        }}
      />

      {/* Sheet / Modal Panel */}
      <div
        ref={sheetRef}
        data-testid={testId}
        onClick={(e) => e.stopPropagation()}
        style={sheetStyle}
        className={`relative z-10 w-full ${maxWidthClass} max-h-[88dvh] flex flex-col rounded-t-[26px] sm:rounded-2xl bg-[#f5f6fa] dark:bg-[#141722] border-t sm:border border-zinc-200/90 dark:border-white/10 shadow-2xl overflow-hidden pb-[max(0.25rem,env(safe-area-inset-bottom,0px))] sm:pb-0`}
      >
        {/* Mobile Native Drag Handle */}
        <div
          data-testid={`${testId}-drag-handle`}
          onTouchStart={handleDragTouchStart}
          onTouchMove={handleDragTouchMove}
          onTouchEnd={handleDragTouchEnd}
          onTouchCancel={handleDragTouchEnd}
          className="sm:hidden flex items-center justify-center pt-2.5 pb-2 shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
        >
          <span className="w-10 h-1 rounded-full bg-zinc-300 dark:bg-zinc-600" />
        </div>

        {/* Optional Header */}
        {!hideHeader && (
          <div
            onTouchStart={handleDragTouchStart}
            onTouchMove={handleDragTouchMove}
            onTouchEnd={handleDragTouchEnd}
            onTouchCancel={handleDragTouchEnd}
            className="flex items-center justify-between gap-3 px-4 pt-1 pb-3 sm:px-5 sm:pt-4 sm:pb-3 shrink-0"
          >
            <div className="min-w-0 flex-1">
              {title && (
                <h2 className="text-[17px] sm:text-base font-bold text-zinc-900 dark:text-zinc-50 leading-tight truncate">
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                  {subtitle}
                </p>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {headerRight}
              <button
                type="button"
                data-testid={`${testId}-close`}
                onClick={triggerClose}
                className="w-8 h-8 rounded-full bg-zinc-200/80 dark:bg-white/[0.08] hover:bg-zinc-300/80 dark:hover:bg-white/[0.15] text-zinc-600 dark:text-zinc-300 flex items-center justify-center transition cursor-pointer"
                aria-label="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Scrollable Content (100% native touch scrolling & taps!) */}
        <div
          ref={bodyRef}
          className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${bodyClassName}`}
        >
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
};
