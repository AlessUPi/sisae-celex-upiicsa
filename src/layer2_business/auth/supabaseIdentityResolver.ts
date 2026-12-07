// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// RESOLUTOR DE IDENTIDAD Y AUTORIZACIÓN SOBRE SUPABASE (FASE P1.2)
// ============================================================================
// Implementa IdentityAuthorizationResolver consumiendo exclusivamente la RPC
// autoritativa `public.get_my_authenticated_context()` (Migración 04) sobre la
// época activa de AuthClientFactory:
// - Soporta los 5 roles (ALUMNO, DOCENTE, ADMINISTRATIVO, COORDINADOR, ADMIN).
// - Respeta bloqueo combinado `celex_user_roles.is_active AND NOT banned_until`.
// - Nunca lee `user_metadata` ni almacena o expone JWT.
// - Opera fail-closed ante cuentas no vinculadas, inactivas, inconsistentes o
//   errores de red/época.
// ============================================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AcademicIdentityLink,
  AcademicRole,
  AuthorizationDecision,
  IdentityAuthorizationResolver,
} from './authStateContracts';
import { AuthClientFactory, authClientFactory } from '../../layer3_data/auth/authClientFactory';

const VALID_ROLES: ReadonlySet<AcademicRole> = new Set([
  'ALUMNO',
  'DOCENTE',
  'ADMINISTRATIVO',
  'COORDINADOR',
  'ADMIN',
]);

export interface AuthenticatedContextRpcRow {
  readonly auth_user_id: unknown;
  readonly role: unknown;
  readonly is_active: unknown;
  readonly student_id: unknown;
  readonly teacher_id: unknown;
  readonly nombre_completo: unknown;
  readonly correo: unknown;
  readonly telefono: unknown;
  readonly rfc: unknown;
  readonly boleta: unknown;
  readonly carrera: unknown;
  readonly tipo_aspirante: unknown;
  readonly cargo: unknown;
  readonly area: unknown;
  readonly extension: unknown;
  readonly horario_atencion: unknown;
}

export interface SanitizedAuthenticatedProfileContext {
  readonly authUserId: string;
  readonly role: AcademicRole;
  readonly studentId: string | null;
  readonly teacherId: string | null;
  readonly nombreCompleto: string;
  readonly correo: string;
  readonly telefono?: string;
  readonly rfc?: string;
  readonly boleta?: string;
  readonly carrera?: string;
  readonly tipoAspirante?: 'INTERNO_IPN' | 'EXTERNO';
  readonly cargo?: string;
  readonly area?: string;
  readonly extension?: string;
  readonly horarioAtencion?: string;
}

export interface SupabaseIdentityResolverOptions {
  readonly factory?: AuthClientFactory;
  readonly now?: () => number;
  readonly onProfileContextResolved?: (
    context: SanitizedAuthenticatedProfileContext,
    meta: { readonly epochId: number; readonly sessionInstanceId: string }
  ) => void;
}

function asNonEmptyTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isValidRole(value: unknown): value is AcademicRole {
  return typeof value === 'string' && VALID_ROLES.has(value as AcademicRole);
}

function isNetworkLikeRpcError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const msg = String((error as { message?: unknown }).message ?? '').toLowerCase();
  const status = (error as { status?: unknown }).status;
  return (
    msg.includes('fetch') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('failed to fetch') ||
    msg.includes('connection') ||
    status === 0 ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

/**
 * Mapea y valida de forma pura una fila retornada por `public.get_my_authenticated_context()`.
 * Nunca acepta metadatos del cliente ni roles fuera del conjunto oficial.
 */
export function evaluateAuthenticatedContextRow(params: {
  readonly expectedAuthUserId: string;
  readonly authEmail: string;
  readonly row: AuthenticatedContextRpcRow | null | undefined;
  readonly validatedAtMs: number;
}): {
  readonly decision: AuthorizationDecision;
  readonly profileContext?: SanitizedAuthenticatedProfileContext;
} {
  const { expectedAuthUserId, authEmail, row, validatedAtMs } = params;

  if (!row || typeof row !== 'object') {
    return {
      decision: {
        status: 'PENDING_PROFILE_LINK',
        reasonCode: 'PROFILE_NOT_LINKED',
      },
    };
  }

  const rowAuthUid = asNonEmptyTrimmedString(row.auth_user_id);
  if (!rowAuthUid || rowAuthUid !== expectedAuthUserId) {
    return {
      decision: {
        status: 'UNAUTHORIZED_ROLE',
        reasonCode: 'ROLE_NOT_AUTHORIZED',
      },
    };
  }

  if (row.is_active !== true) {
    return {
      decision: {
        status: 'DISABLED',
        reasonCode: 'ACCOUNT_DISABLED',
      },
    };
  }

  if (!isValidRole(row.role)) {
    return {
      decision: {
        status: 'UNAUTHORIZED_ROLE',
        reasonCode: 'ROLE_NOT_AUTHORIZED',
      },
    };
  }

  const role: AcademicRole = row.role;
  const studentId = asNonEmptyTrimmedString(row.student_id);
  const teacherId = asNonEmptyTrimmedString(row.teacher_id);
  const nombreCompleto = asNonEmptyTrimmedString(row.nombre_completo) ?? authEmail;
  const correo = asNonEmptyTrimmedString(row.correo) ?? authEmail;
  const telefono = asNonEmptyTrimmedString(row.telefono) ?? undefined;
  const rfc = asNonEmptyTrimmedString(row.rfc) ?? undefined;
  const boleta = asNonEmptyTrimmedString(row.boleta) ?? undefined;
  const carrera = asNonEmptyTrimmedString(row.carrera) ?? undefined;
  const rawTipo = asNonEmptyTrimmedString(row.tipo_aspirante);
  const tipoAspirante =
    rawTipo === 'INTERNO_IPN' || rawTipo === 'EXTERNO' ? rawTipo : undefined;
  const cargo = asNonEmptyTrimmedString(row.cargo) ?? undefined;
  const area = asNonEmptyTrimmedString(row.area) ?? undefined;
  const extension = asNonEmptyTrimmedString(row.extension) ?? undefined;
  const horarioAtencion = asNonEmptyTrimmedString(row.horario_atencion) ?? undefined;

  let academicLink: AcademicIdentityLink;

  if (role === 'ALUMNO') {
    if (!studentId || teacherId !== null) {
      return {
        decision: {
          status: 'PENDING_PROFILE_LINK',
          reasonCode: 'PROFILE_NOT_LINKED',
        },
      };
    }
    const academicIdentifier = boleta ?? rfc;
    if (!academicIdentifier) {
      return {
        decision: {
          status: 'PENDING_PROFILE_LINK',
          reasonCode: 'PROFILE_NOT_LINKED',
        },
      };
    }
    academicLink = {
      kind: 'STUDENT',
      academicProfileId: studentId,
      studentId,
      academicIdentifier,
      displayName: nombreCompleto,
    };
  } else if (role === 'DOCENTE') {
    if (!teacherId || studentId !== null) {
      return {
        decision: {
          status: 'PENDING_PROFILE_LINK',
          reasonCode: 'PROFILE_NOT_LINKED',
        },
      };
    }
    academicLink = {
      kind: 'TEACHER',
      academicProfileId: teacherId,
      teacherId,
      displayName: nombreCompleto,
    };
  } else {
    // ADMINISTRATIVO, COORDINADOR, ADMIN
    if (studentId !== null || teacherId !== null) {
      return {
        decision: {
          status: 'UNAUTHORIZED_ROLE',
          reasonCode: 'ROLE_NOT_AUTHORIZED',
        },
      };
    }
    academicLink = {
      kind: 'STAFF',
      academicProfileId: expectedAuthUserId,
      staffId: expectedAuthUserId,
      displayName: nombreCompleto,
    };
  }

  const profileContext: SanitizedAuthenticatedProfileContext = {
    authUserId: expectedAuthUserId,
    role,
    studentId,
    teacherId,
    nombreCompleto,
    correo,
    telefono,
    rfc,
    boleta,
    carrera,
    tipoAspirante,
    cargo,
    area,
    extension,
    horarioAtencion,
  };

  return {
    decision: {
      status: 'AUTHORIZED',
      role,
      academicLink,
      validatedAtMs,
    },
    profileContext,
  };
}

/**
 * Crea un resolutor de identidad y autorización que consulta `get_my_authenticated_context()`
 * exclusivamente sobre el cliente operativo de la época en curso.
 */
export function createSupabaseIdentityResolver(
  options: SupabaseIdentityResolverOptions = {}
): IdentityAuthorizationResolver {
  const factory = options.factory ?? authClientFactory;
  const now = options.now ?? (() => Date.now());

  return {
    async resolveIdentityAndAuthorization(params): Promise<AuthorizationDecision> {
      const { authUserId, authEmail, epochId, sessionInstanceId } = params;

      const handle = factory.getActiveEpochHandle();
      if (!handle || handle.epochId !== epochId || !handle.isOperational()) {
        return {
          status: 'CONNECTION_ERROR',
          reasonCode: 'AUTHORIZATION_CHECK_NETWORK_ERROR',
        };
      }

      const client = handle.client as SupabaseClient;
      try {
        const { data, error } = await client.rpc('get_my_authenticated_context');

        if (error) {
          if (isNetworkLikeRpcError(error)) {
            return {
              status: 'CONNECTION_ERROR',
              reasonCode: 'AUTHORIZATION_CHECK_NETWORK_ERROR',
            };
          }
          // Fallo de permisos o respuesta inesperada del servidor: fail-closed
          return {
            status: 'CONNECTION_ERROR',
            reasonCode: 'AUTHORIZATION_CHECK_NETWORK_ERROR',
          };
        }

        const rawRow: AuthenticatedContextRpcRow | null = Array.isArray(data)
          ? ((data[0] as AuthenticatedContextRpcRow | undefined) ?? null)
          : ((data as AuthenticatedContextRpcRow | null) ?? null);

        const evaluated = evaluateAuthenticatedContextRow({
          expectedAuthUserId: authUserId,
          authEmail,
          row: rawRow,
          validatedAtMs: now(),
        });

        if (evaluated.decision.status === 'AUTHORIZED' && evaluated.profileContext) {
          options.onProfileContextResolved?.(evaluated.profileContext, {
            epochId,
            sessionInstanceId,
          });
        }

        return evaluated.decision;
      } catch {
        return {
          status: 'CONNECTION_ERROR',
          reasonCode: 'AUTHORIZATION_CHECK_NETWORK_ERROR',
        };
      }
    },
  };
}
