// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CONTRATOS DEL SERVICIO CENTRAL DE AUTENTICACIÓN (FASE 17.4.2.2-B.4.2)
// ============================================================================
// Alineado a B.2.1 y B.3-R3:
// - Distingue explícitamente identidad del proveedor (authUserId), identidad
//   académica vinculada (studentId/teacherId/staffId) y autorización efectiva.
// - No confunde sesión Supabase con autorización académica ni correo verificado
//   con rol autorizado.
// - Ningún estado público contiene contraseñas ni tokens de acceso/renovación.
// ============================================================================

import type { AuthMode } from './authContracts';

export type AuthLifecycleState =
  | 'CONFIG_ERROR'
  | 'HYDRATING'
  | 'UNAUTHENTICATED'
  | 'SIGNING_IN'
  | 'PASSWORD_RECOVERY_REQUIRED'
  | 'AUTHENTICATED'
  | 'SIGNING_OUT'
  | 'PENDING_EMAIL_VERIFICATION'
  | 'PENDING_PROFILE_LINK'
  | 'DISABLED'
  | 'SESSION_EXPIRED'
  | 'CONNECTION_ERROR';

export type TokenRefreshStatus =
  | 'IDLE'
  | 'IN_PROGRESS'
  | 'TOKEN_EXPIRED_PENDING_REFRESH'
  | 'RETRYABLE_ERROR';

export type RoleValidationStatus =
  | 'FRESH'
  | 'IN_PROGRESS'
  | 'STALE_NETWORK_ERROR'
  | 'STALE_EXPIRED_WINDOW';

export type AcademicRole =
  | 'ALUMNO'
  | 'DOCENTE'
  | 'ADMINISTRATIVO'
  | 'COORDINADOR'
  | 'ADMIN';

export interface ProviderIdentity {
  readonly authUserId: string;
  readonly authEmail: string;
  readonly emailVerified: boolean;
}

export type AcademicIdentityLink =
  | {
      readonly kind: 'STUDENT';
      readonly academicProfileId: string;
      readonly studentId: string;
      readonly academicIdentifier: string;
      readonly displayName: string;
    }
  | {
      readonly kind: 'TEACHER';
      readonly academicProfileId: string;
      readonly teacherId: string;
      readonly displayName: string;
    }
  | {
      readonly kind: 'STAFF';
      readonly academicProfileId: string;
      readonly staffId: string;
      readonly displayName: string;
    };

export type AuthorizationDecision =
  | {
      readonly status: 'AUTHORIZED';
      readonly role: AcademicRole;
      readonly academicLink: AcademicIdentityLink;
      readonly validatedAtMs: number;
    }
  | {
      readonly status: 'PENDING_PROFILE_LINK';
      readonly reasonCode: 'PROFILE_NOT_LINKED' | 'RESOLVER_NOT_YET_IMPLEMENTED_B5';
    }
  | {
      readonly status: 'DISABLED';
      readonly reasonCode: 'ACCOUNT_DISABLED';
    }
  | {
      readonly status: 'UNAUTHORIZED_ROLE';
      readonly reasonCode: 'ROLE_NOT_AUTHORIZED';
    }
  | {
      readonly status: 'CONNECTION_ERROR';
      readonly reasonCode: 'AUTHORIZATION_CHECK_NETWORK_ERROR';
    };

export type LocalCleanupStatus =
  | 'CONFIRMED'
  | 'FAILED'
  | 'UNKNOWN'
  | 'NOT_ATTEMPTED';

export type CentralAuthOperationName =
  | 'signInWithPassword'
  | 'signUp'
  | 'cancelActiveOperation'
  | 'updateTokenRefreshStatus'
  | 'updateRoleValidationStatus'
  | 'attachSdkAuthListener';

export interface EffectiveAccessPermissions {
  readonly academicReadAllowed: boolean;
  readonly mutationsAllowed: boolean;
  readonly tokenEffectiveValid: boolean;
  readonly allowedRoles: readonly AcademicRole[];
  readonly denialReasons: readonly string[];
}

export type CentralAuthErrorCode =
  | 'AUTH_CONFIG_INVALID'
  | 'AUTH_INVALID_CALLBACK_ORIGIN'
  | 'AUTH_MODE_INCOMPATIBLE'
  | 'AUTH_INVALID_CREDENTIALS'
  | 'AUTH_GENERIC_PASSWORD_FORBIDDEN'
  | 'AUTH_EMAIL_VERIFICATION_PENDING'
  | 'AUTH_PROFILE_NOT_LINKED'
  | 'AUTH_ACCOUNT_DISABLED'
  | 'AUTH_ROLE_NOT_AUTHORIZED'
  | 'AUTH_CONNECTION_ERROR'
  | 'AUTH_TIMEOUT'
  | 'AUTH_SESSION_EXPIRED'
  | 'AUTH_OPERATION_CANCELLED'
  | 'AUTH_STALE_RESPONSE'
  | 'AUTH_CONCURRENT_OPERATION_REJECTED'
  | 'AUTH_OPERATION_NOT_ALLOWED_IN_STATE'
  | 'AUTH_FACTORY_LOCKED'
  | 'AUTH_STORAGE_UNHEALTHY'
  | 'AUTH_RETIREMENT_IN_PROGRESS'
  | 'AUTH_RETIREMENT_INCOMPLETE'
  | 'AUTH_RECOVERY_REQUIRED'
  | 'AUTH_REGISTRATION_REJECTED'
  | 'AUTH_PROVIDER_AMBIGUOUS_RESPONSE'
  | 'AUTH_PROVIDER_UNKNOWN_ERROR'
  | 'AUTH_INVALID_INPUT'
  | 'AUTH_INVALID_STATE_TRANSITION';

export interface SanitizedAuthError {
  readonly code: CentralAuthErrorCode;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly diagnosticTag: string;
}

export interface AuthOperationContext {
  readonly operationId: string;
  readonly epochId: number | null;
  readonly sessionInstanceId: string | null;
}

export interface AuthStateSnapshot {
  readonly mode: AuthMode | null;
  readonly state: AuthLifecycleState;
  readonly tokenRefreshStatus: TokenRefreshStatus;
  readonly roleValidationStatus: RoleValidationStatus;
  readonly providerIdentity: ProviderIdentity | null;
  readonly academicIdentity: AcademicIdentityLink | null;
  readonly authorizedRole: AcademicRole | null;
  readonly permissions: EffectiveAccessPermissions;
  readonly activeOperationId: string | null;
  readonly activeEpochId: number | null;
  readonly sessionInstanceId: string | null;
  readonly sessionExpiresAtMs: number | null;
  readonly localCleanupStatus: LocalCleanupStatus;
  readonly localCleanupUnconfirmed: boolean;
  readonly retirementPending: boolean;
  readonly lastError: SanitizedAuthError | null;
  readonly updatedAtMs: number;
}

export interface SignInCredentialsInput {
  readonly email: string;
  readonly password: string;
}

export interface SignUpRegistrationInput {
  readonly email: string;
  readonly password: string;
  readonly requestedRole?: string;
}

export type AuthActionResult =
  | {
      readonly ok: true;
      readonly state: AuthLifecycleState;
      readonly operation: AuthOperationContext;
      readonly snapshot: AuthStateSnapshot;
    }
  | {
      readonly ok: false;
      readonly state: AuthLifecycleState;
      readonly operation: AuthOperationContext;
      readonly error: SanitizedAuthError;
      readonly snapshot: AuthStateSnapshot;
    };

export type CriticalSecurityEventType =
  | 'FORCE_SIGN_OUT'
  | 'ACCOUNT_DISABLED'
  | 'SESSION_EXPIRED'
  | 'PASSWORD_RECOVERY_REQUIRED'
  | 'CONFIG_ERROR'
  | 'FACTORY_LOCKED';

export interface IdentityAuthorizationResolver {
  resolveIdentityAndAuthorization(params: {
    readonly authUserId: string;
    readonly authEmail: string;
    readonly emailVerified: boolean;
    readonly epochId: number;
    readonly sessionInstanceId: string;
  }): Promise<AuthorizationDecision>;
}

/**
 * Resolutor fail-closed por defecto para B.4 mientras la resolución definitiva
 * de identidades y roles de B.5 no haya sido implementada ni inyectada.
 * Impide conceder acceso académico provisional.
 */
export const FAIL_CLOSED_B5_PENDING_RESOLVER: IdentityAuthorizationResolver = Object.freeze({
  async resolveIdentityAndAuthorization(): Promise<AuthorizationDecision> {
    return {
      status: 'PENDING_PROFILE_LINK',
      reasonCode: 'RESOLVER_NOT_YET_IMPLEMENTED_B5',
    };
  },
});
