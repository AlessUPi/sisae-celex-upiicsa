// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: ADAPTADOR DE SUPABASE AUTH ENDURECIDO (FASE 17.4.2.1)
// ============================================================================
// Resuelve: H-17.4.2-18, H-17.4.2-19, H-17.4.2-20, H-17.4.2-21,
//           H-17.4.2-22, H-17.4.2-23, H-17.4.2-24, H-17.4.2-25.
// NOTA DE CONTROL:
//   Permanece desactivado en producción mientras getConfiguredAuthMode() === 'DEMO_ISOLATED'.
//   La activación global requiere autorización explícita en Fase 17.4.3.
// ============================================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AuthAccountLifecycleStatus,
  AuthExecutionMode,
  AuthSession,
  CareerUPIICSA,
  TipoAspirante,
  TurnoType,
  UserRole
} from '../types';
import { getLazySupabaseClient } from '../layer3_data/supabaseClient';
import { getConfiguredAuthMode } from './authModeConfig';

export type SessionRecoveryStatus =
  | 'AUTHORIZED'
  | 'UNAUTHENTICATED'
  | 'EXPIRED'
  | 'DISABLED'
  | 'PENDING_LINK'
  | 'CONNECTION_ERROR';

export interface SessionRecoveryResult {
  status: SessionRecoveryStatus;
  session: AuthSession | null;
  error?: string;
}

export interface SupabaseAuthAdapterResult {
  success: boolean;
  initializing?: boolean;
  accountStatus?: AuthAccountLifecycleStatus;
  message: string;
  session?: AuthSession;
  authMode: AuthExecutionMode;
}

export interface SignOutResult {
  success: boolean;
  remoteRevoked: boolean;
  localCleared: boolean;
  error?: string;
}

export interface AuthStateNotification {
  event: string;
  recovery: SessionRecoveryResult;
  accountChanged: boolean;
}

interface AuthorizedRoleRow {
  role: unknown;
  student_id: unknown;
  teacher_id: unknown;
  is_active: unknown;
}

interface StudentProfileRow {
  id: string;
  boleta: string;
  rfc?: string | null;
  curp?: string | null;
  tipo_aspirante?: TipoAspirante;
  nombre_completo: string;
  correo_contacto: string;
  telefono?: string | null;
  carrera?: CareerUPIICSA;
  semestre?: number | null;
  turno?: TurnoType;
}

interface MinimalSupabaseClient {
  auth: {
    signInWithPassword: SupabaseClient['auth']['signInWithPassword'];
    signUp: SupabaseClient['auth']['signUp'];
    getSession: SupabaseClient['auth']['getSession'];
    refreshSession: SupabaseClient['auth']['refreshSession'];
    onAuthStateChange: SupabaseClient['auth']['onAuthStateChange'];
    signOut: SupabaseClient['auth']['signOut'];
  };
  from: SupabaseClient['from'];
  rpc: SupabaseClient['rpc'];
}

const VALID_ROLES: ReadonlySet<UserRole> = new Set([
  'ALUMNO',
  'DOCENTE',
  'ADMINISTRATIVO',
  'COORDINADOR',
  'ADMIN'
]);

const DISALLOWED_UNIVERSAL_PASSWORDS: ReadonlySet<string> = new Set([
  '123456',
  'admin',
  'admin123',
  'docente123',
  'ventanilla123',
  'alumno123',
  'ipn12345'
]);

/**
 * Validación en tiempo de ejecución de roles autorizados (H-17.4.2-24).
 * Nunca utiliza aserciones de TypeScript sin verificación runtime.
 */
export function isValidUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && VALID_ROLES.has(value as UserRole);
}

/**
 * Valida la coherencia entre rol y expediente vinculado (H-17.4.2-07, H-17.4.2-24).
 */
export function validateRoleExpedienteCoherence(
  role: UserRole,
  studentId: string | null | undefined,
  teacherId: string | null | undefined
): { valid: boolean; reason?: string } {
  const cleanStudent = typeof studentId === 'string' && studentId.trim() !== '' ? studentId.trim() : null;
  const cleanTeacher = typeof teacherId === 'string' && teacherId.trim() !== '' ? teacherId.trim() : null;

  if (role === 'ALUMNO') {
    if (!cleanStudent || cleanTeacher !== null) {
      return { valid: false, reason: 'El rol ALUMNO requiere student_id válido y sin teacher_id.' };
    }
    return { valid: true };
  }

  if (role === 'DOCENTE') {
    if (!cleanTeacher || cleanStudent !== null) {
      return { valid: false, reason: 'El rol DOCENTE requiere teacher_id válido y sin student_id.' };
    }
    return { valid: true };
  }

  // ADMINISTRATIVO, COORDINADOR, ADMIN
  if (cleanStudent !== null || cleanTeacher !== null) {
    return { valid: false, reason: `El rol ${role} no debe estar vinculado simultáneamente a expediente de alumno o docente.` };
  }

  return { valid: true };
}

export function validateCredentialStrength(
  password: string,
  options: { isRegistration?: boolean } = {}
): { valid: boolean; error?: string } {
  const raw = typeof password === 'string' ? password : '';
  if (!raw || raw.trim().length === 0) {
    return { valid: false, error: 'La contraseña es obligatoria y no puede estar vacía.' };
  }

  if (DISALLOWED_UNIVERSAL_PASSWORDS.has(raw.trim().toLowerCase())) {
    return {
      valid: false,
      error: 'No se permiten contraseñas genéricas o de demostración en el flujo autenticado real.'
    };
  }

  if (options.isRegistration && raw.length < 8) {
    return {
      valid: false,
      error: 'La contraseña debe tener al menos 8 caracteres.'
    };
  }

  return { valid: true };
}

/**
 * Control complementario de cliente (H-17.4.2-18, H-17.4.2-25).
 * No valida prefijos de cadena ni implementa verificación criptográfica propia de JWT;
 * delega la vigencia de sesión al cliente oficial de Supabase y mantiene la autorización
 * efectiva en PostgreSQL (RLS y RPC).
 */
export async function canExecuteRemoteProtectedOperation(
  session: AuthSession | null | undefined,
  client?: { auth: Pick<MinimalSupabaseClient['auth'], 'getSession'> } | null,
  mode: AuthExecutionMode | null = getConfiguredAuthMode()
): Promise<boolean> {
  if (mode !== 'SUPABASE_AUTH') return false;
  if (!session || session.authMode !== 'SUPABASE_AUTH' || !session.isAuthenticated || !session.user?.authUserId) {
    return false;
  }

  const activeClient = client ?? (getLazySupabaseClient() as unknown as MinimalSupabaseClient | null);
  if (!activeClient) {
    return false;
  }

  try {
    const { data, error } = await activeClient.auth.getSession();
    if (error || !data.session?.user?.id || !data.session.access_token) {
      return false;
    }

    if (data.session.user.id !== session.user.authUserId) {
      return false;
    }

    if (typeof data.session.expires_at === 'number' && data.session.expires_at * 1000 <= Date.now()) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

function clearPreviousUserLocalState(userKeysToClear: string[] = []): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    const keysToRemove: string[] = [...userKeysToClear];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && (key.startsWith('sisae_celex_support_cache_') || key === 'sisae_celex_nav_state')) {
        keysToRemove.push(key);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
    return true;
  } catch {
    return false;
  }
}

export class SupabaseAuthAdapter {
  private injectedClient: MinimalSupabaseClient | null;
  private initializing = false;
  private inFlightRefresh: Promise<SessionRecoveryResult> | null = null;
  private currentAuthUserId: string | null = null;
  private eventSeq = 0;

  constructor(client?: MinimalSupabaseClient | null) {
    this.injectedClient = client ?? null;
  }

  private getClient(): MinimalSupabaseClient | null {
    if (this.injectedClient) {
      return this.injectedClient;
    }
    return getLazySupabaseClient() as unknown as MinimalSupabaseClient | null;
  }

  public isInitializing(): boolean {
    return this.initializing;
  }

  private async fetchAuthorizedRoleRow(authUserId: string): Promise<{
    ok: boolean;
    connectionError?: boolean;
    row?: {
      role: UserRole;
      studentId: string | null;
      teacherId: string | null;
      isActive: boolean;
    };
  }> {
    const client = this.getClient();
    if (!client) {
      return { ok: false, connectionError: true };
    }
    try {
      const { data, error } = await client
        .from('celex_user_roles')
        .select('role, student_id, teacher_id, is_active')
        .eq('auth_user_id', authUserId)
        .maybeSingle();

      if (error) {
        const msg = String(error.message || '').toLowerCase();
        const isConn = msg.includes('fetch') || msg.includes('network') || msg.includes('timeout');
        return { ok: false, connectionError: isConn };
      }

      if (!data) {
        return { ok: true, row: undefined };
      }

      const raw = data as AuthorizedRoleRow;
      if (!isValidUserRole(raw.role)) {
        return { ok: false };
      }

      const studentId = typeof raw.student_id === 'string' && raw.student_id.trim() !== '' ? raw.student_id.trim() : null;
      const teacherId = typeof raw.teacher_id === 'string' && raw.teacher_id.trim() !== '' ? raw.teacher_id.trim() : null;
      const coherence = validateRoleExpedienteCoherence(raw.role, studentId, teacherId);
      if (!coherence.valid) {
        return { ok: false };
      }

      return {
        ok: true,
        row: {
          role: raw.role,
          studentId,
          teacherId,
          isActive: raw.is_active === true
        }
      };
    } catch {
      return { ok: false, connectionError: true };
    }
  }

  /**
   * Construye AuthSession desde fuentes autorizadas (celex_user_roles + RPC get_own_student_profile).
   * NUNCA utiliza user_metadata para roles ni identidad académica (H-17.4.2-19, H-17.4.2-24).
   */
  private async buildAuthorizedSession(
    authUserId: string,
    authEmail: string,
    accessToken: string
  ): Promise<SessionRecoveryResult> {
    const roleResult = await this.fetchAuthorizedRoleRow(authUserId);
    if (roleResult.connectionError) {
      return {
        status: 'CONNECTION_ERROR',
        session: null,
        error: 'Error temporal de conexión al verificar la autorización de la cuenta.'
      };
    }

    if (!roleResult.ok || !roleResult.row) {
      return {
        status: 'PENDING_LINK',
        session: null,
        error: 'La cuenta autenticada aún no cuenta con un expediente y rol vinculados.'
      };
    }

    if (!roleResult.row.isActive) {
      return {
        status: 'DISABLED',
        session: null,
        error: 'Esta cuenta se encuentra desactivada en el sistema.'
      };
    }

    const { role, studentId, teacherId } = roleResult.row;

    if (role === 'ALUMNO') {
      if (!studentId) {
        return {
          status: 'PENDING_LINK',
          session: null,
          error: 'Expediente de alumno pendiente de vinculación.'
        };
      }

      const client = this.getClient();
      if (!client) {
        return {
          status: 'CONNECTION_ERROR',
          session: null,
          error: 'Cliente Supabase no disponible bajo la configuración actual.'
        };
      }

      try {
        const { data: profileData, error: profileError } = await client.rpc('get_own_student_profile');
        const profileRow: StudentProfileRow | undefined = Array.isArray(profileData)
          ? (profileData[0] as StudentProfileRow | undefined)
          : (profileData as StudentProfileRow | undefined);

        if (profileError || !profileRow || profileRow.id !== studentId) {
          return {
            status: 'CONNECTION_ERROR',
            session: null,
            error: 'No fue posible cargar el expediente académico autorizado del alumno.'
          };
        }

        const academicIdentifier = (profileRow.boleta || profileRow.rfc || '').trim();
        if (!academicIdentifier) {
          return {
            status: 'PENDING_LINK',
            session: null,
            error: 'El expediente del alumno no tiene identificador académico válido.'
          };
        }

        const session: AuthSession = {
          user: {
            authUserId,
            id: profileRow.id,
            identificador: academicIdentifier,
            boleta: profileRow.boleta,
            rfc: profileRow.rfc || undefined,
            curp: profileRow.curp || undefined,
            nombre: profileRow.nombre_completo,
            correoAuth: authEmail,
            correo: profileRow.correo_contacto,
            telefono: profileRow.telefono || undefined,
            rol: 'ALUMNO',
            tipoAspirante: profileRow.tipo_aspirante,
            carrera: profileRow.carrera,
            semestre: profileRow.semestre ?? undefined,
            turno: profileRow.turno
          },
          token: accessToken,
          authMode: 'SUPABASE_AUTH',
          accountStatus: 'LINKED_ACTIVE',
          isAuthenticated: true
        };

        return { status: 'AUTHORIZED', session };
      } catch {
        return {
          status: 'CONNECTION_ERROR',
          session: null,
          error: 'Error temporal de conexión al consultar el expediente del alumno.'
        };
      }
    }

    // Roles DOCENTE, ADMINISTRATIVO, COORDINADOR, ADMIN (bases preparadas sin desarrollar portales)
    const internalId = teacherId || authUserId;
    const session: AuthSession = {
      user: {
        authUserId,
        id: internalId,
        identificador: teacherId || authUserId,
        nombre: authEmail,
        correoAuth: authEmail,
        correo: authEmail,
        rol: role,
        teacherId: teacherId || undefined
      },
      token: accessToken,
      authMode: 'SUPABASE_AUTH',
      accountStatus: 'LINKED_ACTIVE',
      isAuthenticated: true
    };

    return { status: 'AUTHORIZED', session };
  }

  public async signInWithEmail(email: string, password: string): Promise<SupabaseAuthAdapterResult> {
    if (getConfiguredAuthMode() !== 'SUPABASE_AUTH') {
      return {
        success: false,
        message: 'La autenticación mediante Supabase Auth permanece desactivada hasta autorización en Fase 17.4.3.',
        authMode: 'DEMO_ISOLATED'
      };
    }

    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return {
        success: false,
        message: 'Ingresa un correo electrónico válido.',
        authMode: 'SUPABASE_AUTH'
      };
    }

    const pwdCheck = validateCredentialStrength(password);
    if (!pwdCheck.valid) {
      return {
        success: false,
        message: pwdCheck.error || 'Contraseña no válida.',
        authMode: 'SUPABASE_AUTH'
      };
    }

    const client = this.getClient();
    if (!client) {
      return {
        success: false,
        message: 'Cliente Supabase no disponible bajo la configuración actual.',
        authMode: 'SUPABASE_AUTH'
      };
    }

    this.initializing = true;
    try {
      const { data, error } = await client.auth.signInWithPassword({
        email: cleanEmail,
        password
      });

      if (error || !data.user || !data.session) {
        // Prohibido usar el modo simulado como respaldo ante fallo de Supabase Auth (H-17.4.2-25)
        return {
          success: false,
          message: 'Credenciales inválidas o correo pendiente de verificación.',
          authMode: 'SUPABASE_AUTH'
        };
      }

      const recovery = await this.buildAuthorizedSession(
        data.user.id,
        data.user.email || cleanEmail,
        data.session.access_token
      );

      if (recovery.status !== 'AUTHORIZED' || !recovery.session) {
        if (recovery.status === 'DISABLED' || recovery.status === 'PENDING_LINK') {
          await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
        }
        return {
          success: false,
          accountStatus: recovery.status === 'DISABLED' ? 'DISABLED' : 'PENDING_PROFILE_LINK',
          message: recovery.error || 'Cuenta sin autorización activa.',
          authMode: 'SUPABASE_AUTH'
        };
      }

      if (this.currentAuthUserId && this.currentAuthUserId !== data.user.id) {
        clearPreviousUserLocalState();
      }
      this.currentAuthUserId = data.user.id;

      return {
        success: true,
        accountStatus: 'LINKED_ACTIVE',
        message: 'Sesión iniciada mediante Supabase Auth.',
        session: recovery.session,
        authMode: 'SUPABASE_AUTH'
      };
    } finally {
      this.initializing = false;
    }
  }

  /**
   * Registro público controlado (H-17.4.2-20):
   * - Nunca reclama expedientes existentes por boleta/RFC/correo.
   * - Nunca asigna roles administrativos desde el cliente.
   * - Distingue verificación de correo pendiente vs vinculación pendiente.
   */
  public async signUpStudent(email: string, password: string): Promise<SupabaseAuthAdapterResult> {
    if (getConfiguredAuthMode() !== 'SUPABASE_AUTH') {
      return {
        success: false,
        message: 'El registro remoto en Supabase Auth está desactivado hasta la Fase 17.4.3.',
        authMode: 'DEMO_ISOLATED'
      };
    }

    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return { success: false, message: 'Correo electrónico inválido.', authMode: 'SUPABASE_AUTH' };
    }

    const pwdCheck = validateCredentialStrength(password, { isRegistration: true });
    if (!pwdCheck.valid) {
      return { success: false, message: pwdCheck.error || 'Contraseña insegura.', authMode: 'SUPABASE_AUTH' };
    }

    const client = this.getClient();
    if (!client) {
      return { success: false, message: 'Cliente Supabase no disponible.', authMode: 'SUPABASE_AUTH' };
    }

    const { data, error } = await client.auth.signUp({
      email: cleanEmail,
      password
    });

    if (error || !data.user) {
      return {
        success: false,
        message: error?.message || 'No fue posible registrar la solicitud de cuenta.',
        authMode: 'SUPABASE_AUTH'
      };
    }

    const needsEmailConfirm = !data.session;
    return {
      success: true,
      accountStatus: needsEmailConfirm ? 'PENDING_EMAIL_VERIFICATION' : 'PENDING_PROFILE_LINK',
      message: needsEmailConfirm
        ? 'Registro solicitado. Verifica tu correo electrónico antes de completar la vinculación de tu expediente.'
        : 'Cuenta creada. Pendiente de vinculación autorizada con tu expediente académico en CELEX.',
      authMode: 'SUPABASE_AUTH'
    };
  }

  /**
   * Recuperación coherente de sesión (H-17.4.2-21).
   */
  public async recoverSession(): Promise<SessionRecoveryResult> {
    if (getConfiguredAuthMode() !== 'SUPABASE_AUTH') {
      return { status: 'UNAUTHENTICATED', session: null };
    }

    const client = this.getClient();
    if (!client) {
      return { status: 'UNAUTHENTICATED', session: null };
    }

    this.initializing = true;
    try {
      const { data, error } = await client.auth.getSession();
      if (error) {
        const msg = String(error.message || '').toLowerCase();
        if (msg.includes('expired') || msg.includes('jwt')) {
          return { status: 'EXPIRED', session: null, error: 'La sesión ha expirado.' };
        }
        return { status: 'CONNECTION_ERROR', session: null, error: 'Error al consultar la sesión de Supabase.' };
      }

      if (!data.session?.user) {
        this.currentAuthUserId = null;
        return { status: 'UNAUTHENTICATED', session: null };
      }

      if (typeof data.session.expires_at === 'number' && data.session.expires_at * 1000 <= Date.now()) {
        return { status: 'EXPIRED', session: null, error: 'El token de sesión ha expirado.' };
      }

      const recovery = await this.buildAuthorizedSession(
        data.session.user.id,
        data.session.user.email || '',
        data.session.access_token
      );

      if (recovery.status === 'AUTHORIZED') {
        if (this.currentAuthUserId && this.currentAuthUserId !== data.session.user.id) {
          clearPreviousUserLocalState();
        }
        this.currentAuthUserId = data.session.user.id;
      }

      return recovery;
    } catch {
      return { status: 'CONNECTION_ERROR', session: null, error: 'Error temporal de conexión al recuperar sesión.' };
    } finally {
      this.initializing = false;
    }
  }

  /**
   * Renovación single-flight de token (H-17.4.2-22): evita renovaciones simultáneas redundantes.
   */
  public async refreshSessionToken(): Promise<SessionRecoveryResult> {
    if (getConfiguredAuthMode() !== 'SUPABASE_AUTH') {
      return { status: 'UNAUTHENTICATED', session: null };
    }

    const client = this.getClient();
    if (!client) {
      return { status: 'UNAUTHENTICATED', session: null };
    }

    if (this.inFlightRefresh) {
      return this.inFlightRefresh;
    }

    this.inFlightRefresh = (async (): Promise<SessionRecoveryResult> => {
      try {
        const { data, error } = await client.auth.refreshSession();
        if (error) {
          const msg = String(error.message || '').toLowerCase();
          if (msg.includes('expired') || msg.includes('refresh_token') || msg.includes('invalid')) {
            return { status: 'EXPIRED', session: null, error: 'La sesión ha expirado y no pudo renovarse.' };
          }
          return { status: 'CONNECTION_ERROR', session: null, error: 'Error temporal al renovar el token.' };
        }

        if (!data.session?.user || !data.session.access_token) {
          return { status: 'EXPIRED', session: null, error: 'Sesión sin token vigente tras renovación.' };
        }

        return this.buildAuthorizedSession(
          data.session.user.id,
          data.session.user.email || '',
          data.session.access_token
        );
      } catch {
        return { status: 'CONNECTION_ERROR', session: null, error: 'Error de red durante la renovación de sesión.' };
      } finally {
        this.inFlightRefresh = null;
      }
    })();

    return this.inFlightRefresh;
  }

  /**
   * Suscripción segura a eventos de Supabase Auth (H-17.4.2-23):
   * - Nunca ejecuta operaciones asíncronas bloqueantes dentro del callback de onAuthStateChange.
   * - Usa secuencia monotónica (eventSeq) para descartar eventos obsoletos ante cambios rápidos.
   */
  public subscribeAuthEvents(listener: (notification: AuthStateNotification) => void): () => void {
    const client = this.getClient();
    if (!client) {
      return () => undefined;
    }
    const { data } = client.auth.onAuthStateChange((event, rawSession) => {
      const seq = ++this.eventSeq;
      const nextUid = rawSession?.user?.id || null;
      const accountChanged = Boolean(this.currentAuthUserId && nextUid && this.currentAuthUserId !== nextUid);

      if (event === 'SIGNED_OUT' || !rawSession?.user) {
        this.currentAuthUserId = null;
        clearPreviousUserLocalState();
        listener({
          event,
          recovery: { status: 'UNAUTHENTICATED', session: null },
          accountChanged: false
        });
        return;
      }

      if (accountChanged) {
        clearPreviousUserLocalState();
      }

      // Diferir la resolución de perfil/rol fuera del callback síncrono de Supabase Auth
      setTimeout(() => {
        if (seq !== this.eventSeq) return;
        void this.buildAuthorizedSession(
          rawSession.user.id,
          rawSession.user.email || '',
          rawSession.access_token
        ).then((recovery) => {
          if (seq !== this.eventSeq) return;
          if (recovery.status === 'AUTHORIZED') {
            this.currentAuthUserId = rawSession.user.id;
          }
          listener({ event, recovery, accountChanged });
        });
      }, 0);
    });

    return () => {
      data.subscription.unsubscribe();
    };
  }

  /**
   * Cierre de sesión verificando explícitamente el resultado de signOut() (H-17.4.2-23).
   */
  public async signOut(): Promise<SignOutResult> {
    const localCleared = clearPreviousUserLocalState();
    this.currentAuthUserId = null;

    const client = this.getClient();
    if (!client) {
      return {
        success: true,
        remoteRevoked: false,
        localCleared
      };
    }

    try {
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) {
        return {
          success: false,
          remoteRevoked: false,
          localCleared,
          error: error.message || 'No fue posible confirmar la revocación remota de la sesión.'
        };
      }
      return {
        success: true,
        remoteRevoked: true,
        localCleared
      };
    } catch {
      return {
        success: false,
        remoteRevoked: false,
        localCleared,
        error: 'Error de conexión al revocar la sesión remota.'
      };
    }
  }
}

export const supabaseAuthAdapter = new SupabaseAuthAdapter();
