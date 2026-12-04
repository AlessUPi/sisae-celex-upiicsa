// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: REGLAS PURAS DEL PORTAL DOCENTE (FASE D)
// ============================================================================

import type {
  AttendanceRecord,
  AttendanceStatus,
  CelexCourse,
  Enrollment,
  EvaluationRecord,
} from '../types';
import {
  CELEX_DEFAULT_EVALUATION_SCHEMA,
  calculateFinalGrade,
  evaluateFnCriteria,
  evaluateMtCriteria,
  validateCriterionScore,
  type EvaluationSchemaConfig,
} from './gradeService';

export type EvaluationBlock = 'MT' | 'FN';

export type ScoreInputParseResult =
  | { status: 'PENDING' }
  | { status: 'VALID'; score: number }
  | { status: 'INVALID'; error: string };

/**
 * Parsea la entrada textual de calificación diferenciando vacío (Pendiente) de 0 (Válido)
 * y validando máximo 2 decimales y el tope del criterio.
 */
export function parseScoreInput(raw: string, maxPoints: number): ScoreInputParseResult {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { status: 'PENDING' };
  }
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return { status: 'INVALID', error: 'Ingresa un número válido.' };
  }
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx >= 0 && trimmed.length - dotIdx - 1 > 2) {
    return { status: 'INVALID', error: 'Se permiten como máximo 2 decimales.' };
  }
  const num = Number(trimmed);
  const check = validateCriterionScore(num, maxPoints);
  if (check.status === 'INVALID') {
    return { status: 'INVALID', error: check.error };
  }
  if (check.status === 'PENDING') {
    return { status: 'PENDING' };
  }
  return { status: 'VALID', score: check.score };
}

/**
 * Construye o actualiza un borrador de evaluación para MT o FN usando exclusivamente
 * criterios del esquema oficial `CELEX_EVAL_2026_V1`.
 */
export function buildDraftEvaluation(
  prev: EvaluationRecord | undefined,
  block: EvaluationBlock,
  values: Record<string, number | null>,
  teacherName: string,
  schema: EvaluationSchemaConfig = CELEX_DEFAULT_EVALUATION_SCHEMA
): { ok: true; evaluation: EvaluationRecord } | { ok: false; error: string } {
  const isBlockPublished =
    block === 'MT'
      ? Boolean(prev?.mtPublished ?? (prev?.mtPublished === undefined && prev?.fnPublished === undefined && prev?.publicada))
      : Boolean(prev?.fnPublished ?? (prev?.mtPublished === undefined && prev?.fnPublished === undefined && prev?.publicada));

  if (isBlockPublished) {
    return {
      ok: false,
      error: `La evaluación ${block} ya fue publicada y no puede modificarse como borrador.`,
    };
  }

  const criteriaConfigs = block === 'MT' ? schema.mtCriteria : schema.fnCriteria;
  const allowedKeys = new Set(criteriaConfigs.map((c) => c.key));

  for (const key of Object.keys(values)) {
    if (!allowedKeys.has(key)) {
      return {
        ok: false,
        error: `Criterio no reconocido para ${block}: ${key}`,
      };
    }
  }

  const normalizedCriteria: Record<string, number | null> = {};
  for (const cfg of criteriaConfigs) {
    const val = values[cfg.key];
    if (val === null || val === undefined) {
      normalizedCriteria[cfg.key] = null;
      continue;
    }
    const check = validateCriterionScore(val, cfg.maxPoints);
    if (check.status === 'INVALID') {
      return { ok: false, error: `${cfg.label}: ${check.error}` };
    }
    normalizedCriteria[cfg.key] = check.status === 'VALID' ? check.score : null;
  }

  const mtPublished = Boolean(prev?.mtPublished);
  const fnPublished = Boolean(prev?.fnPublished);

  const nextEval: EvaluationRecord = {
    schemaId: schema.id,
    schemaVersion: schema.version,
    scaleMax: 100,
    mtCriteria: block === 'MT' ? normalizedCriteria : prev?.mtCriteria,
    fnCriteria: block === 'FN' ? normalizedCriteria : prev?.fnCriteria,
    mtPublished,
    fnPublished,
    mtPublishedAt: prev?.mtPublishedAt,
    fnPublishedAt: prev?.fnPublishedAt,
    primerOrdinario: block === 'MT' ? undefined : (mtPublished ? prev?.primerOrdinario : undefined),
    segundoOrdinario: block === 'FN' ? undefined : (fnPublished ? prev?.segundoOrdinario : undefined),
    calificacionFinal: mtPublished && fnPublished ? prev?.calificacionFinal : undefined,
    acreditado: mtPublished && fnPublished ? prev?.acreditado : undefined,
    publicada: mtPublished && fnPublished,
    oportunidad: prev?.oportunidad ?? 1,
    observacionesDocente: prev?.observacionesDocente,
    fechaEvaluacion: prev?.fechaEvaluacion,
    docenteNombre: teacherName,
  };

  return { ok: true, evaluation: nextEval };
}

/**
 * Valida criterios completos (0 puntos permitido, null no permitido) y publica
 * de forma independiente MT o FN, calculando calificación final cuando ambos están publicados.
 */
export function buildPublishedEvaluation(
  prev: EvaluationRecord | undefined,
  block: EvaluationBlock,
  nowIso: string,
  teacherName: string,
  schema: EvaluationSchemaConfig = CELEX_DEFAULT_EVALUATION_SCHEMA
):
  | {
      ok: true;
      evaluation: EvaluationRecord;
      blockTotal: number;
      finalScore: number | null;
      accredited: boolean | null;
    }
  | { ok: false; error: string } {
  if (block === 'MT' && prev?.mtPublished) {
    return { ok: false, error: 'La evaluación MT ya se encuentra publicada.' };
  }
  if (block === 'FN' && prev?.fnPublished) {
    return { ok: false, error: 'La evaluación FN ya se encuentra publicada.' };
  }

  const rawCriteria = (block === 'MT' ? prev?.mtCriteria : prev?.fnCriteria) ?? {};
  const summary =
    block === 'MT'
      ? evaluateMtCriteria(rawCriteria, schema)
      : evaluateFnCriteria(rawCriteria, schema);

  if (!summary.valid) {
    return { ok: false, error: summary.error || `Evaluación ${block} inválida.` };
  }
  if (summary.total === null) {
    return {
      ok: false,
      error: `Todos los criterios obligatorios de ${block} deben capturarse antes de publicar (0 puntos es válido; vacío es pendiente).`,
    };
  }

  const mtPublished = block === 'MT' ? true : Boolean(prev?.mtPublished);
  const fnPublished = block === 'FN' ? true : Boolean(prev?.fnPublished);
  const mtPublishedAt = block === 'MT' ? nowIso : prev?.mtPublishedAt;
  const fnPublishedAt = block === 'FN' ? nowIso : prev?.fnPublishedAt;

  const primerOrdinario = block === 'MT' ? summary.total : prev?.primerOrdinario;
  const segundoOrdinario = block === 'FN' ? summary.total : prev?.segundoOrdinario;

  let finalScore: number | null = null;
  let accredited: boolean | null = null;

  if (mtPublished && fnPublished) {
    const mtTotal =
      block === 'MT'
        ? summary.total
        : prev?.mtCriteria
        ? evaluateMtCriteria(prev.mtCriteria, schema).total
        : (prev?.primerOrdinario ?? null);
    const fnTotal =
      block === 'FN'
        ? summary.total
        : prev?.fnCriteria
        ? evaluateFnCriteria(prev.fnCriteria, schema).total
        : (prev?.segundoOrdinario ?? null);

    const finalCalc = calculateFinalGrade(mtTotal, fnTotal, schema);
    if (!finalCalc.valid) {
      return { ok: false, error: finalCalc.error };
    }
    finalScore = finalCalc.finalScore;
    accredited = finalCalc.accredited;
  }

  const nextEval: EvaluationRecord = {
    schemaId: schema.id,
    schemaVersion: schema.version,
    scaleMax: 100,
    mtCriteria: prev?.mtCriteria,
    fnCriteria: prev?.fnCriteria,
    mtPublished,
    fnPublished,
    mtPublishedAt,
    fnPublishedAt,
    primerOrdinario,
    segundoOrdinario,
    calificacionFinal: finalScore !== null ? finalScore : undefined,
    acreditado: accredited !== null ? accredited : undefined,
    publicada: mtPublished && fnPublished,
    oportunidad: prev?.oportunidad ?? 1,
    observacionesDocente: prev?.observacionesDocente,
    fechaEvaluacion: nowIso.slice(0, 10),
    docenteNombre: teacherName,
  };

  return {
    ok: true,
    evaluation: nextEval,
    blockTotal: summary.total,
    finalScore,
    accredited,
  };
}

export interface AttendanceStats {
  sesiones: number;
  asistencias: number;
  retardos: number;
  faltas: number;
  porcentaje: number | null;
}

/**
 * Calcula estadísticas de asistencia (`retardo` cuenta como presente en el porcentaje).
 */
export function computeAttendanceStats(records: readonly Pick<AttendanceRecord, 'estado'>[]): AttendanceStats {
  const sesiones = records.length;
  let asistencias = 0;
  let retardos = 0;
  let faltas = 0;

  for (const r of records) {
    if (r.estado === 'ASISTENCIA') asistencias++;
    else if (r.estado === 'RETARDO') retardos++;
    else faltas++;
  }

  const porcentaje = sesiones === 0 ? null : ((asistencias + retardos) / sesiones) * 100;
  return { sesiones, asistencias, retardos, faltas, porcentaje };
}

/**
 * Genera la clave única de asistencia por grupo, inscripción y fecha.
 */
export function attendanceKey(groupId: string, enrollmentId: string, fecha: string): string {
  return `${groupId}|${enrollmentId}|${fecha}`;
}

/**
 * Helper puro de combinación sin duplicados por clave única `id`.
 */
export function upsertAttendanceRecords(
  existing: readonly AttendanceRecord[],
  incoming: readonly AttendanceRecord[]
): { records: AttendanceRecord[]; created: number; updated: number } {
  const result = existing.map((r) => ({ ...r }));
  const idxMap = new Map<string, number>();
  result.forEach((r, idx) => idxMap.set(r.id, idx));

  let created = 0;
  let updated = 0;
  for (const item of incoming) {
    const idx = idxMap.get(item.id);
    if (idx !== undefined) {
      result[idx] = { ...item };
      updated++;
    } else {
      idxMap.set(item.id, result.length);
      result.push({ ...item });
      created++;
    }
  }

  return { records: result, created, updated };
}

export function normalizeWeekdayName(day: string): string {
  return day
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const WEEKDAY_NAMES_NORMALIZED = [
  'domingo',
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'sabado',
];

/**
 * Valida formato `YYYY-MM-DD`, calendario real, fecha no futura y coincidencia opcional
 * con los días de clase asignados al grupo.
 */
export function isValidAttendanceDate(
  fecha: string,
  todayIso: string,
  dias?: readonly string[]
): { valid: true } | { valid: false; error: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
    return { valid: false, error: 'La fecha debe tener formato AAAA-MM-DD.' };
  }
  const [yStr, mStr, dStr] = fecha.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const utc = new Date(Date.UTC(y, m - 1, d));
  if (
    utc.getUTCFullYear() !== y ||
    utc.getUTCMonth() !== m - 1 ||
    utc.getUTCDate() !== d
  ) {
    return { valid: false, error: 'La fecha calendario seleccionada no es válida.' };
  }

  const todayDateOnly = todayIso.slice(0, 10);
  if (fecha > todayDateOnly) {
    return { valid: false, error: 'No se puede registrar asistencia en fechas futuras.' };
  }

  if (dias && dias.length > 0) {
    const weekday = WEEKDAY_NAMES_NORMALIZED[utc.getUTCDay()];
    const allowed = new Set(dias.map(normalizeWeekdayName));
    if (!allowed.has(weekday)) {
      return {
        valid: false,
        error: `La fecha seleccionada no corresponde a los días de clase del grupo (${dias.join(', ')}).`,
      };
    }
  }

  return { valid: true };
}

/**
 * Filtra cursos estrictamente por identificador interno estable `profesorId`.
 */
export function filterTeacherCourses(
  activities: readonly CelexCourse[],
  teacherId: string
): CelexCourse[] {
  if (!teacherId) return [];
  return activities.filter((a) => a.profesorId === teacherId);
}

export interface NextClassOccurrence {
  courseId: string;
  codigoGrupo: string;
  nombre: string;
  salon: string;
  dia: string;
  horaInicio: string;
  horaFin: string;
  fechaIso: string;
  minutesFromNow: number;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

/**
 * Calcula las próximas clases del docente a partir de los días y horas configurados en sus cursos.
 */
export function getNextClasses(
  courses: readonly CelexCourse[],
  now: Date,
  limit: number = 5
): NextClassOccurrence[] {
  const occurrences: NextClassOccurrence[] = [];
  const activeCourses = courses.filter((c) => c.activa);
  const nowMinutesToday = now.getHours() * 60 + now.getMinutes();

  for (let offset = 0; offset < 7; offset++) {
    const candidateDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const dayIdx = candidateDate.getDay();
    const dayNorm = WEEKDAY_NAMES_NORMALIZED[dayIdx];
    const yyyy = candidateDate.getFullYear();
    const mm = String(candidateDate.getMonth() + 1).padStart(2, '0');
    const dd = String(candidateDate.getDate()).padStart(2, '0');
    const fechaIso = `${yyyy}-${mm}-${dd}`;

    for (const c of activeCourses) {
      const matchedDay = c.dias.find((d) => normalizeWeekdayName(d) === dayNorm);
      if (!matchedDay) continue;
      const startMins = toMinutes(c.horaInicio);
      const diffMins = offset * 1440 + (startMins - nowMinutesToday);
      if (diffMins < -60) continue; // Clase ya transcurrida hace más de 1 hora
      occurrences.push({
        courseId: c.id,
        codigoGrupo: c.codigoGrupo || c.subnivel || c.id,
        nombre: c.nombre,
        salon: c.salonOEspacio,
        dia: matchedDay,
        horaInicio: c.horaInicio,
        horaFin: c.horaFin,
        fechaIso,
        minutesFromNow: diffMins,
      });
    }
  }

  occurrences.sort((a, b) => a.minutesFromNow - b.minutesFromNow);
  return occurrences.slice(0, limit);
}

/**
 * Determina la última fecha válida de clase (<= hoy) para precargar asistencia.
 */
export function findLatestValidClassDate(today: Date, dias: readonly string[]): string {
  const allowed = new Set(dias.map(normalizeWeekdayName));
  for (let offset = 0; offset < 14; offset++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
    const dayNorm = WEEKDAY_NAMES_NORMALIZED[d.getDay()];
    if (allowed.size === 0 || allowed.has(dayNorm)) {
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    }
  }
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const dd = String(today.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export type AttendanceStatusType = AttendanceStatus;

export interface EnrollmentEvaluationFlags {
  mtPublished: boolean;
  fnPublished: boolean;
  mtTotal: number | null;
  fnTotal: number | null;
  finalScore: number | null;
  accredited: boolean | null;
  legacyOnly: boolean;
  hasAnyDraftScore: boolean;
}

/**
 * Resuelve de manera pura y determinista los indicadores MT/FN, calificación final
 * y banderas de publicación de una inscripción bajo el esquema oficial CELEX.
 */
export function resolveEnrollmentEvaluationFlags(
  enrollment: Enrollment,
  schema: EvaluationSchemaConfig = CELEX_DEFAULT_EVALUATION_SCHEMA
): EnrollmentEvaluationFlags {
  const ev = enrollment.evaluacion;
  if (!ev) {
    return {
      mtPublished: false,
      fnPublished: false,
      mtTotal: null,
      fnTotal: null,
      finalScore: null,
      accredited: null,
      legacyOnly: false,
      hasAnyDraftScore: false,
    };
  }

  const legacyOnly = Boolean(ev.publicada) && !ev.mtCriteria && !ev.fnCriteria;
  const hasIndividual = ev.mtPublished !== undefined || ev.fnPublished !== undefined;
  const mtPublished = hasIndividual ? Boolean(ev.mtPublished) : Boolean(ev.publicada);
  const fnPublished = hasIndividual ? Boolean(ev.fnPublished) : Boolean(ev.publicada);

  const mtTotal = ev.mtCriteria
    ? evaluateMtCriteria(ev.mtCriteria, schema).total
    : mtPublished && ev.primerOrdinario !== undefined
    ? ev.primerOrdinario
    : null;

  const fnTotal = ev.fnCriteria
    ? evaluateFnCriteria(ev.fnCriteria, schema).total
    : fnPublished && ev.segundoOrdinario !== undefined
    ? ev.segundoOrdinario
    : null;

  let finalScore: number | null = null;
  let accredited: boolean | null = null;
  if (legacyOnly && ev.calificacionFinal !== undefined) {
    finalScore = ev.calificacionFinal;
    accredited = ev.acreditado ?? finalScore >= schema.passingScore;
  } else if (mtPublished && fnPublished && mtTotal !== null && fnTotal !== null) {
    finalScore = mtTotal * schema.mtWeight + fnTotal * schema.fnWeight;
    accredited = finalScore >= schema.passingScore;
  }

  const mtHasSome =
    ev.mtCriteria !== undefined &&
    Object.values(ev.mtCriteria).some((v) => typeof v === 'number');
  const fnHasSome =
    ev.fnCriteria !== undefined &&
    Object.values(ev.fnCriteria).some((v) => typeof v === 'number');

  return {
    mtPublished,
    fnPublished,
    mtTotal,
    fnTotal,
    finalScore,
    accredited,
    legacyOnly,
    hasAnyDraftScore: (!mtPublished && mtHasSome) || (!fnPublished && fnHasSome),
  };
}
