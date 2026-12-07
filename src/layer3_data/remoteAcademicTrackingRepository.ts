// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 3: REPOSITORIO REMOTO DE ASISTENCIAS Y EVALUACIONES MT/FN (FASE P1.4C)
// ============================================================================
// - Opera EXCLUSIVAMENTE en modo `SUPABASE_AUTH` a través de RPCs endurecidas
//   de Migración 11 y el cliente autenticado de época (`authClientFactory`).
// - Jamás importa `dbRepository`, `teacherPortalRepository`, `gradesService`
//   ni escribe borradores académicos en `localStorage`.
// - Jamás lee `inscripciones_acreditadas.evaluacion_json` directamente ni usa
//   `service_role` en el frontend.
// ============================================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuditSecurityLog, UserRole } from '../types';
import { isSupabaseAuthMode } from '../layer2_business/authModeConfig';
import { authClientFactory, type AuthClientFactory } from './auth/authClientFactory';

export type CanonicalAttendanceStatus = 'PRESENTE' | 'RETARDO' | 'AUSENTE' | 'JUSTIFICADO';

export type RemoteAcademicTrackingErrorCode =
  | 'MODE_NOT_SUPABASE_AUTH'
  | 'NO_ACTIVE_REMOTE_SESSION'
  | 'ACCESS_DENIED'
  | 'CONCURRENCY_CONFLICT'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CONNECTION_ERROR';

export type RemoteAcademicTrackingRepoResult<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly code: RemoteAcademicTrackingErrorCode;
      readonly error: string;
    };

export interface AttendanceChangeTraceEntry {
  readonly fechaCambio: string;
  readonly profesorAnteriorId: string;
  readonly profesorNuevoId: string;
  readonly estatusAnterior: CanonicalAttendanceStatus;
  readonly estatusNuevo: CanonicalAttendanceStatus;
  readonly observacionesAnteriores: string | null;
  readonly observacionesNuevas: string | null;
}

export interface RemoteTeacherAttendanceRow {
  readonly attendanceId: string;
  readonly cursoId: string;
  readonly inscripcionId: string;
  readonly folio: string;
  readonly alumnoNombre: string;
  readonly alumnoBoleta: string;
  readonly enrollmentEstado: string;
  readonly fecha: string;
  readonly estatus: CanonicalAttendanceStatus;
  readonly observaciones: string | null;
  readonly profesorId: string;
  readonly profesorNombre: string;
  readonly updatedByProfesorId: string | null;
  readonly updatedByProfesorNombre: string | null;
  readonly historialCambios: AttendanceChangeTraceEntry[];
  readonly rowVersion: number;
  readonly isValidForMetrics: boolean;
  readonly anomalyReason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RemoteAttendanceSaveEntryInput {
  readonly inscripcionId: string;
  readonly estatus: CanonicalAttendanceStatus;
  readonly observaciones?: string | null;
  readonly expectedVersion: number;
}

export interface RemoteAttendanceSaveSummary {
  readonly cursoId: string;
  readonly fecha: string;
  readonly createdCount: number;
  readonly updatedCount: number;
  readonly unchangedCount: number;
  readonly totalProcessed: number;
}

export interface RemoteStudentAttendanceRow {
  readonly attendanceId: string;
  readonly inscripcionId: string;
  readonly folio: string;
  readonly cursoId: string;
  readonly cursoNombre: string;
  readonly idioma: string;
  readonly nivel: string;
  readonly grupo: string;
  readonly semestrePeriodo: string;
  readonly enrollmentEstado: string;
  readonly fecha: string;
  readonly estatus: CanonicalAttendanceStatus;
  readonly observaciones: string | null;
  readonly isValidForMetrics: boolean;
  readonly anomalyReason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RemoteAttendanceSupervisionRow {
  readonly attendanceId: string;
  readonly cursoId: string;
  readonly cursoNombre: string;
  readonly grupo: string;
  readonly idioma: string;
  readonly nivel: string;
  readonly semestrePeriodo: string;
  readonly cursoActivo: boolean;
  readonly profesorTitularId: string;
  readonly profesorTitularNombre: string;
  readonly inscripcionId: string;
  readonly folio: string;
  readonly alumnoNombre: string;
  readonly alumnoBoleta: string;
  readonly enrollmentEstado: string;
  readonly fecha: string;
  readonly estatus: CanonicalAttendanceStatus;
  readonly observaciones: string | null;
  readonly profesorRegistroId: string;
  readonly updatedByProfesorId: string | null;
  readonly isValidForMetrics: boolean;
  readonly anomalyReason: string | null;
  readonly updatedAt: string;
}

export interface RemoteTeacherEvaluationRecord {
  readonly enrollmentId: string;
  readonly folio: string;
  readonly studentId: string;
  readonly boleta: string;
  readonly nombreCompleto: string;
  readonly estado: string;
  readonly fechaInscripcion: string;
  readonly evalRecordMode: 'MODERN_EXPLICIT' | 'LEGACY_HISTORICAL' | string;
  readonly esquemaEvalId: string | null;
  readonly esquemaEvalVersion: string | null;
  readonly evalVersion: number;
  readonly mtPublicada: boolean;
  readonly fnPublicada: boolean;
  readonly mtPublishedAt: string | null;
  readonly fnPublishedAt: string | null;
  readonly mtCalificacion: number | null;
  readonly fnCalificacion: number | null;
  readonly calificacionFinalExacta: number | null;
  readonly acreditado: boolean | null;
  readonly mtCriteria: Record<string, number | null> | null;
  readonly fnCriteria: Record<string, number | null> | null;
  readonly mtObservaciones: string | null;
  readonly fnObservaciones: string | null;
  readonly observacionesDocente: string | null;
  readonly numeroOportunidad: number;
  readonly evalUpdatedAt: string | null;
}

export interface RemoteDraftSaveResult {
  readonly enrollmentId: string;
  readonly block: 'MT' | 'FN';
  readonly evalVersion: number;
  readonly draftTotal: number | null;
  readonly isComplete: boolean;
  readonly mtCriteria: Record<string, number | null> | null;
  readonly fnCriteria: Record<string, number | null> | null;
  readonly mtObservaciones: string | null;
  readonly fnObservaciones: string | null;
  readonly observacionesDocente: string | null;
  readonly evalUpdatedAt: string;
}

export interface RemotePublishEvaluationResult {
  readonly enrollmentId: string;
  readonly block: 'MT' | 'FN';
  readonly evalVersion: number;
  readonly blockTotal: number;
  readonly mtPublicada: boolean;
  readonly fnPublicada: boolean;
  readonly mtCalificacion: number | null;
  readonly fnCalificacion: number | null;
  readonly calificacionFinalExacta: number | null;
  readonly acreditado: boolean | null;
  readonly enrollmentEstado: string;
  readonly publishedAt: string;
}

export type RemoteStudentEvaluationStatus =
  | 'PENDIENTE'
  | 'PARCIAL'
  | 'ACREDITADO'
  | 'NO_ACREDITADO'
  | 'ESQUEMA_DESCONOCIDO'
  | 'INCONSISTENTE';

export interface RemoteStudentPublishedEvaluationRow {
  readonly enrollmentId: string;
  readonly folio: string;
  readonly cursoId: string;
  readonly cursoNombre: string;
  readonly idioma: string;
  readonly nivel: string;
  readonly grupo: string;
  readonly semestrePeriodo: string;
  readonly profesorNombre: string;
  readonly fechaInscripcion: string;
  readonly estado: string;
  readonly evalRecordMode: string;
  readonly esquemaEvalId: string | null;
  readonly esquemaEvalVersion: string | null;
  readonly estadoEvaluacion: RemoteStudentEvaluationStatus;
  readonly mtPublicada: boolean;
  readonly fnPublicada: boolean;
  readonly mtPublishedAt: string | null;
  readonly fnPublishedAt: string | null;
  readonly mtScore: number | null;
  readonly fnScore: number | null;
  readonly finalScore: number | null;
  readonly acreditado: boolean | null;
  readonly mtCriteria: Record<string, number | null> | null;
  readonly fnCriteria: Record<string, number | null> | null;
  readonly mtObservaciones: string | null;
  readonly fnObservaciones: string | null;
  readonly inconsistenciaMotivo: string | null;
  readonly numeroOportunidad: number;
  readonly observacionesDocente: string | null;
}

export type RemoteSupervisionEvalStatus =
  | 'PENDIENTE'
  | 'BORRADOR'
  | 'PARCIAL'
  | 'COMPLETA'
  | 'HISTORICA'
  | 'INCONSISTENTE';

export interface RemoteEvaluationSupervisionRow {
  readonly enrollmentId: string;
  readonly folio: string;
  readonly cursoId: string;
  readonly cursoNombre: string;
  readonly grupo: string;
  readonly idioma: string;
  readonly nivel: string;
  readonly semestrePeriodo: string;
  readonly cursoActivo: boolean;
  readonly profesorId: string;
  readonly profesorNombre: string;
  readonly alumnoNombre: string;
  readonly alumnoBoleta: string;
  readonly enrollmentEstado: string;
  readonly evalRecordMode: string;
  readonly esquemaEvalId: string | null;
  readonly esquemaEvalVersion: string | null;
  readonly evalStatus: RemoteSupervisionEvalStatus;
  readonly mtPublicada: boolean;
  readonly fnPublicada: boolean;
  readonly hasMtDraft: boolean;
  readonly hasFnDraft: boolean;
  readonly mtCalificacion: number | null;
  readonly fnCalificacion: number | null;
  readonly calificacionFinalExacta: number | null;
  readonly acreditado: boolean | null;
  readonly mtPublishedAt: string | null;
  readonly fnPublishedAt: string | null;
  readonly evalUpdatedAt: string | null;
}

export interface RemoteAcademicTrackingRepositoryOptions {
  readonly factory?: AuthClientFactory;
  readonly clientOverride?: SupabaseClient | null;
}

function toNullableNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function toCanonicalStatus(raw: unknown): CanonicalAttendanceStatus {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'RETARDO' || s === 'AUSENTE' || s === 'JUSTIFICADO') return s;
  return 'PRESENTE';
}

function toCriteriaMap(raw: unknown): Record<string, number | null> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const out: Record<string, number | null> = {};
  for (const [k, v] of Object.entries(rec)) {
    out[k] = toNullableNumber(v);
  }
  return out;
}

function toChangeHistory(raw: unknown): AttendanceChangeTraceEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      fechaCambio: String(item.fechaCambio ?? ''),
      profesorAnteriorId: String(item.profesorAnteriorId ?? ''),
      profesorNuevoId: String(item.profesorNuevoId ?? ''),
      estatusAnterior: toCanonicalStatus(item.estatusAnterior),
      estatusNuevo: toCanonicalStatus(item.estatusNuevo),
      observacionesAnteriores:
        typeof item.observacionesAnteriores === 'string' ? item.observacionesAnteriores : null,
      observacionesNuevas:
        typeof item.observacionesNuevas === 'string' ? item.observacionesNuevas : null,
    }));
}

function mapAuditRow(row: Record<string, unknown>): AuditSecurityLog {
  const rawRol = String(row.rol ?? 'DOCENTE');
  const rol: UserRole | 'ANONIMO' =
    rawRol === 'ALUMNO' ||
    rawRol === 'DOCENTE' ||
    rawRol === 'ADMINISTRATIVO' ||
    rawRol === 'COORDINADOR' ||
    rawRol === 'ADMIN'
      ? rawRol
      : 'DOCENTE';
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
    ipOrigen: String(row.ip_origen ?? 'server-rpc'),
    detalles: String(row.detalles ?? ''),
    modulo: row.modulo === 'UDI_SEGURIDAD' ? 'UDI_SEGURIDAD' : 'CELEX',
    nivelSeguridad,
  };
}

export function classifyTrackingPostgrestError(err: unknown): {
  readonly code: RemoteAcademicTrackingErrorCode;
  readonly error: string;
} {
  const rec = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
  const pgCode = typeof rec.code === 'string' ? rec.code : '';
  const msg = typeof rec.message === 'string' ? rec.message.trim() : '';
  const lower = msg.toLowerCase();

  if (pgCode === '40001' || lower.includes('conflicto de versión') || lower.includes('concurrencia') || lower.includes('serialize')) {
    return {
      code: 'CONCURRENCY_CONFLICT',
      error:
        msg ||
        'Se detectó una actualización concurrente o versión desactualizada. Recarga los datos antes de intentar de nuevo.',
    };
  }

  if (
    pgCode === '42501' ||
    lower.includes('acceso denegado') ||
    lower.includes('permission denied') ||
    lower.includes('autenticación') ||
    lower.includes('bloqueada contra modificaciones') ||
    lower.includes('doble publicación')
  ) {
    return {
      code: 'ACCESS_DENIED',
      error: msg || 'Acceso denegado por las políticas de seguridad del servidor.',
    };
  }

  if (pgCode === '22023' || pgCode === '23514' || pgCode === '23505' || pgCode === '22P02') {
    return {
      code: 'VALIDATION_ERROR',
      error: msg || 'Los datos académicos enviados no cumplen las reglas de validación del servidor.',
    };
  }

  if (pgCode === 'PGRST116' || lower.includes('no encontrada') || lower.includes('no encontrado')) {
    return {
      code: 'NOT_FOUND',
      error: msg || 'El registro académico solicitado no existe.',
    };
  }

  return {
    code: 'CONNECTION_ERROR',
    error: msg || 'No fue posible completar la operación académica remota en Supabase.',
  };
}

export class RemoteAcademicTrackingRepository {
  private readonly factory: AuthClientFactory;
  private readonly clientOverride?: SupabaseClient | null;

  constructor(options: RemoteAcademicTrackingRepositoryOptions = {}) {
    this.factory = options.factory ?? authClientFactory;
    this.clientOverride = options.clientOverride;
  }

  private resolveClient(): RemoteAcademicTrackingRepoResult<SupabaseClient> {
    if (!isSupabaseAuthMode()) {
      return {
        ok: false,
        code: 'MODE_NOT_SUPABASE_AUTH',
        error: 'Los contratos académicos remotos operan únicamente en modo SUPABASE_AUTH.',
      };
    }
    if (this.clientOverride !== undefined) {
      if (!this.clientOverride) {
        return {
          ok: false,
          code: 'NO_ACTIVE_REMOTE_SESSION',
          error: 'No hay un cliente autenticado disponible para la sesión activa.',
        };
      }
      return { ok: true, data: this.clientOverride };
    }
    const handle = this.factory.getActiveEpochHandle();
    if (!handle || !handle.isOperational()) {
      return {
        ok: false,
        code: 'NO_ACTIVE_REMOTE_SESSION',
        error: 'Tu sesión remota en Supabase no está activa. Vuelve a iniciar sesión.',
      };
    }
    return { ok: true, data: handle.client };
  }

  // ---------------------------------------------------------------------------
  // ASISTENCIAS
  // ---------------------------------------------------------------------------
  public async saveTeacherGroupAttendance(
    cursoId: string,
    fecha: string,
    entries: readonly RemoteAttendanceSaveEntryInput[]
  ): Promise<RemoteAcademicTrackingRepoResult<RemoteAttendanceSaveSummary>> {
    const clientRes = this.resolveClient();
    if (!clientRes.ok) return clientRes;

    try {
      const payload = entries.map((e) => ({
        inscripcionId: e.inscripcionId,
        estatus: e.estatus,
        observaciones: e.observaciones ?? null,
        expectedVersion: e.expectedVersion,
      }));
      const { data, error } = await clientRes.data.rpc('teacher_save_group_attendance_atomic', {
        p_curso_id: cursoId,
        p_fecha: fecha,
        p_entries: payload,
      });
      if (error) {
        return { ok: false, ...classifyTrackingPostgrestError(error) };
      }
      const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
      if (!row) {
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'El servidor no confirmó el resultado del guardado de asistencia.',
        };
      }
      return {
        ok: true,
        data: {
          cursoId: String(row.curso_id ?? cursoId),
          fecha: String(row.fecha ?? fecha),
          createdCount: Number(row.created_count ?? 0),
          updatedCount: Number(row.updated_count ?? 0),
          unchangedCount: Number(row.unchanged_count ?? 0),
          totalProcessed: Number(row.total_processed ?? 0),
        },
      };
    } catch (err) {
      return { ok: false, ...classifyTrackingPostgrestError(err) };
    }
  }

  public async getTeacherCourseAttendance(
    cursoId: string
  ): Promise<RemoteAcademicTrackingRepoResult<RemoteTeacherAttendanceRow[]>> {
    const clientRes = this.resolveClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('get_teacher_course_attendance', {
        p_curso_id: cursoId,
      });
      if (error) {
        return { ok: false, ...classifyTrackingPostgrestError(error) };
      }
      const rows = (Array.isArray(data) ? data : []) as Record<string, unknown>[];
      return {
        ok: true,
        data: rows.map((r) => ({
          attendanceId: String(r.attendance_id ?? ''),
          cursoId: String(r.curso_id ?? cursoId),
          inscripcionId: String(r.inscripcion_id ?? ''),
          folio: String(r.folio ?? ''),
          alumnoNombre: String(r.alumno_nombre ?? ''),
          alumnoBoleta: String(r.alumno_boleta ?? ''),
          enrollmentEstado: String(r.enrollment_estado ?? 'INSCRITO'),
          fecha: String(r.fecha ?? ''),
          estatus: toCanonicalStatus(r.estatus),
          observaciones: typeof r.observaciones === 'string' ? r.observaciones : null,
          profesorId: String(r.profesor_id ?? ''),
          profesorNombre: String(r.profesor_nombre ?? r.profesor_id ?? ''),
          updatedByProfesorId:
            typeof r.updated_by_profesor_id === 'string' ? r.updated_by_profesor_id : null,
          updatedByProfesorNombre:
            typeof r.updated_by_profesor_nombre === 'string' ? r.updated_by_profesor_nombre : null,
          historialCambios: toChangeHistory(r.historial_cambios_json),
          rowVersion: Number(r.row_version ?? 1),
          isValidForMetrics: r.is_valid_for_metrics !== false,
          anomalyReason: typeof r.anomaly_reason === 'string' ? r.anomaly_reason : null,
          createdAt: String(r.created_at ?? ''),
          updatedAt: String(r.updated_at ?? ''),
        })),
      };
    } catch (err) {
      return { ok: false, ...classifyTrackingPostgrestError(err) };
    }
  }

  public async getOwnStudentAttendance(): Promise<
    RemoteAcademicTrackingRepoResult<RemoteStudentAttendanceRow[]>
  > {
    const clientRes = this.resolveClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('get_own_student_attendance');
      if (error) {
        return { ok: false, ...classifyTrackingPostgrestError(error) };
      }
      const rows = (Array.isArray(data) ? data : []) as Record<string, unknown>[];
      return {
        ok: true,
        data: rows.map((r) => ({
          attendanceId: String(r.attendance_id ?? ''),
          inscripcionId: String(r.inscripcion_id ?? ''),
          folio: String(r.folio ?? ''),
          cursoId: String(r.curso_id ?? ''),
          cursoNombre: String(r.curso_nombre ?? ''),
          idioma: String(r.idioma ?? ''),
          nivel: String(r.nivel ?? ''),
          grupo: String(r.grupo ?? ''),
          semestrePeriodo: String(r.semestre_periodo ?? ''),
          enrollmentEstado: String(r.enrollment_estado ?? ''),
          fecha: String(r.fecha ?? ''),
          estatus: toCanonicalStatus(r.estatus),
          observaciones: typeof r.observaciones === 'string' ? r.observaciones : null,
          isValidForMetrics: r.is_valid_for_metrics !== false,
          anomalyReason: typeof r.anomaly_reason === 'string' ? r.anomaly_reason : null,
          createdAt: String(r.created_at ?? ''),
          updatedAt: String(r.updated_at ?? ''),
        })),
      };
    } catch (err) {
      return { ok: false, ...classifyTrackingPostgrestError(err) };
    }
  }

  public async getAttendanceSupervision(
    cursoId?: string | null
  ): Promise<RemoteAcademicTrackingRepoResult<RemoteAttendanceSupervisionRow[]>> {
    const clientRes = this.resolveClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('get_academic_attendance_supervision', {
        p_curso_id: cursoId ?? null,
      });
      if (error) {
        return { ok: false, ...classifyTrackingPostgrestError(error) };
      }
      const rows = (Array.isArray(data) ? data : []) as Record<string, unknown>[];
      return {
        ok: true,
        data: rows.map((r) => ({
          attendanceId: String(r.attendance_id ?? ''),
          cursoId: String(r.curso_id ?? ''),
          cursoNombre: String(r.curso_nombre ?? ''),
          grupo: String(r.grupo ?? ''),
          idioma: String(r.idioma ?? ''),
          nivel: String(r.nivel ?? ''),
          semestrePeriodo: String(r.semestre_periodo ?? ''),
          cursoActivo: r.curso_activo === true,
          profesorTitularId: String(r.profesor_titular_id ?? ''),
          profesorTitularNombre: String(r.profesor_titular_nombre ?? 'Por asignar'),
          inscripcionId: String(r.inscripcion_id ?? ''),
          folio: String(r.folio ?? ''),
          alumnoNombre: String(r.alumno_nombre ?? ''),
          alumnoBoleta: String(r.alumno_boleta ?? ''),
          enrollmentEstado: String(r.enrollment_estado ?? ''),
          fecha: String(r.fecha ?? ''),
          estatus: toCanonicalStatus(r.estatus),
          observaciones: typeof r.observaciones === 'string' ? r.observaciones : null,
          profesorRegistroId: String(r.profesor_registro_id ?? ''),
          updatedByProfesorId:
            typeof r.updated_by_profesor_id === 'string' ? r.updated_by_profesor_id : null,
          isValidForMetrics: r.is_valid_for_metrics !== false,
          anomalyReason: typeof r.anomaly_reason === 'string' ? r.anomaly_reason : null,
          updatedAt: String(r.updated_at ?? ''),
        })),
      };
    } catch (err) {
      return { ok: false, ...classifyTrackingPostgrestError(err) };
    }
  }

  // ---------------------------------------------------------------------------
  // EVALUACIONES MT / FN
  // ---------------------------------------------------------------------------
  public async getTeacherCourseEvaluations(
    cursoId: string
  ): Promise<RemoteAcademicTrackingRepoResult<RemoteTeacherEvaluationRecord[]>> {
    const clientRes = this.resolveClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('get_teacher_course_evaluations', {
        p_curso_id: cursoId,
      });
      if (error) {
        return { ok: false, ...classifyTrackingPostgrestError(error) };
      }
      const rows = (Array.isArray(data) ? data : []) as Record<string, unknown>[];
      return {
        ok: true,
        data: rows.map((r) => ({
          enrollmentId: String(r.enrollment_id ?? ''),
          folio: String(r.folio ?? ''),
          studentId: String(r.student_id ?? ''),
          boleta: String(r.boleta ?? ''),
          nombreCompleto: String(r.nombre_completo ?? ''),
          estado: String(r.estado ?? 'INSCRITO'),
          fechaInscripcion: String(r.fecha_inscripcion ?? ''),
          evalRecordMode: String(r.eval_record_mode ?? 'LEGACY_HISTORICAL'),
          esquemaEvalId: typeof r.esquema_eval_id === 'string' ? r.esquema_eval_id : null,
          esquemaEvalVersion:
            typeof r.esquema_eval_version === 'string' ? r.esquema_eval_version : null,
          evalVersion: Number(r.eval_version ?? 0),
          mtPublicada: r.mt_publicada === true,
          fnPublicada: r.fn_publicada === true,
          mtPublishedAt: typeof r.mt_published_at === 'string' ? r.mt_published_at : null,
          fnPublishedAt: typeof r.fn_published_at === 'string' ? r.fn_published_at : null,
          mtCalificacion: toNullableNumber(r.mt_calificacion),
          fnCalificacion: toNullableNumber(r.fn_calificacion),
          calificacionFinalExacta: toNullableNumber(r.calificacion_final_exacta),
          acreditado: typeof r.acreditado === 'boolean' ? r.acreditado : null,
          mtCriteria: toCriteriaMap(r.mt_criteria_json),
          fnCriteria: toCriteriaMap(r.fn_criteria_json),
          mtObservaciones: typeof r.mt_observaciones === 'string' ? r.mt_observaciones : null,
          fnObservaciones: typeof r.fn_observaciones === 'string' ? r.fn_observaciones : null,
          observacionesDocente:
            typeof r.observaciones_docente === 'string' ? r.observaciones_docente : null,
          numeroOportunidad: Number(r.numero_oportunidad ?? 1),
          evalUpdatedAt: typeof r.eval_updated_at === 'string' ? r.eval_updated_at : null,
        })),
      };
    } catch (err) {
      return { ok: false, ...classifyTrackingPostgrestError(err) };
    }
  }

  public async saveTeacherEvaluationDraft(params: {
    readonly enrollmentId: string;
    readonly block: 'MT' | 'FN';
    readonly criteria: Record<string, number | null>;
    readonly observaciones?: string | null;
    readonly expectedVersion: number;
  }): Promise<RemoteAcademicTrackingRepoResult<RemoteDraftSaveResult>> {
    const clientRes = this.resolveClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('teacher_save_evaluation_draft_atomic', {
        p_enrollment_id: params.enrollmentId,
        p_block: params.block,
        p_criteria: params.criteria,
        p_observaciones: params.observaciones ?? null,
        p_expected_version: params.expectedVersion,
      });
      if (error) {
        return { ok: false, ...classifyTrackingPostgrestError(error) };
      }
      const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
      if (!row) {
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'El servidor no confirmó el guardado del borrador.',
        };
      }
      return {
        ok: true,
        data: {
          enrollmentId: String(row.enrollment_id ?? params.enrollmentId),
          block: String(row.block ?? params.block) === 'FN' ? 'FN' : 'MT',
          evalVersion: Number(row.eval_version ?? 0),
          draftTotal: toNullableNumber(row.draft_total),
          isComplete: row.is_complete === true,
          mtCriteria: toCriteriaMap(row.mt_criteria_json),
          fnCriteria: toCriteriaMap(row.fn_criteria_json),
          mtObservaciones: typeof row.mt_observaciones === 'string' ? row.mt_observaciones : null,
          fnObservaciones: typeof row.fn_observaciones === 'string' ? row.fn_observaciones : null,
          observacionesDocente:
            typeof row.observaciones_docente === 'string' ? row.observaciones_docente : null,
          evalUpdatedAt: String(row.eval_updated_at ?? ''),
        },
      };
    } catch (err) {
      return { ok: false, ...classifyTrackingPostgrestError(err) };
    }
  }

  public async publishTeacherEvaluation(params: {
    readonly enrollmentId: string;
    readonly block: 'MT' | 'FN';
    readonly expectedVersion: number;
  }): Promise<RemoteAcademicTrackingRepoResult<RemotePublishEvaluationResult>> {
    const clientRes = this.resolveClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('teacher_publish_evaluation_atomic', {
        p_enrollment_id: params.enrollmentId,
        p_block: params.block,
        p_expected_version: params.expectedVersion,
      });
      if (error) {
        return { ok: false, ...classifyTrackingPostgrestError(error) };
      }
      const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
      if (!row) {
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'El servidor no confirmó la publicación de la evaluación.',
        };
      }
      return {
        ok: true,
        data: {
          enrollmentId: String(row.enrollment_id ?? params.enrollmentId),
          block: String(row.block ?? params.block) === 'FN' ? 'FN' : 'MT',
          evalVersion: Number(row.eval_version ?? 0),
          blockTotal: Number(row.block_total ?? 0),
          mtPublicada: row.mt_publicada === true,
          fnPublicada: row.fn_publicada === true,
          mtCalificacion: toNullableNumber(row.mt_calificacion),
          fnCalificacion: toNullableNumber(row.fn_calificacion),
          calificacionFinalExacta: toNullableNumber(row.calificacion_final_exacta),
          acreditado: typeof row.acreditado === 'boolean' ? row.acreditado : null,
          enrollmentEstado: String(row.enrollment_estado ?? 'INSCRITO'),
          publishedAt: String(row.published_at ?? ''),
        },
      };
    } catch (err) {
      return { ok: false, ...classifyTrackingPostgrestError(err) };
    }
  }

  public async getOwnStudentPublishedEvaluations(): Promise<
    RemoteAcademicTrackingRepoResult<RemoteStudentPublishedEvaluationRow[]>
  > {
    const clientRes = this.resolveClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('get_own_student_published_evaluations_v2');
      if (error) {
        return { ok: false, ...classifyTrackingPostgrestError(error) };
      }
      const rows = (Array.isArray(data) ? data : []) as Record<string, unknown>[];
      return {
        ok: true,
        data: rows.map((r) => {
          const rawStatus = String(r.estado_evaluacion ?? 'PENDIENTE');
          const estadoEvaluacion: RemoteStudentEvaluationStatus =
            rawStatus === 'PARCIAL' ||
            rawStatus === 'ACREDITADO' ||
            rawStatus === 'NO_ACREDITADO' ||
            rawStatus === 'ESQUEMA_DESCONOCIDO' ||
            rawStatus === 'INCONSISTENTE'
              ? rawStatus
              : 'PENDIENTE';
          return {
            enrollmentId: String(r.enrollment_id ?? ''),
            folio: String(r.folio ?? ''),
            cursoId: String(r.curso_id ?? ''),
            cursoNombre: String(r.curso_nombre ?? ''),
            idioma: String(r.idioma ?? ''),
            nivel: String(r.nivel ?? ''),
            grupo: String(r.grupo ?? ''),
            semestrePeriodo: String(r.semestre_periodo ?? ''),
            profesorNombre: String(r.profesor_nombre ?? ''),
            fechaInscripcion: String(r.fecha_inscripcion ?? ''),
            estado: String(r.estado ?? ''),
            evalRecordMode: String(r.eval_record_mode ?? 'LEGACY_HISTORICAL'),
            esquemaEvalId: typeof r.esquema_eval_id === 'string' ? r.esquema_eval_id : null,
            esquemaEvalVersion:
              typeof r.esquema_eval_version === 'string' ? r.esquema_eval_version : null,
            estadoEvaluacion,
            mtPublicada: r.mt_publicada === true,
            fnPublicada: r.fn_publicada === true,
            mtPublishedAt: typeof r.mt_published_at === 'string' ? r.mt_published_at : null,
            fnPublishedAt: typeof r.fn_published_at === 'string' ? r.fn_published_at : null,
            mtScore: toNullableNumber(r.mt_score),
            fnScore: toNullableNumber(r.fn_score),
            finalScore: toNullableNumber(r.final_score),
            acreditado: typeof r.acreditado === 'boolean' ? r.acreditado : null,
            mtCriteria: toCriteriaMap(r.mt_criteria_json),
            fnCriteria: toCriteriaMap(r.fn_criteria_json),
            mtObservaciones: typeof r.mt_observaciones === 'string' ? r.mt_observaciones : null,
            fnObservaciones: typeof r.fn_observaciones === 'string' ? r.fn_observaciones : null,
            inconsistenciaMotivo:
              typeof r.inconsistencia_motivo === 'string' ? r.inconsistencia_motivo : null,
            numeroOportunidad: Number(r.numero_oportunidad ?? 1),
            observacionesDocente:
              typeof r.observaciones_docente === 'string' ? r.observaciones_docente : null,
          };
        }),
      };
    } catch (err) {
      return { ok: false, ...classifyTrackingPostgrestError(err) };
    }
  }

  public async getEvaluationsSupervision(
    cursoId?: string | null
  ): Promise<RemoteAcademicTrackingRepoResult<RemoteEvaluationSupervisionRow[]>> {
    const clientRes = this.resolveClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('get_academic_evaluations_supervision', {
        p_curso_id: cursoId ?? null,
      });
      if (error) {
        return { ok: false, ...classifyTrackingPostgrestError(error) };
      }
      const rows = (Array.isArray(data) ? data : []) as Record<string, unknown>[];
      return {
        ok: true,
        data: rows.map((r) => {
          const rawSt = String(r.eval_status ?? 'PENDIENTE');
          const evalStatus: RemoteSupervisionEvalStatus =
            rawSt === 'BORRADOR' ||
            rawSt === 'PARCIAL' ||
            rawSt === 'COMPLETA' ||
            rawSt === 'HISTORICA' ||
            rawSt === 'INCONSISTENTE'
              ? rawSt
              : 'PENDIENTE';
          return {
            enrollmentId: String(r.enrollment_id ?? ''),
            folio: String(r.folio ?? ''),
            cursoId: String(r.curso_id ?? ''),
            cursoNombre: String(r.curso_nombre ?? ''),
            grupo: String(r.grupo ?? ''),
            idioma: String(r.idioma ?? ''),
            nivel: String(r.nivel ?? ''),
            semestrePeriodo: String(r.semestre_periodo ?? ''),
            cursoActivo: r.curso_activo === true,
            profesorId: String(r.profesor_id ?? ''),
            profesorNombre: String(r.profesor_nombre ?? 'Por asignar'),
            alumnoNombre: String(r.alumno_nombre ?? ''),
            alumnoBoleta: String(r.alumno_boleta ?? ''),
            enrollmentEstado: String(r.enrollment_estado ?? ''),
            evalRecordMode: String(r.eval_record_mode ?? 'LEGACY_HISTORICAL'),
            esquemaEvalId: typeof r.esquema_eval_id === 'string' ? r.esquema_eval_id : null,
            esquemaEvalVersion:
              typeof r.esquema_eval_version === 'string' ? r.esquema_eval_version : null,
            evalStatus,
            mtPublicada: r.mt_publicada === true,
            fnPublicada: r.fn_publicada === true,
            hasMtDraft: r.has_mt_draft === true,
            hasFnDraft: r.has_fn_draft === true,
            mtCalificacion: toNullableNumber(r.mt_calificacion),
            fnCalificacion: toNullableNumber(r.fn_calificacion),
            calificacionFinalExacta: toNullableNumber(r.calificacion_final_exacta),
            acreditado: typeof r.acreditado === 'boolean' ? r.acreditado : null,
            mtPublishedAt: typeof r.mt_published_at === 'string' ? r.mt_published_at : null,
            fnPublishedAt: typeof r.fn_published_at === 'string' ? r.fn_published_at : null,
            evalUpdatedAt: typeof r.eval_updated_at === 'string' ? r.eval_updated_at : null,
          };
        }),
      };
    } catch (err) {
      return { ok: false, ...classifyTrackingPostgrestError(err) };
    }
  }

  public async getScopedAcademicAudit(
    limit: number = 50
  ): Promise<RemoteAcademicTrackingRepoResult<AuditSecurityLog[]>> {
    const clientRes = this.resolveClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('get_scoped_academic_audit_history', {
        p_scope: 'ACADEMIC',
        p_limit: Math.max(1, Math.min(limit, 100)),
      });
      if (error) {
        return { ok: false, ...classifyTrackingPostgrestError(error) };
      }
      const rows = (Array.isArray(data) ? data : []) as Record<string, unknown>[];
      return { ok: true, data: rows.map(mapAuditRow) };
    } catch (err) {
      return { ok: false, ...classifyTrackingPostgrestError(err) };
    }
  }
}

export const remoteAcademicTrackingRepository = new RemoteAcademicTrackingRepository();
