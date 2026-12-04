// ============================================================================
// FASE F.2 — SUITE AISLADA DE SEGURIDAD, INTEGRIDAD Y REGRESIÓN ADMINISTRATIVA
// Cubre explícitamente los 45 escenarios mínimos (F2-01 a F2-45) sobre los
// servicios reales con almacenamiento en memoria aislado y fixtures sintéticos.
// Sin localStorage.clear(), sin initDatabase(true), sin llamadas remotas.
// ============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import {
  authorizeLocalOperation,
  ROLE_PERMISSION_MATRIX,
} from '../../layer2_business/adminAuthorizationPolicy';
import {
  adminPortalService,
  computeCourseOccupancySnapshot,
  REQUEST_ALLOWED_TRANSITIONS,
} from '../../layer2_business/adminPortalService';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import { activityService } from '../../layer2_business/activityService';
import { announcementService } from '../../layer2_business/announcementService';
import { teacherPortalService } from '../../layer2_business/teacherPortalService';
import { coordinationService } from '../../layer2_business/coordinationService';
import {
  computeAttendanceCoverage,
  resolveEnrollmentAttendance,
} from '../../layer2_business/coordinationRules';
import {
  CELEX_DEFAULT_EVALUATION_SCHEMA,
} from '../../layer2_business/gradeService';
import { dbRepository } from '../../layer3_data/dbRepository';
import { ensureTeacherDemoFixtures } from '../../layer3_data/teacherDemoFixtures';
import type {
  AuthSession,
  CelexCourse,
  PreRegistrationRequest,
  Student,
  Teacher,
} from '../../types';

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
  rawSupabaseKey: 'sb_publishable_synthetic_sandbox_test_key_f2',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

const CONFIG_ERROR_INPUT: AuthConfigInput = {
  rawMode: 'INVALID_MODE_F2',
  rawSupabaseUrl: undefined,
  rawSupabaseKey: undefined,
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

class IsolatedMemoryStorage implements Storage {
  private map = new Map<string, string>();
  public failOnKey: string | null = null;
  public failAfterWrites: number | null = null;
  private writesCount = 0;

  public get length(): number {
    return this.map.size;
  }

  public clear(): void {
    this.map.clear();
  }

  public getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }

  public key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }

  public removeItem(key: string): void {
    this.map.delete(key);
  }

  public setItem(key: string, value: string): void {
    if (this.failOnKey && key === this.failOnKey) {
      throw new Error(`SimulatedQuotaError on ${key}`);
    }
    if (this.failAfterWrites !== null) {
      this.writesCount += 1;
      if (this.writesCount > this.failAfterWrites) {
        throw new Error(`SimulatedBatchWriteFailure at write #${this.writesCount}`);
      }
    }
    this.map.set(key, String(value));
  }
}

function makeSyntheticStudent(overrides?: Partial<Student>): Student {
  return {
    id: 'alu-f2-01',
    boleta: '2026609001',
    rfc: 'F2ST010101XX1',
    curp: 'F2ST010101HDFXX01',
    nombreCompleto: 'Sofía Martínez Sintética',
    correo: 'sofia.f2@example.test',
    telefono: '5510002000',
    tipoAspirante: 'INTERNO_IPN',
    carrera: 'Ingeniería en Informática',
    semestre: 5,
    turno: 'Matutino',
    creditosAcumulados: 0,
    fechaRegistro: '2026-12-03',
    ...overrides,
  };
}

function makeSyntheticCourse(overrides?: Partial<CelexCourse>): CelexCourse {
  return {
    id: 'celex-f2-01',
    nombre: 'Inglés Intermedio 2 (Grupo F2)',
    idioma: 'Inglés',
    categoria: 'Inglés',
    nivel: 'Intermedio',
    subnivel: 'INT-02',
    codigoGrupo: 'F2-INT02',
    modalidad: 'Regular',
    profesorId: 'prof-01',
    profesorNombre: 'Mtro. Robert Vance Gallagher',
    cupoMaximo: 2,
    cupoOcupado: 0,
    salonOEspacio: 'Aula F2-101',
    dias: ['Lunes', 'Miércoles'],
    horaInicio: '10:00',
    horaFin: '12:00',
    turno: 'Matutino',
    creditosElectiva: 4,
    costoInterno: 850,
    costoExterno: 1450,
    descripcion: 'Curso sintético aislado para pruebas F.2.',
    requisitos: 'Pre-registro validado.',
    imagenUrl: '',
    activa: true,
    semestrePeriodo: '2026-2',
    fechaInicio: '10/02/2026',
    fechaFin: '18/12/2026',
    ...overrides,
  };
}

function makeSyntheticRequest(overrides?: Partial<PreRegistrationRequest>): PreRegistrationRequest {
  return {
    id: 'req-f2-01',
    folio: 'SISAE-CELEX-2026-F20001',
    alumnoId: 'alu-f2-01',
    aspiranteNombre: 'Sofía Martínez Sintética',
    tipoAspirante: 'INTERNO_IPN',
    identificador: '2026609001',
    boleta: '2026609001',
    rfc: 'F2ST010101XX1',
    curp: 'F2ST010101HDFXX01',
    correo: 'sofia.f2@example.test',
    telefono: '5510002000',
    carrera: 'Ingeniería en Informática',
    cursoId: 'celex-f2-01',
    cursoNombre: 'Inglés Intermedio 2 (Grupo F2)',
    idioma: 'Inglés',
    nivel: 'Intermedio (INT-02)',
    modalidad: 'Regular',
    horarioDeseado: 'Lunes, Miércoles 10:00 - 12:00',
    numeroReferenciaPago: 'BBVA-F2-900111',
    montoPago: 850,
    bancoConvenio: 'BBVA Convenio CIE IPN 1849201',
    comprobantePagoUrl: 'archivo-local://voucher-f2.pdf (120 KB)#sha256:abcd1234',
    identificacionUrl: 'archivo-local://id-f2.pdf (95 KB)#sha256:ef567890',
    revisionDocumentalDemo: {
      estado: 'REVISION_DEMO_REGISTRADA',
      revisadoEn: '2026-12-03T10:05:00.000Z',
      revisadoPorId: 'admin-ventanilla-01',
      reviewedDocumentSnapshot: 'raw:archivo-local://id-f2.pdf (95 KB)#sha256:ef567890',
      alcance: 'DEMO_METADATOS_LOCALES_SIN_INSPECCION_FISICA',
    },
    revisionComprobanteDemo: {
      estado: 'REVISION_DEMO_REGISTRADA',
      revisadoEn: '2026-12-03T10:06:00.000Z',
      revisadoPorId: 'admin-ventanilla-01',
      reviewedDocumentSnapshot: 'raw:archivo-local://voucher-f2.pdf (120 KB)#sha256:abcd1234',
      alcance: 'DEMO_VALIDACION_NO_CONCILIACION_BANCARIA',
    },
    fechaRegistro: '2026-12-03T10:00:00.000Z',
    estado: 'EN_REVISION',
    ...overrides,
  };
}

function loginAsAdministrative() {
  const res = loginWithIndividualTestCredential('ventanilla.celex@ipn.mx');
  expect(res.success).toBe(true);
  expect(authService.getSession().user?.rol).toBe('ADMINISTRATIVO');
}

function loginAsCoordinator() {
  const res = loginWithIndividualTestCredential('coordinador');
  expect(res.success).toBe(true);
  expect(authService.getSession().user?.rol).toBe('COORDINADOR');
}

function loginAsTeacher(email = 'rvanceg@ipn.mx') {
  const res = loginWithIndividualTestCredential(email);
  expect(res.success).toBe(true);
  expect(authService.getSession().user?.rol).toBe('DOCENTE');
}

function loginAsStudent(boleta = '2023600123') {
  const res = loginWithIndividualTestCredential(boleta);
  expect(res.success).toBe(true);
  expect(authService.getSession().user?.rol).toBe('ALUMNO');
}

function mockSession(session: AuthSession) {
  return vi.spyOn(authService, 'getSession').mockReturnValue(session);
}

function snapshotStore() {
  return {
    activities: JSON.stringify(dbRepository.getActivities()),
    requests: JSON.stringify(dbRepository.getRequests()),
    enrollments: JSON.stringify(dbRepository.getEnrollments()),
    auditLogs: JSON.stringify(dbRepository.getAuditLogs()),
  };
}

describe('Fase F.2 — Endurecimiento de seguridad, integridad operativa y regresión (45 escenarios)', () => {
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
    dbRepository.saveStudent(makeSyntheticStudent());
    dbRepository.saveActivity(makeSyntheticCourse());
    dbRepository.createRequest(makeSyntheticRequest());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    authService.logout('MANUAL');
    setAuthConfigInputOverrideForTests(null);
    vi.stubGlobal('localStorage', originalLocalStorage);
  });

  // =========================================================================
  // F.2.1 y F.2.2 — AUTORIZACIÓN FAIL-CLOSED Y MATRIZ DE PERMISOS (01 - 10)
  // =========================================================================

  it('[F2-01] Rechaza operaciones administrativas y de catálogo sin sesión activa (fail-closed)', () => {
    authService.logout('MANUAL');
    const before = snapshotStore();

    const r1 = adminPortalService.approveRequest('req-f2-01');
    const r2 = adminPortalService.confirmEnrollment('req-f2-01');
    const r3 = enrollmentService.approveAndAssignRequest('req-f2-01', { grupo: 'G1' });
    const r4 = enrollmentService.requestCorrection('req-f2-01', 'Motivo de prueba');
    const r5 = enrollmentService.cancelEnrollment('enr-03', 'Motivo válido');
    const r6 = activityService.createOrUpdateActivity({ nombre: 'Curso Sin Auth', idioma: 'Inglés', cupoMaximo: 10 });
    const r7 = activityService.deleteActivity('celex-f2-01');
    const r8 = announcementService.createOrUpdateAnnouncement({ titulo: 'Aviso Sin Auth', contenido: 'Contenido de prueba largo' });
    const r9 = announcementService.deleteAnnouncement('ann-01');
    const r10 = enrollmentService.enrollStudent(makeSyntheticStudent(), 'celex-f2-01');

    for (const res of [r1, r2, r3, r4, r5, r6, r7, r8, r9, r10]) {
      expect(res.success).toBe(false);
      expect(res.code).toBe('UNAUTHENTICATED');
    }

    expect(enrollmentService.getAllRequests()).toEqual([]);
    expect(enrollmentService.getAllEnrollments()).toEqual([]);
    expect(snapshotStore()).toEqual(before);
  });

  it('[F2-02] Rechaza sesiones inválidas, sin usuario o con actor no resoluble', () => {
    mockSession({ isAuthenticated: true, user: null, authMode: 'DEMO_ISOLATED' });
    expect(adminPortalService.approveRequest('req-f2-01').code).toBe('INVALID_SESSION');

    mockSession({
      isAuthenticated: true,
      authMode: 'DEMO_ISOLATED',
      user: {
        id: '   ',
        identificador: 'x',
        nombre: '',
        correo: 'x@example.test',
        rol: 'ADMINISTRATIVO',
      },
    });
    expect(adminPortalService.approveRequest('req-f2-01').code).toBe('UNRESOLVABLE_ACTOR');

    mockSession({
      isAuthenticated: true,
      authMode: 'SUPABASE_AUTH',
      user: {
        id: 'adm-1',
        identificador: 'adm-1',
        nombre: 'Admin',
        correo: 'adm@example.test',
        rol: 'ADMINISTRATIVO',
      },
    });
    expect(adminPortalService.approveRequest('req-f2-01').code).toBe('INVALID_SESSION');
  });

  it('[F2-03] Rechaza operaciones administrativas y de catálogo con rol ALUMNO', () => {
    loginAsStudent();
    expect(adminPortalService.approveRequest('req-f2-01').code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.confirmEnrollment('req-f2-01').code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.rejectRequest('req-f2-01', 'Motivo administrativo').code).toBe('FORBIDDEN_ROLE');
    expect(activityService.createOrUpdateActivity({ nombre: 'Hack', idioma: 'Inglés', cupoMaximo: 10 }).code).toBe('FORBIDDEN_ROLE');
    expect(announcementService.createOrUpdateAnnouncement({ titulo: 'Hack Aviso', contenido: 'Contenido no autorizado' }).code).toBe('FORBIDDEN_ROLE');
  });

  it('[F2-04] Rechaza operaciones administrativas y de catálogo con rol DOCENTE', () => {
    loginAsTeacher();
    expect(adminPortalService.approveRequest('req-f2-01').code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.confirmEnrollment('req-f2-01').code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.cancelEnrollment('enr-03', 'Motivo docente no autorizado').code).toBe('FORBIDDEN_ROLE');
    expect(activityService.deleteActivity('celex-f2-01').code).toBe('FORBIDDEN_ROLE');
  });

  it('[F2-05] Rechaza operaciones administrativas no permitidas a COORDINADOR', () => {
    loginAsCoordinator();
    expect(adminPortalService.approveRequest('req-f2-01').code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.confirmEnrollment('req-f2-01').code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.rejectRequest('req-f2-01', 'Motivo de coordinación').code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.requestCorrection('req-f2-01', 'Observación indebida').code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.cancelEnrollment('enr-03', 'Cancelación indebida').code).toBe('FORBIDDEN_ROLE');
    // Pero COORDINADOR sí conserva su permiso académico legítimo de cursos
    const courseRes = activityService.createOrUpdateActivity({
      nombre: 'Curso Coordinación Válido',
      idioma: 'Inglés',
      cupoMaximo: 15,
      profesorId: 'prof-01',
    });
    expect(courseRes.success).toBe(true);
  });

  it('[F2-06] ADMIN sin permiso explícito no hereda automáticamente facultades administrativas ni académicas', () => {
    mockSession({
      isAuthenticated: true,
      authMode: 'DEMO_ISOLATED',
      user: {
        id: 'sys-admin-01',
        identificador: 'sysadmin',
        nombre: 'Administrador de Sistema',
        correo: 'sysadmin@example.test',
        rol: 'ADMIN',
      },
    });

    expect(ROLE_PERMISSION_MATRIX.ADMIN).not.toContain('REQUESTS_APPROVE');
    expect(ROLE_PERMISSION_MATRIX.ADMIN).not.toContain('ENROLLMENTS_CONFIRM');
    expect(ROLE_PERMISSION_MATRIX.ADMIN).not.toContain('COURSES_WRITE');

    expect(adminPortalService.approveRequest('req-f2-01').code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.confirmEnrollment('req-f2-01').code).toBe('FORBIDDEN_ROLE');
    expect(activityService.createOrUpdateActivity({ nombre: 'Curso Admin', idioma: 'Inglés', cupoMaximo: 10 }).code).toBe('FORBIDDEN_ROLE');
    // Sí conserva auditoría del sistema y solo opera con concesión explícita controlada
    expect(adminPortalService.getAuditLogs().success).toBe(true);
    const explicitGrantAuth = authorizeLocalOperation('REQUESTS_APPROVE', {
      explicitAdminGrants: ['REQUESTS_APPROVE'],
    });
    expect(explicitGrantAuth.ok).toBe(true);
  });

  it('[F2-07] ADMINISTRATIVO autorizado puede ejecutar el ciclo administrativo completo', () => {
    loginAsAdministrative();
    expect(adminPortalService.getAllRequests().success).toBe(true);
    expect(adminPortalService.getAllEnrollments().success).toBe(true);
    expect(adminPortalService.getAuditLogs().success).toBe(true);
    const approved = adminPortalService.approveRequest('req-f2-01');
    expect(approved.success).toBe(true);
    expect(approved.request?.estado).toBe('APROBADA');
  });

  it('[F2-08] Rechaza operaciones locales protegidas en modo SUPABASE_AUTH', () => {
    loginAsAdministrative();
    setAuthConfigInputOverrideForTests(SUPABASE_INPUT);
    expect(adminPortalService.approveRequest('req-f2-01').code).toBe('MODE_BLOCKED_SUPABASE_AUTH');
    expect(adminPortalService.confirmEnrollment('req-f2-01').code).toBe('MODE_BLOCKED_SUPABASE_AUTH');
    expect(activityService.createOrUpdateActivity({ nombre: 'Bloqueado', idioma: 'Inglés', cupoMaximo: 10 }).code).toBe('MODE_BLOCKED_SUPABASE_AUTH');
  });

  it('[F2-09] Rechaza operaciones ante CONFIG_ERROR (fail-closed)', () => {
    loginAsAdministrative();
    setAuthConfigInputOverrideForTests(CONFIG_ERROR_INPUT);
    expect(adminPortalService.approveRequest('req-f2-01').code).toBe('CONFIG_ERROR');
    expect(adminPortalService.confirmEnrollment('req-f2-01').code).toBe('CONFIG_ERROR');
    expect(announcementService.createOrUpdateAnnouncement({ titulo: 'Bloqueado', contenido: 'Bloqueado por config error' }).code).toBe('CONFIG_ERROR');
  });

  it('[F2-10] Conserva consultas públicas legítimas de oferta académica, avisos y lector de catálogos E-R2', () => {
    authService.logout('MANUAL');
    expect(activityService.getAllActivities().length).toBeGreaterThan(0);
    expect(activityService.getActiveActivities().length).toBeGreaterThan(0);
    expect(activityService.filterActivities({ language: 'Inglés' }).length).toBeGreaterThan(0);
    expect(announcementService.getAllAnnouncements().length).toBeGreaterThan(0);
    expect(announcementService.getActiveAnnouncements().length).toBeGreaterThan(0);
    const catalog = adminPortalService.getCatalogReader();
    expect(catalog.getLanguages().map((l) => l.nombre)).toHaveLength(6);
    expect(catalog.getLanguages().some((l) => String(l.nombre).toLowerCase().includes('chino'))).toBe(false);
  });

  // =========================================================================
  // F.2.3 — MÁQUINA DE ESTADOS DE SOLICITUDES (11 - 14)
  // =========================================================================

  it('[F2-11] Aprobación administrativa NO genera inscripción automáticamente', () => {
    loginAsAdministrative();
    const enrollmentsBefore = dbRepository.getEnrollments().length;
    const res = adminPortalService.approveRequest('req-f2-01');
    expect(res.success).toBe(true);
    expect(res.request?.estado).toBe('APROBADA');
    // F.2-R2 (OBS-22): la aprobación ya no genera validacionDocumentalDemo implícita; conserva las revisiones explícitas
    expect(res.request?.validacionDocumentalDemo).toBeUndefined();
    expect(res.request?.revisionDocumentalDemo?.alcance).toBe('DEMO_METADATOS_LOCALES_SIN_INSPECCION_FISICA');
    expect(res.request?.revisionComprobanteDemo?.alcance).toBe('DEMO_VALIDACION_NO_CONCILIACION_BANCARIA');
    expect(res.enrollment).toBeUndefined();
    expect(dbRepository.getEnrollments().length).toBe(enrollmentsBefore);
  });

  it('[F2-12] Aprobación administrativa NO consume cupo del curso/grupo', () => {
    loginAsAdministrative();
    const courseBefore = dbRepository.getActivityById('celex-f2-01')!;
    const occBefore = adminPortalService.getCourseOccupancy('celex-f2-01')!;
    const res = adminPortalService.approveRequest('req-f2-01');
    expect(res.success).toBe(true);
    const courseAfter = dbRepository.getActivityById('celex-f2-01')!;
    const occAfter = adminPortalService.getCourseOccupancy('celex-f2-01')!;
    expect(courseAfter.cupoOcupado).toBe(courseBefore.cupoOcupado);
    expect(occAfter.effectiveOccupancy).toBe(occBefore.effectiveOccupancy);
  });

  it('[F2-13] Rechaza transiciones inválidas de la máquina de estados', () => {
    loginAsAdministrative();
    dbRepository.createRequest(
      makeSyntheticRequest({ id: 'req-reg-01', folio: 'SISAE-CELEX-2026-REG01', estado: 'REGISTRADA' })
    );
    // No se puede aprobar directamente desde REGISTRADA sin iniciar revisión
    expect(adminPortalService.approveRequest('req-reg-01').code).toBe('INVALID_TRANSITION');
    // No se puede confirmar inscripción desde EN_REVISION sin aprobar antes
    expect(adminPortalService.confirmEnrollment('req-f2-01').code).toBe('INVALID_TRANSITION');
    // Rechazar req-f2-01 y luego intentar aprobar debe fallar
    expect(adminPortalService.rejectRequest('req-f2-01', 'Comprobante ilegible tras revisión').success).toBe(true);
    expect(adminPortalService.approveRequest('req-f2-01').code).toBe('INVALID_TRANSITION');
    expect(REQUEST_ALLOWED_TRANSITIONS.RECHAZADA).toEqual([]);
    expect(REQUEST_ALLOWED_TRANSITIONS.CANCELADA).toEqual([]);
  });

  it('[F2-14] Rechaza aprobación duplicada sin efectos secundarios', () => {
    loginAsAdministrative();
    expect(adminPortalService.approveRequest('req-f2-01').success).toBe(true);
    const snapAfterFirst = snapshotStore();
    const second = adminPortalService.approveRequest('req-f2-01');
    expect(second.success).toBe(false);
    expect(second.code).toBe('ALREADY_APPROVED');
    expect(snapshotStore()).toEqual(snapAfterFirst);
  });

  // =========================================================================
  // F.2.4 y F.2.5 — CONFIRMACIÓN SEGURA, CUPOS Y DUPLICIDAD (15 - 25)
  // =========================================================================

  it('[F2-15] Confirmación válida crea inscripción con snapshot histórico y sin QR externo', () => {
    loginAsAdministrative();
    expect(adminPortalService.approveRequest('req-f2-01').success).toBe(true);
    const confirmed = adminPortalService.confirmEnrollment('req-f2-01');
    expect(confirmed.success).toBe(true);
    expect(confirmed.request?.estado).toBe('INSCRITA');
    expect(confirmed.request?.inscripcionId).toBe(confirmed.enrollment?.id);
    expect(confirmed.enrollment?.estado).toBe('INSCRITO');
    expect(confirmed.enrollment?.qrCodeUrl).toBeUndefined();
    expect(confirmed.enrollment?.historicalSnapshot?.cursoNombre).toBe('Inglés Intermedio 2 (Grupo F2)');
    expect(confirmed.enrollment?.historicalSnapshot?.periodo).toBe('2026-2');
    expect(dbRepository.getActivityById('celex-f2-01')?.cupoOcupado).toBe(1);
  });

  it('[F2-16] Rechaza confirmación duplicada de la misma solicitud', () => {
    loginAsAdministrative();
    adminPortalService.approveRequest('req-f2-01');
    expect(adminPortalService.confirmEnrollment('req-f2-01').success).toBe(true);
    const snap = snapshotStore();
    const second = adminPortalService.confirmEnrollment('req-f2-01');
    expect(second.success).toBe(false);
    expect(second.code).toBe('ALREADY_CONFIRMED');
    expect(snapshotStore()).toEqual(snap);
  });

  it('[F2-17] Rechaza inscripción activa duplicada del mismo alumno en el mismo grupo', () => {
    loginAsAdministrative();
    adminPortalService.approveRequest('req-f2-01');
    expect(adminPortalService.confirmEnrollment('req-f2-01').success).toBe(true);

    // Crear una segunda solicitud previamente aprobada para verificar la barrera DUPLICATE_ACTIVE_ENROLLMENT en confirmEnrollment
    dbRepository.createRequest(
      makeSyntheticRequest({
        id: 'req-f2-dup',
        folio: 'SISAE-CELEX-2026-F2DUP1',
        estado: 'APROBADA',
      })
    );
    const dupRes = adminPortalService.confirmEnrollment('req-f2-dup');
    expect(dupRes.success).toBe(false);
    expect(dupRes.code).toBe('DUPLICATE_ACTIVE_ENROLLMENT');
  });

  it('[F2-18] Rechaza por CUPO_AGOTADO sin ocultar sobreocupación con Math.min', () => {
    loginAsAdministrative();
    dbRepository.saveActivity(makeSyntheticCourse({ id: 'celex-full', cupoMaximo: 1, cupoOcupado: 1 }));
    dbRepository.createRequest(
      makeSyntheticRequest({
        id: 'req-full',
        folio: 'SISAE-CELEX-2026-FULL01',
        cursoId: 'celex-full',
        estado: 'EN_REVISION',
      })
    );
    expect(adminPortalService.approveRequest('req-full').success).toBe(true);
    const before = snapshotStore();
    const res = adminPortalService.confirmEnrollment('req-full');
    expect(res.success).toBe(false);
    expect(res.code).toBe('CUPO_AGOTADO');
    expect(snapshotStore()).toEqual(before);
  });

  it('[F2-19] Confirma exactamente el último cupo disponible y rechaza el siguiente con CUPO_AGOTADO', () => {
    loginAsAdministrative();
    dbRepository.saveActivity(makeSyntheticCourse({ id: 'celex-last', cupoMaximo: 2, cupoOcupado: 1 }));
    dbRepository.saveStudent(
      makeSyntheticStudent({
        id: 'alu-f2-02',
        boleta: '2026609002',
        rfc: 'F2ST020202XX2',
        curp: 'F2ST020202HDFXX02',
        nombreCompleto: 'Carlos Segundo Sintético',
        correo: 'carlos.f2@example.test',
      })
    );
    dbRepository.createRequest(
      makeSyntheticRequest({
        id: 'req-last-1',
        folio: 'SISAE-CELEX-2026-LAST01',
        cursoId: 'celex-last',
        alumnoId: 'alu-f2-01',
        estado: 'EN_REVISION',
      })
    );
    dbRepository.createRequest(
      makeSyntheticRequest({
        id: 'req-last-2',
        folio: 'SISAE-CELEX-2026-LAST02',
        cursoId: 'celex-last',
        alumnoId: 'alu-f2-02',
        identificador: '2026609002',
        boleta: '2026609002',
        rfc: 'F2ST020202XX2',
        curp: 'F2ST020202HDFXX02',
        estado: 'EN_REVISION',
      })
    );

    adminPortalService.approveRequest('req-last-1');
    adminPortalService.approveRequest('req-last-2');

    const first = adminPortalService.confirmEnrollment('req-last-1');
    expect(first.success).toBe(true);
    expect(adminPortalService.getCourseOccupancy('celex-last')?.availableSlots).toBe(0);

    const overflow = adminPortalService.confirmEnrollment('req-last-2');
    expect(overflow.success).toBe(false);
    expect(overflow.code).toBe('CUPO_AGOTADO');
  });

  it('[F2-20] Rechaza confirmación sobre curso o grupo inactivo', () => {
    loginAsAdministrative();
    adminPortalService.approveRequest('req-f2-01');
    const course = dbRepository.getActivityById('celex-f2-01')!;
    dbRepository.saveActivity({ ...course, activa: false });
    const res = adminPortalService.confirmEnrollment('req-f2-01');
    expect(res.success).toBe(false);
    expect(res.code).toBe('COURSE_INACTIVE');
  });

  it('[F2-21] Rechaza confirmación cuando el alumno no es resoluble inequívocamente', () => {
    loginAsAdministrative();
    dbRepository.createRequest(
      makeSyntheticRequest({
        id: 'req-ghost',
        folio: 'SISAE-CELEX-2026-GHOST1',
        alumnoId: undefined,
        identificador: '9999999999',
        boleta: '9999999999',
        rfc: 'GHOST999999XX9',
        curp: 'GHOST999999HDFXX99',
        estado: 'EN_REVISION',
      })
    );
    adminPortalService.approveRequest('req-ghost');
    const res = adminPortalService.confirmEnrollment('req-ghost');
    expect(res.success).toBe(false);
    expect(res.code).toBe('UNRESOLVABLE_STUDENT');
  });

  it('[F2-22] Rechaza confirmación ante identidad ambigua de alumno (sin fusionar expedientes)', () => {
    loginAsAdministrative();
    dbRepository.saveStudent(
      makeSyntheticStudent({
        id: 'alu-amb-1',
        boleta: '2026777001',
        rfc: 'AMBG010101XX1',
        curp: 'AMBG010101HDFXX01',
      })
    );
    dbRepository.saveStudent(
      makeSyntheticStudent({
        id: 'alu-amb-2',
        boleta: '2026777002',
        rfc: 'AMBG010101XX1', // RFC compartido ambiguamente entre 2 expedientes distintos
        curp: 'AMBG020202HDFXX02',
      })
    );
    dbRepository.createRequest(
      makeSyntheticRequest({
        id: 'req-amb',
        folio: 'SISAE-CELEX-2026-AMB001',
        alumnoId: undefined,
        identificador: '2026777001',
        boleta: '2026777001',
        rfc: 'AMBG010101XX1',
        curp: undefined,
        estado: 'APROBADA',
      })
    );
    const res = adminPortalService.confirmEnrollment('req-amb');
    expect(res.success).toBe(false);
    expect(res.code).toBe('AMBIGUOUS_STUDENT_IDENTITY');
  });

  it('[F2-23] Utiliza Student.id interno estable como Enrollment.alumnoId (no boleta ni CURP)', () => {
    loginAsAdministrative();
    adminPortalService.approveRequest('req-f2-01');
    const confirmed = adminPortalService.confirmEnrollment('req-f2-01');
    expect(confirmed.success).toBe(true);
    expect(confirmed.enrollment?.alumnoId).toBe('alu-f2-01');
    expect(confirmed.enrollment?.alumnoId).not.toBe('2026609001');
    expect(confirmed.enrollment?.alumnoBoleta).toBe('2026609001');
  });

  it('[F2-24] Asigna profesorId y profesorNombre desde el docente real del grupo', () => {
    loginAsAdministrative();
    adminPortalService.approveRequest('req-f2-01');
    const confirmed = adminPortalService.confirmEnrollment('req-f2-01');
    expect(confirmed.success).toBe(true);
    expect(confirmed.enrollment?.profesorId).toBe('prof-01');
    expect(confirmed.enrollment?.profesorNombre).toBe('Mtro. Robert Vance Gallagher');
  });

  it('[F2-25] Rechaza confirmación de grupo sin docente válido o con docente inactivo', () => {
    loginAsAdministrative();
    dbRepository.saveActivity(makeSyntheticCourse({ id: 'celex-notchr', profesorId: '' }));
    dbRepository.createRequest(
      makeSyntheticRequest({
        id: 'req-notchr',
        folio: 'SISAE-CELEX-2026-NOTCHR',
        cursoId: 'celex-notchr',
        estado: 'EN_REVISION',
      })
    );
    adminPortalService.approveRequest('req-notchr');
    expect(adminPortalService.confirmEnrollment('req-notchr').code).toBe('INVALID_TEACHER_ASSIGNMENT');

    const inactiveTeacher: Teacher = {
      id: 'prof-inact-f2',
      nombreCompleto: 'Docente Inactivo F2',
      especialidad: 'Inglés',
      idiomas: ['Inglés'],
      certificaciones: 'TKT',
      correo: 'inactivo.f2@example.test',
      telefono: '5500000000',
      semblanza: 'Docente sintético inactivo',
      activo: false,
    };
    dbRepository.saveTeacher(inactiveTeacher);
    dbRepository.saveActivity(makeSyntheticCourse({ id: 'celex-inact-tchr', profesorId: 'prof-inact-f2' }));
    dbRepository.createRequest(
      makeSyntheticRequest({
        id: 'req-inact-tchr',
        folio: 'SISAE-CELEX-2026-INACT1',
        cursoId: 'celex-inact-tchr',
        estado: 'EN_REVISION',
      })
    );
    adminPortalService.approveRequest('req-inact-tchr');
    expect(adminPortalService.confirmEnrollment('req-inact-tchr').code).toBe('INVALID_TEACHER_ASSIGNMENT');
  });

  // =========================================================================
  // F.2.7 y VISIBILIDAD CRUZADA ENTRE PORTALES (26 - 30)
  // =========================================================================

  it('[F2-26] Inscripción nueva inicia explícitamente como SIN REGISTRO de asistencia (ni 0% real ni 100%)', () => {
    loginAsAdministrative();
    adminPortalService.approveRequest('req-f2-01');
    const confirmed = adminPortalService.confirmEnrollment('req-f2-01');
    expect(confirmed.success).toBe(true);
    const enr = confirmed.enrollment!;
    expect(enr.asistenciaEstado).toBe('SIN_REGISTRO');
    expect(enr.porcentajeAsistencia).not.toBe(100);
    const resolved = resolveEnrollmentAttendance(enr, []);
    expect(resolved.source).toBe('SIN_REGISTRO');
    expect(resolved.porcentaje).toBeNull();
    expect(resolved.displayLabel).toBe('Sin registro');
  });

  it('[F2-27] Inscripción recién confirmada es visible en las consultas del Portal Alumno', () => {
    loginAsAdministrative();
    adminPortalService.approveRequest('req-f2-01');
    const confirmed = adminPortalService.confirmEnrollment('req-f2-01');
    expect(confirmed.success).toBe(true);

    loginAsStudent('2026609001');
    const studentEnrollments = enrollmentService.getEnrollmentsForAuthenticatedStudent();
    expect(studentEnrollments.some((e) => e.id === confirmed.enrollment!.id)).toBe(true);
    const detail = enrollmentService.getStudentEnrollmentDetail(confirmed.enrollment!.id);
    expect(detail.authorized).toBe(true);
    expect(detail.detail?.enrollment.alumnoId).toBe('alu-f2-01');
  });

  it('[F2-28] Inscripción recién confirmada es visible en el Portal Docente asignado (prof-01)', () => {
    loginAsAdministrative();
    adminPortalService.approveRequest('req-f2-01');
    const confirmed = adminPortalService.confirmEnrollment('req-f2-01');
    expect(confirmed.success).toBe(true);

    loginAsTeacher('rvanceg@ipn.mx');
    const studentsRes = teacherPortalService.getGroupStudents('celex-f2-01');
    expect(studentsRes.ok).toBe(true);
    if (studentsRes.ok) {
      expect(studentsRes.data.some((r) => r.enrollment.id === confirmed.enrollment!.id)).toBe(true);
    }
  });

  it('[F2-29] Inscripción recién confirmada está excluida de un Docente NO asignado (prof-02)', () => {
    loginAsAdministrative();
    adminPortalService.approveRequest('req-f2-01');
    const confirmed = adminPortalService.confirmEnrollment('req-f2-01');
    expect(confirmed.success).toBe(true);

    loginAsTeacher('bmoralese@ipn.mx');
    const otherTeacherGroups = teacherPortalService.getGroups();
    expect(otherTeacherGroups.ok).toBe(true);
    if (otherTeacherGroups.ok) {
      const found = otherTeacherGroups.data.some((g) =>
        g.enrollments.some((e) => e.id === confirmed.enrollment!.id)
      );
      expect(found).toBe(false);
    }
    const deniedGroup = teacherPortalService.getGroupStudents('celex-f2-01');
    expect(deniedGroup.ok).toBe(false);
  });

  it('[F2-30] Confirmación actualiza ocupación y conteos en el Portal de Coordinación', () => {
    loginAsAdministrative();
    adminPortalService.approveRequest('req-f2-01');
    const confirmed = adminPortalService.confirmEnrollment('req-f2-01');
    expect(confirmed.success).toBe(true);

    loginAsCoordinator();
    const groupsRes = coordinationService.listGroups();
    expect(groupsRes.ok).toBe(true);
    if (groupsRes.ok) {
      const f2Group = groupsRes.data.find((g) => g.groupId === 'celex-f2-01');
      expect(f2Group).toBeDefined();
      expect(f2Group?.effectiveOccupancy).toBe(1);
      expect(f2Group?.activeEnrollments.some((e) => e.id === confirmed.enrollment!.id)).toBe(true);
    }
  });

  // =========================================================================
  // F.2.6 y F.2.8 — CANCELACIONES, CONSERVACIÓN HISTÓRICA Y AUDITORÍA (31 - 40)
  // =========================================================================

  it('[F2-31] Cancelación válida actualiza estado, motivo, actor real y auditoría', () => {
    loginAsAdministrative();
    adminPortalService.approveRequest('req-f2-01');
    const confirmed = adminPortalService.confirmEnrollment('req-f2-01');
    const cancelRes = adminPortalService.cancelEnrollment(
      confirmed.enrollment!.id,
      'Solicitud formal de baja de curso por cruce laboral.'
    );
    expect(cancelRes.success).toBe(true);
    expect(cancelRes.enrollment?.estado).toBe('CANCELADO');
    expect(cancelRes.enrollment?.motivoCancelacion).toContain('cruce laboral');
    expect(cancelRes.enrollment?.canceladoPorRol).toBe('ADMINISTRATIVO');
    expect(cancelRes.auditEntry?.estadoAnterior).toBe('INSCRITO');
    expect(cancelRes.auditEntry?.estadoPosterior).toBe('CANCELADO');
  });

  it('[F2-32] Rechaza cancelación duplicada sin volver a alterar estado ni cupo', () => {
    loginAsAdministrative();
    adminPortalService.approveRequest('req-f2-01');
    const confirmed = adminPortalService.confirmEnrollment('req-f2-01');
    expect(adminPortalService.cancelEnrollment(confirmed.enrollment!.id, 'Baja autorizada #1').success).toBe(true);
    const snap = snapshotStore();
    const second = adminPortalService.cancelEnrollment(confirmed.enrollment!.id, 'Baja duplicada #2');
    expect(second.success).toBe(false);
    expect(second.code).toBe('ALREADY_CANCELLED');
    expect(snapshotStore()).toEqual(snap);
  });

  it('[F2-33] Libera cupo exactamente una vez al cancelar una inscripción activa', () => {
    loginAsAdministrative();
    expect(dbRepository.getActivityById('celex-f2-01')?.cupoOcupado).toBe(0);
    adminPortalService.approveRequest('req-f2-01');
    const confirmed = adminPortalService.confirmEnrollment('req-f2-01');
    expect(dbRepository.getActivityById('celex-f2-01')?.cupoOcupado).toBe(1);

    expect(adminPortalService.cancelEnrollment(confirmed.enrollment!.id, 'Motivo de cancelación válido').success).toBe(true);
    expect(dbRepository.getActivityById('celex-f2-01')?.cupoOcupado).toBe(0);

    // Segundo intento no decrementa ni cambia nada
    expect(adminPortalService.cancelEnrollment(confirmed.enrollment!.id, 'Reintento inválido').success).toBe(false);
    expect(dbRepository.getActivityById('celex-f2-01')?.cupoOcupado).toBe(0);
  });

  it('[F2-34] Protege inscripciones ACREDITADO contra cancelación ordinaria', () => {
    loginAsAdministrative();
    const before = snapshotStore();
    const res = adminPortalService.cancelEnrollment('enr-02', 'Intento de cancelar acreditado');
    expect(res.success).toBe(false);
    expect(res.code).toBe('PROTECTED_HISTORICAL_RECORD');
    expect(dbRepository.getEnrollmentById('enr-02')?.estado).toBe('ACREDITADO');
    expect(snapshotStore()).toEqual(before);
  });

  it('[F2-35] Conserva intactos los datos históricos tras una cancelación (sin borrado físico)', () => {
    loginAsAdministrative();
    adminPortalService.approveRequest('req-f2-01');
    const confirmed = adminPortalService.confirmEnrollment('req-f2-01');
    const enrId = confirmed.enrollment!.id;

    expect(adminPortalService.cancelEnrollment(enrId, 'Baja administrativa con conservación histórica').success).toBe(true);

    const storedEnr = dbRepository.getEnrollmentById(enrId);
    const storedReq = dbRepository.getRequestById('req-f2-01');
    const storedStudent = dbRepository.getStudentById('alu-f2-01');
    expect(storedEnr).toBeDefined();
    expect(storedEnr?.historicalSnapshot?.cursoNombre).toBe('Inglés Intermedio 2 (Grupo F2)');
    expect(storedEnr?.referenciaBancariaValidada).toBe('BBVA-F2-900111');
    expect(storedReq).toBeDefined();
    expect(storedStudent).toBeDefined();
  });

  it('[F2-36] Bloquea el borrado físico peligroso de cursos con referencias activas o históricas', () => {
    loginAsCoordinator();
    // celex-f2-01 tiene una solicitud activa (req-f2-01) -> bloqueado
    const blockedActive = activityService.deleteActivity('celex-f2-01');
    expect(blockedActive.success).toBe(false);
    expect(blockedActive.code).toBe('PHYSICAL_DELETE_BLOCKED_ACTIVE_DEPENDENCIES');
    expect(dbRepository.getActivityById('celex-f2-01')).toBeDefined();

    // celex-ing-02 tiene inscripción histórica acreditada (enr-02) -> bloqueado
    const blockedHist = activityService.deleteActivity('celex-ing-02');
    expect(blockedHist.success).toBe(false);
    expect(dbRepository.getActivityById('celex-ing-02')).toBeDefined();

    // Curso sin referencias -> solo desactivación lógica (el registro sigue existiendo con activa=false)
    dbRepository.saveActivity(makeSyntheticCourse({ id: 'celex-unused-f2', nombre: 'Curso Sin Referencias' }));
    const logicalDeact = activityService.deleteActivity('celex-unused-f2');
    expect(logicalDeact.success).toBe(true);
    const afterDeact = dbRepository.getActivityById('celex-unused-f2');
    expect(afterDeact).toBeDefined();
    expect(afterDeact?.activa).toBe(false);
  });

  it('[F2-37] Registra auditoría operativa con actor y rol reales, sin IPs inventadas ni secretos', () => {
    loginAsAdministrative();
    const sessionUser = authService.getSession().user!;
    const approved = adminPortalService.approveRequest('req-f2-01');
    expect(approved.success).toBe(true);
    const log = approved.auditEntry!;
    expect(log.actorId).toBe(sessionUser.id);
    expect(log.rol).toBe('ADMINISTRATIVO');
    expect(log.usuario).toContain(sessionUser.nombre);
    expect(log.usuario).not.toBe('Coordinador UDI / CELEX');
    expect(log.ipOrigen).toBe('LOCAL_DEMO_SIN_IP');
    expect(log.ipOrigen).not.toMatch(/^\d{1,3}(\.\d{1,3}){3}$/);
    expect(log.entidad).toBe('PreRegistrationRequest');
    expect(log.entidadId).toBe('req-f2-01');
    expect(log.estadoAnterior).toBe('EN_REVISION');
    expect(log.estadoPosterior).toBe('APROBADA');
    expect(log.resultado).toBe('PERMITIDO');
    expect(JSON.stringify(log)).not.toContain('ventanilla123');
  });

  it('[F2-38] Exige motivo obligatorio para corrección, rechazo, cancelación de solicitud y cancelación de inscripción', () => {
    loginAsAdministrative();
    expect(adminPortalService.requestCorrection('req-f2-01', '   ').code).toBe('REASON_REQUIRED');
    expect(adminPortalService.rejectRequest('req-f2-01', 'abc').code).toBe('REASON_REQUIRED');
    expect(adminPortalService.cancelRequest('req-f2-01', '').code).toBe('REASON_REQUIRED');
    expect(adminPortalService.cancelEnrollment('enr-03', 'no').code).toBe('REASON_REQUIRED');
  });

  it('[F2-39] Garantiza ausencia total de modificaciones ante cualquier operación rechazada', () => {
    loginAsAdministrative();
    const snap = snapshotStore();
    expect(adminPortalService.confirmEnrollment('req-f2-01').success).toBe(false); // aún no aprobada
    expect(adminPortalService.rejectRequest('req-f2-01', '').success).toBe(false);
    expect(adminPortalService.cancelEnrollment('enr-02', 'Prohibido').success).toBe(false);
    expect(snapshotStore()).toEqual(snap);
  });

  it('[F2-40] Ante fallo de persistencia en almacenamiento no reporta éxito ficticio ni deja estado parcial', () => {
    loginAsAdministrative();
    expect(adminPortalService.approveRequest('req-f2-01').success).toBe(true);
    const snapBeforeConfirm = snapshotStore();

    // Forzar fallo al persistir la colección de inscripciones después de haber escrito actividades y solicitudes
    memoryStorage.failOnKey = 'sisae_celex_inscripciones_v3';
    const failedConfirm = adminPortalService.confirmEnrollment('req-f2-01');
    memoryStorage.failOnKey = null;

    expect(failedConfirm.success).toBe(false);
    expect(failedConfirm.code).toBe('PERSISTENCE_ERROR');
    // Rollback coherente restauró el estado previo exacto sin mutaciones parciales
    expect(snapshotStore()).toEqual(snapBeforeConfirm);
  });

  // =========================================================================
  // F.2.7 y REGRESIÓN HISTÓRICA / AISLAMIENTO (41 - 45)
  // =========================================================================

  it('[F2-41] Regresión preservada: calificación histórica 84, MT 80, FN 85 y CELEX_EVAL_2026_V1', () => {
    const enr02 = dbRepository.getEnrollmentById('enr-02');
    expect(enr02).toBeDefined();
    expect(enr02?.estado).toBe('ACREDITADO');
    expect(enr02?.evaluacion?.primerOrdinario).toBe(80);
    expect(enr02?.evaluacion?.segundoOrdinario).toBe(85);
    expect(enr02?.evaluacion?.calificacionFinal).toBe(84);
    expect(CELEX_DEFAULT_EVALUATION_SCHEMA.id).toBe('CELEX_EVAL_2026_V1');
    expect(CELEX_DEFAULT_EVALUATION_SCHEMA.passingScore).toBe(80);
  });

  it('[F2-42] Regresión preservada: Mateo Ortega Salinas MT 91, FN 86, final 88.5, Acreditado y publicación independiente', () => {
    ensureTeacherDemoFixtures();
    const mateoEnr = dbRepository
      .getEnrollments()
      .find((e) => e.alumnoNombre.toLowerCase().includes('mateo ortega'));
    expect(mateoEnr).toBeDefined();
    const mateoTeacher = dbRepository.getTeacherById(mateoEnr!.profesorId || '');
    expect(mateoTeacher).toBeDefined();

    loginAsTeacher(mateoTeacher!.correo);
    const evalRes = teacherPortalService.getEvaluationRows(mateoEnr!.actividadId);
    expect(evalRes.ok).toBe(true);
    if (evalRes.ok) {
      const mateo = evalRes.data.find((r) => r.enrollment.id === mateoEnr!.id);
      expect(mateo).toBeDefined();
      const draftMt = teacherPortalService.saveEvaluationDraft(mateo!.enrollment.id, 'MT', {
        mt_uso_idioma: 36,
        mt_recepcion_auditiva: 18,
        mt_recepcion_escrita: 18,
        mt_ti_actividades: 10,
        mt_writing: 9,
      });
      expect(draftMt.ok).toBe(true);
      const pubMt = teacherPortalService.publishEvaluation(mateo!.enrollment.id, 'MT');
      expect(pubMt.ok).toBe(true);

      const afterMt = dbRepository.getEnrollmentById(mateo!.enrollment.id)!;
      expect(afterMt.evaluacion?.mtPublished).toBe(true);
      expect(afterMt.evaluacion?.fnPublished).toBeFalsy();

      const draftFn = teacherPortalService.saveEvaluationDraft(mateo!.enrollment.id, 'FN', {
        fn_uso_idioma: 34,
        fn_recepcion_auditiva: 9,
        fn_proyecto_lectura: 9,
        fn_ti_escrita: 8,
        fn_ti_oral: 8,
        fn_ti_etapas_restantes: 18,
      });
      expect(draftFn.ok).toBe(true);
      const pubFn = teacherPortalService.publishEvaluation(mateo!.enrollment.id, 'FN');
      expect(pubFn.ok).toBe(true);

      const afterFn = dbRepository.getEnrollmentById(mateo!.enrollment.id)!;
      expect(afterFn.evaluacion?.primerOrdinario).toBe(91);
      expect(afterFn.evaluacion?.segundoOrdinario).toBe(86);
      expect(afterFn.evaluacion?.calificacionFinal).toBe(88.5);
      expect(afterFn.evaluacion?.acreditado).toBe(true);
      expect(afterFn.estado).toBe('ACREDITADO');
    }
  });

  it('[F2-43] Regresión preservada: Sin registro, 0% real, 100% real, 75% (2A/1R/1F) y cobertura independiente', () => {
    const sinReg = resolveEnrollmentAttendance(
      { estado: 'INSCRITO', porcentajeAsistencia: 0, asistenciaEstado: 'SIN_REGISTRO' },
      []
    );
    expect(sinReg.source).toBe('SIN_REGISTRO');
    expect(sinReg.porcentaje).toBeNull();
    expect(sinReg.displayLabel).toBe('Sin registro');

    const zeroReal = resolveEnrollmentAttendance(
      { estado: 'EN_CURSO', porcentajeAsistencia: 0, asistenciaEstado: 'CON_REGISTRO' },
      [{ estado: 'FALTA' }]
    );
    expect(zeroReal.source).toBe('REGISTRADA');
    expect(zeroReal.porcentaje).toBe(0);

    const hundredReal = resolveEnrollmentAttendance(
      { estado: 'EN_CURSO', porcentajeAsistencia: 100, asistenciaEstado: 'CON_REGISTRO' },
      [{ estado: 'ASISTENCIA' }, { estado: 'RETARDO' }]
    );
    expect(hundredReal.source).toBe('REGISTRADA');
    expect(hundredReal.porcentaje).toBe(100);

    const seventyFive = resolveEnrollmentAttendance(
      { estado: 'EN_CURSO', porcentajeAsistencia: 75, asistenciaEstado: 'CON_REGISTRO' },
      [
        { estado: 'ASISTENCIA' },
        { estado: 'ASISTENCIA' },
        { estado: 'RETARDO' },
        { estado: 'FALTA' },
      ]
    );
    expect(seventyFive.source).toBe('REGISTRADA');
    expect(seventyFive.porcentaje).toBe(75);

    const coverage = computeAttendanceCoverage(2, 5);
    expect(coverage.coveragePct).toBe(40);
  });

  it('[F2-44] Ausencia total de operaciones remotas durante todo el ciclo administrativo', () => {
    loginAsAdministrative();
    adminPortalService.approveRequest('req-f2-01');
    const confirmed = adminPortalService.confirmEnrollment('req-f2-01');
    expect(confirmed.success).toBe(true);
    adminPortalService.cancelEnrollment(confirmed.enrollment!.id, 'Verificación de aislamiento de red');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('[F2-45] Reconciliación explícita de contadores históricos vs inscripciones persistidas sin mutación masiva', () => {
    const seededCourse = dbRepository.getActivityById('celex-ing-03')!;
    const snapshot = computeCourseOccupancySnapshot(seededCourse, dbRepository.getEnrollments());
    expect(snapshot.storedCounter).toBe(17);
    expect(snapshot.effectiveOccupancy).toBe(17);
    expect(snapshot.hasHistoricalCounterDiscrepancy).toBe(true);
    expect(snapshot.historicalBaselineDelta).toBe(17 - snapshot.persistedActiveCount);
    expect(snapshot.availableSlots).toBe(seededCourse.cupoMaximo - 17);
  });
});
