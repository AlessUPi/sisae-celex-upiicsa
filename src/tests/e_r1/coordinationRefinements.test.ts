import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import {
  computeAttendanceCoverage,
  formatInstitutionalChannelValue,
  HISTORICAL_EVALUATION_NOTICE,
  PENDING_INSTITUTIONAL_CONFIRMATION,
  resolveEnrollmentAttendance,
} from '../../layer2_business/coordinationRules';
import { coordinationService } from '../../layer2_business/coordinationService';
import { gradeService } from '../../layer2_business/gradeService';
import { findLatestValidClassDate } from '../../layer2_business/teacherPortalRules';
import { teacherPortalService } from '../../layer2_business/teacherPortalService';
import {
  createCoordinationNoticeController,
  DEFAULT_NOTICE_AUTO_DISMISS_MS,
} from '../../layer1_presentation/components/coordination/coordinationNoticeLifecycle';
import { dbRepository } from '../../layer3_data/dbRepository';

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

describe('Fase E-R1 — Ciclo de vida de mensajes contextuales (E-OBS-01)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('[ER1-01] desaparece automáticamente mensajes de éxito tras ~5 segundos', () => {
    const ctrl = createCoordinationNoticeController();
    ctrl.show('success', 'Reporte celex_carga_docente.csv exportado localmente en formato CSV.');
    expect(ctrl.getState()?.text).toContain('celex_carga_docente.csv');
    expect(ctrl.getState()?.autoDismissMs).toBe(DEFAULT_NOTICE_AUTO_DISMISS_MS);

    vi.advanceTimersByTime(DEFAULT_NOTICE_AUTO_DISMISS_MS - 1);
    expect(ctrl.getState()).not.toBeNull();

    vi.advanceTimersByTime(1);
    expect(ctrl.getState()).toBeNull();
    ctrl.dispose();
  });

  it('[ER1-02] limpia mensajes contextuales al cambiar de módulo sin afectar notificaciones persistentes', () => {
    setAuthConfigInputOverrideForTests(DEMO_INPUT);
    dbRepository.initDatabase();
    loginWithIndividualTestCredential('coordinador');
    const notifsBefore = coordinationService.getNotifications();
    expect(notifsBefore.ok).toBe(true);
    const countBefore = notifsBefore.ok ? notifsBefore.data.notifications.length : 0;

    const ctrl = createCoordinationNoticeController();
    ctrl.onModuleChange('reportes');
    ctrl.show('success', 'Reporte exportado.');
    expect(ctrl.getState()).not.toBeNull();

    ctrl.onModuleChange('docentes');
    expect(ctrl.getState()).toBeNull();

    const notifsAfter = coordinationService.getNotifications();
    expect(notifsAfter.ok).toBe(true);
    if (notifsAfter.ok) {
      expect(notifsAfter.data.notifications.length).toBe(countBefore);
    }
    ctrl.dispose();
  });

  it('[ER1-03] permite cierre manual inmediato y cancela temporizador pendiente', () => {
    const ctrl = createCoordinationNoticeController();
    ctrl.show('success', 'Confirmación manual.');
    expect(ctrl.getState()).not.toBeNull();

    ctrl.dismiss();
    expect(ctrl.getState()).toBeNull();

    vi.advanceTimersByTime(10000);
    expect(ctrl.getState()).toBeNull();
    ctrl.dispose();
  });

  it('[ER1-04] protege contra condiciones de carrera de temporizadores obsoletos y limpia al desmontar', () => {
    const ctrl = createCoordinationNoticeController({ autoDismissMs: 5000 });
    ctrl.show('success', 'Primer mensaje');
    vi.advanceTimersByTime(3000);

    // Nuevo mensaje antes de que venza el primero
    ctrl.show('success', 'Segundo mensaje');
    vi.advanceTimersByTime(2500);
    // El primer temporizador habría vencido a los 5000ms (3000 + 2500 = 5500), pero el segundo debe seguir visible
    expect(ctrl.getState()?.text).toBe('Segundo mensaje');

    vi.advanceTimersByTime(2500);
    expect(ctrl.getState()).toBeNull();

    // Dispose cancela temporizadores pendientes sin disparar listeners
    const spy = vi.fn();
    ctrl.subscribe(spy);
    ctrl.show('success', 'Antes de desmontar');
    spy.mockClear();
    ctrl.dispose();
    vi.advanceTimersByTime(6000);
    expect(spy).not.toHaveBeenCalled();
  });

  it('[ER1-05] conserva errores y advertencias relevantes sin desaparición automática', () => {
    const ctrl = createCoordinationNoticeController();
    ctrl.show('error', 'No es posible reducir el cupo debajo de las inscripciones activas.');
    expect(ctrl.getState()?.autoDismissMs).toBeNull();

    vi.advanceTimersByTime(30000);
    expect(ctrl.getState()?.type).toBe('error');
    expect(ctrl.getState()?.text).toContain('cupo');

    ctrl.show('warning', 'Existen empalmes sabatinos por resolver.');
    vi.advanceTimersByTime(30000);
    expect(ctrl.getState()?.type).toBe('warning');

    ctrl.dismiss();
    expect(ctrl.getState()).toBeNull();
    ctrl.dispose();
  });
});

describe('Fase E-R1 — Asistencias, Cobertura, Históricas, Canales y Seguridad (E-OBS-02..06)', () => {
  beforeEach(() => {
    setAuthConfigInputOverrideForTests(DEMO_INPUT);
    dbRepository.initDatabase();
    const loginRes = loginWithIndividualTestCredential('coordinador');
    expect(loginRes.success).toBe(true);
    expect(coordinationService.ensureFixtures().ok).toBe(true);
  });

  it('[ER1-06/07/08/13] separa asistencia registrada (75%) de cobertura de captura (25% = 1/4) y mantiene consistencia entre Inicio, Supervisión, Reportes y CSV', () => {
    // Verificar antes de capturar asistencia: 0 registros, 4 grupos elegibles, cobertura 0%, asistencia null
    const dashBefore = coordinationService.getDashboard();
    expect(dashBefore.ok).toBe(true);
    if (!dashBefore.ok) return;
    expect(dashBefore.data.gruposElegiblesAsistencia).toBe(4);
    expect(dashBefore.data.gruposConAsistencia).toBe(0);
    expect(dashBefore.data.asistenciaRegistradaPct).toBeNull();
    expect(dashBefore.data.coberturaCapturaPct).toBe(0);

    // Docente registra 1 sesión en celex-ing-03: 2 asistencias, 1 retardo, 1 falta (4 registros -> 75%)
    authService.logout();
    loginWithIndividualTestCredential('rvanceg@ipn.mx');
    const validDate = findLatestValidClassDate(new Date(), ['Lunes', 'Martes', 'Miércoles', 'Jueves']);
    const saveRes = teacherPortalService.saveAttendance('celex-ing-03', validDate, [
      { enrollmentId: 'enr-fx-01', estado: 'ASISTENCIA' },
      { enrollmentId: 'enr-fx-02', estado: 'ASISTENCIA' },
      { enrollmentId: 'enr-fx-03', estado: 'RETARDO' },
      { enrollmentId: 'enr-fx-04', estado: 'FALTA' },
    ]);
    expect(saveRes.ok).toBe(true);

    // Regresar a Coordinación y validar consistencia total en los 4 consumidores
    authService.logout();
    loginWithIndividualTestCredential('coordinador');

    const dash = coordinationService.getDashboard();
    const sup = coordinationService.getAttendanceSupervision();
    const rep = coordinationService.getReports();
    const csv = coordinationService.exportReportCsv('asistencia');

    expect(dash.ok && sup.ok && rep.ok && csv.ok).toBe(true);
    if (!dash.ok || !sup.ok || !rep.ok || !csv.ok) return;

    // Inicio
    expect(dash.data.asistenciaRegistradaPct).toBe(75);
    expect(dash.data.asistenciaRegistrosValidos).toBe(4);
    expect(dash.data.gruposConAsistencia).toBe(1);
    expect(dash.data.gruposElegiblesAsistencia).toBe(4);
    expect(dash.data.coberturaCapturaPct).toBe(25);

    // Supervisión de asistencias
    expect(sup.data.summary.asistenciaRegistradaPct).toBe(75);
    expect(sup.data.summary.coberturaCapturaPct).toBe(25);
    expect(sup.data.summary.gruposConAsistencia).toBe(1);
    expect(sup.data.summary.gruposElegibles).toBe(4);
    expect(sup.data.groupsWithoutSessions.length).toBe(3);

    // Reportes y CSV
    expect(rep.data.attendanceSummary.asistenciaRegistradaPct).toBe(75);
    expect(rep.data.attendanceSummary.coberturaCapturaPct).toBe(25);
    const ing03Rep = rep.data.attendance.find((r) => r.groupId === 'celex-ing-03');
    const ing01Rep = rep.data.attendance.find((r) => r.groupId === 'celex-ing-01');
    expect(ing03Rep?.pct).toBe(75);
    expect(ing03Rep?.asistenciaDisplay).toBe('75%');
    expect(ing01Rep?.pct).toBeNull();
    expect(ing01Rep?.asistenciaDisplay).toBe('Sin registro');
    expect(csv.data).toContain('celex-ing-03,INT-01,Inglés,Inglés Intermedio 1 (Regular),1,75%');
    expect(csv.data).toContain('celex-ing-01,BAS-01,Inglés,Inglés Básico 1 (Regular),0,Sin registro');
  });

  it('[ER1-09/10/11/12] distingue Sin registro, 0% real por falta, 100% por asistencia/retardo, 75% y evita divisiones entre cero', () => {
    const noRecords = resolveEnrollmentAttendance(
      { estado: 'INSCRITO', porcentajeAsistencia: 0 },
      []
    );
    expect(noRecords.porcentaje).toBeNull();
    expect(noRecords.source).toBe('SIN_REGISTRO');
    expect(noRecords.displayLabel).toBe('Sin registro');

    const oneAbsence = resolveEnrollmentAttendance(
      { estado: 'EN_CURSO', porcentajeAsistencia: 0 },
      [{ estado: 'FALTA' }]
    );
    expect(oneAbsence.porcentaje).toBe(0);
    expect(oneAbsence.source).toBe('REGISTRADA');
    expect(oneAbsence.displayLabel).toBe('0%');

    const onePresence = resolveEnrollmentAttendance(
      { estado: 'EN_CURSO', porcentajeAsistencia: 100 },
      [{ estado: 'ASISTENCIA' }]
    );
    expect(onePresence.porcentaje).toBe(100);
    expect(onePresence.displayLabel).toBe('100%');

    const oneTardy = resolveEnrollmentAttendance(
      { estado: 'EN_CURSO', porcentajeAsistencia: 100 },
      [{ estado: 'RETARDO' }]
    );
    expect(oneTardy.porcentaje).toBe(100);
    expect(oneTardy.displayLabel).toBe('100%');

    const mixed = resolveEnrollmentAttendance(
      { estado: 'EN_CURSO', porcentajeAsistencia: 75 },
      [
        { estado: 'ASISTENCIA' },
        { estado: 'ASISTENCIA' },
        { estado: 'RETARDO' },
        { estado: 'FALTA' },
      ]
    );
    expect(mixed.porcentaje).toBe(75);
    expect(mixed.displayLabel).toBe('75%');

    // Cobertura con 0 grupos elegibles -> null, sin NaN ni división entre cero
    const zeroCov = computeAttendanceCoverage(0, 0);
    expect(zeroCov.coveragePct).toBeNull();
    expect(Number.isNaN(zeroCov.coveragePct)).toBe(false);

    // En getEnrolledStudents: alumno sin sesiones muestra "Sin registro" (no 0%), mientras histórico enr-02 conserva 92%
    const studentsRes = coordinationService.getEnrolledStudents();
    expect(studentsRes.ok).toBe(true);
    if (!studentsRes.ok) return;
    const fx06 = studentsRes.data.find((s) => s.enrollmentId === 'enr-fx-06');
    expect(fx06?.porcentajeAsistencia).toBeNull();
    expect(fx06?.asistenciaDisplay).toBe('Sin registro');
    expect(fx06?.asistenciaSource).toBe('SIN_REGISTRO');

    const hist02 = studentsRes.data.find((s) => s.enrollmentId === 'enr-02');
    expect(hist02?.porcentajeAsistencia).toBe(92);
    expect(hist02?.asistenciaSource).toBe('HISTORICA');
    expect(hist02?.asistenciaDisplay).toContain('92%');
  });

  it('[ER1-14/15/18] preserva evaluación histórica 80/85 -> 84 y mantiene consistencia de Mateo 91/86 -> 88.5 entre Alumno, Docente y Coordinación', () => {
    // 1. Verificar histórica enr-02 (MT 80, FN 85, Final almacenada 84) sin recalcular ni asignar esquema inventado
    const supBefore = coordinationService.getEvaluationSupervision({ groupId: 'celex-ing-02' });
    expect(supBefore.ok).toBe(true);
    if (!supBefore.ok) return;
    expect(supBefore.data.hasHistoricalRecords).toBe(true);
    expect(supBefore.data.historicalNotice).toBe(HISTORICAL_EVALUATION_NOTICE);
    const enr02Row = supBefore.data.groups[0].students.find((s) => s.enrollmentId === 'enr-02');
    expect(enr02Row).toBeDefined();
    expect(enr02Row?.mtTotal).toBe(80);
    expect(enr02Row?.fnTotal).toBe(85);
    expect(enr02Row?.finalScore).toBe(84);
    expect(enr02Row?.status).toBe('HISTORICA');
    expect(enr02Row?.isHistorical).toBe(true);
    expect(enr02Row?.schemaLabel).not.toContain('CELEX_EVAL_2026_V1');

    // 2. Docente captura y publica a Mateo Ortega Salinas (enr-fx-04, INT-01): MT 91, FN 86 -> 88.5 Acreditado
    authService.logout();
    loginWithIndividualTestCredential('rvanceg@ipn.mx');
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

    // Vista Docente
    const teacherRows = teacherPortalService.getEvaluationRows('celex-ing-03');
    expect(teacherRows.ok).toBe(true);
    const mateoTeacher = teacherRows.ok
      ? teacherRows.data.find((r) => r.enrollment.id === 'enr-fx-04')
      : undefined;
    expect(mateoTeacher?.mtSummary.total).toBe(91);
    expect(mateoTeacher?.fnSummary.total).toBe(86);
    expect(mateoTeacher?.finalScore).toBe(88.5);
    expect(mateoTeacher?.accredited).toBe(true);

    // Vista Alumno real (auth como Mateo 2099500004 -> gradeService.getStudentGradeDetail)
    authService.logout();
    const mateoLogin = loginWithIndividualTestCredential('2099500004');
    expect(mateoLogin.success).toBe(true);
    const studentDetail = gradeService.getStudentGradeDetail('enr-fx-04');
    expect(studentDetail.authorized).toBe(true);
    expect(studentDetail.item?.mt.total).toBe(91);
    expect(studentDetail.item?.fn.total).toBe(86);
    expect(studentDetail.item?.finalScore).toBe(88.5);
    expect(studentDetail.item?.accredited).toBe(true);
    expect(studentDetail.item?.status).toBe('ACREDITADO');

    // Vista Coordinación
    authService.logout();
    loginWithIndividualTestCredential('coordinador');
    const coordSup = coordinationService.getEvaluationSupervision({ groupId: 'celex-ing-03' });
    expect(coordSup.ok).toBe(true);
    if (!coordSup.ok) return;
    const mateoCoord = coordSup.data.groups[0].students.find((s) => s.enrollmentId === 'enr-fx-04');
    expect(mateoCoord?.mtTotal).toBe(91);
    expect(mateoCoord?.fnTotal).toBe(86);
    expect(mateoCoord?.finalScore).toBe(88.5);
    expect(mateoCoord?.accredited).toBe(true);
    expect(mateoCoord?.status).toBe('COMPLETA');
    expect(mateoCoord?.isHistorical).toBe(false);
    expect(mateoCoord?.schemaLabel).toContain('CELEX_EVAL_2026_V1');
  });

  it('[ER1-16] presenta canales institucionales no confirmados con leyenda oficial sin inventar datos', () => {
    expect(formatInstitutionalChannelValue(null)).toBe(PENDING_INSTITUTIONAL_CONFIRMATION);
    expect(formatInstitutionalChannelValue('   ')).toBe(PENDING_INSTITUTIONAL_CONFIRMATION);
    expect(formatInstitutionalChannelValue('celex@ipn.mx')).toBe('celex@ipn.mx');

    const contactRes = coordinationService.getInstitutionalContact();
    expect(contactRes.ok).toBe(true);
    if (!contactRes.ok) return;
    expect(contactRes.data.correoOficial).toBeNull();
    expect(contactRes.data.telefonoOficial).toBeNull();
    expect(contactRes.data.horarioAtencion).toBeNull();
    expect(contactRes.data.ubicacionVentanilla).toBeNull();
    expect(contactRes.data.correoOficialDisplay).toBe('Pendiente de confirmación institucional');
    expect(contactRes.data.telefonoOficialDisplay).toBe('Pendiente de confirmación institucional');
    expect(contactRes.data.horarioAtencionDisplay).toBe('Pendiente de confirmación institucional');
    expect(contactRes.data.ubicacionVentanillaDisplay).toBe('Pendiente de confirmación institucional');
  });

  it('[ER1-17] conserva restricciones de roles y bloqueo en SUPABASE_AUTH sin privilegios extra', () => {
    expect('publishEvaluation' in coordinationService).toBe(false);
    expect('saveAttendance' in coordinationService).toBe(false);
    expect('saveEvaluationDraft' in coordinationService).toBe(false);

    authService.logout();
    loginWithIndividualTestCredential('2023600123');
    expect(coordinationService.getDashboard().ok).toBe(false);
    expect(coordinationService.getInstitutionalContact().ok).toBe(false);

    authService.logout();
    loginWithIndividualTestCredential('rvanceg@ipn.mx');
    expect(coordinationService.getEvaluationSupervision().ok).toBe(false);
    expect(coordinationService.getAttendanceSupervision().ok).toBe(false);

    setAuthConfigInputOverrideForTests(SUPABASE_INPUT);
    expect(coordinationService.getDashboard().ok).toBe(false);
    expect(coordinationService.getInstitutionalContact().ok).toBe(false);
  });
});
