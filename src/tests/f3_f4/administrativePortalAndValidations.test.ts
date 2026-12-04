// ============================================================================
// FASES F.3 + F.4 — SUITE AISLADA DEL PORTAL ADMINISTRATIVO Y VALIDACIONES
// Cubre los 45 escenarios mínimos de la Sección 17 (F34-01 a F34-45) + 3 pruebas
// del controlador de ciclo de vida de mensajes (F34-46 a F34-48) sobre los
// servicios reales con almacenamiento en memoria aislado y fixtures sintéticos.
// ============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import { adminPortalService } from '../../layer2_business/adminPortalService';
import {
  DOCUMENT_INSPECTION_DISCLAIMER,
  PAYMENT_VALIDATION_DISCLAIMER,
} from '../../layer2_business/adminDocumentAndPaymentRules';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import { notificationRepository } from '../../layer3_data/notificationRepository';
import { dbRepository } from '../../layer3_data/dbRepository';
import {
  ADMINISTRATIVE_MODULES,
  getAdministrativeModuleMeta,
  isAdministrativeTab,
} from '../../layer1_presentation/components/administrative/administrativeTabs';
import {
  createAdministrativeNoticeController,
  DEFAULT_ADMIN_NOTICE_AUTO_DISMISS_MS,
} from '../../layer1_presentation/components/administrative/administrativeNoticeLifecycle';
import { resolveEnrollmentAttendance } from '../../layer2_business/coordinationRules';
import { CELEX_DEFAULT_EVALUATION_SCHEMA } from '../../layer2_business/gradeService';
import type { AuthSession, PreRegistrationRequest } from '../../types';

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
  rawSupabaseKey: 'sb_publishable_synthetic_sandbox_test_key_f34',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

const CONFIG_ERROR_INPUT: AuthConfigInput = {
  rawMode: 'BROKEN_MODE_F34',
  rawSupabaseUrl: undefined,
  rawSupabaseKey: undefined,
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

const SAMPLE_SHA256_A =
  'a'.repeat(64);
const SAMPLE_SHA256_B =
  'b'.repeat(64);

class IsolatedMemoryStorage implements Storage {
  private map = new Map<string, string>();
  public failOnKey: string | null = null;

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
      throw new Error(`SimulatedStorageFailure on ${key}`);
    }
    this.map.set(key, String(value));
  }
}

function makeRequest(overrides: Partial<PreRegistrationRequest> = {}): PreRegistrationRequest {
  return {
    id: 'req-f34-01',
    folio: 'SISAE-CELEX-2026-F34001',
    alumnoId: 'alu-01',
    aspiranteNombre: 'Daniel Hernández Rodríguez',
    tipoAspirante: 'INTERNO_IPN',
    identificador: '2023600123',
    boleta: '2023600123',
    rfc: 'HERA030415XX8',
    curp: 'HERA030415HDFRRD04',
    correo: 'dhernandezr2300@alumno.ipn.mx',
    telefono: '5511112222',
    carrera: 'Licenciatura en Ciencias de la Informática',
    cursoId: 'celex-ing-03',
    cursoNombre: 'Inglés Intermedio 1 (Regular)',
    idioma: 'Inglés',
    nivel: 'Intermedio (INT-01)',
    modalidad: 'Regular',
    horarioDeseado: 'Lun a Jue 17:00 - 19:00',
    numeroReferenciaPago: 'BBVA-F34-001122',
    montoPago: 850,
    bancoConvenio: 'BBVA Convenio CIE IPN 1849201',
    comprobantePagoUrl: `archivo-local://voucher_daniel.pdf (245 KB)#sha256:${SAMPLE_SHA256_A}`,
    identificacionUrl: `archivo-local://credencial_ipn.png (180 KB)#sha256:${SAMPLE_SHA256_B}`,
    fechaRegistro: '2026-12-03T12:00:00.000Z',
    estado: 'EN_REVISION',
    ...overrides,
  };
}

function loginAsAdministrative() {
  const res = loginWithIndividualTestCredential('ventanilla.celex@ipn.mx');
  expect(res.success).toBe(true);
}

function loginAsCoordinator() {
  const res = loginWithIndividualTestCredential('coordinador');
  expect(res.success).toBe(true);
}

function loginAsTeacher() {
  const res = loginWithIndividualTestCredential('rvanceg@ipn.mx');
  expect(res.success).toBe(true);
}

function loginAsStudent(boleta = '2023600123') {
  const res = loginWithIndividualTestCredential(boleta);
  expect(res.success).toBe(true);
}

function mockSession(session: AuthSession) {
  return vi.spyOn(authService, 'getSession').mockReturnValue(session);
}

describe('Fases F.3 + F.4 — Portal Administrativo, Solicitudes y Validaciones (45+ escenarios)', () => {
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

    // Agregar 3 solicitudes sintéticas variadas para pruebas de búsqueda/filtros/documentos/comprobantes
    dbRepository.createRequest(makeRequest());
    dbRepository.createRequest(
      makeRequest({
        id: 'req-f34-reg',
        folio: 'SISAE-CELEX-2026-F34REG',
        aspiranteNombre: 'Laura Gómez Externa',
        tipoAspirante: 'EXTERNO',
        identificador: 'GOLA950505XX1',
        boleta: undefined,
        rfc: 'GOLA950505XX1',
        correo: 'laura.ext@example.test',
        cursoId: 'celex-fra-01',
        cursoNombre: 'Francés Básico 1 (Regular)',
        idioma: 'Francés',
        nivel: 'Básico (BAS-01)',
        montoPago: 1450,
        comprobantePagoUrl: '',
        identificacionUrl: '',
        fechaRegistro: '2026-12-01T09:00:00.000Z',
        estado: 'REGISTRADA',
      })
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    authService.logout('MANUAL');
    setAuthConfigInputOverrideForTests(null);
    vi.stubGlobal('localStorage', originalLocalStorage);
  });

  // =========================================================================
  // CONTROL DE ACCESO (01 - 08)
  // =========================================================================

  it('[F34-01] Acceso autorizado de ADMINISTRATIVO a tablero, perfil, bandeja y detalle', () => {
    loginAsAdministrative();
    expect(adminPortalService.getDashboard().success).toBe(true);
    const prof = adminPortalService.getProfile();
    expect(prof.success).toBe(true);
    expect(prof.data?.rol).toBe('ADMINISTRATIVO');
    expect(adminPortalService.queryRequests().success).toBe(true);
    expect(adminPortalService.getRequestDetail('req-f34-01').success).toBe(true);
  });

  it('[F34-02] Rechaza acceso de ALUMNO al Portal Administrativo', () => {
    loginAsStudent();
    expect(adminPortalService.getDashboard().code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.queryRequests().code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.recordDocumentReviewDemo('req-f34-01').code).toBe('FORBIDDEN_ROLE');
  });

  it('[F34-03] Rechaza acceso de DOCENTE al Portal Administrativo', () => {
    loginAsTeacher();
    expect(adminPortalService.getDashboard().code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.getProfile().code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.recordPaymentReviewDemo('req-f34-01').code).toBe('FORBIDDEN_ROLE');
  });

  it('[F34-04] Rechaza acceso operativo de COORDINADOR al Portal Administrativo', () => {
    loginAsCoordinator();
    expect(adminPortalService.getDashboard().code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.queryRequests().code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.approveRequest('req-f34-01').code).toBe('FORBIDDEN_ROLE');
  });

  it('[F34-05] ADMIN sin permiso operativo explícito no hereda acceso operativo administrativo', () => {
    mockSession({
      isAuthenticated: true,
      authMode: 'DEMO_ISOLATED',
      user: {
        id: 'sys-admin-f34',
        identificador: 'sysadmin',
        nombre: 'Admin Sistema',
        correo: 'sysadmin@example.test',
        rol: 'ADMIN',
      },
    });
    expect(adminPortalService.getDashboard().code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.queryRequests().code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.approveRequest('req-f34-01').code).toBe('FORBIDDEN_ROLE');
  });

  it('[F34-06] Rechaza acceso sin sesión autenticada', () => {
    authService.logout('MANUAL');
    expect(adminPortalService.getDashboard().code).toBe('UNAUTHENTICATED');
    expect(adminPortalService.getProfile().code).toBe('UNAUTHENTICATED');
    expect(adminPortalService.queryRequests().code).toBe('UNAUTHENTICATED');
  });

  it('[F34-07] Rechaza operaciones en CONFIG_ERROR', () => {
    loginAsAdministrative();
    setAuthConfigInputOverrideForTests(CONFIG_ERROR_INPUT);
    expect(adminPortalService.getDashboard().code).toBe('CONFIG_ERROR');
    expect(adminPortalService.queryRequests().code).toBe('CONFIG_ERROR');
  });

  it('[F34-08] Rechaza operaciones locales en SUPABASE_AUTH', () => {
    loginAsAdministrative();
    setAuthConfigInputOverrideForTests(SUPABASE_INPUT);
    expect(adminPortalService.getDashboard().code).toBe('MODE_BLOCKED_SUPABASE_AUTH');
    expect(adminPortalService.recordDocumentReviewDemo('req-f34-01').code).toBe('MODE_BLOCKED_SUPABASE_AUTH');
  });

  // =========================================================================
  // INICIO ADMINISTRATIVO E INDICADORES (09 - 11)
  // =========================================================================

  it('[F34-09] Deriva indicadores reales reconciliados a partir de las solicitudes e inscripciones existentes', () => {
    loginAsAdministrative();
    const dash = adminPortalService.getDashboard();
    expect(dash.success).toBe(true);
    const data = dash.data!;
    const allReqs = dbRepository.getRequests();
    expect(data.totalSolicitudes).toBe(allReqs.length);
    // Reconciliación F.2-R1: las cubetas mutuamente excluyentes suman exactamente totalSolicitudes
    const bucketSum =
      data.registradas +
      data.enRevision +
      data.requiereCorreccion +
      data.aprobadasPendientesInscripcion +
      data.conInscripcionConfirmadaOPreexistente +
      data.inconsistentes +
      data.rechazadas +
      data.canceladas;
    expect(bucketSum).toBe(data.totalSolicitudes);
    // Solicitudes sintéticas sin inscripción previa: req-f34-reg (REGISTRADA) y req-f34-01 (EN_REVISION)
    expect(data.registradas).toBe(1);
    expect(data.enRevision).toBe(1);
    // Ninguna solicitud sin inscripción previa está aprobada aún (req-03 tiene inscripción histórica enr-01)
    expect(data.aprobadasPendientesInscripcion).toBe(0);
    expect(data.conInscripcionConfirmadaOPreexistente).toBe(3);
    expect(data.inscripcionesConfirmadas).toBe(
      dbRepository.getEnrollments().filter((e) => e.estado !== 'CANCELADO').length
    );
  });

  it('[F34-10] Actualiza los indicadores inmediatamente después de ejecutar una transición', () => {
    loginAsAdministrative();
    const before = adminPortalService.getDashboard().data!;
    expect(adminPortalService.recordDocumentReviewDemo('req-f34-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f34-01').success).toBe(true);
    expect(adminPortalService.approveRequest('req-f34-01').success).toBe(true);
    const after = adminPortalService.getDashboard().data!;
    expect(after.enRevision).toBe(before.enRevision - 1);
    expect(after.aprobadasPendientesInscripcion).toBe(before.aprobadasPendientesInscripcion + 1);
    expect(after.inscripcionesConfirmadas).toBe(before.inscripcionesConfirmadas);
  });

  it('[F34-11] Maneja estado vacío sin solicitudes y sin inventar actividad', () => {
    loginAsAdministrative();
    dbRepository.commitCoherentBatch({ requests: [], auditLogs: [] });
    const dash = adminPortalService.getDashboard();
    expect(dash.success).toBe(true);
    expect(dash.data?.totalSolicitudes).toBe(0);
    expect(dash.data?.recentRequests).toEqual([]);
    expect(dash.data?.recentActivity).toEqual([]);
  });

  // =========================================================================
  // BANDEJA DE SOLICITUDES: BÚSQUEDA Y FILTROS (12 - 20)
  // =========================================================================

  it('[F34-12] Búsqueda por folio', () => {
    loginAsAdministrative();
    const res = adminPortalService.queryRequests({ search: 'F34001' });
    expect(res.data?.rows).toHaveLength(1);
    expect(res.data?.rows[0].request.id).toBe('req-f34-01');
  });

  it('[F34-13] Búsqueda por nombre de aspirante (normalizada sin acentos)', () => {
    loginAsAdministrative();
    const res = adminPortalService.queryRequests({ search: 'laura gomez' });
    expect(res.data?.rows).toHaveLength(1);
    expect(res.data?.rows[0].request.id).toBe('req-f34-reg');
  });

  it('[F34-14] Búsqueda por identificador académico', () => {
    loginAsAdministrative();
    const res = adminPortalService.queryRequests({ search: 'GOLA950505XX1' });
    expect(res.data?.rows).toHaveLength(1);
    expect(res.data?.rows[0].request.id).toBe('req-f34-reg');
  });

  it('[F34-15] Filtro por estado', () => {
    loginAsAdministrative();
    const res = adminPortalService.queryRequests({ estado: 'REGISTRADA' });
    expect(res.data?.rows.length).toBeGreaterThanOrEqual(1);
    expect(res.data?.rows.every((r) => r.request.estado === 'REGISTRADA')).toBe(true);
  });

  it('[F34-16] Filtro por idioma', () => {
    loginAsAdministrative();
    const res = adminPortalService.queryRequests({ idioma: 'Francés' });
    expect(res.data?.rows.length).toBeGreaterThanOrEqual(1);
    expect(res.data?.rows.every((r) => r.request.idioma === 'Francés')).toBe(true);
  });

  it('[F34-17] Filtro por curso', () => {
    loginAsAdministrative();
    const res = adminPortalService.queryRequests({ cursoId: 'celex-ing-03' });
    expect(res.data?.rows.length).toBeGreaterThanOrEqual(1);
    expect(res.data?.rows.every((r) => r.request.cursoId === 'celex-ing-03')).toBe(true);
  });

  it('[F34-18] Filtro por tipo de aspirante', () => {
    loginAsAdministrative();
    const res = adminPortalService.queryRequests({ tipoAspirante: 'EXTERNO' });
    expect(res.data?.rows.length).toBeGreaterThanOrEqual(1);
    expect(res.data?.rows.every((r) => r.request.tipoAspirante === 'EXTERNO')).toBe(true);
  });

  it('[F34-19] Combinación de filtros y ordenamiento por fecha', () => {
    loginAsAdministrative();
    const combo = adminPortalService.queryRequests({
      idioma: 'Francés',
      tipoAspirante: 'EXTERNO',
      estado: 'REGISTRADA',
    });
    expect(combo.data?.rows).toHaveLength(1);
    expect(combo.data?.rows[0].request.id).toBe('req-f34-reg');

    const oldest = adminPortalService.queryRequests({ sortOrder: 'OLDEST' }).data!.rows;
    const newest = adminPortalService.queryRequests({ sortOrder: 'NEWEST' }).data!.rows;
    expect(oldest[0].request.id).not.toBe(newest[0].request.id);
  });

  it('[F34-20] Restablecimiento de filtros recupera la totalidad de solicitudes', () => {
    loginAsAdministrative();
    const narrowed = adminPortalService.queryRequests({ search: 'INEXISTENTE-XYZ' });
    expect(narrowed.data?.rows).toHaveLength(0);
    const reset = adminPortalService.queryRequests({});
    expect(reset.data?.rows.length).toBe(reset.data?.totalUnfiltered);
    expect(reset.data?.rows.length).toBeGreaterThan(0);
  });

  // =========================================================================
  // DETALLE Y TRANSICIONES ADMINISTRATIVAS (21 - 31)
  // =========================================================================

  it('[F34-21] Consulta de detalle correcto con ID interno y sin exponer credenciales ni PII innecesaria', () => {
    loginAsAdministrative();
    const detail = adminPortalService.getRequestDetail('req-f34-01');
    expect(detail.success).toBe(true);
    expect(detail.data?.id).toBe('req-f34-01');
    expect(detail.data?.folio).toBe('SISAE-CELEX-2026-F34001');
    expect(detail.data?.periodo).toBe('2026-2');
    const serialized = JSON.stringify(detail.data);
    expect(serialized).not.toContain('ventanilla123');
    expect(serialized).not.toContain('"curp"');
    expect(serialized).not.toContain('"telefono"');
  });

  it('[F34-22] Deriva acciones permitidas estrictamente de F.2 según el estado', () => {
    loginAsAdministrative();
    const regDetail = adminPortalService.getRequestDetail('req-f34-reg').data!;
    expect(regDetail.allowedActions.canStartReview).toBe(true);
    expect(regDetail.allowedActions.canApprove).toBe(false);
    expect(regDetail.allowedActions.canRequestCorrection).toBe(false);
    expect(regDetail.allowedActions.canCancel).toBe(true);

    const revDetailBefore = adminPortalService.getRequestDetail('req-f34-01').data!;
    expect(revDetailBefore.allowedActions.canStartReview).toBe(false);
    // F.2-R2 (OBS-21): aprobación deshabilitada hasta ejecutar revisiones explícitas
    expect(revDetailBefore.allowedActions.canApprove).toBe(false);
    expect(revDetailBefore.allowedActions.canRequestCorrection).toBe(true);
    expect(revDetailBefore.allowedActions.canReject).toBe(true);
    expect(revDetailBefore.allowedActions.canCancel).toBe(true);

    expect(adminPortalService.recordDocumentReviewDemo('req-f34-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f34-01').success).toBe(true);
    const revDetail = adminPortalService.getRequestDetail('req-f34-01').data!;
    expect(revDetail.allowedActions.canApprove).toBe(true);
  });

  it('[F34-23] Bloquea acciones inválidas para el estado actual', () => {
    loginAsAdministrative();
    expect(adminPortalService.approveRequest('req-f34-reg').code).toBe('INVALID_TRANSITION');
    expect(adminPortalService.requestCorrection('req-f34-reg', 'Observación inválida en registrada').code).toBe('INVALID_TRANSITION');
  });

  it('[F34-24] Inicio de revisión transiciona REGISTRADA -> EN_REVISION y registra historial', () => {
    loginAsAdministrative();
    const res = adminPortalService.startReview('req-f34-reg');
    expect(res.success).toBe(true);
    expect(res.request?.estado).toBe('EN_REVISION');
    expect(res.request?.historialEstados?.length).toBe(1);
  });

  it('[F34-25] Solicitud de corrección con motivo válido transiciona a REQUIERE_CORRECCION', () => {
    loginAsAdministrative();
    const res = adminPortalService.requestCorrection(
      'req-f34-01',
      'El archivo adjunto carece de referencia legible del depósito.'
    );
    expect(res.success).toBe(true);
    expect(res.request?.estado).toBe('REQUIERE_CORRECCION');
    expect(res.request?.observacionesAdmin).toContain('referencia legible');
  });

  it('[F34-26] Rechazo sin motivo obligatorio es bloqueado con REASON_REQUIRED', () => {
    loginAsAdministrative();
    expect(adminPortalService.rejectRequest('req-f34-01', '   ').code).toBe('REASON_REQUIRED');
    expect(adminPortalService.rejectRequest('req-f34-01', 'no').code).toBe('REASON_REQUIRED');
  });

  it('[F34-27] Rechazo válido transiciona a RECHAZADA con motivo y bloquea acciones posteriores', () => {
    loginAsAdministrative();
    const res = adminPortalService.rejectRequest(
      'req-f34-01',
      'Solicitud duplicada fuera del periodo de recepción.'
    );
    expect(res.success).toBe(true);
    expect(res.request?.estado).toBe('RECHAZADA');
    const detail = adminPortalService.getRequestDetail('req-f34-01').data!;
    expect(detail.allowedActions.canApprove).toBe(false);
    expect(detail.allowedActions.canReject).toBe(false);
    expect(detail.allowedActions.canCancel).toBe(false);
  });

  it('[F34-28] Aprobación válida transiciona EN_REVISION -> APROBADA', () => {
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f34-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f34-01').success).toBe(true);
    const res = adminPortalService.approveRequest('req-f34-01');
    expect(res.success).toBe(true);
    expect(res.request?.estado).toBe('APROBADA');
  });

  it('[F34-29] Aprobación administrativa NO genera inscripción', () => {
    loginAsAdministrative();
    const countBefore = dbRepository.getEnrollments().length;
    expect(adminPortalService.recordDocumentReviewDemo('req-f34-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f34-01').success).toBe(true);
    const res = adminPortalService.approveRequest('req-f34-01');
    expect(res.success).toBe(true);
    expect(res.enrollment).toBeUndefined();
    expect(dbRepository.getEnrollments().length).toBe(countBefore);
  });

  it('[F34-30] Aprobación administrativa NO consume cupo', () => {
    loginAsAdministrative();
    const occBefore = adminPortalService.getCourseOccupancy('celex-ing-03')!;
    expect(adminPortalService.recordDocumentReviewDemo('req-f34-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f34-01').success).toBe(true);
    expect(adminPortalService.approveRequest('req-f34-01').success).toBe(true);
    const occAfter = adminPortalService.getCourseOccupancy('celex-ing-03')!;
    expect(occAfter.effectiveOccupancy).toBe(occBefore.effectiveOccupancy);
    expect(occAfter.storedCounter).toBe(occBefore.storedCounter);
  });

  it('[F34-31] Bloqueo de aprobación duplicada sin efectos secundarios', () => {
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f34-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f34-01').success).toBe(true);
    expect(adminPortalService.approveRequest('req-f34-01').success).toBe(true);
    const second = adminPortalService.approveRequest('req-f34-01');
    expect(second.success).toBe(false);
    expect(second.code).toBe('ALREADY_APPROVED');
  });

  // =========================================================================
  // VALIDACIÓN DOCUMENTAL Y DE COMPROBANTES (32 - 37)
  // =========================================================================

  it('[F34-32] Distingue documento sin archivo binario disponible y documento no adjuntado', () => {
    loginAsAdministrative();
    const withoutDoc = adminPortalService.getRequestDetail('req-f34-reg').data!.documentInfo;
    expect(withoutDoc.attached).toBe(false);
    expect(withoutDoc.availabilityStatus).toBe('NO_ADJUNTADO');
    expect(withoutDoc.binaryAvailable).toBe(false);

    const metaOnly = adminPortalService.getRequestDetail('req-f34-01').data!.documentInfo;
    expect(metaOnly.attached).toBe(true);
    expect(metaOnly.availabilityStatus).toBe('METADATOS_DISPONIBLES_SIN_BINARIO');
    expect(metaOnly.binaryAvailable).toBe(false);
    expect(metaOnly.temporaryPreviewUrl).toBeNull();
  });

  it('[F34-33] Expone metadatos documentales disponibles (nombre, tipo, tamaño y huella SHA-256)', () => {
    loginAsAdministrative();
    const doc = adminPortalService.getRequestDetail('req-f34-01').data!.documentInfo;
    expect(doc.fileName).toBe('credencial_ipn.png');
    expect(doc.fileType).toBe('PNG');
    expect(doc.sizeLabel).toBe('180 KB');
    expect(doc.sha256).toBe(SAMPLE_SHA256_B);
  });

  it('[F34-34] Ausencia de afirmaciones falsas de inspección física o autenticidad institucional en revisión documental', () => {
    loginAsAdministrative();
    const rev = adminPortalService.recordDocumentReviewDemo(
      'req-f34-01',
      'Metadatos consistentes con expediente.'
    );
    expect(rev.success).toBe(true);
    expect(rev.request?.revisionDocumentalDemo?.alcance).toBe(
      'DEMO_METADATOS_LOCALES_SIN_INSPECCION_FISICA'
    );
    expect(DOCUMENT_INSPECTION_DISCLAIMER).toContain('No constituye inspección física');
    expect(DOCUMENT_INSPECTION_DISCLAIMER).toContain('SHA-256');
  });

  it('[F34-35] Detecta comprobante no adjuntado y bloquea revisión demostrativa de comprobante', () => {
    loginAsAdministrative();
    expect(adminPortalService.startReview('req-f34-reg').success).toBe(true);
    const detail = adminPortalService.getRequestDetail('req-f34-reg').data!;
    expect(detail.paymentInfo.attached).toBe(false);
    expect(detail.paymentInfo.validationStatus).toBe('COMPROBANTE_NO_ADJUNTADO');
    const reviewRes = adminPortalService.recordPaymentReviewDemo('req-f34-reg');
    expect(reviewRes.success).toBe(false);
    expect(reviewRes.code).toBe('PAYMENT_NOT_ATTACHED');
  });

  it('[F34-36] Registra revisión demostrativa de comprobante sin alterar estado ni consumir cupo', () => {
    loginAsAdministrative();
    const occBefore = adminPortalService.getCourseOccupancy('celex-ing-03')!;
    const rev = adminPortalService.recordPaymentReviewDemo(
      'req-f34-01',
      'Referencia y monto esperado revisados en modo demostración.'
    );
    expect(rev.success).toBe(true);
    expect(rev.request?.estado).toBe('EN_REVISION');
    expect(rev.request?.revisionComprobanteDemo?.estado).toBe('REVISION_DEMO_REGISTRADA');
    expect(adminPortalService.getCourseOccupancy('celex-ing-03')?.effectiveOccupancy).toBe(
      occBefore.effectiveOccupancy
    );
  });

  it('[F34-37] Garantiza ausencia total de conciliación bancaria ficticia y leyenda contextual exacta', () => {
    loginAsAdministrative();
    const pay = adminPortalService.getRequestDetail('req-f34-01').data!.paymentInfo;
    expect(pay.bankReconciled).toBe(false);
    expect(pay.disclaimer).toBe(
      'Validación administrativa demostrativa. No constituye conciliación bancaria ni certificación del pago.'
    );
    expect(PAYMENT_VALIDATION_DISCLAIMER).toBe(pay.disclaimer);
  });

  // =========================================================================
  // INTEGRACIÓN CON PORTAL ALUMNO, AUDITORÍA Y RESILIENCIA (38 - 45)
  // =========================================================================

  it('[F34-38] Observación administrativa es visible para el alumno en Mis solicitudes y Notificaciones persistentes', () => {
    loginAsAdministrative();
    const motivo = 'Sustituir comprobante por imagen legible del convenio CIE.';
    expect(adminPortalService.requestCorrection('req-f34-01', motivo).success).toBe(true);

    loginAsStudent('2023600123');
    const studentReqs = enrollmentService.getRequestsForAuthenticatedStudent();
    const target = studentReqs.find((r) => r.id === 'req-f34-01');
    expect(target?.estado).toBe('REQUIERE_CORRECCION');
    expect(target?.observacionesAdmin).toBe(motivo);

    const notifs = notificationRepository.getByRecipient('2023600123');
    expect(notifs.some((n) => n.relatedReference === 'SISAE-CELEX-2026-F34001' && n.detail.includes(motivo))).toBe(true);
  });

  it('[F34-39] Corrección del alumno actualiza la misma solicitud a EN_REVISION sin duplicar registros', () => {
    loginAsAdministrative();
    expect(adminPortalService.requestCorrection('req-f34-01', 'Reenviar comprobante nítido.').success).toBe(true);
    const totalBefore = dbRepository.getRequests().length;

    loginAsStudent('2023600123');
    const resub = enrollmentService.resubmitCorrection(
      'req-f34-01',
      `archivo-local://voucher_corregido.pdf (310 KB)#sha256:${'c'.repeat(64)}`,
      'BBVA-F34-CORR99'
    );
    expect(resub.success).toBe(true);
    expect(resub.request?.estado).toBe('EN_REVISION');
    expect(dbRepository.getRequests().length).toBe(totalBefore);
  });

  it('[F34-40] Conserva el folio original exacto tras observación y subsanación del alumno', () => {
    loginAsAdministrative();
    expect(adminPortalService.requestCorrection('req-f34-01', 'Actualizar referencia bancaria.').success).toBe(true);

    loginAsStudent('2023600123');
    const resub = enrollmentService.resubmitCorrection('req-f34-01', undefined, 'BBVA-NEW-777888');
    expect(resub.success).toBe(true);
    expect(resub.request?.folio).toBe('SISAE-CELEX-2026-F34001');
    expect(resub.request?.id).toBe('req-f34-01');
  });

  it('[F34-41] Conserva el historial completo combinando transiciones administrativas y subsanaciones', () => {
    loginAsAdministrative();
    expect(adminPortalService.requestCorrection('req-f34-01', 'Comprobante con brillo excesivo.').success).toBe(true);

    loginAsStudent('2023600123');
    expect(enrollmentService.resubmitCorrection('req-f34-01', undefined, 'BBVA-FIX-12345').success).toBe(true);

    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f34-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f34-01').success).toBe(true);
    expect(adminPortalService.approveRequest('req-f34-01').success).toBe(true);
    const detail = adminPortalService.getRequestDetail('req-f34-01').data!;
    expect(detail.history.length).toBeGreaterThanOrEqual(3);
    expect(detail.history.some((h) => h.accion === 'OBSERVACION_EXPEDIENTE')).toBe(true);
    expect(detail.history.some((h) => h.accion.includes('Subsanación'))).toBe(true);
    expect(detail.history.some((h) => h.accion === 'APROBACION_ADMINISTRATIVA_SOLICITUD')).toBe(true);
  });

  it('[F34-42] Registra auditoría con actor y rol reales sin IP inventada ni duplicación al recargar', () => {
    loginAsAdministrative();
    const user = authService.getSession().user!;
    const logsBefore = dbRepository.getAuditLogs().length;
    const rev = adminPortalService.recordDocumentReviewDemo('req-f34-01');
    expect(rev.success).toBe(true);
    expect(rev.auditEntry?.actorId).toBe(user.id);
    expect(rev.auditEntry?.rol).toBe('ADMINISTRATIVO');
    expect(rev.auditEntry?.ipOrigen).toBe('LOCAL_DEMO_SIN_IP');

    // Consultar dashboard/detalle múltiples veces no duplica auditoría
    adminPortalService.getDashboard();
    adminPortalService.getRequestDetail('req-f34-01');
    expect(dbRepository.getAuditLogs().length).toBe(logsBefore + 1);
  });

  it('[F34-43] Ante fallo de persistencia no reporta éxito ficticio ni corrompe la solicitud', () => {
    loginAsAdministrative();
    const reqBefore = JSON.stringify(dbRepository.getRequestById('req-f34-01'));
    memoryStorage.failOnKey = 'sisae_celex_solicitudes_v3';
    const res = adminPortalService.recordPaymentReviewDemo('req-f34-01');
    memoryStorage.failOnKey = null;

    expect(res.success).toBe(false);
    expect(res.code).toBe('PERSISTENCE_ERROR');
    expect(JSON.stringify(dbRepository.getRequestById('req-f34-01'))).toBe(reqBefore);
  });

  it('[F34-44] Mantiene inventario de 15 módulos (1-7 activos con F.3 Inscripciones y F.4 Alumnos, 8-15 pendientes, Constancias con dependencia) y regresión académica', () => {
    expect(ADMINISTRATIVE_MODULES).toHaveLength(15);
    expect(ADMINISTRATIVE_MODULES.filter((m) => m.implemented).map((m) => m.id)).toEqual([
      'inicio',
      'perfil',
      'solicitudes',
      'documentos',
      'comprobantes',
      'inscripciones',
      'alumnos',
    ]);
    expect(getAdministrativeModuleMeta('constancias').institutionalDependency).toBe(true);
    expect(isAdministrativeTab('comprobantes')).toBe(true);
    expect(isAdministrativeTab('modulo_inexistente')).toBe(false);

    // Regresión histórica y asistencia intacta
    expect(CELEX_DEFAULT_EVALUATION_SCHEMA.id).toBe('CELEX_EVAL_2026_V1');
    expect(dbRepository.getEnrollmentById('enr-02')?.evaluacion?.calificacionFinal).toBe(84);
    expect(
      resolveEnrollmentAttendance(
        { estado: 'INSCRITO', porcentajeAsistencia: 0, asistenciaEstado: 'SIN_REGISTRO' },
        []
      ).displayLabel
    ).toBe('Sin registro');
  });

  it('[F34-45] Garantiza ausencia total de operaciones remotas durante todo el flujo F.3+F.4', () => {
    loginAsAdministrative();
    adminPortalService.getDashboard();
    adminPortalService.getProfile();
    adminPortalService.queryRequests({ search: 'Daniel' });
    adminPortalService.recordDocumentReviewDemo('req-f34-01');
    adminPortalService.recordPaymentReviewDemo('req-f34-01');
    adminPortalService.approveRequest('req-f34-01');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // =========================================================================
  // CICLO DE VIDA DE MENSAJES CONTEXTUALES (46 - 48)
  // =========================================================================

  it('[F34-46] Mensajes de confirmación (success/info) se cierran automáticamente a los 5000 ms', () => {
    vi.useFakeTimers();
    const ctrl = createAdministrativeNoticeController();
    ctrl.show('success', 'Solicitud aprobada administrativamente.');
    expect(ctrl.getState()?.autoDismissMs).toBe(DEFAULT_ADMIN_NOTICE_AUTO_DISMISS_MS);
    vi.advanceTimersByTime(4999);
    expect(ctrl.getState()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(ctrl.getState()).toBeNull();
    ctrl.dispose();
    vi.useRealTimers();
  });

  it('[F34-47] Errores y advertencias permanecen visibles hasta cierre manual o cambio de módulo', () => {
    vi.useFakeTimers();
    const ctrl = createAdministrativeNoticeController();
    ctrl.onModuleChange('solicitudes');
    ctrl.show('error', 'Motivo obligatorio para rechazar solicitud.');
    vi.advanceTimersByTime(30000);
    expect(ctrl.getState()?.type).toBe('error');
    ctrl.onModuleChange('documentos');
    expect(ctrl.getState()).toBeNull();
    ctrl.dispose();
    vi.useRealTimers();
  });

  it('[F34-48] Previene temporizadores obsoletos cuando un nuevo mensaje reemplaza al anterior', () => {
    vi.useFakeTimers();
    const ctrl = createAdministrativeNoticeController();
    ctrl.show('success', 'Primer aviso');
    vi.advanceTimersByTime(3500);
    ctrl.show('success', 'Segundo aviso');
    vi.advanceTimersByTime(2000);
    // El temporizador del primer aviso no debe haber cerrado el segundo
    expect(ctrl.getState()?.text).toBe('Segundo aviso');
    vi.advanceTimersByTime(3000);
    expect(ctrl.getState()).toBeNull();
    ctrl.dispose();
    vi.useRealTimers();
  });
});
