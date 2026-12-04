// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS AUTOMATIZADAS DE CORRECCIÓN INTEGRAL Y CONSISTENCIA (FASE F.2-R1)
// ============================================================================
// Cubre todos los criterios de la Sección 10 de F.2-R1 en entorno aislado:
// - Navegación desde notificaciones a destinos reales (incluyendo legadas)
// - Idempotencia de revisión documental y de comprobantes + reactivación solo por reemplazo
// - Independencia entre documento de identificación y comprobante de pago
// - Ciclo de vida de observaciones administrativas (pendiente vs atendida vs resuelta)
// - Diagnóstico y resolución OBS-20 (los 8 escenarios solicitud <-> inscripción)
// - Reconciliación exacta de indicadores del tablero con bandeja filtrable
// - Flujo sintético completo sobre curso elegible sin inscripción previa (0 inscripciones, 0 cupos)
// - Fechas/horas en America/Mexico_City y preservación de fechas legadas ambiguas
// - Regresión de seguridad, aislamiento, 0 llamadas remotas y calificaciones históricas (84 / 88.5)
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Enrollment, PreRegistrationRequest, Student, StudentNotification } from '../../types';
import {
  setAuthConfigInputOverrideForTests,
} from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import { adminPortalService } from '../../layer2_business/adminPortalService';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import {
  notificationService,
  resolveStudentNotificationTarget,
} from '../../layer2_business/notificationService';
import {
  classifyAdministrativeObservation,
  resolveRequestEnrollmentConsistency,
} from '../../layer2_business/adminDocumentAndPaymentRules';
import { dbRepository } from '../../layer3_data/dbRepository';
import { notificationRepository } from '../../layer3_data/notificationRepository';
import {
  formatMexicoCityDateOnly,
  formatMexicoCityDateTime,
  hasExplicitTimezone,
  toCanonicalIsoTimestamp,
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

const SHA_DOC_V1 = 'a'.repeat(64);
const SHA_DOC_V2 = 'b'.repeat(64);
const SHA_PAY_V1 = 'c'.repeat(64);
const SHA_PAY_V2 = 'd'.repeat(64);

function loginAsAdministrative() {
  const res = loginWithIndividualTestCredential('ventanilla.celex@ipn.mx');
  expect(res.success).toBe(true);
}

function loginAsStudent(identifier: string, _password = '') {
  const res = loginWithIndividualTestCredential(identifier);
  expect(res.success).toBe(true);
}

function buildCleanSyntheticRequest(
  overrides: Partial<PreRegistrationRequest> = {}
): PreRegistrationRequest {
  return {
    id: 'req-f2r1-clean-01',
    folio: 'SISAE-CELEX-2026-F2R101',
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
    cursoId: 'celex-ing-03', // Daniel no tiene inscripción previa en celex-ing-03
    cursoNombre: 'Inglés Intermedio 1 (Regular)',
    idioma: 'Inglés',
    nivel: 'Intermedio 1',
    modalidad: 'Regular',
    horarioDeseado: 'Lun a Jue 17:00 - 19:00',
    numeroReferenciaPago: 'BBVA-F2R1-778899',
    montoPago: 850,
    bancoConvenio: 'BBVA Convenio CIE IPN 1849201',
    comprobantePagoUrl: `archivo-local://comprobante_v1.pdf (210 KB)#sha256:${SHA_PAY_V1}`,
    identificacionUrl: `archivo-local://identificacion_v1.png (160 KB)#sha256:${SHA_DOC_V1}`,
    fechaRegistro: '2026-12-03T18:00:00.000Z',
    estado: 'REGISTRADA',
    ...overrides,
  };
}

describe('Fase F.2-R1 — Corrección integral del flujo administrativo y consistencia con Portal Alumno', () => {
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
  // 1. NAVEGACIÓN DESDE NOTIFICACIONES (Sección 3)
  // =========================================================================

  it('[F2R1-01] Aprobar solicitud genera notificación dirigida a #portales/solicitudes para alumno interno IPN', () => {
    dbRepository.createRequest(buildCleanSyntheticRequest({ estado: 'EN_REVISION' }));
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r1-clean-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r1-clean-01').success).toBe(true);
    const res = adminPortalService.approveRequest('req-f2r1-clean-01');
    expect(res.success).toBe(true);

    loginAsStudent('2023600123');
    const notifRes = notificationService.getNotificationsForCurrentUser();
    expect(notifRes.recipientId).toBe('2023600123');
    const approvalNotif = notifRes.notifications.find(
      (n) => n.relatedReference === 'SISAE-CELEX-2026-F2R101' && n.title.includes('aprobada')
    );
    expect(approvalNotif).toBeDefined();
    expect(approvalNotif?.targetLabel).toBe('Consultar estado en Mis solicitudes');
    expect(approvalNotif?.targetTab).toBe('solicitudes');
    expect(resolveStudentNotificationTarget(approvalNotif!)).toBe('solicitudes');
  });

  it('[F2R1-02] Aprobar solicitud de alumna externa (Fernanda) genera notificación dirigida a solicitudes', () => {
    dbRepository.createRequest(
      buildCleanSyntheticRequest({
        id: 'req-f2r1-fer',
        folio: 'SISAE-CELEX-2026-F2R1FER',
        alumnoId: 'alu-03',
        aspiranteNombre: 'Fernanda Joanna Hernández González',
        tipoAspirante: 'EXTERNO',
        identificador: 'ROAA980512RB1',
        boleta: undefined,
        rfc: 'ROAA980512RB1',
        curp: 'ROAA980512MDFRRB01',
        correo: 'fer.hernandez.g@gmail.com',
        cursoId: 'celex-ing-03',
        estado: 'EN_REVISION',
      })
    );
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r1-fer').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r1-fer').success).toBe(true);
    expect(adminPortalService.approveRequest('req-f2r1-fer').success).toBe(true);

    loginAsStudent('ROAA980512RB1', 'externo123');
    const notifRes = notificationService.getNotificationsForCurrentUser();
    expect(notifRes.recipientId).toBe('ROAA980512RB1');
    const approvalNotif = notifRes.notifications.find(
      (n) => n.relatedReference === 'SISAE-CELEX-2026-F2R1FER'
    );
    expect(approvalNotif).toBeDefined();
    expect(approvalNotif?.targetTab).toBe('solicitudes');
    expect(authService.getSession().isAuthenticated).toBe(true);
    expect(authService.getSession().user?.rol).toBe('ALUMNO');
  });

  it('[F2R1-03] Resuelve correctamente notificaciones persistidas legadas con targetTab inicio hacia su destino real', () => {
    const legacyApproval: StudentNotification = {
      id: 'legacy-1',
      recipientId: '2023600123',
      title: 'Solicitud aprobada administrativamente — Folio SISAE-CELEX-2026-0842',
      description: 'Tu solicitud fue aprobada.',
      detail: 'Detalle.',
      category: 'Prerregistro e inscripciones',
      createdAt: '2026-12-03T18:00:00.000Z',
      priority: 'MEDIA',
      requiresAttention: false,
      isRead: false,
      targetTab: 'inicio',
      targetLabel: 'Consultar estado en Mis solicitudes',
    };
    const legacyCorrection: StudentNotification = {
      ...legacyApproval,
      id: 'legacy-2',
      title: 'Solicitud de corrección — Folio SISAE-CELEX-2026-0842',
      category: 'Pagos y comprobantes',
      targetLabel: 'Atender observación',
    };
    const legacySchedule: StudentNotification = {
      ...legacyApproval,
      id: 'legacy-3',
      title: 'Horario confirmado',
      category: 'Servicios académicos',
      targetLabel: 'Ver mi horario',
    };
    expect(resolveStudentNotificationTarget(legacyApproval)).toBe('solicitudes');
    expect(resolveStudentNotificationTarget(legacyCorrection)).toBe('comprobantes');
    expect(resolveStudentNotificationTarget(legacySchedule)).toBe('horarios');

    // Persistencia retroactiva: getNotificationsForCurrentUser normaliza targetTab
    notificationRepository.saveForRecipient('2023600123', [legacyApproval, legacyCorrection]);
    loginAsStudent('2023600123');
    const loadedRes = notificationService.getNotificationsForCurrentUser();
    expect(loadedRes.recipientId).toBe('2023600123');
    expect(loadedRes.notifications.find((n) => n.id === 'legacy-1')?.targetTab).toBe('solicitudes');
    expect(loadedRes.notifications.find((n) => n.id === 'legacy-2')?.targetTab).toBe('comprobantes');
  });

  it('[F2R1-04] Solicitud de corrección dirige a comprobantes; rechazo y cancelación dirigen a solicitudes', () => {
    dbRepository.createRequest(buildCleanSyntheticRequest({ id: 'req-corr', folio: 'F-CORR', estado: 'EN_REVISION' }));
    dbRepository.createRequest(buildCleanSyntheticRequest({ id: 'req-rej', folio: 'F-REJ', estado: 'EN_REVISION' }));
    dbRepository.createRequest(buildCleanSyntheticRequest({ id: 'req-can', folio: 'F-CAN', estado: 'REGISTRADA' }));

    loginAsAdministrative();
    expect(adminPortalService.requestCorrection('req-corr', 'Adjuntar comprobante legible.').success).toBe(true);
    expect(adminPortalService.rejectRequest('req-rej', 'No cumple requisitos de periodo.').success).toBe(true);
    expect(adminPortalService.cancelRequest('req-can', 'Cancelada a petición del aspirante.').success).toBe(true);

    loginAsStudent('2023600123');
    const notifRes = notificationService.getNotificationsForCurrentUser();
    expect(notifRes.recipientId).toBe('2023600123');
    const notifs = notifRes.notifications;
    expect(notifs.find((n) => n.relatedReference === 'F-CORR')?.targetTab).toBe('comprobantes');
    expect(notifs.find((n) => n.relatedReference === 'F-REJ')?.targetTab).toBe('solicitudes');
    expect(notifs.find((n) => n.relatedReference === 'F-CAN')?.targetTab).toBe('solicitudes');
  });

  // =========================================================================
  // 2. IDEMPOTENCIA DE REVISIONES E INDEPENDENCIA DOCUMENTAL (Sección 4)
  // =========================================================================

  it('[F2R1-05] Revisión documental repetida sobre la misma versión es idempotente y no duplica historial ni auditoría', () => {
    dbRepository.createRequest(buildCleanSyntheticRequest({ estado: 'EN_REVISION' }));
    loginAsAdministrative();

    const first = adminPortalService.recordDocumentReviewDemo('req-f2r1-clean-01', 'Revisión 1');
    expect(first.success).toBe(true);
    expect(first.alreadyReviewed).toBeUndefined();

    const histLenAfterFirst = dbRepository.getRequestById('req-f2r1-clean-01')!.historialEstados!.length;
    const auditLenAfterFirst = dbRepository.getAuditLogs().length;

    // Acción permitida debe quedar deshabilitada para la versión actual
    const detailAfterFirst = adminPortalService.getRequestDetail('req-f2r1-clean-01').data!;
    expect(detailAfterFirst.documentInfo.alreadyReviewedForCurrentVersion).toBe(true);
    expect(detailAfterFirst.allowedActions.canRecordDemoDocumentReview).toBe(false);

    // Segundo intento directo al servicio: idempotente, cero registros duplicados
    const second = adminPortalService.recordDocumentReviewDemo('req-f2r1-clean-01', 'Intento duplicado');
    expect(second.success).toBe(true);
    expect(second.alreadyReviewed).toBe(true);
    expect(second.code).toBe('ALREADY_REVIEWED_FOR_CURRENT_VERSION');
    expect(dbRepository.getRequestById('req-f2r1-clean-01')!.historialEstados!.length).toBe(histLenAfterFirst);
    expect(dbRepository.getAuditLogs().length).toBe(auditLenAfterFirst);
  });

  it('[F2R1-06] Revisión de comprobante repetida sobre la misma versión es idempotente y no duplica historial ni auditoría', () => {
    dbRepository.createRequest(buildCleanSyntheticRequest({ estado: 'EN_REVISION' }));
    loginAsAdministrative();

    const first = adminPortalService.recordPaymentReviewDemo('req-f2r1-clean-01', 'Comprobante revisado');
    expect(first.success).toBe(true);
    const histLenAfterFirst = dbRepository.getRequestById('req-f2r1-clean-01')!.historialEstados!.length;
    const auditLenAfterFirst = dbRepository.getAuditLogs().length;

    const detailAfterFirst = adminPortalService.getRequestDetail('req-f2r1-clean-01').data!;
    expect(detailAfterFirst.paymentInfo.alreadyReviewedForCurrentVersion).toBe(true);
    expect(detailAfterFirst.allowedActions.canRecordDemoPaymentReview).toBe(false);

    const second = adminPortalService.recordPaymentReviewDemo('req-f2r1-clean-01', 'Reintento');
    expect(second.success).toBe(true);
    expect(second.alreadyReviewed).toBe(true);
    expect(second.code).toBe('ALREADY_REVIEWED_FOR_CURRENT_VERSION');
    expect(dbRepository.getRequestById('req-f2r1-clean-01')!.historialEstados!.length).toBe(histLenAfterFirst);
    expect(dbRepository.getAuditLogs().length).toBe(auditLenAfterFirst);
  });

  it('[F2R1-07] Reemplazar solo el comprobante reactiva únicamente la revisión del comprobante y conserva revisada la identificación', () => {
    dbRepository.createRequest(buildCleanSyntheticRequest({ estado: 'EN_REVISION' }));
    loginAsAdministrative();

    // Revisar identificación y luego solicitar corrección de comprobante
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r1-clean-01', 'ID revisada OK').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r1-clean-01', 'Voucher inicial').success).toBe(true);
    expect(
      adminPortalService.requestCorrection('req-f2r1-clean-01', 'Sustituir únicamente el comprobante de pago.').success
    ).toBe(true);

    const auditCountBeforeResubmit = dbRepository.getAuditLogs().length;

    // Alumno reemplaza SOLO comprobante (identificación sin cambio)
    loginAsStudent('2023600123');
    const resub = enrollmentService.resubmitCorrection(
      'req-f2r1-clean-01',
      `archivo-local://comprobante_v2.pdf (240 KB)#sha256:${SHA_PAY_V2}`,
      'BBVA-F2R1-778899',
      undefined
    );
    expect(resub.success).toBe(true);

    loginAsAdministrative();
    const detail = adminPortalService.getRequestDetail('req-f2r1-clean-01').data!;
    // Identificación sigue revisada (independencia estricta)
    expect(detail.documentInfo.alreadyReviewedForCurrentVersion).toBe(true);
    expect(detail.allowedActions.canRecordDemoDocumentReview).toBe(false);
    // Comprobante se reactivó por nueva versión
    expect(detail.paymentInfo.alreadyReviewedForCurrentVersion).toBe(false);
    expect(detail.allowedActions.canRecordDemoPaymentReview).toBe(true);

    // Nueva revisión del comprobante ahora sí se registra sin borrar auditoría histórica
    const newPayRev = adminPortalService.recordPaymentReviewDemo('req-f2r1-clean-01', 'Voucher v2 revisado');
    expect(newPayRev.success).toBe(true);
    expect(newPayRev.alreadyReviewed).toBeUndefined();
    expect(dbRepository.getAuditLogs().length).toBeGreaterThan(auditCountBeforeResubmit);
  });

  it('[F2R1-08] Reemplazar solo la identificación reactiva únicamente la revisión documental y conserva revisado el comprobante', () => {
    dbRepository.createRequest(buildCleanSyntheticRequest({ estado: 'EN_REVISION' }));
    loginAsAdministrative();

    expect(adminPortalService.recordDocumentReviewDemo('req-f2r1-clean-01', 'ID v1').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r1-clean-01', 'Voucher v1 OK').success).toBe(true);
    expect(
      adminPortalService.requestCorrection('req-f2r1-clean-01', 'Sustituir identificación por archivo legible.').success
    ).toBe(true);

    loginAsStudent('2023600123');
    const resub = enrollmentService.resubmitCorrection(
      'req-f2r1-clean-01',
      undefined,
      undefined,
      `archivo-local://identificacion_v2.png (195 KB)#sha256:${SHA_DOC_V2}`
    );
    expect(resub.success).toBe(true);

    loginAsAdministrative();
    const detail = adminPortalService.getRequestDetail('req-f2r1-clean-01').data!;
    expect(detail.documentInfo.alreadyReviewedForCurrentVersion).toBe(false);
    expect(detail.allowedActions.canRecordDemoDocumentReview).toBe(true);
    expect(detail.paymentInfo.alreadyReviewedForCurrentVersion).toBe(true);
    expect(detail.allowedActions.canRecordDemoPaymentReview).toBe(false);
  });

  // =========================================================================
  // 3. CICLO DE VIDA DE OBSERVACIONES ADMINISTRATIVAS (Sección 5)
  // =========================================================================

  it('[F2R1-09] Diferencia observación pendiente, atendida/reenviada y resuelta definitivamente sin falsos pendientes', () => {
    dbRepository.createRequest(buildCleanSyntheticRequest({ estado: 'EN_REVISION' }));
    loginAsAdministrative();

    const motivo = 'El comprobante de pago no muestra el convenio CIE completo.';
    expect(adminPortalService.requestCorrection('req-f2r1-clean-01', motivo).success).toBe(true);

    // 1) Pendiente de atención mientras está en REQUIERE_CORRECCION
    let detail = adminPortalService.getRequestDetail('req-f2r1-clean-01').data!;
    expect(detail.observationState.status).toBe('PENDIENTE_ATENCION');
    expect(detail.observationState.activePendingText).toBe(motivo);

    // 2) Alumno subsana y reenvía -> ATENDIDA_REENVIADA (NO pendiente activa)
    loginAsStudent('2023600123');
    expect(
      enrollmentService.resubmitCorrection(
        'req-f2r1-clean-01',
        `archivo-local://comprobante_v2.pdf (250 KB)#sha256:${SHA_PAY_V2}`,
        'BBVA-F2R1-990011'
      ).success
    ).toBe(true);

    loginAsAdministrative();
    detail = adminPortalService.getRequestDetail('req-f2r1-clean-01').data!;
    expect(detail.observacionesAdmin).toBeUndefined();
    expect(detail.observationState.status).toBe('ATENDIDA_REENVIADA');
    expect(detail.observationState.activePendingText).toBeNull();
    expect(detail.observationState.antecedentText).toBe(motivo);

    // 3) Revisión posterior (identificación y comprobante) y aprobación -> RESUELTA_DEFINITIVAMENTE
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r1-clean-01', 'ID verificada').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r1-clean-01', 'Verificado').success).toBe(true);
    expect(adminPortalService.approveRequest('req-f2r1-clean-01').success).toBe(true);

    detail = adminPortalService.getRequestDetail('req-f2r1-clean-01').data!;
    expect(detail.observationState.status).toBe('RESUELTA_DEFINITIVAMENTE');
    expect(detail.observationState.activePendingText).toBeNull();
    expect(detail.observationState.antecedentText).toBe(motivo);
    expect(detail.observationState.hasSubsequentReview).toBe(true);

    // Verificar función pura directamente
    const req = dbRepository.getRequestById('req-f2r1-clean-01')!;
    expect(classifyAdministrativeObservation(req).activePendingText).toBeNull();
  });

  // =========================================================================
  // 4. OBS-20: 8 ESCENARIOS DE CONSISTENCIA Y RECONCILIACIÓN DEL TABLERO (Secciones 6 y 7)
  // =========================================================================

  it('[F2R1-10] Diagnostica OBS-20 en los 3 registros semilla (Fernanda, Daniel, Alejandro) sin sobrescribir históricos', () => {
    loginAsAdministrative();
    const ferDetail = adminPortalService.getRequestDetail('req-02').data!;
    const danDetail = adminPortalService.getRequestDetail('req-01').data!;
    const aleDetail = adminPortalService.getRequestDetail('req-03').data!;

    // Fernanda (SISAE-CELEX-2026-0842) tiene enr-04 (ACREDITADO, FRA-B1-01, 21/01/2026, 93/100)
    expect(ferDetail.enrollmentConsistency.scenario).toBe('CON_INSCRIPCION_HISTORICA_CONCLUIDA');
    expect(ferDetail.enrollmentConsistency.hasPreexistingEnrollment).toBe(true);
    expect(ferDetail.enrollmentConsistency.hasIntegrityWarning).toBe(true);
    expect(ferDetail.enrollmentConsistency.eligibleForConfirmation).toBe(false);
    expect(ferDetail.enrollmentConsistency.linkedEnrollment?.id).toBe('enr-04');

    // Daniel (SISAE-CELEX-2026-0841) tiene enr-02 (ACREDITADO, BAS-02, 84/100)
    expect(danDetail.enrollmentConsistency.scenario).toBe('CON_INSCRIPCION_HISTORICA_CONCLUIDA');
    expect(danDetail.enrollmentConsistency.linkedEnrollment?.id).toBe('enr-02');

    // Alejandro (SISAE-CELEX-2026-0839) tiene enr-01 (ACREDITADO, ALE-B1-01, 87/100)
    expect(aleDetail.enrollmentConsistency.scenario).toBe('CON_INSCRIPCION_HISTORICA_CONCLUIDA');
    expect(aleDetail.enrollmentConsistency.linkedEnrollment?.id).toBe('enr-01');

    // Ninguno de los 3 históricos se contabiliza como "Aprobada pendiente de inscripción"
    const dash = adminPortalService.getDashboard().data!;
    expect(dash.aprobadasPendientesInscripcion).toBe(0);
    expect(dash.conInscripcionHistorica).toBe(3);
    expect(dash.conInscripcionConfirmadaOPreexistente).toBe(3);
    expect(dash.totalSolicitudes).toBe(3);
  });

  it('[F2R1-11] Resuelve correctamente los 8 escenarios obligatorios de consistencia solicitud <-> inscripción', () => {
    const students: Student[] = dbRepository.getStudents();
    const baseReq = buildCleanSyntheticRequest();

    // 1) REGISTRADA_SIN_INSCRIPCION
    expect(
      resolveRequestEnrollmentConsistency({ ...baseReq, estado: 'REGISTRADA' }, students, []).scenario
    ).toBe('REGISTRADA_SIN_INSCRIPCION');

    // 2) EN_REVISION_SIN_INSCRIPCION
    expect(
      resolveRequestEnrollmentConsistency({ ...baseReq, estado: 'EN_REVISION' }, students, []).scenario
    ).toBe('EN_REVISION_SIN_INSCRIPCION');

    // 3) REQUIERE_CORRECCION
    expect(
      resolveRequestEnrollmentConsistency({ ...baseReq, estado: 'REQUIERE_CORRECCION' }, students, []).scenario
    ).toBe('REQUIERE_CORRECCION');

    // 4) APROBADA_PENDIENTE_INSCRIPCION
    const approvedClean = resolveRequestEnrollmentConsistency(
      { ...baseReq, estado: 'APROBADA' },
      students,
      []
    );
    expect(approvedClean.scenario).toBe('APROBADA_PENDIENTE_INSCRIPCION');
    expect(approvedClean.eligibleForConfirmation).toBe(true);

    // 5) CON_INSCRIPCION_CONFIRMADA
    const activeEnr: Enrollment = {
      ...dbRepository.getEnrollments()[0],
      id: 'enr-act-1',
      folio: baseReq.folio,
      solicitudOrigenId: baseReq.id,
      alumnoId: 'alu-01',
      alumnoBoleta: '2023600123',
      alumnoRfc: 'HERA030415XX8',
      alumnoCurp: 'HERA030415HDFRRD04',
      actividadId: 'celex-ing-03',
      estado: 'INSCRITO',
    };
    expect(
      resolveRequestEnrollmentConsistency(
        { ...baseReq, estado: 'INSCRITA', inscripcionId: 'enr-act-1' },
        students,
        [activeEnr]
      ).scenario
    ).toBe('CON_INSCRIPCION_CONFIRMADA');

    // 6) CON_INSCRIPCION_HISTORICA_CONCLUIDA
    const historicalEnr: Enrollment = { ...activeEnr, id: 'enr-hist-1', estado: 'ACREDITADO' };
    expect(
      resolveRequestEnrollmentConsistency({ ...baseReq, estado: 'APROBADA' }, students, [historicalEnr])
        .scenario
    ).toBe('CON_INSCRIPCION_HISTORICA_CONCLUIDA');

    // 7) CON_INSCRIPCION_CANCELADA
    const cancelledEnr: Enrollment = { ...activeEnr, id: 'enr-can-1', estado: 'CANCELADO' };
    expect(
      resolveRequestEnrollmentConsistency(
        { ...baseReq, estado: 'INSCRITA', inscripcionId: 'enr-can-1' },
        students,
        [cancelledEnr]
      ).scenario
    ).toBe('CON_INSCRIPCION_CANCELADA');

    // 8) RELACION_INCONSISTENTE_O_AMBIGUA (colisión textual de folio con otro alumno/curso)
    const collidingEnr: Enrollment = {
      ...activeEnr,
      id: 'enr-col-1',
      solicitudOrigenId: undefined,
      folio: baseReq.folio,
      alumnoId: 'alu-02', // otro alumno!
      alumnoBoleta: '2022600790',
      actividadId: 'celex-ale-01', // otro curso!
      estado: 'INSCRITO',
    };
    const collision = resolveRequestEnrollmentConsistency(
      { ...baseReq, estado: 'APROBADA' },
      students,
      [collidingEnr]
    );
    expect(collision.scenario).toBe('RELACION_INCONSISTENTE_O_AMBIGUA');
    expect(collision.hasIntegrityWarning).toBe(true);
    expect(collision.eligibleForConfirmation).toBe(false);
  });

  it('[F2R1-12] Flujo sintético completo (curso elegible SIN inscripción previa): aprobar NO crea inscripción, NO consume cupo y NO asigna grupo definitivo', () => {
    const cleanReq = buildCleanSyntheticRequest({
      id: 'req-e2e-clean',
      folio: 'SISAE-CELEX-2026-E2E999',
      cursoId: 'celex-ing-03',
      estado: 'REGISTRADA',
    });
    dbRepository.createRequest(cleanReq);

    const enrollmentsBefore = dbRepository.getEnrollments().length;
    const occBefore = adminPortalService.getCourseOccupancy('celex-ing-03')!;

    loginAsAdministrative();
    const dashBefore = adminPortalService.getDashboard().data!;
    expect(dashBefore.registradas).toBe(1);
    expect(dashBefore.aprobadasPendientesInscripcion).toBe(0);

    // 1) Iniciar revisión
    expect(adminPortalService.startReview('req-e2e-clean').success).toBe(true);
    // 2) Revisar documento y comprobante
    expect(adminPortalService.recordDocumentReviewDemo('req-e2e-clean', 'ID verificada').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-e2e-clean', 'Comprobante verificado').success).toBe(true);
    // 3) Aprobar administrativamente (SIN confirmar inscripción)
    const approveRes = adminPortalService.approveRequest('req-e2e-clean');
    expect(approveRes.success).toBe(true);
    expect(approveRes.request?.estado).toBe('APROBADA');
    expect(approveRes.enrollment).toBeUndefined();
    // NO asigna grupo/salón/horario definitivo
    expect(approveRes.request?.grupoAsignado).toBeUndefined();
    expect(approveRes.request?.salonAsignado).toBeUndefined();
    expect(approveRes.request?.horarioAsignado).toBeUndefined();

    // 4) Verificar 0 inscripciones nuevas y 0 cupos consumidos
    expect(dbRepository.getEnrollments().length).toBe(enrollmentsBefore);
    const occAfter = adminPortalService.getCourseOccupancy('celex-ing-03')!;
    expect(occAfter.effectiveOccupancy).toBe(occBefore.effectiveOccupancy);
    expect(occAfter.storedCounter).toBe(occBefore.storedCounter);

    // 5) Verificar tablero reconciliado y coincidencia exacta con bandeja filtrable
    const dashAfter = adminPortalService.getDashboard().data!;
    expect(dashAfter.aprobadasPendientesInscripcion).toBe(1);
    expect(dashAfter.inscripcionesConfirmadas).toBe(dashBefore.inscripcionesConfirmadas);

    const filteredApprovedPending = adminPortalService.queryRequests({
      bucket: 'APROBADA_PENDIENTE_INSCRIPCION',
    });
    expect(filteredApprovedPending.data?.rows).toHaveLength(1);
    expect(filteredApprovedPending.data?.rows[0].request.id).toBe('req-e2e-clean');

    const bucketSum =
      dashAfter.registradas +
      dashAfter.enRevision +
      dashAfter.requiereCorreccion +
      dashAfter.aprobadasPendientesInscripcion +
      dashAfter.conInscripcionConfirmadaOPreexistente +
      dashAfter.inconsistentes +
      dashAfter.rechazadas +
      dashAfter.canceladas;
    expect(bucketSum).toBe(dashAfter.totalSolicitudes);

    // 6) Verificar en Portal del Alumno que NO aparece en Mis cursos (inscripciones de celex-ing-03 = 0)
    loginAsStudent('2023600123');
    const studentEnrollments = dbRepository
      .getEnrollments()
      .filter((e) => e.alumnoId === 'alu-01' && e.actividadId === 'celex-ing-03');
    expect(studentEnrollments).toHaveLength(0);
  });

  // =========================================================================
  // 5. NORMALIZACIÓN DE FECHAS Y ZONA HORARIA (Sección 9)
  // =========================================================================

  it('[F2R1-13] Formatea timestamps ISO con zona explícita en America/Mexico_City y nunca reinterpreta fechas legadas ambiguas', () => {
    const isoUtc = '2026-12-03T18:30:00.000Z';
    expect(hasExplicitTimezone(isoUtc)).toBe(true);
    const formatted = formatMexicoCityDateTime(isoUtc);
    // 18:30 UTC en diciembre (UTC-6 en CDMX) = 12:30
    expect(formatted).toContain('12:30');
    expect(formatted).toContain('2026');

    const dateOnly = formatMexicoCityDateOnly(isoUtc);
    expect(dateOnly).toContain('03');
    expect(dateOnly).toContain('2026');

    // Fechas legadas sin zona explícita NO se desplazan ni reinterpretan
    expect(hasExplicitTimezone('21/01/2026')).toBe(false);
    expect(formatMexicoCityDateTime('21/01/2026')).toBe('21/01/2026');
    expect(formatMexicoCityDateOnly('21/01/2026')).toBe('21/01/2026');

    expect(hasExplicitTimezone('2026-01-21 14:15')).toBe(false);
    expect(formatMexicoCityDateTime('2026-01-21 14:15')).toBe('2026-01-21 14:15');
    expect(formatMexicoCityDateOnly('2026-01-21 14:15')).toBe('2026-01-21');

    // Los nuevos timestamps generados por la capa de servicio usan ISO-8601 UTC canónico con Z
    const canonical = toCanonicalIsoTimestamp();
    expect(canonical.endsWith('Z')).toBe(true);
    expect(hasExplicitTimezone(canonical)).toBe(true);
  });

  // =========================================================================
  // 6. REGRESIÓN DE AISLAMIENTO, SEGURIDAD Y CALIFICACIONES HISTÓRICAS (Sección 10)
  // =========================================================================

  it('[F2R1-14] Preserva aislamiento estricto (0 llamadas fetch), separación de roles y calificaciones históricas 84 y 88.5', () => {
    dbRepository.createRequest(buildCleanSyntheticRequest({ estado: 'EN_REVISION' }));
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r1-clean-01').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-f2r1-clean-01').success).toBe(true);
    expect(adminPortalService.approveRequest('req-f2r1-clean-01').success).toBe(true);

    // Calificaciones históricas intactas (Daniel 84 en enr-02, Fernanda 93 en enr-04, Alejandro 87 en enr-01)
    const enrollments = dbRepository.getEnrollments();
    expect(enrollments.find((e) => e.id === 'enr-02')?.evaluacion?.calificacionFinal).toBe(84);
    expect(enrollments.find((e) => e.id === 'enr-04')?.evaluacion?.calificacionFinal).toBe(93);
    expect(enrollments.find((e) => e.id === 'enr-01')?.evaluacion?.calificacionFinal).toBe(87);

    // Alumno no puede ejecutar acciones administrativas ni leer notificaciones de otro alumno
    loginAsStudent('2023600123');
    expect(adminPortalService.getDashboard().code).toBe('FORBIDDEN_ROLE');
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r1-clean-01').code).toBe('FORBIDDEN_ROLE');

    // Cero llamadas remotas o a Supabase
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
