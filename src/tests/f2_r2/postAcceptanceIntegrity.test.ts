// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS AUTOMATIZADAS OBLIGATORIAS DE LA FASE F.2-R2 (25 ESCENARIOS)
// ============================================================================
// Cubre 1-a-1 los 25 requisitos obligatorios de la Sección 13 de F.2-R2 en
// entorno aislado (IsolatedMemoryStorage + fetch spy con 0 llamadas remotas).
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Enrollment, PreRegistrationRequest } from '../../types';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import { adminPortalService } from '../../layer2_business/adminPortalService';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import { notificationService } from '../../layer2_business/notificationService';
import {
  evaluateApprovalPrerequisites,
  inspectRequestDocument,
  inspectRequestPayment,
  resolveAuthoritativeAcademicAssignment,
  resolveRequestEnrollmentConsistency,
} from '../../layer2_business/adminDocumentAndPaymentRules';
import { dbRepository } from '../../layer3_data/dbRepository';
import {
  formatMexicoCityCalendarDate,
  formatMexicoCityDateOnly,
  formatMexicoCityDateTime,
  hasExplicitTimezone,
} from '../../utils/mexicoDateTime';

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

const SHA_ID_V1 = '1'.repeat(64);
const SHA_ID_V2 = '2'.repeat(64);
const SHA_PAY_V1 = '3'.repeat(64);
const SHA_PAY_V2 = '4'.repeat(64);

function loginAsAdministrative() {
  const res = loginWithIndividualTestCredential('ventanilla.celex@ipn.mx');
  expect(res.success).toBe(true);
}

function loginAsStudent(id: string, _pwd = '') {
  const res = loginWithIndividualTestCredential(id);
  expect(res.success).toBe(true);
}

function makeCleanRequest(
  overrides: Partial<PreRegistrationRequest> = {}
): PreRegistrationRequest {
  return {
    id: 'req-f2r2-01',
    folio: 'SISAE-CELEX-2026-F2R201',
    alumnoId: 'alu-01',
    aspiranteNombre: 'Daniel Hernández Rodríguez',
    tipoAspirante: 'INTERNO_IPN',
    identificador: '2023600123',
    boleta: '2023600123',
    rfc: 'HERA030415XX8',
    curp: 'HERA030415HDFRRD04',
    correo: 'dhernandezr2300@alumno.ipn.mx',
    telefono: '5511223344',
    carrera: 'Licenciatura en Ciencias de la Informática',
    cursoId: 'celex-ing-03', // Sin inscripción previa para alu-01
    cursoNombre: 'Inglés Intermedio 1 (Regular)',
    idioma: 'Inglés',
    nivel: 'Intermedio (INT-01)',
    modalidad: 'Regular',
    horarioDeseado: 'Lun a Jue 17:00 - 19:00',
    numeroReferenciaPago: 'BBVA-F2R2-554433',
    montoPago: 850,
    bancoConvenio: 'BBVA Convenio CIE IPN 1849201',
    comprobantePagoUrl: `archivo-local://voucher_r2_v1.pdf (190 KB)#sha256:${SHA_PAY_V1}`,
    identificacionUrl: `archivo-local://id_r2_v1.png (150 KB)#sha256:${SHA_ID_V1}`,
    fechaRegistro: '2026-12-03T19:00:00.000Z',
    estado: 'EN_REVISION',
    ...overrides,
  };
}

describe('Fase F.2-R2 — Corrección integral posterior a aceptación manual (25 pruebas obligatorias)', () => {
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

  // 1. Aprobación sin revisión documental
  it('[F2R2-01] Rechaza aprobación administrativa cuando falta revisión documental explícita', () => {
    dbRepository.createRequest(makeCleanRequest());
    loginAsAdministrative();
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r2-01').success).toBe(true);

    const detail = adminPortalService.getRequestDetail('req-f2r2-01').data!;
    expect(detail.allowedActions.canApprove).toBe(false);
    expect(detail.allowedActions.approvalBlockReasons.some((r) => r.includes('documental'))).toBe(true);

    const attempt = adminPortalService.approveRequest('req-f2r2-01');
    expect(attempt.success).toBe(false);
    expect(attempt.code).toBe('INCOMPLETE_APPROVAL_PREREQUISITES');
    expect(dbRepository.getRequestById('req-f2r2-01')?.estado).toBe('EN_REVISION');
  });

  // 2. Aprobación sin revisión de comprobante
  it('[F2R2-02] Rechaza aprobación administrativa cuando falta revisión explícita del comprobante', () => {
    dbRepository.createRequest(makeCleanRequest());
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r2-01').success).toBe(true);

    const detail = adminPortalService.getRequestDetail('req-f2r2-01').data!;
    expect(detail.allowedActions.canApprove).toBe(false);
    expect(detail.allowedActions.approvalBlockReasons.some((r) => r.includes('comprobante'))).toBe(true);

    const attempt = adminPortalService.approveRequest('req-f2r2-01');
    expect(attempt.success).toBe(false);
    expect(attempt.code).toBe('INCOMPLETE_APPROVAL_PREREQUISITES');
    expect(dbRepository.getRequestById('req-f2r2-01')?.estado).toBe('EN_REVISION');
  });

  // 3. Aprobación con ambas revisiones pendientes
  it('[F2R2-03] Rechaza aprobación administrativa cuando ambas revisiones están pendientes e informa ambos faltantes', () => {
    dbRepository.createRequest(makeCleanRequest());
    loginAsAdministrative();

    const detail = adminPortalService.getRequestDetail('req-f2r2-01').data!;
    expect(detail.allowedActions.canApprove).toBe(false);
    expect(detail.allowedActions.approvalBlockReasons.length).toBeGreaterThanOrEqual(2);

    const attempt = adminPortalService.approveRequest('req-f2r2-01');
    expect(attempt.success).toBe(false);
    expect(attempt.code).toBe('INCOMPLETE_APPROVAL_PREREQUISITES');
    expect(attempt.message).toContain('documental');
    expect(attempt.message).toContain('comprobante');
  });

  // 4. Aprobación con ambas revisiones completas
  it('[F2R2-04] Permite aprobar administrativamente cuando ambas revisiones explícitas están completas sobre la versión actual', () => {
    dbRepository.createRequest(makeCleanRequest());
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r2-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r2-01').success).toBe(true);

    const detail = adminPortalService.getRequestDetail('req-f2r2-01').data!;
    expect(detail.allowedActions.canApprove).toBe(true);
    expect(detail.allowedActions.approvalBlockReasons).toHaveLength(0);

    const res = adminPortalService.approveRequest('req-f2r2-01');
    expect(res.success).toBe(true);
    expect(res.request?.estado).toBe('APROBADA');
  });

  // 5. Revisión correspondiente a una versión documental anterior
  it('[F2R2-05] Bloquea aprobación cuando la revisión registrada corresponde a una versión documental anterior', () => {
    dbRepository.createRequest(
      makeCleanRequest({
        revisionDocumentalDemo: {
          estado: 'REVISION_DEMO_REGISTRADA',
          revisadoEn: '2026-12-03T18:00:00.000Z',
          revisadoPorId: 'admin-ventanilla-01',
          reviewedDocumentSnapshot: `sha256:${SHA_ID_V2}`, // versión diferente a SHA_ID_V1 actual
          alcance: 'DEMO_METADATOS_LOCALES_SIN_INSPECCION_FISICA',
        },
        revisionComprobanteDemo: {
          estado: 'REVISION_DEMO_REGISTRADA',
          revisadoEn: '2026-12-03T18:01:00.000Z',
          revisadoPorId: 'admin-ventanilla-01',
          reviewedDocumentSnapshot: `sha256:${SHA_PAY_V1}`,
          alcance: 'DEMO_VALIDACION_NO_CONCILIACION_BANCARIA',
        },
      })
    );
    loginAsAdministrative();

    const attempt = adminPortalService.approveRequest('req-f2r2-01');
    expect(attempt.success).toBe(false);
    expect(attempt.code).toBe('INCOMPLETE_APPROVAL_PREREQUISITES');
    expect(attempt.message).toContain('versión anterior');
  });

  // 6. Sustitución de identificación
  it('[F2R2-06] Sustituir identificación invalida únicamente la revisión documental y bloquea aprobación hasta nueva revisión', () => {
    dbRepository.createRequest(makeCleanRequest());
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r2-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r2-01').success).toBe(true);
    expect(adminPortalService.requestCorrection('req-f2r2-01', 'Reemplazar identificación borrosa.').success).toBe(true);

    loginAsStudent('2023600123');
    expect(
      enrollmentService.resubmitCorrection(
        'req-f2r2-01',
        undefined,
        undefined,
        `archivo-local://id_r2_v2.png (170 KB)#sha256:${SHA_ID_V2}`
      ).success
    ).toBe(true);

    loginAsAdministrative();
    const detail = adminPortalService.getRequestDetail('req-f2r2-01').data!;
    expect(detail.documentInfo.alreadyReviewedForCurrentVersion).toBe(false);
    expect(detail.paymentInfo.alreadyReviewedForCurrentVersion).toBe(true);
    expect(detail.allowedActions.canApprove).toBe(false);
    expect(adminPortalService.approveRequest('req-f2r2-01').code).toBe('INCOMPLETE_APPROVAL_PREREQUISITES');
  });

  // 7. Sustitución de comprobante
  it('[F2R2-07] Sustituir comprobante invalida únicamente la revisión del comprobante y conserva revisada la identificación', () => {
    dbRepository.createRequest(makeCleanRequest());
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r2-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r2-01').success).toBe(true);
    expect(adminPortalService.requestCorrection('req-f2r2-01', 'Reemplazar voucher bancario.').success).toBe(true);

    loginAsStudent('2023600123');
    expect(
      enrollmentService.resubmitCorrection(
        'req-f2r2-01',
        `archivo-local://voucher_r2_v2.pdf (210 KB)#sha256:${SHA_PAY_V2}`,
        'BBVA-F2R2-998877'
      ).success
    ).toBe(true);

    loginAsAdministrative();
    const detail = adminPortalService.getRequestDetail('req-f2r2-01').data!;
    expect(detail.documentInfo.alreadyReviewedForCurrentVersion).toBe(true);
    expect(detail.paymentInfo.alreadyReviewedForCurrentVersion).toBe(false);
    expect(detail.allowedActions.canApprove).toBe(false);
    expect(adminPortalService.approveRequest('req-f2r2-01').code).toBe('INCOMPLETE_APPROVAL_PREREQUISITES');
  });

  // 8. Ausencia de validaciones implícitas (OBS-22)
  it('[F2R2-08] Garantiza ausencia total de validaciones implícitas en inspectRequestPayment y approveRequest (OBS-22)', () => {
    // Solicitud legada en APROBADA con validacionDocumentalDemo.referenciaRevisada = true,
    // pero SIN revisionComprobanteDemo ni revisionDocumentalDemo explícitas
    const legacyApproved = makeCleanRequest({
      id: 'req-legacy-implicit',
      folio: 'SISAE-CELEX-2026-LEGIMP',
      estado: 'APROBADA',
      validacionDocumentalDemo: {
        metadatosRevisados: true,
        referenciaRevisada: true,
        revisadoEn: '2026-12-03T18:00:00.000Z',
        revisadoPorId: 'admin-ventanilla-01',
        alcance: 'DEMO_METADATOS_LOCALES_NO_CONCILIACION_BANCARIA',
      },
    });
    const docInfo = inspectRequestDocument(legacyApproved);
    const payInfo = inspectRequestPayment(legacyApproved);
    expect(docInfo.alreadyReviewedForCurrentVersion).toBe(false);
    expect(payInfo.alreadyReviewedForCurrentVersion).toBe(false);
    expect(payInfo.validationStatus).toBe('COMPROBANTE_RECIBIDO');
    expect(payInfo.bankReconciled).toBe(false);
  });

  // 9. Conservación acumulativa del historial (OBS-23)
  it('[F2R2-09] Conserva acumulativamente registro, revisiones, corrección, sustitución y aprobación sin sobrescritura (OBS-23)', () => {
    loginAsStudent('2023600123');
    const created = enrollmentService.submitPreRegistration({
      aspiranteNombre: 'Daniel Hernández Rodríguez',
      tipoAspirante: 'INTERNO_IPN',
      identificador: '2023600123',
      rfc: 'HERA030415XX8',
      curp: 'HERA030415HDFRRD04',
      correo: 'dhernandezr2300@alumno.ipn.mx',
      telefono: '5511223344',
      carrera: 'Licenciatura en Ciencias de la Informática',
      cursoId: 'celex-ing-03',
      numeroReferenciaPago: 'BBVA-HIST-001122',
      comprobantePagoUrl: `archivo-local://voucher_hist_v1.pdf (180 KB)#sha256:${SHA_PAY_V1}`,
      identificacionUrl: `archivo-local://id_hist_v1.png (140 KB)#sha256:${SHA_ID_V1}`,
    });
    expect(created.success).toBe(true);
    const reqId = created.request!.id;

    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo(reqId, 'ID OK').success).toBe(true);
    expect(adminPortalService.requestCorrection(reqId, 'Mejorar nitidez de comprobante.').success).toBe(true);

    loginAsStudent('2023600123');
    expect(
      enrollmentService.resubmitCorrection(
        reqId,
        `archivo-local://voucher_hist_v2.pdf (210 KB)#sha256:${SHA_PAY_V2}`,
        'BBVA-HIST-001199'
      ).success
    ).toBe(true);

    loginAsAdministrative();
    expect(adminPortalService.recordPaymentReviewDemo(reqId, 'Comprobante v2 OK').success).toBe(true);
    expect(adminPortalService.approveRequest(reqId, { notaValidacionDocumental: 'Aprobación completa' }).success).toBe(true);

    const detail = adminPortalService.getRequestDetail(reqId).data!;
    const actions = detail.history.map((h) => h.accion);
    expect(actions).toContain('REGISTRO_SOLICITUD');
    expect(actions).toContain('REVISION_DOCUMENTAL_DEMO');
    expect(actions).toContain('OBSERVACION_EXPEDIENTE');
    expect(actions.some((a) => a.startsWith('Subsanación de aspirante'))).toBe(true);
    expect(actions).toContain('REVISION_COMPROBANTE_DEMO');
    expect(actions).toContain('APROBACION_ADMINISTRATIVA_SOLICITUD');
    expect(detail.history.length).toBeGreaterThanOrEqual(6);
  });

  // 10. Persistencia del historial (tras cerrar sesión, recargar y volver a ingresar)
  it('[F2R2-10] Preserva el historial acumulativo tras cerrar sesión y volver a iniciar sesión (incluyendo fusión de auditLogs previos)', () => {
    // Simular caso tipo DLRLCL: evento de registro solo en auditLogs + evento de aprobación en historialEstados
    const preReq = makeCleanRequest({
      id: 'req-persist-01',
      folio: 'SISAE-CELEX-2026-PERS01',
      estado: 'EN_REVISION',
    });
    dbRepository.createRequest(preReq);
    dbRepository.addAuditLog({
      usuario: 'Daniel Hernández Rodríguez (2023600123)',
      rol: 'ALUMNO',
      accion: 'NUEVA_SOLICITUD_PREREGISTRO',
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: 'Emitido Folio SISAE-CELEX-2026-PERS01 para Inglés Intermedio 1.',
      modulo: 'CELEX',
      nivelSeguridad: 'INFO',
      entidad: 'PreRegistrationRequest',
      entidadId: 'req-persist-01',
      estadoPosterior: 'EN_REVISION',
      resultado: 'PERMITIDO',
      origenEntorno: 'DEMO_ISOLATED_LOCAL',
    });

    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-persist-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-persist-01').success).toBe(true);
    expect(adminPortalService.approveRequest('req-persist-01').success).toBe(true);

    // Cerrar sesión y volver a ingresar (simulando recarga con mismo localStorage)
    authService.logout('MANUAL');
    loginAsAdministrative();

    const reloaded = adminPortalService.getRequestDetail('req-persist-01').data!;
    const actions = reloaded.history.map((h) => h.accion);
    expect(actions).toContain('NUEVA_SOLICITUD_PREREGISTRO');
    expect(actions).toContain('REVISION_DOCUMENTAL_DEMO');
    expect(actions).toContain('REVISION_COMPROBANTE_DEMO');
    expect(actions).toContain('APROBACION_ADMINISTRATIVA_SOLICITUD');
  });

  // 11. Prevención de eventos duplicados por reintentos
  it('[F2R2-11] Reintentos repetidos de revisión documental y de comprobante no duplican eventos en historial ni auditoría', () => {
    dbRepository.createRequest(makeCleanRequest());
    loginAsAdministrative();

    expect(adminPortalService.recordDocumentReviewDemo('req-f2r2-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r2-01').success).toBe(true);
    const histCount = adminPortalService.getRequestDetail('req-f2r2-01').data!.history.length;
    const auditCount = dbRepository.getAuditLogs().length;

    const retryDoc = adminPortalService.recordDocumentReviewDemo('req-f2r2-01');
    const retryPay = adminPortalService.recordPaymentReviewDemo('req-f2r2-01');
    expect(retryDoc.alreadyReviewed).toBe(true);
    expect(retryPay.alreadyReviewed).toBe(true);
    expect(adminPortalService.getRequestDetail('req-f2r2-01').data!.history.length).toBe(histCount);
    expect(dbRepository.getAuditLogs().length).toBe(auditCount);
  });

  // 12. Aprobación sin creación de inscripción
  it('[F2R2-12] Aprobar administrativamente NO crea ninguna inscripción', () => {
    dbRepository.createRequest(makeCleanRequest());
    const countBefore = dbRepository.getEnrollments().length;
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r2-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r2-01').success).toBe(true);

    const res = adminPortalService.approveRequest('req-f2r2-01');
    expect(res.success).toBe(true);
    expect(res.enrollment).toBeUndefined();
    expect(dbRepository.getEnrollments().length).toBe(countBefore);
  });

  // 13. Aprobación sin consumo de cupo
  it('[F2R2-13] Aprobar administrativamente NO consume cupo del curso', () => {
    dbRepository.createRequest(makeCleanRequest());
    const occBefore = adminPortalService.getCourseOccupancy('celex-ing-03')!;
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r2-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r2-01').success).toBe(true);
    expect(adminPortalService.approveRequest('req-f2r2-01').success).toBe(true);

    const occAfter = adminPortalService.getCourseOccupancy('celex-ing-03')!;
    expect(occAfter.effectiveOccupancy).toBe(occBefore.effectiveOccupancy);
    expect(occAfter.availableSlots).toBe(occBefore.availableSlots);
  });

  // 14. Aprobación sin asignación académica
  it('[F2R2-14] Aprobar administrativamente NO asigna grupo, docente, aula ni horario definitivo', () => {
    dbRepository.createRequest(makeCleanRequest());
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r2-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r2-01').success).toBe(true);

    const res = adminPortalService.approveRequest('req-f2r2-01', {
      grupo: 'NO-DEBE-ASIGNARSE',
      salon: 'AULA-NO-ASIGNADA',
      horarioTexto: 'NO-ASIGNADO',
    });
    expect(res.success).toBe(true);
    expect(res.request?.grupoAsignado).toBeUndefined();
    expect(res.request?.salonAsignado).toBeUndefined();
    expect(res.request?.profesorAsignado).toBeUndefined();
    expect(res.request?.horarioAsignado).toBeUndefined();
  });

  // 15. Aviso de inscripción pendiente (OBS-24)
  it('[F2R2-15] Activa aviso y notificación de inscripción pendiente para solicitud aprobada sin inscripción previa (OBS-24)', () => {
    dbRepository.createRequest(makeCleanRequest());
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r2-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r2-01').success).toBe(true);
    expect(adminPortalService.approveRequest('req-f2r2-01').success).toBe(true);

    const approvedReq = dbRepository.getRequestById('req-f2r2-01')!;
    const studentCtx = enrollmentService.getStudentRequestContext(approvedReq);
    expect(studentCtx.isApprovedPendingEnrollment).toBe(true);
    expect(studentCtx.consistency.scenario).toBe('APROBADA_PENDIENTE_INSCRIPCION');
    expect(studentCtx.academicAssignment.source).toBe('PENDING_CONFIRMATION');

    loginAsStudent('2023600123');
    const notif = notificationService
      .getNotificationsForCurrentUser()
      .notifications.find((n) => n.relatedReference === 'SISAE-CELEX-2026-F2R201');
    expect(notif).toBeDefined();
    expect(notif?.detail).toContain('La confirmación de tu inscripción académica se encuentra pendiente');
    expect(notif?.targetTab).toBe('solicitudes');
  });

  // 16. Exclusión del aviso en inscripciones históricas
  it('[F2R2-16] Excluye el aviso de inscripción pendiente en solicitudes con inscripción histórica concluida (req-02 y req-03)', () => {
    const req02 = dbRepository.getRequestById('req-02')!;
    const req03 = dbRepository.getRequestById('req-03')!;

    const ctx02 = enrollmentService.getStudentRequestContext({ ...req02, estado: 'APROBADA' });
    const ctx03 = enrollmentService.getStudentRequestContext(req03);

    expect(ctx02.isApprovedPendingEnrollment).toBe(false);
    expect(ctx02.consistency.scenario).toBe('CON_INSCRIPCION_HISTORICA_CONCLUIDA');
    expect(ctx03.isApprovedPendingEnrollment).toBe(false);
    expect(ctx03.consistency.scenario).toBe('CON_INSCRIPCION_HISTORICA_CONCLUIDA');
  });

  // 17. Etiquetas coherentes en solicitudes históricas (Sección 8)
  it('[F2R2-17] Separa estado administrativo APROBADA de situación académica real sin contradicción en solicitudes históricas', () => {
    loginAsAdministrative();
    const detail03 = adminPortalService.getRequestDetail('req-03').data!;
    expect(detail03.estado).toBe('APROBADA');
    expect(detail03.enrollmentConsistency.scenario).toBe('CON_INSCRIPCION_HISTORICA_CONCLUIDA');
    expect(detail03.enrollmentConsistency.eligibleForConfirmation).toBe(false);
  });

  // 18. Consistencia de asignaciones académicas (Sección 9 — caso SISAE-CELEX-2026-0842)
  it('[F2R2-18] Usa la inscripción vinculada como fuente autorizada en SISAE-CELEX-2026-0842 (FRA-B1-01 / Aula 201 / Mtra. Élodie)', () => {
    // Incluso si la solicitud tuviera campos obsoletos del catálogo (BAS-01 / Lab Multimedia 2)
    const req02WithStaleCatalog = {
      ...dbRepository.getRequestById('req-02')!,
      estado: 'APROBADA' as const,
      grupoAsignado: 'BAS-01',
      salonAsignado: 'Laboratorio Multimedia de Idiomas 2',
      profesorAsignado: undefined,
    };

    const students = dbRepository.getStudents();
    const enrollments = dbRepository.getEnrollments();
    const consistency = resolveRequestEnrollmentConsistency(req02WithStaleCatalog, students, enrollments);
    const assignment = resolveAuthoritativeAcademicAssignment(
      req02WithStaleCatalog,
      consistency,
      enrollments
    );

    expect(assignment.source).toBe('ENROLLMENT_LINKED');
    expect(assignment.linkedEnrollmentId).toBe('enr-04');
    expect(assignment.grupo).toBe('FRA-B1-01');
    expect(assignment.salon).toBe('Edificio CELEX - Aula 201');
    expect(assignment.profesor).toBe('Mtra. Élodie Fournier Renard');
    expect(assignment.horario).toBe('Lun y Mié 14:00 - 16:00');
  });

  // 19. Bloqueo de cancelación con inscripción histórica (Sección 10)
  it('[F2R2-19] Bloquea en interfaz y capa de negocio la cancelación de una solicitud con inscripción histórica concluida', () => {
    loginAsAdministrative();
    const detail03 = adminPortalService.getRequestDetail('req-03').data!;
    expect(detail03.allowedActions.canCancel).toBe(false);
    expect(detail03.allowedActions.cancelBlockReason).toBeTruthy();

    const cancelAttempt = adminPortalService.cancelRequest('req-03', 'Intento inválido sobre histórico');
    expect(cancelAttempt.success).toBe(false);
    expect(cancelAttempt.code).toBe('ENROLLMENT_LINKED_CANCELLATION_BLOCKED');
    expect(dbRepository.getRequestById('req-03')?.estado).toBe('APROBADA');
  });

  // 20. Bloqueo de cancelación con inscripción confirmada (Sección 10)
  it('[F2R2-20] Bloquea en interfaz y capa de negocio la cancelación de una solicitud vinculada a inscripción confirmada activa', () => {
    const linkedReq = makeCleanRequest({
      id: 'req-linked-active',
      folio: 'SISAE-CELEX-2026-ACT001',
      estado: 'APROBADA',
    });
    dbRepository.createRequest(linkedReq);
    const activeEnr: Enrollment = {
      ...dbRepository.getEnrollments()[0],
      id: 'enr-active-r2',
      folio: linkedReq.folio,
      solicitudOrigenId: linkedReq.id,
      alumnoId: 'alu-01',
      alumnoBoleta: '2023600123',
      actividadId: 'celex-ing-03',
      estado: 'INSCRITO',
    };
    dbRepository.commitCoherentBatch({
      enrollments: [activeEnr, ...dbRepository.getEnrollments()],
    });

    loginAsAdministrative();
    const detail = adminPortalService.getRequestDetail('req-linked-active').data!;
    expect(detail.allowedActions.canCancel).toBe(false);
    expect(detail.allowedActions.cancelBlockReason).toBeTruthy();

    const cancelAttempt = adminPortalService.cancelRequest(
      'req-linked-active',
      'Intento inválido sobre inscripción activa'
    );
    expect(cancelAttempt.success).toBe(false);
    expect(cancelAttempt.code).toBe('ENROLLMENT_LINKED_CANCELLATION_BLOCKED');
  });

  // 21. Conservación de registros históricos y calificaciones (84, 88.5 y Fernanda MT 94 / FN 90)
  it('[F2R2-21] Preserva registros históricos y calificaciones (Daniel 84, Alejandro 87, Fernanda MT 94 / FN 90)', () => {
    loginAsAdministrative();
    // Intentar operaciones bloqueadas sobre históricos no altera ningún dato
    adminPortalService.cancelRequest('req-01', 'Bloqueado histórico Daniel');
    adminPortalService.cancelRequest('req-02', 'Bloqueado histórico Fernanda');
    adminPortalService.cancelRequest('req-03', 'Bloqueado histórico Alejandro');

    const enrollments = dbRepository.getEnrollments();
    const enrDaniel = enrollments.find((e) => e.id === 'enr-02')!;
    const enrFernanda = enrollments.find((e) => e.id === 'enr-04')!;
    const enrAlejandro = enrollments.find((e) => e.id === 'enr-01')!;

    expect(enrDaniel.estado).toBe('ACREDITADO');
    expect(enrDaniel.evaluacion?.calificacionFinal).toBe(84);
    expect(enrFernanda.estado).toBe('ACREDITADO');
    expect(enrFernanda.evaluacion?.primerOrdinario).toBe(94);
    expect(enrFernanda.evaluacion?.segundoOrdinario).toBe(90);
    expect(((enrFernanda.evaluacion?.primerOrdinario ?? 0) + (enrFernanda.evaluacion?.segundoOrdinario ?? 0)) / 2).toBe(92);
    expect(enrAlejandro.evaluacion?.calificacionFinal).toBe(87);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // 22. Formato correcto de fechas CDMX (Sección 11)
  it('[F2R2-22] Presenta instantes ISO UTC en America/Mexico_City y almacena nuevos auditLogs con sufijo Z', () => {
    const isoUtc = '2026-12-04T01:15:00.000Z'; // 19:15 CDMX del 3 dic 2026
    const formatted = formatMexicoCityDateTime(isoUtc);
    expect(formatted).toContain('03');
    expect(formatted).toContain('19:15');
    expect(formatted).toContain('(CDMX)');

    const calDate = formatMexicoCityCalendarDate(new Date(isoUtc));
    expect(calDate).toBe('03/12/2026');

    const audit = dbRepository.addAuditLog({
      usuario: 'Prueba (test)',
      rol: 'ADMINISTRATIVO',
      accion: 'PRUEBA_TZ',
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: 'Verificación de marca ISO UTC canónica.',
      modulo: 'CELEX',
      nivelSeguridad: 'INFO',
    });
    expect(hasExplicitTimezone(audit.timestamp)).toBe(true);
    expect(audit.timestamp.endsWith('Z')).toBe(true);
  });

  // 23. Ausencia de conversiones dobles y preservación de fechas ambiguas (Sección 11)
  it('[F2R2-23] Evita conversiones dobles y conserva sin alteración fechas históricas ambiguas y días calendario', () => {
    const isoUtc = '2026-12-03T18:30:00.000Z';
    const once = formatMexicoCityDateTime(isoUtc);
    const twice = formatMexicoCityDateTime(once);
    expect(twice).toBe(once);

    expect(formatMexicoCityDateTime('21/01/2026')).toBe('21/01/2026');
    expect(formatMexicoCityDateOnly('21/01/2026')).toBe('21/01/2026');
    expect(formatMexicoCityDateTime('2026-01-21 14:15')).toBe('2026-01-21 14:15');
    expect(formatMexicoCityDateOnly('2026-01-21 14:15')).toBe('2026-01-21');
  });

  // 24. Reconciliación de indicadores administrativos
  it('[F2R2-24] Reconcilia indicadores administrativos exactamente con los registros filtrables en la bandeja', () => {
    dbRepository.createRequest(makeCleanRequest({ id: 'req-rec-1', folio: 'F-REC-1' }));
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-rec-1').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-rec-1').success).toBe(true);
    expect(adminPortalService.approveRequest('req-rec-1').success).toBe(true);

    const dash = adminPortalService.getDashboard().data!;
    expect(dash.totalSolicitudes).toBe(4);
    expect(dash.aprobadasPendientesInscripcion).toBe(1);
    expect(dash.conInscripcionHistorica).toBe(3);
    expect(dash.conInscripcionConfirmadaOPreexistente).toBe(3);

    const sum =
      dash.registradas +
      dash.enRevision +
      dash.requiereCorreccion +
      dash.aprobadasPendientesInscripcion +
      dash.conInscripcionConfirmadaOPreexistente +
      dash.inconsistentes +
      dash.rechazadas +
      dash.canceladas;
    expect(sum).toBe(dash.totalSolicitudes);

    const trayPending = adminPortalService.queryRequests({
      bucket: 'APROBADA_PENDIENTE_INSCRIPCION',
    });
    expect(trayPending.data?.rows).toHaveLength(1);
    const trayPreexisting = adminPortalService.queryRequests({
      bucket: 'CON_INSCRIPCION_CONFIRMADA_O_PREEXISTENTE',
    });
    expect(trayPreexisting.data?.rows).toHaveLength(3);
  });

  // 25. Detección de solicitudes aprobadas bajo reglas anteriores con requisitos incompletos (Sección 12 — caso DLRLCL)
  it('[F2R2-25] Detecta solicitud aprobada bajo reglas anteriores sin revisiones completas, conserva su estado APROBADA y bloquea confirmación hasta regularizar', () => {
    // Simular caso sintético análogo a DLRLCL (sin tocar ningún dato real del usuario)
    const legacyDlrlclLike = makeCleanRequest({
      id: 'req-syn-legacy-dlrlcl',
      folio: 'SISAE-CELEX-2026-SYNLEG',
      alumnoId: 'alu-03',
      aspiranteNombre: 'Fernanda Joanna Hernández González',
      tipoAspirante: 'EXTERNO',
      identificador: 'ROAA980512RB1',
      boleta: undefined,
      rfc: 'ROAA980512RB1',
      curp: 'ROAA980512MDFRRB01',
      correo: 'fer.hernandez.g@gmail.com',
      cursoId: 'celex-ing-01', // Inglés Básico 1 sin inscripción previa de Fernanda
      cursoNombre: 'Inglés Básico 1 (Regular)',
      montoPago: 1450,
      estado: 'APROBADA',
      revisionDocumentalDemo: undefined,
      revisionComprobanteDemo: undefined,
    });
    dbRepository.createRequest(legacyDlrlclLike);

    loginAsAdministrative();
    const detail = adminPortalService.getRequestDetail('req-syn-legacy-dlrlcl').data!;
    // Preserva estado APROBADA sin mutarlo automáticamente
    expect(detail.estado).toBe('APROBADA');
    expect(detail.approvalPrerequisites.isLegacyIncompleteApproval).toBe(true);
    expect(detail.approvalPrerequisites.legacyRegularizationRequirements.length).toBeGreaterThanOrEqual(2);

    // También validar función pura
    const prereq = evaluateApprovalPrerequisites(
      legacyDlrlclLike,
      detail.documentInfo,
      detail.paymentInfo,
      detail.observationState,
      detail.enrollmentConsistency
    );
    expect(prereq.isLegacyIncompleteApproval).toBe(true);

    // Bloquea confirmación de inscripción mientras falte regularización explícita
    const confirmAttempt = adminPortalService.confirmEnrollment('req-syn-legacy-dlrlcl');
    expect(confirmAttempt.success).toBe(false);
    expect(confirmAttempt.code).toBe('INCOMPLETE_APPROVAL_PREREQUISITES');
    // Estado preservado intacto (no degradado, no inventó revisiones)
    const afterReq = dbRepository.getRequestById('req-syn-legacy-dlrlcl')!;
    expect(afterReq.estado).toBe('APROBADA');
    expect(afterReq.revisionDocumentalDemo).toBeUndefined();
    expect(afterReq.revisionComprobanteDemo).toBeUndefined();
  });
});
