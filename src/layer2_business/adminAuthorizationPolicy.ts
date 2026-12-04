// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: POLÍTICA CENTRALIZADA DE AUTORIZACIÓN FAIL-CLOSED (FASE F.2)
// ============================================================================
// Rechaza por defecto cualquier operación no autorizada.
// No duplica la infraestructura de autenticación ni crea sesiones paralelas:
// consulta estrictamente `authModeConfig` y `authService.getSession()`.
// ============================================================================

import type { AuthSession, UserRole } from '../types';
import { getResolvedAuthConfiguration } from './authModeConfig';
import { authService } from './authService';

export type AdminPermission =
  | 'REQUESTS_READ_ALL'
  | 'REQUESTS_REVIEW'
  | 'REQUESTS_REQUEST_CORRECTION'
  | 'REQUESTS_REJECT'
  | 'REQUESTS_APPROVE'
  | 'REQUESTS_CANCEL'
  | 'ENROLLMENTS_READ_ALL'
  | 'ENROLLMENTS_CONFIRM'
  | 'ENROLLMENTS_CANCEL_ADMIN'
  | 'STUDENTS_READ_ALL'
  | 'STUDENTS_CREATE'
  | 'STUDENTS_UPDATE'
  | 'STUDENTS_LIFECYCLE_MANAGE'
  | 'STUDENT_SELF_READ'
  | 'STUDENT_SELF_CANCEL_ENROLLMENT'
  | 'COURSES_WRITE'
  | 'COURSES_DEACTIVATE'
  | 'ANNOUNCEMENTS_WRITE'
  | 'ANNOUNCEMENTS_DEACTIVATE'
  | 'AUDIT_READ_ADMIN'
  | 'SYSTEM_GOVERNANCE';

export type AuthorizationErrorCode =
  | 'CONFIG_ERROR'
  | 'MODE_BLOCKED_SUPABASE_AUTH'
  | 'UNAUTHENTICATED'
  | 'INVALID_SESSION'
  | 'UNRESOLVABLE_ACTOR'
  | 'FORBIDDEN_ROLE';

export interface AuthorizedActor {
  id: string;
  nombre: string;
  rol: UserRole;
  identificador: string;
  correo: string;
}

export type AuthorizationResult =
  | { ok: true; actor: AuthorizedActor; session: AuthSession }
  | { ok: false; code: AuthorizationErrorCode; error: string };

const VALID_ROLES = new Set<UserRole>([
  'ALUMNO',
  'DOCENTE',
  'ADMINISTRATIVO',
  'COORDINADOR',
  'ADMIN',
]);

/**
 * Matriz estricta de permisos base por rol (Fase F.2.2).
 * - COORDINADOR: gestión académica (cursos/grupos/anuncios); NO hereda facultades
 *   administrativas de validación/aprobación de pagos ni confirmación de inscripciones.
 * - ADMINISTRATIVO: gestión administrativa de solicitudes, comprobantes, inscripciones,
 *   cancelaciones autorizadas y avisos administrativos.
 * - ADMIN: gobierno del sistema y auditoría; NO hereda automáticamente facultades
 *   operativas académicas ni administrativas salvo concesión explícita controlada.
 */
export const ROLE_PERMISSION_MATRIX: Readonly<Record<UserRole, readonly AdminPermission[]>> = {
  ALUMNO: [
    'STUDENT_SELF_READ',
    'STUDENT_SELF_CANCEL_ENROLLMENT',
  ],
  DOCENTE: [],
  COORDINADOR: [
    'COURSES_WRITE',
    'COURSES_DEACTIVATE',
    'ANNOUNCEMENTS_WRITE',
    'ANNOUNCEMENTS_DEACTIVATE',
  ],
  ADMINISTRATIVO: [
    'REQUESTS_READ_ALL',
    'REQUESTS_REVIEW',
    'REQUESTS_REQUEST_CORRECTION',
    'REQUESTS_REJECT',
    'REQUESTS_APPROVE',
    'REQUESTS_CANCEL',
    'ENROLLMENTS_READ_ALL',
    'ENROLLMENTS_CONFIRM',
    'ENROLLMENTS_CANCEL_ADMIN',
    'STUDENTS_READ_ALL',
    'STUDENTS_CREATE',
    'STUDENTS_UPDATE',
    'STUDENTS_LIFECYCLE_MANAGE',
    'ANNOUNCEMENTS_WRITE',
    'ANNOUNCEMENTS_DEACTIVATE',
    'AUDIT_READ_ADMIN',
  ],
  ADMIN: [
    'SYSTEM_GOVERNANCE',
    'AUDIT_READ_ADMIN',
  ],
};

export interface AuthorizationOptions {
  /**
   * Concesiones excepcionales explícitas (nunca provistas desde formularios UI).
   * Permite validar operaciones excepcionales de ADMIN solo cuando existe autorización explícita.
   */
  explicitAdminGrants?: readonly AdminPermission[];
}

export function roleHasPermission(
  rol: UserRole,
  permission: AdminPermission,
  explicitAdminGrants?: readonly AdminPermission[]
): boolean {
  const basePermissions = ROLE_PERMISSION_MATRIX[rol] || [];
  if (basePermissions.includes(permission)) {
    return true;
  }
  if (
    rol === 'ADMIN' &&
    Array.isArray(explicitAdminGrants) &&
    explicitAdminGrants.includes(permission)
  ) {
    return true;
  }
  return false;
}

/**
 * Evalúa de manera fail-closed:
 * 1. Configuración de autenticación válida y modalidad DEMO_ISOLATED.
 * 2. Sesión autenticada y estructuralmente válida.
 * 3. Usuario existente, rol válido e identidad del actor resoluble.
 * 4. Permiso explícito asignado al rol de la sesión (sin confiar en entradas de UI).
 */
export function authorizeLocalOperation(
  requiredPermission: AdminPermission,
  options?: AuthorizationOptions
): AuthorizationResult {
  const authConfig = getResolvedAuthConfiguration();
  if (!authConfig.ok) {
    return {
      ok: false,
      code: 'CONFIG_ERROR',
      error:
        'Operación bloqueada: la configuración de autenticación es inválida (CONFIG_ERROR).',
    };
  }

  if (authConfig.config.mode === 'SUPABASE_AUTH') {
    return {
      ok: false,
      code: 'MODE_BLOCKED_SUPABASE_AUTH',
      error:
        'Operación administrativa local bloqueada en modo SUPABASE_AUTH (requiere persistencia remota protegida).',
    };
  }

  if (authConfig.config.mode !== 'DEMO_ISOLATED') {
    return {
      ok: false,
      code: 'CONFIG_ERROR',
      error: 'Operación bloqueada: modalidad de ejecución no autorizada.',
    };
  }

  let session: AuthSession;
  try {
    session = authService.getSession();
  } catch {
    return {
      ok: false,
      code: 'INVALID_SESSION',
      error: 'Operación rechazada: no fue posible verificar la sesión activa.',
    };
  }

  if (!session || typeof session !== 'object' || session.isAuthenticated !== true) {
    return {
      ok: false,
      code: 'UNAUTHENTICATED',
      error: 'Operación no autorizada: se requiere una sesión autenticada vigente.',
    };
  }

  if (session.authMode && session.authMode !== 'DEMO_ISOLATED') {
    return {
      ok: false,
      code: 'INVALID_SESSION',
      error: 'Operación rechazada: la modalidad de la sesión no coincide con DEMO_ISOLATED.',
    };
  }

  const user = session.user;
  if (!user || typeof user !== 'object') {
    return {
      ok: false,
      code: 'INVALID_SESSION',
      error: 'Operación rechazada: la sesión autenticada no contiene un usuario válido.',
    };
  }

  if (!VALID_ROLES.has(user.rol)) {
    return {
      ok: false,
      code: 'INVALID_SESSION',
      error: 'Operación rechazada: el rol de la sesión no es válido.',
    };
  }

  const actorId = typeof user.id === 'string' ? user.id.trim() : '';
  const actorNombre = typeof user.nombre === 'string' ? user.nombre.trim() : '';
  const actorIdentificador =
    typeof user.identificador === 'string' ? user.identificador.trim() : '';
  const actorCorreo = typeof user.correo === 'string' ? user.correo.trim() : '';

  if (!actorId || !actorNombre) {
    return {
      ok: false,
      code: 'UNRESOLVABLE_ACTOR',
      error:
        'Operación rechazada: no es posible resolver de manera inequívoca la identidad del actor autenticado.',
    };
  }

  if (!roleHasPermission(user.rol, requiredPermission, options?.explicitAdminGrants)) {
    return {
      ok: false,
      code: 'FORBIDDEN_ROLE',
      error: `Operación no autorizada: el rol ${user.rol} no cuenta con permiso explícito para ${requiredPermission}.`,
    };
  }

  return {
    ok: true,
    session,
    actor: {
      id: actorId,
      nombre: actorNombre,
      rol: user.rol,
      identificador: actorIdentificador || actorId,
      correo: actorCorreo,
    },
  };
}

/**
 * Evalúa si la sesión actual posee al menos uno de los permisos indicados (fail-closed).
 */
export function authorizeAnyLocalOperation(
  permissions: readonly AdminPermission[],
  options?: AuthorizationOptions
): AuthorizationResult & { grantedPermission?: AdminPermission } {
  let lastFailure: AuthorizationResult = {
    ok: false,
    code: 'FORBIDDEN_ROLE',
    error: 'Operación no autorizada.',
  };

  for (const perm of permissions) {
    const res = authorizeLocalOperation(perm, options);
    if (res.ok) {
      return { ...res, grantedPermission: perm };
    }
    if (
      res.code === 'CONFIG_ERROR' ||
      res.code === 'MODE_BLOCKED_SUPABASE_AUTH' ||
      res.code === 'UNAUTHENTICATED' ||
      res.code === 'INVALID_SESSION' ||
      res.code === 'UNRESOLVABLE_ACTOR'
    ) {
      return res;
    }
    lastFailure = res;
  }

  return lastFailure;
}
