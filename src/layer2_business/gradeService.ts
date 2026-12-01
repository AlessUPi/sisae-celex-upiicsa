// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: LÓGICA DE NEGOCIO - CALIFICACIONES Y ESQUEMAS (GRADE SERVICE)
// ============================================================================

import { dbRepository } from '../layer3_data/dbRepository';
import { enrollmentService } from './enrollmentService';
import type {
  CelexCourse,
  CourseLevel,
  Enrollment,
  EvaluationRecord,
  LanguageCategory
} from '../types';

export interface EvaluationCriterionConfig {
  key: string;
  label: string;
  block: 'PRIMER_DEPARTAMENTAL' | 'EVALUACION_CONTINUA_MT' | 'SEGUNDO_DEPARTAMENTAL' | 'EVIDENCIAS_TI' | 'EVALUACION_CONTINUA_FN';
  academicCode?: 'W' | 'MT' | 'TI' | 'FN';
  maxPoints: number;
  required: boolean;
}

export interface EvaluationSchemaConfig {
  id: string;
  version: string;
  name: string;
  supportedLanguages: LanguageCategory[];
  supportedLevels: CourseLevel[];
  passingScore: number;
  mtWeight: number;
  fnWeight: number;
  roundingRuleNote: string;
  mtCriteria: EvaluationCriterionConfig[];
  fnCriteria: EvaluationCriterionConfig[];
}

export const CELEX_DEFAULT_EVALUATION_SCHEMA: EvaluationSchemaConfig = {
  id: 'CELEX_EVAL_2026_V1',
  version: '1.0.0',
  name: 'Esquema Académico CELEX UPIICSA (MT 50% + FN 50%)',
  supportedLanguages: ['Inglés', 'Francés', 'Italiano', 'Alemán'],
  supportedLevels: ['Básico', 'Intermedio', 'Avanzado', 'Certificación'],
  passingScore: 80,
  mtWeight: 0.5,
  fnWeight: 0.5,
  roundingRuleNote: 'Reglas de redondeo institucional pendientes de confirmación; se evalúa con el valor exacto calculado.',
  mtCriteria: [
    {
      key: 'mt_uso_idioma',
      label: 'Uso del idioma',
      block: 'PRIMER_DEPARTAMENTAL',
      academicCode: 'MT',
      maxPoints: 40,
      required: true
    },
    {
      key: 'mt_recepcion_auditiva',
      label: 'Recepción auditiva',
      block: 'PRIMER_DEPARTAMENTAL',
      academicCode: 'MT',
      maxPoints: 20,
      required: true
    },
    {
      key: 'mt_recepcion_escrita',
      label: 'Recepción escrita',
      block: 'PRIMER_DEPARTAMENTAL',
      academicCode: 'MT',
      maxPoints: 20,
      required: true
    },
    {
      key: 'mt_ti_actividades',
      label: 'Primeras actividades del ciclo de la tarea integradora',
      block: 'EVALUACION_CONTINUA_MT',
      maxPoints: 10,
      required: true
    },
    {
      key: 'mt_writing',
      label: 'Writing o producción escrita',
      block: 'EVALUACION_CONTINUA_MT',
      academicCode: 'W',
      maxPoints: 10,
      required: true
    }
  ],
  fnCriteria: [
    {
      key: 'fn_uso_idioma',
      label: 'Uso del idioma',
      block: 'SEGUNDO_DEPARTAMENTAL',
      academicCode: 'FN',
      maxPoints: 40,
      required: true
    },
    {
      key: 'fn_recepcion_auditiva',
      label: 'Recepción auditiva',
      block: 'SEGUNDO_DEPARTAMENTAL',
      academicCode: 'FN',
      maxPoints: 10,
      required: true
    },
    {
      key: 'fn_proyecto_lectura',
      label: 'Proyecto de lectura',
      block: 'SEGUNDO_DEPARTAMENTAL',
      academicCode: 'FN',
      maxPoints: 10,
      required: true
    },
    {
      key: 'fn_ti_escrita',
      label: 'Evidencia final escrita',
      block: 'EVIDENCIAS_TI',
      academicCode: 'TI',
      maxPoints: 10,
      required: true
    },
    {
      key: 'fn_ti_oral',
      label: 'Evidencia final oral',
      block: 'EVIDENCIAS_TI',
      academicCode: 'TI',
      maxPoints: 10,
      required: true
    },
    {
      key: 'fn_ti_etapas_restantes',
      label: 'Etapas restantes de la tarea integradora',
      block: 'EVALUACION_CONTINUA_FN',
      maxPoints: 20,
      required: true
    }
  ]
};

export const EVALUATION_SCHEMAS_BY_KEY: Record<string, EvaluationSchemaConfig> = {
  [`${CELEX_DEFAULT_EVALUATION_SCHEMA.id}@${CELEX_DEFAULT_EVALUATION_SCHEMA.version}`]:
    CELEX_DEFAULT_EVALUATION_SCHEMA
};

export type EvaluationConceptualStatus =
  | 'PENDIENTE_EVALUACION'
  | 'MT_PUBLICADA'
  | 'FN_PUBLICADA'
  | 'EVALUACION_COMPLETA'
  | 'ACREDITADO'
  | 'NO_ACREDITADO'
  | 'INCONSISTENTE';

export interface CriterionEvaluationItem {
  config: EvaluationCriterionConfig;
  score: number | null;
}

export interface DepartmentalEvaluationSummary {
  published: boolean;
  publishedAt?: string;
  valid: boolean;
  criteriaAvailable: boolean;
  total: number | null;
  maxPoints: number;
  subtotals: {
    departamental: number | null;
    departamentalMax: number;
    continua: number | null;
    continuaMax: number;
    evidenciasTi?: number | null;
    evidenciasTiMax?: number;
  };
  criteria: CriterionEvaluationItem[];
  error?: string;
}

export interface StudentGradeItem {
  enrollment: Enrollment;
  course?: CelexCourse;
  schema: EvaluationSchemaConfig;
  status: EvaluationConceptualStatus;
  mt: DepartmentalEvaluationSummary;
  fn: DepartmentalEvaluationSummary;
  finalScore: number | null;
  accredited: boolean | null;
  nextLevelText: string;
  inconsistencyReason?: string;
}

export interface StudentGradeIndicators {
  averageScore: number | null;
  evaluatedCount: number;
  accreditedCount: number;
  pendingCount: number;
}

/**
 * Valida la integridad de un esquema de evaluación (ponderaciones, máximos y unicidad).
 */
export function validateEvaluationSchema(
  schema: EvaluationSchemaConfig
): { valid: true } | { valid: false; error: string } {
  if (!schema || !schema.id || !schema.version) {
    return { valid: false, error: 'El esquema de evaluación carece de identificador o versión.' };
  }

  const weightSum = schema.mtWeight + schema.fnWeight;
  if (!Number.isFinite(weightSum) || Math.abs(weightSum - 1) > 1e-6) {
    return {
      valid: false,
      error: `Las ponderaciones del esquema ${schema.id} no suman 100% (${weightSum * 100}%).`
    };
  }

  if (schema.passingScore < 0 || schema.passingScore > 100 || !Number.isFinite(schema.passingScore)) {
    return { valid: false, error: 'La calificación mínima aprobatoria del esquema es inválida.' };
  }

  const seenKeys = new Set<string>();
  const validateList = (list: EvaluationCriterionConfig[], expectedSum: number, label: string) => {
    let sum = 0;
    for (const c of list) {
      if (!c.key || seenKeys.has(c.key)) {
        return `Criterio duplicado o sin clave en ${label}: ${c.key}`;
      }
      seenKeys.add(c.key);
      if (!Number.isFinite(c.maxPoints) || c.maxPoints <= 0) {
        return `Puntaje máximo inválido en ${c.key}.`;
      }
      sum += c.maxPoints;
    }
    if (Math.abs(sum - expectedSum) > 1e-6) {
      return `Los criterios de ${label} suman ${sum} en lugar de ${expectedSum} puntos.`;
    }
    return null;
  };

  const mtErr = validateList(schema.mtCriteria, 100, 'MT');
  if (mtErr) return { valid: false, error: mtErr };

  const fnErr = validateList(schema.fnCriteria, 100, 'FN');
  if (fnErr) return { valid: false, error: fnErr };

  return { valid: true };
}

/**
 * Valida un puntaje individual distinguiendo estrictamente 0 puntos (válido) de null/undefined/NaN (pendiente o inválido).
 */
export function validateCriterionScore(
  value: unknown,
  maxPoints: number
): { status: 'VALID'; score: number } | { status: 'PENDING' } | { status: 'INVALID'; error: string } {
  if (value === null || value === undefined) {
    return { status: 'PENDING' };
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { status: 'INVALID', error: 'El valor de calificación no es numérico finito.' };
  }
  if (value < 0) {
    return { status: 'INVALID', error: `Calificación negativa no permitida (${value}).` };
  }
  if (value > maxPoints) {
    return { status: 'INVALID', error: `Calificación (${value}) supera el máximo permitido (${maxPoints}).` };
  }
  return { status: 'VALID', score: value };
}

/**
 * Evalúa el bloque MT (100 pts) a partir de criterios capturados.
 */
export function evaluateMtCriteria(
  values: Record<string, number | null | undefined>,
  schema: EvaluationSchemaConfig = CELEX_DEFAULT_EVALUATION_SCHEMA
): Omit<DepartmentalEvaluationSummary, 'published' | 'publishedAt'> {
  const schemaCheck = validateEvaluationSchema(schema);
  if (!schemaCheck.valid) {
    return {
      valid: false,
      criteriaAvailable: false,
      total: null,
      maxPoints: 100,
      subtotals: { departamental: null, departamentalMax: 80, continua: null, continuaMax: 20 },
      criteria: [],
      error: schemaCheck.error
    };
  }

  let depSum = 0;
  let contSum = 0;
  let hasPendingRequired = false;
  const items: CriterionEvaluationItem[] = [];

  for (const cfg of schema.mtCriteria) {
    const res = validateCriterionScore(values[cfg.key], cfg.maxPoints);
    if (res.status === 'INVALID') {
      return {
        valid: false,
        criteriaAvailable: true,
        total: null,
        maxPoints: 100,
        subtotals: { departamental: null, departamentalMax: 80, continua: null, continuaMax: 20 },
        criteria: items,
        error: `${cfg.label}: ${res.error}`
      };
    }
    if (res.status === 'PENDING') {
      if (cfg.required) hasPendingRequired = true;
      items.push({ config: cfg, score: null });
      continue;
    }

    items.push({ config: cfg, score: res.score });
    if (cfg.block === 'PRIMER_DEPARTAMENTAL') {
      depSum += res.score;
    } else {
      contSum += res.score;
    }
  }

  if (hasPendingRequired) {
    return {
      valid: true,
      criteriaAvailable: true,
      total: null,
      maxPoints: 100,
      subtotals: { departamental: null, departamentalMax: 80, continua: null, continuaMax: 20 },
      criteria: items
    };
  }

  return {
    valid: true,
    criteriaAvailable: true,
    total: depSum + contSum,
    maxPoints: 100,
    subtotals: {
      departamental: depSum,
      departamentalMax: 80,
      continua: contSum,
      continuaMax: 20
    },
    criteria: items
  };
}

/**
 * Evalúa el bloque FN (100 pts) a partir de criterios capturados.
 */
export function evaluateFnCriteria(
  values: Record<string, number | null | undefined>,
  schema: EvaluationSchemaConfig = CELEX_DEFAULT_EVALUATION_SCHEMA
): Omit<DepartmentalEvaluationSummary, 'published' | 'publishedAt'> {
  const schemaCheck = validateEvaluationSchema(schema);
  if (!schemaCheck.valid) {
    return {
      valid: false,
      criteriaAvailable: false,
      total: null,
      maxPoints: 100,
      subtotals: {
        departamental: null,
        departamentalMax: 60,
        evidenciasTi: null,
        evidenciasTiMax: 20,
        continua: null,
        continuaMax: 20
      },
      criteria: [],
      error: schemaCheck.error
    };
  }

  let depSum = 0;
  let evTiSum = 0;
  let contSum = 0;
  let hasPendingRequired = false;
  const items: CriterionEvaluationItem[] = [];

  for (const cfg of schema.fnCriteria) {
    const res = validateCriterionScore(values[cfg.key], cfg.maxPoints);
    if (res.status === 'INVALID') {
      return {
        valid: false,
        criteriaAvailable: true,
        total: null,
        maxPoints: 100,
        subtotals: {
          departamental: null,
          departamentalMax: 60,
          evidenciasTi: null,
          evidenciasTiMax: 20,
          continua: null,
          continuaMax: 20
        },
        criteria: items,
        error: `${cfg.label}: ${res.error}`
      };
    }
    if (res.status === 'PENDING') {
      if (cfg.required) hasPendingRequired = true;
      items.push({ config: cfg, score: null });
      continue;
    }

    items.push({ config: cfg, score: res.score });
    if (cfg.block === 'SEGUNDO_DEPARTAMENTAL') {
      depSum += res.score;
    } else if (cfg.block === 'EVIDENCIAS_TI') {
      evTiSum += res.score;
    } else {
      contSum += res.score;
    }
  }

  if (hasPendingRequired) {
    return {
      valid: true,
      criteriaAvailable: true,
      total: null,
      maxPoints: 100,
      subtotals: {
        departamental: null,
        departamentalMax: 60,
        evidenciasTi: null,
        evidenciasTiMax: 20,
        continua: null,
        continuaMax: 20
      },
      criteria: items
    };
  }

  return {
    valid: true,
    criteriaAvailable: true,
    total: depSum + evTiSum + contSum,
    maxPoints: 100,
    subtotals: {
      departamental: depSum,
      departamentalMax: 60,
      evidenciasTi: evTiSum,
      evidenciasTiMax: 20,
      continua: contSum,
      continuaMax: 20
    },
    criteria: items
  };
}

/**
 * Calcula la calificación final: (MT * mtWeight) + (FN * fnWeight) sin redondeo entero previo.
 */
export function calculateFinalGrade(
  mtTotal: number | null | undefined,
  fnTotal: number | null | undefined,
  schema: EvaluationSchemaConfig = CELEX_DEFAULT_EVALUATION_SCHEMA
): { valid: true; finalScore: number; accredited: boolean } | { valid: false; error: string } {
  const schemaCheck = validateEvaluationSchema(schema);
  if (!schemaCheck.valid) {
    return { valid: false, error: schemaCheck.error };
  }

  const mtRes = validateCriterionScore(mtTotal, 100);
  const fnRes = validateCriterionScore(fnTotal, 100);

  if (mtRes.status !== 'VALID' || fnRes.status !== 'VALID') {
    return { valid: false, error: 'Se requieren evaluaciones MT y FN válidas y publicadas.' };
  }

  const finalScore = mtRes.score * schema.mtWeight + fnRes.score * schema.fnWeight;
  const accredited = finalScore >= schema.passingScore;

  return { valid: true, finalScore, accredited };
}

class GradeService {
  public resolveSchema(evaluation?: EvaluationRecord): EvaluationSchemaConfig {
    if (evaluation?.schemaId && evaluation?.schemaVersion) {
      const key = `${evaluation.schemaId}@${evaluation.schemaVersion}`;
      if (EVALUATION_SCHEMAS_BY_KEY[key]) {
        return EVALUATION_SCHEMAS_BY_KEY[key];
      }
    }
    return CELEX_DEFAULT_EVALUATION_SCHEMA;
  }

  public resolveNextLevel(
    course: CelexCourse | undefined,
    accredited: boolean | null,
    allActivities: CelexCourse[]
  ): string {
    if (accredited === false) {
      return 'No cumple el requisito de calificación mínima (80) para avanzar de nivel.';
    }
    if (accredited !== true || !course) {
      return 'Nivel siguiente no disponible';
    }

    // Secuencia explícita en el catálogo para el mismo idioma y modalidad
    const sameLanguageCourses = allActivities
      .filter((c) => c.idioma === course.idioma)
      .sort((a, b) => a.id.localeCompare(b.id, 'es-MX'));

    const sublevelOrder = ['BAS-01', 'BAS-02', 'BAS-03', 'BAS-04', 'BAS-05', 'INT-01', 'INT-02', 'INT-03', 'INT-04', 'INT-05', 'AVZ-01', 'AVZ-02', 'AVZ-03', 'AVZ-04', 'AVZ-05'];
    const currentIdx = sublevelOrder.indexOf(course.subnivel);
    if (currentIdx === -1 || currentIdx === sublevelOrder.length - 1) {
      return 'Nivel siguiente no disponible';
    }

    const nextSublevel = sublevelOrder[currentIdx + 1];
    const nextCourse = sameLanguageCourses.find((c) => c.subnivel === nextSublevel);
    if (!nextCourse) {
      return 'Nivel siguiente no disponible';
    }

    return `${nextCourse.nombre} (${nextCourse.subnivel})`;
  }

  public resolveEnrollmentGrade(
    enrollment: Enrollment,
    course: CelexCourse | undefined,
    allActivities: CelexCourse[]
  ): StudentGradeItem {
    const ev = enrollment.evaluacion;
    const schema = this.resolveSchema(ev);

    const emptyMt: DepartmentalEvaluationSummary = {
      published: false,
      valid: true,
      criteriaAvailable: false,
      total: null,
      maxPoints: 100,
      subtotals: { departamental: null, departamentalMax: 80, continua: null, continuaMax: 20 },
      criteria: []
    };

    const emptyFn: DepartmentalEvaluationSummary = {
      published: false,
      valid: true,
      criteriaAvailable: false,
      total: null,
      maxPoints: 100,
      subtotals: {
        departamental: null,
        departamentalMax: 60,
        evidenciasTi: null,
        evidenciasTiMax: 20,
        continua: null,
        continuaMax: 20
      },
      criteria: []
    };

    // Si no hay registro de evaluación o ninguna evaluación fue publicada al alumno
    if (!ev || (!ev.publicada && !ev.mtPublished && !ev.fnPublished)) {
      return {
        enrollment,
        course,
        schema,
        status: 'PENDIENTE_EVALUACION',
        mt: emptyMt,
        fn: emptyFn,
        finalScore: null,
        accredited: null,
        nextLevelText: 'Nivel siguiente no disponible'
      };
    }

    const isMtPublished = Boolean(ev.mtPublished || ev.publicada);
    const isFnPublished = Boolean(ev.fnPublished || ev.publicada);

    let mtSummary: DepartmentalEvaluationSummary = emptyMt;
    if (isMtPublished) {
      if (ev.mtCriteria) {
        const res = evaluateMtCriteria(ev.mtCriteria, schema);
        mtSummary = { ...res, published: true, publishedAt: ev.mtPublishedAt };
      } else {
        const aggCheck = validateCriterionScore(ev.primerOrdinario, 100);
        if (aggCheck.status === 'INVALID') {
          mtSummary = { ...emptyMt, published: true, valid: false, error: aggCheck.error };
        } else {
          mtSummary = {
            ...emptyMt,
            published: true,
            publishedAt: ev.mtPublishedAt,
            total: aggCheck.status === 'VALID' ? aggCheck.score : null
          };
        }
      }
    }

    let fnSummary: DepartmentalEvaluationSummary = emptyFn;
    if (isFnPublished) {
      if (ev.fnCriteria) {
        const res = evaluateFnCriteria(ev.fnCriteria, schema);
        fnSummary = { ...res, published: true, publishedAt: ev.fnPublishedAt };
      } else {
        const aggCheck = validateCriterionScore(ev.segundoOrdinario, 100);
        if (aggCheck.status === 'INVALID') {
          fnSummary = { ...emptyFn, published: true, valid: false, error: aggCheck.error };
        } else {
          fnSummary = {
            ...emptyFn,
            published: true,
            publishedAt: ev.fnPublishedAt,
            total: aggCheck.status === 'VALID' ? aggCheck.score : null
          };
        }
      }
    }

    if (!mtSummary.valid || !fnSummary.valid) {
      return {
        enrollment,
        course,
        schema,
        status: 'INCONSISTENTE',
        mt: mtSummary,
        fn: fnSummary,
        finalScore: null,
        accredited: null,
        nextLevelText: 'Nivel siguiente no disponible',
        inconsistencyReason: mtSummary.error || fnSummary.error || 'Datos de evaluación inconsistentes.'
      };
    }

    if (mtSummary.published && mtSummary.total !== null && fnSummary.published && fnSummary.total !== null) {
      const finalCalc = calculateFinalGrade(mtSummary.total, fnSummary.total, schema);
      if (!finalCalc.valid) {
        return {
          enrollment,
          course,
          schema,
          status: 'INCONSISTENTE',
          mt: mtSummary,
          fn: fnSummary,
          finalScore: null,
          accredited: null,
          nextLevelText: 'Nivel siguiente no disponible',
          inconsistencyReason: finalCalc.error
        };
      }

      return {
        enrollment,
        course,
        schema,
        status: finalCalc.accredited ? 'ACREDITADO' : 'NO_ACREDITADO',
        mt: mtSummary,
        fn: fnSummary,
        finalScore: finalCalc.finalScore,
        accredited: finalCalc.accredited,
        nextLevelText: this.resolveNextLevel(course, finalCalc.accredited, allActivities)
      };
    }

    if (mtSummary.published && mtSummary.total !== null) {
      return {
        enrollment,
        course,
        schema,
        status: 'MT_PUBLICADA',
        mt: mtSummary,
        fn: fnSummary,
        finalScore: null,
        accredited: null,
        nextLevelText: 'Nivel siguiente no disponible'
      };
    }

    if (fnSummary.published && fnSummary.total !== null) {
      return {
        enrollment,
        course,
        schema,
        status: 'FN_PUBLICADA',
        mt: mtSummary,
        fn: fnSummary,
        finalScore: null,
        accredited: null,
        nextLevelText: 'Nivel siguiente no disponible'
      };
    }

    return {
      enrollment,
      course,
      schema,
      status: 'PENDIENTE_EVALUACION',
      mt: mtSummary,
      fn: fnSummary,
      finalScore: null,
      accredited: null,
      nextLevelText: 'Nivel siguiente no disponible'
    };
  }

  public getGradesForAuthenticatedStudent(): StudentGradeItem[] {
    const enrollments = enrollmentService.getEnrollmentsForAuthenticatedStudent();
    if (enrollments.length === 0) return [];
    const activities = dbRepository.getActivities();

    return enrollments
      .filter((enr) => enr.estado !== 'CANCELADO')
      .map((enr) => {
        const course = activities.find((a) => a.id === enr.actividadId);
        return this.resolveEnrollmentGrade(enr, course, activities);
      });
  }

  public getStudentGradeDetail(enrollmentId: string): {
    authorized: boolean;
    item?: StudentGradeItem;
    error?: string;
  } {
    const ownership = enrollmentService.getStudentEnrollmentDetail(enrollmentId);
    if (!ownership.authorized || !ownership.detail) {
      return {
        authorized: false,
        error: ownership.error || 'No tienes autorización para consultar esta calificación.'
      };
    }

    if (ownership.detail.enrollment.estado === 'CANCELADO') {
      return {
        authorized: false,
        error: 'Las inscripciones canceladas no forman parte del tablero de calificaciones vigentes.'
      };
    }

    const activities = dbRepository.getActivities();
    const item = this.resolveEnrollmentGrade(
      ownership.detail.enrollment,
      ownership.detail.course,
      activities
    );

    return { authorized: true, item };
  }

  public computeIndicators(items: StudentGradeItem[]): StudentGradeIndicators {
    const evaluated = items.filter(
      (i) => i.finalScore !== null && (i.status === 'ACREDITADO' || i.status === 'NO_ACREDITADO' || i.status === 'EVALUACION_COMPLETA')
    );
    const accredited = evaluated.filter((i) => i.accredited === true);
    const pending = items.filter((i) => i.finalScore === null);

    const averageScore =
      evaluated.length > 0
        ? evaluated.reduce((sum, i) => sum + (i.finalScore || 0), 0) / evaluated.length
        : null;

    return {
      averageScore,
      evaluatedCount: evaluated.length,
      accreditedCount: accredited.length,
      pendingCount: pending.length
    };
  }
}

export const gradeService = new GradeService();
