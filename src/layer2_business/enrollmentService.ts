// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: LÓGICA DE NEGOCIO - PRE-REGISTRO, VALIDACIÓN Y ASIGNACIÓN (ENROLLMENT SERVICE)
// ============================================================================
// Implementa el flujo de validación condicional y asignación escolar de CELEX:
// Pre-registro -> Revisión de personal UDI/CELEX -> Aprobación con asignación
// de grupo/salón/profesor O Retorno con observaciones para corrección.

import {
  dbRepository,
  InactiveCourseRequestError,
  InactiveLanguageRequestError,
} from '../layer3_data/dbRepository';
import { languageCatalogRepository } from '../layer3_data/languageCatalogRepository';
import { layerLogger } from './layerLogger';
import { authService } from './authService';
import { authorizeLocalOperation } from './adminAuthorizationPolicy';
import {
  adminPortalService,
  computeCourseOccupancySnapshot,
  type AdminOperationResult,
  type ApprovalProposalInput,
  type ConfirmEnrollmentInput,
} from './adminPortalService';
import {
  resolveAuthoritativeAcademicAssignment,
  resolveRequestEnrollmentConsistency,
  type AuthoritativeAcademicAssignment,
  type RequestEnrollmentConsistency,
} from './adminDocumentAndPaymentRules';
import {
  getStudentAdminStatusLabel,
  resolveStudentAdminStatus,
} from './studentLifecycleRules';
import { academicCatalogReader } from './catalogReadContracts';
import { isSameDocumentMetadata } from '../utils/documentUpload';
import { calculateCourseTemporalProgress, type CourseTemporalProgress } from '../utils/dateFormatter';
import { toCanonicalIsoTimestamp } from '../utils/mexicoDateTime';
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

export const LANGUAGE_INACTIVE_PREREG_MESSAGE =
  'El idioma del curso seleccionado ya no se encuentra disponible para nuevas inscripciones. Por favor, selecciona otro curso de la oferta académica.';

export type PreRegistrationCourseBlockCode =
  | 'COURSE_NOT_FOUND'
  | 'COURSE_INACTIVE'
  | 'LANGUAGE_INACTIVE'
  | 'COURSE_FULL';

export interface PreRegistrationCourseValidationResult {
  allowed: boolean;
  code: PreRegistrationCourseBlockCode | null;
  message: string;
  course?: CelexCourse;
  effectiveOccupancy?: number;
  availableSlots?: number;
}

/**
 * Regla centralizada de elegibilidad de curso para nuevas solicitudes de prerregistro
 * (INC-IDM-001). Reutilizada por Capa 1 y por `enrollmentService.submitPreRegistration`.
 *
 * Verifica:
 * 1. Existencia del curso.
 * 2. Estado activo del curso (`course.activa === true`).
 * 3. Estado activo vigente del idioma en el catálogo dinámico (`academicCatalogReader.isLanguageActive`).
 * 4. Disponibilidad real de cupo (`computeCourseOccupancySnapshot`).
 *
 * Nota: No introduce restricciones temporales nuevas sobre `submitPreRegistration`
 * porque la regla temporal F.3-OBS-02 aplica específicamente a `confirmEnrollment`
 * (respetando la compatibilidad con los cursos base de `dbSeed.ts`).
 */
export function validateCourseOpenForPreRegistration(
  course: CelexCourse | null | undefined,
  enrollments?: Enrollment[]
): PreRegistrationCourseValidationResult {
  if (!course) {
    return {
      allowed: false,
      code: 'COURSE_NOT_FOUND',
      message: 'El curso de idiomas seleccionado no existe o no se encuentra activo.',
    };
  }

  if (!course.activa) {
    return {
      allowed: false,
      code: 'COURSE_INACTIVE',
      message: 'El curso de idiomas seleccionado no existe o no se encuentra activo.',
      course,
    };
  }

  if (!academicCatalogReader.isLanguageActive(course.idioma)) {
    return {
      allowed: false,
      code: 'LANGUAGE_INACTIVE',
      message: LANGUAGE_INACTIVE_PREREG_MESSAGE,
      course,
    };
  }

  const resolvedEnrollments = enrollments ?? dbRepository.getEnrollments();
  const occupancy = computeCourseOccupancySnapshot(course, resolvedEnrollments);
  const availableSlots = Math.max(0, course.cupoMaximo - occupancy.effectiveOccupancy);

  if (occupancy.effectiveOccupancy >= course.cupoMaximo) {
    return {
      allowed: false,
      code: 'COURSE_FULL',
      message: 'El cupo para este curso se encuentra temporalmente agotado.',
      course,
      effectiveOccupancy: occupancy.effectiveOccupancy,
      availableSlots: 0,
    };
  }

  return {
    allowed: true,
    code: null,
    message: '',
    course,
    effectiveOccupancy: occupancy.effectiveOccupancy,
    availableSlots,
  };
}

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
    const auth = authorizeLocalOperation('ENROLLMENTS_READ_ALL');
    if (!auth.ok) {
      return [];
    }
    return dbRepository.getEnrollments();
  }

  public getEnrollmentsForStudent(studentBoletaOrId: string): Enrollment[] {
    const currentSession = authService.getSession();
    if (!currentSession.isAuthenticated || !currentSession.user) {
      return [];
    }
    if (currentSession.user.rol === 'ALUMNO') {
      return this.getEnrollmentsForAuthenticatedStudent();
    }
    const adminAuth = authorizeLocalOperation('ENROLLMENTS_READ_ALL');
    if (!adminAuth.ok) {
      return [];
    }
    return dbRepository.getEnrollmentsByStudent(studentBoletaOrId);
  }

  public getAllRequests(): PreRegistrationRequest[] {
    const auth = authorizeLocalOperation('REQUESTS_READ_ALL');
    if (!auth.ok) {
      return [];
    }
    return dbRepository.getRequests();
  }

  public getRequestsForStudent(identificador: string): PreRegistrationRequest[] {
    const currentSession = authService.getSession();
    if (!currentSession.isAuthenticated || !currentSession.user) {
      return [];
    }
    if (currentSession.user.rol === 'ALUMNO') {
      return this.getRequestsForAuthenticatedStudent();
    }
    const adminAuth = authorizeLocalOperation('REQUESTS_READ_ALL');
    if (!adminAuth.ok) {
      return [];
    }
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
  // VALIDACIÓN CENTRALIZADA DE ELEGIBILIDAD PARA NUEVOS PRERREGISTROS (INC-IDM-001)
  // -------------------------------------------------------------------------
  public validateCourseOpenForPreRegistration(
    course: CelexCourse | null | undefined,
    enrollments?: Enrollment[]
  ): PreRegistrationCourseValidationResult {
    return validateCourseOpenForPreRegistration(course, enrollments);
  }

  public validateCourseIdOpenForPreRegistration(
    cursoId: string
  ): PreRegistrationCourseValidationResult {
    const cleanId = (cursoId || '').trim();
    if (!cleanId) {
      return validateCourseOpenForPreRegistration(undefined);
    }
    const freshCourse = dbRepository.getActivityById(cleanId);
    return validateCourseOpenForPreRegistration(freshCourse, dbRepository.getEnrollments());
  }

  public getAvailablePreRegistrationCourses(): CelexCourse[] {
    return dbRepository
      .getActivities()
      .filter((course) => course.activa && academicCatalogReader.isLanguageActive(course.idioma));
  }

  public subscribeToPreRegistrationCatalogChanges(listener: () => void): () => void {
    const unsubDb = dbRepository.subscribe(listener);
    const unsubLang = languageCatalogRepository.subscribe(listener);
    return () => {
      unsubDb();
      unsubLang();
    };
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
  }): {
    success: boolean;
    code?: PreRegistrationCourseBlockCode;
    message: string;
    request?: PreRegistrationRequest;
  } {
    const currentSession = authService.getSession();
    const course = dbRepository.getActivityById(data.cursoId);
    const courseValidation = validateCourseOpenForPreRegistration(
      course,
      dbRepository.getEnrollments()
    );

    if (!courseValidation.allowed || !course) {
      if (courseValidation.code === 'LANGUAGE_INACTIVE' && course) {
        const actorLabel =
          currentSession.isAuthenticated && currentSession.user
            ? `Sesión autenticada (${currentSession.user.rol})`
            : 'Aspirante público';
        dbRepository.addAuditLog({
          usuario: actorLabel,
          rol: currentSession.user?.rol || 'ALUMNO',
          accion: 'PREREGISTRO_BLOQUEADO_IDIOMA_INACTIVO',
          ipOrigen: 'LOCAL_DEMO_SIN_IP',
          detalles: `Intento de prerregistro bloqueado para el curso ${course.id} (${course.codigoGrupo || course.nombre}) porque el idioma "${course.idioma}" se encuentra inactivo en el catálogo CELEX.`,
          modulo: 'CELEX',
          nivelSeguridad: 'WARNING',
          entidad: 'PreRegistrationRequest',
          entidadId: course.id,
          resultado: 'DENEGADO',
          origenEntorno: 'DEMO_ISOLATED_LOCAL',
        });
      }
      return {
        success: false,
        code: courseValidation.code ?? undefined,
        message: courseValidation.message,
      };
    }

    if (!data.numeroReferenciaPago || data.numeroReferenciaPago.trim().length < 4) {
      return { success: false, message: 'Debes capturar el número de referencia o autorización bancaria del depósito.' };
    }

    // Fase F.4: Bloquear nuevas solicitudes de prerregistro para alumnos con baja temporal o definitiva
    const matchedStudent =
      (currentSession.isAuthenticated && currentSession.user?.rol === 'ALUMNO'
        ? dbRepository.getStudentById(currentSession.user.id) ||
          dbRepository.getStudentByBoleta(currentSession.user.identificador || '')
        : undefined) ||
      dbRepository.getStudentByBoleta(data.identificador) ||
      (data.rfc ? dbRepository.getStudentByBoleta(data.rfc) : undefined);

    if (matchedStudent) {
      const adminStatus = resolveStudentAdminStatus(matchedStudent);
      if (adminStatus !== 'ACTIVO') {
        return {
          success: false,
          message:
            adminStatus === 'BAJA_DEFINITIVA'
              ? `No es posible registrar nuevas solicitudes: tu expediente administrativo se encuentra en estado ${getStudentAdminStatusLabel(adminStatus)}. Acude a la coordinación CELEX para más información.`
              : `No es posible registrar nuevas solicitudes mientras tu expediente administrativo se encuentre en estado ${getStudentAdminStatusLabel(adminStatus)}. Solicita tu reactivación administrativa primero.`,
        };
      }
    }

    // Protección de identidad del aspirante en Capa de Negocio cuando existe sesión de alumno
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
    const isoTimestamp = toCanonicalIsoTimestamp(now);
    const registrationCorrelationId = `evt-reg-${now.getTime()}-${Math.random().toString(36).slice(2, 6)}`;
    const registrationActorId =
      currentSession.isAuthenticated && currentSession.user?.id
        ? currentSession.user.id
        : data.identificador.trim();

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
      historialEstados: [
        {
          id: `hist-reg-${now.getTime()}-${Math.random().toString(36).slice(2, 6)}`,
          correlationId: registrationCorrelationId,
          fecha: isoTimestamp,
          accion: 'REGISTRO_SOLICITUD',
          estadoAnterior: null,
          estadoPosterior: 'EN_REVISION',
          actorId: registrationActorId,
          actorNombre: data.aspiranteNombre.trim(),
          actorRol: 'ALUMNO',
          motivo: 'Registro inicial de solicitud de prerregistro.'
        }
      ],
      notificacionEnviada: {
        correo: true,
        whatsApp: true,
        fechaEnvio: isoTimestamp
      }
    };

    try {
      dbRepository.createRequest(newRequest);
    } catch (err) {
      if (err instanceof InactiveLanguageRequestError) {
        return {
          success: false,
          code: 'LANGUAGE_INACTIVE',
          message: LANGUAGE_INACTIVE_PREREG_MESSAGE,
        };
      }
      if (err instanceof InactiveCourseRequestError) {
        return {
          success: false,
          code: 'COURSE_INACTIVE',
          message: 'El curso de idiomas seleccionado no existe o no se encuentra activo.',
        };
      }
      return {
        success: false,
        message: 'No fue posible registrar tu solicitud. Inténtalo nuevamente.'
      };
    }

    // Resolver o registrar expediente de alumno para vincular Student.id estable
    const existingStudent = dbRepository.getStudentByBoleta(data.identificador);
    let resolvedStudentId = existingStudent?.id;
    if (!existingStudent) {
      const createdStudentId = `alu-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      dbRepository.saveStudent({
        id: createdStudentId,
        boleta: data.identificador,
        rfc: data.rfc.trim().toUpperCase(),
        curp: data.curp,
        nombreCompleto: data.aspiranteNombre,
        correo: data.correo,
        telefono: data.telefono,
        tipoAspirante: effectiveTipoAspirante,
        carrera: data.carrera,
        semestre: 1,
        turno: course.turno,
        creditosAcumulados: 0,
        fechaRegistro: new Date().toISOString().split('T')[0]
      });
      resolvedStudentId = createdStudentId;
    }

    if (resolvedStudentId) {
      newRequest.alumnoId = resolvedStudentId;
      try {
        dbRepository.updateRequest(newRequest);
      } catch {
        // Conserva la solicitud ya persistida
      }
    }

    dbRepository.addAuditLog({
      usuario: `${data.aspiranteNombre} (${data.identificador})`,
      rol: 'ALUMNO',
      accion: 'NUEVA_SOLICITUD_PREREGISTRO',
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: `Emitido Folio ${folio} para el curso ${course.nombre}. Solicitud enviada a revisión administrativa.`,
      modulo: 'CELEX',
      nivelSeguridad: 'INFO',
      actorId: resolvedStudentId,
      entidad: 'PreRegistrationRequest',
      entidadId: newRequest.id,
      correlationId: registrationCorrelationId,
      estadoPosterior: newRequest.estado,
      resultado: 'PERMITIDO',
      origenEntorno: 'DEMO_ISOLATED_LOCAL'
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
  // PASO 3: OPERACIONES ADMINISTRATIVAS DELEGADAS AL SERVICIO ENDURECIDO (F.2)
  // Sin rutas alternativas ni bypass fail-open.
  // -------------------------------------------------------------------------
  public startReview(requestId: string): AdminOperationResult<PreRegistrationRequest> {
    return adminPortalService.startReview(requestId);
  }

  /**
   * Compatibilidad endurecida (F.2.3): delega exclusivamente en la aprobación
   * administrativa (EN_REVISION -> APROBADA). NO crea inscripciones ni consume cupo.
   * La confirmación efectiva requiere invocar explícitamente confirmEnrollment().
   */
  public approveAndAssignRequest(
    requestId: string,
    assignment?: {
      grupo?: string;
      salon?: string;
      profesorNombre?: string;
      horarioTexto?: string;
      dias?: string[];
    }
  ): AdminOperationResult<PreRegistrationRequest> {
    const proposal: ApprovalProposalInput | undefined = assignment
      ? {
          grupo: assignment.grupo,
          salon: assignment.salon,
          horarioTexto: assignment.horarioTexto,
          dias: assignment.dias,
        }
      : undefined;
    return adminPortalService.approveRequest(requestId, proposal);
  }

  public confirmEnrollment(
    requestId: string,
    input?: ConfirmEnrollmentInput
  ): AdminOperationResult<Enrollment> {
    return adminPortalService.confirmEnrollment(requestId, input);
  }

  // -------------------------------------------------------------------------
  // PASO 3B: SOLICITAR CORRECCIÓN / RECHAZO / CANCELACIÓN ADMINISTRATIVA
  // -------------------------------------------------------------------------
  public requestCorrection(
    requestId: string,
    observaciones: string
  ): AdminOperationResult<PreRegistrationRequest> {
    return adminPortalService.requestCorrection(requestId, observaciones);
  }

  public rejectRequest(
    requestId: string,
    motivo: string
  ): AdminOperationResult<PreRegistrationRequest> {
    return adminPortalService.rejectRequest(requestId, motivo);
  }

  public cancelRequest(
    requestId: string,
    motivo: string
  ): AdminOperationResult<PreRegistrationRequest> {
    return adminPortalService.cancelRequest(requestId, motivo);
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
      const correlationId = `evt-corr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const historyEntry: CorrectionHistoryEntry = {
        id: `corr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        correlationId,
        fechaReenvio: nowIso,
        camposCorregidos,
        observacionAtendida: request.observacionesAdmin,
        estadoAnterior: request.estado,
        estadoPosterior: 'EN_REVISION'
      };

      // 8. Actualizar exclusivamente campos autorizados conservando ID, folio, cuota, identidad, fechaRegistro e historial.
      // F.2-R1: Independencia entre revisión documental y revisión de comprobante (sustituir el comprobante
      // no invalida una identificación previamente revisada y sin cambios) y limpieza de observacionesAdmin
      // activa tras el reenvío (conservando el texto original en historialCorrecciones como antecedente).
      const updatedRequest: PreRegistrationRequest = {
        ...request,
        comprobantePagoUrl: voucherChanged ? nextVoucher! : request.comprobantePagoUrl,
        identificacionUrl: idChanged ? nextId! : request.identificacionUrl,
        numeroReferenciaPago: referenceChanged ? nextReference! : request.numeroReferenciaPago,
        estado: 'EN_REVISION',
        observacionesAdmin: undefined,
        revisionDocumentalDemo: idChanged ? undefined : request.revisionDocumentalDemo,
        revisionComprobanteDemo:
          voucherChanged || referenceChanged ? undefined : request.revisionComprobanteDemo,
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
          correlationId,
          usuario: `${updatedRequest.aspiranteNombre} (${updatedRequest.identificador})`,
          rol: 'ALUMNO',
          accion: 'SUBSANAR_OBSERVACION',
          ipOrigen: 'LOCAL_DEMO_SIN_IP',
          detalles: `El aspirante actualizó [${camposCorregidos.join(', ')}] para el Folio ${updatedRequest.folio}. Regresa a EN_REVISION.`,
          modulo: 'CELEX',
          nivelSeguridad: 'INFO',
          actorId: updatedRequest.alumnoId || updatedRequest.identificador,
          entidad: 'PreRegistrationRequest',
          entidadId: updatedRequest.id,
          estadoAnterior: request.estado,
          estadoPosterior: 'EN_REVISION',
          motivo: request.observacionesAdmin,
          resultado: 'PERMITIDO',
          origenEntorno: 'DEMO_ISOLATED_LOCAL'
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

    // F.3-OBS-02: No clasificar automáticamente una inscripción como concluida académicamente
    // únicamente porque haya transcurrido la fecha de finalización sin cierre/evaluación académica.
    const hasAcademicConclusion =
      enrollment.estado === 'ACREDITADO' ||
      enrollment.evaluacion?.calificacionFinal !== undefined;

    if (hasAcademicConclusion) {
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

  /**
   * Resuelve el contexto académico real de una solicitud del alumno reutilizando
   * la fuente única de verdad en Capa 2 (OBS-24 y Secciones 8 y 9 de F.2-R2).
   */
  public getStudentRequestContext(request: PreRegistrationRequest): {
    consistency: RequestEnrollmentConsistency;
    academicAssignment: AuthoritativeAcademicAssignment;
    isApprovedPendingEnrollment: boolean;
  } {
    const students = dbRepository.getStudents();
    const enrollments = dbRepository.getEnrollments();
    const consistency = resolveRequestEnrollmentConsistency(request, students, enrollments);
    const academicAssignment = resolveAuthoritativeAcademicAssignment(
      request,
      consistency,
      enrollments
    );
    return {
      consistency,
      academicAssignment,
      isApprovedPendingEnrollment:
        request.estado === 'APROBADA' &&
        consistency.scenario === 'APROBADA_PENDIENTE_INSCRIPCION',
    };
  }

  // -------------------------------------------------------------------------
  // CANCELACIÓN DE INSCRIPCIÓN (DELEGADA AL SERVICIO ENDURECIDO F.2.6)
  // -------------------------------------------------------------------------
  public cancelEnrollment(
    enrollmentId: string,
    motivo: string = ''
  ): AdminOperationResult<Enrollment> {
    return adminPortalService.cancelEnrollment(enrollmentId, motivo);
  }

  /**
   * Método heredado bloqueado fail-closed en F.2:
   * No permite evadir la separación obligatoria entre prerregistro,
   * aprobación administrativa y confirmación efectiva de inscripción.
   */
  public enrollStudent(
    _student: Student | { id: string; boleta: string; rfc?: string; nombreCompleto: string; carrera: CareerUPIICSA },
    _activityId: string
  ): AdminOperationResult<Enrollment> {
    const auth = authorizeLocalOperation('ENROLLMENTS_CONFIRM');
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }
    return {
      success: false,
      code: 'INVALID_TRANSITION',
      message:
        'Inscripción directa deshabilitada (F.2): las inscripciones requieren solicitud revisada, aprobación administrativa y confirmación independiente.',
    };
  }
}

export const enrollmentService = new EnrollmentService();
