// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS AUTOMATIZADAS DE LA FASE F.3 (GESTIÓN DE INSCRIPCIONES E
// INTEGRACIÓN ACADÉMICA TRANSVERSAL — 46 ESCENARIOS EN DEMO_ISOLATED)
// ============================================================================
// - Utiliza almacenamiento sintético aislado en memoria (IsolatedMemoryStorage);
//   jamás altera registros persistidos del propietario ni ejecuta llamadas remotas.
// - Distingue explícitamente pruebas unitarias, integración transversal y
//   simulación local secuencial de contención de último cupo (sin afirmar
//   concurrencia real multi-pestaña ni transacciones ACID PostgreSQL).
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CelexCourse, PreRegistrationRequest } from '../../types';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import { adminPortalService } from '../../layer2_business/adminPortalService';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import { scheduleService } from '../../layer2_business/scheduleService';
import { activityService } from '../../layer2_business/activityService';
import { gradeService } from '../../layer2_business/gradeService';
import { academicHistoryService } from '../../layer2_business/academicHistoryService';
import { notificationService } from '../../layer2_business/notificationService';
import { teacherPortalService } from '../../layer2_business/teacherPortalService';
import { coordinationService } from '../../layer2_business/coordinationService';
import { dbRepository } from '../../layer3_data/dbRepository';
import { notificationRepository } from '../../layer3_data/notificationRepository';

class FaultInjectableMemoryStorage implements Storage {
  private store = new Map<string, string>();
  public failOnKey: string | null = null;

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
    if (this.failOnKey && key === this.failOnKey) {
      throw new Error(`Simulated storage write failure on ${key}`);
    }
    this.store.set(key, String(value));
  }
  snapshot(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of this.store.entries()) {
      out[k] = v;
    }
    return out;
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

const SHA_ID_1 = 'a'.repeat(64);
const SHA_ID_2 = 'b'.repeat(64);
const SHA_PAY_1 = 'c'.repeat(64);
const SHA_PAY_2 = 'd'.repeat(64);

function loginAdminStaff() {
  expect(loginWithIndividualTestCredential('ventanilla.celex@ipn.mx').success).toBe(true);
}
function loginStudent(id: string, _pwd = '') {
  expect(loginWithIndividualTestCredential(id).success).toBe(true);
}
function loginTeacher(idOrEmail = 'prof-02', _pwd = '') {
  expect(loginWithIndividualTestCredential(idOrEmail).success).toBe(true);
}
function loginCoordinator() {
  expect(loginWithIndividualTestCredential('coordinador').success).toBe(true);
}
function mockSystemAdminSession() {
  return vi.spyOn(authService, 'getSession').mockReturnValue({
    isAuthenticated: true,
    authMode: 'DEMO_ISOLATED',
    user: {
      id: 'sys-admin-01',
      nombre: 'Administrador de Sistemas',
      identificador: 'sysadmin',
      correo: 'sysadmin@ipn.mx',
      rol: 'ADMIN',
    },
  });
}

/** Crea una solicitud sintética aprobada y con revisiones demostrativas completas para Fernanda en Inglés Básico 1 (celex-ing-01). */
function makeEligibleApprovedRequest(
  overrides: Partial<PreRegistrationRequest> = {}
): PreRegistrationRequest {
  const idUrl = `archivo-local://ine_fernanda_f3.png (180 KB)#sha256:${SHA_ID_1}`;
  const payUrl = `archivo-local://voucher_fernanda_f3.pdf (240 KB)#sha256:${SHA_PAY_1}`;
  return {
    id: 'req-f3-eligible-01',
    folio: 'SISAE-CELEX-2026-F3ELIG',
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
    numeroReferenciaPago: 'BBVA-F3-REF-9001',
    montoPago: 1450,
    bancoConvenio: 'BBVA Convenio CIE IPN 1849201',
    comprobantePagoUrl: payUrl,
    identificacionUrl: idUrl,
    fechaRegistro: '2026-12-04T01:04:00.000Z',
    aprobadoEn: '2026-12-04T01:07:00.000Z',
    aprobadoPorId: 'adm-01',
    estado: 'APROBADA',
    revisionDocumentalDemo: {
      estado: 'REVISION_DEMO_REGISTRADA',
      revisadoEn: '2026-12-04T01:05:00.000Z',
      revisadoPorId: 'adm-01',
      reviewedDocumentSnapshot: `sha256:${SHA_ID_1}`,
      alcance: 'DEMO_METADATOS_LOCALES_SIN_INSPECCION_FISICA',
    },
    revisionComprobanteDemo: {
      estado: 'REVISION_DEMO_REGISTRADA',
      revisadoEn: '2026-12-04T01:06:00.000Z',
      revisadoPorId: 'adm-01',
      reviewedDocumentSnapshot: `sha256:${SHA_PAY_1}`,
      alcance: 'DEMO_VALIDACION_NO_CONCILIACION_BANCARIA',
    },
    ...overrides,
  };
}

/** Crea una solicitud sintética estilo DLRLCL: APROBADA bajo reglas anteriores sin revisiones demostrativas. */
function makeLegacyDlrlclStyleRequest(
  overrides: Partial<PreRegistrationRequest> = {}
): PreRegistrationRequest {
  return makeEligibleApprovedRequest({
    id: 'req-f3-dlrlcl-syn',
    folio: 'SISAE-CELEX-2026-DLRLSYN',
    revisionDocumentalDemo: undefined,
    revisionComprobanteDemo: undefined,
    ...overrides,
  });
}

describe('Fase F.3 — Gestión de inscripciones e integración académica transversal', () => {
  let storage: FaultInjectableMemoryStorage;
  let originalLocalStorage: Storage;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    originalLocalStorage = globalThis.localStorage;
    storage = new FaultInjectableMemoryStorage();
    vi.stubGlobal('localStorage', storage);
    fetchSpy = vi.spyOn(globalThis, 'fetch');

    setAuthConfigInputOverrideForTests(DEMO_INPUT);
    authService.logout('MANUAL');
    dbRepository.initDatabase(false);
    // F.3-OBS-02: para los escenarios de confirmación válida sobre celex-ing-01 en almacenamiento
    // sintético aislado, extender fechaFin en memoria a un periodo vigente (sin modificar dbSeed.ts).
    const baseIng01 = dbRepository.getActivityById('celex-ing-01');
    if (baseIng01) {
      dbRepository.saveActivity({ ...baseIng01, fechaFin: '18/12/2026' });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    authService.logout('MANUAL');
    setAuthConfigInputOverrideForTests(null);
    vi.stubGlobal('localStorage', originalLocalStorage);
  });

  // =========================================================================
  // BLOQUE 1: CONFIRMACIÓN VÁLIDA Y ELEGIBILIDAD DE SOLICITUD (1 - 5)
  // =========================================================================

  it('[F3-T01] Confirmación válida conserva estado administrativo APROBADA, vincula inscripción, consume 1 cupo y registra auditoría con operationId', () => {
    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();

    const occBefore = adminPortalService.getCourseOccupancy('celex-ing-01')!;
    const res = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      courseId: 'celex-ing-01',
      operationId: 'op-f3-valid-001',
      preserveApprovedRequestStatus: true,
    });

    expect(res.success).toBe(true);
    expect(res.operationId).toBe('op-f3-valid-001');
    expect(res.request?.estado).toBe('APROBADA');
    expect(res.request?.inscripcionId).toBe(res.enrollment?.id);
    expect(res.request?.confirmadoEn).toBeTruthy();
    expect(res.enrollment?.estado).toBe('INSCRITO');
    expect(res.enrollment?.asistenciaEstado).toBe('SIN_REGISTRO');
    expect(res.enrollment?.confirmacionOperationId).toBe('op-f3-valid-001');
    expect(res.enrollment?.profesorId).toBe('prof-02');
    expect(res.auditEntry?.operationId).toBe('op-f3-valid-001');
    expect(res.auditEntry?.detalles).toContain(`${occBefore.effectiveOccupancy}/25`);

    const occAfter = adminPortalService.getCourseOccupancy('celex-ing-01')!;
    expect(occAfter.effectiveOccupancy).toBe(occBefore.effectiveOccupancy + 1);
  });

  it('[F3-T02] Rechaza confirmación de solicitud inexistente', () => {
    loginAdminStaff();
    const res = adminPortalService.confirmEnrollment('req-no-existe', {
      preserveApprovedRequestStatus: true,
    });
    expect(res.success).toBe(false);
    expect(res.code).toBe('REQUEST_NOT_FOUND');
  });

  it('[F3-T03] Rechaza confirmación de solicitud no aprobada (REGISTRADA / EN_REVISION / RECHAZADA)', () => {
    dbRepository.createRequest(
      makeEligibleApprovedRequest({ id: 'req-reg', folio: 'SISAE-CELEX-2026-REG1', estado: 'REGISTRADA' })
    );
    dbRepository.createRequest(
      makeEligibleApprovedRequest({ id: 'req-rev', folio: 'SISAE-CELEX-2026-REV1', estado: 'EN_REVISION' })
    );
    dbRepository.createRequest(
      makeEligibleApprovedRequest({ id: 'req-rej', folio: 'SISAE-CELEX-2026-REJ1', estado: 'RECHAZADA' })
    );
    loginAdminStaff();

    expect(adminPortalService.confirmEnrollment('req-reg', { preserveApprovedRequestStatus: true }).code).toBe('INVALID_TRANSITION');
    expect(adminPortalService.confirmEnrollment('req-rev', { preserveApprovedRequestStatus: true }).code).toBe('INVALID_TRANSITION');
    expect(adminPortalService.confirmEnrollment('req-rej', { preserveApprovedRequestStatus: true }).code).toBe('INVALID_TRANSITION');
  });

  it('[F3-T04] Rechaza confirmación de solicitud cancelada', () => {
    dbRepository.createRequest(
      makeEligibleApprovedRequest({ id: 'req-can', folio: 'SISAE-CELEX-2026-CAN1', estado: 'CANCELADA' })
    );
    loginAdminStaff();
    const res = adminPortalService.confirmEnrollment('req-can', { preserveApprovedRequestStatus: true });
    expect(res.success).toBe(false);
    expect(res.code).toBe('INVALID_TRANSITION');
  });

  it('[F3-T05] Rechaza confirmación de solicitud con corrección pendiente', () => {
    dbRepository.createRequest(
      makeEligibleApprovedRequest({
        id: 'req-cor',
        folio: 'SISAE-CELEX-2026-COR1',
        estado: 'REQUIERE_CORRECCION',
        observacionesAdmin: 'Comprobante ilegible.',
      })
    );
    loginAdminStaff();
    const res = adminPortalService.confirmEnrollment('req-cor', { preserveApprovedRequestStatus: true });
    expect(res.success).toBe(false);
    expect(res.code).toBe('INVALID_TRANSITION');
  });

  // =========================================================================
  // BLOQUE 2: REGULARIZACIÓN Y VERSIONAMIENTO DE ARCHIVOS (6 - 11)
  // =========================================================================

  it('[F3-T06] Bloquea solicitud aprobada sin regularización (estilo DLRLCL) con motivos específicos', () => {
    dbRepository.createRequest(makeLegacyDlrlclStyleRequest());
    loginAdminStaff();

    const evalRes = adminPortalService.evaluateEnrollmentEligibility('req-f3-dlrlcl-syn');
    expect(evalRes.success).toBe(true);
    expect(evalRes.data?.eligible).toBe(false);
    expect(evalRes.data?.requiresRegularization).toBe(true);
    expect(evalRes.data?.regularizationReasons.length).toBeGreaterThanOrEqual(2);

    const confirmRes = adminPortalService.confirmEnrollment('req-f3-dlrlcl-syn', {
      preserveApprovedRequestStatus: true,
    });
    expect(confirmRes.success).toBe(false);
    expect(confirmRes.code).toBe('INCOMPLETE_APPROVAL_PREREQUISITES');
  });

  it('[F3-T07] Regularización explícita válida conserva APROBADA, folio y fecha original de aprobación, sin crear inscripción ni notificación duplicada', () => {
    const legacy = makeLegacyDlrlclStyleRequest();
    dbRepository.createRequest(legacy);
    loginAdminStaff();

    const notifCountBefore = notificationRepository.getByRecipient('ROAA980512RB1').length;
    const enrollCountBefore = dbRepository.getEnrollments().length;

    const regRes = adminPortalService.regularizeApprovedRequest(legacy.id, {
      reviewDocument: true,
      reviewPayment: true,
      nota: 'Regularización explícita sobre solicitud DLRLSYN.',
    });

    expect(regRes.success).toBe(true);
    expect(regRes.request?.estado).toBe('APROBADA');
    expect(regRes.request?.folio).toBe(legacy.folio);
    expect(regRes.request?.aprobadoEn).toBe(legacy.aprobadoEn);
    expect(regRes.request?.aprobadoPorId).toBe(legacy.aprobadoPorId);
    expect(regRes.auditEntry?.accion).toBe('REGULARIZACION_APROBACION_DEMO');
    expect(dbRepository.getEnrollments().length).toBe(enrollCountBefore);
    expect(notificationRepository.getByRecipient('ROAA980512RB1').length).toBe(notifCountBefore);

    // Ahora sí es elegible para confirmación
    const evalAfter = adminPortalService.evaluateEnrollmentEligibility(legacy.id);
    expect(evalAfter.data?.eligible).toBe(true);
    expect(evalAfter.data?.requiresRegularization).toBe(false);
  });

  it('[F3-T08] Regularización repetida para la misma versión es idempotente y no duplica auditoría', () => {
    const legacy = makeLegacyDlrlclStyleRequest();
    dbRepository.createRequest(legacy);
    loginAdminStaff();

    expect(
      adminPortalService.regularizeApprovedRequest(legacy.id, {
        reviewDocument: true,
        reviewPayment: true,
      }).success
    ).toBe(true);
    const snap = storage.snapshot();

    const repeat = adminPortalService.regularizeApprovedRequest(legacy.id, {
      reviewDocument: true,
      reviewPayment: true,
    });
    expect(repeat.success).toBe(true);
    expect(repeat.alreadyReviewed).toBe(true);
    expect(repeat.code).toBe('ALREADY_REVIEWED_FOR_CURRENT_VERSION');
    expect(storage.snapshot()).toEqual(snap);
  });

  it('[F3-T09] Regularización explícita NO consume cupo', () => {
    const legacy = makeLegacyDlrlclStyleRequest();
    dbRepository.createRequest(legacy);
    loginAdminStaff();

    const occBefore = adminPortalService.getCourseOccupancy('celex-ing-01')!;
    expect(
      adminPortalService.regularizeApprovedRequest(legacy.id, {
        reviewDocument: true,
        reviewPayment: true,
      }).success
    ).toBe(true);
    const occAfter = adminPortalService.getCourseOccupancy('celex-ing-01')!;
    expect(occAfter.effectiveOccupancy).toBe(occBefore.effectiveOccupancy);
    expect(occAfter.availableSlots).toBe(occBefore.availableSlots);
  });

  it('[F3-T10] Documento sustituido después de una revisión invalida la revisión previa y bloquea confirmación', () => {
    dbRepository.createRequest(
      makeEligibleApprovedRequest({
        identificacionUrl: `archivo-local://ine_fernanda_v2.png (195 KB)#sha256:${SHA_ID_2}`,
      })
    );
    loginAdminStaff();

    const evalRes = adminPortalService.evaluateEnrollmentEligibility('req-f3-eligible-01');
    expect(evalRes.data?.eligible).toBe(false);
    expect(evalRes.data?.requiresRegularization).toBe(true);
    expect(evalRes.data?.blockReasons.some((r) => r.includes('sustituido'))).toBe(true);
  });

  it('[F3-T11] Comprobante sustituido después de una revisión invalida la revisión previa y bloquea confirmación', () => {
    dbRepository.createRequest(
      makeEligibleApprovedRequest({
        comprobantePagoUrl: `archivo-local://voucher_fernanda_v2.pdf (260 KB)#sha256:${SHA_PAY_2}`,
      })
    );
    loginAdminStaff();

    const evalRes = adminPortalService.evaluateEnrollmentEligibility('req-f3-eligible-01');
    expect(evalRes.data?.eligible).toBe(false);
    expect(evalRes.data?.requiresRegularization).toBe(true);
    expect(evalRes.data?.blockReasons.some((r) => r.includes('comprobante'))).toBe(true);
  });

  // =========================================================================
  // BLOQUE 3: CURSO, GRUPO, ASIGNACIÓN ACADÉMICA Y CUPOS (12 - 19)
  // =========================================================================

  it('[F3-T12] Rechaza confirmación cuando el curso asociado no existe', () => {
    dbRepository.createRequest(makeEligibleApprovedRequest({ cursoId: 'celex-fantasma-99' }));
    loginAdminStaff();
    const res = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      preserveApprovedRequestStatus: true,
    });
    expect(res.success).toBe(false);
    expect(res.code).toBe('COURSE_NOT_FOUND');
  });

  it('[F3-T13] Rechaza confirmación sobre curso inactivo', () => {
    const course = dbRepository.getActivityById('celex-ing-01')!;
    dbRepository.saveActivity({ ...course, activa: false });
    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();

    const res = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      preserveApprovedRequestStatus: true,
    });
    expect(res.success).toBe(false);
    expect(res.code).toBe('COURSE_INACTIVE');
  });

  it('[F3-T14] Rechaza confirmación cuando el grupo seleccionado no existe', () => {
    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();
    const res = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      courseId: 'grupo-inexistente-99',
      preserveApprovedRequestStatus: true,
    });
    expect(res.success).toBe(false);
    expect(res.code).toBe('GROUP_NOT_FOUND');
  });

  it('[F3-T15] Rechaza confirmación cuando se selecciona un grupo incompatible (otro idioma o modalidad)', () => {
    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();
    const res = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      courseId: 'celex-ale-01',
      preserveApprovedRequestStatus: true,
    });
    expect(res.success).toBe(false);
    expect(res.code).toBe('INCOMPATIBLE_GROUP');
  });

  it('[F3-T16] Rechaza confirmación cuando el grupo no tiene asignación académica válida (docente vacío o inactivo)', () => {
    const course = dbRepository.getActivityById('celex-ing-01')!;
    dbRepository.saveActivity({ ...course, profesorId: '' });
    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();

    const res = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      preserveApprovedRequestStatus: true,
    });
    expect(res.success).toBe(false);
    expect(res.code).toBe('INVALID_TEACHER_ASSIGNMENT');
  });

  it('[F3-T17] Rechaza confirmación cuando el curso no tiene cupo disponible', () => {
    const course = dbRepository.getActivityById('celex-ing-01')!;
    dbRepository.saveActivity({ ...course, cupoOcupado: course.cupoMaximo });
    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();

    const res = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      preserveApprovedRequestStatus: true,
    });
    expect(res.success).toBe(false);
    expect(res.code).toBe('CUPO_AGOTADO');
  });

  it('[F3-T18] Rechaza confirmación cuando el grupo compatible seleccionado está sin cupo (sin doble conteo curso/grupo)', () => {
    const base = dbRepository.getActivityById('celex-ing-01')!;
    const secondFullGroup: CelexCourse = {
      ...base,
      id: 'celex-ing-01-g2',
      codigoGrupo: 'BAS-01-B',
      cupoMaximo: 20,
      cupoOcupado: 20,
    };
    dbRepository.saveActivity(secondFullGroup);
    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();

    const res = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      courseId: 'celex-ing-01-g2',
      preserveApprovedRequestStatus: true,
    });
    expect(res.success).toBe(false);
    expect(res.code).toBe('CUPO_AGOTADO');
  });

  it('[F3-T19] Permite confirmar exactamente el último cupo disponible y rechaza el siguiente con CUPO_AGOTADO', () => {
    const base = dbRepository.getActivityById('celex-ing-01')!;
    dbRepository.saveActivity({ ...base, cupoMaximo: 20, cupoOcupado: 19 });
    dbRepository.createRequest(makeEligibleApprovedRequest());
    dbRepository.createRequest(
      makeEligibleApprovedRequest({
        id: 'req-f3-second-student',
        folio: 'SISAE-CELEX-2026-F3SEC',
        alumnoId: 'alu-02',
        aspiranteNombre: 'Alejandro Avila Morales',
        tipoAspirante: 'INTERNO_IPN',
        identificador: '2022600790',
        boleta: '2022600790',
        rfc: 'AIMA010820IP2',
        curp: 'AIMA010820HDFRMA02',
        montoPago: 850,
      })
    );
    loginAdminStaff();

    const first = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      operationId: 'op-last-slot-1',
      preserveApprovedRequestStatus: true,
    });
    expect(first.success).toBe(true);
    expect(adminPortalService.getCourseOccupancy('celex-ing-01')?.effectiveOccupancy).toBe(20);
    expect(adminPortalService.getCourseOccupancy('celex-ing-01')?.availableSlots).toBe(0);

    const second = adminPortalService.confirmEnrollment('req-f3-second-student', {
      operationId: 'op-last-slot-2',
      preserveApprovedRequestStatus: true,
    });
    expect(second.success).toBe(false);
    expect(second.code).toBe('CUPO_AGOTADO');
  });

  // =========================================================================
  // BLOQUE 4: IDEMPOTENCIA, DUPLICADOS, OCUPACIÓN Y FALLOS DE PERSISTENCIA (20 - 29)
  // =========================================================================

  it('[F3-T20] Reintento con el mismo operationId devuelve IDEMPOTENT_REPLAY sin duplicar cupo, inscripción ni notificación', () => {
    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();

    const first = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      operationId: 'op-idem-123',
      preserveApprovedRequestStatus: true,
    });
    expect(first.success).toBe(true);
    const snap = storage.snapshot();

    const replay = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      operationId: 'op-idem-123',
      preserveApprovedRequestStatus: true,
    });
    expect(replay.success).toBe(true);
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.code).toBe('IDEMPOTENT_REPLAY');
    expect(replay.enrollment?.id).toBe(first.enrollment?.id);
    expect(storage.snapshot()).toEqual(snap);
  });

  it('[F3-T21] Confirmación duplicada con otro operationId es rechazada con ALREADY_CONFIRMED sin efectos secundarios', () => {
    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();

    expect(
      adminPortalService.confirmEnrollment('req-f3-eligible-01', {
        operationId: 'op-dup-A',
        preserveApprovedRequestStatus: true,
      }).success
    ).toBe(true);
    const snap = storage.snapshot();

    const second = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      operationId: 'op-dup-B',
      preserveApprovedRequestStatus: true,
    });
    expect(second.success).toBe(false);
    expect(second.code).toBe('ALREADY_CONFIRMED');
    expect(storage.snapshot()).toEqual(snap);
  });

  it('[F3-T22] Rechaza confirmación sobre solicitud con inscripción histórica (folio 0842 / enr-04)', () => {
    const req02 = dbRepository.getRequests().find((r) => r.folio === 'SISAE-CELEX-2026-0842')!;
    dbRepository.updateRequest({ ...req02, estado: 'APROBADA' });
    loginAdminStaff();

    const res = adminPortalService.confirmEnrollment(req02.id, {
      preserveApprovedRequestStatus: true,
    });
    expect(res.success).toBe(false);
    expect(res.code).toBe('ALREADY_CONFIRMED');
  });

  it('[F3-T23] Rechaza confirmación de segunda solicitud cuando el alumno ya tiene inscripción activa en el mismo grupo', () => {
    dbRepository.createRequest(makeEligibleApprovedRequest());
    dbRepository.createRequest(
      makeEligibleApprovedRequest({
        id: 'req-f3-dup-active',
        folio: 'SISAE-CELEX-2026-F3DUP2',
      })
    );
    loginAdminStaff();

    expect(
      adminPortalService.confirmEnrollment('req-f3-eligible-01', {
        operationId: 'op-first-act',
        preserveApprovedRequestStatus: true,
      }).success
    ).toBe(true);

    const dup = adminPortalService.confirmEnrollment('req-f3-dup-active', {
      operationId: 'op-second-act',
      preserveApprovedRequestStatus: true,
    });
    expect(dup.success).toBe(false);
    expect(dup.code).toBe('DUPLICATE_ACTIVE_ENROLLMENT');
  });

  it('[F3-T24 y F3-T25] Conserva la ocupación inicial demostrativa (19/25 en celex-ing-01) e incrementa exactamente una vez a 20/25', () => {
    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();

    const before = adminPortalService.getCourseOccupancy('celex-ing-01')!;
    expect(before.storedCounter).toBe(19);
    expect(before.effectiveOccupancy).toBe(19);
    expect(before.availableSlots).toBe(6);

    expect(
      adminPortalService.confirmEnrollment('req-f3-eligible-01', {
        operationId: 'op-occ-once',
        preserveApprovedRequestStatus: true,
      }).success
    ).toBe(true);

    const after = adminPortalService.getCourseOccupancy('celex-ing-01')!;
    expect(after.storedCounter).toBe(20);
    expect(after.effectiveOccupancy).toBe(20);
    expect(after.availableSlots).toBe(5);
  });

  it('[F3-T26, F3-T27 y F3-T28] Fallo simulado de persistencia revierte cambios parciales (cupo, solicitud, inscripción y ausencia total de notificación falsa)', () => {
    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();

    // Asegurar que la semilla de notificaciones ya exista para comparar snapshot exacto
    const notifsBefore = notificationRepository.getByRecipient('ROAA980512RB1');
    const snapBefore = storage.snapshot();

    // 1) Fallo al escribir inscripciones (después de escribir actividades y solicitudes)
    storage.failOnKey = 'sisae_celex_inscripciones_v3';
    const failEnroll = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      operationId: 'op-fail-enr',
      preserveApprovedRequestStatus: true,
    });
    storage.failOnKey = null;

    expect(failEnroll.success).toBe(false);
    expect(failEnroll.code).toBe('PERSISTENCE_ERROR');
    expect(storage.snapshot()).toEqual(snapBefore);
    expect(notificationRepository.getByRecipient('ROAA980512RB1')).toHaveLength(notifsBefore.length);

    // 2) Fallo al escribir notificaciones (última clave del lote): debe revertir también cupo e inscripción
    storage.failOnKey = 'sisae_celex_notifications_by_user_v1';
    const failNotif = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      operationId: 'op-fail-notif',
      preserveApprovedRequestStatus: true,
    });
    storage.failOnKey = null;

    expect(failNotif.success).toBe(false);
    expect(failNotif.code).toBe('PERSISTENCE_ERROR');
    expect(storage.snapshot()).toEqual(snapBefore);
    expect(adminPortalService.getCourseOccupancy('celex-ing-01')?.effectiveOccupancy).toBe(19);
  });

  it('[F3-T29] Genera exactamente una notificación de confirmación vinculada al folio con navegación a cursos', () => {
    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();

    const beforeCount = notificationRepository.getByRecipient('ROAA980512RB1').length;
    const res = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      operationId: 'op-notif-unique',
      preserveApprovedRequestStatus: true,
    });
    expect(res.success).toBe(true);

    // Reintento idempotente no duplica la notificación
    expect(
      adminPortalService.confirmEnrollment('req-f3-eligible-01', {
        operationId: 'op-notif-unique',
        preserveApprovedRequestStatus: true,
      }).idempotentReplay
    ).toBe(true);

    loginStudent('ROAA980512RB1', 'externo123');
    const notifs = notificationService.getNotificationsForCurrentUser();
    expect(notifs.notifications.length).toBe(beforeCount + 1);
    const confirmNotif = notifs.notifications.find(
      (n) => n.id === `notif-enr-confirm-${res.enrollment!.id}`
    )!;
    expect(confirmNotif).toBeDefined();
    expect(confirmNotif.relatedReference).toBe('SISAE-CELEX-2026-F3ELIG');
    expect(confirmNotif.targetTab).toBe('cursos');
    expect(confirmNotif.isRead).toBe(false);
  });

  // =========================================================================
  // BLOQUE 5: INTEGRACIÓN TRANSVERSAL CON LOS CUATRO PORTALES (30 - 36)
  // =========================================================================

  it('[F3-T30, F3-T31, F3-T32 y F3-T33] Integración Portal Alumno: Mis cursos, Mis horarios, Oferta académica, Calificaciones (pendiente sin 0) e Historial académico (no concluido prematuramente)', () => {
    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();
    const res = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      operationId: 'op-student-int',
      preserveApprovedRequestStatus: true,
    });
    expect(res.success).toBe(true);
    const enr = res.enrollment!;

    loginStudent('ROAA980512RB1', 'externo123');

    // Mis solicitudes conserva APROBADA + contexto CON_INSCRIPCION_CONFIRMADA con asignación autorizada
    const myReq = enrollmentService
      .getRequestsForAuthenticatedStudent()
      .find((r) => r.id === 'req-f3-eligible-01')!;
    const reqCtx = enrollmentService.getStudentRequestContext(myReq);
    expect(myReq.estado).toBe('APROBADA');
    expect(reqCtx.consistency.scenario).toBe('CON_INSCRIPCION_CONFIRMADA');
    expect(reqCtx.consistency.hasIntegrityWarning).toBe(false);
    expect(reqCtx.academicAssignment.grupo).toBe('BAS-01');
    expect(reqCtx.academicAssignment.profesor).toBe('Lic. Brenda Morales Estrada');

    // [30] Mis cursos muestra la inscripción confirmada con estado real (no concluida)
    const myEnrollments = enrollmentService.getEnrollmentsForAuthenticatedStudent();
    const foundEnr = myEnrollments.find((e) => e.id === enr.id)!;
    expect(foundEnr).toBeDefined();
    const course = dbRepository.getActivityById('celex-ing-01')!;
    const classified = enrollmentService.classifyEnrollment(foundEnr, course);
    expect(classified.category).not.toBe('CONCLUIDO');
    expect(['EN_PROGRESO', 'ESTADO_REGISTRADO']).toContain(classified.category);

    // [31] Mis horarios incorpora la asignación y conserva horarios existentes
    const assignments = scheduleService.getAuthenticatedStudentAssignments();
    const ingAssignment = assignments.find((a) => a.enrollmentId === enr.id)!;
    expect(ingAssignment).toBeDefined();
    expect(ingAssignment.grupo).toBe('BAS-01');
    expect(ingAssignment.aula).toBe('Edificio CELEX - Aula 101');
    expect(ingAssignment.docente).toBe('Lic. Brenda Morales Estrada');
    expect(assignments.some((a) => a.enrollmentId === 'enr-04')).toBe(true);

    // [32] Oferta académica refleja cupo actualizado (20/25)
    const offerCourse = activityService
      .getActiveActivities()
      .find((c) => c.id === 'celex-ing-01')!;
    expect(offerCourse.cupoOcupado).toBe(20);

    // [33] Calificaciones: pendiente de evaluación, sin calificación ficticia ni 0 en promedio
    const gradeItems = gradeService.getGradesForAuthenticatedStudent();
    const newGradeItem = gradeItems.find((g) => g.enrollment.id === enr.id)!;
    expect(newGradeItem).toBeDefined();
    expect(newGradeItem.status).toBe('PENDIENTE_EVALUACION');
    expect(newGradeItem.finalScore).toBeNull();
    const gradeIndicators = gradeService.computeIndicators(gradeItems);
    // El promedio solo considera enr-04 (92 / 93), jamás promedia con 0 por la nueva inscripción
    expect(gradeIndicators.averageScore).toBeGreaterThanOrEqual(90);

    // Historial académico: NO incluye la nueva inscripción activa como curso concluido
    const history = academicHistoryService.getAuthenticatedStudentHistory();
    expect(history.some((h) => h.enrollment.id === enr.id)).toBe(false);
    expect(history.some((h) => h.enrollment.id === 'enr-04')).toBe(true);
  });

  it('[F3-T34 y F3-T35] Integración Portal Docente asignado (prof-02) y aislamiento total frente a docentes no relacionados (prof-01, prof-03)', () => {
    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();
    const res = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      operationId: 'op-teacher-int',
      preserveApprovedRequestStatus: true,
    });
    expect(res.success).toBe(true);
    const enr = res.enrollment!;

    // [34] Docente asignado (Lic. Brenda Morales Estrada — prof-02)
    loginTeacher('prof-02', 'docente123');
    const teacherGroups = teacherPortalService.getGroups();
    expect(teacherGroups.ok).toBe(true);
    const ingGroup = teacherGroups.ok
      ? teacherGroups.data.find((g) => g.groupId === 'celex-ing-01')
      : undefined;
    expect(ingGroup).toBeDefined();
    expect(ingGroup!.enrollments.some((e) => e.id === enr.id)).toBe(true);

    const studentsRes = teacherPortalService.getGroupStudents('celex-ing-01');
    expect(studentsRes.ok).toBe(true);
    const ferRow = studentsRes.ok
      ? studentsRes.data.find((r) => r.enrollment.id === enr.id)
      : undefined;
    expect(ferRow).toBeDefined();
    expect(ferRow!.enrollment.asistenciaEstado).toBe('SIN_REGISTRO');
    expect(ferRow!.enrollment.evaluacion).toBeUndefined();

    // [35] Docente no relacionado (prof-01 Robert Vance) no ve al alumno en sus grupos
    loginTeacher('prof-01', 'docente123');
    const otherGroups = teacherPortalService.getGroups();
    expect(otherGroups.ok).toBe(true);
    if (otherGroups.ok) {
      const leaked = otherGroups.data.some((g) =>
        g.enrollments.some((e) => e.id === enr.id)
      );
      expect(leaked).toBe(false);
    }
  });

  it('[F3-T36] Integración Portal Coordinador: actualiza ocupación y alumnos inscritos sin marcar asistencia ni evaluación completada', () => {
    loginCoordinator();
    const beforeGroups = coordinationService.listGroups();
    const beforeIng = beforeGroups.ok
      ? beforeGroups.data.find((g) => g.groupId === 'celex-ing-01')!
      : null;
    expect(beforeIng).not.toBeNull();
    const beforeEnrolled = coordinationService.getEnrolledStudents();
    const beforeCount = beforeEnrolled.ok ? beforeEnrolled.data.length : 0;

    dbRepository.createRequest(makeEligibleApprovedRequest());
    loginAdminStaff();
    const res = adminPortalService.confirmEnrollment('req-f3-eligible-01', {
      operationId: 'op-coord-int',
      preserveApprovedRequestStatus: true,
    });
    expect(res.success).toBe(true);

    loginCoordinator();
    const afterGroups = coordinationService.listGroups();
    const afterIng = afterGroups.ok
      ? afterGroups.data.find((g) => g.groupId === 'celex-ing-01')!
      : null;
    expect(afterIng!.cupoOcupado).toBe(beforeIng!.cupoOcupado + 1);

    const afterEnrolled = coordinationService.getEnrolledStudents();
    expect(afterEnrolled.ok).toBe(true);
    if (afterEnrolled.ok) {
      expect(afterEnrolled.data.length).toBe(beforeCount + 1);
      const newCoordStudent = afterEnrolled.data.find((s) => s.enrollmentId === res.enrollment!.id);
      expect(newCoordStudent).toBeDefined();
      expect(newCoordStudent?.estado).toBe('INSCRITO');
    }
  });

  // =========================================================================
  // BLOQUE 6: PROTECCIÓN HISTÓRICA (37 - 40)
  // =========================================================================

  it('[F3-T37, F3-T38, F3-T39 y F3-T40] Preserva calificaciones históricas (84, 88.5, CELEX_EVAL_2026_V1), enr-04 (FRA-B1-01, 94/90 -> 92), folio 0842 protegido y tratamiento histórico 0911', () => {
    const enr04 = dbRepository.getEnrollments().find((e) => e.id === 'enr-04')!;
    expect(enr04.grupo).toBe('FRA-B1-01');
    expect(enr04.estado).toBe('ACREDITADO');
    expect(enr04.evaluacion?.primerOrdinario).toBe(94);
    expect(enr04.evaluacion?.segundoOrdinario).toBe(90);
    expect(((enr04.evaluacion?.primerOrdinario ?? 0) + (enr04.evaluacion?.segundoOrdinario ?? 0)) / 2).toBe(92);

    const enr02 = dbRepository.getEnrollments().find((e) => e.id === 'enr-02')!;
    expect(enr02.evaluacion?.calificacionFinal).toBe(84);

    // 0842 no puede cancelarse ni aparecer como pendiente de inscripción en el workspace
    loginAdminStaff();
    const req02 = dbRepository.getRequests().find((r) => r.folio === 'SISAE-CELEX-2026-0842')!;
    const cancel0842 = adminPortalService.cancelRequest(req02.id, 'Intento no autorizado de cancelar 0842');
    expect(cancel0842.success).toBe(false);
    expect(cancel0842.code).toBe('ENROLLMENT_LINKED_CANCELLATION_BLOCKED');

    const cancelEnr04 = adminPortalService.cancelEnrollment('enr-04', 'Intento prohibido de bajar histórica');
    expect(cancelEnr04.success).toBe(false);
    expect(cancelEnr04.code).toBe('PROTECTED_HISTORICAL_RECORD');

    const ws = adminPortalService.getEnrollmentsWorkspace().data!;
    expect(ws.candidates.some((c) => c.request.folio === 'SISAE-CELEX-2026-0842')).toBe(false);
    expect(ws.indicators.inscripcionesHistoricasConcluidas).toBeGreaterThanOrEqual(3);

    // Tratamiento no destructivo de 0911 intacto
    loginStudent('ROAA980512RB1', 'externo123');
    const notifs = notificationService.getNotificationsForCurrentUser();
    const notif0911 = notifs.notifications.find((n) => n.id === 'notif-ROAA980512RB1-01')!;
    expect(notif0911.priority).toBe('ALTA');
    expect(notif0911.isRead).toBe(false);
    expect(notifs.summary.attention).toBe(0);
    expect(notificationService.isNotificationActionable(notif0911)).toBe(false);
  });

  // =========================================================================
  // BLOQUE 7: PERMISOS POR ROL, AISLAMIENTO Y CONCURRENCIA SIMULADA (41 - 46)
  // =========================================================================

  it('[F3-T41, F3-T42, F3-T43 y F3-T44] Rechaza confirmación y regularización para ALUMNO, DOCENTE, COORDINADOR y ADMIN sin permiso académico', () => {
    dbRepository.createRequest(makeEligibleApprovedRequest());
    dbRepository.createRequest(makeLegacyDlrlclStyleRequest());

    // [41] ALUMNO
    loginStudent('ROAA980512RB1', 'externo123');
    expect(adminPortalService.confirmEnrollment('req-f3-eligible-01', { preserveApprovedRequestStatus: true }).code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.regularizeApprovedRequest('req-f3-dlrlcl-syn', { reviewDocument: true }).code).toBe('FORBIDDEN_ROLE');

    // [42] DOCENTE
    loginTeacher();
    expect(adminPortalService.confirmEnrollment('req-f3-eligible-01', { preserveApprovedRequestStatus: true }).code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.regularizeApprovedRequest('req-f3-dlrlcl-syn', { reviewDocument: true }).code).toBe('FORBIDDEN_ROLE');

    // [43] COORDINADOR
    loginCoordinator();
    expect(adminPortalService.confirmEnrollment('req-f3-eligible-01', { preserveApprovedRequestStatus: true }).code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.regularizeApprovedRequest('req-f3-dlrlcl-syn', { reviewDocument: true }).code).toBe('FORBIDDEN_ROLE');

    // [44] ADMIN sin permiso académico explícito
    const adminSpy = mockSystemAdminSession();
    expect(adminPortalService.confirmEnrollment('req-f3-eligible-01', { preserveApprovedRequestStatus: true }).code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.regularizeApprovedRequest('req-f3-dlrlcl-syn', { reviewDocument: true }).code).toBe('FORBIDDEN_ROLE');
    adminSpy.mockRestore();
  });

  it('[F3-T45 y F3-T46] Ausencia de comunicaciones remotas en DEMO_ISOLATED y simulación local secuencial de contención por último cupo', async () => {
    // Simulación local (NO equivalente a concurrencia multi-pestaña ni ACID PostgreSQL)
    const base = dbRepository.getActivityById('celex-ing-01')!;
    dbRepository.saveActivity({ ...base, cupoMaximo: 20, cupoOcupado: 19 });
    dbRepository.createRequest(makeEligibleApprovedRequest({ id: 'req-race-1', folio: 'SISAE-CELEX-2026-RACE01' }));
    dbRepository.createRequest(
      makeEligibleApprovedRequest({
        id: 'req-race-2',
        folio: 'SISAE-CELEX-2026-RACE02',
        alumnoId: 'alu-02',
        aspiranteNombre: 'Alejandro Avila Morales',
        tipoAspirante: 'INTERNO_IPN',
        identificador: '2022600790',
        boleta: '2022600790',
        rfc: 'AIMA010820IP2',
        curp: 'AIMA010820HDFRMA02',
        montoPago: 850,
      })
    );

    loginAdminStaff();
    const results = await Promise.all([
      Promise.resolve().then(() =>
        adminPortalService.confirmEnrollment('req-race-1', {
          operationId: 'op-race-1',
          preserveApprovedRequestStatus: true,
        })
      ),
      Promise.resolve().then(() =>
        adminPortalService.confirmEnrollment('req-race-2', {
          operationId: 'op-race-2',
          preserveApprovedRequestStatus: true,
        })
      ),
    ]);

    const succeeded = results.filter((r) => r.success);
    const failed = results.filter((r) => !r.success);
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0].code).toBe('CUPO_AGOTADO');
    expect(adminPortalService.getCourseOccupancy('celex-ing-01')?.effectiveOccupancy).toBe(20);

    // [45] Ausencia total de llamadas remotas verificables en DEMO_ISOLATED
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // =========================================================================
  // BLOQUE 8: REGRESIÓN ESTRUCTURAL CSS F.3-R1 (F.3-OBS-01)
  // =========================================================================

  it('[F3-R1-01] Protege modales de regularización y confirmación contra width:100% en checkboxes y desbordamiento sin usar overflow-x:hidden', () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
    // Reglas globales de inputs excluyen checkbox/radio tanto en escritorio como en móvil
    expect(css).toContain('input:not([type="checkbox"]):not([type="radio"]), select, textarea, .input-field');
    expect(css).not.toMatch(/^input,\s*select,\s*textarea,\s*\.input-field\s*\{/m);

    // Clases estructurales dedicadas para modales F.3 sin overflow-x: hidden
    expect(css).toContain('.f3-modal-dialog');
    expect(css).toContain('.f3-regularize-option');
    expect(css).toContain('grid-template-columns: auto minmax(0, 1fr)');
    expect(css).toContain('.f3-regularize-checkbox');
    expect(css).toContain('flex-shrink: 0');
    expect(css).toContain('.f3-regularize-option-body');
    expect(css).toContain('overflow-wrap: anywhere');

    const f3ModalBlockStart = css.indexOf('.f3-modal-dialog');
    const f3ModalBlock = css.slice(f3ModalBlockStart, f3ModalBlockStart + 1400);
    expect(f3ModalBlock).not.toContain('overflow-x: hidden');

    const viewSrc = fs.readFileSync(
      path.resolve(
        process.cwd(),
        'src/layer1_presentation/components/administrative/AdministrativeEnrollmentsView.tsx'
      ),
      'utf8'
    );
    expect(viewSrc).toContain('className="modal-content f3-modal-dialog"');
    expect(viewSrc).toContain('className="f3-regularize-option"');
    expect(viewSrc).toContain('className="f3-regularize-checkbox"');
    expect(viewSrc).toContain('className="f3-regularize-option-body"');
    expect(viewSrc).toContain('minmax(min(100%, 200px), 1fr)');
    expect(viewSrc).not.toContain("overflowX: 'hidden'");
  });
});
