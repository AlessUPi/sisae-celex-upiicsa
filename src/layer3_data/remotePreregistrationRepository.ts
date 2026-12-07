// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 3: REPOSITORIO REMOTO DE PRERREGISTROS, STORAGE PRIVADO, VENTANILLA
// E INSCRIPCIONES ATÓMICAS (FASE P1.4B — SUPABASE_AUTH)
// ============================================================================
// - Exclusivo para modo `SUPABASE_AUTH` (sin fallback hacia `DEMO_ISOLATED`).
// - Usa exclusivamente el cliente autenticado de la época activa (`authClientFactory`).
// - Jamás expone `service_role`, jamás lee `alumnos_celex.password_hash`,
//   jamás ejecuta `.delete()` físico sobre solicitudes, inscripciones ni Storage,
//   y jamás registra URLs firmadas ni contenido binario en bitácoras.
// ============================================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AuditSecurityLog,
  CourseModality,
  Enrollment,
  EnrollmentStatus,
  PreRegistrationStatus,
  TipoAspirante,
  UserRole,
} from '../types';
import { isSupabaseAuthMode } from '../layer2_business/authModeConfig';
import { authClientFactory, type AuthClientFactory } from './auth/authClientFactory';

export const PREREG_DOCS_BUCKET = 'celex-prereg-docs' as const;
export const PREREG_SIGNED_URL_TTL_SECONDS = 180;

export type RemotePreregErrorCode =
  | 'MODE_NOT_SUPABASE_AUTH'
  | 'NO_ACTIVE_REMOTE_SESSION'
  | 'ACCESS_DENIED'
  | 'CONFLICT'
  | 'CONCURRENCY_CONFLICT'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'STORAGE_ERROR'
  | 'CONNECTION_ERROR';

export type RemotePreregRepoResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly code: RemotePreregErrorCode; readonly error: string };

export type RemoteDocumentReviewState =
  | 'NO_ADJUNTADO'
  | 'RECIBIDO'
  | 'VALIDADO'
  | 'OBSERVADO'
  | 'RECHAZADO';

export type RemotePaymentReviewState =
  | 'NO_ADJUNTADO'
  | 'RECIBIDO'
  | 'ACREDITADO'
  | 'OBSERVADO'
  | 'RECHAZADO';

export interface RemotePreregEventEntry {
  readonly id: string;
  readonly fecha: string;
  readonly actorRol: string;
  readonly accion: string;
  readonly estadoAnterior: string | null;
  readonly estadoPosterior: string | null;
  readonly detalle: string;
}

export interface RemoteCorrectionHistoryItem {
  readonly id: string;
  readonly fechaReenvio: string;
  readonly camposCorregidos: string[];
  readonly observacionAtendida?: string | null;
  readonly comprobanteAnterior?: string | null;
  readonly comprobanteNuevo?: string | null;
  readonly identificacionAnterior?: string | null;
  readonly identificacionNuevo?: string | null;
  readonly estadoAnterior: string;
  readonly estadoPosterior: string;
}

export interface RemotePreregistrationRecord {
  readonly id: string;
  readonly folio: string;
  readonly alumnoId: string | null;
  readonly aspiranteNombre: string;
  readonly tipoAspirante: TipoAspirante;
  readonly identificador: string;
  readonly rfc: string;
  readonly curp?: string;
  readonly correo: string;
  readonly telefono: string;
  readonly carrera: string;
  readonly cursoId: string;
  readonly cursoNombre: string;
  readonly idioma: string;
  readonly nivel: string;
  readonly modalidad: CourseModality;
  readonly horarioDeseado: string;
  readonly numeroReferenciaPago: string;
  readonly montoPago: number;
  readonly comprobantePagoPath: string;
  readonly identificacionPath: string;
  readonly fechaRegistro: string;
  readonly fechaReenvio?: string | null;
  readonly estado: PreRegistrationStatus;
  readonly observacionesAdmin?: string | null;
  readonly grupoAsignado?: string | null;
  readonly salonAsignado?: string | null;
  readonly profesorAsignado?: string | null;
  readonly horarioAsignado?: string | null;
  readonly documentoEstado: RemoteDocumentReviewState;
  readonly documentoRevisadoEn?: string | null;
  readonly documentoRevisadoPor?: string | null;
  readonly documentoObservacion?: string | null;
  readonly documentoVersion?: string | null;
  readonly documentoSha256Cliente?: string | null;
  readonly pagoEstado: RemotePaymentReviewState;
  readonly pagoRevisadoEn?: string | null;
  readonly pagoRevisadoPor?: string | null;
  readonly pagoObservacion?: string | null;
  readonly pagoVersion?: string | null;
  readonly pagoSha256Cliente?: string | null;
  readonly inscripcionId?: string | null;
  readonly confirmacionOperationId?: string | null;
  readonly historialCorrecciones: RemoteCorrectionHistoryItem[];
  readonly eventosHistorial: RemotePreregEventEntry[];
  readonly isLegacyNonOperable: boolean;
}

export interface RemoteEnrollmentRecord extends Omit<Enrollment, 'alumnoId' | 'profesorId'> {
  readonly alumnoId: string | null;
  readonly profesorId?: string;
}

export interface RemoteCourseOccupancyDiagnostic {
  readonly cursoId: string;
  readonly codigoGrupo: string;
  readonly cursoNombre: string;
  readonly idioma: string;
  readonly semestrePeriodo: string;
  readonly activa: boolean;
  readonly cupoMaximo: number;
  readonly cupoOcupadoAlmacenado: number;
  readonly inscripcionesEfectivas: number;
  readonly inscripcionesCanceladas: number;
  readonly reservasAprobadas: number;
  readonly reservasHistoricasNoOperables: number;
  readonly solicitudesActivas: number;
  readonly deltaHistorico: number;
}

export interface RemoteTeacherCourseStudent {
  readonly enrollmentId: string;
  readonly folio: string;
  readonly alumnoId: string | null;
  readonly alumnoBoleta: string;
  readonly alumnoNombre: string;
  readonly alumnoTipo: 'INTERNO_IPN' | 'EXTERNO' | null;
  readonly alumnoCarrera: string;
  readonly semestre: number | null;
  readonly turno: string | null;
  readonly cursoId: string;
  readonly grupo: string;
  readonly estado: string;
  readonly fechaInscripcion: string;
  readonly porcentajeAsistencia: number;
}

export interface RemoteStudentDirectoryRecord {
  readonly id: string;
  readonly boleta: string | null;
  readonly rfc: string;
  readonly tipoAspirante: TipoAspirante;
  readonly nombreCompleto: string;
  readonly correo: string;
  readonly telefono: string;
  readonly carrera: string;
  readonly semestre: number | null;
  readonly turno: string | null;
  readonly estadoAdministrativo: string;
  readonly fechaRegistro: string;
}

export interface RemotePreregistrationRepositoryOptions {
  readonly factory?: AuthClientFactory;
  readonly clientOverride?: SupabaseClient | null;
}

const PREREG_SELECT_COLUMNS = [
  'id',
  'folio',
  'alumno_id',
  'aspirante_nombre',
  'tipo_aspirante',
  'identificador',
  'rfc',
  'curp',
  'correo',
  'telefono',
  'carrera',
  'curso_id',
  'curso_nombre',
  'idioma',
  'nivel',
  'modalidad',
  'horario_deseado',
  'numero_referencia_pago',
  'monto_pago',
  'comprobante_pago_url',
  'identificacion_url',
  'fecha_registro',
  'fecha_reenvio',
  'estado',
  'observaciones_admin',
  'grupo_asignado',
  'salon_asignado',
  'profesor_asignado',
  'horario_asignado',
  'documento_estado',
  'documento_revisado_en',
  'documento_revisado_por',
  'documento_observacion',
  'documento_version',
  'documento_sha256_cliente',
  'pago_estado',
  'pago_revisado_en',
  'pago_revisado_por',
  'pago_observacion',
  'pago_version',
  'pago_sha256_cliente',
  'inscripcion_id',
  'confirmacion_operation_id',
  'historial_correcciones',
  'eventos_historial',
].join(', ');

const ENROLLMENT_SELECT_COLUMNS = [
  'id',
  'folio',
  'alumno_id',
  'alumno_boleta',
  'alumno_rfc',
  'alumno_curp',
  'alumno_nombre',
  'alumno_tipo',
  'alumno_carrera',
  'curso_id',
  'curso_nombre',
  'idioma',
  'nivel',
  'grupo',
  'profesor_id',
  'profesor_nombre',
  'horario_texto',
  'salon',
  'fecha_inscripcion',
  'estado',
  'porcentaje_asistencia',
  'referencia_bancaria_validada',
  'monto_pagado',
].join(', ');

// Explícitamente sin `password_hash`
const STUDENT_DIRECTORY_SAFE_COLUMNS = [
  'id',
  'boleta',
  'rfc',
  'tipo_aspirante',
  'nombre_completo',
  'correo',
  'telefono',
  'carrera',
  'semestre',
  'turno',
  'estado_administrativo',
  'fecha_registro',
].join(', ');

const VALID_DOC_STATES = new Set<RemoteDocumentReviewState>([
  'NO_ADJUNTADO',
  'RECIBIDO',
  'VALIDADO',
  'OBSERVADO',
  'RECHAZADO',
]);

const VALID_PAY_STATES = new Set<RemotePaymentReviewState>([
  'NO_ADJUNTADO',
  'RECIBIDO',
  'ACREDITADO',
  'OBSERVADO',
  'RECHAZADO',
]);

const VALID_PREREG_STATES = new Set<PreRegistrationStatus>([
  'REGISTRADA',
  'EN_REVISION',
  'REQUIERE_CORRECCION',
  'APROBADA',
  'RECHAZADA',
  'CANCELADA',
  'INSCRITA',
]);

const VALID_ENROLLMENT_STATES = new Set<EnrollmentStatus>([
  'INSCRITO',
  'EN_CURSO',
  'ACREDITADO',
  'CANCELADO',
]);

function generateRandomAlnum(length: number = 10): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint8Array(length);
    crypto.getRandomValues(buf);
    for (let i = 0; i < length; i += 1) {
      out += alphabet[buf[i] % alphabet.length];
    }
    return out;
  }
  for (let i = 0; i < length; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

export function generateDraftUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `draft-${Date.now().toString(16)}-${generateRandomAlnum(10)}`;
}

/**
 * Construye una ruta segura en Storage que cumple estrictamente el contrato
 * de Migración 10 (`<auth_uid>/<draft_uuid>/<tipo>_v<n>_<alnum>.<ext>`).
 * Jamás usa el nombre original del archivo del cliente.
 */
export function buildSafePreregStoragePath(params: {
  readonly authUserId: string;
  readonly draftId: string;
  readonly docType: 'identificacion' | 'comprobante';
  readonly versionNumber: number;
  readonly ext: 'pdf' | 'jpg' | 'jpeg' | 'png';
}): string {
  const cleanUid = params.authUserId.trim();
  const cleanDraft = params.draftId.trim().replace(/[^0-9a-fA-F-]/g, '');
  const safeDraft = cleanDraft.length >= 8 ? cleanDraft.slice(0, 64) : generateDraftUuid();
  const safeVer = Math.max(1, Math.min(999, Math.trunc(params.versionNumber || 1)));
  const safeRand = generateRandomAlnum(10);
  return `${cleanUid}/${safeDraft}/${params.docType}_v${safeVer}_${safeRand}.${params.ext}`;
}

export function isLegacyNonOperableRow(row: {
  readonly alumnoId?: string | null;
  readonly comprobantePagoPath?: string | null;
  readonly identificacionPath?: string | null;
}): boolean {
  const comp = (row.comprobantePagoPath || '').trim();
  const idDoc = (row.identificacionPath || '').trim();
  return (
    !row.alumnoId ||
    comp.startsWith('archivo-local://') ||
    idDoc.startsWith('archivo-local://')
  );
}

export function isValidPrivateStoragePath(rawPath: string | null | undefined): boolean {
  const clean = (rawPath || '').trim();
  if (!clean || clean.length > 260) return false;
  if (clean.includes('..')) return false;
  if (/^(https?:|archivo-local:|javascript:|data:|blob:)/i.test(clean)) return false;
  return /^[0-9a-fA-F-]{8,64}\/[0-9a-fA-F-]{8,64}\/(identificacion|comprobante)_v[0-9]{1,3}_[a-zA-Z0-9]{6,32}\.(pdf|jpg|jpeg|png)$/.test(
    clean
  );
}

function parseJsonArray<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function mapPreregistrationRow(row: Record<string, unknown>): RemotePreregistrationRecord {
  const rawEstado = String(row.estado ?? 'EN_REVISION').trim().toUpperCase() as PreRegistrationStatus;
  const estado: PreRegistrationStatus = VALID_PREREG_STATES.has(rawEstado) ? rawEstado : 'EN_REVISION';

  const rawDocState = String(row.documento_estado ?? 'NO_ADJUNTADO').trim().toUpperCase() as RemoteDocumentReviewState;
  const documentoEstado: RemoteDocumentReviewState = VALID_DOC_STATES.has(rawDocState)
    ? rawDocState
    : 'NO_ADJUNTADO';

  const rawPayState = String(row.pago_estado ?? 'NO_ADJUNTADO').trim().toUpperCase() as RemotePaymentReviewState;
  const pagoEstado: RemotePaymentReviewState = VALID_PAY_STATES.has(rawPayState)
    ? rawPayState
    : 'NO_ADJUNTADO';

  const rawMod = String(row.modalidad ?? 'Regular');
  const modalidad: CourseModality =
    rawMod === 'Intensivo' || rawMod === 'Sabatino' ? rawMod : 'Regular';

  const alumnoId = typeof row.alumno_id === 'string' && row.alumno_id.trim() ? row.alumno_id.trim() : null;
  const comprobantePagoPath = typeof row.comprobante_pago_url === 'string' ? row.comprobante_pago_url.trim() : '';
  const identificacionPath = typeof row.identificacion_url === 'string' ? row.identificacion_url.trim() : '';

  return {
    id: String(row.id ?? ''),
    folio: String(row.folio ?? ''),
    alumnoId,
    aspiranteNombre: String(row.aspirante_nombre ?? ''),
    tipoAspirante: row.tipo_aspirante === 'EXTERNO' ? 'EXTERNO' : 'INTERNO_IPN',
    identificador: String(row.identificador ?? ''),
    rfc: String(row.rfc ?? ''),
    ...(typeof row.curp === 'string' && row.curp.trim() ? { curp: row.curp.trim() } : {}),
    correo: String(row.correo ?? ''),
    telefono: String(row.telefono ?? ''),
    carrera: String(row.carrera ?? ''),
    cursoId: String(row.curso_id ?? ''),
    cursoNombre: String(row.curso_nombre ?? ''),
    idioma: String(row.idioma ?? ''),
    nivel: String(row.nivel ?? ''),
    modalidad,
    horarioDeseado: String(row.horario_deseado ?? ''),
    numeroReferenciaPago: String(row.numero_referencia_pago ?? ''),
    montoPago: Number(row.monto_pago ?? 0) || 0,
    comprobantePagoPath,
    identificacionPath,
    fechaRegistro: String(row.fecha_registro ?? ''),
    fechaReenvio: typeof row.fecha_reenvio === 'string' ? row.fecha_reenvio : null,
    estado,
    observacionesAdmin: typeof row.observaciones_admin === 'string' ? row.observaciones_admin : null,
    grupoAsignado: typeof row.grupo_asignado === 'string' ? row.grupo_asignado : null,
    salonAsignado: typeof row.salon_asignado === 'string' ? row.salon_asignado : null,
    profesorAsignado: typeof row.profesor_asignado === 'string' ? row.profesor_asignado : null,
    horarioAsignado: typeof row.horario_asignado === 'string' ? row.horario_asignado : null,
    documentoEstado,
    documentoRevisadoEn: typeof row.documento_revisado_en === 'string' ? row.documento_revisado_en : null,
    documentoRevisadoPor: typeof row.documento_revisado_por === 'string' ? row.documento_revisado_por : null,
    documentoObservacion: typeof row.documento_observacion === 'string' ? row.documento_observacion : null,
    documentoVersion: typeof row.documento_version === 'string' ? row.documento_version : null,
    documentoSha256Cliente: typeof row.documento_sha256_cliente === 'string' ? row.documento_sha256_cliente : null,
    pagoEstado,
    pagoRevisadoEn: typeof row.pago_revisado_en === 'string' ? row.pago_revisado_en : null,
    pagoRevisadoPor: typeof row.pago_revisado_por === 'string' ? row.pago_revisado_por : null,
    pagoObservacion: typeof row.pago_observacion === 'string' ? row.pago_observacion : null,
    pagoVersion: typeof row.pago_version === 'string' ? row.pago_version : null,
    pagoSha256Cliente: typeof row.pago_sha256_cliente === 'string' ? row.pago_sha256_cliente : null,
    inscripcionId: typeof row.inscripcion_id === 'string' ? row.inscripcion_id : null,
    confirmacionOperationId:
      typeof row.confirmacion_operation_id === 'string' ? row.confirmacion_operation_id : null,
    historialCorrecciones: parseJsonArray<RemoteCorrectionHistoryItem>(row.historial_correcciones),
    eventosHistorial: parseJsonArray<RemotePreregEventEntry>(row.eventos_historial),
    isLegacyNonOperable: isLegacyNonOperableRow({
      alumnoId,
      comprobantePagoPath,
      identificacionPath,
    }),
  };
}

function mapEnrollmentRow(row: Record<string, unknown>): RemoteEnrollmentRecord {
  const rawEstado = String(row.estado ?? 'INSCRITO').trim().toUpperCase() as EnrollmentStatus;
  const estado: EnrollmentStatus = VALID_ENROLLMENT_STATES.has(rawEstado) ? rawEstado : 'INSCRITO';
  const alumnoId = typeof row.alumno_id === 'string' && row.alumno_id.trim() ? row.alumno_id.trim() : null;

  return {
    id: String(row.id ?? ''),
    folio: String(row.folio ?? ''),
    alumnoId,
    alumnoBoleta: String(row.alumno_boleta ?? ''),
    alumnoRfc: String(row.alumno_rfc ?? ''),
    ...(typeof row.alumno_curp === 'string' && row.alumno_curp.trim() ? { alumnoCurp: row.alumno_curp.trim() } : {}),
    alumnoNombre: String(row.alumno_nombre ?? ''),
    alumnoTipo: row.alumno_tipo === 'EXTERNO' ? 'EXTERNO' : 'INTERNO_IPN',
    alumnoCarrera: String(row.alumno_carrera ?? ''),
    actividadId: String(row.curso_id ?? ''),
    actividadNombre: String(row.curso_nombre ?? ''),
    actividadCategoria: String(row.idioma ?? ''),
    idioma: String(row.idioma ?? ''),
    nivel: String(row.nivel ?? ''),
    grupo: String(row.grupo ?? ''),
    ...(typeof row.profesor_id === 'string' && row.profesor_id.trim() ? { profesorId: row.profesor_id.trim() } : {}),
    profesorNombre: String(row.profesor_nombre ?? 'Por asignar'),
    horarioTexto: String(row.horario_texto ?? ''),
    salon: String(row.salon ?? ''),
    fechaInscripcion: String(row.fecha_inscripcion ?? ''),
    estado,
    porcentajeAsistencia: Number(row.porcentaje_asistencia ?? 0) || 0,
    referenciaBancariaValidada:
      typeof row.referencia_bancaria_validada === 'string' ? row.referencia_bancaria_validada : '',
    montoPagado: Number(row.monto_pagado ?? 0) || 0,
  };
}

function mapDiagnosticRow(row: Record<string, unknown>): RemoteCourseOccupancyDiagnostic {
  return {
    cursoId: String(row.curso_id ?? ''),
    codigoGrupo: String(row.codigo_grupo ?? ''),
    cursoNombre: String(row.curso_nombre ?? ''),
    idioma: String(row.idioma ?? ''),
    semestrePeriodo: String(row.semestre_periodo ?? ''),
    activa: row.activa === true,
    cupoMaximo: Number(row.cupo_maximo ?? 0) || 0,
    cupoOcupadoAlmacenado: Number(row.cupo_ocupado_almacenado ?? 0) || 0,
    inscripcionesEfectivas: Number(row.inscripciones_efectivas ?? 0) || 0,
    inscripcionesCanceladas: Number(row.inscripciones_canceladas ?? 0) || 0,
    reservasAprobadas: Number(row.reservas_aprobadas ?? 0) || 0,
    reservasHistoricasNoOperables: Number(row.reservas_historicas_no_operables ?? 0) || 0,
    solicitudesActivas: Number(row.solicitudes_activas ?? 0) || 0,
    deltaHistorico: Number(row.delta_historico ?? 0) || 0,
  };
}

function mapAuditRow(row: Record<string, unknown>): AuditSecurityLog {
  const rawRol = String(row.rol ?? 'ADMIN');
  const rol: UserRole | 'ANONIMO' =
    rawRol === 'ALUMNO' ||
    rawRol === 'DOCENTE' ||
    rawRol === 'ADMINISTRATIVO' ||
    rawRol === 'COORDINADOR' ||
    rawRol === 'ADMIN'
      ? rawRol
      : 'ADMIN';
  const rawLevel = String(row.nivel_seguridad ?? 'INFO');
  const nivelSeguridad: AuditSecurityLog['nivelSeguridad'] =
    rawLevel === 'SUCCESS' || rawLevel === 'WARNING' || rawLevel === 'CRITICAL'
      ? rawLevel
      : 'INFO';
  return {
    id: String(row.id ?? ''),
    timestamp: String(row.timestamp ?? ''),
    usuario: String(row.usuario ?? ''),
    rol,
    accion: String(row.accion ?? ''),
    ipOrigen: String(row.ip_origen ?? 'SERVER_VERIFIED'),
    detalles: String(row.detalles ?? ''),
    modulo: row.modulo === 'UDI_SEGURIDAD' ? 'UDI_SEGURIDAD' : 'CELEX',
    nivelSeguridad,
  };
}

export function classifyPreregPostgrestError(
  err: unknown
): { readonly code: RemotePreregErrorCode; readonly error: string } {
  const rec = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
  const pgCode = typeof rec.code === 'string' ? rec.code : '';
  const status = typeof rec.status === 'number' ? rec.status : 0;
  const msg = typeof rec.message === 'string' ? rec.message : '';
  const lower = msg.toLowerCase();

  if (pgCode === '40001' || pgCode === '40P01' || lower.includes('concurrent')) {
    return {
      code: 'CONCURRENCY_CONFLICT',
      error: msg || 'La solicitud o el cupo cambió concurrentemente. Recarga e intenta de nuevo.',
    };
  }

  if (
    pgCode === '42501' ||
    pgCode === 'PGRST301' ||
    status === 401 ||
    status === 403 ||
    lower.includes('row-level security') ||
    lower.includes('permission denied') ||
    lower.includes('acceso denegado') ||
    lower.includes('registro histórico')
  ) {
    return {
      code: 'ACCESS_DENIED',
      error: msg || 'Acceso denegado por las políticas de seguridad del servidor.',
    };
  }

  if (pgCode === '23505' || status === 409 || lower.includes('duplicate key') || lower.includes('idempotencia')) {
    return {
      code: 'CONFLICT',
      error: msg || 'Conflicto de duplicidad o idempotencia detectado en servidor.',
    };
  }

  if (pgCode === '22023' || pgCode === '23514' || pgCode === '22001' || status === 400) {
    return {
      code: 'VALIDATION_ERROR',
      error: msg || 'Los datos enviados no cumplen las reglas de validación del servidor.',
    };
  }

  if (pgCode === 'PGRST116' || lower.includes('no encontrad')) {
    return {
      code: 'NOT_FOUND',
      error: msg || 'El registro solicitado no fue encontrado.',
    };
  }

  return {
    code: 'CONNECTION_ERROR',
    error: msg || 'No fue posible completar la operación en Supabase. Verifica tu conexión e intenta nuevamente.',
  };
}

export class RemotePreregistrationRepository {
  private readonly factory: AuthClientFactory;
  private readonly clientOverride?: SupabaseClient | null;

  constructor(options: RemotePreregistrationRepositoryOptions = {}) {
    this.factory = options.factory ?? authClientFactory;
    this.clientOverride = options.clientOverride;
  }

  private getOperationalAuthClient(): SupabaseClient | null {
    if (this.clientOverride) return this.clientOverride;
    const handle = this.factory.getActiveEpochHandle();
    if (!handle || !handle.isOperational()) return null;
    return handle.client;
  }

  private requireAuthClient(): RemotePreregRepoResult<SupabaseClient> {
    if (!isSupabaseAuthMode()) {
      return {
        ok: false,
        code: 'MODE_NOT_SUPABASE_AUTH',
        error: 'Este módulo remoto opera exclusivamente en modo SUPABASE_AUTH.',
      };
    }
    const client = this.getOperationalAuthClient();
    if (!client) {
      return {
        ok: false,
        code: 'NO_ACTIVE_REMOTE_SESSION',
        error: 'No existe una sesión remota activa en Supabase Auth. Inicia sesión nuevamente.',
      };
    }
    return { ok: true, data: client };
  }

  // -------------------------------------------------------------------------
  // 1. STORAGE PRIVADO (`celex-prereg-docs`, INMUTABLE, URLS FIRMADAS CORTAS)
  // -------------------------------------------------------------------------
  public async uploadPrivateDocument(params: {
    readonly file: File;
    readonly authUserId: string;
    readonly draftId: string;
    readonly docType: 'identificacion' | 'comprobante';
    readonly versionNumber: number;
    readonly ext: 'pdf' | 'jpg' | 'jpeg' | 'png';
    readonly mimeType: string;
  }): Promise<RemotePreregRepoResult<{ readonly storagePath: string }>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    const storagePath = buildSafePreregStoragePath({
      authUserId: params.authUserId,
      draftId: params.draftId,
      docType: params.docType,
      versionNumber: params.versionNumber,
      ext: params.ext,
    });

    try {
      const { error } = await clientRes.data.storage
        .from(PREREG_DOCS_BUCKET)
        .upload(storagePath, params.file, {
          contentType: params.mimeType,
          upsert: false,
          cacheControl: '3600',
        });

      if (error) {
        return {
          ok: false,
          code: 'STORAGE_ERROR',
          error:
            error.message ||
            'No fue posible cargar el documento en el almacenamiento privado de CELEX.',
        };
      }
      return { ok: true, data: { storagePath } };
    } catch {
      return {
        ok: false,
        code: 'STORAGE_ERROR',
        error: 'Error de red al subir el archivo al almacenamiento privado de Supabase.',
      };
    }
  }

  public async createSignedDocumentUrl(
    storagePath: string,
    expiresInSeconds: number = PREREG_SIGNED_URL_TTL_SECONDS
  ): Promise<RemotePreregRepoResult<{ readonly signedUrl: string; readonly expiresInSeconds: number }>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    const clean = (storagePath || '').trim();
    if (!isValidPrivateStoragePath(clean)) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error:
          'Este registro no cuenta con un documento almacenado en Supabase Storage (posible registro histórico local).',
      };
    }

    const ttl = Math.max(60, Math.min(300, Math.trunc(expiresInSeconds || PREREG_SIGNED_URL_TTL_SECONDS)));
    try {
      const { data, error } = await clientRes.data.storage
        .from(PREREG_DOCS_BUCKET)
        .createSignedUrl(clean, ttl);

      if (error || !data?.signedUrl) {
        return {
          ok: false,
          code: 'STORAGE_ERROR',
          error:
            error?.message ||
            'No cuentas con autorización o el archivo no está disponible en almacenamiento privado.',
        };
      }

      return { ok: true, data: { signedUrl: data.signedUrl, expiresInSeconds: ttl } };
    } catch {
      return {
        ok: false,
        code: 'STORAGE_ERROR',
        error: 'Error de conexión al generar el enlace temporal de visualización.',
      };
    }
  }

  // -------------------------------------------------------------------------
  // 2. RPCs DE ALUMNO AUTENTICADO
  // -------------------------------------------------------------------------
  public async submitPreregistrationAtomic(input: {
    readonly cursoId: string;
    readonly horarioDeseado: string;
    readonly numeroReferenciaPago: string;
    readonly comprobantePagoPath: string;
    readonly identificacionPath: string;
    readonly idempotencyKey: string;
    readonly comprobanteSha256Cliente?: string | null;
    readonly identificacionSha256Cliente?: string | null;
    readonly telefonoContacto?: string | null;
  }): Promise<
    RemotePreregRepoResult<{
      readonly id: string;
      readonly folio: string;
      readonly estado: PreRegistrationStatus;
      readonly montoPago: number;
      readonly fechaRegistro: string;
      readonly documentoEstado: RemoteDocumentReviewState;
      readonly pagoEstado: RemotePaymentReviewState;
    }>
  > {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('submit_preregistration_atomic', {
        p_curso_id: input.cursoId,
        p_horario_deseado: input.horarioDeseado,
        p_numero_referencia_pago: input.numeroReferenciaPago,
        p_comprobante_pago_path: input.comprobantePagoPath,
        p_identificacion_path: input.identificacionPath,
        p_idempotency_key: input.idempotencyKey,
        p_comprobante_sha256_cliente: input.comprobanteSha256Cliente ?? null,
        p_identificacion_sha256_cliente: input.identificacionSha256Cliente ?? null,
        p_telefono_contacto: input.telefonoContacto ?? null,
      });

      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      const row = Array.isArray(data)
        ? (data[0] as Record<string, unknown> | undefined)
        : (data as Record<string, unknown> | null);
      if (!row || !row.id) {
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'El servidor no devolvió el folio de la solicitud registrada.',
        };
      }

      return {
        ok: true,
        data: {
          id: String(row.id),
          folio: String(row.folio ?? ''),
          estado: (String(row.estado ?? 'EN_REVISION') as PreRegistrationStatus),
          montoPago: Number(row.monto_pago ?? 0) || 0,
          fechaRegistro: String(row.fecha_registro ?? ''),
          documentoEstado: (String(row.documento_estado ?? 'RECIBIDO') as RemoteDocumentReviewState),
          pagoEstado: (String(row.pago_estado ?? 'RECIBIDO') as RemotePaymentReviewState),
        },
      };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al registrar la solicitud de prerregistro en Supabase.',
      };
    }
  }

  public async resubmitOwnPreregistrationVoucher(input: {
    readonly requestId: string;
    readonly numeroReferenciaPago?: string | null;
    readonly comprobantePagoPath?: string | null;
    readonly identificacionPath?: string | null;
    readonly comprobanteSha256Cliente?: string | null;
    readonly identificacionSha256Cliente?: string | null;
  }): Promise<
    RemotePreregRepoResult<{
      readonly id: string;
      readonly folio: string;
      readonly estado: PreRegistrationStatus;
      readonly fechaReenvio: string;
      readonly documentoEstado: RemoteDocumentReviewState;
      readonly pagoEstado: RemotePaymentReviewState;
    }>
  > {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('resubmit_own_preregistration_voucher', {
        p_request_id: input.requestId,
        p_numero_referencia_pago: input.numeroReferenciaPago ?? null,
        p_comprobante_pago_path: input.comprobantePagoPath ?? null,
        p_identificacion_path: input.identificacionPath ?? null,
        p_comprobante_sha256_cliente: input.comprobanteSha256Cliente ?? null,
        p_identificacion_sha256_cliente: input.identificacionSha256Cliente ?? null,
      });

      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      const row = Array.isArray(data)
        ? (data[0] as Record<string, unknown> | undefined)
        : (data as Record<string, unknown> | null);
      if (!row || !row.id) {
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'El servidor no confirmó el reenvío de la corrección.',
        };
      }
      return {
        ok: true,
        data: {
          id: String(row.id),
          folio: String(row.folio ?? ''),
          estado: (String(row.estado ?? 'EN_REVISION') as PreRegistrationStatus),
          fechaReenvio: String(row.fecha_reenvio ?? ''),
          documentoEstado: (String(row.documento_estado ?? 'RECIBIDO') as RemoteDocumentReviewState),
          pagoEstado: (String(row.pago_estado ?? 'RECIBIDO') as RemotePaymentReviewState),
        },
      };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al reenviar las correcciones en Supabase.',
      };
    }
  }

  public async cancelOwnPreregistrationAtomic(
    requestId: string,
    reason: string
  ): Promise<RemotePreregRepoResult<{ readonly id: string; readonly folio: string; readonly estado: PreRegistrationStatus }>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('cancel_own_preregistration_atomic', {
        p_request_id: requestId,
        p_reason: reason,
      });
      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      const row = Array.isArray(data)
        ? (data[0] as Record<string, unknown> | undefined)
        : (data as Record<string, unknown> | null);
      if (!row || !row.id) {
        return { ok: false, code: 'CONNECTION_ERROR', error: 'El servidor no confirmó la cancelación.' };
      }
      return {
        ok: true,
        data: {
          id: String(row.id),
          folio: String(row.folio ?? ''),
          estado: 'CANCELADA',
        },
      };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al cancelar la solicitud en Supabase.',
      };
    }
  }

  // -------------------------------------------------------------------------
  // 3. LECTURAS RLS (ALUMNO, VENTANILLA, COORDINADOR, ADMIN)
  // -------------------------------------------------------------------------
  public async listPreregistrations(): Promise<RemotePreregRepoResult<RemotePreregistrationRecord[]>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data
        .from('solicitudes_preregistro')
        .select(PREREG_SELECT_COLUMNS)
        .order('fecha_registro', { ascending: false });

      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      return {
        ok: true,
        data: ((data ?? []) as unknown as Record<string, unknown>[]).map(mapPreregistrationRow),
      };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al consultar solicitudes en Supabase.',
      };
    }
  }

  public async getPreregistrationById(
    requestId: string
  ): Promise<RemotePreregRepoResult<RemotePreregistrationRecord>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    const cleanId = (requestId || '').trim();
    if (!cleanId) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Identificador de solicitud obligatorio.',
      };
    }

    try {
      const { data, error } = await clientRes.data
        .from('solicitudes_preregistro')
        .select(PREREG_SELECT_COLUMNS)
        .eq('id', cleanId)
        .maybeSingle();

      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      if (!data || typeof data !== 'object') {
        return {
          ok: false,
          code: 'NOT_FOUND',
          error: 'La solicitud solicitada no existe o no cuentas con permisos para consultarla.',
        };
      }
      return {
        ok: true,
        data: mapPreregistrationRow(data as unknown as Record<string, unknown>),
      };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al consultar el historial de la solicitud en Supabase.',
      };
    }
  }

  public async listEnrollments(): Promise<RemotePreregRepoResult<RemoteEnrollmentRecord[]>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data
        .from('inscripciones_acreditadas')
        .select(ENROLLMENT_SELECT_COLUMNS)
        .order('fecha_inscripcion', { ascending: false });

      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      return {
        ok: true,
        data: ((data ?? []) as unknown as Record<string, unknown>[]).map(mapEnrollmentRow),
      };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al consultar inscripciones en Supabase.',
      };
    }
  }

  public async listOccupancyDiagnostics(): Promise<RemotePreregRepoResult<RemoteCourseOccupancyDiagnostic[]>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('get_course_occupancy_diagnostics');

      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      return {
        ok: true,
        data: ((data ?? []) as Record<string, unknown>[]).map(mapDiagnosticRow),
      };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al consultar diagnóstico de ocupación.',
      };
    }
  }

  public async listStudentDirectory(): Promise<RemotePreregRepoResult<RemoteStudentDirectoryRecord[]>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data
        .from('alumnos_celex')
        .select(STUDENT_DIRECTORY_SAFE_COLUMNS)
        .order('nombre_completo', { ascending: true });

      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      const rows = ((data ?? []) as unknown as Record<string, unknown>[]).map((r) => ({
        id: String(r.id ?? ''),
        boleta: typeof r.boleta === 'string' && r.boleta.trim() ? r.boleta.trim() : null,
        rfc: String(r.rfc ?? ''),
        tipoAspirante: (r.tipo_aspirante === 'EXTERNO' ? 'EXTERNO' : 'INTERNO_IPN') as TipoAspirante,
        nombreCompleto: String(r.nombre_completo ?? ''),
        correo: String(r.correo ?? ''),
        telefono: String(r.telefono ?? ''),
        carrera: String(r.carrera ?? ''),
        semestre: typeof r.semestre === 'number' ? r.semestre : null,
        turno: typeof r.turno === 'string' ? r.turno : null,
        estadoAdministrativo: String(r.estado_administrativo ?? 'ACTIVO'),
        fechaRegistro: String(r.fecha_registro ?? ''),
      }));
      return { ok: true, data: rows };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al consultar expedientes de alumnos.',
      };
    }
  }

  // -------------------------------------------------------------------------
  // 4. RPCs EXCLUSIVAS DE VENTANILLA (`ADMINISTRATIVO`)
  // -------------------------------------------------------------------------
  public async adminReviewDocumentAtomic(input: {
    readonly requestId: string;
    readonly decision: 'VALIDADO' | 'OBSERVADO' | 'RECHAZADO';
    readonly observation?: string | null;
    readonly expectedVersion: string;
  }): Promise<RemotePreregRepoResult<{ readonly id: string; readonly folio: string; readonly documentoEstado: RemoteDocumentReviewState }>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    const cleanVersion = (input.expectedVersion || '').trim();
    if (!cleanVersion) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'La versión esperada del documento es obligatoria para dictaminar.',
      };
    }

    try {
      const { data, error } = await clientRes.data.rpc('admin_review_preregistration_document_atomic', {
        p_request_id: input.requestId,
        p_decision: input.decision,
        p_observation: input.observation ?? null,
        p_expected_version: cleanVersion,
      });
      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      const row = Array.isArray(data)
        ? (data[0] as Record<string, unknown> | undefined)
        : (data as Record<string, unknown> | null);
      if (!row || !row.id) {
        return { ok: false, code: 'CONNECTION_ERROR', error: 'El servidor no confirmó el dictamen documental.' };
      }
      return {
        ok: true,
        data: {
          id: String(row.id),
          folio: String(row.folio ?? ''),
          documentoEstado: String(row.documento_estado ?? input.decision) as RemoteDocumentReviewState,
        },
      };
    } catch {
      return { ok: false, code: 'CONNECTION_ERROR', error: 'Error de conexión al dictaminar la identificación.' };
    }
  }

  public async adminReviewPaymentAtomic(input: {
    readonly requestId: string;
    readonly decision: 'ACREDITADO' | 'OBSERVADO' | 'RECHAZADO';
    readonly observation?: string | null;
    readonly expectedVersion: string;
  }): Promise<RemotePreregRepoResult<{ readonly id: string; readonly folio: string; readonly pagoEstado: RemotePaymentReviewState }>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    const cleanVersion = (input.expectedVersion || '').trim();
    if (!cleanVersion) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'La versión esperada del comprobante es obligatoria para dictaminar.',
      };
    }

    try {
      const { data, error } = await clientRes.data.rpc('admin_review_preregistration_payment_atomic', {
        p_request_id: input.requestId,
        p_decision: input.decision,
        p_observation: input.observation ?? null,
        p_expected_version: cleanVersion,
      });
      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      const row = Array.isArray(data)
        ? (data[0] as Record<string, unknown> | undefined)
        : (data as Record<string, unknown> | null);
      if (!row || !row.id) {
        return { ok: false, code: 'CONNECTION_ERROR', error: 'El servidor no confirmó la acreditación del pago.' };
      }
      return {
        ok: true,
        data: {
          id: String(row.id),
          folio: String(row.folio ?? ''),
          pagoEstado: String(row.pago_estado ?? input.decision) as RemotePaymentReviewState,
        },
      };
    } catch {
      return { ok: false, code: 'CONNECTION_ERROR', error: 'Error de conexión al dictaminar el comprobante de pago.' };
    }
  }

  public async adminUpdateStatusAtomic(input: {
    readonly requestId: string;
    readonly nextStatus: 'EN_REVISION' | 'REQUIERE_CORRECCION' | 'APROBADA' | 'RECHAZADA' | 'CANCELADA';
    readonly observation?: string | null;
  }): Promise<RemotePreregRepoResult<{ readonly id: string; readonly folio: string; readonly estado: PreRegistrationStatus }>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('admin_update_preregistration_status_atomic', {
        p_request_id: input.requestId,
        p_next_status: input.nextStatus,
        p_observation: input.observation ?? null,
      });
      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      const row = Array.isArray(data)
        ? (data[0] as Record<string, unknown> | undefined)
        : (data as Record<string, unknown> | null);
      if (!row || !row.id) {
        return { ok: false, code: 'CONNECTION_ERROR', error: 'El servidor no confirmó el cambio de estado.' };
      }
      return {
        ok: true,
        data: {
          id: String(row.id),
          folio: String(row.folio ?? ''),
          estado: String(row.estado ?? input.nextStatus) as PreRegistrationStatus,
        },
      };
    } catch {
      return { ok: false, code: 'CONNECTION_ERROR', error: 'Error de conexión al actualizar el estado de la solicitud.' };
    }
  }

  public async adminConfirmEnrollmentAtomic(input: {
    readonly requestId: string;
    readonly operationId: string;
  }): Promise<
    RemotePreregRepoResult<{
      readonly enrollmentId: string;
      readonly requestId: string;
      readonly folio: string;
      readonly cursoId: string;
      readonly cupoOcupadoNuevo: number;
      readonly idempotentReplay: boolean;
    }>
  > {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('admin_confirm_enrollment_atomic', {
        p_request_id: input.requestId,
        p_operation_id: input.operationId,
      });
      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      const row = Array.isArray(data)
        ? (data[0] as Record<string, unknown> | undefined)
        : (data as Record<string, unknown> | null);
      if (!row || !row.enrollment_id) {
        return { ok: false, code: 'CONNECTION_ERROR', error: 'El servidor no confirmó la inscripción.' };
      }
      return {
        ok: true,
        data: {
          enrollmentId: String(row.enrollment_id),
          requestId: String(row.request_id ?? input.requestId),
          folio: String(row.folio ?? ''),
          cursoId: String(row.curso_id ?? ''),
          cupoOcupadoNuevo: Number(row.cupo_ocupado_nuevo ?? 0) || 0,
          idempotentReplay: row.idempotent_replay === true,
        },
      };
    } catch {
      return { ok: false, code: 'CONNECTION_ERROR', error: 'Error de conexión al confirmar la inscripción.' };
    }
  }

  public async adminCancelEnrollmentAtomic(input: {
    readonly enrollmentId: string;
    readonly reason: string;
  }): Promise<
    RemotePreregRepoResult<{
      readonly enrollmentId: string;
      readonly estado: EnrollmentStatus;
      readonly cursoId: string;
      readonly cupoOcupadoNuevo: number;
    }>
  > {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('admin_cancel_enrollment_atomic', {
        p_enrollment_id: input.enrollmentId,
        p_reason: input.reason,
      });
      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      const row = Array.isArray(data)
        ? (data[0] as Record<string, unknown> | undefined)
        : (data as Record<string, unknown> | null);
      if (!row || !row.enrollment_id) {
        return { ok: false, code: 'CONNECTION_ERROR', error: 'El servidor no confirmó la cancelación de inscripción.' };
      }
      return {
        ok: true,
        data: {
          enrollmentId: String(row.enrollment_id),
          estado: 'CANCELADO',
          cursoId: String(row.curso_id ?? ''),
          cupoOcupadoNuevo: Number(row.cupo_ocupado_nuevo ?? 0) || 0,
        },
      };
    } catch {
      return { ok: false, code: 'CONNECTION_ERROR', error: 'Error de conexión al cancelar la inscripción.' };
    }
  }

  // -------------------------------------------------------------------------
  // 5. DOCENTE (LISTA NOMINAL SIN PII SENSIBLE) Y AUDITORÍA ACOTADA / ADMIN
  // -------------------------------------------------------------------------
  public async getTeacherCourseStudents(
    cursoId: string
  ): Promise<RemotePreregRepoResult<RemoteTeacherCourseStudent[]>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('get_teacher_course_students', {
        p_curso_id: cursoId,
      });
      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      const rows: RemoteTeacherCourseStudent[] = ((data ?? []) as Record<string, unknown>[]).map((r) => {
        const rawTipo = String(r.tipo_aspirante ?? r.alumno_tipo ?? '').trim().toUpperCase();
        const alumnoTipo: 'INTERNO_IPN' | 'EXTERNO' | null =
          rawTipo === 'EXTERNO' ? 'EXTERNO' : rawTipo === 'INTERNO_IPN' ? 'INTERNO_IPN' : null;
        const rawStudentId = r.student_id ?? r.alumno_id;
        return {
          enrollmentId: String(r.enrollment_id ?? ''),
          folio: String(r.folio ?? '').trim(),
          alumnoId: typeof rawStudentId === 'string' && rawStudentId.trim() ? rawStudentId.trim() : null,
          alumnoBoleta: String(r.boleta ?? r.alumno_boleta ?? '').trim(),
          alumnoNombre: String(r.nombre_completo ?? r.alumno_nombre ?? '').trim(),
          alumnoTipo,
          alumnoCarrera: String(r.carrera ?? r.alumno_carrera ?? '').trim(),
          semestre: typeof r.semestre === 'number' && Number.isFinite(r.semestre) ? r.semestre : null,
          turno: typeof r.turno === 'string' && r.turno.trim() ? r.turno.trim() : null,
          cursoId: String(r.curso_id ?? cursoId).trim(),
          grupo: String(r.grupo ?? '').trim(),
          estado: String(r.estado ?? 'INSCRITO').trim(),
          fechaInscripcion: String(r.fecha_inscripcion ?? '').trim(),
          porcentajeAsistencia: Number(r.porcentaje_asistencia ?? 0) || 0,
        };
      });
      return { ok: true, data: rows };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al consultar la lista nominal del grupo.',
      };
    }
  }

  public async listScopedAuditHistory(
    scope: 'GROUPS' | 'LANGUAGES' | 'VENTANILLA',
    limit: number = 30
  ): Promise<RemotePreregRepoResult<AuditSecurityLog[]>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('get_scoped_academic_audit_history', {
        p_scope: scope,
        p_limit: Math.max(1, Math.min(limit, 100)),
      });
      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      return {
        ok: true,
        data: ((data ?? []) as Record<string, unknown>[]).map(mapAuditRow),
      };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al consultar el historial operativo acotado.',
      };
    }
  }

  public async listGeneralAuditLogs(limit: number = 60): Promise<RemotePreregRepoResult<AuditSecurityLog[]>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data
        .from('bitacora_auditoria_udi')
        .select('id, timestamp, usuario, rol, accion, ip_origen, detalles, modulo, nivel_seguridad')
        .order('timestamp', { ascending: false })
        .limit(Math.max(1, Math.min(limit, 200)));

      if (error) return { ok: false, ...classifyPreregPostgrestError(error) };
      return {
        ok: true,
        data: ((data ?? []) as Record<string, unknown>[]).map(mapAuditRow),
      };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al consultar la bitácora general de auditoría.',
      };
    }
  }
}

export const remotePreregistrationRepository = new RemotePreregistrationRepository();
