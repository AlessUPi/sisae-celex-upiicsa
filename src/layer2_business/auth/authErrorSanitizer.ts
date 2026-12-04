// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// TAXONOMÍA CERRADA Y SANITIZACIÓN DE ERRORES DE AUTENTICACIÓN (FASE B.4.8)
// ============================================================================
// - Nunca traslada mensajes crudos del SDK directamente a la interfaz de usuario.
// - Nunca registra contraseñas, tokens, correos, cuerpos sensibles ni cabeceras.
// - Evita enumeración innecesaria de cuentas en errores de inicio de sesión.
// ============================================================================

import type { CentralAuthErrorCode, SanitizedAuthError } from './authStateContracts';

interface ErrorCatalogEntry {
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly defaultTag: string;
}

const ERROR_CATALOG: Readonly<Record<CentralAuthErrorCode, ErrorCatalogEntry>> = {
  AUTH_CONFIG_INVALID: {
    userMessage: 'La configuración de autenticación es inválida o incompleta. Acceso bloqueado por seguridad.',
    retryable: false,
    defaultTag: 'config_invalid',
  },
  AUTH_INVALID_CALLBACK_ORIGIN: {
    userMessage: 'El origen configurado para el retorno de autenticación no está autorizado.',
    retryable: false,
    defaultTag: 'invalid_callback_origin',
  },
  AUTH_MODE_INCOMPATIBLE: {
    userMessage: 'Esta operación de autenticación no está habilitada en la modalidad de ejecución actual.',
    retryable: false,
    defaultTag: 'mode_incompatible',
  },
  AUTH_INVALID_CREDENTIALS: {
    userMessage: 'No fue posible validar las credenciales proporcionadas. Verifica tus datos e inténtalo nuevamente.',
    retryable: true,
    defaultTag: 'invalid_credentials',
  },
  AUTH_GENERIC_PASSWORD_FORBIDDEN: {
    userMessage: 'No se permiten contraseñas genéricas o de demostración en el flujo autenticado.',
    retryable: false,
    defaultTag: 'generic_password_forbidden',
  },
  AUTH_EMAIL_VERIFICATION_PENDING: {
    userMessage: 'Tu correo electrónico aún está pendiente de verificación. Revisa tu bandeja antes de continuar.',
    retryable: false,
    defaultTag: 'email_verification_pending',
  },
  AUTH_PROFILE_NOT_LINKED: {
    userMessage: 'Tu cuenta autenticada aún no cuenta con un expediente académico vinculado y autorizado en CELEX.',
    retryable: false,
    defaultTag: 'profile_not_linked',
  },
  AUTH_ACCOUNT_DISABLED: {
    userMessage: 'Esta cuenta se encuentra deshabilitada en el sistema. Contacta a la coordinación CELEX.',
    retryable: false,
    defaultTag: 'account_disabled',
  },
  AUTH_ROLE_NOT_AUTHORIZED: {
    userMessage: 'La cuenta no posee un rol institucional autorizado para acceder al módulo CELEX.',
    retryable: false,
    defaultTag: 'role_not_authorized',
  },
  AUTH_CONNECTION_ERROR: {
    userMessage: 'Error temporal de conexión con el servicio de autenticación. Intenta de nuevo en unos momentos.',
    retryable: true,
    defaultTag: 'connection_error',
  },
  AUTH_TIMEOUT: {
    userMessage: 'La operación de autenticación excedió el tiempo máximo de espera. Intenta nuevamente.',
    retryable: true,
    defaultTag: 'operation_timeout',
  },
  AUTH_SESSION_EXPIRED: {
    userMessage: 'Tu sesión ha expirado. Inicia sesión nuevamente de forma explícita.',
    retryable: false,
    defaultTag: 'session_expired',
  },
  AUTH_OPERATION_CANCELLED: {
    userMessage: 'La operación de autenticación fue cancelada.',
    retryable: true,
    defaultTag: 'operation_cancelled',
  },
  AUTH_STALE_RESPONSE: {
    userMessage: 'Se descartó una respuesta obsoleta de autenticación para proteger la integridad de la sesión.',
    retryable: true,
    defaultTag: 'stale_response_discarded',
  },
  AUTH_CONCURRENT_OPERATION_REJECTED: {
    userMessage: 'Ya existe una operación de autenticación en curso. Espera a que concluya antes de reintentar.',
    retryable: true,
    defaultTag: 'concurrent_operation_rejected',
  },
  AUTH_OPERATION_NOT_ALLOWED_IN_STATE: {
    userMessage: 'Esta operación de autenticación no está permitida en el estado actual de la sesión.',
    retryable: false,
    defaultTag: 'operation_not_allowed_in_state',
  },
  AUTH_FACTORY_LOCKED: {
    userMessage: 'El subsistema de autenticación permanece bloqueado por seguridad tras un cierre incompleto.',
    retryable: false,
    defaultTag: 'factory_locked',
  },
  AUTH_STORAGE_UNHEALTHY: {
    userMessage: 'El almacenamiento local requerido para proteger la sesión no está disponible o presenta fallos.',
    retryable: false,
    defaultTag: 'storage_unhealthy',
  },
  AUTH_RETIREMENT_IN_PROGRESS: {
    userMessage: 'Existe una limpieza local de sesión en curso. Espera a que finalice antes de reintentar.',
    retryable: true,
    defaultTag: 'retirement_in_progress',
  },
  AUTH_RETIREMENT_INCOMPLETE: {
    userMessage: 'No fue posible confirmar la limpieza local completa de la sesión; el acceso permanece restringido.',
    retryable: false,
    defaultTag: 'retirement_incomplete',
  },
  AUTH_RECOVERY_REQUIRED: {
    userMessage: 'Se requiere completar el flujo de recuperación de contraseña antes de acceder al sistema.',
    retryable: false,
    defaultTag: 'recovery_required',
  },
  AUTH_REGISTRATION_REJECTED: {
    userMessage: 'No fue posible completar la solicitud de registro con los datos proporcionados.',
    retryable: false,
    defaultTag: 'registration_rejected',
  },
  AUTH_PROVIDER_AMBIGUOUS_RESPONSE: {
    userMessage: 'El servicio de autenticación devolvió una respuesta incompleta o ambigua; el acceso permanece bloqueado.',
    retryable: true,
    defaultTag: 'provider_ambiguous_response',
  },
  AUTH_PROVIDER_UNKNOWN_ERROR: {
    userMessage: 'Ocurrió un error inesperado en el servicio de autenticación. Intenta más tarde.',
    retryable: true,
    defaultTag: 'provider_unknown_error',
  },
  AUTH_INVALID_INPUT: {
    userMessage: 'Los datos ingresados para autenticación no cumplen el formato requerido.',
    retryable: false,
    defaultTag: 'invalid_input',
  },
  AUTH_INVALID_STATE_TRANSITION: {
    userMessage: 'Transición de estado de autenticación rechazada por política de seguridad.',
    retryable: false,
    defaultTag: 'invalid_state_transition',
  },
};

export function createSanitizedAuthError(
  code: CentralAuthErrorCode,
  diagnosticTag?: string,
  retryableOverride?: boolean
): SanitizedAuthError {
  const entry = ERROR_CATALOG[code];
  return Object.freeze({
    code,
    userMessage: entry.userMessage,
    retryable: retryableOverride ?? entry.retryable,
    diagnosticTag: diagnosticTag ?? entry.defaultTag,
  });
}

function extractSafeErrorSignal(rawError: unknown): string {
  if (!rawError) return '';
  if (typeof rawError === 'string') return rawError.toLowerCase();
  if (typeof rawError === 'object') {
    const obj = rawError as Record<string, unknown>;
    const parts = [obj.name, obj.code, obj.message, obj.status]
      .filter((v) => v !== undefined && v !== null)
      .map((v) => String(v).toLowerCase());
    return parts.join(' ');
  }
  return '';
}

/**
 * Traduce errores crudos del SDK/red a la taxonomía cerrada sanitizada
 * sin trasladar nunca textos crudos del proveedor al campo `userMessage`.
 */
export function mapProviderErrorToSanitizedAuthError(
  rawError: unknown,
  context: 'signIn' | 'signUp' | 'getUser' | 'signOut'
): SanitizedAuthError {
  const signal = extractSafeErrorSignal(rawError);

  if (signal.includes('timeout') || signal.includes('timed out') || signal.includes('aborterror')) {
    return createSanitizedAuthError('AUTH_TIMEOUT', `${context}_timeout`);
  }

  if (
    signal.includes('network') ||
    signal.includes('fetch') ||
    signal.includes('econn') ||
    signal.includes('offline') ||
    signal.includes('failed to fetch') ||
    signal.includes('503') ||
    signal.includes('502')
  ) {
    return createSanitizedAuthError('AUTH_CONNECTION_ERROR', `${context}_network_error`);
  }

  if (
    signal.includes('email not confirmed') ||
    signal.includes('email_not_confirmed') ||
    signal.includes('unconfirmed')
  ) {
    return createSanitizedAuthError('AUTH_EMAIL_VERIFICATION_PENDING', `${context}_email_unconfirmed`);
  }

  if (
    signal.includes('banned') ||
    signal.includes('disabled') ||
    signal.includes('user_banned')
  ) {
    return createSanitizedAuthError('AUTH_ACCOUNT_DISABLED', `${context}_account_disabled`);
  }

  if (
    signal.includes('expired') ||
    signal.includes('session_not_found') ||
    signal.includes('invalid jwt') ||
    signal.includes('jwt expired')
  ) {
    return createSanitizedAuthError('AUTH_SESSION_EXPIRED', `${context}_session_expired`);
  }

  if (
    context === 'signIn' &&
    (signal.includes('invalid login') ||
      signal.includes('invalid_credentials') ||
      signal.includes('invalid grant') ||
      signal.includes('user not found') ||
      signal.includes('400') ||
      signal.includes('401'))
  ) {
    return createSanitizedAuthError('AUTH_INVALID_CREDENTIALS', 'signIn_rejected_credentials');
  }

  if (
    context === 'signUp' &&
    (signal.includes('already registered') ||
      signal.includes('signup_disabled') ||
      signal.includes('weak_password') ||
      signal.includes('password') ||
      signal.includes('422') ||
      signal.includes('400'))
  ) {
    return createSanitizedAuthError('AUTH_REGISTRATION_REJECTED', 'signUp_provider_rejected');
  }

  return createSanitizedAuthError('AUTH_PROVIDER_UNKNOWN_ERROR', `${context}_unknown_provider_error`);
}
