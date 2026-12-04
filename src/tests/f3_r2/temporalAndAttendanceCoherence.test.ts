// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS DE REGRESIÓN FASE F.3-R2 (F.3-OBS-02 Y F.3-OBS-03)
// ============================================================================
// Verifica en almacenamiento aislado en memoria (DEMO_ISOLATED):
// - F.3-OBS-02: Coherencia temporal centralizada (America/Mexico_City),
//   bloqueo de grupos concluidos/inválidos/incompletos, fecha límite exacta,
//   preservación intacta de DLRLCL (enr-1796356203320-4ykh1) y BAS-01 (20/25).
// - F.3-OBS-03: Fuente única de verdad de asistencia (`resolveEnrollmentAttendance`)
//   compartida entre Portal Docente, Portal Coordinador y Portal Administrativo:
//   Emiliano Torres Rangel (Sin registro), 0% real, porcentaje positivo (75%),
//   asistencia histórica (98%/92%), calificación 84, Mateo Ortega Salinas 88.5
//   y redirección de notificación de confirmación hacia Mis cursos.
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CelexCourse, Enrollment, PreRegistrationRequest } from '../../types';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import { adminPortalService } from '../../layer2_business/adminPortalService';
import {
  evaluateCourseTemporalEligibility,
} from '../../layer2_business/enrollmentEligibilityRules';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import { academicHistoryService } from '../../layer2_business/academicHistoryService';
import { notificationService, resolveStudentNotificationTarget } from '../../layer2_business/notificationService';
import { teacherPortalService } from '../../layer2_business/teacherPortalService';
import { coordinationService } from '../../layer2_business/coordinationService';
import { resolveEnrollmentAttendance } from '../../layer2_business/coordinationRules';
import { dbRepository } from '../../layer3_data/dbRepository';
import { ensureTeacherDemoFixtures } from '../../layer3_data/teacherDemoFixtures';
import { teacherPortalRepository } from '../../layer3_data/teacherPortalRepository';

class IsolatedMemoryStorage implements Storage {
  private store = new Map<string, string>();
  get length(): number {
    return this.store.size;
  }
  clear(): void {
    this.store.clear();
  }
  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
}

const DEMO_INPUT: NonNullable<Parameters<typeof setAuthConfigInputOverrideForTests>[0]> = {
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

const SHA_ID = 'e'.repeat(64);
const SHA_PAY = 'f'.repeat(64);

function loginAdmin() {
  expect(loginWithIndividualTestCredential('ventanilla.celex@ipn.mx').success).toBe(true);
}
function loginTeacher(id = 'prof-01') {
  expect(loginWithIndividualTestCredential(id).success).toBe(true);
}
function loginCoordinator() {
  expect(loginWithIndividualTestCredential('coordinador').success).toBe(true);
}
function loginStudent(id: string, _pwd = '') {
  expect(loginWithIndividualTestCredential(id).success).toBe(true);
}

function makeApprovedRequest(overrides: Partial<PreRegistrationRequest> = {}): PreRegistrationRequest {
  return {
    id: 'req-f3r2-01',
    folio: 'SISAE-CELEX-2026-F3R201',
    alumnoId: 'alu-03',
    aspiranteNombre: 'Fernanda Joanna Hernández González',
    tipoAspirante: 'EXTERNO',
    identificador: 'ROAA980512RB1',
    rfc: 'ROAA980512RB1',
    curp: 'ROAA980512MDFRRB01',
    correo: 'fer.hernandez.g@gmail.com',
    telefono: '55 4567 8901',
    carrera: 'Público Externo / Otra Institución',
    cursoId: 'celex-ing-01',
    cursoNombre: 'Inglés Básico 1 (Regular)',
    idioma: 'Inglés',
    nivel: 'Básico',
    modalidad: 'Regular',
    horarioDeseado: '07:00 - 09:00',
    numeroReferenciaPago: 'BBVA-F3R2-0001',
    montoPago: 1450,
    bancoConvenio: 'BBVA Convenio CIE IPN 1849201',
    comprobantePagoUrl: `archivo-local://voucher_f3r2.pdf (200 KB)#sha256:${SHA_PAY}`,
    identificacionUrl: `archivo-local://ine_f3r2.png (150 KB)#sha256:${SHA_ID}`,
    fechaRegistro: '2026-12-03T18:00:00.000Z',
    aprobadoEn: '2026-12-03T18:05:00.000Z',
    aprobadoPorId: 'adm-01',
    estado: 'APROBADA',
    revisionDocumentalDemo: {
      estado: 'REVISION_DEMO_REGISTRADA',
      revisadoEn: '2026-12-03T18:02:00.000Z',
      revisadoPorId: 'adm-01',
      reviewedDocumentSnapshot: `sha256:${SHA_ID}`,
      alcance: 'DEMO_METADATOS_LOCALES_SIN_INSPECCION_FISICA',
    },
    revisionComprobanteDemo: {
      estado: 'REVISION_DEMO_REGISTRADA',
      revisadoEn: '2026-12-03T18:03:00.000Z',
      revisadoPorId: 'adm-01',
      reviewedDocumentSnapshot: `sha256:${SHA_PAY}`,
      alcance: 'DEMO_VALIDACION_NO_CONCILIACION_BANCARIA',
    },
    ...overrides,
  };
}

describe('Fase F.3-R2 — Coherencia temporal (F.3-OBS-02) y asistencia unificada (F.3-OBS-03)', () => {
  let memoryStorage: IsolatedMemoryStorage;
  let originalLocalStorage: Storage;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    originalLocalStorage = globalThis.localStorage;
    memoryStorage = new IsolatedMemoryStorage();
    vi.stubGlobal('localStorage', memoryStorage);
    fetchSpy = vi.spyOn(globalThis, 'fetch');

    setAuthConfigInputOverrideForTests(DEMO_INPUT);
    authService.logout('MANUAL');
    dbRepository.initDatabase(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    authService.logout('MANUAL');
    setAuthConfigInputOverrideForTests(null);
    vi.stubGlobal('localStorage', originalLocalStorage);
  });

  // =========================================================================
  // 1. F.3-OBS-02 — COHERENCIA TEMPORAL DE INSCRIPCIONES
  // =========================================================================

  it('[F3R2-01] Bloquea nuevas confirmaciones en grupo cuya fecha de finalización ya transcurrió (celex-ing-01 seed 18/06/2026 al 03/12/2026 CDMX)', () => {
    // celex-ing-01 conserva sus fechas originales del seed (10/02/2026 al 18/06/2026)
    dbRepository.createRequest(makeApprovedRequest());
    loginAdmin();

    const refDec03 = new Date('2026-12-03T18:00:00-06:00');
    const evalRes = adminPortalService.evaluateEnrollmentEligibility('req-f3r2-01', 'celex-ing-01', {
      referenceDate: refDec03,
    });
    expect(evalRes.success).toBe(true);
    expect(evalRes.data?.eligible).toBe(false);
    expect(evalRes.data?.primaryBlockCode).toBe('COURSE_PERIOD_ENDED');
    expect(evalRes.data?.temporalEligibility?.temporalStatus).toBe('PERIODO_FINALIZADO');
    expect(evalRes.data?.blockReasons.some((r) => r.includes('18/06/2026'))).toBe(true);

    // Revalidación estricta al confirmar también bloquea sin consumir cupo
    const occBefore = adminPortalService.getCourseOccupancy('celex-ing-01')!.effectiveOccupancy;
    const confirmRes = adminPortalService.confirmEnrollment('req-f3r2-01', {
      courseId: 'celex-ing-01',
      preserveApprovedRequestStatus: true,
      referenceDate: refDec03,
    });
    expect(confirmRes.success).toBe(false);
    expect(confirmRes.code).toBe('COURSE_PERIOD_ENDED');
    expect(adminPortalService.getCourseOccupancy('celex-ing-01')!.effectiveOccupancy).toBe(occBefore);
  });

  it('[F3R2-02] Permite confirmación en grupo vigente y en la fecha límite exacta (America/Mexico_City) y rechaza al día siguiente', () => {
    const base = dbRepository.getActivityById('celex-ing-01')!;
    const activeCourse: CelexCourse = {
      ...base,
      id: 'celex-ing-vigente',
      codigoGrupo: 'BAS-01-VIG',
      fechaInicio: '01/09/2026',
      fechaFin: '18/12/2026',
    };
    dbRepository.saveActivity(activeCourse);
    dbRepository.createRequest(makeApprovedRequest({ cursoId: 'celex-ing-vigente' }));

    // Vigente el 03/12/2026 CDMX
    const evalVigente = evaluateCourseTemporalEligibility(
      activeCourse,
      new Date('2026-12-03T22:00:00-06:00')
    );
    expect(evalVigente.temporallyEligible).toBe(true);
    expect(evalVigente.temporalStatus).toBe('VIGENTE');

    // Fecha límite exacta 18/12/2026 23:30 CDMX (ya es 19/12 en UTC, pero sigue siendo 18/12 en CDMX!)
    const evalBoundary = evaluateCourseTemporalEligibility(
      activeCourse,
      new Date('2026-12-19T05:30:00.000Z')
    );
    expect(evalBoundary.todayKey).toBe('2026-12-18');
    expect(evalBoundary.temporallyEligible).toBe(true);
    expect(evalBoundary.temporalStatus).toBe('VIGENTE');

    // Día siguiente 19/12/2026 00:05 CDMX -> bloqueado
    const evalNextDay = evaluateCourseTemporalEligibility(
      activeCourse,
      new Date('2026-12-19T06:05:00.000Z')
    );
    expect(evalNextDay.todayKey).toBe('2026-12-19');
    expect(evalNextDay.temporallyEligible).toBe(false);
    expect(evalNextDay.code).toBe('COURSE_PERIOD_ENDED');

    // Confirmación real sobre grupo vigente tiene éxito y redirige notificación a Mis cursos
    loginAdmin();
    const okConfirm = adminPortalService.confirmEnrollment('req-f3r2-01', {
      courseId: 'celex-ing-vigente',
      operationId: 'op-vigente-01',
      preserveApprovedRequestStatus: true,
      referenceDate: new Date('2026-12-03T22:00:00-06:00'),
    });
    expect(okConfirm.success).toBe(true);

    // Confirmación duplicada bloqueada
    const dupConfirm = adminPortalService.confirmEnrollment('req-f3r2-01', {
      courseId: 'celex-ing-vigente',
      operationId: 'op-vigente-02',
      preserveApprovedRequestStatus: true,
      referenceDate: new Date('2026-12-03T22:00:00-06:00'),
    });
    expect(dupConfirm.success).toBe(false);
    expect(dupConfirm.code).toBe('ALREADY_CONFIRMED');

    // Redirección de notificación hacia Mis cursos preservada
    loginStudent('ROAA980512RB1', 'externo123');
    const notif = notificationService
      .getNotificationsForCurrentUser()
      .notifications.find((n) => n.id === `notif-enr-confirm-${okConfirm.enrollment!.id}`)!;
    expect(notif).toBeDefined();
    expect(resolveStudentNotificationTarget(notif)).toBe('cursos');
  });

  it('[F3R2-03] Bloquea grupos con fechas inválidas, incompletas o invertidas (INVALID_COURSE_DATES) además de inactivos, sin cupo y sin docente válido', () => {
    const base = dbRepository.getActivityById('celex-ing-01')!;
    const badDates: CelexCourse = { ...base, id: 'cur-bad-dates', fechaInicio: '10/02/2026', fechaFin: '31/02/2026' };
    const missingDates: CelexCourse = { ...base, id: 'cur-no-dates', fechaInicio: undefined, fechaFin: undefined };
    const invertedDates: CelexCourse = { ...base, id: 'cur-inv-dates', fechaInicio: '20/12/2026', fechaFin: '10/12/2026' };
    const inactive: CelexCourse = { ...base, id: 'cur-inactive', activa: false, fechaFin: '18/12/2026' };
    const full: CelexCourse = { ...base, id: 'cur-full', cupoMaximo: 10, cupoOcupado: 10, fechaFin: '18/12/2026' };
    const noTeacher: CelexCourse = { ...base, id: 'cur-notchr', profesorId: '', fechaFin: '18/12/2026' };

    for (const c of [badDates, missingDates, invertedDates, inactive, full, noTeacher]) {
      dbRepository.saveActivity(c);
    }
    loginAdmin();

    dbRepository.createRequest(makeApprovedRequest({ id: 'r-bad', folio: 'F-BAD', cursoId: 'cur-bad-dates' }));
    expect(adminPortalService.confirmEnrollment('r-bad', { preserveApprovedRequestStatus: true }).code).toBe('INVALID_COURSE_DATES');

    dbRepository.createRequest(makeApprovedRequest({ id: 'r-miss', folio: 'F-MISS', cursoId: 'cur-no-dates' }));
    expect(adminPortalService.confirmEnrollment('r-miss', { preserveApprovedRequestStatus: true }).code).toBe('INVALID_COURSE_DATES');

    dbRepository.createRequest(makeApprovedRequest({ id: 'r-inv', folio: 'F-INV', cursoId: 'cur-inv-dates' }));
    expect(adminPortalService.confirmEnrollment('r-inv', { preserveApprovedRequestStatus: true }).code).toBe('INVALID_COURSE_DATES');

    dbRepository.createRequest(makeApprovedRequest({ id: 'r-inact', folio: 'F-INACT', cursoId: 'cur-inactive' }));
    expect(adminPortalService.confirmEnrollment('r-inact', { preserveApprovedRequestStatus: true }).code).toBe('COURSE_INACTIVE');

    dbRepository.createRequest(makeApprovedRequest({ id: 'r-full', folio: 'F-FULL', cursoId: 'cur-full' }));
    expect(adminPortalService.confirmEnrollment('r-full', { preserveApprovedRequestStatus: true }).code).toBe('CUPO_AGOTADO');

    dbRepository.createRequest(makeApprovedRequest({ id: 'r-nt', folio: 'F-NT', cursoId: 'cur-notchr' }));
    expect(adminPortalService.confirmEnrollment('r-nt', { preserveApprovedRequestStatus: true }).code).toBe('INVALID_TEACHER_ASSIGNMENT');
  });

  it('[F3R2-04] Preserva la inscripción preexistente DLRLCL (enr-1796356203320-4ykh1) y ocupación BAS-01 (20/25) sin clasificarla automáticamente como concluida ni acreditada', () => {
    const bas01 = dbRepository.getActivityById('celex-ing-01')!;
    dbRepository.saveActivity({ ...bas01, cupoOcupado: 20 });

    const dlrlclReq = makeApprovedRequest({
      id: 'req-dlrlcl-preserved',
      folio: 'SISAE-CELEX-2026-DLRLCL',
      cursoId: 'celex-ing-01',
      inscripcionId: 'enr-1796356203320-4ykh1',
      confirmadoEn: '2026-12-04T03:50:03.320Z',
      estado: 'APROBADA',
    });
    const dlrlclEnr: Enrollment = {
      id: 'enr-1796356203320-4ykh1',
      folio: 'SISAE-CELEX-2026-DLRLCL',
      solicitudOrigenId: 'req-dlrlcl-preserved',
      confirmadoEn: '2026-12-04T03:50:03.320Z',
      alumnoId: 'alu-03',
      alumnoBoleta: 'ROAA980512RB1',
      alumnoRfc: 'ROAA980512RB1',
      alumnoNombre: 'Fernanda Joanna Hernández González',
      alumnoTipo: 'EXTERNO',
      alumnoCarrera: 'Público Externo / Otra Institución',
      actividadId: 'celex-ing-01',
      actividadNombre: 'Inglés Básico 1 (Regular)',
      actividadCategoria: 'Inglés',
      idioma: 'Inglés',
      nivel: 'BAS-01',
      grupo: 'BAS-01',
      profesorId: 'prof-02',
      profesorNombre: 'Lic. Brenda Morales Estrada',
      horarioTexto: 'Lunes, Martes, Miércoles, Jueves 07:00 - 09:00',
      salon: 'Edificio CELEX - Aula 101',
      fechaInscripcion: '03/12/2026',
      estado: 'INSCRITO',
      porcentajeAsistencia: 0,
      asistenciaEstado: 'SIN_REGISTRO',
      referenciaBancariaValidada: 'BBVA-DLRLCL',
      montoPagado: 1450,
    };
    dbRepository.createRequest(dlrlclReq);
    dbRepository.saveEnrollment(dlrlclEnr);

    // Aunque BAS-01 terminó el 18/06/2026, la inscripción existente NO se clasifica como CONCLUIDO ni ACREDITADO
    const classified = enrollmentService.classifyEnrollment(dlrlclEnr, bas01, new Date('2026-12-03T22:00:00-06:00'));
    expect(classified.category).toBe('ESTADO_REGISTRADO');
    expect(classified.category).not.toBe('CONCLUIDO');

    const histRecord = academicHistoryService.buildHistoryRecord(
      dlrlclEnr,
      bas01,
      dbRepository.getActivities(),
      new Date('2026-12-03T22:00:00-06:00')
    );
    expect(histRecord).toBeNull();

    // Ocupación BAS-01 se mantiene en 20/25 sin devolución automática
    expect(adminPortalService.getCourseOccupancy('celex-ing-01')?.effectiveOccupancy).toBe(20);
  });

  // =========================================================================
  // 2. F.3-OBS-03 — COHERENCIA DE ASISTENCIA ENTRE PORTALES (EMILIANO TORRES RANGEL)
  // =========================================================================

  it('[F3R2-05] Emiliano Torres Rangel (enr-fx-06, celex-ing-01, EN_CURSO, porcentajeAsistencia=0, 0 registros) muestra "Sin registro" de forma idéntica en Docente, Coordinador y Administrativo', () => {
    ensureTeacherDemoFixtures();

    // Portal Docente (prof-02, Lic. Brenda Morales Estrada — grupo celex-ing-01)
    loginTeacher('prof-02');
    const rowsRes = teacherPortalService.getGroupStudents('celex-ing-01');
    expect(rowsRes.ok).toBe(true);
    const teacherEmiliano = rowsRes.ok
      ? rowsRes.data.find((r) => r.enrollment.id === 'enr-fx-06')
      : undefined;
    expect(teacherEmiliano).toBeDefined();
    expect(teacherEmiliano!.enrollment.alumnoNombre).toContain('Emiliano Torres Rangel');
    expect(teacherEmiliano!.resolvedAttendance.source).toBe('SIN_REGISTRO');
    expect(teacherEmiliano!.resolvedAttendance.porcentaje).toBeNull();
    expect(teacherEmiliano!.resolvedAttendance.displayLabel).toBe('Sin registro');

    // Portal Coordinador -> exactamente "Sin registro"
    loginCoordinator();
    const coordEnrolled = coordinationService.getEnrolledStudents();
    expect(coordEnrolled.ok).toBe(true);
    const coordEmiliano = coordEnrolled.ok
      ? coordEnrolled.data.find((s) => s.enrollmentId === 'enr-fx-06')
      : undefined;
    expect(coordEmiliano).toBeDefined();
    expect(coordEmiliano!.asistenciaSource).toBe('SIN_REGISTRO');
    expect(coordEmiliano!.asistenciaDisplay).toBe('Sin registro');

    // Portal Administrativo -> exactamente "Sin registro"
    loginAdmin();
    const adminWs = adminPortalService.getEnrollmentsWorkspace().data!;
    const adminEmiliano = adminWs.enrollments.find((e) => e.enrollment.id === 'enr-fx-06')!;
    expect(adminEmiliano).toBeDefined();
    expect(adminEmiliano.attendanceSource).toBe('SIN_REGISTRO');
    expect(adminEmiliano.attendanceDisplay).toBe('Sin registro');
  });

  it('[F3R2-06] Distingue con coherencia entre portales: 0% real, porcentaje positivo (75%) y asistencia histórica (enr-04 98% / enr-02 92%)', () => {
    ensureTeacherDemoFixtures();

    const emilianoEnr = dbRepository.getEnrollmentById('enr-fx-06')!;

    // 1) 0% real (1 falta capturada sobre Emiliano en celex-ing-01) -> "0%" en los 3 portales
    teacherPortalRepository.upsertAttendance([
      {
        id: 'celex-ing-01|enr-fx-06|2026-03-02',
        groupId: 'celex-ing-01',
        enrollmentId: 'enr-fx-06',
        alumnoId: emilianoEnr.alumnoId,
        teacherId: 'prof-02',
        fecha: '2026-03-02',
        estado: 'FALTA',
        registradoEn: '2026-03-02T07:05:00.000Z',
      },
    ]);

    loginTeacher('prof-02');
    const tZeroRes = teacherPortalService.getGroupStudents('celex-ing-01');
    expect(tZeroRes.ok).toBe(true);
    const tZero = tZeroRes.ok
      ? tZeroRes.data.find((r) => r.enrollment.id === 'enr-fx-06')
      : undefined;
    expect(tZero?.resolvedAttendance.source).toBe('REGISTRADA');
    expect(tZero?.resolvedAttendance.porcentaje).toBe(0);
    expect(tZero?.resolvedAttendance.displayLabel).toBe('0%');

    loginCoordinator();
    const cZeroRes = coordinationService.getEnrolledStudents();
    expect(cZeroRes.ok).toBe(true);
    const cZero = cZeroRes.ok
      ? cZeroRes.data.find((s) => s.enrollmentId === 'enr-fx-06')
      : undefined;
    expect(cZero?.asistenciaDisplay).toBe('0%');

    loginAdmin();
    const aZero = adminPortalService
      .getEnrollmentsWorkspace()
      .data!.enrollments.find((e) => e.enrollment.id === 'enr-fx-06')!;
    expect(aZero.attendanceDisplay).toBe('0%');

    // 2) Porcentaje positivo (2A + 1R + 1F = 75%) coherente en todos los portales
    teacherPortalRepository.upsertAttendance([
      {
        id: 'celex-ing-01|enr-fx-06|2026-03-03',
        groupId: 'celex-ing-01',
        enrollmentId: 'enr-fx-06',
        alumnoId: emilianoEnr.alumnoId,
        teacherId: 'prof-02',
        fecha: '2026-03-03',
        estado: 'ASISTENCIA',
        registradoEn: '2026-03-03T07:05:00.000Z',
      },
      {
        id: 'celex-ing-01|enr-fx-06|2026-03-04',
        groupId: 'celex-ing-01',
        enrollmentId: 'enr-fx-06',
        alumnoId: emilianoEnr.alumnoId,
        teacherId: 'prof-02',
        fecha: '2026-03-04',
        estado: 'ASISTENCIA',
        registradoEn: '2026-03-04T07:05:00.000Z',
      },
      {
        id: 'celex-ing-01|enr-fx-06|2026-03-05',
        groupId: 'celex-ing-01',
        enrollmentId: 'enr-fx-06',
        alumnoId: emilianoEnr.alumnoId,
        teacherId: 'prof-02',
        fecha: '2026-03-05',
        estado: 'RETARDO',
        registradoEn: '2026-03-05T07:05:00.000Z',
      },
    ]);

    loginTeacher('prof-02');
    const tPosRes = teacherPortalService.getGroupStudents('celex-ing-01');
    expect(tPosRes.ok).toBe(true);
    const tPos = tPosRes.ok
      ? tPosRes.data.find((r) => r.enrollment.id === 'enr-fx-06')
      : undefined;
    expect(tPos?.resolvedAttendance.displayLabel).toBe('75%');

    loginCoordinator();
    const cPosRes = coordinationService.getEnrolledStudents();
    expect(cPosRes.ok).toBe(true);
    const cPos = cPosRes.ok
      ? cPosRes.data.find((s) => s.enrollmentId === 'enr-fx-06')
      : undefined;
    expect(cPos?.asistenciaDisplay).toBe('75%');

    loginAdmin();
    const aPos = adminPortalService
      .getEnrollmentsWorkspace()
      .data!.enrollments.find((e) => e.enrollment.id === 'enr-fx-06')!;
    expect(aPos.attendanceDisplay).toBe('75%');

    // 3) Asistencia histórica preservada (enr-04 = 98% histórico, enr-02 = 92% histórico)
    const enr04 = dbRepository.getEnrollmentById('enr-04')!;
    const enr02 = dbRepository.getEnrollmentById('enr-02')!;
    expect(resolveEnrollmentAttendance(enr04, []).source).toBe('HISTORICA');
    expect(resolveEnrollmentAttendance(enr04, []).porcentaje).toBe(98);
    expect(resolveEnrollmentAttendance(enr02, []).source).toBe('HISTORICA');
    expect(resolveEnrollmentAttendance(enr02, []).porcentaje).toBe(92);
  });

  it('[F3R2-07] Conserva calificación histórica 84, evaluación de Mateo Ortega Salinas (88.5) y 0 llamadas remotas', () => {
    ensureTeacherDemoFixtures();

    // Calificación histórica 84 en enr-02
    expect(dbRepository.getEnrollmentById('enr-02')?.evaluacion?.calificacionFinal).toBe(84);

    // Evaluación de Mateo Ortega Salinas (enr-fx-01: MT 91, FN 86 -> 88.5, Acreditado)
    const mateoEnr = dbRepository
      .getEnrollments()
      .find((e) => e.alumnoNombre.toLowerCase().includes('mateo ortega'));
    expect(mateoEnr).toBeDefined();
    loginTeacher(mateoEnr!.profesorId || 'prof-01');
    const mtDraft = teacherPortalService.saveEvaluationDraft(mateoEnr!.id, 'MT', {
      mt_uso_idioma: 36,
      mt_recepcion_auditiva: 18,
      mt_recepcion_escrita: 18,
      mt_ti_actividades: 10,
      mt_writing: 9,
    });
    expect(mtDraft.ok).toBe(true);
    const mtPub = teacherPortalService.publishEvaluation(mateoEnr!.id, 'MT');
    expect(mtPub.ok).toBe(true);

    const fnDraft = teacherPortalService.saveEvaluationDraft(mateoEnr!.id, 'FN', {
      fn_uso_idioma: 34,
      fn_recepcion_auditiva: 9,
      fn_proyecto_lectura: 9,
      fn_ti_escrita: 8,
      fn_ti_oral: 8,
      fn_ti_etapas_restantes: 18,
    });
    expect(fnDraft.ok).toBe(true);
    const fnPub = teacherPortalService.publishEvaluation(mateoEnr!.id, 'FN');
    expect(fnPub.ok).toBe(true);

    const evalRows = teacherPortalService.getEvaluationRows(mateoEnr!.actividadId);
    expect(evalRows.ok).toBe(true);
    const mateo = evalRows.ok
      ? evalRows.data.find((r) => r.enrollment.id === mateoEnr!.id)
      : undefined;
    expect(mateo).toBeDefined();
    expect(mateo!.enrollment.alumnoNombre).toContain('Mateo Ortega');
    expect(mateo!.mtSummary.total).toBe(91);
    expect(mateo!.fnSummary.total).toBe(86);
    expect(mateo!.finalScore).toBe(88.5);
    expect(mateo!.accredited).toBe(true);

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
