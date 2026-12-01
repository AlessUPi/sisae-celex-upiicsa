
// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: LÓGICA DE NEGOCIO - AUTENTICACIÓN Y ROLES (AUTH SERVICE)
// ============================================================================

import { dbRepository } from '../layer3_data/dbRepository';
import { layerLogger } from './layerLogger';
import type { 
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
    this.restoreSession();
    this.initCrossTabSync();
  }

  /**
   * Sincronización en tiempo real entre pestañas del navegador (storage event).
   * Si otra pestaña cierra sesión o renueva actividad, esta pestaña se sincroniza inmediatamente.
   */
  private initCrossTabSync() {
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (event: StorageEvent) => {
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
   * Si la sesión ha superado los 10 minutos sin actividad, se invalida de inmediato.
   */
  private restoreSession() {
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
  // DETECCIÓN AUTOMÁTICA INTELIGENTE DE ROL MEDIANTE CREDENCIALES
  // Permite un punto único de acceso redirigiendo a los 4 portales
  // -------------------------------------------------------------------------
  public detectRoleFromIdentifier(identificador: string): 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR' | null {
    const cleanId = (identificador || '').trim().toLowerCase();
    if (!cleanId) return null;

    // 1. Coordinador General / UDI
    if (['admin', 'coordinador', 'udi', 'udi.celex.upiicsa@ipn.mx', 'mario.bizarro@ipn.mx', 'coord'].includes(cleanId) || cleanId.includes('coord')) {
      return 'COORDINADOR';
    }

    // 2. Personal Administrativo / Control Escolar / Ventanilla
    if (['ventanilla', 'administrativo', 'escolar', 'servicios.escolares', 'patricia.morales@ipn.mx', 'ventanilla.celex@ipn.mx', 'admin_ventanilla'].includes(cleanId) || cleanId.includes('ventanilla') || cleanId.includes('adminis')) {
      return 'ADMINISTRATIVO';
    }

    // 3. Docentes de Lenguas Extranjeras
    const isTeacher = dbRepository.getTeachers().some(
      t => t.id.toLowerCase() === cleanId ||
           t.correo.toLowerCase() === cleanId ||
           t.nombreCompleto.toLowerCase().includes(cleanId)
    );
    if (isTeacher || cleanId.startsWith('prof-') || (cleanId.includes('@ipn.mx') && !cleanId.includes('alumno') && !cleanId.includes('udi'))) {
      return 'DOCENTE';
    }

    // 4. Alumnos y Aspirantes
    const isStudent = dbRepository.getStudents().some(
      s => s.boleta.toLowerCase() === cleanId ||
           (s.rfc && s.rfc.toLowerCase() === cleanId) ||
           (s.curp && s.curp.toLowerCase() === cleanId) ||
           s.correo.toLowerCase() === cleanId
    );
    if (isStudent || /^\d{10}$/.test(cleanId) || cleanId.startsWith('ext-') || cleanId.includes('@alumno.ipn.mx')) {
      return 'ALUMNO';
    }

    return null;
  }

  // -------------------------------------------------------------------------
  // LOGIN DE USUARIO (ALUMNO O ADMINISTRADOR UDI)
  // -------------------------------------------------------------------------
  public login(identificador: string, password?: string): { success: boolean; message: string; session?: AuthSession } {
    const cleanId = identificador.trim();
    this.lastActivityTime = Date.now();
    this.createdAtTime = Date.now();
    this.clearExpiredNotice();

    layerLogger.addLog(
      'CAPA_2_NEGOCIO',
      'AUTH_LOGIN_REQUEST',
      `Intento de autenticación para identificador: ${cleanId}`,
      { identificador: cleanId }
    );

    // 1. Caso Administrador / Coordinador UDI - CELEX UPIICSA
    if (cleanId.toLowerCase() === 'admin' || cleanId.toLowerCase() === 'coordinador' || cleanId.toLowerCase() === 'udi' || cleanId.toLowerCase() === 'mario.bizarro@ipn.mx') {
      if (!password || password === 'admin123' || password === 'admin' || password === 'ipn12345') {
        this.session = {
          user: {
            id: 'coord-udi-celex-01',
            identificador: 'coordinador',
            nombre: 'Ing. Mario Bizarro Moreno',
            correo: 'udi.celex.upiicsa@ipn.mx',
            rol: 'COORDINADOR',
            tipoAspirante: 'INTERNO_IPN'
          },
          token: `jwt-sisae-coord-${Date.now()}`,
          isAuthenticated: true
        };

        dbRepository.addAuditLog({
          usuario: 'Ing. Mario Bizarro Moreno (Coordinador UDI - CELEX)',
          rol: 'COORDINADOR',
          accion: 'LOGIN_COORDINADOR_SUCCESS',
          ipOrigen: '148.204.64.2 (UDI Nodo Central)',
          detalles: 'Acceso autenticado al portal de Coordinación General del módulo CELEX.',
          modulo: 'CELEX',
          nivelSeguridad: 'SUCCESS'
        });

        this.notify();
        return { success: true, message: 'Bienvenido al Portal del Coordinador General CELEX', session: this.session };
      } else {
        return { success: false, message: 'Contraseña de coordinador incorrecta (Usa "admin123").' };
      }
    }

    // 2. Caso Personal Administrativo / Control Escolar / Ventanilla
    if (cleanId.toLowerCase() === 'ventanilla' || cleanId.toLowerCase() === 'administrativo' || cleanId.toLowerCase() === 'escolar' || cleanId.toLowerCase() === 'patricia.morales@ipn.mx' || cleanId.toLowerCase() === 'ventanilla.celex@ipn.mx') {
      if (!password || password === 'admin123' || password === 'admin' || password === 'ventanilla123' || password === 'ipn12345') {
        this.session = {
          user: {
            id: 'admin-ventanilla-01',
            identificador: 'ventanilla',
            nombre: 'Lic. Patricia Morales Estrada',
            correo: 'ventanilla.celex@ipn.mx',
            rol: 'ADMINISTRATIVO',
            tipoAspirante: 'INTERNO_IPN'
          },
          token: `jwt-sisae-admin-${Date.now()}`,
          isAuthenticated: true
        };

        dbRepository.addAuditLog({
          usuario: 'Lic. Patricia Morales Estrada (Ventanilla Escolar)',
          rol: 'ADMINISTRATIVO',
          accion: 'LOGIN_ADMINISTRATIVO_SUCCESS',
          ipOrigen: '148.204.67.5 (Ventanilla CELEX Edificio A)',
          detalles: 'Acceso autenticado al portal administrativo de validación y control escolar CELEX.',
          modulo: 'CELEX',
          nivelSeguridad: 'SUCCESS'
        });

        this.notify();
        return { success: true, message: 'Bienvenido al Portal Administrativo y Control Escolar CELEX', session: this.session };
      } else {
        return { success: false, message: 'Contraseña administrativa incorrecta (Usa "admin123").' };
      }
    }

    // 2. Caso Docente / Profesor CELEX (por ID prof-01, correo @ipn.mx, o nombre)
    const teacher = dbRepository.getTeachers().find(
      t => t.id.toLowerCase() === cleanId.toLowerCase() ||
           t.correo.toLowerCase() === cleanId.toLowerCase() ||
           t.nombreCompleto.toLowerCase().includes(cleanId.toLowerCase())
    );

    if (teacher) {
      if (!password || password === 'docente123' || password === teacher.password || password === 'admin' || password === 'ipn12345') {
        this.session = {
          user: {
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
          token: `jwt-sisae-doc-${Date.now()}`,
          isAuthenticated: true
        };

        dbRepository.addAuditLog({
          usuario: `${teacher.nombreCompleto} (Docente CELEX)`,
          rol: 'DOCENTE',
          accion: 'LOGIN_DOCENTE_SUCCESS',
          ipOrigen: '148.204.64.18 (Red Académica CELEX)',
          detalles: `Inicio de sesión exitoso en el portal docente de calificaciones ordinarias CELEX.`,
          modulo: 'CELEX',
          nivelSeguridad: 'SUCCESS'
        });

        this.notify();
        return { success: true, message: `Bienvenido(a) Prof(a). ${teacher.nombreCompleto}`, session: this.session };
      } else {
        return { success: false, message: 'Contraseña de docente incorrecta (Usa "docente123").' };
      }
    }

    // 3. Caso Alumno / Aspirante (por Boleta o por RFC o CURP o Correo)
    const student = dbRepository.getStudents().find(
      s => s.boleta.toLowerCase() === cleanId.toLowerCase() ||
           (cleanId === '2022601144' && s.boleta === '2022600790') ||
           (cleanId === '2022600790' && s.boleta === '2022601144') ||
           (s.rfc && s.rfc.toLowerCase() === cleanId.toLowerCase()) ||
           (s.curp && s.curp.toLowerCase() === cleanId.toLowerCase()) ||
           s.correo.toLowerCase() === cleanId.toLowerCase()
    );

    if (student) {
      this.session = {
        user: {
          id: student.id,
          identificador: student.boleta,
          rfc: student.rfc,
          curp: student.curp,
          nombre: student.nombreCompleto,
          correo: student.correo,
          telefono: student.telefono,
          rol: 'ALUMNO',
          tipoAspirante: student.tipoAspirante,
          carrera: student.carrera,
          unidadAcademica: student.unidadAcademica || (student.tipoAspirante === 'INTERNO_IPN' ? 'UPIICSA' : 'CELEX UPIICSA'),
          semestre: student.semestre,
          turno: student.turno
        },
        token: `jwt-sisae-std-${Date.now()}`,
        isAuthenticated: true
      };

      dbRepository.addAuditLog({
        usuario: `${student.nombreCompleto} (${student.boleta})`,
        rol: 'ALUMNO',
        accion: 'LOGIN_STUDENT_SUCCESS',
        ipOrigen: '148.204.67.12 (Red UPIICSA)',
        detalles: `Inicio de sesión exitoso en el portal del alumno CELEX (${student.tipoAspirante}).`,
        modulo: 'CELEX',
        nivelSeguridad: 'INFO'
      });

      this.notify();
      return { success: true, message: `Bienvenido(a), ${student.nombreCompleto}`, session: this.session };
    }

    return {
      success: false,
      message: 'No se encontró ningún alumno con esa Boleta, RFC o Correo. Si es tu primera vez, puedes registrarte o utilizar un acceso rápido de prueba.'
    };
  }

  // -------------------------------------------------------------------------
  // REGISTRO DE NUEVO ALUMNO / ASPIRANTE (CON RFC)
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
    semestre?: number;
    turno: TurnoType;
    password?: string;
  }): { success: boolean; message: string; student?: Student } {
    if (data.tipoAspirante === 'INTERNO_IPN' && data.boleta) {
      const boletaValidation = this.validateBoleta(data.boleta);
      if (!boletaValidation.valid) {
        return { success: false, message: boletaValidation.error! };
      }
    }

    const rfcValidation = this.validateRfc(data.rfc);
    if (!rfcValidation.valid) {
      return { success: false, message: rfcValidation.error! };
    }

    const cleanBoleta = data.tipoAspirante === 'INTERNO_IPN' 
      ? (data.boleta || '').trim() 
      : `EXT-${data.rfc.trim().toUpperCase().substring(0, 10)}`;

    const existing = dbRepository.getStudents().find(s => 
      s.boleta.toLowerCase() === cleanBoleta.toLowerCase() ||
      (s.rfc && s.rfc.toUpperCase() === data.rfc.trim().toUpperCase())
    );
    if (existing) {
      return { success: false, message: 'Ya existe un usuario registrado con esa Boleta o RFC.' };
    }

    const newStudent: Student = {
      id: `alu-${Date.now()}`,
      boleta: cleanBoleta,
      rfc: data.rfc.trim().toUpperCase(),
      curp: data.curp ? data.curp.trim().toUpperCase() : undefined,
      nombreCompleto: data.nombreCompleto.trim(),
      correo: data.correo.trim().toLowerCase(),
      telefono: data.telefono.trim(),
      tipoAspirante: data.tipoAspirante,
      carrera: data.carrera,
      unidadAcademica: data.tipoAspirante === 'INTERNO_IPN' ? 'UPIICSA' : 'CELEX UPIICSA',
      semestre: data.semestre || 1,
      turno: data.turno,
      nivelesAcreditados: [],
      creditosAcumulados: 0,
      password: data.password || 'ipn12345',
      fechaRegistro: new Date().toISOString().split('T')[0]
    };

    dbRepository.saveStudent(newStudent);

    this.session = {
      user: {
        id: newStudent.id,
        identificador: newStudent.boleta,
        rfc: newStudent.rfc,
        curp: newStudent.curp,
        nombre: newStudent.nombreCompleto,
        correo: newStudent.correo,
        rol: 'ALUMNO',
        tipoAspirante: newStudent.tipoAspirante,
        carrera: newStudent.carrera,
        unidadAcademica: newStudent.unidadAcademica,
        semestre: newStudent.semestre,
        turno: newStudent.turno
      },
      token: `jwt-sisae-new-${Date.now()}`,
      isAuthenticated: true
    };

    dbRepository.addAuditLog({
      usuario: `${newStudent.nombreCompleto} (${newStudent.boleta})`,
      rol: 'ALUMNO',
      accion: 'REGISTRO_NUEVO_ASPIRANTE',
      ipOrigen: '148.204.67.12',
      detalles: `Nuevo aspirante ${data.tipoAspirante} registrado en SISAE-CELEX.`,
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
  // INICIOS RÁPIDOS PARA DEMOSTRACIÓN INSTITUCIONAL
  // -------------------------------------------------------------------------
  public quickDemoLogin(role: 'ALUMNO_INTERNO' | 'ALUMNO_EXTERNO' | 'ADMIN' | 'ALUMNO' | 'DOCENTE' | 'DOCENTE_VANCE' | 'DOCENTE_WEBER' | 'ALUMNO_AVILA' | 'ADMINISTRATIVO' | 'COORDINADOR') {
    if (role === 'COORDINADOR' || role === 'ADMIN') {
      this.login('coordinador', 'admin123');
    } else if (role === 'ADMINISTRATIVO') {
      this.login('ventanilla', 'admin123');
    } else if (role === 'DOCENTE' || role === 'DOCENTE_VANCE') {
      this.login('rvanceg@ipn.mx', 'docente123');
    } else if (role === 'DOCENTE_WEBER') {
      this.login('hweberm@ipn.mx', 'docente123');
    } else if (role === 'ALUMNO_EXTERNO') {
      this.login('ROAA980512RB1');
    } else if (role === 'ALUMNO_AVILA') {
      this.login('2022600790');
    } else {
      // Alumno interno por defecto (Daniel Hernández)
      this.login('2023600123');
    }
  }

  // -------------------------------------------------------------------------
  // GESTIÓN DE PERFIL DEL ALUMNO (AUTORIZACIÓN Y PERSISTENCIA CONTROLADA)
  // -------------------------------------------------------------------------
  public getStudentProfile(identifierOrId: string): { success: boolean; student?: Student; error?: string } {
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
