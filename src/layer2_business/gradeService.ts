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
  block:
    | 'PRIMER_DEPARTAMENTAL'
    | 'EVALUACION_CONTINUA_MT'
    | 'SEGUNDO_DEPARTAMENTAL'
    | 'EVIDENCIAS_TI'
    | 'EVALUACION_CONTINUA_FN';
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
  roundingRuleNote:
    'Reglas de redondeo institucional pendientes de confirmación; se evalúa con el valor exacto calculado.',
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

/**
 * Secuencias académicas configurables por idioma y plan (14.4).
 * Si un idioma o plan no tiene secuencia verificable, no se asume un nivel siguiente.
 */
export const DEFAULT_ACADEMIC_PLAN_ID = 'CELEX_GENERAL_2026';

export const ACADEMIC_LEVEL_SEQUENCES: Partial<Record<LanguageCategory, string[]>> = {
  Inglés: [
    'BAS-01', 'BAS-02', 'BAS-03', 'BAS-04', 'BAS-05',
    'INT-01', 'INT-02', 'INT-03', 'INT-04', 'INT-05',
    'AVZ-01', 'AVZ-02', 'AVZ-03', 'AVZ-04', 'AVZ-05'
  ],
  Francés: [
    'BAS-01', 'BAS-02', 'BAS-03', 'BAS-04', 'BAS-05',
    'INT-01', 'INT-02', 'INT-03', 'INT-04', 'INT-05'
  ],
  Alemán: [
    'BAS-01', 'BAS-02', 'BAS-03', 'BAS-04', 'BAS-05',
    'INT-01', 'INT-02', 'INT-03', 'INT-04', 'INT-05'
  ],
  Italiano: [
    'BAS-01', 'BAS-02', 'BAS-03', 'BAS-04', 'BAS-05',
    'INT-01', 'INT-02', 'INT-03', 'INT-04', 'INT-05'
  ]
};

export const ACADEMIC_PLAN_SEQUENCES: Record<string, Partial<Record<LanguageCategory, string[]>>> = {
  [DEFAULT_ACADEMIC_PLAN_ID]: ACADEMIC_LEVEL_SEQUENCES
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
  schemaFound: boolean;
  requestedSchemaRef?: string;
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

const sumBlockMax = (
  criteria: EvaluationCriterionConfig[],
  block: EvaluationCriterionConfig['block']
): number => criteria.filter((c) => c.block === block).reduce((s, c) => s + c.maxPoints, 0);

const MT_ALLOWED_BLOCKS = new Set<EvaluationCriterionConfig['block']>([
  'PRIMER_DEPARTAMENTAL',
  'EVALUACION_CONTINUA_MT'
]);

const FN_ALLOWED_BLOCKS = new Set<EvaluationCriterionConfig['block']>([
  'SEGUNDO_DEPARTAMENTAL',
  'EVIDENCIAS_TI',
  'EVALUACION_CONTINUA_FN'
]);

/**
 * Valida la integridad de un esquema de evaluación (ponderaciones, máximos, bloques y unicidad).
 */
export function validateEvaluationSchema(
  schema: EvaluationSchemaConfig
): { valid: true } | { valid: false; error: string } {
  if (!schema || !schema.id || !schema.version) {
    return { valid: false, error: 'El esquema de evaluación carece de identificador o versión.' };
  }

  // 14.2 Validar individualmente cada ponderación (finita, >= 0 y <= 1, sin negativos ni > 100%)
  if (
    typeof schema.mtWeight !== 'number' ||
    !Number.isFinite(schema.mtWeight) ||
    schema.mtWeight < 0 ||
    schema.mtWeight > 1 ||
    typeof schema.fnWeight !== 'number' ||
    !Number.isFinite(schema.fnWeight) ||
    schema.fnWeight < 0 ||
    schema.fnWeight > 1
  ) {
    return {
      valid: false,
      error: `Las ponderaciones individuales del esquema ${schema.id} deben encontrarse entre 0% y 100%.`
    };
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
  const validateList = (
    list: EvaluationCriterionConfig[],
    allowedBlocks: Set<EvaluationCriterionConfig['block']>,
    expectedSum: number,
    label: string
  ) => {
    let sum = 0;
    for (const c of list) {
      if (!c.key || seenKeys.has(c.key)) {
        return `Criterio duplicado o sin clave en ${label}: ${c.key}`;
      }
      seenKeys.add(c.key);
      if (!allowedBlocks.has(c.block)) {
        return `Bloque académico incompatible (${c.block}) en ${label}.`;
      }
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

  const mtErr = validateList(schema.mtCriteria, MT_ALLOWED_BLOCKS, 100, 'MT');
  if (mtErr) return { valid: false, error: mtErr };

  const fnErr = validateList(schema.fnCriteria, FN_ALLOWED_BLOCKS, 100, 'FN');
  if (fnErr) return { valid: false, error: fnErr };

  return { valid: true };
}

/**
 * Valida un puntaje individual distinguiendo estrictamente 0 puntos (válido) de null/undefined/NaN.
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
 * Evalúa el bloque MT derivando máximos y subtotales directamente desde el esquema (11.4).
 */
export function evaluateMtCriteria(
  values: Record<string, number | null | undefined>,
  schema: EvaluationSchemaConfig = CELEX_DEFAULT_EVALUATION_SCHEMA
): Omit<DepartmentalEvaluationSummary, 'published' | 'publishedAt'> {
  const depMax = sumBlockMax(schema.mtCriteria, 'PRIMER_DEPARTAMENTAL');
  const contMax = sumBlockMax(schema.mtCriteria, 'EVALUACION_CONTINUA_MT');
  const totalMax = depMax + contMax;

  const schemaCheck = validateEvaluationSchema(schema);
  if (!schemaCheck.valid) {
    return {
      valid: false,
      criteriaAvailable: false,
      total: null,
      maxPoints: totalMax,
      subtotals: { departamental: null, departamentalMax: depMax, continua: null, continuaMax: contMax },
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
        maxPoints: totalMax,
        subtotals: { departamental: null, departamentalMax: depMax, continua: null, continuaMax: contMax },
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
      maxPoints: totalMax,
      subtotals: { departamental: null, departamentalMax: depMax, continua: null, continuaMax: contMax },
      criteria: items
    };
  }

  return {
    valid: true,
    criteriaAvailable: true,
    total: depSum + contSum,
    maxPoints: totalMax,
    subtotals: {
      departamental: depSum,
      departamentalMax: depMax,
      continua: contSum,
      continuaMax: contMax
    },
    criteria: items
  };
}

/**
 * Evalúa el bloque FN derivando máximos y subtotales directamente desde el esquema (11.4).
 */
export function evaluateFnCriteria(
  values: Record<string, number | null | undefined>,
  schema: EvaluationSchemaConfig = CELEX_DEFAULT_EVALUATION_SCHEMA
): Omit<DepartmentalEvaluationSummary, 'published' | 'publishedAt'> {
  const depMax = sumBlockMax(schema.fnCriteria, 'SEGUNDO_DEPARTAMENTAL');
  const evTiMax = sumBlockMax(schema.fnCriteria, 'EVIDENCIAS_TI');
  const contMax = sumBlockMax(schema.fnCriteria, 'EVALUACION_CONTINUA_FN');
  const totalMax = depMax + evTiMax + contMax;

  const schemaCheck = validateEvaluationSchema(schema);
  if (!schemaCheck.valid) {
    return {
      valid: false,
      criteriaAvailable: false,
      total: null,
      maxPoints: totalMax,
      subtotals: {
        departamental: null,
        departamentalMax: depMax,
        evidenciasTi: null,
        evidenciasTiMax: evTiMax,
        continua: null,
        continuaMax: contMax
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
        maxPoints: totalMax,
        subtotals: {
          departamental: null,
          departamentalMax: depMax,
          evidenciasTi: null,
          evidenciasTiMax: evTiMax,
          continua: null,
          continuaMax: contMax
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
      maxPoints: totalMax,
      subtotals: {
        departamental: null,
        departamentalMax: depMax,
        evidenciasTi: null,
        evidenciasTiMax: evTiMax,
        continua: null,
        continuaMax: contMax
      },
      criteria: items
    };
  }

  return {
    valid: true,
    criteriaAvailable: true,
    total: depSum + evTiSum + contSum,
    maxPoints: totalMax,
    subtotals: {
      departamental: depSum,
      departamentalMax: depMax,
      evidenciasTi: evTiSum,
      evidenciasTiMax: evTiMax,
      continua: contSum,
      continuaMax: contMax
    },
    criteria: items
  };
}

/**
 * Calcula la calificación final: (MT * mtWeight) + (FN * fnWeight) sin redondeo entero previo (11.5).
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

  const mtMax = schema.mtCriteria.reduce((s, c) => s + c.maxPoints, 0);
  const fnMax = schema.fnCriteria.reduce((s, c) => s + c.maxPoints, 0);

  const mtRes = validateCriterionScore(mtTotal, mtMax);
  const fnRes = validateCriterionScore(fnTotal, fnMax);

  if (mtRes.status !== 'VALID' || fnRes.status !== 'VALID') {
    return { valid: false, error: 'Se requieren evaluaciones MT y FN válidas y publicadas.' };
  }

  const finalScore = mtRes.score * schema.mtWeight + fnRes.score * schema.fnWeight;
  const accredited = finalScore >= schema.passingScore;

  return { valid: true, finalScore, accredited };
}

/**
 * Formatea una calificación conservando precisión suficiente para que < umbral nunca se muestre >= umbral (14.3).
 */
export function formatExactScore(
  score: number | null | undefined,
  passingScore: number = CELEX_DEFAULT_EVALUATION_SCHEMA.passingScore
): string {
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return 'Pendiente';
  }
  const rounded6 = Number(score.toFixed(6));
  if (score < passingScore && rounded6 >= passingScore) {
    // Truncar sin redondear hacia arriba si está justo debajo del umbral (ej. 79.9999999)
    const truncated = Math.floor(score * 1e6) / 1e6;
    return truncated < passingScore ? `${truncated}` : `${score}`;
  }
  return `${rounded6}`;
}

class GradeService {
  /**
   * Resuelve el esquema aplicable (11.1):
   * - Si no hay schemaId ni schemaVersion (registro histórico sin esquema), usa el predeterminado.
   * - Si se especifica schemaId o schemaVersion desconocidos, NO sustituye silenciosamente.
   */
  public resolveSchema(evaluation?: EvaluationRecord): {
    found: boolean;
    schema: EvaluationSchemaConfig;
    requestedSchemaRef?: string;
    error?: string;
  } {
    const hasId = Boolean(evaluation?.schemaId?.trim());
    const hasVer = Boolean(evaluation?.schemaVersion?.trim());

    if (!hasId && !hasVer) {
      return { found: true, schema: CELEX_DEFAULT_EVALUATION_SCHEMA };
    }

    const reqId = evaluation?.schemaId?.trim() || CELEX_DEFAULT_EVALUATION_SCHEMA.id;
    const reqVer = evaluation?.schemaVersion?.trim() || '';
    const key = reqVer ? `${reqId}@${reqVer}` : '';
    const foundSchema = key ? EVALUATION_SCHEMAS_BY_KEY[key] : undefined;

    if (!foundSchema) {
      const refLabel = reqVer ? `${reqId} v${reqVer}` : reqId;
      return {
        found: false,
        schema: CELEX_DEFAULT_EVALUATION_SCHEMA,
        requestedSchemaRef: refLabel,
        error: `El esquema de evaluación "${refLabel}" no se encuentra registrado o es desconocido.`
      };
    }

    return { found: true, schema: foundSchema, requestedSchemaRef: `${foundSchema.id} v${foundSchema.version}` };
  }

  /**
   * Verifica si los valores agregados históricos (primerOrdinario / segundoOrdinario) cuentan
   * con evidencia verificable de escala 0 a 100 (11.2).
   */
  private verifyAggregateScale100(
    ev: EvaluationRecord,
    enrollment: Enrollment
  ): { verified: true } | { verified: false; error: string } {
    if (ev.scaleMax !== undefined) {
      if (ev.scaleMax === 100) return { verified: true };
      return {
        verified: false,
        error: `Escala histórica (${ev.scaleMax}) incompatible con la escala 0–100.`
      };
    }

    // Evidencia verificable en registros semilla históricos (ej. "87/100 - Acreditado")
    if (enrollment.calificacionOConstancia && /\/\s*100\b/.test(enrollment.calificacionOConstancia)) {
      return { verified: true };
    }

    // Si tiene esquema explícito registrado en 0-100
    if (ev.schemaId && ev.schemaVersion && EVALUATION_SCHEMAS_BY_KEY[`${ev.schemaId}@${ev.schemaVersion}`]) {
      return { verified: true };
    }

    // Si hay valores agregados sin indicación de escala y <= 10, es ambiguo (0-10 vs 0-100)
    return {
      verified: false,
      error: 'No es posible verificar la escala original de los valores históricos agregados.'
    };
  }

  /**
   * Resuelve el nivel siguiente usando las secuencias académicas configurables por idioma y plan (14.4).
   */
  public resolveNextLevel(
    idioma: LanguageCategory | undefined,
    currentSublevel: string | undefined,
    accredited: boolean | null,
    allActivities: CelexCourse[],
    planEstudios?: string
  ): string {
    if (accredited === false) {
      return 'No cumple el requisito de calificación mínima (80) para avanzar de nivel.';
    }
    if (accredited !== true || !idioma || !currentSublevel) {
      return 'Nivel siguiente no disponible';
    }

    const planKey = planEstudios?.trim() || DEFAULT_ACADEMIC_PLAN_ID;
    const planSequences = ACADEMIC_PLAN_SEQUENCES[planKey];
    if (!planSequences) {
      return 'Nivel siguiente no disponible';
    }

    const sequence = planSequences[idioma];
    if (!sequence || sequence.length === 0) {
      return 'Nivel siguiente no disponible';
    }

    const normalizedCurrent = currentSublevel.trim().toUpperCase();
    const currentIdx = sequence.findIndex((s) => s.toUpperCase() === normalizedCurrent);
    if (currentIdx === -1 || currentIdx === sequence.length - 1) {
      return 'Nivel siguiente no disponible';
    }

    const nextSublevel = sequence[currentIdx + 1];
    const catalogCourse = allActivities.find(
      (c) =>
        c.idioma === idioma &&
        c.subnivel === nextSublevel &&
        (!planEstudios || !c.planEstudios || c.planEstudios === planEstudios)
    );

    return catalogCourse
      ? `${catalogCourse.nombre} (${nextSublevel})`
      : `${idioma} (${nextSublevel})`;
  }

  public resolveEnrollmentGrade(
    enrollment: Enrollment,
    course: CelexCourse | undefined,
    allActivities: CelexCourse[]
  ): StudentGradeItem {
    const ev = enrollment.evaluacion;
    const schemaResolution = this.resolveSchema(ev);
    const schema = schemaResolution.schema;

    const mtDepMax = sumBlockMax(schema.mtCriteria, 'PRIMER_DEPARTAMENTAL');
    const mtContMax = sumBlockMax(schema.mtCriteria, 'EVALUACION_CONTINUA_MT');
    const mtTotalMax = mtDepMax + mtContMax;

    const fnDepMax = sumBlockMax(schema.fnCriteria, 'SEGUNDO_DEPARTAMENTAL');
    const fnTiMax = sumBlockMax(schema.fnCriteria, 'EVIDENCIAS_TI');
    const fnContMax = sumBlockMax(schema.fnCriteria, 'EVALUACION_CONTINUA_FN');
    const fnTotalMax = fnDepMax + fnTiMax + fnContMax;

    const emptyMt: DepartmentalEvaluationSummary = {
      published: false,
      valid: true,
      criteriaAvailable: false,
      total: null,
      maxPoints: mtTotalMax,
      subtotals: { departamental: null, departamentalMax: mtDepMax, continua: null, continuaMax: mtContMax },
      criteria: []
    };

    const emptyFn: DepartmentalEvaluationSummary = {
      published: false,
      valid: true,
      criteriaAvailable: false,
      total: null,
      maxPoints: fnTotalMax,
      subtotals: {
        departamental: null,
        departamentalMax: fnDepMax,
        evidenciasTi: null,
        evidenciasTiMax: fnTiMax,
        continua: null,
        continuaMax: fnContMax
      },
      criteria: []
    };

    // 11.1 Esquema explícito desconocido -> inconsistente sin sustituir silenciosamente
    if (!schemaResolution.found) {
      return {
        enrollment,
        course,
        schema,
        schemaFound: false,
        requestedSchemaRef: schemaResolution.requestedSchemaRef,
        status: 'INCONSISTENTE',
        mt: { ...emptyMt, valid: false, error: schemaResolution.error },
        fn: { ...emptyFn, valid: false, error: schemaResolution.error },
        finalScore: null,
        accredited: null,
        nextLevelText: 'Nivel siguiente no disponible',
        inconsistencyReason: schemaResolution.error
      };
    }

    // 11.3 Priorizar indicadores individuales explícitos mtPublished y fnPublished
    if (!ev) {
      return {
        enrollment,
        course,
        schema,
        schemaFound: true,
        status: 'PENDIENTE_EVALUACION',
        mt: emptyMt,
        fn: emptyFn,
        finalScore: null,
        accredited: null,
        nextLevelText: 'Nivel siguiente no disponible'
      };
    }

    // 14.1 Si existe al menos un indicador individual (mtPublished o fnPublished),
    // no usar `publicada` para habilitar automáticamente el otro departamental.
    const hasIndividualFlags =
      ev.mtPublished !== undefined || ev.fnPublished !== undefined;
    const isMtPublished = hasIndividualFlags
      ? Boolean(ev.mtPublished)
      : Boolean(ev.publicada);
    const isFnPublished = hasIndividualFlags
      ? Boolean(ev.fnPublished)
      : Boolean(ev.publicada);

    if (!isMtPublished && !isFnPublished) {
      return {
        enrollment,
        course,
        schema,
        schemaFound: true,
        status: 'PENDIENTE_EVALUACION',
        mt: emptyMt,
        fn: emptyFn,
        finalScore: null,
        accredited: null,
        nextLevelText: 'Nivel siguiente no disponible'
      };
    }

    let mtSummary: DepartmentalEvaluationSummary = emptyMt;
    if (isMtPublished) {
      if (ev.mtCriteria) {
        const res = evaluateMtCriteria(ev.mtCriteria, schema);
        mtSummary = { ...res, published: true, publishedAt: ev.mtPublishedAt };
      } else if (ev.primerOrdinario !== undefined && ev.primerOrdinario !== null) {
        const scaleCheck = this.verifyAggregateScale100(ev, enrollment);
        if (!scaleCheck.verified) {
          mtSummary = { ...emptyMt, published: true, valid: false, error: scaleCheck.error };
        } else {
          const aggCheck = validateCriterionScore(ev.primerOrdinario, mtTotalMax);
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
      } else {
        mtSummary = { ...emptyMt, published: true };
      }
    }

    let fnSummary: DepartmentalEvaluationSummary = emptyFn;
    if (isFnPublished) {
      if (ev.fnCriteria) {
        const res = evaluateFnCriteria(ev.fnCriteria, schema);
        fnSummary = { ...res, published: true, publishedAt: ev.fnPublishedAt };
      } else if (ev.segundoOrdinario !== undefined && ev.segundoOrdinario !== null) {
        const scaleCheck = this.verifyAggregateScale100(ev, enrollment);
        if (!scaleCheck.verified) {
          fnSummary = { ...emptyFn, published: true, valid: false, error: scaleCheck.error };
        } else {
          const aggCheck = validateCriterionScore(ev.segundoOrdinario, fnTotalMax);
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
      } else {
        fnSummary = { ...emptyFn, published: true };
      }
    }

    if (!mtSummary.valid || !fnSummary.valid) {
      return {
        enrollment,
        course,
        schema,
        schemaFound: true,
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
          schemaFound: true,
          status: 'INCONSISTENTE',
          mt: mtSummary,
          fn: fnSummary,
          finalScore: null,
          accredited: null,
          nextLevelText: 'Nivel siguiente no disponible',
          inconsistencyReason: finalCalc.error
        };
      }

      const sublevel = enrollment.historicalSnapshot?.subnivel || course?.subnivel || enrollment.nivel;
      const planEstudios = enrollment.historicalSnapshot?.planEstudios || course?.planEstudios;
      return {
        enrollment,
        course,
        schema,
        schemaFound: true,
        status: finalCalc.accredited ? 'ACREDITADO' : 'NO_ACREDITADO',
        mt: mtSummary,
        fn: fnSummary,
        finalScore: finalCalc.finalScore,
        accredited: finalCalc.accredited,
        nextLevelText: this.resolveNextLevel(
          enrollment.historicalSnapshot?.idioma || course?.idioma || enrollment.idioma,
          sublevel,
          finalCalc.accredited,
          allActivities,
          planEstudios
        )
      };
    }

    if (mtSummary.published && mtSummary.total !== null) {
      return {
        enrollment,
        course,
        schema,
        schemaFound: true,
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
        schemaFound: true,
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
      schemaFound: true,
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
      (i) =>
        i.finalScore !== null &&
        (i.status === 'ACREDITADO' ||
          i.status === 'NO_ACREDITADO' ||
          i.status === 'EVALUACION_COMPLETA')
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
