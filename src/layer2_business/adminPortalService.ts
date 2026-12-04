// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: SERVICIO ENDURECIDO DEL PORTAL ADMINISTRATIVO (FASE F.2)
// ============================================================================
// Implementa:
// - Autorización fail-closed vía adminAuthorizationPolicy.ts (F.2.1 / F.2.2)
// - Máquina de estados cerrada de solicitudes con aprobación separada de
//   confirmación efectiva de inscripción (F.2.3)
// - Confirmación segura con Student.id, profesorId real y snapshots históricos (F.2.4)
// - Control de cupos sin Math.min y reconciliación documentada (F.2.5)
// - Cancelación autorizada con liberación única y conservación histórica (F.2.6)
// - Asistencia inicial explícita SIN_REGISTRO (F.2.7)
// - Auditoría operativa local con actor/rol reales y sin IPs inventadas (F.2.8)
// ============================================================================

import type {
  AuditSecurityLog,
  CelexCourse,
  Enrollment,
  EnrollmentStatus,
  PreRegistrationRequest,
  PreRegistrationStatus,
  Student,
  StudentPortalFunctionalTab,
} from '../types';
import { dbRepository } from '../layer3_data/dbRepository';
import { notificationRepository } from '../layer3_data/notificationRepository';
import { layerLogger } from './layerLogger';
import {
  computeEffectiveOccupancy,
  resolveEnrollmentAttendance,
  type AttendanceDisplaySource,
} from './coordinationRules';
import { teacherPortalRepository } from '../layer3_data/teacherPortalRepository';
import {
  formatMexicoCityCalendarDate,
  parseComparableTimestampMs,
  resolveVerifiableUtcTimestamp,
  toCanonicalIsoTimestamp,
} from '../utils/mexicoDateTime';
import {
  authorizeAnyLocalOperation,
  authorizeLocalOperation,
  type AuthorizationErrorCode,
  type AuthorizationOptions,
  type AuthorizedActor,
} from './adminAuthorizationPolicy';
import {
  staticAcademicCatalogReader,
  type AcademicCatalogReader,
} from './catalogReadContracts';
import {
  classifyAdministrativeObservation,
  classifyRequestDashboardBucket,
  deriveAllowedRequestActions,
  evaluateApprovalPrerequisites,
  filterAndSortRequests,
  inspectRequestDocument,
  inspectRequestPayment,
  resolveAuthoritativeAcademicAssignment,
  resolveRequestEnrollmentConsistency,
  type AdminDashboardBucket,
  type AdministrativeObservationState,
  type AdminRequestFilters,
  type AllowedRequestActions,
  type ApprovalPrerequisitesCheck,
  type AuthoritativeAcademicAssignment,
  type ParsedDocumentMetadata,
  type ParsedPaymentValidation,
  type RequestEnrollmentConsistency,
} from './adminDocumentAndPaymentRules';
import {
  evaluateEnrollmentEligibility as runEnrollmentEligibilityRules,
  type CompatibleGroupOption,
  type EnrollmentEligibilityEvaluation,
  type ScheduleOverlapAdvisory,
} from './enrollmentEligibilityRules';
import type { StudentNotification } from '../types';

export type {
  CompatibleGroupOption,
  EnrollmentEligibilityEvaluation,
  ScheduleOverlapAdvisory,
};

export type AdminOperationErrorCode =
  | AuthorizationErrorCode
  | 'REQUEST_NOT_FOUND'
  | 'ENROLLMENT_NOT_FOUND'
  | 'COURSE_NOT_FOUND'
  | 'COURSE_INACTIVE'
  | 'COURSE_PERIOD_ENDED'
  | 'INVALID_COURSE_DATES'
  | 'GROUP_NOT_FOUND'
  | 'INCOMPATIBLE_GROUP'
  | 'INVALID_CAPACITY'
  | 'INVALID_TEACHER_ASSIGNMENT'
  | 'INVALID_TRANSITION'
  | 'PENDING_CORRECTION'
  | 'ALREADY_APPROVED'
  | 'ALREADY_CONFIRMED'
  | 'IDEMPOTENT_REPLAY'
  | 'ALREADY_CANCELLED'
  | 'PROTECTED_HISTORICAL_RECORD'
  | 'DUPLICATE_ACTIVE_ENROLLMENT'
  | 'CUPO_AGOTADO'
  | 'UNRESOLVABLE_STUDENT'
  | 'AMBIGUOUS_STUDENT_IDENTITY'
  | 'MISSING_ADMIN_REQUIREMENTS'
  | 'INCOMPLETE_APPROVAL_PREREQUISITES'
  | 'ENROLLMENT_LINKED_CANCELLATION_BLOCKED'
  | 'STUDENT_INACTIVE_STATUS'
  | 'REASON_REQUIRED'
  | 'FORBIDDEN_OWNERSHIP'
  | 'DOCUMENT_NOT_ATTACHED'
  | 'PAYMENT_NOT_ATTACHED'
  | 'ALREADY_REVIEWED_FOR_CURRENT_VERSION'
  | 'PERSISTENCE_ERROR';

export interface AdminRequestEnrichedRow {
  request: PreRegistrationRequest;
  course?: CelexCourse;
  documentInfo: ParsedDocumentMetadata;
  paymentInfo: ParsedPaymentValidation;
  observationState: AdministrativeObservationState;
  enrollmentConsistency: RequestEnrollmentConsistency;
  approvalPrerequisites: ApprovalPrerequisitesCheck;
  academicAssignment: AuthoritativeAcademicAssignment;
  dashboardBucket: AdminDashboardBucket;
  allowedActions: AllowedRequestActions;
}

export interface AdminDashboardSummary {
  totalSolicitudes: number;
  registradas: number;
  enRevision: number;
  requiereCorreccion: number;
  aprobadasPendientesInscripcion: number;
  conInscripcionConfirmadaOPreexistente: number;
  conInscripcionConfirmada: number;
  conInscripcionHistorica: number;
  conInscripcionCancelada: number;
  inconsistentes: number;
  totalConAlertaIntegridad: number;
  inscritas: number;
  rechazadas: number;
  canceladas: number;
  inscripcionesConfirmadas: number;
  recentRequests: AdminRequestEnrichedRow[];
  recentActivity: AuditSecurityLog[];
  lastUpdatedAt: string | null;
  lastUpdatedRecordId?: string | null;
}

export interface AdminProfileData {
  id: string;
  nombre: string;
  identificador: string;
  correo: string;
  rol: 'ADMINISTRATIVO';
  area?: string;
  authMode: 'DEMO_ISOLATED';
  sessionActive: true;
}

export interface AdminRequestHistoryItem {
  id: string;
  correlationId?: string;
  fecha: string;
  accion: string;
  estadoAnterior?: string | null;
  estadoPosterior?: string;
  actorLabel: string;
  motivo?: string;
}

export interface AdminRequestDetailData {
  id: string;
  folio: string;
  aspiranteNombre: string;
  identificador: string;
  tipoAspirante: PreRegistrationRequest['tipoAspirante'];
  carrera: PreRegistrationRequest['carrera'];
  correo: string;
  cursoId: string;
  cursoNombre: string;
  idioma: PreRegistrationRequest['idioma'];
  nivel: string;
  modalidad: PreRegistrationRequest['modalidad'];
  periodo: string | null;
  horario: string;
  fechaRegistro: string;
  fechaReenvio?: string;
  estado: PreRegistrationStatus;
  observacionesAdmin?: string;
  motivoRechazo?: string;
  motivoCancelacion?: string;
  inscripcionId?: string;
  documentInfo: ParsedDocumentMetadata;
  paymentInfo: ParsedPaymentValidation;
  observationState: AdministrativeObservationState;
  enrollmentConsistency: RequestEnrollmentConsistency;
  approvalPrerequisites: ApprovalPrerequisitesCheck;
  academicAssignment: AuthoritativeAcademicAssignment;
  allowedActions: AllowedRequestActions;
  history: AdminRequestHistoryItem[];
}

export interface AdminOperationResult<T = undefined> {
  success: boolean;
  alreadyReviewed?: boolean;
  idempotentReplay?: boolean;
  operationId?: string;
  code?: AdminOperationErrorCode;
  message: string;
  data?: T;
  request?: PreRegistrationRequest;
  enrollment?: Enrollment;
  auditEntry?: AuditSecurityLog;
  eligibility?: EnrollmentEligibilityEvaluation;
}

export interface RegularizeApprovedRequestInput {
  reviewDocument?: boolean;
  reviewPayment?: boolean;
  nota?: string;
}

export interface AdminEnrollmentsFilters {
  search?: string;
  idioma?: string;
  cursoId?: string;
  periodo?: string;
  grupo?: string;
  estado?:
    | 'TODOS'
    | 'PENDIENTE_INSCRIPCION'
    | 'PENDIENTE_REGULARIZACION'
    | 'ELEGIBLE_CONFIRMACION'
    | 'INSCRITO'
    | 'EN_CURSO'
    | 'ACREDITADO'
    | 'CANCELADO';
  sortOrder?: 'NEWEST' | 'OLDEST';
}

export interface AdminEnrollmentCandidateRow {
  request: PreRegistrationRequest;
  course?: CelexCourse;
  periodo: string;
  grupoPreferente: string;
  eligibility: EnrollmentEligibilityEvaluation;
}

export interface AdminEnrollmentRecordRow {
  enrollment: Enrollment;
  course?: CelexCourse;
  originRequest?: PreRegistrationRequest;
  periodo: string;
  modalidad: string;
  attendanceDisplay: string;
  attendanceSource: AttendanceDisplaySource;
  isHistorical: boolean;
  isActive: boolean;
  isCancelled: boolean;
}

export interface AdminEnrollmentsWorkspace {
  indicators: {
    aprobadasPendientesInscripcion: number;
    pendientesRegularizacion: number;
    elegiblesConfirmacion: number;
    inscripcionesActivasConfirmadas: number;
    inscripcionesHistoricasConcluidas: number;
    inscripcionesDadasDeBaja: number;
  };
  candidates: AdminEnrollmentCandidateRow[];
  enrollments: AdminEnrollmentRecordRow[];
  availableLanguages: string[];
  availableCourses: Array<{ id: string; nombre: string }>;
  availablePeriods: string[];
  availableGroups: string[];
}

export interface CourseOccupancySnapshot {
  courseId: string;
  cupoMaximo: number;
  storedCounter: number;
  persistedActiveCount: number;
  effectiveOccupancy: number;
  availableSlots: number;
  hasHistoricalCounterDiscrepancy: boolean;
  historicalBaselineDelta: number;
}

export interface ApprovalProposalInput {
  grupo?: string;
  salon?: string;
  horarioTexto?: string;
  dias?: string[];
  notaValidacionDocumental?: string;
}

export interface ConfirmEnrollmentInput {
  courseId?: string;
  grupo?: string;
  salon?: string;
  horarioTexto?: string;
  dias?: string[];
  operationId?: string;
  preserveApprovedRequestStatus?: boolean;
  referenceDate?: Date;
}

export const REQUEST_ALLOWED_TRANSITIONS: Readonly<
  Record<PreRegistrationStatus, readonly PreRegistrationStatus[]>
> = {
  REGISTRADA: ['EN_REVISION', 'CANCELADA'],
  EN_REVISION: ['REQUIERE_CORRECCION', 'RECHAZADA', 'APROBADA', 'CANCELADA'],
  REQUIERE_CORRECCION: ['EN_REVISION', 'RECHAZADA', 'CANCELADA'],
  APROBADA: ['INSCRITA', 'CANCELADA'],
  INSCRITA: [],
  RECHAZADA: [],
  CANCELADA: [],
};

const SLOT_CONSUMING_ENROLLMENT_STATUSES = new Set<EnrollmentStatus>(['INSCRITO', 'EN_CURSO']);
const LOCAL_DEMO_IP_PLACEHOLDER = 'LOCAL_DEMO_SIN_IP';
const MIN_REASON_LENGTH = 5;

export function canTransitionRequestStatus(
  from: PreRegistrationStatus,
  to: PreRegistrationStatus
): boolean {
  return (REQUEST_ALLOWED_TRANSITIONS[from] || []).includes(to);
}

export function computeCourseOccupancySnapshot(
  course: CelexCourse,
  enrollments: readonly Enrollment[]
): CourseOccupancySnapshot {
  const persistedActiveCount = enrollments.filter(
    (e) => e.actividadId === course.id && SLOT_CONSUMING_ENROLLMENT_STATUSES.has(e.estado)
  ).length;
  const storedCounter = Math.max(0, Number(course.cupoOcupado) || 0);
  const effectiveOccupancy = computeEffectiveOccupancy(storedCounter, persistedActiveCount);
  const availableSlots = Math.max(0, course.cupoMaximo - effectiveOccupancy);
  return {
    courseId: course.id,
    cupoMaximo: course.cupoMaximo,
    storedCounter,
    persistedActiveCount,
    effectiveOccupancy,
    availableSlots,
    hasHistoricalCounterDiscrepancy: storedCounter !== persistedActiveCount,
    historicalBaselineDelta: Math.max(0, storedCounter - persistedActiveCount),
  };
}

function normalizeId(value: string | undefined): string {
  return (value || '').trim().toLowerCase();
}

function createEventCorrelationId(): string {
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function createAuditEntry(params: {
  actor: AuthorizedActor;
  accion: string;
  entidad: string;
  entidadId: string;
  correlationId?: string;
  operationId?: string;
  estadoAnterior?: string;
  estadoPosterior?: string;
  motivo?: string;
  detalles: string;
  nivelSeguridad: 'INFO' | 'SUCCESS' | 'WARNING' | 'CRITICAL';
  resultado: 'PERMITIDO' | 'RECHAZADO' | 'ERROR';
}): AuditSecurityLog {
  const rand = Math.random().toString(36).slice(2, 7);
  return {
    id: `aud-${Date.now()}-${rand}`,
    timestamp: toCanonicalIsoTimestamp(),
    usuario: `${params.actor.nombre} (${params.actor.id})`,
    rol: params.actor.rol,
    accion: params.accion,
    ipOrigen: LOCAL_DEMO_IP_PLACEHOLDER,
    detalles: params.detalles,
    modulo: 'CELEX',
    nivelSeguridad: params.nivelSeguridad,
    actorId: params.actor.id,
    entidad: params.entidad,
    entidadId: params.entidadId,
    correlationId: params.correlationId,
    operationId: params.operationId,
    estadoAnterior: params.estadoAnterior,
    estadoPosterior: params.estadoPosterior,
    motivo: params.motivo,
    resultado: params.resultado,
    origenEntorno: 'DEMO_ISOLATED_LOCAL',
  };
}

function isEnrollmentOwnedByActor(enrollment: Enrollment, actor: AuthorizedActor, authUser?: {
  id?: string;
  identificador?: string;
  rfc?: string;
  curp?: string;
}): boolean {
  const cleanUserId = normalizeId(authUser?.id || actor.id);
  const cleanEnrollAlumnoId = normalizeId(enrollment.alumnoId);

  const isSeedInternalId = (val: string) => /^alu-[a-z0-9_-]+$/i.test(val);
  const isUuid = (val: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

  const sameInternalSpace =
    (isSeedInternalId(cleanUserId) && isSeedInternalId(cleanEnrollAlumnoId)) ||
    (isUuid(cleanUserId) && isUuid(cleanEnrollAlumnoId));

  if (sameInternalSpace) {
    return cleanUserId === cleanEnrollAlumnoId;
  }

  if (cleanUserId && cleanEnrollAlumnoId && cleanUserId === cleanEnrollAlumnoId) {
    return true;
  }

  const actorIds = new Set(
    [actor.identificador, authUser?.identificador, authUser?.rfc, authUser?.curp]
      .map(normalizeId)
      .filter((v) => v.length > 0)
  );

  const enrollmentIds = [enrollment.alumnoBoleta, enrollment.alumnoRfc, enrollment.alumnoCurp]
    .map(normalizeId)
    .filter((v) => v.length > 0);

  return enrollmentIds.some((id) => actorIds.has(id));
}

function appendRequestHistoryEntry(
  request: PreRegistrationRequest,
  actor: AuthorizedActor,
  accion: string,
  estadoAnterior: PreRegistrationStatus | null,
  estadoPosterior: PreRegistrationStatus,
  motivo?: string,
  correlationId?: string
): NonNullable<PreRegistrationRequest['historialEstados']> {
  const entry = {
    id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    correlationId,
    fecha: toCanonicalIsoTimestamp(),
    accion,
    estadoAnterior,
    estadoPosterior,
    actorId: actor.id,
    actorNombre: actor.nombre,
    actorRol: actor.rol,
    motivo,
  };
  return [...(request.historialEstados || []), entry];
}

function pushStudentRequestNotification(
  request: PreRegistrationRequest,
  params: {
    title: string;
    description: string;
    detail: string;
    category: 'Prerregistro e inscripciones' | 'Pagos y comprobantes';
    priority: 'ALTA' | 'MEDIA' | 'BAJA';
    requiresAttention: boolean;
    targetTab: StudentPortalFunctionalTab;
    targetLabel: string;
  }
): void {
  const recipientId = (request.boleta || request.identificador || '').trim();
  if (!recipientId) return;
  try {
    const existing = notificationRepository.getByRecipient(recipientId);
    const nowIso = toCanonicalIsoTimestamp();
    const nowMs = Date.parse(nowIso);
    // Evitar duplicación accidental de exactamente la misma notificación dentro de una ventana corta
    const isDuplicate = existing.some((n) => {
      if (
        n.relatedReference !== request.folio ||
        n.title !== params.title ||
        n.detail !== params.detail
      ) {
        return false;
      }
      const prevMs = Date.parse(n.createdAt);
      return Number.isFinite(prevMs) && Math.abs(nowMs - prevMs) <= 5000;
    });
    if (isDuplicate) return;

    const notifId = `notif-admin-${request.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    existing.unshift({
      id: notifId,
      recipientId,
      title: params.title,
      description: params.description,
      detail: params.detail,
      category: params.category,
      createdAt: nowIso,
      priority: params.priority,
      requiresAttention: params.requiresAttention,
      isRead: false,
      relatedReference: request.folio,
      targetTab: params.targetTab,
      targetLabel: params.targetLabel,
    });
    notificationRepository.saveForRecipient(recipientId, existing);
  } catch {
    // Notificación secundaria no bloquea la transición ya persistida
  }
}

class AdminPortalService {
  private buildEnrichedRow(
    request: PreRegistrationRequest,
    coursesById: ReadonlyMap<string, CelexCourse>,
    students: readonly Student[],
    enrollments: readonly Enrollment[]
  ): AdminRequestEnrichedRow {
    const documentInfo = inspectRequestDocument(request);
    const paymentInfo = inspectRequestPayment(request);
    const observationState = classifyAdministrativeObservation(request);
    const enrollmentConsistency = resolveRequestEnrollmentConsistency(request, students, enrollments);
    const approvalPrerequisites = evaluateApprovalPrerequisites(
      request,
      documentInfo,
      paymentInfo,
      observationState,
      enrollmentConsistency
    );
    const academicAssignment = resolveAuthoritativeAcademicAssignment(
      request,
      enrollmentConsistency,
      enrollments
    );
    const dashboardBucket = classifyRequestDashboardBucket(request, enrollmentConsistency);
    return {
      request,
      course: coursesById.get(request.cursoId),
      documentInfo,
      paymentInfo,
      observationState,
      enrollmentConsistency,
      approvalPrerequisites,
      academicAssignment,
      dashboardBucket,
      allowedActions: deriveAllowedRequestActions(
        request.estado,
        REQUEST_ALLOWED_TRANSITIONS,
        documentInfo,
        paymentInfo,
        enrollmentConsistency,
        approvalPrerequisites
      ),
    };
  }

  public getCatalogReader(): AcademicCatalogReader {
    return staticAcademicCatalogReader;
  }

  public getDashboard(options?: AuthorizationOptions): AdminOperationResult<AdminDashboardSummary> {
    const auth = authorizeLocalOperation('REQUESTS_READ_ALL', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const requests = dbRepository.getRequests();
    const students = dbRepository.getStudents();
    const enrollments = dbRepository.getEnrollments();
    const activities = dbRepository.getActivities();
    const auditLogs = dbRepository.getAuditLogs();
    const coursesById = new Map(activities.map((c) => [c.id, c]));

    const sortedRequests = filterAndSortRequests(requests, { sortOrder: 'NEWEST' });
    const allEnriched = sortedRequests.map((req) =>
      this.buildEnrichedRow(req, coursesById, students, enrollments)
    );
    const recentRequests = allEnriched.slice(0, 6);

    const recentActivity = auditLogs
      .filter((log) => log.rol === 'ADMINISTRATIVO' || log.entidad === 'PreRegistrationRequest' || log.entidad === 'Enrollment')
      .slice(0, 8);

    const lastUpdatedAt =
      recentActivity[0]?.timestamp ||
      sortedRequests[0]?.fechaReenvio ||
      sortedRequests[0]?.fechaRegistro ||
      null;
    const lastUpdatedRecordId = recentActivity[0]?.id || null;

    let registradas = 0;
    let enRevision = 0;
    let requiereCorreccion = 0;
    let aprobadasPendientesInscripcion = 0;
    let conInscripcionConfirmadaOPreexistente = 0;
    let conInscripcionConfirmada = 0;
    let conInscripcionHistorica = 0;
    let conInscripcionCancelada = 0;
    let inconsistentes = 0;
    let rechazadas = 0;
    let canceladas = 0;
    let totalConAlertaIntegridad = 0;

    for (const row of allEnriched) {
      if (row.enrollmentConsistency.hasIntegrityWarning) {
        totalConAlertaIntegridad += 1;
      }
      switch (row.dashboardBucket) {
        case 'REGISTRADA':
          registradas += 1;
          break;
        case 'EN_REVISION':
          enRevision += 1;
          break;
        case 'REQUIERE_CORRECCION':
          requiereCorreccion += 1;
          break;
        case 'APROBADA_PENDIENTE_INSCRIPCION':
          aprobadasPendientesInscripcion += 1;
          break;
        case 'CON_INSCRIPCION_CONFIRMADA_O_PREEXISTENTE':
          conInscripcionConfirmadaOPreexistente += 1;
          if (row.enrollmentConsistency.scenario === 'CON_INSCRIPCION_CONFIRMADA') {
            conInscripcionConfirmada += 1;
          } else if (row.enrollmentConsistency.scenario === 'CON_INSCRIPCION_HISTORICA_CONCLUIDA') {
            conInscripcionHistorica += 1;
          } else if (row.enrollmentConsistency.scenario === 'CON_INSCRIPCION_CANCELADA') {
            conInscripcionCancelada += 1;
          }
          break;
        case 'INCONSISTENTE':
          inconsistentes += 1;
          break;
        case 'RECHAZADA':
          rechazadas += 1;
          break;
        case 'CANCELADA':
          canceladas += 1;
          break;
      }
    }

    const summary: AdminDashboardSummary = {
      totalSolicitudes: requests.length,
      registradas,
      enRevision,
      requiereCorreccion,
      aprobadasPendientesInscripcion,
      conInscripcionConfirmadaOPreexistente,
      conInscripcionConfirmada,
      conInscripcionHistorica,
      conInscripcionCancelada,
      inconsistentes,
      totalConAlertaIntegridad,
      inscritas: requests.filter((r) => r.estado === 'INSCRITA').length,
      rechazadas,
      canceladas,
      inscripcionesConfirmadas: enrollments.filter((e) => e.estado !== 'CANCELADO').length,
      recentRequests,
      recentActivity,
      lastUpdatedAt,
      lastUpdatedRecordId,
    };

    return {
      success: true,
      message: 'Tablero administrativo recuperado.',
      data: summary,
    };
  }

  public getProfile(options?: AuthorizationOptions): AdminOperationResult<AdminProfileData> {
    const auth = authorizeLocalOperation('REQUESTS_READ_ALL', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const user = auth.session.user!;
    const area =
      typeof user.unidadAcademica === 'string' && user.unidadAcademica.trim()
        ? user.unidadAcademica.trim()
        : undefined;

    return {
      success: true,
      message: 'Perfil administrativo recuperado.',
      data: {
        id: auth.actor.id,
        nombre: auth.actor.nombre,
        identificador: auth.actor.identificador,
        correo: auth.actor.correo,
        rol: 'ADMINISTRATIVO',
        area,
        authMode: 'DEMO_ISOLATED',
        sessionActive: true,
      },
    };
  }

  public queryRequests(
    filters: AdminRequestFilters = {},
    options?: AuthorizationOptions
  ): AdminOperationResult<{
    rows: AdminRequestEnrichedRow[];
    totalUnfiltered: number;
    courseOptions: Array<{ id: string; nombre: string; idioma: string }>;
  }> {
    const auth = authorizeLocalOperation('REQUESTS_READ_ALL', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const allRequests = dbRepository.getRequests();
    const students = dbRepository.getStudents();
    const enrollments = dbRepository.getEnrollments();
    const activities = dbRepository.getActivities();
    const coursesById = new Map(activities.map((c) => [c.id, c]));

    const filtered = filterAndSortRequests(allRequests, filters, activities);
    const enriched = filtered.map((req) =>
      this.buildEnrichedRow(req, coursesById, students, enrollments)
    );
    const rows =
      filters.bucket && filters.bucket !== 'TODOS'
        ? enriched.filter((row) => row.dashboardBucket === filters.bucket)
        : enriched;

    const courseMap = new Map<string, { id: string; nombre: string; idioma: string }>();
    for (const c of activities) {
      courseMap.set(c.id, { id: c.id, nombre: c.nombre, idioma: c.idioma });
    }
    for (const r of allRequests) {
      if (!courseMap.has(r.cursoId)) {
        courseMap.set(r.cursoId, { id: r.cursoId, nombre: r.cursoNombre, idioma: r.idioma });
      }
    }

    return {
      success: true,
      message: 'Bandeja de solicitudes recuperada.',
      data: {
        rows,
        totalUnfiltered: allRequests.length,
        courseOptions: Array.from(courseMap.values()),
      },
    };
  }

  public getRequestDetail(
    requestId: string,
    options?: AuthorizationOptions
  ): AdminOperationResult<AdminRequestDetailData> {
    const auth = authorizeLocalOperation('REQUESTS_READ_ALL', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const request = dbRepository.getRequestById(requestId);
    if (!request) {
      return { success: false, code: 'REQUEST_NOT_FOUND', message: 'Solicitud no encontrada.' };
    }

    const course = dbRepository.getActivityById(request.cursoId);
    const students = dbRepository.getStudents();
    const enrollments = dbRepository.getEnrollments();
    const documentInfo = inspectRequestDocument(request);
    const paymentInfo = inspectRequestPayment(request);
    const observationState = classifyAdministrativeObservation(request);
    const enrollmentConsistency = resolveRequestEnrollmentConsistency(request, students, enrollments);
    const approvalPrerequisites = evaluateApprovalPrerequisites(
      request,
      documentInfo,
      paymentInfo,
      observationState,
      enrollmentConsistency
    );
    const academicAssignment = resolveAuthoritativeAcademicAssignment(
      request,
      enrollmentConsistency,
      enrollments
    );
    const allowedActions = deriveAllowedRequestActions(
      request.estado,
      REQUEST_ALLOWED_TRANSITIONS,
      documentInfo,
      paymentInfo,
      enrollmentConsistency,
      approvalPrerequisites
    );

    // OBS-23 / F.2-R3: Fusión acumulativa con deduplicación demostrable (correlationId o
    // identidad verificable de instante UTC <= 2000ms + misma operación y transición).
    // Nunca elimina dos operaciones legítimas distintas ni modifica los registros de auditoría.
    const history: AdminRequestHistoryItem[] = [];
    for (const entry of request.historialEstados || []) {
      history.push({
        id: entry.id,
        correlationId: entry.correlationId,
        fecha: entry.fecha,
        accion: entry.accion,
        estadoAnterior: entry.estadoAnterior,
        estadoPosterior: entry.estadoPosterior,
        actorLabel: `${entry.actorNombre} (${entry.actorRol})`,
        motivo: entry.motivo,
      });
    }
    for (const corr of request.historialCorrecciones || []) {
      history.push({
        id: corr.id,
        correlationId: corr.correlationId,
        fecha: corr.fechaReenvio,
        accion: `Subsanación de aspirante (${corr.camposCorregidos.join(', ')})`,
        estadoAnterior: corr.estadoAnterior,
        estadoPosterior: corr.estadoPosterior,
        actorLabel: `${request.aspiranteNombre} (ALUMNO)`,
        motivo: corr.observacionAtendida,
      });
    }

    const relatedAudits = dbRepository
      .getAuditLogs()
      .filter((log) => log.entidadId === request.id || log.detalles.includes(request.folio));

    for (const log of relatedAudits) {
      const verifiedAuditIso = resolveVerifiableUtcTimestamp(log.timestamp, log.id);
      const auditUtcMs = verifiedAuditIso ? Date.parse(verifiedAuditIso) : null;

      const isDemonstrableDuplicate = history.some((existing) => {
        if (log.correlationId && existing.correlationId && log.correlationId === existing.correlationId) {
          return true;
        }
        const sameAction =
          existing.accion === log.accion ||
          (log.accion === 'NUEVA_SOLICITUD_PREREGISTRO' && existing.accion === 'REGISTRO_SOLICITUD') ||
          (log.accion === 'SUBSANAR_OBSERVACION' && existing.accion.startsWith('Subsanación de aspirante'));
        if (!sameAction) return false;

        const existingVerifiedIso = resolveVerifiableUtcTimestamp(existing.fecha, existing.id);
        const existingUtcMs = existingVerifiedIso ? Date.parse(existingVerifiedIso) : null;
        const hasSameVerifiableInstant =
          auditUtcMs !== null && existingUtcMs !== null && Math.abs(auditUtcMs - existingUtcMs) <= 2000;
        if (!hasSameVerifiableInstant) return false;

        const sameTransition =
          (existing.estadoAnterior ?? null) === (log.estadoAnterior ?? null) &&
          (existing.estadoPosterior ?? undefined) === (log.estadoPosterior ?? undefined);
        if (sameTransition) {
          return true;
        }

        // Auditoría residual A (F.2-R3-CLOSE): registros heredados pre-F.2-R2 de
        // `enrollmentService.resubmitCorrection` escribían síncronamente en
        // `request.historialCorrecciones` (`corr-<ms>`) y en `auditLogs` (`SUBSANAR_OBSERVACION`)
        // sin `estadoAnterior`/`estadoPosterior` en el log de auditoría. Solo se fusionan en
        // proyección si coinciden simultáneamente: acción/rol exactos, transición a EN_REVISION,
        // lista literal de campos corregidos + folio en `detalles` e instante UTC verificable <= 2000ms.
        const isLegacyResubmitDualWrite =
          log.accion === 'SUBSANAR_OBSERVACION' &&
          log.rol === 'ALUMNO' &&
          log.estadoAnterior === undefined &&
          log.estadoPosterior === undefined &&
          existing.id.startsWith('corr-') &&
          existing.estadoPosterior === 'EN_REVISION' &&
          existing.accion.startsWith('Subsanación de aspirante (') &&
          existing.accion.endsWith(')');

        if (isLegacyResubmitDualWrite) {
          const camposText = existing.accion.slice('Subsanación de aspirante ('.length, -1);
          const expectedDetails = `El aspirante actualizó [${camposText}] para el Folio ${request.folio}. Regresa a EN_REVISION.`;
          return camposText.length > 0 && log.detalles === expectedDetails;
        }

        return false;
      });

      if (!isDemonstrableDuplicate) {
        history.push({
          id: log.id,
          correlationId: log.correlationId,
          fecha: verifiedAuditIso || log.timestamp,
          accion: log.accion,
          estadoAnterior: log.estadoAnterior,
          estadoPosterior: log.estadoPosterior,
          actorLabel: `${log.usuario} (${log.rol})`,
          motivo: log.motivo,
        });
      }
    }

    history.sort((a, b) => {
      const bMs = parseComparableTimestampMs(b.fecha, b.id) ?? 0;
      const aMs = parseComparableTimestampMs(a.fecha, a.id) ?? 0;
      return bMs - aMs;
    });

    return {
      success: true,
      message: 'Detalle de solicitud recuperado.',
      data: {
        id: request.id,
        folio: request.folio,
        aspiranteNombre: request.aspiranteNombre,
        identificador: request.identificador,
        tipoAspirante: request.tipoAspirante,
        carrera: request.carrera,
        correo: request.correo,
        cursoId: request.cursoId,
        cursoNombre: course?.nombre || request.cursoNombre,
        idioma: request.idioma,
        nivel: request.nivel,
        modalidad: request.modalidad,
        periodo: course?.semestrePeriodo || null,
        horario: academicAssignment.horario || request.horarioDeseado,
        fechaRegistro: request.fechaRegistro,
        fechaReenvio: request.fechaReenvio,
        estado: request.estado,
        observacionesAdmin: request.observacionesAdmin,
        motivoRechazo: request.motivoRechazo,
        motivoCancelacion: request.motivoCancelacion,
        inscripcionId: request.inscripcionId,
        documentInfo,
        paymentInfo,
        observationState,
        enrollmentConsistency,
        approvalPrerequisites,
        academicAssignment,
        allowedActions,
        history,
      },
    };
  }

  /**
   * Registra revisión administrativa demostrativa de metadatos documentales (F.4.3).
   * No modifica el estado de la solicitud, no finge inspección física ni autenticidad institucional.
   */
  public recordDocumentReviewDemo(
    requestId: string,
    nota?: string,
    options?: AuthorizationOptions
  ): AdminOperationResult<PreRegistrationRequest> {
    const auth = authorizeLocalOperation('REQUESTS_REVIEW', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const requests = dbRepository.getRequests();
    const index = requests.findIndex((r) => r.id === requestId);
    if (index < 0) {
      return { success: false, code: 'REQUEST_NOT_FOUND', message: 'Solicitud no encontrada.' };
    }

    const current = requests[index];
    if (current.estado !== 'EN_REVISION') {
      return {
        success: false,
        code: 'INVALID_TRANSITION',
        message: `La revisión documental demostrativa requiere que la solicitud esté en EN_REVISION (estado actual: ${current.estado}).`,
      };
    }

    const docInfo = inspectRequestDocument(current);
    if (!docInfo.attached) {
      return {
        success: false,
        code: 'DOCUMENT_NOT_ATTACHED',
        message: 'No existe documento adjuntado en la solicitud para registrar revisión demostrativa.',
      };
    }

    if (docInfo.alreadyReviewedForCurrentVersion) {
      return {
        success: true,
        alreadyReviewed: true,
        code: 'ALREADY_REVIEWED_FOR_CURRENT_VERSION',
        message: `La revisión documental demostrativa ya se encuentra registrada para la versión actual del documento (folio ${current.folio}).`,
        data: current,
        request: current,
      };
    }

    const nowIso = toCanonicalIsoTimestamp();
    const correlationId = createEventCorrelationId();
    const cleanNote = (nota || '').trim() || undefined;
    const updatedRequest: PreRegistrationRequest = {
      ...current,
      revisionDocumentalDemo: {
        estado: 'REVISION_DEMO_REGISTRADA',
        revisadoEn: nowIso,
        revisadoPorId: auth.actor.id,
        nota: cleanNote,
        reviewedDocumentSnapshot: docInfo.versionKey || undefined,
        alcance: 'DEMO_METADATOS_LOCALES_SIN_INSPECCION_FISICA',
      },
      historialEstados: appendRequestHistoryEntry(
        current,
        auth.actor,
        'REVISION_DOCUMENTAL_DEMO',
        current.estado,
        current.estado,
        cleanNote,
        correlationId
      ),
    };

    const auditEntry = createAuditEntry({
      actor: auth.actor,
      accion: 'REVISION_DOCUMENTAL_DEMO',
      entidad: 'PreRegistrationRequest',
      entidadId: current.id,
      correlationId,
      estadoAnterior: current.estado,
      estadoPosterior: current.estado,
      motivo: cleanNote,
      detalles: `Revisión demostrativa de metadatos documentales registrada para folio ${current.folio} (sin inspección física ni certificación de autenticidad).`,
      nivelSeguridad: 'INFO',
      resultado: 'PERMITIDO',
    });

    const nextRequests = [...requests];
    nextRequests[index] = updatedRequest;
    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];

    try {
      dbRepository.commitCoherentBatch({ requests: nextRequests, auditLogs: nextLogs });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error al persistir la revisión documental demostrativa. No se aplicaron cambios.',
      };
    }

    return {
      success: true,
      message: `Revisión documental demostrativa registrada para el folio ${current.folio} (solo metadatos locales).`,
      data: updatedRequest,
      request: updatedRequest,
      auditEntry,
    };
  }

  /**
   * Registra revisión administrativa demostrativa de comprobante de pago (F.4.4).
   * No constituye conciliación bancaria ni certificación del pago; no consume cupo ni crea inscripción.
   */
  public recordPaymentReviewDemo(
    requestId: string,
    nota?: string,
    options?: AuthorizationOptions
  ): AdminOperationResult<PreRegistrationRequest> {
    const auth = authorizeLocalOperation('REQUESTS_REVIEW', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const requests = dbRepository.getRequests();
    const index = requests.findIndex((r) => r.id === requestId);
    if (index < 0) {
      return { success: false, code: 'REQUEST_NOT_FOUND', message: 'Solicitud no encontrada.' };
    }

    const current = requests[index];
    if (current.estado !== 'EN_REVISION') {
      return {
        success: false,
        code: 'INVALID_TRANSITION',
        message: `La revisión demostrativa de comprobante requiere estado EN_REVISION (estado actual: ${current.estado}).`,
      };
    }

    const paymentInfo = inspectRequestPayment(current);
    if (!paymentInfo.attached) {
      return {
        success: false,
        code: 'PAYMENT_NOT_ATTACHED',
        message: 'No existe comprobante de pago adjuntado en la solicitud para registrar revisión demostrativa.',
      };
    }

    if (paymentInfo.alreadyReviewedForCurrentVersion) {
      return {
        success: true,
        alreadyReviewed: true,
        code: 'ALREADY_REVIEWED_FOR_CURRENT_VERSION',
        message: `La revisión demostrativa del comprobante ya se encuentra registrada para la versión actual del archivo (folio ${current.folio}).`,
        data: current,
        request: current,
      };
    }

    const nowIso = toCanonicalIsoTimestamp();
    const correlationId = createEventCorrelationId();
    const cleanNote = (nota || '').trim() || undefined;
    const updatedRequest: PreRegistrationRequest = {
      ...current,
      revisionComprobanteDemo: {
        estado: 'REVISION_DEMO_REGISTRADA',
        revisadoEn: nowIso,
        revisadoPorId: auth.actor.id,
        nota: cleanNote,
        reviewedDocumentSnapshot: paymentInfo.versionKey || undefined,
        alcance: 'DEMO_VALIDACION_NO_CONCILIACION_BANCARIA',
      },
      historialEstados: appendRequestHistoryEntry(
        current,
        auth.actor,
        'REVISION_COMPROBANTE_DEMO',
        current.estado,
        current.estado,
        cleanNote,
        correlationId
      ),
    };

    const auditEntry = createAuditEntry({
      actor: auth.actor,
      accion: 'REVISION_COMPROBANTE_DEMO',
      entidad: 'PreRegistrationRequest',
      entidadId: current.id,
      correlationId,
      estadoAnterior: current.estado,
      estadoPosterior: current.estado,
      motivo: cleanNote,
      detalles: `Revisión administrativa demostrativa de comprobante registrada para folio ${current.folio} (no constituye conciliación bancaria).`,
      nivelSeguridad: 'INFO',
      resultado: 'PERMITIDO',
    });

    const nextRequests = [...requests];
    nextRequests[index] = updatedRequest;
    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];

    try {
      dbRepository.commitCoherentBatch({ requests: nextRequests, auditLogs: nextLogs });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error al persistir la revisión demostrativa del comprobante. No se aplicaron cambios.',
      };
    }

    return {
      success: true,
      message: `Revisión administrativa demostrativa del comprobante registrada para el folio ${current.folio}.`,
      data: updatedRequest,
      request: updatedRequest,
      auditEntry,
    };
  }

  public getCourseOccupancy(courseId: string): CourseOccupancySnapshot | null {
    const course = dbRepository.getActivityById(courseId);
    if (!course) return null;
    return computeCourseOccupancySnapshot(course, dbRepository.getEnrollments());
  }

  public getAllRequests(options?: AuthorizationOptions): AdminOperationResult<PreRegistrationRequest[]> {
    const auth = authorizeLocalOperation('REQUESTS_READ_ALL', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }
    return {
      success: true,
      message: 'Solicitudes recuperadas.',
      data: dbRepository.getRequests(),
    };
  }

  public getAllEnrollments(options?: AuthorizationOptions): AdminOperationResult<Enrollment[]> {
    const auth = authorizeLocalOperation('ENROLLMENTS_READ_ALL', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }
    return {
      success: true,
      message: 'Inscripciones recuperadas.',
      data: dbRepository.getEnrollments(),
    };
  }

  public getAuditLogs(options?: AuthorizationOptions): AdminOperationResult<AuditSecurityLog[]> {
    const auth = authorizeLocalOperation('AUDIT_READ_ADMIN', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }
    return {
      success: true,
      message: 'Bitácora operativa local recuperada.',
      data: dbRepository.getAuditLogs(),
    };
  }

  /**
   * Transición explícita de recepción (REGISTRADA) a revisión administrativa (EN_REVISION).
   */
  public startReview(
    requestId: string,
    options?: AuthorizationOptions
  ): AdminOperationResult<PreRegistrationRequest> {
    const auth = authorizeLocalOperation('REQUESTS_REVIEW', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const requests = dbRepository.getRequests();
    const index = requests.findIndex((r) => r.id === requestId);
    if (index < 0) {
      return { success: false, code: 'REQUEST_NOT_FOUND', message: 'Solicitud no encontrada.' };
    }

    const current = requests[index];
    if (!canTransitionRequestStatus(current.estado, 'EN_REVISION')) {
      return {
        success: false,
        code: 'INVALID_TRANSITION',
        message: `Transición no permitida: no es posible pasar a EN_REVISION desde ${current.estado}.`,
      };
    }

    const correlationId = createEventCorrelationId();
    const updatedRequest: PreRegistrationRequest = {
      ...current,
      estado: 'EN_REVISION',
      historialEstados: appendRequestHistoryEntry(
        current,
        auth.actor,
        'INICIAR_REVISION_SOLICITUD',
        current.estado,
        'EN_REVISION',
        undefined,
        correlationId
      ),
    };

    const auditEntry = createAuditEntry({
      actor: auth.actor,
      accion: 'INICIAR_REVISION_SOLICITUD',
      entidad: 'PreRegistrationRequest',
      entidadId: current.id,
      correlationId,
      estadoAnterior: current.estado,
      estadoPosterior: 'EN_REVISION',
      detalles: `Inicio de revisión administrativa para solicitud ${current.folio}.`,
      nivelSeguridad: 'INFO',
      resultado: 'PERMITIDO',
    });

    const nextRequests = [...requests];
    nextRequests[index] = updatedRequest;
    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];

    try {
      dbRepository.commitCoherentBatch({
        requests: nextRequests,
        auditLogs: nextLogs,
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error al guardar localmente el inicio de revisión. No se aplicaron cambios.',
      };
    }

    return {
      success: true,
      message: `Solicitud ${current.folio} en revisión administrativa.`,
      data: updatedRequest,
      request: updatedRequest,
      auditEntry,
    };
  }

  /**
   * Solicita correcciones al aspirante (EN_REVISION -> REQUIERE_CORRECCION).
   */
  public requestCorrection(
    requestId: string,
    motivo: string,
    options?: AuthorizationOptions
  ): AdminOperationResult<PreRegistrationRequest> {
    const auth = authorizeLocalOperation('REQUESTS_REQUEST_CORRECTION', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const cleanReason = (motivo || '').trim();
    if (cleanReason.length < MIN_REASON_LENGTH) {
      return {
        success: false,
        code: 'REASON_REQUIRED',
        message: 'Debes capturar un motivo u observación detallada (mínimo 5 caracteres) para solicitar correcciones.',
      };
    }

    const requests = dbRepository.getRequests();
    const index = requests.findIndex((r) => r.id === requestId);
    if (index < 0) {
      return { success: false, code: 'REQUEST_NOT_FOUND', message: 'Solicitud no encontrada.' };
    }

    const current = requests[index];
    if (!canTransitionRequestStatus(current.estado, 'REQUIERE_CORRECCION')) {
      return {
        success: false,
        code: 'INVALID_TRANSITION',
        message: `Transición no permitida: solo solicitudes en EN_REVISION pueden enviarse a corrección (estado actual: ${current.estado}).`,
      };
    }

    const nowIso = toCanonicalIsoTimestamp();
    const correlationId = createEventCorrelationId();
    const updatedRequest: PreRegistrationRequest = {
      ...current,
      estado: 'REQUIERE_CORRECCION',
      observacionesAdmin: cleanReason,
      historialEstados: appendRequestHistoryEntry(
        current,
        auth.actor,
        'OBSERVACION_EXPEDIENTE',
        current.estado,
        'REQUIERE_CORRECCION',
        cleanReason,
        correlationId
      ),
      notificacionEnviada: {
        correo: true,
        whatsApp: true,
        fechaEnvio: nowIso,
      },
    };

    const auditEntry = createAuditEntry({
      actor: auth.actor,
      accion: 'OBSERVACION_EXPEDIENTE',
      entidad: 'PreRegistrationRequest',
      entidadId: current.id,
      correlationId,
      estadoAnterior: current.estado,
      estadoPosterior: 'REQUIERE_CORRECCION',
      motivo: cleanReason,
      detalles: `Solicitud ${current.folio} devuelta para corrección por personal administrativo.`,
      nivelSeguridad: 'WARNING',
      resultado: 'PERMITIDO',
    });

    const nextRequests = [...requests];
    nextRequests[index] = updatedRequest;
    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];

    try {
      dbRepository.commitCoherentBatch({
        requests: nextRequests,
        auditLogs: nextLogs,
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error al persistir la solicitud de corrección. No se aplicaron cambios.',
      };
    }

    pushStudentRequestNotification(updatedRequest, {
      title: `Solicitud de corrección — Folio ${current.folio}`,
      description: 'Personal administrativo registró una observación que requiere atención.',
      detail: `Motivo registrado para el folio ${current.folio} (${current.cursoNombre}): ${cleanReason}`,
      category: 'Pagos y comprobantes',
      priority: 'ALTA',
      requiresAttention: true,
      targetTab: 'comprobantes',
      targetLabel: 'Atender observación en Comprobantes',
    });

    return {
      success: true,
      message: `Se ha notificado al aspirante la observación de corrección para el folio ${current.folio}.`,
      data: updatedRequest,
      request: updatedRequest,
      auditEntry,
    };
  }

  /**
   * Rechazo administrativo explícito (EN_REVISION | REQUIERE_CORRECCION -> RECHAZADA).
   */
  public rejectRequest(
    requestId: string,
    motivo: string,
    options?: AuthorizationOptions
  ): AdminOperationResult<PreRegistrationRequest> {
    const auth = authorizeLocalOperation('REQUESTS_REJECT', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const cleanReason = (motivo || '').trim();
    if (cleanReason.length < MIN_REASON_LENGTH) {
      return {
        success: false,
        code: 'REASON_REQUIRED',
        message: 'Debes proporcionar un motivo obligatorio (mínimo 5 caracteres) para rechazar la solicitud.',
      };
    }

    const requests = dbRepository.getRequests();
    const index = requests.findIndex((r) => r.id === requestId);
    if (index < 0) {
      return { success: false, code: 'REQUEST_NOT_FOUND', message: 'Solicitud no encontrada.' };
    }

    const current = requests[index];
    if (!canTransitionRequestStatus(current.estado, 'RECHAZADA')) {
      return {
        success: false,
        code: 'INVALID_TRANSITION',
        message: `Transición no permitida: no es posible rechazar una solicitud en estado ${current.estado}.`,
      };
    }

    const nowIso = toCanonicalIsoTimestamp();
    const correlationId = createEventCorrelationId();
    const updatedRequest: PreRegistrationRequest = {
      ...current,
      estado: 'RECHAZADA',
      motivoRechazo: cleanReason,
      observacionesAdmin: undefined,
      historialEstados: appendRequestHistoryEntry(
        current,
        auth.actor,
        'RECHAZO_SOLICITUD',
        current.estado,
        'RECHAZADA',
        cleanReason,
        correlationId
      ),
      notificacionEnviada: {
        correo: true,
        whatsApp: true,
        fechaEnvio: nowIso,
      },
    };

    const auditEntry = createAuditEntry({
      actor: auth.actor,
      accion: 'RECHAZO_SOLICITUD',
      entidad: 'PreRegistrationRequest',
      entidadId: current.id,
      correlationId,
      estadoAnterior: current.estado,
      estadoPosterior: 'RECHAZADA',
      motivo: cleanReason,
      detalles: `Solicitud ${current.folio} rechazada administrativamente.`,
      nivelSeguridad: 'WARNING',
      resultado: 'PERMITIDO',
    });

    const nextRequests = [...requests];
    nextRequests[index] = updatedRequest;
    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];

    try {
      dbRepository.commitCoherentBatch({
        requests: nextRequests,
        auditLogs: nextLogs,
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error al guardar localmente el rechazo de la solicitud. No se aplicaron cambios.',
      };
    }

    pushStudentRequestNotification(updatedRequest, {
      title: `Solicitud rechazada — Folio ${current.folio}`,
      description: 'Tu solicitud de prerregistro no fue aprobada tras la revisión administrativa.',
      detail: `Motivo registrado para el folio ${current.folio} (${current.cursoNombre}): ${cleanReason}`,
      category: 'Prerregistro e inscripciones',
      priority: 'ALTA',
      requiresAttention: true,
      targetTab: 'solicitudes',
      targetLabel: 'Ver estado en Mis solicitudes',
    });

    return {
      success: true,
      message: `Solicitud ${current.folio} rechazada correctamente.`,
      data: updatedRequest,
      request: updatedRequest,
      auditEntry,
    };
  }

  /**
   * Aprobación administrativa (EN_REVISION -> APROBADA).
   * Reglas F.2.3:
   * - NO crea automáticamente una inscripción.
   * - NO consume cupo.
   * - Registra revisión demostrativa de metadatos locales (sin fingir verificación física ni bancaria).
   * - Rechaza aprobación duplicada sin efectos secundarios.
   */
  public approveRequest(
    requestId: string,
    proposal?: ApprovalProposalInput,
    options?: AuthorizationOptions
  ): AdminOperationResult<PreRegistrationRequest> {
    const auth = authorizeLocalOperation('REQUESTS_APPROVE', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const requests = dbRepository.getRequests();
    const index = requests.findIndex((r) => r.id === requestId);
    if (index < 0) {
      return { success: false, code: 'REQUEST_NOT_FOUND', message: 'Solicitud no encontrada.' };
    }

    const current = requests[index];
    if (current.estado === 'APROBADA') {
      return {
        success: false,
        code: 'ALREADY_APPROVED',
        message: `La solicitud ${current.folio} ya fue aprobada administrativamente.`,
      };
    }

    if (!canTransitionRequestStatus(current.estado, 'APROBADA')) {
      return {
        success: false,
        code: 'INVALID_TRANSITION',
        message: `Transición no permitida: solo solicitudes en EN_REVISION pueden aprobarse (estado actual: ${current.estado}).`,
      };
    }

    const course = dbRepository.getActivityById(current.cursoId);
    if (!course) {
      return {
        success: false,
        code: 'COURSE_NOT_FOUND',
        message: 'El curso asociado a la solicitud ya no existe.',
      };
    }

    if (!course.activa) {
      return {
        success: false,
        code: 'COURSE_INACTIVE',
        message: 'No es posible aprobar la solicitud: el curso o grupo asociado está inactivo.',
      };
    }

    if (!current.numeroReferenciaPago || current.numeroReferenciaPago.trim().length < 4) {
      return {
        success: false,
        code: 'MISSING_ADMIN_REQUIREMENTS',
        message: 'La solicitud no cuenta con referencia de pago registrada para revisión administrativa.',
      };
    }

    // OBS-21 / OBS-22: Verificar explícitamente los 7 requisitos obligatorios en Capa de Negocio
    const students = dbRepository.getStudents();
    const enrollments = dbRepository.getEnrollments();
    const docInfo = inspectRequestDocument(current);
    const paymentInfo = inspectRequestPayment(current);
    const observationState = classifyAdministrativeObservation(current);
    const enrollmentConsistency = resolveRequestEnrollmentConsistency(current, students, enrollments);
    const prerequisites = evaluateApprovalPrerequisites(
      current,
      docInfo,
      paymentInfo,
      observationState,
      enrollmentConsistency
    );

    if (!prerequisites.canApprove) {
      return {
        success: false,
        code: 'INCOMPLETE_APPROVAL_PREREQUISITES',
        message: `No es posible aprobar la solicitud ${current.folio}: ${prerequisites.missingRequirements.join(' ')}`,
      };
    }

    const nowIso = toCanonicalIsoTimestamp();
    const correlationId = createEventCorrelationId();
    // OBS-22: La aprobación administrativa NO registra revisiones documentales ni de comprobante
    // implícitamente, NO crea inscripción, NO consume cupo y NO asigna grupo/docente/aula/horario.
    const updatedRequest: PreRegistrationRequest = {
      ...current,
      estado: 'APROBADA',
      observacionesAdmin: undefined,
      aprobadoEn: nowIso,
      aprobadoPorId: auth.actor.id,
      historialEstados: appendRequestHistoryEntry(
        current,
        auth.actor,
        'APROBACION_ADMINISTRATIVA_SOLICITUD',
        current.estado,
        'APROBADA',
        proposal?.notaValidacionDocumental?.trim() || undefined,
        correlationId
      ),
      notificacionEnviada: {
        correo: true,
        whatsApp: true,
        fechaEnvio: nowIso,
      },
    };

    const auditEntry = createAuditEntry({
      actor: auth.actor,
      accion: 'APROBACION_ADMINISTRATIVA_SOLICITUD',
      entidad: 'PreRegistrationRequest',
      entidadId: current.id,
      correlationId,
      estadoAnterior: current.estado,
      estadoPosterior: 'APROBADA',
      motivo: proposal?.notaValidacionDocumental?.trim() || undefined,
      detalles: `Solicitud ${current.folio} aprobada administrativamente tras revisiones explícitas (pendiente de confirmación independiente de inscripción y cupo).`,
      nivelSeguridad: 'SUCCESS',
      resultado: 'PERMITIDO',
    });

    const nextRequests = [...requests];
    nextRequests[index] = updatedRequest;
    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];

    try {
      dbRepository.commitCoherentBatch({
        requests: nextRequests,
        auditLogs: nextLogs,
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error al guardar localmente la aprobación administrativa. No se aplicaron cambios.',
      };
    }

    pushStudentRequestNotification(updatedRequest, {
      title: `Solicitud aprobada administrativamente — Folio ${current.folio}`,
      description:
        'Tu solicitud ha sido aprobada. La confirmación de tu inscripción académica se encuentra pendiente.',
      detail: `Tu solicitud (${current.folio} — ${current.cursoNombre}) ha sido aprobada. La confirmación de tu inscripción académica se encuentra pendiente. Una vez confirmada, podrás consultar tu curso, grupo, docente, aula y horario en Mis cursos.`,
      category: 'Prerregistro e inscripciones',
      priority: 'MEDIA',
      requiresAttention: false,
      targetTab: 'solicitudes',
      targetLabel: 'Consultar estado en Mis solicitudes',
    });

    layerLogger.addLog(
      'CAPA_2_NEGOCIO',
      'APPROVE_REQUEST_ADMIN',
      `Solicitud ${current.folio} aprobada sin crear inscripción ni consumir cupo.`,
      { requestId: current.id, folio: current.folio }
    );

    return {
      success: true,
      message: `Solicitud ${current.folio} aprobada administrativamente. Realiza la confirmación de inscripción para asignar cupo.`,
      data: updatedRequest,
      request: updatedRequest,
      auditEntry,
    };
  }

  /**
   * Cancelación administrativa autorizada de una solicitud no inscrita.
   */
  public cancelRequest(
    requestId: string,
    motivo: string,
    options?: AuthorizationOptions
  ): AdminOperationResult<PreRegistrationRequest> {
    const auth = authorizeLocalOperation('REQUESTS_CANCEL', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const cleanReason = (motivo || '').trim();
    if (cleanReason.length < MIN_REASON_LENGTH) {
      return {
        success: false,
        code: 'REASON_REQUIRED',
        message: 'Debes indicar un motivo obligatorio (mínimo 5 caracteres) para cancelar la solicitud.',
      };
    }

    const requests = dbRepository.getRequests();
    const index = requests.findIndex((r) => r.id === requestId);
    if (index < 0) {
      return { success: false, code: 'REQUEST_NOT_FOUND', message: 'Solicitud no encontrada.' };
    }

    const current = requests[index];
    if (current.estado === 'CANCELADA') {
      return {
        success: false,
        code: 'ALREADY_CANCELLED',
        message: `La solicitud ${current.folio} ya se encuentra cancelada.`,
      };
    }

    if (!canTransitionRequestStatus(current.estado, 'CANCELADA')) {
      return {
        success: false,
        code: 'INVALID_TRANSITION',
        message: `Transición no permitida: no es posible cancelar una solicitud en estado ${current.estado}.`,
      };
    }

    // Sección 10 F.2-R2: Impedir cancelación administrativa de solicitudes vinculadas a
    // inscripciones confirmadas o históricas concluidas (protege historial y calificaciones).
    const enrollmentConsistency = resolveRequestEnrollmentConsistency(
      current,
      dbRepository.getStudents(),
      dbRepository.getEnrollments()
    );
    if (
      enrollmentConsistency.scenario === 'CON_INSCRIPCION_CONFIRMADA' ||
      enrollmentConsistency.scenario === 'CON_INSCRIPCION_HISTORICA_CONCLUIDA'
    ) {
      return {
        success: false,
        code: 'ENROLLMENT_LINKED_CANCELLATION_BLOCKED',
        message: `Operación bloqueada: la solicitud ${current.folio} está vinculada a la inscripción ${enrollmentConsistency.linkedEnrollment?.id || ''} (${enrollmentConsistency.label}). La baja académica debe gestionarse en su propio flujo sin cancelar el prerregistro.`,
      };
    }

    const nowIso = toCanonicalIsoTimestamp();
    const correlationId = createEventCorrelationId();
    const updatedRequest: PreRegistrationRequest = {
      ...current,
      estado: 'CANCELADA',
      observacionesAdmin: undefined,
      motivoCancelacion: cleanReason,
      canceladoEn: nowIso,
      canceladoPorId: auth.actor.id,
      historialEstados: appendRequestHistoryEntry(
        current,
        auth.actor,
        'CANCELACION_SOLICITUD',
        current.estado,
        'CANCELADA',
        cleanReason,
        correlationId
      ),
      notificacionEnviada: {
        correo: true,
        whatsApp: true,
        fechaEnvio: nowIso,
      },
    };

    const auditEntry = createAuditEntry({
      actor: auth.actor,
      accion: 'CANCELACION_SOLICITUD',
      entidad: 'PreRegistrationRequest',
      entidadId: current.id,
      correlationId,
      estadoAnterior: current.estado,
      estadoPosterior: 'CANCELADA',
      motivo: cleanReason,
      detalles: `Solicitud ${current.folio} cancelada administrativamente conservando registro histórico.`,
      nivelSeguridad: 'WARNING',
      resultado: 'PERMITIDO',
    });

    const nextRequests = [...requests];
    nextRequests[index] = updatedRequest;
    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];

    try {
      dbRepository.commitCoherentBatch({
        requests: nextRequests,
        auditLogs: nextLogs,
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error al guardar localmente la cancelación de solicitud. No se aplicaron cambios.',
      };
    }

    pushStudentRequestNotification(updatedRequest, {
      title: `Solicitud cancelada — Folio ${current.folio}`,
      description: 'Tu solicitud de prerregistro fue cancelada administrativamente.',
      detail: `Motivo registrado para el folio ${current.folio} (${current.cursoNombre}): ${cleanReason}`,
      category: 'Prerregistro e inscripciones',
      priority: 'MEDIA',
      requiresAttention: false,
      targetTab: 'solicitudes',
      targetLabel: 'Consultar estado en Mis solicitudes',
    });

    return {
      success: true,
      message: `Solicitud ${current.folio} cancelada correctamente.`,
      data: updatedRequest,
      request: updatedRequest,
      auditEntry,
    };
  }

  /**
   * Evalúa de forma centralizada los 17 controles de elegibilidad de confirmación (F.3.3).
   */
  public evaluateEnrollmentEligibility(
    requestId: string,
    selectedCourseId?: string,
    options?: AuthorizationOptions & { referenceDate?: Date }
  ): AdminOperationResult<EnrollmentEligibilityEvaluation> {
    const auth = authorizeAnyLocalOperation(
      ['ENROLLMENTS_READ_ALL', 'REQUESTS_READ_ALL'],
      options
    );
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const request = dbRepository.getRequestById(requestId);
    const evaluation = runEnrollmentEligibilityRules({
      request,
      students: dbRepository.getStudents(),
      courses: dbRepository.getActivities(),
      teachers: dbRepository.getTeachers(),
      enrollments: dbRepository.getEnrollments(),
      selectedCourseId,
      actorAuthorized: true,
      referenceDate: options?.referenceDate,
    });

    if (!request) {
      return {
        success: false,
        code: 'REQUEST_NOT_FOUND',
        message: 'Solicitud no encontrada.',
        data: evaluation,
        eligibility: evaluation,
      };
    }

    return {
      success: true,
      message: evaluation.eligible
        ? `La solicitud ${request.folio} es elegible para confirmación de inscripción.`
        : `La solicitud ${request.folio} presenta requisitos o bloqueos pendientes antes de confirmar.`,
      data: evaluation,
      eligibility: evaluation,
      request,
    };
  }

  /**
   * Regularización explícita y auditable de solicitudes aprobadas bajo reglas anteriores (F.3.4).
   * - Conserva el estado APROBADA, el folio y la fecha original de aprobación.
   * - Registra revisiones demostrativas faltantes sobre versiones vigentes (idempotente por versión).
   * - No crea inscripción automáticamente, no consume cupos, no genera segunda aprobación ni
   *   notificaciones duplicadas de aprobación.
   */
  public regularizeApprovedRequest(
    requestId: string,
    input: RegularizeApprovedRequestInput,
    options?: AuthorizationOptions
  ): AdminOperationResult<PreRegistrationRequest> {
    const auth = authorizeLocalOperation('REQUESTS_REVIEW', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const requests = dbRepository.getRequests();
    const index = requests.findIndex((r) => r.id === requestId);
    if (index < 0) {
      return { success: false, code: 'REQUEST_NOT_FOUND', message: 'Solicitud no encontrada.' };
    }

    const current = requests[index];
    if (current.estado !== 'APROBADA') {
      return {
        success: false,
        code: 'INVALID_TRANSITION',
        message: `La regularización explícita aplica únicamente a solicitudes en estado APROBADA (estado actual: ${current.estado}).`,
      };
    }

    const students = dbRepository.getStudents();
    const enrollments = dbRepository.getEnrollments();
    const consistency = resolveRequestEnrollmentConsistency(current, students, enrollments);
    if (consistency.scenario !== 'APROBADA_PENDIENTE_INSCRIPCION') {
      return {
        success: false,
        code: 'ALREADY_CONFIRMED',
        message: `La solicitud ${current.folio} ya cuenta con una inscripción asociada (${consistency.label}) y no requiere regularización previa a confirmación.`,
      };
    }

    const wantDoc = Boolean(input.reviewDocument);
    const wantPay = Boolean(input.reviewPayment);
    if (!wantDoc && !wantPay) {
      return {
        success: false,
        code: 'MISSING_ADMIN_REQUIREMENTS',
        message: 'Debes seleccionar al menos una revisión demostrativa (documental o comprobante) para regularizar.',
      };
    }

    const docInfo = inspectRequestDocument(current);
    const payInfo = inspectRequestPayment(current);

    if (wantDoc && !docInfo.attached) {
      return {
        success: false,
        code: 'DOCUMENT_NOT_ATTACHED',
        message: 'No existe documento de identificación adjuntado para registrar regularización demostrativa.',
      };
    }
    if (wantPay && !payInfo.attached) {
      return {
        success: false,
        code: 'PAYMENT_NOT_ATTACHED',
        message: 'No existe comprobante de pago adjuntado para registrar regularización demostrativa.',
      };
    }

    const needDocNow = wantDoc && !docInfo.alreadyReviewedForCurrentVersion;
    const needPayNow = wantPay && !payInfo.alreadyReviewedForCurrentVersion;

    if (!needDocNow && !needPayNow) {
      return {
        success: true,
        alreadyReviewed: true,
        code: 'ALREADY_REVIEWED_FOR_CURRENT_VERSION',
        message: `Las revisiones seleccionadas ya se encuentran registradas para la versión vigente de los archivos del folio ${current.folio}.`,
        data: current,
        request: current,
      };
    }

    const nowIso = toCanonicalIsoTimestamp();
    const correlationId = createEventCorrelationId();
    const cleanNote =
      (input.nota || '').trim() ||
      'Regularización explícita de requisitos demostrativos sobre solicitud aprobada previamente.';

    const regularizedItems: string[] = [];
    let nextDocReview = current.revisionDocumentalDemo;
    let nextPayReview = current.revisionComprobanteDemo;

    if (needDocNow) {
      regularizedItems.push('revisión documental demostrativa');
      nextDocReview = {
        estado: 'REVISION_DEMO_REGISTRADA',
        revisadoEn: nowIso,
        revisadoPorId: auth.actor.id,
        nota: cleanNote,
        reviewedDocumentSnapshot: docInfo.versionKey || undefined,
        alcance: 'DEMO_METADATOS_LOCALES_SIN_INSPECCION_FISICA',
      };
    }

    if (needPayNow) {
      regularizedItems.push('revisión demostrativa de comprobante');
      nextPayReview = {
        estado: 'REVISION_DEMO_REGISTRADA',
        revisadoEn: nowIso,
        revisadoPorId: auth.actor.id,
        nota: cleanNote,
        reviewedDocumentSnapshot: payInfo.versionKey || undefined,
        alcance: 'DEMO_VALIDACION_NO_CONCILIACION_BANCARIA',
      };
    }

    const actionName =
      needDocNow && needPayNow
        ? 'REGULARIZACION_APROBACION_DEMO'
        : needDocNow
        ? 'REGULARIZACION_DOCUMENTAL_DEMO'
        : 'REGULARIZACION_COMPROBANTE_DEMO';

    // Conserva estrictamente estado APROBADA, folio, aprobadoEn, aprobadoPorId y cuota histórica; 0 cupos consumidos.
    const updatedRequest: PreRegistrationRequest = {
      ...current,
      estado: 'APROBADA',
      regularizadoEn: nowIso,
      regularizadoPorId: auth.actor.id,
      revisionDocumentalDemo: nextDocReview,
      revisionComprobanteDemo: nextPayReview,
      historialEstados: appendRequestHistoryEntry(
        current,
        auth.actor,
        actionName,
        'APROBADA',
        'APROBADA',
        `${cleanNote} [${regularizedItems.join(' y ')}]. Sin segunda aprobación ni consumo de cupo.`,
        correlationId
      ),
    };

    const auditEntry = createAuditEntry({
      actor: auth.actor,
      accion: actionName,
      entidad: 'PreRegistrationRequest',
      entidadId: current.id,
      correlationId,
      estadoAnterior: 'APROBADA',
      estadoPosterior: 'APROBADA',
      motivo: cleanNote,
      detalles: `Regularización explícita (${regularizedItems.join(' y ')}) sobre folio ${current.folio}. Estado APROBADA, fecha original de aprobación y cupos preservados sin alteración.`,
      nivelSeguridad: 'INFO',
      resultado: 'PERMITIDO',
    });

    const nextRequests = [...requests];
    nextRequests[index] = updatedRequest;
    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];

    try {
      dbRepository.commitCoherentBatch({ requests: nextRequests, auditLogs: nextLogs });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error al persistir la regularización demostrativa. No se aplicaron cambios.',
      };
    }

    return {
      success: true,
      message: `Regularización registrada (${regularizedItems.join(' y ')}) para el folio ${current.folio}. El estado APROBADA y los cupos permanecen sin cambios.`,
      data: updatedRequest,
      request: updatedRequest,
      auditEntry,
    };
  }

  /**
   * Construye el espacio de trabajo del módulo administrativo Inscripciones (F.3.2).
   * Todos los indicadores se derivan dinámicamente de los registros reales sin cifras fijas.
   */
  public getEnrollmentsWorkspace(
    filters: AdminEnrollmentsFilters = {},
    options?: AuthorizationOptions
  ): AdminOperationResult<AdminEnrollmentsWorkspace> {
    const auth = authorizeAnyLocalOperation(
      ['ENROLLMENTS_READ_ALL', 'REQUESTS_READ_ALL'],
      options
    );
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const requests = dbRepository.getRequests();
    const courses = dbRepository.getActivities();
    const teachers = dbRepository.getTeachers();
    const students = dbRepository.getStudents();
    const enrollments = dbRepository.getEnrollments();

    const courseById = new Map(courses.map((c) => [c.id, c]));
    const requestById = new Map(requests.map((r) => [r.id, r]));
    const requestByFolio = new Map(requests.map((r) => [normalizeId(r.folio), r]));

    // Candidatas: únicamente solicitudes APROBADA pendientes de inscripción (excluye históricas y ya confirmadas)
    const allCandidates: AdminEnrollmentCandidateRow[] = [];
    for (const req of requests) {
      if (req.estado !== 'APROBADA') continue;
      const eligibility = runEnrollmentEligibilityRules({
        request: req,
        students,
        courses,
        teachers,
        enrollments,
        actorAuthorized: true,
      });
      if (eligibility.consistency?.scenario !== 'APROBADA_PENDIENTE_INSCRIPCION') {
        continue;
      }
      const course = courseById.get(req.cursoId);
      const grupoPreferente =
        eligibility.compatibleGroups[0]?.grupo ||
        course?.codigoGrupo ||
        course?.subnivel ||
        'Sin grupo';
      allCandidates.push({
        request: req,
        course,
        periodo: course?.semestrePeriodo || 'Por definir',
        grupoPreferente,
        eligibility,
      });
    }

    const allAttendanceRecords = teacherPortalRepository.getAttendance();
    const allEnrollmentRows: AdminEnrollmentRecordRow[] = enrollments.map((enr) => {
      const course = courseById.get(enr.actividadId);
      const originRequest =
        (enr.solicitudOrigenId ? requestById.get(enr.solicitudOrigenId) : undefined) ||
        requestByFolio.get(normalizeId(enr.folio));
      const enrAttendance = allAttendanceRecords.filter((a) => a.enrollmentId === enr.id);
      const resolvedAtt = resolveEnrollmentAttendance(enr, enrAttendance);
      return {
        enrollment: enr,
        course,
        originRequest,
        periodo: enr.historicalSnapshot?.periodo || course?.semestrePeriodo || 'No especificado',
        modalidad: enr.historicalSnapshot?.modalidad || course?.modalidad || 'No especificada',
        attendanceDisplay: resolvedAtt.displayLabel,
        attendanceSource: resolvedAtt.source,
        isHistorical: enr.estado === 'ACREDITADO',
        isActive: SLOT_CONSUMING_ENROLLMENT_STATUSES.has(enr.estado),
        isCancelled: enr.estado === 'CANCELADO',
      };
    });

    const indicators = {
      aprobadasPendientesInscripcion: allCandidates.length,
      pendientesRegularizacion: allCandidates.filter((c) => c.eligibility.requiresRegularization)
        .length,
      elegiblesConfirmacion: allCandidates.filter((c) => c.eligibility.eligible).length,
      inscripcionesActivasConfirmadas: allEnrollmentRows.filter((e) => e.isActive).length,
      inscripcionesHistoricasConcluidas: allEnrollmentRows.filter((e) => e.isHistorical).length,
      inscripcionesDadasDeBaja: allEnrollmentRows.filter((e) => e.isCancelled).length,
    };

    // Opciones dinámicas de filtros
    const langSet = new Set<string>();
    const periodSet = new Set<string>();
    const groupSet = new Set<string>();
    const courseMap = new Map<string, string>();

    for (const c of allCandidates) {
      langSet.add(c.request.idioma);
      periodSet.add(c.periodo);
      groupSet.add(c.grupoPreferente);
      courseMap.set(c.request.cursoId, c.course?.nombre || c.request.cursoNombre);
    }
    for (const e of allEnrollmentRows) {
      langSet.add(e.enrollment.idioma);
      periodSet.add(e.periodo);
      if (e.enrollment.grupo) groupSet.add(e.enrollment.grupo);
      courseMap.set(e.enrollment.actividadId, e.course?.nombre || e.enrollment.actividadNombre);
    }

    const q = (filters.search || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
    const normStr = (v: string | undefined) =>
      (v || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();

    const langFilter = filters.idioma && filters.idioma !== 'TODOS' ? filters.idioma : null;
    const courseFilter = filters.cursoId && filters.cursoId !== 'TODOS' ? filters.cursoId : null;
    const periodFilter = filters.periodo && filters.periodo !== 'TODOS' ? filters.periodo : null;
    const groupFilter = filters.grupo && filters.grupo !== 'TODOS' ? filters.grupo : null;
    const estadoFilter = filters.estado && filters.estado !== 'TODOS' ? filters.estado : null;
    const sortOrder = filters.sortOrder || 'NEWEST';

    const filteredCandidates = allCandidates
      .filter((row) => {
        if (langFilter && row.request.idioma !== langFilter) return false;
        if (courseFilter && row.request.cursoId !== courseFilter) return false;
        if (periodFilter && row.periodo !== periodFilter) return false;
        if (groupFilter && row.grupoPreferente !== groupFilter) return false;
        if (estadoFilter) {
          if (estadoFilter === 'PENDIENTE_REGULARIZACION' && !row.eligibility.requiresRegularization) {
            return false;
          }
          if (estadoFilter === 'ELEGIBLE_CONFIRMACION' && !row.eligibility.eligible) {
            return false;
          }
          if (
            estadoFilter === 'INSCRITO' ||
            estadoFilter === 'EN_CURSO' ||
            estadoFilter === 'ACREDITADO' ||
            estadoFilter === 'CANCELADO'
          ) {
            return false;
          }
        }
        if (q) {
          const hay = [
            row.request.folio,
            row.request.aspiranteNombre,
            row.request.identificador,
            row.request.boleta,
            row.request.rfc,
            row.request.cursoNombre,
            row.grupoPreferente,
          ].map(normStr);
          if (!hay.some((h) => h.includes(q))) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const bMs = parseComparableTimestampMs(b.request.aprobadoEn || b.request.fechaRegistro) ?? 0;
        const aMs = parseComparableTimestampMs(a.request.aprobadoEn || a.request.fechaRegistro) ?? 0;
        return sortOrder === 'OLDEST' ? aMs - bMs : bMs - aMs;
      });

    const filteredEnrollments = allEnrollmentRows
      .filter((row) => {
        if (langFilter && row.enrollment.idioma !== langFilter) return false;
        if (courseFilter && row.enrollment.actividadId !== courseFilter) return false;
        if (periodFilter && row.periodo !== periodFilter) return false;
        if (groupFilter && row.enrollment.grupo !== groupFilter) return false;
        if (estadoFilter) {
          if (
            estadoFilter === 'PENDIENTE_INSCRIPCION' ||
            estadoFilter === 'PENDIENTE_REGULARIZACION' ||
            estadoFilter === 'ELEGIBLE_CONFIRMACION'
          ) {
            return false;
          }
          if (row.enrollment.estado !== estadoFilter) return false;
        }
        if (q) {
          const hay = [
            row.enrollment.folio,
            row.enrollment.id,
            row.enrollment.alumnoNombre,
            row.enrollment.alumnoBoleta,
            row.enrollment.alumnoRfc,
            row.enrollment.actividadNombre,
            row.enrollment.grupo,
            row.enrollment.profesorNombre,
          ].map(normStr);
          if (!hay.some((h) => h.includes(q))) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const bMs =
          parseComparableTimestampMs(b.enrollment.confirmadoEn || b.enrollment.fechaInscripcion) ?? 0;
        const aMs =
          parseComparableTimestampMs(a.enrollment.confirmadoEn || a.enrollment.fechaInscripcion) ?? 0;
        return sortOrder === 'OLDEST' ? aMs - bMs : bMs - aMs;
      });

    return {
      success: true,
      message: 'Módulo de inscripciones recuperado.',
      data: {
        indicators,
        candidates: filteredCandidates,
        enrollments: filteredEnrollments,
        availableLanguages: Array.from(langSet).sort((a, b) => a.localeCompare(b, 'es-MX')),
        availableCourses: Array.from(courseMap.entries())
          .map(([id, nombre]) => ({ id, nombre }))
          .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-MX')),
        availablePeriods: Array.from(periodSet).sort(),
        availableGroups: Array.from(groupSet).sort(),
      },
    };
  }

  /**
   * Confirmación efectiva e independiente de inscripción académica (F.2 + F.3.5–F.3.7).
   * - Revalida permisos fail-closed y los 17 controles centralizados de elegibilidad al confirmar.
   * - Soporta idempotencia local vía `operationId`, selección de grupo compatible y separación
   *   del estado administrativo (`preserveApprovedRequestStatus: true` mantiene `APROBADA`
   *   vinculada a la inscripción confirmada sin crear estados administrativos nuevos).
   * - Persiste actividades, solicitudes, inscripciones, auditoría y notificación estudiantil
   *   dentro del mismo lote coherente con compensación/rollback en Capa 3.
   */
  public confirmEnrollment(
    requestId: string,
    input?: ConfirmEnrollmentInput,
    options?: AuthorizationOptions
  ): AdminOperationResult<Enrollment> {
    // 1. Sesión y permisos fail-closed
    const auth = authorizeLocalOperation('ENROLLMENTS_CONFIRM', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const requests = dbRepository.getRequests();
    const reqIndex = requests.findIndex((r) => r.id === requestId);
    if (reqIndex < 0) {
      return { success: false, code: 'REQUEST_NOT_FOUND', message: 'Solicitud no encontrada.' };
    }
    const request = requests[reqIndex];
    const enrollments = dbRepository.getEnrollments();

    // 2. Idempotencia local por operationId (F.3.7): si el mismo operationId ya confirmó esta
    // solicitud, retornar el resultado existente sin consumir otro cupo ni duplicar registros.
    const cleanOperationId = (input?.operationId || '').trim() || undefined;
    if (cleanOperationId) {
      const existingByOp = enrollments.find(
        (e) =>
          e.confirmacionOperationId === cleanOperationId &&
          (e.solicitudOrigenId === request.id || normalizeId(e.folio) === normalizeId(request.folio))
      );
      if (existingByOp) {
        return {
          success: true,
          idempotentReplay: true,
          operationId: cleanOperationId,
          code: 'IDEMPOTENT_REPLAY',
          message: `Operación ${cleanOperationId} ya aplicada previamente: inscripción ${existingByOp.id} conservada sin duplicar cupo ni notificación.`,
          data: existingByOp,
          request,
          enrollment: existingByOp,
        };
      }
    }

    // 3. Revalidación centralizada de los 17 controles de elegibilidad sobre estado fresco (F.3.3)
    const students = dbRepository.getStudents();
    const activities = dbRepository.getActivities();
    const teachers = dbRepository.getTeachers();
    const selectedCourseId = (input?.courseId || request.cursoId || '').trim();

    const eligibility = runEnrollmentEligibilityRules({
      request,
      students,
      courses: activities,
      teachers,
      enrollments,
      selectedCourseId,
      actorAuthorized: true,
      referenceDate: input?.referenceDate,
    });

    if (!eligibility.eligible) {
      const primaryCode = (eligibility.primaryBlockCode || 'INVALID_TRANSITION') as AdminOperationErrorCode;
      return {
        success: false,
        code: primaryCode,
        message: eligibility.blockReasons[0] || `La solicitud ${request.folio} no es elegible para confirmación.`,
        eligibility,
      };
    }

    const student = eligibility.resolvedStudent!;
    const course = eligibility.resolvedCourse!;
    const teacher = eligibility.resolvedTeacher!;
    const courseIndex = activities.findIndex((c) => c.id === course.id);
    const occupancy = computeCourseOccupancySnapshot(course, enrollments);
    if (occupancy.effectiveOccupancy >= course.cupoMaximo) {
      return {
        success: false,
        code: 'CUPO_AGOTADO',
        message: `CUPO_AGOTADO: el grupo ${course.nombre} alcanzó su capacidad máxima (${occupancy.effectiveOccupancy}/${course.cupoMaximo}).`,
        eligibility,
      };
    }

    // 4. Preparar todos los registros en memoria antes de persistir
    const nowIso = toCanonicalIsoTimestamp();
    const correlationId = createEventCorrelationId();
    const operationId = cleanOperationId || `op-enr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const enrollmentId = `enr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const grupo =
      input?.grupo?.trim() ||
      course.codigoGrupo ||
      course.subnivel ||
      request.grupoAsignado ||
      course.id;
    const salon = input?.salon?.trim() || course.salonOEspacio || request.salonAsignado || 'Por definir';
    const dias =
      input?.dias && input.dias.length > 0
        ? [...input.dias]
        : course.dias && course.dias.length > 0
        ? [...course.dias]
        : request.diasAsignados && request.diasAsignados.length > 0
        ? [...request.diasAsignados]
        : [];
    const horarioTexto =
      input?.horarioTexto?.trim() ||
      `${dias.join(', ')} ${course.horaInicio} - ${course.horaFin}`;

    const newEnrollment: Enrollment = {
      id: enrollmentId,
      folio: request.folio,
      solicitudOrigenId: request.id,
      confirmadoEn: nowIso,
      confirmadoPorId: auth.actor.id,
      confirmacionOperationId: operationId,
      alumnoId: student.id,
      alumnoBoleta: student.boleta,
      alumnoRfc: student.rfc || request.rfc,
      alumnoCurp: student.curp || request.curp,
      alumnoNombre: student.nombreCompleto,
      alumnoTipo: student.tipoAspirante,
      alumnoCarrera: student.carrera,
      actividadId: course.id,
      actividadNombre: course.nombre,
      actividadCategoria: course.idioma,
      idioma: course.idioma,
      nivel: course.subnivel || course.nivel,
      grupo,
      profesorId: teacher.id,
      profesorNombre: teacher.nombreCompleto,
      horarioTexto,
      salon,
      fechaInscripcion: formatMexicoCityCalendarDate(),
      estado: 'INSCRITO',
      porcentajeAsistencia: 0,
      asistenciaEstado: 'SIN_REGISTRO',
      cupoContabilizado: true,
      referenciaBancariaValidada: request.numeroReferenciaPago,
      montoPagado: request.montoPago,
      // Fase B.3.7 (RB2-13): contención QR intacta (qrCodeUrl omitido / undefined).
      historicalSnapshot: {
        cursoNombre: course.nombre,
        idioma: course.idioma,
        nivel: course.nivel,
        subnivel: course.subnivel,
        modalidad: course.modalidad,
        periodo: course.semestrePeriodo,
        fechaInicio: course.fechaInicio,
        fechaFin: course.fechaFin,
        planEstudios: course.planEstudios,
        grupo,
        docente: teacher.nombreCompleto,
      },
    };

    const nextOccupancy = occupancy.effectiveOccupancy + 1;
    const updatedCourse: CelexCourse = {
      ...course,
      cupoOcupado: nextOccupancy,
    };

    // F.3.5: Mantener estado administrativo APROBADA cuando se invoca con preserveApprovedRequestStatus
    // (flujo F.3); conservar compatibilidad retroactiva ('INSCRITA') para invocaciones legadas F.2.
    const nextRequestStatus: PreRegistrationStatus = input?.preserveApprovedRequestStatus
      ? 'APROBADA'
      : 'INSCRITA';

    const updatedRequest: PreRegistrationRequest = {
      ...request,
      estado: nextRequestStatus,
      cursoId: course.id,
      cursoNombre: course.nombre,
      alumnoId: student.id,
      inscripcionId: enrollmentId,
      confirmadoEn: nowIso,
      confirmadoPorId: auth.actor.id,
      confirmacionOperationId: operationId,
      grupoAsignado: grupo,
      salonAsignado: salon,
      profesorIdAsignado: teacher.id,
      profesorAsignado: teacher.nombreCompleto,
      horarioAsignado: horarioTexto,
      diasAsignados: dias,
      historialEstados: appendRequestHistoryEntry(
        request,
        auth.actor,
        'CONFIRMACION_INSCRIPCION',
        request.estado,
        nextRequestStatus,
        `Inscripción ${enrollmentId} confirmada en grupo ${grupo} (${course.id}, operación ${operationId}). Ocupación: ${occupancy.effectiveOccupancy}/${course.cupoMaximo} -> ${nextOccupancy}/${course.cupoMaximo}.`,
        correlationId
      ),
      notificacionEnviada: {
        correo: true,
        whatsApp: true,
        fechaEnvio: nowIso,
      },
    };

    const auditEntry = createAuditEntry({
      actor: auth.actor,
      accion: 'CONFIRMACION_INSCRIPCION',
      entidad: 'Enrollment',
      entidadId: enrollmentId,
      correlationId,
      operationId,
      estadoAnterior: request.estado,
      estadoPosterior: 'INSCRITO',
      motivo: `Confirmación académica de folio ${request.folio} en grupo ${grupo}`,
      detalles: `Confirmada inscripción ${enrollmentId} (op ${operationId}) para solicitud ${request.folio} en curso ${course.id} / grupo ${grupo}. Ocupación anterior: ${occupancy.effectiveOccupancy}/${course.cupoMaximo}; ocupación posterior: ${nextOccupancy}/${course.cupoMaximo}.`,
      nivelSeguridad: 'SUCCESS',
      resultado: 'PERMITIDO',
    });

    // Preparar notificación única de inscripción confirmada dentro del mismo lote coherente (F.3.7/F.3.8)
    const recipientKey = (
      request.identificador ||
      student.boleta ||
      student.rfc ||
      student.id
    ).trim();
    const confirmationNotif: StudentNotification | null = recipientKey
      ? {
          id: `notif-enr-confirm-${enrollmentId}`,
          recipientId: recipientKey,
          title: `Inscripción confirmada — ${course.nombre}`,
          description: `Tu inscripción académica (${enrollmentId}) quedó confirmada en el grupo ${grupo}.`,
          detail: `Se confirmó tu inscripción académica (${enrollmentId}) correspondiente al folio ${request.folio} en ${course.nombre}, grupo ${grupo}, docente ${teacher.nombreCompleto}, aula ${salon}, horario ${horarioTexto}, periodo ${course.semestrePeriodo}. Ya puedes consultarla en Mis cursos y Mis horarios.`,
          category: 'Prerregistro e inscripciones',
          createdAt: nowIso,
          priority: 'MEDIA',
          requiresAttention: false,
          isRead: false,
          relatedReference: request.folio,
          targetTab: 'cursos',
          targetLabel: 'Ver en Mis cursos',
        }
      : null;

    const extraStorageEntries: Array<{ key: string; serialized: string }> = [];
    if (confirmationNotif && recipientKey) {
      const prepared = notificationRepository.prepareAppendStorageEntry(
        recipientKey,
        confirmationNotif
      );
      if (prepared) {
        extraStorageEntries.push(prepared);
      }
    }

    const nextActivities = [...activities];
    nextActivities[courseIndex] = updatedCourse;
    const nextRequests = [...requests];
    nextRequests[reqIndex] = updatedRequest;
    const nextEnrollments = [newEnrollment, ...enrollments];
    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];

    try {
      dbRepository.commitCoherentBatch({
        activities: nextActivities,
        requests: nextRequests,
        enrollments: nextEnrollments,
        auditLogs: nextLogs,
        extraStorageEntries,
      });
    } catch {
      return {
        success: false,
        operationId,
        code: 'PERSISTENCE_ERROR',
        message:
          'Error de persistencia local al confirmar la inscripción. Se revirtieron los cambios parciales (sin consumo de cupo ni notificación falsa).',
      };
    }

    layerLogger.addLog(
      'CAPA_2_NEGOCIO',
      'CONFIRM_ENROLLMENT',
      `Inscripción ${enrollmentId} confirmada para solicitud ${request.folio}.`,
      { enrollmentId, operationId, folio: request.folio, grupo, profesorId: teacher.id }
    );

    return {
      success: true,
      operationId,
      message: `Inscripción ${enrollmentId} confirmada para el folio ${request.folio} en el grupo ${grupo}.`,
      data: newEnrollment,
      request: updatedRequest,
      enrollment: newEnrollment,
      auditEntry,
      eligibility,
    };
  }

  /**
   * Cancelación autorizada de inscripción (F.2.6).
   * - Exige sesión autorizada (ADMINISTRATIVO o ALUMNO dueño de su propia inscripción).
   * - Exige motivo obligatorio.
   * - Protege inscripciones ACREDITADO / concluidas e impide cancelación duplicada.
   * - Libera exactamente 1 cupo solo si consumía cupo.
   * - Conserva intactos los datos históricos sin borrado físico.
   */
  public cancelEnrollment(
    enrollmentId: string,
    motivo: string,
    options?: AuthorizationOptions
  ): AdminOperationResult<Enrollment> {
    const auth = authorizeAnyLocalOperation(
      ['ENROLLMENTS_CANCEL_ADMIN', 'STUDENT_SELF_CANCEL_ENROLLMENT'],
      options
    );
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const cleanReason = (motivo || '').trim();
    if (cleanReason.length < MIN_REASON_LENGTH) {
      return {
        success: false,
        code: 'REASON_REQUIRED',
        message: 'Debes indicar un motivo obligatorio (mínimo 5 caracteres) para cancelar la inscripción.',
      };
    }

    const enrollments = dbRepository.getEnrollments();
    const enrIndex = enrollments.findIndex((e) => e.id === enrollmentId);
    if (enrIndex < 0) {
      return {
        success: false,
        code: 'ENROLLMENT_NOT_FOUND',
        message: 'Inscripción no encontrada.',
      };
    }
    const enrollment = enrollments[enrIndex];

    // Si es alumno, solo puede cancelar su propia inscripción
    if (
      auth.actor.rol === 'ALUMNO' &&
      !isEnrollmentOwnedByActor(enrollment, auth.actor, auth.session.user || undefined)
    ) {
      return {
        success: false,
        code: 'FORBIDDEN_OWNERSHIP',
        message: 'Operación no autorizada: no puedes cancelar la inscripción de otro alumno.',
      };
    }

    if (enrollment.estado === 'CANCELADO') {
      return {
        success: false,
        code: 'ALREADY_CANCELLED',
        message: 'La inscripción ya se encuentra cancelada.',
      };
    }

    if (enrollment.estado === 'ACREDITADO') {
      return {
        success: false,
        code: 'PROTECTED_HISTORICAL_RECORD',
        message:
          'Operación bloqueada: no es posible cancelar de forma ordinaria una inscripción acreditada o concluida.',
      };
    }

    if (!SLOT_CONSUMING_ENROLLMENT_STATUSES.has(enrollment.estado)) {
      return {
        success: false,
        code: 'INVALID_TRANSITION',
        message: `Estado no elegible para cancelación ordinaria: ${enrollment.estado}.`,
      };
    }

    const nowIso = new Date().toISOString();
    const updatedEnrollment: Enrollment = {
      ...enrollment,
      estado: 'CANCELADO',
      motivoCancelacion: cleanReason,
      canceladoEn: nowIso,
      canceladoPorId: auth.actor.id,
      canceladoPorRol: auth.actor.rol,
    };

    const nextEnrollments = [...enrollments];
    nextEnrollments[enrIndex] = updatedEnrollment;

    const activities = dbRepository.getActivities();
    const courseIndex = activities.findIndex((c) => c.id === enrollment.actividadId);
    let nextActivities: CelexCourse[] | undefined;

    if (courseIndex >= 0) {
      const course = activities[courseIndex];
      const remainingActiveCount = nextEnrollments.filter(
        (e) => e.actividadId === course.id && SLOT_CONSUMING_ENROLLMENT_STATUSES.has(e.estado)
      ).length;
      const previousStored = Math.max(0, Number(course.cupoOcupado) || 0);
      const releasedCounter = Math.max(remainingActiveCount, Math.max(0, previousStored - 1));
      nextActivities = [...activities];
      nextActivities[courseIndex] = {
        ...course,
        cupoOcupado: releasedCounter,
      };
    }

    const auditEntry = createAuditEntry({
      actor: auth.actor,
      accion: 'CANCELAR_INSCRIPCION',
      entidad: 'Enrollment',
      entidadId: enrollment.id,
      estadoAnterior: enrollment.estado,
      estadoPosterior: 'CANCELADO',
      motivo: cleanReason,
      detalles: `Cancelada inscripción ${enrollment.id} (${enrollment.folio}) en ${enrollment.actividadNombre}. Cupo liberado una sola vez y datos históricos conservados.`,
      nivelSeguridad: 'WARNING',
      resultado: 'PERMITIDO',
    });

    const nextLogs = [auditEntry, ...dbRepository.getAuditLogs()];

    try {
      dbRepository.commitCoherentBatch({
        enrollments: nextEnrollments,
        activities: nextActivities,
        auditLogs: nextLogs,
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error al persistir la cancelación de inscripción. No se aplicaron cambios.',
      };
    }

    return {
      success: true,
      message: 'Inscripción cancelada correctamente y cupo liberado.',
      data: updatedEnrollment,
      enrollment: updatedEnrollment,
      auditEntry,
    };
  }
}

export const adminPortalService = new AdminPortalService();
