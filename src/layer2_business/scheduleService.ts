// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: LÓGICA DE NEGOCIO - HORARIOS ACADÉMICOS Y TRASLAPE (SCHEDULE SERVICE)
// ============================================================================

import { dbRepository } from '../layer3_data/dbRepository';
import {
  formatDateOnlyMexicoCity,
  getMexicoCityDateKey,
  getMexicoCityTimeInfo
} from '../utils/dateFormatter';
import { enrollmentService } from './enrollmentService';
import type { CelexCourse, CourseModality, Enrollment } from '../types';

export type WeekdayNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7; // 1 = Lunes .. 7 = Domingo

export const WEEKDAY_NAMES: Record<WeekdayNumber, string> = {
  1: 'Lunes',
  2: 'Martes',
  3: 'Miércoles',
  4: 'Jueves',
  5: 'Viernes',
  6: 'Sábado',
  7: 'Domingo'
};

export const WEEKDAY_SHORT: Record<WeekdayNumber, string> = {
  1: 'Lun',
  2: 'Mar',
  3: 'Mié',
  4: 'Jue',
  5: 'Vie',
  6: 'Sáb',
  7: 'Dom'
};

export interface ResolvedAcademicAssignment {
  enrollmentId: string;
  enrollmentFolio: string;
  courseId: string;
  courseName: string;
  idioma: string;
  nivel: string;
  subnivel: string;
  grupo: string;
  docente: string;
  aula: string;
  modalidad: CourseModality | 'No disponible';
  periodo: string;
  fechaInicio?: string;
  fechaFin?: string;
  startKey: string | null;
  endKey: string | null;
  hasSchedule: boolean;
  scheduleSource: 'ENROLLMENT' | 'CATALOG' | 'UNAVAILABLE';
  scheduleDisplay: string;
  daysDisplay: string;
  days: WeekdayNumber[];
  startMinutes: number;
  endMinutes: number;
  startTime: string;
  endTime: string;
  durationMinutes: number;
}

export interface ScheduleOccurrence {
  occurrenceId: string;
  enrollmentId: string;
  courseId: string;
  courseName: string;
  idioma: string;
  nivel: string;
  subnivel: string;
  grupo: string;
  docente: string;
  aula: string;
  modalidad: CourseModality | 'No disponible';
  periodo: string;
  dateKey: string;
  dateFormatted: string;
  weekday: WeekdayNumber;
  weekdayLabel: string;
  startMinutes: number;
  endMinutes: number;
  startTime: string;
  endTime: string;
  durationMinutes: number;
}

export interface ScheduleOverlap {
  pairKey: string;
  dateKey: string;
  dateFormatted: string;
  overlapStartMinutes: number;
  overlapEndMinutes: number;
  overlapStartTime: string;
  overlapEndTime: string;
  occurrenceA: ScheduleOccurrence;
  occurrenceB: ScheduleOccurrence;
}

export interface WeeklyScheduleMetrics {
  scheduledCoursesCount: number;
  weeklyClassesCount: number;
  weeklyHours: number;
  overlapsCount: number;
}

const DAY_TOKEN_MAP: Record<string, WeekdayNumber> = {
  lunes: 1,
  lun: 1,
  martes: 2,
  mar: 2,
  miercoles: 3,
  mie: 3,
  jueves: 4,
  jue: 4,
  viernes: 5,
  vie: 5,
  sabado: 6,
  sabados: 6,
  sab: 6,
  domingo: 7,
  domingos: 7,
  dom: 7
};

const normalizeText = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

export const minutesToHHMM = (minutes: number): string => {
  const safe = Math.max(0, Math.min(24 * 60, Math.round(minutes)));
  const hh = Math.floor(safe / 60);
  const mm = safe % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
};

export const parseHHMMToMinutes = (timeStr?: string): number | null => {
  if (!timeStr) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
};

/**
 * Interpreta únicamente formatos textuales verificables de días en español
 * (ej. "Lun a Jue", "Mar y Jue", "Lun, Mié", "Sábados").
 */
export const parseDaysFromTokens = (rawDaysText: string): WeekdayNumber[] => {
  const clean = normalizeText(rawDaysText);
  if (!clean) return [];

  // Rango explícito "X a Y"
  const rangeMatch = /^([a-z]+)\s+a\s+([a-z]+)$/.exec(clean);
  if (rangeMatch) {
    const startDay = DAY_TOKEN_MAP[rangeMatch[1]];
    const endDay = DAY_TOKEN_MAP[rangeMatch[2]];
    if (startDay && endDay && startDay <= endDay) {
      const result: WeekdayNumber[] = [];
      for (let d = startDay; d <= endDay; d++) {
        result.push(d as WeekdayNumber);
      }
      return result;
    }
    return [];
  }

  // Lista separada por coma o "y"
  const tokens = clean
    .split(/\s*(?:,|y)\s*/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) return [];

  const resolved: WeekdayNumber[] = [];
  for (const token of tokens) {
    const day = DAY_TOKEN_MAP[token];
    if (!day) return [];
    if (!resolved.includes(day)) resolved.push(day);
  }
  return resolved.sort((a, b) => a - b);
};

/**
 * Interpreta una cadena estructurada tipo "Mar y Jue 13:00 - 15:00" o "Sábados 08:00 - 13:00".
 */
export const parseHorarioTexto = (
  horarioTexto?: string
): { days: WeekdayNumber[]; startMinutes: number; endMinutes: number } | null => {
  if (!horarioTexto) return null;
  const trimmed = horarioTexto.trim();
  const timeMatch = /^(.*?)\s+(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})$/.exec(trimmed);
  if (!timeMatch) return null;

  const [, daysPart, startStr, endStr] = timeMatch;
  const days = parseDaysFromTokens(daysPart);
  const startMinutes = parseHHMMToMinutes(startStr);
  const endMinutes = parseHHMMToMinutes(endStr);

  if (days.length === 0 || startMinutes === null || endMinutes === null || endMinutes <= startMinutes) {
    return null;
  }

  return { days, startMinutes, endMinutes };
};

export const addDaysToDateKey = (dateKey: string, deltaDays: number): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const [, y, m, d] = match;
  const utc = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d) + deltaDays, 12, 0, 0));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
};

export const getWeekdayFromDateKey = (dateKey: string): WeekdayNumber => {
  const [y, m, d] = dateKey.split('-').map(Number);
  const utcDay = new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay(); // 0 = Sun .. 6 = Sat
  return (utcDay === 0 ? 7 : utcDay) as WeekdayNumber;
};

export const getMondayWeekStartKey = (referenceDate: Date = new Date()): string => {
  const { dateKey } = getMexicoCityTimeInfo(referenceDate);
  const weekday = getWeekdayFromDateKey(dateKey); // 1 .. 7
  return addDaysToDateKey(dateKey, -(weekday - 1));
};

export const getWeekDateKeys = (weekStartKey: string): string[] =>
  Array.from({ length: 7 }, (_, i) => addDaysToDateKey(weekStartKey, i));

class ScheduleService {
  /**
   * Resuelve la asignación académica de una inscripción priorizando los datos propios de la inscripción
   * y evitando mezclar días del catálogo con horas de otra fuente.
   */
  public resolveAcademicAssignment(
    enrollment: Enrollment,
    course?: CelexCourse
  ): ResolvedAcademicAssignment {
    const startKey = getMexicoCityDateKey(course?.fechaInicio);
    const endKey = getMexicoCityDateKey(course?.fechaFin);

    const parsedEnrollmentHorario = parseHorarioTexto(enrollment.horarioTexto);
    let hasSchedule = false;
    let scheduleSource: 'ENROLLMENT' | 'CATALOG' | 'UNAVAILABLE' = 'UNAVAILABLE';
    let days: WeekdayNumber[] = [];
    let startMinutes = 0;
    let endMinutes = 0;

    if (enrollment.horarioTexto && enrollment.horarioTexto.trim() !== '') {
      if (parsedEnrollmentHorario) {
        hasSchedule = true;
        scheduleSource = 'ENROLLMENT';
        days = parsedEnrollmentHorario.days;
        startMinutes = parsedEnrollmentHorario.startMinutes;
        endMinutes = parsedEnrollmentHorario.endMinutes;
      }
      // Si existe horarioTexto pero no es verificable, NO mezclamos con días del catálogo
    } else if (course && Array.isArray(course.dias) && course.dias.length > 0) {
      const parsedCatalogDays = parseDaysFromTokens(course.dias.join(', '));
      const catStart = parseHHMMToMinutes(course.horaInicio);
      const catEnd = parseHHMMToMinutes(course.horaFin);
      if (parsedCatalogDays.length > 0 && catStart !== null && catEnd !== null && catEnd > catStart) {
        hasSchedule = true;
        scheduleSource = 'CATALOG';
        days = parsedCatalogDays;
        startMinutes = catStart;
        endMinutes = catEnd;
      }
    }

    const startTime = hasSchedule ? minutesToHHMM(startMinutes) : 'No disponible';
    const endTime = hasSchedule ? minutesToHHMM(endMinutes) : 'No disponible';
    const daysDisplay = hasSchedule
      ? days.map((d) => WEEKDAY_NAMES[d]).join(', ')
      : 'Pendiente de asignación';
    const scheduleDisplay = hasSchedule
      ? `${startTime} - ${endTime}`
      : enrollment.horarioTexto?.trim()
      ? enrollment.horarioTexto.trim()
      : 'Pendiente de asignación';

    return {
      enrollmentId: enrollment.id,
      enrollmentFolio: enrollment.folio || enrollment.id,
      courseId: enrollment.actividadId,
      courseName: enrollment.actividadNombre,
      idioma: enrollment.idioma,
      nivel: course?.nivel || enrollment.nivel || 'No disponible',
      subnivel: course?.subnivel || '',
      grupo: enrollment.grupo || 'Pendiente de asignación',
      docente: enrollment.profesorNombre || course?.profesorNombre || 'Pendiente de asignación',
      aula: enrollment.salon || course?.salonOEspacio || 'Pendiente de asignación',
      modalidad: course?.modalidad || 'No disponible',
      periodo: course?.semestrePeriodo || 'No disponible',
      fechaInicio: course?.fechaInicio,
      fechaFin: course?.fechaFin,
      startKey,
      endKey,
      hasSchedule,
      scheduleSource,
      scheduleDisplay,
      daysDisplay,
      days,
      startMinutes,
      endMinutes,
      startTime,
      endTime,
      durationMinutes: hasSchedule ? endMinutes - startMinutes : 0
    };
  }

  /**
   * Obtiene las asignaciones académicas válidas (excluyendo inscripciones CANCELADO)
   * exclusivamente para el alumno autenticado.
   */
  public getAuthenticatedStudentAssignments(): ResolvedAcademicAssignment[] {
    const enrollments = enrollmentService.getEnrollmentsForAuthenticatedStudent();
    if (enrollments.length === 0) return [];
    const activities = dbRepository.getActivities();

    return enrollments
      .filter((enr) => enr.estado !== 'CANCELADO')
      .map((enr) => {
        const course = activities.find((a) => a.id === enr.actividadId);
        return this.resolveAcademicAssignment(enr, course);
      });
  }

  /**
   * Verifica que la asignación cuente con un periodo académico válido (inicio y fin válidos y no invertidos).
   */
  public hasValidPeriod(item: Pick<ResolvedAcademicAssignment, 'startKey' | 'endKey'>): boolean {
    return Boolean(item.startKey && item.endKey && item.startKey <= item.endKey);
  }

  private buildOccurrence(
    item: ResolvedAcademicAssignment,
    dateKey: string,
    weekday: WeekdayNumber
  ): ScheduleOccurrence {
    return {
      occurrenceId: `${item.enrollmentId}_${dateKey}_${item.startTime}`,
      enrollmentId: item.enrollmentId,
      courseId: item.courseId,
      courseName: item.courseName,
      idioma: item.idioma,
      nivel: item.nivel,
      subnivel: item.subnivel,
      grupo: item.grupo,
      docente: item.docente,
      aula: item.aula,
      modalidad: item.modalidad,
      periodo: item.periodo,
      dateKey,
      dateFormatted: formatDateOnlyMexicoCity(dateKey),
      weekday,
      weekdayLabel: WEEKDAY_NAMES[weekday],
      startMinutes: item.startMinutes,
      endMinutes: item.endMinutes,
      startTime: item.startTime,
      endTime: item.endTime,
      durationMinutes: item.durationMinutes
    };
  }

  /**
   * Genera las ocurrencias de clases para una semana específica (lunes a domingo),
   * respetando periodos académicos válidos [fechaInicio, fechaFin] incluido el último día.
   */
  public generateWeeklyOccurrences(
    assignments: ResolvedAcademicAssignment[],
    weekStartKey: string
  ): ScheduleOccurrence[] {
    const weekKeys = getWeekDateKeys(weekStartKey);
    const occurrences: ScheduleOccurrence[] = [];

    for (const item of assignments) {
      if (!item.hasSchedule || item.days.length === 0 || !this.hasValidPeriod(item)) continue;

      for (const dateKey of weekKeys) {
        if (dateKey < item.startKey! || dateKey > item.endKey!) continue;

        const weekday = getWeekdayFromDateKey(dateKey);
        if (!item.days.includes(weekday)) continue;

        occurrences.push(this.buildOccurrence(item, dateKey, weekday));
      }
    }

    return occurrences.sort((a, b) => {
      if (a.dateKey !== b.dateKey) return a.dateKey.localeCompare(b.dateKey);
      if (a.startMinutes !== b.startMinutes) return a.startMinutes - b.startMinutes;
      return a.courseName.localeCompare(b.courseName, 'es-MX');
    });
  }

  /**
   * Detecta traslapes para una clase específica en su fecha real,
   * independientemente de la semana que se esté visualizando en el calendario.
   */
  public detectClassOverlapsOnDate(
    assignments: ResolvedAcademicAssignment[],
    targetOccurrence: ScheduleOccurrence
  ): ScheduleOverlap[] {
    const dateKey = targetOccurrence.dateKey;
    const weekday = getWeekdayFromDateKey(dateKey);
    const dayOccurrences: ScheduleOccurrence[] = [];

    for (const item of assignments) {
      if (!item.hasSchedule || item.days.length === 0 || !this.hasValidPeriod(item)) continue;
      if (dateKey < item.startKey! || dateKey > item.endKey!) continue;
      if (!item.days.includes(weekday)) continue;
      dayOccurrences.push(this.buildOccurrence(item, dateKey, weekday));
    }

    return this.detectWeeklyOverlaps(dayOccurrences).filter(
      (ov) =>
        ov.occurrenceA.occurrenceId === targetOccurrence.occurrenceId ||
        ov.occurrenceB.occurrenceId === targetOccurrence.occurrenceId
    );
  }

  /**
   * Detecta pares únicos de traslapes en un conjunto de ocurrencias:
   * misma fecha, inscripciones distintas, y inicioA < finB && inicioB < finA.
   */
  public detectWeeklyOverlaps(occurrences: ScheduleOccurrence[]): ScheduleOverlap[] {
    const overlaps: ScheduleOverlap[] = [];
    const seenPairs = new Set<string>();

    for (let i = 0; i < occurrences.length; i++) {
      for (let j = i + 1; j < occurrences.length; j++) {
        const a = occurrences[i];
        const b = occurrences[j];

        if (a.dateKey !== b.dateKey) continue;
        if (a.enrollmentId === b.enrollmentId) continue;

        // Condición estricta: clases consecutivas (finA === inicioB) NO generan traslape
        if (a.startMinutes < b.endMinutes && b.startMinutes < a.endMinutes) {
          const [firstId, secondId] =
            a.enrollmentId < b.enrollmentId
              ? [a.enrollmentId, b.enrollmentId]
              : [b.enrollmentId, a.enrollmentId];
          const pairKey = `${firstId}__${secondId}__${a.dateKey}__${Math.max(
            a.startMinutes,
            b.startMinutes
          )}_${Math.min(a.endMinutes, b.endMinutes)}`;

          if (seenPairs.has(pairKey)) continue;
          seenPairs.add(pairKey);

          const overlapStartMinutes = Math.max(a.startMinutes, b.startMinutes);
          const overlapEndMinutes = Math.min(a.endMinutes, b.endMinutes);

          overlaps.push({
            pairKey,
            dateKey: a.dateKey,
            dateFormatted: a.dateFormatted,
            overlapStartMinutes,
            overlapEndMinutes,
            overlapStartTime: minutesToHHMM(overlapStartMinutes),
            overlapEndTime: minutesToHHMM(overlapEndMinutes),
            occurrenceA: a,
            occurrenceB: b
          });
        }
      }
    }

    return overlaps;
  }

  /**
   * Calcula los 4 indicadores dinámicos sobre las clases válidas de la semana seleccionada.
   */
  public computeWeeklyScheduleMetrics(
    occurrences: ScheduleOccurrence[],
    overlaps: ScheduleOverlap[]
  ): WeeklyScheduleMetrics {
    const distinctEnrollments = new Set(occurrences.map((o) => o.enrollmentId));
    const totalMinutes = occurrences.reduce((sum, o) => sum + o.durationMinutes, 0);
    const weeklyHours = Math.round((totalMinutes / 60) * 10) / 10;

    return {
      scheduledCoursesCount: distinctEnrollments.size,
      weeklyClassesCount: occurrences.length,
      weeklyHours,
      overlapsCount: overlaps.length
    };
  }

  /**
   * Identifica la clase actualmente en curso (si existe) y la próxima clase futura
   * mediante cálculo directo acotado por los periodos académicos válidos en America/Mexico_City.
   */
  public findCurrentAndNextClass(
    assignments: ResolvedAcademicAssignment[],
    referenceDate: Date = new Date()
  ): {
    currentClass: ScheduleOccurrence | null;
    nextClass: ScheduleOccurrence | null;
  } {
    const { dateKey: todayKey, minutesSinceMidnight: nowMinutes } =
      getMexicoCityTimeInfo(referenceDate);
    const todayWeekday = getWeekdayFromDateKey(todayKey);

    const validAssignments = assignments.filter(
      (a) => a.hasSchedule && a.days.length > 0 && this.hasValidPeriod(a)
    );
    if (validAssignments.length === 0) {
      return { currentClass: null, nextClass: null };
    }

    const currentCandidates: ScheduleOccurrence[] = [];
    const nextCandidates: ScheduleOccurrence[] = [];

    for (const item of validAssignments) {
      const startKey = item.startKey!;
      const endKey = item.endKey!;

      // Si el periodo ya concluyó antes de hoy, no hay clases actuales ni futuras
      if (todayKey > endKey) continue;

      // 1. Revisar si hoy está dentro del periodo y coincide con día de clase
      if (todayKey >= startKey && todayKey <= endKey && item.days.includes(todayWeekday)) {
        const occ = this.buildOccurrence(item, todayKey, todayWeekday);
        if (occ.startMinutes <= nowMinutes && nowMinutes < occ.endMinutes) {
          currentCandidates.push(occ);
        } else if (occ.startMinutes > nowMinutes) {
          nextCandidates.push(occ);
          continue;
        }
      }

      // 2. Cálculo directo de la siguiente fecha compatible dentro de [searchStartKey, endKey]
      const searchStartKey = todayKey >= startKey ? addDaysToDateKey(todayKey, 1) : startKey;
      if (searchStartKey > endKey) continue;

      for (let offset = 0; offset < 7; offset++) {
        const candidateKey = addDaysToDateKey(searchStartKey, offset);
        if (candidateKey > endKey) break;
        const candidateWeekday = getWeekdayFromDateKey(candidateKey);
        if (item.days.includes(candidateWeekday)) {
          nextCandidates.push(this.buildOccurrence(item, candidateKey, candidateWeekday));
          break;
        }
      }
    }

    currentCandidates.sort((a, b) => a.startMinutes - b.startMinutes);
    nextCandidates.sort((a, b) => {
      if (a.dateKey !== b.dateKey) return a.dateKey.localeCompare(b.dateKey);
      return a.startMinutes - b.startMinutes;
    });

    return {
      currentClass: currentCandidates[0] || null,
      nextClass: nextCandidates[0] || null
    };
  }
}

export const scheduleService = new ScheduleService();
