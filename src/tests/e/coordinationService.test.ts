import { describe, it, expect, beforeEach } from 'vitest';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import { coordinationService } from '../../layer2_business/coordinationService';
import { scheduleService } from '../../layer2_business/scheduleService';
import { findLatestValidClassDate } from '../../layer2_business/teacherPortalRules';
import { teacherPortalService } from '../../layer2_business/teacherPortalService';
import { dbRepository } from '../../layer3_data/dbRepository';
import { notificationRepository } from '../../layer3_data/notificationRepository';
import { teacherPortalRepository } from '../../layer3_data/teacherPortalRepository';

const DEMO_INPUT: AuthConfigInput = {
  rawMode: 'DEMO_ISOLATED',
  rawSupabaseUrl: undefined,
  rawSupabaseKey: undefined,
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

const SUPABASE_INPUT: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'http://127.0.0.1:54321',
  rawSupabaseKey: 'sb_publishable_synthetic_sandbox_test_key_003',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

describe('Fase E — Portal de Coordinación Integral (coordinationService)', () => {
  beforeEach(() => {
    setAuthConfigInputOverrideForTests(DEMO_INPUT);
    dbRepository.initDatabase();
    const loginRes = loginWithIndividualTestCredential('coordinador');
    expect(loginRes.success).toBe(true);
    const fxRes = coordinationService.ensureFixtures();
    expect(fxRes.ok).toBe(true);
  });

  it('[E14-1/2/3] permite acceso al coordinador y bloquea roles no autorizados o modo SUPABASE_AUTH', () => {
    expect(coordinationService.getDashboard().ok).toBe(true);

    // Docente no autorizado
    authService.logout();
    loginWithIndividualTestCredential('rvanceg@ipn.mx');
    expect(coordinationService.getDashboard().ok).toBe(false);
    expect(
      coordinationService.createTeacher({
        nombreCompleto: 'Docente Bloqueado',
        especialidad: 'Inglés',
        idiomas: ['Inglés'],
        certificaciones: '',
        correo: 'bloqueado@ipn.mx',
        telefono: '5511223344',
        semblanza: '',
      }).ok
    ).toBe(false);
    expect(coordinationService.assignTeacher('celex-ing-02', 'prof-01').ok).toBe(false);
    expect(
      coordinationService.updateGroupSchedule('celex-ing-01', {
        dias: ['Lunes'],
        horaInicio: '07:00',
        horaFin: '09:00',
        salon: 'Aula 101',
      }).ok
    ).toBe(false);

    // Alumno no autorizado
    authService.logout();
    loginWithIndividualTestCredential('2023600123');
    expect(coordinationService.getDashboard().ok).toBe(false);

    // Sesión cerrada
    authService.logout();
    expect(coordinationService.getDashboard().ok).toBe(false);

    // Bloqueo SUPABASE_AUTH (fail-closed, sin fallback a demo)
    setAuthConfigInputOverrideForTests(SUPABASE_INPUT);
    expect(coordinationService.getDashboard().ok).toBe(false);
    expect(coordinationService.listTeachers().ok).toBe(false);
    expect(coordinationService.listGroups().ok).toBe(false);
    expect(coordinationService.getReports().ok).toBe(false);
    expect(coordinationService.getFaqs().ok).toBe(false);
  });

  it('[E14-4] calcula indicadores dinámicamente desde los datos existentes', () => {
    const dashBefore = coordinationService.getDashboard();
    expect(dashBefore.ok).toBe(true);
    if (!dashBefore.ok) return;

    const realActiveTeachers = dbRepository.getTeachers().filter((t) => t.activo).length;
    expect(dashBefore.data.docentesActivos).toBe(realActiveTeachers);
    const beforeUnassigned = dashBefore.data.gruposSinDocente;

    // Crear un grupo sin docente incrementa gruposSinDocente
    const createRes = coordinationService.createGroup({
      nombre: 'Inglés Básico Sin Docente',
      idioma: 'Inglés',
      nivel: 'Básico',
      codigoGrupo: 'BAS-99',
      modalidad: 'Regular',
      turno: 'Matutino',
      semestrePeriodo: '2026-2',
      cupoMaximo: 20,
      salonOEspacio: 'Aula Temporal E1',
      dias: ['Viernes'],
      horaInicio: '10:00',
      horaFin: '12:00',
    });
    expect(createRes.ok).toBe(true);

    const dashAfter = coordinationService.getDashboard();
    expect(dashAfter.ok).toBe(true);
    if (!dashAfter.ok) return;
    expect(dashAfter.data.gruposSinDocente).toBe(beforeUnassigned + 1);
  });

  it('[E14-5/6] gestiona alta, edición e inactivación controlada de docentes sin pérdida histórica', () => {
    const createRes = coordinationService.createTeacher({
      nombreCompleto: 'Mtra. Sofía Herrera Campos',
      especialidad: 'Inglés Técnico e Interpretación',
      idiomas: ['Inglés'],
      certificaciones: 'CELTA, TOEFL ITP',
      correo: 'sherrerac@ipn.mx',
      telefono: '5512345678',
      semblanza: 'Docente invitada de prueba.',
    });
    expect(createRes.ok).toBe(true);
    if (!createRes.ok) return;
    expect(createRes.data.id).toBe('prof-06');
    expect(createRes.data.password).toBeUndefined();

    // Correo duplicado y teléfono inválido rechazados
    expect(
      coordinationService.createTeacher({
        nombreCompleto: 'Otra Persona Valida',
        especialidad: 'Francés',
        idiomas: ['Francés'],
        certificaciones: '',
        correo: 'sherrerac@ipn.mx',
        telefono: '5599887766',
        semblanza: '',
      }).ok
    ).toBe(false);
    expect(
      coordinationService.updateTeacher('prof-06', {
        nombreCompleto: 'Mtra. Sofía Herrera Campos',
        especialidad: 'Inglés Técnico',
        idiomas: ['Inglés'],
        certificaciones: 'CELTA',
        correo: 'sherrerac@ipn.mx',
        telefono: '123',
        semblanza: '',
      }).ok
    ).toBe(false);

    const updateRes = coordinationService.updateTeacher('prof-06', {
      nombreCompleto: 'Mtra. Sofía Herrera Campos',
      especialidad: 'Inglés Técnico Avanzado',
      idiomas: ['Inglés'],
      certificaciones: 'CELTA',
      correo: 'sherrerac@ipn.mx',
      telefono: '5598765432',
      semblanza: 'Actualizada.',
    });
    expect(updateRes.ok).toBe(true);
    expect(dbRepository.getTeacherById('prof-06')?.especialidad).toBe('Inglés Técnico Avanzado');

    // No permite inactivar a prof-01 por tener grupos vigentes
    expect(coordinationService.setTeacherActive('prof-01', false).ok).toBe(false);

    // Inactivar a prof-06 (sin grupos) sí procede, permanece en catálogo y no se puede asignar
    const inactRes = coordinationService.setTeacherActive('prof-06', false);
    expect(inactRes.ok).toBe(true);
    expect(dbRepository.getTeacherById('prof-06')?.activo).toBe(false);
    expect(coordinationService.assignTeacher('celex-ing-02', 'prof-06').ok).toBe(false);

    // Docente inactivo tampoco puede operar en TeacherPortalService
    authService.logout();
    loginWithIndividualTestCredential('sherrerac@ipn.mx');
    expect(teacherPortalService.getDashboard().ok).toBe(false);

    // Reactivación como coordinador
    authService.logout();
    loginWithIndividualTestCredential('coordinador');
    expect(coordinationService.setTeacherActive('prof-06', true).ok).toBe(true);
  });

  it('[E14-7/8] crea/edita grupos y valida códigos únicos y cupos mínimos', () => {
    const createOk = coordinationService.createGroup({
      nombre: 'Inglés Básico 7 (Regular)',
      idioma: 'Inglés',
      nivel: 'Básico',
      codigoGrupo: 'BAS-07',
      modalidad: 'Regular',
      turno: 'Matutino',
      semestrePeriodo: '2026-2',
      cupoMaximo: 25,
      salonOEspacio: 'Aula Demo E1',
      dias: ['Lunes'],
      horaInicio: '07:00',
      horaFin: '09:00',
    });
    expect(createOk.ok).toBe(true);
    if (!createOk.ok) return;

    // Código duplicado mismo idioma y periodo
    const dupRes = coordinationService.createGroup({
      nombre: 'Duplicado',
      idioma: 'Inglés',
      nivel: 'Básico',
      codigoGrupo: 'BAS-01',
      modalidad: 'Regular',
      turno: 'Matutino',
      semestrePeriodo: '2026-2',
      cupoMaximo: 20,
      salonOEspacio: 'Aula Demo E2',
      dias: ['Viernes'],
      horaInicio: '07:00',
      horaFin: '09:00',
    });
    expect(dupRes.ok).toBe(false);

    // Edición de nombre de grupo
    const editRes = coordinationService.updateGroup(createOk.data.groupId, {
      nombre: 'Inglés Básico 7 (Actualizado)',
      idioma: 'Inglés',
      nivel: 'Básico',
      codigoGrupo: 'BAS-07',
      modalidad: 'Regular',
      turno: 'Matutino',
      semestrePeriodo: '2026-2',
      cupoMaximo: 25,
      salonOEspacio: 'Aula Demo E1',
      dias: ['Lunes'],
      horaInicio: '07:00',
      horaFin: '09:00',
    });
    expect(editRes.ok).toBe(true);
    if (editRes.ok) {
      expect(editRes.data.nombre).toBe('Inglés Básico 7 (Actualizado)');
    }

    // celex-ing-03 tiene cupoOcupado 17 -> rechaza 16 y acepta 17
    const ing03 = dbRepository.getActivityById('celex-ing-03')!;
    const tooLowCupo = coordinationService.updateGroup('celex-ing-03', {
      nombre: ing03.nombre,
      idioma: ing03.idioma,
      nivel: ing03.nivel,
      codigoGrupo: ing03.codigoGrupo || ing03.subnivel,
      modalidad: ing03.modalidad,
      turno: ing03.turno,
      semestrePeriodo: ing03.semestrePeriodo,
      cupoMaximo: 16,
      salonOEspacio: ing03.salonOEspacio,
      dias: ing03.dias,
      horaInicio: ing03.horaInicio,
      horaFin: ing03.horaFin,
    });
    expect(tooLowCupo.ok).toBe(false);

    const exactCupo = coordinationService.updateGroup('celex-ing-03', {
      nombre: ing03.nombre,
      idioma: ing03.idioma,
      nivel: ing03.nivel,
      codigoGrupo: ing03.codigoGrupo || ing03.subnivel,
      modalidad: ing03.modalidad,
      turno: ing03.turno,
      semestrePeriodo: ing03.semestrePeriodo,
      cupoMaximo: 17,
      salonOEspacio: ing03.salonOEspacio,
      dias: ing03.dias,
      horaInicio: ing03.horaInicio,
      horaFin: ing03.horaFin,
    });
    expect(exactCupo.ok).toBe(true);
  });

  it('[E14-9/10/11/12/13/14] asigna, valida conflictos semilla y consecutivos, rechaza intervalos inválidos y preserva historial', () => {
    // Seed conflict: 3 pares DOCENTE en sábado para prof-01 sin modificar datos
    const activitiesBefore = JSON.parse(JSON.stringify(dbRepository.getActivities()));
    const enrollmentsBefore = JSON.parse(JSON.stringify(dbRepository.getEnrollments()));
    const conflictsRes = coordinationService.getConflicts();
    expect(conflictsRes.ok).toBe(true);
    if (!conflictsRes.ok) return;
    expect(conflictsRes.data.filter((c) => c.tipo === 'DOCENTE' && c.dia === 'Sábado').length).toBe(3);
    expect(dbRepository.getActivities()).toEqual(activitiesBefore);
    expect(dbRepository.getEnrollments()).toEqual(enrollmentsBefore);

    // Nuevo grupo sábado 10:00-12:00 al asignarse a prof-01 choca y se rechaza
    const satGroup = coordinationService.createGroup({
      nombre: 'Inglés Sabatino Extra',
      idioma: 'Inglés',
      nivel: 'Avanzado',
      codigoGrupo: 'AVZ-SAB',
      modalidad: 'Sabatino',
      turno: 'Sabatino',
      semestrePeriodo: '2026-2',
      cupoMaximo: 20,
      salonOEspacio: 'Aula Sabatina 9',
      dias: ['Sábado'],
      horaInicio: '10:00',
      horaFin: '12:00',
    });
    expect(satGroup.ok).toBe(true);
    if (satGroup.ok) {
      const conflictAssign = coordinationService.assignTeacher(satGroup.data.groupId, 'prof-01');
      expect(conflictAssign.ok).toBe(false);
    }

    // Consecutivo sábado 14:00-15:00 para prof-01 sí pasa (BAS-SAB es 08:00-14:00)
    const consecutiveGroup = coordinationService.createGroup({
      nombre: 'Inglés Sabatino Consecutivo',
      idioma: 'Inglés',
      nivel: 'Avanzado',
      codigoGrupo: 'AVZ-S2',
      modalidad: 'Sabatino',
      turno: 'Sabatino',
      semestrePeriodo: '2026-2',
      cupoMaximo: 20,
      salonOEspacio: 'Aula Sabatina 10',
      dias: ['Sábado'],
      horaInicio: '14:00',
      horaFin: '15:00',
    });
    expect(consecutiveGroup.ok).toBe(true);
    if (consecutiveGroup.ok) {
      expect(coordinationService.assignTeacher(consecutiveGroup.data.groupId, 'prof-01').ok).toBe(true);
    }

    // Empalme de salón en Aula 101 Martes 08:00-10:00 (choca con celex-ing-01 L-J 07:00-09:00)
    const roomCollision = coordinationService.createGroup({
      nombre: 'Inglés Choque Salón',
      idioma: 'Inglés',
      nivel: 'Básico',
      codigoGrupo: 'BAS-RM',
      modalidad: 'Regular',
      turno: 'Matutino',
      semestrePeriodo: '2026-2',
      cupoMaximo: 20,
      salonOEspacio: 'Edificio CELEX - Aula 101',
      dias: ['Martes'],
      horaInicio: '08:00',
      horaFin: '10:00',
    });
    expect(roomCollision.ok).toBe(false);

    // Consecutivo de salón en Aula 101 Lunes 09:00-11:00 sí pasa
    const roomConsecutive = coordinationService.createGroup({
      nombre: 'Inglés Consecutivo Salón',
      idioma: 'Inglés',
      nivel: 'Básico',
      codigoGrupo: 'BAS-C2',
      modalidad: 'Regular',
      turno: 'Matutino',
      semestrePeriodo: '2026-2',
      cupoMaximo: 20,
      salonOEspacio: 'Edificio CELEX - Aula 101',
      dias: ['Lunes'],
      horaInicio: '09:00',
      horaFin: '11:00',
    });
    expect(roomConsecutive.ok).toBe(true);

    // Intervalo inválido en updateGroupSchedule deja intacto el curso
    const ing01Before = JSON.parse(JSON.stringify(dbRepository.getActivityById('celex-ing-01')));
    const badSched = coordinationService.updateGroupSchedule('celex-ing-01', {
      dias: ['Lunes'],
      horaInicio: '10:00',
      horaFin: '09:00',
      salon: 'Aula 101',
    });
    expect(badSched.ok).toBe(false);
    expect(dbRepository.getActivityById('celex-ing-01')).toEqual(ing01Before);

    // Reasignación válida y conservación histórica (enr-02 ACREDITADO no cambia)
    const enr02Before = JSON.parse(JSON.stringify(dbRepository.getEnrollmentById('enr-02')));
    expect(coordinationService.assignTeacher('celex-ing-02', 'prof-01').ok).toBe(true);
    expect(coordinationService.assignTeacher('celex-ing-02', 'prof-01').ok).toBe(false); // duplicada
    expect(coordinationService.assignTeacher('celex-fra-01', 'prof-01').ok).toBe(false); // incompatible
    const enr02After = dbRepository.getEnrollmentById('enr-02')!;
    expect(enr02After.profesorId).toBe('prof-02');
    expect(enr02After.evaluacion).toEqual(enr02Before.evaluacion);
  });

  it('[E14-15/16/17/18/19] supervisa alumnos sin pagos, asistencias y evaluaciones MT/FN con caso Mateo 88.5', () => {
    const enrolledRes = coordinationService.getEnrolledStudents({ groupId: 'celex-ing-03' });
    expect(enrolledRes.ok).toBe(true);
    if (!enrolledRes.ok) return;
    expect(enrolledRes.data.length).toBe(4);
    for (const row of enrolledRes.data) {
      expect('montoPagado' in row).toBe(false);
      expect('referenciaBancariaValidada' in row).toBe(false);
    }

    // No existen métodos de mutación docente en coordinationService
    expect('publishEvaluation' in coordinationService).toBe(false);
    expect('saveAttendance' in coordinationService).toBe(false);
    expect('saveEvaluationDraft' in coordinationService).toBe(false);

    const dashInitial = coordinationService.getDashboard();
    expect(dashInitial.ok).toBe(true);
    if (!dashInitial.ok) return;
    const pubBefore = dashInitial.data.evaluacionesPublicadas;
    const pendBefore = dashInitial.data.evaluacionesPendientes;

    // Docente registra asistencia y evaluaciones (Mateo, parcial, borrador y cero publicado)
    authService.logout();
    loginWithIndividualTestCredential('rvanceg@ipn.mx');
    const validDate = findLatestValidClassDate(new Date(), ['Lunes', 'Martes', 'Miércoles', 'Jueves']);
    const attSave = teacherPortalService.saveAttendance('celex-ing-03', validDate, [
      { enrollmentId: 'enr-fx-01', estado: 'ASISTENCIA' },
      { enrollmentId: 'enr-fx-02', estado: 'RETARDO' },
      { enrollmentId: 'enr-fx-03', estado: 'FALTA' },
      { enrollmentId: 'enr-fx-04', estado: 'ASISTENCIA' },
    ]);
    expect(attSave.ok).toBe(true);

    // Mateo Ortega Salinas (enr-fx-04): MT = 91, FN = 86 -> Final = 88.5 (Acreditado)
    expect(
      teacherPortalService.saveEvaluationDraft('enr-fx-04', 'MT', {
        mt_uso_idioma: 36,
        mt_recepcion_auditiva: 18,
        mt_recepcion_escrita: 18,
        mt_ti_actividades: 9,
        mt_writing: 10,
      }).ok
    ).toBe(true);
    expect(teacherPortalService.publishEvaluation('enr-fx-04', 'MT').ok).toBe(true);
    expect(
      teacherPortalService.saveEvaluationDraft('enr-fx-04', 'FN', {
        fn_uso_idioma: 34,
        fn_recepcion_auditiva: 9,
        fn_proyecto_lectura: 8,
        fn_ti_escrita: 9,
        fn_ti_oral: 8,
        fn_ti_etapas_restantes: 18,
      }).ok
    ).toBe(true);
    expect(teacherPortalService.publishEvaluation('enr-fx-04', 'FN').ok).toBe(true);

    // enr-fx-01: solo MT = 0 publicado (PARCIAL, nunca pendiente)
    expect(
      teacherPortalService.saveEvaluationDraft('enr-fx-01', 'MT', {
        mt_uso_idioma: 0,
        mt_recepcion_auditiva: 0,
        mt_recepcion_escrita: 0,
        mt_ti_actividades: 0,
        mt_writing: 0,
      }).ok
    ).toBe(true);
    expect(teacherPortalService.publishEvaluation('enr-fx-01', 'MT').ok).toBe(true);

    // enr-fx-02: solo borrador
    expect(
      teacherPortalService.saveEvaluationDraft('enr-fx-02', 'MT', {
        mt_uso_idioma: 30,
        mt_recepcion_auditiva: null,
        mt_recepcion_escrita: null,
        mt_ti_actividades: null,
        mt_writing: null,
      }).ok
    ).toBe(true);

    // Regresar a Coordinación y verificar supervisión e indicadores
    authService.logout();
    loginWithIndividualTestCredential('coordinador');

    const attSup = coordinationService.getAttendanceSupervision({ groupId: 'celex-ing-03' });
    expect(attSup.ok).toBe(true);
    if (attSup.ok) {
      expect(attSup.data.groups[0].sessions).toBe(1);
      expect(attSup.data.groups[0].asistencias).toBe(2);
      expect(attSup.data.groups[0].retardos).toBe(1);
      expect(attSup.data.groups[0].faltas).toBe(1);
    }
    const allAttSup = coordinationService.getAttendanceSupervision();
    expect(allAttSup.ok).toBe(true);
    if (allAttSup.ok) {
      expect(allAttSup.data.groupsWithoutSessions.some((g) => g.groupId === 'celex-ing-01')).toBe(true);
    }

    const evalSup = coordinationService.getEvaluationSupervision({ groupId: 'celex-ing-03' });
    expect(evalSup.ok).toBe(true);
    if (evalSup.ok) {
      const students = evalSup.data.groups[0].students;
      const mateo = students.find((s) => s.enrollmentId === 'enr-fx-04')!;
      expect(mateo.mtTotal).toBe(91);
      expect(mateo.fnTotal).toBe(86);
      expect(mateo.finalScore).toBe(88.5);
      expect(mateo.accredited).toBe(true);
      expect(mateo.status).toBe('COMPLETA');

      const fx01 = students.find((s) => s.enrollmentId === 'enr-fx-01')!;
      expect(fx01.mtTotal).toBe(0);
      expect(fx01.status).toBe('PARCIAL');

      const fx02 = students.find((s) => s.enrollmentId === 'enr-fx-02')!;
      expect(fx02.status).toBe('BORRADOR');
    }

    const dashUpdated = coordinationService.getDashboard();
    expect(dashUpdated.ok).toBe(true);
    if (dashUpdated.ok) {
      expect(dashUpdated.data.evaluacionesPublicadas).toBe(pubBefore + 3);
      expect(dashUpdated.data.evaluacionesPendientes).toBe(pendBefore - 3);
    }

    // Reasignar celex-ing-03 a prof-02 conserva las evaluaciones publicadas de Mateo
    expect(coordinationService.assignTeacher('celex-ing-03', 'prof-02').ok).toBe(true);
    const mateoAfterReassign = dbRepository.getEnrollmentById('enr-fx-04')!;
    expect(mateoAfterReassign.evaluacion?.calificacionFinal).toBe(88.5);
    expect(mateoAfterReassign.evaluacion?.mtPublished).toBe(true);
    expect(mateoAfterReassign.evaluacion?.fnPublished).toBe(true);
  });

  it('[E14-20/21/22/23/24] integra portales Coordinación -> Docente -> Alumno, persistencia, notificaciones y estados vacíos', () => {
    // 20. Coordinación -> Docente + notificaciones en ambos stores
    expect(coordinationService.assignTeacher('celex-ing-02', 'prof-01').ok).toBe(true);
    const prof02Store = teacherPortalRepository.getTeacherStore('prof-02');
    const prof01Store = teacherPortalRepository.getTeacherStore('prof-01');
    expect(prof02Store.notifications.some((n) => n.tipo === 'REASIGNACION')).toBe(true);
    expect(
      prof01Store.notifications.some(
        (n) => n.tipo === 'ASIGNACION' || n.tipo === 'REASIGNACION'
      )
    ).toBe(true);

    // 21. Coordinación -> Alumno (cambio de salón en celex-ing-03)
    const schedUpd = coordinationService.updateGroupSchedule('celex-ing-03', {
      dias: ['Lunes', 'Martes', 'Miércoles', 'Jueves'],
      horaInicio: '17:00',
      horaFin: '19:00',
      salon: 'Edificio CELEX - Aula 204',
    });
    expect(schedUpd.ok).toBe(true);

    const enrFx01 = dbRepository.getEnrollmentById('enr-fx-01')!;
    const ing03Course = dbRepository.getActivityById('celex-ing-03')!;
    expect(scheduleService.resolveAcademicAssignment(enrFx01, ing03Course).aula).toBe(
      'Edificio CELEX - Aula 204'
    );
    expect(
      notificationRepository
        .getByRecipient('2099500001')
        .some((n) => n.title.includes('Cambio de horario o salón'))
    ).toBe(true);

    // Verificar en Portal Docente que prof-01 ve celex-ing-02
    authService.logout();
    loginWithIndividualTestCredential('rvanceg@ipn.mx');
    const teacherGroups = teacherPortalService.getGroups();
    expect(teacherGroups.ok).toBe(true);
    if (teacherGroups.ok) {
      expect(teacherGroups.data.some((g) => g.groupId === 'celex-ing-02')).toBe(true);
    }

    // Volver a Coordinación para perfil, persistencia, notificaciones sin duplicados y estados vacíos
    authService.logout();
    loginWithIndividualTestCredential('coordinador');

    const profRes = coordinationService.updateProfile({
      telefono: '5556242000',
      extension: '70123',
      horarioAtencion: 'Lunes a Viernes 09:00 - 15:00',
    });
    expect(profRes.ok).toBe(true);

    // 22. Persistencia en localStorage real del entorno aislado
    const rawCourses = localStorage.getItem('sisae_celex_cursos_v3') || '';
    const rawTeachers = localStorage.getItem('sisae_celex_profesores_v3') || '';
    expect(rawCourses).toContain('Edificio CELEX - Aula 204');
    expect(rawTeachers).toContain('prof-01');

    // 23. Notificaciones sin duplicados y marcado de lectura
    const notif1 = coordinationService.getNotifications();
    const notif2 = coordinationService.getNotifications();
    expect(notif1.ok && notif2.ok).toBe(true);
    if (notif1.ok && notif2.ok) {
      expect(notif1.data.notifications.length).toBe(notif2.data.notifications.length);
      const ids = notif1.data.notifications.map((n) => n.id);
      expect(new Set(ids).size).toBe(ids.length);
      if (ids.length > 0) {
        const unreadBefore = notif1.data.unreadCount;
        coordinationService.markNotificationRead(ids[0]);
        const afterOne = coordinationService.getNotifications();
        if (afterOne.ok) {
          expect(afterOne.data.unreadCount).toBe(Math.max(0, unreadBefore - 1));
        }
        coordinationService.markAllNotificationsRead();
        const afterAll = coordinationService.getNotifications();
        if (afterAll.ok) {
          expect(afterAll.data.unreadCount).toBe(0);
        }
      }
    }

    // 24. Estados vacíos y reportes sin NaN
    const japTeachers = coordinationService.listTeachers({ idioma: 'Japonés' });
    expect(japTeachers.ok).toBe(true);
    if (japTeachers.ok) {
      expect(japTeachers.data).toEqual([]);
    }
    const japReports = coordinationService.getReports({ idioma: 'Japonés' });
    expect(japReports.ok).toBe(true);
    if (japReports.ok) {
      expect(japReports.data.byLanguage).toEqual([]);
      expect(japReports.data.accreditation.promedio).toBeNull();
      const serialized = JSON.stringify(japReports.data);
      expect(serialized).not.toContain('NaN');
      expect(serialized).not.toContain('null%');
    }

    const csvRes = coordinationService.exportReportCsv('carga');
    expect(csvRes.ok).toBe(true);
    if (csvRes.ok) {
      expect(csvRes.data.startsWith('\uFEFF')).toBe(true);
      expect(csvRes.data).toContain('Mtro. Robert Vance Gallagher');
    }
  });
});
