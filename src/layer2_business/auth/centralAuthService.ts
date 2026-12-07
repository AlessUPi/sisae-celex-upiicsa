// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// SERVICIO CENTRAL DE AUTENTICACIÓN (FASE 17.4.2.2-B.4 / B.4-R1)
// ============================================================================
// Consolidación de ciclo de vida y seguridad (B4-A01 a B4-A07):
// - B4-A01: Cancelación y timeouts sellan de inmediato la época incierta,
//   disparan retiro completo en AuthClientFactory, bloquean nuevas operaciones
//   mientras exista retiro pendiente o persistentLock, absorben rechazos
//   tardíos sin unhandled rejections y garantizan idempotencia.
// - B4-A02: Procedimiento común de limpieza restrictiva para TODA sesión
//   emitida por el proveedor que no pueda promoverse a sesión académica
//   autorizada (14+ rutas cubiertas), sellando y retirando la época.
// - B4-A03: Matriz explícita de precondiciones por estado aplicada ANTES de
//   crear/recuperar clientes, iniciar operaciones o invocar el SDK (0 llamadas).
// - B4-A04: Identificación estricta de eventos SDK (`authUserId`, `epochId`,
//   `sessionInstanceId`, huella no reversible y procedencia), callback
//   `onAuthStateChange` estrictamente síncrono (cero deadlock) y rechazo de
//   eventos ambiguos.
// - B4-A05: Confirmación estricta del contrato `@supabase/auth-js@2.119.2`
//   (`{ error: null }` -> CONFIRMED; `{ error: nonNull }` / throw -> FAILED;
//   undefined/null/incompleto/timeout -> UNKNOWN) y supresión segura de
//   `SIGNED_OUT` autogenerado durante el cierre local.
// - B4-A06: Separación estricta entre origen API Supabase (`:54321`) y origen
//   frontend autorizado (`vite.config.ts`: `:5173` / `:4173`) + `/auth/callback`.
// - B4-A07: Vigencia efectiva del token (`sessionExpiresAtMs`) evaluada
//   dinámicamente con reloj inyectable `now()`, sin almacenar ni exponer el JWT.
// ============================================================================

import type {
  AuthConfigInput,
  ClientRetirementResult,
  StorageLike,
} from './authContracts';
import {
  AUTHORIZED_FRONTEND_APP_ORIGINS,
  CANONICAL_FRONTEND_CALLBACK_PATH,
  validateFrontendCallbackOrigin,
} from './authPolicyCore';
import { resolveAuthConfiguration } from './authConfigResolver';
import { getActiveAuthConfigInput } from '../authModeConfig';
import {
  AuthClientFactory,
  EpochLifecycleError,
  authClientFactory,
  type CreateClientFn,
  type EpochClientHandle,
} from '../../layer3_data/auth/authClientFactory';
import { EpochStorageFailureError } from '../../layer3_data/auth/epochStorageAdapter';
import type { FetchLike, WebSocketTransportConstructor } from '../../layer3_data/auth/networkGuard';
import {
  createSanitizedAuthError,
  mapProviderErrorToSanitizedAuthError,
} from './authErrorSanitizer';
import {
  FAIL_CLOSED_B5_PENDING_RESOLVER,
  type AcademicRole,
  type AuthActionResult,
  type AuthLifecycleState,
  type AuthOperationContext,
  type AuthStateSnapshot,
  type AuthorizationDecision,
  type CriticalSecurityEventType,
  type IdentityAuthorizationResolver,
  type LocalCleanupStatus,
  type ProviderIdentity,
  type RoleValidationStatus,
  type SanitizedAuthError,
  type SignInCredentialsInput,
  type SignUpRegistrationInput,
  type TokenRefreshStatus,
} from './authStateContracts';
import {
  RESTRICTIVE_NON_REVERTIBLE_BY_STALE,
  createInitialAuthSnapshot,
  evaluateSnapshotPermissionsAtTime,
  evaluateTokenEffectiveValidity,
  isOperationAllowedInState,
  mapCriticalSecurityEventToState,
  transitionAuthSnapshot,
} from './authStateMachine';

export const DEFAULT_AUTH_OPERATION_TIMEOUT_MS = 10_000;
export const CANONICAL_AUTH_CALLBACK_PATH = CANONICAL_FRONTEND_CALLBACK_PATH;

const VALID_ACADEMIC_ROLES: ReadonlySet<AcademicRole> = new Set([
  'ALUMNO',
  'DOCENTE',
  'ADMINISTRATIVO',
  'COORDINADOR',
  'ADMIN',
]);

const FORBIDDEN_GENERIC_PASSWORDS: ReadonlySet<string> = new Set([
  '123456',
  '12345678',
  'admin',
  'admin123',
  'docente123',
  'ventanilla123',
  'alumno123',
  'ipn12345',
  'password',
  'qwerty',
]);

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type AuthListener = (snapshot: AuthStateSnapshot) => void;

type BoundedResult<T> =
  | { readonly kind: 'RESOLVED'; readonly value: T }
  | { readonly kind: 'TIMEOUT' }
  | { readonly kind: 'REJECTED'; readonly error: unknown };

/**
 * Envuelve una promesa con límite temporal garantizando que un rechazo tardío
 * de la promesa original quede siempre absorbido (B4-A01: cero unhandled rejections).
 * Nota: Promise.race no cancela la promesa subyacente; por ello toda expiración de
 * tiempo sobre una operación del SDK obliga a sellar y retirar la época afectada.
 */
async function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<BoundedResult<T>> {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  const workPromise = promise.then(
    (value): BoundedResult<T> => ({ kind: 'RESOLVED', value }),
    (error): BoundedResult<T> => ({ kind: 'REJECTED', error })
  );
  try {
    const timeoutPromise = new Promise<BoundedResult<T>>((resolve) => {
      timerId = setTimeout(() => resolve({ kind: 'TIMEOUT' }), timeoutMs);
    });
    return await Promise.race([workPromise, timeoutPromise]);
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
  }
}

function isValidEmailInput(email: string): boolean {
  const clean = email.trim();
  if (clean.length === 0 || clean.length > 254) return false;
  return EMAIL_FORMAT_REGEX.test(clean);
}

function validatePasswordForRealMode(
  password: string,
  options: { readonly isSignUp: boolean }
): SanitizedAuthError | null {
  if (typeof password !== 'string' || password.trim().length === 0) {
    return createSanitizedAuthError('AUTH_INVALID_INPUT', 'empty_password');
  }
  if (FORBIDDEN_GENERIC_PASSWORDS.has(password.trim().toLowerCase())) {
    return createSanitizedAuthError('AUTH_GENERIC_PASSWORD_FORBIDDEN', 'disallowed_generic_password');
  }
  if (options.isSignUp && password.length < 8) {
    return createSanitizedAuthError('AUTH_INVALID_INPUT', 'registration_password_too_short');
  }
  return null;
}

/**
 * Extrae y valida `expires_at` (en segundos Unix, contrato Supabase GoTrue)
 * convirtiéndolo a milisegundos. Devuelve `null` si falta o es estructuralmente inválido.
 */
function parseProviderExpiresAtMs(
  session: { readonly expires_at?: unknown } | null | undefined
): number | null {
  const raw = session?.expires_at;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0 || raw >= 1e12) {
    return null;
  }
  return Math.floor(raw * 1000);
}

/**
 * Huella síncrona no reversible (SHA-256 puro en JS, sin dependencias) usada
 * exclusivamente de forma interna en memoria para diferenciar sesiones sin
 * almacenar ni exponer jamás el token original (B4-A04 / B4-A07).
 */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function computeNonReversibleSessionFingerprint(
  epochId: number,
  authUserId: string,
  accessToken: string
): string {
  const input = `sisae-fp-v1|${epochId}|${authUserId}|${accessToken}`;
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

function isPlainObject(raw: unknown): raw is Record<string, unknown> {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw);
}

function isStructurallyValidProviderEnvelope(raw: unknown): raw is {
  readonly data?: Record<string, unknown> | null;
  readonly error?: unknown;
} {
  if (!isPlainObject(raw)) {
    return false;
  }
  const hasData = Object.prototype.hasOwnProperty.call(raw, 'data');
  const hasError = Object.prototype.hasOwnProperty.call(raw, 'error');
  if (!hasData && !hasError) {
    return false;
  }
  if (hasData && raw.data !== null && raw.data !== undefined && !isPlainObject(raw.data)) {
    return false;
  }
  return true;
}

function isValidAuthorizationDecision(raw: unknown): raw is AuthorizationDecision {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  if (obj.status === 'AUTHORIZED') {
    if (typeof obj.role !== 'string' || !VALID_ACADEMIC_ROLES.has(obj.role as AcademicRole)) {
      return false;
    }
    if (!obj.academicLink || typeof obj.academicLink !== 'object' || Array.isArray(obj.academicLink)) {
      return false;
    }
    const link = obj.academicLink as Record<string, unknown>;
    if (link.kind !== 'STUDENT' && link.kind !== 'TEACHER' && link.kind !== 'STAFF') {
      return false;
    }
    if (
      typeof link.academicProfileId !== 'string' ||
      link.academicProfileId.trim().length === 0 ||
      typeof link.displayName !== 'string' ||
      link.displayName.trim().length === 0
    ) {
      return false;
    }
    return true;
  }
  return (
    obj.status === 'PENDING_PROFILE_LINK' ||
    obj.status === 'DISABLED' ||
    obj.status === 'UNAUTHORIZED_ROLE' ||
    obj.status === 'CONNECTION_ERROR'
  );
}

export interface CentralAuthServiceOptions {
  readonly factory?: AuthClientFactory;
  readonly identityResolver?: IdentityAuthorizationResolver;
  readonly configInput?: AuthConfigInput;
  readonly storage?: StorageLike | null;
  readonly baseFetch?: FetchLike;
  readonly baseWebSocketTransport?: WebSocketTransportConstructor;
  readonly createClientFn?: CreateClientFn;
  readonly operationTimeoutMs?: number;
  readonly now?: () => number;
  /**
   * Origen de la aplicación frontend autorizado para construir el callback
   * canónico `/auth/callback` (B4-A06). Separado estrictamente del origen API
   * de Supabase (`:54321`). Si se omite, intenta leer `window.location.origin`
   * y lo valida contra `authorizedFrontendOrigins`.
   */
  readonly frontendOrigin?: string;
  readonly authorizedFrontendOrigins?: readonly string[];
}

export type SdkAuthEventSource =
  | 'SDK_LISTENER'
  | 'EXPLICIT_VERIFIED'
  | 'EXTERNAL_UNVERIFIED';

export interface SdkAuthEventPayload {
  readonly authUserId?: string | null;
  readonly sessionInstanceId?: string | null;
  readonly epochId?: number | null;
  readonly expiresAtMs?: number | null;
  readonly sessionTokenFingerprint?: string | null;
  readonly source?: SdkAuthEventSource;
}

type MinimalSdkAuthUser = {
  readonly id?: unknown;
  readonly email?: unknown;
  readonly email_confirmed_at?: unknown;
  readonly confirmed_at?: unknown;
  readonly identities?: unknown;
};

type MinimalSdkSession = {
  readonly access_token?: unknown;
  readonly expires_at?: unknown;
  readonly user?: { readonly id?: unknown } | null;
};

export interface StudentProfileRegistrationInput {
  readonly tipoAspirante: 'INTERNO_IPN' | 'EXTERNO';
  readonly boleta?: string;
  readonly rfc: string;
  readonly nombreCompleto: string;
  readonly telefono: string;
  readonly carrera: string;
  readonly semestre?: number | null;
  readonly turno?: string | null;
  readonly esEgresado?: boolean;
}

type MinimalSdkAuthClient = {
  auth: {
    signInWithPassword: (creds: { email: string; password: string }) => Promise<{
      data?: { user?: MinimalSdkAuthUser | null; session?: MinimalSdkSession | null } | null;
      error?: unknown;
    }>;
    signUp: (params: {
      email: string;
      password: string;
      options?: { emailRedirectTo?: string };
    }) => Promise<{
      data?: { user?: MinimalSdkAuthUser | null; session?: MinimalSdkSession | null } | null;
      error?: unknown;
    }>;
    getUser: () => Promise<{
      data?: { user?: MinimalSdkAuthUser | null } | null;
      error?: unknown;
    }>;
    getSession?: () => Promise<{
      data?: { session?: MinimalSdkSession | null } | null;
      error?: unknown;
    }>;
    signOut: (opts?: { scope?: 'local' | 'global' | 'others' }) => Promise<unknown>;
    onAuthStateChange?: (
      cb: (event: string, session: MinimalSdkSession | null) => void
    ) => { data?: { subscription?: { unsubscribe?: () => void } } };
  };
  rpc?: (
    fn: string,
    args?: Record<string, unknown>
  ) => Promise<{
    data?: unknown;
    error?: { readonly message?: string; readonly code?: string } | null;
  }>;
};

export class CentralAuthService {
  private readonly factory: AuthClientFactory;
  private readonly identityResolver: IdentityAuthorizationResolver;
  private readonly injectedConfigInput?: AuthConfigInput;
  private readonly storage?: StorageLike | null;
  private readonly baseFetch?: FetchLike;
  private readonly baseWebSocketTransport?: WebSocketTransportConstructor;
  private readonly createClientFn?: CreateClientFn;
  private readonly operationTimeoutMs: number;
  private readonly now: () => number;
  private readonly frontendOrigin?: string;
  private readonly authorizedFrontendOrigins: readonly string[];

  private readonly listeners = new Set<AuthListener>();
  private readonly invalidatedSessionInstanceIds = new Set<string>();
  private readonly cleanedEpochIds = new Set<number>();
  private sdkUnsubscribe: (() => void) | null = null;
  private sdkListenerEpochId: number | null = null;

  private snapshot: AuthStateSnapshot;
  private opSeq = 0;
  private sessionSeq = 0;
  private epochCounter = 0;
  private activeOperationId: string | null = null;
  private activeOperationEpochId: number | null = null;
  private activeOperationSessionInstanceId: string | null = null;
  private activeOperationHadSessionIssued = false;
  private activeSessionFingerprint: string | null = null;
  private localSignOutInProgressEpochId: number | null = null;
  private pendingRetirementPromise: Promise<void> | null = null;
  private lastRetirementResult: ClientRetirementResult | null = null;
  private criticalEventVersion = 0;
  private disposed = false;

  constructor(options: CentralAuthServiceOptions = {}) {
    this.factory = options.factory ?? authClientFactory;
    this.identityResolver = options.identityResolver ?? FAIL_CLOSED_B5_PENDING_RESOLVER;
    this.injectedConfigInput = options.configInput;
    this.storage = options.storage;
    this.baseFetch = options.baseFetch;
    this.baseWebSocketTransport = options.baseWebSocketTransport;
    this.createClientFn = options.createClientFn;
    this.operationTimeoutMs = options.operationTimeoutMs ?? DEFAULT_AUTH_OPERATION_TIMEOUT_MS;
    this.now = options.now ?? (() => Date.now());
    this.frontendOrigin = options.frontendOrigin;
    this.authorizedFrontendOrigins =
      options.authorizedFrontendOrigins ?? AUTHORIZED_FRONTEND_APP_ORIGINS;

    // Resolución inicial puramente local (cero comunicaciones implícitas, cero clientes creados)
    const resolved = resolveAuthConfiguration(this.getConfigInput());
    if (!resolved.ok) {
      this.snapshot = createInitialAuthSnapshot({
        mode: null,
        configValid: false,
        initialError: createSanitizedAuthError('AUTH_CONFIG_INVALID', `init_${resolved.error.code}`),
        nowMs: this.now(),
      });
    } else {
      this.snapshot = createInitialAuthSnapshot({
        mode: resolved.config.mode,
        configValid: true,
        nowMs: this.now(),
      });
    }
  }

  private getConfigInput(): AuthConfigInput {
    return this.injectedConfigInput ?? getActiveAuthConfigInput();
  }

  /**
   * Consulta pura de estado (cero tráfico de red, cero creación de clientes).
   * B4-A07: Recalcula dinámicamente `permissions` contra `this.now()` para que
   * el paso del tiempo sin eventos del SDK bloquee nuevas consultas y mutaciones
   * al llegar al límite exacto de expiración.
   */
  public getSnapshot(): AuthStateSnapshot {
    return evaluateSnapshotPermissionsAtTime(this.snapshot, this.now());
  }

  public getState(): AuthLifecycleState {
    return this.snapshot.state;
  }

  public getListenerCount(): number {
    return this.listeners.size;
  }

  public getLastRetirementResult(): ClientRetirementResult | null {
    return this.lastRetirementResult;
  }

  public hasActiveSessionFingerprint(): boolean {
    return this.activeSessionFingerprint !== null;
  }

  /**
   * Permite aguardar de forma determinista el retiro de época pendiente en pruebas
   * u observadores; es de solo lectura y jamás desbloquea `persistentLock`.
   */
  public waitForPendingRetirement(): Promise<void> {
    return this.pendingRetirementPromise ?? Promise.resolve();
  }

  /**
   * Suscripción controlada sin duplicación (Set) y liberación determinista.
   */
  public subscribe(
    listener: AuthListener,
    options: { readonly emitImmediately?: boolean } = {}
  ): () => void {
    if (this.disposed) {
      return () => undefined;
    }
    const alreadyRegistered = this.listeners.has(listener);
    this.listeners.add(listener);
    if (options.emitImmediately && !alreadyRegistered) {
      this.safelyNotifyListener(listener, this.getSnapshot());
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  private safelyNotifyListener(listener: AuthListener, snapshot: AuthStateSnapshot): void {
    try {
      listener(snapshot);
    } catch {
      // Un observador defectuoso jamás debe corromper el servicio central
    }
  }

  private commitSnapshot(next: AuthStateSnapshot): void {
    this.snapshot = next;
    const evaluated = evaluateSnapshotPermissionsAtTime(next, this.now());
    for (const listener of this.listeners) {
      this.safelyNotifyListener(listener, evaluated);
    }
  }

  private applyTransition(patch: Parameters<typeof transitionAuthSnapshot>[1]): boolean {
    const res = transitionAuthSnapshot(this.snapshot, { ...patch, nowMs: this.now() });
    if (!res.ok) {
      return false;
    }
    this.commitSnapshot(res.snapshot);
    return true;
  }

  private nextOperationId(): string {
    this.opSeq += 1;
    return `auth-op-${this.opSeq}`;
  }

  private nextSessionInstanceId(epochId: number): string {
    this.sessionSeq += 1;
    return `sess-e${epochId}-${this.sessionSeq}`;
  }

  private clearActiveOperationTracking(operationId?: string): void {
    if (operationId !== undefined && this.activeOperationId !== operationId) {
      return;
    }
    this.activeOperationId = null;
    this.activeOperationEpochId = null;
    this.activeOperationSessionInstanceId = null;
    this.activeOperationHadSessionIssued = false;
  }

  private isOperationStillCurrent(
    operationId: string,
    epochId: number,
    criticalVersionAtStart: number
  ): boolean {
    if (this.disposed) return false;
    if (this.activeOperationId !== operationId) return false;
    if (this.criticalEventVersion !== criticalVersionAtStart) return false;
    if (!this.factory.isEpochOperational(epochId)) return false;
    if (RESTRICTIVE_NON_REVERTIBLE_BY_STALE.has(this.snapshot.state)) return false;
    return true;
  }

  private makeFailureResult(
    operation: AuthOperationContext,
    error: SanitizedAuthError
  ): AuthActionResult {
    const snap = this.getSnapshot();
    return {
      ok: false,
      state: snap.state,
      operation,
      error,
      snapshot: snap,
    };
  }

  /**
   * B4-A01: Sella síncronamente una época con efectos secundarios inciertos e
   * inicia su retiro completo en `AuthClientFactory`, manteniendo bloqueadas las
   * nuevas operaciones mientras el retiro esté pendiente (o de forma persistente
   * si el retiro concluye incompleto y arma `persistentLock`).
   */
  private sealAndStartEpochRetirement(epochId: number, reasonTag: string): void {
    try {
      this.factory.sealEpoch(epochId);
    } catch {
      // fail-closed: continuar con retireEpoch
    }

    const retireCall = Promise.resolve()
      .then(() => this.factory.retireEpoch(epochId))
      .catch(
        (): ClientRetirementResult => ({
          epochId,
          finalState: 'INCOMPLETE_RETIREMENT',
          storageSealed: true,
          autoRefreshStopped: 'UNKNOWN',
          authDisposed: 'UNKNOWN',
          appSubscriptionsCleared: 'FAILED',
          realtimeChannelsRemoved: 'UNKNOWN',
          realtimeDisconnected: 'UNKNOWN',
          requestsAborted: true,
          inFlightRequestsNote: 'CLIENT_ABORT_DOES_NOT_CANCEL_SERVER_PROCESSING_OR_REVOKE_JWT',
          errors: ['RETIRE_EPOCH_UNEXPECTED_EXCEPTION'],
        })
      );

    const tracked: Promise<void> = retireCall.then((result) => {
      this.lastRetirementResult = result;
      if (this.pendingRetirementPromise === tracked) {
        this.pendingRetirementPromise = null;
      }
      if (this.disposed) {
        return;
      }
      const retiredCleanly = result.finalState === 'RETIRED' && result.storageSealed;
      if (!retiredCleanly) {
        const lockErr = createSanitizedAuthError(
          'AUTH_FACTORY_LOCKED',
          `${reasonTag}_${result.finalState.toLowerCase()}`
        );
        const keepState = RESTRICTIVE_NON_REVERTIBLE_BY_STALE.has(this.snapshot.state)
          ? this.snapshot.state
          : 'CONNECTION_ERROR';
        this.applyTransition({
          nextState: keepState,
          activeOperationId: null,
          sessionInstanceId: null,
          sessionExpiresAtMs: null,
          localCleanupUnconfirmed: true,
          retirementPending: false,
          lastError: lockErr,
          isCriticalSecurityEvent: true,
        });
      } else {
        this.applyTransition({
          nextState: this.snapshot.state,
          retirementPending: false,
        });
      }
    });

    this.pendingRetirementPromise = tracked;
  }

  /**
   * Variante esperada para limpieza restrictiva síncrona-secuencial (B4-A02):
   * Sella la época y aguarda el resultado real de `retireEpoch(epochId)`.
   */
  private async sealAndRetireEpochAwaited(epochId: number): Promise<ClientRetirementResult> {
    try {
      this.factory.sealEpoch(epochId);
    } catch {
      // fail-closed
    }

    let result: ClientRetirementResult;
    const retirePromise = Promise.resolve()
      .then(() => this.factory.retireEpoch(epochId))
      .catch(
        (): ClientRetirementResult => ({
          epochId,
          finalState: 'INCOMPLETE_RETIREMENT',
          storageSealed: true,
          autoRefreshStopped: 'UNKNOWN',
          authDisposed: 'UNKNOWN',
          appSubscriptionsCleared: 'FAILED',
          realtimeChannelsRemoved: 'UNKNOWN',
          realtimeDisconnected: 'UNKNOWN',
          requestsAborted: true,
          inFlightRequestsNote: 'CLIENT_ABORT_DOES_NOT_CANCEL_SERVER_PROCESSING_OR_REVOKE_JWT',
          errors: ['RETIRE_EPOCH_UNEXPECTED_EXCEPTION'],
        })
      );

    const tracked = retirePromise.then((res) => {
      this.lastRetirementResult = res;
      if (this.pendingRetirementPromise === tracked) {
        this.pendingRetirementPromise = null;
      }
    });
    this.pendingRetirementPromise = tracked;

    result = await retirePromise;
    await tracked;
    return result;
  }

  private obtainOperationalEpochHandle():
    | { readonly ok: true; readonly handle: EpochClientHandle; readonly canonicalOrigin: string }
    | { readonly ok: false; readonly error: SanitizedAuthError; readonly nextState?: AuthLifecycleState } {
    const input = this.getConfigInput();
    const resolved = resolveAuthConfiguration(input);
    if (!resolved.ok) {
      this.applyTransition({
        nextState: 'CONFIG_ERROR',
        activeOperationId: null,
        lastError: createSanitizedAuthError('AUTH_CONFIG_INVALID', `op_${resolved.error.code}`),
        isCriticalSecurityEvent: true,
      });
      return {
        ok: false,
        error: createSanitizedAuthError('AUTH_CONFIG_INVALID', `op_${resolved.error.code}`),
        nextState: 'CONFIG_ERROR',
      };
    }

    if (resolved.config.mode !== 'SUPABASE_AUTH' || !resolved.config.supabaseOrigin) {
      return {
        ok: false,
        error: createSanitizedAuthError('AUTH_MODE_INCOMPATIBLE', 'demo_mode_rejects_supabase_auth'),
      };
    }

    if (this.pendingRetirementPromise !== null) {
      return {
        ok: false,
        error: createSanitizedAuthError('AUTH_RETIREMENT_IN_PROGRESS', 'epoch_retirement_pending'),
      };
    }

    const barrier = this.factory.getRetirementBarrierState();
    if (barrier.blocked) {
      const code =
        barrier.reason === 'RETIREMENT_IN_PROGRESS' || barrier.reason === 'SEALED_PENDING_RETIREMENT'
          ? 'AUTH_RETIREMENT_IN_PROGRESS'
          : 'AUTH_FACTORY_LOCKED';
      return {
        ok: false,
        error: createSanitizedAuthError(code, `barrier_${barrier.reason ?? 'blocked'}`),
        nextState: code === 'AUTH_FACTORY_LOCKED' ? 'CONNECTION_ERROR' : undefined,
      };
    }

    const existing = this.factory.getActiveEpochHandle();
    if (existing && existing.isOperational() && existing.namespace === resolved.config.namespace) {
      return { ok: true, handle: existing, canonicalOrigin: resolved.config.supabaseOrigin };
    }

    this.epochCounter += 1;
    try {
      const created = this.factory.createClientForEpoch(this.epochCounter, {
        configInput: input,
        storage: this.storage,
        baseFetch: this.baseFetch,
        baseWebSocketTransport: this.baseWebSocketTransport,
        createClientFn: this.createClientFn,
      });
      if (!created || !created.isOperational()) {
        return {
          ok: false,
          error: createSanitizedAuthError('AUTH_FACTORY_LOCKED', 'factory_returned_null_handle'),
          nextState: 'CONNECTION_ERROR',
        };
      }
      return { ok: true, handle: created, canonicalOrigin: resolved.config.supabaseOrigin };
    } catch (err) {
      if (err instanceof EpochStorageFailureError) {
        return {
          ok: false,
          error: createSanitizedAuthError('AUTH_STORAGE_UNHEALTHY', `storage_${err.reason}`),
          nextState: 'CONNECTION_ERROR',
        };
      }
      if (err instanceof EpochLifecycleError) {
        const code =
          err.code === 'EPOCH_RETIREMENT_IN_PROGRESS' || err.code === 'EPOCH_SEALED_PENDING_RETIREMENT'
            ? 'AUTH_RETIREMENT_IN_PROGRESS'
            : 'AUTH_FACTORY_LOCKED';
        return {
          ok: false,
          error: createSanitizedAuthError(code, `lifecycle_${err.code}`),
          nextState: code === 'AUTH_FACTORY_LOCKED' ? 'CONNECTION_ERROR' : undefined,
        };
      }
      return {
        ok: false,
        error: createSanitizedAuthError('AUTH_FACTORY_LOCKED', 'sdk_construction_failed'),
        nextState: 'CONNECTION_ERROR',
      };
    }
  }

  /**
   * B4-A05 — Confirmación estricta del cierre local conforme al contrato real de
   * `@supabase/auth-js@2.119.2` (`signOut(options?: SignOut): Promise<{ error: AuthError | null }>`):
   * - SOLO `{ error: null }` (objeto válido con propiedad propia `error === null`) -> `'CONFIRMED'`.
   * - `{ error: nonNull }` o excepción -> `'FAILED'`.
   * - `undefined`, `null`, no-objeto, arreglo, objeto sin propiedad `error`, `{ error: undefined }`
   *   o timeout -> `'UNKNOWN'`.
   * - Nunca declara revocación remota de sesión o JWT.
   * - Protege contra el evento `SIGNED_OUT` que el SDK emite durante el propio cierre local.
   */
  private async executeConfirmedLocalSignOut(
    sdkClient: MinimalSdkAuthClient,
    epochId: number
  ): Promise<LocalCleanupStatus> {
    if (typeof sdkClient?.auth?.signOut !== 'function') {
      return 'UNKNOWN';
    }
    this.localSignOutInProgressEpochId = epochId;
    try {
      const out = await runWithTimeout(
        Promise.resolve().then(() => sdkClient.auth.signOut({ scope: 'local' })),
        this.operationTimeoutMs
      );
      if (out.kind === 'TIMEOUT') {
        return 'UNKNOWN';
      }
      if (out.kind === 'REJECTED') {
        return 'FAILED';
      }
      const val = out.value;
      if (val === null || val === undefined || typeof val !== 'object' || Array.isArray(val)) {
        return 'UNKNOWN';
      }
      if (!Object.prototype.hasOwnProperty.call(val, 'error')) {
        return 'UNKNOWN';
      }
      const errField = (val as { readonly error?: unknown }).error;
      if (errField === null) {
        return 'CONFIRMED';
      }
      if (errField === undefined) {
        return 'UNKNOWN';
      }
      return 'FAILED';
    } catch {
      return 'FAILED';
    } finally {
      if (this.localSignOutInProgressEpochId === epochId) {
        this.localSignOutInProgressEpochId = null;
      }
    }
  }

  /**
   * B4-A02 — Procedimiento común de limpieza restrictiva para CUALQUIER sesión
   * emitida por el proveedor que no pueda convertirse en una sesión académica autorizada:
   * 1. Bloquea permisos e invalida operación/sesión inmediatamente.
   * 2. Ejecuta cierre local estricto (`scope: 'local'`) cuando el almacenamiento y la época son operativos.
   * 3. Sella y retira completamente la época afectada impidiendo reutilización residual.
   * 4. Conserva un estado restrictivo y clasifica honestamente `localCleanupStatus` y `localCleanupUnconfirmed`.
   */
  private async cleanupUnauthorizedProviderSession(params: {
    readonly operationId: string;
    readonly opCtx: AuthOperationContext;
    readonly epochId: number;
    readonly sessionInstanceId: string | null;
    readonly criticalAtStart: number;
    readonly handle: EpochClientHandle;
    readonly sdkClient: MinimalSdkAuthClient;
    readonly targetState: AuthLifecycleState;
    readonly targetStateOnUnconfirmedCleanup?: AuthLifecycleState;
    readonly baseError: SanitizedAuthError;
    readonly overrideErrorOnUnconfirmedCleanup?: boolean;
    readonly providerIdentity?: ProviderIdentity | null;
    readonly returnOkWhenConfirmed?: boolean;
  }): Promise<AuthActionResult> {
    const {
      operationId,
      opCtx,
      epochId,
      sessionInstanceId,
      criticalAtStart,
      handle,
      sdkClient,
      targetState,
      targetStateOnUnconfirmedCleanup,
      baseError,
      overrideErrorOnUnconfirmedCleanup = false,
      providerIdentity = null,
      returnOkWhenConfirmed = false,
    } = params;

    if (sessionInstanceId) {
      this.invalidatedSessionInstanceIds.add(sessionInstanceId);
    }
    this.activeSessionFingerprint = null;

    let localCleanupStatus: LocalCleanupStatus = 'NOT_ATTEMPTED';
    const alreadyCleanedEpoch = this.cleanedEpochIds.has(epochId);
    const storageHealthyBefore = handle.storageAdapter.isHealthy();
    const epochOperationalBefore = this.factory.isEpochOperational(epochId);

    if (alreadyCleanedEpoch) {
      localCleanupStatus = this.snapshot.localCleanupStatus;
    } else {
      this.cleanedEpochIds.add(epochId);
      if (!storageHealthyBefore) {
        localCleanupStatus = 'FAILED';
      } else if (epochOperationalBefore) {
        localCleanupStatus = await this.executeConfirmedLocalSignOut(sdkClient, epochId);
        if (localCleanupStatus === 'CONFIRMED' && !handle.storageAdapter.isHealthy()) {
          localCleanupStatus = 'FAILED';
        }
      } else {
        localCleanupStatus = 'UNKNOWN';
      }
    }

    // Sellar y retirar completamente la época afectada para impedir reutilización residual
    const retirement = await this.sealAndRetireEpochAwaited(epochId);
    const retirementConfirmed = retirement.finalState === 'RETIRED' && retirement.storageSealed;
    const localCleanupUnconfirmed = localCleanupStatus !== 'CONFIRMED' || !retirementConfirmed;

    // Verificar si un evento crítico o cancelación externa ocurrió mientras se limpiaba
    const externallyPreempted =
      this.disposed ||
      this.activeOperationId !== operationId ||
      this.criticalEventVersion !== criticalAtStart ||
      RESTRICTIVE_NON_REVERTIBLE_BY_STALE.has(this.snapshot.state);

    this.clearActiveOperationTracking(operationId);

    if (externallyPreempted) {
      // No revertir el estado restrictivo impuesto externamente; solo asegurar reflejo de limpieza incierta si aplica
      if (localCleanupUnconfirmed && !this.disposed) {
        this.applyTransition({
          nextState: this.snapshot.state,
          localCleanupStatus,
          localCleanupUnconfirmed: true,
          retirementPending: false,
        });
      }
      return this.makeFailureResult(
        opCtx,
        createSanitizedAuthError('AUTH_STALE_RESPONSE', 'cleanup_preempted_by_critical_or_cancel')
      );
    }

    const effectiveError: SanitizedAuthError = !retirementConfirmed
      ? createSanitizedAuthError(
          'AUTH_RETIREMENT_INCOMPLETE',
          `epoch_retirement_${retirement.finalState.toLowerCase()}`
        )
      : localCleanupUnconfirmed && overrideErrorOnUnconfirmedCleanup
        ? createSanitizedAuthError(
            'AUTH_RETIREMENT_INCOMPLETE',
            `${baseError.diagnosticTag}_local_cleanup_${localCleanupStatus.toLowerCase()}`
          )
        : baseError;

    const effectiveState: AuthLifecycleState =
      localCleanupUnconfirmed && targetStateOnUnconfirmedCleanup
        ? targetStateOnUnconfirmedCleanup
        : targetState;

    this.applyTransition({
      nextState: effectiveState,
      providerIdentity,
      academicIdentity: null,
      authorizedRole: null,
      activeOperationId: null,
      activeEpochId: epochId,
      sessionInstanceId: null,
      sessionExpiresAtMs: null,
      localCleanupStatus,
      localCleanupUnconfirmed,
      retirementPending: false,
      lastError: returnOkWhenConfirmed && !localCleanupUnconfirmed ? null : effectiveError,
    });

    if (returnOkWhenConfirmed && !localCleanupUnconfirmed) {
      const snap = this.getSnapshot();
      return {
        ok: true,
        state: snap.state,
        operation: opCtx,
        snapshot: snap,
      };
    }

    return this.makeFailureResult(opCtx, effectiveError);
  }

  /**
   * B.4.5 + B.4-R1 — Inicio de sesión mediante APIs públicas de Supabase Auth (simulado en B.4).
   * Aplica en orden estricto (ANTES de crear/obtener clientes o invocar el SDK):
   * 1. Estado disposed, configuración y modo.
   * 2. Retiro pendiente (`AUTH_RETIREMENT_IN_PROGRESS`).
   * 3. Concurrencia (`AUTH_CONCURRENT_OPERATION_REJECTED`).
   * 4. Matriz explícita de precondiciones por estado (`B4-A03`).
   * 5. Validación de entradas y política de contraseñas reales.
   * 6. Obtención de cliente EXCLUSIVAMENTE vía `AuthClientFactory`.
   * 7. Limpieza restrictiva común (`B4-A02`), sellado ante cancelación/timeout (`B4-A01`),
   *    validación de `expires_at` (`B4-A07`) y contrato B.5 fail-closed.
   */
  public async signInWithPassword(credentials: SignInCredentialsInput): Promise<AuthActionResult> {
    const operationId = this.nextOperationId();
    const emptyOp: AuthOperationContext = {
      operationId,
      epochId: this.snapshot.activeEpochId,
      sessionInstanceId: this.snapshot.sessionInstanceId,
    };

    if (this.disposed) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_OPERATION_CANCELLED', 'service_disposed')
      );
    }

    // 1. Validar configuración y modo antes de cualquier otra acción
    const configCheck = resolveAuthConfiguration(this.getConfigInput());
    if (!configCheck.ok) {
      const err = createSanitizedAuthError('AUTH_CONFIG_INVALID', `signIn_${configCheck.error.code}`);
      this.applyTransition({
        nextState: 'CONFIG_ERROR',
        activeOperationId: null,
        lastError: err,
        isCriticalSecurityEvent: true,
      });
      return this.makeFailureResult(emptyOp, err);
    }

    if (configCheck.config.mode !== 'SUPABASE_AUTH') {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_MODE_INCOMPATIBLE', 'signIn_blocked_in_demo_mode')
      );
    }

    // 2. B4-A01: Bloquear nuevas operaciones mientras exista un retiro de época pendiente
    if (this.pendingRetirementPromise !== null) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_RETIREMENT_IN_PROGRESS', 'signIn_blocked_pending_retirement')
      );
    }

    // 3. Evitar doble envío / operaciones simultáneas incompatibles
    if (
      this.activeOperationId !== null ||
      this.snapshot.state === 'SIGNING_IN' ||
      this.snapshot.state === 'SIGNING_OUT'
    ) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_CONCURRENT_OPERATION_REJECTED', 'signIn_already_in_flight')
      );
    }

    // 4. B4-A03: Matriz explícita de precondiciones ANTES de fábrica, storage o SDK (0 llamadas)
    if (!isOperationAllowedInState('signInWithPassword', this.snapshot.state)) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError(
          'AUTH_OPERATION_NOT_ALLOWED_IN_STATE',
          `signIn_disallowed_in_${this.snapshot.state}`
        )
      );
    }

    // 5. Validar entradas (correo y política de contraseñas reales)
    const rawEmail = typeof credentials?.email === 'string' ? credentials.email : '';
    const rawPassword = typeof credentials?.password === 'string' ? credentials.password : '';
    if (!isValidEmailInput(rawEmail)) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_INVALID_INPUT', 'signIn_invalid_email')
      );
    }
    const pwdError = validatePasswordForRealMode(rawPassword, { isSignUp: false });
    if (pwdError) {
      return this.makeFailureResult(emptyOp, pwdError);
    }

    // 6. Obtener cliente EXCLUSIVAMENTE vía AuthClientFactory (respeta persistentLock y salud de storage)
    const handleResult = this.obtainOperationalEpochHandle();
    if (!handleResult.ok) {
      if (handleResult.nextState) {
        this.applyTransition({
          nextState: handleResult.nextState,
          activeOperationId: null,
          lastError: handleResult.error,
        });
      }
      return this.makeFailureResult(emptyOp, handleResult.error);
    }

    const { handle } = handleResult;
    const epochId = handle.epochId;
    const sessionInstanceId = this.nextSessionInstanceId(epochId);
    const opCtx: AuthOperationContext = { operationId, epochId, sessionInstanceId };
    const criticalAtStart = this.criticalEventVersion;

    // 7. Registrar operación vigente y transitar a SIGNING_IN
    this.activeOperationId = operationId;
    this.activeOperationEpochId = epochId;
    this.activeOperationSessionInstanceId = sessionInstanceId;
    this.activeOperationHadSessionIssued = false;

    const enteredSigningIn = this.applyTransition({
      nextState: 'SIGNING_IN',
      activeOperationId: operationId,
      activeEpochId: epochId,
      sessionInstanceId: null,
      sessionExpiresAtMs: null,
      providerIdentity: null,
      academicIdentity: null,
      authorizedRole: null,
      localCleanupStatus: 'NOT_ATTEMPTED',
      localCleanupUnconfirmed: false,
      retirementPending: false,
      lastError: null,
    });
    if (!enteredSigningIn) {
      this.clearActiveOperationTracking(operationId);
      return this.makeFailureResult(
        opCtx,
        createSanitizedAuthError('AUTH_INVALID_STATE_TRANSITION', 'cannot_enter_signing_in')
      );
    }

    const sdkClient = handle.client as unknown as MinimalSdkAuthClient;
    const cleanEmail = rawEmail.trim().toLowerCase();

    try {
      // 8. Invocar signInWithPassword() acotado en tiempo
      const signInOut = await runWithTimeout(
        Promise.resolve().then(() =>
          sdkClient.auth.signInWithPassword({ email: cleanEmail, password: rawPassword })
        ),
        this.operationTimeoutMs
      );

      // B4-A02: Si el almacenamiento se degradó durante signInWithPassword() mientras esta operación seguía activa,
      // clasificar explícitamente como AUTH_STORAGE_UNHEALTHY y ejecutar limpieza restrictiva común.
      if (
        !handle.storageAdapter.isHealthy() &&
        !this.disposed &&
        this.activeOperationId === operationId &&
        this.criticalEventVersion === criticalAtStart &&
        !RESTRICTIVE_NON_REVERTIBLE_BY_STALE.has(this.snapshot.state)
      ) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError('AUTH_STORAGE_UNHEALTHY', 'storage_degraded_during_signIn'),
        });
      }

      // Comprobación obligatoria tras frontera asíncrona (B.4.7 / B4-A01)
      if (!this.isOperationStillCurrent(operationId, epochId, criticalAtStart)) {
        // Si la respuesta tardía contenía sesión pero la operación ya no está vigente, asegurar época sellada
        if (this.factory.isEpochOperational(epochId)) {
          this.sealAndStartEpochRetirement(epochId, 'signIn_stale_late_response');
        }
        return this.makeFailureResult(
          opCtx,
          createSanitizedAuthError('AUTH_STALE_RESPONSE', 'signIn_stale_after_password_call')
        );
      }

      if (signInOut.kind === 'TIMEOUT') {
        // B4-A01: Efectos secundarios del SDK inciertos -> sellar e iniciar retiro de la época de inmediato
        const err = createSanitizedAuthError('AUTH_TIMEOUT', 'signIn_provider_timeout');
        this.invalidatedSessionInstanceIds.add(sessionInstanceId);
        this.clearActiveOperationTracking(operationId);
        this.sealAndStartEpochRetirement(epochId, 'signIn_timeout_uncertain_effects');
        this.applyTransition({
          nextState: 'CONNECTION_ERROR',
          activeOperationId: null,
          sessionInstanceId: null,
          sessionExpiresAtMs: null,
          localCleanupStatus: 'UNKNOWN',
          localCleanupUnconfirmed: true,
          retirementPending: this.pendingRetirementPromise !== null,
          lastError: err,
        });
        return this.makeFailureResult(opCtx, err);
      }

      // OBS-B4R1-01 (Caso C): Excepción del proveedor posterior a la invocación del SDK ->
      // posibles efectos secundarios inciertos en estado interno o almacenamiento -> limpieza restrictiva común.
      if (signInOut.kind === 'REJECTED') {
        const err = mapProviderErrorToSanitizedAuthError(signInOut.error, 'signIn');
        const nextState: AuthLifecycleState =
          err.code === 'AUTH_CONNECTION_ERROR' || err.code === 'AUTH_TIMEOUT'
            ? 'CONNECTION_ERROR'
            : 'UNAUTHENTICATED';
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: nextState,
          baseError: err,
        });
      }

      // OBS-B4R1-01 (Caso C): Respuesta estructuralmente inválida del proveedor -> limpieza restrictiva común.
      const rawSignInValue: unknown = signInOut.value;
      if (!isStructurallyValidProviderEnvelope(rawSignInValue)) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'UNAUTHENTICATED',
          baseError: createSanitizedAuthError(
            'AUTH_PROVIDER_AMBIGUOUS_RESPONSE',
            'signIn_structurally_invalid_response'
          ),
        });
      }

      // OBS-B4R1-01 (Caso C): Respuesta con error del proveedor -> no asumir ausencia de efectos secundarios;
      // ejecutar limpieza local y sellado/retiro de época (permitiendo reintento explícito si retiro confirma RETIRED).
      const signInResp = signInOut.value;
      if (signInResp.error) {
        const err = mapProviderErrorToSanitizedAuthError(signInResp.error, 'signIn');
        const nextState: AuthLifecycleState =
          err.code === 'AUTH_EMAIL_VERIFICATION_PENDING'
            ? 'PENDING_EMAIL_VERIFICATION'
            : err.code === 'AUTH_ACCOUNT_DISABLED'
              ? 'DISABLED'
              : err.code === 'AUTH_CONNECTION_ERROR' || err.code === 'AUTH_TIMEOUT'
                ? 'CONNECTION_ERROR'
                : 'UNAUTHENTICATED';
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: nextState,
          baseError: err,
        });
      }

      const rawUser = signInResp.data?.user;
      const rawSession = signInResp.data?.session;
      const rawAccessToken =
        isPlainObject(rawSession) &&
        typeof rawSession.access_token === 'string' &&
        rawSession.access_token.trim().length > 0
          ? rawSession.access_token.trim()
          : null;
      const signedInUserId =
        isPlainObject(rawUser) &&
        typeof rawUser.id === 'string' &&
        rawUser.id.trim().length > 0
          ? rawUser.id.trim()
          : null;

      // OBS-B4R1-01 (Caso C): Respuesta sin token de sesión válido o sesión anómala -> limpieza restrictiva común.
      if (!rawAccessToken) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'UNAUTHENTICATED',
          baseError: createSanitizedAuthError(
            'AUTH_PROVIDER_AMBIGUOUS_RESPONSE',
            'signIn_missing_valid_session_or_user'
          ),
        });
      }

      // A partir de aquí el proveedor EMITIÓ UNA SESIÓN: cualquier falla posterior DEBE pasar por
      // el procedimiento común de limpieza restrictiva `cleanupUnauthorizedProviderSession` (B4-A02).
      this.activeOperationHadSessionIssued = true;

      // B4-A02: Usuario ausente pese a existir sesión -> limpieza restrictiva
      if (!signedInUserId) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'UNAUTHENTICATED',
          baseError: createSanitizedAuthError(
            'AUTH_PROVIDER_AMBIGUOUS_RESPONSE',
            'signIn_session_without_user'
          ),
        });
      }

      // B4-A02: Fallo de almacenamiento durante la operación
      if (!handle.storageAdapter.isHealthy()) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError('AUTH_STORAGE_UNHEALTHY', 'storage_degraded_after_signIn'),
        });
      }

      // B4-A07: Validar vigencia efectiva de `session.expires_at` antes de continuar
      const sessionExpiresAtMs = parseProviderExpiresAtMs(rawSession);
      const tokenCheckAtSignIn = evaluateTokenEffectiveValidity(sessionExpiresAtMs, this.now());
      if (!tokenCheckAtSignIn.valid || sessionExpiresAtMs === null) {
        const isExpired = tokenCheckAtSignIn.denialReason === 'TOKEN_EXPIRED_AT_OR_PAST_LIMIT';
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: isExpired ? 'SESSION_EXPIRED' : 'UNAUTHENTICATED',
          baseError: createSanitizedAuthError(
            isExpired ? 'AUTH_SESSION_EXPIRED' : 'AUTH_PROVIDER_AMBIGUOUS_RESPONSE',
            tokenCheckAtSignIn.denialReason ?? 'invalid_session_expiration'
          ),
        });
      }

      // 9. Verificar identidad mediante getUser() (no confiar solo en el objeto de sesión local)
      const getUserOut = await runWithTimeout(
        Promise.resolve().then(() => sdkClient.auth.getUser()),
        this.operationTimeoutMs
      );

      if (
        !handle.storageAdapter.isHealthy() &&
        !this.disposed &&
        this.activeOperationId === operationId &&
        this.criticalEventVersion === criticalAtStart &&
        !RESTRICTIVE_NON_REVERTIBLE_BY_STALE.has(this.snapshot.state)
      ) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError('AUTH_STORAGE_UNHEALTHY', 'storage_degraded_during_getUser'),
        });
      }

      if (!this.isOperationStillCurrent(operationId, epochId, criticalAtStart)) {
        if (this.factory.isEpochOperational(epochId)) {
          this.sealAndStartEpochRetirement(epochId, 'signIn_cancelled_after_session_getUser');
        }
        return this.makeFailureResult(
          opCtx,
          createSanitizedAuthError('AUTH_STALE_RESPONSE', 'signIn_stale_after_getUser')
        );
      }

      // B4-A02: getUser() con timeout -> limpieza restrictiva común
      if (getUserOut.kind === 'TIMEOUT') {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError('AUTH_TIMEOUT', 'getUser_timeout'),
        });
      }

      // B4-A02: getUser() fallido (rechazo o error explícito) -> limpieza restrictiva común
      if (getUserOut.kind === 'REJECTED' || getUserOut.value?.error) {
        const err = mapProviderErrorToSanitizedAuthError(
          getUserOut.kind === 'REJECTED' ? getUserOut.error : getUserOut.value?.error,
          'getUser'
        );
        const nextState: AuthLifecycleState =
          err.code === 'AUTH_CONNECTION_ERROR' || err.code === 'AUTH_TIMEOUT'
            ? 'CONNECTION_ERROR'
            : 'UNAUTHENTICATED';
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: nextState,
          baseError: err,
        });
      }

      const verifiedUser = getUserOut.value?.data?.user;
      const verifiedId =
        typeof verifiedUser?.id === 'string' && verifiedUser.id.trim().length > 0
          ? verifiedUser.id.trim()
          : null;

      // B4-A02: Usuario ausente o identidad inconsistente -> limpieza restrictiva común
      if (!verifiedId || verifiedId !== signedInUserId) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'UNAUTHENTICATED',
          baseError: createSanitizedAuthError(
            'AUTH_INVALID_CREDENTIALS',
            verifiedId ? 'getUser_identity_mismatch' : 'getUser_missing_user'
          ),
        });
      }

      if (!handle.storageAdapter.isHealthy()) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError('AUTH_STORAGE_UNHEALTHY', 'storage_degraded_after_getUser'),
        });
      }

      // Construir identidad del proveedor ignorando deliberadamente user_metadata / app_metadata
      const emailVerified = Boolean(verifiedUser?.email_confirmed_at || verifiedUser?.confirmed_at);
      const providerIdentity: ProviderIdentity = Object.freeze({
        authUserId: verifiedId,
        authEmail:
          typeof verifiedUser?.email === 'string' && verifiedUser.email.trim().length > 0
            ? verifiedUser.email.trim().toLowerCase()
            : cleanEmail,
        emailVerified,
      });

      // B4-A02: Correo no verificado cuando existe sesión -> limpieza restrictiva común
      if (!emailVerified) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'PENDING_EMAIL_VERIFICATION',
          providerIdentity,
          baseError: createSanitizedAuthError(
            'AUTH_EMAIL_VERIFICATION_PENDING',
            'email_unverified_with_session'
          ),
          overrideErrorOnUnconfirmedCleanup: true,
        });
      }

      // 10. Evaluar vinculación académica y autorización mediante contrato inyectable (B.5)
      const resolverOut = await runWithTimeout(
        Promise.resolve().then(() =>
          this.identityResolver.resolveIdentityAndAuthorization({
            authUserId: providerIdentity.authUserId,
            authEmail: providerIdentity.authEmail,
            emailVerified: providerIdentity.emailVerified,
            epochId,
            sessionInstanceId,
          })
        ),
        this.operationTimeoutMs
      );

      if (
        !handle.storageAdapter.isHealthy() &&
        !this.disposed &&
        this.activeOperationId === operationId &&
        this.criticalEventVersion === criticalAtStart &&
        !RESTRICTIVE_NON_REVERTIBLE_BY_STALE.has(this.snapshot.state)
      ) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError('AUTH_STORAGE_UNHEALTHY', 'storage_degraded_during_resolver'),
        });
      }

      if (!this.isOperationStillCurrent(operationId, epochId, criticalAtStart)) {
        if (this.factory.isEpochOperational(epochId)) {
          this.sealAndStartEpochRetirement(epochId, 'signIn_cancelled_after_session_resolver');
        }
        return this.makeFailureResult(
          opCtx,
          createSanitizedAuthError('AUTH_STALE_RESPONSE', 'signIn_stale_after_resolver')
        );
      }

      // B4-A02: Resolutor académico con timeout -> limpieza restrictiva común
      if (resolverOut.kind === 'TIMEOUT') {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError('AUTH_TIMEOUT', 'identity_resolver_timeout'),
        });
      }

      // B4-A02: Resolutor académico con excepción -> limpieza restrictiva común
      if (resolverOut.kind === 'REJECTED') {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError('AUTH_CONNECTION_ERROR', 'identity_resolver_rejected'),
        });
      }

      // B4-A02: Respuesta inválida/malformada del resolutor -> limpieza restrictiva común
      const decision: unknown = resolverOut.value;
      if (!isValidAuthorizationDecision(decision)) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError(
            'AUTH_PROVIDER_AMBIGUOUS_RESPONSE',
            'identity_resolver_invalid_response_shape'
          ),
        });
      }

      // B4-A02: CONNECTION_ERROR del resolutor -> limpieza restrictiva común (antes dejaba sesión viva!)
      if (decision.status === 'CONNECTION_ERROR') {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError('AUTH_CONNECTION_ERROR', decision.reasonCode),
        });
      }

      // B4-A02: PENDING_PROFILE_LINK -> limpieza restrictiva común
      if (decision.status === 'PENDING_PROFILE_LINK') {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'PENDING_PROFILE_LINK',
          providerIdentity,
          baseError: createSanitizedAuthError('AUTH_PROFILE_NOT_LINKED', decision.reasonCode),
          overrideErrorOnUnconfirmedCleanup: true,
        });
      }

      // B4-A02: DISABLED -> limpieza restrictiva común
      if (decision.status === 'DISABLED') {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'DISABLED',
          baseError: createSanitizedAuthError('AUTH_ACCOUNT_DISABLED', decision.reasonCode),
        });
      }

      // B4-A02: UNAUTHORIZED_ROLE -> limpieza restrictiva común
      if (decision.status === 'UNAUTHORIZED_ROLE') {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'UNAUTHENTICATED',
          targetStateOnUnconfirmedCleanup: 'PENDING_PROFILE_LINK',
          baseError: createSanitizedAuthError('AUTH_ROLE_NOT_AUTHORIZED', decision.reasonCode),
          overrideErrorOnUnconfirmedCleanup: true,
        });
      }

      // B4-A02: Verificar salud de almacenamiento y vigencia del token justo antes de publicar AUTHENTICATED
      if (!handle.storageAdapter.isHealthy()) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError('AUTH_STORAGE_UNHEALTHY', 'storage_degraded_before_publish'),
        });
      }

      if (!evaluateTokenEffectiveValidity(sessionExpiresAtMs, this.now()).valid) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'SESSION_EXPIRED',
          baseError: createSanitizedAuthError('AUTH_SESSION_EXPIRED', 'token_expired_during_signin_flow'),
        });
      }

      // 11. Autorizado: última comprobación de vigencia antes de publicar AUTHENTICATED
      if (!this.isOperationStillCurrent(operationId, epochId, criticalAtStart)) {
        if (this.factory.isEpochOperational(epochId)) {
          this.sealAndStartEpochRetirement(epochId, 'signIn_stale_before_publish');
        }
        return this.makeFailureResult(
          opCtx,
          createSanitizedAuthError('AUTH_STALE_RESPONSE', 'signIn_stale_before_publish')
        );
      }

      const sessionFingerprint = computeNonReversibleSessionFingerprint(
        epochId,
        providerIdentity.authUserId,
        rawAccessToken
      );

      this.clearActiveOperationTracking(operationId);
      const promoted = this.applyTransition({
        nextState: 'AUTHENTICATED',
        tokenRefreshStatus: 'IDLE',
        roleValidationStatus: 'FRESH',
        providerIdentity,
        academicIdentity: decision.academicLink,
        authorizedRole: decision.role,
        activeOperationId: null,
        activeEpochId: epochId,
        sessionInstanceId,
        sessionExpiresAtMs,
        localCleanupStatus: 'NOT_ATTEMPTED',
        localCleanupUnconfirmed: false,
        retirementPending: false,
        lastError: null,
      });

      if (!promoted) {
        this.activeSessionFingerprint = null;
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'UNAUTHENTICATED',
          baseError: createSanitizedAuthError('AUTH_INVALID_STATE_TRANSITION', 'signIn_promotion_rejected'),
        });
      }

      this.activeSessionFingerprint = sessionFingerprint;
      const snap = this.getSnapshot();
      return {
        ok: true,
        state: snap.state,
        operation: opCtx,
        snapshot: snap,
      };
    } catch {
      // OBS-B4R1-01: Cualquier excepción inesperada tras invocar el SDK puede dejar efectos secundarios inciertos
      this.invalidatedSessionInstanceIds.add(sessionInstanceId);
      this.activeSessionFingerprint = null;
      this.clearActiveOperationTracking(operationId);
      if (this.factory.isEpochOperational(epochId)) {
        this.sealAndStartEpochRetirement(epochId, 'signIn_unexpected_exception_uncertain_effects');
      }
      const err = createSanitizedAuthError('AUTH_PROVIDER_UNKNOWN_ERROR', 'signIn_unexpected_exception');
      if (!RESTRICTIVE_NON_REVERTIBLE_BY_STALE.has(this.snapshot.state)) {
        this.applyTransition({
          nextState: 'CONNECTION_ERROR',
          activeOperationId: null,
          sessionInstanceId: null,
          sessionExpiresAtMs: null,
          localCleanupStatus: 'UNKNOWN',
          localCleanupUnconfirmed: true,
          retirementPending: this.pendingRetirementPromise !== null,
          lastError: err,
        });
      }
      return this.makeFailureResult(opCtx, err);
    }
  }

  /**
   * B.4.6 + B.4-R1 — Registro y verificación de correo mediante `signUp()`.
   * - Aplica matriz de precondiciones (`B4-A03`) y validación estricta del origen
   *   frontend (`B4-A06`, separado de `:54321`) ANTES de crear clientes o invocar SDK.
   * - Jamás envía ni acepta autoasignación de roles ni metadatos privilegiados.
   * - Nunca concede acceso académico a partir del registro.
   * - Aplica limpieza restrictiva común (`B4-A02` / `B4-A05`) si el proveedor emite sesión.
   */
  public async signUp(input: SignUpRegistrationInput): Promise<AuthActionResult> {
    const operationId = this.nextOperationId();
    const emptyOp: AuthOperationContext = {
      operationId,
      epochId: this.snapshot.activeEpochId,
      sessionInstanceId: this.snapshot.sessionInstanceId,
    };

    if (this.disposed) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_OPERATION_CANCELLED', 'service_disposed')
      );
    }

    const configCheck = resolveAuthConfiguration(this.getConfigInput());
    if (!configCheck.ok) {
      const err = createSanitizedAuthError('AUTH_CONFIG_INVALID', `signUp_${configCheck.error.code}`);
      this.applyTransition({
        nextState: 'CONFIG_ERROR',
        activeOperationId: null,
        lastError: err,
        isCriticalSecurityEvent: true,
      });
      return this.makeFailureResult(emptyOp, err);
    }

    if (configCheck.config.mode !== 'SUPABASE_AUTH' || !configCheck.config.supabaseOrigin) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_MODE_INCOMPATIBLE', 'signUp_blocked_in_demo_mode')
      );
    }

    // B4-A01: Bloquear nuevas operaciones mientras exista retiro pendiente
    if (this.pendingRetirementPromise !== null) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_RETIREMENT_IN_PROGRESS', 'signUp_blocked_pending_retirement')
      );
    }

    // Evitar operaciones concurrentes
    if (
      this.activeOperationId !== null ||
      this.snapshot.state === 'SIGNING_IN' ||
      this.snapshot.state === 'SIGNING_OUT'
    ) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_CONCURRENT_OPERATION_REJECTED', 'signUp_operation_in_flight')
      );
    }

    // B4-A03: Matriz explícita de precondiciones ANTES de fábrica, storage o SDK (0 llamadas)
    if (!isOperationAllowedInState('signUp', this.snapshot.state)) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError(
          'AUTH_OPERATION_NOT_ALLOWED_IN_STATE',
          `signUp_disallowed_in_${this.snapshot.state}`
        )
      );
    }

    // B4-A06: Validar origen frontend autorizado y ruta canónica `/auth/callback` ANTES del SDK
    const rawFrontendOrigin =
      this.frontendOrigin !== undefined
        ? this.frontendOrigin
        : typeof window !== 'undefined' && window.location
          ? window.location.origin
          : undefined;
    const callbackValidation = validateFrontendCallbackOrigin(
      rawFrontendOrigin,
      this.authorizedFrontendOrigins
    );
    if (!callbackValidation.ok) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_INVALID_CALLBACK_ORIGIN', callbackValidation.reason)
      );
    }

    const rawEmail = typeof input?.email === 'string' ? input.email : '';
    const rawPassword = typeof input?.password === 'string' ? input.password : '';
    if (!isValidEmailInput(rawEmail)) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_INVALID_INPUT', 'signUp_invalid_email')
      );
    }
    const pwdError = validatePasswordForRealMode(rawPassword, { isSignUp: true });
    if (pwdError) {
      return this.makeFailureResult(emptyOp, pwdError);
    }

    const handleResult = this.obtainOperationalEpochHandle();
    if (!handleResult.ok) {
      if (handleResult.nextState) {
        this.applyTransition({
          nextState: handleResult.nextState,
          activeOperationId: null,
          lastError: handleResult.error,
        });
      }
      return this.makeFailureResult(emptyOp, handleResult.error);
    }

    const { handle } = handleResult;
    const epochId = handle.epochId;
    const opCtx: AuthOperationContext = { operationId, epochId, sessionInstanceId: null };
    const criticalAtStart = this.criticalEventVersion;

    this.activeOperationId = operationId;
    this.activeOperationEpochId = epochId;
    this.activeOperationSessionInstanceId = null;
    this.activeOperationHadSessionIssued = false;

    const sdkClient = handle.client as unknown as MinimalSdkAuthClient;
    const cleanEmail = rawEmail.trim().toLowerCase();
    const canonicalRedirectUrl = callbackValidation.callbackUrl;

    try {
      // Nota de seguridad B.4.6: cualquier `requestedRole` recibido en input se ignora
      // deliberadamente y jamás se transmite en `options.data`.
      const signUpOut = await runWithTimeout(
        Promise.resolve().then(() =>
          sdkClient.auth.signUp({
            email: cleanEmail,
            password: rawPassword,
            options: {
              emailRedirectTo: canonicalRedirectUrl,
            },
          })
        ),
        this.operationTimeoutMs
      );

      // OBS-B4R1-01: Detectar degradación de almacenamiento ocurrida durante signUp()
      if (
        !handle.storageAdapter.isHealthy() &&
        !this.disposed &&
        this.activeOperationId === operationId &&
        this.criticalEventVersion === criticalAtStart &&
        !RESTRICTIVE_NON_REVERTIBLE_BY_STALE.has(this.snapshot.state)
      ) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId: null,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError('AUTH_STORAGE_UNHEALTHY', 'storage_degraded_during_signUp'),
        });
      }

      if (!this.isOperationStillCurrent(operationId, epochId, criticalAtStart)) {
        if (this.factory.isEpochOperational(epochId)) {
          this.sealAndStartEpochRetirement(epochId, 'signUp_stale_late_response');
        }
        return this.makeFailureResult(
          opCtx,
          createSanitizedAuthError('AUTH_STALE_RESPONSE', 'signUp_stale_response')
        );
      }

      if (signUpOut.kind === 'TIMEOUT') {
        const err = createSanitizedAuthError('AUTH_TIMEOUT', 'signUp_timeout');
        this.clearActiveOperationTracking(operationId);
        this.sealAndStartEpochRetirement(epochId, 'signUp_timeout_uncertain_effects');
        this.applyTransition({
          nextState: 'CONNECTION_ERROR',
          activeOperationId: null,
          localCleanupStatus: 'UNKNOWN',
          localCleanupUnconfirmed: true,
          retirementPending: this.pendingRetirementPromise !== null,
          lastError: err,
        });
        return this.makeFailureResult(opCtx, err);
      }

      // OBS-B4R1-01 (Caso C): Excepción del proveedor durante signUp() -> limpieza restrictiva común
      if (signUpOut.kind === 'REJECTED') {
        const err = mapProviderErrorToSanitizedAuthError(signUpOut.error, 'signUp');
        const nextState: AuthLifecycleState =
          err.code === 'AUTH_CONNECTION_ERROR' || err.code === 'AUTH_TIMEOUT'
            ? 'CONNECTION_ERROR'
            : 'UNAUTHENTICATED';
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId: null,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: nextState,
          baseError: err,
        });
      }

      // OBS-B4R1-01 (Caso C): Respuesta estructuralmente inválida durante signUp() -> limpieza restrictiva común
      const rawSignUpValue: unknown = signUpOut.value;
      if (!isStructurallyValidProviderEnvelope(rawSignUpValue)) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId: null,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'UNAUTHENTICATED',
          baseError: createSanitizedAuthError(
            'AUTH_PROVIDER_AMBIGUOUS_RESPONSE',
            'signUp_structurally_invalid_response'
          ),
        });
      }

      // OBS-B4R1-01 (Caso C): Respuesta con error del proveedor durante signUp() -> limpieza restrictiva común
      const signUpResp = signUpOut.value;
      if (signUpResp.error) {
        const err = mapProviderErrorToSanitizedAuthError(signUpResp.error, 'signUp');
        const nextState: AuthLifecycleState =
          err.code === 'AUTH_CONNECTION_ERROR' || err.code === 'AUTH_TIMEOUT'
            ? 'CONNECTION_ERROR'
            : 'UNAUTHENTICATED';
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId: null,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: nextState,
          baseError: err,
        });
      }

      const respData = signUpResp.data;
      const createdUser = respData?.user;
      const createdUserId =
        isPlainObject(createdUser) &&
        typeof createdUser.id === 'string' &&
        createdUser.id.trim().length > 0
          ? createdUser.id.trim()
          : null;

      const rawSignUpSession: unknown = respData?.session;
      const hasImmediateSession =
        isPlainObject(rawSignUpSession) &&
        typeof rawSignUpSession.access_token === 'string' &&
        rawSignUpSession.access_token.trim().length > 0;
      const hasAnomalousNonNullSession =
        rawSignUpSession !== null && rawSignUpSession !== undefined && !hasImmediateSession;

      // Respuesta ambigua del proveedor (p. ej. sin user.id o arreglo identities vacío ofuscado)
      const hasObfuscatedEmptyIdentities =
        isPlainObject(createdUser) &&
        Array.isArray(createdUser.identities) &&
        createdUser.identities.length === 0;

      // OBS-B4R1-01 (Caso C): Respuesta ambigua, ofuscada o con objeto de sesión anómalo -> limpieza restrictiva común
      if (!createdUserId || hasObfuscatedEmptyIdentities || hasAnomalousNonNullSession) {
        this.activeOperationHadSessionIssued = hasImmediateSession || hasAnomalousNonNullSession;
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId: null,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'UNAUTHENTICATED',
          baseError: createSanitizedAuthError(
            'AUTH_PROVIDER_AMBIGUOUS_RESPONSE',
            hasAnomalousNonNullSession
              ? 'signUp_anomalous_session_without_valid_token'
              : hasImmediateSession
                ? 'signUp_ambiguous_with_session'
                : 'signUp_ambiguous_or_obfuscated_response'
          ),
        });
      }

      const providerIdentity: ProviderIdentity = Object.freeze({
        authUserId: createdUserId,
        authEmail:
          isPlainObject(createdUser) &&
          typeof createdUser.email === 'string' &&
          createdUser.email.trim().length > 0
            ? createdUser.email.trim().toLowerCase()
            : cleanEmail,
        emailVerified: Boolean(
          isPlainObject(createdUser) && (createdUser.email_confirmed_at || createdUser.confirmed_at)
        ),
      });

      // Caso E: Registro legítimo pendiente de confirmación de correo (session === null/undefined, sin error, sin anomalía)
      if (!hasImmediateSession) {
        // Confirmación de correo pendiente: cero acceso académico
        this.clearActiveOperationTracking(operationId);
        this.applyTransition({
          nextState: 'PENDING_EMAIL_VERIFICATION',
          providerIdentity,
          academicIdentity: null,
          authorizedRole: null,
          activeOperationId: null,
          activeEpochId: epochId,
          sessionInstanceId: null,
          sessionExpiresAtMs: null,
          localCleanupStatus: 'NOT_ATTEMPTED',
          localCleanupUnconfirmed: false,
          lastError: null,
        });
        const snap = this.getSnapshot();
        return {
          ok: true,
          state: snap.state,
          operation: opCtx,
          snapshot: snap,
        };
      }

      // Caso D (B4-A02 + DR-02 + RC-B21-03): Sesión inmediata sin vinculación académica -> limpieza restrictiva común
      this.activeOperationHadSessionIssued = true;
      return await this.cleanupUnauthorizedProviderSession({
        operationId,
        opCtx,
        epochId,
        sessionInstanceId: null,
        criticalAtStart,
        handle,
        sdkClient,
        targetState: 'PENDING_PROFILE_LINK',
        providerIdentity,
        baseError: createSanitizedAuthError('AUTH_RETIREMENT_INCOMPLETE', 'signUp_local_cleanup_failed'),
        overrideErrorOnUnconfirmedCleanup: true,
        returnOkWhenConfirmed: true,
      });
    } catch {
      // OBS-B4R1-01: Cualquier excepción inesperada tras invocar signUp() sella y retira la época
      this.clearActiveOperationTracking(operationId);
      if (this.factory.isEpochOperational(epochId)) {
        this.sealAndStartEpochRetirement(epochId, 'signUp_unexpected_exception_uncertain_effects');
      }
      const err = createSanitizedAuthError('AUTH_PROVIDER_UNKNOWN_ERROR', 'signUp_unexpected_exception');
      if (!RESTRICTIVE_NON_REVERTIBLE_BY_STALE.has(this.snapshot.state)) {
        this.applyTransition({
          nextState: 'CONNECTION_ERROR',
          activeOperationId: null,
          localCleanupStatus: 'UNKNOWN',
          localCleanupUnconfirmed: true,
          retirementPending: this.pendingRetirementPromise !== null,
          lastError: err,
        });
      }
      return this.makeFailureResult(opCtx, err);
    }
  }

  /**
   * B4-A01 — Cancelación idempotente de la operación en curso:
   * - Invalida de inmediato `activeOperationId` y cualquier `sessionInstanceId` en curso.
   * - Sella de forma síncrona e irreversible la época afectada (bloqueando escrituras/eventos
   *   tardíos) y dispara su retiro completo en `AuthClientFactory`.
   * - Distingue cancelación lógica, aborto de transporte local y retiro local frente a
   *   revocación remota (que NO se declara garantizada).
   * - Llamadas repetidas son idempotentes (`false`, cero efectos secundarios).
   */
  public cancelActiveOperation(): boolean {
    if (this.disposed) {
      return false;
    }
    if (
      this.activeOperationId === null ||
      !isOperationAllowedInState('cancelActiveOperation', this.snapshot.state)
    ) {
      return false;
    }

    const cancelledEpochId = this.activeOperationEpochId;
    const cancelledSessionId = this.activeOperationSessionInstanceId;
    const hadSession = this.activeOperationHadSessionIssued;

    if (cancelledSessionId) {
      this.invalidatedSessionInstanceIds.add(cancelledSessionId);
    }
    if (this.snapshot.sessionInstanceId) {
      this.invalidatedSessionInstanceIds.add(this.snapshot.sessionInstanceId);
    }
    this.activeSessionFingerprint = null;
    this.clearActiveOperationTracking();

    if (cancelledEpochId !== null) {
      this.sealAndStartEpochRetirement(cancelledEpochId, 'manual_cancel_uncertain_sdk_effects');
    }

    const nextState: AuthLifecycleState =
      this.snapshot.state === 'SIGNING_IN' || this.snapshot.state === 'HYDRATING'
        ? 'UNAUTHENTICATED'
        : this.snapshot.state;

    this.applyTransition({
      nextState,
      activeOperationId: null,
      sessionInstanceId: null,
      sessionExpiresAtMs: null,
      academicIdentity: null,
      authorizedRole: null,
      localCleanupStatus: hadSession ? 'UNKNOWN' : 'NOT_ATTEMPTED',
      localCleanupUnconfirmed: hadSession,
      retirementPending: this.pendingRetirementPromise !== null,
      lastError: createSanitizedAuthError('AUTH_OPERATION_CANCELLED', 'caller_cancelled_operation'),
    });

    return true;
  }

  /**
   * Prioriza eventos críticos de seguridad sobre cualquier operación ordinaria
   * o respuesta tardía (RC-B21-02). Si existía una operación en curso en una época
   * activa, sella e inicia su retiro para impedir efectos tardíos.
   */
  public handleCriticalSecurityEvent(event: CriticalSecurityEventType): AuthStateSnapshot {
    this.criticalEventVersion += 1;
    const inFlightEpochId = this.activeOperationEpochId;
    const inFlightSessionId = this.activeOperationSessionInstanceId;
    this.clearActiveOperationTracking();
    this.activeSessionFingerprint = null;

    if (this.snapshot.sessionInstanceId) {
      this.invalidatedSessionInstanceIds.add(this.snapshot.sessionInstanceId);
    }
    if (inFlightSessionId) {
      this.invalidatedSessionInstanceIds.add(inFlightSessionId);
    }

    if (inFlightEpochId !== null && this.factory.isEpochOperational(inFlightEpochId)) {
      this.sealAndStartEpochRetirement(inFlightEpochId, `critical_event_${event.toLowerCase()}`);
    }

    const { targetState, error } = mapCriticalSecurityEventToState(event);
    this.applyTransition({
      nextState: targetState,
      activeOperationId: null,
      sessionInstanceId: null,
      sessionExpiresAtMs: null,
      academicIdentity: null,
      authorizedRole: null,
      retirementPending: this.pendingRetirementPromise !== null,
      lastError: error,
      isCriticalSecurityEvent: true,
    });
    return this.getSnapshot();
  }

  /**
   * Actualiza el estado secundario de renovación de token y recalcula
   * inmediatamente `mutationsAllowed` bajo política fail-closed (RC-B21-01).
   * B4-A03: Solo permitida en `AUTHENTICATED` (no-op en los otros 11 estados).
   */
  public updateTokenRefreshStatus(status: TokenRefreshStatus): AuthStateSnapshot {
    if (this.disposed || !isOperationAllowedInState('updateTokenRefreshStatus', this.snapshot.state)) {
      return this.getSnapshot();
    }
    this.applyTransition({
      nextState: this.snapshot.state,
      tokenRefreshStatus: status,
    });
    return this.getSnapshot();
  }

  /**
   * Actualiza el estado secundario de validación de rol y recalcula
   * inmediatamente `permissions` y `mutationsAllowed` (RC-B21-01).
   * B4-A03: Solo permitida en `AUTHENTICATED` (no-op en los otros 11 estados).
   */
  public updateRoleValidationStatus(status: RoleValidationStatus): AuthStateSnapshot {
    if (this.disposed || !isOperationAllowedInState('updateRoleValidationStatus', this.snapshot.state)) {
      return this.getSnapshot();
    }
    this.applyTransition({
      nextState: this.snapshot.state,
      roleValidationStatus: status,
    });
    return this.getSnapshot();
  }

  /**
   * B4-A04 / B4-A07 — Renovación verificada explícita de la sesión vigente:
   * Exige coincidencia exacta de `epochId` operativo, `sessionInstanceId` activo,
   * `authUserId` verificado y nueva expiración futura válida (`newExpiresAtSec`).
   */
  public applyVerifiedTokenRefresh(params: {
    readonly epochId: number;
    readonly sessionInstanceId: string;
    readonly authUserId: string;
    readonly newExpiresAtSec: number;
    readonly newAccessToken?: string;
  }): { readonly accepted: boolean; readonly reason: string; readonly snapshot: AuthStateSnapshot } {
    const newExpiresAtMs = parseProviderExpiresAtMs({ expires_at: params.newExpiresAtSec });
    const fp =
      typeof params.newAccessToken === 'string' && params.newAccessToken.trim().length > 0
        ? computeNonReversibleSessionFingerprint(
            params.epochId,
            params.authUserId,
            params.newAccessToken.trim()
          )
        : null;
    return this.handleSdkAuthEvent('TOKEN_REFRESHED', {
      epochId: params.epochId,
      sessionInstanceId: params.sessionInstanceId,
      authUserId: params.authUserId,
      expiresAtMs: newExpiresAtMs,
      sessionTokenFingerprint: fp,
      source: 'EXPLICIT_VERIFIED',
    });
  }

  /**
   * B4-A04 + B4-A05 + B4-A07 — Procesa de forma segura y estrictamente síncrona
   * eventos provenientes del SDK (`onAuthStateChange`) o de canales verificados:
   * - Distingue `authUserId`, `epochId`, `sessionInstanceId`, huella no reversible y `source`.
   * - Jamás asigna automáticamente el `sessionInstanceId` vigente a eventos entrantes ambiguos.
   * - Absorbe `SIGNED_OUT` autogenerado durante el propio cierre local sin perturbar la limpieza.
   * - Rechaza eventos de épocas selladas/retiradas, sesiones invalidadas o identidad ajena.
   * - Impide que eventos ambiguos restauren `AUTHENTICATED`, concedan permisos, marquen
   *   `TOKEN_REFRESHED` como `IDLE`, sustituyan identidad o reactiven épocas retiradas.
   */
  public handleSdkAuthEvent(
    event: 'SIGNED_IN' | 'SIGNED_OUT' | 'TOKEN_REFRESHED' | 'PASSWORD_RECOVERY' | 'USER_UPDATED',
    payload: SdkAuthEventPayload = {}
  ): { readonly accepted: boolean; readonly reason: string; readonly snapshot: AuthStateSnapshot } {
    if (this.disposed) {
      return { accepted: false, reason: 'SERVICE_DISPOSED', snapshot: this.getSnapshot() };
    }

    // B4-A05: Absorber evento SIGNED_OUT emitido por el SDK durante nuestro propio cierre local
    if (
      event === 'SIGNED_OUT' &&
      this.localSignOutInProgressEpochId !== null &&
      (payload.epochId === undefined ||
        payload.epochId === null ||
        payload.epochId === this.localSignOutInProgressEpochId)
    ) {
      return {
        accepted: false,
        reason: 'SELF_INITIATED_LOCAL_SIGNOUT_EVENT_SUPPRESSED',
        snapshot: this.getSnapshot(),
      };
    }

    // Validar época operativa cuando se proporciona `epochId`
    if (
      payload.epochId !== undefined &&
      payload.epochId !== null &&
      !this.factory.isEpochOperational(payload.epochId)
    ) {
      return { accepted: false, reason: 'STALE_OR_RETIRED_EPOCH_EVENT', snapshot: this.getSnapshot() };
    }

    // RC-B21-02: Eventos críticos de seguridad mantienen prioridad restrictiva
    if (event === 'PASSWORD_RECOVERY') {
      this.handleCriticalSecurityEvent('PASSWORD_RECOVERY_REQUIRED');
      return {
        accepted: true,
        reason: 'CRITICAL_PASSWORD_RECOVERY_APPLIED',
        snapshot: this.getSnapshot(),
      };
    }

    if (event === 'SIGNED_OUT') {
      // Si se especifica una sessionInstanceId distinta a la vigente (y no coincide), evitar confusión
      // pero si ya estaba invalidada, ignorar replay duplicado
      if (
        payload.sessionInstanceId &&
        this.invalidatedSessionInstanceIds.has(payload.sessionInstanceId) &&
        this.snapshot.sessionInstanceId !== payload.sessionInstanceId
      ) {
        return {
          accepted: false,
          reason: 'INVALIDATED_SESSION_INSTANCE_REJECTED',
          snapshot: this.getSnapshot(),
        };
      }

      if (
        this.snapshot.state === 'AUTHENTICATED' &&
        this.snapshot.sessionInstanceId !== null &&
        payload.sessionInstanceId &&
        payload.sessionInstanceId !== this.snapshot.sessionInstanceId
      ) {
        return {
          accepted: false,
          reason: 'SESSION_INSTANCE_MISMATCH_EVEN_FOR_SAME_USER',
          snapshot: this.getSnapshot(),
        };
      }

      const inFlightEpochId = this.activeOperationEpochId;
      if (this.snapshot.sessionInstanceId) {
        this.invalidatedSessionInstanceIds.add(this.snapshot.sessionInstanceId);
      }
      if (this.activeOperationSessionInstanceId) {
        this.invalidatedSessionInstanceIds.add(this.activeOperationSessionInstanceId);
      }
      if (payload.sessionInstanceId) {
        this.invalidatedSessionInstanceIds.add(payload.sessionInstanceId);
      }
      this.activeSessionFingerprint = null;
      this.criticalEventVersion += 1;
      this.clearActiveOperationTracking();

      if (inFlightEpochId !== null && this.factory.isEpochOperational(inFlightEpochId)) {
        this.sealAndStartEpochRetirement(inFlightEpochId, 'signed_out_during_active_op');
      }

      if (this.snapshot.state !== 'CONFIG_ERROR' && this.snapshot.state !== 'DISABLED') {
        this.applyTransition({
          nextState: 'UNAUTHENTICATED',
          activeOperationId: null,
          sessionInstanceId: null,
          sessionExpiresAtMs: null,
          providerIdentity: null,
          academicIdentity: null,
          authorizedRole: null,
          retirementPending: this.pendingRetirementPromise !== null,
          lastError: null,
          isCriticalSecurityEvent: true,
        });
      }
      return { accepted: true, reason: 'SIGNED_OUT_APPLIED', snapshot: this.getSnapshot() };
    }

    // Eventos ordinarios (`SIGNED_IN`, `TOKEN_REFRESHED`, `USER_UPDATED`):
    // 1. Exigir época verificable y operativa (sin epochId -> evento ambiguo rechazado)
    if (payload.epochId === undefined || payload.epochId === null) {
      return {
        accepted: false,
        reason: 'MISSING_EPOCH_ID_AMBIGUOUS_EVENT',
        snapshot: this.getSnapshot(),
      };
    }

    // 2. Jamás revertir estados restrictivos
    if (RESTRICTIVE_NON_REVERTIBLE_BY_STALE.has(this.snapshot.state)) {
      return {
        accepted: false,
        reason: `BLOCKED_BY_RESTRICTIVE_STATE_${this.snapshot.state}`,
        snapshot: this.getSnapshot(),
      };
    }

    // 3. Rechazar sesiones previamente invalidadas
    if (
      payload.sessionInstanceId &&
      this.invalidatedSessionInstanceIds.has(payload.sessionInstanceId)
    ) {
      return {
        accepted: false,
        reason: 'INVALIDATED_SESSION_INSTANCE_REJECTED',
        snapshot: this.getSnapshot(),
      };
    }

    // 4. Un evento ordinario jamás restaura AUTHENTICATED ni concede permisos desde un estado no autenticado
    if (this.snapshot.state !== 'AUTHENTICATED') {
      return {
        accepted: false,
        reason: 'ORDINARY_SDK_EVENT_CANNOT_SELF_PROMOTE_ACCESS',
        snapshot: this.getSnapshot(),
      };
    }

    // 5. En AUTHENTICATED, verificar época exacta, usuario exacto y `sessionInstanceId` explícita y verificada
    if (this.snapshot.activeEpochId === null || payload.epochId !== this.snapshot.activeEpochId) {
      return {
        accepted: false,
        reason: 'EPOCH_MISMATCH_FOR_ACTIVE_SESSION',
        snapshot: this.getSnapshot(),
      };
    }

    if (
      !payload.authUserId ||
      !this.snapshot.providerIdentity ||
      payload.authUserId !== this.snapshot.providerIdentity.authUserId
    ) {
      return {
        accepted: false,
        reason: 'AUTH_USER_MISMATCH_OR_MISSING',
        snapshot: this.getSnapshot(),
      };
    }

    // Distinguir authUserId de sessionInstanceId:
    // - Si se entrega otro sessionInstanceId -> rechazar incluso para el mismo authUserId.
    // - Si NO se entrega sessionInstanceId (p. ej. listener crudo del SDK) -> rechazar por ambigüedad;
    //   jamás autoasignar el sessionInstanceId vigente a un evento entrante.
    if (
      payload.sessionInstanceId !== undefined &&
      payload.sessionInstanceId !== null &&
      payload.sessionInstanceId !== this.snapshot.sessionInstanceId
    ) {
      return {
        accepted: false,
        reason: 'SESSION_INSTANCE_MISMATCH_EVEN_FOR_SAME_USER',
        snapshot: this.getSnapshot(),
      };
    }

    if (!payload.sessionInstanceId || payload.source === 'SDK_LISTENER' || payload.source === 'EXTERNAL_UNVERIFIED') {
      if (
        payload.sessionTokenFingerprint &&
        this.activeSessionFingerprint !== null &&
        payload.sessionTokenFingerprint !== this.activeSessionFingerprint
      ) {
        return {
          accepted: false,
          reason: 'AMBIGUOUS_SDK_EVENT_SESSION_FINGERPRINT_MISMATCH',
          snapshot: this.getSnapshot(),
        };
      }
      return {
        accepted: false,
        reason: 'AMBIGUOUS_SDK_EVENT_UNVERIFIED_SESSION_INSTANCE',
        snapshot: this.getSnapshot(),
      };
    }

    // 6. Solo TOKEN_REFRESHED completamente verificado (época + sessionInstanceId + authUserId + expiración futura válida)
    //    puede restablecer TokenRefreshStatus = 'IDLE' y actualizar `sessionExpiresAtMs`.
    if (event === 'TOKEN_REFRESHED') {
      const nextExpiryMs = payload.expiresAtMs ?? null;
      const expiryCheck = evaluateTokenEffectiveValidity(nextExpiryMs, this.now());
      if (!expiryCheck.valid || nextExpiryMs === null) {
        return {
          accepted: false,
          reason: 'TOKEN_REFRESH_INVALID_OR_EXPIRED_EXPIRATION',
          snapshot: this.getSnapshot(),
        };
      }
      if (payload.sessionTokenFingerprint) {
        this.activeSessionFingerprint = payload.sessionTokenFingerprint;
      }
      this.applyTransition({
        nextState: 'AUTHENTICATED',
        tokenRefreshStatus: 'IDLE',
        sessionExpiresAtMs: nextExpiryMs,
      });
      return { accepted: true, reason: 'TOKEN_REFRESHED_APPLIED', snapshot: this.getSnapshot() };
    }

    // SIGNED_IN y USER_UPDATED jamás sustituyen identidad verificada ni conceden privilegios
    return {
      accepted: false,
      reason: 'ORDINARY_SDK_EVENT_CANNOT_SELF_PROMOTE_ACCESS',
      snapshot: this.getSnapshot(),
    };
  }

  /**
   * Conecta de forma idempotente (sin duplicación) la suscripción SDK `onAuthStateChange`
   * para la época activa actual, registrando su limpieza en `AuthClientFactory`.
   * B4-A04:
   * - Callback estrictamente SÍNCRONO (cero `await`, cero llamadas asíncronas al SDK -> cero deadlock).
   * - Nunca asigna automáticamente `this.snapshot.sessionInstanceId` al evento entrante.
   * - Calcula huella no reversible del token cuando está presente sin almacenar ni exponer el JWT.
   */
  public attachSdkAuthListener(): boolean {
    if (this.disposed || !isOperationAllowedInState('attachSdkAuthListener', this.snapshot.state)) {
      return false;
    }
    const handle = this.factory.getActiveEpochHandle();
    if (!handle || !handle.isOperational()) {
      return false;
    }
    if (this.sdkUnsubscribe && this.sdkListenerEpochId === handle.epochId) {
      return true;
    }
    if (this.sdkUnsubscribe) {
      try {
        this.sdkUnsubscribe();
      } catch {
        // fail-closed
      }
      this.sdkUnsubscribe = null;
      this.sdkListenerEpochId = null;
    }

    const sdkClient = handle.client as unknown as MinimalSdkAuthClient;
    if (typeof sdkClient.auth?.onAuthStateChange !== 'function') {
      return false;
    }

    const epochId = handle.epochId;
    const subResult = sdkClient.auth.onAuthStateChange((event, session) => {
      // Estrictamente síncrono (B4-A04): ninguna llamada asíncrona al SDK aquí
      if (
        event === 'SIGNED_IN' ||
        event === 'SIGNED_OUT' ||
        event === 'TOKEN_REFRESHED' ||
        event === 'PASSWORD_RECOVERY' ||
        event === 'USER_UPDATED'
      ) {
        const authUserId =
          typeof session?.user?.id === 'string' && session.user.id.trim().length > 0
            ? session.user.id.trim()
            : null;
        const accessToken =
          typeof session?.access_token === 'string' && session.access_token.trim().length > 0
            ? session.access_token.trim()
            : null;
        const fingerprint =
          accessToken !== null
            ? computeNonReversibleSessionFingerprint(epochId, authUserId ?? '', accessToken)
            : null;
        const expiresAtMs = parseProviderExpiresAtMs(session);

        this.handleSdkAuthEvent(event, {
          authUserId,
          epochId,
          sessionInstanceId: null,
          expiresAtMs,
          sessionTokenFingerprint: fingerprint,
          source: 'SDK_LISTENER',
        });
      }
    });

    const unsub = () => {
      try {
        subResult?.data?.subscription?.unsubscribe?.();
      } catch {
        // fail-closed
      }
    };
    this.sdkUnsubscribe = unsub;
    this.sdkListenerEpochId = epochId;
    this.factory.registerEpochSubscription(epochId, unsub);
    return true;
  }

  /**
   * Fase P1.2 — Hidratación controlada de sesión existente en Supabase Auth (`HYDRATING`).
   * - Verifica vigencia del token, usuario confirmado vía `getUser()` y autorización vía
   *   `identityResolver` (`get_my_authenticated_context()`), sin almacenar JWT en estado público.
   * - Ante cualquier anomalía, aplica limpieza restrictiva común (`B4-A02`).
   */
  public async hydrateSession(): Promise<AuthActionResult> {
    const operationId = this.nextOperationId();
    const emptyOp: AuthOperationContext = {
      operationId,
      epochId: this.snapshot.activeEpochId,
      sessionInstanceId: this.snapshot.sessionInstanceId,
    };

    if (this.disposed) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_OPERATION_CANCELLED', 'hydrate_service_disposed')
      );
    }

    const configCheck = resolveAuthConfiguration(this.getConfigInput());
    if (!configCheck.ok) {
      const err = createSanitizedAuthError('AUTH_CONFIG_INVALID', `hydrate_${configCheck.error.code}`);
      this.applyTransition({
        nextState: 'CONFIG_ERROR',
        activeOperationId: null,
        lastError: err,
        isCriticalSecurityEvent: true,
      });
      return this.makeFailureResult(emptyOp, err);
    }

    if (configCheck.config.mode !== 'SUPABASE_AUTH') {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_MODE_INCOMPATIBLE', 'hydrate_blocked_in_demo_mode')
      );
    }

    if (this.pendingRetirementPromise !== null) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_RETIREMENT_IN_PROGRESS', 'hydrate_blocked_pending_retirement')
      );
    }

    if (
      this.activeOperationId !== null ||
      this.snapshot.state === 'SIGNING_IN' ||
      this.snapshot.state === 'SIGNING_OUT' ||
      this.snapshot.state === 'HYDRATING'
    ) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_CONCURRENT_OPERATION_REJECTED', 'hydrate_already_in_flight')
      );
    }

    if (
      this.snapshot.state !== 'UNAUTHENTICATED' &&
      this.snapshot.state !== 'SESSION_EXPIRED' &&
      this.snapshot.state !== 'CONNECTION_ERROR'
    ) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_OPERATION_NOT_ALLOWED_IN_STATE', `hydrate_blocked_in_${this.snapshot.state}`)
      );
    }

    const handleOutcome = this.obtainOperationalEpochHandle();
    if (!handleOutcome.ok) {
      if (handleOutcome.nextState && !RESTRICTIVE_NON_REVERTIBLE_BY_STALE.has(this.snapshot.state)) {
        this.applyTransition({
          nextState: handleOutcome.nextState,
          activeOperationId: null,
          lastError: handleOutcome.error,
        });
      }
      return this.makeFailureResult(emptyOp, handleOutcome.error);
    }

    const handle = handleOutcome.handle;
    const epochId = handle.epochId;
    const sessionInstanceId = this.nextSessionInstanceId(epochId);
    const opCtx: AuthOperationContext = { operationId, epochId, sessionInstanceId };
    const criticalAtStart = this.criticalEventVersion;

    this.activeOperationId = operationId;
    this.activeOperationEpochId = epochId;
    this.activeOperationSessionInstanceId = sessionInstanceId;
    this.activeOperationHadSessionIssued = false;

    const enteredHydrating = this.applyTransition({
      nextState: 'HYDRATING',
      activeOperationId: operationId,
      activeEpochId: epochId,
      sessionInstanceId: null,
      sessionExpiresAtMs: null,
      lastError: null,
    });

    if (!enteredHydrating) {
      this.clearActiveOperationTracking(operationId);
      return this.makeFailureResult(
        opCtx,
        createSanitizedAuthError('AUTH_INVALID_STATE_TRANSITION', 'hydrate_transition_rejected')
      );
    }

    const sdkClient = handle.client as unknown as MinimalSdkAuthClient;

    try {
      if (typeof sdkClient.auth?.getSession !== 'function') {
        this.clearActiveOperationTracking(operationId);
        this.applyTransition({ nextState: 'UNAUTHENTICATED', activeOperationId: null });
        const snap = this.getSnapshot();
        return { ok: true, state: snap.state, operation: opCtx, snapshot: snap };
      }

      const sessionRes = await runWithTimeout(
        Promise.resolve().then(() => sdkClient.auth.getSession!()),
        this.operationTimeoutMs
      );

      if (!this.isOperationStillCurrent(operationId, epochId, criticalAtStart)) {
        this.clearActiveOperationTracking(operationId);
        return this.makeFailureResult(
          opCtx,
          createSanitizedAuthError('AUTH_STALE_RESPONSE', 'hydrate_stale_after_getSession')
        );
      }

      if (sessionRes.kind === 'TIMEOUT' || sessionRes.kind === 'REJECTED') {
        this.clearActiveOperationTracking(operationId);
        this.sealAndStartEpochRetirement(epochId, 'hydrate_getSession_failed');
        const err = createSanitizedAuthError(
          sessionRes.kind === 'TIMEOUT' ? 'AUTH_TIMEOUT' : 'AUTH_CONNECTION_ERROR',
          `hydrate_getSession_${sessionRes.kind.toLowerCase()}`
        );
        this.applyTransition({ nextState: 'CONNECTION_ERROR', activeOperationId: null, lastError: err });
        return this.makeFailureResult(opCtx, err);
      }

      const rawSession = sessionRes.value?.data?.session ?? null;
      if (!rawSession || !rawSession.access_token || typeof rawSession.access_token !== 'string') {
        this.clearActiveOperationTracking(operationId);
        this.applyTransition({ nextState: 'UNAUTHENTICATED', activeOperationId: null, lastError: null });
        const snap = this.getSnapshot();
        return { ok: true, state: snap.state, operation: opCtx, snapshot: snap };
      }

      this.activeOperationHadSessionIssued = true;
      const rawAccessToken = rawSession.access_token.trim();
      const sessionExpiresAtMs = parseProviderExpiresAtMs(rawSession);
      if (sessionExpiresAtMs === null || !evaluateTokenEffectiveValidity(sessionExpiresAtMs, this.now()).valid) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'SESSION_EXPIRED',
          baseError: createSanitizedAuthError('AUTH_SESSION_EXPIRED', 'hydrate_session_expired'),
        });
      }

      const userRes = await runWithTimeout(
        Promise.resolve().then(() => sdkClient.auth.getUser()),
        this.operationTimeoutMs
      );

      if (!this.isOperationStillCurrent(operationId, epochId, criticalAtStart)) {
        this.clearActiveOperationTracking(operationId);
        return this.makeFailureResult(
          opCtx,
          createSanitizedAuthError('AUTH_STALE_RESPONSE', 'hydrate_stale_after_getUser')
        );
      }

      if (userRes.kind !== 'RESOLVED' || userRes.value?.error || !userRes.value?.data?.user) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: userRes.kind === 'RESOLVED' ? 'SESSION_EXPIRED' : 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError(
            userRes.kind === 'TIMEOUT' ? 'AUTH_TIMEOUT' : 'AUTH_SESSION_EXPIRED',
            'hydrate_getUser_failed'
          ),
        });
      }

      const sdkUser = userRes.value.data.user;
      const authUserId = typeof sdkUser.id === 'string' ? sdkUser.id.trim() : '';
      const authEmail = typeof sdkUser.email === 'string' ? sdkUser.email.trim().toLowerCase() : '';
      const emailVerified = Boolean(sdkUser.email_confirmed_at || sdkUser.confirmed_at);

      if (!authUserId || !authEmail || !emailVerified) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: !emailVerified ? 'PENDING_EMAIL_VERIFICATION' : 'UNAUTHENTICATED',
          baseError: createSanitizedAuthError(
            !emailVerified ? 'AUTH_EMAIL_VERIFICATION_PENDING' : 'AUTH_PROVIDER_AMBIGUOUS_RESPONSE',
            'hydrate_user_unverified_or_incomplete'
          ),
        });
      }

      const providerIdentity: ProviderIdentity = { authUserId, authEmail, emailVerified };
      const decisionRes = await runWithTimeout(
        Promise.resolve().then(() =>
          this.identityResolver.resolveIdentityAndAuthorization({
            authUserId,
            authEmail,
            emailVerified,
            epochId,
            sessionInstanceId,
          })
        ),
        this.operationTimeoutMs
      );

      if (decisionRes.kind !== 'RESOLVED' || !isValidAuthorizationDecision(decisionRes.value)) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError(
            decisionRes.kind === 'TIMEOUT' ? 'AUTH_TIMEOUT' : 'AUTH_CONNECTION_ERROR',
            'hydrate_resolver_failed'
          ),
        });
      }

      const decision = decisionRes.value;
      if (decision.status !== 'AUTHORIZED') {
        const targetState: AuthLifecycleState =
          decision.status === 'DISABLED'
            ? 'DISABLED'
            : decision.status === 'PENDING_PROFILE_LINK'
              ? 'PENDING_PROFILE_LINK'
              : decision.status === 'CONNECTION_ERROR'
                ? 'CONNECTION_ERROR'
                : 'UNAUTHENTICATED';
        const code =
          decision.status === 'DISABLED'
            ? 'AUTH_ACCOUNT_DISABLED'
            : decision.status === 'PENDING_PROFILE_LINK'
              ? 'AUTH_PROFILE_NOT_LINKED'
              : decision.status === 'CONNECTION_ERROR'
                ? 'AUTH_CONNECTION_ERROR'
                : 'AUTH_ROLE_NOT_AUTHORIZED';
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState,
          baseError: createSanitizedAuthError(code, decision.reasonCode),
        });
      }

      const sessionFingerprint = computeNonReversibleSessionFingerprint(
        epochId,
        authUserId,
        rawAccessToken
      );

      this.clearActiveOperationTracking(operationId);
      const promoted = this.applyTransition({
        nextState: 'AUTHENTICATED',
        tokenRefreshStatus: 'IDLE',
        roleValidationStatus: 'FRESH',
        providerIdentity,
        academicIdentity: decision.academicLink,
        authorizedRole: decision.role,
        activeOperationId: null,
        activeEpochId: epochId,
        sessionInstanceId,
        sessionExpiresAtMs,
        localCleanupStatus: 'NOT_ATTEMPTED',
        localCleanupUnconfirmed: false,
        retirementPending: false,
        lastError: null,
      });

      if (!promoted) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'UNAUTHENTICATED',
          baseError: createSanitizedAuthError('AUTH_INVALID_STATE_TRANSITION', 'hydrate_promotion_rejected'),
        });
      }

      this.activeSessionFingerprint = sessionFingerprint;
      this.attachSdkAuthListener();
      const snap = this.getSnapshot();
      return { ok: true, state: snap.state, operation: opCtx, snapshot: snap };
    } catch {
      this.clearActiveOperationTracking(operationId);
      if (this.factory.isEpochOperational(epochId)) {
        this.sealAndStartEpochRetirement(epochId, 'hydrate_unexpected_exception');
      }
      const err = createSanitizedAuthError('AUTH_PROVIDER_UNKNOWN_ERROR', 'hydrate_unexpected_exception');
      this.applyTransition({ nextState: 'CONNECTION_ERROR', activeOperationId: null, lastError: err });
      return this.makeFailureResult(opCtx, err);
    }
  }

  /**
   * Fase P1.2 — Cierre de sesión verificado y retiro completo de época.
   * Ejecuta `signOut({ scope: 'local' })` confirmado (B4-A05) + `retireEpoch()`.
   */
  public async signOut(): Promise<AuthActionResult> {
    const operationId = this.nextOperationId();
    const emptyOp: AuthOperationContext = {
      operationId,
      epochId: this.snapshot.activeEpochId,
      sessionInstanceId: this.snapshot.sessionInstanceId,
    };

    if (this.disposed) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_OPERATION_CANCELLED', 'signOut_service_disposed')
      );
    }

    const handle = this.factory.getActiveEpochHandle();
    const prevState = this.snapshot.state;
    const prevSessionId = this.snapshot.sessionInstanceId;

    if (prevSessionId) {
      this.invalidatedSessionInstanceIds.add(prevSessionId);
    }
    this.activeSessionFingerprint = null;

    if (prevState === 'AUTHENTICATED' || prevState === 'PASSWORD_RECOVERY_REQUIRED') {
      this.applyTransition({
        nextState: 'SIGNING_OUT',
        activeOperationId: operationId,
      });
    }

    let localCleanupStatus: LocalCleanupStatus = 'NOT_ATTEMPTED';
    let retirementConfirmed = true;

    if (handle) {
      const sdkClient = handle.client as unknown as MinimalSdkAuthClient;
      localCleanupStatus = await this.executeConfirmedLocalSignOut(sdkClient, handle.epochId);
      const retirement = await this.sealAndRetireEpochAwaited(handle.epochId);
      retirementConfirmed = retirement.finalState === 'RETIRED' && retirement.storageSealed;
    }

    const localCleanupUnconfirmed =
      handle !== null && (localCleanupStatus !== 'CONFIRMED' || !retirementConfirmed);

    if (localCleanupUnconfirmed) {
      const err = createSanitizedAuthError(
        'AUTH_RETIREMENT_INCOMPLETE',
        `signOut_cleanup_${localCleanupStatus.toLowerCase()}`
      );
      this.applyTransition({
        nextState: 'CONNECTION_ERROR',
        activeOperationId: null,
        activeEpochId: null,
        sessionInstanceId: null,
        sessionExpiresAtMs: null,
        localCleanupStatus,
        localCleanupUnconfirmed: true,
        retirementPending: false,
        lastError: err,
        isCriticalSecurityEvent: true,
      });
      return this.makeFailureResult(emptyOp, err);
    }

    this.applyTransition({
      nextState: 'UNAUTHENTICATED',
      providerIdentity: null,
      academicIdentity: null,
      authorizedRole: null,
      activeOperationId: null,
      activeEpochId: null,
      sessionInstanceId: null,
      sessionExpiresAtMs: null,
      localCleanupStatus,
      localCleanupUnconfirmed: false,
      retirementPending: false,
      lastError: null,
    });

    const snap = this.getSnapshot();
    return { ok: true, state: snap.state, operation: emptyOp, snapshot: snap };
  }

  /**
   * Fase P1.2 — Completa el alta controlada del expediente de alumno después de
   * confirmar el correo electrónico (`complete_own_student_registration` — Migración 05).
   * - Exige correo confirmado (`email_confirmed_at` / `confirmed_at`).
   * - Jamás asigna roles privilegiados ni reclama expedientes existentes.
   * - Si falla cualquier paso, ejecuta limpieza restrictiva común (`B4-A02`).
   */
  public async completeStudentRegistration(
    credentials: SignInCredentialsInput,
    profile: StudentProfileRegistrationInput
  ): Promise<AuthActionResult> {
    const operationId = this.nextOperationId();
    const emptyOp: AuthOperationContext = {
      operationId,
      epochId: this.snapshot.activeEpochId,
      sessionInstanceId: this.snapshot.sessionInstanceId,
    };

    if (this.disposed) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_OPERATION_CANCELLED', 'completeReg_disposed')
      );
    }

    const configCheck = resolveAuthConfiguration(this.getConfigInput());
    if (!configCheck.ok || configCheck.config.mode !== 'SUPABASE_AUTH') {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError(
          !configCheck.ok ? 'AUTH_CONFIG_INVALID' : 'AUTH_MODE_INCOMPATIBLE',
          'completeReg_invalid_mode_or_config'
        )
      );
    }

    if (this.pendingRetirementPromise !== null) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_RETIREMENT_IN_PROGRESS', 'completeReg_pending_retirement')
      );
    }

    const email = typeof credentials.email === 'string' ? credentials.email.trim().toLowerCase() : '';
    const password = typeof credentials.password === 'string' ? credentials.password : '';
    if (!isValidEmailInput(email)) {
      return this.makeFailureResult(
        emptyOp,
        createSanitizedAuthError('AUTH_INVALID_INPUT', 'completeReg_invalid_email')
      );
    }
    const pwdErr = validatePasswordForRealMode(password, { isSignUp: false });
    if (pwdErr) {
      return this.makeFailureResult(emptyOp, pwdErr);
    }

    const handleOutcome = this.obtainOperationalEpochHandle();
    if (!handleOutcome.ok) {
      return this.makeFailureResult(emptyOp, handleOutcome.error);
    }

    const handle = handleOutcome.handle;
    const epochId = handle.epochId;
    const sessionInstanceId = this.nextSessionInstanceId(epochId);
    const opCtx: AuthOperationContext = { operationId, epochId, sessionInstanceId };
    const criticalAtStart = this.criticalEventVersion;
    const sdkClient = handle.client as unknown as MinimalSdkAuthClient;

    this.activeOperationId = operationId;
    this.activeOperationEpochId = epochId;
    this.activeOperationSessionInstanceId = sessionInstanceId;
    this.activeOperationHadSessionIssued = false;

    const enteredSigningIn = this.applyTransition({
      nextState: 'SIGNING_IN',
      activeOperationId: operationId,
      activeEpochId: epochId,
      sessionInstanceId: null,
      sessionExpiresAtMs: null,
      lastError: null,
    });
    if (!enteredSigningIn) {
      this.clearActiveOperationTracking(operationId);
      return this.makeFailureResult(
        opCtx,
        createSanitizedAuthError('AUTH_INVALID_STATE_TRANSITION', 'completeReg_transition_rejected')
      );
    }

    try {
      const signInOut = await runWithTimeout(
        Promise.resolve().then(() => sdkClient.auth.signInWithPassword({ email, password })),
        this.operationTimeoutMs
      );

      if (signInOut.kind !== 'RESOLVED' || !isStructurallyValidProviderEnvelope(signInOut.value)) {
        this.clearActiveOperationTracking(operationId);
        this.sealAndStartEpochRetirement(epochId, 'completeReg_signIn_failed');
        const err = createSanitizedAuthError(
          signInOut.kind === 'TIMEOUT' ? 'AUTH_TIMEOUT' : 'AUTH_CONNECTION_ERROR',
          'completeReg_signIn_transport_error'
        );
        this.applyTransition({ nextState: 'CONNECTION_ERROR', activeOperationId: null, lastError: err });
        return this.makeFailureResult(opCtx, err);
      }

      if (signInOut.value.error) {
        this.clearActiveOperationTracking(operationId);
        const mapped = mapProviderErrorToSanitizedAuthError(signInOut.value.error, 'signIn');
        const targetState: AuthLifecycleState =
          mapped.code === 'AUTH_EMAIL_VERIFICATION_PENDING' ? 'PENDING_EMAIL_VERIFICATION' : 'UNAUTHENTICATED';
        this.applyTransition({ nextState: targetState, activeOperationId: null, lastError: mapped });
        return this.makeFailureResult(opCtx, mapped);
      }

      const rawSession = signInOut.value.data?.session as MinimalSdkSession | null | undefined;
      const rawUser = signInOut.value.data?.user as MinimalSdkAuthUser | null | undefined;
      if (!rawSession || typeof rawSession.access_token !== 'string' || !rawUser || typeof rawUser.id !== 'string') {
        this.clearActiveOperationTracking(operationId);
        const err = createSanitizedAuthError('AUTH_EMAIL_VERIFICATION_PENDING', 'completeReg_no_active_session');
        this.applyTransition({ nextState: 'PENDING_EMAIL_VERIFICATION', activeOperationId: null, lastError: err });
        return this.makeFailureResult(opCtx, err);
      }

      this.activeOperationHadSessionIssued = true;
      const rawAccessToken = rawSession.access_token.trim();
      const sessionExpiresAtMs = parseProviderExpiresAtMs(rawSession);
      const emailVerified = Boolean(rawUser.email_confirmed_at || rawUser.confirmed_at);

      if (!emailVerified) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'PENDING_EMAIL_VERIFICATION',
          baseError: createSanitizedAuthError('AUTH_EMAIL_VERIFICATION_PENDING', 'completeReg_email_not_confirmed'),
        });
      }

      if (sessionExpiresAtMs === null || !evaluateTokenEffectiveValidity(sessionExpiresAtMs, this.now()).valid) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'SESSION_EXPIRED',
          baseError: createSanitizedAuthError('AUTH_SESSION_EXPIRED', 'completeReg_token_expired'),
        });
      }

      if (typeof sdkClient.rpc !== 'function') {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'CONNECTION_ERROR',
          baseError: createSanitizedAuthError('AUTH_CONNECTION_ERROR', 'completeReg_rpc_unavailable'),
        });
      }

      const rpcOut = await runWithTimeout(
        Promise.resolve().then(() =>
          sdkClient.rpc!('complete_own_student_registration', {
            p_tipo_aspirante: profile.tipoAspirante,
            p_boleta: profile.boleta ?? '',
            p_rfc: profile.rfc,
            p_nombre_completo: profile.nombreCompleto,
            p_telefono: profile.telefono,
            p_carrera: profile.carrera,
            p_semestre: profile.semestre ?? null,
            p_turno: profile.turno ?? null,
            p_es_egresado: profile.esEgresado === true,
          })
        ),
        this.operationTimeoutMs
      );

      if (rpcOut.kind !== 'RESOLVED' || rpcOut.value?.error) {
        const rpcCode = rpcOut.kind === 'RESOLVED' ? rpcOut.value?.error?.code : undefined;
        const mappedCode =
          rpcOut.kind === 'TIMEOUT'
            ? 'AUTH_TIMEOUT'
            : rpcCode === '22023' || rpcCode === '23505' || rpcCode === '42501'
              ? 'AUTH_REGISTRATION_REJECTED'
              : 'AUTH_CONNECTION_ERROR';
        const targetState: AuthLifecycleState =
          mappedCode === 'AUTH_REGISTRATION_REJECTED' ? 'PENDING_PROFILE_LINK' : 'CONNECTION_ERROR';
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState,
          baseError: createSanitizedAuthError(mappedCode, `completeReg_rpc_${rpcCode ?? rpcOut.kind.toLowerCase()}`),
        });
      }

      // Resolver identidad autorizada desde servidor tras crear el expediente ALUMNO
      const authUserId = rawUser.id.trim();
      const authEmail = typeof rawUser.email === 'string' && rawUser.email.trim() ? rawUser.email.trim().toLowerCase() : email;
      const decisionRes = await runWithTimeout(
        Promise.resolve().then(() =>
          this.identityResolver.resolveIdentityAndAuthorization({
            authUserId,
            authEmail,
            emailVerified: true,
            epochId,
            sessionInstanceId,
          })
        ),
        this.operationTimeoutMs
      );

      if (
        decisionRes.kind !== 'RESOLVED' ||
        !isValidAuthorizationDecision(decisionRes.value) ||
        decisionRes.value.status !== 'AUTHORIZED' ||
        decisionRes.value.role !== 'ALUMNO'
      ) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'PENDING_PROFILE_LINK',
          baseError: createSanitizedAuthError('AUTH_PROFILE_NOT_LINKED', 'completeReg_post_resolve_failed'),
        });
      }

      const sessionFingerprint = computeNonReversibleSessionFingerprint(epochId, authUserId, rawAccessToken);
      this.clearActiveOperationTracking(operationId);
      const promoted = this.applyTransition({
        nextState: 'AUTHENTICATED',
        tokenRefreshStatus: 'IDLE',
        roleValidationStatus: 'FRESH',
        providerIdentity: { authUserId, authEmail, emailVerified: true },
        academicIdentity: decisionRes.value.academicLink,
        authorizedRole: decisionRes.value.role,
        activeOperationId: null,
        activeEpochId: epochId,
        sessionInstanceId,
        sessionExpiresAtMs,
        localCleanupStatus: 'NOT_ATTEMPTED',
        localCleanupUnconfirmed: false,
        retirementPending: false,
        lastError: null,
      });

      if (!promoted) {
        return await this.cleanupUnauthorizedProviderSession({
          operationId,
          opCtx,
          epochId,
          sessionInstanceId,
          criticalAtStart,
          handle,
          sdkClient,
          targetState: 'UNAUTHENTICATED',
          baseError: createSanitizedAuthError('AUTH_INVALID_STATE_TRANSITION', 'completeReg_promotion_rejected'),
        });
      }

      this.activeSessionFingerprint = sessionFingerprint;
      this.attachSdkAuthListener();
      const snap = this.getSnapshot();
      return { ok: true, state: snap.state, operation: opCtx, snapshot: snap };
    } catch {
      this.clearActiveOperationTracking(operationId);
      if (this.factory.isEpochOperational(epochId)) {
        this.sealAndStartEpochRetirement(epochId, 'completeReg_unexpected_exception');
      }
      const err = createSanitizedAuthError('AUTH_PROVIDER_UNKNOWN_ERROR', 'completeReg_unexpected_exception');
      this.applyTransition({ nextState: 'CONNECTION_ERROR', activeOperationId: null, lastError: err });
      return this.makeFailureResult(opCtx, err);
    }
  }

  /**
   * Libera todas las suscripciones de la instancia del servicio central.
   */
  public dispose(): void {
    this.disposed = true;
    this.clearActiveOperationTracking();
    this.activeSessionFingerprint = null;
    this.listeners.clear();
    if (this.sdkUnsubscribe) {
      try {
        this.sdkUnsubscribe();
      } catch {
        // fail-closed
      }
      this.sdkUnsubscribe = null;
      this.sdkListenerEpochId = null;
    }
  }
}

export function createCentralAuthService(options?: CentralAuthServiceOptions): CentralAuthService {
  return new CentralAuthService(options);
}
