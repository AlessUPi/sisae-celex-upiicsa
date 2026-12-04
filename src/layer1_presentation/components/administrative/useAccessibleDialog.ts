// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: HOOK ACCESIBLE PARA MODALES SIN PÉRDIDA DE FOCO (F.3.13 / INC-08-02)
// ============================================================================
// - Cierre con tecla Esc (cuando no está deshabilitado/enviando).
// - Retención de foco (Tab / Shift + Tab) dentro del contenedor del modal.
// - Foco inicial ejecutado ÚNICAMENTE al abrir el modal (`isOpen` false -> true),
//   manteniendo estables `onClose` y `disabled` vía refs para evitar reinicios
//   de foco al escribir en inputs/textareas o marcar casillas de confirmación.
// - Restauración de foco al elemento disparador únicamente al cerrar el modal.
// ============================================================================

import { useEffect, useRef, type RefObject } from 'react';

export const FOCUSABLE_DIALOG_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function useAccessibleDialog(
  isOpen: boolean,
  onClose: () => void,
  disabled: boolean,
  dialogRef: RefObject<HTMLDivElement | null>
): void {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const disabledRef = useRef(disabled);

  onCloseRef.current = onClose;
  disabledRef.current = disabled;

  useEffect(() => {
    if (!isOpen) return;

    previousFocusRef.current =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const focusTimer = window.setTimeout(() => {
      const container = dialogRef.current;
      if (!container) return;
      // Si el usuario ya colocó el foco dentro del modal, no robarlo ni reubicarlo.
      if (document.activeElement && container.contains(document.activeElement)) {
        return;
      }
      const explicitInitial = container.querySelector<HTMLElement>(
        '[data-initial-focus="true"]:not([disabled])'
      );
      if (explicitInitial) {
        explicitInitial.focus();
        return;
      }
      const focusable = container.querySelectorAll<HTMLElement>(FOCUSABLE_DIALOG_SELECTOR);
      if (focusable.length > 0) {
        focusable[0].focus();
      } else {
        container.focus();
      }
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!disabledRef.current) {
          event.preventDefault();
          onCloseRef.current();
        }
        return;
      }

      if (event.key === 'Tab') {
        const container = dialogRef.current;
        if (!container) return;
        const focusable = Array.from(
          container.querySelectorAll<HTMLElement>(FOCUSABLE_DIALOG_SELECTOR)
        );
        if (focusable.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey) {
          if (document.activeElement === first || !container.contains(document.activeElement)) {
            event.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !container.contains(document.activeElement)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      if (previousFocusRef.current && document.contains(previousFocusRef.current)) {
        previousFocusRef.current.focus();
      }
    };
  }, [isOpen, dialogRef]);
}
