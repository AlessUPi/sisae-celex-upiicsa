// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// PRUEBAS AUTOMATIZADAS — FASE P1.5A (ANUNCIOS REMOTOS + RETIRO DE CONSTANCIAS)
// ============================================================================
// Garantías:
// - Cero peticiones de red reales (`globalThis.fetch` bloqueado).
// - Cubre creación/edición, publicación inmediata y programada, vigencia en
//   America/Mexico_City, segmentación por rol, fijado y orden determinista,
//   desactivación/reactivación, conflicto de concurrencia optimista (40001),
//   aislamiento entre cuentas, no regresión INC-PROD-001, errores reales de
//   conectividad sin fallback local, retiro completo de Constancias y
//   conservación intacta de historial académico, calificaciones e inscripciones.
// ============================================================================

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthSession, UserRole } from '../../types';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import {
  RemoteAnnouncementRepository,
  type RemoteAnnouncementRecord,
} from '../../layer3_data/remoteAnnouncementRepository';
import {
  RemoteAnnouncementService,
  computeEffectiveAnnouncementStatus,
  getAnnouncementAllowedActions,
  sortAnnouncementsDeterministically,
} from '../../layer2_business/remoteAnnouncementService';
import {
  evaluateRouteAccess,
  resolvePostHydrationNavigation,
} from '../../layer2_business/routeAuthorizationRules';
import { resolveStudentNotificationTarget } from '../../layer2_business/notificationService';
import {
  ADMINISTRATIVE_MODULES,
  isAdministrativeTab,
} from '../../layer1_presentation/components/administrative/administrativeTabs';
import {
  COORDINATION_TABS,
  isCoordinationTab,
} from '../../layer1_presentation/components/coordination/coordinationTabs';
import { CoordinationPortalView } from '../../layer1_presentation/components/coordination/CoordinationPortalView';
import { RemoteAnnouncementsManagementView } from '../../layer1_presentation/components/coordination/RemoteAnnouncementsManagementView';
import { RemoteInternalAnnouncementsBanner } from '../../layer1_presentation/components/RemoteInternalAnnouncementsBanner';
import { AnnouncementsSection } from '../../layer1_presentation/components/AnnouncementsSection';
import { UnifiedPortalsView } from '../../layer1_presentation/pages/UnifiedPortalsView';
import { RemoteStudentPendingViews } from '../../layer1_presentation/components/RemoteStudentPendingViews';
import { RemoteTeacherPendingViews } from '../../layer1_presentation/components/teacher/RemoteTeacherPendingViews';
import { RemoteAdministrativePendingViews } from '../../layer1_presentation/components/administrative/RemoteAdministrativePendingViews';
import { authClientFactory } from '../../layer3_data/auth/authClientFactory';
import { gradesService } from '../../layer2_business/gradesService';
import { dbRepository } from '../../layer3_data/dbRepository';

const TEST_SUPABASE_URL = 'https://ggfososkxgadtzomitxb.supabase.co';
const TEST_PUBLISHABLE_KEY = 'sb_publishable_test_p15a_public_only_key';

function makeSession(rol: UserRole, overrides: Partial<NonNullable<AuthSession['user']>> = {}): AuthSession {
  return {
    isAuthenticated: true,
    authMode: 'SUPABASE_AUTH',
    user: {
      id: `uid-${rol.toLowerCase()}-01`,
      authUserId: `auth-${rol.toLowerCase()}-01`,
      nombre: `Usuario ${rol} Verificado`,
      correo: `${rol.toLowerCase()}@ipn.mx`,
      correoAuth: `${rol.toLowerCase()}@ipn.mx`,
      identificador: rol === 'ALUMNO' ? '2026609999' : `${rol.toLowerCase()}@ipn.mx`,
      rol,
      teacherId: rol === 'DOCENTE' ? 'prof-01' : undefined,
      ...overrides,
    },
  };
}

function makeFakeRpcClient(handlers: {
  rpc: (fn: string, params?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
}): SupabaseClient {
  return {
    rpc: (fn: string, params?: Record<string, unknown>) => handlers.rpc(fn, params),
  } as unknown as SupabaseClient;
}

function makeRawRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'ann-test-001',
    titulo: 'Convocatoria CELEX 2026-2',
    resumen: 'Inicio de prerregistro en línea para el periodo vigente.',
    contenido: 'Consulta fechas, requisitos y horarios disponibles en SISAE CELEX.',
    categoria: 'CONVOCATORIA',
    fecha_publicacion: '2026-12-07',
    activo: true,
    estado: 'PUBLICADO',
    estado_efectivo: 'PUBLICADO',
    es_publico: true,
    audiencia_roles: ['PUBLICO', 'ALUMNO'],
    vigente_desde: '2026-12-01',
    vigente_hasta: '2026-12-31',
    fijado: false,
    autor_nombre: 'Coordinación CELEX UPIICSA',
    updated_by_nombre: 'Coordinación CELEX UPIICSA',
    version: 1,
    created_at: '2026-12-07T10:00:00Z',
    updated_at: '2026-12-07T10:00:00Z',
    server_date_mx: '2026-12-07',
    ...overrides,
  };
}

describe('Fase P1.5A — Anuncios y comunicados con persistencia remota + Retiro de Constancias', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    setAuthConfigInputOverrideForTests({
      rawMode: 'SUPABASE_AUTH',
      rawSupabaseUrl: TEST_SUPABASE_URL,
      rawSupabaseKey: TEST_PUBLISHABLE_KEY,
      isBuildCommand: false,
      prod: false,
      dev: true,
      viteMode: 'test',
      nodeEnv: 'test',
      hostname: 'localhost',
    });
    // Blindaje absoluto: ninguna prueba puede tocar red real
    globalThis.fetch = vi.fn(() => {
      throw new Error('RED_REAL_BLOQUEADA_EN_PRUEBAS_P15A');
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setAuthConfigInputOverrideForTests(null);
    vi.restoreAllMocks();
  });

  it('[P15A-01] Crea y edita anuncios remotos validando reglas de negocio, fechas y audiencias', async () => {
    const rpcSpy = vi.fn(async (fn: string, params?: Record<string, unknown>) => {
      if (fn === 'save_announcement_atomic') {
        const isEdit = Boolean(params?.p_id);
        return {
          data: [
            makeRawRow({
              id: isEdit ? params?.p_id : 'ann-created-01',
              titulo: params?.p_titulo,
              resumen: params?.p_resumen,
              contenido: params?.p_contenido,
              categoria: params?.p_categoria,
              audiencia_roles: params?.p_audiencia_roles,
              estado: params?.p_estado,
              estado_efectivo: params?.p_estado === 'BORRADOR' ? 'BORRADOR' : 'PUBLICADO',
              vigente_desde: params?.p_vigente_desde,
              vigente_hasta: params?.p_vigente_hasta,
              fijado: params?.p_fijado,
              version: isEdit ? Number(params?.p_expected_version) + 1 : 1,
            }),
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    });

    const repo = new RemoteAnnouncementRepository({ clientOverride: makeFakeRpcClient({ rpc: rpcSpy }) });
    const service = new RemoteAnnouncementService(repo);
    const coordSession = makeSession('COORDINADOR');

    // Validaciones previas fallan sin llamar RPC
    const badRange = await service.saveAnnouncement(coordSession, {
      titulo: 'Fechas inválidas',
      resumen: 'Resumen válido de prueba',
      contenido: 'Contenido válido con longitud suficiente.',
      categoria: 'GENERAL',
      audienciaRoles: ['PUBLICO'],
      estado: 'PUBLICADO',
      vigenteDesde: '2026-12-20',
      vigenteHasta: '2026-12-10',
    });
    expect(badRange.ok).toBe(false);
    expect(rpcSpy).not.toHaveBeenCalled();

    const expiredPub = await service.saveAnnouncement(coordSession, {
      titulo: 'Anuncio ya vencido',
      resumen: 'Resumen válido de prueba',
      contenido: 'Contenido válido con longitud suficiente.',
      categoria: 'EVENTO',
      audienciaRoles: ['PUBLICO'],
      estado: 'PUBLICADO',
      vigenteDesde: '2025-01-01',
      vigenteHasta: '2025-01-15',
    });
    expect(expiredPub.ok).toBe(false);
    expect(rpcSpy).not.toHaveBeenCalled();

    // Creación válida de borrador
    const created = await service.saveAnnouncement(coordSession, {
      titulo: 'Aviso de exámenes <script>alert(1)</script>',
      resumen: 'Fechas confirmadas para evaluaciones MT.',
      contenido: 'Consulta las aulas asignadas con tu docente titular.',
      categoria: 'CONVOCATORIA',
      audienciaRoles: ['PUBLICO', 'ALUMNO'],
      estado: 'BORRADOR',
      fijado: false,
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.data.id).toBe('ann-created-01');
      expect(created.data.version).toBe(1);
      expect(created.data.estadoEfectivo).toBe('BORRADOR');
    }

    // Edición válida con expectedVersion=1
    const updated = await service.saveAnnouncement(coordSession, {
      id: 'ann-created-01',
      expectedVersion: 1,
      titulo: 'Aviso de exámenes actualizado',
      resumen: 'Fechas actualizadas para evaluaciones MT y FN.',
      contenido: 'Revisa los horarios actualizados en tu portal.',
      categoria: 'URGENTE',
      audienciaRoles: ['PUBLICO', 'ALUMNO', 'DOCENTE'],
      estado: 'PUBLICADO',
      vigenteDesde: '2026-12-01',
      vigenteHasta: '2027-01-31',
      fijado: true,
    });
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.data.version).toBe(2);
      expect(updated.data.fijado).toBe(true);
      expect(updated.data.estadoEfectivo).toBe('PUBLICADO');
    }
  });

  it('[P15A-02] Calcula estados efectivos (BORRADOR, PROGRAMADO, PUBLICADO, VENCIDO, INACTIVO) en America/Mexico_City', () => {
    const todayMx = '2026-12-07';
    expect(computeEffectiveAnnouncementStatus({ estado: 'BORRADOR', activo: false, vigenteDesde: null, vigenteHasta: null }, todayMx)).toBe('BORRADOR');
    expect(computeEffectiveAnnouncementStatus({ estado: 'INACTIVO', activo: false, vigenteDesde: null, vigenteHasta: null }, todayMx)).toBe('INACTIVO');
    expect(computeEffectiveAnnouncementStatus({ estado: 'PUBLICADO', activo: true, vigenteDesde: '2026-12-15', vigenteHasta: '2026-12-30' }, todayMx)).toBe('PROGRAMADO');
    expect(computeEffectiveAnnouncementStatus({ estado: 'PUBLICADO', activo: true, vigenteDesde: '2026-12-01', vigenteHasta: '2026-12-07' }, todayMx)).toBe('PUBLICADO');
    expect(computeEffectiveAnnouncementStatus({ estado: 'PUBLICADO', activo: true, vigenteDesde: '2026-11-01', vigenteHasta: '2026-12-06' }, todayMx)).toBe('VENCIDO');
  });

  it('[P15A-03] Ordena de forma determinista: fijado DESC, fechaPublicacion DESC, createdAt DESC, id ASC', () => {
    const base: Omit<RemoteAnnouncementRecord, 'id' | 'fijado' | 'fechaPublicacion' | 'createdAt'> = {
      titulo: 'T',
      resumen: 'R',
      contenido: 'C',
      categoria: 'GENERAL',
      activo: true,
      estado: 'PUBLICADO',
      estadoEfectivo: 'PUBLICADO',
      esPublico: true,
      audienciaRoles: ['PUBLICO'],
      vigenteDesde: null,
      vigenteHasta: null,
      autorNombre: 'Coordinación',
      updatedByNombre: null,
      version: 1,
      updatedAt: '2026-12-07T00:00:00Z',
      serverDateMx: '2026-12-07',
    };
    const sorted = sortAnnouncementsDeterministically([
      { ...base, id: 'ann-b', fijado: false, fechaPublicacion: '2026-12-07', createdAt: '2026-12-07T08:00:00Z' },
      { ...base, id: 'ann-a', fijado: false, fechaPublicacion: '2026-12-07', createdAt: '2026-12-07T08:00:00Z' },
      { ...base, id: 'ann-pin-old', fijado: true, fechaPublicacion: '2026-12-01', createdAt: '2026-12-01T08:00:00Z' },
      { ...base, id: 'ann-pin-new', fijado: true, fechaPublicacion: '2026-12-05', createdAt: '2026-12-05T08:00:00Z' },
    ]);
    expect(sorted.map((a) => a.id)).toEqual(['ann-pin-new', 'ann-pin-old', 'ann-a', 'ann-b']);
  });

  it('[P15A-04] Aplica control estricto de roles: solo COORDINADOR y ADMIN administran; 5 roles leen su cartelera segmentada', async () => {
    const rpcSpy = vi.fn(async (fn: string) => {
      if (fn === 'get_my_segmented_announcements') {
        return {
          data: [
            makeRawRow({
              id: 'ann-doc-only',
              titulo: 'Cierre de actas MT',
              es_publico: false,
              audiencia_roles: ['DOCENTE'],
              fijado: true,
            }),
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    });
    const repo = new RemoteAnnouncementRepository({ clientOverride: makeFakeRpcClient({ rpc: rpcSpy }) });
    const service = new RemoteAnnouncementService(repo);

    for (const deniedRole of ['ALUMNO', 'DOCENTE', 'ADMINISTRATIVO'] as UserRole[]) {
      const denied = await service.loadAdminSnapshot(makeSession(deniedRole));
      expect(denied.ok).toBe(false);
      if (!denied.ok) expect(denied.code).toBe('ACCESS_DENIED');

      const dummyAnn: RemoteAnnouncementRecord = {
        id: 'ann-1',
        titulo: 'Aviso',
        resumen: 'Resumen',
        contenido: 'Contenido',
        categoria: 'GENERAL',
        fechaPublicacion: '2026-12-07',
        activo: true,
        estado: 'PUBLICADO',
        estadoEfectivo: 'PUBLICADO',
        esPublico: true,
        audienciaRoles: ['PUBLICO'],
        vigenteDesde: null,
        vigenteHasta: null,
        fijado: false,
        autorNombre: 'Coordinación',
        updatedByNombre: null,
        version: 1,
        createdAt: '2026-12-07T00:00:00Z',
        updatedAt: '2026-12-07T00:00:00Z',
        serverDateMx: '2026-12-07',
      };
      const deniedDeact = await service.setAnnouncementActive(makeSession(deniedRole), dummyAnn, false, 'Motivo');
      expect(deniedDeact.ok).toBe(false);
      if (!deniedDeact.ok) expect(deniedDeact.code).toBe('ACCESS_DENIED');
    }
    expect(rpcSpy).not.toHaveBeenCalled();

    // DOCENTE sí puede leer su cartelera segmentada
    const docFeed = await service.listMySegmentedAnnouncements(makeSession('DOCENTE'));
    expect(docFeed.ok).toBe(true);
    if (docFeed.ok) {
      expect(docFeed.data).toHaveLength(1);
      expect(docFeed.data[0].id).toBe('ann-doc-only');
    }
  });

  it('[P15A-05] Desactivación, reactivación y conflicto de concurrencia optimista (40001) sin corromper estado', async () => {
    const rpcSpy = vi.fn(async (fn: string, params?: Record<string, unknown>) => {
      if (fn === 'set_announcement_active_atomic') {
        if (params?.p_expected_version === 1) {
          return {
            data: null,
            error: { code: '40001', message: 'Conflicto de concurrencia: el anuncio fue modificado por otro usuario.' },
          };
        }
        const active = Boolean(params?.p_active ?? params?.p_activo);
        return {
          data: [
            makeRawRow({
              id: params?.p_id,
              activo: active,
              estado: active ? 'PUBLICADO' : 'INACTIVO',
              estado_efectivo: active ? 'PUBLICADO' : 'INACTIVO',
              fijado: false,
              version: Number(params?.p_expected_version) + 1,
            }),
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    });
    const repo = new RemoteAnnouncementRepository({ clientOverride: makeFakeRpcClient({ rpc: rpcSpy }) });
    const service = new RemoteAnnouncementService(repo);
    const adminSession = makeSession('ADMIN');

    const baseAnn: RemoteAnnouncementRecord = {
      id: 'ann-01',
      titulo: 'Aviso operativo',
      resumen: 'Resumen',
      contenido: 'Contenido',
      categoria: 'GENERAL',
      fechaPublicacion: '2026-12-07',
      activo: true,
      estado: 'PUBLICADO',
      estadoEfectivo: 'PUBLICADO',
      esPublico: true,
      audienciaRoles: ['PUBLICO'],
      vigenteDesde: null,
      vigenteHasta: null,
      fijado: false,
      autorNombre: 'Administración',
      updatedByNombre: null,
      version: 1,
      createdAt: '2026-12-07T00:00:00Z',
      updatedAt: '2026-12-07T00:00:00Z',
      serverDateMx: '2026-12-07',
    };

    // Conflicto optimista
    const conflict = await service.setAnnouncementActive(adminSession, { ...baseAnn, version: 1 }, false, 'Cierre');
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) {
      expect(conflict.code).toBe('CONCURRENCY_CONFLICT');
      expect(conflict.error).toMatch(/concurrencia/i);
    }

    // Desactivación con versión actual 2 -> versión 3 INACTIVO
    const deact = await service.setAnnouncementActive(adminSession, { ...baseAnn, version: 2 }, false, 'Cierre oficial');
    expect(deact.ok).toBe(true);
    if (deact.ok) {
      expect(deact.data.estadoEfectivo).toBe('INACTIVO');
      expect(deact.data.version).toBe(3);
    }

    // Reactivación con versión 3 -> versión 4 PUBLICADO
    const react = await service.setAnnouncementActive(adminSession, { ...baseAnn, version: 3, activo: false, estado: 'INACTIVO', estadoEfectivo: 'INACTIVO' }, true, 'Reapertura');
    expect(react.ok).toBe(true);
    if (react.ok) {
      expect(react.data.estadoEfectivo).toBe('PUBLICADO');
      expect(react.data.version).toBe(4);
    }
  });

  it('[P15A-06] No regresión INC-PROD-001: lectura pública desacoplada del cliente autenticado/época y sin JWT de usuario', async () => {
    const epochSpy = vi.spyOn(authClientFactory, 'getActiveEpochHandle').mockReturnValue(null);
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};

    const mockPublicFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      const h = new Headers(init?.headers);
      h.forEach((v, k) => {
        capturedHeaders[k.toLowerCase()] = v;
      });
      return new Response(
        JSON.stringify([
          {
            id: 'ann-pub-1',
            titulo: 'Convocatoria pública vigente',
            resumen: 'Resumen público',
            contenido: 'Contenido público',
            categoria: 'CONVOCATORIA',
            fecha_publicacion: '2026-12-07',
            activo: true,
            vigente_desde: '2026-12-01',
            vigente_hasta: '2026-12-31',
            fijado: true,
            autor_nombre: 'Coordinación CELEX',
            created_at: '2026-12-07T08:00:00Z',
            updated_at: '2026-12-07T08:00:00Z',
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });

    const repo = new RemoteAnnouncementRepository({ publicFetchOverride: mockPublicFetch as unknown as typeof fetch });
    const service = new RemoteAnnouncementService(repo);
    const res = await service.listPublicAnnouncements();

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data).toHaveLength(1);
      expect(res.data[0].id).toBe('ann-pub-1');
      expect(res.data[0].fijado).toBe(true);
      expect(res.data[0].autor).toBe('Coordinación CELEX');
    }
    // Jamás consultó la época autenticada ni envió Authorization con JWT de usuario
    expect(epochSpy).not.toHaveBeenCalled();
    expect(capturedHeaders['apikey']).toBe(TEST_PUBLISHABLE_KEY);
    expect(capturedHeaders['authorization']).toBeUndefined();
    // Verifica que solo solicita columnas permitidas por GRANT SELECT TO anon (nunca created_by, estado, audiencia_roles)
    const decodedUrl = decodeURIComponent(capturedUrl);
    expect(decodedUrl).not.toContain('created_by');
    expect(decodedUrl).not.toContain('idempotency_key');
    expect(decodedUrl).not.toContain('audiencia_roles');
  });

  it('[P15A-07] Error real de conectividad devuelve error honesto sin fallback a DEMO_ISOLATED ni localStorage', async () => {
    const failingFetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const repo = new RemoteAnnouncementRepository({ publicFetchOverride: failingFetch as unknown as typeof fetch });
    const service = new RemoteAnnouncementService(repo);
    const res = await service.listPublicAnnouncements();

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('CONNECTION_ERROR');
      expect(res.error.length).toBeGreaterThan(10);
    }

    // AnnouncementsSection muestra el error honesto (cero fallback local)
    const errHtml = renderToStaticMarkup(
      React.createElement(AnnouncementsSection, {
        announcements: [],
        error: !res.ok ? res.error : 'Error',
        isRemoteMode: true,
      })
    );
    expect(errHtml).toContain('announcements-error');
    expect(errHtml).not.toContain('dbSeed');
  });

  it('[P15A-08] Aislamiento entre cuentas y limpieza en UI: banner interno oculto sin sesión y gestión habilitada solo para COORDINADOR/ADMIN', () => {
    // Sin sesión: banner interno no renderiza nada
    const unauthBanner = renderToStaticMarkup(
      React.createElement(RemoteInternalAnnouncementsBanner, {
        session: { isAuthenticated: false, authMode: 'SUPABASE_AUTH', user: null },
      })
    );
    expect(unauthBanner).toBe('');

    // Gestión de anuncios en CoordinationPortalView: habilitada para COORDINADOR y ADMIN, rechazada para ALUMNO
    expect(isCoordinationTab('anuncios')).toBe(true);
    expect(COORDINATION_TABS).toContain('anuncios');

    const coordHtml = renderToStaticMarkup(
      React.createElement(CoordinationPortalView, {
        session: makeSession('COORDINADOR'),
        activeTab: 'anuncios',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(coordHtml).toContain('remote-announcements-management');

    const adminHtml = renderToStaticMarkup(
      React.createElement(CoordinationPortalView, {
        session: makeSession('ADMIN'),
        activeTab: 'anuncios',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(adminHtml).toContain('remote-announcements-management');

    const studentDeniedHtml = renderToStaticMarkup(
      React.createElement(RemoteAnnouncementsManagementView, {
        session: makeSession('ALUMNO'),
        onSuccess: () => {},
        onError: () => {},
      })
    );
    expect(studentDeniedHtml).toContain('remote-announcements-denied');

    // Escapado seguro XSS en cartelera pública (React escapa texto plano)
    const xssHtml = renderToStaticMarkup(
      React.createElement(AnnouncementsSection, {
        announcements: [
          {
            id: 'ann-xss',
            titulo: '<img src=x onerror=alert(1)> Aviso oficial',
            resumen: '<script>evil()</script> Resumen seguro',
            contenido: 'Cuerpo seguro',
            prioridad: 'URGENTE',
            fechaPublicacion: '2026-12-07',
            autor: 'Coordinación CELEX',
            fijado: true,
            activa: true,
          },
        ],
        isRemoteMode: true,
      })
    );
    expect(xssHtml).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(xssHtml).not.toContain('<script>evil()</script>');
    expect(xssHtml).toContain('announcement-pinned-ann-xss');
  });

  it('[P15A-09] Retiro definitivo de Constancias: sin accesos en menús/portales y rutas heredadas redirigen con seguridad', () => {
    // 1. Menú administrativo: Constancias retirado (14 módulos)
    expect(isAdministrativeTab('constancias')).toBe(false);
    expect(ADMINISTRATIVE_MODULES.some((m) => (m.id as string) === 'constancias')).toBe(false);

    // 2. Menú alumno en UnifiedPortalsView: sin botón/opción de Constancias
    const studentPortalHtml = renderToStaticMarkup(
      React.createElement(UnifiedPortalsView, {
        session: makeSession('ALUMNO'),
        activities: [],
        teachers: [],
        students: [],
        enrollments: [],
        announcements: [],
        requests: [],
        onRefreshData: () => {},
        onOpenPreRegister: () => {},
        onOpenSaes: () => {},
        onLogout: () => {},
        initialStudentTab: 'inicio',
      })
    );
    expect(studentPortalHtml).toContain('Historial académico');
    expect(studentPortalHtml).toContain('Calificaciones');
    expect(studentPortalHtml).not.toContain('>Constancias<');
    expect(studentPortalHtml).not.toContain('Emisión de Constancias');

    // 3. Portales de los otros roles tampoco muestran accesos a Constancias
    const teacherHomeHtml = renderToStaticMarkup(
      React.createElement(RemoteTeacherPendingViews, {
        session: makeSession('DOCENTE'),
        activeTab: 'inicio',
        onNavigate: () => {},
      })
    );
    expect(teacherHomeHtml).not.toContain('Constancias');

    const adminStaffHomeHtml = renderToStaticMarkup(
      React.createElement(RemoteAdministrativePendingViews, {
        session: makeSession('ADMINISTRATIVO'),
        activeTab: 'inicio',
        onNavigate: () => {},
      })
    );
    expect(adminStaffHomeHtml).not.toContain('Constancias');

    // 4. Rutas directas retiradas bloqueadas y redirigidas al inicio del portal del rol
    const studentSession = makeSession('ALUMNO');
    const studentRouteCheck = evaluateRouteAccess(studentSession, 'portales', 'constancias');
    expect(studentRouteCheck.allowed).toBe(false);
    expect(studentRouteCheck.redirectTab).toBe('portales');
    expect(studentRouteCheck.redirectSubTab).toBe('inicio');

    const resolvedStudent = resolvePostHydrationNavigation(studentSession, {
      tab: 'portales',
      subTab: 'constancias',
      source: 'hash',
    });
    expect(resolvedStudent.tab).toBe('portales');
    expect(resolvedStudent.subTab).toBe('inicio');
    expect(resolvedStudent.canonicalHash).toBe('#portales/inicio');

    const adminStaffSession = makeSession('ADMINISTRATIVO');
    const adminRouteCheck = evaluateRouteAccess(adminStaffSession, 'portales', 'admin/constancias');
    expect(adminRouteCheck.allowed).toBe(false);
    expect(adminRouteCheck.redirectTab).toBe('portales');
    expect(adminRouteCheck.redirectSubTab).toBe('admin/inicio');

    const resolvedAdmin = resolvePostHydrationNavigation(adminStaffSession, {
      tab: 'portales',
      adminSubTab: 'constancias',
      source: 'hash',
    });
    expect(resolvedAdmin.tab).toBe('portales');
    expect(resolvedAdmin.adminSubTab).toBe('inicio');
    expect(resolvedAdmin.canonicalHash).toBe('#portales/admin/inicio');

    // 5. Notificación heredada que menciona constancia redirige a historial académico
    expect(
      resolveStudentNotificationTarget({
        title: 'Acreditación de nivel Inglés B2',
        category: 'Servicios académicos',
        targetLabel: 'Ir a Constancias',
      })
    ).toBe('historial');
  });

  it('[P15A-10] Conserva íntegramente historial académico, calificaciones e inscripciones tras retirar Constancias', () => {
    // Vistas remotas de Calificaciones e Historial académico del alumno siguen activas
    const studentGradesHtml = renderToStaticMarkup(
      React.createElement(RemoteStudentPendingViews, {
        session: makeSession('ALUMNO'),
        activeTab: 'calificaciones',
        onNavigate: () => {},
      })
    );
    expect(studentGradesHtml).toContain('remote-student-calificaciones');

    const studentHistoryHtml = renderToStaticMarkup(
      React.createElement(RemoteStudentPendingViews, {
        session: makeSession('ALUMNO'),
        activeTab: 'historial',
        onNavigate: () => {},
      })
    );
    expect(studentHistoryHtml).toContain('remote-student-historial');

    // Reglas de acreditación e inscripciones históricas permanecen intactas (evaluadas en modo DEMO_ISOLATED)
    setAuthConfigInputOverrideForTests({
      rawMode: 'DEMO_ISOLATED',
      rawSupabaseUrl: '',
      rawSupabaseKey: '',
      isBuildCommand: false,
      prod: false,
      dev: true,
      viteMode: 'test',
      nodeEnv: 'test',
      hostname: 'localhost',
    });
    const enrollments = dbRepository.getEnrollments();
    expect(enrollments.length).toBeGreaterThan(0);
    const diag = gradesService.getAcademicRequirementsForStudent(enrollments[0].alumnoId);
    expect(diag).toBeDefined();
    expect(typeof diag.creditosTotales).toBe('number');
  });

  it('[P15A-11] OBS-ANU-002: Matriz exacta de acciones por estado (BORRADOR jamás muestra Reactivar; Reactivar exclusivo de INACTIVO)', async () => {
    const baseRecord: RemoteAnnouncementRecord = {
      id: 'ann-base',
      titulo: 'Título de prueba',
      resumen: 'Resumen de prueba',
      contenido: 'Contenido completo de prueba para validar matriz de acciones.',
      categoria: 'CONVOCATORIA',
      fechaPublicacion: '2026-12-07',
      activo: false,
      estado: 'BORRADOR',
      estadoEfectivo: 'BORRADOR',
      esPublico: true,
      audienciaRoles: ['PUBLICO', 'ALUMNO'],
      vigenteDesde: null,
      vigenteHasta: null,
      fijado: false,
      autorNombre: 'Coordinación CELEX UPIICSA',
      updatedByNombre: 'Coordinación CELEX UPIICSA',
      version: 1,
      createdAt: '2026-12-07T08:00:00Z',
      updatedAt: '2026-12-07T08:00:00Z',
      serverDateMx: '2026-12-07',
    };

    const draft: RemoteAnnouncementRecord = { ...baseRecord, id: 'ann-draft', estado: 'BORRADOR', activo: false, estadoEfectivo: 'BORRADOR' };
    const scheduled: RemoteAnnouncementRecord = { ...baseRecord, id: 'ann-sched', estado: 'PUBLICADO', activo: true, estadoEfectivo: 'PROGRAMADO', vigenteDesde: '2026-12-20' };
    const published: RemoteAnnouncementRecord = { ...baseRecord, id: 'ann-pub', estado: 'PUBLICADO', activo: true, estadoEfectivo: 'PUBLICADO', fijado: true };
    const inactive: RemoteAnnouncementRecord = { ...baseRecord, id: 'ann-inact', estado: 'INACTIVO', activo: false, estadoEfectivo: 'INACTIVO' };
    const expired: RemoteAnnouncementRecord = { ...baseRecord, id: 'ann-exp', estado: 'PUBLICADO', activo: true, estadoEfectivo: 'VENCIDO', vigenteHasta: '2026-12-01' };

    expect(getAnnouncementAllowedActions(draft)).toEqual({ canEdit: true, canTogglePin: false, canDeactivate: false, canReactivate: false });
    expect(getAnnouncementAllowedActions(scheduled)).toEqual({ canEdit: true, canTogglePin: true, canDeactivate: true, canReactivate: false });
    expect(getAnnouncementAllowedActions(published)).toEqual({ canEdit: true, canTogglePin: true, canDeactivate: true, canReactivate: false });
    expect(getAnnouncementAllowedActions(inactive)).toEqual({ canEdit: true, canTogglePin: false, canDeactivate: false, canReactivate: true });
    expect(getAnnouncementAllowedActions(expired)).toEqual({ canEdit: true, canTogglePin: false, canDeactivate: true, canReactivate: false });

    // Capa 2 rechaza reactivar o desactivar un BORRADOR sin tocar RPC
    const rpcSpy = vi.fn(async () => ({ data: [], error: null }));
    const repo = new RemoteAnnouncementRepository({ clientOverride: makeFakeRpcClient({ rpc: rpcSpy }) });
    const service = new RemoteAnnouncementService(repo);
    const coordSession = makeSession('COORDINADOR');

    const reactDraft = await service.setAnnouncementActive(coordSession, draft, true, 'Intento inválido');
    expect(reactDraft.ok).toBe(false);
    if (!reactDraft.ok) expect(reactDraft.code).toBe('VALIDATION_ERROR');

    const deactDraft = await service.setAnnouncementActive(coordSession, draft, false, 'Intento inválido');
    expect(deactDraft.ok).toBe(false);
    if (!deactDraft.ok) expect(deactDraft.code).toBe('VALIDATION_ERROR');
    expect(rpcSpy).not.toHaveBeenCalled();

    // Renderizado real en tabla y tarjetas con los 5 estados
    const html = renderToStaticMarkup(
      React.createElement(RemoteAnnouncementsManagementView, {
        session: coordSession,
        onSuccess: () => {},
        onError: () => {},
        initialSnapshotOverride: {
          announcements: [draft, scheduled, published, inactive, expired],
          auditEvents: [],
          serverDateMx: '2026-12-07',
          counts: { total: 5, published: 1, scheduled: 1, drafts: 1, expired: 1, inactive: 1 },
        },
      })
    );

    // Extraer fila de borrador y confirmar que NO contiene Reactivar ni Desactivar
    const draftRowMatch = html.match(/data-testid="announcement-row-ann-draft"[\s\S]*?<\/tr>/);
    expect(draftRowMatch?.[0]).toBeDefined();
    expect(draftRowMatch?.[0]).toContain('Editar');
    expect(draftRowMatch?.[0]).not.toContain('Reactivar');
    expect(draftRowMatch?.[0]).not.toContain('Desactivar');

    const draftCardMatch = html.match(/data-testid="announcement-card-ann-draft"[\s\S]*?<\/article>/);
    expect(draftCardMatch?.[0]).toBeDefined();
    expect(draftCardMatch?.[0]).toContain('Editar');
    expect(draftCardMatch?.[0]).not.toContain('Reactivar');
    expect(draftCardMatch?.[0]).not.toContain('Desactivar');

    // Extraer fila de inactivo y confirmar que SÍ contiene Reactivar
    const inactiveRowMatch = html.match(/data-testid="announcement-row-ann-inact"[\s\S]*?<\/tr>/);
    expect(inactiveRowMatch?.[0]).toContain('Reactivar');
    expect(inactiveRowMatch?.[0]).not.toContain('Desactivar');

    // Extraer fila de vencido: Editar + Desactivar, sin Fijar ni Reactivar
    const expiredRowMatch = html.match(/data-testid="announcement-row-ann-exp"[\s\S]*?<\/tr>/);
    expect(expiredRowMatch?.[0]).toContain('Editar');
    expect(expiredRowMatch?.[0]).toContain('Desactivar');
    expect(expiredRowMatch?.[0]).not.toContain('Reactivar');
    expect(expiredRowMatch?.[0]).not.toContain('Fijar');

    // OBS-ANU-001: sin columnas sticky superpuestas en la tabla de anuncios
    expect(html).toContain('ann-desktop-table-wrap');
    expect(html).toContain('ann-cards-list');
    expect(html).not.toContain('academic-col-sticky-right');
    expect(html).not.toContain('academic-col-sticky-left');

    // Verificar menú lateral efectivo para COORDINADOR y ADMIN incluye Anuncios y comunicados
    for (const mgrRole of ['COORDINADOR', 'ADMIN'] as UserRole[]) {
      const portalHtml = renderToStaticMarkup(
        React.createElement(UnifiedPortalsView, {
          session: makeSession(mgrRole),
          activities: [],
          teachers: [],
          students: [],
          enrollments: [],
          announcements: [],
          requests: [],
          onRefreshData: () => {},
          onOpenPreRegister: () => {},
          onOpenSaes: () => {},
          onLogout: () => {},
          initialCoordTab: 'anuncios',
        })
      );
      expect(portalHtml).toContain('Anuncios y comunicados');
      expect(portalHtml).toContain('remote-announcements-management');
    }
  });
});
