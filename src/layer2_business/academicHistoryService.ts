// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: LÓGICA DE NEGOCIO - HISTORIAL ACADÉMICO (ACADEMIC HISTORY SERVICE)
// ============================================================================

import { dbRepository } from '../layer3_data/dbRepository';
import { calculateCourseTemporalProgress } from '../utils/dateFormatter';
import { enrollmentService } from './enrollmentService';
import {
  ACADEMIC_LEVEL_SEQUENCES,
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
  levelDisplay: string;
  period: string;
  fechaInicio?: string;
  fechaFin?: string;
  docente: string;
  modalidad: string;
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

class AcademicHistoryService {
  /**
   * Construye un registro histórico si la inscripción está concluida o cuenta con
   * una evaluación final válida y publicada (excluyendo CANCELADO).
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

    const temporal = calculateCourseTemporalProgress(
      course?.fechaInicio,
      course?.fechaFin,
      referenceDate
    );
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
      // Aunque haya concluido el periodo, nunca se infiere acreditación sin evaluación final publicada
      historyStatus = 'CONCLUIDO_PENDIENTE';
    }

    const sublevelKey = (course?.subnivel || enrollment.nivel || '').trim();
    const baseLevel = course?.nivel || enrollment.nivel || 'No disponible';
    const levelDisplay =
      course?.subnivel && baseLevel !== course.subnivel
        ? `${baseLevel} (${course.subnivel})`
        : baseLevel;

    return {
      enrollment,
      course,
      grade,
      historyStatus,
      sublevelKey,
      levelDisplay,
      period: course?.semestrePeriodo || 'No disponible',
      fechaInicio: course?.fechaInicio,
      fechaFin: course?.fechaFin,
      docente:
        enrollment.evaluacion?.docenteNombre ||
        enrollment.profesorNombre ||
        course?.profesorNombre ||
        'No disponible',
      modalidad: course?.modalidad || 'No disponible'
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
   * Construye la trayectoria académica por idioma:
   * - Conserva todos los intentos (incluidos niveles repetidos).
   * - Calcula niveles únicos acreditados sin duplicar repeticiones.
   * - Determina el último nivel acreditado según la secuencia académica del idioma, no por orden cronológico.
   */
  public buildLanguageTrajectories(
    records: AcademicHistoryRecord[],
    allActivities: CelexCourse[] = dbRepository.getActivities()
  ): LanguageTrajectorySummary[] {
    const byLanguage = new Map<LanguageCategory, AcademicHistoryRecord[]>();

    for (const rec of records) {
      const lang = rec.enrollment.idioma;
      const list = byLanguage.get(lang) || [];
      list.push(rec);
      byLanguage.set(lang, list);
    }

    const summaries: LanguageTrajectorySummary[] = [];

    for (const [idioma, langRecords] of byLanguage.entries()) {
      const sequence = ACADEMIC_LEVEL_SEQUENCES[idioma];
      const uniqueAccreditedMap = new Map<string, string>();
      let highestSeqIdx = -1;
      let highestSublevelKey: string | null = null;
      let highestLabel: string | null = null;

      for (const rec of langRecords) {
        if (rec.historyStatus !== 'ACREDITADO') continue;

        const key = (rec.sublevelKey || rec.levelDisplay).trim();
        if (!uniqueAccreditedMap.has(key)) {
          uniqueAccreditedMap.set(key, rec.levelDisplay);
        }

        if (sequence && sequence.length > 0) {
          const seqIdx = sequence.indexOf(rec.sublevelKey);
          if (seqIdx > highestSeqIdx) {
            highestSeqIdx = seqIdx;
            highestSublevelKey = rec.sublevelKey;
            highestLabel = rec.levelDisplay;
          }
        }
      }

      const uniqueAccreditedLevels = Array.from(uniqueAccreditedMap.entries()).map(([key, label]) => ({
        key,
        label
      }));

      // Ordenar niveles únicos acreditados según secuencia cuando esté disponible
      if (sequence && sequence.length > 0) {
        uniqueAccreditedLevels.sort((a, b) => {
          const idxA = sequence.indexOf(a.key);
          const idxB = sequence.indexOf(b.key);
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
        ? gradeService.resolveNextLevel(idioma, highestSublevelKey, true, allActivities)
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
