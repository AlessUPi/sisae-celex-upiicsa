
// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: LÓGICA DE NEGOCIO - AUTENTICACIÓN Y ROLES (AUTH SERVICE)
// ============================================================================

import { dbRepository } from '../layer3_data/dbRepository';
import { layerLogger } from './layerLogger';
import type { AuthSession, Student, CareerUPIICSA, TurnoType, TipoAspirante } from '../types';

const SESSION_STORAGE_KEY = 'sisae_celex_auth_session';

class AuthService {
  private session: AuthSession = {
    user: null,
    isAuthenticated: false
  };

  private listeners: ((session: AuthSession) => void)[] = [];

  constructor() {
    this.restoreSession();
  }

  private restoreSession() {
    try {
      const stored = localStorage.getItem(SESSION_STORAGE_KEY);
      if (stored) {
        this.session = JSON.parse(stored);
        layerLogger.addLog(
          'CAPA_2_NEGOCIO',
          'RESTORE_SESSION',
          `Sesión restaurada para: ${this.session.user?.nombre} (${this.session.user?.rol})`,
          { userId: this.session.user?.id },
          'SUCCESS',
          2
        );
      }
    } catch {
      this.session = { user: null, isAuthenticated: false };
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
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(this.session));
    this.listeners.forEach(l => l(this.session));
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

  public logout() {
    const prevUser = this.session.user?.nombre || 'Usuario';
    this.session = { user: null, isAuthenticated: false };
    localStorage.removeItem(SESSION_STORAGE_KEY);

    dbRepository.addAuditLog({
      usuario: prevUser,
      rol: 'ALUMNO',
      accion: 'LOGOUT',
      ipOrigen: '148.204.67.12',
      detalles: 'Cierre de sesión de usuario en SISAE-CELEX.',
      modulo: 'CELEX',
      nivelSeguridad: 'INFO'
    });

    this.notify();
  }
}

export const authService = new AuthService();
