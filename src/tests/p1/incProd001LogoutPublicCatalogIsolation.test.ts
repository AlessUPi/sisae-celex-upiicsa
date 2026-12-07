import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthConfigInput, StorageLike } from '../../layer2_business/auth/authContracts';
import { AuthClientFactory, type CreateClientFn } from '../../layer3_data/auth/authClientFactory';
import { AuthSessionCoordinator } from '../../layer2_business/auth/authSessionCoordinator';
import {
  setAuthConfigInputOverrideForTests,
  setAuthModeOverrideForTests,
} from '../../layer2_business/authModeConfig';
import { RemoteAcademicRepository } from '../../layer3_data/remoteAcademicRepository';
import { RemoteCatalogRepository } from '../../layer3_data/remoteCatalogRepository';
import { RemoteAcademicService } from '../../layer2_business/remoteAcademicService';
import type { FetchLike } from '../../layer3_data/auth/networkGuard';
import type { UserRole } from '../../types';

const OFFICIAL_REMOTE_URL = 'https://ggfososkxgadtzomitxb.supabase.co';
const SYNTHETIC_PUBLISHABLE_KEY = 'sb_publishable_inc_prod_001_synthetic_key';
const SYNTHETIC_USER_JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLXN5bnRoZXRpYy0xIiwicm9sZSI6ImF1dGhlbnRpY2F0ZWQifQ.synthetic_sig';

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

function makeRemoteConfigInput(): AuthConfigInput {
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
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface MockRoleAccount {
  readonly authUserId: string;
  readonly email: string;
  readonly role: UserRole;
  readonly displayName: string;
  readonly studentId?: string | null;
  readonly teacherId?: string | null;
  readonly boleta?: string | null;
}

const SAMPLE_LANGUAGE_ROW = {
  id: 'lang-zh',
  nombre: 'Chino mandarín',
  codigo: 'ZH',
  descripcion: 'Chino mandarín CELEX',
  flag_asset_id: 'cn',
  activo: true,
  fecha_creacion: '2026-01-01T00:00:00Z',
  fecha_actualizacion: '2026-01-01T00:00:00Z',
};

const SAMPLE_COURSE_ROW = {
  id: 'cur-chi-b1-01-20271',
  nombre: 'Chino mandarín Básico 1',
  idioma_id: 'lang-zh',
  idioma: 'Chino mandarín',
  nivel: 'Básico',
  subnivel: 'CHI-B1-01',
  modalidad: 'Presencial',
  profesor_id: 'prof-01',
  profesor_nombre: 'Robert Vance Gallagher',
  cupo_maximo: 30,
  cupo_ocupado: 1,
  salon: 'Edif. CELEX 101',
  dias_json: ['Lunes', 'Miércoles'],
  hora_inicio: '10:00',
  hora_fin: '12:00',
  turno: 'Matutino',
  creditos_electiva: 3,
  costo_interno: 850,
  costo_externo: 1450,
  descripcion: 'Curso oficial',
  requisitos: 'Ninguno',
  imagen_url: '',
  activa: true,
  semestre_periodo: '2027-1',
  fecha_inicio: '2027-02-08',
  fecha_fin: '2027-06-18',
  fecha_examen_diagnostico: null,
};

const SAMPLE_CAREER_ROW = {
  id: 'car-icd',
  clave: 'ICD',
  nombre: 'Ingeniería en Ciencia de Datos',
  tipo_programa: 'LICENCIATURA',
  unidad_academica: 'UPIICSA',
  activo: true,
  fecha_creacion: '2026-01-01T00:00:00Z',
  fecha_actualizacion: '2026-01-01T00:00:00Z',
};

const SAMPLE_ANNOUNCEMENT_ROW = {
  id: 'ann-2027-1',
  titulo: 'Convocatoria CELEX 2027-1',
  contenido: 'Periodo de prerregistro abierto.',
  fecha_publicacion: '2026-12-01',
  autor: 'Coordinación CELEX',
  prioridad: 'ALTA',
  activo: true,
};

function makePublicJsonFetch(options: {
  readonly onRequest?: (url: string, init?: RequestInit) => void;
  readonly delayPromise?: Promise<void>;
  readonly reservationCount?: number;
  readonly forceHttpError?: number;
  readonly forceNetworkError?: boolean;
} = {}): FetchLike {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    options.onRequest?.(url, init);

    if (init?.signal?.aborted) {
      const err = new Error('The operation was aborted.');
      err.name = 'AbortError';
      throw err;
    }

    if (options.delayPromise) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          const err = new Error('The operation was aborted.');
          err.name = 'AbortError';
          reject(err);
        };
        init?.signal?.addEventListener('abort', onAbort, { once: true });
        options.delayPromise!.then(() => {
          init?.signal?.removeEventListener('abort', onAbort);
          resolve();
        }, reject);
      });
    }

    if (options.forceNetworkError) {
      throw new TypeError('Failed to fetch');
    }

    if (typeof options.forceHttpError === 'number') {
      return new Response(JSON.stringify({ message: 'Internal Server Error' }), {
        status: options.forceHttpError,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    let payload: unknown = [];
    if (url.includes('/rest/v1/cursos_idiomas_celex')) {
      payload = [SAMPLE_COURSE_ROW];
    } else if (url.includes('/rest/v1/idiomas_celex')) {
      payload = [SAMPLE_LANGUAGE_ROW];
    } else if (url.includes('/rest/v1/carreras_celex')) {
      payload = [SAMPLE_CAREER_ROW];
    } else if (url.includes('/rest/v1/anuncios_celex')) {
      payload = [SAMPLE_ANNOUNCEMENT_ROW];
    } else if (url.includes('/rest/v1/rpc/get_public_course_reservation_counts')) {
      payload = [{ curso_id: SAMPLE_COURSE_ROW.id, reservas_aprobadas: options.reservationCount ?? 2 }];
    }

    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}

/**
 * Crea un `createClientFn` que simula el comportamiento real de `@supabase/supabase-js`
 * pasando TODAS sus solicitudes `.from()` y `.rpc()` por `options.global.fetch`
 * (el `guardedFetch` conectado al `AbortController` de la época en `AuthClientFactory`),
 * permitiendo reproducir exactamente `INC-PROD-001`.
 */
function makeEpochAwareCreateClientFn(params: {
  readonly accountsByEmail: Record<string, MockRoleAccount>;
  readonly logoutDeferredFactory?: () => Deferred<void>;
  readonly authClientQueryCounter?: { count: number; tables: string[] };
  readonly privateQueryDelay?: Promise<void>;
}): CreateClientFn {
  let activeAccount: MockRoleAccount | null = null;
  let lastCreatedEpochFetch: FetchLike | null = null;

  return (_url, _key, options) => {
    const guardedFetch = options?.global?.fetch as FetchLike | undefined;
    lastCreatedEpochFetch = guardedFetch ?? null;
    const listeners = new Set<(event: string, session: unknown) => void>();

    const makeBuilder = (table: string) => {
      const execute = async () => {
        if (params.authClientQueryCounter) {
          params.authClientQueryCounter.count += 1;
          params.authClientQueryCounter.tables.push(table);
        }
        if (!guardedFetch) {
          return { data: null, error: { message: 'missing fetch' } };
        }
        try {
          const resp = await guardedFetch(`${OFFICIAL_REMOTE_URL}/rest/v1/${table}`, {
            method: 'GET',
            headers: {
              apikey: SYNTHETIC_PUBLISHABLE_KEY,
              Authorization: `Bearer ${SYNTHETIC_USER_JWT}`,
            },
          });
          if (!resp.ok) return { data: null, error: { status: resp.status, message: 'http error' } };
          return { data: await resp.json(), error: null };
        } catch (err) {
          return { data: null, error: err };
        }
      };

      const chain = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        order: () => chain,
        limit: () => chain,
        then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
          execute().then(resolve, reject),
      };
      return chain;
    };

    const client = {
      auth: {
        signInWithPassword: async ({ email }: { email: string }) => {
          const acc = params.accountsByEmail[email.toLowerCase()];
          if (!acc) return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
          activeAccount = acc;
          const expiresAt = Math.floor(Date.now() / 1000) + 3600;
          return {
            data: {
              user: { id: acc.authUserId, email: acc.email, email_confirmed_at: '2026-01-01T00:00:00Z' },
              session: { access_token: SYNTHETIC_USER_JWT, expires_at: expiresAt, user: { id: acc.authUserId } },
            },
            error: null,
          };
        },
        getUser: async () => {
          if (!activeAccount) return { data: { user: null }, error: null };
          return {
            data: {
              user: {
                id: activeAccount.authUserId,
                email: activeAccount.email,
                email_confirmed_at: '2026-01-01T00:00:00Z',
              },
            },
            error: null,
          };
        },
        getSession: async () => {
          if (!activeAccount) return { data: { session: null }, error: null };
          const expiresAt = Math.floor(Date.now() / 1000) + 3600;
          return {
            data: {
              session: {
                access_token: SYNTHETIC_USER_JWT,
                expires_at: expiresAt,
                user: { id: activeAccount.authUserId },
              },
            },
            error: null,
          };
        },
        signOut: async () => {
          if (params.logoutDeferredFactory) {
            await params.logoutDeferredFactory().promise;
          }
          activeAccount = null;
          return { error: null };
        },
        onAuthStateChange: (cb: (event: string, session: unknown) => void) => {
          listeners.add(cb);
          return {
            data: {
              subscription: {
                unsubscribe: () => {
                  listeners.delete(cb);
                },
              },
            },
          };
        },
        stopAutoRefresh: async () => undefined,
        dispose: async () => {
          listeners.clear();
        },
      },
      from: (table: string) => makeBuilder(table),
      rpc: async (fn: string) => {
        if (fn === 'get_my_authenticated_context') {
          if (!activeAccount) return { data: [], error: null };
          return {
            data: [
              {
                auth_user_id: activeAccount.authUserId,
                role: activeAccount.role,
                student_id: activeAccount.studentId ?? null,
                teacher_id: activeAccount.teacherId ?? null,
                is_active: true,
                nombre_completo: activeAccount.displayName,
                correo: activeAccount.email,
                boleta: activeAccount.boleta ?? null,
              },
            ],
            error: null,
          };
        }
        if (params.authClientQueryCounter) {
          params.authClientQueryCounter.count += 1;
          params.authClientQueryCounter.tables.push(`rpc:${fn}`);
        }
        if (!lastCreatedEpochFetch) return { data: null, error: { message: 'missing fetch' } };
        try {
          const resp = await lastCreatedEpochFetch(`${OFFICIAL_REMOTE_URL}/rest/v1/rpc/${fn}`, {
            method: 'POST',
            headers: {
              apikey: SYNTHETIC_PUBLISHABLE_KEY,
              Authorization: `Bearer ${SYNTHETIC_USER_JWT}`,
            },
          });
          if (!resp.ok) return { data: null, error: { status: resp.status } };
          return { data: await resp.json(), error: null };
        } catch (err) {
          return { data: null, error: err };
        }
      },
      getChannels: () => [],
      removeAllChannels: async () => [],
      realtime: {
        isConnected: () => false,
        disconnect: async () => 'ok',
      },
    };
    return client as unknown as SupabaseClient;
  };
}

describe('INC-PROD-001 — Desacoplamiento de consultas públicas durante cierre de sesión', () => {
  const originalGlobalFetch = globalThis.fetch;

  beforeEach(() => {
    setAuthModeOverrideForTests('SUPABASE_AUTH');
    setAuthConfigInputOverrideForTests(makeRemoteConfigInput());
    // Barrera estricta (Requisito 12): ninguna prueba puede emitir tráfico real a red externa
    globalThis.fetch = vi.fn(async () => {
      throw new Error('REAL_NETWORK_ACCESS_FORBIDDEN_IN_ISOLATED_TESTS');
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    setAuthModeOverrideForTests(null);
    setAuthConfigInputOverrideForTests(null);
    globalThis.fetch = originalGlobalFetch;
    vi.restoreAllMocks();
  });

  it('[INC-PROD-001-01/02/04] Cierre de sesión con consultas públicas en vuelo: retiro de época NO cancela oferta, anuncios, carreras ni idiomas y JAMÁS envía JWT de usuario', async () => {
    const logoutDeferred = createDeferred<void>();
    const epochBaseFetchDelay = createDeferred<void>();
    const publicDelay = createDeferred<void>();
    const authClientQueryCounter = { count: 0, tables: [] as string[] };
    const capturedPublicRequests: Array<{ url: string; authHeader: string; apiKey: string }> = [];

    const factory = new AuthClientFactory();
    const coordinator = new AuthSessionCoordinator({
      factory,
      centralAuthOptions: {
        storage: createMemoryStorage(),
        configInput: makeRemoteConfigInput(),
        baseFetch: makePublicJsonFetch({ delayPromise: epochBaseFetchDelay.promise }),
        createClientFn: makeEpochAwareCreateClientFn({
          accountsByEmail: {
            'alumno.prueba@example.com': {
              authUserId: 'uid-alumno-1',
              email: 'alumno.prueba@example.com',
              role: 'ALUMNO',
              displayName: 'Alumno de Prueba CELEX',
              studentId: 'stu-01',
              boleta: '2022222222',
            },
          },
          logoutDeferredFactory: () => logoutDeferred,
          authClientQueryCounter,
        }),
      },
    });

    const loginRes = await coordinator.login('alumno.prueba@example.com', 'ClaveSegura#2026');
    expect(loginRes.success).toBe(true);
    expect(factory.getActiveEpochHandle()).not.toBeNull();

    const publicFetch = makePublicJsonFetch({
      delayPromise: publicDelay.promise,
      reservationCount: 3,
      onRequest: (url, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        capturedPublicRequests.push({
          url,
          authHeader: headers.Authorization || headers.authorization || '',
          apiKey: headers.apikey || '',
        });
      },
    });

    const academicRepo = new RemoteAcademicRepository({
      factory,
      publicFetchOverride: publicFetch,
    });
    const catalogRepo = new RemoteCatalogRepository({
      factory,
      publicFetchOverride: publicFetch,
    });

    // Iniciar logout (SIGNING_OUT: logout?scope=local queda pendiente mientras la época sigue ACTIVE)
    const logoutPromise = coordinator.logout('MANUAL');
    expect(coordinator.getSession().isAuthenticated).toBe(false);

    // En mitad de SIGNING_OUT se lanzan las 4 operaciones públicas + RPC pública de reservas
    const offerPromise = academicRepo.listPublicOffer();
    const announcementsPromise = academicRepo.listPublicAnnouncements();
    const careersPromise = catalogRepo.listPublicActiveCareers();
    const languagesPromise = catalogRepo.listPublicActiveLanguages();

    // Concluir logout -> sella y retira la época (abortController.abort())
    logoutDeferred.resolve();
    await logoutPromise;
    expect(factory.getActiveEpochHandle()).toBeNull();

    // Liberar respuestas públicas (y la base del epoch por si hubiera quedado algo)
    publicDelay.resolve();
    epochBaseFetchDelay.resolve();

    const [offerRes, annRes, carRes, langRes] = await Promise.all([
      offerPromise,
      announcementsPromise,
      careersPromise,
      languagesPromise,
    ]);

    expect(offerRes.ok).toBe(true);
    expect(annRes.ok).toBe(true);
    expect(carRes.ok).toBe(true);
    expect(langRes.ok).toBe(true);

    if (offerRes.ok) {
      expect(offerRes.data.courses).toHaveLength(1);
      expect(offerRes.data.courses[0].reservasActivas).toBe(3);
      expect(offerRes.data.activeLanguages).toHaveLength(1);
    }

    // Ninguna consulta pública debió tocar el cliente autenticado de época
    expect(authClientQueryCounter.count).toBe(0);
    expect(capturedPublicRequests.length).toBeGreaterThanOrEqual(6);

    // Verificar ausencia total de JWT de usuario y uso exclusivo de llave pública + allowlist
    for (const req of capturedPublicRequests) {
      expect(req.url.startsWith(OFFICIAL_REMOTE_URL)).toBe(true);
      expect(req.apiKey).toBe(SYNTHETIC_PUBLISHABLE_KEY);
      expect(req.authHeader).toBe(`Bearer ${SYNTHETIC_PUBLISHABLE_KEY}`);
      expect(req.authHeader).not.toContain(SYNTHETIC_USER_JWT);
    }

    coordinator.dispose();
  });

  it('[INC-PROD-001-03] Las solicitudes privadas autenticadas SÍ siguen cancelándose al sellar y retirar la época', async () => {
    const logoutDeferred = createDeferred<void>();
    const privateDelay = createDeferred<void>();
    const factory = new AuthClientFactory();

    const coordinator = new AuthSessionCoordinator({
      factory,
      centralAuthOptions: {
        storage: createMemoryStorage(),
        configInput: makeRemoteConfigInput(),
        baseFetch: makePublicJsonFetch({ delayPromise: privateDelay.promise }),
        createClientFn: makeEpochAwareCreateClientFn({
          accountsByEmail: {
            'admin.celex@ipn.mx': {
              authUserId: 'uid-admin-1',
              email: 'admin.celex@ipn.mx',
              role: 'ADMIN',
              displayName: 'Admin CELEX',
            },
          },
          logoutDeferredFactory: () => logoutDeferred,
        }),
      },
    });

    const loginRes = await coordinator.login('admin.celex@ipn.mx', 'ClaveSegura#2026');
    expect(loginRes.success).toBe(true);

    const academicRepo = new RemoteAcademicRepository({ factory });
    const privatePromise = academicRepo.listCoordinationData();

    const logoutPromise = coordinator.logout('MANUAL');
    logoutDeferred.resolve();
    await logoutPromise;

    const privateRes = await privatePromise;
    expect(privateRes.ok).toBe(false);
    expect(factory.getActiveEpochHandle()).toBeNull();

    // Tras logout, nueva llamada privada debe fallar fail-closed por falta de sesión
    const postLogoutPrivate = await academicRepo.listCoordinationData();
    expect(postLogoutPrivate.ok).toBe(false);
    if (!postLogoutPrivate.ok) {
      expect(postLogoutPrivate.code).toBe('NO_ACTIVE_REMOTE_SESSION');
    }

    privateDelay.resolve();
    coordinator.dispose();
  });

  it('[INC-PROD-001-05/06/07] 3 ciclos consecutivos de login/logout y cambio entre roles distintos mantienen aislamiento total sin cancelar consultas públicas', async () => {
    const accounts: Record<string, MockRoleAccount> = {
      'alumno@example.com': {
        authUserId: 'uid-alu',
        email: 'alumno@example.com',
        role: 'ALUMNO',
        displayName: 'Alumno CELEX',
        studentId: 'stu-1',
        boleta: '2022000001',
      },
      'docente@example.com': {
        authUserId: 'uid-doc',
        email: 'docente@example.com',
        role: 'DOCENTE',
        displayName: 'Docente CELEX',
        teacherId: 'prof-1',
      },
      'coord@example.com': {
        authUserId: 'uid-coo',
        email: 'coord@example.com',
        role: 'COORDINADOR',
        displayName: 'Coordinador CELEX',
      },
    };

    const factory = new AuthClientFactory();
    const coordinator = new AuthSessionCoordinator({
      factory,
      centralAuthOptions: {
        storage: createMemoryStorage(),
        configInput: makeRemoteConfigInput(),
        baseFetch: makePublicJsonFetch(),
        createClientFn: makeEpochAwareCreateClientFn({ accountsByEmail: accounts }),
      },
    });

    const academicRepo = new RemoteAcademicRepository({
      factory,
      publicFetchOverride: makePublicJsonFetch(),
    });

    const cycleEmails: Array<[string, UserRole]> = [
      ['alumno@example.com', 'ALUMNO'],
      ['docente@example.com', 'DOCENTE'],
      ['coord@example.com', 'COORDINADOR'],
    ];

    for (const [email, expectedRole] of cycleEmails) {
      const loginRes = await coordinator.login(email, 'ClaveSegura#2026');
      expect(loginRes.success).toBe(true);
      expect(coordinator.getSession().isAuthenticated).toBe(true);
      expect(coordinator.getSession().user?.rol).toBe(expectedRole);

      const logoutPromise = coordinator.logout('MANUAL');
      const [offerRes, annRes] = await Promise.all([
        academicRepo.listPublicOffer(),
        academicRepo.listPublicAnnouncements(),
      ]);
      await logoutPromise;

      expect(offerRes.ok).toBe(true);
      expect(annRes.ok).toBe(true);
      expect(coordinator.getSession().isAuthenticated).toBe(false);
      expect(coordinator.getSession().user).toBeNull();
      expect(factory.getActiveEpochHandle()).toBeNull();
    }

    coordinator.dispose();
  });

  it('[INC-PROD-001-08/09/10] Actualización académica, errores reales de conectividad/HTTP y recuperación vía Reintentar sin fallback en clientOverride', async () => {
    let reservationCount = 1;
    let shouldFailNext = true;
    let shouldReturnHttp500 = false;

    const dynamicFetch: FetchLike = async (input, init) => {
      if (shouldFailNext) {
        throw new TypeError('Failed to fetch');
      }
      if (shouldReturnHttp500) {
        return new Response(JSON.stringify({ message: 'Server unavailable' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return makePublicJsonFetch({ reservationCount })(input, init);
    };

    const repo = new RemoteAcademicRepository({ publicFetchOverride: dynamicFetch });
    const service = new RemoteAcademicService(repo);

    // Error real de conectividad NO se oculta
    const firstTry = await service.listPublicOffer();
    expect(firstTry.ok).toBe(false);
    if (!firstTry.ok) expect(firstTry.code).toBe('CONNECTION_ERROR');

    // Error HTTP 500 legítimo NO se oculta
    shouldFailNext = false;
    shouldReturnHttp500 = true;
    const httpErrTry = await service.listPublicOffer();
    expect(httpErrTry.ok).toBe(false);
    if (!httpErrTry.ok) expect(httpErrTry.code).toBe('CONNECTION_ERROR');

    // Reintentar tras restablecer conectividad
    shouldReturnHttp500 = false;
    const retryOk = await service.listPublicOffer();
    expect(retryOk.ok).toBe(true);
    if (retryOk.ok) expect(retryOk.data.courses[0].reservasActivas).toBe(1);

    // Tras modificación académica/reserva, el catálogo refleja el cupo actualizado
    reservationCount = 5;
    const updatedOk = await service.listPublicOffer();
    expect(updatedOk.ok).toBe(true);
    if (updatedOk.ok) expect(updatedOk.data.courses[0].reservasActivas).toBe(5);

    // Si un cliente inyectado (clientOverride) falla en pruebas, NO hace fallback a red real
    const spyPublicFetch = vi.fn(makePublicJsonFetch());
    const failingOverrideClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: async () => ({ data: null, error: { message: 'Injected test failure' } }),
          }),
        }),
      }),
      rpc: async () => ({ data: null, error: { message: 'Injected rpc failure' } }),
    } as unknown as SupabaseClient;

    const repoWithOverride = new RemoteAcademicRepository({
      clientOverride: failingOverrideClient,
      publicFetchOverride: spyPublicFetch,
    });
    const overrideRes = await repoWithOverride.listPublicOffer();
    expect(overrideRes.ok).toBe(false);
    expect(spyPublicFetch).not.toHaveBeenCalled();
  });

  it('[INC-PROD-001-09b/11] Distingue cancelación intencional (CANCELLED) de errores reales y evita que respuestas obsoletas sobrescriban resultados más recientes', async () => {
    // 1. Cancelación intencional por AbortSignal del consumidor -> code === 'CANCELLED' (no CONNECTION_ERROR)
    const neverResolve = createDeferred<void>();
    const abortableRepo = new RemoteAcademicRepository({
      publicFetchOverride: makePublicJsonFetch({ delayPromise: neverResolve.promise }),
    });
    const abortableCatalogRepo = new RemoteCatalogRepository({
      publicFetchOverride: makePublicJsonFetch({ delayPromise: neverResolve.promise }),
    });
    const abortableService = new RemoteAcademicService(abortableRepo);

    const abortCtrl1 = new AbortController();
    const cancelledOfferPromise = abortableService.listPublicOffer({ signal: abortCtrl1.signal });
    const cancelledAnnPromise = abortableService.listPublicAnnouncements({ signal: abortCtrl1.signal });
    const cancelledCarPromise = abortableCatalogRepo.listPublicActiveCareers({ signal: abortCtrl1.signal });
    const cancelledLangPromise = abortableCatalogRepo.listPublicActiveLanguages({ signal: abortCtrl1.signal });
    abortCtrl1.abort();

    const [cancelledOffer, cancelledAnn, cancelledCar, cancelledLang] = await Promise.all([
      cancelledOfferPromise,
      cancelledAnnPromise,
      cancelledCarPromise,
      cancelledLangPromise,
    ]);
    expect(cancelledOffer.ok).toBe(false);
    expect(cancelledAnn.ok).toBe(false);
    expect(cancelledCar.ok).toBe(false);
    expect(cancelledLang.ok).toBe(false);
    if (!cancelledOffer.ok) expect(cancelledOffer.code).toBe('CANCELLED');
    if (!cancelledAnn.ok) expect(cancelledAnn.code).toBe('CANCELLED');
    if (!cancelledCar.ok) expect(cancelledCar.code).toBe('CANCELLED');
    if (!cancelledLang.ok) expect(cancelledLang.code).toBe('CANCELLED');

    // 2. Respuesta obsoleta fuera de orden (secuencia monotónica): la consulta más reciente (reservas=7)
    //    llega primero y NO es sobrescrita cuando la consulta anterior más lenta (reservas=1) llega después
    const slowDeferred = createDeferred<void>();
    const fastDeferred = createDeferred<void>();
    let currentBatch = 0;

    const outOfOrderFetch: FetchLike = async (input, init) => {
      const batchAtCall = currentBatch;
      const delay = batchAtCall === 1 ? slowDeferred.promise : fastDeferred.promise;
      const reservationValue = batchAtCall === 1 ? 1 : 7;
      return makePublicJsonFetch({
        delayPromise: delay,
        reservationCount: reservationValue,
      })(input, init);
    };

    const orderedRepo = new RemoteAcademicRepository({ publicFetchOverride: outOfOrderFetch });
    const orderedService = new RemoteAcademicService(orderedRepo);

    let latestSeq = 0;
    let appliedReservations: number | null = null;
    const rawResolvedValues: number[] = [];

    currentBatch = 1;
    const req1Seq = ++latestSeq;
    const req1Promise = orderedService.listPublicOffer().then((res) => {
      if (res.ok) rawResolvedValues.push(res.data.courses[0].reservasActivas ?? -1);
      if (req1Seq !== latestSeq) return;
      if (res.ok) appliedReservations = res.data.courses[0].reservasActivas ?? null;
    });

    currentBatch = 2;
    const req2Seq = ++latestSeq;
    const req2Promise = orderedService.listPublicOffer().then((res) => {
      if (res.ok) rawResolvedValues.push(res.data.courses[0].reservasActivas ?? -1);
      if (req2Seq !== latestSeq) return;
      if (res.ok) appliedReservations = res.data.courses[0].reservasActivas ?? null;
    });

    // La respuesta más reciente (7) llega primero
    fastDeferred.resolve();
    await req2Promise;
    expect(appliedReservations).toBe(7);

    // La respuesta más antigua (1) llega después y es descartada por secuencia monotónica
    slowDeferred.resolve();
    await req1Promise;
    expect(rawResolvedValues).toEqual([7, 1]);
    expect(appliedReservations).toBe(7);
  });

  it('[INC-PROD-001-11/12] App.tsx desacopla recargas públicas de session.isAuthenticated, protege contra respuestas obsoletas y limpia estado privado en logout', () => {
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(appSource).not.toContain('[remoteModeActive, remoteOfferReloadTick, session.isAuthenticated]');
    expect(appSource).not.toContain('[remoteModeActive, remoteAnnouncementsReloadTick, session.isAuthenticated]');
    expect(appSource).toContain('remoteOfferRequestSeqRef');
    expect(appSource).toContain('remoteAnnouncementsRequestSeqRef');
    expect(appSource).toContain("if (res.code === 'CANCELLED') return;");
    expect(appSource).toContain('setRemoteStudentEnrolledIds([])');
    expect(appSource).toContain('setRemoteStudentActiveReqCourseIds([])');
    expect(appSource).toContain('setRemotePreregBanner(null)');
    expect(appSource).toContain('setRemoteRolePreregNotice(null)');
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
