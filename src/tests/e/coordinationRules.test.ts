import { describe, it, expect } from 'vitest';
import {
  classifyEvaluationStatus,
  computeEffectiveOccupancy,
  detectScheduleConflicts,
  findNewConflictsForGroup,
  normalizeRoom,
  toCsv,
  validateGroupInput,
  validateTeacherInput,
  validateTimeInterval,
  type ScheduleSlot,
} from '../../layer2_business/coordinationRules';
import { resolveEnrollmentEvaluationFlags } from '../../layer2_business/teacherPortalRules';
import type { Enrollment } from '../../types';

function makeSlot(overrides: Partial<ScheduleSlot>): ScheduleSlot {
  return {
    groupId: 'g-1',
    codigo: 'G-01',
    nombre: 'Curso Demo',
    idioma: 'Inglés',
    teacherId: 'prof-01',
    teacherName: 'Docente 1',
    salon: 'Edificio CELEX - Aula 101',
    dias: ['Lunes'],
    horaInicio: '08:00',
    horaFin: '10:00',
    periodo: '2026-2',
    activa: true,
    ...overrides,
  };
}

describe('Fase E — Reglas puras del Portal de Coordinación (coordinationRules)', () => {
  it('[E14-10/11/12] detecta empalmes de docente y de salón (con normalización), y acepta bloques consecutivos', () => {
    const teacherOverlap = detectScheduleConflicts([
      makeSlot({ groupId: 'g-a', codigo: 'A', salon: 'Aula 101', dias: ['Sábado'], horaInicio: '08:00', horaFin: '14:00' }),
      makeSlot({ groupId: 'g-b', codigo: 'B', salon: 'Lab 3', dias: ['Sábado'], horaInicio: '09:00', horaFin: '13:00' }),
    ]);
    expect(teacherOverlap).toHaveLength(1);
    expect(teacherOverlap[0].tipo).toBe('DOCENTE');
    expect(teacherOverlap[0].dia).toBe('Sábado');

    const roomOverlap = detectScheduleConflicts([
      makeSlot({
        groupId: 'g-r1',
        teacherId: 'prof-01',
        salon: 'Edificio CELEX - Salón 202',
        dias: ['Martes'],
        horaInicio: '08:00',
        horaFin: '10:00',
      }),
      makeSlot({
        groupId: 'g-r2',
        teacherId: 'prof-02',
        salon: '  edificio celex - salon 202 ',
        dias: ['Martes'],
        horaInicio: '09:30',
        horaFin: '11:30',
      }),
    ]);
    expect(roomOverlap).toHaveLength(1);
    expect(roomOverlap[0].tipo).toBe('SALON');
    expect(normalizeRoom('  Edificio CELEX - Salón 202 ')).toBe('edificio celex - salon 202');

    // Horarios consecutivos: 08:00-10:00 y 10:00-12:00 mismo docente y mismo salón -> 0 conflictos
    const consecutive = detectScheduleConflicts([
      makeSlot({ groupId: 'g-c1', horaInicio: '08:00', horaFin: '10:00' }),
      makeSlot({ groupId: 'g-c2', horaInicio: '10:00', horaFin: '12:00' }),
    ]);
    expect(consecutive).toHaveLength(0);

    // Periodos distintos no chocan entre sí
    const differentPeriods = detectScheduleConflicts([
      makeSlot({ groupId: 'g-p1', periodo: '2026-1' }),
      makeSlot({ groupId: 'g-p2', periodo: '2026-2' }),
    ]);
    expect(differentPeriods).toHaveLength(0);

    const added = findNewConflictsForGroup(teacherOverlap, [
      ...teacherOverlap,
      ...roomOverlap,
    ], 'g-r1');
    expect(added).toHaveLength(1);
  });

  it('[E14-13] rechaza intervalos horarios inválidos o donde fin <= inicio', () => {
    expect(validateTimeInterval('10:00', '10:00').ok).toBe(false);
    expect(validateTimeInterval('12:00', '10:00').ok).toBe(false);
    expect(validateTimeInterval('25:00', '26:00').ok).toBe(false);
    expect(validateTimeInterval('08:00', '10:00').ok).toBe(true);
  });

  it('valida entradas de alta/edición de grupos y docentes y ocupación efectiva', () => {
    expect(computeEffectiveOccupancy(17, 4)).toBe(17);
    expect(computeEffectiveOccupancy(1, 5)).toBe(5);

    const badGroup = validateGroupInput(
      {
        nombre: 'Inglés Demo',
        idioma: 'Inglés',
        nivel: 'Básico',
        codigoGrupo: 'BAS-01',
        modalidad: 'Regular',
        turno: 'Matutino',
        semestrePeriodo: '2026-2',
        cupoMaximo: 15,
        salonOEspacio: 'Aula 101',
        dias: ['Lunes'],
        horaInicio: '08:00',
        horaFin: '10:00',
      },
      { minCupo: 17 }
    );
    expect(badGroup.ok).toBe(false);

    const badTeacher = validateTeacherInput({
      nombreCompleto: 'Docente 123@',
      especialidad: 'Inglés',
      idiomas: ['Inglés'],
      certificaciones: 'CELTA',
      correo: 'docente@ipn.mx',
      telefono: '5512345678',
      semblanza: '',
    });
    expect(badTeacher.ok).toBe(false);
  });

  it('[E14-17/24] clasifica evaluaciones (incluyendo 0 publicado distinto de pendiente) y exporta CSV seguro', () => {
    const baseEnr: Enrollment = {
      id: 'enr-test',
      folio: 'FOLIO-1',
      alumnoId: 'alu-test',
      alumnoBoleta: '2026600001',
      alumnoNombre: 'Alumno Test',
      alumnoTipo: 'INTERNO_IPN',
      alumnoCarrera: 'Ingeniería en Informática',
      actividadId: 'celex-ing-01',
      actividadNombre: 'Inglés Básico 1',
      actividadCategoria: 'Inglés',
      idioma: 'Inglés',
      nivel: 'Básico',
      grupo: 'BAS-01',
      profesorId: 'prof-01',
      profesorNombre: 'Docente',
      horarioTexto: 'Lunes 07:00 - 09:00',
      salon: 'Aula 101',
      fechaInscripcion: '01/02/2026',
      estado: 'EN_CURSO',
      porcentajeAsistencia: 100,
      referenciaBancariaValidada: 'REF-1',
      montoPagado: 850,
    };

    expect(classifyEvaluationStatus(resolveEnrollmentEvaluationFlags(baseEnr))).toBe('PENDIENTE');

    const zeroPublishedMt: Enrollment = {
      ...baseEnr,
      evaluacion: {
        schemaId: 'CELEX_EVAL_2026_V1',
        schemaVersion: '1.0.0',
        publicada: true,
        mtPublished: true,
        fnPublished: false,
        mtCriteria: {
          mt_uso_idioma: 0,
          mt_recepcion_auditiva: 0,
          mt_recepcion_escrita: 0,
          mt_ti_actividades: 0,
          mt_writing: 0,
        },
        primerOrdinario: 0,
        oportunidad: 1,
      },
    };
    const zeroFlags = resolveEnrollmentEvaluationFlags(zeroPublishedMt);
    expect(zeroFlags.mtTotal).toBe(0);
    expect(zeroFlags.mtPublished).toBe(true);
    expect(classifyEvaluationStatus(zeroFlags)).toBe('PARCIAL');

    // CSV seguro con BOM, CRLF, escapado y mitigación de inyección sin dañar negativos numéricos
    expect(detectScheduleConflicts([])).toEqual([]);
    const emptyCsv = toCsv([], []);
    expect(emptyCsv.startsWith('\uFEFF')).toBe(true);

    const csv = toCsv(
      ['Nombre', 'Formula', 'Negativo', 'Coma'],
      [['Ana', '=SUM(A1:A2)', -4.5, 'Hola, "CELEX"']]
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).toContain(',-4.5,');
    expect(csv).toContain('"Hola, ""CELEX"""');
  });
});
