// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// PRUEBAS AUTOMATIZADAS — FASE P1.4B: PRERREGISTROS REMOTOS, STORAGE PRIVADO,
// VENTANILLA ADMINISTRATIVA, RESERVAS, INSCRIPCIONES ATÓMICAS Y AUDITORÍA
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthSession, CelexCourse, UserRole } from '../../types';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import {
  setAuthConfigInputOverrideForTests,
  setAuthModeOverrideForTests,
} from '../../layer2_business/authModeConfig';
import {
  buildSafePreregStoragePath,
  isLegacyNonOperableRow,
  isValidPrivateStoragePath,
  PREREG_DOCS_BUCKET,
  RemotePreregistrationRepository,
  type RemotePreregistrationRecord,
} from '../../layer3_data/remotePreregistrationRepository';
import {
  computeAvailableSlotsWithReservations,
  preparePrivateDocumentForUpload,
  RemotePreregistrationService,
} from '../../layer2_business/remotePreregistrationService';
import { RemoteAcademicRepository } from '../../layer3_data/remoteAcademicRepository';
import { RemoteCatalogRepository } from '../../layer3_data/remoteCatalogRepository';
import { RemotePreRegistrationModal } from '../../layer1_presentation/components/RemotePreRegistrationModal';
import { RemoteStudentPendingViews } from '../../layer1_presentation/components/RemoteStudentPendingViews';
import { RemoteAdministrativeWorkflowViews } from '../../layer1_presentation/components/administrative/RemoteAdministrativeWorkflowViews';
import { RemoteTeacherPendingViews } from '../../layer1_presentation/components/teacher/RemoteTeacherPendingViews';
import { RemoteSupervisionAndAuditViews } from '../../layer1_presentation/components/coordination/RemoteSupervisionAndAuditViews';

const REMOTE_CONFIG: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'https://ggfososkxgadtzomitxb.supabase.co',
  rawSupabaseKey: 'sb_publishable_p1_4b_remote_prereg_test_001',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'development',
  nodeEnv: 'development',
  hostname: '127.0.0.1',
};

function makeSession(role: UserRole, overrides?: Partial<NonNullable<AuthSession['user']>>): AuthSession {
  return {
    isAuthenticated: true,
    authMode: 'SUPABASE_AUTH',
    accountStatus: 'LINKED_ACTIVE',
    user: {
      authUserId: '11111111-1111-4111-8111-111111111111',
      id: role === 'DOCENTE' ? 'prof-chi-rvg' : role === 'ALUMNO' ? 'alu-test-01' : `usr-${role.toLowerCase()}`,
      teacherId: role === 'DOCENTE' ? 'prof-chi-rvg' : undefined,
      identificador: role === 'ALUMNO' ? '2026600123' : `${role.toLowerCase()}@ipn.mx`,
      boleta: role === 'ALUMNO' ? '2026600123' : undefined,
      rfc: 'TEST010101ABC',
      nombre: `Usuario ${role} P14B`,
      correo: `${role.toLowerCase()}@ipn.mx`,
      correoAuth: `${role.toLowerCase()}@ipn.mx`,
      telefono: '5512345678',
      tipoAspirante: 'INTERNO_IPN',
      carrera: 'Ingeniería en Informática',
      rol: role,
      ...overrides,
    },
  };
}

function makePdfFile(name = 'documento.pdf', sizePadding = 16): File {
  const header = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
  const bytes = new Uint8Array(header.length + sizePadding);
  bytes.set(header, 0);
  const f = new File([bytes], name, { type: 'application/pdf' });
  Object.defineProperty(f, 'arrayBuffer', {
    value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  });
  return f;
}

function makeSampleRequest(overrides?: Partial<RemotePreregistrationRecord>): RemotePreregistrationRecord {
  return {
    id: 'req-p14b-001',
    folio: 'SISAE-CELEX-2027-AB12CD',
    alumnoId: 'alu-test-01',
    aspiranteNombre: 'Usuario ALUMNO P14B',
    tipoAspirante: 'INTERNO_IPN',
    identificador: '2026600123',
    rfc: 'TEST010101ABC',
    correo: 'alumno@ipn.mx',
    telefono: '5512345678',
    carrera: 'Ingeniería en Informática',
    cursoId: 'celex-chi-b1-01',
    cursoNombre: 'Chino mandarín Básico 1',
    idioma: 'Chino mandarín',
    nivel: 'Básico',
    modalidad: 'Regular',
    horarioDeseado: 'Lunes, Miércoles 10:00 - 12:00',
    numeroReferenciaPago: 'BBVA-2027-00123',
    montoPago: 850,
    comprobantePagoPath:
      '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/comprobante_v1_abc12345.pdf',
    identificacionPath:
      '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/identificacion_v1_def67890.pdf',
    fechaRegistro: '2026-12-06 18:00',
    estado: 'EN_REVISION',
    documentoEstado: 'RECIBIDO',
    documentoVersion: 'doc_v1',
    pagoEstado: 'RECIBIDO',
    pagoVersion: 'pay_v1',
    historialCorrecciones: [],
    eventosHistorial: [],
    isLegacyNonOperable: false,
    ...overrides,
  };
}

const SAMPLE_COURSE: CelexCourse = {
  id: 'celex-chi-b1-01',
  nombre: 'Chino mandarín Básico 1',
  idioma: 'Chino mandarín',
  categoria: 'Chino mandarín',
  nivel: 'Básico',
  subnivel: 'CHI-B1-01',
  codigoGrupo: 'CHI-B1-01',
  modalidad: 'Regular',
  profesorId: 'prof-chi-rvg',
  profesorNombre: 'Robert Vance Gallagher',
  cupoMaximo: 30,
  cupoOcupado: 29,
  reservasActivas: 0,
  salonOEspacio: 'Culturales C06',
  dias: ['Lunes', 'Miércoles'],
  horaInicio: '10:00',
  horaFin: '12:00',
  turno: 'Matutino',
  creditosElectiva: 3,
  costoInterno: 850,
  costoExterno: 1450,
  descripcion: 'Chino mandarín oficial CELEX',
  requisitos: 'Sin conocimientos previos',
  imagenUrl: '',
  activa: true,
  semestrePeriodo: '2027-1',
};

describe('Fase P1.4B — Prerregistros remotos, Storage privado, Ventanilla e Inscripciones atómicas', () => {
  beforeEach(() => {
    setAuthModeOverrideForTests(null);
    setAuthConfigInputOverrideForTests(REMOTE_CONFIG);
  });

  afterEach(() => {
    setAuthConfigInputOverrideForTests(null);
    setAuthModeOverrideForTests(null);
  });

  it('[P1.4B-01] Rutas seguras de Storage privado, validación de nombres y detección de registros históricos no operables', () => {
    const safePath = buildSafePreregStoragePath({
      authUserId: '11111111-1111-4111-8111-111111111111',
      draftId: '22222222-2222-4222-8222-222222222222',
      docType: 'comprobante',
      versionNumber: 2,
      ext: 'pdf',
    });
    expect(isValidPrivateStoragePath(safePath)).toBe(true);
    expect(safePath).toContain('/comprobante_v2_');
    expect(safePath.endsWith('.pdf')).toBe(true);

    // Rechaza esquemas inseguros, traversal y rutas locales heredadas
    expect(isValidPrivateStoragePath('archivo-local://voucher.pdf')).toBe(false);
    expect(isValidPrivateStoragePath('https://evil.example/doc.pdf')).toBe(false);
    expect(isValidPrivateStoragePath('11111111-1111-4111-8111-111111111111/../otro/comprobante_v1_abc12345.pdf')).toBe(false);
    expect(isValidPrivateStoragePath('data:application/pdf;base64,AAA')).toBe(false);

    // Detección explícita de registros heredados no operables
    expect(isLegacyNonOperableRow({ alumnoId: null, comprobantePagoPath: safePath, identificacionPath: safePath })).toBe(true);
    expect(isLegacyNonOperableRow({ alumnoId: 'alu-1', comprobantePagoPath: 'archivo-local://pago.pdf', identificacionPath: safePath })).toBe(true);
    expect(isLegacyNonOperableRow({ alumnoId: 'alu-1', comprobantePagoPath: safePath, identificacionPath: safePath })).toBe(false);

    // Fórmula de cupo disponible considerando reservas activas (ej. 30 - 29 - 1 = 0)
    expect(computeAvailableSlotsWithReservations({ cupoMaximo: 30, cupoOcupado: 29, reservasActivas: 1 })).toBe(0);
    expect(computeAvailableSlotsWithReservations({ cupoMaximo: 30, cupoOcupado: 29, reservasActivas: 0 })).toBe(1);
  });

  it('[P1.4B-02] Validación de archivos en cliente: acepta PDF/JPG/PNG válidos <= 5 MB y rechaza firmas falsas o formatos prohibidos', async () => {
    const validPdf = makePdfFile('ine.pdf');
    const okRes = await preparePrivateDocumentForUpload(validPdf);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.data.ext).toBe('pdf');
      expect(okRes.data.mimeType).toBe('application/pdf');
    }

    const fakePdfBytes = new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e]); // <html>
    const fakePdf = new File([fakePdfBytes], 'malicioso.pdf', { type: 'application/pdf' });
    Object.defineProperty(fakePdf, 'arrayBuffer', {
      value: async () => fakePdfBytes.buffer,
    });
    const badMagic = await preparePrivateDocumentForUpload(fakePdf);
    expect(badMagic.ok).toBe(false);

    const exeFile = new File([new Uint8Array([0x4d, 0x5a])], 'script.exe', { type: 'application/octet-stream' });
    const badExt = await preparePrivateDocumentForUpload(exeFile);
    expect(badExt.ok).toBe(false);
  });

  it('[P1.4B-03] Prerregistro remoto de ALUMNO sube archivos inmutables (upsert: false) a celex-prereg-docs e invoca submit_preregistration_atomic; roles ajenos son denegados', async () => {
    const uploadedCalls: Array<{ bucket: string; path: string; upsert?: boolean }> = [];
    const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];

    const fakeClient = {
      storage: {
        from: (bucket: string) => ({
          upload: async (storagePath: string, _file: File, opts?: { upsert?: boolean }) => {
            uploadedCalls.push({ bucket, path: storagePath, upsert: opts?.upsert });
            return { data: { path: storagePath }, error: null };
          },
          createSignedUrl: async (storagePath: string, ttl: number) => ({
            data: { signedUrl: `https://ggfososkxgadtzomitxb.supabase.co/storage/v1/object/sign/${bucket}/${storagePath}?ttl=${ttl}` },
            error: null,
          }),
        }),
      },
      rpc: async (fn: string, params: Record<string, unknown>) => {
        rpcCalls.push({ fn, params });
        if (fn === 'submit_preregistration_atomic') {
          return {
            data: [
              {
                id: 'req-new-001',
                folio: 'SISAE-CELEX-2027-XYZ987',
                estado: 'EN_REVISION',
                monto_pago: 850,
                fecha_registro: '2026-12-06 19:00',
                documento_estado: 'RECIBIDO',
                pago_estado: 'RECIBIDO',
              },
            ],
            error: null,
          };
        }
        return { data: [], error: null };
      },
    } as unknown as SupabaseClient;

    const repo = new RemotePreregistrationRepository({ clientOverride: fakeClient });
    const service = new RemotePreregistrationService(repo);

    // Roles distintos a ALUMNO jamás suben a Storage ni invocan RPC
    for (const nonStudentRole of ['ADMIN', 'ADMINISTRATIVO', 'COORDINADOR', 'DOCENTE'] as UserRole[]) {
      const denied = await service.submitStudentPreregistration(makeSession(nonStudentRole), {
        cursoId: 'celex-chi-b1-01',
        horarioDeseado: '10:00 - 12:00',
        numeroReferenciaPago: 'REF-DENIED-01',
        identificacionFile: makePdfFile('id.pdf'),
        comprobanteFile: makePdfFile('pago.pdf'),
      });
      expect(denied.ok).toBe(false);
      if (!denied.ok) expect(denied.code).toBe('ACCESS_DENIED');
    }
    expect(uploadedCalls).toHaveLength(0);
    expect(rpcCalls).toHaveLength(0);

    // ALUMNO autenticado completa carga inmutable + RPC atómica
    const res = await service.submitStudentPreregistration(makeSession('ALUMNO'), {
      cursoId: 'celex-chi-b1-01',
      horarioDeseado: 'Lunes, Miércoles 10:00 - 12:00',
      numeroReferenciaPago: 'BBVA-2027-9999',
      identificacionFile: makePdfFile('ine.pdf'),
      comprobanteFile: makePdfFile('voucher.pdf'),
      idempotencyKey: 'prereg-idemp-test-001',
    });

    expect(res.ok).toBe(true);
    expect(uploadedCalls).toHaveLength(2);
    expect(uploadedCalls.every((u) => u.bucket === PREREG_DOCS_BUCKET && u.upsert === false)).toBe(true);
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].fn).toBe('submit_preregistration_atomic');
    expect(rpcCalls[0].params.p_idempotency_key).toBe('prereg-idemp-test-001');
  });

  it('[P1.4B-04] Separación estricta de perfiles: ADMIN bloqueado en Ventanilla, COORDINADOR/DOCENTE sin acceso a Storage, ADMINISTRATIVO ejecuta flujo completo y bloquea legados', async () => {
    const rpcCalls: string[] = [];
    const fakeClient = {
      storage: {
        from: () => ({
          createSignedUrl: async (p: string) => ({
            data: { signedUrl: `https://ggfososkxgadtzomitxb.supabase.co/signed/${p}` },
            error: null,
          }),
        }),
      },
      rpc: async (fn: string, params: Record<string, unknown>) => {
        rpcCalls.push(fn);
        if (fn === 'admin_review_preregistration_document_atomic') {
          return { data: [{ id: params.p_request_id, folio: 'SISAE-CELEX-2027-AB12CD', documento_estado: params.p_decision }], error: null };
        }
        if (fn === 'admin_review_preregistration_payment_atomic') {
          return { data: [{ id: params.p_request_id, folio: 'SISAE-CELEX-2027-AB12CD', pago_estado: params.p_decision }], error: null };
        }
        if (fn === 'admin_update_preregistration_status_atomic') {
          return { data: [{ id: params.p_request_id, folio: 'SISAE-CELEX-2027-AB12CD', estado: params.p_next_status }], error: null };
        }
        if (fn === 'admin_confirm_enrollment_atomic') {
          return {
            data: [
              {
                enrollment_id: 'enr-p14b-001',
                request_id: params.p_request_id,
                folio: 'SISAE-CELEX-2027-AB12CD',
                curso_id: 'celex-chi-b1-01',
                cupo_ocupado_nuevo: 30,
                idempotent_replay: false,
              },
            ],
            error: null,
          };
        }
        if (fn === 'admin_cancel_enrollment_atomic') {
          return {
            data: [
              {
                enrollment_id: params.p_enrollment_id,
                estado: 'CANCELADO',
                curso_id: 'celex-chi-b1-01',
                cupo_ocupado_nuevo: 29,
              },
            ],
            error: null,
          };
        }
        if (fn === 'get_teacher_course_students') {
          return {
            data: [
              {
                enrollment_id: 'enr-p14b-001',
                folio: 'SISAE-CELEX-2027-AB12CD',
                alumno_id: 'alu-test-01',
                alumno_boleta: '2026600123',
                alumno_nombre: 'Usuario ALUMNO P14B',
                alumno_tipo: 'INTERNO_IPN',
                alumno_carrera: 'Ingeniería en Informática',
                curso_id: 'celex-chi-b1-01',
                grupo: 'CHI-B1-01',
                estado: 'INSCRITO',
                fecha_inscripcion: '2026-12-06',
                porcentaje_asistencia: 0,
              },
            ],
            error: null,
          };
        }
        return { data: [], error: null };
      },
    } as unknown as SupabaseClient;

    const repo = new RemotePreregistrationRepository({ clientOverride: fakeClient });
    const service = new RemotePreregistrationService(repo);
    const req = makeSampleRequest();
    const legacyReq = makeSampleRequest({ alumnoId: null, isLegacyNonOperable: true });

    // ADMIN bloqueado en TODAS las operaciones de escritura de Ventanilla
    const adminSession = makeSession('ADMIN');
    expect((await service.reviewDocument(adminSession, { request: req, decision: 'VALIDADO' })).ok).toBe(false);
    expect((await service.reviewPayment(adminSession, { request: req, decision: 'ACREDITADO' })).ok).toBe(false);
    expect((await service.updateRequestStatus(adminSession, { request: req, nextStatus: 'APROBADA' })).ok).toBe(false);
    expect((await service.confirmEnrollment(adminSession, { request: req })).ok).toBe(false);
    expect((await service.cancelEnrollment(adminSession, 'enr-p14b-001', 'Motivo prueba admin')).ok).toBe(false);
    expect(rpcCalls).toHaveLength(0);

    // COORDINADOR y DOCENTE jamás obtienen URLs firmadas de Storage
    expect((await service.getSignedDocumentPreviewUrl(makeSession('COORDINADOR'), req.comprobantePagoPath)).ok).toBe(false);
    expect((await service.getSignedDocumentPreviewUrl(makeSession('DOCENTE'), req.comprobantePagoPath)).ok).toBe(false);
    expect((await service.getSignedDocumentPreviewUrl(makeSession('ADMINISTRATIVO'), req.comprobantePagoPath)).ok).toBe(true);

    // ADMINISTRATIVO bloqueado sobre registros históricos heredados
    const staffSession = makeSession('ADMINISTRATIVO');
    expect((await service.reviewDocument(staffSession, { request: legacyReq, decision: 'VALIDADO' })).ok).toBe(false);
    expect((await service.confirmEnrollment(staffSession, { request: legacyReq })).ok).toBe(false);

    // ADMINISTRATIVO completa flujo operativo de Ventanilla sobre solicitud nueva
    expect((await service.reviewDocument(staffSession, { request: req, decision: 'VALIDADO' })).ok).toBe(true);
    expect((await service.reviewPayment(staffSession, { request: req, decision: 'ACREDITADO' })).ok).toBe(true);
    expect((await service.updateRequestStatus(staffSession, { request: req, nextStatus: 'APROBADA' })).ok).toBe(true);
    const conf = await service.confirmEnrollment(staffSession, { request: req, operationId: 'op-confirm-test-01' });
    expect(conf.ok).toBe(true);
    if (conf.ok) expect(conf.data.cupoOcupadoNuevo).toBe(30);
    const canc = await service.cancelEnrollment(staffSession, 'enr-p14b-001', 'Baja voluntaria solicitada');
    expect(canc.ok).toBe(true);
    if (canc.ok) expect(canc.data.cupoOcupadoNuevo).toBe(29);

    // DOCENTE consulta lista nominal sin PII sensible
    const roster = await service.loadTeacherCourseRoster(makeSession('DOCENTE'), 'celex-chi-b1-01');
    expect(roster.ok).toBe(true);
    if (roster.ok) {
      expect(roster.data).toHaveLength(1);
      expect(roster.data[0].alumnoNombre).toBe('Usuario ALUMNO P14B');
      expect('rfc' in roster.data[0]).toBe(false);
      expect('curp' in roster.data[0]).toBe(false);
    }
  });

  it('[P1.4B-05] Reservas reales públicas en oferta académica e historial operativo acotado para COORDINADOR', async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/rest/v1/idiomas_celex')) {
        return new Response(
          JSON.stringify([{ id: 'lang-chi', nombre: 'Chino mandarín', codigo: 'CHI', activo: true }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/rest/v1/rpc/get_public_course_reservation_counts')) {
        return new Response(
          JSON.stringify([{ curso_id: 'celex-chi-b1-01', reservas_aprobadas: 3 }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify([
          {
            id: 'celex-chi-b1-01',
            nombre: 'Chino mandarín Básico 1',
            idioma_id: 'lang-chi',
            idioma: 'Chino mandarín',
            nivel: 'Básico',
            subnivel: 'CHI-B1-01',
            modalidad: 'Regular',
            profesor_id: 'prof-chi-rvg',
            profesor_nombre: 'Robert Vance Gallagher',
            cupo_maximo: 30,
            cupo_ocupado: 10,
            salon: 'Culturales C06',
            dias_json: ['Lunes', 'Miércoles'],
            hora_inicio: '10:00',
            hora_fin: '12:00',
            turno: 'Matutino',
            creditos_electiva: 3,
            costo_interno: 850,
            costo_externo: 1450,
            descripcion: 'Curso',
            requisitos: '',
            imagen_url: '',
            activa: true,
            semestre_periodo: '2027-1',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const acadRepo = new RemoteAcademicRepository({ publicFetchOverride: mockFetch as unknown as typeof fetch });
    const offer = await acadRepo.listPublicOffer();
    expect(offer.ok).toBe(true);
    if (offer.ok) {
      expect(offer.data.courses[0].reservasActivas).toBe(3);
    }

    // RemoteCatalogRepository usa get_scoped_academic_audit_history('LANGUAGES') sin requerir bitacora general
    const rpcAuditCalls: string[] = [];
    const fakeCatalogClient = {
      rpc: async (fn: string, params: Record<string, unknown>) => {
        rpcAuditCalls.push(`${fn}:${String(params.p_scope)}`);
        return {
          data: [
            {
              id: 'aud-1',
              timestamp: '2026-12-06T20:00:00Z',
              usuario: 'coord@ipn.mx',
              rol: 'COORDINADOR',
              accion: 'CATALOG_LANGUAGE_CREATED',
              ip_origen: 'SERVER_VERIFIED',
              detalles: 'Alta Chino mandarín',
              modulo: 'CELEX',
              nivel_seguridad: 'SUCCESS',
            },
          ],
          error: null,
        };
      },
    } as unknown as SupabaseClient;

    const catRepo = new RemoteCatalogRepository({ clientOverride: fakeCatalogClient });
    const langAudit = await catRepo.listLanguageAuditEvents(10);
    expect(langAudit.ok).toBe(true);
    expect(rpcAuditCalls).toEqual(['get_scoped_academic_audit_history:LANGUAGES']);
  });

  it('[P1.4B-06] Vistas SSR de todos los portales aplican separación de roles fail-closed y conservan límites de P1.4B (sin P1.4C)', () => {
    // Modal de prerregistro remoto: ALUMNO autorizado vs ADMIN bloqueado sin perder sesión
    const studentModalHtml = renderToStaticMarkup(
      React.createElement(RemotePreRegistrationModal, {
        isOpen: true,
        onClose: () => {},
        session: makeSession('ALUMNO'),
        courses: [SAMPLE_COURSE],
      })
    );
    expect(studentModalHtml).toContain('remote-preregistration-modal');
    expect(studentModalHtml).toContain('Chino mandarín Básico 1');
    expect(studentModalHtml).toContain('Acreditación administrativa');

    const adminModalBlockedHtml = renderToStaticMarkup(
      React.createElement(RemotePreRegistrationModal, {
        isOpen: true,
        onClose: () => {},
        session: makeSession('ADMIN'),
        courses: [SAMPLE_COURSE],
      })
    );
    expect(adminModalBlockedHtml).toContain('remote-prereg-non-student-blocked');
    expect(adminModalBlockedHtml).not.toContain('Enviar solicitud de prerregistro');

    // Portal del alumno: módulos P1.4B activos y P1.4C (calificaciones) aún pendiente
    const studSolicitudesHtml = renderToStaticMarkup(
      React.createElement(RemoteStudentPendingViews, {
        session: makeSession('ALUMNO'),
        activeTab: 'solicitudes',
        onNavigate: () => {},
      })
    );
    expect(studSolicitudesHtml).toContain('remote-student-solicitudes');

    const studGradesHtml = renderToStaticMarkup(
      React.createElement(RemoteStudentPendingViews, {
        session: makeSession('ALUMNO'),
        activeTab: 'calificaciones',
        onNavigate: () => {},
      })
    );
    expect(studGradesHtml).toContain('remote-student-calificaciones');

    const studConstanciasPendingHtml = renderToStaticMarkup(
      React.createElement(RemoteStudentPendingViews, {
        session: makeSession('ALUMNO'),
        activeTab: 'constancias',
        onNavigate: () => {},
      })
    );
    expect(studConstanciasPendingHtml).toContain('remote-student-pending-constancias');

    // Ventanilla: ADMINISTRATIVO habilitado vs ADMIN denegado
    const staffVentanillaHtml = renderToStaticMarkup(
      React.createElement(RemoteAdministrativeWorkflowViews, {
        session: makeSession('ADMINISTRATIVO'),
        mode: 'solicitudes',
      })
    );
    expect(staffVentanillaHtml).toContain('remote-administrative-solicitudes');

    const adminVentanillaDeniedHtml = renderToStaticMarkup(
      React.createElement(RemoteAdministrativeWorkflowViews, {
        session: makeSession('ADMIN'),
        mode: 'solicitudes',
      })
    );
    expect(adminVentanillaDeniedHtml).toContain('remote-administrative-workflow-denied');

    // Portal docente: lista nominal activa; asistencias y evaluaciones permanecen en P1.4C
    const teacherRosterHtml = renderToStaticMarkup(
      React.createElement(RemoteTeacherPendingViews, {
        session: makeSession('DOCENTE'),
        activeTab: 'alumnos',
        onNavigate: () => {},
      })
    );
    expect(teacherRosterHtml).toContain('remote-teacher-students');

    const teacherAttHtml = renderToStaticMarkup(
      React.createElement(RemoteTeacherPendingViews, {
        session: makeSession('DOCENTE'),
        activeTab: 'asistencias',
        onNavigate: () => {},
      })
    );
    expect(teacherAttHtml).toContain('remote-teacher-attendance');

    const teacherNotifPendingHtml = renderToStaticMarkup(
      React.createElement(RemoteTeacherPendingViews, {
        session: makeSession('DOCENTE'),
        activeTab: 'notificaciones',
        onNavigate: () => {},
      })
    );
    expect(teacherNotifPendingHtml).toContain('remote-teacher-pending-notificaciones');

    // Supervisión Coordinación/Admin y bitácora general exclusiva de ADMIN
    const coordStudentsHtml = renderToStaticMarkup(
      React.createElement(RemoteSupervisionAndAuditViews, {
        session: makeSession('COORDINADOR'),
        mode: 'alumnos',
      })
    );
    expect(coordStudentsHtml).toContain('remote-coordination-students');

    const coordAuditDeniedHtml = renderToStaticMarkup(
      React.createElement(RemoteSupervisionAndAuditViews, {
        session: makeSession('COORDINADOR'),
        mode: 'reportes',
      })
    );
    expect(coordAuditDeniedHtml).toContain('remote-supervision-denied-reportes');

    const adminAuditHtml = renderToStaticMarkup(
      React.createElement(RemoteSupervisionAndAuditViews, {
        session: makeSession('ADMIN'),
        mode: 'reportes',
      })
    );
    expect(adminAuditHtml).toContain('remote-admin-audit-supervision');
    expect(adminAuditHtml).not.toContain('Confirmar inscripción');
  });

  it('[P1.4B-07] Invariantes estáticas de seguridad y SQL: UTF-8 sin BOM, sin mojibake, sin GREATEST en cancelación, sin service_role ni DELETE físico', () => {
    const rootDir = process.cwd();

    const p14bCodeFiles = [
      'src/layer3_data/remotePreregistrationRepository.ts',
      'src/layer2_business/remotePreregistrationService.ts',
      'src/layer1_presentation/components/RemotePreRegistrationModal.tsx',
      'src/layer1_presentation/components/administrative/RemoteAdministrativeWorkflowViews.tsx',
      'src/layer1_presentation/components/coordination/RemoteSupervisionAndAuditViews.tsx',
    ];
    for (const rel of p14bCodeFiles) {
      const src = fs.readFileSync(path.resolve(rootDir, rel), 'utf8');
      const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(codeOnly).not.toMatch(/from\s+['"][^'"]*dbRepository['"]/);
      expect(codeOnly).not.toMatch(/from\s+['"][^'"]*adminPortalService['"]/);
      expect(codeOnly).not.toMatch(/from\s+['"][^'"]*enrollmentService['"]/);
      expect(codeOnly).not.toMatch(/from\s+['"][^'"]*authService['"]/);
      expect(codeOnly).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
      expect(codeOnly).not.toContain('password_hash');
      expect(codeOnly).not.toMatch(/\.from\s*\([^)]*\)\s*\.delete\s*\(/);
    }

    const sqlFiles = [
      'supabase/migrations/20261206_phaseP1_4b_10_preregistrations_storage_and_enrollments.sql',
      'supabase/p1_1_manual/100_p1_4b_10_rollback_nondestructive.sql',
      'supabase/p1_1_manual/10_p1_4b_verify_mig10_readonly.sql',
    ];
    for (const rel of sqlFiles) {
      const rawBuf = fs.readFileSync(path.resolve(rootDir, rel));
      expect(rawBuf[0] === 0xef && rawBuf[1] === 0xbb && rawBuf[2] === 0xbf).toBe(false);
      const text = rawBuf.toString('utf8');
      expect(text).not.toContain('\uFFFD');
      expect(text).not.toMatch(/Ã[¡©­³º±\x81\x89\x8D\x93\x9A\x91]/);
    }

    const mig10 = fs.readFileSync(
      path.resolve(rootDir, 'supabase/migrations/20261206_phaseP1_4b_10_preregistrations_storage_and_enrollments.sql'),
      'utf8'
    );
    expect(mig10).toContain('celex-prereg-docs');
    expect(mig10).toContain('p_auditoria_select_admin_only');
    expect(mig10).toContain('get_scoped_academic_audit_history');
    expect(mig10).toContain('trg_z_03_guard_course_capacity_with_reservations');
    expect(mig10).toContain('cursos_ocupacion_concurrency_locks');
    expect(mig10).toContain('security_invoker = true');
    expect(mig10).toContain('v_other_reserved');
    expect(mig10).not.toMatch(/COALESCE\s*\([^)]*current_user_role\(\)[^)]*'(COORDINADOR|ADMIN|ADMINISTRATIVO)'/i);

    // Verificar que admin_cancel_enrollment_atomic NO invoca GREATEST en SQL ejecutable
    const cancelFnStart = mig10.indexOf('CREATE OR REPLACE FUNCTION public.admin_cancel_enrollment_atomic');
    const cancelFnEnd = mig10.indexOf('REVOKE ALL ON FUNCTION public.admin_cancel_enrollment_atomic');
    const cancelFnCode = mig10.slice(cancelFnStart, cancelFnEnd).replace(/--.*$/gm, '');
    expect(cancelFnCode).not.toMatch(/\bGREATEST\s*\(/i);
    expect(cancelFnCode).toContain('Inconsistencia de ocupación detectada');

    // Rollback 100 estrictamente no destructivo (evaluando SQL ejecutable sin comentarios)
    const rb100 = fs
      .readFileSync(
        path.resolve(rootDir, 'supabase/p1_1_manual/100_p1_4b_10_rollback_nondestructive.sql'),
        'utf8'
      )
      .replace(/--.*$/gm, '');
    expect(rb100).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(rb100).not.toMatch(/\bTRUNCATE\b/i);
    expect(rb100).not.toMatch(/\bDELETE\s+FROM\b/i);
  });

  it('[P1.4B-08] Regresiones P1.4B.1 (OBS-M10-01 a OBS-M10-06): versión esperada obligatoria, diagnóstico por RPC, registro documental PK, huella completa y rollback funcional diferenciado', async () => {
    const rpcCalls: string[] = [];
    const fakeClient = {
      rpc: async (fn: string) => {
        rpcCalls.push(fn);
        if (fn === 'get_course_occupancy_diagnostics') {
          return {
            data: [
              {
                curso_id: 'celex-chi-b1-01',
                codigo_grupo: 'CHI-B1-01',
                curso_nombre: 'Chino mandarín Básico 1',
                idioma: 'Chino mandarín',
                semestre_periodo: '2027-1',
                activa: true,
                cupo_maximo: 30,
                cupo_ocupado_almacenado: 0,
                inscripciones_efectivas: 0,
                inscripciones_canceladas: 0,
                reservas_aprobadas: 1,
                reservas_historicas_no_operables: 2,
                solicitudes_activas: 3,
                delta_historico: 0,
              },
            ],
            error: null,
          };
        }
        return { data: [], error: null };
      },
    } as unknown as SupabaseClient;

    const repo = new RemotePreregistrationRepository({ clientOverride: fakeClient });
    const service = new RemotePreregistrationService(repo);
    const staffSession = makeSession('ADMINISTRATIVO');

    // OBS-M10-03: versión esperada vacía o nula rechazada fail-closed en Capa 2 y Capa 3 sin invocar RPC
    const reqNoVer = makeSampleRequest({ documentoVersion: null, pagoVersion: '' });
    const docNoVer = await service.reviewDocument(staffSession, { request: reqNoVer, decision: 'VALIDADO' });
    const payNoVer = await service.reviewPayment(staffSession, { request: reqNoVer, decision: 'ACREDITADO' });
    expect(docNoVer.ok).toBe(false);
    expect(payNoVer.ok).toBe(false);
    expect(rpcCalls).toHaveLength(0);

    // OBS-M10-06: diagnóstico consume RPC autorizada `get_course_occupancy_diagnostics` y separa reservas históricas
    const diagRes = await repo.listOccupancyDiagnostics();
    expect(diagRes.ok).toBe(true);
    if (diagRes.ok) {
      expect(diagRes.data[0].reservasAprobadas).toBe(1);
      expect(diagRes.data[0].reservasHistoricasNoOperables).toBe(2);
    }
    expect(rpcCalls).toEqual(['get_course_occupancy_diagnostics']);

    // Invariantes SQL P1.4B.1 (OBS-M10-01 a OBS-M10-06 + Verificación 10 ampliada)
    const rootDir = process.cwd();
    const mig10 = fs.readFileSync(
      path.resolve(rootDir, 'supabase/migrations/20261206_phaseP1_4b_10_preregistrations_storage_and_enrollments.sql'),
      'utf8'
    );
    const rb100 = fs.readFileSync(
      path.resolve(rootDir, 'supabase/p1_1_manual/100_p1_4b_10_rollback_nondestructive.sql'),
      'utf8'
    );
    const ver10 = fs.readFileSync(
      path.resolve(rootDir, 'supabase/p1_1_manual/10_p1_4b_verify_mig10_readonly.sql'),
      'utf8'
    );

    // OBS-M10-02: tabla estructural PK sobre storage_path
    expect(mig10).toContain('CREATE TABLE IF NOT EXISTS public.solicitudes_preregistro_documentos');
    expect(mig10).toContain('storage_path TEXT PRIMARY KEY');

    // OBS-M10-03: p_expected_version SIN DEFAULT NULL y verificación real de existencia en storage.objects
    expect(mig10).not.toContain('p_expected_version VARCHAR(120) DEFAULT NULL');
    expect(mig10).toContain('dictamenDocumentoAnterior');
    expect(mig10).toContain('dictamenPagoAnterior');

    // OBS-M10-04: huella canónica completa (8 campos) + mismo borrador + versión v1
    expect(mig10).toContain("'horario_deseado', v_eff_horario_norm");
    expect(mig10).toContain("'telefono_contacto', v_eff_telefono");
    expect(mig10).toContain("'comprobante_sha256_cliente'");
    expect(mig10).toContain("'identificacion_sha256_cliente'");
    expect(mig10).toContain('mismo borrador autorizado');

    // OBS-M10-05 + OBS-M10-08 + P1.4B.4: validación fail-closed owner/owner_id, 5 políticas RESTRICTIVE y compatibilidad sin ALTER TABLE storage.objects
    expect(mig10).toContain("v_obj_json ->> 'owner_id'");
    expect(mig10).toContain('p_storage_prereg_docs_restrict_public_guard');
    expect(mig10).toContain('p_storage_prereg_docs_restrict_auth_select');
    expect(mig10).toContain('p_storage_prereg_docs_restrict_auth_insert');
    expect(mig10).toContain('p_storage_prereg_docs_restrict_update');
    expect(mig10).toContain('p_storage_prereg_docs_restrict_delete');
    const mig10CodeOnly = mig10.replace(/--.*$/gm, '');
    expect(mig10CodeOnly).not.toMatch(/ALTER\s+TABLE\s+storage\./i);
    expect(mig10CodeOnly).not.toMatch(/ALTER\s+TABLE\s+auth\./i);
    expect(mig10CodeOnly).toContain('c.relrowsecurity');

    // OBS-M10-06 + complementarias: vista revocada a authenticated, RPC get_course_occupancy_diagnostics y filtro ic.activo
    expect(mig10).toContain('REVOKE ALL ON public.v_cursos_ocupacion_diagnostico FROM PUBLIC, anon, authenticated, service_role');
    expect(mig10).toContain('CREATE OR REPLACE FUNCTION public.get_course_occupancy_diagnostics()');
    expect(mig10).toContain('reservas_historicas_no_operables');
    expect(mig10).toContain('AND ic.activo IS TRUE');

    // OBS-M10-01 + OBS-M10-07 + OBS-M10-08: Rollback 100 diferenciado sin regresión de auditoría y con políticas RESTRICTIVE Storage
    expect(rb100).toContain('ROLLBACK_100_MODE=PRE_OPERATION');
    expect(rb100).toContain('ROLLBACK_100_MODE=POST_OPERATION');
    expect(rb100).toContain("USING ERRCODE = '55000'");
    const rb100CodeOnly = rb100.replace(/--.*$/gm, '');
    expect(rb100CodeOnly).not.toMatch(/CREATE\s+POLICY\s+p_auditoria_select_coord_admin/i);
    expect(rb100CodeOnly).toContain('p_auditoria_select_admin_only');
    expect(rb100CodeOnly).toContain('p_storage_prereg_docs_restrict_auth_insert');
    expect(rb100CodeOnly).toContain('p_storage_prereg_docs_restrict_update');
    expect(rb100CodeOnly).toContain('p_storage_prereg_docs_restrict_delete');

    // OBS-M10-09 + OBS-M10-10: invalidación de sesiones fail-closed y clasificación explícita de demo://
    expect(mig10).toContain('_is_current_jwt_session_valid(r.session_invalidated_at)');
    expect(mig10).toContain("request.jwt.claim.iat");
    expect(mig10).toContain('^(archivo-local|demo)://');
    expect(mig10).toContain('_storage_object_is_linked_internal');

    // Verificación 10 integral (OBS-M10-11): 21 funciones, SELECT/INSERT/UPDATE/DELETE/TRUNCATE, RESTRICTIVE y auditoría
    expect(ver10).toContain('all_security_definer');
    expect(ver10).toContain('all_have_search_path');
    expect(ver10).toContain('FN_PRIV');
    expect(ver10).toContain('REL_PRIV');
    expect(ver10).toContain('can_truncate');
    expect(ver10).toContain('storage_restrictive_count');
    expect(ver10).toContain('audit_coord_general_access_policies');
    expect(ver10).toContain('indisvalid');
    expect(ver10).toContain('t.tgenabled');
    expect(ver10).toContain('using_predicate');
  });
});
