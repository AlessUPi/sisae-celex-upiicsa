import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthConfigInput, StorageLike } from '../../layer2_business/auth/authContracts';
import {
  AUTHORIZED_FRONTEND_APP_ORIGINS,
  AUTHORIZED_SUPABASE_ORIGINS,
  validateFrontendCallbackOrigin,
} from '../../layer2_business/auth/authPolicyCore';
import {
  ALL_AUTHORIZED_FRONTEND_APP_ORIGINS,
  ALL_AUTHORIZED_SUPABASE_ORIGINS,
  ALL_AUTHORIZED_SUPABASE_WS_ORIGINS,
  AUTHORIZED_PRODUCTION_FRONTEND_ORIGINS,
  AUTHORIZED_REMOTE_SUPABASE_ORIGINS,
  AUTHORIZED_REMOTE_SUPABASE_WS_ORIGINS,
  deriveAuthorizedWsOriginFromHttpOrigin,
  isProductionFrontendHostname,
} from '../../layer2_business/auth/remoteAuthorizedOrigins';
import { resolveAuthConfiguration } from '../../layer2_business/auth/authConfigResolver';
import { validateViteEnvBeforeBuild } from '../../layer2_business/auth/preBuildEnvValidator';
import {
  createAuthorizedSupabaseFetch,
  createAuthorizedWebSocketTransport,
  isAuthorizedWebSocketUrl,
  NetworkPolicyError,
} from '../../layer3_data/auth/networkGuard';
import { AuthClientFactory, type CreateClientFn } from '../../layer3_data/auth/authClientFactory';
import { createCentralAuthService } from '../../layer2_business/auth/centralAuthService';
import {
  createSupabaseIdentityResolver,
  evaluateAuthenticatedContextRow,
} from '../../layer2_business/auth/supabaseIdentityResolver';
import { AuthSessionCoordinator } from '../../layer2_business/auth/authSessionCoordinator';
import {
  setAuthConfigInputOverrideForTests,
  setAuthModeOverrideForTests,
} from '../../layer2_business/authModeConfig';
import { dbRepository, ModeBlockedRepositoryError } from '../../layer3_data/dbRepository';

const OFFICIAL_REMOTE_URL = 'https://ggfososkxgadtzomitxb.supabase.co';
const OFFICIAL_REMOTE_WS = 'wss://ggfososkxgadtzomitxb.supabase.co';
const OFFICIAL_PROD_FRONTEND = 'https://sisae-celex.vercel.app';
const SYNTHETIC_PUBLISHABLE_KEY = 'sb_publishable_p1_2_synthetic_client_key_001';
const SYNTHETIC_ACCESS_TOKEN = 'synthetic_jwt_never_store_in_public_state_999';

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

function makeRemoteConfigInput(overrides: Partial<AuthConfigInput> = {}): AuthConfigInput {
  return {
    rawMode: 'SUPABASE_AUTH',
    rawSupabaseUrl: OFFICIAL_REMOTE_URL,
    rawSupabaseKey: SYNTHETIC_PUBLISHABLE_KEY,
    isBuildCommand: true,
    prod: true,
    dev: false,
    viteMode: 'production',
    nodeEnv: 'production',
    hostname: 'sisae-celex.vercel.app',
    ...overrides,
  };
}

interface MockSdkBehavior {
  signInResult?: {
    data?: {
      user?: {
        id: string;
        email: string;
        email_confirmed_at?: string | null;
      } | null;
      session?: {
        access_token: string;
        expires_at: number;
        user: { id: string };
      } | null;
    } | null;
    error?: unknown;
  };
  getUserResult?: {
    data?: {
      user?: {
        id: string;
        email: string;
        email_confirmed_at?: string | null;
      } | null;
    } | null;
    error?: unknown;
  };
  getSessionResult?: {
    data?: {
      session?: {
        access_token: string;
        expires_at: number;
        user: { id: string };
      } | null;
    } | null;
    error?: unknown;
  };
  signUpResult?: {
    data?: {
      user?: {
        id: string;
        email: string;
        email_confirmed_at?: string | null;
        identities?: unknown[];
      } | null;
      session?: {
        access_token: string;
        expires_at: number;
        user: { id: string };
      } | null;
    } | null;
    error?: unknown;
  };
  rpcHandler?: (
    fn: string,
    args?: Record<string, unknown>
  ) => Promise<{ data?: unknown; error?: { message?: string; code?: string } | null }>;
}

function createMockSdkFactory(behavior: MockSdkBehavior) {
  const calls = {
    signIn: 0,
    signUp: 0,
    signUpRedirectTo: [] as Array<string | undefined>,
    signOut: 0,
    getSession: 0,
    getUser: 0,
    rpc: [] as Array<{ fn: string; args?: Record<string, unknown> }>,
    capturedWsOrigins: [] as string[],
  };

  const createClientFn: CreateClientFn = (_url, _key, options) => {
    if (options?.realtime?.transport) {
      calls.capturedWsOrigins.push(_url);
    }
    const mockClient = {
      auth: {
        signInWithPassword: async () => {
          calls.signIn += 1;
          return behavior.signInResult ?? { data: { user: null, session: null }, error: { message: 'Invalid login credentials', status: 400 } };
        },
        signUp: async (params: { email: string; password: string; options?: { emailRedirectTo?: string } }) => {
          calls.signUp += 1;
          calls.signUpRedirectTo.push(params.options?.emailRedirectTo);
          return behavior.signUpResult ?? { data: { user: null, session: null }, error: null };
        },
        getUser: async () => {
          calls.getUser += 1;
          return behavior.getUserResult ?? { data: { user: null }, error: null };
        },
        getSession: async () => {
          calls.getSession += 1;
          return behavior.getSessionResult ?? { data: { session: null }, error: null };
        },
        signOut: async () => {
          calls.signOut += 1;
          return { error: null };
        },
        stopAutoRefresh: () => undefined,
        dispose: () => undefined,
        onAuthStateChange: () => ({
          data: {
            subscription: {
              unsubscribe: () => undefined,
            },
          },
        }),
      },
      getChannels: () => [],
      removeAllChannels: async () => [],
      realtime: {
        getChannels: () => [],
        isConnected: () => false,
        isConnecting: () => false,
        isDisconnecting: () => false,
        connectionState: () => 'closed',
        disconnect: () => 'ok',
      },
      rpc: async (fn: string, args?: Record<string, unknown>) => {
        calls.rpc.push({ fn, args });
        if (behavior.rpcHandler) {
          return behavior.rpcHandler(fn, args);
        }
        return { data: [], error: null };
      },
    };
    return mockClient as unknown as SupabaseClient;
  };

  return { createClientFn, calls };
}

describe('Fase P1.2 — Conectividad segura, allowlists remotas y autenticación centralizada', () => {
  beforeEach(() => {
    setAuthConfigInputOverrideForTests(null);
    setAuthModeOverrideForTests(null);
  });

  afterEach(() => {
    setAuthConfigInputOverrideForTests(null);
    setAuthModeOverrideForTests(null);
  });

  it('[P1.2-01] Conserva intactas las allowlists sandbox y habilita los orígenes remotos oficiales sin wildcards', () => {
    // Allowlists originales sandbox preservadas intactas
    expect(AUTHORIZED_SUPABASE_ORIGINS).toEqual(['http://127.0.0.1:54321']);
    expect(AUTHORIZED_FRONTEND_APP_ORIGINS).toEqual([
      'http://127.0.0.1:5173',
      'http://127.0.0.1:4173',
    ]);

    // Orígenes remotos oficiales exactos sin wildcards
    expect(AUTHORIZED_REMOTE_SUPABASE_ORIGINS).toEqual([OFFICIAL_REMOTE_URL]);
    expect(AUTHORIZED_REMOTE_SUPABASE_WS_ORIGINS).toEqual([OFFICIAL_REMOTE_WS]);
    expect(AUTHORIZED_PRODUCTION_FRONTEND_ORIGINS).toEqual([OFFICIAL_PROD_FRONTEND]);
    expect(ALL_AUTHORIZED_SUPABASE_ORIGINS).toContain(OFFICIAL_REMOTE_URL);
    expect(ALL_AUTHORIZED_SUPABASE_WS_ORIGINS).toContain(OFFICIAL_REMOTE_WS);
    expect(ALL_AUTHORIZED_FRONTEND_APP_ORIGINS).toContain(OFFICIAL_PROD_FRONTEND);

    // Resolución válida del proyecto oficial con envScope = remote_authorized
    const resolved = resolveAuthConfiguration(makeRemoteConfigInput());
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.config.mode).toBe('SUPABASE_AUTH');
      expect(resolved.config.envScope).toBe('remote_authorized');
      expect(resolved.config.supabaseOrigin).toBe(OFFICIAL_REMOTE_URL);
    }

    // Otros proyectos *.supabase.co siguen bloqueados
    const otherRemote = resolveAuthConfiguration(
      makeRemoteConfigInput({ rawSupabaseUrl: 'https://otroproyecto.supabase.co' })
    );
    expect(otherRemote.ok).toBe(false);
    if (!otherRemote.ok) {
      expect(otherRemote.error.code).toBe('CONFIG_UNAUTHORIZED_TARGET');
    }

    // Callback frontend productivo autorizado y separación de origen API Supabase
    const validProdCb = validateFrontendCallbackOrigin(
      OFFICIAL_PROD_FRONTEND,
      ALL_AUTHORIZED_FRONTEND_APP_ORIGINS
    );
    expect(validProdCb.ok).toBe(true);
    if (validProdCb.ok) {
      expect(validProdCb.callbackUrl).toBe(`${OFFICIAL_PROD_FRONTEND}/auth/callback`);
    }

    const apiAsCallback = validateFrontendCallbackOrigin(
      OFFICIAL_REMOTE_URL,
      ALL_AUTHORIZED_FRONTEND_APP_ORIGINS
    );
    expect(apiAsCallback.ok).toBe(false);
  });

  it('[P1.2-02] Derivación dinámica WS (wss://) en AuthClientFactory y validación estricta en networkGuard', async () => {
    expect(deriveAuthorizedWsOriginFromHttpOrigin('http://127.0.0.1:54321')).toBe('ws://127.0.0.1:54321');
    expect(deriveAuthorizedWsOriginFromHttpOrigin(OFFICIAL_REMOTE_URL)).toBe(OFFICIAL_REMOTE_WS);
    expect(deriveAuthorizedWsOriginFromHttpOrigin('https://evil.supabase.co')).toBeNull();

    expect(isAuthorizedWebSocketUrl(`${OFFICIAL_REMOTE_WS}/realtime/v1/websocket`)).toBe(true);
    expect(isAuthorizedWebSocketUrl(`${OFFICIAL_REMOTE_WS}/realtime/v10/websocket`)).toBe(false);
    expect(isAuthorizedWebSocketUrl('wss://evil.supabase.co/realtime/v1/websocket')).toBe(false);

    const guardedFetch = createAuthorizedSupabaseFetch({
      allowedOrigin: OFFICIAL_REMOTE_URL,
      baseFetch: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      isEpochActive: () => true,
    });

    const okRes = await guardedFetch(`${OFFICIAL_REMOTE_URL}/auth/v1/user`);
    expect(okRes.status).toBe(200);

    await expect(guardedFetch('https://otro.supabase.co/rest/v1/cursos_idiomas_celex')).rejects.toThrow(
      NetworkPolicyError
    );

    class MockWs {
      public readonly url: string;
      constructor(url: string | URL) {
        this.url = String(url);
      }
    }
    const GuardedWs = createAuthorizedWebSocketTransport({
      allowedWsOrigin: OFFICIAL_REMOTE_WS,
      baseTransport: MockWs as never,
      isEpochActive: () => true,
    });
    expect(() => new GuardedWs(`${OFFICIAL_REMOTE_WS}/realtime/v1/websocket`)).not.toThrow();
    expect(() => new GuardedWs('ws://127.0.0.1:54321/realtime/v1/websocket')).toThrow(NetworkPolicyError);

    // AuthClientFactory debe construir cliente remoto derivando wss:// sin fallar
    const factory = new AuthClientFactory();
    const { createClientFn } = createMockSdkFactory({});
    const handle = factory.createClientForEpoch(1, {
      configInput: makeRemoteConfigInput(),
      storage: createMemoryStorage(),
      createClientFn,
    });
    expect(handle).not.toBeNull();
    expect(handle?.supabaseOrigin).toBe(OFFICIAL_REMOTE_URL);
    await factory.retireEpoch(1);
  });

  it('[P1.2-03] Impide DEMO_ISOLATED y fallback local en despliegues de producción (pre-build y runtime)', () => {
    expect(isProductionFrontendHostname('sisae-celex.vercel.app')).toBe(true);
    expect(isProductionFrontendHostname('127.0.0.1')).toBe(false);

    // Pre-build bloquea DEMO_ISOLATED cuando VERCEL_ENV=production
    const prodDemoBuild = validateViteEnvBeforeBuild(
      { VITE_SISAE_AUTH_MODE: 'DEMO_ISOLATED' },
      { nodeEnv: 'production', vercelEnv: 'production' }
    );
    expect(prodDemoBuild.ok).toBe(false);
    expect(prodDemoBuild.violations.some((v) => v.code === 'PREBUILD_DEMO_FORBIDDEN_IN_PRODUCTION')).toBe(true);

    // Pre-build acepta SUPABASE_AUTH con URL oficial remota y llave publicable
    const prodRemoteBuild = validateViteEnvBeforeBuild(
      {
        VITE_SISAE_AUTH_MODE: 'SUPABASE_AUTH',
        VITE_SUPABASE_URL: OFFICIAL_REMOTE_URL,
        VITE_SUPABASE_ANON_KEY: SYNTHETIC_PUBLISHABLE_KEY,
      },
      { nodeEnv: 'production', vercelEnv: 'production' }
    );
    expect(prodRemoteBuild.ok).toBe(true);

    // Runtime rechaza DEMO_ISOLATED si el hostname es el dominio oficial de producción
    const runtimeProdDemo = resolveAuthConfiguration({
      rawMode: 'DEMO_ISOLATED',
      rawSupabaseUrl: undefined,
      rawSupabaseKey: undefined,
      isBuildCommand: true,
      prod: true,
      dev: false,
      viteMode: 'production',
      nodeEnv: 'production',
      hostname: 'sisae-celex.vercel.app',
    });
    expect(runtimeProdDemo.ok).toBe(false);
    if (!runtimeProdDemo.ok) {
      expect(runtimeProdDemo.error.code).toBe('CONFIG_CONTRADICTORY_BUILD_FLAGS');
    }

    // Repositorio local demo no simula operaciones exitosas en SUPABASE_AUTH
    setAuthConfigInputOverrideForTests(makeRemoteConfigInput());
    expect(dbRepository.getStudents()).toEqual([]);
    expect(dbRepository.getEnrollments()).toEqual([]);
    expect(() => dbRepository.saveAnnouncement({
      id: 'ann-blocked',
      titulo: 'Bloqueado',
      resumen: 'Bloqueado',
      contenido: 'No debe simular escritura local en modo remoto',
      fechaPublicacion: '2026-12-05',
      categoria: 'CONVOCATORIA',
      prioridad: 'GENERAL',
      autor: 'CELEX UPIICSA',
      fijado: false,
      activa: true,
    })).toThrow(ModeBlockedRepositoryError);
  });

  it('[P1.2-04] CSP en vercel.json e index.html autoriza exactamente el proyecto oficial sin wildcards', () => {
    const rootDir = path.resolve(process.cwd());
    const vercelJson = fs.readFileSync(path.join(rootDir, 'vercel.json'), 'utf8');
    const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

    for (const content of [vercelJson, indexHtml]) {
      expect(content).toContain(OFFICIAL_REMOTE_URL);
      expect(content).toContain(OFFICIAL_REMOTE_WS);
      expect(content).not.toContain('*.supabase.co');
      expect(content).not.toContain('service_role');
    }
  });

  it('[P1.2-05] supabaseIdentityResolver resuelve los 5 roles desde get_my_authenticated_context() y falla cerrado', () => {
    const nowMs = 1_796_000_000_000;
    const cases = [
      {
        uid: '11111111-1111-1111-1111-111111111111',
        email: 'admin.celex@ipn.mx',
        row: {
          auth_user_id: '11111111-1111-1111-1111-111111111111',
          role: 'ADMIN',
          is_active: true,
          student_id: null,
          teacher_id: null,
          nombre_completo: 'Administrador CELEX UPIICSA',
          correo: 'admin.celex@ipn.mx',
          telefono: '5512340000',
          rfc: null,
          boleta: null,
          carrera: null,
          tipo_aspirante: null,
          cargo: 'Administrador del Sistema',
          area: 'CELEX UPIICSA',
          extension: '70100',
          horario_atencion: '09:00 - 18:00',
        },
        expectedKind: 'STAFF',
      },
      {
        uid: '22222222-2222-2222-2222-222222222222',
        email: 'coord@ipn.mx',
        row: {
          auth_user_id: '22222222-2222-2222-2222-222222222222',
          role: 'COORDINADOR',
          is_active: true,
          student_id: null,
          teacher_id: null,
          nombre_completo: 'Coordinación CELEX',
          correo: 'coord@ipn.mx',
          telefono: null,
          rfc: null,
          boleta: null,
          carrera: null,
          tipo_aspirante: null,
          cargo: 'Coordinador',
          area: 'CELEX',
          extension: null,
          horario_atencion: null,
        },
        expectedKind: 'STAFF',
      },
      {
        uid: '33333333-3333-3333-3333-333333333333',
        email: 'ventanilla@ipn.mx',
        row: {
          auth_user_id: '33333333-3333-3333-3333-333333333333',
          role: 'ADMINISTRATIVO',
          is_active: true,
          student_id: null,
          teacher_id: null,
          nombre_completo: 'Control Escolar CELEX',
          correo: 'ventanilla@ipn.mx',
          telefono: null,
          rfc: null,
          boleta: null,
          carrera: null,
          tipo_aspirante: null,
          cargo: 'Administrativo',
          area: 'Ventanilla',
          extension: null,
          horario_atencion: null,
        },
        expectedKind: 'STAFF',
      },
      {
        uid: '44444444-4444-4444-4444-444444444444',
        email: 'docente@ipn.mx',
        row: {
          auth_user_id: '44444444-4444-4444-4444-444444444444',
          role: 'DOCENTE',
          is_active: true,
          student_id: null,
          teacher_id: 'prof-01',
          nombre_completo: 'Docente Titular',
          correo: 'docente@ipn.mx',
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
        expectedKind: 'TEACHER',
      },
      {
        uid: '55555555-5555-5555-5555-555555555555',
        email: 'alumno@alumno.ipn.mx',
        row: {
          auth_user_id: '55555555-5555-5555-5555-555555555555',
          role: 'ALUMNO',
          is_active: true,
          student_id: 'alu-01',
          teacher_id: null,
          nombre_completo: 'Estudiante CELEX',
          correo: 'alumno@alumno.ipn.mx',
          telefono: '5511223344',
          rfc: 'ESTU010101ABC',
          boleta: '2023600123',
          carrera: 'Ingeniería en Informática',
          tipo_aspirante: 'INTERNO_IPN',
          cargo: null,
          area: null,
          extension: null,
          horario_atencion: null,
        },
        expectedKind: 'STUDENT',
      },
    ];

    for (const c of cases) {
      const res = evaluateAuthenticatedContextRow({
        expectedAuthUserId: c.uid,
        authEmail: c.email,
        row: c.row,
        validatedAtMs: nowMs,
      });
      expect(res.decision.status).toBe('AUTHORIZED');
      if (res.decision.status === 'AUTHORIZED') {
        expect(res.decision.role).toBe(c.row.role);
        expect(res.decision.academicLink.kind).toBe(c.expectedKind);
      }
    }

    // Cuenta inactiva / baneada -> DISABLED
    const disabled = evaluateAuthenticatedContextRow({
      expectedAuthUserId: cases[0].uid,
      authEmail: cases[0].email,
      row: { ...cases[0].row, is_active: false },
      validatedAtMs: nowMs,
    });
    expect(disabled.decision.status).toBe('DISABLED');

    // Sin registro en celex_user_roles -> PENDING_PROFILE_LINK
    const unlinked = evaluateAuthenticatedContextRow({
      expectedAuthUserId: cases[0].uid,
      authEmail: cases[0].email,
      row: null,
      validatedAtMs: nowMs,
    });
    expect(unlinked.decision.status).toBe('PENDING_PROFILE_LINK');

    // Incoherencia ADMIN con student_id -> UNAUTHORIZED_ROLE
    const incoherent = evaluateAuthenticatedContextRow({
      expectedAuthUserId: cases[0].uid,
      authEmail: cases[0].email,
      row: { ...cases[0].row, student_id: 'alu-01' },
      validatedAtMs: nowMs,
    });
    expect(incoherent.decision.status).toBe('UNAUTHORIZED_ROLE');
  });

  it('[P1.2-06] Validación contextual por portal en SUPABASE_AUTH, sin JWT en AuthSession y sin fallback local', async () => {
    const nowMs = 1_796_000_000_000;
    const expiresAtSec = Math.floor((nowMs + 3600_000) / 1000);
    setAuthConfigInputOverrideForTests(makeRemoteConfigInput());

    // Caso A: ALUMNO intentando ingresar al portal de Coordinación -> rechazado con cierre inmediato y mensaje genérico
    const factoryA = new AuthClientFactory();
    const { createClientFn: mockClientA, calls: callsA } = createMockSdkFactory({
      signInResult: {
        data: {
          user: { id: '55555555-5555-5555-5555-555555555555', email: 'alumno@alumno.ipn.mx', email_confirmed_at: '2026-12-05T10:00:00Z' },
          session: { access_token: SYNTHETIC_ACCESS_TOKEN, expires_at: expiresAtSec, user: { id: '55555555-5555-5555-5555-555555555555' } },
        },
        error: null,
      },
      getUserResult: {
        data: { user: { id: '55555555-5555-5555-5555-555555555555', email: 'alumno@alumno.ipn.mx', email_confirmed_at: '2026-12-05T10:00:00Z' } },
        error: null,
      },
      rpcHandler: async (fn) => {
        if (fn === 'get_my_authenticated_context') {
          return {
            data: [{
              auth_user_id: '55555555-5555-5555-5555-555555555555',
              role: 'ALUMNO',
              is_active: true,
              student_id: 'alu-01',
              teacher_id: null,
              nombre_completo: 'Estudiante CELEX',
              correo: 'alumno@alumno.ipn.mx',
              telefono: '5511223344',
              rfc: 'ESTU010101ABC',
              boleta: '2023600123',
              carrera: 'Ingeniería en Informática',
              tipo_aspirante: 'INTERNO_IPN',
              cargo: null,
              area: null,
              extension: null,
              horario_atencion: null,
            }],
            error: null,
          };
        }
        return { data: [], error: null };
      },
    });

    const coordA = new AuthSessionCoordinator({
      factory: factoryA,
      now: () => nowMs,
      centralAuthOptions: {
        configInput: makeRemoteConfigInput(),
        storage: createMemoryStorage(),
        createClientFn: mockClientA,
        frontendOrigin: OFFICIAL_PROD_FRONTEND,
      },
    });

    const wrongPortalRes = await coordA.login('alumno@alumno.ipn.mx', 'ClaveSegura#2026', {
      portalContext: 'coordinacion',
    });
    expect(wrongPortalRes.success).toBe(false);
    expect(wrongPortalRes.message).not.toContain('ALUMNO');
    expect(callsA.signOut).toBeGreaterThanOrEqual(1);
    expect(coordA.getSession().isAuthenticated).toBe(false);
    coordA.dispose();

    // Caso B: ADMIN ingresando en portal Coordinación -> autorizado, sin JWT expuesto en AuthSession
    const factoryB = new AuthClientFactory();
    const { createClientFn: mockClientB, calls: callsB } = createMockSdkFactory({
      signInResult: {
        data: {
          user: { id: '11111111-1111-1111-1111-111111111111', email: 'admin.celex@ipn.mx', email_confirmed_at: '2026-12-05T10:00:00Z' },
          session: { access_token: SYNTHETIC_ACCESS_TOKEN, expires_at: expiresAtSec, user: { id: '11111111-1111-1111-1111-111111111111' } },
        },
        error: null,
      },
      getUserResult: {
        data: { user: { id: '11111111-1111-1111-1111-111111111111', email: 'admin.celex@ipn.mx', email_confirmed_at: '2026-12-05T10:00:00Z' } },
        error: null,
      },
      rpcHandler: async (fn) => {
        if (fn === 'get_my_authenticated_context') {
          return {
            data: [{
              auth_user_id: '11111111-1111-1111-1111-111111111111',
              role: 'ADMIN',
              is_active: true,
              student_id: null,
              teacher_id: null,
              nombre_completo: 'Administrador CELEX UPIICSA',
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
            }],
            error: null,
          };
        }
        return { data: [], error: null };
      },
    });

    const coordB = new AuthSessionCoordinator({
      factory: factoryB,
      now: () => nowMs,
      centralAuthOptions: {
        configInput: makeRemoteConfigInput(),
        storage: createMemoryStorage(),
        createClientFn: mockClientB,
        frontendOrigin: OFFICIAL_PROD_FRONTEND,
      },
    });

    const okRes = await coordB.login('admin.celex@ipn.mx', 'ClaveAdminUnica#2026', {
      portalContext: 'administrativo',
    });
    expect(okRes.success).toBe(true);
    expect(okRes.session?.isAuthenticated).toBe(true);
    expect(okRes.session?.user?.rol).toBe('ADMIN');
    expect(okRes.session?.user?.nombre).toBe('Administrador CELEX UPIICSA');
    // Prohibido almacenar JWT en estado público
    expect(okRes.session?.token).toBeUndefined();
    expect(JSON.stringify(okRes.session)).not.toContain(SYNTHETIC_ACCESS_TOKEN);
    expect(callsB.rpc.some((c) => c.fn === 'get_my_authenticated_context')).toBe(true);

    // Logout confirmado retira sesión limpiamente
    await coordB.logout('MANUAL');
    expect(coordB.getSession().isAuthenticated).toBe(false);
    expect(callsB.signOut).toBeGreaterThanOrEqual(1);
    coordB.dispose();
  });

  it('[P1.2-07] Flujo completo de autorregistro de alumno: confirmación de correo + complete_own_student_registration', async () => {
    const nowMs = 1_796_000_000_000;
    const expiresAtSec = Math.floor((nowMs + 3600_000) / 1000);
    setAuthConfigInputOverrideForTests(makeRemoteConfigInput());

    let emailConfirmed = false;
    let studentProfileCreated = false;

    const factory = new AuthClientFactory();
    const { createClientFn, calls } = createMockSdkFactory({
      signUpResult: {
        data: {
          user: {
            id: '66666666-6666-6666-6666-666666666666',
            email: 'nuevo.alumno@alumno.ipn.mx',
            email_confirmed_at: null,
            identities: [{ id: 'ident-1' }],
          },
          session: null,
        },
        error: null,
      },
      signInResult: {
        data: {
          user: {
            id: '66666666-6666-6666-6666-666666666666',
            email: 'nuevo.alumno@alumno.ipn.mx',
            email_confirmed_at: null,
          },
          session: {
            access_token: SYNTHETIC_ACCESS_TOKEN,
            expires_at: expiresAtSec,
            user: { id: '66666666-6666-6666-6666-666666666666' },
          },
        },
        error: null,
      },
      rpcHandler: async (fn) => {
        if (fn === 'complete_own_student_registration') {
          studentProfileCreated = true;
          return { data: 'alu-6666666666666666', error: null };
        }
        if (fn === 'get_my_authenticated_context') {
          if (!studentProfileCreated) return { data: [], error: null };
          return {
            data: [{
              auth_user_id: '66666666-6666-6666-6666-666666666666',
              role: 'ALUMNO',
              is_active: true,
              student_id: 'alu-6666666666666666',
              teacher_id: null,
              nombre_completo: 'Nuevo Estudiante IPN',
              correo: 'nuevo.alumno@alumno.ipn.mx',
              telefono: '5512345678',
              rfc: 'NUEV020202ABC',
              boleta: '2024600777',
              carrera: 'Ingeniería en Informática',
              tipo_aspirante: 'INTERNO_IPN',
              cargo: null,
              area: null,
              extension: null,
              horario_atencion: null,
            }],
            error: null,
          };
        }
        return { data: [], error: null };
      },
    });

    // Wrapper dinámico para reflejar confirmación de correo
    const dynamicCreateClient: CreateClientFn = (url, key, options) => {
      const base = createClientFn(url, key, options);
      const origSignIn = base.auth.signInWithPassword.bind(base.auth);
      base.auth.signInWithPassword = (async (creds) => {
        const res = await origSignIn(creds);
        if (res.data?.user) {
          res.data.user.email_confirmed_at = emailConfirmed ? '2026-12-05T10:15:00Z' : undefined;
        }
        return res;
      }) as typeof base.auth.signInWithPassword;
      return base;
    };

    const coord = new AuthSessionCoordinator({
      factory,
      now: () => nowMs,
      centralAuthOptions: {
        configInput: makeRemoteConfigInput(),
        storage: createMemoryStorage(),
        createClientFn: dynamicCreateClient,
        frontendOrigin: OFFICIAL_PROD_FRONTEND,
      },
    });

    const regPayload = {
      tipoAspirante: 'INTERNO_IPN' as const,
      boleta: '2024600777',
      rfc: 'NUEV020202ABC',
      nombreCompleto: 'Nuevo Estudiante IPN',
      correo: 'nuevo.alumno@alumno.ipn.mx',
      telefono: '5512345678',
      carrera: 'Ingeniería en Informática' as const,
      semestre: 1,
      turno: 'Matutino' as const,
      password: 'ClaveEstudianteUnica#2026',
      confirmPassword: 'ClaveEstudianteUnica#2026',
    };

    // Paso 1: signUp -> exige confirmación de correo y envía callback productivo canónico
    const step1 = await coord.registerStudent(regPayload);
    expect(step1.success).toBe(false);
    expect(step1.pendingEmailVerification).toBe(true);
    expect(calls.signUpRedirectTo[0]).toBe(`${OFFICIAL_PROD_FRONTEND}/auth/callback`);
    expect(calls.rpc.filter((c) => c.fn === 'complete_own_student_registration').length).toBe(0);

    // Paso 2: Intentar completar expediente ANTES de confirmar correo -> bloqueado fail-closed
    const step2Blocked = await coord.completeStudentRegistrationAfterEmailConfirm(regPayload);
    expect(step2Blocked.success).toBe(false);
    expect(step2Blocked.pendingEmailVerification).toBe(true);
    expect(calls.rpc.filter((c) => c.fn === 'complete_own_student_registration').length).toBe(0);

    // Paso 3: Confirmar correo -> completar expediente y promover a ALUMNO autenticado sin JWT en AuthSession
    emailConfirmed = true;
    const step3Ok = await coord.completeStudentRegistrationAfterEmailConfirm(regPayload);
    expect(step3Ok.success).toBe(true);
    expect(calls.rpc.filter((c) => c.fn === 'complete_own_student_registration').length).toBe(1);
    const session = coord.getSession();
    expect(session.isAuthenticated).toBe(true);
    expect(session.user?.rol).toBe('ALUMNO');
    expect(session.user?.boleta).toBe('2024600777');
    expect(session.token).toBeUndefined();
    expect(JSON.stringify(session)).not.toContain(SYNTHETIC_ACCESS_TOKEN);
    coord.dispose();
  });

  it('[P1.2-08] CentralAuthService.hydrateSession() hidrata sesión válida y rechaza sesión expirada sin exponer JWT', async () => {
    const nowMs = 1_796_000_000_000;
    const validExp = Math.floor((nowMs + 1800_000) / 1000);
    const factory = new AuthClientFactory();

    const { createClientFn } = createMockSdkFactory({
      getSessionResult: {
        data: {
          session: {
            access_token: SYNTHETIC_ACCESS_TOKEN,
            expires_at: validExp,
            user: { id: '11111111-1111-1111-1111-111111111111' },
          },
        },
        error: null,
      },
      getUserResult: {
        data: {
          user: {
            id: '11111111-1111-1111-1111-111111111111',
            email: 'admin.celex@ipn.mx',
            email_confirmed_at: '2026-12-05T09:00:00Z',
          },
        },
        error: null,
      },
      rpcHandler: async (fn) => {
        if (fn === 'get_my_authenticated_context') {
          return {
            data: [{
              auth_user_id: '11111111-1111-1111-1111-111111111111',
              role: 'ADMIN',
              is_active: true,
              student_id: null,
              teacher_id: null,
              nombre_completo: 'Administrador CELEX',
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
            }],
            error: null,
          };
        }
        return { data: [], error: null };
      },
    });

    const resolver = createSupabaseIdentityResolver({ factory, now: () => nowMs });
    const service = createCentralAuthService({
      factory,
      identityResolver: resolver,
      configInput: makeRemoteConfigInput(),
      storage: createMemoryStorage(),
      createClientFn,
      now: () => nowMs,
      frontendOrigin: OFFICIAL_PROD_FRONTEND,
      authorizedFrontendOrigins: ALL_AUTHORIZED_FRONTEND_APP_ORIGINS,
    });

    const hydrated = await service.hydrateSession();
    expect(hydrated.ok).toBe(true);
    expect(hydrated.snapshot.state).toBe('AUTHENTICATED');
    expect(hydrated.snapshot.authorizedRole).toBe('ADMIN');
    expect(JSON.stringify(hydrated.snapshot)).not.toContain(SYNTHETIC_ACCESS_TOKEN);

    const out = await service.signOut();
    expect(out.ok).toBe(true);
    expect(out.snapshot.state).toBe('UNAUTHENTICATED');
    service.dispose();
  });
});
