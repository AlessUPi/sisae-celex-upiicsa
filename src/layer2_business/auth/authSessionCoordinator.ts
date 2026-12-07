// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// COORDINADOR UNIFICADO DE SESIÓN (FASE P1.2)
// ============================================================================
// Fuente única de acceso de la UI a la autenticación:
// - En DEMO_ISOLATED (exclusivo de desarrollo local): delega en authService.
// - En SUPABASE_AUTH (sandbox local y producción): utiliza EXCLUSIVAMENTE
//   CentralAuthService + createSupabaseIdentityResolver (get_my_authenticated_context).
// - PROHIBIDO cualquier fallback a credenciales locales en SUPABASE_AUTH o CONFIG_ERROR.
// - JAMÁS almacena ni expone tokens JWT en AuthSession ni en localStorage adicional.
// ============================================================================

import type {
  AuthAccountLifecycleStatus,
  AuthSession,
  CareerUPIICSA,
  TipoAspirante,
  TurnoType,
} from '../../types';
import { authClientFactory, type AuthClientFactory } from '../../layer3_data/auth/authClientFactory';
import {
  getConfiguredAuthMode,
  isDemoIsolatedMode,
  isSupabaseAuthMode,
} from '../authModeConfig';
import { authService } from '../authService';
import {
  isRoleAllowedForAuthContext,
  isValidAuthPortalContext,
  type AuthPortalContext,
} from '../portalAuthContext';
import { validateStudentAcademicRegistration } from '../studentAcademicProfileRules';
import { ALL_AUTHORIZED_FRONTEND_APP_ORIGINS } from './remoteAuthorizedOrigins';
import {
  CentralAuthService,
  createCentralAuthService,
  type CentralAuthServiceOptions,
  type StudentProfileRegistrationInput,
} from './centralAuthService';
import type { AuthStateSnapshot } from './authStateContracts';
import {
  createSupabaseIdentityResolver,
  type SanitizedAuthenticatedProfileContext,
} from './supabaseIdentityResolver';

const GENERIC_CONTEXTUAL_AUTH_ERROR =
  'Credenciales incorrectas o no autorizadas para el portal seleccionado. Verifica tus datos de acceso.';

const REMOTE_INACTIVITY_TIMEOUT_MS = 600_000;
const REMOTE_INACTIVITY_WARNING_MS = 120_000;

export interface CoordinatedLoginResult {
  readonly success: boolean;
  readonly message: string;
  readonly session?: AuthSession;
  readonly accountStatus?: AuthAccountLifecycleStatus;
  readonly pendingEmailVerification?: boolean;
  readonly pendingProfileLink?: boolean;
}

export interface CoordinatedRegisterInput {
  readonly tipoAspirante: TipoAspirante;
  readonly boleta?: string;
  readonly rfc: string;
  readonly curp?: string;
  readonly nombreCompleto: string;
  readonly correo: string;
  readonly telefono: string;
  readonly carrera: CareerUPIICSA;
  readonly semestre?: number | null;
  readonly turno?: TurnoType | '';
  readonly esEgresado?: boolean;
  readonly password?: string;
  readonly confirmPassword?: string;
}

export interface CoordinatedRegisterResult {
  readonly success: boolean;
  readonly message: string;
  readonly pendingEmailVerification?: boolean;
  readonly pendingProfileLink?: boolean;
}

export interface AuthSessionCoordinatorOptions {
  readonly centralAuth?: CentralAuthService;
  readonly factory?: AuthClientFactory;
  readonly centralAuthOptions?: Omit<CentralAuthServiceOptions, 'identityResolver' | 'factory'>;
  readonly now?: () => number;
}

type SessionListener = (session: AuthSession) => void;

export class AuthSessionCoordinator {
  private readonly factory: AuthClientFactory;
  private readonly centralAuthOptions?: Omit<CentralAuthServiceOptions, 'identityResolver' | 'factory'>;
  private readonly now: () => number;
  private centralAuthInstance: CentralAuthService | null = null;
  private centralUnsubscribe: (() => void) | null = null;
  private latestRemoteProfile: SanitizedAuthenticatedProfileContext | null = null;
  private remoteLastActivityMs = 0;
  private hydrationPromise: Promise<AuthSession> | null = null;
  private readonly listeners = new Set<SessionListener>();
  private demoUnsubscribe: (() => void) | null = null;

  constructor(options: AuthSessionCoordinatorOptions = {}) {
    this.factory = options.factory ?? authClientFactory;
    this.centralAuthOptions = options.centralAuthOptions;
    this.now = options.now ?? (() => Date.now());
    if (options.centralAuth) {
      this.centralAuthInstance = options.centralAuth;
      this.attachCentralSubscription();
    }
  }

  private getOrCreateCentralAuth(): CentralAuthService {
    if (this.centralAuthInstance) {
      return this.centralAuthInstance;
    }

    const resolver = createSupabaseIdentityResolver({
      factory: this.factory,
      now: this.now,
      onProfileContextResolved: (ctx) => {
        this.latestRemoteProfile = ctx;
      },
    });

    this.centralAuthInstance = createCentralAuthService({
      factory: this.factory,
      identityResolver: resolver,
      authorizedFrontendOrigins: ALL_AUTHORIZED_FRONTEND_APP_ORIGINS,
      now: this.now,
      ...this.centralAuthOptions,
    });
    this.attachCentralSubscription();
    return this.centralAuthInstance;
  }

  private attachCentralSubscription(): void {
    if (!this.centralAuthInstance || this.centralUnsubscribe) return;
    this.centralUnsubscribe = this.centralAuthInstance.subscribe((snapshot) => {
      if (snapshot.state !== 'AUTHENTICATED') {
        this.latestRemoteProfile = null;
        this.remoteLastActivityMs = 0;
      } else if (this.remoteLastActivityMs === 0) {
        this.remoteLastActivityMs = this.now();
      }
      this.emitCurrentSession();
    });
  }

  private ensureDemoSubscription(): void {
    if (this.demoUnsubscribe || !isDemoIsolatedMode()) return;
    this.demoUnsubscribe = authService.subscribe(() => {
      if (isDemoIsolatedMode()) {
        this.emitCurrentSession();
      }
    });
  }

  private emitCurrentSession(): void {
    const current = this.getSession();
    for (const listener of this.listeners) {
      try {
        listener(current);
      } catch {
        // Un observador defectuoso no debe romper el coordinador
      }
    }
  }

  private mapRemoteSnapshotToSession(snapshot: AuthStateSnapshot): AuthSession {
    if (
      snapshot.state !== 'AUTHENTICATED' ||
      !snapshot.providerIdentity ||
      !snapshot.academicIdentity ||
      !snapshot.authorizedRole ||
      !snapshot.permissions.tokenEffectiveValid
    ) {
      return {
        user: null,
        authMode: 'SUPABASE_AUTH',
        isAuthenticated: false,
      };
    }

    const provider = snapshot.providerIdentity;
    const link = snapshot.academicIdentity;
    const profile =
      this.latestRemoteProfile && this.latestRemoteProfile.authUserId === provider.authUserId
        ? this.latestRemoteProfile
        : null;

    const identificador =
      link.kind === 'STUDENT'
        ? link.academicIdentifier
        : link.kind === 'TEACHER'
          ? link.teacherId
          : profile?.correo ?? provider.authEmail;

    // B4-A07 / P1.2: NUNCA incluir `token` (JWT) en AuthSession
    return {
      user: {
        authUserId: provider.authUserId,
        id: link.academicProfileId,
        identificador,
        boleta: link.kind === 'STUDENT' ? (profile?.boleta ?? link.academicIdentifier) : undefined,
        rfc: profile?.rfc,
        nombre: profile?.nombreCompleto ?? link.displayName,
        correoAuth: provider.authEmail,
        correo: profile?.correo ?? provider.authEmail,
        telefono: profile?.telefono,
        rol: snapshot.authorizedRole,
        tipoAspirante: profile?.tipoAspirante,
        carrera: profile?.carrera as CareerUPIICSA | undefined,
        teacherId: link.kind === 'TEACHER' ? link.teacherId : undefined,
        cargo: profile?.cargo,
        area: profile?.area,
        extension: profile?.extension,
        horarioAtencion: profile?.horarioAtencion,
      },
      authMode: 'SUPABASE_AUTH',
      accountStatus: 'LINKED_ACTIVE',
      isAuthenticated: true,
    };
  }

  public getSession(): AuthSession {
    if (isDemoIsolatedMode()) {
      return authService.getSession();
    }
    if (isSupabaseAuthMode()) {
      if (!this.centralAuthInstance) {
        return { user: null, authMode: 'SUPABASE_AUTH', isAuthenticated: false };
      }
      return this.mapRemoteSnapshotToSession(this.centralAuthInstance.getSnapshot());
    }
    return { user: null, isAuthenticated: false };
  }

  public getRemoteAuthSnapshot(): AuthStateSnapshot | null {
    if (!isSupabaseAuthMode()) {
      return null;
    }
    return this.getOrCreateCentralAuth().getSnapshot();
  }

  public subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);
    if (isDemoIsolatedMode()) {
      this.ensureDemoSubscription();
    } else if (isSupabaseAuthMode() && this.centralAuthInstance) {
      this.attachCentralSubscription();
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  public hydrateOnAppMount(): Promise<AuthSession> {
    if (isDemoIsolatedMode()) {
      return Promise.resolve(authService.getSession());
    }
    if (!isSupabaseAuthMode()) {
      return Promise.resolve({ user: null, isAuthenticated: false });
    }

    // Coalescencia single-flight (INC-P1.3-001): evita que montajes concurrentes
    // (p. ej. React StrictMode) disparen un segundo hydrateSession() rechazado con
    // AUTH_CONCURRENT_OPERATION_REJECTED y devuelvan sesión no autenticada prematura.
    if (this.hydrationPromise) {
      return this.hydrationPromise;
    }

    const central = this.getOrCreateCentralAuth();
    if (central.getSnapshot().state === 'AUTHENTICATED') {
      const existing = this.getSession();
      if (existing.isAuthenticated) {
        return Promise.resolve(existing);
      }
    }

    const runHydration = async (): Promise<AuthSession> => {
      await central.hydrateSession();
      const hydrated = this.getSession();
      if (hydrated.isAuthenticated) {
        this.remoteLastActivityMs = this.now();
        central.attachSdkAuthListener();
      }
      return hydrated;
    };

    const pending = runHydration().finally(() => {
      if (this.hydrationPromise === pending) {
        this.hydrationPromise = null;
      }
    });
    this.hydrationPromise = pending;
    return pending;
  }

  public async login(
    identificador: string,
    password: string,
    options?: { readonly portalContext?: AuthPortalContext }
  ): Promise<CoordinatedLoginResult> {
    if (isDemoIsolatedMode()) {
      const res = authService.login(identificador, password, options);
      return {
        success: res.success,
        message: res.message,
        session: res.session,
      };
    }

    if (!isSupabaseAuthMode()) {
      return {
        success: false,
        message: `Configuración de autenticación no válida (${getConfiguredAuthMode() ?? 'CONFIG_ERROR'}).`,
      };
    }

    const portalContext = options?.portalContext;
    if (portalContext !== undefined && !isValidAuthPortalContext(portalContext)) {
      return {
        success: false,
        message: GENERIC_CONTEXTUAL_AUTH_ERROR,
      };
    }

    // En SUPABASE_AUTH jamás existe fallback a authService ni a credenciales locales.
    const central = this.getOrCreateCentralAuth();
    const action = await central.signInWithPassword({
      email: identificador,
      password,
    });

    if (!action.ok || action.snapshot.state !== 'AUTHENTICATED' || !action.snapshot.authorizedRole) {
      const actionErrorMsg = !action.ok
        ? action.error.userMessage
        : action.snapshot.lastError?.userMessage;
      if (action.snapshot.state === 'PENDING_EMAIL_VERIFICATION') {
        return {
          success: false,
          accountStatus: 'PENDING_EMAIL_VERIFICATION',
          pendingEmailVerification: true,
          message:
            actionErrorMsg ??
            'Debes confirmar tu correo electrónico antes de iniciar sesión.',
        };
      }
      if (action.snapshot.state === 'PENDING_PROFILE_LINK') {
        return {
          success: false,
          accountStatus: 'PENDING_PROFILE_LINK',
          pendingProfileLink: true,
          message:
            actionErrorMsg ??
            'Tu correo está confirmado, pero tu expediente académico aún no se encuentra vinculado.',
        };
      }
      if (action.snapshot.state === 'DISABLED') {
        return {
          success: false,
          accountStatus: 'DISABLED',
          message:
            actionErrorMsg ??
            'Esta cuenta se encuentra inactiva o bloqueada en el sistema.',
        };
      }
      return {
        success: false,
        message: actionErrorMsg ?? GENERIC_CONTEXTUAL_AUTH_ERROR,
      };
    }

    // Validación contextual estricta por portal sobre el rol verificado por servidor (Tramo A.3)
    if (portalContext && !isRoleAllowedForAuthContext(action.snapshot.authorizedRole, portalContext)) {
      this.latestRemoteProfile = null;
      await central.signOut();
      return {
        success: false,
        message: GENERIC_CONTEXTUAL_AUTH_ERROR,
      };
    }

    this.remoteLastActivityMs = this.now();
    central.attachSdkAuthListener();
    const session = this.getSession();
    return {
      success: true,
      accountStatus: 'LINKED_ACTIVE',
      message: `Bienvenido(a), ${session.user?.nombre ?? 'Usuario'}`,
      session,
    };
  }

  public async registerStudent(input: CoordinatedRegisterInput): Promise<CoordinatedRegisterResult> {
    if (isDemoIsolatedMode()) {
      const res = authService.registerStudent(input);
      return {
        success: res.success,
        message: res.message,
      };
    }

    if (!isSupabaseAuthMode()) {
      return {
        success: false,
        message: 'La configuración de autenticación no permite el registro en este momento.',
      };
    }

    const cleanPassword = input.password ?? '';
    if (input.confirmPassword !== undefined && cleanPassword !== input.confirmPassword) {
      return { success: false, message: 'La confirmación de contraseña no coincide.' };
    }
    if (input.tipoAspirante === 'INTERNO_IPN' && !/^[0-9]{10}$/.test((input.boleta ?? '').trim())) {
      return { success: false, message: 'La boleta IPN debe contener exactamente 10 dígitos numéricos.' };
    }
    if (!/^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$/.test(input.rfc.trim().toUpperCase())) {
      return { success: false, message: 'RFC inválido: debe cumplir el formato oficial de 12 o 13 caracteres.' };
    }
    if (input.nombreCompleto.trim().length < 3) {
      return { success: false, message: 'Ingresa tu nombre completo.' };
    }
    if (input.telefono.replace(/\D/g, '').length < 10) {
      return { success: false, message: 'El teléfono móvil debe contener al menos 10 dígitos.' };
    }

    const academicCheck = validateStudentAcademicRegistration({
      tipoAspirante: input.tipoAspirante,
      semestre: input.semestre,
      esEgresado: input.esEgresado === true,
      turno: input.turno,
    });
    if (!academicCheck.ok) {
      return { success: false, message: academicCheck.error };
    }

    const central = this.getOrCreateCentralAuth();
    const signUpRes = await central.signUp({
      email: input.correo.trim().toLowerCase(),
      password: cleanPassword,
    });

    if (signUpRes.snapshot.state === 'PENDING_EMAIL_VERIFICATION') {
      return {
        success: false,
        pendingEmailVerification: true,
        message:
          'Cuenta creada. Revisa tu correo electrónico para confirmar tu dirección; una vez confirmada, haz clic en "Ya confirmé mi correo, completar expediente" para registrar tu perfil de alumno.',
      };
    }

    if (signUpRes.ok && signUpRes.snapshot.state === 'PENDING_PROFILE_LINK') {
      return this.completeStudentRegistrationAfterEmailConfirm(input);
    }

    return {
      success: false,
      message:
        signUpRes.ok
          ? 'No fue posible completar el registro de la cuenta.'
          : signUpRes.error.userMessage,
    };
  }

  public async completeStudentRegistrationAfterEmailConfirm(
    input: CoordinatedRegisterInput
  ): Promise<CoordinatedRegisterResult> {
    if (!isSupabaseAuthMode()) {
      return {
        success: false,
        message: 'Esta operación requiere autenticación centralizada Supabase Auth.',
      };
    }

    const academicCheck = validateStudentAcademicRegistration({
      tipoAspirante: input.tipoAspirante,
      semestre: input.semestre,
      esEgresado: input.esEgresado === true,
      turno: input.turno,
    });
    if (!academicCheck.ok) {
      return { success: false, message: academicCheck.error };
    }

    const central = this.getOrCreateCentralAuth();
    const profilePayload: StudentProfileRegistrationInput = {
      tipoAspirante: input.tipoAspirante,
      boleta: input.boleta?.trim(),
      rfc: input.rfc.trim().toUpperCase(),
      nombreCompleto: input.nombreCompleto.trim(),
      telefono: input.telefono.trim(),
      carrera: input.carrera,
      semestre: academicCheck.data.semestre,
      turno: academicCheck.data.turno,
      esEgresado: academicCheck.data.esEgresado,
    };

    const res = await central.completeStudentRegistration(
      {
        email: input.correo.trim().toLowerCase(),
        password: input.password ?? '',
      },
      profilePayload
    );

    if (res.ok && res.snapshot.state === 'AUTHENTICATED') {
      this.remoteLastActivityMs = this.now();
      return {
        success: true,
        message: 'Correo confirmado y expediente de alumno creado exitosamente.',
      };
    }

    if (res.snapshot.state === 'PENDING_EMAIL_VERIFICATION') {
      return {
        success: false,
        pendingEmailVerification: true,
        message:
          'Tu correo aún no aparece confirmado. Abre el enlace de verificación enviado a tu bandeja e inténtalo de nuevo.',
      };
    }

    return {
      success: false,
      pendingProfileLink: res.snapshot.state === 'PENDING_PROFILE_LINK',
      message: res.ok
        ? 'No fue posible completar el alta del expediente.'
        : res.error.userMessage,
    };
  }

  public async logout(reason: 'MANUAL' | 'INACTIVITY' | 'UNAUTHORIZED' = 'MANUAL'): Promise<void> {
    if (isDemoIsolatedMode()) {
      authService.logout(reason);
      return;
    }
    this.hydrationPromise = null;
    this.latestRemoteProfile = null;
    this.remoteLastActivityMs = 0;
    if (isSupabaseAuthMode() && this.centralAuthInstance) {
      await this.centralAuthInstance.signOut();
    }
    this.emitCurrentSession();
  }

  public recordActivity(): void {
    if (isDemoIsolatedMode()) {
      authService.recordActivity();
      return;
    }
    if (isSupabaseAuthMode() && this.getSession().isAuthenticated) {
      this.remoteLastActivityMs = this.now();
    }
  }

  public extendSession(): void {
    if (isDemoIsolatedMode()) {
      authService.extendSession();
      return;
    }
    if (isSupabaseAuthMode() && this.getSession().isAuthenticated) {
      this.remoteLastActivityMs = this.now();
    }
  }

  public getInactivityConfig(): { timeoutMinutes: number; warningMinutes: number } {
    if (isDemoIsolatedMode()) {
      return authService.getInactivityConfig();
    }
    return {
      timeoutMinutes: Math.round(REMOTE_INACTIVITY_TIMEOUT_MS / 60_000),
      warningMinutes: Math.round(REMOTE_INACTIVITY_WARNING_MS / 60_000),
    };
  }

  public getSessionTimeRemaining(): {
    isAuthenticated: boolean;
    remainingMs: number;
    remainingSeconds: number;
    isWarning: boolean;
    isExpired: boolean;
  } {
    if (isDemoIsolatedMode()) {
      return authService.getSessionTimeRemaining();
    }
    const sess = this.getSession();
    if (!sess.isAuthenticated || !this.remoteLastActivityMs) {
      return {
        isAuthenticated: false,
        remainingMs: 0,
        remainingSeconds: 0,
        isWarning: false,
        isExpired: false,
      };
    }
    const elapsed = Math.max(0, this.now() - this.remoteLastActivityMs);
    const remainingMs = Math.max(0, REMOTE_INACTIVITY_TIMEOUT_MS - elapsed);
    return {
      isAuthenticated: true,
      remainingMs,
      remainingSeconds: Math.ceil(remainingMs / 1000),
      isWarning: remainingMs > 0 && remainingMs <= REMOTE_INACTIVITY_WARNING_MS,
      isExpired: remainingMs === 0,
    };
  }

  public dispose(): void {
    if (this.centralUnsubscribe) {
      this.centralUnsubscribe();
      this.centralUnsubscribe = null;
    }
    if (this.demoUnsubscribe) {
      this.demoUnsubscribe();
      this.demoUnsubscribe = null;
    }
    if (this.centralAuthInstance) {
      this.centralAuthInstance.dispose();
      this.centralAuthInstance = null;
    }
    this.hydrationPromise = null;
    this.latestRemoteProfile = null;
    this.remoteLastActivityMs = 0;
    this.listeners.clear();
  }
}

export const authSessionCoordinator = new AuthSessionCoordinator();
