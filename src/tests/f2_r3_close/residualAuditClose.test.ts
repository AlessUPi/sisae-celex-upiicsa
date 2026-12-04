// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS AUTOMATIZADAS DE LA FASE F.2-R3-CLOSE (AUDITORÍA RESIDUAL A Y B)
// ============================================================================
// Verifica en entorno aislado DEMO_ISOLATED (almacenamiento en memoria):
// - Auditoría residual A: deduplicación demostrable de subsanación (folio 0842
//   heredado pre-F.2-R2 y nuevos reenvíos con correlationId) sin eliminar
//   registros originales en auditLogs y sin fusionar operaciones distintas.
// - Auditoría residual B: notificación histórica SISAE-CELEX-2026-0911 no
//   incrementa el contador Requieren atención ni muestra badge Atención
//   requerida, preservando prioridad ALTA, mensaje original, fecha, folio e
//   isRead: false, sin asumir resolución ni ocultar alertas activas legítimas.
// - Preservación de sección 7: enr-04, FRA-B1-01, calificaciones (84, 88.5,
//   Fernanda MT 94 / FN 90 -> 92), 0 cupos en aprobación y 0 llamadas remotas.
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditSecurityLog, PreRegistrationRequest, StudentNotification } from '../../types';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import { adminPortalService } from '../../layer2_business/adminPortalService';
import { enrollmentService } from '../../layer2_business/enrollmentService';
import {
  hasActiveActionableAttention,
  notificationService,
} from '../../layer2_business/notificationService';
import { dbRepository } from '../../layer3_data/dbRepository';
import { notificationRepository } from '../../layer3_data/notificationRepository';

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

const SHA_ID_1 = '1'.repeat(64);
const SHA_PAY_1 = '2'.repeat(64);
const SHA_PAY_2 = '3'.repeat(64);
const SHA_PAY_3 = '4'.repeat(64);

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
    id: 'req-close-01',
    folio: 'SISAE-CELEX-2026-CLOSE1',
    alumnoId: 'alu-03',
    aspiranteNombre: 'Fernanda Robles Álvarez',
    tipoAspirante: 'EXTERNO',
    identificador: 'ROAA980512RB1',
    rfc: 'ROAA980512RB1',
    correo: 'fernanda.robles@correo.demo',
    telefono: '5511223344',
    carrera: 'Público Externo / Otra Institución',
    cursoId: 'celex-ing-01',
    cursoNombre: 'Inglés Básico 1 (Regular)',
    idioma: 'Inglés',
    nivel: 'Básico 1',
    modalidad: 'Regular',
    horarioDeseado: '09:00 - 11:00',
    numeroReferenciaPago: 'BBVA-REF-CLOSE-0001',
    montoPago: 1450,
    bancoConvenio: 'BBVA Convenio CIE IPN 1849201',
    comprobantePagoUrl: `archivo-local://voucher_v1.pdf (240 KB)#sha256:${SHA_PAY_1}`,
    identificacionUrl: `archivo-local://ine_v1.png (180 KB)#sha256:${SHA_ID_1}`,
    fechaRegistro: '2026-12-04T01:04:00.000Z',
    estado: 'REQUIERE_CORRECCION',
    observacionesAdmin: 'Adjuntar comprobante legible con línea de captura.',
    ...overrides,
  };
}

describe('Fase F.2-R3-CLOSE — Auditoría residual A y B, preservación y cierre', () => {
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
  // 1. AUDITORÍA RESIDUAL A — SUBSANACIÓN DE FOLIO 0842 A LAS 18:12
  // =========================================================================

  it('[CLOSE-A1] Fusiona en proyección la escritura dual heredada pre-F.2-R2 del folio 0842 (corr-<ms> + SUBSANAR_OBSERVACION sin estadoAnterior/estadoPosterior) preservando intacto auditLogs', () => {
    const exactUtcMs = Date.parse('2026-12-04T00:12:00.320Z');
    const req02 = dbRepository.getRequests().find((r) => r.folio === 'SISAE-CELEX-2026-0842')!;
    expect(req02).toBeDefined();

    dbRepository.updateRequest({
      ...req02,
      estado: 'EN_REVISION',
      fechaReenvio: '2026-12-04T00:12:00.320Z',
      observacionesAdmin: undefined,
      historialCorrecciones: [
        {
          id: `corr-${exactUtcMs}-ab12c`,
          fechaReenvio: '2026-12-04T00:12:00.320Z',
          camposCorregidos: ['Comprobante de pago'],
          observacionAtendida: 'Referencia bancaria ilegible en el voucher original.',
          estadoAnterior: 'REQUIERE_CORRECCION',
          estadoPosterior: 'EN_REVISION',
        },
      ],
    });

    // Inyectar log heredado pre-F.2-R2 exactamente como lo producía resubmitCorrection antes de F.2-R2
    const legacyAudit: AuditSecurityLog = {
      id: `aud-${exactUtcMs + 4}-xy89z`,
      timestamp: '2026-12-04 00:12:00',
      usuario: `${req02.aspiranteNombre} (${req02.identificador})`,
      rol: 'ALUMNO',
      accion: 'SUBSANAR_OBSERVACION',
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: `El aspirante actualizó [Comprobante de pago] para el Folio ${req02.folio}. Regresa a EN_REVISION.`,
      modulo: 'CELEX',
      nivelSeguridad: 'INFO',
      entidad: 'PreRegistrationRequest',
      entidadId: req02.id,
      // Sin estadoAnterior / estadoPosterior / correlationId (causa raíz del duplicado)
    };
    const storedAudits = JSON.parse(memoryStorage.getItem('sisae_celex_auditoria_v3') || '[]');
    storedAudits.unshift(legacyAudit);
    memoryStorage.setItem('sisae_celex_auditoria_v3', JSON.stringify(storedAudits));

    loginAsAdministrative();
    const detailRes = adminPortalService.getRequestDetail(req02.id);
    expect(detailRes.success).toBe(true);

    const resubmissionEvents = detailRes.data!.history.filter(
      (h) =>
        h.accion === 'SUBSANAR_OBSERVACION' ||
        h.accion.startsWith('Subsanación de aspirante')
    );
    // Debe proyectarse exactamente 1 evento consolidado (sin duplicar a las 18:12)
    expect(resubmissionEvents).toHaveLength(1);
    expect(resubmissionEvents[0].accion).toBe('Subsanación de aspirante (Comprobante de pago)');

    // El registro original de auditoría se conserva íntegro y sin eliminación en Capa 3
    const rawAudit = dbRepository.getAuditLogs().find((a) => a.id === legacyAudit.id);
    expect(rawAudit).toBeDefined();
    expect(rawAudit?.accion).toBe('SUBSANAR_OBSERVACION');
    expect(rawAudit?.detalles).toBe(legacyAudit.detalles);
  });

  it('[CLOSE-A2] Nuevas subsanaciones vía resubmitCorrection comparten correlationId entre historialCorrecciones y auditLogs, proyectándose 1 sola vez sin alterar auditLogs', () => {
    dbRepository.createRequest(makeCleanRequest());
    loginAsStudent('ROAA980512RB1', 'externo123');

    const resubRes = enrollmentService.resubmitCorrection(
      'req-close-01',
      `archivo-local://voucher_v2.pdf (255 KB)#sha256:${SHA_PAY_2}`
    );
    expect(resubRes.success).toBe(true);

    const corrEntry = resubRes.request!.historialCorrecciones![0];
    expect(corrEntry.correlationId).toMatch(/^evt-corr-/);

    const auditEntry = dbRepository
      .getAuditLogs()
      .find((a) => a.entidadId === 'req-close-01' && a.accion === 'SUBSANAR_OBSERVACION');
    expect(auditEntry).toBeDefined();
    expect(auditEntry?.correlationId).toBe(corrEntry.correlationId);

    loginAsAdministrative();
    const detail = adminPortalService.getRequestDetail('req-close-01').data!;
    const resubmissionEvents = detail.history.filter(
      (h) =>
        h.accion === 'SUBSANAR_OBSERVACION' ||
        h.accion.startsWith('Subsanación de aspirante')
    );
    expect(resubmissionEvents).toHaveLength(1);
    expect(resubmissionEvents[0].correlationId).toBe(corrEntry.correlationId);
  });

  it('[CLOSE-A3] Nunca deduplica únicamente por coincidencia de minuto, actor, texto o folio cuando difieren campos, instante (>2s) o falta prueba UTC', () => {
    const baseMs = Date.parse('2026-12-04T00:12:00.000Z');
    dbRepository.createRequest(
      makeCleanRequest({
        estado: 'EN_REVISION',
        historialCorrecciones: [
          {
            id: `corr-${baseMs}-11111`,
            fechaReenvio: '2026-12-04T00:12:00.000Z',
            camposCorregidos: ['Comprobante de pago'],
            estadoAnterior: 'REQUIERE_CORRECCION',
            estadoPosterior: 'EN_REVISION',
          },
        ],
      })
    );

    // 1) Segundo evento en el MISMO minuto (15 segundos después > 2000ms)
    const secondLegitAudit: AuditSecurityLog = {
      id: `aud-${baseMs + 15000}-22222`,
      timestamp: '2026-12-04 00:12:15',
      usuario: 'Fernanda Robles Álvarez (ROAA980512RB1)',
      rol: 'ALUMNO',
      accion: 'SUBSANAR_OBSERVACION',
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: 'El aspirante actualizó [Comprobante de pago] para el Folio SISAE-CELEX-2026-CLOSE1. Regresa a EN_REVISION.',
      modulo: 'CELEX',
      nivelSeguridad: 'INFO',
      entidad: 'PreRegistrationRequest',
      entidadId: 'req-close-01',
    };
    // 2) Evento en el mismo segundo pero con texto de campos distinto
    const differentFieldsAudit: AuditSecurityLog = {
      id: `aud-${baseMs + 5}-33333`,
      timestamp: '2026-12-04 00:12:00',
      usuario: 'Fernanda Robles Álvarez (ROAA980512RB1)',
      rol: 'ALUMNO',
      accion: 'SUBSANAR_OBSERVACION',
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: 'El aspirante actualizó [Identificación] para el Folio SISAE-CELEX-2026-CLOSE1. Regresa a EN_REVISION.',
      modulo: 'CELEX',
      nivelSeguridad: 'INFO',
      entidad: 'PreRegistrationRequest',
      entidadId: 'req-close-01',
    };
    // 3) Evento con fecha ambigua sin prueba UTC (ID sin epochMs)
    const ambiguousLegacyAudit: AuditSecurityLog = {
      id: 'aud-legacy-sin-epoch',
      timestamp: '2026-12-04 00:12:00',
      usuario: 'Fernanda Robles Álvarez (ROAA980512RB1)',
      rol: 'ALUMNO',
      accion: 'SUBSANAR_OBSERVACION',
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: 'El aspirante actualizó [Comprobante de pago] para el Folio SISAE-CELEX-2026-CLOSE1. Regresa a EN_REVISION.',
      modulo: 'CELEX',
      nivelSeguridad: 'INFO',
      entidad: 'PreRegistrationRequest',
      entidadId: 'req-close-01',
    };

    const storedAudits = JSON.parse(memoryStorage.getItem('sisae_celex_auditoria_v3') || '[]');
    storedAudits.unshift(secondLegitAudit, differentFieldsAudit, ambiguousLegacyAudit);
    memoryStorage.setItem('sisae_celex_auditoria_v3', JSON.stringify(storedAudits));

    loginAsAdministrative();
    const detail = adminPortalService.getRequestDetail('req-close-01').data!;
    const resubmissionEvents = detail.history.filter(
      (h) =>
        h.accion === 'SUBSANAR_OBSERVACION' ||
        h.accion.startsWith('Subsanación de aspirante')
    );
    // Los 4 registros se preservan (1 corr + 3 auditorías no demostrablemente duplicadas)
    expect(resubmissionEvents).toHaveLength(4);
  });

  // =========================================================================
  // 2. AUDITORÍA RESIDUAL B — NOTIFICACIÓN HISTÓRICA SISAE-CELEX-2026-0911
  // =========================================================================

  it('[CLOSE-B1] Notificación histórica 0911 de Fernanda no incrementa Requieren atención ni es accionable, preservando prioridad ALTA, mensaje original, fecha, folio e isRead: false sin asumir resolución', () => {
    loginAsStudent('ROAA980512RB1', 'externo123');
    const result = notificationService.getNotificationsForCurrentUser();

    const notif0911 = result.notifications.find((n) => n.id === 'notif-ROAA980512RB1-01')!;
    expect(notif0911).toBeDefined();
    expect(notif0911.relatedReference).toBe('SISAE-CELEX-2026-0911');

    // Conserva íntegramente prioridad original, estado de lectura y contenido original
    expect(notif0911.priority).toBe('ALTA');
    expect(notif0911.requiresAttention).toBe(true);
    expect(notif0911.isRead).toBe(false);
    expect(notif0911.createdAt).toBe('2026-11-30T12:05:00-06:00');
    expect(notif0911.detail).toContain('SISAE-CELEX-2026-0911');
    expect(result.summary.total).toBe(3);
    expect(result.summary.unread).toBe(2);

    // Coherencia: NO incrementa el contador Requieren atención ni muestra badge Atención requerida
    expect(result.summary.attention).toBe(0);
    expect(notificationService.isNotificationActionable(notif0911)).toBe(false);

    // Aclaración no destructiva explica referencia no localizable sin asumir resolución
    const clarification = notificationService.getAcademicClarification(notif0911);
    expect(clarification).not.toBeNull();
    expect(clarification?.kind).toBe('MISSING_REQUEST_REFERENCE');
    expect(clarification?.badgeLabel).toBe('Registro histórico');
    expect(clarification?.message.toLowerCase()).toContain('sin asumir');

    // No se reconstruyen registros inexistentes para 0911
    expect(
      dbRepository.getRequests().some((r) => r.folio === 'SISAE-CELEX-2026-0911')
    ).toBe(false);
  });

  it('[CLOSE-B2] Alertas activas legítimas continúan incrementando Requieren atención y se desactivan al dejar de requerir corrección sin marcarse leídas automáticamente', () => {
    dbRepository.createRequest(
      makeCleanRequest({
        id: 'req-close-active',
        folio: 'SISAE-CELEX-2026-ACTIVO1',
        estado: 'EN_REVISION',
      })
    );

    loginAsAdministrative();
    const corrReq = adminPortalService.requestCorrection(
      'req-close-active',
      'Comprobante borroso, favor de reenviar.'
    );
    expect(corrReq.success).toBe(true);

    loginAsStudent('ROAA980512RB1', 'externo123');
    const beforeSub = notificationService.getNotificationsForCurrentUser();
    const activeNotif = beforeSub.notifications.find(
      (n) => n.relatedReference === 'SISAE-CELEX-2026-ACTIVO1'
    )!;
    expect(activeNotif).toBeDefined();
    expect(activeNotif.isRead).toBe(false);
    // La alerta activa legítima SÍ cuenta (1), mientras 0911 sigue sin inflar el contador
    expect(beforeSub.summary.attention).toBe(1);
    expect(notificationService.isNotificationActionable(activeNotif)).toBe(true);

    // Al subsanar la solicitud (pasa a EN_REVISION), ya no existe acción vigente pendiente
    const resub = enrollmentService.resubmitCorrection(
      'req-close-active',
      `archivo-local://voucher_v3.pdf (260 KB)#sha256:${SHA_PAY_3}`
    );
    expect(resub.success).toBe(true);

    const afterSub = notificationService.getNotificationsForCurrentUser();
    const sameNotif = afterSub.notifications.find((n) => n.id === activeNotif.id)!;
    // Sigue sin marcarse leída automáticamente ni eliminarse
    expect(sameNotif.isRead).toBe(false);
    expect(sameNotif.priority).toBe('ALTA');
    expect(afterSub.summary.attention).toBe(0);
    expect(notificationService.isNotificationActionable(sameNotif)).toBe(false);
  });

  it('[CLOSE-B3] Alertas activas de otros alumnos no asociadas a solicitudes inexistentes permanecen accionables', () => {
    loginAsStudent('2022600790', 'alumno123');
    const alejandro = notificationService.getNotificationsForCurrentUser();
    const constanciaNotif = alejandro.notifications.find(
      (n) => n.id === 'notif-2022600790-01'
    )!;
    expect(constanciaNotif).toBeDefined();
    expect(alejandro.summary.attention).toBe(1);
    expect(notificationService.isNotificationActionable(constanciaNotif)).toBe(true);

    // Notificación histórica concluida (0842) no es accionable aunque tenga priority ALTA y isRead false
    const histNotif: StudentNotification = {
      id: 'notif-hist-high-0842',
      recipientId: 'ROAA980512RB1',
      title: 'Solicitud aprobada administrativamente — Folio SISAE-CELEX-2026-0842',
      description: 'Pendiente de confirmación de inscripción.',
      detail: 'Detalle histórico de 0842.',
      category: 'Prerregistro e inscripciones',
      createdAt: '2026-12-03T18:19:00-06:00',
      priority: 'ALTA',
      requiresAttention: true,
      isRead: false,
      relatedReference: 'SISAE-CELEX-2026-0842',
    };
    notificationRepository.saveForRecipient('ROAA980512RB1', [
      ...notificationRepository.getByRecipient('ROAA980512RB1'),
      histNotif,
    ]);
    expect(
      hasActiveActionableAttention(
        histNotif,
        dbRepository.getRequests(),
        dbRepository.getStudents(),
        dbRepository.getEnrollments()
      )
    ).toBe(false);
  });

  // =========================================================================
  // 3. PRESERVACIÓN DE SECCIÓN 7 E INDEPENDENCIA DE CUPOS / RED
  // =========================================================================

  it('[CLOSE-PRES] Preserva enr-04 (FRA-B1-01, Fernanda MT 94 / FN 90 -> 92), Daniel 84, 0 consumo de cupo en aprobación administrativa y 0 llamadas remotas', () => {
    const enr04 = dbRepository.getEnrollments().find((e) => e.id === 'enr-04')!;
    expect(enr04).toBeDefined();
    expect(enr04.grupo).toBe('FRA-B1-01');
    expect(enr04.estado).toBe('ACREDITADO');
    expect(enr04.evaluacion?.primerOrdinario).toBe(94);
    expect(enr04.evaluacion?.segundoOrdinario).toBe(90);
    expect(((enr04.evaluacion?.primerOrdinario ?? 0) + (enr04.evaluacion?.segundoOrdinario ?? 0)) / 2).toBe(92);

    const enr02 = dbRepository.getEnrollments().find((e) => e.id === 'enr-02')!;
    expect(enr02.evaluacion?.calificacionFinal).toBe(84);

    // Aprobación administrativa estilo DLRLCL no crea inscripción ni consume cupo
    dbRepository.createRequest(
      makeCleanRequest({
        id: 'req-dlrlcl-sim',
        folio: 'SISAE-CELEX-2026-DLRLSIM',
        estado: 'EN_REVISION',
        observacionesAdmin: undefined,
      })
    );
    const occBefore = adminPortalService.getCourseOccupancy('celex-ing-01')!;
    const enrollCountBefore = dbRepository.getEnrollments().length;

    loginAsAdministrative();
    expect(adminPortalService.recordDocumentReviewDemo('req-dlrlcl-sim').success).toBe(true);
    expect(adminPortalService.recordPaymentReviewDemo('req-dlrlcl-sim').success).toBe(true);
    const appRes = adminPortalService.approveRequest('req-dlrlcl-sim');
    expect(appRes.success).toBe(true);

    const occAfter = adminPortalService.getCourseOccupancy('celex-ing-01')!;
    expect(occAfter.effectiveOccupancy).toBe(occBefore.effectiveOccupancy);
    expect(occAfter.availableSlots).toBe(occBefore.availableSlots);
    expect(dbRepository.getEnrollments().length).toBe(enrollCountBefore);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
