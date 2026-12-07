
// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: LÓGICA DE NEGOCIO - AUTENTICACIÓN Y ROLES (AUTH SERVICE)
// ============================================================================

import { dbRepository } from '../layer3_data/dbRepository';
import { layerLogger } from './layerLogger';
import {
  getConfiguredAuthMode,
  getResolvedAuthConfiguration,
  isDemoIsolatedMode
} from './authModeConfig';
import { sha256Hex } from './auth/sha256';
import {
  isRoleAllowedForAuthContext,
  isValidAuthPortalContext,
  type AuthPortalContext,
} from './portalAuthContext';
import { validateStudentAcademicRegistration } from './studentAcademicProfileRules';
import {
  findManagedAccountByIdentifier,
  isLocalAccountDisabled,
  readLocalManagedAccounts,
  upsertLocalManagedAccount,
  type LocalManagedAccount,
  type ManagedStaffRole,
} from './localManagedAccountsStore';
import type {
  AuthExecutionMode,
  AuthSession,
  Student,
  CareerUPIICSA,
  TurnoType,
  TipoAspirante,
  PersistedSessionData,
  UserRole
} from '../types';

export const SESSION_STORAGE_KEY = 'sisae_celex_auth_session';
export const NAV_STORAGE_KEY = 'sisae_celex_nav_state';
export const LOCAL_CREDENTIALS_STORAGE_KEY = 'sisae_celex_local_credentials_v1';
export const MIN_LOCAL_PASSWORD_LENGTH = 8;

const COMMON_DISALLOWED_PASSWORDS: ReadonlySet<string> = new Set([
  '123456',
  '12345678',
  '123456789',
  '1234567890',
  '00000000',
  '11111111',
  'password',
  'password1',
  'password123',
  'qwerty',
  'qwerty123',
  'abc12345',
  'letmein',
  'welcome1',
  'contraseña',
  'contrasena',
  'admin',
  'admin123',
  'admin1234',
  'docente123',
  'ventanilla123',
  'alumno123',
  'externo123',
  'ipn12345',
  'upiicsa123',
  'celex123',
  'sisae123'
]);

interface LocalCredentialRecord {
  accountKey: string;
  salt: string;
  hash: string;
  updatedAt: string;
}

export interface LocalAccountSummary {
  accountKey: string;
  rol: UserRole;
  nombre: string;
  identificadorPrincipal: string;
  activo: boolean;
  hasConfiguredPassword: boolean;
}

export interface BootstrapAccountInput {
  rol: ManagedStaffRole;
  nombre: string;
  correo: string;
  identificador?: string;
  password: string;
  confirmPassword?: string;
}

export interface BootstrapStatusSummary {
  hasConfiguredAdmin: boolean;
  hasConfiguredCoordinator: boolean;
  hasConfiguredAdministrative: boolean;
  activeAdmins: number;
  activeCoordinators: number;
  activeAdministrative: number;
}

export function validateNewLocalPassword(
  password: string,
  confirmPassword?: string
): { valid: boolean; error?: string } {
  const raw = typeof password === 'string' ? password : '';
  if (!raw || raw.trim().length === 0) {
    return { valid: false, error: 'La contraseña es obligatoria y no puede estar vacía.' };
  }
  if (raw.length < MIN_LOCAL_PASSWORD_LENGTH) {
    return {
      valid: false,
      error: `La contraseña debe contener al menos ${MIN_LOCAL_PASSWORD_LENGTH} caracteres.`
    };
  }
  if (COMMON_DISALLOWED_PASSWORDS.has(raw.trim().toLowerCase())) {
    return {
      valid: false,
      error: 'La contraseña elegida es demasiado común o de demostración. Elige una contraseña individual más segura.'
    };
  }
  if (confirmPassword !== undefined && raw !== confirmPassword) {
    return {
      valid: false,
      error: 'La confirmación de contraseña no coincide.'
    };
  }
  return { valid: true };
}

function generateLocalSalt(accountKey: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback determinista-aleatorio para entornos sin crypto.getRandomValues
  }
  return sha256Hex(`${accountKey}|${Date.now()}|${Math.random()}`).slice(0, 32);
}

function hashLocalPassword(salt: string, password: string): string {
  return sha256Hex(`sisae-local-cred-v1:${salt}:${password}`);
}

const GENERIC_INVALID_CREDENTIALS_MSG =
  'Credenciales incorrectas. Verifica tu identificador y contraseña.';

const GENERIC_CONTEXTUAL_AUTH_ERROR_MSG =
  'Credenciales incorrectas o no autorizadas para el portal seleccionado. Verifica tus datos de acceso.';

const UNCONFIGURED_LOCAL_CREDENTIAL_MSG =
  'Esta cuenta aún no tiene una contraseña individual configurada en este entorno local. Configura primero tus credenciales privadas locales.';

// Configuración de inactividad institucional (10 minutos por defecto, 2 minutos de pre-aviso)
export const DEFAULT_INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000;
export const DEFAULT_WARNING_THRESHOLD_MS = 2 * 60 * 1000;

class AuthService {
  private session: AuthSession = {
    user: null,
    isAuthenticated: false
  };

  private lastActivityTime: number = 0;
  private createdAtTime: number = 0;
  private inactivityTimeoutMs: number = DEFAULT_INACTIVITY_TIMEOUT_MS;
  private warningThresholdMs: number = DEFAULT_WARNING_THRESHOLD_MS;
  private lastRecordedThrottle: number = 0;
  private sessionExpiredNotice: string | null = null;

  private listeners: ((session: AuthSession) => void)[] = [];

  constructor() {
    if (isDemoIsolatedMode()) {
      this.restoreSession();
    }
    this.initCrossTabSync();
  }

  /**
   * Sincronización en tiempo real entre pestañas del navegador (storage event).
   * Activa únicamente en DEMO_ISOLATED (nunca contamina SUPABASE_AUTH ni CONFIG_ERROR).
   */
  private initCrossTabSync() {
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (event: StorageEvent) => {
        if (!isDemoIsolatedMode()) {
          return;
        }
        if (event.key === SESSION_STORAGE_KEY) {
          if (!event.newValue) {
            // Cierre de sesión en otra pestaña
            this.session = { user: null, isAuthenticated: false };
            this.lastActivityTime = 0;
            this.listeners.forEach(l => l(this.session));
          } else {
            try {
              const parsed: PersistedSessionData = JSON.parse(event.newValue);
              if (parsed && parsed.session) {
                this.session = parsed.session;
                this.lastActivityTime = parsed.lastActivity || Date.now();
                this.listeners.forEach(l => l(this.session));
              }
            } catch {
              // Ignorar payload no válido
            }
          }
        }
      });
    }
  }

  /**
   * Restaura la sesión desde localStorage validando su vigencia contra el temporizador de inactividad.
   * Exclusivo de DEMO_ISOLATED; en SUPABASE_AUTH o CONFIG_ERROR permanece fail-closed.
   */
  private restoreSession() {
    if (!isDemoIsolatedMode()) {
      this.session = { user: null, isAuthenticated: false };
      return;
    }
    if (typeof localStorage === 'undefined') {
      this.session = { user: null, isAuthenticated: false };
      return;
    }
    try {
      const stored = localStorage.getItem(SESSION_STORAGE_KEY);
      if (!stored) {
        this.session = { user: null, isAuthenticated: false };
        return;
      }

      const parsed = JSON.parse(stored);
      let sessionData: AuthSession | null = null;
      let lastActivity: number = 0;
      let createdAt: number = 0;

      // Soporte para estructura extendida PersistedSessionData o versión legacy
      if (parsed && parsed.session && typeof parsed.lastActivity === 'number') {
        sessionData = parsed.session;
        lastActivity = parsed.lastActivity;
        createdAt = parsed.createdAt || lastActivity;
        if (parsed.timeoutMs && parsed.timeoutMs < this.inactivityTimeoutMs) {
          this.inactivityTimeoutMs = parsed.timeoutMs;
        }
      } else if (parsed && parsed.isAuthenticated && parsed.user) {
        sessionData = parsed;
        lastActivity = Date.now();
        createdAt = Date.now();
      }

      if (!sessionData || !sessionData.isAuthenticated || !sessionData.user) {
        this.session = { user: null, isAuthenticated: false };
        return;
      }

      // Validar vigencia temporal (Inactividad máxima de 10 minutos)
      const now = Date.now();
      const elapsed = now - lastActivity;
      const timeoutMin = Math.round(this.inactivityTimeoutMs / 60000);

      if (elapsed > this.inactivityTimeoutMs) {
        // Sesión caducada por inactividad
        const prevUserName = sessionData.user.nombre || sessionData.user.identificador;
        const prevUserRole = sessionData.user.rol || 'ALUMNO';

        this.session = { user: null, isAuthenticated: false };
        this.lastActivityTime = 0;
        this.sessionExpiredNotice = `Tu sesión en SISAE-CELEX ha expirado tras ${timeoutMin} minutos de inactividad por seguridad institucional.`;

        localStorage.removeItem(SESSION_STORAGE_KEY);
        localStorage.removeItem(NAV_STORAGE_KEY);

        dbRepository.addAuditLog({
          usuario: prevUserName,
          rol: prevUserRole,
          accion: 'SESION_EXPIRADA_INACTIVIDAD',
          ipOrigen: '148.204.67.12',
          detalles: `Expiración automática de sesión institucional por inactividad (${Math.round(elapsed / 60000)} min transcurridos).`,
          modulo: 'CELEX',
          nivelSeguridad: 'WARNING'
        });

        layerLogger.addLog(
          'CAPA_2_NEGOCIO',
          'SESSION_EXPIRED',
          `Sesión expirada por inactividad para ${prevUserName} (${prevUserRole}).`,
          { elapsedMinutes: Math.round(elapsed / 60000) },
          'WARNING',
          2
        );
        return;
      }

      // Sesión vigente: sanitizar y restaurar identidad, rol y permisos
      const safeUser = { ...sessionData.user };
      if ('password' in safeUser) {
        delete (safeUser as any).password;
      }

      this.session = {
        ...sessionData,
        user: safeUser
      };
      this.lastActivityTime = now;
      this.createdAtTime = createdAt;
      this.savePersistedSession();

      layerLogger.addLog(
        'CAPA_2_NEGOCIO',
        'RESTORE_SESSION',
        `Sesión restaurada exitosamente para: ${this.session.user?.nombre} (${this.session.user?.rol})`,
        {
          userId: this.session.user?.id,
          rol: this.session.user?.rol,
          lastActivity: new Date(lastActivity).toLocaleTimeString()
        },
        'SUCCESS',
        2
      );
    } catch {
      this.session = { user: null, isAuthenticated: false };
    }
  }

  /**
   * Persiste la sesión en localStorage con metadatos de entorno de demostración académica.
   * NUNCA almacena contraseñas.
   */
  private savePersistedSession() {
    if (!isDemoIsolatedMode() || typeof localStorage === 'undefined') {
      return;
    }
    try {
      if (this.session.isAuthenticated && this.session.user) {
        const safeUser = { ...this.session.user };
        if ('password' in safeUser) {
          delete (safeUser as any).password;
        }

        const data: PersistedSessionData = {
          session: {
            ...this.session,
            user: safeUser
          },
          lastActivity: this.lastActivityTime || Date.now(),
          createdAt: this.createdAtTime || Date.now(),
          timeoutMs: this.inactivityTimeoutMs,
          authEnvironment: 'ACADEMIC_DEMO_MOCK'
        };
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(data));
      } else {
        localStorage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch (e) {
      console.warn('Error al persistir sesión en localStorage:', e);
    }
  }

  public getSession(): AuthSession {
    if (!isDemoIsolatedMode()) {
      return { user: null, isAuthenticated: false };
    }
    return this.session;
  }

  public subscribe(listener: (session: AuthSession) => void): () => void {
    this.listeners.push(listener);
    listener(this.session);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  private notify() {
    this.savePersistedSession();
    this.listeners.forEach(l => l(this.session));
  }

  // -------------------------------------------------------------------------
  // CONTROL DE VIGENCIA, INACTIVIDAD Y RENOVACIÓN DE SESIÓN
  // -------------------------------------------------------------------------

  /**
   * Registra una interacción del usuario (clic, scroll, tecla) con estrangulamiento (throttle de 10s).
   */
  public recordActivity(): void {
    if (!this.session.isAuthenticated) return;
    const now = Date.now();
    if (now - this.lastRecordedThrottle < 10000) {
      return; // Estrangular escrituras redundantes a localStorage
    }
    this.lastRecordedThrottle = now;
    this.lastActivityTime = now;
    this.savePersistedSession();
  }

  /**
   * Extiende la sesión activamente cuando el usuario confirma continuar en el modal de aviso.
   */
  public extendSession(): void {
    if (!this.session.isAuthenticated) return;
    const now = Date.now();
    this.lastRecordedThrottle = now;
    this.lastActivityTime = now;
    this.savePersistedSession();
    this.notify();

    layerLogger.addLog(
      'CAPA_2_NEGOCIO',
      'SESSION_EXTENDED',
      `Sesión extendida por interacción del usuario: ${this.session.user?.nombre}`,
      { newExpiresAt: new Date(now + this.inactivityTimeoutMs).toLocaleTimeString() },
      'SUCCESS',
      2
    );
  }

  /**
   * Evalúa el tiempo restante de la sesión activa para el temporizador de inactividad.
   */
  public getSessionTimeRemaining(): {
    isAuthenticated: boolean;
    remainingMs: number;
    remainingSeconds: number;
    isWarning: boolean;
    isExpired: boolean;
    timeoutMinutes: number;
  } {
    if (!this.session.isAuthenticated) {
      return {
        isAuthenticated: false,
        remainingMs: 0,
        remainingSeconds: 0,
        isWarning: false,
        isExpired: false,
        timeoutMinutes: Math.round(this.inactivityTimeoutMs / 60000)
      };
    }

    const now = Date.now();
    const elapsed = now - (this.lastActivityTime || now);
    const remainingMs = Math.max(0, this.inactivityTimeoutMs - elapsed);
    const remainingSeconds = Math.ceil(remainingMs / 1000);
    const isExpired = remainingMs <= 0;
    const isWarning = !isExpired && remainingMs <= this.warningThresholdMs;

    return {
      isAuthenticated: true,
      remainingMs,
      remainingSeconds,
      isWarning,
      isExpired,
      timeoutMinutes: Math.round(this.inactivityTimeoutMs / 60000)
    };
  }

  /**
   * Configuración dinámica de inactividad (útil para auditoría o pruebas académicas).
   */
  public setInactivityConfig(timeoutMinutes: number, warningMinutes: number = 2) {
    this.inactivityTimeoutMs = timeoutMinutes * 60 * 1000;
    this.warningThresholdMs = warningMinutes * 60 * 1000;
    this.savePersistedSession();
  }

  public getInactivityConfig() {
    return {
      timeoutMinutes: Math.round(this.inactivityTimeoutMs / 60000),
      warningMinutes: Math.round(this.warningThresholdMs / 60000)
    };
  }

  public getExpiredNotice(): string | null {
    return this.sessionExpiredNotice;
  }

  public clearExpiredNotice(): void {
    this.sessionExpiredNotice = null;
  }

  public getAuthMode(): AuthExecutionMode | null {
    return getConfiguredAuthMode();
  }

  public isInitializing(): boolean {
    return false;
  }

  private getBlockedDemoModeMessage(): string {
    const resolved = getResolvedAuthConfiguration();
    if (!resolved.ok) {
      return resolved.error.userMessage;
    }
    return 'La autenticación simulada de demostración está bloqueada en modalidad SUPABASE_AUTH (flujo real reservado a Fase B.4).';
  }

  // -------------------------------------------------------------------------
  // VALIDACIÓN DE AUTORIZACIÓN Y ROLES EN CAPA 2 (NO CONFIAR EN EL CLIENTE)
  // -------------------------------------------------------------------------
  public isAuthorized(allowedRoles: UserRole[]): boolean {
    if (!this.session.isAuthenticated || !this.session.user) return false;
    return allowedRoles.includes(this.session.user.rol);
  }

  public canAccessPortal(portal: string): boolean {
    if (!this.session.isAuthenticated || !this.session.user) return false;
    const rol = this.session.user.rol;

    if (portal === 'alumno' || portal === 'saes') {
      return rol === 'ALUMNO';
    }
    if (portal === 'docente') {
      return rol === 'DOCENTE' || rol === 'COORDINADOR' || rol === 'ADMIN';
    }
    if (portal === 'administrativo') {
      return rol === 'ADMINISTRATIVO' || rol === 'COORDINADOR' || rol === 'ADMIN';
    }
    if (portal === 'coordinador' || portal === 'admin') {
      return rol === 'COORDINADOR' || rol === 'ADMIN';
    }
    if (portal === 'portales') {
      return true; // Vista unificada con renderizado según rol
    }
    return true;
  }

  // -------------------------------------------------------------------------
  // REGLAS DE VALIDACIÓN DE NEGOCIO
  // -------------------------------------------------------------------------
  public validateBoleta(boleta: string): { valid: boolean; error?: string } {
    const cleanBoleta = boleta.trim();
    if (!cleanBoleta) {
      return { valid: false, error: 'La boleta es requerida para estudiantes del IPN.' };
    }
    const boletaRegex = /^\d{10}$/;
    if (!boletaRegex.test(cleanBoleta)) {
      return {
        valid: false,
        error: 'La boleta IPN debe contener exactamente 10 dígitos numéricos (ej. 2023600123).'
      };
    }
    return { valid: true };
  }

  public validateRfc(rfc: string): { valid: boolean; error?: string } {
    const cleanRfc = rfc.trim().toUpperCase();
    if (!cleanRfc) {
      return { valid: false, error: 'El RFC es obligatorio para el registro en CELEX.' };
    }
    // Como el aspirante a CELEX es una persona física, se valida una longitud de exactamente 13 caracteres
    const rfcFisicaRegex = /^[A-ZÑ&]{4}\d{6}[A-Z0-9]{3}$/;
    if (cleanRfc.length !== 13) {
      return {
        valid: false,
        error: `El RFC del aspirante (persona física) debe contener exactamente 13 caracteres (se ingresaron ${cleanRfc.length}). Ej. HERA030415XX8.`
      };
    }
    if (!rfcFisicaRegex.test(cleanRfc)) {
      return {
        valid: false,
        error: 'Estructura de RFC inválida. Debe componerse de 4 letras iniciales, 6 dígitos de fecha (AAMMDD) y 3 caracteres alfanuméricos de homoclave (ej. HERA030415XX8).'
      };
    }
    return { valid: true };
  }

  public validateCurp(curp: string): { valid: boolean; error?: string } {
    const cleanCurp = curp.trim().toUpperCase();
    if (!cleanCurp) {
      return { valid: false, error: 'La clave de identificación es obligatoria.' };
    }
    return { valid: true };
  }

  // -------------------------------------------------------------------------
  // ALMACÉN LOCAL DE HASHES CON SAL POR CUENTA (SOLO DEMO_ISOLATED)
  // Nunca almacena contraseñas en texto plano ni las expone en consola/UI.
  // ADVERTENCIA: No sustituye autenticación de servidor (Supabase Auth).
  // -------------------------------------------------------------------------
  private readLocalCredentials(): Record<string, LocalCredentialRecord> {
    if (!isDemoIsolatedMode() || typeof localStorage === 'undefined') {
      return {};
    }
    try {
      const raw = localStorage.getItem(LOCAL_CREDENTIALS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, LocalCredentialRecord>) : {};
    } catch {
      return {};
    }
  }

  private writeLocalCredentials(records: Record<string, LocalCredentialRecord>): void {
    if (!isDemoIsolatedMode() || typeof localStorage === 'undefined') {
      return;
    }
    localStorage.setItem(LOCAL_CREDENTIALS_STORAGE_KEY, JSON.stringify(records));
  }

  private resolveLocalAccountByIdentifier(identificador: string): {
    accountKey: string;
    rol: UserRole;
    nombre: string;
    identificadorPrincipal: string;
    activo: boolean;
    userPayload: NonNullable<AuthSession['user']>;
    auditAction: string;
    auditDetail: string;
  } | null {
    const cleanId = (identificador || '').trim();
    const lower = cleanId.toLowerCase();
    if (!lower) return null;

    // 1. Cuentas institucionales gestionadas (ADMIN, COORDINADOR, ADMINISTRATIVO)
    const managed = findManagedAccountByIdentifier(cleanId);
    if (managed) {
      const auditMap: Record<ManagedStaffRole, { action: string; detail: string }> = {
        ADMIN: {
          action: 'LOGIN_ADMIN_SUCCESS',
          detail: 'Acceso autenticado con credencial individual como Administrador del sistema CELEX.'
        },
        COORDINADOR: {
          action: 'LOGIN_COORDINADOR_SUCCESS',
          detail: 'Acceso autenticado con credencial individual al portal de Coordinación CELEX.'
        },
        ADMINISTRATIVO: {
          action: 'LOGIN_ADMINISTRATIVO_SUCCESS',
          detail: 'Acceso autenticado con credencial individual al portal Administrativo CELEX.'
        },
      };
      return {
        accountKey: managed.id,
        rol: managed.rol,
        nombre: managed.nombre,
        identificadorPrincipal: managed.correo,
        activo: managed.activo,
        userPayload: {
          id: managed.id,
          identificador: managed.identificador,
          nombre: managed.nombre,
          correo: managed.correo,
          telefono: managed.telefono,
          rfc: managed.rfc,
          rol: managed.rol,
          tipoAspirante: 'INTERNO_IPN'
        },
        auditAction: auditMap[managed.rol].action,
        auditDetail: auditMap[managed.rol].detail
      };
    }

    // 2. Docentes de Lenguas Extranjeras (coincidencia exacta por ID o correo; sin subcadenas de nombre)
    const teacher = dbRepository.getTeachers().find(
      (t) => t.id.toLowerCase() === lower || t.correo.toLowerCase() === lower
    );
    if (teacher) {
      return {
        accountKey: teacher.id,
        rol: 'DOCENTE',
        nombre: teacher.nombreCompleto,
        identificadorPrincipal: teacher.correo,
        activo: teacher.activo !== false && !isLocalAccountDisabled(teacher.id),
        userPayload: {
          id: teacher.id,
          identificador: teacher.correo,
          nombre: teacher.nombreCompleto,
          correo: teacher.correo,
          rol: 'DOCENTE',
          teacherId: teacher.id,
          especialidad: teacher.especialidad,
          certificaciones: teacher.certificaciones,
          avatarUrl: teacher.avatarUrl
        },
        auditAction: 'LOGIN_DOCENTE_SUCCESS',
        auditDetail: 'Inicio de sesión con credencial individual en el portal docente CELEX.'
      };
    }

    // 3. Alumnos / Aspirantes (coincidencia exacta por boleta, RFC, CURP o correo)
    const student = dbRepository.getStudents().find(
      (s) =>
        s.boleta.toLowerCase() === lower ||
        (s.rfc && s.rfc.toLowerCase() === lower) ||
        (s.curp && s.curp.toLowerCase() === lower) ||
        s.correo.toLowerCase() === lower
    );
    if (student) {
      return {
        accountKey: student.id,
        rol: 'ALUMNO',
        nombre: student.nombreCompleto,
        identificadorPrincipal: student.boleta,
        activo: !isLocalAccountDisabled(student.id),
        userPayload: {
          id: student.id,
          identificador: student.boleta,
          boleta: student.boleta,
          rfc: student.rfc,
          curp: student.curp,
          nombre: student.nombreCompleto,
          correo: student.correo,
          telefono: student.telefono,
          rol: 'ALUMNO',
          tipoAspirante: student.tipoAspirante,
          carrera: student.carrera,
          unidadAcademica:
            student.unidadAcademica ||
            (student.tipoAspirante === 'INTERNO_IPN' ? 'UPIICSA' : 'CELEX UPIICSA'),
          semestre: student.semestre,
          turno: student.turno
        },
        auditAction: 'LOGIN_STUDENT_SUCCESS',
        auditDetail: `Inicio de sesión con credencial individual en el portal del alumno CELEX (${student.tipoAspirante}).`
      };
    }

    return null;
  }

  /**
   * Configura o actualiza de forma privada la contraseña individual de una cuenta local
   * en DEMO_ISOLATED, almacenando exclusivamente su hash SHA-256 con sal única por cuenta
   * e impidiendo contraseñas compartidas entre cuentas distintas.
   */
  public configureLocalCredential(
    identificador: string,
    newPassword: string,
    confirmPassword?: string
  ): { success: boolean; message: string } {
    if (!isDemoIsolatedMode()) {
      return { success: false, message: this.getBlockedDemoModeMessage() };
    }

    const account = this.resolveLocalAccountByIdentifier(identificador);
    if (!account) {
      return {
        success: false,
        message: 'No se encontró una cuenta local asociada al identificador indicado.'
      };
    }

    const pwCheck = validateNewLocalPassword(newPassword, confirmPassword);
    if (!pwCheck.valid) {
      return { success: false, message: pwCheck.error! };
    }

    const records = this.readLocalCredentials();
    for (const [existingKey, rec] of Object.entries(records)) {
      if (existingKey !== account.accountKey && hashLocalPassword(rec.salt, newPassword) === rec.hash) {
        return {
          success: false,
          message: 'No se permiten contraseñas compartidas entre cuentas distintas. Asigna una contraseña individual.'
        };
      }
    }

    const salt = generateLocalSalt(account.accountKey);
    records[account.accountKey] = {
      accountKey: account.accountKey,
      salt,
      hash: hashLocalPassword(salt, newPassword),
      updatedAt: new Date().toISOString()
    };
    this.writeLocalCredentials(records);

    return {
      success: true,
      message: `Credencial individual configurada para la cuenta ${account.identificadorPrincipal} (${account.rol}).`
    };
  }

  public hasLocalCredential(identificador: string): boolean {
    if (!isDemoIsolatedMode()) return false;
    const account = this.resolveLocalAccountByIdentifier(identificador);
    if (!account) return false;
    const records = this.readLocalCredentials();
    return Boolean(records[account.accountKey]);
  }

  public hasConfiguredCredentialForKey(accountKey: string): boolean {
    if (!isDemoIsolatedMode()) return false;
    const records = this.readLocalCredentials();
    return Boolean(records[accountKey]);
  }

  /**
   * Sincroniza únicamente los metadatos de perfil de la sesión activa cuando un ADMIN
   * actualiza su propia cuenta desde Gestión de usuarios. Jamás modifica id, rol ni contraseña.
   */
  public syncActiveSessionUserProfile(
    accountKey: string,
    patch: {
      nombre?: string;
      correo?: string;
      telefono?: string;
      rfc?: string;
      identificador?: string;
    }
  ): void {
    if (!isDemoIsolatedMode() || !this.session.isAuthenticated || !this.session.user) {
      return;
    }
    if (this.session.user.id !== accountKey) {
      return;
    }
    this.session = {
      ...this.session,
      user: {
        ...this.session.user,
        nombre: patch.nombre !== undefined ? patch.nombre : this.session.user.nombre,
        correo: patch.correo !== undefined ? patch.correo : this.session.user.correo,
        telefono: patch.telefono !== undefined ? patch.telefono : this.session.user.telefono,
        rfc: patch.rfc !== undefined ? patch.rfc : this.session.user.rfc,
        identificador:
          patch.identificador !== undefined ? patch.identificador : this.session.user.identificador,
      },
    };
    this.notify();
  }

  /**
   * Procedimiento técnico controlado de aprovisionamiento inicial (Bootstrap)
   * exclusivo de DEMO_ISOLATED. Permite inicializar de forma privada el primer
   * ADMIN, el primer COORDINADOR o el personal ADMINISTRATIVO inicial sin
   * almacenar contraseñas en texto plano ni en código fuente.
   *
   * Una vez inicializada una cuenta activa de un rol privilegiado, bloquea
   * nuevos bootstraps para ese rol y exige operar autenticado como ADMIN en
   * Gestión de usuarios.
   */
  public bootstrapInitialAccount(input: BootstrapAccountInput): {
    success: boolean;
    message: string;
    account?: LocalManagedAccount;
  } {
    if (!isDemoIsolatedMode()) {
      return { success: false, message: this.getBlockedDemoModeMessage() };
    }

    const allowedBootstrapRoles: readonly ManagedStaffRole[] = [
      'ADMIN',
      'COORDINADOR',
      'ADMINISTRATIVO',
    ];
    if (!allowedBootstrapRoles.includes(input.rol)) {
      return {
        success: false,
        message: 'El procedimiento de bootstrap inicial únicamente admite roles ADMIN, COORDINADOR o ADMINISTRATIVO.'
      };
    }

    const cleanNombre = (input.nombre || '').trim();
    if (cleanNombre.length < 3) {
      return { success: false, message: 'Ingresa un nombre válido de al menos 3 caracteres.' };
    }

    const cleanCorreo = (input.correo || '').trim().toLowerCase();
    if (!cleanCorreo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanCorreo)) {
      return { success: false, message: 'Ingresa un correo electrónico ficticio válido.' };
    }

    const cleanIdentificador = (input.identificador || cleanCorreo).trim().toLowerCase();
    const confirmPw = input.confirmPassword !== undefined ? input.confirmPassword : input.password;
    const pwCheck = validateNewLocalPassword(input.password, confirmPw);
    if (!pwCheck.valid) {
      return { success: false, message: pwCheck.error! };
    }

    const records = this.readLocalCredentials();
    const managedAccounts = readLocalManagedAccounts();

    // Verificar si ya existe al menos una cuenta activa con credencial configurada para este rol
    const alreadyConfiguredForRole = managedAccounts.some(
      (acc) => acc.rol === input.rol && acc.activo && Boolean(records[acc.id])
    );
    if (alreadyConfiguredForRole) {
      return {
        success: false,
        message: `Ya existe una cuenta activa de rol ${input.rol} inicializada en este entorno. Inicia sesión como ADMIN y utiliza la sección interna Gestión de usuarios.`
      };
    }

    // Buscar si coincide con una cuenta base sin configurar del mismo rol
    const existingByCorreo = findManagedAccountByIdentifier(cleanCorreo);
    const existingById = findManagedAccountByIdentifier(cleanIdentificador);
    const matchedManaged = existingByCorreo || existingById;

    if (matchedManaged && matchedManaged.rol !== input.rol) {
      return {
        success: false,
        message: 'El correo o identificador indicado ya pertenece a otra cuenta de distinto rol.'
      };
    }

    if (!matchedManaged) {
      const collidesTeacher = dbRepository
        .getTeachers()
        .some((t) => t.correo.toLowerCase() === cleanCorreo || t.id.toLowerCase() === cleanIdentificador);
      const collidesStudent = dbRepository
        .getStudents()
        .some(
          (s) =>
            s.correo.toLowerCase() === cleanCorreo ||
            s.boleta.toLowerCase() === cleanIdentificador ||
            (s.rfc && s.rfc.toLowerCase() === cleanIdentificador)
        );
      if (collidesTeacher || collidesStudent) {
        return {
          success: false,
          message: 'El correo o identificador indicado ya está registrado en el sistema.'
        };
      }
    }

    const nowIso = new Date().toISOString();
    const targetAccount: LocalManagedAccount = matchedManaged
      ? {
          ...matchedManaged,
          nombre: cleanNombre,
          activo: true,
          actualizadoEn: nowIso,
        }
      : {
          id: `${input.rol.toLowerCase()}-boot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          rol: input.rol,
          nombre: cleanNombre,
          correo: cleanCorreo,
          identificador: cleanIdentificador,
          aliases: cleanIdentificador !== cleanCorreo ? [cleanIdentificador, cleanCorreo] : [cleanCorreo],
          activo: true,
          origen: 'BOOTSTRAP_LOCAL',
          creadoEn: nowIso,
          actualizadoEn: nowIso,
          creadoPor: 'BOOTSTRAP_TECNICO_LOCAL',
        };

    // Impedir contraseñas compartidas con cualquier otra cuenta configurada
    for (const [existingKey, rec] of Object.entries(records)) {
      if (existingKey !== targetAccount.id && hashLocalPassword(rec.salt, input.password) === rec.hash) {
        return {
          success: false,
          message: 'No se permiten contraseñas compartidas entre cuentas distintas. Asigna una contraseña individual.'
        };
      }
    }

    upsertLocalManagedAccount(targetAccount);

    const salt = generateLocalSalt(targetAccount.id);
    records[targetAccount.id] = {
      accountKey: targetAccount.id,
      salt,
      hash: hashLocalPassword(salt, input.password),
      updatedAt: nowIso
    };
    this.writeLocalCredentials(records);

    dbRepository.addAuditLog({
      usuario: 'BOOTSTRAP_TECNICO_LOCAL',
      rol: 'ADMIN',
      accion: 'BOOTSTRAP_CUENTA_INICIAL',
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: `Aprovisionamiento inicial controlado completado para ${targetAccount.nombre} (${targetAccount.correo}) con rol ${targetAccount.rol}.`,
      modulo: 'CELEX',
      nivelSeguridad: 'SUCCESS'
    });

    return {
      success: true,
      message: `Cuenta inicial ${targetAccount.rol} configurada correctamente (${targetAccount.correo}).`,
      account: targetAccount
    };
  }

  public getBootstrapStatus(): BootstrapStatusSummary {
    if (!isDemoIsolatedMode()) {
      return {
        hasConfiguredAdmin: false,
        hasConfiguredCoordinator: false,
        hasConfiguredAdministrative: false,
        activeAdmins: 0,
        activeCoordinators: 0,
        activeAdministrative: 0,
      };
    }
    const managed = readLocalManagedAccounts();
    const records = this.readLocalCredentials();
    const activeAdmins = managed.filter((a) => a.rol === 'ADMIN' && a.activo);
    const activeCoordinators = managed.filter((a) => a.rol === 'COORDINADOR' && a.activo);
    const activeAdministrative = managed.filter((a) => a.rol === 'ADMINISTRATIVO' && a.activo);

    return {
      hasConfiguredAdmin: activeAdmins.some((a) => Boolean(records[a.id])),
      hasConfiguredCoordinator: activeCoordinators.some((a) => Boolean(records[a.id])),
      hasConfiguredAdministrative: activeAdministrative.some((a) => Boolean(records[a.id])),
      activeAdmins: activeAdmins.length,
      activeCoordinators: activeCoordinators.length,
      activeAdministrative: activeAdministrative.length,
    };
  }

  public listLocalAccountSummary(): LocalAccountSummary[] {
    if (!isDemoIsolatedMode()) return [];
    const records = this.readLocalCredentials();
    const list: LocalAccountSummary[] = [];

    for (const acc of readLocalManagedAccounts()) {
      list.push({
        accountKey: acc.id,
        rol: acc.rol,
        nombre: acc.nombre,
        identificadorPrincipal: acc.correo,
        activo: acc.activo,
        hasConfiguredPassword: Boolean(records[acc.id])
      });
    }

    for (const t of dbRepository.getTeachers()) {
      list.push({
        accountKey: t.id,
        rol: 'DOCENTE',
        nombre: t.nombreCompleto,
        identificadorPrincipal: t.correo,
        activo: t.activo !== false && !isLocalAccountDisabled(t.id),
        hasConfiguredPassword: Boolean(records[t.id])
      });
    }

    for (const s of dbRepository.getStudents()) {
      list.push({
        accountKey: s.id,
        rol: 'ALUMNO',
        nombre: s.nombreCompleto,
        identificadorPrincipal: s.boleta,
        activo: !isLocalAccountDisabled(s.id),
        hasConfiguredPassword: Boolean(records[s.id])
      });
    }

    return list;
  }

  // Enumeración previa de rol deshabilitada para evitar fuga de cuentas existentes (P0 Tramo A)
  public detectRoleFromIdentifier(_identificador: string): 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR' | null {
    return null;
  }

  // -------------------------------------------------------------------------
  // LOGIN DE USUARIO CON VERIFICACIÓN ESTRICTA DE CREDENCIALES INDIVIDUALES
  // Y VALIDACIÓN CONTEXTUAL POR PORTAL (P0 — TRAMO A.3)
  // -------------------------------------------------------------------------
  public login(
    identificador: string,
    password?: string,
    options?: { portalContext?: AuthPortalContext }
  ): { success: boolean; message: string; session?: AuthSession } {
    // Barrera estricta de modo (B.3.3): jamás autenticar con lógica demo fuera de DEMO_ISOLATED
    if (!isDemoIsolatedMode()) {
      return {
        success: false,
        message: this.getBlockedDemoModeMessage()
      };
    }

    const portalContext = options?.portalContext;
    if (portalContext !== undefined && !isValidAuthPortalContext(portalContext)) {
      return {
        success: false,
        message: GENERIC_CONTEXTUAL_AUTH_ERROR_MSG
      };
    }

    const genericErrorMsg = portalContext
      ? GENERIC_CONTEXTUAL_AUTH_ERROR_MSG
      : GENERIC_INVALID_CREDENTIALS_MSG;

    const cleanId = (identificador || '').trim();
    const rawPassword = typeof password === 'string' ? password : '';

    if (!cleanId || rawPassword.trim().length === 0) {
      return {
        success: false,
        message: 'Debes ingresar tu identificador y contraseña.'
      };
    }

    layerLogger.addLog(
      'CAPA_2_NEGOCIO',
      'AUTH_LOGIN_REQUEST',
      'Solicitud de inicio de sesión recibida.'
    );

    const account = this.resolveLocalAccountByIdentifier(cleanId);
    if (!account) {
      return {
        success: false,
        message: genericErrorMsg
      };
    }

    // Validación contextual por portal ANTES de exponer estado de cuenta o establecer sesión:
    // jamás revela el rol real ni redirige hacia otro portal si no corresponde.
    if (portalContext && !isRoleAllowedForAuthContext(account.rol, portalContext)) {
      dbRepository.addAuditLog({
        usuario: 'ACCESO_CONTEXTUAL_RECHAZADO',
        rol: 'ALUMNO',
        accion: 'LOGIN_CONTEXTO_PORTAL_RECHAZADO',
        ipOrigen: 'LOCAL_DEMO_SIN_IP',
        detalles: `Intento de acceso rechazado en el contexto de portal "${portalContext}" por no corresponder al perfil autorizado.`,
        modulo: 'CELEX',
        nivelSeguridad: 'WARNING'
      });
      return {
        success: false,
        message: GENERIC_CONTEXTUAL_AUTH_ERROR_MSG
      };
    }

    if (!account.activo) {
      dbRepository.addAuditLog({
        usuario: `${account.nombre} (${account.identificadorPrincipal})`,
        rol: account.rol,
        accion: 'LOGIN_CUENTA_INACTIVA_BLOQUEADO',
        ipOrigen: 'LOCAL_DEMO_SIN_IP',
        detalles: `Intento de inicio de sesión bloqueado porque la cuenta ${account.identificadorPrincipal} se encuentra inactiva.`,
        modulo: 'CELEX',
        nivelSeguridad: 'WARNING'
      });
      return {
        success: false,
        message: 'Esta cuenta se encuentra inactiva. Contacta al administrador del sistema CELEX.'
      };
    }

    const records = this.readLocalCredentials();
    const credentialRecord = records[account.accountKey];
    if (!credentialRecord) {
      return {
        success: false,
        message: UNCONFIGURED_LOCAL_CREDENTIAL_MSG
      };
    }

    const computedHash = hashLocalPassword(credentialRecord.salt, rawPassword);
    if (computedHash !== credentialRecord.hash) {
      return {
        success: false,
        message: genericErrorMsg
      };
    }

    this.lastActivityTime = Date.now();
    this.createdAtTime = Date.now();
    this.clearExpiredNotice();

    this.session = {
      user: account.userPayload,
      authMode: 'DEMO_ISOLATED',
      isAuthenticated: true
    };

    dbRepository.addAuditLog({
      usuario: `${account.nombre} (${account.identificadorPrincipal})`,
      rol: account.rol,
      accion: account.auditAction,
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: account.auditDetail,
      modulo: 'CELEX',
      nivelSeguridad: 'INFO'
    });

    this.notify();
    return {
      success: true,
      message: `Bienvenido(a), ${account.nombre}`,
      session: this.session
    };
  }

  // -------------------------------------------------------------------------
  // AUTORREGISTRO DE ALUMNO INTERNO / EXTERNO (ROL FIJO: ALUMNO)
  // -------------------------------------------------------------------------
  public registerStudent(data: {
    tipoAspirante: TipoAspirante;
    boleta?: string;
    rfc: string;
    curp?: string;
    nombreCompleto: string;
    correo: string;
    telefono: string;
    carrera: CareerUPIICSA;
    semestre?: number | null;
    turno?: TurnoType | '';
    esEgresado?: boolean;
    password?: string;
    confirmPassword?: string;
  }): { success: boolean; message: string; student?: Student } {
    if (!isDemoIsolatedMode()) {
      return {
        success: false,
        message: this.getBlockedDemoModeMessage()
      };
    }

    const pwCheck = validateNewLocalPassword(data.password || '', data.confirmPassword);
    if (!pwCheck.valid) {
      return { success: false, message: pwCheck.error! };
    }

    if (data.tipoAspirante === 'INTERNO_IPN') {
      const boletaValidation = this.validateBoleta(data.boleta || '');
      if (!boletaValidation.valid) {
        return { success: false, message: boletaValidation.error! };
      }
    }

    const rfcValidation = this.validateRfc(data.rfc);
    if (!rfcValidation.valid) {
      return { success: false, message: rfcValidation.error! };
    }

    const cleanEmail = (data.correo || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { success: false, message: 'Ingresa un correo electrónico válido.' };
    }

    const cleanPhone = (data.telefono || '').trim();
    if (cleanPhone.replace(/\D/g, '').length < 10) {
      return { success: false, message: 'El teléfono móvil debe contener al menos 10 dígitos.' };
    }

    const cleanNombre = (data.nombreCompleto || '').trim();
    if (cleanNombre.length < 3) {
      return { success: false, message: 'Ingresa tu nombre completo.' };
    }

    const academicValidation = validateStudentAcademicRegistration({
      tipoAspirante: data.tipoAspirante,
      semestre: data.semestre,
      esEgresado: data.esEgresado === true,
      turno: data.turno,
    });
    if (!academicValidation.ok) {
      return { success: false, message: academicValidation.error };
    }

    const cleanBoleta = data.tipoAspirante === 'INTERNO_IPN'
      ? (data.boleta || '').trim()
      : `EXT-${data.rfc.trim().toUpperCase().substring(0, 10)}`;

    const existing = dbRepository.getStudents().find(s =>
      s.boleta.toLowerCase() === cleanBoleta.toLowerCase() ||
      (s.rfc && s.rfc.toUpperCase() === data.rfc.trim().toUpperCase()) ||
      s.correo.toLowerCase() === cleanEmail
    );
    if (existing) {
      return { success: false, message: 'Ya existe un usuario registrado con esa Boleta, RFC o correo electrónico.' };
    }

    // Impedir contraseñas compartidas con otras cuentas locales existentes
    const existingCredentials = this.readLocalCredentials();
    for (const rec of Object.values(existingCredentials)) {
      if (hashLocalPassword(rec.salt, data.password!) === rec.hash) {
        return {
          success: false,
          message: 'Elige una contraseña individual distinta a las ya utilizadas en el sistema.'
        };
      }
    }

    const newStudent: Student = {
      id: `alu-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      boleta: cleanBoleta,
      rfc: data.rfc.trim().toUpperCase(),
      curp: data.curp ? data.curp.trim().toUpperCase() : undefined,
      nombreCompleto: cleanNombre,
      correo: cleanEmail,
      telefono: cleanPhone,
      tipoAspirante: data.tipoAspirante,
      carrera: data.carrera,
      unidadAcademica: data.tipoAspirante === 'INTERNO_IPN' ? 'UPIICSA' : 'CELEX UPIICSA',
      semestre: academicValidation.data.semestre ?? undefined,
      turno: academicValidation.data.turno,
      estadoAdministrativo: academicValidation.data.initialAdminStatus,
      nivelesAcreditados: [],
      creditosAcumulados: 0,
      fechaRegistro: new Date().toISOString().split('T')[0]
    };

    dbRepository.saveStudent(newStudent);

    // Guardar únicamente hash con sal (jamás contraseña en texto plano ni dentro de Student)
    const salt = generateLocalSalt(newStudent.id);
    existingCredentials[newStudent.id] = {
      accountKey: newStudent.id,
      salt,
      hash: hashLocalPassword(salt, data.password!),
      updatedAt: new Date().toISOString()
    };
    this.writeLocalCredentials(existingCredentials);

    this.session = {
      user: {
        id: newStudent.id,
        identificador: newStudent.boleta,
        boleta: newStudent.boleta,
        rfc: newStudent.rfc,
        curp: newStudent.curp,
        nombre: newStudent.nombreCompleto,
        correo: newStudent.correo,
        telefono: newStudent.telefono,
        rol: 'ALUMNO',
        tipoAspirante: newStudent.tipoAspirante,
        carrera: newStudent.carrera,
        unidadAcademica: newStudent.unidadAcademica,
        semestre: newStudent.semestre,
        turno: newStudent.turno
      },
      authMode: 'DEMO_ISOLATED',
      isAuthenticated: true
    };

    dbRepository.addAuditLog({
      usuario: `${newStudent.nombreCompleto} (${newStudent.boleta})`,
      rol: 'ALUMNO',
      accion: 'REGISTRO_NUEVO_ASPIRANTE',
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: `Nuevo aspirante ${data.tipoAspirante} registrado con credencial individual.`,
      modulo: 'CELEX',
      nivelSeguridad: 'SUCCESS'
    });

    this.lastActivityTime = Date.now();
    this.createdAtTime = Date.now();
    this.clearExpiredNotice();
    this.notify();
    return { success: true, message: 'Registro institucional completado exitosamente.', student: newStudent };
  }

  // -------------------------------------------------------------------------
  // ACCESOS DIRECTOS DEMOSTRATIVOS DESHABILITADOS (P0 — TRAMO A)
  // -------------------------------------------------------------------------
  public quickDemoLogin(
    _role: 'ALUMNO_INTERNO' | 'ALUMNO_EXTERNO' | 'ADMIN' | 'ALUMNO' | 'DOCENTE' | 'DOCENTE_VANCE' | 'DOCENTE_WEBER' | 'ALUMNO_AVILA' | 'ADMINISTRATIVO' | 'COORDINADOR'
  ): { success: false; message: string } {
    return {
      success: false,
      message: 'Los accesos directos demostrativos están deshabilitados. Inicia sesión con tus credenciales individuales.'
    };
  }

  // -------------------------------------------------------------------------
  // GESTIÓN DE PERFIL DEL ALUMNO (AUTORIZACIÓN Y PERSISTENCIA CONTROLADA)
  // -------------------------------------------------------------------------
  public getStudentProfile(identifierOrId: string): { success: boolean; student?: Student; error?: string } {
    if (!isDemoIsolatedMode()) {
      return { success: false, error: this.getBlockedDemoModeMessage() };
    }
    if (!this.session.isAuthenticated || !this.session.user) {
      return { success: false, error: 'Sesión no iniciada o expirada.' };
    }

    const currentUser = this.session.user;
    const cleanId = identifierOrId.trim().toLowerCase();

    // Regla de Autorización: un alumno sólo puede consultar su propia información
    if (currentUser.rol === 'ALUMNO') {
      const isSelf =
        currentUser.id.toLowerCase() === cleanId ||
        currentUser.identificador.toLowerCase() === cleanId ||
        (currentUser.rfc && currentUser.rfc.toLowerCase() === cleanId);

      if (!isSelf) {
        return { success: false, error: 'Acceso no autorizado al perfil solicitado.' };
      }
    }

    const student = dbRepository.getStudentById(identifierOrId) || dbRepository.getStudentByBoleta(identifierOrId);
    if (!student) {
      return { success: false, error: 'Registro de alumno no encontrado en el sistema.' };
    }

    return { success: true, student };
  }

  public updateStudentContact(
    studentId: string,
    data: { correo: string; telefono: string }
  ): { success: boolean; message: string; student?: Student } {
    if (!isDemoIsolatedMode()) {
      return { success: false, message: this.getBlockedDemoModeMessage() };
    }
    // 1. Control de autorización: Verificar sesión válida
    if (!this.session.isAuthenticated || !this.session.user) {
      return { success: false, message: 'Acceso no autorizado: Se requiere una sesión activa.' };
    }

    const currentUser = this.session.user;

    // 2. Control de autorización estricto: El alumno SOLO puede modificar su propio perfil
    if (currentUser.rol === 'ALUMNO') {
      const isOwner =



        currentUser.id === studentId ||
        currentUser.identificador.toLowerCase() === studentId.toLowerCase() ||
        (currentUser.rfc && currentUser.rfc.toLowerCase() === studentId.toLowerCase());

      if (!isOwner) {
        return { success: false, message: 'Violación de seguridad: No tienes autorización para modificar la información de otro alumno.' };
      }
    }

    // 3. Validaciones de formato
    const cleanEmail = data.correo.trim().toLowerCase();
    const cleanPhone = data.telefono.trim();

    if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      return { success: false, message: 'Ingresa un correo electrónico válido (ej. usuario@dominio.com).' };
    }

    const phoneDigits = cleanPhone.replace(/\D/g, '');
    if (phoneDigits.length < 10) {
      return { success: false, message: 'El número de teléfono móvil debe contener al menos 10 dígitos.' };
    }

    // 4. Buscar estudiante en la base de datos
    const student = dbRepository.getStudentById(studentId) || dbRepository.getStudentByBoleta(studentId);
    if (!student) {
      return { success: false, message: 'No se encontró el registro del alumno en la base de datos.' };
    }

    // 5. Modificar exclusivamente datos de contacto (datos institucionales permanecen inmutables)
    student.correo = cleanEmail;
    student.telefono = cleanPhone;

    // 6. Guardar en repositorio (persiste en localStorage y sincroniza con Supabase)
    const saved = dbRepository.saveStudent(student);

    // 7. Sincronizar sesión activa si corresponde al usuario conectado
    if (currentUser.id === student.id || currentUser.identificador.toLowerCase() === student.boleta.toLowerCase()) {
      this.session.user.correo = cleanEmail;
      this.session.user.telefono = cleanPhone;
      this.notify();
    }

    // 8. Registro de auditoría institucional
    dbRepository.addAuditLog({
      usuario: `${student.nombreCompleto} (${student.boleta})`,
      rol: 'ALUMNO',
      accion: 'UPDATE_CONTACT_INFO',
      ipOrigen: '148.204.67.12 (Portal Alumno SISAE)',
      detalles: `Actualización de contacto exitosa: correo=${cleanEmail}, tel=${cleanPhone}`,
      modulo: 'CELEX',
      nivelSeguridad: 'SUCCESS'
    });

    return {
      success: true,
      message: 'Información de contacto actualizada exitosamente.',
      student: saved
    };
  }

  public logout(reason: 'MANUAL' | 'INACTIVITY' | 'UNAUTHORIZED' = 'MANUAL') {
    const prevUser = this.session.user?.nombre || 'Usuario';
    const prevRole = this.session.user?.rol || 'ALUMNO';
    this.session = { user: null, isAuthenticated: false };
    this.lastActivityTime = 0;
    this.createdAtTime = 0;

    if (!isDemoIsolatedMode()) {
      this.listeners.forEach(l => l(this.session));
      return;
    }

    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      localStorage.removeItem(NAV_STORAGE_KEY);
    } catch {
      // Ignorar restricciones en sandbox
    }

    dbRepository.addAuditLog({
      usuario: prevUser,
      rol: prevRole,
      accion: reason === 'INACTIVITY' ? 'LOGOUT_INACTIVIDAD' : 'LOGOUT',
      ipOrigen: '148.204.67.12',
      detalles: reason === 'INACTIVITY'
        ? `Cierre de sesión automático por inactividad prolongada (${Math.round(this.inactivityTimeoutMs / 60000)} minutos).`
        : 'Cierre de sesión voluntario en SISAE-CELEX.',
      modulo: 'CELEX',
      nivelSeguridad: 'INFO'
    });

    // Notificar a todos los suscriptores
    this.listeners.forEach(l => l(this.session));
  }
}

export const authService = new AuthService();

// Utilidad privada exclusiva de DEMO_ISOLATED para bootstrap inicial controlado y
// configuración/recuperación de contraseñas individuales en el navegador local,
// sin incluir contraseñas en código fuente ni en la interfaz pública.
if (typeof window !== 'undefined' && isDemoIsolatedMode()) {
  (window as unknown as Record<string, unknown>).__SISAE_LOCAL_AUTH_SETUP__ = Object.freeze({
    bootstrapAccount: (input: BootstrapAccountInput) =>
      authService.bootstrapInitialAccount(input),
    setAccountPassword: (identificador: string, password: string) =>
      authService.configureLocalCredential(identificador, password, password),
    listAccounts: () => authService.listLocalAccountSummary(),
    getBootstrapStatus: () => authService.getBootstrapStatus(),
  });
}
