// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: CONTROLADOR DE CICLO DE VIDA DE MENSAJES CONTEXTUALES (FASE E-R1 / E-OBS-01)
// ============================================================================

export type CoordinationNoticeType = 'success' | 'info' | 'warning' | 'error';

export interface CoordinationNoticeState {
  id: number;
  type: CoordinationNoticeType;
  text: string;
  autoDismissMs: number | null;
}

export const DEFAULT_NOTICE_AUTO_DISMISS_MS = 5000;

export type NoticeTimerHandle = ReturnType<typeof setTimeout>;

export interface CoordinationNoticeControllerOptions {
  autoDismissMs?: number;
  setTimer?: (callback: () => void, ms: number) => NoticeTimerHandle;
  clearTimer?: (handle: NoticeTimerHandle) => void;
}

export interface CoordinationNoticeController {
  show: (type: CoordinationNoticeType, text: string) => CoordinationNoticeState;
  dismiss: () => void;
  onModuleChange: (moduleKey: string) => void;
  getState: () => CoordinationNoticeState | null;
  subscribe: (listener: (state: CoordinationNoticeState | null) => void) => () => void;
  dispose: () => void;
}

/**
 * Determina si un mensaje contextual debe desaparecer automáticamente.
 * Errores y advertencias relevantes permanecen visibles hasta cierre manual o cambio de módulo.
 */
export function shouldAutoDismissNotice(type: CoordinationNoticeType): boolean {
  return type === 'success' || type === 'info';
}

/**
 * Controlador determinista y libre de condiciones de carrera para avisos contextuales
 * del Portal de Coordinación (no afecta notificaciones académicas persistentes).
 */
export function createCoordinationNoticeController(
  options: CoordinationNoticeControllerOptions = {}
): CoordinationNoticeController {
  const autoDismissMs = options.autoDismissMs ?? DEFAULT_NOTICE_AUTO_DISMISS_MS;
  const setTimerFn =
    options.setTimer ?? ((cb: () => void, ms: number) => setTimeout(cb, ms));
  const clearTimerFn =
    options.clearTimer ?? ((handle: NoticeTimerHandle) => clearTimeout(handle));

  let current: CoordinationNoticeState | null = null;
  let seqId = 0;
  let activeTimer: NoticeTimerHandle | null = null;
  let lastModuleKey: string | null = null;
  const listeners = new Set<(state: CoordinationNoticeState | null) => void>();

  const emit = () => {
    for (const listener of listeners) {
      listener(current);
    }
  };

  const cancelActiveTimer = () => {
    if (activeTimer !== null) {
      clearTimerFn(activeTimer);
      activeTimer = null;
    }
  };

  const dismiss = () => {
    cancelActiveTimer();
    if (current !== null) {
      current = null;
      emit();
    }
  };

  const show = (type: CoordinationNoticeType, text: string): CoordinationNoticeState => {
    cancelActiveTimer();
    seqId += 1;
    const noticeId = seqId;
    const shouldAuto = shouldAutoDismissNotice(type);
    const next: CoordinationNoticeState = {
      id: noticeId,
      type,
      text,
      autoDismissMs: shouldAuto ? autoDismissMs : null,
    };
    current = next;
    emit();

    if (shouldAuto && autoDismissMs > 0) {
      activeTimer = setTimerFn(() => {
        activeTimer = null;
        if (current !== null && current.id === noticeId) {
          current = null;
          emit();
        }
      }, autoDismissMs);
    }

    return next;
  };

  const onModuleChange = (moduleKey: string) => {
    if (lastModuleKey === null) {
      lastModuleKey = moduleKey;
      return;
    }
    if (moduleKey !== lastModuleKey) {
      lastModuleKey = moduleKey;
      dismiss();
    }
  };

  const dispose = () => {
    cancelActiveTimer();
    listeners.clear();
  };

  const subscribe = (listener: (state: CoordinationNoticeState | null) => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return {
    show,
    dismiss,
    onModuleChange,
    getState: () => current,
    subscribe,
    dispose,
  };
}
