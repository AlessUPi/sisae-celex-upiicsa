// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS AUTOMATIZADAS DE LA FASE F.2-R3 (INTEGRIDAD TRANSVERSAL)
// ============================================================================
// Cubre las correcciones de F.2-R3 en entorno aislado DEMO_ISOLATED:
// - Homologación UTC/CDMX con prueba matemática para registros aud-<epochMs>
// - Preservación de fechas históricas ambiguas y orden cronológico real
// - Deduplicación demostrable (correlationId e instante UTC <= 2000ms)
// - Preservación de operaciones legítimas distintas con misma acción
// - Aclaración no destructiva en notificaciones históricas (0842) y estado de lectura
// - Homologación de contexto entre Mis solicitudes y Seguimiento de comprobantes
// - Reglas estructurales CSS anti-desbordamiento (sin overflow-x: hidden en modal admin)
// - Preservación de calificaciones (84, 88.5, Fernanda MT 94 / FN 90 -> 92) y 0 cupos
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Enrollment, PreRegistrationRequest, StudentNotification } from '../../types';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import { adminPortalService } from '../../layer2_business/adminPortalService';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import {
  notificationService,
  resolveNotificationAcademicClarification,
  resolveStudentNotificationTarget,
} from '../../layer2_business/notificationService';
import { dbRepository } from '../../layer3_data/dbRepository';
import { notificationRepository } from '../../layer3_data/notificationRepository';
import {
  formatMexicoCityDateTime,
  parseComparableTimestampMs,
  resolveVerifiableUtcTimestamp,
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

const SHA_ID_1 = 'a'.repeat(64);
const SHA_ID_2 = 'b'.repeat(64);
const SHA_PAY_1 = 'c'.repeat(64);

function loginAsAdministrative() {
  expect(loginWithIndividualTestCredential('ventanilla.celex@ipn.mx').success).toBe(true);
}

function loginAsStudent(id: string, _pwd = '') {
  expect(loginWithIndividualTestCredential(id).success).toBe(true);
}

function makeCleanRequest(
  overrides: Partial<PreRegistrationRequest> = {}
): PreRegistrationRequest {
  return {
    id: 'req-f2r3-01',
    folio: 'SISAE-CELEX-2026-F2R301',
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
    cursoId: 'celex-ing-03',
    cursoNombre: 'Inglés Intermedio 1 (Regular)',
    idioma: 'Inglés',
    nivel: 'Intermedio (INT-01)',
    modalidad: 'Regular',
    horarioDeseado: 'Lun a Jue 17:00 - 19:00',
    numeroReferenciaPago: 'BBVA-F2R3-887766',
    montoPago: 850,
    bancoConvenio: 'BBVA Convenio CIE IPN 1849201',
    comprobantePagoUrl: `archivo-local://comprobante_de_pago_celex_upiicsa_2026_muy_largo_sin_espacios_v1.pdf (245 KB)#sha256:${SHA_PAY_1}`,
    identificacionUrl: `archivo-local://identificacion_oficial_estudiante_ipn_upiicsa_2026_sin_espacios_v1.png (185 KB)#sha256:${SHA_ID_1}`,
    fechaRegistro: '2026-12-03T19:00:00.000Z',
    estado: 'EN_REVISION',
    ...overrides,
  };
}

describe('Fase F.2-R3 — Corrección final de aceptación manual e integridad transversal', () => {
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
  // 1. FECHAS UTC / CDMX, FECHAS HISTÓRICAS AMBIGUAS Y ORDEN CRONOLÓGICO (Sección 4)
  // =========================================================================

  it('[F2R3-01] Homologa timestamp heredado UTC (2026-12-04 00:19:00) probado por ID aud-<epochMs> a CDMX (03 dic 2026, 18:19)', () => {
    const exactUtcMs = Date.parse('2026-12-04T00:19:00.412Z');
    const legacyAuditId = `aud-${exactUtcMs}-x9k2a`;

    const resolved = resolveVerifiableUtcTimestamp('2026-12-04 00:19:00', legacyAuditId);
    expect(resolved).toBe('2026-12-04T00:19:00.000Z');

    const formatted = formatMexicoCityDateTime('2026-12-04 00:19:00', { recordId: legacyAuditId });
    expect(formatted).toContain('03');
    expect(formatted).toContain('18:19');
    expect(formatted).toContain('(CDMX)');

    // Idempotencia: cero conversiones dobles
    expect(formatMexicoCityDateTime(formatted, { recordId: legacyAuditId })).toBe(formatted);
  });

  it('[F2R3-02] No asume zona horaria ni altera fechas históricas ambiguas sin prueba determinista de UTC', () => {
    // Semilla con ID corto ('aud-01') o fechas sin segundos ('2026-01-21 14:15', '21/01/2026')
    expect(resolveVerifiableUtcTimestamp('2026-01-21 14:15', 'req-02')).toBeNull();
    expect(resolveVerifiableUtcTimestamp('21/01/2026', 'enr-04')).toBeNull();
    expect(resolveVerifiableUtcTimestamp('2026-12-04 00:19:00', 'aud-01')).toBeNull();
    // ID cuyo epoch NO coincide con el timestamp (desfase > 2s) -> no asume UTC
    expect(resolveVerifiableUtcTimestamp('2026-12-04 00:19:00', 'aud-1700000000000-abc')).toBeNull();

    expect(formatMexicoCityDateTime('2026-01-21 14:15', { recordId: 'req-02' })).toBe('2026-01-21 14:15');
    expect(formatMexicoCityDateTime('21/01/2026', { recordId: 'enr-04' })).toBe('21/01/2026');
    expect(formatMexicoCityDateTime('2026-12-04 00:19:00', { recordId: 'aud-01' })).toBe('2026-12-04 00:19:00');
  });

  it('[F2R3-03] Ordena cronológicamente de forma correcta eventos UTC, legados UTC verificables e históricos', () => {
    const t1 = parseComparableTimestampMs('2026-01-21 14:15', 'req-02')!;
    const legacyMs = Date.parse('2026-12-04T00:19:00.000Z');
    const t2 = parseComparableTimestampMs('2026-12-04 00:19:00', `aud-${legacyMs}-ab`)!;
    const t3 = parseComparableTimestampMs('2026-12-04T00:25:00.000Z', 'hist-1')!;

    expect(t1).toBeLessThan(t2);
    expect(t2).toBeLessThan(t3);
  });

  // =========================================================================
  // 2. DEDUPLICACIÓN DEMOSTRABLE Y PRESERVACIÓN DE EVENTOS LEGÍTIMOS (Sección 5)
  // =========================================================================

  it('[F2R3-04] Deduplica representación duplicada historialEstados + auditLog legado (2026-12-04 00:19:00 vs ISO Z) sin borrar auditoría original', () => {
    const eventEpoch = Date.parse('2026-12-04T00:19:00.412Z');
    const legacyAuditId = `aud-${eventEpoch}-dup1`;

    dbRepository.createRequest(
      makeCleanRequest({
        id: 'req-dedup-legacy',
        folio: 'SISAE-CELEX-2026-DEDUP1',
        estado: 'APROBADA',
        historialEstados: [
          {
            id: 'hist-legacy-approve',
            fecha: '2026-12-04T00:19:00.412Z',
            accion: 'APROBACION_ADMINISTRATIVA_SOLICITUD',
            estadoAnterior: 'EN_REVISION',
            estadoPosterior: 'APROBADA',
            actorId: 'admin-ventanilla-01',
            actorNombre: 'Personal Administrativo',
            actorRol: 'ADMINISTRATIVO',
          },
        ],
      })
    );

    // Insertar el registro de auditoría legado con formato UTC sin Z (como ocurrió en 0842 / DLRLCL)
    const logs = dbRepository.getAuditLogs();
    logs.unshift({
      id: legacyAuditId,
      timestamp: '2026-12-04 00:19:00',
      usuario: 'Personal Administrativo (admin-ventanilla-01)',
      rol: 'ADMINISTRATIVO',
      accion: 'APROBACION_ADMINISTRATIVA_SOLICITUD',
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: 'Solicitud SISAE-CELEX-2026-DEDUP1 aprobada administrativamente.',
      modulo: 'CELEX',
      nivelSeguridad: 'SUCCESS',
      entidad: 'PreRegistrationRequest',
      entidadId: 'req-dedup-legacy',
      estadoAnterior: 'EN_REVISION',
      estadoPosterior: 'APROBADA',
      resultado: 'PERMITIDO',
      origenEntorno: 'DEMO_ISOLATED_LOCAL',
    });
    dbRepository.commitCoherentBatch({ auditLogs: logs });

    loginAsAdministrative();
    const detail = adminPortalService.getRequestDetail('req-dedup-legacy').data!;
    const approvals = detail.history.filter(
      (h) => h.accion === 'APROBACION_ADMINISTRATIVA_SOLICITUD'
    );
    expect(approvals).toHaveLength(1);

    // El registro original en auditLogs permanece intacto (no eliminado)
    expect(dbRepository.getAuditLogs().some((l) => l.id === legacyAuditId)).toBe(true);
  });

  it('[F2R3-05] Nuevas operaciones enlazan correlationId entre historialEstados y auditLogs y nunca aparecen duplicadas', () => {
    dbRepository.createRequest(makeCleanRequest());
    loginAsAdministrative();

    const docRev = adminPortalService.recordDocumentReviewDemo('req-f2r3-01', 'Revisión doc');
    const payRev = adminPortalService.recordPaymentReviewDemo('req-f2r3-01', 'Revisión pago');
    const appRes = adminPortalService.approveRequest('req-f2r3-01', {
      notaValidacionDocumental: 'Todo validado',
    });
    expect(docRev.auditEntry?.correlationId).toBeTruthy();
    expect(payRev.auditEntry?.correlationId).toBeTruthy();
    expect(appRes.auditEntry?.correlationId).toBeTruthy();

    const detail = adminPortalService.getRequestDetail('req-f2r3-01').data!;
    expect(detail.history.filter((h) => h.accion === 'REVISION_DOCUMENTAL_DEMO')).toHaveLength(1);
    expect(detail.history.filter((h) => h.accion === 'REVISION_COMPROBANTE_DEMO')).toHaveLength(1);
    expect(detail.history.filter((h) => h.accion === 'APROBACION_ADMINISTRATIVA_SOLICITUD')).toHaveLength(1);
  });

  it('[F2R3-06] Preserva dos operaciones legítimas distintas con la misma acción (revisión v1 y revisión v2 tras sustitución)', () => {
    dbRepository.createRequest(makeCleanRequest());
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r3-01', 'Revisión v1').success).toBe(true);
    expect(adminPortalService.requestCorrection('req-f2r3-01', 'Sustituir identificación borrosa.').success).toBe(true);

    loginAsStudent('2023600123');
    expect(
      enrollmentService.resubmitCorrection(
        'req-f2r3-01',
        undefined,
        undefined,
        `archivo-local://identificacion_v2.png (190 KB)#sha256:${SHA_ID_2}`
      ).success
    ).toBe(true);

    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-f2r3-01', 'Revisión v2').success).toBe(true);

    const detail = adminPortalService.getRequestDetail('req-f2r3-01').data!;
    const docReviews = detail.history.filter((h) => h.accion === 'REVISION_DOCUMENTAL_DEMO');
    // Ambas revisiones legítimas (v1 y v2) se conservan intactas
    expect(docReviews).toHaveLength(2);
    expect(docReviews.map((d) => d.motivo).sort()).toEqual(['Revisión v1', 'Revisión v2']);
  });

  // =========================================================================
  // 3. CONSISTENCIA DE NOTIFICACIONES Y ESTADOS DE LECTURA (Sección 6)
  // =========================================================================

  it('[F2R3-07] Notificación histórica de SISAE-CELEX-2026-0842 conserva texto original y estado de lectura, mantiene destino solicitudes y muestra aclaración de inscripción histórica concluida', () => {
    const historicalPendingNotif: StudentNotification = {
      id: 'notif-hist-0842',
      recipientId: 'ROAA980512RB1',
      title: 'Solicitud aprobada administrativamente — Folio SISAE-CELEX-2026-0842',
      description: 'Tu solicitud fue aprobada en revisión administrativa (pendiente de confirmación de inscripción).',
      detail: 'Folio SISAE-CELEX-2026-0842 (Francés Básico 1 (Regular)) aprobado administrativamente. La asignación definitiva de cupo requiere confirmación de inscripción independiente.',
      category: 'Prerregistro e inscripciones',
      createdAt: '2026-12-03T18:00:00.000Z',
      priority: 'MEDIA',
      requiresAttention: false,
      isRead: true,
      relatedReference: 'SISAE-CELEX-2026-0842',
      targetTab: 'solicitudes',
      targetLabel: 'Consultar estado en Mis solicitudes',
    };

    notificationRepository.saveForRecipient('ROAA980512RB1', [historicalPendingNotif]);
    loginAsStudent('ROAA980512RB1', 'externo123');

    const loaded = notificationService.getNotificationsForCurrentUser().notifications;
    const item = loaded.find((n) => n.id === 'notif-hist-0842')!;
    // Preserva mensaje original, estado de lectura y redirección
    expect(item.detail).toBe(historicalPendingNotif.detail);
    expect(item.isRead).toBe(true);
    expect(resolveStudentNotificationTarget(item)).toBe('solicitudes');

    // Aclaración no destructiva refleja la inscripción histórica concluida (enr-04, FRA-B1-01)
    const clarification = notificationService.getAcademicClarification(item);
    expect(clarification).not.toBeNull();
    expect(clarification?.kind).toBe('HISTORICAL_CONCLUDED');
    expect(clarification?.message).toContain('enr-04');
    expect(clarification?.message).toContain('FRA-B1-01');
  });

  it('[F2R3-08] Notificación de solicitud aprobada pendiente (estilo DLRLCL) no dispara falsa aclaración histórica y conserva persistencia de lectura', () => {
    dbRepository.createRequest(
      makeCleanRequest({
        id: 'req-syn-dlrlcl',
        folio: 'SISAE-CELEX-2026-SYNDLR',
        estado: 'EN_REVISION',
      })
    );
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-syn-dlrlcl').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-syn-dlrlcl').success).toBe(true);
    expect(adminPortalService.approveRequest('req-syn-dlrlcl').success).toBe(true);

    loginAsStudent('2023600123');
    const beforeRead = notificationService
      .getNotificationsForCurrentUser()
      .notifications.find((n) => n.relatedReference === 'SISAE-CELEX-2026-SYNDLR')!;
    expect(beforeRead.isRead).toBe(false);
    expect(notificationService.getAcademicClarification(beforeRead)).toBeNull();

    // Marcar como leída y verificar persistencia
    expect(notificationService.markAsRead(beforeRead.id).success).toBe(true);
    const afterRead = notificationService
      .getNotificationsForCurrentUser()
      .notifications.find((n) => n.id === beforeRead.id)!;
    expect(afterRead.isRead).toBe(true);
  });

  it('[F2R3-09] Referencia a solicitud inexistente devuelve aclaración segura sin eliminar el aviso histórico', () => {
    const orphanNotif: StudentNotification = {
      id: 'notif-orphan-999',
      recipientId: '2023600123',
      title: 'Solicitud aprobada administrativamente — Folio SISAE-CELEX-2026-INEXISTE',
      description: 'Aviso histórico.',
      detail: 'Detalle histórico de solicitud no presente.',
      category: 'Prerregistro e inscripciones',
      createdAt: '2026-11-01T12:00:00.000Z',
      priority: 'MEDIA',
      requiresAttention: false,
      isRead: false,
      relatedReference: 'SISAE-CELEX-2026-INEXISTE',
      targetTab: 'solicitudes',
      targetLabel: 'Consultar estado en Mis solicitudes',
    };
    const clarification = resolveNotificationAcademicClarification(
      orphanNotif,
      dbRepository.getRequests(),
      dbRepository.getStudents(),
      dbRepository.getEnrollments()
    );
    expect(clarification?.kind).toBe('MISSING_REQUEST_REFERENCE');
  });

  // =========================================================================
  // 4. HOMOLOGACIÓN COMPROBANTES <-> MIS SOLICITUDES (Sección 7)
  // =========================================================================

  it('[F2R3-10] Homologa situación académica entre Mis solicitudes y Seguimiento de comprobantes sin alterar estados', () => {
    // 1) Aprobada pendiente de inscripción
    const pendingReq = makeCleanRequest({ estado: 'APROBADA' });
    const ctxPending = enrollmentService.getStudentRequestContext(pendingReq);
    expect(ctxPending.isApprovedPendingEnrollment).toBe(true);
    expect(ctxPending.consistency.scenario).toBe('APROBADA_PENDIENTE_INSCRIPCION');

    // 2) Inscripción histórica concluida (0842)
    const req02 = { ...dbRepository.getRequestById('req-02')!, estado: 'APROBADA' as const };
    const ctxHist = enrollmentService.getStudentRequestContext(req02);
    expect(ctxHist.isApprovedPendingEnrollment).toBe(false);
    expect(ctxHist.consistency.scenario).toBe('CON_INSCRIPCION_HISTORICA_CONCLUIDA');

    // 3) Inscripción confirmada activa
    const confirmedReq = makeCleanRequest({
      id: 'req-conf-r3',
      folio: 'SISAE-CELEX-2026-CONFR3',
      estado: 'INSCRITA',
      inscripcionId: 'enr-conf-r3',
    });
    const activeEnr: Enrollment = {
      ...dbRepository.getEnrollments()[0],
      id: 'enr-conf-r3',
      folio: confirmedReq.folio,
      solicitudOrigenId: confirmedReq.id,
      alumnoId: 'alu-01',
      alumnoBoleta: '2023600123',
      actividadId: 'celex-ing-03',
      estado: 'INSCRITO',
    };
    dbRepository.commitCoherentBatch({
      enrollments: [activeEnr, ...dbRepository.getEnrollments()],
    });
    const ctxConf = enrollmentService.getStudentRequestContext(confirmedReq);
    expect(ctxConf.isApprovedPendingEnrollment).toBe(false);
    expect(ctxConf.consistency.scenario).toBe('CON_INSCRIPCION_CONFIRMADA');
  });

  // =========================================================================
  // 5. CONTRATO ESTRUCTURAL CSS ANTI-DESBORDAMIENTO (Sección 3 — Estático, no sustituye prueba visual)
  // =========================================================================

  it('[F2R3-11] Verifica reglas estructurales anti-desbordamiento en CSS y modales (sin overflowX: hidden en modal admin)', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf8');
    expect(css).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(css).toContain('.requests-detail-grid > *');
    expect(css).toContain('.modal-body > *');

    const adminModalPath = path.resolve(
      process.cwd(),
      'src/layer1_presentation/components/administrative/AdministrativeRequestDetailModal.tsx'
    );
    const adminModalSrc = fs.readFileSync(adminModalPath, 'utf8');
    expect(adminModalSrc).not.toContain("overflowX: 'hidden'");

    const studentReqPath = path.resolve(
      process.cwd(),
      'src/layer1_presentation/components/StudentRequestsView.tsx'
    );
    const studentReqSrc = fs.readFileSync(studentReqPath, 'utf8');
    expect(studentReqSrc).toContain("overflowWrap: 'anywhere'");

    const paymentModalPath = path.resolve(
      process.cwd(),
      'src/layer1_presentation/components/StudentPaymentTrackingView.tsx'
    );
    const paymentModalSrc = fs.readFileSync(paymentModalPath, 'utf8');
    expect(paymentModalSrc).toContain('Pendiente de inscripción');
    expect(paymentModalSrc).toContain('enrollmentService.getStudentRequestContext(detailRequest)');
  });

  // =========================================================================
  // 6. PRESERVACIÓN DE CALIFICACIONES, INSCRIPCIONES Y CUPOS (Sección 8)
  // =========================================================================

  it('[F2R3-12] Preserva calificaciones históricas (84, 88.5 y Fernanda MT 94 / FN 90 -> 92), enr-04/FRA-B1-01, 0 cupos al aprobar y 0 llamadas remotas', () => {
    const occBefore = adminPortalService.getCourseOccupancy('celex-ing-01')!;
    const req = makeCleanRequest({
      id: 'req-ing01-r3',
      folio: 'SISAE-CELEX-2026-ING01R3',
      cursoId: 'celex-ing-01',
      cursoNombre: 'Inglés Básico 1 (Regular)',
    });
    dbRepository.createRequest(req);
    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-ing01-r3').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-ing01-r3').success).toBe(true);
    expect(adminPortalService.approveRequest('req-ing01-r3').success).toBe(true);

    // Cupo de Inglés Básico 1 sin consumir por aprobación administrativa
    const occAfter = adminPortalService.getCourseOccupancy('celex-ing-01')!;
    expect(occAfter.effectiveOccupancy).toBe(occBefore.effectiveOccupancy);
    expect(occAfter.availableSlots).toBe(occBefore.availableSlots);

    // Registros históricos preservados
    const enr04 = dbRepository.getEnrollments().find((e) => e.id === 'enr-04')!;
    expect(enr04.grupo).toBe('FRA-B1-01');
    expect(enr04.estado).toBe('ACREDITADO');
    expect(enr04.evaluacion?.primerOrdinario).toBe(94);
    expect(enr04.evaluacion?.segundoOrdinario).toBe(90);
    expect(((enr04.evaluacion?.primerOrdinario ?? 0) + (enr04.evaluacion?.segundoOrdinario ?? 0)) / 2).toBe(92);

    const enr02 = dbRepository.getEnrollments().find((e) => e.id === 'enr-02')!;
    expect(enr02.evaluacion?.calificacionFinal).toBe(84);

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
