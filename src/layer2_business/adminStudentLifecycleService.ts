// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: SERVICIO ADMINISTRATIVO DE CICLO DE VIDA DE ALUMNOS Y BAJAS (FASE F.4)
// ============================================================================
// - Autorización fail-closed vía `adminAuthorizationPolicy.ts` (solo ADMINISTRATIVO).
// - Fuente única de verdad: `dbRepository`, `teacherPortalRepository`, `notificationRepository`.
// - Persistencia coordinada con rollback local vía `dbRepository.commitCoherentBatch`
//   (no constituye transacción ACID de PostgreSQL; documentado para migración Supabase).
// - Eventos de auditoría estandarizados:
//   STUDENT_CREATED, STUDENT_UPDATED, STUDENT_TEMPORARY_WITHDRAWAL,
//   STUDENT_PERMANENT_WITHDRAWAL, STUDENT_REACTIVATED,
//   ENROLLMENT_WITHDRAWN, GROUP_CAPACITY_RELEASED.
// ============================================================================

import type {
  AuditSecurityLog,
  CelexCourse,
  Enrollment,
  PreRegistrationRequest,
  Student,
  StudentAdministrativeStatus,
  StudentAdminStatusHistoryEntry,
  StudentNotification,
  TipoAspirante,
} from '../types';
import { dbRepository } from '../layer3_data/dbRepository';
import { notificationRepository } from '../layer3_data/notificationRepository';
import { teacherPortalRepository } from '../layer3_data/teacherPortalRepository';
import {
  authorizeLocalOperation,
  type AuthorizationErrorCode,
  type AuthorizationOptions,
  type AuthorizedActor,
} from './adminAuthorizationPolicy';
import {
  inspectRequestDocument,
  inspectRequestPayment,
  type ParsedDocumentMetadata,
  type ParsedPaymentValidation,
} from './adminDocumentAndPaymentRules';
import { resolveEnrollmentAttendance } from './coordinationRules';
import {
  evaluateEnrollmentWithdrawal,
  evaluateStudentLifecycleTransition,
  evaluateStudentWithdrawalDependencies,
  getStudentAdminStatusLabel,
  isEnrollmentBelongingToStudent,
  isRequestBelongingToStudent,
  MIN_LIFECYCLE_REASON_LENGTH,
  normalizeSearchText,
  resolveStudentAdminStatus,
  STUDENT_ACTIVE_ENROLLMENT_STATUSES,
  validateStudentCreateInput,
  validateStudentUpdateInput,
  type CreateStudentInput,
  type StudentWithdrawalDependencies,
  type UpdateStudentInput,
} from './studentLifecycleRules';
import { layerLogger } from './layerLogger';
import {
  formatMexicoCityCalendarDate,
  toCanonicalIsoTimestamp,
} from '../utils/mexicoDateTime';

export type StudentLifecycleErrorCode =
  | AuthorizationErrorCode
  | 'STUDENT_NOT_FOUND'
  | 'STUDENT_DUPLICATE_IDENTIFIER'
  | 'STUDENT_DUPLICATE_EMAIL'
  | 'INVALID_STUDENT_DATA'
  | 'PROTECTED_FIELD_MODIFICATION'
  | 'STUDENT_HAS_ACTIVE_DEPENDENCIES'
  | 'INVALID_TRANSITION'
  | 'PERMANENT_WITHDRAWAL_REACTIVATION_BLOCKED'
  | 'REASON_REQUIRED'
  | 'CONFIRMATION_REQUIRED'
  | 'ENROLLMENT_NOT_FOUND'
  | 'ALREADY_CANCELLED'
  | 'PROTECTED_HISTORICAL_RECORD'
  | 'DUPLICATE_CAPACITY_RELEASE'
  | 'UNKNOWN_CAPACITY_ORIGIN'
  | 'PERSISTENCE_ERROR';

export interface StudentLifecycleResult<T = undefined> {
  success: boolean;
  code?: StudentLifecycleErrorCode;
  message: string;
  data?: T;
  student?: Student;
  enrollment?: Enrollment;
  auditEntries?: AuditSecurityLog[];
  dependencies?: StudentWithdrawalDependencies;
}

export interface AdminStudentDirectoryFilters {
  search?: string;
  estadoAdministrativo?: StudentAdministrativeStatus | 'TODOS';
  tipoAspirante?: TipoAspirante | 'TODOS';
  carrera?: string;
}

export interface AdminStudentDirectoryRow {
  student: Student;
  estadoAdministrativo: StudentAdministrativeStatus;
  estadoLabel: string;
  activeEnrollmentsCount: number;
  historicalEnrollmentsCount: number;
  cancelledEnrollmentsCount: number;
  requestsCount: number;
  associatedFolios: string[];
  canWithdrawTemporarily: boolean;
  canWithdrawPermanently: boolean;
  canReactivate: boolean;
}

export interface AdminStudentsWorkspace {
  indicators: {
    totalAlumnos: number;
    activos: number;
    bajaTemporal: number;
    bajaDefinitiva: number;
    conInscripcionesActivas: number;
  };
  students: AdminStudentDirectoryRow[];
  availableCareers: string[];
}

export interface StudentDossierDocumentSummary {
  requestId: string;
  folio: string;
  cursoNombre: string;
  requestStatus: PreRegistrationRequest['estado'];
  documentInfo: ParsedDocumentMetadata;
  paymentInfo: ParsedPaymentValidation;
  referenciaPago: string;
  montoPago: number;
  storageNotice: string;
}

export interface StudentDossierEnrollmentRow {
  enrollment: Enrollment;
  course?: CelexCourse;
  attendanceDisplay: string;
  canWithdraw: boolean;
  withdrawBlockReason?: string;
  originRequestFolio?: string;
}

export interface AdminStudentDetailData {
  student: Student;
  estadoAdministrativo: StudentAdministrativeStatus;
  estadoLabel: string;
  cuentaAccesoNotice: string;
  requests: PreRegistrationRequest[];
  activeEnrollments: StudentDossierEnrollmentRow[];
  historicalEnrollments: StudentDossierEnrollmentRow[];
  cancelledEnrollments: StudentDossierEnrollmentRow[];
  documentsAndPayments: StudentDossierDocumentSummary[];
  dependencies: StudentWithdrawalDependencies;
  lifecycleHistory: StudentAdminStatusHistoryEntry[];
  auditHistory: AuditSecurityLog[];
}

export interface StudentWithdrawalInput {
  motivo: string;
  observaciones?: string;
  confirmed: boolean;
  confirmedIrreversible?: boolean;
}

export interface StudentReactivationInput {
  motivo: string;
  observaciones?: string;
  confirmed: boolean;
}

export interface EnrollmentWithdrawalInput {
  motivo: string;
  confirmed: boolean;
}

function createCorrelationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `corr-f4-${crypto.randomUUID()}`;
  }
  return `corr-f4-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function generateStableStudentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `alu-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `alu-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function buildAuditEntry(params: {
  actor: AuthorizedActor;
  accion:
    | 'STUDENT_CREATED'
    | 'STUDENT_UPDATED'
    | 'STUDENT_TEMPORARY_WITHDRAWAL'
    | 'STUDENT_PERMANENT_WITHDRAWAL'
    | 'STUDENT_REACTIVATED'
    | 'ENROLLMENT_WITHDRAWN'
    | 'GROUP_CAPACITY_RELEASED';
  entidad: 'Student' | 'Enrollment' | 'CelexCourse';
  entidadId: string;
  correlationId: string;
  estadoAnterior?: string;
  estadoPosterior?: string;
  motivo?: string;
  detalles: string;
  nivelSeguridad: AuditSecurityLog['nivelSeguridad'];
  resultado: 'PERMITIDO' | 'RECHAZADO' | 'ERROR';
}): AuditSecurityLog {
  return {
    id: `aud-f4-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: toCanonicalIsoTimestamp(),
    usuario: `${params.actor.nombre} (${params.actor.identificador})`,
    rol: params.actor.rol,
    accion: params.accion,
    ipOrigen: 'LOCAL_DEMO_SIN_RED',
    detalles: params.detalles,
    modulo: 'CELEX',
    nivelSeguridad: params.nivelSeguridad,
    actorId: params.actor.id,
    entidad: params.entidad,
    entidadId: params.entidadId,
    correlationId: params.correlationId,
    estadoAnterior: params.estadoAnterior,
    estadoPosterior: params.estadoPosterior,
    motivo: params.motivo,
    resultado: params.resultado,
    origenEntorno: 'DEMO_ISOLATED_LOCAL',
  };
}

function resolveStudentNotificationRecipient(student: Student | undefined, fallbackId?: string): string {
  if (student) {
    return (student.boleta || student.rfc || student.id || '').trim();
  }
  return (fallbackId || '').trim();
}

function prepareStudentNotificationEntry(
  recipientKey: string,
  notification: StudentNotification
): Array<{ key: string; serialized: string }> {
  if (!recipientKey) return [];
  const prepared = notificationRepository.prepareAppendStorageEntry(recipientKey, notification);
  return prepared ? [prepared] : [];
}

class AdminStudentLifecycleService {
  /**
   * F.4.1 — Directorio administrativo de alumnos e indicadores dinámicos.
   */
  public getStudentsWorkspace(
    filters: AdminStudentDirectoryFilters = {},
    options?: AuthorizationOptions
  ): StudentLifecycleResult<AdminStudentsWorkspace> {
    const auth = authorizeLocalOperation('STUDENTS_READ_ALL', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const allStudents = dbRepository.getStudents();
    const allRequests = dbRepository.getRequests();
    const allEnrollments = dbRepository.getEnrollments();

    const rows: AdminStudentDirectoryRow[] = allStudents.map((student) => {
      const estadoAdministrativo = resolveStudentAdminStatus(student);
      const studentEnrollments = allEnrollments.filter((e) =>
        isEnrollmentBelongingToStudent(e, student)
      );
      const studentRequests = allRequests.filter((r) => isRequestBelongingToStudent(r, student));

      const activeEnrollmentsCount = studentEnrollments.filter((e) =>
        STUDENT_ACTIVE_ENROLLMENT_STATUSES.has(e.estado)
      ).length;
      const historicalEnrollmentsCount = studentEnrollments.filter(
        (e) => e.estado === 'ACREDITADO'
      ).length;
      const cancelledEnrollmentsCount = studentEnrollments.filter(
        (e) => e.estado === 'CANCELADO'
      ).length;

      const folioSet = new Set<string>();
      for (const r of studentRequests) if (r.folio) folioSet.add(r.folio);
      for (const e of studentEnrollments) if (e.folio) folioSet.add(e.folio);

      return {
        student,
        estadoAdministrativo,
        estadoLabel: getStudentAdminStatusLabel(estadoAdministrativo),
        activeEnrollmentsCount,
        historicalEnrollmentsCount,
        cancelledEnrollmentsCount,
        requestsCount: studentRequests.length,
        associatedFolios: Array.from(folioSet),
        canWithdrawTemporarily: estadoAdministrativo === 'ACTIVO',
        canWithdrawPermanently:
          estadoAdministrativo === 'ACTIVO' || estadoAdministrativo === 'BAJA_TEMPORAL',
        canReactivate: estadoAdministrativo === 'BAJA_TEMPORAL',
      };
    });

    const indicators = {
      totalAlumnos: rows.length,
      activos: rows.filter((r) => r.estadoAdministrativo === 'ACTIVO').length,
      bajaTemporal: rows.filter((r) => r.estadoAdministrativo === 'BAJA_TEMPORAL').length,
      bajaDefinitiva: rows.filter((r) => r.estadoAdministrativo === 'BAJA_DEFINITIVA').length,
      conInscripcionesActivas: rows.filter((r) => r.activeEnrollmentsCount > 0).length,
    };

    const careerSet = new Set<string>();
    for (const r of rows) {
      if (r.student.carrera) careerSet.add(r.student.carrera);
    }

    const q = normalizeSearchText(filters.search);
    const statusFilter =
      filters.estadoAdministrativo && filters.estadoAdministrativo !== 'TODOS'
        ? filters.estadoAdministrativo
        : null;
    const typeFilter =
      filters.tipoAspirante && filters.tipoAspirante !== 'TODOS' ? filters.tipoAspirante : null;
    const careerFilter = filters.carrera && filters.carrera !== 'TODOS' ? filters.carrera : null;

    const filtered = rows.filter((row) => {
      if (statusFilter && row.estadoAdministrativo !== statusFilter) return false;
      if (typeFilter && row.student.tipoAspirante !== typeFilter) return false;
      if (careerFilter && row.student.carrera !== careerFilter) return false;
      if (q) {
        const haystack = [
          row.student.nombreCompleto,
          row.student.boleta,
          row.student.rfc,
          row.student.curp,
          row.student.correo,
          row.student.id,
          ...row.associatedFolios,
        ].map(normalizeSearchText);
        if (!haystack.some((item) => item.includes(q))) return false;
      }
      return true;
    });

    return {
      success: true,
      message: 'Directorio administrativo de alumnos recuperado.',
      data: {
        indicators,
        students: filtered,
        availableCareers: Array.from(careerSet).sort((a, b) => a.localeCompare(b, 'es-MX')),
      },
    };
  }

  /**
   * F.4.3 & F.4.9 — Consulta detallada y expediente administrativo consolidado del alumno.
   */
  public getStudentDetail(
    studentId: string,
    options?: AuthorizationOptions
  ): StudentLifecycleResult<AdminStudentDetailData> {
    const auth = authorizeLocalOperation('STUDENTS_READ_ALL', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const student = dbRepository.getStudentById(studentId);
    if (!student) {
      return {
        success: false,
        code: 'STUDENT_NOT_FOUND',
        message: 'No se encontró el expediente del alumno solicitado.',
      };
    }

    const allRequests = dbRepository.getRequests();
    const allEnrollments = dbRepository.getEnrollments();
    const allCourses = dbRepository.getActivities();
    const allAttendance = teacherPortalRepository.getAttendance();
    const allAuditLogs = dbRepository.getAuditLogs();

    const courseById = new Map(allCourses.map((c) => [c.id, c]));
    const studentRequests = allRequests.filter((r) => isRequestBelongingToStudent(r, student));
    const studentEnrollments = allEnrollments.filter((e) =>
      isEnrollmentBelongingToStudent(e, student)
    );
    const requestById = new Map(studentRequests.map((r) => [r.id, r]));

    const buildEnrollmentRow = (enr: Enrollment): StudentDossierEnrollmentRow => {
      const course = courseById.get(enr.actividadId);
      const enrAtt = allAttendance.filter((a) => a.enrollmentId === enr.id);
      const resolvedAtt = resolveEnrollmentAttendance(enr, enrAtt);
      const withdrawEval = evaluateEnrollmentWithdrawal(enr, course, allEnrollments);
      const originReq = enr.solicitudOrigenId ? requestById.get(enr.solicitudOrigenId) : undefined;
      return {
        enrollment: enr,
        course,
        attendanceDisplay: resolvedAtt.displayLabel,
        canWithdraw: withdrawEval.allowed,
        withdrawBlockReason: withdrawEval.allowed ? undefined : withdrawEval.reason,
        originRequestFolio: originReq?.folio || enr.folio,
      };
    };

    const enrollmentRows = studentEnrollments.map(buildEnrollmentRow);
    const activeEnrollments = enrollmentRows.filter((r) =>
      STUDENT_ACTIVE_ENROLLMENT_STATUSES.has(r.enrollment.estado)
    );
    const historicalEnrollments = enrollmentRows.filter(
      (r) => r.enrollment.estado === 'ACREDITADO'
    );
    const cancelledEnrollments = enrollmentRows.filter((r) => r.enrollment.estado === 'CANCELADO');

    const documentsAndPayments: StudentDossierDocumentSummary[] = studentRequests.map((req) => ({
      requestId: req.id,
      folio: req.folio,
      cursoNombre: req.cursoNombre,
      requestStatus: req.estado,
      documentInfo: inspectRequestDocument(req),
      paymentInfo: inspectRequestPayment(req),
      referenciaPago: req.numeroReferenciaPago,
      montoPago: req.montoPago,
      storageNotice:
        'Entorno DEMO_ISOLATED: los metadatos locales de documentos y comprobantes no equivalen a archivos almacenados ni recuperables desde Supabase Storage.',
    }));

    const dependencies = evaluateStudentWithdrawalDependencies(
      student,
      allRequests,
      allEnrollments
    );

    const relatedEntityIds = new Set<string>([
      student.id,
      ...studentRequests.map((r) => r.id),
      ...studentEnrollments.map((e) => e.id),
    ]);
    const auditHistory = allAuditLogs.filter(
      (log) =>
        (log.entidadId && relatedEntityIds.has(log.entidadId)) ||
        log.detalles.includes(student.boleta) ||
        log.detalles.includes(student.id)
    );

    const estadoAdministrativo = resolveStudentAdminStatus(student);
    const cuentaAccesoNotice =
      student.cuentaAccesoEstado === 'SIN_CUENTA_AUTH'
        ? 'Expediente administrativo sin cuenta de acceso real en Supabase Auth. El aprovisionamiento de credenciales depende de la futura integración segura de identidades.'
        : 'Expediente con acceso demostrativo local (DEMO_ISOLATED). No representa una cuenta real en Supabase Auth.';

    return {
      success: true,
      message: 'Expediente administrativo del alumno recuperado.',
      data: {
        student,
        estadoAdministrativo,
        estadoLabel: getStudentAdminStatusLabel(estadoAdministrativo),
        cuentaAccesoNotice,
        requests: studentRequests,
        activeEnrollments,
        historicalEnrollments,
        cancelledEnrollments,
        documentsAndPayments,
        dependencies,
        lifecycleHistory: student.historialEstadosAdmin || [],
        auditHistory,
      },
      student,
    };
  }

  /**
   * F.4.2 — Alta administrativa de alumnos (Comunidad IPN y Público externo).
   * No crea inscripciones, no consume cupos, no crea pagos, no crea cuentas Supabase Auth
   * ni genera/expone contraseñas en texto plano.
   */
  public createStudent(
    input: CreateStudentInput,
    options?: AuthorizationOptions
  ): StudentLifecycleResult<Student> {
    const auth = authorizeLocalOperation('STUDENTS_CREATE', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const existingStudents = dbRepository.getStudents();
    const validation = validateStudentCreateInput(input, existingStudents);
    if (!validation.ok) {
      return {
        success: false,
        code: validation.error.code,
        message: validation.error.message,
      };
    }

    const nowIso = toCanonicalIsoTimestamp();
    const correlationId = createCorrelationId();
    const studentId = generateStableStudentId();
    const norm = validation.normalized;

    const initialHistoryEntry: StudentAdminStatusHistoryEntry = {
      id: `sth-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      correlationId,
      fecha: nowIso,
      accion: 'STUDENT_CREATED',
      estadoAnterior: null,
      estadoPosterior: 'ACTIVO',
      actorId: auth.actor.id,
      actorNombre: auth.actor.nombre,
      actorRol: auth.actor.rol,
      motivo: 'Alta administrativa de expediente en Portal Administrativo CELEX.',
    };

    const newStudent: Student = {
      id: studentId,
      boleta: norm.boleta,
      rfc: norm.rfc,
      curp: norm.curp,
      nombreCompleto: norm.nombreCompleto,
      correo: norm.correo,
      telefono: norm.telefono,
      tipoAspirante: norm.tipoAspirante,
      carrera: norm.carrera,
      unidadAcademica: norm.unidadAcademica,
      institucionProcedencia: norm.institucionProcedencia,
      semestre: norm.semestre,
      turno: norm.turno,
      nivelesAcreditados: [],
      creditosAcumulados: 0,
      fechaRegistro: formatMexicoCityCalendarDate(),
      estadoAdministrativo: 'ACTIVO',
      fechaCambioEstado: nowIso,
      actualizadoEn: nowIso,
      actualizadoPorId: auth.actor.id,
      cuentaAccesoEstado: 'SIN_CUENTA_AUTH',
      historialEstadosAdmin: [initialHistoryEntry],
    };

    const auditEntry = buildAuditEntry({
      actor: auth.actor,
      accion: 'STUDENT_CREATED',
      entidad: 'Student',
      entidadId: newStudent.id,
      correlationId,
      estadoAnterior: undefined,
      estadoPosterior: 'ACTIVO',
      motivo: 'Alta administrativa de expediente',
      detalles: `Alta administrativa de expediente ${newStudent.id} (${newStudent.boleta}, ${newStudent.tipoAspirante}). Sin consumo de cupo, sin inscripción automática y sin aprovisionamiento de cuenta Supabase Auth.`,
      nivelSeguridad: 'SUCCESS',
      resultado: 'PERMITIDO',
    });

    const nextStudents = [newStudent, ...existingStudents];
    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];

    try {
      dbRepository.commitCoherentBatch({
        students: nextStudents,
        auditLogs: nextLogs,
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error al persistir el alta administrativa del alumno. No se aplicaron cambios.',
      };
    }

    layerLogger.addLog('CAPA_2_NEGOCIO', 'STUDENT_CREATED', `Alumno ${newStudent.id} creado.`, {
      studentId: newStudent.id,
      tipoAspirante: newStudent.tipoAspirante,
    });

    return {
      success: true,
      message: `Expediente administrativo registrado para ${newStudent.nombreCompleto} (${newStudent.boleta}).`,
      data: newStudent,
      student: newStudent,
      auditEntries: [auditEntry],
    };
  }

  /**
   * F.4.3 — Edición controlada de campos autorizados del alumno.
   * Bloquea cualquier intento de modificar identificadores o campos históricos.
   */
  public updateStudent(
    studentId: string,
    patch: UpdateStudentInput,
    options?: AuthorizationOptions
  ): StudentLifecycleResult<Student> {
    const auth = authorizeLocalOperation('STUDENTS_UPDATE', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const students = dbRepository.getStudents();
    const index = students.findIndex((s) => s.id === studentId);
    if (index < 0) {
      return {
        success: false,
        code: 'STUDENT_NOT_FOUND',
        message: 'No se encontró el expediente del alumno para editar.',
      };
    }

    const current = students[index];
    const validation = validateStudentUpdateInput(current, patch);
    if (!validation.ok) {
      return {
        success: false,
        code: validation.code,
        message: validation.message,
      };
    }

    const nowIso = toCanonicalIsoTimestamp();
    const correlationId = createCorrelationId();
    const updatedStudent: Student = {
      ...current,
      ...validation.changes,
      actualizadoEn: nowIso,
      actualizadoPorId: auth.actor.id,
    };

    const currentStatus = resolveStudentAdminStatus(current);
    const auditEntry = buildAuditEntry({
      actor: auth.actor,
      accion: 'STUDENT_UPDATED',
      entidad: 'Student',
      entidadId: current.id,
      correlationId,
      estadoAnterior: currentStatus,
      estadoPosterior: currentStatus,
      motivo: `Actualización de campos autorizados: ${validation.changedFields.join(', ')}`,
      detalles: `Expediente ${current.id} (${current.boleta}) actualizado en campos permitidos: ${validation.changedFields.join(', ')}. Identificadores y datos históricos intactos.`,
      nivelSeguridad: 'INFO',
      resultado: 'PERMITIDO',
    });

    const nextStudents = [...students];
    nextStudents[index] = updatedStudent;
    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];

    try {
      dbRepository.commitCoherentBatch({
        students: nextStudents,
        auditLogs: nextLogs,
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error al persistir la modificación del expediente. No se aplicaron cambios.',
      };
    }

    return {
      success: true,
      message: `Datos actualizados correctamente para ${updatedStudent.nombreCompleto}.`,
      data: updatedStudent,
      student: updatedStudent,
      auditEntries: [auditEntry],
    };
  }

  /**
   * F.4.5 — Baja temporal del alumno.
   * Bloquea si existen inscripciones activas o solicitudes pendientes incompatibles.
   * No cancela inscripciones ni libera cupos automáticamente.
   */
  public withdrawStudentTemporarily(
    studentId: string,
    input: StudentWithdrawalInput,
    options?: AuthorizationOptions
  ): StudentLifecycleResult<Student> {
    const auth = authorizeLocalOperation('STUDENTS_LIFECYCLE_MANAGE', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    if (!input.confirmed) {
      return {
        success: false,
        code: 'CONFIRMATION_REQUIRED',
        message: 'Debes confirmar explícitamente la operación de baja temporal.',
      };
    }

    const cleanReason = (input.motivo || '').trim();
    if (cleanReason.length < MIN_LIFECYCLE_REASON_LENGTH) {
      return {
        success: false,
        code: 'REASON_REQUIRED',
        message: `Debes capturar un motivo obligatorio (mínimo ${MIN_LIFECYCLE_REASON_LENGTH} caracteres) para aplicar la baja temporal.`,
      };
    }

    const students = dbRepository.getStudents();
    const index = students.findIndex((s) => s.id === studentId);
    if (index < 0) {
      return {
        success: false,
        code: 'STUDENT_NOT_FOUND',
        message: 'No se encontró el expediente del alumno.',
      };
    }

    const current = students[index];
    const currentStatus = resolveStudentAdminStatus(current);
    const transition = evaluateStudentLifecycleTransition(currentStatus, 'BAJA_TEMPORAL');
    if (!transition.allowed) {
      return {
        success: false,
        code: transition.code || 'INVALID_TRANSITION',
        message: transition.reason || 'Transición administrativa no permitida.',
      };
    }

    const dependencies = evaluateStudentWithdrawalDependencies(
      current,
      dbRepository.getRequests(),
      dbRepository.getEnrollments()
    );
    if (!dependencies.canWithdraw) {
      return {
        success: false,
        code: 'STUDENT_HAS_ACTIVE_DEPENDENCIES',
        message: dependencies.blockingReasons[0],
        dependencies,
      };
    }

    const nowIso = toCanonicalIsoTimestamp();
    const correlationId = createCorrelationId();
    const cleanObs = (input.observaciones || '').trim() || undefined;

    const historyEntry: StudentAdminStatusHistoryEntry = {
      id: `sth-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      correlationId,
      fecha: nowIso,
      accion: 'STUDENT_TEMPORARY_WITHDRAWAL',
      estadoAnterior: currentStatus,
      estadoPosterior: 'BAJA_TEMPORAL',
      actorId: auth.actor.id,
      actorNombre: auth.actor.nombre,
      actorRol: auth.actor.rol,
      motivo: cleanReason,
      observaciones: cleanObs,
    };

    const updatedStudent: Student = {
      ...current,
      estadoAdministrativo: 'BAJA_TEMPORAL',
      motivoBaja: cleanReason,
      observacionesEstado: cleanObs,
      fechaCambioEstado: nowIso,
      actualizadoEn: nowIso,
      actualizadoPorId: auth.actor.id,
      historialEstadosAdmin: [historyEntry, ...(current.historialEstadosAdmin || [])],
    };

    const auditEntry = buildAuditEntry({
      actor: auth.actor,
      accion: 'STUDENT_TEMPORARY_WITHDRAWAL',
      entidad: 'Student',
      entidadId: current.id,
      correlationId,
      estadoAnterior: currentStatus,
      estadoPosterior: 'BAJA_TEMPORAL',
      motivo: cleanReason,
      detalles: `Baja temporal aplicada al expediente ${current.id} (${current.boleta}). Historial, solicitudes y documentos preservados; sin alteración automática de cupos ni cuentas Supabase Auth.`,
      nivelSeguridad: 'WARNING',
      resultado: 'PERMITIDO',
    });

    const recipientKey = resolveStudentNotificationRecipient(current);
    const notif: StudentNotification = {
      id: `notif-stu-baja-temp-${current.id}-${(current.historialEstadosAdmin || []).length + 1}`,
      recipientId: recipientKey,
      title: 'Baja temporal registrada en tu expediente CELEX',
      description: 'Tu expediente administrativo quedó en estado Baja temporal.',
      detail: `Personal administrativo registró una baja temporal en tu expediente (${current.boleta}) el ${formatMexicoCityCalendarDate(new Date(nowIso))}. Motivo: ${cleanReason}. Tu historial académico y documentos permanecen conservados; mientras dure este estado no podrás registrar nuevas solicitudes de prerregistro.`,
      category: 'Servicios académicos',
      createdAt: nowIso,
      priority: 'ALTA',
      requiresAttention: true,
      isRead: false,
      relatedReference: current.boleta,
      targetTab: 'perfil',
      targetLabel: 'Consultar mi perfil',
    };

    const nextStudents = [...students];
    nextStudents[index] = updatedStudent;
    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];
    const extraStorageEntries = prepareStudentNotificationEntry(recipientKey, notif);

    try {
      dbRepository.commitCoherentBatch({
        students: nextStudents,
        auditLogs: nextLogs,
        extraStorageEntries,
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error al persistir la baja temporal. Se revirtieron cambios parciales.',
      };
    }

    return {
      success: true,
      message: `Baja temporal aplicada correctamente a ${updatedStudent.nombreCompleto}.`,
      data: updatedStudent,
      student: updatedStudent,
      auditEntries: [auditEntry],
    };
  }

  /**
   * F.4.6 — Baja definitiva lógica del alumno (NUNCA física).
   * Exige motivo obligatorio y confirmación reforzada. Conserva todos los registros históricos.
   */
  public withdrawStudentPermanently(
    studentId: string,
    input: StudentWithdrawalInput,
    options?: AuthorizationOptions
  ): StudentLifecycleResult<Student> {
    const auth = authorizeLocalOperation('STUDENTS_LIFECYCLE_MANAGE', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    if (!input.confirmed || !input.confirmedIrreversible) {
      return {
        success: false,
        code: 'CONFIRMATION_REQUIRED',
        message:
          'La baja definitiva lógica requiere confirmación explícita reforzada reconociendo que la reactivación queda bloqueada hasta política institucional autorizada.',
      };
    }

    const cleanReason = (input.motivo || '').trim();
    if (cleanReason.length < MIN_LIFECYCLE_REASON_LENGTH) {
      return {
        success: false,
        code: 'REASON_REQUIRED',
        message: `Debes capturar un motivo obligatorio (mínimo ${MIN_LIFECYCLE_REASON_LENGTH} caracteres) para aplicar la baja definitiva lógica.`,
      };
    }

    const students = dbRepository.getStudents();
    const index = students.findIndex((s) => s.id === studentId);
    if (index < 0) {
      return {
        success: false,
        code: 'STUDENT_NOT_FOUND',
        message: 'No se encontró el expediente del alumno.',
      };
    }

    const current = students[index];
    const currentStatus = resolveStudentAdminStatus(current);
    const transition = evaluateStudentLifecycleTransition(currentStatus, 'BAJA_DEFINITIVA');
    if (!transition.allowed) {
      return {
        success: false,
        code: transition.code || 'INVALID_TRANSITION',
        message: transition.reason || 'Transición administrativa no permitida.',
      };
    }

    const dependencies = evaluateStudentWithdrawalDependencies(
      current,
      dbRepository.getRequests(),
      dbRepository.getEnrollments()
    );
    if (!dependencies.canWithdraw) {
      return {
        success: false,
        code: 'STUDENT_HAS_ACTIVE_DEPENDENCIES',
        message: dependencies.blockingReasons[0],
        dependencies,
      };
    }

    const nowIso = toCanonicalIsoTimestamp();
    const correlationId = createCorrelationId();
    const cleanObs = (input.observaciones || '').trim() || undefined;

    const historyEntry: StudentAdminStatusHistoryEntry = {
      id: `sth-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      correlationId,
      fecha: nowIso,
      accion: 'STUDENT_PERMANENT_WITHDRAWAL',
      estadoAnterior: currentStatus,
      estadoPosterior: 'BAJA_DEFINITIVA',
      actorId: auth.actor.id,
      actorNombre: auth.actor.nombre,
      actorRol: auth.actor.rol,
      motivo: cleanReason,
      observaciones: cleanObs,
    };

    const updatedStudent: Student = {
      ...current,
      estadoAdministrativo: 'BAJA_DEFINITIVA',
      motivoBaja: cleanReason,
      observacionesEstado: cleanObs,
      fechaCambioEstado: nowIso,
      actualizadoEn: nowIso,
      actualizadoPorId: auth.actor.id,
      historialEstadosAdmin: [historyEntry, ...(current.historialEstadosAdmin || [])],
    };

    const auditEntry = buildAuditEntry({
      actor: auth.actor,
      accion: 'STUDENT_PERMANENT_WITHDRAWAL',
      entidad: 'Student',
      entidadId: current.id,
      correlationId,
      estadoAnterior: currentStatus,
      estadoPosterior: 'BAJA_DEFINITIVA',
      motivo: cleanReason,
      detalles: `Baja definitiva lógica aplicada al expediente ${current.id} (${current.boleta}). Registro conservado integralmente (sin eliminación física de alumno, solicitudes, inscripciones, calificaciones, asistencias ni auditoría).`,
      nivelSeguridad: 'CRITICAL',
      resultado: 'PERMITIDO',
    });

    const recipientKey = resolveStudentNotificationRecipient(current);
    const notif: StudentNotification = {
      id: `notif-stu-baja-def-${current.id}`,
      recipientId: recipientKey,
      title: 'Baja definitiva lógica registrada en tu expediente CELEX',
      description: 'Tu expediente administrativo quedó en estado Baja definitiva.',
      detail: `Personal administrativo registró una baja definitiva lógica en tu expediente (${current.boleta}) el ${formatMexicoCityCalendarDate(new Date(nowIso))}. Motivo: ${cleanReason}. Tu historial académico y registros previos se conservan íntegramente (no corresponde a eliminación física de datos). No es posible registrar nuevas solicitudes ni reactivar el expediente sin autorización institucional.`,
      category: 'Servicios académicos',
      createdAt: nowIso,
      priority: 'ALTA',
      requiresAttention: true,
      isRead: false,
      relatedReference: current.boleta,
      targetTab: 'historial',
      targetLabel: 'Consultar historial académico',
    };

    const nextStudents = [...students];
    nextStudents[index] = updatedStudent;
    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];
    const extraStorageEntries = prepareStudentNotificationEntry(recipientKey, notif);

    try {
      dbRepository.commitCoherentBatch({
        students: nextStudents,
        auditLogs: nextLogs,
        extraStorageEntries,
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error al persistir la baja definitiva lógica. Se revirtieron cambios parciales.',
      };
    }

    return {
      success: true,
      message: `Baja definitiva lógica aplicada a ${updatedStudent.nombreCompleto}. El expediente histórico permanece conservado.`,
      data: updatedStudent,
      student: updatedStudent,
      auditEntries: [auditEntry],
    };
  }

  /**
   * F.4.7 — Reactivación de alumnos en BAJA_TEMPORAL.
   * Bloquea reactivación de BAJA_DEFINITIVA. No restaura inscripciones canceladas ni reserva cupos.
   */
  public reactivateStudent(
    studentId: string,
    input: StudentReactivationInput,
    options?: AuthorizationOptions
  ): StudentLifecycleResult<Student> {
    const auth = authorizeLocalOperation('STUDENTS_LIFECYCLE_MANAGE', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    if (!input.confirmed) {
      return {
        success: false,
        code: 'CONFIRMATION_REQUIRED',
        message: 'Debes confirmar explícitamente la reactivación del alumno.',
      };
    }

    const cleanReason = (input.motivo || '').trim();
    if (cleanReason.length < MIN_LIFECYCLE_REASON_LENGTH) {
      return {
        success: false,
        code: 'REASON_REQUIRED',
        message: `Debes capturar un motivo obligatorio (mínimo ${MIN_LIFECYCLE_REASON_LENGTH} caracteres) para reactivar el expediente.`,
      };
    }

    const students = dbRepository.getStudents();
    const index = students.findIndex((s) => s.id === studentId);
    if (index < 0) {
      return {
        success: false,
        code: 'STUDENT_NOT_FOUND',
        message: 'No se encontró el expediente del alumno.',
      };
    }

    const current = students[index];
    const currentStatus = resolveStudentAdminStatus(current);
    const transition = evaluateStudentLifecycleTransition(currentStatus, 'ACTIVO');
    if (!transition.allowed) {
      return {
        success: false,
        code: transition.code || 'INVALID_TRANSITION',
        message: transition.reason || 'Transición de reactivación no permitida.',
      };
    }

    const nowIso = toCanonicalIsoTimestamp();
    const correlationId = createCorrelationId();
    const cleanObs = (input.observaciones || '').trim() || undefined;

    const historyEntry: StudentAdminStatusHistoryEntry = {
      id: `sth-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      correlationId,
      fecha: nowIso,
      accion: 'STUDENT_REACTIVATED',
      estadoAnterior: currentStatus,
      estadoPosterior: 'ACTIVO',
      actorId: auth.actor.id,
      actorNombre: auth.actor.nombre,
      actorRol: auth.actor.rol,
      motivo: cleanReason,
      observaciones: cleanObs,
    };

    const updatedStudent: Student = {
      ...current,
      estadoAdministrativo: 'ACTIVO',
      motivoBaja: undefined,
      observacionesEstado: cleanObs,
      fechaCambioEstado: nowIso,
      actualizadoEn: nowIso,
      actualizadoPorId: auth.actor.id,
      historialEstadosAdmin: [historyEntry, ...(current.historialEstadosAdmin || [])],
    };

    const auditEntry = buildAuditEntry({
      actor: auth.actor,
      accion: 'STUDENT_REACTIVATED',
      entidad: 'Student',
      entidadId: current.id,
      correlationId,
      estadoAnterior: currentStatus,
      estadoPosterior: 'ACTIVO',
      motivo: cleanReason,
      detalles: `Expediente ${current.id} (${current.boleta}) reactivado a estado ACTIVO. Identificador e historial conservados; no se restauran inscripciones canceladas ni se reservan cupos.`,
      nivelSeguridad: 'SUCCESS',
      resultado: 'PERMITIDO',
    });

    const recipientKey = resolveStudentNotificationRecipient(current);
    const notif: StudentNotification = {
      id: `notif-stu-react-${current.id}-${(current.historialEstadosAdmin || []).length + 1}`,
      recipientId: recipientKey,
      title: 'Expediente CELEX reactivado',
      description: 'Tu expediente administrativo ha regresado a estado Activo.',
      detail: `Personal administrativo reactivó tu expediente (${current.boleta}) el ${formatMexicoCityCalendarDate(new Date(nowIso))}. Motivo: ${cleanReason}. Ya eres elegible para registrar nuevas solicitudes conforme a las convocatorias vigentes. Las inscripciones dadas de baja previamente no se restauran automáticamente.`,
      category: 'Servicios académicos',
      createdAt: nowIso,
      priority: 'MEDIA',
      requiresAttention: false,
      isRead: false,
      relatedReference: current.boleta,
      targetTab: 'prerregistro',
      targetLabel: 'Ir a Prerregistro',
    };

    const nextStudents = [...students];
    nextStudents[index] = updatedStudent;
    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];
    const extraStorageEntries = prepareStudentNotificationEntry(recipientKey, notif);

    try {
      dbRepository.commitCoherentBatch({
        students: nextStudents,
        auditLogs: nextLogs,
        extraStorageEntries,
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error al persistir la reactivación del alumno. Se revirtieron cambios parciales.',
      };
    }

    return {
      success: true,
      message: `Expediente de ${updatedStudent.nombreCompleto} reactivado a estado Activo.`,
      data: updatedStudent,
      student: updatedStudent,
      auditEntries: [auditEntry],
    };
  }

  /**
   * F.4.8 — Baja académica administrativa de una inscripción individual con control estricto de cupo.
   * - Exige rol ADMINISTRATIVO (`ENROLLMENTS_CANCEL_ADMIN`), motivo y confirmación explícita.
   * - Libera exactamente 1 cupo cuando existe evidencia verificable; impide doble liberación
   *   y ocupaciones negativas; nunca altera `cupoMaximo` ni la solicitud original `APROBADA`.
   * - Emite auditoría `ENROLLMENT_WITHDRAWN` + `GROUP_CAPACITY_RELEASED` y notificación única al alumno.
   */
  public withdrawEnrollment(
    enrollmentId: string,
    input: EnrollmentWithdrawalInput,
    options?: AuthorizationOptions
  ): StudentLifecycleResult<Enrollment> {
    const auth = authorizeLocalOperation('ENROLLMENTS_CANCEL_ADMIN', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    if (!input.confirmed) {
      return {
        success: false,
        code: 'CONFIRMATION_REQUIRED',
        message: 'Debes confirmar explícitamente la baja académica de la inscripción.',
      };
    }

    const cleanReason = (input.motivo || '').trim();
    if (cleanReason.length < MIN_LIFECYCLE_REASON_LENGTH) {
      return {
        success: false,
        code: 'REASON_REQUIRED',
        message: `Debes capturar un motivo obligatorio (mínimo ${MIN_LIFECYCLE_REASON_LENGTH} caracteres) para dar de baja la inscripción.`,
      };
    }

    const enrollments = dbRepository.getEnrollments();
    const enrIndex = enrollments.findIndex((e) => e.id === enrollmentId);
    if (enrIndex < 0) {
      return {
        success: false,
        code: 'ENROLLMENT_NOT_FOUND',
        message: 'Inscripción académica no encontrada.',
      };
    }

    const enrollment = enrollments[enrIndex];
    const activities = dbRepository.getActivities();
    const courseIndex = activities.findIndex((c) => c.id === enrollment.actividadId);
    const course = courseIndex >= 0 ? activities[courseIndex] : undefined;

    const evaluation = evaluateEnrollmentWithdrawal(enrollment, course, enrollments);
    if (!evaluation.allowed) {
      return {
        success: false,
        code: evaluation.code || 'INVALID_TRANSITION',
        message: evaluation.reason || 'La inscripción no puede darse de baja.',
      };
    }

    const nowIso = toCanonicalIsoTimestamp();
    const correlationId = createCorrelationId();

    const updatedEnrollment: Enrollment = {
      ...enrollment,
      estado: 'CANCELADO',
      motivoCancelacion: cleanReason,
      canceladoEn: nowIso,
      canceladoPorId: auth.actor.id,
      canceladoPorRol: auth.actor.rol,
      cupoLiberado: evaluation.shouldReleaseSlot,
      cupoLiberadoEn: evaluation.shouldReleaseSlot ? nowIso : undefined,
    };

    const nextEnrollments = [...enrollments];
    nextEnrollments[enrIndex] = updatedEnrollment;

    let nextActivities: CelexCourse[] | undefined;
    if (courseIndex >= 0 && course && evaluation.shouldReleaseSlot) {
      nextActivities = [...activities];
      nextActivities[courseIndex] = {
        ...course,
        cupoOcupado: evaluation.nextOccupancy,
      };
    }

    const auditEntries: AuditSecurityLog[] = [
      buildAuditEntry({
        actor: auth.actor,
        accion: 'ENROLLMENT_WITHDRAWN',
        entidad: 'Enrollment',
        entidadId: enrollment.id,
        correlationId,
        estadoAnterior: enrollment.estado,
        estadoPosterior: 'CANCELADO',
        motivo: cleanReason,
        detalles: `Baja académica de inscripción ${enrollment.id} (folio ${enrollment.folio}, grupo ${enrollment.grupo}). Solicitud administrativa original y registros académicos previos conservados intactos.`,
        nivelSeguridad: 'WARNING',
        resultado: 'PERMITIDO',
      }),
    ];

    if (course && evaluation.shouldReleaseSlot) {
      auditEntries.push(
        buildAuditEntry({
          actor: auth.actor,
          accion: 'GROUP_CAPACITY_RELEASED',
          entidad: 'CelexCourse',
          entidadId: course.id,
          correlationId,
          estadoAnterior: `${evaluation.previousOccupancy}/${course.cupoMaximo}`,
          estadoPosterior: `${evaluation.nextOccupancy}/${course.cupoMaximo}`,
          motivo: cleanReason,
          detalles: `Liberado exactamente 1 cupo en ${course.nombre} (${course.codigoGrupo || course.subnivel}) por baja académica de ${enrollment.id}: ${evaluation.previousOccupancy}/${course.cupoMaximo} -> ${evaluation.nextOccupancy}/${course.cupoMaximo}.`,
          nivelSeguridad: 'INFO',
          resultado: 'PERMITIDO',
        })
      );
    }

    const student =
      dbRepository.getStudentById(enrollment.alumnoId) ||
      dbRepository.getStudentByBoleta(enrollment.alumnoBoleta);
    const recipientKey = resolveStudentNotificationRecipient(
      student,
      enrollment.alumnoBoleta || enrollment.alumnoId
    );
    const notif: StudentNotification = {
      id: `notif-enr-withdraw-${enrollment.id}`,
      recipientId: recipientKey,
      title: `Baja académica registrada — ${enrollment.actividadNombre}`,
      description: `Tu inscripción (${enrollment.id}) en el grupo ${enrollment.grupo} fue dada de baja.`,
      detail: `Personal administrativo registró la baja académica de tu inscripción ${enrollment.id} (folio ${enrollment.folio}) en ${enrollment.actividadNombre}, grupo ${enrollment.grupo}, el ${formatMexicoCityCalendarDate(new Date(nowIso))}. Motivo: ${cleanReason}. Tus registros previos se conservan como historial y la inscripción ya no figura como activa.`,
      category: 'Prerregistro e inscripciones',
      createdAt: nowIso,
      priority: 'ALTA',
      requiresAttention: true,
      isRead: false,
      relatedReference: enrollment.folio,
      targetTab: 'cursos',
      targetLabel: 'Ver en Mis cursos',
    };

    const nextLogs = [...auditEntries, ...dbRepository.getAuditLogs()];
    const extraStorageEntries = prepareStudentNotificationEntry(recipientKey, notif);

    try {
      dbRepository.commitCoherentBatch({
        enrollments: nextEnrollments,
        activities: nextActivities,
        auditLogs: nextLogs,
        extraStorageEntries,
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message:
          'Error de persistencia local al dar de baja la inscripción. Se revirtieron cambios parciales (sin liberar cupo ni generar notificación falsa).',
      };
    }

    layerLogger.addLog(
      'CAPA_2_NEGOCIO',
      'ENROLLMENT_WITHDRAWN',
      `Inscripción ${enrollment.id} dada de baja; cupo liberado=${evaluation.shouldReleaseSlot}.`,
      {
        enrollmentId: enrollment.id,
        previousOccupancy: evaluation.previousOccupancy,
        nextOccupancy: evaluation.nextOccupancy,
      }
    );

    return {
      success: true,
      message: evaluation.shouldReleaseSlot
        ? `Baja académica aplicada a ${enrollment.id} y liberado 1 cupo en ${course?.codigoGrupo || enrollment.grupo} (${evaluation.previousOccupancy} → ${evaluation.nextOccupancy}).`
        : `Baja académica aplicada a ${enrollment.id}.`,
      data: updatedEnrollment,
      enrollment: updatedEnrollment,
      auditEntries,
    };
  }
}

export const adminStudentLifecycleService = new AdminStudentLifecycleService();
