import { useEffect } from 'react';

interface SavedScrollLockStyles {
  scrollY: number;
  htmlOverflow: string;
  htmlOverscrollBehavior: string;
  bodyOverflow: string;
  bodyPosition: string;
  bodyTop: string;
  bodyLeft: string;
  bodyRight: string;
  bodyWidth: string;
  bodyPaddingRight: string;
}

let activeScrollLockCount = 0;
let savedStyles: SavedScrollLockStyles | null = null;

function applyScrollLock(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  activeScrollLockCount += 1;
  if (activeScrollLockCount > 1) return;

  const html = document.documentElement;
  const body = document.body;
  const scrollY = typeof window.scrollY === 'number' ? window.scrollY : 0;
  const scrollbarWidth =
    typeof window.innerWidth === 'number' && typeof html.clientWidth === 'number'
      ? Math.max(0, window.innerWidth - html.clientWidth)
      : 0;

  savedStyles = {
    scrollY,
    htmlOverflow: html.style.overflow,
    htmlOverscrollBehavior: html.style.overscrollBehavior,
    bodyOverflow: body.style.overflow,
    bodyPosition: body.style.position,
    bodyTop: body.style.top,
    bodyLeft: body.style.left,
    bodyRight: body.style.right,
    bodyWidth: body.style.width,
    bodyPaddingRight: body.style.paddingRight,
  };

  html.style.overflow = 'hidden';
  html.style.overscrollBehavior = 'none';
  body.style.overflow = 'hidden';
  body.style.position = 'fixed';
  body.style.top = `-${scrollY}px`;
  body.style.left = '0';
  body.style.right = '0';
  body.style.width = '100%';
  if (scrollbarWidth > 0) {
    body.style.paddingRight = `${scrollbarWidth}px`;
  }
  body.dataset.sisaeScrollLocked = 'true';
}

function releaseScrollLock(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (activeScrollLockCount === 0) return;

  activeScrollLockCount -= 1;
  if (activeScrollLockCount > 0) return;

  const html = document.documentElement;
  const body = document.body;
  const prev = savedStyles;
  savedStyles = null;

  if (prev) {
    html.style.overflow = prev.htmlOverflow;
    html.style.overscrollBehavior = prev.htmlOverscrollBehavior;
    body.style.overflow = prev.bodyOverflow;
    body.style.position = prev.bodyPosition;
    body.style.top = prev.bodyTop;
    body.style.left = prev.bodyLeft;
    body.style.right = prev.bodyRight;
    body.style.width = prev.bodyWidth;
    body.style.paddingRight = prev.bodyPaddingRight;
    delete body.dataset.sisaeScrollLocked;

    if (typeof window.scrollTo === 'function') {
      try {
        window.scrollTo(0, prev.scrollY);
      } catch {
        // Ignorar en entornos de prueba sin scrollTo completo (ej. jsdom)
      }
    }
  } else {
    delete body.dataset.sisaeScrollLocked;
  }
}

/**
 * Bloquea el desplazamiento del documento de fondo mientras un modal está abierto,
 * preservando la posición de scroll y soportando múltiples modales concurrentes
 * mediante conteo de referencias.
 */
export function useBodyScrollLock(isLocked: boolean): void {
  useEffect(() => {
    if (!isLocked) return;
    applyScrollLock();
    return () => {
      releaseScrollLock();
    };
  }, [isLocked]);
}

export function getActiveBodyScrollLockCount(): number {
  return activeScrollLockCount;
}
