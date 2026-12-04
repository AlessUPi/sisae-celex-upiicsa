import { describe, expect, it } from 'vitest';
import {
  CELEX_DEFAULT_EVALUATION_SCHEMA,
  formatExactScore,
  gradeService,
} from '../../layer2_business/gradeService';
import {
  attendanceKey,
  buildDraftEvaluation,
  buildPublishedEvaluation,
  computeAttendanceStats,
  filterTeacherCourses,
  isValidAttendanceDate,
  parseScoreInput,
  upsertAttendanceRecords,
} from '../../layer2_business/teacherPortalRules';
import type { AttendanceRecord, CelexCourse, Enrollment } from '../../types';

function makeBaseEnrollment(): Enrollment {
  return {
    id: 'enr-test-01',
    folio: 'SISAE-CELEX-TEST-0001',
    alumnoId: 'alu-test-01',
    alumnoBoleta: '2099990001',
    alumnoNombre: 'Alumno Prueba',
    alumnoTipo: 'INTERNO_IPN',
    alumnoCarrera: 'Ingeniería en Informática',
    actividadId: 'celex-ing-03',
    actividadNombre: 'Inglés Intermedio 1',
    actividadCategoria: 'Inglés',
    idioma: 'Inglés',
    nivel: 'Intermedio (INT-01)',
    grupo: 'INT-01',
    profesorId: 'prof-01',
    profesorNombre: 'Mtro. Robert Vance Gallagher',
    horarioTexto: 'Lunes, Martes, Miércoles, Jueves 17:00 - 19:00',
    salon: 'Edificio CELEX - Aula 203',
    fechaInscripcion: '27/01/2026',
    estado: 'EN_CURSO',
    porcentajeAsistencia: 0,
    referenciaBancariaValidada: 'REF-TEST-01',
    montoPagado: 850,
  };
}

describe('Fase D — Reglas puras del Portal Docente (teacherPortalRules + gradeService)', () => {
  it('parseScoreInput diferencia vacío (PENDING) de 0 (VALID) y valida límites y decimales', () => {
    expect(parseScoreInput('', 40)).toEqual({ status: 'PENDING' });
    expect(parseScoreInput('   ', 40)).toEqual({ status: 'PENDING' });
    expect(parseScoreInput('0', 40)).toEqual({ status: 'VALID', score: 0 });
    expect(parseScoreInput('40', 40)).toEqual({ status: 'VALID', score: 40 });
    expect(parseScoreInput('40.5', 40).status).toBe('INVALID');
    expect(parseScoreInput('-1', 40).status).toBe('INVALID');
    expect(parseScoreInput('abc', 40).status).toBe('INVALID');
    expect(parseScoreInput('12.345', 40).status).toBe('INVALID');
    expect(parseScoreInput('12.34', 20)).toEqual({ status: 'VALID', score: 12.34 });
  });

  it('guardar borrador MT mantiene la evaluación oculta al alumno (PENDIENTE_EVALUACION)', () => {
    const draft = buildDraftEvaluation(
      undefined,
      'MT',
      {
        mt_uso_idioma: 36,
        mt_recepcion_auditiva: 18,
        mt_recepcion_escrita: 17,
        mt_ti_actividades: 9,
        mt_writing: 9,
      },
      'Mtro. Robert Vance Gallagher'
    );
    expect(draft.ok).toBe(true);
    if (!draft.ok) return;

    expect(draft.evaluation.mtPublished).toBe(false);
    expect(draft.evaluation.fnPublished).toBe(false);
    expect(draft.evaluation.publicada).toBe(false);

    const enr: Enrollment = { ...makeBaseEnrollment(), evaluacion: draft.evaluation };
    const studentView = gradeService.resolveEnrollmentGrade(enr, undefined, []);
    expect(studentView.status).toBe('PENDIENTE_EVALUACION');
    expect(studentView.mt.published).toBe(false);
    expect(studentView.mt.total).toBeNull();
  });

  it('publicar MT habilita visibilidad independiente al alumno y rechaza bloques incompletos o ya publicados', () => {
    const partial = buildDraftEvaluation(
      undefined,
      'MT',
      {
        mt_uso_idioma: 30,
        mt_recepcion_auditiva: null,
        mt_recepcion_escrita: 15,
        mt_ti_actividades: 8,
        mt_writing: 8,
      },
      'Mtro. Robert Vance Gallagher'
    );
    expect(partial.ok).toBe(true);
    if (!partial.ok) return;

    const failIncomplete = buildPublishedEvaluation(
      partial.evaluation,
      'MT',
      '2026-03-01T12:00:00.000Z',
      'Mtro. Robert Vance Gallagher'
    );
    expect(failIncomplete.ok).toBe(false);

    const completeDraft = buildDraftEvaluation(
      undefined,
      'MT',
      {
        mt_uso_idioma: 35,
        mt_recepcion_auditiva: 18,
        mt_recepcion_escrita: 17,
        mt_ti_actividades: 9,
        mt_writing: 9,
      },
      'Mtro. Robert Vance Gallagher'
    );
    expect(completeDraft.ok).toBe(true);
    if (!completeDraft.ok) return;

    const pubMt = buildPublishedEvaluation(
      completeDraft.evaluation,
      'MT',
      '2026-03-01T12:00:00.000Z',
      'Mtro. Robert Vance Gallagher'
    );
    expect(pubMt.ok).toBe(true);
    if (!pubMt.ok) return;

    expect(pubMt.blockTotal).toBe(88);
    expect(pubMt.finalScore).toBeNull();

    const enr: Enrollment = { ...makeBaseEnrollment(), evaluacion: pubMt.evaluation };
    const studentView = gradeService.resolveEnrollmentGrade(enr, undefined, []);
    expect(studentView.status).toBe('MT_PUBLICADA');
    expect(studentView.mt.published).toBe(true);
    expect(studentView.mt.total).toBe(88);
    expect(studentView.fn.published).toBe(false);

    // No se puede volver a guardar borrador ni republicar un bloque ya publicado
    const redraft = buildDraftEvaluation(pubMt.evaluation, 'MT', {
      mt_uso_idioma: 40,
      mt_recepcion_auditiva: 20,
      mt_recepcion_escrita: 20,
      mt_ti_actividades: 10,
      mt_writing: 10,
    }, 'Mtro. Robert Vance Gallagher');
    expect(redraft.ok).toBe(false);

    const repub = buildPublishedEvaluation(
      pubMt.evaluation,
      'MT',
      '2026-03-02T12:00:00.000Z',
      'Mtro. Robert Vance Gallagher'
    );
    expect(repub.ok).toBe(false);
  });

  it('calcula (MT + FN)/2 sin redondeos engañosos (79+81=80 Acreditado; 79.5+80.4=79.95 No acreditado)', () => {
    const mt79 = buildDraftEvaluation(undefined, 'MT', {
      mt_uso_idioma: 39,
      mt_recepcion_auditiva: 10,
      mt_recepcion_escrita: 10,
      mt_ti_actividades: 10,
      mt_writing: 10,
    }, 'Docente');
    expect(mt79.ok).toBe(true);
    if (!mt79.ok) return;

    const pubMt79 = buildPublishedEvaluation(mt79.evaluation, 'MT', '2026-03-01T10:00:00Z', 'Docente');
    expect(pubMt79.ok).toBe(true);
    if (!pubMt79.ok) return;

    const fn81 = buildDraftEvaluation(pubMt79.evaluation, 'FN', {
      fn_uso_idioma: 31,
      fn_recepcion_auditiva: 10,
      fn_proyecto_lectura: 10,
      fn_ti_escrita: 10,
      fn_ti_oral: 10,
      fn_ti_etapas_restantes: 10,
    }, 'Docente');
    expect(fn81.ok).toBe(true);
    if (!fn81.ok) return;

    const pubBoth80 = buildPublishedEvaluation(fn81.evaluation, 'FN', '2026-03-10T10:00:00Z', 'Docente');
    expect(pubBoth80.ok).toBe(true);
    if (!pubBoth80.ok) return;
    expect(pubBoth80.finalScore).toBe(80);
    expect(pubBoth80.accredited).toBe(true);

    // Caso 79.5 y 80.4 -> 79.95 -> NO_ACREDITADO
    const mt795 = buildDraftEvaluation(undefined, 'MT', {
      mt_uso_idioma: 39.5,
      mt_recepcion_auditiva: 10,
      mt_recepcion_escrita: 10,
      mt_ti_actividades: 10,
      mt_writing: 10,
    }, 'Docente');
    expect(mt795.ok).toBe(true);
    if (!mt795.ok) return;
    const pubMt795 = buildPublishedEvaluation(mt795.evaluation, 'MT', '2026-03-01T10:00:00Z', 'Docente');
    expect(pubMt795.ok).toBe(true);
    if (!pubMt795.ok) return;

    const fn804 = buildDraftEvaluation(pubMt795.evaluation, 'FN', {
      fn_uso_idioma: 30.4,
      fn_recepcion_auditiva: 10,
      fn_proyecto_lectura: 10,
      fn_ti_escrita: 10,
      fn_ti_oral: 10,
      fn_ti_etapas_restantes: 10,
    }, 'Docente');
    expect(fn804.ok).toBe(true);
    if (!fn804.ok) return;
    const pubBoth7995 = buildPublishedEvaluation(fn804.evaluation, 'FN', '2026-03-10T10:00:00Z', 'Docente');
    expect(pubBoth7995.ok).toBe(true);
    if (!pubBoth7995.ok) return;

    expect(pubBoth7995.finalScore).toBeCloseTo(79.95, 6);
    expect(pubBoth7995.accredited).toBe(false);
    expect(Number(formatExactScore(pubBoth7995.finalScore, CELEX_DEFAULT_EVALUATION_SCHEMA.passingScore))).toBeLessThan(80);
  });

  it('distingue calificación de 0 (publicable con total 0) de criterio vacío (bloqueado)', () => {
    const allZero = buildDraftEvaluation(undefined, 'MT', {
      mt_uso_idioma: 0,
      mt_recepcion_auditiva: 0,
      mt_recepcion_escrita: 0,
      mt_ti_actividades: 0,
      mt_writing: 0,
    }, 'Docente');
    expect(allZero.ok).toBe(true);
    if (!allZero.ok) return;

    const pubZero = buildPublishedEvaluation(allZero.evaluation, 'MT', '2026-03-01T10:00:00Z', 'Docente');
    expect(pubZero.ok).toBe(true);
    if (!pubZero.ok) return;
    expect(pubZero.blockTotal).toBe(0);

    const oneNull = buildDraftEvaluation(undefined, 'MT', {
      mt_uso_idioma: 0,
      mt_recepcion_auditiva: 0,
      mt_recepcion_escrita: null,
      mt_ti_actividades: 0,
      mt_writing: 0,
    }, 'Docente');
    expect(oneNull.ok).toBe(true);
    if (!oneNull.ok) return;
    const pubOneNull = buildPublishedEvaluation(oneNull.evaluation, 'MT', '2026-03-01T10:00:00Z', 'Docente');
    expect(pubOneNull.ok).toBe(false);
  });

  it('asistencia: clave única previene duplicados en upsert y computeAttendanceStats calcula correctamente', () => {
    expect(computeAttendanceStats([])).toEqual({
      sesiones: 0,
      asistencias: 0,
      retardos: 0,
      faltas: 0,
      porcentaje: null,
    });

    const key1 = attendanceKey('celex-ing-03', 'enr-fx-01', '2026-12-03');
    const rec1: AttendanceRecord = {
      id: key1,
      groupId: 'celex-ing-03',
      enrollmentId: 'enr-fx-01',
      alumnoId: 'alu-fx-01',
      teacherId: 'prof-01',
      fecha: '2026-12-03',
      estado: 'FALTA',
      registradoEn: '2026-12-03T18:00:00Z',
    };
    const first = upsertAttendanceRecords([], [rec1]);
    expect(first.created).toBe(1);
    expect(first.updated).toBe(0);

    const updatedRec: AttendanceRecord = { ...rec1, estado: 'RETARDO', registradoEn: '2026-12-03T18:05:00Z' };
    const second = upsertAttendanceRecords(first.records, [updatedRec]);
    expect(second.created).toBe(0);
    expect(second.updated).toBe(1);
    expect(second.records).toHaveLength(1);
    expect(second.records[0].estado).toBe('RETARDO');

    const stats = computeAttendanceStats([
      { estado: 'ASISTENCIA' },
      { estado: 'RETARDO' },
      { estado: 'FALTA' },
      { estado: 'ASISTENCIA' },
    ]);
    expect(stats).toEqual({
      sesiones: 4,
      asistencias: 2,
      retardos: 1,
      faltas: 1,
      porcentaje: 75,
    });
  });

  it('filtra cursos estrictamente por profesorId estable y valida fechas de asistencia', () => {
    const baseCourse = (id: string, profesorId: string, profesorNombre: string): CelexCourse => ({
      id,
      nombre: id,
      idioma: 'Inglés',
      categoria: 'Inglés',
      nivel: 'Intermedio',
      subnivel: 'INT-01',
      modalidad: 'Regular',
      profesorId,
      profesorNombre,
      cupoMaximo: 25,
      cupoOcupado: 10,
      salonOEspacio: 'Aula 101',
      dias: ['Lunes', 'Miércoles'],
      horaInicio: '17:00',
      horaFin: '19:00',
      turno: 'Vespertino',
      creditosElectiva: 3,
      costoInterno: 850,
      costoExterno: 1450,
      descripcion: '',
      requisitos: '',
      imagenUrl: '',
      activa: true,
      semestrePeriodo: '2026-2',
    });

    const filtered = filterTeacherCourses(
      [
        baseCourse('c-1', 'prof-01', 'Mtro. Robert Vance Gallagher'),
        baseCourse('c-2', 'prof-99', 'Mtro. Robert Vance Gallagher (homónimo)'),
      ],
      'prof-01'
    );
    expect(filtered.map((c) => c.id)).toEqual(['c-1']);

    // 2026-12-02 es Miércoles; 2026-12-04 es Viernes (fuera de días); 2026-12-09 futuro
    expect(isValidAttendanceDate('2026-12-02', '2026-12-03', ['Lunes', 'Miércoles']).valid).toBe(true);
    expect(isValidAttendanceDate('2026-12-04', '2026-12-03', ['Lunes', 'Miércoles']).valid).toBe(false);
    expect(isValidAttendanceDate('2026-12-09', '2026-12-03', ['Lunes', 'Miércoles']).valid).toBe(false);
  });
});
