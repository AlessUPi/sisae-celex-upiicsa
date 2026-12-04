// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: REGLAS PURAS DEL PORTAL DE COORDINACIÓN (FASE E)
// ============================================================================

import { isValidLanguageFlagAssetId } from '../utils/languageVisuals';
import type {
  AcademicLanguage,
  AttendanceRecord,
  CourseLevel,
  CourseModality,
  Enrollment,
  LanguageCategory,
  TurnoType,
} from '../types';
import { getMexicoCityDateKey } from '../utils/dateFormatter';
import {
  computeAttendanceStats,
  normalizeWeekdayName,
  type EnrollmentEvaluationFlags,
} from './teacherPortalRules';

export const PENDING_INSTITUTIONAL_CONFIRMATION = 'Pendiente de confirmación institucional';

export const HISTORICAL_EVALUATION_NOTICE =
  'Las evaluaciones históricas conservan su calificación original y pueden corresponder a criterios de evaluación anteriores al esquema vigente';

export const CURRENT_ACADEMIC_PERIOD = '2026-2';

export const VALID_WEEKDAYS = [
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
] as const;

export const LANGUAGES: LanguageCategory[] = [
  'Inglés',
  'Francés',
  'Alemán',
  'Italiano',
  'Portugués',
  'Japonés',
];

export const MODALITIES: CourseModality[] = ['Regular', 'Intensivo', 'Sabatino'];

export const LEVELS: CourseLevel[] = ['Básico', 'Intermedio', 'Avanzado', 'Certificación'];

export const TURNOS: TurnoType[] = ['Matutino', 'Vespertino', 'Sabatino', 'Mixto'];

const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidHHMM(hhmm: string): boolean {
  return HHMM_REGEX.test(hhmm.trim());
}

export function toMinutes(hhmm: string): number {
  const clean = hhmm.trim();
  if (!isValidHHMM(clean)) return -1;
  const [h, m] = clean.split(':').map(Number);
  return h * 60 + m;
}

export function validateTimeInterval(
  start: string,
  end: string
): { ok: true; startMinutes: number; endMinutes: number } | { ok: false; error: string } {
  const startMinutes = toMinutes(start);
  const endMinutes = toMinutes(end);
  if (startMinutes < 0 || endMinutes < 0) {
    return {
      ok: false,
      error: 'Formato de hora inválido. Utiliza HH:MM en formato de 24 horas.',
    };
  }
  if (endMinutes <= startMinutes) {
    return {
      ok: false,
      error: 'La hora de término debe ser posterior a la hora de inicio.',
    };
  }
  return { ok: true, startMinutes, endMinutes };
}

export function intervalsOverlap(aS: number, aE: number, bS: number, bE: number): boolean {
  return aS < bE && bS < aE;
}

export function normalizeRoom(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeSearchText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export interface ScheduleSlot {
  groupId: string;
  codigo: string;
  nombre: string;
  idioma: string;
  teacherId: string;
  teacherName: string;
  salon: string;
  dias: string[];
  horaInicio: string;
  horaFin: string;
  periodo: string | null;
  activa: boolean;
}

export interface ConflictGroupRef {
  groupId: string;
  codigo: string;
  nombre: string;
  horario: string;
}

export interface ScheduleConflict {
  key: string;
  tipo: 'DOCENTE' | 'SALON';
  dia: string;
  groupA: ConflictGroupRef;
  groupB: ConflictGroupRef;
  teacherId?: string;
  teacherName?: string;
  salon?: string;
}

const CANONICAL_DAY_BY_NORM: Record<string, string> = {
  lunes: 'Lunes',
  martes: 'Martes',
  miercoles: 'Miércoles',
  jueves: 'Jueves',
  viernes: 'Viernes',
  sabado: 'Sábado',
};

/**
 * Detecta conflictos de empalme por docente y por salón sin mutar los datos de entrada.
 * Horarios consecutivos (fin === inicio) no generan conflicto.
 */
export function detectScheduleConflicts(slots: readonly ScheduleSlot[]): ScheduleConflict[] {
  const validSlots = slots
    .map((slot) => {
      const interval = validateTimeInterval(slot.horaInicio, slot.horaFin);
      if (!slot.activa || !interval.ok || slot.dias.length === 0) {
        return null;
      }
      return {
        slot,
        start: interval.startMinutes,
        end: interval.endMinutes,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const byKey = new Map<string, ScheduleConflict>();

  for (let i = 0; i < validSlots.length; i++) {
    for (let j = i + 1; j < validSlots.length; j++) {
      const entryA = validSlots[i];
      const entryB = validSlots[j];
      const a = entryA.slot;
      const b = entryB.slot;

      if (a.groupId === b.groupId) continue;
      if (a.periodo !== null && b.periodo !== null && a.periodo !== b.periodo) {
        continue;
      }
      if (!intervalsOverlap(entryA.start, entryA.end, entryB.start, entryB.end)) {
        continue;
      }

      const [first, second] = a.groupId <= b.groupId ? [a, b] : [b, a];
      const daysB = new Set(b.dias.map(normalizeWeekdayName));
      const matchedNormDays = new Set<string>();

      for (const rawDayA of a.dias) {
        const norm = normalizeWeekdayName(rawDayA);
        if (daysB.has(norm) && !matchedNormDays.has(norm)) {
          matchedNormDays.add(norm);
          const displayDay = CANONICAL_DAY_BY_NORM[norm] || rawDayA;

          if (a.teacherId && b.teacherId && a.teacherId === b.teacherId) {
            const key = `DOCENTE|${first.groupId}|${second.groupId}|${norm}`;
            if (!byKey.has(key)) {
              byKey.set(key, {
                key,
                tipo: 'DOCENTE',
                dia: displayDay,
                groupA: {
                  groupId: first.groupId,
                  codigo: first.codigo,
                  nombre: first.nombre,
                  horario: `${first.horaInicio}–${first.horaFin}`,
                },
                groupB: {
                  groupId: second.groupId,
                  codigo: second.codigo,
                  nombre: second.nombre,
                  horario: `${second.horaInicio}–${second.horaFin}`,
                },
                teacherId: first.teacherId,
                teacherName: first.teacherName || second.teacherName,
              });
            }
          }

          const roomA = normalizeRoom(a.salon);
          const roomB = normalizeRoom(b.salon);
          if (roomA && roomB && roomA === roomB) {
            const key = `SALON|${first.groupId}|${second.groupId}|${norm}`;
            if (!byKey.has(key)) {
              byKey.set(key, {
                key,
                tipo: 'SALON',
                dia: displayDay,
                groupA: {
                  groupId: first.groupId,
                  codigo: first.codigo,
                  nombre: first.nombre,
                  horario: `${first.horaInicio}–${first.horaFin}`,
                },
                groupB: {
                  groupId: second.groupId,
                  codigo: second.codigo,
                  nombre: second.nombre,
                  horario: `${second.horaInicio}–${second.horaFin}`,
                },
                salon: first.salon,
              });
            }
          }
        }
      }
    }
  }

  return [...byKey.values()];
}

export function findNewConflictsForGroup(
  before: readonly ScheduleConflict[],
  after: readonly ScheduleConflict[],
  groupId: string
): ScheduleConflict[] {
  const beforeKeys = new Set(before.map((c) => c.key));
  return after.filter(
    (c) =>
      !beforeKeys.has(c.key) &&
      (c.groupA.groupId === groupId || c.groupB.groupId === groupId)
  );
}

export function buildHorarioTexto(dias: readonly string[], ini: string, fin: string): string {
  return `${dias.join(', ')} ${ini.trim()} - ${fin.trim()}`;
}

export function computeEffectiveOccupancy(
  cupoOcupado: number | undefined,
  activeEnrollments: number
): number {
  return Math.max(cupoOcupado || 0, activeEnrollments);
}

export interface GroupFormInput {
  nombre: string;
  idioma: LanguageCategory;
  nivel: CourseLevel;
  codigoGrupo: string;
  modalidad: CourseModality;
  turno: TurnoType;
  semestrePeriodo: string;
  cupoMaximo: number;
  salonOEspacio: string;
  dias: string[];
  horaInicio: string;
  horaFin: string;
  fechaInicio?: string;
  fechaFin?: string;
  requireDates?: boolean;
}

export interface NormalizedGroupInput extends GroupFormInput {
  codigoGrupo: string;
  nombre: string;
  semestrePeriodo: string;
  salonOEspacio: string;
  dias: string[];
  horaInicio: string;
  horaFin: string;
  fechaInicio?: string;
  fechaFin?: string;
}

export interface LanguageFormInput {
  nombre: string;
  codigo: string;
  descripcion?: string;
  flagAssetId?: string;
}

export function normalizeLanguageNameKey(value: string | undefined | null): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function validateLanguageCreateInput(
  input: LanguageFormInput,
  existingLanguages: readonly AcademicLanguage[]
):
  | { ok: true; data: { nombre: string; codigo: string; descripcion?: string; flagAssetId?: string } }
  | { ok: false; error: string } {
  const nombre = (input.nombre || '').replace(/\s+/g, ' ').trim();
  if (nombre.length < 2 || nombre.length > 60) {
    return {
      ok: false,
      error: 'El nombre del idioma es obligatorio y debe tener entre 2 y 60 caracteres.',
    };
  }

  const codigo = (input.codigo || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{2,10}$/.test(codigo)) {
    return {
      ok: false,
      error: 'El código del idioma es obligatorio (2 a 10 caracteres alfanuméricos, ej. CHI).',
    };
  }

  const descripcionRaw = (input.descripcion || '').trim();
  if (descripcionRaw.length > 240) {
    return {
      ok: false,
      error: 'La descripción del idioma no puede exceder 240 caracteres.',
    };
  }

  const nameKey = normalizeLanguageNameKey(nombre);
  if (existingLanguages.some((l) => normalizeLanguageNameKey(l.nombre) === nameKey)) {
    return {
      ok: false,
      error: `Ya existe un idioma registrado con un nombre equivalente a "${nombre}".`,
    };
  }

  if (existingLanguages.some((l) => l.codigo.trim().toUpperCase() === codigo)) {
    return {
      ok: false,
      error: `El código de idioma "${codigo}" ya se encuentra registrado en el catálogo.`,
    };
  }

  const rawFlag = (input.flagAssetId || '').trim();
  if (rawFlag && !isValidLanguageFlagAssetId(rawFlag)) {
    return {
      ok: false,
      error: 'El recurso visual de bandera seleccionado no es válido.',
    };
  }

  return {
    ok: true,
    data: {
      nombre,
      codigo,
      descripcion: descripcionRaw || undefined,
      flagAssetId: rawFlag || undefined,
    },
  };
}

export function validateLanguageUpdateInput(
  current: AcademicLanguage,
  patch: { nombre?: string; codigo?: string; descripcion?: string; flagAssetId?: string },
  existingLanguages: readonly AcademicLanguage[]
):
  | { ok: true; data: { nombre: string; descripcion?: string; flagAssetId?: string } }
  | { ok: false; error: string } {
  if (
    patch.codigo !== undefined &&
    patch.codigo.trim().toUpperCase() !== current.codigo.trim().toUpperCase()
  ) {
    return {
      ok: false,
      error: 'El código del idioma es inmutable para preservar las referencias históricas.',
    };
  }

  const nombre =
    patch.nombre !== undefined
      ? patch.nombre.replace(/\s+/g, ' ').trim()
      : current.nombre;

  if (nombre.length < 2 || nombre.length > 60) {
    return {
      ok: false,
      error: 'El nombre del idioma es obligatorio y debe tener entre 2 y 60 caracteres.',
    };
  }

  const descripcionRaw =
    patch.descripcion !== undefined
      ? patch.descripcion.trim()
      : (current.descripcion || '').trim();
  if (descripcionRaw.length > 240) {
    return {
      ok: false,
      error: 'La descripción del idioma no puede exceder 240 caracteres.',
    };
  }

  const nameKey = normalizeLanguageNameKey(nombre);
  const dup = existingLanguages.some(
    (l) => l.id !== current.id && normalizeLanguageNameKey(l.nombre) === nameKey
  );
  if (dup) {
    return {
      ok: false,
      error: `Ya existe otro idioma registrado con un nombre equivalente a "${nombre}".`,
    };
  }

  const rawFlag =
    patch.flagAssetId !== undefined
      ? patch.flagAssetId.trim()
      : (current.flagAssetId || '').trim();
  if (rawFlag && !isValidLanguageFlagAssetId(rawFlag)) {
    return {
      ok: false,
      error: 'El recurso visual de bandera seleccionado no es válido.',
    };
  }

  return {
    ok: true,
    data: {
      nombre,
      descripcion: descripcionRaw || undefined,
      flagAssetId: rawFlag || undefined,
    },
  };
}

export function validateDaysList(
  dias: readonly string[]
): { ok: true; days: string[] } | { ok: false; error: string } {
  if (!Array.isArray(dias) || dias.length === 0) {
    return { ok: false, error: 'Selecciona al menos un día de clase válido.' };
  }
  const seen = new Set<string>();
  const normalizedDays: string[] = [];
  for (const d of dias) {
    const norm = normalizeWeekdayName(d);
    const canonical = CANONICAL_DAY_BY_NORM[norm];
    if (!canonical) {
      return { ok: false, error: `Día de clase no válido: ${d}.` };
    }
    if (seen.has(norm)) {
      return { ok: false, error: `El día ${canonical} está duplicado en la programación.` };
    }
    seen.add(norm);
    normalizedDays.push(canonical);
  }
  return { ok: true, days: normalizedDays };
}

export function validateGroupInput(
  input: GroupFormInput,
  ctx?: { minCupo?: number; allowedLanguages?: readonly string[]; requireDates?: boolean }
): { ok: true; data: NormalizedGroupInput } | { ok: false; error: string } {
  const nombre = (input.nombre || '').trim();
  if (nombre.length < 3 || nombre.length > 120) {
    return { ok: false, error: 'El nombre del grupo debe tener entre 3 y 120 caracteres.' };
  }

  const validLangs = ctx?.allowedLanguages ?? LANGUAGES;
  const cleanIdioma = (input.idioma || '').trim();
  const matchedLang = validLangs.find(
    (l) => normalizeLanguageNameKey(l) === normalizeLanguageNameKey(cleanIdioma)
  );
  if (!matchedLang) {
    return {
      ok: false,
      error: 'Selecciona un idioma activo y válido del catálogo CELEX.',
    };
  }

  if (!LEVELS.includes(input.nivel)) {
    return { ok: false, error: 'Selecciona un nivel académico válido.' };
  }

  const codigoGrupo = (input.codigoGrupo || '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,20}$/.test(codigoGrupo)) {
    return {
      ok: false,
      error: 'El código de grupo debe contener de 3 a 20 caracteres alfanuméricos o guiones.',
    };
  }

  if (!MODALITIES.includes(input.modalidad)) {
    return { ok: false, error: 'Selecciona una modalidad válida.' };
  }

  if (!TURNOS.includes(input.turno)) {
    return { ok: false, error: 'Selecciona un turno válido.' };
  }

  const semestrePeriodo = (input.semestrePeriodo || '').trim();
  if (!/^\d{4}-[12]$/.test(semestrePeriodo)) {
    return {
      ok: false,
      error: 'El periodo académico debe tener el formato AAAA-1 o AAAA-2.',
    };
  }

  const cupoMaximo = Number(input.cupoMaximo);
  if (!Number.isInteger(cupoMaximo) || cupoMaximo < 1 || cupoMaximo > 60) {
    return {
      ok: false,
      error: 'El cupo máximo debe ser un número entero entre 1 y 60.',
    };
  }

  if (ctx?.minCupo !== undefined && cupoMaximo < ctx.minCupo) {
    return {
      ok: false,
      error: `No es posible reducir el cupo por debajo de ${ctx.minCupo} inscripciones/ocupación vigente.`,
    };
  }

  const salonOEspacio = (input.salonOEspacio || '').trim();
  if (salonOEspacio.length < 3 || salonOEspacio.length > 120) {
    return { ok: false, error: 'El salón o espacio debe tener entre 3 y 120 caracteres.' };
  }

  const daysCheck = validateDaysList(input.dias);
  if (!daysCheck.ok) return daysCheck;

  const horaInicio = (input.horaInicio || '').trim();
  const horaFin = (input.horaFin || '').trim();
  const timeCheck = validateTimeInterval(horaInicio, horaFin);
  if (!timeCheck.ok) return timeCheck;

  const hasDateFields =
    Boolean(ctx?.requireDates || input.requireDates) ||
    input.fechaInicio !== undefined ||
    input.fechaFin !== undefined;
  let fechaInicio: string | undefined;
  let fechaFin: string | undefined;

  if (hasDateFields) {
    const rawStart = (input.fechaInicio || '').trim();
    const rawEnd = (input.fechaFin || '').trim();
    if (!rawStart || !rawEnd) {
      return {
        ok: false,
        error: 'Las fechas de inicio y finalización del grupo son obligatorias.',
      };
    }
    const startKey = getMexicoCityDateKey(rawStart);
    const endKey = getMexicoCityDateKey(rawEnd);
    if (!startKey || !endKey) {
      return {
        ok: false,
        error: 'Formato de fecha inválido. Utiliza AAAA-MM-DD o DD/MM/AAAA.',
      };
    }
    if (endKey < startKey) {
      return {
        ok: false,
        error: 'La fecha de finalización debe ser igual o posterior a la fecha de inicio.',
      };
    }
    fechaInicio = rawStart;
    fechaFin = rawEnd;
  }

  return {
    ok: true,
    data: {
      nombre,
      idioma: matchedLang,
      nivel: input.nivel,
      codigoGrupo,
      modalidad: input.modalidad,
      turno: input.turno,
      semestrePeriodo,
      cupoMaximo,
      salonOEspacio,
      dias: daysCheck.days,
      horaInicio,
      horaFin,
      fechaInicio,
      fechaFin,
    },
  };
}

export interface TeacherFormInput {
  nombreCompleto: string;
  especialidad: string;
  idiomas: LanguageCategory[];
  certificaciones: string;
  correo: string;
  telefono: string;
  semblanza: string;
}

export function validateTeacherInput(
  input: TeacherFormInput,
  ctx?: { allowedLanguages?: readonly string[] }
): { ok: true; data: TeacherFormInput } | { ok: false; error: string } {
  const nombreCompleto = (input.nombreCompleto || '').trim().replace(/\s+/g, ' ');
  if (
    nombreCompleto.length < 5 ||
    nombreCompleto.length > 120 ||
    !/^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ. ]+$/.test(nombreCompleto)
  ) {
    return {
      ok: false,
      error: 'El nombre completo debe tener de 5 a 120 caracteres y contener únicamente letras, espacios y puntos.',
    };
  }

  const especialidad = (input.especialidad || '').trim();
  if (especialidad.length < 3 || especialidad.length > 160) {
    return {
      ok: false,
      error: 'La especialidad debe tener entre 3 y 160 caracteres.',
    };
  }

  const validLangs = ctx?.allowedLanguages ?? LANGUAGES;
  const uniqueLangs: LanguageCategory[] = [];
  const seenLangs = new Set<string>();
  for (const lang of input.idiomas || []) {
    const matched = validLangs.find(
      (l) => normalizeLanguageNameKey(l) === normalizeLanguageNameKey(lang)
    );
    if (!matched) {
      return { ok: false, error: `Idioma no válido o inactivo en el catálogo: ${lang}.` };
    }
    const key = normalizeLanguageNameKey(matched);
    if (!seenLangs.has(key)) {
      seenLangs.add(key);
      uniqueLangs.push(matched);
    }
  }
  if (uniqueLangs.length === 0) {
    return { ok: false, error: 'Selecciona al menos un idioma que imparte el docente.' };
  }

  const certificaciones = (input.certificaciones || '').trim();
  if (certificaciones.length > 200) {
    return {
      ok: false,
      error: 'Las certificaciones no pueden exceder 200 caracteres.',
    };
  }

  const correo = (input.correo || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
    return { ok: false, error: 'Ingresa un correo electrónico institucional o válido.' };
  }

  const telefono = (input.telefono || '').replace(/\D/g, '');
  if (telefono.length !== 10) {
    return {
      ok: false,
      error: 'El teléfono de contacto debe contener exactamente 10 dígitos.',
    };
  }

  const semblanza = (input.semblanza || '').trim();
  if (semblanza.length > 600) {
    return { ok: false, error: 'La semblanza no puede exceder los 600 caracteres.' };
  }

  return {
    ok: true,
    data: {
      nombreCompleto,
      especialidad,
      idiomas: uniqueLangs,
      certificaciones,
      correo,
      telefono,
      semblanza,
    },
  };
}

export type EvaluationStatus =
  | 'PENDIENTE'
  | 'BORRADOR'
  | 'PARCIAL'
  | 'COMPLETA'
  | 'HISTORICA';

/**
 * Clasifica el estado académico de una evaluación sin confundir 0 publicado con pendiente.
 */
export function classifyEvaluationStatus(
  flags: Pick<
    EnrollmentEvaluationFlags,
    'legacyOnly' | 'mtPublished' | 'fnPublished' | 'hasAnyDraftScore'
  >
): EvaluationStatus {
  if (flags.legacyOnly) return 'HISTORICA';
  if (flags.mtPublished && flags.fnPublished) return 'COMPLETA';
  if (flags.mtPublished || flags.fnPublished) return 'PARCIAL';
  if (flags.hasAnyDraftScore) return 'BORRADOR';
  return 'PENDIENTE';
}

function escapeCsvCell(value: string | number | null): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  let text = String(value);
  if (/^[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\n\r;]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Serializa tablas a CSV UTF-8 con BOM, saltos CRLF y protección contra inyección de fórmulas.
 */
export function toCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | null>>
): string {
  const lines = [
    headers.map((h) => escapeCsvCell(h)).join(','),
    ...rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

/**
 * Formatea un canal de contacto institucional sin inventar valores cuando no existe confirmación.
 */
export function formatInstitutionalChannelValue(value: string | null | undefined): string {
  if (typeof value === 'string' && value.trim() !== '') {
    return value.trim();
  }
  return PENDING_INSTITUTIONAL_CONFIRMATION;
}

/**
 * Define si un grupo es elegible para captura de asistencia en el periodo activo:
 * debe estar vigente (activa === true) y contar con al menos una inscripción activa (INSCRITO o EN_CURSO).
 */
export function isEligibleForAttendanceCapture(group: {
  activa: boolean;
  activeEnrollmentsCount: number;
}): boolean {
  return group.activa && group.activeEnrollmentsCount > 0;
}

export interface AttendanceCoverageMetrics {
  groupsWithSessions: number;
  eligibleGroups: number;
  coveragePct: number | null;
}

/**
 * Calcula la cobertura de captura de asistencia sin divisiones entre cero.
 */
export function computeAttendanceCoverage(
  groupsWithSessions: number,
  eligibleGroups: number
): AttendanceCoverageMetrics {
  if (eligibleGroups <= 0) {
    return {
      groupsWithSessions: 0,
      eligibleGroups: 0,
      coveragePct: null,
    };
  }
  const boundedWithSessions = Math.max(0, Math.min(groupsWithSessions, eligibleGroups));
  const coveragePct = Math.round((boundedWithSessions / eligibleGroups) * 1000) / 10;
  return {
    groupsWithSessions: boundedWithSessions,
    eligibleGroups,
    coveragePct,
  };
}

export type AttendanceDisplaySource = 'REGISTRADA' | 'HISTORICA' | 'SIN_REGISTRO';

export interface ResolvedEnrollmentAttendance {
  porcentaje: number | null;
  sesionesRegistradas: number;
  source: AttendanceDisplaySource;
  displayLabel: string;
}

export function formatAttendancePercentage(pct: number): string {
  const rounded = Math.round(pct * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

/**
 * Distingue de forma uniforme ausencia de registros ("Sin registro"), porcentaje real calculado
 * (incluyendo 0% por faltas efectivas y 100% por asistencia o retardo) y porcentaje histórico
 * preservado cuando no existen sesiones individuales para reconstruirlo.
 */
export function resolveEnrollmentAttendance(
  enrollment: Pick<Enrollment, 'estado' | 'porcentajeAsistencia' | 'asistenciaEstado'>,
  records: readonly Pick<AttendanceRecord, 'estado'>[]
): ResolvedEnrollmentAttendance {
  if (records.length > 0) {
    const stats = computeAttendanceStats(records);
    const pct = Math.round((stats.porcentaje ?? 0) * 10) / 10;
    return {
      porcentaje: pct,
      sesionesRegistradas: stats.sesiones,
      source: 'REGISTRADA',
      displayLabel: formatAttendancePercentage(pct),
    };
  }

  if (enrollment.asistenciaEstado === 'SIN_REGISTRO') {
    return {
      porcentaje: null,
      sesionesRegistradas: 0,
      source: 'SIN_REGISTRO',
      displayLabel: 'Sin registro',
    };
  }

  const stored = enrollment.porcentajeAsistencia;
  if (
    typeof stored === 'number' &&
    Number.isFinite(stored) &&
    stored > 0 &&
    (enrollment.estado === 'ACREDITADO' || enrollment.estado === 'EN_CURSO')
  ) {
    return {
      porcentaje: stored,
      sesionesRegistradas: 0,
      source: 'HISTORICA',
      displayLabel:
        enrollment.estado === 'ACREDITADO'
          ? `${formatAttendancePercentage(stored)} (histórico)`
          : `${formatAttendancePercentage(stored)} (previo)`,
    };
  }

  return {
    porcentaje: null,
    sesionesRegistradas: 0,
    source: 'SIN_REGISTRO',
    displayLabel: 'Sin registro',
  };
}
