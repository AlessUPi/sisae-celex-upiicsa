// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 2: SERVICIO REMOTO DE ASISTENCIAS Y EVALUACIONES MT/FN (FASE P1.4C)
// ============================================================================
// - Opera EXCLUSIVAMENTE en modo `SUPABASE_AUTH` (sin fallback a `DEMO_ISOLATED`).
// - Reutiliza reglas puras compatibles de `gradeService.ts`, `teacherPortalRules.ts`
//   y `coordinationRules.ts` (jamás importa `gradesService.ts` ni `dbRepository`).
// - Adopta los 4 estados canónicos de PostgreSQL (`PRESENTE`, `RETARDO`,
//   `AUSENTE`, `JUSTIFICADO`) con porcentaje informativo:
//     100 × (presentes + retardos) / total (las 4 categorías en el denominador).
// - Sin registros => porcentaje = null ("Sin registros", nunca 0% ficticio).
// - No almacena borradores académicos en `localStorage`.
// ============================================================================

import type { AuditSecurityLog, AuthSession, UserRole } from '../types';
import { isSupabaseAuthMode } from './authModeConfig';
import {
  CELEX_DEFAULT_EVALUATION_SCHEMA,
  evaluateFnCriteria,
  evaluateMtCriteria,
  formatExactScore,
  type EvaluationSchemaConfig,
} from './gradeService';
import {
  computeAttendanceCoverage,
  formatAttendancePercentage,
  type AttendanceCoverageMetrics,
} from './coordinationRules';
import {
  remoteAcademicTrackingRepository,
  type CanonicalAttendanceStatus,
  type RemoteAcademicTrackingErrorCode,
  type RemoteAcademicTrackingRepository,
  type RemoteAttendanceSaveEntryInput,
  type RemoteAttendanceSaveSummary,
  type RemoteAttendanceSupervisionRow,
  type RemoteDraftSaveResult,
  type RemoteEvaluationSupervisionRow,
  type RemotePublishEvaluationResult,
  type RemoteStudentAttendanceRow,
  type RemoteStudentPublishedEvaluationRow,
  type RemoteTeacherAttendanceRow,
  type RemoteTeacherEvaluationRecord,
} from '../layer3_data/remoteAcademicTrackingRepository';

export type RemoteAcademicTrackingServiceResult<T> =
  | { readonly ok: true; readonly data: T; readonly message?: string }
  | {
      readonly ok: false;
      readonly code: RemoteAcademicTrackingErrorCode | 'ROLE_NOT_AUTHORIZED';
      readonly error: string;
    };

export const CANONICAL_ATTENDANCE_STATUSES: readonly CanonicalAttendanceStatus[] = [
  'PRESENTE',
  'RETARDO',
  'AUSENTE',
  'JUSTIFICADO',
] as const;

export const CANONICAL_ATTENDANCE_LABELS: Record<CanonicalAttendanceStatus, string> = {
  PRESENTE: 'Presente',
  RETARDO: 'Retardo',
  AUSENTE: 'Ausente',
  JUSTIFICADO: 'Falta justificada',
};

export const CANONICAL_ATTENDANCE_SHORT_LABELS: Record<CanonicalAttendanceStatus, string> = {
  PRESENTE: 'P',
  RETARDO: 'R',
  AUSENTE: 'A',
  JUSTIFICADO: 'J',
};

export function formatCanonicalAttendanceStatus(status: CanonicalAttendanceStatus | string): string {
  const norm = String(status ?? '').trim().toUpperCase() as CanonicalAttendanceStatus;
  return CANONICAL_ATTENDANCE_LABELS[norm] || 'Sin registro';
}

export interface CanonicalAttendanceStats {
  readonly total: number;
  readonly presentes: number;
  readonly retardos: number;
  readonly ausentes: number;
  readonly justificados: number;
  readonly anomalousCount: number;
  readonly presenciasEfectivas: number;
  readonly porcentaje: number | null;
  readonly displayLabel: string;
}

/**
 * Regla académica oficial P1.4C / P1.4C.1:
 * - PRESENTE y RETARDO contabilizan como presencia.
 * - AUSENTE y JUSTIFICADO no contabilizan como presencia.
 * - Denominador = suma exclusiva de registros válidos de las 4 categorías autorizadas.
 * - Registros históricos incompatibles (`isValidForMetrics === false`) se preservan
 *   en `anomalousCount` sin alterar ni falsear el porcentaje.
 * - Sin registros válidos => porcentaje = null ("Sin registros", jamás 0% ficticio).
 */
export function computeCanonicalAttendanceStats(
  records: readonly { estatus: CanonicalAttendanceStatus | string; isValidForMetrics?: boolean }[]
): CanonicalAttendanceStats {
  let presentes = 0;
  let retardos = 0;
  let ausentes = 0;
  let justificados = 0;
  let anomalousCount = 0;

  for (const r of records) {
    if (r.isValidForMetrics === false) {
      anomalousCount += 1;
      continue;
    }
    if (r.estatus === 'PRESENTE') presentes += 1;
    else if (r.estatus === 'RETARDO') retardos += 1;
    else if (r.estatus === 'AUSENTE') ausentes += 1;
    else if (r.estatus === 'JUSTIFICADO') justificados += 1;
    else anomalousCount += 1;
  }

  const total = presentes + retardos + ausentes + justificados;
  const presenciasEfectivas = presentes + retardos;
  if (total === 0) {
    return {
      total: 0,
      presentes: 0,
      retardos: 0,
      ausentes: 0,
      justificados: 0,
      anomalousCount,
      presenciasEfectivas: 0,
      porcentaje: null,
      displayLabel: 'Sin registros',
    };
  }

  const porcentaje = (100 * presenciasEfectivas) / total;
  return {
    total,
    presentes,
    retardos,
    ausentes,
    justificados,
    anomalousCount,
    presenciasEfectivas,
    porcentaje,
    displayLabel: formatAttendancePercentage(porcentaje),
  };
}

export interface AttendanceSessionSummary {
  readonly fecha: string;
  readonly stats: CanonicalAttendanceStats;
  readonly correctedCount: number;
  readonly updatedAt: string;
}

export function groupAttendanceBySession(
  records: readonly RemoteTeacherAttendanceRow[]
): AttendanceSessionSummary[] {
  const byDate = new Map<string, RemoteTeacherAttendanceRow[]>();
  for (const r of records) {
    const list = byDate.get(r.fecha) ?? [];
    list.push(r);
    byDate.set(r.fecha, list);
  }
  return Array.from(byDate.entries())
    .sort(([dA], [dB]) => dB.localeCompare(dA))
    .map(([fecha, list]) => ({
      fecha,
      stats: computeCanonicalAttendanceStats(list),
      correctedCount: list.filter((x) => x.historialCambios.length > 0).length,
      updatedAt: list.reduce(
        (acc, x) => (x.updatedAt > acc ? x.updatedAt : acc),
        list[0]?.updatedAt ?? fecha
      ),
    }));
}

export interface StudentCourseAttendanceSummary {
  readonly inscripcionId: string;
  readonly folio: string;
  readonly cursoId: string;
  readonly cursoNombre: string;
  readonly idioma: string;
  readonly nivel: string;
  readonly grupo: string;
  readonly semestrePeriodo: string;
  readonly enrollmentEstado: string;
  readonly stats: CanonicalAttendanceStats;
  readonly sessions: RemoteStudentAttendanceRow[];
}

export interface RemoteStudentAcademicSummary {
  readonly attendanceRows: RemoteStudentAttendanceRow[];
  readonly attendanceByEnrollment: StudentCourseAttendanceSummary[];
  readonly evaluations: RemoteStudentPublishedEvaluationRow[];
  readonly indicators: {
    readonly averageScore: number | null;
    readonly evaluatedCount: number;
    readonly accreditedCount: number;
    readonly pendingCount: number;
  };
}

export interface RemoteAttendanceSupervisionSnapshot {
  readonly rows: RemoteAttendanceSupervisionRow[];
  readonly overallStats: CanonicalAttendanceStats;
  readonly coverage: AttendanceCoverageMetrics;
  readonly byGroup: Array<{
    readonly cursoId: string;
    readonly cursoNombre: string;
    readonly grupo: string;
    readonly idioma: string;
    readonly nivel: string;
    readonly semestrePeriodo: string;
    readonly cursoActivo: boolean;
    readonly profesorTitularNombre: string;
    readonly sessionDates: string[];
    readonly stats: CanonicalAttendanceStats;
    readonly rows: RemoteAttendanceSupervisionRow[];
  }>;
}

export interface RemoteEvaluationSupervisionSnapshot {
  readonly schema: EvaluationSchemaConfig;
  readonly rows: RemoteEvaluationSupervisionRow[];
  readonly totals: {
    readonly COMPLETA: number;
    readonly PARCIAL: number;
    readonly BORRADOR: number;
    readonly PENDIENTE: number;
    readonly HISTORICA: number;
    readonly INCONSISTENTE: number;
  };
  readonly accreditedCount: number;
  readonly notAccreditedCount: number;
}

export interface RemoteAcademicSupervisionBundle {
  readonly attendance: RemoteAttendanceSupervisionSnapshot;
  readonly evaluations: RemoteEvaluationSupervisionSnapshot;
  readonly academicAudit: AuditSecurityLog[];
}

export function formatRemoteAcademicEvalStatusLabel(status: string): string {
  switch (status) {
    case 'ACREDITADO':
      return 'Acreditado';
    case 'NO_ACREDITADO':
      return 'No acreditado';
    case 'COMPLETA':
      return 'Evaluación completa';
    case 'PARCIAL':
      return 'Publicación parcial';
    case 'BORRADOR':
      return 'Borrador en captura';
    case 'PENDIENTE':
      return 'Pendiente de evaluación';
    case 'HISTORICA':
      return 'Histórica';
    case 'ESQUEMA_DESCONOCIDO':
      return 'Esquema histórico o no compatible';
    case 'INCONSISTENTE':
      return 'Resultado inconsistente';
    default:
      return status || 'Pendiente';
  }
}

export function formatAcademicAuditActionLabel(action: string): string {
  switch (action) {
    case 'ATTENDANCE_SESSION_SAVED':
      return 'Pase de lista registrado';
    case 'ATTENDANCE_SESSION_CORRECTED':
      return 'Corrección de asistencia';
    case 'EVALUATION_DRAFT_SAVED':
      return 'Borrador de evaluación guardado';
    case 'EVALUATION_MT_PUBLISHED':
      return 'Evaluación MT publicada';
    case 'EVALUATION_FN_PUBLISHED':
      return 'Evaluación FN publicada';
    default:
      return action.replace(/_/g, ' ');
  }
}

function assertRoleSession(
  session: AuthSession,
  allowedRoles: readonly UserRole[],
  errorMessage: string
): { readonly ok: true } | { readonly ok: false; readonly code: 'ROLE_NOT_AUTHORIZED' | 'MODE_NOT_SUPABASE_AUTH'; readonly error: string } {
  if (!isSupabaseAuthMode() || session.authMode !== 'SUPABASE_AUTH') {
    return {
      ok: false,
      code: 'MODE_NOT_SUPABASE_AUTH',
      error: 'Esta operación académica remota solo está disponible en modo SUPABASE_AUTH.',
    };
  }
  if (!session.isAuthenticated || !session.user || !allowedRoles.includes(session.user.rol)) {
    return {
      ok: false,
      code: 'ROLE_NOT_AUTHORIZED',
      error: errorMessage,
    };
  }
  if (session.user.rol === 'DOCENTE' && !session.user.teacherId && !session.user.id) {
    return {
      ok: false,
      code: 'ROLE_NOT_AUTHORIZED',
      error: 'Sesión docente sin identificador vinculado.',
    };
  }
  return { ok: true };
}

export class RemoteAcademicTrackingService {
  private readonly repo: RemoteAcademicTrackingRepository;
  private readonly listeners = new Set<() => void>();
  private readonly inflightKeys = new Set<string>();

  constructor(repo: RemoteAcademicTrackingRepository = remoteAcademicTrackingRepository) {
    this.repo = repo;
  }

  public subscribeTrackingChanges(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // aislar errores de suscriptores UI
      }
    });
  }

  // ---------------------------------------------------------------------------
  // DOCENTE: ASISTENCIAS
  // ---------------------------------------------------------------------------
  public async loadTeacherCourseAttendance(
    session: AuthSession,
    cursoId: string
  ): Promise<RemoteAcademicTrackingServiceResult<{ rows: RemoteTeacherAttendanceRow[]; sessions: AttendanceSessionSummary[] }>> {
    const auth = assertRoleSession(
      session,
      ['DOCENTE'],
      'Acceso denegado: la consulta operativa de asistencias corresponde exclusivamente al perfil DOCENTE.'
    );
    if (!auth.ok) return auth;

    const cleanId = cursoId.trim();
    if (!cleanId) {
      return { ok: false, code: 'VALIDATION_ERROR', error: 'Selecciona un grupo asignado válido.' };
    }

    const res = await this.repo.getTeacherCourseAttendance(cleanId);
    if (!res.ok) return res;

    return {
      ok: true,
      data: {
        rows: res.data,
        sessions: groupAttendanceBySession(res.data),
      },
    };
  }

  public async saveTeacherGroupAttendance(
    session: AuthSession,
    cursoId: string,
    fecha: string,
    entries: readonly RemoteAttendanceSaveEntryInput[]
  ): Promise<RemoteAcademicTrackingServiceResult<RemoteAttendanceSaveSummary>> {
    const auth = assertRoleSession(
      session,
      ['DOCENTE'],
      'Acceso denegado: únicamente el docente titular puede capturar o corregir asistencias.'
    );
    if (!auth.ok) return auth;

    const cleanCourse = cursoId.trim();
    const cleanDate = fecha.trim();
    if (!cleanCourse) {
      return { ok: false, code: 'VALIDATION_ERROR', error: 'Selecciona un grupo antes de guardar.' };
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      return { ok: false, code: 'VALIDATION_ERROR', error: 'La fecha de sesión debe tener formato AAAA-MM-DD.' };
    }
    if (!entries || entries.length === 0) {
      return { ok: false, code: 'VALIDATION_ERROR', error: 'Captura al menos un alumno antes de guardar asistencia.' };
    }

    const seen = new Set<string>();
    for (const e of entries) {
      if (!e.inscripcionId?.trim()) {
        return { ok: false, code: 'VALIDATION_ERROR', error: 'Falta el identificador de inscripción en una entrada.' };
      }
      if (seen.has(e.inscripcionId)) {
        return { ok: false, code: 'VALIDATION_ERROR', error: 'Se detectó una inscripción duplicada en el pase de lista.' };
      }
      seen.add(e.inscripcionId);
      if (!CANONICAL_ATTENDANCE_STATUSES.includes(e.estatus)) {
        return { ok: false, code: 'VALIDATION_ERROR', error: `Estado de asistencia inválido: ${String(e.estatus)}.` };
      }
      if (!Number.isInteger(e.expectedVersion) || e.expectedVersion < 0) {
        return {
          ok: false,
          code: 'VALIDATION_ERROR',
          error: 'Control de versiones obligatorio: recarga la asistencia antes de guardar.',
        };
      }
    }

    const opKey = `att:${cleanCourse}:${cleanDate}`;
    if (this.inflightKeys.has(opKey)) {
      return {
        ok: false,
        code: 'CONCURRENCY_CONFLICT',
        error: 'Ya existe un guardado de asistencia en curso para este grupo y fecha. Espera a que concluya.',
      };
    }

    this.inflightKeys.add(opKey);
    try {
      const res = await this.repo.saveTeacherGroupAttendance(cleanCourse, cleanDate, entries);
      if (!res.ok) return res;
      this.emitChange();
      const s = res.data;
      const msg =
        s.updatedCount > 0 && s.createdCount === 0
          ? `Asistencia corregida (${s.fecha}): ${s.updatedCount} registro(s) actualizado(s) con trazabilidad.`
          : `Asistencia guardada (${s.fecha}): ${s.createdCount} nuevo(s), ${s.updatedCount} corregido(s).`;
      return { ok: true, data: s, message: msg };
    } finally {
      this.inflightKeys.delete(opKey);
    }
  }

  // ---------------------------------------------------------------------------
  // DOCENTE: EVALUACIONES MT / FN
  // ---------------------------------------------------------------------------
  public async loadTeacherCourseEvaluations(
    session: AuthSession,
    cursoId: string
  ): Promise<RemoteAcademicTrackingServiceResult<RemoteTeacherEvaluationRecord[]>> {
    const auth = assertRoleSession(
      session,
      ['DOCENTE'],
      'Acceso denegado: la captura y consulta docente de evaluaciones corresponde exclusivamente al perfil DOCENTE.'
    );
    if (!auth.ok) return auth;

    const cleanId = cursoId.trim();
    if (!cleanId) {
      return { ok: false, code: 'VALIDATION_ERROR', error: 'Selecciona un grupo válido.' };
    }
    return this.repo.getTeacherCourseEvaluations(cleanId);
  }

  public async saveTeacherEvaluationDraft(
    session: AuthSession,
    params: {
      readonly enrollmentId: string;
      readonly block: 'MT' | 'FN';
      readonly criteria: Record<string, number | null>;
      readonly observaciones?: string | null;
      readonly expectedVersion: number;
    }
  ): Promise<RemoteAcademicTrackingServiceResult<RemoteDraftSaveResult>> {
    const auth = assertRoleSession(
      session,
      ['DOCENTE'],
      'Acceso denegado: únicamente el docente titular puede guardar borradores de evaluación.'
    );
    if (!auth.ok) return auth;

    if (!Number.isInteger(params.expectedVersion) || params.expectedVersion < 0) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Control de versiones obligatorio: expectedVersion debe ser un entero mayor o igual a 0.',
      };
    }

    const schema = CELEX_DEFAULT_EVALUATION_SCHEMA;
    const summary =
      params.block === 'MT'
        ? evaluateMtCriteria(params.criteria, schema)
        : evaluateFnCriteria(params.criteria, schema);

    if (!summary.valid) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: summary.error || `Valores inválidos en bloque ${params.block}.`,
      };
    }

    const opKey = `draft:${params.enrollmentId}:${params.block}`;
    if (this.inflightKeys.has(opKey)) {
      return {
        ok: false,
        code: 'CONCURRENCY_CONFLICT',
        error: 'Ya existe un guardado de borrador en curso para este alumno.',
      };
    }

    this.inflightKeys.add(opKey);
    try {
      const res = await this.repo.saveTeacherEvaluationDraft(params);
      if (!res.ok) return res;
      this.emitChange();
      return {
        ok: true,
        data: res.data,
        message: `Borrador ${params.block} guardado en servidor (versión ${res.data.evalVersion}).`,
      };
    } finally {
      this.inflightKeys.delete(opKey);
    }
  }

  public async publishTeacherEvaluation(
    session: AuthSession,
    params: {
      readonly enrollmentId: string;
      readonly block: 'MT' | 'FN';
      readonly criteria?: Record<string, number | null>;
      readonly observaciones?: string | null;
      readonly expectedVersion: number;
    }
  ): Promise<RemoteAcademicTrackingServiceResult<RemotePublishEvaluationResult>> {
    const auth = assertRoleSession(
      session,
      ['DOCENTE'],
      'Acceso denegado: únicamente el docente titular puede publicar evaluaciones MT o FN.'
    );
    if (!auth.ok) return auth;

    if (!Number.isInteger(params.expectedVersion) || params.expectedVersion < 0) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Control de versiones obligatorio: expectedVersion debe ser un entero mayor o igual a 0.',
      };
    }

    const opKey = `pub:${params.enrollmentId}:${params.block}`;
    if (this.inflightKeys.has(opKey)) {
      return {
        ok: false,
        code: 'CONCURRENCY_CONFLICT',
        error: 'Ya existe una publicación en curso para este alumno y bloque.',
      };
    }

    this.inflightKeys.add(opKey);
    try {
      let versionToPublish: number = params.expectedVersion;

      // Si el docente modificó celdas en pantalla antes de publicar, sincronizar borrador primero
      if (params.criteria) {
        const schema = CELEX_DEFAULT_EVALUATION_SCHEMA;
        const check =
          params.block === 'MT'
            ? evaluateMtCriteria(params.criteria, schema)
            : evaluateFnCriteria(params.criteria, schema);
        if (!check.valid) {
          return {
            ok: false,
            code: 'VALIDATION_ERROR',
            error: check.error || `Valores inválidos en bloque ${params.block}.`,
          };
        }
        if (check.total === null) {
          return {
            ok: false,
            code: 'VALIDATION_ERROR',
            error: `Todos los criterios obligatorios de ${params.block} deben capturarse antes de publicar (0 es válido; vacío es pendiente).`,
          };
        }

        const draftRes = await this.repo.saveTeacherEvaluationDraft({
          enrollmentId: params.enrollmentId,
          block: params.block,
          criteria: params.criteria,
          observaciones: params.observaciones ?? null,
          expectedVersion: versionToPublish,
        });
        if (!draftRes.ok) return draftRes;
        versionToPublish = draftRes.data.evalVersion;
      }

      const pubRes = await this.repo.publishTeacherEvaluation({
        enrollmentId: params.enrollmentId,
        block: params.block,
        expectedVersion: versionToPublish,
      });
      if (!pubRes.ok) return pubRes;

      this.emitChange();
      const d = pubRes.data;
      const finalSuffix =
        d.calificacionFinalExacta !== null
          ? ` · Calificación final: ${formatExactScore(d.calificacionFinalExacta)}/100 (${d.acreditado ? 'Acreditado' : 'No acreditado'}).`
          : ' (bloqueada contra ediciones posteriores).';
      return {
        ok: true,
        data: d,
        message: `Evaluación ${d.block} publicada (${formatExactScore(d.blockTotal)}/100)${finalSuffix}`,
      };
    } finally {
      this.inflightKeys.delete(opKey);
    }
  }

  // ---------------------------------------------------------------------------
  // ALUMNO: ASISTENCIAS Y CALIFICACIONES PUBLICADAS (SOLO LECTURA)
  // ---------------------------------------------------------------------------
  public async loadStudentAcademicSummary(
    session: AuthSession
  ): Promise<RemoteAcademicTrackingServiceResult<RemoteStudentAcademicSummary>> {
    const auth = assertRoleSession(
      session,
      ['ALUMNO'],
      'Acceso denegado: únicamente el alumno autenticado puede consultar sus propias asistencias y calificaciones.'
    );
    if (!auth.ok) return auth;

    const [attRes, evalRes] = await Promise.all([
      this.repo.getOwnStudentAttendance(),
      this.repo.getOwnStudentPublishedEvaluations(),
    ]);

    if (!attRes.ok) return attRes;
    if (!evalRes.ok) return evalRes;

    const attByEnrMap = new Map<string, RemoteStudentAttendanceRow[]>();
    for (const row of attRes.data) {
      const list = attByEnrMap.get(row.inscripcionId) ?? [];
      list.push(row);
      attByEnrMap.set(row.inscripcionId, list);
    }

    const attendanceByEnrollment: StudentCourseAttendanceSummary[] = Array.from(attByEnrMap.entries()).map(
      ([inscripcionId, sessions]) => {
        const first = sessions[0];
        return {
          inscripcionId,
          folio: first.folio,
          cursoId: first.cursoId,
          cursoNombre: first.cursoNombre,
          idioma: first.idioma,
          nivel: first.nivel,
          grupo: first.grupo,
          semestrePeriodo: first.semestrePeriodo,
          enrollmentEstado: first.enrollmentEstado,
          stats: computeCanonicalAttendanceStats(sessions),
          sessions,
        };
      }
    );

    const completeFinals = evalRes.data
      .filter((e) => (e.estadoEvaluacion === 'ACREDITADO' || e.estadoEvaluacion === 'NO_ACREDITADO') && e.finalScore !== null)
      .map((e) => e.finalScore as number);

    const averageScore =
      completeFinals.length > 0
        ? completeFinals.reduce((acc, v) => acc + v, 0) / completeFinals.length
        : null;

    const evaluatedCount = evalRes.data.filter(
      (e) => e.mtPublicada || e.fnPublicada || e.estadoEvaluacion === 'ACREDITADO' || e.estadoEvaluacion === 'NO_ACREDITADO'
    ).length;
    const accreditedCount = evalRes.data.filter((e) => e.estadoEvaluacion === 'ACREDITADO').length;
    const pendingCount = evalRes.data.filter((e) => e.estadoEvaluacion === 'PENDIENTE').length;

    return {
      ok: true,
      data: {
        attendanceRows: attRes.data,
        attendanceByEnrollment,
        evaluations: evalRes.data,
        indicators: {
          averageScore,
          evaluatedCount,
          accreditedCount,
          pendingCount,
        },
      },
    };
  }

  // ---------------------------------------------------------------------------
  // COORDINACIÓN Y ADMIN: SUPERVISIÓN ACADÉMICA (SOLO LECTURA)
  // ---------------------------------------------------------------------------
  public async loadAcademicSupervision(
    session: AuthSession,
    options?: { readonly eligibleActiveGroupsCount?: number }
  ): Promise<RemoteAcademicTrackingServiceResult<RemoteAcademicSupervisionBundle>> {
    const auth = assertRoleSession(
      session,
      ['COORDINADOR', 'ADMIN'],
      'Acceso denegado: la supervisión académica está reservada exclusivamente a COORDINADOR y ADMIN.'
    );
    if (!auth.ok) return auth;

    const [attRes, evalRes, auditRes] = await Promise.all([
      this.repo.getAttendanceSupervision(null),
      this.repo.getEvaluationsSupervision(null),
      this.repo.getScopedAcademicAudit(60),
    ]);

    if (!attRes.ok) return attRes;
    if (!evalRes.ok) return evalRes;

    const groupMap = new Map<
      string,
      {
        cursoId: string;
        cursoNombre: string;
        grupo: string;
        idioma: string;
        nivel: string;
        semestrePeriodo: string;
        cursoActivo: boolean;
        profesorTitularNombre: string;
        dates: Set<string>;
        rows: RemoteAttendanceSupervisionRow[];
      }
    >();

    for (const r of attRes.data) {
      let bucket = groupMap.get(r.cursoId);
      if (!bucket) {
        bucket = {
          cursoId: r.cursoId,
          cursoNombre: r.cursoNombre,
          grupo: r.grupo,
          idioma: r.idioma,
          nivel: r.nivel,
          semestrePeriodo: r.semestrePeriodo,
          cursoActivo: r.cursoActivo,
          profesorTitularNombre: r.profesorTitularNombre,
          dates: new Set<string>(),
          rows: [],
        };
        groupMap.set(r.cursoId, bucket);
      }
      bucket.dates.add(r.fecha);
      bucket.rows.push(r);
    }

    const byGroup = Array.from(groupMap.values())
      .map((b) => ({
        cursoId: b.cursoId,
        cursoNombre: b.cursoNombre,
        grupo: b.grupo,
        idioma: b.idioma,
        nivel: b.nivel,
        semestrePeriodo: b.semestrePeriodo,
        cursoActivo: b.cursoActivo,
        profesorTitularNombre: b.profesorTitularNombre,
        sessionDates: Array.from(b.dates).sort((a, c) => c.localeCompare(a)),
        stats: computeCanonicalAttendanceStats(b.rows),
        rows: b.rows,
      }))
      .sort((a, b) => a.grupo.localeCompare(b.grupo, 'es-MX'));

    // Calcular cobertura diferenciada del % de presencia
    const activeGroupsWithEnrollments = new Set(
      evalRes.data.filter((e) => e.cursoActivo && (e.enrollmentEstado === 'INSCRITO' || e.enrollmentEstado === 'EN_CURSO')).map((e) => e.cursoId)
    );
    const eligibleGroupsCount =
      options?.eligibleActiveGroupsCount !== undefined
        ? options.eligibleActiveGroupsCount
        : activeGroupsWithEnrollments.size;
    const groupsWithSessionsCount = byGroup.filter((g) => g.cursoActivo && g.sessionDates.length > 0).length;

    const totals = {
      COMPLETA: 0,
      PARCIAL: 0,
      BORRADOR: 0,
      PENDIENTE: 0,
      HISTORICA: 0,
      INCONSISTENTE: 0,
    };
    let accreditedCount = 0;
    let notAccreditedCount = 0;
    for (const row of evalRes.data) {
      totals[row.evalStatus] = (totals[row.evalStatus] ?? 0) + 1;
      if (row.acreditado === true) accreditedCount += 1;
      else if (row.acreditado === false) notAccreditedCount += 1;
    }

    return {
      ok: true,
      data: {
        attendance: {
          rows: attRes.data,
          overallStats: computeCanonicalAttendanceStats(attRes.data),
          coverage: computeAttendanceCoverage(groupsWithSessionsCount, eligibleGroupsCount),
          byGroup,
        },
        evaluations: {
          schema: CELEX_DEFAULT_EVALUATION_SCHEMA,
          rows: evalRes.data,
          totals,
          accreditedCount,
          notAccreditedCount,
        },
        academicAudit: auditRes.ok ? auditRes.data : [],
      },
    };
  }
}

export const remoteAcademicTrackingService = new RemoteAcademicTrackingService();
