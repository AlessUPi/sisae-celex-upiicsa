// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS AUTOMATIZADAS DE ACEPTACIÓN — FASE F.4 (CRITERIOS F4-01 A F4-48)
// ============================================================================
// - Exclusivamente en DEMO_ISOLATED (0 llamadas remotas).
// - Usa alumnos y grupos sintéticos propios de la suite; jamás aplica bajas
//   sobre Fernanda Joanna, Emiliano Torres, Mateo Ortega, registros históricos,
//   cuentas del propietario ni los identificadores 2022600790 / 2022601144.
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { dbRepository } from '../../layer3_data/dbRepository';
import { notificationRepository } from '../../layer3_data/notificationRepository';
import { teacherPortalRepository } from '../../layer3_data/teacherPortalRepository';
import { ensureTeacherDemoFixtures } from '../../layer3_data/teacherDemoFixtures';
import { adminPortalService } from '../../layer2_business/adminPortalService';
import { adminStudentLifecycleService } from '../../layer2_business/adminStudentLifecycleService';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import { teacherPortalService } from '../../layer2_business/teacherPortalService';
import { coordinationService } from '../../layer2_business/coordinationService';
import { resolveEnrollmentAttendance } from '../../layer2_business/coordinationRules';
import { resolveStudentAdminStatus } from '../../layer2_business/studentLifecycleRules';
import { authService } from '../../layer2_business/authService';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import type { AuthSession, CelexCourse, Enrollment, PreRegistrationRequest, Student } from '../../types';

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

let sessionSpy: ReturnType<typeof vi.spyOn> | null = null;

function clearSessionSpy(): void {
  if (sessionSpy) {
    sessionSpy.mockRestore();
    sessionSpy = null;
  }
}

function setDemoSession(user: NonNullable<AuthSession['user']>): void {
  clearSessionSpy();
  const session: AuthSession = {
    isAuthenticated: true,
    authMode: 'DEMO_ISOLATED',
    user,
  };
  sessionSpy = vi.spyOn(authService, 'getSession').mockReturnValue(session);
}

function loginAsAdminStaff(): void {
  clearSessionSpy();
  const res = loginWithIndividualTestCredential('ventanilla.celex@ipn.mx');
  expect(res.success).toBe(true);
}

function loginAsTechAdmin(): void {
  setDemoSession({
    id: 'sys-admin-01',
    identificador: 'ADMIN-SISAE-01',
    nombre: 'Ing. Roberto Sistemas',
    correo: 'admin.sisae@ipn.mx',
    rol: 'ADMIN',
  });
}

function loginAsCoordinator(): void {
  clearSessionSpy();
  const res = loginWithIndividualTestCredential('coordinador');
  expect(res.success).toBe(true);
}

function loginAsTeacher(teacherId = 'prof-01'): void {
  clearSessionSpy();
  const teacher = dbRepository.getTeacherById(teacherId) || dbRepository.getTeachers()[0];
  const res = loginWithIndividualTestCredential(teacher.correo);
  expect(res.success).toBe(true);
}

function loginAsStudent(student: Student): void {
  setDemoSession({
    id: student.id,
    identificador: student.boleta,
    boleta: student.boleta,
    rfc: student.rfc,
    nombre: student.nombreCompleto,
    correo: student.correo,
    rol: 'ALUMNO',
    tipoAspirante: student.tipoAspirante,
    carrera: student.carrera,
  });
}

function createSyntheticActiveCourse(id = 'celex-f4-vigente'): CelexCourse {
  const teacher = dbRepository.getTeacherById('prof-01') || dbRepository.getTeachers()[0];
  const course: CelexCourse = {
    id,
    nombre: 'Inglés Básico 1 (Sintético F.4)',
    idioma: 'Inglés',
    categoria: 'Inglés',
    nivel: 'Básico',
    subnivel: 'BAS-F4',
    codigoGrupo: 'F4-VIG-01',
    modalidad: 'Regular',
    profesorId: teacher.id,
    profesorNombre: teacher.nombreCompleto,
    cupoMaximo: 20,
    cupoOcupado: 5,
    salonOEspacio: 'Edificio CELEX - Aula F4',
    dias: ['Lunes', 'Miércoles'],
    horaInicio: '11:00',
    horaFin: '13:00',
    turno: 'Matutino',
    creditosElectiva: 3,
    costoInterno: 850,
    costoExterno: 1450,
    descripcion: 'Curso sintético vigente exclusivo para pruebas F.4.',
    requisitos: 'Ninguno',
    imagenUrl: '',
    activa: true,
    semestrePeriodo: '2026-2',
    fechaInicio: '01/11/2026',
    fechaFin: '20/12/2026',
  };
  return dbRepository.saveActivity(course);
}

function createApprovedReadyRequestForStudent(
  student: Student,
  course: CelexCourse,
  folio = 'SISAE-CELEX-2026-F4TEST1'
): PreRegistrationRequest {
  const nowIso = '2026-12-03T18:00:00.000Z';
  const shaDoc = 'a'.repeat(64);
  const shaPay = 'b'.repeat(64);
  const docUrl = `archivo-local://identificacion_${student.boleta}.pdf (120 KB)#sha256:${shaDoc}`;
  const payUrl = `archivo-local://comprobante_${student.boleta}.pdf (200 KB)#sha256:${shaPay}`;
  const req: PreRegistrationRequest = {
    id: `req-${folio.toLowerCase()}`,
    folio,
    aspiranteNombre: student.nombreCompleto,
    tipoAspirante: student.tipoAspirante,
    identificador: student.boleta,
    boleta: student.tipoAspirante === 'INTERNO_IPN' ? student.boleta : undefined,
    rfc: student.rfc || 'SINT010203ABC',
    correo: student.correo,
    telefono: student.telefono,
    carrera: student.carrera,
    cursoId: course.id,
    cursoNombre: course.nombre,
    idioma: course.idioma,
    nivel: 'Básico',
    modalidad: course.modalidad,
    horarioDeseado: 'Matutino',
    numeroReferenciaPago: `BBVA-F4-${student.boleta.slice(-4)}`,
    montoPago: student.tipoAspirante === 'INTERNO_IPN' ? 850 : 1450,
    bancoConvenio: 'BBVA Convenio CIE IPN 1849201',
    comprobantePagoUrl: payUrl,
    identificacionUrl: docUrl,
    fechaRegistro: nowIso,
    estado: 'APROBADA',
    alumnoId: student.id,
    aprobadoEn: nowIso,
    aprobadoPorId: 'adm-01',
    revisionDocumentalDemo: {
      estado: 'REVISION_DEMO_REGISTRADA',
      revisadoEn: nowIso,
      revisadoPorId: 'adm-01',
      reviewedDocumentSnapshot: `sha256:${shaDoc}`,
      alcance: 'DEMO_METADATOS_LOCALES_SIN_INSPECCION_FISICA',
    },
    revisionComprobanteDemo: {
      estado: 'REVISION_DEMO_REGISTRADA',
      revisadoEn: nowIso,
      revisadoPorId: 'adm-01',
      reviewedDocumentSnapshot: `sha256:${shaPay}`,
      alcance: 'DEMO_VALIDACION_NO_CONCILIACION_BANCARIA',
    },
  };
  return dbRepository.createRequest(req);
}

describe('Fase F.4 — Gestión integral de alumnos, bajas, reactivaciones y ciclo de vida (F4-01 a F4-48)', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    setAuthConfigInputOverrideForTests(DEMO_INPUT);
    Object.defineProperty(globalThis, 'localStorage', {
      value: new IsolatedMemoryStorage(),
      configurable: true,
      writable: true,
    });
    dbRepository.initDatabase(true);
    fetchSpy = vi.spyOn(globalThis, 'fetch');
    loginAsAdminStaff();
  });

  afterEach(() => {
    clearSessionSpy();
    authService.logout('MANUAL');
    setAuthConfigInputOverrideForTests(null);
    vi.restoreAllMocks();
  });

  // =========================================================================
  // BLOQUE 1: GESTIÓN DE ALUMNOS (F4-01 A F4-12)
  // =========================================================================
  it('[F4-01..F4-04] Directorio, búsqueda normalizada (acentos/folio), filtros por estado e indicadores dinámicos', () => {
    const initial = adminStudentLifecycleService.getStudentsWorkspace();
    expect(initial.success).toBe(true);
    expect(initial.data!.indicators.totalAlumnos).toBe(dbRepository.getStudents().length);
    expect(initial.data!.indicators.activos).toBe(initial.data!.indicators.totalAlumnos);
    expect(initial.data!.indicators.bajaTemporal).toBe(0);
    expect(initial.data!.indicators.bajaDefinitiva).toBe(0);

    // Crear alumno sintético con acento para validar búsqueda normalizada
    const created = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Ángel Óscar Núñez Pérez',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026990101',
      rfc: 'NUPA010203AA1',
      correo: 'angel.nunez.f4@alumno.ipn.mx',
      telefono: '5511223344',
      carrera: 'Ingeniería en Informática',
      unidadAcademica: 'UPIICSA',
      semestre: 6,
      turno: 'Matutino',
    });
    expect(created.success).toBe(true);
    const stu = created.student!;

    // Asociar una solicitud para probar búsqueda por folio
    const course = createSyntheticActiveCourse();
    createApprovedReadyRequestForStudent(stu, course, 'SISAE-CELEX-2026-F4BUSQ');

    // F4-02: búsqueda tolerante a acentos y mayúsculas
    const byName = adminStudentLifecycleService.getStudentsWorkspace({ search: 'ANGEL OSCAR NUNEZ' });
    expect(byName.data!.students.some((r) => r.student.id === stu.id)).toBe(true);

    const byFolio = adminStudentLifecycleService.getStudentsWorkspace({ search: 'f4busq' });
    expect(byFolio.data!.students.some((r) => r.student.id === stu.id)).toBe(true);

    // F4-03 y F4-04: filtros por estado administrativo e indicadores dinámicos
    const tempStu = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Sofía Sintética Temporal',
      tipoAspirante: 'EXTERNO',
      identificadorExterno: 'SOST990101BB2',
      correo: 'sofia.temp.f4@externo.mx',
      telefono: '5599887766',
      institucionProcedencia: 'Empresa Sintética',
      turno: 'Sabatino',
    }).student!;

    const wRes = adminStudentLifecycleService.withdrawStudentTemporarily(tempStu.id, {
      motivo: 'Solicitud personal de pausa académica temporal.',
      confirmed: true,
    });
    expect(wRes.success).toBe(true);

    const filteredTemp = adminStudentLifecycleService.getStudentsWorkspace({
      estadoAdministrativo: 'BAJA_TEMPORAL',
    });
    expect(filteredTemp.data!.students.map((s) => s.student.id)).toEqual([tempStu.id]);
    expect(filteredTemp.data!.indicators.bajaTemporal).toBe(1);
    expect(filteredTemp.data!.indicators.totalAlumnos).toBe(initial.data!.indicators.totalAlumnos + 2);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('[F4-05..F4-10] Alta IPN y Externo, rechazo de duplicados/inválidos y cero consumo de cupo o credenciales', () => {
    const coursesBefore = dbRepository.getActivities().map((c) => ({ id: c.id, cupoOcupado: c.cupoOcupado }));
    const enrollmentsBefore = dbRepository.getEnrollments().length;
    const requestsBefore = dbRepository.getRequests().length;

    // F4-05: Alta IPN
    const ipn = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Carlos Sintético IPN',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026990202',
      rfc: 'CASI020304CC3',
      correo: 'carlos.ipn.f4@alumno.ipn.mx',
      telefono: '5544332211',
      carrera: 'Ingeniería Industrial',
      unidadAcademica: 'UPIICSA',
      semestre: 4,
      turno: 'Vespertino',
    });
    expect(ipn.success).toBe(true);
    expect(ipn.student!.password).toBeUndefined();
    expect(ipn.student!.cuentaAccesoEstado).toBe('SIN_CUENTA_AUTH');

    // F4-06: Alta Externo
    const ext = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Lucía Sintética Externa',
      tipoAspirante: 'EXTERNO',
      identificadorExterno: 'LUSE980506DD4',
      correo: 'lucia.ext.f4@externo.mx',
      telefono: '5533221100',
      institucionProcedencia: 'Universidad Externa Demo',
      turno: 'Sabatino',
    });
    expect(ext.success).toBe(true);
    expect(ext.student!.boleta).toBe('EXT-LUSE980506DD4');
    expect(ext.student!.password).toBeUndefined();

    // F4-07: Rechazo de identificador duplicado
    const dupId = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Otro Alumno Duplicado',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026990202',
      correo: 'otro.correo.f4@alumno.ipn.mx',
      telefono: '5500112233',
      carrera: 'Ingeniería en Transporte',
    });
    expect(dupId.success).toBe(false);
    expect(dupId.code).toBe('STUDENT_DUPLICATE_IDENTIFIER');

    // F4-08: Rechazo de correo duplicado (normalizado)
    const dupEmail = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Correo Repetido F4',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026990299',
      correo: '  CARLOS.IPN.F4@ALUMNO.IPN.MX  ',
      telefono: '5500112299',
      carrera: 'Ingeniería en Transporte',
    });
    expect(dupEmail.success).toBe(false);
    expect(dupEmail.code).toBe('STUDENT_DUPLICATE_EMAIL');

    // F4-09: Rechazo de datos inválidos
    const badData = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Al',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '123',
      correo: 'invalido',
      telefono: '55',
      carrera: 'Ingeniería Industrial',
    });
    expect(badData.success).toBe(false);
    expect(badData.code).toBe('INVALID_STUDENT_DATA');

    // F4-10: Alta sin consumo de cupo ni creación de inscripciones/solicitudes
    const coursesAfter = dbRepository.getActivities().map((c) => ({ id: c.id, cupoOcupado: c.cupoOcupado }));
    expect(coursesAfter).toEqual(coursesBefore);
    expect(dbRepository.getEnrollments().length).toBe(enrollmentsBefore);
    expect(dbRepository.getRequests().length).toBe(requestsBefore);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('[F4-11..F4-12] Edición de campos permitidos y protección estricta de identificadores y campos históricos', () => {
    const stu = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Diego Sintético Edición',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026990303',
      rfc: 'DISE010101EE5',
      correo: 'diego.edit.f4@alumno.ipn.mx',
      telefono: '5522334455',
      carrera: 'Ingeniería Industrial',
      unidadAcademica: 'UPIICSA',
      semestre: 3,
      turno: 'Matutino',
    }).student!;

    // F4-11: Edición permitida
    const okEdit = adminStudentLifecycleService.updateStudent(stu.id, {
      telefono: '5588776655',
      semestre: 4,
      turno: 'Vespertino',
    });
    expect(okEdit.success).toBe(true);
    expect(okEdit.student!.telefono).toBe('5588776655');
    expect(okEdit.student!.semestre).toBe(4);
    expect(okEdit.student!.turno).toBe('Vespertino');

    // F4-12: Protección de boleta, correo, id y fechaRegistro
    const badBoleta = adminStudentLifecycleService.updateStudent(stu.id, { boleta: '2026999999' });
    expect(badBoleta.success).toBe(false);
    expect(badBoleta.code).toBe('PROTECTED_FIELD_MODIFICATION');

    const badEmail = adminStudentLifecycleService.updateStudent(stu.id, { correo: 'otro@ipn.mx' });
    expect(badEmail.success).toBe(false);
    expect(badEmail.code).toBe('PROTECTED_FIELD_MODIFICATION');

    const badDate = adminStudentLifecycleService.updateStudent(stu.id, { fechaRegistro: '01/01/2020' });
    expect(badDate.success).toBe(false);
    expect(badDate.code).toBe('PROTECTED_FIELD_MODIFICATION');

    const persisted = dbRepository.getStudentById(stu.id)!;
    expect(persisted.boleta).toBe('2026990303');
    expect(persisted.correo).toBe('diego.edit.f4@alumno.ipn.mx');
    expect(persisted.fechaRegistro).toBe(stu.fechaRegistro);
  });

  // =========================================================================
  // BLOQUE 2: CICLO DE VIDA ADMINISTRATIVO (F4-13 A F4-22)
  // =========================================================================
  it('[F4-13..F4-22] Baja temporal, dependencias, bloqueo de trámites, reactivación y baja definitiva lógica', () => {
    const course = createSyntheticActiveCourse('celex-f4-ciclo');
    const stu = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Valeria Sintética Ciclo',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026990404',
      rfc: 'VASC020202FF6',
      correo: 'valeria.ciclo.f4@alumno.ipn.mx',
      telefono: '5511002299',
      carrera: 'Licenciatura en Ciencias de la Informática',
      semestre: 5,
      turno: 'Matutino',
    }).student!;

    // F4-14: Baja temporal sin motivo rechazada
    const noReason = adminStudentLifecycleService.withdrawStudentTemporarily(stu.id, {
      motivo: '   ',
      confirmed: true,
    });
    expect(noReason.success).toBe(false);
    expect(noReason.code).toBe('REASON_REQUIRED');

    // Crear solicitud aprobada y confirmar inscripción para probar bloqueo por dependencias (F4-15)
    const req = createApprovedReadyRequestForStudent(stu, course, 'SISAE-CELEX-2026-F4DEP1');
    const conf = adminPortalService.confirmEnrollment(req.id, {
      courseId: course.id,
      preserveApprovedRequestStatus: true,
      referenceDate: new Date('2026-12-03T18:00:00.000Z'),
    });
    expect(conf.success).toBe(true);
    const activeEnr = conf.enrollment!;

    // F4-15: Bloqueo de baja temporal con inscripción activa
    const blockedByDep = adminStudentLifecycleService.withdrawStudentTemporarily(stu.id, {
      motivo: 'Intento de baja con inscripción activa.',
      confirmed: true,
    });
    expect(blockedByDep.success).toBe(false);
    expect(blockedByDep.code).toBe('STUDENT_HAS_ACTIVE_DEPENDENCIES');
    expect(dbRepository.getEnrollmentById(activeEnr.id)?.estado).toBe('INSCRITO');

    // Dar de baja explícitamente la inscripción para resolver la dependencia
    const withdrawEnr = adminStudentLifecycleService.withdrawEnrollment(activeEnr.id, {
      motivo: 'Baja académica previa a baja temporal.',
      confirmed: true,
    });
    expect(withdrawEnr.success).toBe(true);

    // F4-13: Baja temporal válida
    const tempOk = adminStudentLifecycleService.withdrawStudentTemporarily(stu.id, {
      motivo: 'Pausa laboral por un periodo escolar.',
      observaciones: 'Acudió personalmente a ventanilla.',
      confirmed: true,
    });
    expect(tempOk.success).toBe(true);
    expect(resolveStudentAdminStatus(dbRepository.getStudentById(stu.id))).toBe('BAJA_TEMPORAL');

    // F4-16: Bloqueo de nuevas solicitudes para alumno con BAJA_TEMPORAL
    loginAsStudent(dbRepository.getStudentById(stu.id)!);
    const blockedPreReg = enrollmentService.submitPreRegistration({
      aspiranteNombre: stu.nombreCompleto,
      tipoAspirante: 'INTERNO_IPN',
      identificador: stu.boleta,
      rfc: stu.rfc!,
      correo: stu.correo,
      telefono: stu.telefono,
      carrera: stu.carrera,
      cursoId: course.id,
      numeroReferenciaPago: 'BBVA-F4-BLOCK',
    });
    expect(blockedPreReg.success).toBe(false);
    expect(blockedPreReg.message).toMatch(/Baja temporal/i);

    // F4-17: Bloqueo de nuevas confirmaciones para alumno inactivo
    loginAsAdminStaff();
    const pendingReq = createApprovedReadyRequestForStudent(stu, course, 'SISAE-CELEX-2026-F4INAC');
    const blockedConfirm = adminPortalService.confirmEnrollment(pendingReq.id, {
      courseId: course.id,
      preserveApprovedRequestStatus: true,
      referenceDate: new Date('2026-12-03T18:00:00.000Z'),
    });
    expect(blockedConfirm.success).toBe(false);
    expect(blockedConfirm.code).toBe('STUDENT_INACTIVE_STATUS');
    // Cancelar esta solicitud de prueba para poder aplicar baja definitiva después
    const cancelPending = adminPortalService.cancelRequest(pendingReq.id, 'Cancelación de prueba controlada F4.');
    expect(cancelPending.success).toBe(true);

    // F4-18 y F4-19: Reactivación válida sin restauración automática de inscripciones canceladas
    const reactOk = adminStudentLifecycleService.reactivateStudent(stu.id, {
      motivo: 'Reincorporación autorizada por ventanilla.',
      confirmed: true,
    });
    expect(reactOk.success).toBe(true);
    expect(resolveStudentAdminStatus(dbRepository.getStudentById(stu.id))).toBe('ACTIVO');
    expect(dbRepository.getEnrollmentById(activeEnr.id)?.estado).toBe('CANCELADO');

    // F4-20 y F4-21: Baja definitiva lógica con conservación integral del expediente histórico
    const permNoStrongConfirm = adminStudentLifecycleService.withdrawStudentPermanently(stu.id, {
      motivo: 'Egreso definitivo del programa CELEX.',
      confirmed: true,
      confirmedIrreversible: false,
    });
    expect(permNoStrongConfirm.success).toBe(false);
    expect(permNoStrongConfirm.code).toBe('CONFIRMATION_REQUIRED');

    const permOk = adminStudentLifecycleService.withdrawStudentPermanently(stu.id, {
      motivo: 'Egreso definitivo y cierre administrativo lógico.',
      confirmed: true,
      confirmedIrreversible: true,
    });
    expect(permOk.success).toBe(true);
    const afterPerm = dbRepository.getStudentById(stu.id)!;
    expect(afterPerm).toBeDefined();
    expect(afterPerm.estadoAdministrativo).toBe('BAJA_DEFINITIVA');
    expect(dbRepository.getEnrollmentById(activeEnr.id)).toBeDefined();
    expect(dbRepository.getRequestById(req.id)).toBeDefined();

    // F4-22: Rechazo de reactivación definitiva no autorizada
    const blockedReact = adminStudentLifecycleService.reactivateStudent(stu.id, {
      motivo: 'Intento de reactivación sin política autorizada.',
      confirmed: true,
    });
    expect(blockedReact.success).toBe(false);
    expect(blockedReact.code).toBe('PERMANENT_WITHDRAWAL_REACTIVATION_BLOCKED');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // =========================================================================
  // BLOQUE 3: GESTIÓN DE INSCRIPCIONES Y CUPOS (F4-23 A F4-30)
  // =========================================================================
  it('[F4-23..F4-30] Baja académica válida, liberación exacta de 1 cupo, anti-doble-liberación, históricos y errores de persistencia', () => {
    const course = createSyntheticActiveCourse('celex-f4-cupos');
    const stu = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Jorge Sintético Cupos',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026990505',
      rfc: 'JOSC030303GG7',
      correo: 'jorge.cupos.f4@alumno.ipn.mx',
      telefono: '5544556677',
      carrera: 'Ingeniería en Inteligencia Artificial',
      semestre: 7,
      turno: 'Matutino',
    }).student!;

    const req = createApprovedReadyRequestForStudent(stu, course, 'SISAE-CELEX-2026-F4CUPO');
    const conf = adminPortalService.confirmEnrollment(req.id, {
      courseId: course.id,
      preserveApprovedRequestStatus: true,
      referenceDate: new Date('2026-12-03T18:00:00.000Z'),
    });
    expect(conf.success).toBe(true);
    const enr = conf.enrollment!;
    expect(dbRepository.getActivityById(course.id)!.cupoOcupado).toBe(6);

    // F4-30: Error de persistencia revierte sin liberar cupo ni generar notificación falsa
    const origSetItem = localStorage.setItem.bind(localStorage);
    const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation((
      key: string,
      value: string
    ) => {
      if (key === 'sisae_celex_cursos_v3') {
        throw new Error('QuotaExceededError simulado F4-30');
      }
      return origSetItem(key, value);
    });
    const failedPersist = adminStudentLifecycleService.withdrawEnrollment(enr.id, {
      motivo: 'Prueba de rollback ante error de almacenamiento.',
      confirmed: true,
    });
    setItemSpy.mockRestore();
    expect(failedPersist.success).toBe(false);
    expect(failedPersist.code).toBe('PERSISTENCE_ERROR');
    expect(dbRepository.getEnrollmentById(enr.id)!.estado).toBe('INSCRITO');
    expect(dbRepository.getActivityById(course.id)!.cupoOcupado).toBe(6);
    expect(
      notificationRepository
        .getByRecipient(stu.boleta)
        .some((n) => n.id === `notif-enr-withdraw-${enr.id}`)
    ).toBe(false);

    // F4-23, F4-24, F4-28: Baja académica válida, libera exactamente 1 cupo y conserva solicitud APROBADA original
    const okWithdraw = adminStudentLifecycleService.withdrawEnrollment(enr.id, {
      motivo: 'Cambio de horario escolar solicitado por el alumno.',
      confirmed: true,
    });
    expect(okWithdraw.success).toBe(true);
    expect(dbRepository.getEnrollmentById(enr.id)!.estado).toBe('CANCELADO');
    expect(dbRepository.getActivityById(course.id)!.cupoOcupado).toBe(5);
    expect(dbRepository.getActivityById(course.id)!.cupoMaximo).toBe(20);
    expect(dbRepository.getRequestById(req.id)!.estado).toBe('APROBADA');
    expect(dbRepository.getRequestById(req.id)!.inscripcionId).toBe(enr.id);

    // F4-25: Prevención de doble liberación
    const doubleWithdraw = adminStudentLifecycleService.withdrawEnrollment(enr.id, {
      motivo: 'Intento duplicado de liberación de cupo.',
      confirmed: true,
    });
    expect(doubleWithdraw.success).toBe(false);
    expect(doubleWithdraw.code).toBe('ALREADY_CANCELLED');
    expect(dbRepository.getActivityById(course.id)!.cupoOcupado).toBe(5);

    // F4-27: Protección de inscripción histórica acreditada (enr-04 intacta)
    const histBlocked = adminStudentLifecycleService.withdrawEnrollment('enr-04', {
      motivo: 'Intento prohibido sobre inscripción histórica.',
      confirmed: true,
    });
    expect(histBlocked.success).toBe(false);
    expect(histBlocked.code).toBe('PROTECTED_HISTORICAL_RECORD');
    expect(dbRepository.getEnrollmentById('enr-04')!.estado).toBe('ACREDITADO');

    // F4-26 y F4-29: Protección contra ocupación negativa y procedencia de cupo desconocida
    const zeroCourse = createSyntheticActiveCourse('celex-f4-zero');
    dbRepository.saveActivity({ ...zeroCourse, cupoOcupado: 0 });
    const unknownEnr: Enrollment = {
      ...enr,
      id: 'enr-f4-unknown-origin',
      folio: 'SISAE-CELEX-2026-F4UNK',
      actividadId: zeroCourse.id,
      estado: 'INSCRITO',
      cupoContabilizado: false,
      cupoLiberado: false,
    };
    dbRepository.saveEnrollment(unknownEnr);
    const blockedUnknown = adminStudentLifecycleService.withdrawEnrollment(unknownEnr.id, {
      motivo: 'Intento de baja sin evidencia de procedencia de cupo.',
      confirmed: true,
    });
    expect(blockedUnknown.success).toBe(false);
    expect(blockedUnknown.code).toBe('UNKNOWN_CAPACITY_ORIGIN');
    expect(dbRepository.getActivityById(zeroCourse.id)!.cupoOcupado).toBe(0);
  });

  // =========================================================================
  // BLOQUE 4: INTEGRACIÓN ENTRE PORTALES, PERMISOS, AUDITORÍA Y NOTIFICACIONES (F4-31 A F4-43)
  // =========================================================================
  it('[F4-31..F4-43] Integración Alumno/Docente/Coordinador, bloqueo docente, separación ADMIN/ADMINISTRATIVO, auditoría, notificaciones y persistencia', () => {
    const course = createSyntheticActiveCourse('celex-f4-portales');
    const stu = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Marina Sintética Portales',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026990606',
      rfc: 'MASP040404HH8',
      correo: 'marina.portales.f4@alumno.ipn.mx',
      telefono: '5566778899',
      carrera: 'Licenciatura en Administración Industrial',
      semestre: 8,
      turno: 'Matutino',
    }).student!;

    const req = createApprovedReadyRequestForStudent(stu, course, 'SISAE-CELEX-2026-F4PORT');
    const conf = adminPortalService.confirmEnrollment(req.id, {
      courseId: course.id,
      preserveApprovedRequestStatus: true,
      referenceDate: new Date('2026-12-03T18:00:00.000Z'),
    });
    expect(conf.success).toBe(true);
    const enr = conf.enrollment!;

    // Registrar una asistencia previa y un borrador de evaluación antes de la baja (F4-37)
    teacherPortalRepository.upsertAttendance([
      {
        id: `${course.id}|${enr.id}|2026-12-02`,
        groupId: course.id,
        enrollmentId: enr.id,
        alumnoId: stu.id,
        teacherId: course.profesorId,
        fecha: '2026-12-02',
        estado: 'ASISTENCIA',
        registradoEn: '2026-12-02T11:10:00.000Z',
      },
    ]);
    loginAsTeacher(course.profesorId);
    const draftBefore = teacherPortalService.saveEvaluationDraft(enr.id, 'MT', {
      mt_uso_idioma: 32,
      mt_recepcion_auditiva: 16,
      mt_recepcion_escrita: 16,
      mt_ti_actividades: 9,
      mt_writing: 9,
    });
    expect(draftBefore.ok).toBe(true);

    // F4-38 y F4-39: Rechazo por roles no autorizados (ALUMNO, DOCENTE, COORDINADOR, ADMIN)
    for (const loginFn of [
      () => loginAsStudent(stu),
      () => loginAsTeacher(course.profesorId),
      () => loginAsCoordinator(),
      () => loginAsTechAdmin(),
    ]) {
      loginFn();
      const deniedCreate = adminStudentLifecycleService.createStudent({
        nombreCompleto: 'No Autorizado',
        tipoAspirante: 'INTERNO_IPN',
        boleta: '2026990999',
        correo: 'noauth@alumno.ipn.mx',
        telefono: '5511223344',
        carrera: 'Ingeniería Industrial',
      });
      expect(deniedCreate.success).toBe(false);
      expect(deniedCreate.code).toBe('FORBIDDEN_ROLE');

      const deniedWithdraw = adminStudentLifecycleService.withdrawEnrollment(enr.id, {
        motivo: 'Intento no autorizado de baja.',
        confirmed: true,
      });
      expect(deniedWithdraw.success).toBe(false);
      expect(deniedWithdraw.code).toBe('FORBIDDEN_ROLE');
    }

    // Ejecutar baja académica como ADMINISTRATIVO
    loginAsAdminStaff();
    const wRes = adminStudentLifecycleService.withdrawEnrollment(enr.id, {
      motivo: 'Baja académica autorizada para validación transversal.',
      confirmed: true,
    });
    expect(wRes.success).toBe(true);

    // F4-40: Auditoría generada (ENROLLMENT_WITHDRAWN y GROUP_CAPACITY_RELEASED)
    const auditActions = (wRes.auditEntries || []).map((a) => a.accion);
    expect(auditActions).toContain('ENROLLMENT_WITHDRAWN');
    expect(auditActions).toContain('GROUP_CAPACITY_RELEASED');

    // F4-41 y F4-42: Notificación asociada al propietario correcto y sin duplicados
    const studentNotifs = notificationRepository.getByRecipient(stu.boleta);
    const matchingNotifs = studentNotifs.filter((n) => n.id === `notif-enr-withdraw-${enr.id}`);
    expect(matchingNotifs.length).toBe(1);
    expect(matchingNotifs[0].recipientId).toBe(stu.boleta);

    // F4-34: Coherencia de indicadores administrativos
    const ws = adminStudentLifecycleService.getStudentsWorkspace({ search: stu.boleta });
    expect(ws.data!.students[0].activeEnrollmentsCount).toBe(0);
    expect(ws.data!.students[0].cancelledEnrollmentsCount).toBe(1);

    // F4-31: Portal Alumno no presenta la inscripción dada de baja como activa
    loginAsStudent(stu);
    const studentEnrollments = enrollmentService.getEnrollmentsForAuthenticatedStudent();
    const withdrawnEnr = studentEnrollments.find((e) => e.id === enr.id)!;
    const studentCourseRow = enrollmentService.classifyEnrollment(withdrawnEnr, course);
    expect(studentCourseRow.category).toBe('CANCELADO');

    // F4-32, F4-35, F4-36, F4-37: Portal Docente excluye la baja de listas activas, rechaza nuevas asistencias/evaluaciones y conserva registros previos
    loginAsTeacher(course.profesorId);
    const tGroup = teacherPortalService.getGroup(course.id);
    expect(tGroup.ok).toBe(true);
    if (tGroup.ok) {
      expect(tGroup.data.enrollments.some((e) => e.id === enr.id)).toBe(false);
      expect(tGroup.data.canceladas).toBeGreaterThanOrEqual(1);
    }

    const blockedAtt = teacherPortalService.saveAttendance(course.id, '2026-12-02', [
      { enrollmentId: enr.id, estado: 'FALTA' },
    ]);
    expect(blockedAtt.ok).toBe(false);

    const blockedEval = teacherPortalService.saveEvaluationDraft(enr.id, 'FN', {
      fn_uso_idioma: 30,
    });
    expect(blockedEval.ok).toBe(false);

    // Conservación de registros previos de asistencia y borrador de evaluación
    const keptAttendance = teacherPortalRepository.getAttendance({ enrollmentId: enr.id });
    expect(keptAttendance.length).toBe(1);
    expect(dbRepository.getEnrollmentById(enr.id)?.evaluacion?.mtCriteria?.mt_uso_idioma).toBe(32);

    // F4-33: Portal Coordinador refleja ocupación liberada y estado actualizado
    loginAsCoordinator();
    const coordGroups = coordinationService.listGroups();
    expect(coordGroups.ok).toBe(true);
    if (coordGroups.ok) {
      const g = coordGroups.data.find((x) => x.groupId === course.id);
      expect(g?.cupoOcupado).toBe(5);
      expect(g?.activeEnrollments.some((e) => e.id === enr.id)).toBe(false);
      expect(g?.canceladas).toBeGreaterThanOrEqual(1);
    }

    // F4-43: Persistencia demostrativa después de recarga (lectura fresca de almacenamiento)
    const rawStoredEnrollments = JSON.parse(
      localStorage.getItem('sisae_celex_inscripciones_v3') || '[]'
    ) as Enrollment[];
    expect(rawStoredEnrollments.find((e) => e.id === enr.id)?.estado).toBe('CANCELADO');
    expect(authService.getSession().isAuthenticated).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // =========================================================================
  // BLOQUE 5: REGRESIONES PROTEGIDAS DE FASES ANTERIORES (F4-44 A F4-48)
  // =========================================================================
  it('[F4-44..F4-48] Conserva DLRLCL, 84, Mateo 88.5, Sin registro vs 0% real, bloqueo temporal F.3-R2 e identidades separadas', () => {
    ensureTeacherDemoFixtures();

    // F4-44: Preservar caso de referencia equivalente a DLRLCL (BAS-01 20/25) intacto
    const bas01 = dbRepository.getActivityById('celex-ing-01')!;
    dbRepository.saveActivity({ ...bas01, cupoOcupado: 20 });
    dbRepository.saveEnrollment({
      id: 'enr-1796356203320-4ykh1',
      folio: 'SISAE-CELEX-2026-DLRLCL',
      alumnoId: 'alu-fernanda-ref',
      alumnoBoleta: '2022600790',
      alumnoNombre: 'Fernanda Joanna Hernández González',
      alumnoTipo: 'INTERNO_IPN',
      alumnoCarrera: 'Licenciatura en Ciencias de la Informática',
      actividadId: 'celex-ing-01',
      actividadNombre: bas01.nombre,
      actividadCategoria: 'Inglés',
      idioma: 'Inglés',
      nivel: 'Básico',
      grupo: 'BAS-01',
      profesorId: bas01.profesorId,
      profesorNombre: bas01.profesorNombre || 'Docente',
      horarioTexto: 'Lunes y Miércoles 07:00 - 09:00',
      salon: bas01.salonOEspacio,
      fechaInscripcion: '03/12/2026',
      estado: 'INSCRITO',
      porcentajeAsistencia: 0,
      asistenciaEstado: 'SIN_REGISTRO',
      referenciaBancariaValidada: 'BBVA-REF-DLRLCL',
      montoPagado: 850,
    });
    expect(dbRepository.getEnrollmentById('enr-1796356203320-4ykh1')?.estado).toBe('INSCRITO');
    expect(dbRepository.getActivityById('celex-ing-01')?.cupoOcupado).toBe(20);

    // F4-45: Conservación de calificación histórica 84 (enr-02)
    expect(dbRepository.getEnrollmentById('enr-02')?.evaluacion?.calificacionFinal).toBe(84);

    // F4-46: Conservación de evaluación 88.5 de Mateo Ortega Salinas
    const mateoEnr = dbRepository
      .getEnrollments()
      .find((e) => e.alumnoNombre.toLowerCase().includes('mateo ortega'))!;
    loginAsTeacher(mateoEnr.profesorId || 'prof-01');
    expect(
      teacherPortalService.saveEvaluationDraft(mateoEnr.id, 'MT', {
        mt_uso_idioma: 36,
        mt_recepcion_auditiva: 18,
        mt_recepcion_escrita: 18,
        mt_ti_actividades: 10,
        mt_writing: 9,
      }).ok
    ).toBe(true);
    expect(teacherPortalService.publishEvaluation(mateoEnr.id, 'MT').ok).toBe(true);
    expect(
      teacherPortalService.saveEvaluationDraft(mateoEnr.id, 'FN', {
        fn_uso_idioma: 34,
        fn_recepcion_auditiva: 9,
        fn_proyecto_lectura: 9,
        fn_ti_escrita: 8,
        fn_ti_oral: 8,
        fn_ti_etapas_restantes: 18,
      }).ok
    ).toBe(true);
    expect(teacherPortalService.publishEvaluation(mateoEnr.id, 'FN').ok).toBe(true);
    expect(dbRepository.getEnrollmentById(mateoEnr.id)?.evaluacion?.calificacionFinal).toBe(88.5);

    // F4-47: Semántica Sin registro frente a 0% real (Emiliano Torres Rangel sin tocar su registro)
    const emiliano = dbRepository.getEnrollmentById('enr-fx-06')!;
    expect(resolveEnrollmentAttendance(emiliano, []).displayLabel).toBe('Sin registro');
    expect(resolveEnrollmentAttendance(emiliano, [{ estado: 'FALTA' }]).displayLabel).toBe('0%');

    // F4-48: Conservación del bloqueo temporal F.3-R2 (grupo vencido 18/06/2026 rechazado el 03/12/2026)
    loginAsAdminStaff();
    const stuTemporal = adminStudentLifecycleService.createStudent({
      nombreCompleto: 'Alumno Sintético Bloqueo Temporal',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026990707',
      rfc: 'ALBT050505II9',
      correo: 'temporal.f4@alumno.ipn.mx',
      telefono: '5577889900',
      carrera: 'Ingeniería Industrial',
      semestre: 5,
      turno: 'Matutino',
    }).student!;
    const reqExpired = createApprovedReadyRequestForStudent(
      stuTemporal,
      bas01,
      'SISAE-CELEX-2026-F4EXP'
    );
    const blockedExpired = adminPortalService.confirmEnrollment(reqExpired.id, {
      courseId: bas01.id,
      preserveApprovedRequestStatus: true,
      referenceDate: new Date('2026-12-03T18:00:00.000Z'),
    });
    expect(blockedExpired.success).toBe(false);
    expect(blockedExpired.code).toBe('COURSE_PERIOD_ENDED');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
