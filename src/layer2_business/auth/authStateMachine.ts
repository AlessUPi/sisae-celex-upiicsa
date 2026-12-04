// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// MÁQUINA DE ESTADOS DE AUTENTICACIÓN Y DECISIÓN FAIL-CLOSED
// (FASE 17.4.2.2-B.4.3 / B.4-R1 — B4-A03 & B4-A07)
// ============================================================================
// Implementa:
// - Los 12 estados principales aprobados en B.2.1 (sin REFRESHING como estado principal).
// - Matriz explícita de precondiciones de operaciones por estado (`OPERATION_ALLOWED_STATES`,
//   B4-A03) aplicable ANTES de crear/recuperar clientes o invocar el SDK.
// - Decisión fail-closed de `academicReadAllowed` (autorización para nuevas consultas
//   académicas) y `mutationsAllowed` (RC-B21-01 + vigencia efectiva del token B4-A07).
// - Precedencia de eventos críticos de seguridad (RC-B21-02).
// ============================================================================

import type { AuthMode } from './authContracts';
import { createSanitizedAuthError } from './authErrorSanitizer';
import type {
  AcademicIdentityLink,
  AcademicRole,
  AuthLifecycleState,
  AuthStateSnapshot,
  CentralAuthOperationName,
  CriticalSecurityEventType,
  EffectiveAccessPermissions,
  LocalCleanupStatus,
  ProviderIdentity,
  RoleValidationStatus,
  SanitizedAuthError,
  TokenRefreshStatus,
} from './authStateContracts';

export const ALL_AUTH_LIFECYCLE_STATES: readonly AuthLifecycleState[] = Object.freeze([
  'CONFIG_ERROR',
  'HYDRATING',
  'UNAUTHENTICATED',
  'SIGNING_IN',
  'PASSWORD_RECOVERY_REQUIRED',
  'AUTHENTICATED',
  'SIGNING_OUT',
  'PENDING_EMAIL_VERIFICATION',
  'PENDING_PROFILE_LINK',
  'DISABLED',
  'SESSION_EXPIRED',
  'CONNECTION_ERROR',
]);

/**
 * Matriz explícita de transiciones válidas entre los 12 estados principales.
 * - `CONFIG_ERROR` es terminal dentro de la instancia (fail-closed, sin fallback).
 * - Ningún estado intermedio (`HYDRATING`, `SIGNING_IN`, `SIGNING_OUT`,
 *   `PENDING_EMAIL_VERIFICATION`, `PENDING_PROFILE_LINK`, `PASSWORD_RECOVERY_REQUIRED`)
 *   concede acceso académico.
 * - `PENDING_EMAIL_VERIFICATION` y `PENDING_PROFILE_LINK` NO pueden promover
 *   directamente a `AUTHENTICATED` (DR-02: requieren nuevo flujo explícito).
 * - `SIGNING_OUT` solo puede avanzar a `UNAUTHENTICATED`, `SESSION_EXPIRED`, `DISABLED`,
 *   `CONNECTION_ERROR` o `CONFIG_ERROR` (nunca revertir a `AUTHENTICATED`).
 */
export const ALLOWED_STATE_TRANSITIONS: Readonly<
  Record<AuthLifecycleState, ReadonlySet<AuthLifecycleState>>
> = Object.freeze({
  CONFIG_ERROR: new Set<AuthLifecycleState>(['CONFIG_ERROR']),
  HYDRATING: new Set<AuthLifecycleState>([
    'CONFIG_ERROR',
    'UNAUTHENTICATED',
    'AUTHENTICATED',
    'PASSWORD_RECOVERY_REQUIRED',
    'PENDING_EMAIL_VERIFICATION',
    'PENDING_PROFILE_LINK',
    'DISABLED',
    'SESSION_EXPIRED',
    'CONNECTION_ERROR',
    'SIGNING_OUT',
  ]),
  UNAUTHENTICATED: new Set<AuthLifecycleState>([
    'CONFIG_ERROR',
    'HYDRATING',
    'UNAUTHENTICATED',
    'SIGNING_IN',
    'PENDING_EMAIL_VERIFICATION',
    'PENDING_PROFILE_LINK',
    'PASSWORD_RECOVERY_REQUIRED',
    'DISABLED',
    'CONNECTION_ERROR',
  ]),
  SIGNING_IN: new Set<AuthLifecycleState>([
    'CONFIG_ERROR',
    'UNAUTHENTICATED',
    'AUTHENTICATED',
    'PASSWORD_RECOVERY_REQUIRED',
    'PENDING_EMAIL_VERIFICATION',
    'PENDING_PROFILE_LINK',
    'DISABLED',
    'SESSION_EXPIRED',
    'CONNECTION_ERROR',
    'SIGNING_OUT',
  ]),
  PASSWORD_RECOVERY_REQUIRED: new Set<AuthLifecycleState>([
    'CONFIG_ERROR',
    'PASSWORD_RECOVERY_REQUIRED',
    'SIGNING_OUT',
    'UNAUTHENTICATED',
    'SESSION_EXPIRED',
    'DISABLED',
  ]),
  AUTHENTICATED: new Set<AuthLifecycleState>([
    'CONFIG_ERROR',
    'AUTHENTICATED',
    'SIGNING_OUT',
    'PASSWORD_RECOVERY_REQUIRED',
    'PENDING_PROFILE_LINK',
    'DISABLED',
    'SESSION_EXPIRED',
    'CONNECTION_ERROR',
  ]),
  SIGNING_OUT: new Set<AuthLifecycleState>([
    'CONFIG_ERROR',
    'UNAUTHENTICATED',
    'DISABLED',
    'SESSION_EXPIRED',
    'CONNECTION_ERROR',
  ]),
  PENDING_EMAIL_VERIFICATION: new Set<AuthLifecycleState>([
    'CONFIG_ERROR',
    'PENDING_EMAIL_VERIFICATION',
    'UNAUTHENTICATED',
    'SIGNING_IN',
    'SIGNING_OUT',
    'DISABLED',
    'CONNECTION_ERROR',
  ]),
  PENDING_PROFILE_LINK: new Set<AuthLifecycleState>([
    'CONFIG_ERROR',
    'PENDING_PROFILE_LINK',
    'UNAUTHENTICATED',
    'SIGNING_IN',
    'SIGNING_OUT',
    'DISABLED',
    'SESSION_EXPIRED',
    'CONNECTION_ERROR',
  ]),
  DISABLED: new Set<AuthLifecycleState>([
    'CONFIG_ERROR',
    'DISABLED',
    'SIGNING_OUT',
    'UNAUTHENTICATED',
  ]),
  SESSION_EXPIRED: new Set<AuthLifecycleState>([
    'CONFIG_ERROR',
    'SESSION_EXPIRED',
    'UNAUTHENTICATED',
    'SIGNING_IN',
    'SIGNING_OUT',
    'DISABLED',
  ]),
  CONNECTION_ERROR: new Set<AuthLifecycleState>([
    'CONFIG_ERROR',
    'CONNECTION_ERROR',
    'HYDRATING',
    'UNAUTHENTICATED',
    'SIGNING_IN',
    'SIGNING_OUT',
    'DISABLED',
    'SESSION_EXPIRED',
    'PENDING_EMAIL_VERIFICATION',
    'PENDING_PROFILE_LINK',
  ]),
});

/**
 * B4-A03: Matriz explícita de precondiciones de operaciones públicas permitidas
 * por cada uno de los 12 estados aprobados.
 * Debe aplicarse ANTES de crear/recuperar clientes, iniciar operaciones asíncronas,
 * invocar métodos del SDK o modificar almacenamiento/permisos.
 * No amplía transiciones permitidas: alinea estrictamente las operaciones con
 * `ALLOWED_STATE_TRANSITIONS`.
 */
export const OPERATION_ALLOWED_STATES: Readonly<
  Record<CentralAuthOperationName, ReadonlySet<AuthLifecycleState>>
> = Object.freeze({
  signInWithPassword: new Set<AuthLifecycleState>([
    'UNAUTHENTICATED',
    'SESSION_EXPIRED',
    'CONNECTION_ERROR',
    'PENDING_EMAIL_VERIFICATION',
    'PENDING_PROFILE_LINK',
  ]),
  signUp: new Set<AuthLifecycleState>([
    'UNAUTHENTICATED',
    'CONNECTION_ERROR',
  ]),
  cancelActiveOperation: new Set<AuthLifecycleState>([
    'SIGNING_IN',
    'HYDRATING',
    'UNAUTHENTICATED',
    'CONNECTION_ERROR',
  ]),
  updateTokenRefreshStatus: new Set<AuthLifecycleState>(['AUTHENTICATED']),
  updateRoleValidationStatus: new Set<AuthLifecycleState>(['AUTHENTICATED']),
  attachSdkAuthListener: new Set<AuthLifecycleState>([
    'HYDRATING',
    'UNAUTHENTICATED',
    'SIGNING_IN',
    'PASSWORD_RECOVERY_REQUIRED',
    'AUTHENTICATED',
    'SIGNING_OUT',
    'PENDING_EMAIL_VERIFICATION',
    'PENDING_PROFILE_LINK',
    'DISABLED',
    'SESSION_EXPIRED',
    'CONNECTION_ERROR',
  ]),
});

export function isOperationAllowedInState(
  operation: CentralAuthOperationName,
  state: AuthLifecycleState
): boolean {
  return OPERATION_ALLOWED_STATES[operation].has(state);
}

/**
 * Estados restrictivos que NO pueden ser revertidos por una respuesta ordinaria tardía.
 */
export const RESTRICTIVE_NON_REVERTIBLE_BY_STALE: ReadonlySet<AuthLifecycleState> = new Set([
  'CONFIG_ERROR',
  'SIGNING_OUT',
  'DISABLED',
  'SESSION_EXPIRED',
  'PASSWORD_RECOVERY_REQUIRED',
]);

export function isValidStateTransition(
  from: AuthLifecycleState,
  to: AuthLifecycleState
): boolean {
  return ALLOWED_STATE_TRANSITIONS[from].has(to);
}

/**
 * B4-A07: Comprobación estricta de vigencia efectiva del token en milisegundos.
 * - Exige marca temporal finita y positiva (`sessionExpiresAtMs > 0`).
 * - En el límite exacto (`nowMs >= sessionExpiresAtMs`) el token se considera expirado.
 */
export function evaluateTokenEffectiveValidity(
  sessionExpiresAtMs: number | null | undefined,
  nowMs: number
): { readonly valid: boolean; readonly denialReason: string | null } {
  if (
    typeof sessionExpiresAtMs !== 'number' ||
    !Number.isFinite(sessionExpiresAtMs) ||
    sessionExpiresAtMs <= 0
  ) {
    return { valid: false, denialReason: 'TOKEN_EXPIRATION_MISSING_OR_INVALID' };
  }
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
    return { valid: false, denialReason: 'CLOCK_INVALID_FAIL_CLOSED' };
  }
  if (nowMs >= sessionExpiresAtMs) {
    return { valid: false, denialReason: 'TOKEN_EXPIRED_AT_OR_PAST_LIMIT' };
  }
  return { valid: true, denialReason: null };
}

/**
 * Decisión centralizada y fail-closed de acceso académico y mutaciones (RC-B21-01 + B4-A07).
 * - `academicReadAllowed`: autorización para efectuar NUEVAS consultas académicas
 *   (independiente de datos previamente renderizados en la interfaz).
 * - `mutationsAllowed`: autorización para ejecutar escrituras/mutaciones académicas.
 * - `tokenEffectiveValid`: vigencia efectiva comprobada mediante `sessionExpiresAtMs` y `nowMs`.
 *
 * Excluye explícitamente:
 * - Cualquier estado distinto a `AUTHENTICATED`.
 * - Expiración de token ausente, inválida, en el límite exacto (`nowMs >= sessionExpiresAtMs`) o vencida.
 * - `TokenRefreshStatus` en `IN_PROGRESS`, `TOKEN_EXPIRED_PENDING_REFRESH` o `RETRYABLE_ERROR`.
 * - `RoleValidationStatus` en `IN_PROGRESS`, `STALE_NETWORK_ERROR` o `STALE_EXPIRED_WINDOW`.
 * - Identidad sin correo verificado, sin expediente académico vinculado o sin rol autorizado.
 * - Estados con limpieza local no confirmada (`localCleanupUnconfirmed === true`) o retiro pendiente.
 */
export function computeEffectivePermissions(params: {
  readonly mode: AuthMode | null;
  readonly state: AuthLifecycleState;
  readonly tokenRefreshStatus: TokenRefreshStatus;
  readonly roleValidationStatus: RoleValidationStatus;
  readonly providerIdentity: ProviderIdentity | null;
  readonly academicIdentity: AcademicIdentityLink | null;
  readonly authorizedRole: AcademicRole | null;
  readonly activeEpochId: number | null;
  readonly sessionInstanceId: string | null;
  readonly sessionExpiresAtMs?: number | null;
  readonly nowMs?: number;
  readonly localCleanupUnconfirmed: boolean;
  readonly retirementPending?: boolean;
}): EffectiveAccessPermissions {
  const effectiveNowMs = params.nowMs ?? Date.now();
  const denialReasons: string[] = [];

  if (params.mode !== 'SUPABASE_AUTH') {
    denialReasons.push('MODE_NOT_SUPABASE_AUTH');
  }
  if (params.state !== 'AUTHENTICATED') {
    denialReasons.push(`STATE_${params.state}`);
  }
  if (!params.providerIdentity) {
    denialReasons.push('MISSING_PROVIDER_IDENTITY');
  } else if (!params.providerIdentity.emailVerified) {
    denialReasons.push('EMAIL_NOT_VERIFIED');
  }
  if (!params.academicIdentity) {
    denialReasons.push('MISSING_ACADEMIC_LINK');
  }
  if (!params.authorizedRole) {
    denialReasons.push('MISSING_AUTHORIZED_ROLE');
  }
  if (params.localCleanupUnconfirmed) {
    denialReasons.push('LOCAL_CLEANUP_UNCONFIRMED');
  }
  if (params.retirementPending) {
    denialReasons.push('EPOCH_RETIREMENT_PENDING');
  }
  if (params.activeEpochId === null || params.sessionInstanceId === null) {
    denialReasons.push('MISSING_EPOCH_OR_SESSION_INSTANCE');
  }
  if (params.roleValidationStatus === 'STALE_EXPIRED_WINDOW') {
    denialReasons.push('ROLE_WINDOW_EXPIRED');
  }

  const tokenCheck = evaluateTokenEffectiveValidity(params.sessionExpiresAtMs, effectiveNowMs);
  const tokenEffectiveValid =
    params.state === 'AUTHENTICATED' &&
    tokenCheck.valid &&
    params.tokenRefreshStatus !== 'TOKEN_EXPIRED_PENDING_REFRESH';

  if (params.state === 'AUTHENTICATED' && !tokenCheck.valid && tokenCheck.denialReason) {
    denialReasons.push(tokenCheck.denialReason);
  }
  if (params.tokenRefreshStatus === 'TOKEN_EXPIRED_PENDING_REFRESH') {
    denialReasons.push('TOKEN_REFRESH_TOKEN_EXPIRED_PENDING_REFRESH');
  }

  // Autorización para NUEVAS consultas académicas (B4-A07): bloqueada si token expiró o vigencia es desconocida
  const academicReadAllowed = denialReasons.length === 0 && tokenEffectiveValid;

  const mutationDenials: string[] = [...denialReasons];
  if (
    params.tokenRefreshStatus !== 'IDLE' &&
    params.tokenRefreshStatus !== 'TOKEN_EXPIRED_PENDING_REFRESH'
  ) {
    mutationDenials.push(`TOKEN_REFRESH_${params.tokenRefreshStatus}`);
  }
  if (params.roleValidationStatus !== 'FRESH') {
    mutationDenials.push(`ROLE_VALIDATION_${params.roleValidationStatus}`);
  }

  const mutationsAllowed = academicReadAllowed && mutationDenials.length === 0;

  return Object.freeze({
    academicReadAllowed,
    mutationsAllowed,
    tokenEffectiveValid,
    allowedRoles:
      academicReadAllowed && params.authorizedRole
        ? Object.freeze([params.authorizedRole])
        : Object.freeze([]),
    denialReasons: Object.freeze(mutationDenials),
  });
}

/**
 * B4-A07: Reevalúa dinámicamente los permisos efectivos de un snapshot respecto al
 * reloj actual (`nowMs`) sin disparar tráfico de red ni mutar el estado subyacente.
 * Permite que el simple paso del tiempo sin eventos del SDK bloquee nuevas consultas
 * académicas y mutaciones en el límite exacto de expiración.
 */
export function evaluateSnapshotPermissionsAtTime(
  snapshot: AuthStateSnapshot,
  nowMs: number
): AuthStateSnapshot {
  const recalculated = computeEffectivePermissions({
    mode: snapshot.mode,
    state: snapshot.state,
    tokenRefreshStatus: snapshot.tokenRefreshStatus,
    roleValidationStatus: snapshot.roleValidationStatus,
    providerIdentity: snapshot.providerIdentity,
    academicIdentity: snapshot.academicIdentity,
    authorizedRole: snapshot.authorizedRole,
    activeEpochId: snapshot.activeEpochId,
    sessionInstanceId: snapshot.sessionInstanceId,
    sessionExpiresAtMs: snapshot.sessionExpiresAtMs,
    nowMs,
    localCleanupUnconfirmed: snapshot.localCleanupUnconfirmed,
    retirementPending: snapshot.retirementPending,
  });

  if (
    recalculated.academicReadAllowed === snapshot.permissions.academicReadAllowed &&
    recalculated.mutationsAllowed === snapshot.permissions.mutationsAllowed &&
    recalculated.tokenEffectiveValid === snapshot.permissions.tokenEffectiveValid &&
    recalculated.denialReasons.length === snapshot.permissions.denialReasons.length &&
    recalculated.denialReasons.every((r, idx) => r === snapshot.permissions.denialReasons[idx])
  ) {
    return snapshot;
  }

  return Object.freeze({
    ...snapshot,
    permissions: recalculated,
  });
}

export function createInitialAuthSnapshot(params: {
  readonly mode: AuthMode | null;
  readonly configValid: boolean;
  readonly initialError?: SanitizedAuthError | null;
  readonly nowMs?: number;
}): AuthStateSnapshot {
  const nowMs = params.nowMs ?? Date.now();
  const initialState: AuthLifecycleState = params.configValid ? 'UNAUTHENTICATED' : 'CONFIG_ERROR';
  const lastError =
    params.initialError ??
    (params.configValid ? null : createSanitizedAuthError('AUTH_CONFIG_INVALID', 'initial_config_error'));

  const permissions = computeEffectivePermissions({
    mode: params.mode,
    state: initialState,
    tokenRefreshStatus: 'IDLE',
    roleValidationStatus: 'FRESH',
    providerIdentity: null,
    academicIdentity: null,
    authorizedRole: null,
    activeEpochId: null,
    sessionInstanceId: null,
    sessionExpiresAtMs: null,
    nowMs,
    localCleanupUnconfirmed: false,
    retirementPending: false,
  });

  return Object.freeze({
    mode: params.mode,
    state: initialState,
    tokenRefreshStatus: 'IDLE',
    roleValidationStatus: 'FRESH',
    providerIdentity: null,
    academicIdentity: null,
    authorizedRole: null,
    permissions,
    activeOperationId: null,
    activeEpochId: null,
    sessionInstanceId: null,
    sessionExpiresAtMs: null,
    localCleanupStatus: 'NOT_ATTEMPTED',
    localCleanupUnconfirmed: false,
    retirementPending: false,
    lastError,
    updatedAtMs: nowMs,
  });
}

export interface TransitionPatch {
  readonly nextState: AuthLifecycleState;
  readonly tokenRefreshStatus?: TokenRefreshStatus;
  readonly roleValidationStatus?: RoleValidationStatus;
  readonly providerIdentity?: ProviderIdentity | null;
  readonly academicIdentity?: AcademicIdentityLink | null;
  readonly authorizedRole?: AcademicRole | null;
  readonly activeOperationId?: string | null;
  readonly activeEpochId?: number | null;
  readonly sessionInstanceId?: string | null;
  readonly sessionExpiresAtMs?: number | null;
  readonly localCleanupStatus?: LocalCleanupStatus;
  readonly localCleanupUnconfirmed?: boolean;
  readonly retirementPending?: boolean;
  readonly lastError?: SanitizedAuthError | null;
  readonly isCriticalSecurityEvent?: boolean;
  readonly nowMs?: number;
}

export type StateTransitionResult =
  | { readonly ok: true; readonly snapshot: AuthStateSnapshot }
  | { readonly ok: false; readonly error: SanitizedAuthError; readonly snapshot: AuthStateSnapshot };

/**
 * Aplica una transición controlada verificando:
 * 1. Validez explícita en la matriz de transiciones (salvo eventos críticos que siempre prevalecen).
 * 2. Invariantes estrictos de `AUTHENTICATED` (requiere identidad verificada + vínculo académico +
 *    rol autorizado + marca temporal de expiración finita y vigente cuando entra a AUTHENTICATED).
 * 3. Recálculo fail-closed de `permissions` (`academicReadAllowed`, `mutationsAllowed`, `tokenEffectiveValid`).
 */
export function transitionAuthSnapshot(
  current: AuthStateSnapshot,
  patch: TransitionPatch
): StateTransitionResult {
  const targetState = patch.nextState;
  const nowMs = patch.nowMs ?? Date.now();

  // RC-B21-02: Eventos críticos de seguridad prevalecen sobre cualquier estado activo/ordinario
  // (excepto que CONFIG_ERROR no puede abandonarse a un estado permisivo).
  const allowedByCriticalPriority =
    patch.isCriticalSecurityEvent === true &&
    targetState !== 'AUTHENTICATED' &&
    targetState !== 'SIGNING_IN' &&
    targetState !== 'HYDRATING' &&
    (current.state !== 'CONFIG_ERROR' || targetState === 'CONFIG_ERROR');

  if (!allowedByCriticalPriority && !isValidStateTransition(current.state, targetState)) {
    return {
      ok: false,
      error: createSanitizedAuthError(
        'AUTH_INVALID_STATE_TRANSITION',
        `rejected_transition_${current.state}_to_${targetState}`
      ),
      snapshot: current,
    };
  }

  const nextProvider =
    patch.providerIdentity !== undefined ? patch.providerIdentity : current.providerIdentity;
  const nextAcademic =
    patch.academicIdentity !== undefined ? patch.academicIdentity : current.academicIdentity;
  const nextRole =
    patch.authorizedRole !== undefined ? patch.authorizedRole : current.authorizedRole;
  const nextTokenRefresh = patch.tokenRefreshStatus ?? current.tokenRefreshStatus;
  const nextRoleValidation = patch.roleValidationStatus ?? current.roleValidationStatus;
  const nextEpochId = patch.activeEpochId !== undefined ? patch.activeEpochId : current.activeEpochId;
  const nextSessionInstanceId =
    patch.sessionInstanceId !== undefined ? patch.sessionInstanceId : current.sessionInstanceId;
  const nextSessionExpiresAtMs =
    patch.sessionExpiresAtMs !== undefined ? patch.sessionExpiresAtMs : current.sessionExpiresAtMs;
  const nextLocalCleanupStatus =
    patch.localCleanupStatus !== undefined ? patch.localCleanupStatus : current.localCleanupStatus;
  const nextLocalCleanupUnconfirmed =
    patch.localCleanupUnconfirmed !== undefined
      ? patch.localCleanupUnconfirmed
      : current.localCleanupUnconfirmed;
  const nextRetirementPending =
    patch.retirementPending !== undefined ? patch.retirementPending : current.retirementPending;

  // Invariante estricto B.4.3 + B4-A07:
  // Al PROMOVER a AUTHENTICATED (desde otro estado), exigir identidad verificada, vinculación
  // académica, rol autorizado y expiración finita y vigente (`nowMs < sessionExpiresAtMs`).
  if (targetState === 'AUTHENTICATED') {
    const tokenValidity = evaluateTokenEffectiveValidity(nextSessionExpiresAtMs, nowMs);
    const enteringAuthenticated = current.state !== 'AUTHENTICATED';
    if (
      current.mode !== 'SUPABASE_AUTH' ||
      !nextProvider ||
      !nextProvider.emailVerified ||
      !nextAcademic ||
      !nextRole ||
      nextEpochId === null ||
      nextSessionInstanceId === null ||
      nextLocalCleanupUnconfirmed ||
      nextRetirementPending ||
      (enteringAuthenticated && !tokenValidity.valid)
    ) {
      return {
        ok: false,
        error: createSanitizedAuthError(
          'AUTH_INVALID_STATE_TRANSITION',
          'authenticated_invariants_not_satisfied'
        ),
        snapshot: current,
      };
    }
  }

  // Estados no autenticados nunca deben conservar identidad académica, rol ni expiración de sesión activa
  const clearAcademicGrants = targetState !== 'AUTHENTICATED';
  const finalAcademic = clearAcademicGrants ? null : nextAcademic;
  const finalRole = clearAcademicGrants ? null : nextRole;
  const finalSessionExpiresAtMs = clearAcademicGrants ? null : nextSessionExpiresAtMs;
  const finalProvider =
    targetState === 'UNAUTHENTICATED' ||
    targetState === 'CONFIG_ERROR' ||
    targetState === 'SESSION_EXPIRED' ||
    targetState === 'DISABLED'
      ? null
      : nextProvider;
  const finalSessionInstanceId =
    targetState === 'UNAUTHENTICATED' ||
    targetState === 'CONFIG_ERROR' ||
    targetState === 'SESSION_EXPIRED' ||
    targetState === 'DISABLED'
      ? null
      : nextSessionInstanceId;

  const permissions = computeEffectivePermissions({
    mode: current.mode,
    state: targetState,
    tokenRefreshStatus: nextTokenRefresh,
    roleValidationStatus: nextRoleValidation,
    providerIdentity: finalProvider,
    academicIdentity: finalAcademic,
    authorizedRole: finalRole,
    activeEpochId: nextEpochId,
    sessionInstanceId: finalSessionInstanceId,
    sessionExpiresAtMs: finalSessionExpiresAtMs,
    nowMs,
    localCleanupUnconfirmed: nextLocalCleanupUnconfirmed,
    retirementPending: nextRetirementPending,
  });

  const nextSnapshot: AuthStateSnapshot = Object.freeze({
    mode: current.mode,
    state: targetState,
    tokenRefreshStatus: nextTokenRefresh,
    roleValidationStatus: nextRoleValidation,
    providerIdentity: finalProvider,
    academicIdentity: finalAcademic,
    authorizedRole: finalRole,
    permissions,
    activeOperationId:
      patch.activeOperationId !== undefined ? patch.activeOperationId : current.activeOperationId,
    activeEpochId: nextEpochId,
    sessionInstanceId: finalSessionInstanceId,
    sessionExpiresAtMs: finalSessionExpiresAtMs,
    localCleanupStatus: nextLocalCleanupStatus,
    localCleanupUnconfirmed: nextLocalCleanupUnconfirmed,
    retirementPending: nextRetirementPending,
    lastError: patch.lastError !== undefined ? patch.lastError : current.lastError,
    updatedAtMs: nowMs,
  });

  return { ok: true, snapshot: nextSnapshot };
}

export function mapCriticalSecurityEventToState(
  event: CriticalSecurityEventType
): { readonly targetState: AuthLifecycleState; readonly error: SanitizedAuthError } {
  switch (event) {
    case 'CONFIG_ERROR':
      return {
        targetState: 'CONFIG_ERROR',
        error: createSanitizedAuthError('AUTH_CONFIG_INVALID', 'critical_config_error'),
      };
    case 'ACCOUNT_DISABLED':
      return {
        targetState: 'DISABLED',
        error: createSanitizedAuthError('AUTH_ACCOUNT_DISABLED', 'critical_account_disabled'),
      };
    case 'SESSION_EXPIRED':
      return {
        targetState: 'SESSION_EXPIRED',
        error: createSanitizedAuthError('AUTH_SESSION_EXPIRED', 'critical_session_expired'),
      };
    case 'PASSWORD_RECOVERY_REQUIRED':
      return {
        targetState: 'PASSWORD_RECOVERY_REQUIRED',
        error: createSanitizedAuthError('AUTH_RECOVERY_REQUIRED', 'critical_recovery_required'),
      };
    case 'FACTORY_LOCKED':
      return {
        targetState: 'CONNECTION_ERROR',
        error: createSanitizedAuthError('AUTH_FACTORY_LOCKED', 'critical_factory_locked'),
      };
    case 'FORCE_SIGN_OUT':
      return {
        targetState: 'SIGNING_OUT',
        error: createSanitizedAuthError('AUTH_OPERATION_CANCELLED', 'critical_force_sign_out'),
      };
  }
}
