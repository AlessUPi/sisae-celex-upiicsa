// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: REGLAS DE REVISIÓN DOCUMENTAL, COMPROBANTES, OBSERVACIONES Y
// CONSISTENCIA DE INSCRIPCIONES PREEXISTENTES (FASES F.3/F.4 + F.2-R1)
// ============================================================================
// - Distingue metadatos locales vs. binarios y validación demo vs. conciliación bancaria.
// - Implementa idempotencia por versión documental e independencia entre documento y comprobante.
// - Clasifica observaciones administrativas en 5 estados sin confundir antecedentes con pendientes.
// - Resuelve los 8 escenarios de consistencia solicitud <-> inscripción (OBS-20).
// ============================================================================

import type {
  CelexCourse,
  Enrollment,
  EnrollmentStatus,
  PreRegistrationRequest,
  PreRegistrationStatus,
  Student,
  TipoAspirante,
} from '../types';
import { extractDocumentFingerprint } from '../utils/documentUpload';

export const PAYMENT_VALIDATION_DISCLAIMER =
  'Validación administrativa demostrativa. No constituye conciliación bancaria ni certificación del pago.';

export const DOCUMENT_INSPECTION_DISCLAIMER =
  'Revisión sobre metadatos locales del prototipo. No constituye inspección física de archivo ni certifica autenticidad institucional mediante SHA-256.';

export type DocumentAvailabilityStatus =
  | 'NO_ADJUNTADO'
  | 'METADATOS_DISPONIBLES_SIN_BINARIO'
  | 'ARCHIVO_TEMPORAL_DISPONIBLE'
  | 'REVISION_DEMO_REGISTRADA'
  | 'CORRECCION_REQUERIDA';

export type PaymentValidationStatus =
  | 'COMPROBANTE_NO_ADJUNTADO'
  | 'COMPROBANTE_RECIBIDO'
  | 'REVISION_DEMO_REGISTRADA'
  | 'CORRECCION_REQUERIDA';

export interface ParsedDocumentMetadata {
  attached: boolean;
  fileName: string | null;
  fileType: string | null;
  sizeLabel: string | null;
  sha256: string | null;
  versionKey: string | null;
  alreadyReviewedForCurrentVersion: boolean;
  binaryAvailable: boolean;
  temporaryPreviewUrl: string | null;
  isLocalMetadataScheme: boolean;
  availabilityStatus: DocumentAvailabilityStatus;
  availabilityLabel: string;
  limitationNote: string;
  reviewedAt?: string;
  reviewedById?: string;
  reviewNote?: string;
}

export interface ParsedPaymentValidation {
  attached: boolean;
  reference: string | null;
  expectedAmount: number | null;
  bankAgreement: string | null;
  receivedDate: string | null;
  versionKey: string | null;
  alreadyReviewedForCurrentVersion: boolean;
  documentMetadata: ParsedDocumentMetadata;
  validationStatus: PaymentValidationStatus;
  validationLabel: string;
  bankReconciled: false;
  bankReconciliationLabel: string;
  disclaimer: string;
  reviewedAt?: string;
  reviewedById?: string;
  reviewNote?: string;
}

export type ObservationLifecycleStatus =
  | 'NINGUNA'
  | 'PENDIENTE_ATENCION'
  | 'ATENDIDA_REENVIADA'
  | 'HISTORICA'
  | 'RESUELTA_DEFINITIVAMENTE';

export interface AdministrativeObservationState {
  status: ObservationLifecycleStatus;
  label: string;
  activePendingText: string | null;
  antecedentText: string | null;
  hasSubsequentReview: boolean;
}

export type RequestEnrollmentScenario =
  | 'REGISTRADA_SIN_INSCRIPCION'
  | 'EN_REVISION_SIN_INSCRIPCION'
  | 'REQUIERE_CORRECCION'
  | 'APROBADA_PENDIENTE_INSCRIPCION'
  | 'CON_INSCRIPCION_CONFIRMADA'
  | 'CON_INSCRIPCION_HISTORICA_CONCLUIDA'
  | 'CON_INSCRIPCION_CANCELADA'
  | 'RELACION_INCONSISTENTE_O_AMBIGUA';

export interface LinkedEnrollmentSummary {
  id: string;
  folio: string;
  estado: EnrollmentStatus;
  grupo: string;
  fechaInscripcion: string;
  calificacionOConstancia?: string;
  alumnoId: string;
  actividadId: string;
}

export interface RequestEnrollmentConsistency {
  scenario: RequestEnrollmentScenario;
  label: string;
  eligibleForConfirmation: boolean;
  hasPreexistingEnrollment: boolean;
  hasIntegrityWarning: boolean;
  integrityWarningMessage: string | null;
  linkedEnrollment: LinkedEnrollmentSummary | null;
}

export interface AllowedRequestActions {
  canStartReview: boolean;
  canRequestCorrection: boolean;
  canReject: boolean;
  canApprove: boolean;
  canCancel: boolean;
  canRecordDemoDocumentReview: boolean;
  canRecordDemoPaymentReview: boolean;
  approvalBlockReasons: string[];
  cancelBlockReason: string | null;
}

export interface ApprovalPrerequisitesCheck {
  canApprove: boolean;
  missingRequirements: string[];
  isLegacyIncompleteApproval: boolean;
  legacyRegularizationRequirements: string[];
}

export interface AuthoritativeAcademicAssignment {
  source: 'ENROLLMENT_LINKED' | 'PENDING_CONFIRMATION' | 'NOT_AVAILABLE';
  grupo: string | null;
  salon: string | null;
  profesor: string | null;
  horario: string | null;
  linkedEnrollmentId: string | null;
}

export type AdminDashboardBucket =
  | 'REGISTRADA'
  | 'EN_REVISION'
  | 'REQUIERE_CORRECCION'
  | 'APROBADA_PENDIENTE_INSCRIPCION'
  | 'CON_INSCRIPCION_CONFIRMADA_O_PREEXISTENTE'
  | 'RECHAZADA'
  | 'CANCELADA'
  | 'INCONSISTENTE';

export interface AdminRequestFilters {
  search?: string;
  estado?: PreRegistrationStatus | 'TODOS';
  bucket?: AdminDashboardBucket | 'TODOS';
  idioma?: string;
  cursoId?: string;
  tipoAspirante?: TipoAspirante | 'TODOS';
  sortOrder?: 'NEWEST' | 'OLDEST';
}

function normalizeSearch(value: string | undefined): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function normalizeKey(value: string | undefined): string {
  return (value || '').trim().toLowerCase();
}

function inferTypeFromFileName(fileName: string | null): string | null {
  if (!fileName) return null;
  const clean = fileName.split('?')[0].trim();
  const dot = clean.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = clean.slice(dot + 1).toUpperCase();
  if (['PDF', 'JPG', 'JPEG', 'PNG'].includes(ext)) return ext;
  return ext || null;
}

/**
 * Calcula una clave estable de versión para un documento o comprobante.
 * Prioriza la huella SHA-256 si existe; de lo contrario utiliza la cadena normalizada.
 */
export function computeDocumentVersionKey(rawUrl: string | undefined): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  const sha = extractDocumentFingerprint(trimmed);
  if (sha) return `sha256:${sha}`;
  return `raw:${trimmed}`;
}

export function parseDocumentMetadata(
  rawUrl: string | undefined,
  options?: {
    reviewState?: 'PENDIENTE' | 'REVISION_DEMO_REGISTRADA' | 'CORRECCION_REQUERIDA';
    reviewedAt?: string;
    reviewedById?: string;
    reviewNote?: string;
    reviewedDocumentSnapshot?: string;
    requestStatus?: PreRegistrationStatus;
  }
): ParsedDocumentMetadata {
  const trimmed = (rawUrl || '').trim();
  const versionKey = computeDocumentVersionKey(trimmed);

  if (!trimmed || !versionKey) {
    return {
      attached: false,
      fileName: null,
      fileType: null,
      sizeLabel: null,
      sha256: null,
      versionKey: null,
      alreadyReviewedForCurrentVersion: false,
      binaryAvailable: false,
      temporaryPreviewUrl: null,
      isLocalMetadataScheme: false,
      availabilityStatus: 'NO_ADJUNTADO',
      availabilityLabel: 'Documento no adjuntado',
      limitationNote: 'El aspirante no ha adjuntado este documento en la solicitud.',
    };
  }

  const sha256 = extractDocumentFingerprint(trimmed);
  const withoutHash = trimmed.replace(/#sha256:[a-f0-9]{64}$/i, '').trim();
  const isLocalScheme = withoutHash.startsWith('archivo-local://');
  const isBlobPreview = withoutHash.startsWith('blob:');

  let fileName: string | null = null;
  let sizeLabel: string | null = null;

  if (isLocalScheme) {
    const rawBody = withoutHash.slice('archivo-local://'.length);
    const sizeMatch = /\s+\(([^)]+)\)$/.exec(rawBody);
    const rawName = sizeMatch ? rawBody.slice(0, sizeMatch.index) : rawBody;
    sizeLabel = sizeMatch ? sizeMatch[1] : null;
    try {
      fileName = decodeURIComponent(rawName).trim() || null;
    } catch {
      fileName = rawName.trim() || null;
    }
  } else if (isBlobPreview) {
    fileName = 'Archivo temporal de sesión';
  } else {
    const lastSegment = withoutHash.split('/').pop()?.split('?')[0] || '';
    fileName = lastSegment ? lastSegment : 'Referencia registrada';
  }

  const fileType = inferTypeFromFileName(fileName);
  const binaryAvailable = isBlobPreview;
  const temporaryPreviewUrl = isBlobPreview ? withoutHash : null;

  const matchesReviewedVersion =
    options?.reviewState === 'REVISION_DEMO_REGISTRADA' &&
    (!options.reviewedDocumentSnapshot || options.reviewedDocumentSnapshot === versionKey);

  let availabilityStatus: DocumentAvailabilityStatus;
  let availabilityLabel: string;

  if (matchesReviewedVersion) {
    availabilityStatus = 'REVISION_DEMO_REGISTRADA';
    availabilityLabel = 'Revisión demostrativa registrada';
  } else if (
    options?.reviewState === 'CORRECCION_REQUERIDA' ||
    options?.requestStatus === 'REQUIERE_CORRECCION'
  ) {
    availabilityStatus = 'CORRECCION_REQUERIDA';
    availabilityLabel = 'Corrección requerida';
  } else if (binaryAvailable) {
    availabilityStatus = 'ARCHIVO_TEMPORAL_DISPONIBLE';
    availabilityLabel = 'Archivo temporal disponible para consulta';
  } else {
    availabilityStatus = 'METADATOS_DISPONIBLES_SIN_BINARIO';
    availabilityLabel = 'Metadatos disponibles (archivo no disponible para visualización)';
  }

  const limitationNote = binaryAvailable
    ? 'Vista previa temporal disponible únicamente en la pestaña actual del navegador. No constituye almacenamiento centralizado.'
    : 'El archivo binario no está almacenado en servidor ni disponible para descarga o inspección física; únicamente existen metadatos locales registrados.';

  return {
    attached: true,
    fileName,
    fileType,
    sizeLabel,
    sha256,
    versionKey,
    alreadyReviewedForCurrentVersion: matchesReviewedVersion,
    binaryAvailable,
    temporaryPreviewUrl,
    isLocalMetadataScheme: isLocalScheme,
    availabilityStatus,
    availabilityLabel,
    limitationNote,
    reviewedAt: matchesReviewedVersion ? options?.reviewedAt : undefined,
    reviewedById: matchesReviewedVersion ? options?.reviewedById : undefined,
    reviewNote: matchesReviewedVersion ? options?.reviewNote : undefined,
  };
}

export function inspectRequestDocument(request: PreRegistrationRequest): ParsedDocumentMetadata {
  return parseDocumentMetadata(request.identificacionUrl, {
    reviewState: request.revisionDocumentalDemo?.estado,
    reviewedAt: request.revisionDocumentalDemo?.revisadoEn,
    reviewedById: request.revisionDocumentalDemo?.revisadoPorId,
    reviewNote: request.revisionDocumentalDemo?.nota,
    reviewedDocumentSnapshot: request.revisionDocumentalDemo?.reviewedDocumentSnapshot,
    requestStatus: request.estado,
  });
}

export function inspectRequestPayment(request: PreRegistrationRequest): ParsedPaymentValidation {
  const docMeta = parseDocumentMetadata(request.comprobantePagoUrl, {
    reviewState: request.revisionComprobanteDemo?.estado,
    reviewedAt: request.revisionComprobanteDemo?.revisadoEn,
    reviewedById: request.revisionComprobanteDemo?.revisadoPorId,
    reviewNote: request.revisionComprobanteDemo?.nota,
    reviewedDocumentSnapshot: request.revisionComprobanteDemo?.reviewedDocumentSnapshot,
    requestStatus: request.estado,
  });

  // OBS-22: Prohibido inferir o validar implícitamente el comprobante por estar APROBADA
  // o por campos de validacionDocumentalDemo. Únicamente una revisión explícita sobre la
  // versión actual del comprobante (revisionComprobanteDemo) acredita REVISION_DEMO_REGISTRADA.
  const reviewedForCurrent = docMeta.alreadyReviewedForCurrentVersion;

  let validationStatus: PaymentValidationStatus;
  let validationLabel: string;

  if (!docMeta.attached) {
    validationStatus = 'COMPROBANTE_NO_ADJUNTADO';
    validationLabel = 'Comprobante no adjuntado';
  } else if (reviewedForCurrent) {
    validationStatus = 'REVISION_DEMO_REGISTRADA';
    validationLabel = 'Revisión administrativa demostrativa';
  } else if (
    request.revisionComprobanteDemo?.estado === 'CORRECCION_REQUERIDA' ||
    request.estado === 'REQUIERE_CORRECCION'
  ) {
    validationStatus = 'CORRECCION_REQUERIDA';
    validationLabel = 'Corrección requerida';
  } else {
    validationStatus = 'COMPROBANTE_RECIBIDO';
    validationLabel = 'Comprobante recibido (pendiente de revisión)';
  }

  return {
    attached: docMeta.attached,
    reference: (request.numeroReferenciaPago || '').trim() || null,
    expectedAmount:
      typeof request.montoPago === 'number' && Number.isFinite(request.montoPago)
        ? request.montoPago
        : null,
    bankAgreement: (request.bancoConvenio || '').trim() || null,
    receivedDate: request.fechaReenvio || request.fechaRegistro || null,
    versionKey: docMeta.versionKey,
    alreadyReviewedForCurrentVersion: reviewedForCurrent,
    documentMetadata: docMeta,
    validationStatus,
    validationLabel,
    bankReconciled: false,
    bankReconciliationLabel: 'No conciliado (sin integración bancaria)',
    disclaimer: PAYMENT_VALIDATION_DISCLAIMER,
    reviewedAt: docMeta.reviewedAt,
    reviewedById: docMeta.reviewedById,
    reviewNote: docMeta.reviewNote,
  };
}

/**
 * Clasifica el estado real de una observación administrativa (Sección 5 F.2-R1):
 * - PENDIENTE_ATENCION: únicamente mientras la solicitud permanece en REQUIERE_CORRECCION.
 * - ATENDIDA_REENVIADA: tras subsanación del aspirante (EN_REVISION con reenvío/correcciones previas).
 * - RESUELTA_DEFINITIVAMENTE: tras APROBADA / INSCRITA / RECHAZADA / CANCELADA.
 * - HISTORICA / NINGUNA: conservación de antecedentes sin mostrar acción pendiente falsa.
 */
export function classifyAdministrativeObservation(
  request: PreRegistrationRequest
): AdministrativeObservationState {
  const activeObsText = (request.observacionesAdmin || '').trim() || null;
  const lastCorrection =
    request.historialCorrecciones && request.historialCorrecciones.length > 0
      ? request.historialCorrecciones[request.historialCorrecciones.length - 1]
      : undefined;
  const lastCorrectionText = (lastCorrection?.observacionAtendida || '').trim() || null;
  const antecedentFromHistory =
    lastCorrectionText ||
    (request.historialEstados || [])
      .slice()
      .reverse()
      .find((h) => h.accion === 'OBSERVACION_EXPEDIENTE' && h.motivo)?.motivo ||
    null;

  const hasSubsequentReview =
    Boolean(request.revisionDocumentalDemo?.estado === 'REVISION_DEMO_REGISTRADA') ||
    Boolean(request.revisionComprobanteDemo?.estado === 'REVISION_DEMO_REGISTRADA');

  if (request.estado === 'REQUIERE_CORRECCION') {
    return {
      status: 'PENDIENTE_ATENCION',
      label: 'Observación pendiente de atención por el aspirante',
      activePendingText: activeObsText || antecedentFromHistory,
      antecedentText: null,
      hasSubsequentReview: false,
    };
  }

  if (
    request.estado === 'EN_REVISION' &&
    (Boolean(request.fechaReenvio) || Boolean(lastCorrection) || Boolean(activeObsText))
  ) {
    return {
      status: 'ATENDIDA_REENVIADA',
      label: hasSubsequentReview
        ? 'Observación atendida, reenviada y con revisión posterior'
        : 'Observación atendida y reenviada (en revisión administrativa)',
      activePendingText: null,
      antecedentText: lastCorrectionText || activeObsText || antecedentFromHistory,
      hasSubsequentReview,
    };
  }

  if (
    request.estado === 'APROBADA' ||
    request.estado === 'INSCRITA' ||
    request.estado === 'RECHAZADA' ||
    request.estado === 'CANCELADA'
  ) {
    const resolvedAntecedent =
      antecedentFromHistory ||
      (request.estado === 'RECHAZADA' ? request.motivoRechazo || activeObsText : null) ||
      (request.estado === 'CANCELADA' ? request.motivoCancelacion || null : null);

    if (resolvedAntecedent) {
      return {
        status: 'RESUELTA_DEFINITIVAMENTE',
        label:
          request.estado === 'APROBADA' || request.estado === 'INSCRITA'
            ? 'Observación histórica resuelta (solicitud aprobada)'
            : 'Resolución administrativa definitiva',
        activePendingText: null,
        antecedentText: resolvedAntecedent,
        hasSubsequentReview,
      };
    }

    return {
      status: 'NINGUNA',
      label: 'Sin observaciones activas',
      activePendingText: null,
      antecedentText: null,
      hasSubsequentReview,
    };
  }

  if (antecedentFromHistory) {
    return {
      status: 'HISTORICA',
      label: 'Antecedente histórico de observación',
      activePendingText: null,
      antecedentText: antecedentFromHistory,
      hasSubsequentReview,
    };
  }

  return {
    status: 'NINGUNA',
    label: 'Sin observaciones registradas',
    activePendingText: null,
    antecedentText: null,
    hasSubsequentReview,
  };
}

function toLinkedSummary(enr: Enrollment): LinkedEnrollmentSummary {
  return {
    id: enr.id,
    folio: enr.folio,
    estado: enr.estado,
    grupo: enr.grupo,
    fechaInscripcion: enr.fechaInscripcion,
    calificacionOConstancia: enr.calificacionOConstancia,
    alumnoId: enr.alumnoId,
    actividadId: enr.actividadId,
  };
}

function enrollmentBelongsToCandidateStudents(
  enr: Enrollment,
  studentIds: Set<string>,
  applicantIdentifiers: Set<string>
): boolean {
  if (studentIds.size > 0 && studentIds.has(normalizeKey(enr.alumnoId))) {
    return true;
  }
  const enrIds = [enr.alumnoId, enr.alumnoBoleta, enr.alumnoRfc, enr.alumnoCurp]
    .map(normalizeKey)
    .filter((v) => v.length > 0);
  return enrIds.some((id) => applicantIdentifiers.has(id));
}

/**
 * Resuelve los 8 escenarios de consistencia entre una solicitud y las inscripciones
 * existentes usando identificadores internos estables y relaciones verificadas (OBS-20).
 * No asume que la coincidencia textual de folio baste para probar propiedad ni sobrescribe datos históricos.
 */
export function resolveRequestEnrollmentConsistency(
  request: PreRegistrationRequest,
  students: readonly Student[],
  enrollments: readonly Enrollment[]
): RequestEnrollmentConsistency {
  const applicantIdentifiers = new Set(
    [request.boleta, request.identificador, request.rfc, request.curp]
      .map(normalizeKey)
      .filter((v) => v.length > 0)
  );

  // 1. Resolver expedientes Student candidatos sin asumir coincidencia ambigua
  const explicitAlumnoId = normalizeKey(request.alumnoId);
  const matchedStudents = explicitAlumnoId
    ? students.filter((s) => normalizeKey(s.id) === explicitAlumnoId)
    : students.filter((s) => {
        const sIds = [s.id, s.boleta, s.rfc, s.curp].map(normalizeKey).filter((v) => v.length > 0);
        return sIds.some((id) => applicantIdentifiers.has(id));
      });

  if (matchedStudents.length > 1) {
    return {
      scenario: 'RELACION_INCONSISTENTE_O_AMBIGUA',
      label: 'Relación ambigua (múltiples expedientes de alumno)',
      eligibleForConfirmation: false,
      hasPreexistingEnrollment: false,
      hasIntegrityWarning: true,
      integrityWarningMessage:
        'Revisión de integridad requerida: los identificadores de la solicitud coinciden con más de un expediente de alumno.',
      linkedEnrollment: null,
    };
  }

  const verifiedStudentIds = new Set(matchedStudents.map((s) => normalizeKey(s.id)));
  const normalizedFolio = normalizeKey(request.folio);

  // 2. Detectar posibles colisiones textuales de folio con otro alumno o curso distinto
  const folioMatches = normalizedFolio
    ? enrollments.filter((e) => normalizeKey(e.folio) === normalizedFolio)
    : [];

  for (const enr of folioMatches) {
    const sameCourse = enr.actividadId === request.cursoId;
    const sameStudent = enrollmentBelongsToCandidateStudents(
      enr,
      verifiedStudentIds,
      applicantIdentifiers
    );
    if (!sameCourse || !sameStudent) {
      return {
        scenario: 'RELACION_INCONSISTENTE_O_AMBIGUA',
        label: 'Relación inconsistente (colisión de folio)',
        eligibleForConfirmation: false,
        hasPreexistingEnrollment: true,
        hasIntegrityWarning: true,
        integrityWarningMessage: `Revisión de integridad requerida: el folio ${request.folio} coincide textualmente con la inscripción ${enr.id}, pero no coinciden alumno y curso.`,
        linkedEnrollment: toLinkedSummary(enr),
      };
    }
  }

  // 3. Buscar inscripciones verificadas por vínculo interno directo o por (alumno verificado + mismo curso)
  const verifiedEnrollments = enrollments.filter((e) => {
    if (e.solicitudOrigenId === request.id || (request.inscripcionId && e.id === request.inscripcionId)) {
      return true;
    }
    const sameCourse = e.actividadId === request.cursoId;
    const sameStudent = enrollmentBelongsToCandidateStudents(
      e,
      verifiedStudentIds,
      applicantIdentifiers
    );
    return sameCourse && sameStudent;
  });

  const nonCancelled = verifiedEnrollments.filter((e) => e.estado !== 'CANCELADO');
  if (nonCancelled.length > 1) {
    return {
      scenario: 'RELACION_INCONSISTENTE_O_AMBIGUA',
      label: 'Relación inconsistente (múltiples inscripciones vigentes)',
      eligibleForConfirmation: false,
      hasPreexistingEnrollment: true,
      hasIntegrityWarning: true,
      integrityWarningMessage:
        'Revisión de integridad requerida: existen múltiples inscripciones no canceladas para el mismo alumno y curso.',
      linkedEnrollment: toLinkedSummary(nonCancelled[0]),
    };
  }

  if (nonCancelled.length === 1) {
    const enr = nonCancelled[0];
    if (enr.estado === 'ACREDITADO') {
      const stateMismatch = request.estado !== 'INSCRITA';
      return {
        scenario: 'CON_INSCRIPCION_HISTORICA_CONCLUIDA',
        label: 'Con inscripción histórica concluida',
        eligibleForConfirmation: false,
        hasPreexistingEnrollment: true,
        hasIntegrityWarning: stateMismatch,
        integrityWarningMessage: stateMismatch
          ? `Inscripción histórica preexistente detectada (${enr.id}, grupo ${enr.grupo}, fecha ${enr.fechaInscripcion}, estado ACREDITADO). No fue creada por la aprobación administrativa y no se contabiliza como pendiente de confirmación.`
          : null,
        linkedEnrollment: toLinkedSummary(enr),
      };
    }

    // INSCRITO o EN_CURSO
    // F.3.5: Una solicitud puede conservar estado administrativo APROBADA estando explícitamente
    // vinculada a su inscripción confirmada sin generar alerta de inconsistencia.
    const isExplicitlyLinkedToApproved =
      request.estado === 'APROBADA' &&
      (request.inscripcionId === enr.id || enr.solicitudOrigenId === request.id);
    const stateMismatch = request.estado !== 'INSCRITA' && !isExplicitlyLinkedToApproved;
    return {
      scenario: 'CON_INSCRIPCION_CONFIRMADA',
      label: 'Con inscripción confirmada',
      eligibleForConfirmation: false,
      hasPreexistingEnrollment: true,
      hasIntegrityWarning: stateMismatch,
      integrityWarningMessage: stateMismatch
        ? `Existe una inscripción activa verificada (${enr.id}, estado ${enr.estado}) para el mismo alumno y curso; no se contabiliza como pendiente de confirmación.`
        : null,
      linkedEnrollment: toLinkedSummary(enr),
    };
  }

  // Solo inscripciones canceladas vinculadas directamente a esta solicitud
  const cancelledLinked = verifiedEnrollments.find(
    (e) =>
      e.estado === 'CANCELADO' &&
      (e.solicitudOrigenId === request.id ||
        (request.inscripcionId && e.id === request.inscripcionId) ||
        (normalizedFolio && normalizeKey(e.folio) === normalizedFolio))
  );
  if (cancelledLinked) {
    return {
      scenario: 'CON_INSCRIPCION_CANCELADA',
      label: 'Con inscripción cancelada / dada de baja',
      eligibleForConfirmation: false,
      hasPreexistingEnrollment: true,
      hasIntegrityWarning: false,
      integrityWarningMessage: null,
      linkedEnrollment: toLinkedSummary(cancelledLinked),
    };
  }

  // Sin inscripción vinculada: clasificar según el estado real de la solicitud
  if (request.estado === 'REGISTRADA') {
    return {
      scenario: 'REGISTRADA_SIN_INSCRIPCION',
      label: 'Registrada sin inscripción',
      eligibleForConfirmation: false,
      hasPreexistingEnrollment: false,
      hasIntegrityWarning: false,
      integrityWarningMessage: null,
      linkedEnrollment: null,
    };
  }

  if (request.estado === 'EN_REVISION') {
    return {
      scenario: 'EN_REVISION_SIN_INSCRIPCION',
      label: 'En revisión sin inscripción',
      eligibleForConfirmation: false,
      hasPreexistingEnrollment: false,
      hasIntegrityWarning: false,
      integrityWarningMessage: null,
      linkedEnrollment: null,
    };
  }

  if (request.estado === 'REQUIERE_CORRECCION') {
    return {
      scenario: 'REQUIERE_CORRECCION',
      label: 'Requiere corrección',
      eligibleForConfirmation: false,
      hasPreexistingEnrollment: false,
      hasIntegrityWarning: false,
      integrityWarningMessage: null,
      linkedEnrollment: null,
    };
  }

  if (request.estado === 'APROBADA') {
    return {
      scenario: 'APROBADA_PENDIENTE_INSCRIPCION',
      label: 'Aprobada pendiente de inscripción',
      eligibleForConfirmation: true,
      hasPreexistingEnrollment: false,
      hasIntegrityWarning: false,
      integrityWarningMessage: null,
      linkedEnrollment: null,
    };
  }

  // INSCRITA sin inscripción encontrada -> inconsistencia
  if (request.estado === 'INSCRITA') {
    return {
      scenario: 'RELACION_INCONSISTENTE_O_AMBIGUA',
      label: 'Relación inconsistente (marcada inscrita sin registro)',
      eligibleForConfirmation: false,
      hasPreexistingEnrollment: false,
      hasIntegrityWarning: true,
      integrityWarningMessage:
        'Revisión de integridad requerida: la solicitud figura como INSCRITA pero no existe registro de inscripción asociado.',
      linkedEnrollment: null,
    };
  }

  // RECHAZADA o CANCELADA sin inscripción
  return {
    scenario: 'REGISTRADA_SIN_INSCRIPCION',
    label: request.estado === 'RECHAZADA' ? 'Rechazada sin inscripción' : 'Cancelada sin inscripción',
    eligibleForConfirmation: false,
    hasPreexistingEnrollment: false,
    hasIntegrityWarning: false,
    integrityWarningMessage: null,
    linkedEnrollment: null,
  };
}

/**
 * Clasifica una solicitud en exactamente una cubeta mutuamente excluyente
 * para la reconciliación del tablero administrativo con la bandeja filtrable (Sección 7 F.2-R1).
 */
export function classifyRequestDashboardBucket(
  request: PreRegistrationRequest,
  consistency: RequestEnrollmentConsistency
): AdminDashboardBucket {
  if (request.estado === 'RECHAZADA') return 'RECHAZADA';
  if (request.estado === 'CANCELADA') return 'CANCELADA';
  if (consistency.scenario === 'RELACION_INCONSISTENTE_O_AMBIGUA') return 'INCONSISTENTE';
  if (
    consistency.scenario === 'CON_INSCRIPCION_CONFIRMADA' ||
    consistency.scenario === 'CON_INSCRIPCION_HISTORICA_CONCLUIDA' ||
    consistency.scenario === 'CON_INSCRIPCION_CANCELADA'
  ) {
    return 'CON_INSCRIPCION_CONFIRMADA_O_PREEXISTENTE';
  }
  if (consistency.scenario === 'APROBADA_PENDIENTE_INSCRIPCION') {
    return 'APROBADA_PENDIENTE_INSCRIPCION';
  }
  if (consistency.scenario === 'REQUIERE_CORRECCION') return 'REQUIERE_CORRECCION';
  if (consistency.scenario === 'EN_REVISION_SIN_INSCRIPCION') return 'EN_REVISION';
  return 'REGISTRADA';
}

/**
 * Evalúa las 7 condiciones obligatorias de aprobación administrativa (OBS-21 / OBS-22)
 * y detecta solicitudes aprobadas bajo reglas anteriores con requisitos incompletos (Sección 12).
 */
export function evaluateApprovalPrerequisites(
  request: PreRegistrationRequest,
  documentInfo: ParsedDocumentMetadata,
  paymentInfo: ParsedPaymentValidation,
  observationState: AdministrativeObservationState,
  enrollmentConsistency: RequestEnrollmentConsistency
): ApprovalPrerequisitesCheck {
  const reviewMissing: string[] = [];

  if (!documentInfo.attached) {
    reviewMissing.push('Falta adjuntar la documentación obligatoria de identificación.');
  } else if (!documentInfo.alreadyReviewedForCurrentVersion) {
    const hadPreviousReview = request.revisionDocumentalDemo?.estado === 'REVISION_DEMO_REGISTRADA';
    reviewMissing.push(
      hadPreviousReview
        ? 'La revisión documental corresponde a una versión anterior del archivo; requiere nueva revisión sobre la versión actual.'
        : 'Falta ejecutar explícitamente la revisión documental demostrativa sobre la versión actual.'
    );
  }

  if (!paymentInfo.attached) {
    reviewMissing.push('Falta adjuntar el comprobante de pago.');
  } else if (!paymentInfo.alreadyReviewedForCurrentVersion) {
    const hadPreviousPayReview =
      request.revisionComprobanteDemo?.estado === 'REVISION_DEMO_REGISTRADA';
    reviewMissing.push(
      hadPreviousPayReview
        ? 'La revisión del comprobante corresponde a una versión anterior; requiere nueva revisión sobre la versión actual.'
        : 'Falta ejecutar explícitamente la revisión demostrativa del comprobante sobre la versión actual.'
    );
  }

  if (!paymentInfo.reference || paymentInfo.reference.trim().length < 4) {
    reviewMissing.push('Falta una referencia de pago válida registrada (mínimo 4 caracteres).');
  }

  const missingRequirements: string[] = [];

  if (request.estado !== 'EN_REVISION') {
    missingRequirements.push(
      `La solicitud debe encontrarse en estado EN_REVISION para aprobarse (estado actual: ${request.estado}).`
    );
  }

  if (observationState.status === 'PENDIENTE_ATENCION') {
    missingRequirements.push('Existen correcciones administrativas pendientes de atención por el aspirante.');
  }

  if (enrollmentConsistency.scenario === 'RELACION_INCONSISTENTE_O_AMBIGUA') {
    missingRequirements.push(
      enrollmentConsistency.integrityWarningMessage ||
        'Existe una inconsistencia de identidad o relación con inscripciones que impide la aprobación.'
    );
  } else if (
    enrollmentConsistency.scenario === 'CON_INSCRIPCION_CONFIRMADA' ||
    enrollmentConsistency.scenario === 'CON_INSCRIPCION_HISTORICA_CONCLUIDA'
  ) {
    missingRequirements.push(
      `Existe una inscripción vinculada (${enrollmentConsistency.linkedEnrollment?.id || 'registrada'}) que impide aprobar la solicitud como trámite nuevo pendiente de inscripción.`
    );
  }

  missingRequirements.push(...reviewMissing);

  const isLegacyIncompleteApproval =
    request.estado === 'APROBADA' &&
    enrollmentConsistency.scenario === 'APROBADA_PENDIENTE_INSCRIPCION' &&
    reviewMissing.length > 0;

  return {
    canApprove: missingRequirements.length === 0,
    missingRequirements,
    isLegacyIncompleteApproval,
    legacyRegularizationRequirements: isLegacyIncompleteApproval ? reviewMissing : [],
  };
}

/**
 * Resuelve la asignación académica autorizada (Sección 9 F.2-R2):
 * - Si existe inscripción vinculada confirmada o histórica concluida, utiliza EXCLUSIVAMENTE
 *   la asignación registrada en esa inscripción como fuente autorizada (nunca catálogo ni nivel).
 * - Si la solicitud no tiene inscripción confirmada/histórica, devuelve pendiente o no disponible
 *   sin inventar grupo, aula, docente ni horario asignado.
 */
export function resolveAuthoritativeAcademicAssignment(
  request: PreRegistrationRequest,
  consistency: RequestEnrollmentConsistency,
  enrollments: readonly Enrollment[]
): AuthoritativeAcademicAssignment {
  if (
    consistency.linkedEnrollment &&
    (consistency.scenario === 'CON_INSCRIPCION_CONFIRMADA' ||
      consistency.scenario === 'CON_INSCRIPCION_HISTORICA_CONCLUIDA')
  ) {
    const linked = enrollments.find((e) => e.id === consistency.linkedEnrollment?.id);
    if (linked) {
      return {
        source: 'ENROLLMENT_LINKED',
        grupo: (linked.grupo || linked.historicalSnapshot?.grupo || '').trim() || null,
        salon: (linked.salon || '').trim() || null,
        profesor: (linked.profesorNombre || linked.historicalSnapshot?.docente || '').trim() || null,
        horario: (linked.horarioTexto || '').trim() || null,
        linkedEnrollmentId: linked.id,
      };
    }
  }

  if (request.estado === 'RECHAZADA' || request.estado === 'CANCELADA') {
    return {
      source: 'NOT_AVAILABLE',
      grupo: null,
      salon: null,
      profesor: null,
      horario: null,
      linkedEnrollmentId: null,
    };
  }

  return {
    source: 'PENDING_CONFIRMATION',
    grupo: null,
    salon: null,
    profesor: null,
    horario: null,
    linkedEnrollmentId: null,
  };
}

/**
 * Deriva estrictamente las acciones permitidas desde la matriz F.2 (REQUEST_ALLOWED_TRANSITIONS),
 * los requisitos explícitos de aprobación (OBS-21/OBS-22), la idempotencia por versión y el
 * bloqueo de cancelación sobre solicitudes con inscripción vinculada (Sección 10 F.2-R2).
 */
export function deriveAllowedRequestActions(
  status: PreRegistrationStatus,
  transitions: Readonly<Record<PreRegistrationStatus, readonly PreRegistrationStatus[]>>,
  docInfo?: ParsedDocumentMetadata,
  paymentInfo?: ParsedPaymentValidation,
  enrollmentConsistency?: RequestEnrollmentConsistency,
  approvalPrerequisites?: ApprovalPrerequisitesCheck
): AllowedRequestActions {
  const allowedTargets = transitions[status] || [];
  const inReview = status === 'EN_REVISION';

  const blockedCancelByEnrollment =
    enrollmentConsistency?.scenario === 'CON_INSCRIPCION_CONFIRMADA' ||
    enrollmentConsistency?.scenario === 'CON_INSCRIPCION_HISTORICA_CONCLUIDA';

  const cancelBlockReason = blockedCancelByEnrollment
    ? 'No es posible cancelar una solicitud vinculada a una inscripción confirmada o histórica concluida. La baja académica debe gestionarse en su propio flujo.'
    : null;

  const canApproveByState = allowedTargets.includes('APROBADA');
  const canApprove =
    canApproveByState && (approvalPrerequisites ? approvalPrerequisites.canApprove : true);
  const approvalBlockReasons =
    canApproveByState && approvalPrerequisites && !approvalPrerequisites.canApprove
      ? approvalPrerequisites.missingRequirements
      : [];

  return {
    canStartReview: allowedTargets.includes('EN_REVISION') && status === 'REGISTRADA',
    canRequestCorrection: allowedTargets.includes('REQUIERE_CORRECCION'),
    canReject: allowedTargets.includes('RECHAZADA'),
    canApprove,
    canCancel: allowedTargets.includes('CANCELADA') && !blockedCancelByEnrollment,
    canRecordDemoDocumentReview:
      inReview && (!docInfo || (docInfo.attached && !docInfo.alreadyReviewedForCurrentVersion)),
    canRecordDemoPaymentReview:
      inReview &&
      (!paymentInfo || (paymentInfo.attached && !paymentInfo.alreadyReviewedForCurrentVersion)),
    approvalBlockReasons,
    cancelBlockReason,
  };
}

function toTimestampMs(raw: string | undefined): number {
  if (!raw) return 0;
  const parsed = Date.parse(raw.includes('T') ? raw : raw.replace(' ', 'T'));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function filterAndSortRequests(
  requests: readonly PreRegistrationRequest[],
  filters: AdminRequestFilters = {},
  _courses?: readonly CelexCourse[]
): PreRegistrationRequest[] {
  const q = normalizeSearch(filters.search);
  const estado = filters.estado && filters.estado !== 'TODOS' ? filters.estado : null;
  const idioma = filters.idioma && filters.idioma !== 'TODOS' ? filters.idioma : null;
  const cursoId = filters.cursoId && filters.cursoId !== 'TODOS' ? filters.cursoId : null;
  const tipoAspirante =
    filters.tipoAspirante && filters.tipoAspirante !== 'TODOS' ? filters.tipoAspirante : null;
  const sortOrder = filters.sortOrder || 'NEWEST';

  const filtered = requests.filter((req) => {
    if (estado && req.estado !== estado) return false;
    if (idioma && req.idioma !== idioma) return false;
    if (cursoId && req.cursoId !== cursoId) return false;
    if (tipoAspirante && req.tipoAspirante !== tipoAspirante) return false;
    if (q) {
      const haystacks = [
        req.folio,
        req.aspiranteNombre,
        req.identificador,
        req.boleta,
        req.rfc,
      ].map(normalizeSearch);
      if (!haystacks.some((h) => h.includes(q))) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    const diff = toTimestampMs(b.fechaRegistro) - toTimestampMs(a.fechaRegistro);
    return sortOrder === 'OLDEST' ? -diff : diff;
  });
}
