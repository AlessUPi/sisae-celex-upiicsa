// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: CONTROLADOR DE MENSAJES CONTEXTUALES DEL PORTAL ADMINISTRATIVO
// Reutiliza el patrón determinista de Coordinación (5000 ms para confirmaciones;
// persistente para errores/advertencias; limpieza al cambiar de módulo).
// ============================================================================

import {
  createCoordinationNoticeController,
  DEFAULT_NOTICE_AUTO_DISMISS_MS,
  shouldAutoDismissNotice,
  type CoordinationNoticeController,
  type CoordinationNoticeControllerOptions,
  type CoordinationNoticeState,
  type CoordinationNoticeType,
} from '../coordination/coordinationNoticeLifecycle';

export type AdministrativeNoticeType = CoordinationNoticeType;
export type AdministrativeNoticeState = CoordinationNoticeState;
export type AdministrativeNoticeController = CoordinationNoticeController;
export type AdministrativeNoticeControllerOptions = CoordinationNoticeControllerOptions;

export const DEFAULT_ADMIN_NOTICE_AUTO_DISMISS_MS = DEFAULT_NOTICE_AUTO_DISMISS_MS;
export const shouldAutoDismissAdminNotice = shouldAutoDismissNotice;

export function createAdministrativeNoticeController(
  options?: AdministrativeNoticeControllerOptions
): AdministrativeNoticeController {
  return createCoordinationNoticeController(options);
}
