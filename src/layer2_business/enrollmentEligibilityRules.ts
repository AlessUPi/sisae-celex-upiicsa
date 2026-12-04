// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: REGLAS CENTRALIZADAS DE ELEGIBILIDAD Y ASIGNACIÓN DE INSCRIPCIÓN
// (FASE F.3 — F.3.3, F.3.6 Y F.3.7)
// ============================================================================
// - Evalúa de forma centralizada y determinista los 17 criterios de elegibilidad.
// - No inventa reglas institucionales no confirmadas (seriación, equivalencias
//   ni bloqueo automático de empalmes); las documenta como políticas pendientes.
// - Reutiliza `computeEffectiveOccupancy` (PHASE-E-OBS-01) y `resolveRequestEnrollmentConsistency`.
// ============================================================================

import type {
  CelexCourse,
  Enrollment,
  EnrollmentStatus,
  PreRegistrationRequest,
  Student,
  Teacher,
} from '../types';
import { computeEffectiveOccupancy } from './coordinationRules';
import { academicCatalogReader } from './catalogReadContracts';
import {
  getStudentAdminStatusLabel,
  resolveStudentAdminStatus,
} from './studentLifecycleRules';
import { formatDateOnlyMexicoCity, getMexicoCityDateKey } from '../utils/dateFormatter';
import {
  classifyAdministrativeObservation,
  evaluateApprovalPrerequisites,
  inspectRequestDocument,
  inspectRequestPayment,
  resolveRequestEnrollmentConsistency,
  type AdministrativeObservationState,
  type ApprovalPrerequisitesCheck,
  type ParsedDocumentMetadata,
  type ParsedPaymentValidation,
  type RequestEnrollmentConsistency,
} from './adminDocumentAndPaymentRules';

export const SLOT_CONSUMING_STATUSES: ReadonlySet<EnrollmentStatus> = new Set([
  'INSCRITO',
  'EN_CURSO',
]);

export const PENDING_INSTITUTIONAL_POLICY_NOTES: readonly string[] = [
  'Seriación académica, equivalencias de nivel y dictámenes de examen de colocación pendientes de definición oficial CELEX UPIICSA.',
  'La política institucional sobre bloqueo o autorización de empalmes de horario está pendiente de confirmación; las coincidencias detectadas se muestran como aviso informativo.',
  'La política institucional de inscripciones extemporáneas está pendiente de definición CELEX UPIICSA; por coherencia temporal no se permiten nuevas confirmaciones en grupos cuya fecha de finalización ya transcurrió.',
];

export type CourseTemporalStatus =
  | 'PROXIMO'
  | 'VIGENTE'
  | 'PERIODO_FINALIZADO'
  | 'FECHAS_INVALIDAS_O_INCOMPLETAS';

export interface CourseTemporalEligibility {
  temporallyEligible: boolean;
  temporalStatus: CourseTemporalStatus;
  code: 'COURSE_PERIOD_ENDED' | 'INVALID_COURSE_DATES' | null;
  startKey: string | null;
  endKey: string | null;
  todayKey: string;
  reason: string | null;
}

/**
 * Validación temporal centralizada en Capa 2 usando horario America/Mexico_City (F.3-OBS-02).
 * - Diferencia estado administrativo, estado académico y situación temporal del grupo.
 * - Impide nuevas confirmaciones cuando la fecha de finalización ya transcurrió (todayKey > endKey)
 *   o cuando las fechas de inicio/fin están incompletas o son inválidas.
 * - En la fecha límite exacta (todayKey === endKey), el grupo aún se considera vigente.
 */
export function evaluateCourseTemporalEligibility(
  course: Pick<CelexCourse, 'nombre' | 'fechaInicio' | 'fechaFin'>,
  referenceDate: Date = new Date()
): CourseTemporalEligibility {
  const todayIso = referenceDate.toISOString();
  const todayKey = getMexicoCityDateKey(todayIso) || todayIso.slice(0, 10);
  const startRaw = (course.fechaInicio || '').trim();
  const endRaw = (course.fechaFin || '').trim();
  const startKey = startRaw ? getMexicoCityDateKey(startRaw) : null;
  const endKey = endRaw ? getMexicoCityDateKey(endRaw) : null;

  if (!startRaw || !endRaw || !startKey || !endKey || endKey < startKey) {
    return {
      temporallyEligible: false,
      temporalStatus: 'FECHAS_INVALIDAS_O_INCOMPLETAS',
      code: 'INVALID_COURSE_DATES',
      startKey,
      endKey,
      todayKey,
      reason: `El grupo ${course.nombre} no cuenta con fechas válidas y completas de inicio y finalización para confirmar una nueva inscripción.`,
    };
  }

  if (todayKey > endKey) {
    const endDisplay = formatDateOnlyMexicoCity(endRaw);
    const todayDisplay = formatDateOnlyMexicoCity(todayIso);
    return {
      temporallyEligible: false,
      temporalStatus: 'PERIODO_FINALIZADO',
      code: 'COURSE_PERIOD_ENDED',
      startKey,
      endKey,
      todayKey,
      reason: `El periodo del grupo ${course.nombre} finalizó el ${endDisplay} (fecha actual CDMX: ${todayDisplay}); no se permiten nuevas confirmaciones en grupos temporalmente concluidos.`,
    };
  }

  return {
    temporallyEligible: true,
    temporalStatus: todayKey < startKey ? 'PROXIMO' : 'VIGENTE',
    code: null,
    startKey,
    endKey,
    todayKey,
    reason: null,
  };
}

export interface CompatibleGroupOption {
  courseId: string;
  cursoNombre: string;
  grupo: string;
  idioma: CelexCourse['idioma'];
  nivel: string;
  subnivel: string;
  modalidad: CelexCourse['modalidad'];
  periodo: string;
  fechaInicio?: string;
  fechaFin?: string;
  profesorId: string;
  profesorNombre: string;
  salon: string;
  dias: string[];
  horaInicio: string;
  horaFin: string;
  horarioTexto: string;
  cupoMaximo: number;
  cupoOcupadoEfectivo: number;
  cuposDisponibles: number;
  isDefaultCourse: boolean;
  hasValidAssignment: boolean;
  assignmentIssue?: string;
  temporalEligibility: CourseTemporalEligibility;
}

export interface ScheduleOverlapAdvisory {
  hasOverlap: boolean;
  conflictingEnrollmentId?: string;
  conflictingCourseName?: string;
  conflictingGroup?: string;
  conflictingSchedule?: string;
  message?: string;
}

export interface EnrollmentEligibilityEvaluation {
  eligible: boolean;
  primaryBlockCode: string | null;
  blockReasons: string[];
  requiresRegularization: boolean;
  regularizationReasons: string[];
  resolvedStudent: Student | null;
  resolvedCourse: CelexCourse | null;
  resolvedTeacher: Teacher | null;
  compatibleGroups: CompatibleGroupOption[];
  temporalEligibility: CourseTemporalEligibility | null;
  occupancy: {
    cupoMaximo: number;
    effectiveOccupancy: number;
    availableSlots: number;
    projectedAfterConfirm: number;
    projectedAvailableAfterConfirm: number;
  } | null;
  scheduleOverlapAdvisory: ScheduleOverlapAdvisory;
  documentInfo: ParsedDocumentMetadata | null;
  paymentInfo: ParsedPaymentValidation | null;
  observationState: AdministrativeObservationState | null;
  consistency: RequestEnrollmentConsistency | null;
  approvalPrerequisites: ApprovalPrerequisitesCheck | null;
  institutionalPolicyNotes: readonly string[];
}

function norm(value: string | undefined | null): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function timeToMinutes(hhmm: string | undefined): number | null {
  if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm.trim())) return null;
  const [h, m] = hhmm.trim().split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/**
 * Comprueba compatibilidad entre una solicitud y un curso/grupo del catálogo
 * según idioma, nivel/subnivel, modalidad y periodo (cuando exista).
 */
export function isCourseCompatibleWithRequest(
  request: PreRegistrationRequest,
  course: CelexCourse,
  originCourse?: CelexCourse
): { compatible: boolean; reasons: string[] } {
  const reasons: string[] = [];

  if (norm(course.idioma) !== norm(request.idioma)) {
    reasons.push(
      `El idioma del grupo (${course.idioma}) no coincide con el idioma solicitado (${request.idioma}).`
    );
  }

  if (norm(course.modalidad) !== norm(request.modalidad)) {
    reasons.push(
      `La modalidad del grupo (${course.modalidad}) no coincide con la modalidad solicitada (${request.modalidad}).`
    );
  }

  // Nivel: aceptar coincidencia directa contra course.nivel, course.subnivel o prefijo de nivel base
  // (p. ej. request.nivel = "Básico 1" con course.nivel = "Básico" y course.nombre = "Inglés Básico 1 (Regular)")
  const reqLevel = norm(request.nivel);
  const courseLevel = norm(course.nivel);
  const courseSublevel = norm(course.subnivel);
  const courseName = norm(course.nombre);
  const originSublevel = norm(originCourse?.subnivel);

  const levelMatches =
    !reqLevel ||
    courseLevel === reqLevel ||
    courseSublevel === reqLevel ||
    reqLevel.startsWith(courseLevel) ||
    courseLevel.startsWith(reqLevel) ||
    courseName.includes(reqLevel);

  const sublevelMatches =
    !originSublevel ||
    course.id === request.cursoId ||
    courseSublevel === originSublevel ||
    courseName === norm(originCourse?.nombre);

  if (!levelMatches || !sublevelMatches) {
    reasons.push(
      `El nivel o subnivel del grupo (${course.nivel} / ${course.subnivel || course.codigoGrupo || course.id}) no es compatible con la solicitud (${request.nivel}).`
    );
  }

  if (
    originCourse?.semestrePeriodo &&
    course.semestrePeriodo &&
    norm(originCourse.semestrePeriodo) !== norm(course.semestrePeriodo)
  ) {
    reasons.push(
      `El periodo académico del grupo (${course.semestrePeriodo}) difiere del periodo de la solicitud (${originCourse.semestrePeriodo}).`
    );
  }

  return { compatible: reasons.length === 0, reasons };
}

function validateTeacherAndSchedule(
  course: CelexCourse,
  teachers: readonly Teacher[]
): { valid: boolean; teacher: Teacher | null; reason?: string } {
  const teacherId = (course.profesorId || '').trim();
  if (!teacherId) {
    return {
      valid: false,
      teacher: null,
      reason: 'El grupo no cuenta con un docente asignado (profesorId vacío).',
    };
  }
  const teacher = teachers.find((t) => t.id === teacherId) || null;
  if (!teacher) {
    return {
      valid: false,
      teacher: null,
      reason: `El docente asignado (${teacherId}) no existe en el catálogo institucional.`,
    };
  }
  if (teacher.activo === false) {
    return {
      valid: false,
      teacher,
      reason: `El docente asignado (${teacher.nombreCompleto}) se encuentra inactivo.`,
    };
  }
  if (!course.salonOEspacio || !course.salonOEspacio.trim()) {
    return {
      valid: false,
      teacher,
      reason: 'El grupo no cuenta con un aula o espacio académico asignado.',
    };
  }
  if (!Array.isArray(course.dias) || course.dias.length === 0 || !course.horaInicio || !course.horaFin) {
    return {
      valid: false,
      teacher,
      reason: 'El grupo no cuenta con un horario académico válido (días y horas).',
    };
  }
  return { valid: true, teacher };
}

function computeCourseEffectiveOccupancy(
  course: CelexCourse,
  enrollments: readonly Enrollment[]
): number {
  const persistedActiveCount = enrollments.filter(
    (e) => e.actividadId === course.id && SLOT_CONSUMING_STATUSES.has(e.estado)
  ).length;
  const storedCounter = Math.max(0, Number(course.cupoOcupado) || 0);
  return computeEffectiveOccupancy(storedCounter, persistedActiveCount);
}

/**
 * Construye la lista de opciones de grupos existentes y compatibles para una solicitud.
 * En el modelo de datos CELEX actual, cada `CelexCourse` representa una unidad curso-grupo
 * con su propia capacidad (`cupoMaximo`) y ocupación (`cupoOcupado`), evitando doble conteo.
 */
export function buildCompatibleGroupOptions(
  request: PreRegistrationRequest,
  courses: readonly CelexCourse[],
  teachers: readonly Teacher[],
  enrollments: readonly Enrollment[],
  referenceDate: Date = new Date()
): CompatibleGroupOption[] {
  const originCourse = courses.find((c) => c.id === request.cursoId);
  const compatible = courses.filter((course) => {
    if (!course.activa) return false;
    if (course.id === request.cursoId) {
      return isCourseCompatibleWithRequest(request, course, originCourse).compatible;
    }
    return isCourseCompatibleWithRequest(request, course, originCourse).compatible;
  });

  return compatible
    .map((course) => {
      const effective = computeCourseEffectiveOccupancy(course, enrollments);
      const available = Math.max(0, course.cupoMaximo - effective);
      const check = validateTeacherAndSchedule(course, teachers);
      const temporalEligibility = evaluateCourseTemporalEligibility(course, referenceDate);
      const grupo = (course.codigoGrupo || course.subnivel || course.id).trim();
      const horarioTexto = `${(course.dias || []).join(', ')} ${course.horaInicio} - ${course.horaFin}`;

      return {
        courseId: course.id,
        cursoNombre: course.nombre,
        grupo,
        idioma: course.idioma,
        nivel: course.nivel,
        subnivel: course.subnivel || grupo,
        modalidad: course.modalidad,
        periodo: course.semestrePeriodo || 'Por definir',
        fechaInicio: course.fechaInicio,
        fechaFin: course.fechaFin,
        profesorId: course.profesorId,
        profesorNombre: check.teacher?.nombreCompleto || course.profesorNombre || 'Sin docente válido',
        salon: course.salonOEspacio || 'Sin aula',
        dias: [...(course.dias || [])],
        horaInicio: course.horaInicio,
        horaFin: course.horaFin,
        horarioTexto,
        cupoMaximo: course.cupoMaximo,
        cupoOcupadoEfectivo: effective,
        cuposDisponibles: available,
        isDefaultCourse: course.id === request.cursoId,
        hasValidAssignment: check.valid && course.cupoMaximo > 0 && temporalEligibility.temporallyEligible,
        assignmentIssue: check.reason || temporalEligibility.reason || undefined,
        temporalEligibility,
      };
    })
    .sort((a, b) => {
      if (a.temporalEligibility.temporallyEligible !== b.temporalEligibility.temporallyEligible) {
        return a.temporalEligibility.temporallyEligible ? -1 : 1;
      }
      if (a.isDefaultCourse !== b.isDefaultCourse) return a.isDefaultCourse ? -1 : 1;
      return b.cuposDisponibles - a.cuposDisponibles;
    });
}

/**
 * Reutiliza la lógica de detección de empalmes de días/horas contra inscripciones activas
 * del alumno (`INSCRITO` / `EN_CURSO`). Informativo: no bloquea sin política institucional.
 */
export function detectAdvisoryScheduleOverlap(
  targetCourse: CelexCourse,
  student: Student | null,
  enrollments: readonly Enrollment[],
  courses: readonly CelexCourse[]
): ScheduleOverlapAdvisory {
  if (!student) return { hasOverlap: false };
  const targetStart = timeToMinutes(targetCourse.horaInicio);
  const targetEnd = timeToMinutes(targetCourse.horaFin);
  if (targetStart === null || targetEnd === null || !Array.isArray(targetCourse.dias)) {
    return { hasOverlap: false };
  }

  const targetDays = new Set(targetCourse.dias.map(norm));
  const studentKey = norm(student.id);
  const studentBoleta = norm(student.boleta);
  const studentRfc = norm(student.rfc);

  for (const enr of enrollments) {
    if (!SLOT_CONSUMING_STATUSES.has(enr.estado)) continue;
    if (enr.actividadId === targetCourse.id) continue;

    const belongsToStudent =
      norm(enr.alumnoId) === studentKey ||
      (studentBoleta && norm(enr.alumnoBoleta) === studentBoleta) ||
      (studentRfc && norm(enr.alumnoRfc) === studentRfc);
    if (!belongsToStudent) continue;

    const existingCourse = courses.find((c) => c.id === enr.actividadId);
    if (!existingCourse || !Array.isArray(existingCourse.dias)) continue;

    const commonDays = existingCourse.dias.filter((d) => targetDays.has(norm(d)));
    if (commonDays.length === 0) continue;

    const existStart = timeToMinutes(existingCourse.horaInicio);
    const existEnd = timeToMinutes(existingCourse.horaFin);
    if (existStart === null || existEnd === null) continue;

    if (Math.max(targetStart, existStart) < Math.min(targetEnd, existEnd)) {
      return {
        hasOverlap: true,
        conflictingEnrollmentId: enr.id,
        conflictingCourseName: existingCourse.nombre,
        conflictingGroup: enr.grupo,
        conflictingSchedule: `${commonDays.join(', ')} ${existingCourse.horaInicio} - ${existingCourse.horaFin}`,
        message: `Aviso de empalme detectado con ${existingCourse.nombre} (${enr.grupo}, ${commonDays.join(', ')} ${existingCourse.horaInicio} - ${existingCourse.horaFin}). No existe política institucional confirmada para rechazar automáticamente el empalme.`,
      };
    }
  }

  return { hasOverlap: false };
}

/**
 * Regla centralizada de elegibilidad para confirmar una inscripción académica (F.3.3).
 * Verifica sistemáticamente los 17 controles definidos en la especificación de F.3.
 */
export function evaluateEnrollmentEligibility(params: {
  request: PreRegistrationRequest | undefined | null;
  students: readonly Student[];
  courses: readonly CelexCourse[];
  teachers: readonly Teacher[];
  enrollments: readonly Enrollment[];
  selectedCourseId?: string;
  actorAuthorized?: boolean;
  referenceDate?: Date;
}): EnrollmentEligibilityEvaluation {
  const {
    request,
    students,
    courses,
    teachers,
    enrollments,
    selectedCourseId,
    actorAuthorized = true,
    referenceDate = new Date(),
  } = params;

  const blockReasons: string[] = [];
  let primaryBlockCode: string | null = null;
  const setBlock = (code: string, reason: string) => {
    if (!primaryBlockCode) primaryBlockCode = code;
    blockReasons.push(reason);
  };

  // Control 16: Permisos del actor administrativo
  if (!actorAuthorized) {
    setBlock('FORBIDDEN_ROLE', 'El actor autenticado no cuenta con permisos para confirmar inscripciones.');
  }

  // Control 1: Existencia de la solicitud
  if (!request) {
    setBlock('REQUEST_NOT_FOUND', 'La solicitud de prerregistro no existe.');
    return {
      eligible: false,
      primaryBlockCode,
      blockReasons,
      requiresRegularization: false,
      regularizationReasons: [],
      resolvedStudent: null,
      resolvedCourse: null,
      resolvedTeacher: null,
      compatibleGroups: [],
      temporalEligibility: null,
      occupancy: null,
      scheduleOverlapAdvisory: { hasOverlap: false },
      documentInfo: null,
      paymentInfo: null,
      observationState: null,
      consistency: null,
      approvalPrerequisites: null,
      institutionalPolicyNotes: PENDING_INSTITUTIONAL_POLICY_NOTES,
    };
  }

  const documentInfo = inspectRequestDocument(request);
  const paymentInfo = inspectRequestPayment(request);
  const observationState = classifyAdministrativeObservation(request);
  const consistency = resolveRequestEnrollmentConsistency(request, students, enrollments);
  const approvalPrerequisites = evaluateApprovalPrerequisites(
    request,
    documentInfo,
    paymentInfo,
    observationState,
    consistency
  );

  // Control 14 y 15: Ausencia de inscripción duplicada o inscripción histórica previamente vinculada
  if (consistency.scenario === 'CON_INSCRIPCION_HISTORICA_CONCLUIDA') {
    setBlock(
      'ALREADY_CONFIRMED',
      `La solicitud ${request.folio} está asociada a una inscripción histórica concluida (${consistency.linkedEnrollment?.id || 'registrada'}, grupo ${consistency.linkedEnrollment?.grupo || 'histórico'}). No puede confirmarse nuevamente.`
    );
  } else if (consistency.scenario === 'CON_INSCRIPCION_CONFIRMADA') {
    const linked = consistency.linkedEnrollment;
    const isSameRequestLink =
      Boolean(request.inscripcionId && linked && request.inscripcionId === linked.id) ||
      Boolean(
        linked &&
          enrollments.some((e) => e.id === linked.id && e.solicitudOrigenId === request.id)
      ) ||
      Boolean(linked && norm(linked.folio) === norm(request.folio));

    setBlock(
      isSameRequestLink ? 'ALREADY_CONFIRMED' : 'DUPLICATE_ACTIVE_ENROLLMENT',
      isSameRequestLink
        ? `La solicitud ${request.folio} ya cuenta con una inscripción confirmada activa (${linked?.id || 'registrada'}).`
        : `El alumno ya cuenta con una inscripción activa (${linked?.id || 'registrada'}) en el mismo curso o grupo.`
    );
  } else if (consistency.scenario === 'RELACION_INCONSISTENTE_O_AMBIGUA') {
    setBlock(
      'AMBIGUOUS_STUDENT_IDENTITY',
      consistency.integrityWarningMessage ||
        'Existe una inconsistencia de identidad o relación solicitud-inscripción que impide confirmar.'
    );
  } else if (consistency.scenario === 'CON_INSCRIPCION_CANCELADA') {
    setBlock(
      'ALREADY_CONFIRMED',
      `La solicitud ${request.folio} está vinculada a una inscripción dada de baja (${consistency.linkedEnrollment?.id || 'registrada'}). No puede reutilizarse automáticamente.`
    );
  } else if (Boolean(request.inscripcionId) || request.estado === 'INSCRITA') {
    setBlock(
      'ALREADY_CONFIRMED',
      `La solicitud ${request.folio} ya tiene registrada una inscripción vinculada.`
    );
  }

  // Control 4: Estado administrativo APROBADA
  if (request.estado !== 'APROBADA') {
    setBlock(
      'INVALID_TRANSITION',
      `La solicitud debe encontrarse en estado administrativo APROBADA (estado actual: ${request.estado}).`
    );
  }

  // Control 7: Ausencia de observaciones activas pendientes
  if (observationState.status === 'PENDIENTE_ATENCION') {
    setBlock(
      'PENDING_CORRECTION',
      'Existen observaciones administrativas activas pendientes de atención por el aspirante.'
    );
  }

  // Controles 5 y 6: Revisión documental demostrativa y comprobante vigentes + importe/referencia válidos
  const missingReviews: string[] = [];
  if (!documentInfo.attached) {
    missingReviews.push('Falta adjuntar la identificación oficial del aspirante.');
  } else if (!documentInfo.alreadyReviewedForCurrentVersion) {
    const hadPrevious = request.revisionDocumentalDemo?.estado === 'REVISION_DEMO_REGISTRADA';
    missingReviews.push(
      hadPrevious
        ? 'El documento de identificación fue sustituido tras una revisión previa; requiere nueva revisión demostrativa sobre la versión vigente.'
        : 'Falta registrar la revisión documental demostrativa sobre la versión vigente.'
    );
  }

  if (!paymentInfo.attached) {
    missingReviews.push('Falta adjuntar el comprobante de pago.');
  } else if (!paymentInfo.alreadyReviewedForCurrentVersion) {
    const hadPrevious = request.revisionComprobanteDemo?.estado === 'REVISION_DEMO_REGISTRADA';
    missingReviews.push(
      hadPrevious
        ? 'El comprobante de pago fue sustituido tras una revisión previa; requiere nueva revisión demostrativa sobre la versión vigente.'
        : 'Falta registrar la revisión demostrativa del comprobante sobre la versión vigente.'
    );
  }

  const invalidPaymentAmounts =
    !request.numeroReferenciaPago ||
    request.numeroReferenciaPago.trim().length < 4 ||
    typeof request.montoPago !== 'number' ||
    !Number.isFinite(request.montoPago) ||
    request.montoPago <= 0;
  if (invalidPaymentAmounts) {
    setBlock(
      'MISSING_ADMIN_REQUIREMENTS',
      'Faltan requisitos administrativos de pago válidos (referencia bancaria o importe mayor a cero).'
    );
  }

  const requiresRegularization =
    request.estado === 'APROBADA' &&
    consistency.scenario === 'APROBADA_PENDIENTE_INSCRIPCION' &&
    missingReviews.length > 0;

  for (const reason of missingReviews) {
    setBlock(
      requiresRegularization ? 'INCOMPLETE_APPROVAL_PREREQUISITES' : 'MISSING_ADMIN_REQUIREMENTS',
      reason
    );
  }

  // Controles 2 y 3: Identidad estable y correspondencia solicitud <-> aspirante
  const explicitAlumnoId = (request.alumnoId || '').trim();
  const candidateIds = new Set(
    [request.boleta, request.identificador, request.rfc, request.curp]
      .map(norm)
      .filter((v) => v.length > 0)
  );
  let matchedStudents: Student[] = [];
  if (explicitAlumnoId) {
    matchedStudents = students.filter((s) => s.id === explicitAlumnoId);
  } else if (candidateIds.size > 0) {
    matchedStudents = students.filter((s) =>
      [s.id, s.boleta, s.rfc, s.curp].map(norm).some((sid) => sid && candidateIds.has(sid))
    );
  }

  let resolvedStudent: Student | null = null;
  if (matchedStudents.length === 0) {
    setBlock(
      'UNRESOLVABLE_STUDENT',
      'No existe un expediente de alumno verificable vinculado a los identificadores de la solicitud.'
    );
  } else if (matchedStudents.length > 1) {
    setBlock(
      'AMBIGUOUS_STUDENT_IDENTITY',
      'Los identificadores de la solicitud coinciden con más de un expediente de alumno.'
    );
  } else {
    resolvedStudent = matchedStudents[0];
    // Verificar correspondencia real entre solicitud y expediente resuelto
    if (explicitAlumnoId && candidateIds.size > 0) {
      const studentIdentifiers = [
        resolvedStudent.id,
        resolvedStudent.boleta,
        resolvedStudent.rfc,
        resolvedStudent.curp,
      ]
        .map(norm)
        .filter((v) => v.length > 0);
      const hasCorrespondence = studentIdentifiers.some((sid) => candidateIds.has(sid));
      if (!hasCorrespondence) {
        setBlock(
          'UNRESOLVABLE_STUDENT',
          'Los identificadores académicos de la solicitud no corresponden al expediente de alumno referenciado.'
        );
      }
    }

    // Fase F.4: Bloquear nuevas confirmaciones cuando el alumno no tiene estado administrativo ACTIVO
    const adminStatus = resolveStudentAdminStatus(resolvedStudent);
    if (adminStatus !== 'ACTIVO') {
      setBlock(
        'STUDENT_INACTIVE_STATUS',
        `El alumno ${resolvedStudent.nombreCompleto} se encuentra en estado administrativo ${getStudentAdminStatusLabel(adminStatus)}; no es elegible para nuevas confirmaciones de inscripción.`
      );
    }
  }

  // Controles 8, 9, 10, 11, 12, 13 y 17 + coherencia temporal F.3-OBS-02
  const compatibleGroups = buildCompatibleGroupOptions(
    request,
    courses,
    teachers,
    enrollments,
    referenceDate
  );
  const originCourse = courses.find((c) => c.id === request.cursoId);
  const targetCourseId = (selectedCourseId || request.cursoId || '').trim();
  const resolvedCourse = courses.find((c) => c.id === targetCourseId) || null;

  let resolvedTeacher: Teacher | null = null;
  let temporalEligibility: CourseTemporalEligibility | null = null;
  let occupancy: EnrollmentEligibilityEvaluation['occupancy'] = null;
  let scheduleOverlapAdvisory: ScheduleOverlapAdvisory = { hasOverlap: false };

  if (!resolvedCourse) {
    setBlock(
      selectedCourseId && selectedCourseId !== request.cursoId ? 'GROUP_NOT_FOUND' : 'COURSE_NOT_FOUND',
      selectedCourseId && selectedCourseId !== request.cursoId
        ? `El grupo seleccionado (${selectedCourseId}) no existe en el catálogo académico.`
        : 'El curso asociado a la solicitud no existe en el catálogo académico.'
    );
  } else {
    if (!resolvedCourse.activa) {
      setBlock(
        'COURSE_INACTIVE',
        `El curso o grupo ${resolvedCourse.nombre} se encuentra inactivo y no admite nuevas inscripciones.`
      );
    } else if (!academicCatalogReader.isLanguageActive(resolvedCourse.idioma)) {
      setBlock(
        'COURSE_INACTIVE',
        `El idioma ${resolvedCourse.idioma} se encuentra inactivo en el catálogo CELEX y no admite nuevas confirmaciones de inscripción.`
      );
    }

    const compat = isCourseCompatibleWithRequest(request, resolvedCourse, originCourse);
    if (!compat.compatible) {
      for (const r of compat.reasons) {
        setBlock('INCOMPATIBLE_GROUP', r);
      }
    }

    temporalEligibility = evaluateCourseTemporalEligibility(resolvedCourse, referenceDate);
    if (!temporalEligibility.temporallyEligible && temporalEligibility.code && temporalEligibility.reason) {
      setBlock(temporalEligibility.code, temporalEligibility.reason);
    }

    if (!Number.isFinite(resolvedCourse.cupoMaximo) || resolvedCourse.cupoMaximo <= 0) {
      setBlock('INVALID_CAPACITY', 'El curso o grupo no tiene una capacidad máxima válida configurada.');
    } else {
      const effectiveOccupancy = computeCourseEffectiveOccupancy(resolvedCourse, enrollments);
      const availableSlots = Math.max(0, resolvedCourse.cupoMaximo - effectiveOccupancy);
      occupancy = {
        cupoMaximo: resolvedCourse.cupoMaximo,
        effectiveOccupancy,
        availableSlots,
        projectedAfterConfirm: effectiveOccupancy + 1,
        projectedAvailableAfterConfirm: Math.max(0, resolvedCourse.cupoMaximo - (effectiveOccupancy + 1)),
      };
      if (effectiveOccupancy >= resolvedCourse.cupoMaximo) {
        setBlock(
          'CUPO_AGOTADO',
          `CUPO_AGOTADO: el grupo ${resolvedCourse.nombre} alcanzó su capacidad máxima (${effectiveOccupancy}/${resolvedCourse.cupoMaximo}).`
        );
      }
    }

    const teacherCheck = validateTeacherAndSchedule(resolvedCourse, teachers);
    resolvedTeacher = teacherCheck.teacher;
    if (!teacherCheck.valid) {
      setBlock(
        'INVALID_TEACHER_ASSIGNMENT',
        teacherCheck.reason || 'El grupo no cuenta con una asignación académica válida.'
      );
    }

    // Control 14 adicional: duplicado activo del mismo alumno en el mismo grupo/curso
    if (resolvedStudent) {
      const duplicateActive = enrollments.find(
        (e) =>
          e.actividadId === resolvedCourse.id &&
          SLOT_CONSUMING_STATUSES.has(e.estado) &&
          norm(e.alumnoId) === norm(resolvedStudent!.id)
      );
      if (duplicateActive) {
        setBlock(
          'DUPLICATE_ACTIVE_ENROLLMENT',
          `El alumno ${resolvedStudent.nombreCompleto} ya cuenta con una inscripción activa (${duplicateActive.id}) en el grupo ${resolvedCourse.nombre}.`
        );
      }
    }

    scheduleOverlapAdvisory = detectAdvisoryScheduleOverlap(
      resolvedCourse,
      resolvedStudent,
      enrollments,
      courses
    );
  }

  return {
    eligible: blockReasons.length === 0,
    primaryBlockCode,
    blockReasons,
    requiresRegularization,
    regularizationReasons: requiresRegularization ? missingReviews : [],
    resolvedStudent,
    resolvedCourse,
    resolvedTeacher,
    compatibleGroups,
    temporalEligibility,
    occupancy,
    scheduleOverlapAdvisory,
    documentInfo,
    paymentInfo,
    observationState,
    consistency,
    approvalPrerequisites,
    institutionalPolicyNotes: PENDING_INSTITUTIONAL_POLICY_NOTES,
  };
}
