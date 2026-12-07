// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 2: SERVICIO DE NEGOCIO PARA GESTIÓN CENTRALIZADA DE USUARIOS (FASE P1.3B)
// ============================================================================
// - Opera EXCLUSIVAMENTE en modo SUPABASE_AUTH (nunca usa dbRepository ni
//   localManagedAccountsStore como respaldo).
// - Valida en cliente antes de enviar a la Edge Function `admin-user-management`;
//   la autorización definitiva siempre la aplica el servidor (Supabase Auth +
//   `public.celex_user_roles` + RLS + `trg_guard_last_active_admin`).
// - Soporta los 5 roles institucionales (ADMIN, ADMINISTRATIVO, COORDINADOR,
//   DOCENTE, ALUMNO), vinculación explícita de perfiles preexistentes, edición
//   segura, activación/desactivación y restablecimiento controlado de contraseña.
// ============================================================================

import type { CareerUPIICSA, LanguageCategory, TipoAspirante, TurnoType, UserRole } from '../types';
import { isSupabaseAuthMode } from './authModeConfig';
import { authSessionCoordinator, type AuthSessionCoordinator } from './auth/authSessionCoordinator';
import { validateStudentAcademicRegistration } from './studentAcademicProfileRules';
import {
  remoteUserManagementRepository,
  type RemoteEdgeInvokeResult,
  type RemoteUnlinkedProfileCandidate,
  type RemoteUserManagementRepository,
} from '../layer3_data/remoteUserManagementRepository';

export interface RemoteManagedUserItem {
  readonly authUserId: string;
  readonly rol: UserRole;
  readonly nombre: string;
  readonly correo: string;
  readonly identificadorPrincipal: string;
  readonly activo: boolean;
  readonly authEmailConfirmed: boolean;
  readonly authBanned: boolean;
  readonly profileLinked: boolean;
  readonly profileType: 'STAFF' | 'DOCENTE' | 'ALUMNO';
  readonly profileId: string;
  readonly origen: string;
  readonly creadoEn: string;
  readonly actualizadoEn?: string;
  readonly ultimoAccesoEn?: string | null;
  readonly isLastActiveAdmin: boolean;
  readonly telefono?: string;
  readonly rfc?: string;
  readonly cargo?: string;
  readonly area?: string;
  readonly extension?: string;
  readonly horarioAtencion?: string;
  readonly especialidad?: string;
  readonly certificaciones?: string;
  readonly idiomas?: LanguageCategory[];
  readonly semblanza?: string;
  readonly boleta?: string;
  readonly tipoAspirante?: TipoAspirante;
  readonly carrera?: CareerUPIICSA;
  readonly semestre?: number | null;
  readonly turno?: TurnoType;
  readonly estadoAdministrativo?: string;
}

export interface RemoteUserAuditLogItem {
  readonly id: string;
  readonly timestamp: string;
  readonly usuario: string;
  readonly rol: string;
  readonly accion: string;
  readonly detalles: string;
  readonly nivelSeguridad: 'INFO' | 'SUCCESS' | 'WARNING' | 'CRITICAL';
  readonly origenEvento: string;
}

export interface RemotePendingReconciliationItem {
  readonly id: string;
  readonly target_auth_user_id: string;
  readonly operation: string;
  readonly status: 'PENDING' | 'COMPLETED' | 'SUPERSEDED';
  readonly attempt_count: number;
  readonly last_error_code: string | null;
  readonly created_at: string;
}

export interface RemoteUserDirectoryPayload {
  readonly users: RemoteManagedUserItem[];
  readonly unlinkedProfiles: RemoteUnlinkedProfileCandidate[];
  readonly auditEvents: RemoteUserAuditLogItem[];
  readonly pendingReconciliations?: RemotePendingReconciliationItem[];
  readonly activeLanguages: string[];
  readonly activeCareers: string[];
}

export interface RemoteCreateUserInput {
  readonly rol: UserRole;
  readonly nombre: string;
  readonly correo: string;
  readonly password: string;
  readonly confirmPassword: string;
  readonly telefono?: string;
  readonly rfc?: string;
  readonly cargo?: string;
  readonly area?: string;
  readonly extension?: string;
  readonly horarioAtencion?: string;
  readonly especialidad?: string;
  readonly certificaciones?: string;
  readonly idiomas?: LanguageCategory[];
  readonly semblanza?: string;
  readonly tipoAspirante?: TipoAspirante;
  readonly boleta?: string;
  readonly carrera?: CareerUPIICSA;
  readonly semestre?: number | null;
  readonly turno?: TurnoType | '';
  readonly esEgresado?: boolean;
  readonly linkExistingProfileId?: string;
  readonly idempotencyKey?: string;
}

export interface RemoteUpdateUserInput {
  readonly nombre: string;
  readonly correo: string;
  readonly telefono?: string;
  readonly rfc?: string;
  readonly cargo?: string;
  readonly area?: string;
  readonly extension?: string;
  readonly horarioAtencion?: string;
  readonly especialidad?: string;
  readonly certificaciones?: string;
  readonly idiomas?: LanguageCategory[];
  readonly semblanza?: string;
  readonly carrera?: CareerUPIICSA;
  readonly semestre?: number | null;
  readonly turno?: TurnoType | '';
  readonly esEgresado?: boolean;
  readonly nextRole?: UserRole;
  readonly confirmRoleChange?: boolean;
  readonly expectedUpdatedAt?: string;
}

export type RemoteResetPasswordInput =
  | {
      readonly mode: 'ADMIN_SET_PASSWORD';
      readonly newPassword: string;
      readonly confirmPassword: string;
    }
  | {
      readonly mode: 'USER_RECOVERY_LINK';
    };

export type RemoteUserServiceResult<T> = RemoteEdgeInvokeResult<T>;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RFC_REGEX = /^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$/;
const BOLETA_REGEX = /^[0-9]{10}$/;
const STAFF_ROLES: ReadonlySet<UserRole> = new Set(['ADMIN', 'ADMINISTRATIVO', 'COORDINADOR']);
const FORBIDDEN_GENERIC_PASSWORDS: ReadonlySet<string> = new Set([
  '123456',
  '12345678',
  '123456789',
  'admin',
  'admin123',
  'admin1234',
  'docente123',
  'ventanilla123',
  'alumno123',
  'ipn12345',
  'password',
  'password123',
  'qwerty123',
  'celex123',
  'celex2026',
]);

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sisae-u-${crypto.randomUUID()}`;
  }
  return `sisae-u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function isStaffRoleTransitionAllowed(currentRole: UserRole, nextRole: UserRole): boolean {
  if (currentRole === nextRole) return true;
  return STAFF_ROLES.has(currentRole) && STAFF_ROLES.has(nextRole);
}

export function validateRemotePasswordStrength(
  password: string,
  confirmPassword: string
): string | null {
  if (!password || password.length < 8) {
    return 'La contraseña debe tener al menos 8 caracteres.';
  }
  if (password.length > 128) {
    return 'La contraseña excede el límite máximo permitido (128 caracteres).';
  }
  if (FORBIDDEN_GENERIC_PASSWORDS.has(password.trim().toLowerCase())) {
    return 'No se permiten contraseñas genéricas o predeterminadas compartidas.';
  }
  if (password !== confirmPassword) {
    return 'La confirmación de contraseña no coincide.';
  }
  return null;
}

export function filterRemoteManagedUsers(
  users: readonly RemoteManagedUserItem[],
  filters: {
    readonly role?: UserRole | 'TODOS';
    readonly status?: 'TODOS' | 'ACTIVO' | 'INACTIVO';
    readonly search?: string;
  }
): RemoteManagedUserItem[] {
  const q = (filters.search ?? '').trim().toLowerCase();
  return users.filter((u) => {
    if (filters.role && filters.role !== 'TODOS' && u.rol !== filters.role) {
      return false;
    }
    if (filters.status === 'ACTIVO' && !u.activo) return false;
    if (filters.status === 'INACTIVO' && u.activo) return false;
    if (!q) return true;
    return (
      u.nombre.toLowerCase().includes(q) ||
      u.correo.toLowerCase().includes(q) ||
      u.identificadorPrincipal.toLowerCase().includes(q) ||
      (u.cargo ?? '').toLowerCase().includes(q) ||
      (u.area ?? '').toLowerCase().includes(q) ||
      (u.boleta ?? '').toLowerCase().includes(q) ||
      (u.rfc ?? '').toLowerCase().includes(q)
    );
  });
}

export interface RemoteUserManagementServiceOptions {
  readonly repository?: RemoteUserManagementRepository;
  readonly coordinator?: AuthSessionCoordinator;
}

export class RemoteUserManagementService {
  private readonly repository: RemoteUserManagementRepository;
  private readonly coordinator: AuthSessionCoordinator;

  constructor(options: RemoteUserManagementServiceOptions = {}) {
    this.repository = options.repository ?? remoteUserManagementRepository;
    this.coordinator = options.coordinator ?? authSessionCoordinator;
  }

  private assertRemoteAdminPrecondition(): RemoteEdgeInvokeResult<never> | null {
    if (!isSupabaseAuthMode()) {
      return {
        ok: false,
        code: 'MODE_NOT_SUPABASE_AUTH',
        error: 'El servicio remoto de usuarios requiere modo SUPABASE_AUTH activo.',
      };
    }
    const session = this.coordinator.getSession();
    if (!session.isAuthenticated || session.authMode !== 'SUPABASE_AUTH' || !session.user) {
      return {
        ok: false,
        code: 'UNAUTHENTICATED',
        error: 'Se requiere una sesión remota verificada en Supabase Auth.',
      };
    }
    if (session.user.rol !== 'ADMIN') {
      return {
        ok: false,
        code: 'FORBIDDEN_ROLE',
        error: 'Acceso restringido: únicamente el rol ADMIN verificado puede administrar usuarios.',
      };
    }
    return null;
  }

  public async listDirectory(): Promise<RemoteUserServiceResult<RemoteUserDirectoryPayload>> {
    const blocked = this.assertRemoteAdminPrecondition();
    if (blocked) return blocked;
    return this.repository.invokeAction<RemoteUserDirectoryPayload>('LIST_USERS');
  }

  public async listAuditEvents(
    limit = 30
  ): Promise<RemoteUserServiceResult<{ readonly auditEvents: RemoteUserAuditLogItem[] }>> {
    const blocked = this.assertRemoteAdminPrecondition();
    if (blocked) return blocked;
    return this.repository.invokeAction('LIST_AUDIT_EVENTS', { limit });
  }

  public async createUser(
    input: RemoteCreateUserInput
  ): Promise<
    RemoteUserServiceResult<{
      readonly authUserId: string;
      readonly role: UserRole;
      readonly correo: string;
      readonly nombre: string;
      readonly linkedExisting: boolean;
    }>
  > {
    const blocked = this.assertRemoteAdminPrecondition();
    if (blocked) return blocked;

    const cleanNombre = input.nombre.trim();
    const cleanCorreo = input.correo.trim().toLowerCase();
    const cleanRfc = input.rfc?.trim().toUpperCase() || undefined;
    const cleanBoleta = input.boleta?.trim() || undefined;

    if (cleanNombre.length < 3) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        error: 'Ingresa un nombre completo válido (mínimo 3 caracteres).',
      };
    }
    if (!EMAIL_REGEX.test(cleanCorreo)) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        error: 'Ingresa un correo electrónico válido.',
      };
    }
    const pwErr = validateRemotePasswordStrength(input.password, input.confirmPassword);
    if (pwErr) {
      return { ok: false, code: 'WEAK_PASSWORD', error: pwErr };
    }
    if (cleanRfc && !RFC_REGEX.test(cleanRfc)) {
      return {
        ok: false,
        code: 'INVALID_RFC',
        error: 'RFC inválido: debe cumplir el formato oficial de 12 o 13 caracteres.',
      };
    }
    let validatedStudentFields: { semestre: number | null; turno: TurnoType; esEgresado: boolean } | null = null;
    if (input.rol === 'ALUMNO' && !input.linkExistingProfileId) {
      if (!cleanRfc) {
        return {
          ok: false,
          code: 'MISSING_RFC',
          error: 'El RFC es obligatorio para crear un expediente de alumno.',
        };
      }
      const effectiveTipo: TipoAspirante = input.tipoAspirante ?? 'INTERNO_IPN';
      if (effectiveTipo === 'INTERNO_IPN' && (!cleanBoleta || !BOLETA_REGEX.test(cleanBoleta))) {
        return {
          ok: false,
          code: 'INVALID_BOLETA',
          error: 'La boleta IPN debe contener exactamente 10 dígitos numéricos.',
        };
      }
      const academicCheck = validateStudentAcademicRegistration({
        tipoAspirante: effectiveTipo,
        semestre: input.semestre,
        esEgresado: input.esEgresado === true,
        turno: input.turno,
      });
      if (!academicCheck.ok) {
        return {
          ok: false,
          code: academicCheck.code,
          error: academicCheck.error,
        };
      }
      validatedStudentFields = {
        semestre: academicCheck.data.semestre,
        turno: academicCheck.data.turno,
        esEgresado: academicCheck.data.esEgresado,
      };
    }

    const idempotencyKey = input.idempotencyKey || generateIdempotencyKey();
    return this.repository.invokeAction(
      'CREATE_USER',
      {
        rol: input.rol,
        nombre: cleanNombre,
        correo: cleanCorreo,
        password: input.password,
        confirmPassword: input.confirmPassword,
        telefono: input.telefono?.trim() || undefined,
        rfc: cleanRfc,
        cargo: input.cargo?.trim() || undefined,
        area: input.area?.trim() || undefined,
        extension: input.extension?.trim() || undefined,
        horarioAtencion: input.horarioAtencion?.trim() || undefined,
        especialidad: input.especialidad?.trim() || undefined,
        certificaciones: input.certificaciones?.trim() || undefined,
        idiomas: input.idiomas,
        semblanza: input.semblanza?.trim() || undefined,
        tipoAspirante: input.tipoAspirante,
        boleta: cleanBoleta,
        carrera: input.carrera,
        semestre: validatedStudentFields ? validatedStudentFields.semestre : input.semestre,
        turno: validatedStudentFields ? validatedStudentFields.turno : input.turno,
        esEgresado: validatedStudentFields ? validatedStudentFields.esEgresado : input.esEgresado,
        linkExistingProfileId: input.linkExistingProfileId?.trim() || undefined,
        idempotencyKey,
      },
      { idempotencyKey }
    );
  }

  public async updateUser(
    targetAuthUserId: string,
    currentRole: UserRole,
    input: RemoteUpdateUserInput
  ): Promise<
    RemoteUserServiceResult<{
      readonly authUserId: string;
      readonly role: UserRole;
      readonly emailChanged: boolean;
      readonly roleChanged: boolean;
    }>
  > {
    const blocked = this.assertRemoteAdminPrecondition();
    if (blocked) return blocked;

    const cleanNombre = input.nombre.trim();
    const cleanCorreo = input.correo.trim().toLowerCase();
    const cleanRfc = input.rfc?.trim().toUpperCase() || undefined;

    if (cleanNombre.length < 3 || !EMAIL_REGEX.test(cleanCorreo)) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        error: 'Nombre completo (mín. 3 caracteres) y correo válido son obligatorios.',
      };
    }
    if (cleanRfc && !RFC_REGEX.test(cleanRfc)) {
      return {
        ok: false,
        code: 'INVALID_RFC',
        error: 'RFC inválido: debe cumplir el formato oficial de 12 o 13 caracteres.',
      };
    }
    if (input.nextRole && !isStaffRoleTransitionAllowed(currentRole, input.nextRole)) {
      return {
        ok: false,
        code: 'UNSAFE_ROLE_TRANSITION',
        error:
          'Transición de rol bloqueada: no se permiten cambios entre roles académicos (ALUMNO/DOCENTE) y roles de personal.',
      };
    }
    if (currentRole === 'DOCENTE' && input.idiomas !== undefined && input.idiomas.length === 0) {
      return {
        ok: false,
        code: 'INVALID_LANGUAGES',
        error: 'El docente debe conservar al menos un idioma asignado.',
      };
    }

    return this.repository.invokeAction('UPDATE_USER', {
      targetAuthUserId,
      nombre: cleanNombre,
      correo: cleanCorreo,
      telefono: input.telefono?.trim() || undefined,
      rfc: cleanRfc,
      cargo: input.cargo?.trim() || undefined,
      area: input.area?.trim() || undefined,
      extension: input.extension?.trim() || undefined,
      horarioAtencion: input.horarioAtencion?.trim() || undefined,
      especialidad: input.especialidad?.trim() || undefined,
      certificaciones: input.certificaciones?.trim() || undefined,
      idiomas: input.idiomas,
      semblanza: input.semblanza?.trim() || undefined,
      carrera: input.carrera,
      semestre: input.semestre,
      turno: input.turno,
      esEgresado: input.esEgresado,
      nextRole: input.nextRole,
      confirmRoleChange: input.confirmRoleChange === true,
      expectedUpdatedAt: input.expectedUpdatedAt,
    });
  }

  public async reconcilePendingAuth(
    reconciliationId: string
  ): Promise<RemoteUserServiceResult<{ readonly reconciliationId: string; readonly status: string }>> {
    const blocked = this.assertRemoteAdminPrecondition();
    if (blocked) return blocked;
    return this.repository.invokeAction('RECONCILE_PENDING_AUTH', {
      reconciliationId,
    });
  }

  public async setUserActive(
    targetAuthUserId: string,
    isActive: boolean,
    reason?: string
  ): Promise<RemoteUserServiceResult<{ readonly authUserId: string; readonly isActive: boolean }>> {
    const blocked = this.assertRemoteAdminPrecondition();
    if (blocked) return blocked;

    return this.repository.invokeAction('SET_USER_ACTIVE', {
      targetAuthUserId,
      isActive,
      reason: reason?.trim() || undefined,
    });
  }

  public async resetUserPassword(
    targetAuthUserId: string,
    input: RemoteResetPasswordInput
  ): Promise<
    RemoteUserServiceResult<{
      readonly authUserId: string;
      readonly mode: 'ADMIN_SET_PASSWORD' | 'USER_RECOVERY_LINK';
      readonly sessionsRevoked?: boolean;
    }>
  > {
    const blocked = this.assertRemoteAdminPrecondition();
    if (blocked) return blocked;

    if (input.mode === 'ADMIN_SET_PASSWORD') {
      const pwErr = validateRemotePasswordStrength(input.newPassword, input.confirmPassword);
      if (pwErr) {
        return { ok: false, code: 'WEAK_PASSWORD', error: pwErr };
      }
      return this.repository.invokeAction('RESET_USER_PASSWORD', {
        targetAuthUserId,
        mode: 'ADMIN_SET_PASSWORD',
        newPassword: input.newPassword,
        confirmPassword: input.confirmPassword,
      });
    }

    return this.repository.invokeAction('RESET_USER_PASSWORD', {
      targetAuthUserId,
      mode: 'USER_RECOVERY_LINK',
    });
  }
}

export const remoteUserManagementService = new RemoteUserManagementService();
