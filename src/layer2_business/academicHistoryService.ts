// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: LÓGICA DE NEGOCIO - HISTORIAL ACADÉMICO (ACADEMIC HISTORY SERVICE)
// ============================================================================

import { dbRepository } from '../layer3_data/dbRepository';
import { calculateCourseTemporalProgress } from '../utils/dateFormatter';
import { enrollmentService } from './enrollmentService';
import {
  ACADEMIC_PLAN_SEQUENCES,
  DEFAULT_ACADEMIC_PLAN_ID,
  gradeService,
  type StudentGradeItem
} from './gradeService';
import type { CelexCourse, Enrollment, LanguageCategory } from '../types';

export type AcademicHistoryStatus =
  | 'ACREDITADO'
  | 'NO_ACREDITADO'
  | 'CONCLUIDO_PENDIENTE'
  | 'INCONSISTENTE';

export interface AcademicHistoryRecord {
  enrollment: Enrollment;
  course?: CelexCourse;
  grade: StudentGradeItem;
  historyStatus: AcademicHistoryStatus;
  sublevelKey: string;
  normalizedLevelKey: string;
  levelDisplay: string;
  period: string;
  fechaInicio?: string;
  fechaFin?: string;
  docente: string;
  modalidad: string;
  planEstudios?: string;
  usesCatalogReference: boolean;
}

export interface AcademicHistoryIndicators {
  concludedCount: number;
  accreditedCount: number;
  notAccreditedCount: number;
  historicalAverage: number | null;
}

export interface LanguageTrajectorySummary {
  idioma: LanguageCategory;
  uniqueAccreditedLevels: Array<{ key: string; label: string }>;
  highestAccreditedLevelLabel: string | null;
  attemptsCount: number;
  accreditedAttemptsCount: number;
  notAccreditedAttemptsCount: number;
  languageAverage: number | null;
  nextLevelText: string;
  records: AcademicHistoryRecord[];
}

/**
 * Normaliza claves de nivel para evitar duplicados por mayúsculas, espacios o acentos (15.2)
 * sin fusionar niveles académicamente distintos.
 */
export const normalizeLevelKey = (raw: string): string =>
  raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

class AcademicHistoryService {
  /**
   * Construye un registro histórico priorizando datos propios de la inscripción y su instantánea
   * histórica (15.1), identificando cuando algún dato proviene solo referencialmente del catálogo actual.
   */
  public buildHistoryRecord(
    enrollment: Enrollment,
    course: CelexCourse | undefined,
    allActivities: CelexCourse[],
    referenceDate: Date = new Date()
  ): AcademicHistoryRecord | null {
    if (enrollment.estado === 'CANCELADO') {
      return null;
    }

    const snap = enrollment.historicalSnapshot;
    const fechaInicio = snap?.fechaInicio || course?.fechaInicio;
    const fechaFin = snap?.fechaFin || course?.fechaFin;

    const temporal = calculateCourseTemporalProgress(fechaInicio, fechaFin, referenceDate);
    const grade = gradeService.resolveEnrollmentGrade(enrollment, course, allActivities);

    const hasFinalPublishedResult =
      grade.status === 'ACREDITADO' || grade.status === 'NO_ACREDITADO';
    const isConcludedByPeriod = temporal.available && temporal.phase === 'FINISHED';
    const isConcludedByState = enrollment.estado === 'ACREDITADO';

    if (!hasFinalPublishedResult && !isConcludedByPeriod && !isConcludedByState) {
      return null;
    }

    let historyStatus: AcademicHistoryStatus;
    if (grade.status === 'INCONSISTENTE') {
      historyStatus = 'INCONSISTENTE';
    } else if (grade.status === 'ACREDITADO') {
      historyStatus = 'ACREDITADO';
    } else if (grade.status === 'NO_ACREDITADO') {
      historyStatus = 'NO_ACREDITADO';
    } else {
      historyStatus = 'CONCLUIDO_PENDIENTE';
    }

    const sublevelKey = (snap?.subnivel || course?.subnivel || enrollment.nivel || '').trim();
    const baseLevel = snap?.nivel || enrollment.nivel || course?.nivel || 'No disponible';
    const levelDisplay =
      sublevelKey && baseLevel !== sublevelKey
        ? `${baseLevel} (${sublevelKey})`
        : baseLevel;

    const usesCatalogReference = Boolean(
      (!snap?.periodo && course?.semestrePeriodo) ||
        (!snap?.modalidad && course?.modalidad) ||
        (!snap?.fechaInicio && course?.fechaInicio) ||
        (!snap?.fechaFin && course?.fechaFin)
    );

    const period = snap?.periodo || course?.semestrePeriodo || 'No disponible';
    const modalidad = snap?.modalidad || course?.modalidad || 'No disponible';
    const planEstudios = snap?.planEstudios || course?.planEstudios;

    return {
      enrollment,
      course,
      grade,
      historyStatus,
      sublevelKey,
      normalizedLevelKey: normalizeLevelKey(sublevelKey || levelDisplay),
      levelDisplay,
      period,
      fechaInicio,
      fechaFin,
      docente:
        enrollment.evaluacion?.docenteNombre ||
        snap?.docente ||
        enrollment.profesorNombre ||
        course?.profesorNombre ||
        'No disponible',
      modalidad,
      planEstudios,
      usesCatalogReference
    };
  }

  public getAuthenticatedStudentHistory(
    referenceDate: Date = new Date()
  ): AcademicHistoryRecord[] {
    const enrollments = enrollmentService.getEnrollmentsForAuthenticatedStudent();
    if (enrollments.length === 0) return [];
    const activities = dbRepository.getActivities();

    const records: AcademicHistoryRecord[] = [];
    for (const enr of enrollments) {
      const course = activities.find((a) => a.id === enr.actividadId);
      const rec = this.buildHistoryRecord(enr, course, activities, referenceDate);
      if (rec) records.push(rec);
    }

    return records;
  }

  public getStudentHistoryDetail(
    enrollmentId: string,
    referenceDate: Date = new Date()
  ): {
    authorized: boolean;
    record?: AcademicHistoryRecord;
    error?: string;
  } {
    const ownership = enrollmentService.getStudentEnrollmentDetail(enrollmentId);
    if (!ownership.authorized || !ownership.detail) {
      return {
        authorized: false,
        error: ownership.error || 'No tienes autorización para consultar este registro histórico.'
      };
    }

    const activities = dbRepository.getActivities();
    const record = this.buildHistoryRecord(
      ownership.detail.enrollment,
      ownership.detail.course,
      activities,
      referenceDate
    );

    if (!record) {
      return {
        authorized: false,
        error: 'Esta inscripción aún no forma parte del historial académico concluido.'
      };
    }

    return { authorized: true, record };
  }

  public computeIndicators(records: AcademicHistoryRecord[]): AcademicHistoryIndicators {
    const concludedCount = records.length;
    const accreditedCount = records.filter((r) => r.historyStatus === 'ACREDITADO').length;
    const notAccreditedCount = records.filter((r) => r.historyStatus === 'NO_ACREDITADO').length;

    const gradable = records.filter(
      (r) =>
        (r.historyStatus === 'ACREDITADO' || r.historyStatus === 'NO_ACREDITADO') &&
        r.grade.finalScore !== null
    );

    const historicalAverage =
      gradable.length > 0
        ? gradable.reduce((sum, r) => sum + (r.grade.finalScore || 0), 0) / gradable.length
        : null;

    return {
      concludedCount,
      accreditedCount,
      notAccreditedCount,
      historicalAverage
    };
  }

  /**
   * Construye la trayectoria académica por idioma usando claves normalizadas (15.2)
   * y resolviendo secuencias por idioma + plan de estudios (15.3).
   */
  public buildLanguageTrajectories(
    records: AcademicHistoryRecord[],
    allActivities: CelexCourse[] = dbRepository.getActivities()
  ): LanguageTrajectorySummary[] {
    const byLanguage = new Map<LanguageCategory, AcademicHistoryRecord[]>();

    for (const rec of records) {
      const lang = rec.enrollment.historicalSnapshot?.idioma || rec.enrollment.idioma;
      const list = byLanguage.get(lang) || [];
      list.push(rec);
      byLanguage.set(lang, list);
    }

    const summaries: LanguageTrajectorySummary[] = [];

    for (const [idioma, langRecords] of byLanguage.entries()) {
      const uniqueAccreditedMap = new Map<string, string>();
      let highestSeqIdx = -1;
      let highestSublevelKey: string | null = null;
      let highestLabel: string | null = null;
      let highestPlan: string | undefined = undefined;

      for (const rec of langRecords) {
        if (rec.historyStatus !== 'ACREDITADO') continue;

        const normKey = rec.normalizedLevelKey;
        if (!uniqueAccreditedMap.has(normKey)) {
          uniqueAccreditedMap.set(normKey, rec.levelDisplay);
        }

        const planKey = rec.planEstudios?.trim() || DEFAULT_ACADEMIC_PLAN_ID;
        const planSeq = ACADEMIC_PLAN_SEQUENCES[planKey]?.[idioma];
        if (planSeq && planSeq.length > 0) {
          const seqIdx = planSeq.findIndex(
            (s) => normalizeLevelKey(s) === normalizeLevelKey(rec.sublevelKey)
          );
          if (seqIdx > highestSeqIdx) {
            highestSeqIdx = seqIdx;
            highestSublevelKey = rec.sublevelKey;
            highestLabel = rec.levelDisplay;
            highestPlan = rec.planEstudios;
          }
        }
      }

      const defaultSeq = ACADEMIC_PLAN_SEQUENCES[DEFAULT_ACADEMIC_PLAN_ID]?.[idioma];
      const uniqueAccreditedLevels = Array.from(uniqueAccreditedMap.entries()).map(([key, label]) => ({
        key,
        label
      }));

      if (defaultSeq && defaultSeq.length > 0) {
        uniqueAccreditedLevels.sort((a, b) => {
          const idxA = defaultSeq.findIndex((s) => normalizeLevelKey(s) === a.key);
          const idxB = defaultSeq.findIndex((s) => normalizeLevelKey(s) === b.key);
          if (idxA !== -1 && idxB !== -1) return idxA - idxB;
          return a.label.localeCompare(b.label, 'es-MX');
        });
      }

      const gradable = langRecords.filter(
        (r) =>
          (r.historyStatus === 'ACREDITADO' || r.historyStatus === 'NO_ACREDITADO') &&
          r.grade.finalScore !== null
      );

      const languageAverage =
        gradable.length > 0
          ? gradable.reduce((sum, r) => sum + (r.grade.finalScore || 0), 0) / gradable.length
          : null;

      const nextLevelText = highestSublevelKey
        ? gradeService.resolveNextLevel(idioma, highestSublevelKey, true, allActivities, highestPlan)
        : 'Nivel siguiente no disponible';

      summaries.push({
        idioma,
        uniqueAccreditedLevels,
        highestAccreditedLevelLabel: highestLabel,
        attemptsCount: langRecords.length,
        accreditedAttemptsCount: langRecords.filter((r) => r.historyStatus === 'ACREDITADO').length,
        notAccreditedAttemptsCount: langRecords.filter((r) => r.historyStatus === 'NO_ACREDITADO').length,
        languageAverage,
        nextLevelText,
        records: langRecords
      });
    }

    return summaries.sort((a, b) => a.idioma.localeCompare(b.idioma, 'es-MX'));
  }
}

export const academicHistoryService = new AcademicHistoryService();
