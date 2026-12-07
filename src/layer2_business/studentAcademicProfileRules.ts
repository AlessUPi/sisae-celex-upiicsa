// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: REGLAS PURAS DE SEMESTRE, TURNO Y CONDICIÓN DE EGRESADO (INC-P1.3B-005)
// ============================================================================
// - Mismas reglas de negocio compartidas entre Frontend, Edge Function y SQL.
// - No asume que todas las carreras tienen la misma duración: mientras
//   `carreras_celex` no incorpore una columna configurable `max_semestres`,
//   permite seleccionar el rango abierto `1..12` + `Egresado`, preparado para
//   leer automáticamente el límite configurable por carrera en cuanto exista.
// - Jamás asigna valores predeterminados silenciosos (`1` o `'Matutino'`).
// - Separa estrictamente `estado_administrativo` del expediente respecto a la
//   activación de la cuenta de autenticación (`celex_user_roles.is_active`).
// ============================================================================

import type { AcademicCareer, TipoAspirante, TurnoType } from '../types';

export const DEFAULT_MAX_SEMESTERS_FALLBACK = 12;
export const MIN_SEMESTER = 1;
export const MAX_SEMESTER_ABSOLUTE = 12;

export const GRADUATE_SEMESTER_OPTION_VALUE = 'EGRESADO' as const;
export const TURNO_NO_APLICA: TurnoType = 'No aplica';

export const SCHOOL_TURNOS_IPN: readonly TurnoType[] = ['Matutino', 'Vespertino'] as const;
export const ALL_ALLOWED_STUDENT_TURNOS: readonly TurnoType[] = [
  'Matutino',
  'Vespertino',
  'Sabatino',
  'Mixto',
  'No aplica',
] as const;

export type StudentSemesterSelectionValue = '' | typeof GRADUATE_SEMESTER_OPTION_VALUE | `${number}`;

export interface ValidatedStudentAcademicFields {
  readonly semestre: number | null;
  readonly turno: TurnoType;
  readonly esEgresado: boolean;
  readonly initialAdminStatus: 'ACTIVO' | 'EGRESADO';
}

export type StudentAcademicValidationResult =
  | { readonly ok: true; readonly data: ValidatedStudentAcademicFields }
  | { readonly ok: false; readonly code: string; readonly error: string };

/**
 * Devuelve la lista de semestres numéricos disponibles para una carrera.
 * Si la carrera define un máximo configurable en el catálogo institucional
 * (`maxSemestres`), lo respeta exactamente; de lo contrario, no asume una
 * duración rígida común para las 6 carreras y ofrece 1..12.
 */
export function getAvailableSemestersForCareer(
  career?: (Pick<AcademicCareer, 'nombre'> & { readonly maxSemestres?: number | null }) | null
): number[] {
  const configured =
    typeof career?.maxSemestres === 'number' &&
    Number.isInteger(career.maxSemestres) &&
    career.maxSemestres >= MIN_SEMESTER &&
    career.maxSemestres <= MAX_SEMESTER_ABSOLUTE
      ? career.maxSemestres
      : DEFAULT_MAX_SEMESTERS_FALLBACK;

  return Array.from({ length: configured }, (_, idx) => idx + 1);
}

/**
 * Valida y normaliza semestre, turno y condición de egresado para registro
 * público o creación administrativa de un alumno.
 */
export function validateStudentAcademicRegistration(input: {
  readonly tipoAspirante: TipoAspirante;
  readonly semestre?: number | null;
  readonly esEgresado?: boolean;
  readonly turno?: string | null;
  readonly maxSemesters?: number;
  readonly allowLegacyEditTurnos?: boolean;
}): StudentAcademicValidationResult {
  const maxSem =
    typeof input.maxSemesters === 'number' &&
    input.maxSemesters >= MIN_SEMESTER &&
    input.maxSemesters <= MAX_SEMESTER_ABSOLUTE
      ? input.maxSemesters
      : MAX_SEMESTER_ABSOLUTE;

  const cleanTurno = typeof input.turno === 'string' ? input.turno.trim() : '';

  // 1. Aspirante Externo: semestre NULL, turno 'No aplica', estado 'ACTIVO'
  if (input.tipoAspirante === 'EXTERNO') {
    if (input.esEgresado === true) {
      return {
        ok: false,
        code: 'INVALID_EXTERNAL_GRADUATE',
        error: 'La condición de egresado IPN no aplica para aspirantes externos.',
      };
    }
    if (input.semestre !== undefined && input.semestre !== null) {
      return {
        ok: false,
        code: 'INVALID_EXTERNAL_SEMESTER',
        error: 'Los aspirantes externos no deben registrar semestre escolar.',
      };
    }
    if (cleanTurno !== '' && cleanTurno !== TURNO_NO_APLICA) {
      return {
        ok: false,
        code: 'INVALID_EXTERNAL_TURNO',
        error: 'Para aspirantes externos el turno debe ser "No aplica".',
      };
    }
    return {
      ok: true,
      data: {
        semestre: null,
        turno: TURNO_NO_APLICA,
        esEgresado: false,
        initialAdminStatus: 'ACTIVO',
      },
    };
  }

  // 2. Egresado IPN: semestre NULL, turno 'No aplica', estado 'EGRESADO'
  if (input.esEgresado === true) {
    if (input.semestre !== undefined && input.semestre !== null) {
      return {
        ok: false,
        code: 'INVALID_GRADUATE_SEMESTER',
        error: 'Para egresados IPN no aplica un número de semestre (debe quedar vacío).',
      };
    }
    if (cleanTurno !== '' && cleanTurno !== TURNO_NO_APLICA) {
      return {
        ok: false,
        code: 'INVALID_GRADUATE_TURNO',
        error: 'Para egresados IPN el turno debe ser "No aplica".',
      };
    }
    return {
      ok: true,
      data: {
        semestre: null,
        turno: TURNO_NO_APLICA,
        esEgresado: true,
        initialAdminStatus: 'EGRESADO',
      },
    };
  }

  // 3. Alumno IPN cursando: semestre y turno obligatorios sin defaults silenciosos
  if (
    input.semestre === undefined ||
    input.semestre === null ||
    typeof input.semestre !== 'number' ||
    !Number.isInteger(input.semestre) ||
    input.semestre < MIN_SEMESTER ||
    input.semestre > maxSem
  ) {
    return {
      ok: false,
      code: 'INVALID_SEMESTER',
      error: `Selecciona un semestre válido (entre ${MIN_SEMESTER} y ${maxSem}) o indica si eres Egresado.`,
    };
  }

  const allowedTurnos: readonly string[] = input.allowLegacyEditTurnos
    ? ['Matutino', 'Vespertino', 'Sabatino', 'Mixto']
    : SCHOOL_TURNOS_IPN;

  if (!cleanTurno || !allowedTurnos.includes(cleanTurno)) {
    return {
      ok: false,
      code: 'INVALID_TURNO',
      error: input.allowLegacyEditTurnos
        ? 'Selecciona un turno escolar válido (Matutino, Vespertino, Sabatino o Mixto).'
        : 'Selecciona un turno escolar válido (Matutino o Vespertino).',
    };
  }

  return {
    ok: true,
    data: {
      semestre: input.semestre,
      turno: cleanTurno as TurnoType,
      esEgresado: false,
      initialAdminStatus: 'ACTIVO',
    },
  };
}

export function formatStudentSemesterDisplay(params: {
  readonly tipoAspirante?: TipoAspirante;
  readonly semestre?: number | null;
  readonly estadoAdministrativo?: string | null;
}): string {
  if (params.tipoAspirante === 'EXTERNO') {
    return 'No aplica (Externo)';
  }
  if (params.estadoAdministrativo === 'EGRESADO' && (params.semestre === null || params.semestre === undefined)) {
    return 'Egresado';
  }
  if (typeof params.semestre === 'number' && Number.isInteger(params.semestre) && params.semestre >= 1) {
    return `${params.semestre}° semestre`;
  }
  return 'Sin registrar';
}

export function formatStudentTurnoDisplay(params: {
  readonly tipoAspirante?: TipoAspirante;
  readonly turno?: string | null;
}): string {
  const clean = typeof params.turno === 'string' ? params.turno.trim() : '';
  if (clean) return clean;
  if (params.tipoAspirante === 'EXTERNO') return TURNO_NO_APLICA;
  return 'Sin registrar';
}
