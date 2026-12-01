// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: LÓGICA DE NEGOCIO - PRE-REGISTRO, VALIDACIÓN Y ASIGNACIÓN (ENROLLMENT SERVICE)
// ============================================================================
// Implementa el flujo de validación condicional y asignación escolar de CELEX:
// Pre-registro -> Revisión de personal UDI/CELEX -> Aprobación con asignación
// de grupo/salón/profesor O Retorno con observaciones para corrección.

import { dbRepository } from '../layer3_data/dbRepository';
import { layerLogger } from './layerLogger';
import { authService } from './authService';
import { isSameDocumentMetadata } from '../utils/documentUpload';
import { calculateCourseTemporalProgress, type CourseTemporalProgress } from '../utils/dateFormatter';
import type {
  Enrollment,
  Student,
  CelexCourse,
  PreRegistrationRequest,
  CorrectionHistoryEntry,
  TipoAspirante,
  CareerUPIICSA
} from '../types';

const ACTIVE_REQUEST_STATUSES = new Set([
  'REGISTRADA',
  'EN_REVISION',
  'REQUIERE_CORRECCION',
  'APROBADA'
]);

const FOLIO_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export type StudentCourseCategory =
  | 'EN_PROGRESO'
  | 'CONCLUIDO'
  | 'PROXIMO'
  | 'CANCELADO'
  | 'ESTADO_REGISTRADO';

export interface ClassifiedStudentCourse {
  enrollment: Enrollment;
  course?: CelexCourse;
  category: StudentCourseCategory;
  temporal: CourseTemporalProgress;
  originRequestFolio?: string;
}

class EnrollmentService {
  private activeResubmissions = new Set<string>();

  /**
   * Genera un identificador interno único para la solicitud (diferenciado del folio visible).
   */
  public generateRequestInternalId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `req-${crypto.randomUUID()}`;
    }
    const rand = Math.random().toString(36).substring(2, 10);
    return `req-${Date.now()}-${rand}`;
  }

  /**
   * Genera un folio institucional único con prefijo SISAE-CELEX y año dinámico,
   * verificando colisiones contra las solicitudes existentes.
   */
  public generateUniqueFolio(options?: {
    date?: Date;
    existingFolios?: Set<string>;
    candidateGenerator?: (attempt: number, year: number) => string;
  }): { success: boolean; folio?: string; collisionsResolved: number } {
    const targetDate = options?.date || new Date();
    const year = targetDate.getFullYear();
    const existingSet =
      options?.existingFolios ||
      new Set(
        dbRepository
          .getRequests()
          .map(r => r.folio.trim().toLowerCase())
      );

    const maxAttempts = 25;
    let collisionsResolved = 0;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const candidate = options?.candidateGenerator
        ? options.candidateGenerator(attempt, year)
        : this.buildRandomFolioCandidate(year);

      if (!candidate || !candidate.trim()) {
        continue;
      }

      const normalized = candidate.trim().toLowerCase();
      if (!existingSet.has(normalized)) {
        return { success: true, folio: candidate.trim(), collisionsResolved };
      }

      collisionsResolved++;
    }

    return { success: false, collisionsResolved };
  }

  private buildRandomFolioCandidate(year: number): string {
    const codeLength = 6;
    const chars: string[] = [];

    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(codeLength);
      crypto.getRandomValues(bytes);
      for (let i = 0; i < codeLength; i++) {
        chars.push(FOLIO_ALPHABET[bytes[i] % FOLIO_ALPHABET.length]);
      }
    } else {
      for (let i = 0; i < codeLength; i++) {
        chars.push(FOLIO_ALPHABET[Math.floor(Math.random() * FOLIO_ALPHABET.length)]);
      }
    }

    return `SISAE-CELEX-${year}-${chars.join('')}`;
  }

  private buildApplicantIdentifiers(data: {
    identificador: string;
    rfc: string;
    curp?: string;
  }): Set<string> {
    const ids = [data.identificador, data.rfc, data.curp]
      .filter((v): v is string => Boolean(v && v.trim()))
      .map(v => v.trim().toLowerCase());
    return new Set(ids);
  }

  private matchesApplicantRequest(r: PreRegistrationRequest, applicantIds: Set<string>): boolean {
    return (
      applicantIds.has((r.identificador || '').trim().toLowerCase()) ||
      applicantIds.has((r.boleta || '').trim().toLowerCase()) ||
      applicantIds.has((r.rfc || '').trim().toLowerCase()) ||
      applicantIds.has((r.curp || '').trim().toLowerCase())
    );
  }

  private matchesApplicantEnrollment(e: Enrollment, applicantIds: Set<string>): boolean {
    return (
      applicantIds.has((e.alumnoBoleta || '').trim().toLowerCase()) ||
      applicantIds.has((e.alumnoId || '').trim().toLowerCase()) ||
      applicantIds.has((e.alumnoRfc || '').trim().toLowerCase()) ||
      applicantIds.has((e.alumnoCurp || '').trim().toLowerCase())
    );
  }
  public getAllEnrollments(): Enrollment[] {
    return dbRepository.getEnrollments();
  }

  public getEnrollmentsForStudent(studentBoletaOrId: string): Enrollment[] {
    return dbRepository.getEnrollmentsByStudent(studentBoletaOrId);
  }

  public getAllRequests(): PreRegistrationRequest[] {
    return dbRepository.getRequests();
  }

  public getRequestsForStudent(identificador: string): PreRegistrationRequest[] {
    return dbRepository.getRequestsForApplicant(identificador);
  }

  // -------------------------------------------------------------------------
  // VALIDACIÓN DE TRASLAPE DE HORARIOS ENTRE CURSOS DE IDIOMAS
  // -------------------------------------------------------------------------
  public hasTimeConflict(newCourse: CelexCourse, existingEnrollments: Enrollment[]): { conflict: boolean; conflictingCourseName?: string } {
    for (const enr of existingEnrollments) {
      if (enr.estado === 'CANCELADO') continue;

      const enrolledCourse = dbRepository.getActivityById(enr.actividadId);
      if (!enrolledCourse) continue;

      const commonDays = newCourse.dias.filter(day => enrolledCourse.dias.includes(day));
      if (commonDays.length > 0) {
        const newStart = this.timeToMinutes(newCourse.horaInicio);
        const newEnd = this.timeToMinutes(newCourse.horaFin);
        const existStart = this.timeToMinutes(enrolledCourse.horaInicio);
        const existEnd = this.timeToMinutes(enrolledCourse.horaFin);

        const overlap = Math.max(newStart, existStart) < Math.min(newEnd, existEnd);
        if (overlap) {
          return {
            conflict: true,
            conflictingCourseName: enrolledCourse.nombre
          };
        }
      }
    }

    return { conflict: false };
  }

  private timeToMinutes(timeStr: string): number {
    const [hours, minutes] = timeStr.split(':').map(Number);
    return hours * 60 + (minutes || 0);
  }

  // -------------------------------------------------------------------------
  // PASO 1 Y 2: ENVÍO DE SOLICITUD DE PRE-REGISTRO POR EL ASPIRANTE
  // -------------------------------------------------------------------------
  public submitPreRegistration(data: {
    aspiranteNombre: string;
    tipoAspirante: TipoAspirante;
    identificador: string;
    rfc: string;
    curp?: string;
    correo: string;
    telefono: string;
    carrera: CareerUPIICSA;
    cursoId: string;
    horarioDeseado?: string;
    numeroReferenciaPago: string;
    comprobantePagoUrl?: string;
    identificacionUrl?: string;
  }): { success: boolean; message: string; request?: PreRegistrationRequest } {
    const course = dbRepository.getActivityById(data.cursoId);
    if (!course || !course.activa) {
      return { success: false, message: 'El curso de idiomas seleccionado no existe o no se encuentra activo.' };
    }

    if (course.cupoOcupado >= course.cupoMaximo) {
      return { success: false, message: 'El cupo para este curso se encuentra temporalmente agotado.' };
    }

    if (!data.numeroReferenciaPago || data.numeroReferenciaPago.trim().length < 4) {
      return { success: false, message: 'Debes capturar el número de referencia o autorización bancaria del depósito.' };
    }

    // Protección de identidad del aspirante en Capa de Negocio cuando existe sesión de alumno
    const currentSession = authService.getSession();
    let effectiveTipoAspirante: TipoAspirante = data.tipoAspirante;

    if (currentSession.isAuthenticated && currentSession.user && currentSession.user.rol === 'ALUMNO') {
      const authUser = currentSession.user;
      const expectedTipo: TipoAspirante =
        authUser.tipoAspirante ||
        (/^\d{10}$/.test(authUser.identificador || '') ? 'INTERNO_IPN' : 'EXTERNO');

      if (data.tipoAspirante !== expectedTipo) {
        return {
          success: false,
          message: 'No es posible cambiar el tipo de aspirante de tu sesión autenticada.'
        };
      }

      if (
        authUser.identificador &&
        data.identificador.trim().toLowerCase() !== authUser.identificador.trim().toLowerCase() &&
        (!authUser.rfc || data.identificador.trim().toLowerCase() !== authUser.rfc.trim().toLowerCase())
      ) {
        return {
          success: false,
          message: 'Operación no autorizada: El identificador o boleta debe corresponder a tu sesión autenticada.'
        };
      }

      if (authUser.rfc && data.rfc.trim().toUpperCase() !== authUser.rfc.trim().toUpperCase()) {
        return {
          success: false,
          message: 'Operación no autorizada: El RFC registrado en tu cuenta no puede ser sustituido.'
        };
      }

      if (authUser.nombre && data.aspiranteNombre.trim().toLowerCase() !== authUser.nombre.trim().toLowerCase()) {
        return {
          success: false,
          message: 'Operación no autorizada: El nombre del aspirante debe corresponder al usuario autenticado.'
        };
      }

      if (authUser.correo && data.correo.trim().toLowerCase() !== authUser.correo.trim().toLowerCase()) {
        return {
          success: false,
          message: 'Operación no autorizada: El correo electrónico debe corresponder al registrado en tu cuenta.'
        };
      }

      if (authUser.carrera && data.carrera !== authUser.carrera) {
        return {
          success: false,
          message: 'Operación no autorizada: La carrera o programa académico debe corresponder al registrado en tu cuenta.'
        };
      }

      effectiveTipoAspirante = expectedTipo;
    }

    // Reglas de prevención de duplicados en Capa 2 (independientes de la interfaz)
    const applicantIds = this.buildApplicantIdentifiers({
      identificador: data.identificador,
      rfc: data.rfc,
      curp: data.curp
    });

    // 1. Verificar si ya cuenta con inscripción vigente en el mismo curso
    const existingEnrollment = dbRepository.getEnrollments().find(
      e =>
        e.actividadId === course.id &&
        e.estado !== 'CANCELADO' &&
        this.matchesApplicantEnrollment(e, applicantIds)
    );
    if (existingEnrollment) {
      return {
        success: false,
        message: 'Actualmente cuentas con una inscripción vigente para este curso.'
      };
    }

    // 2. Verificar si ya existe una solicitud activa (incluye observaciones pendientes) para el mismo curso
    const existingActiveRequest = dbRepository.getRequests().find(
      r =>
        r.cursoId === course.id &&
        ACTIVE_REQUEST_STATUSES.has(r.estado) &&
        this.matchesApplicantRequest(r, applicantIds)
    );
    if (existingActiveRequest) {
      return {
        success: false,
        message: 'Ya cuentas con una solicitud activa para este curso. Puedes consultar su estado en el apartado Mis solicitudes.'
      };
    }

    // 3. Generar ID interno único y folio institucional libre de colisiones
    const now = new Date();
    const internalId = this.generateRequestInternalId();
    const folioResult = this.generateUniqueFolio({ date: now });

    if (!folioResult.success || !folioResult.folio) {
      return {
        success: false,
        message: 'No fue posible registrar tu solicitud. Inténtalo nuevamente.'
      };
    }

    const folio = folioResult.folio;
    const monto = effectiveTipoAspirante === 'INTERNO_IPN' ? course.costoInterno : course.costoExterno;
    const isoTimestamp = now.toISOString();
    const timestamp = isoTimestamp.replace('T', ' ').substring(0, 16);

    const newRequest: PreRegistrationRequest = {
      id: internalId,
      folio,
      aspiranteNombre: data.aspiranteNombre.trim(),
      tipoAspirante: effectiveTipoAspirante,
      identificador: data.identificador.trim(),
      rfc: data.rfc.trim().toUpperCase(),
      curp: data.curp ? data.curp.trim().toUpperCase() : undefined,
      correo: data.correo.trim().toLowerCase(),
      telefono: data.telefono.trim(),
      carrera: data.carrera,
      cursoId: course.id,
      cursoNombre: course.nombre,
      idioma: course.idioma,
      nivel: `${course.nivel} (${course.subnivel})`,
      modalidad: course.modalidad,
      horarioDeseado: data.horarioDeseado || `${course.dias.join(', ')} ${course.horaInicio} - ${course.horaFin}`,
      numeroReferenciaPago: data.numeroReferenciaPago.trim(),
      montoPago: monto,
      bancoConvenio: 'BBVA Convenio CIE IPN 1849201',
      comprobantePagoUrl: data.comprobantePagoUrl || '',
      identificacionUrl: data.identificacionUrl || '',
      fechaRegistro: isoTimestamp,
      estado: 'EN_REVISION',
      notificacionEnviada: {
        correo: true,
        whatsApp: true,
        fechaEnvio: timestamp
      }
    };

    try {
      dbRepository.createRequest(newRequest);
    } catch {
      return {
        success: false,
        message: 'No fue posible registrar tu solicitud. Inténtalo nuevamente.'
      };
    }

    // Si el alumno no existe en la base de datos de usuarios, guardarlo como prospecto
    const existingStudent = dbRepository.getStudentByBoleta(data.identificador);
    if (!existingStudent) {
      dbRepository.saveStudent({
        id: `alu-${Date.now()}`,
        boleta: data.identificador,
        rfc: data.rfc.trim().toUpperCase(),
        curp: data.curp,
        nombreCompleto: data.aspiranteNombre,
        correo: data.correo,
        telefono: data.telefono,
        tipoAspirante: data.tipoAspirante,
        carrera: data.carrera,
        semestre: 1,
        turno: course.turno,
        creditosAcumulados: 0,
        fechaRegistro: new Date().toISOString().split('T')[0]
      });
    }

    dbRepository.addAuditLog({
      usuario: `${data.aspiranteNombre} (${data.identificador})`,
      rol: 'ALUMNO',
      accion: 'NUEVA_SOLICITUD_PREREGISTRO',
      ipOrigen: '148.204.67.12',
      detalles: `Emitido Folio ${folio} para el curso ${course.nombre}. Voucher y referencia ${data.numeroReferenciaPago} enviados a validación UDI.`,
      modulo: 'CELEX',
      nivelSeguridad: 'INFO'
    });

    layerLogger.addLog(
      'CAPA_2_NEGOCIO',
      'SUBMIT_PREREGISTRATION',
      `Solicitud ${folio} registrada en Capa 3. Notificaciones automáticas disparadas por correo y WhatsApp.`,
      { folio, curso: course.nombre }
    );

    return {
      success: true,
      message: `¡Pre-registro enviado con éxito! Tu folio es ${folio}. Personal de CELEX validará tu documentación bancaria.`,
      request: newRequest
    };
  }

  // -------------------------------------------------------------------------
  // PASO 3: VALIDACIÓN ADMINISTRATIVA POR PERSONAL DE CELEX / UDI
  // -------------------------------------------------------------------------
  public approveAndAssignRequest(
    requestId: string,
    assignment: {
      grupo: string;
      salon: string;
      profesorNombre: string;
      horarioTexto: string;
      dias: string[];
    }
  ): { success: boolean; message: string; enrollment?: Enrollment } {
    // Control estricto de autorización en Capa de Negocio
    const currentSession = authService.getSession();
    if (currentSession.isAuthenticated && currentSession.user) {
      const allowedRoles = ['ADMINISTRATIVO', 'COORDINADOR', 'ADMIN'];
      if (!allowedRoles.includes(currentSession.user.rol)) {
        return { success: false, message: 'Operación no autorizada: Se requiere perfil administrativo o de coordinación.' };
      }
    }
    const request = dbRepository.getRequestById(requestId);
    if (!request) {
      return { success: false, message: 'Solicitud no encontrada.' };
    }

    const course = dbRepository.getActivityById(request.cursoId);
    if (!course) {
      return { success: false, message: 'El curso asociado ya no existe.' };
    }

    // Incrementar cupo en Capa 3
    course.cupoOcupado = Math.min(course.cupoMaximo, course.cupoOcupado + 1);
    dbRepository.saveActivity(course);

    // Actualizar solicitud a APROBADA
    request.estado = 'APROBADA';
    request.observacionesAdmin = undefined;
    request.grupoAsignado = assignment.grupo;
    request.salonAsignado = assignment.salon;
    request.profesorAsignado = assignment.profesorNombre;
    request.horarioAsignado = assignment.horarioTexto;
    request.diasAsignados = assignment.dias;
    request.notificacionEnviada = {
      correo: true,
      whatsApp: true,
      fechaEnvio: new Date().toISOString().replace('T', ' ').substring(0, 16)
    };
    dbRepository.updateRequest(request);

    // Generar Cédula Oficial de Inscripción con QR
    const enrollmentId = `enr-${Date.now()}`;
    const newEnrollment: Enrollment = {
      id: enrollmentId,
      folio: request.folio,
      alumnoId: request.identificador,
      alumnoBoleta: request.identificador,
      alumnoRfc: request.rfc,
      alumnoCurp: request.curp,
      alumnoNombre: request.aspiranteNombre,
      alumnoTipo: request.tipoAspirante,
      alumnoCarrera: request.carrera,
      actividadId: course.id,
      actividadNombre: course.nombre,
      actividadCategoria: course.idioma,
      idioma: course.idioma,
      nivel: course.subnivel || course.nivel,
      grupo: assignment.grupo,
      profesorNombre: assignment.profesorNombre,
      horarioTexto: assignment.horarioTexto,
      salon: assignment.salon,
      fechaInscripcion: new Date().toLocaleDateString('es-MX'),
      estado: 'INSCRITO',
      porcentajeAsistencia: 100,
      referenciaBancariaValidada: request.numeroReferenciaPago,
      montoPagado: request.montoPago,
      qrCodeUrl: `https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(
        `SISAE-CELEX-IPN|FOLIO:${request.folio}|ALUMNO:${request.aspiranteNombre}|BOLETA:${request.identificador}|CURSO:${course.nombre}|GRUPO:${assignment.grupo}|SALON:${assignment.salon}|VALIDADO_UDI_UPIICSA`
      )}`
    };

    dbRepository.saveEnrollment(newEnrollment);

    dbRepository.addAuditLog({
      usuario: 'Coordinador UDI / CELEX',
      rol: 'ADMIN',
      accion: 'APROBACION_Y_ASIGNACION',
      ipOrigen: '148.204.64.2',
      detalles: `Aprobada solicitud ${request.folio}. Asignado Grupo ${assignment.grupo}, Salón ${assignment.salon}, Profesor ${assignment.profesorNombre}. Cédula QR generada.`,
      modulo: 'CELEX',
      nivelSeguridad: 'SUCCESS'
    });

    layerLogger.addLog(
      'CAPA_2_NEGOCIO',
      'APPROVE_REQUEST',
      `Solicitud ${request.folio} aprobada y vinculada a la Cédula Oficial ${enrollmentId}.`,
      { folio: request.folio, grupo: assignment.grupo }
    );

    return {
      success: true,
      message: `Solicitud ${request.folio} aprobada. Se ha generado la Cédula de Inscripción y notificado al alumno.`,
      enrollment: newEnrollment
    };
  }

  // -------------------------------------------------------------------------
  // PASO 3B: SOLICITAR CORRECCIÓN / OBSERVAR EXPEDIENTE
  // -------------------------------------------------------------------------
  public requestCorrection(requestId: string, observaciones: string): { success: boolean; message: string } {
    // Control estricto de autorización en Capa de Negocio
    const currentSession = authService.getSession();
    if (currentSession.isAuthenticated && currentSession.user) {
      const allowedRoles = ['ADMINISTRATIVO', 'COORDINADOR', 'ADMIN'];
      if (!allowedRoles.includes(currentSession.user.rol)) {
        return { success: false, message: 'Operación no autorizada: Se requiere perfil administrativo o de coordinación.' };
      }
    }
    const request = dbRepository.getRequestById(requestId);
    if (!request) return { success: false, message: 'Solicitud no encontrada.' };

    if (!observaciones || observaciones.trim() === '') {
      return { success: false, message: 'Debes detallar la observación o motivo de corrección para el aspirante.' };
    }

    request.estado = 'REQUIERE_CORRECCION';
    request.observacionesAdmin = observaciones.trim();
    request.notificacionEnviada = {
      correo: true,
      whatsApp: true,
      fechaEnvio: new Date().toISOString().replace('T', ' ').substring(0, 16)
    };

    dbRepository.updateRequest(request);

    dbRepository.addAuditLog({
      usuario: 'Coordinador UDI / CELEX',
      rol: 'ADMIN',
      accion: 'OBSERVACION_EXPEDIENTE',
      ipOrigen: '148.204.64.2',
      detalles: `Solicitud ${request.folio} marcada con observaciones: "${observaciones.trim()}". Notificación enviada.`,
      modulo: 'CELEX',
      nivelSeguridad: 'WARNING'
    });

    return {
      success: true,
      message: `Se ha notificado al alumno la observación sobre su comprobante o datos.`
    };
  }

  // -------------------------------------------------------------------------
  // CONSULTA SEGURA DE SOLICITUDES PARA EL ALUMNO AUTENTICADO
  // -------------------------------------------------------------------------
  public getRequestsForAuthenticatedStudent(): PreRegistrationRequest[] {
    const currentSession = authService.getSession();
    if (!currentSession.isAuthenticated || !currentSession.user || currentSession.user.rol !== 'ALUMNO') {
      return [];
    }

    const authIds = this.buildApplicantIdentifiers({
      identificador: currentSession.user.identificador,
      rfc: currentSession.user.rfc || '',
      curp: currentSession.user.curp
    });

    if (authIds.size === 0) {
      return [];
    }

    return dbRepository
      .getRequests()
      .filter((req) => this.matchesApplicantRequest(req, authIds));
  }

  public getStudentRequestDetail(requestId: string): {
    authorized: boolean;
    request?: PreRegistrationRequest;
    error?: string;
  } {
    const currentSession = authService.getSession();
    if (!currentSession.isAuthenticated || !currentSession.user || currentSession.user.rol !== 'ALUMNO') {
      return {
        authorized: false,
        error: 'Debes iniciar sesión como alumno para consultar los detalles de una solicitud.'
      };
    }

    const request = dbRepository.getRequestById(requestId);
    if (!request) {
      return {
        authorized: false,
        error: 'La solicitud solicitada no fue encontrada.'
      };
    }

    const authIds = this.buildApplicantIdentifiers({
      identificador: currentSession.user.identificador,
      rfc: currentSession.user.rfc || '',
      curp: currentSession.user.curp
    });

    if (authIds.size === 0 || !this.matchesApplicantRequest(request, authIds)) {
      return {
        authorized: false,
        error: 'Operación no autorizada: No puedes consultar una solicitud perteneciente a otro aspirante.'
      };
    }

    return {
      authorized: true,
      request
    };
  }

  // -------------------------------------------------------------------------
  // SUBSANACIÓN DE OBSERVACIONES POR EL ALUMNO (SEGUIMIENTO DE COMPROBANTES)
  // -------------------------------------------------------------------------
  public resubmitCorrection(
    requestId: string,
    updatedVoucherUrl?: string,
    updatedReference?: string,
    updatedIdUrl?: string
  ): { success: boolean; message: string; request?: PreRegistrationRequest } {
    if (!requestId || !requestId.trim()) {
      return { success: false, message: 'Identificador de solicitud inválido.' };
    }

    if (this.activeResubmissions.has(requestId)) {
      return {
        success: false,
        message: 'Ya existe un reenvío en curso para esta solicitud. Espera a que finalice.'
      };
    }

    this.activeResubmissions.add(requestId);
    try {
      // 1. Verificar sesión autenticada
      const currentSession = authService.getSession();
      if (!currentSession.isAuthenticated || !currentSession.user) {
        return {
          success: false,
          message: 'Debes iniciar sesión para subsanar observaciones de una solicitud.'
        };
      }

      // 2. Verificar que el rol sea ALUMNO
      if (currentSession.user.rol !== 'ALUMNO') {
        return {
          success: false,
          message: 'Operación no autorizada: Solo un alumno autenticado puede reenviar correcciones desde este módulo.'
        };
      }

      // 3. Localizar solicitud
      const request = dbRepository.getRequestById(requestId);
      if (!request) {
        return { success: false, message: 'Solicitud no encontrada.' };
      }

      // 4. Comprobar propiedad de la solicitud
      const authIds = this.buildApplicantIdentifiers({
        identificador: currentSession.user.identificador,
        rfc: currentSession.user.rfc || '',
        curp: currentSession.user.curp
      });
      if (authIds.size === 0 || !this.matchesApplicantRequest(request, authIds)) {
        return {
          success: false,
          message: 'Operación no autorizada: No puedes modificar una solicitud perteneciente a otro aspirante.'
        };
      }

      // 5. Comprobar estado REQUIERE_CORRECCION
      if (request.estado !== 'REQUIERE_CORRECCION') {
        return {
          success: false,
          message: 'Solo las solicitudes en estado "Requiere corrección" pueden editarse y reenviarse a revisión.'
        };
      }

      // 6. Validar nuevos datos y documentos autorizados
      const nextVoucher =
        updatedVoucherUrl !== undefined ? updatedVoucherUrl.trim() : undefined;
      const nextId =
        updatedIdUrl !== undefined ? updatedIdUrl.trim() : undefined;
      const nextReference =
        updatedReference !== undefined ? updatedReference.trim() : undefined;

      if (nextVoucher !== undefined && (!nextVoucher || !nextVoucher.startsWith('archivo-local://'))) {
        return {
          success: false,
          message: 'El comprobante de pago seleccionado no es válido.'
        };
      }

      if (nextId !== undefined && (!nextId || !nextId.startsWith('archivo-local://'))) {
        return {
          success: false,
          message: 'La identificación seleccionada no es válida.'
        };
      }

      if (nextReference !== undefined) {
        if (!nextReference) {
          return {
            success: false,
            message: 'La referencia bancaria no puede quedar vacía.'
          };
        }
        if (!/^[A-Za-z0-9\-_.\s]{4,60}$/.test(nextReference)) {
          return {
            success: false,
            message: 'La referencia bancaria debe tener entre 4 y 60 caracteres válidos (letras, números o guiones).'
          };
        }
      }

      // 7. Verificar que exista al menos un cambio efectivo (incluyendo huella SHA-256 cuando exista)
      const voucherChanged =
        nextVoucher !== undefined && !isSameDocumentMetadata(request.comprobantePagoUrl, nextVoucher);
      const idChanged =
        nextId !== undefined && !isSameDocumentMetadata(request.identificacionUrl, nextId);
      const referenceChanged =
        nextReference !== undefined && nextReference !== (request.numeroReferenciaPago || '').trim();

      if (!voucherChanged && !idChanged && !referenceChanged) {
        return {
          success: false,
          message: 'No se detectaron cambios efectivos en los documentos o referencia bancaria antes de reenviar.'
        };
      }

      const camposCorregidos: string[] = [];
      if (voucherChanged) camposCorregidos.push('Comprobante de pago');
      if (idChanged) camposCorregidos.push('Identificación');
      if (referenceChanged) camposCorregidos.push('Referencia bancaria');

      const nowIso = new Date().toISOString();
      const historyEntry: CorrectionHistoryEntry = {
        id: `corr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        fechaReenvio: nowIso,
        camposCorregidos,
        observacionAtendida: request.observacionesAdmin,
        estadoAnterior: request.estado,
        estadoPosterior: 'EN_REVISION'
      };

      // 8. Actualizar exclusivamente campos autorizados conservando ID, folio, cuota, identidad, fechaRegistro y observacionesAdmin
      const updatedRequest: PreRegistrationRequest = {
        ...request,
        comprobantePagoUrl: voucherChanged ? nextVoucher! : request.comprobantePagoUrl,
        identificacionUrl: idChanged ? nextId! : request.identificacionUrl,
        numeroReferenciaPago: referenceChanged ? nextReference! : request.numeroReferenciaPago,
        estado: 'EN_REVISION',
        fechaReenvio: nowIso,
        historialCorrecciones: [...(request.historialCorrecciones || []), historyEntry]
      };

      try {
        dbRepository.updateRequest(updatedRequest);
      } catch {
        return {
          success: false,
          message: 'Ocurrió un error al guardar localmente la corrección antes de confirmar. Inténtalo nuevamente.'
        };
      }

      // Operaciones secundarias posteriores al guardado: un fallo aquí no debe revertir ni marcar como fallida la corrección persistida
      try {
        dbRepository.addAuditLog({
          usuario: `${updatedRequest.aspiranteNombre} (${updatedRequest.identificador})`,
          rol: 'ALUMNO',
          accion: 'SUBSANAR_OBSERVACION',
          ipOrigen: '148.204.67.12',
          detalles: `El aspirante actualizó [${camposCorregidos.join(', ')}] para el Folio ${updatedRequest.folio}. Regresa a EN_REVISION.`,
          modulo: 'CELEX',
          nivelSeguridad: 'INFO'
        });

        layerLogger.addLog(
          'CAPA_2_NEGOCIO',
          'RESUBMIT_CORRECTION',
          `Solicitud ${updatedRequest.folio} reenviada a EN_REVISION (${camposCorregidos.join(', ')}).`,
          { id: updatedRequest.id, folio: updatedRequest.folio, camposCorregidos }
        );
      } catch {
        // Silencioso: la corrección ya fue persistida localmente en dbRepository
      }

      return {
        success: true,
        message: 'Corrección guardada localmente. Tu solicitud regresó a estado "En revisión" conservando el folio original.',
        request: updatedRequest
      };
    } catch {
      return {
        success: false,
        message: 'Ocurrió un error inesperado al validar o preparar la corrección. Inténtalo nuevamente.'
      };
    } finally {
      this.activeResubmissions.delete(requestId);
    }
  }

  // -------------------------------------------------------------------------
  // CONSULTA SEGURA DE INSCRIPCIONES PARA MIS CURSOS (ALUMNO AUTENTICADO)
  // -------------------------------------------------------------------------
  private isEnrollmentOwnedByStudent(
    enrollment: Enrollment,
    authUserId: string | undefined,
    authIds: Set<string>
  ): boolean {
    const cleanUserId = (authUserId || '').trim().toLowerCase();
    const cleanEnrollAlumnoId = (enrollment.alumnoId || '').trim().toLowerCase();

    const isSeedInternalId = (val: string) => /^alu-[a-z0-9_-]+$/i.test(val);
    const isUuid = (val: string) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

    // Si ambos identificadores internos pertenecen al mismo espacio de identificación,
    // su comparación es autoritativa y una discrepancia no puede anularse por boleta/RFC/CURP.
    const sameInternalSpace =
      (isSeedInternalId(cleanUserId) && isSeedInternalId(cleanEnrollAlumnoId)) ||
      (isUuid(cleanUserId) && isUuid(cleanEnrollAlumnoId));

    if (sameInternalSpace) {
      return cleanUserId === cleanEnrollAlumnoId;
    }

    if (cleanUserId && cleanEnrollAlumnoId && cleanUserId === cleanEnrollAlumnoId) {
      return true;
    }

    const candidateFields = [
      enrollment.alumnoBoleta,
      enrollment.alumnoRfc,
      enrollment.alumnoCurp
    ];

    return candidateFields.some((val) => {
      const norm = (val || '').trim().toLowerCase();
      return norm.length > 0 && authIds.has(norm);
    });
  }

  public classifyEnrollment(
    enrollment: Enrollment,
    course?: CelexCourse,
    referenceDate: Date = new Date()
  ): { category: StudentCourseCategory; temporal: CourseTemporalProgress } {
    const temporal = calculateCourseTemporalProgress(
      course?.fechaInicio,
      course?.fechaFin,
      referenceDate
    );

    if (enrollment.estado === 'CANCELADO') {
      return { category: 'CANCELADO', temporal };
    }

    if (enrollment.estado === 'ACREDITADO' || (temporal.available && temporal.phase === 'FINISHED')) {
      return { category: 'CONCLUIDO', temporal };
    }

    if (temporal.available && temporal.phase === 'UPCOMING') {
      return { category: 'PROXIMO', temporal };
    }

    if (
      enrollment.estado === 'EN_CURSO' ||
      (enrollment.estado === 'INSCRITO' && temporal.available && temporal.phase === 'IN_PROGRESS')
    ) {
      return { category: 'EN_PROGRESO', temporal };
    }

    return { category: 'ESTADO_REGISTRADO', temporal };
  }

  public getEnrollmentsForAuthenticatedStudent(): Enrollment[] {
    const currentSession = authService.getSession();
    if (!currentSession.isAuthenticated || !currentSession.user || currentSession.user.rol !== 'ALUMNO') {
      return [];
    }

    const authIds = this.buildApplicantIdentifiers({
      identificador: currentSession.user.identificador,
      rfc: currentSession.user.rfc || '',
      curp: currentSession.user.curp
    });

    if (!currentSession.user.id?.trim() && authIds.size === 0) {
      return [];
    }

    return dbRepository
      .getEnrollments()
      .filter((enr) => this.isEnrollmentOwnedByStudent(enr, currentSession.user?.id, authIds));
  }

  public getStudentEnrollmentDetail(enrollmentId: string): {
    authorized: boolean;
    detail?: ClassifiedStudentCourse;
    error?: string;
  } {
    const currentSession = authService.getSession();
    if (!currentSession.isAuthenticated || !currentSession.user || currentSession.user.rol !== 'ALUMNO') {
      return {
        authorized: false,
        error: 'Debes iniciar sesión como alumno para consultar los detalles de un curso.'
      };
    }

    const enrollment = dbRepository.getEnrollmentById(enrollmentId);
    if (!enrollment) {
      return {
        authorized: false,
        error: 'La inscripción solicitada no fue encontrada.'
      };
    }

    const authIds = this.buildApplicantIdentifiers({
      identificador: currentSession.user.identificador,
      rfc: currentSession.user.rfc || '',
      curp: currentSession.user.curp
    });

    if (!this.isEnrollmentOwnedByStudent(enrollment, currentSession.user.id, authIds)) {
      return {
        authorized: false,
        error: 'Operación no autorizada: No puedes consultar una inscripción perteneciente a otro alumno.'
      };
    }

    const course = dbRepository.getActivityById(enrollment.actividadId);
    const { category, temporal } = this.classifyEnrollment(enrollment, course);

    const matchingOriginRequest = enrollment.folio
      ? dbRepository
          .getRequests()
          .find(
            (req) =>
              req.folio.trim().toLowerCase() === enrollment.folio.trim().toLowerCase() &&
              this.matchesApplicantRequest(req, authIds)
          )
      : undefined;

    return {
      authorized: true,
      detail: {
        enrollment,
        course,
        category,
        temporal,
        originRequestFolio: matchingOriginRequest?.folio
      }
    };
  }

  // -------------------------------------------------------------------------
  // CANCELACIÓN DE INSCRIPCIÓN
  // -------------------------------------------------------------------------
  public cancelEnrollment(enrollmentId: string): { success: boolean; message: string } {
    const enrollment = dbRepository.getEnrollmentById(enrollmentId);
    if (!enrollment) return { success: false, message: 'Inscripción no encontrada.' };

    enrollment.estado = 'CANCELADO';
    dbRepository.saveEnrollment(enrollment);

    const course = dbRepository.getActivityById(enrollment.actividadId);
    if (course && course.cupoOcupado > 0) {
      course.cupoOcupado -= 1;
      dbRepository.saveActivity(course);
    }

    dbRepository.addAuditLog({
      usuario: `${enrollment.alumnoNombre} (${enrollment.alumnoBoleta})`,
      rol: 'ALUMNO',
      accion: 'CANCELAR_INSCRIPCION',
      ipOrigen: '148.204.67.12',
      detalles: `Cancelada inscripción en ${enrollment.actividadNombre} (${enrollment.folio}).`,
      modulo: 'CELEX',
      nivelSeguridad: 'WARNING'
    });

    return { success: true, message: 'Inscripción cancelada y cupo liberado.' };
  }

  // Compatibilidad directa con método anterior
  public enrollStudent(
    student: Student | { id: string; boleta: string; rfc?: string; nombreCompleto: string; carrera: CareerUPIICSA },
    activityId: string
  ): { success: boolean; message: string; enrollment?: Enrollment } {
    const course = dbRepository.getActivityById(activityId);
    if (!course) return { success: false, message: 'Curso no encontrado.' };

    const fakeRef = `BBVA-AUT-${Math.floor(100000 + Math.random() * 900000)}`;
    const groupName = `${course.idioma.substring(0, 3).toUpperCase()}-${course.subnivel || 'B1'}-01`;

    const sub = this.submitPreRegistration({
      aspiranteNombre: student.nombreCompleto,
      tipoAspirante: 'INTERNO_IPN',
      identificador: student.boleta,
      rfc: student.rfc || 'HERA030415XX8',
      correo: `${student.boleta}@alumno.ipn.mx`,
      telefono: '55 1234 5678',
      carrera: student.carrera,
      cursoId: course.id,
      numeroReferenciaPago: fakeRef
    });

    if (sub.success && sub.request) {
      const app = this.approveAndAssignRequest(sub.request.id, {
        grupo: groupName,
        salon: course.salonOEspacio,
        profesorNombre: course.profesorNombre || 'Instructor Asignado CELEX',
        horarioTexto: `${course.dias.join(', ')} ${course.horaInicio} - ${course.horaFin}`,
        dias: course.dias
      });
      return app;
    }

    return { success: false, message: sub.message };
  }
}

export const enrollmentService = new EnrollmentService();
