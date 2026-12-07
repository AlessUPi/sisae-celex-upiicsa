import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthSession, UserRole } from '../../types';
import {
  setAuthConfigInputOverrideForTests,
  setAuthModeOverrideForTests,
} from '../../layer2_business/authModeConfig';
import {
  captureNavigationIntent,
  resolvePostHydrationNavigation,
} from '../../layer2_business/routeAuthorizationRules';
import { inferAuthPortalContextFromRoute } from '../../layer2_business/portalAuthContext';
import { coordinationService } from '../../layer2_business/coordinationService';
import { CoordinationPortalView } from '../../layer1_presentation/components/coordination/CoordinationPortalView';
import { AdminDashboard } from '../../layer1_presentation/pages/AdminDashboard';
import { AuthClientFactory, type CreateClientFn } from '../../layer3_data/auth/authClientFactory';
import { AuthSessionCoordinator } from '../../layer2_business/auth/authSessionCoordinator';
import type { AuthConfigInput, StorageLike } from '../../layer2_business/auth/authContracts';

const OFFICIAL_REMOTE_URL = 'https://ggfososkxgadtzomitxb.supabase.co';
const SYNTHETIC_PUBLISHABLE_KEY = 'sb_publishable_p1_3_synthetic_client_key_001';
const SYNTHETIC_ACCESS_TOKEN = 'synthetic_jwt_never_store_in_public_state_p13';

function makeRemoteConfigInput(): AuthConfigInput {
  return {
    rawMode: 'SUPABASE_AUTH',
    rawSupabaseUrl: OFFICIAL_REMOTE_URL,
    rawSupabaseKey: SYNTHETIC_PUBLISHABLE_KEY,
    isBuildCommand: false,
    prod: false,
    dev: true,
    viteMode: 'development',
    nodeEnv: 'development',
    hostname: '127.0.0.1',
  };
}

function makeRemoteSession(role: UserRole, overrides: Partial<NonNullable<AuthSession['user']>> = {}): AuthSession {
  return {
    isAuthenticated: true,
    authMode: 'SUPABASE_AUTH',
    accountStatus: 'LINKED_ACTIVE',
    user: {
      authUserId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      identificador: role === 'ADMIN' ? 'admin.celex@ipn.mx' : `${role.toLowerCase()}@ipn.mx`,
      nombre: role === 'ADMIN' ? 'Administrador del Sistema CELEX' : `Usuario ${role}`,
      correoAuth: role === 'ADMIN' ? 'admin.celex@ipn.mx' : `${role.toLowerCase()}@ipn.mx`,
      correo: role === 'ADMIN' ? 'admin.celex@ipn.mx' : `${role.toLowerCase()}@ipn.mx`,
      telefono: '5556242000',
      cargo: role === 'ADMIN' ? 'Administrador del Sistema' : 'Personal CELEX',
      area: 'CELEX UPIICSA',
      extension: '70100',
      horarioAtencion: 'Lunes a Viernes 09:00 - 18:00',
      rol: role,
      ...overrides,
    },
  };
}

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe('Fase P1.3 — INC-003: Portal administrativo y coordinación bajo SUPABASE_AUTH', () => {
  beforeEach(() => {
    setAuthModeOverrideForTests(null);
    setAuthConfigInputOverrideForTests(makeRemoteConfigInput());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setAuthModeOverrideForTests(null);
    setAuthConfigInputOverrideForTests(null);
  });

  it('permite el ingreso de ADMIN autenticado vía SUPABASE_AUTH sin mostrar error de modo demostrativo ni invocar coordinationService', () => {
    const dashSpy = vi.spyOn(coordinationService, 'getDashboard');
    const fixturesSpy = vi.spyOn(coordinationService, 'ensureFixtures');
    const adminSession = makeRemoteSession('ADMIN');

    const html = renderToStaticMarkup(
      React.createElement(CoordinationPortalView, {
        session: adminSession,
        activeTab: 'inicio',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );

    expect(html).toContain('Panel de Administración SISAE CELEX');
    expect(html).toContain('SUPABASE_AUTH · ADMIN');
    expect(html).toContain('Administrador del Sistema CELEX');
    expect(html).toContain('admin.celex@ipn.mx');
    expect(html).toContain('Módulos operativos pendientes de integración remota');
    expect(html).not.toContain('en modo demostrativo');
    expect(html).not.toContain('Acceso restringido al personal de coordinación');
    expect(dashSpy).not.toHaveBeenCalled();
    expect(fixturesSpy).not.toHaveBeenCalled();
  });

  it('renderiza en Mi perfil los metadatos reales hidratados desde get_my_authenticated_context sin edición simulada', () => {
    const adminSession = makeRemoteSession('ADMIN');

    const html = renderToStaticMarkup(
      React.createElement(CoordinationPortalView, {
        session: adminSession,
        activeTab: 'perfil',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );

    expect(html).toContain('remote-admin-profile');
    expect(html).toContain('Administrador del Sistema CELEX');
    expect(html).toContain('Administrador del Sistema');
    expect(html).toContain('CELEX UPIICSA');
    expect(html).toContain('70100');
    expect(html).toContain('Lunes a Viernes 09:00 - 18:00');
    expect(html).toContain('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
    expect(html).toContain('update_own_staff_contact()');
  });

  it('conecta Gestión de usuarios en P1.3B y mantiene estado pendiente explícito en los demás módulos sin persistencia remota', () => {
    const adminSession = makeRemoteSession('ADMIN');

    const usersHtml = renderToStaticMarkup(
      React.createElement(CoordinationPortalView, {
        session: adminSession,
        activeTab: 'usuarios',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );

    expect(usersHtml).toContain('remote-user-management-view');
    expect(usersHtml).toContain('Gestión de usuarios y roles');
    expect(usersHtml).toContain('admin-user-management');
    expect(usersHtml).toContain('trg_guard_last_active_admin');
    expect(usersHtml).not.toContain('en modo demostrativo');

    // Fase P1.3C: Catálogos institucionales (ADMIN) e Idiomas (ADMIN/COORDINADOR) ya están integrados
    const careersHtml = renderToStaticMarkup(
      React.createElement(CoordinationPortalView, {
        session: adminSession,
        activeTab: 'catalogos',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(careersHtml).toContain('remote-careers-catalog');
    expect(careersHtml).not.toContain('en modo demostrativo');

    const languagesHtml = renderToStaticMarkup(
      React.createElement(CoordinationPortalView, {
        session: adminSession,
        activeTab: 'idiomas',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(languagesHtml).toContain('remote-languages-catalog');
    expect(languagesHtml).not.toContain('en modo demostrativo');

    // Fase P1.4A: Grupos y Docentes ya están integrados con Supabase (muestran estado de carga/módulo remoto)
    for (const academicTab of ['docentes', 'grupos'] as const) {
      const academicHtml = renderToStaticMarkup(
        React.createElement(CoordinationPortalView, {
          session: adminSession,
          activeTab: academicTab,
          onNavigate: () => {},
          onRefreshData: () => {},
        })
      );
      expect(academicHtml).toContain(`remote-academic-loading-${academicTab}`);
      expect(academicHtml).not.toContain(`remote-pending-module-${academicTab}`);
      expect(academicHtml).not.toContain('en modo demostrativo');
    }

    // Fase P1.4B: Supervisión de bitácora general (reportes) ya está integrada en solo lectura para ADMIN
    const reportsHtml = renderToStaticMarkup(
      React.createElement(CoordinationPortalView, {
        session: adminSession,
        activeTab: 'reportes',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(reportsHtml).toContain('remote-admin-audit-supervision');
    expect(reportsHtml).not.toContain('en modo demostrativo');

    // Fase P1.4C: Supervisión de asistencias y evaluaciones integradas en solo lectura
    for (const supTab of ['asistencias', 'evaluaciones'] as const) {
      const supHtml = renderToStaticMarkup(
        React.createElement(CoordinationPortalView, {
          session: adminSession,
          activeTab: supTab,
          onNavigate: () => {},
          onRefreshData: () => {},
        })
      );
      expect(supHtml).toContain(`remote-supervision-${supTab}`);
      expect(supHtml).not.toContain('en modo demostrativo');
    }

    // Módulos aún sin persistencia remota (P1.5) mantienen estado pendiente explícito
    for (const tab of ['notificaciones', 'ayuda'] as const) {
      const tabHtml = renderToStaticMarkup(
        React.createElement(CoordinationPortalView, {
          session: adminSession,
          activeTab: tab,
          onNavigate: () => {},
          onRefreshData: () => {},
        })
      );
      expect(tabHtml).toContain(`remote-pending-module-${tab}`);
      expect(tabHtml).toContain('Pendiente de integración remota');
      expect(tabHtml).toContain('no se muestran registros demostrativos locales');
    }
  });

  it('mantiene separación estricta de privilegios: COORDINADOR puede ver su resumen remoto pero tiene DENEGADOS usuarios y catalogos', () => {
    const coordSession = makeRemoteSession('COORDINADOR');

    const homeHtml = renderToStaticMarkup(
      React.createElement(CoordinationPortalView, {
        session: coordSession,
        activeTab: 'inicio',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(homeHtml).toContain('Panel de Coordinación CELEX');
    expect(homeHtml).toContain('SUPABASE_AUTH · COORDINADOR');

    for (const adminOnlyTab of ['usuarios', 'catalogos'] as const) {
      const deniedHtml = renderToStaticMarkup(
        React.createElement(CoordinationPortalView, {
          session: coordSession,
          activeTab: adminOnlyTab,
          onNavigate: () => {},
          onRefreshData: () => {},
        })
      );
      expect(deniedHtml).toContain('remote-admin-only-denied');
      expect(deniedHtml).toContain('Acceso exclusivo del Administrador del sistema');
      expect(deniedHtml).not.toContain(`remote-pending-module-${adminOnlyTab}`);
    }
  });

  it('bloquea fail-closed a ADMINISTRATIVO, DOCENTE, ALUMNO, sesiones no autenticadas y sesiones con authMode DEMO_ISOLATED falsificado', () => {
    const unauthorizedSessions: AuthSession[] = [
      makeRemoteSession('ADMINISTRATIVO'),
      makeRemoteSession('DOCENTE'),
      makeRemoteSession('ALUMNO'),
      { user: null, authMode: 'SUPABASE_AUTH', isAuthenticated: false },
      { ...makeRemoteSession('ADMIN'), authMode: 'DEMO_ISOLATED' },
    ];

    for (const badSession of unauthorizedSessions) {
      const html = renderToStaticMarkup(
        React.createElement(CoordinationPortalView, {
          session: badSession,
          activeTab: 'inicio',
          onNavigate: () => {},
          onRefreshData: () => {},
        })
      );
      expect(html).toContain('Acceso restringido al personal de coordinación y administración');
      expect(html).not.toContain('remote-admin-home');
      expect(html).not.toContain('en modo demostrativo');
    }
  });

  it('muestra aviso honesto en la vista heredada AdminDashboard (#admin) para ADMIN en SUPABASE_AUTH sin leer dbRepository', () => {
    const adminSession = makeRemoteSession('ADMIN');

    const html = renderToStaticMarkup(
      React.createElement(AdminDashboard, {
        session: adminSession,
        activities: [],
        teachers: [],
        students: [],
        enrollments: [],
        announcements: [],
        onRefreshData: () => {},
        onOpenLayerInspector: () => {},
      })
    );

    expect(html).toContain('Vista administrativa heredada pendiente de integración remota');
    expect(html).toContain('SUPABASE_AUTH');
  });

  it('AuthSessionCoordinator propaga cargo, area, extension y horarioAtencion desde get_my_authenticated_context() sin exponer JWT', async () => {
    const adminUid = '11111111-2222-4333-8444-555555555555';
    const fakeClient = {
      auth: {
        getSession: async () => ({
          data: {
            session: {
              access_token: SYNTHETIC_ACCESS_TOKEN,
              expires_at: Math.floor(Date.now() / 1000) + 3600,
              user: { id: adminUid },
            },
          },
          error: null,
        }),
        getUser: async () => ({
          data: {
            user: {
              id: adminUid,
              email: 'admin.celex@ipn.mx',
              email_confirmed_at: '2026-12-05T10:00:00Z',
            },
          },
          error: null,
        }),
        signOut: async () => ({ error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
      rpc: async (fnName: string) => {
        if (fnName !== 'get_my_authenticated_context') {
          return { data: null, error: { message: 'unexpected rpc' } };
        }
        return {
          data: [
            {
              auth_user_id: adminUid,
              role: 'ADMIN',
              is_active: true,
              student_id: null,
              teacher_id: null,
              nombre_completo: 'Administrador del Sistema CELEX',
              correo: 'admin.celex@ipn.mx',
              telefono: '5556242000',
              rfc: null,
              boleta: null,
              carrera: null,
              tipo_aspirante: null,
              cargo: 'Administrador General SISAE',
              area: 'UDI / CELEX UPIICSA',
              extension: '70105',
              horario_atencion: 'L-V 09:00-17:00',
            },
          ],
          error: null,
        };
      },
    } as unknown as SupabaseClient;

    const createClientFn: CreateClientFn = () => fakeClient;
    const factory = new AuthClientFactory();
    const coordinator = new AuthSessionCoordinator({
      factory,
      centralAuthOptions: {
        configInput: makeRemoteConfigInput(),
        storage: createMemoryStorage(),
        createClientFn,
        frontendOrigin: 'http://127.0.0.1:5173',
      },
    });

    const hydrated = await coordinator.hydrateOnAppMount();
    expect(hydrated.isAuthenticated).toBe(true);
    expect(hydrated.authMode).toBe('SUPABASE_AUTH');
    expect(hydrated.token).toBeUndefined();
    expect(hydrated.user?.rol).toBe('ADMIN');
    expect(hydrated.user?.cargo).toBe('Administrador General SISAE');
    expect(hydrated.user?.area).toBe('UDI / CELEX UPIICSA');
    expect(hydrated.user?.extension).toBe('70105');
    expect(hydrated.user?.horarioAtencion).toBe('L-V 09:00-17:00');
    expect(JSON.stringify(hydrated)).not.toContain(SYNTHETIC_ACCESS_TOKEN);

    coordinator.dispose();
  });
});

describe('Fase P1.3 — INC-004: Restauración segura de ruta tras recarga (F5) y post-hidratación', () => {
  it('captura la intención de navegación priorizando el hash sobre localStorage sin alterar almacenamiento', () => {
    const hashIntent = captureNavigationIntent(
      '#portales/coord/usuarios',
      JSON.stringify({ tab: 'portales', coordSubTab: 'perfil' })
    );
    expect(hashIntent).toEqual({
      tab: 'portales',
      docenteSubTab: undefined,
      adminSubTab: undefined,
      coordSubTab: 'usuarios',
      source: 'hash',
    });

    const storageIntent = captureNavigationIntent(
      '',
      JSON.stringify({ tab: 'portales', coordSubTab: 'perfil', updatedAt: Date.now() })
    );
    expect(storageIntent).toEqual({
      tab: 'portales',
      subTab: undefined,
      docenteSubTab: undefined,
      adminSubTab: undefined,
      coordSubTab: 'perfil',
      studentDashboardTab: undefined,
      source: 'storage',
    });

    const corruptedIntent = captureNavigationIntent('', '{invalid-json');
    expect(corruptedIntent).toEqual({ tab: 'inicio', source: 'default' });
  });

  it('restaura el apartado exacto de ADMIN tras hidratación (#portales/coord/usuarios, perfil, inicio y #portales)', () => {
    const adminSession = makeRemoteSession('ADMIN');

    const resUsers = resolvePostHydrationNavigation(
      adminSession,
      captureNavigationIntent('#portales/coord/usuarios', null)
    );
    expect(resUsers.tab).toBe('portales');
    expect(resUsers.coordSubTab).toBe('usuarios');
    expect(resUsers.canonicalHash).toBe('#portales/coord/usuarios');
    expect(resUsers.shouldClearStoredNav).toBe(false);
    expect(resUsers.accessDecision.allowed).toBe(true);

    const resProfileFromStorage = resolvePostHydrationNavigation(
      adminSession,
      captureNavigationIntent('', JSON.stringify({ tab: 'portales', coordSubTab: 'perfil' }))
    );
    expect(resProfileFromStorage.tab).toBe('portales');
    expect(resProfileFromStorage.coordSubTab).toBe('perfil');
    expect(resProfileFromStorage.canonicalHash).toBe('#portales/coord/perfil');

    const resRootPortal = resolvePostHydrationNavigation(
      adminSession,
      captureNavigationIntent('#portales', null)
    );
    expect(resRootPortal.tab).toBe('portales');
    expect(resRootPortal.coordSubTab).toBe('inicio');
    expect(resRootPortal.canonicalHash).toBe('#portales/coord/inicio');
  });

  it('NUNCA confía en la ruta almacenada ni en el hash como autorización: redirige cualquier cruce de rol al portal real del usuario', () => {
    // COORDINADOR intentando recargar ruta exclusiva de ADMIN
    const coordTamper = resolvePostHydrationNavigation(
      makeRemoteSession('COORDINADOR'),
      captureNavigationIntent('#portales/coord/usuarios', null)
    );
    expect(coordTamper.accessDecision.allowed).toBe(false);
    expect(coordTamper.accessDecision.reason).toBe('FORBIDDEN_ROLE');
    expect(coordTamper.tab).toBe('portales');
    expect(coordTamper.coordSubTab).toBe('inicio');
    expect(coordTamper.canonicalHash).toBe('#portales/coord/inicio');

    // ADMIN intentando cargar ruta de ADMINISTRATIVO guardada en localStorage
    const adminCrossPortal = resolvePostHydrationNavigation(
      makeRemoteSession('ADMIN'),
      captureNavigationIntent('', JSON.stringify({ tab: 'portales', adminSubTab: 'solicitudes' }))
    );
    expect(adminCrossPortal.accessDecision.reason).toBe('FORBIDDEN_ROLE');
    expect(adminCrossPortal.tab).toBe('portales');
    expect(adminCrossPortal.coordSubTab).toBe('inicio');
    expect(adminCrossPortal.adminSubTab).toBeUndefined();
    expect(adminCrossPortal.canonicalHash).toBe('#portales/coord/inicio');

    // ALUMNO intentando cargar ruta de ADMIN
    const studentTamper = resolvePostHydrationNavigation(
      makeRemoteSession('ALUMNO'),
      captureNavigationIntent('#portales/coord/usuarios', null)
    );
    expect(studentTamper.accessDecision.reason).toBe('FORBIDDEN_ROLE');
    expect(studentTamper.tab).toBe('portales');
    expect(studentTamper.subTab).toBe('inicio');
    expect(studentTamper.coordSubTab).toBeUndefined();
    expect(studentTamper.canonicalHash).toBe('#portales/inicio');

    // ADMINISTRATIVO intentando cargar ruta de ADMIN
    const staffTamper = resolvePostHydrationNavigation(
      makeRemoteSession('ADMINISTRATIVO'),
      captureNavigationIntent('#portales/coord/catalogos', null)
    );
    expect(staffTamper.accessDecision.reason).toBe('FORBIDDEN_ROLE');
    expect(staffTamper.tab).toBe('portales');
    expect(staffTamper.adminSubTab).toBe('inicio');
    expect(staffTamper.canonicalHash).toBe('#portales/admin/inicio');

    // DOCENTE intentando cargar ruta de ADMIN
    const teacherTamper = resolvePostHydrationNavigation(
      makeRemoteSession('DOCENTE'),
      captureNavigationIntent('#portales/coord/perfil', null)
    );
    expect(teacherTamper.accessDecision.reason).toBe('FORBIDDEN_ROLE');
    expect(teacherTamper.tab).toBe('portales');
    expect(teacherTamper.docenteSubTab).toBe('inicio');
    expect(teacherTamper.canonicalHash).toBe('#portales/docente/inicio');
  });

  it('limpia storage privado y redirige a inicio cuando la hidratación confirma ausencia de sesión, pero conserva rutas públicas', () => {
    const unauthSession: AuthSession = {
      user: null,
      authMode: 'SUPABASE_AUTH',
      isAuthenticated: false,
    };

    const fromStorage = resolvePostHydrationNavigation(
      unauthSession,
      captureNavigationIntent('', JSON.stringify({ tab: 'portales', coordSubTab: 'usuarios' }))
    );
    expect(fromStorage.tab).toBe('inicio');
    expect(fromStorage.canonicalHash).toBe('');
    expect(fromStorage.shouldClearStoredNav).toBe(true);
    expect(fromStorage.shouldPromptAuth).toBe(false);

    const fromPrivateHash = resolvePostHydrationNavigation(
      unauthSession,
      captureNavigationIntent('#portales/coord/usuarios', null)
    );
    expect(fromPrivateHash.tab).toBe('inicio');
    expect(fromPrivateHash.canonicalHash).toBe('');
    expect(fromPrivateHash.shouldClearStoredNav).toBe(false);
    expect(fromPrivateHash.shouldPromptAuth).toBe(true);

    const publicRoute = resolvePostHydrationNavigation(
      unauthSession,
      captureNavigationIntent('#horarios', null)
    );
    expect(publicRoute.accessDecision.allowed).toBe(true);
    expect(publicRoute.tab).toBe('horarios');
    expect(publicRoute.canonicalHash).toBe('#horarios');
    expect(publicRoute.shouldClearStoredNav).toBe(false);
  });

  it('App.tsx protege las rutas privadas con isHydratingAuth hasta completar hydrateOnAppMount()', () => {
    const appPath = path.resolve(process.cwd(), 'src/App.tsx');
    const source = fs.readFileSync(appPath, 'utf8');

    expect(source).toContain('isHydratingAuth');
    expect(source).toContain('captureNavigationIntent');
    expect(source).toContain('resolvePostHydrationNavigation');
    expect(source).toContain('data-testid="auth-hydration-guard"');
    expect(source).toContain('if (isHydratingAuth) return;');
    expect(source).toContain('resolveModalContextForUnauthenticatedRoute');
    expect(source).toContain('isDemoIsolatedMode() ? authService.getExpiredNotice() : null');
  });
});

describe('Fase P1.3A — INC-P1.3-001: Coalescencia StrictMode, recarga F5 en todas las secciones, cierre de pestaña y sesiones expiradas/revocadas', () => {
  beforeEach(() => {
    setAuthModeOverrideForTests(null);
    setAuthConfigInputOverrideForTests(makeRemoteConfigInput());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setAuthModeOverrideForTests(null);
    setAuthConfigInputOverrideForTests(null);
  });

  it('coalesce llamadas concurrentes a hydrateOnAppMount() (React StrictMode) sin provocar AUTH_CONCURRENT_OPERATION_REJECTED ni pérdida falsa de sesión', async () => {
    const adminUid = '22222222-3333-4444-8555-666666666666';
    let getSessionCalls = 0;
    let getUserCalls = 0;
    let rpcCalls = 0;
    let authListenerAttached = 0;

    let releaseGetSession!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGetSession = resolve;
    });

    const fakeClient = {
      auth: {
        getSession: async () => {
          getSessionCalls += 1;
          await gate;
          return {
            data: {
              session: {
                access_token: SYNTHETIC_ACCESS_TOKEN,
                expires_at: Math.floor(Date.now() / 1000) + 3600,
                user: { id: adminUid },
              },
            },
            error: null,
          };
        },
        getUser: async () => {
          getUserCalls += 1;
          return {
            data: {
              user: {
                id: adminUid,
                email: 'admin.celex@ipn.mx',
                email_confirmed_at: '2026-12-05T10:00:00Z',
              },
            },
            error: null,
          };
        },
        signOut: async () => ({ error: null }),
        onAuthStateChange: () => {
          authListenerAttached += 1;
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
      },
      rpc: async (fnName: string) => {
        rpcCalls += 1;
        if (fnName !== 'get_my_authenticated_context') {
          return { data: null, error: { message: 'unexpected rpc' } };
        }
        return {
          data: [
            {
              auth_user_id: adminUid,
              role: 'ADMIN',
              is_active: true,
              student_id: null,
              teacher_id: null,
              nombre_completo: 'Administrador del Sistema CELEX',
              correo: 'admin.celex@ipn.mx',
              telefono: '5556242000',
              rfc: null,
              boleta: null,
              carrera: null,
              tipo_aspirante: null,
              cargo: 'Administrador General SISAE',
              area: 'UDI / CELEX UPIICSA',
              extension: '70105',
              horario_atencion: 'L-V 09:00-17:00',
            },
          ],
          error: null,
        };
      },
    } as unknown as SupabaseClient;

    const factory = new AuthClientFactory();
    const coordinator = new AuthSessionCoordinator({
      factory,
      centralAuthOptions: {
        configInput: makeRemoteConfigInput(),
        storage: createMemoryStorage(),
        createClientFn: () => fakeClient,
        frontendOrigin: 'http://127.0.0.1:5173',
      },
    });

    // Simula doble montaje simultáneo de React 19 <StrictMode> durante F5 en #portales/coord/reportes
    const mount1Promise = coordinator.hydrateOnAppMount();
    const mount2Promise = coordinator.hydrateOnAppMount();
    expect(mount2Promise).toBe(mount1Promise);

    releaseGetSession();
    const [res1, res2] = await Promise.all([mount1Promise, mount2Promise]);

    expect(res1.isAuthenticated).toBe(true);
    expect(res1.user?.rol).toBe('ADMIN');
    expect(res2.isAuthenticated).toBe(true);
    expect(res2.user?.rol).toBe('ADMIN');
    expect(getSessionCalls).toBe(1);
    expect(getUserCalls).toBe(1);
    expect(rpcCalls).toBe(1);
    expect(authListenerAttached).toBeGreaterThanOrEqual(1);

    // Una tercera llamada posterior (ya autenticado) devuelve la sesión vigente sin fallar
    const res3 = await coordinator.hydrateOnAppMount();
    expect(res3.isAuthenticated).toBe(true);
    expect(res3.user?.rol).toBe('ADMIN');

    // Simula resolución post-hidratación exacta en #portales/coord/reportes (PA-P1.3-007)
    const resolved = resolvePostHydrationNavigation(
      res2,
      captureNavigationIntent('#portales/coord/reportes', null)
    );
    expect(resolved.tab).toBe('portales');
    expect(resolved.coordSubTab).toBe('reportes');
    expect(resolved.canonicalHash).toBe('#portales/coord/reportes');
    expect(resolved.shouldPromptAuth).toBe(false);
    expect(resolved.accessDecision.allowed).toBe(true);

    coordinator.dispose();
  });

  it('restaura correctamente F5 desde todas las secciones administrativas obligatorias (inicio, perfil, usuarios, catalogos, idiomas, reportes)', () => {
    const adminSession = makeRemoteSession('ADMIN');
    const sections = ['inicio', 'perfil', 'usuarios', 'catalogos', 'idiomas', 'reportes'] as const;

    for (const section of sections) {
      const fromHash = resolvePostHydrationNavigation(
        adminSession,
        captureNavigationIntent(`#portales/coord/${section}`, null)
      );
      expect(fromHash.tab).toBe('portales');
      expect(fromHash.coordSubTab).toBe(section);
      expect(fromHash.canonicalHash).toBe(`#portales/coord/${section}`);
      expect(fromHash.shouldPromptAuth).toBe(false);
      expect(fromHash.shouldClearStoredNav).toBe(false);
      expect(fromHash.accessDecision.allowed).toBe(true);

      const fromStorage = resolvePostHydrationNavigation(
        adminSession,
        captureNavigationIntent('', JSON.stringify({ tab: 'portales', coordSubTab: section }))
      );
      expect(fromStorage.tab).toBe('portales');
      expect(fromStorage.coordSubTab).toBe(section);
      expect(fromStorage.canonicalHash).toBe(`#portales/coord/${section}`);
      expect(fromStorage.shouldPromptAuth).toBe(false);
      expect(fromStorage.accessDecision.allowed).toBe(true);
    }
  });

  it('restaura la sesión y última sección al cerrar y volver a abrir la pestaña (nueva instancia con almacenamiento persistido)', async () => {
    const adminUid = '33333333-4444-4555-8666-777777777777';
    const sharedStorage = createMemoryStorage();
    let capturedAuthOpts: Record<string, unknown> | undefined;

    const makeClientFactory = (): CreateClientFn => (_url, _key, opts) => {
      capturedAuthOpts = opts?.auth as unknown as Record<string, unknown>;
      return {
        auth: {
          getSession: async () => ({
            data: {
              session: {
                access_token: SYNTHETIC_ACCESS_TOKEN,
                expires_at: Math.floor(Date.now() / 1000) + 3600,
                user: { id: adminUid },
              },
            },
            error: null,
          }),
          getUser: async () => ({
            data: {
              user: {
                id: adminUid,
                email: 'admin.celex@ipn.mx',
                email_confirmed_at: '2026-12-05T10:00:00Z',
              },
            },
            error: null,
          }),
          signOut: async () => ({ error: null }),
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
        },
        rpc: async () => ({
          data: [
            {
              auth_user_id: adminUid,
              role: 'ADMIN',
              is_active: true,
              student_id: null,
              teacher_id: null,
              nombre_completo: 'Administrador del Sistema CELEX',
              correo: 'admin.celex@ipn.mx',
              telefono: null,
              rfc: null,
              boleta: null,
              carrera: null,
              tipo_aspirante: null,
              cargo: 'Administrador',
              area: 'CELEX',
              extension: null,
              horario_atencion: null,
            },
          ],
          error: null,
        }),
      } as unknown as SupabaseClient;
    };

    // Pestaña 1 cierra; Pestaña 2 abre en URL raíz ('') con NAV_STORAGE_KEY en localStorage
    const savedNav = JSON.stringify({ tab: 'portales', coordSubTab: 'reportes', updatedAt: Date.now() });
    const tab2Coordinator = new AuthSessionCoordinator({
      factory: new AuthClientFactory(),
      centralAuthOptions: {
        configInput: makeRemoteConfigInput(),
        storage: sharedStorage,
        createClientFn: makeClientFactory(),
        frontendOrigin: 'http://127.0.0.1:5173',
      },
    });

    const hydrated = await tab2Coordinator.hydrateOnAppMount();
    expect(capturedAuthOpts?.persistSession).toBe(true);
    expect(capturedAuthOpts?.autoRefreshToken).toBe(true);
    expect(hydrated.isAuthenticated).toBe(true);
    expect(hydrated.user?.rol).toBe('ADMIN');

    const restored = resolvePostHydrationNavigation(
      hydrated,
      captureNavigationIntent('', savedNav)
    );
    expect(restored.tab).toBe('portales');
    expect(restored.coordSubTab).toBe('reportes');
    expect(restored.canonicalHash).toBe('#portales/coord/reportes');

    tab2Coordinator.dispose();
  });

  it('impide acceso real cuando la sesión está expirada, revocada en servidor o desactivada, y tras cerrar sesión', async () => {
    const adminUid = '44444444-5555-4666-8777-888888888888';

    // Caso 1: Sesión expirada
    const expiredCoord = new AuthSessionCoordinator({
      factory: new AuthClientFactory(),
      centralAuthOptions: {
        configInput: makeRemoteConfigInput(),
        storage: createMemoryStorage(),
        createClientFn: () =>
          ({
            auth: {
              getSession: async () => ({
                data: {
                  session: {
                    access_token: SYNTHETIC_ACCESS_TOKEN,
                    expires_at: Math.floor(Date.now() / 1000) - 60,
                    user: { id: adminUid },
                  },
                },
                error: null,
              }),
              getUser: async () => ({ data: { user: null }, error: { message: 'JWT expired', status: 401 } }),
              signOut: async () => ({ error: null }),
              onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
            },
            rpc: async () => ({ data: [], error: null }),
          }) as unknown as SupabaseClient,
        frontendOrigin: 'http://127.0.0.1:5173',
      },
    });
    const expiredSession = await expiredCoord.hydrateOnAppMount();
    expect(expiredSession.isAuthenticated).toBe(false);
    const expiredRoute = resolvePostHydrationNavigation(
      expiredSession,
      captureNavigationIntent('#portales/coord/reportes', null)
    );
    expect(expiredRoute.tab).toBe('inicio');
    expect(expiredRoute.accessDecision.allowed).toBe(false);
    expiredCoord.dispose();

    // Caso 2: Sesión revocada (getUser falla con 401 aunque getSession devuelva token)
    const revokedCoord = new AuthSessionCoordinator({
      factory: new AuthClientFactory(),
      centralAuthOptions: {
        configInput: makeRemoteConfigInput(),
        storage: createMemoryStorage(),
        createClientFn: () =>
          ({
            auth: {
              getSession: async () => ({
                data: {
                  session: {
                    access_token: SYNTHETIC_ACCESS_TOKEN,
                    expires_at: Math.floor(Date.now() / 1000) + 3600,
                    user: { id: adminUid },
                  },
                },
                error: null,
              }),
              getUser: async () => ({ data: { user: null }, error: { message: 'Session revoked', status: 401 } }),
              signOut: async () => ({ error: null }),
              onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
            },
            rpc: async () => ({ data: [], error: null }),
          }) as unknown as SupabaseClient,
        frontendOrigin: 'http://127.0.0.1:5173',
      },
    });
    const revokedSession = await revokedCoord.hydrateOnAppMount();
    expect(revokedSession.isAuthenticated).toBe(false);
    revokedCoord.dispose();

    // Caso 3: Cuenta desactivada (is_active = false en get_my_authenticated_context)
    const disabledCoord = new AuthSessionCoordinator({
      factory: new AuthClientFactory(),
      centralAuthOptions: {
        configInput: makeRemoteConfigInput(),
        storage: createMemoryStorage(),
        createClientFn: () =>
          ({
            auth: {
              getSession: async () => ({
                data: {
                  session: {
                    access_token: SYNTHETIC_ACCESS_TOKEN,
                    expires_at: Math.floor(Date.now() / 1000) + 3600,
                    user: { id: adminUid },
                  },
                },
                error: null,
              }),
              getUser: async () => ({
                data: {
                  user: {
                    id: adminUid,
                    email: 'admin.celex@ipn.mx',
                    email_confirmed_at: '2026-12-05T10:00:00Z',
                  },
                },
                error: null,
              }),
              signOut: async () => ({ error: null }),
              onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
            },
            rpc: async () => ({
              data: [
                {
                  auth_user_id: adminUid,
                  role: 'ADMIN',
                  is_active: false,
                  student_id: null,
                  teacher_id: null,
                  nombre_completo: 'Administrador desactivado',
                  correo: 'admin.celex@ipn.mx',
                  telefono: null,
                  rfc: null,
                  boleta: null,
                  carrera: null,
                  tipo_aspirante: null,
                  cargo: null,
                  area: null,
                  extension: null,
                  horario_atencion: null,
                },
              ],
              error: null,
            }),
          }) as unknown as SupabaseClient,
        frontendOrigin: 'http://127.0.0.1:5173',
      },
    });
    const disabledSession = await disabledCoord.hydrateOnAppMount();
    expect(disabledSession.isAuthenticated).toBe(false);
    disabledCoord.dispose();
  });

  it('asigna el contexto administrativo a rutas exclusivas de ADMIN (usuarios y catalogos) sin romper el contrato de coord/inicio', () => {
    expect(inferAuthPortalContextFromRoute('portales', 'coord/usuarios')).toBe('administrativo');
    expect(inferAuthPortalContextFromRoute('portales', 'coord/catalogos')).toBe('administrativo');
    expect(inferAuthPortalContextFromRoute('portales', 'coord/inicio')).toBe('coordinacion');
  });

  it('conserva compatibilidad íntegra del modo DEMO_ISOLATED sin regresión', () => {
    setAuthConfigInputOverrideForTests(null);
    setAuthModeOverrideForTests('DEMO_ISOLATED');

    const unauthDemo = renderToStaticMarkup(
      React.createElement(CoordinationPortalView, {
        session: { user: null, isAuthenticated: false },
        activeTab: 'inicio',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(unauthDemo).toContain('en modo demostrativo');
  });
});
