import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthConfigInput, StorageLike } from '../../layer2_business/auth/authContracts';
import type {
  AuthLifecycleState,
  AuthorizationDecision,
  IdentityAuthorizationResolver,
} from '../../layer2_business/auth/authStateContracts';
import {
  ALL_AUTH_LIFECYCLE_STATES,
  ALLOWED_STATE_TRANSITIONS,
  OPERATION_ALLOWED_STATES,
  isOperationAllowedInState,
} from '../../layer2_business/auth/authStateMachine';
import { CentralAuthService } from '../../layer2_business/auth/centralAuthService';
import { AuthClientFactory, type CreateClientFn } from '../../layer3_data/auth/authClientFactory';

const VALID_SUPABASE_INPUT: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'http://127.0.0.1:54321',
  rawSupabaseKey: 'sb_publishable_synthetic_b4r1_key_001',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

const VALID_FRONTEND_ORIGIN = 'http://127.0.0.1:5173';

function createMemoryStorage(): { storage: StorageLike; map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (k) => (map.has(k) ? map.get(k)! : null),
      setItem: (k, v) => {
        map.set(k, v);
      },
      removeItem: (k) => {
        map.delete(k);
      },
    },
  };
}

function futureExpiresAtSec(offsetSec = 3600): number {
  return Math.floor(Date.now() / 1000) + offsetSec;
}

const AUTHORIZED_RESOLVER: IdentityAuthorizationResolver = {
  resolveIdentityAndAuthorization: async () => ({
    status: 'AUTHORIZED',
    role: 'ALUMNO',
    academicLink: {
      kind: 'STUDENT',
      academicProfileId: 'alu-r1-01',
      studentId: 'stu-r1-01',
      academicIdentifier: '2026608888',
      displayName: 'Alumno Regresión R1',
    },
    validatedAtMs: Date.now(),
  }),
};

function makeResolver(decision: AuthorizationDecision): IdentityAuthorizationResolver {
  return {
    resolveIdentityAndAuthorization: vi.fn(async () => decision),
  };
}

function makeMockSdkClient(overrides: Record<string, unknown> = {}): SupabaseClient {
  const defaultAuth = {
    signInWithPassword: vi.fn(async () => ({
      data: {
        user: {
          id: 'uid-r1-01',
          email: 'alumno.r1@example.edu',
          email_confirmed_at: '2026-12-01T12:00:00Z',
        },
        session: {
          access_token: 'synthetic_r1_access_token_never_leaked',
          expires_at: futureExpiresAtSec(),
        },
      },
      error: null,
    })),
    getUser: vi.fn(async () => ({
      data: {
        user: {
          id: 'uid-r1-01',
          email: 'alumno.r1@example.edu',
          email_confirmed_at: '2026-12-01T12:00:00Z',
        },
      },
      error: null,
    })),
    signUp: vi.fn(async () => ({
      data: {
        user: { id: 'uid-r1-new', email: 'nuevo.r1@example.edu', identities: [{ id: 'id-r1' }] },
        session: null,
      },
      error: null,
    })),
    signOut: vi.fn(async () => ({ error: null })),
    stopAutoRefresh: vi.fn(async () => undefined),
    dispose: vi.fn(async () => undefined),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
  };

  return {
    auth: { ...defaultAuth, ...((overrides.auth as Record<string, unknown>) ?? {}) },
    getChannels: vi.fn(() => []),
    removeAllChannels: vi.fn(async () => []),
    realtime: {
      getChannels: vi.fn(() => []),
      isConnected: vi.fn(() => false),
      disconnect: vi.fn(async () => 'ok' as const),
    },
  } as unknown as SupabaseClient;
}

describe('B.4-R1 — B4-A01: Cancelación, timeout, sellado de época y respuestas tardías', () => {
  it('[B4R1-UT-01] Timeout seguido de respuesta exitosa tardía bloquea permisos, sella época y descarta la respuesta tardía', async () => {
    const { storage } = createMemoryStorage();
    const factory = new AuthClientFactory();
    let releaseLateSignIn!: (v: unknown) => void;
    const latePromise = new Promise((resolve) => {
      releaseLateSignIn = resolve;
    });

    const svc = new CentralAuthService({
      factory,
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      operationTimeoutMs: 20,
      createClientFn: () =>
        makeMockSdkClient({
          auth: { signInWithPassword: vi.fn(() => latePromise) },
        }),
      baseFetch: vi.fn(),
    });

    const res = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('AUTH_TIMEOUT');
    expect(svc.getState()).toBe('CONNECTION_ERROR');
    expect(svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
    // La época incierta fue sellada/retirada de inmediato
    expect(factory.isEpochOperational(1)).toBe(false);

    // Ahora llega tarde la respuesta exitosa del SDK
    releaseLateSignIn({
      data: {
        user: { id: 'uid-r1-01', email: 'alumno.r1@example.edu', email_confirmed_at: '2026-12-01Z' },
        session: { access_token: 'late_tok', expires_at: futureExpiresAtSec() },
      },
      error: null,
    });
    await svc.waitForPendingRetirement();

    expect(svc.getState()).toBe('CONNECTION_ERROR');
    expect(svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
    expect(factory.getEpochState(1)).toBe('RETIRED');
  });

  it('[B4R1-UT-02] Cancelación manual seguida de respuesta tardía sella época, retira cliente y no restaura sesión', async () => {
    const { storage } = createMemoryStorage();
    const factory = new AuthClientFactory();
    let releaseDeferred!: (v: unknown) => void;
    const deferred = new Promise((r) => {
      releaseDeferred = r;
    });

    const svc = new CentralAuthService({
      factory,
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        makeMockSdkClient({ auth: { signInWithPassword: vi.fn(() => deferred) } }),
      baseFetch: vi.fn(),
    });

    const op = svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(svc.getState()).toBe('SIGNING_IN');

    expect(svc.cancelActiveOperation()).toBe(true);
    expect(svc.getState()).toBe('UNAUTHENTICATED');
    expect(svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(factory.isEpochOperational(1)).toBe(false);

    releaseDeferred({
      data: {
        user: { id: 'uid-r1-01', email: 'alumno.r1@example.edu', email_confirmed_at: '2026-12-01Z' },
        session: { access_token: 'late_after_cancel', expires_at: futureExpiresAtSec() },
      },
      error: null,
    });

    const result = await op;
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('AUTH_STALE_RESPONSE');
    await svc.waitForPendingRetirement();
    expect(factory.getEpochState(1)).toBe('RETIRED');
    expect(svc.getState()).toBe('UNAUTHENTICATED');
    expect(svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
  });

  it('[B4R1-UT-03] Escritura y eliminación tardías de sesión tras timeout/cancelación quedan bloqueadas por el adaptador sellado', async () => {
    const { storage, map } = createMemoryStorage();
    const factory = new AuthClientFactory();
    let capturedStorage: StorageLike | null = null;
    let capturedKey = '';

    const svc = new CentralAuthService({
      factory,
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      operationTimeoutMs: 20,
      createClientFn: (_url, _key, opts) => {
        capturedStorage = (opts?.auth?.storage as unknown as StorageLike) ?? null;
        capturedKey = opts?.auth?.storageKey ?? '';
        return makeMockSdkClient({
          auth: { signInWithPassword: vi.fn(() => new Promise(() => undefined)) },
        });
      },
      baseFetch: vi.fn(),
    });

    const res = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(res.ok).toBe(false);
    expect(capturedStorage).not.toBeNull();

    // Intentar escritura tardía y eliminación tardía sobre el adaptador de la época 1
    capturedStorage!.setItem(capturedKey, JSON.stringify({ late: 'must-be-blocked' }));
    expect(map.has(capturedKey)).toBe(false);

    map.set(capturedKey, 'sentinel-untouched');
    capturedStorage!.removeItem(capturedKey);
    expect(map.get(capturedKey)).toBe('sentinel-untouched');

    await svc.waitForPendingRetirement();
  });

  it('[B4R1-UT-04] Evento SIGNED_IN tardío proveniente de época cancelada/retirada es rechazado', async () => {
    const { storage } = createMemoryStorage();
    const factory = new AuthClientFactory();
    const captured: { cb: ((event: string, session: unknown) => void) | null } = { cb: null };

    const svc = new CentralAuthService({
      factory,
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            signInWithPassword: vi.fn(() => new Promise(() => undefined)),
            onAuthStateChange: vi.fn((cb: (event: string, session: unknown) => void) => {
              captured.cb = cb;
              return { data: { subscription: { unsubscribe: vi.fn() } } };
            }),
          },
        }),
      baseFetch: vi.fn(),
    });

    void svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(svc.attachSdkAuthListener()).toBe(true);
    expect(svc.cancelActiveOperation()).toBe(true);
    await svc.waitForPendingRetirement();

    // Emitir SIGNED_IN tardío tanto vía listener como directamente
    captured.cb?.('SIGNED_IN', {
      access_token: 'late_signed_in_tok',
      expires_at: futureExpiresAtSec(),
      user: { id: 'uid-r1-01' },
    });
    const direct = svc.handleSdkAuthEvent('SIGNED_IN', {
      authUserId: 'uid-r1-01',
      epochId: 1,
      sessionInstanceId: 'sess-e1-1',
    });
    expect(direct.accepted).toBe(false);
    expect(direct.reason).toBe('STALE_OR_RETIRED_EPOCH_EVENT');
    expect(svc.getState()).toBe('UNAUTHENTICATED');
    expect(svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
  });

  it('[B4R1-UT-05] Segundo inicio de sesión mientras existe retiro pendiente es rechazado (0 llamadas SDK); tras retiro confirmado se permite nueva época', async () => {
    const { storage } = createMemoryStorage();
    const factory = new AuthClientFactory();
    let releaseRetire!: () => void;
    const slowDispose = new Promise<void>((resolve) => {
      releaseRetire = resolve;
    });
    const signInSpy = vi.fn();

    let callIndex = 0;
    const svc = new CentralAuthService({
      factory,
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => {
        callIndex += 1;
        if (callIndex === 1) {
          return makeMockSdkClient({
            auth: {
              signInWithPassword: vi.fn(() => new Promise(() => undefined)),
              dispose: vi.fn(() => slowDispose),
            },
          });
        }
        return makeMockSdkClient({
          auth: {
            signInWithPassword: signInSpy.mockImplementation(async () => ({
              data: {
                user: { id: 'uid-r1-01', email: 'alumno.r1@example.edu', email_confirmed_at: '2026-12-01Z' },
                session: { access_token: 'fresh_epoch2_tok', expires_at: futureExpiresAtSec() },
              },
              error: null,
            })),
          },
        });
      },
      baseFetch: vi.fn(),
    });

    void svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(svc.cancelActiveOperation()).toBe(true);
    expect(svc.getSnapshot().retirementPending).toBe(true);

    // Mientras el retiro de la época 1 está pendiente, un nuevo signIn debe rechazarse con 0 llamadas al SDK
    const blockedAttempt = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(blockedAttempt.ok).toBe(false);
    if (!blockedAttempt.ok) expect(blockedAttempt.error.code).toBe('AUTH_RETIREMENT_IN_PROGRESS');
    expect(signInSpy).not.toHaveBeenCalled();

    // Confirmar el retiro completo de la época 1 -> ahora se permite crear época 2
    releaseRetire();
    await svc.waitForPendingRetirement();
    expect(svc.getSnapshot().retirementPending).toBe(false);
    expect(factory.getEpochState(1)).toBe('RETIRED');

    const secondAttempt = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(secondAttempt.ok).toBe(true);
    expect(secondAttempt.snapshot.activeEpochId).toBe(2);
    expect(secondAttempt.state).toBe('AUTHENTICATED');
  });

  it('[B4R1-UT-06] Retiro incompleto tras timeout/cancelación activa persistentLock y bloquea operaciones posteriores', async () => {
    const { storage } = createMemoryStorage();
    const factory = new AuthClientFactory();
    const createSpy = vi.fn<CreateClientFn>(() => {
      // Cliente sin stopAutoRefresh ni dispose -> retiro incompleto garantizado
      return {
        auth: {
          signInWithPassword: vi.fn(() => new Promise(() => undefined)),
          getUser: vi.fn(),
          signOut: vi.fn(async () => ({ error: null })),
        },
        getChannels: () => [],
        realtime: { isConnected: () => false },
      } as unknown as SupabaseClient;
    });

    const svc = new CentralAuthService({
      factory,
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      operationTimeoutMs: 20,
      createClientFn: createSpy,
      baseFetch: vi.fn(),
    });

    const timedOut = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(timedOut.ok).toBe(false);
    await svc.waitForPendingRetirement();

    expect(factory.getRetirementBarrierState().blocked).toBe(true);
    expect(factory.getRetirementBarrierState().reason).toBe('INCOMPLETE_RETIREMENT');

    createSpy.mockClear();
    const blockedAfterLock = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(blockedAfterLock.ok).toBe(false);
    if (!blockedAfterLock.ok) expect(blockedAfterLock.error.code).toBe('AUTH_FACTORY_LOCKED');
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('[B4R1-UT-07] Rechazo tardío de la promesa original del SDK tras timeout y tras cancelación no produce unhandled rejections', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    try {
      const { storage } = createMemoryStorage();

      // Caso A: Timeout seguido de rechazo tardío
      let rejectTimeoutOp!: (err: unknown) => void;
      const deferredTimeout = new Promise((_res, rej) => {
        rejectTimeoutOp = rej;
      });
      const svcA = new CentralAuthService({
        factory: new AuthClientFactory(),
        configInput: VALID_SUPABASE_INPUT,
        storage,
        operationTimeoutMs: 15,
        createClientFn: () =>
          makeMockSdkClient({ auth: { signInWithPassword: vi.fn(() => deferredTimeout) } }),
        baseFetch: vi.fn(),
      });
      const resA = await svcA.signInWithPassword({
        email: 'alumno.r1@example.edu',
        password: 'ValidStrongPassword#2026',
      });
      expect(resA.ok).toBe(false);
      rejectTimeoutOp(new Error('late-network-explosion-after-timeout'));
      await svcA.waitForPendingRetirement();

      // Caso B: Cancelación manual seguida de rechazo tardío
      let rejectCancelOp!: (err: unknown) => void;
      const deferredCancel = new Promise((_res, rej) => {
        rejectCancelOp = rej;
      });
      const svcB = new CentralAuthService({
        factory: new AuthClientFactory(),
        configInput: VALID_SUPABASE_INPUT,
        storage,
        createClientFn: () =>
          makeMockSdkClient({ auth: { signInWithPassword: vi.fn(() => deferredCancel) } }),
        baseFetch: vi.fn(),
      });
      const opB = svcB.signInWithPassword({
        email: 'alumno.r1@example.edu',
        password: 'ValidStrongPassword#2026',
      });
      expect(svcB.cancelActiveOperation()).toBe(true);
      rejectCancelOp(new Error('late-network-explosion-after-cancel'));
      await opB;
      await svcB.waitForPendingRetirement();

      await new Promise((r) => setTimeout(r, 25));
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('[B4R1-UT-08] Cancelaciones repetidas son estrictamente idempotentes y no duplican retiros', async () => {
    const { storage } = createMemoryStorage();
    const factory = new AuthClientFactory();
    const stopRefreshSpy = vi.fn(async () => undefined);
    const svc = new CentralAuthService({
      factory,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            signInWithPassword: vi.fn(() => new Promise(() => undefined)),
            stopAutoRefresh: stopRefreshSpy,
          },
        }),
      baseFetch: vi.fn(),
    });

    expect(svc.cancelActiveOperation()).toBe(false); // Sin operación activa

    void svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });

    expect(svc.cancelActiveOperation()).toBe(true);
    expect(svc.cancelActiveOperation()).toBe(false);
    expect(svc.cancelActiveOperation()).toBe(false);

    await svc.waitForPendingRetirement();
    expect(stopRefreshSpy).toHaveBeenCalledTimes(1);
    expect(svc.getState()).toBe('UNAUTHENTICATED');
  });
});

describe('B.4-R1 — B4-A02: Procedimiento común de limpieza restrictiva para sesiones no autorizadas (14 rutas)', () => {
  it('[B4R1-UT-09] getUser() fallido (error y rechazo) ejecuta cierre local, sella/retira época y bloquea permisos', async () => {
    for (const mode of ['error', 'reject'] as const) {
      const { storage } = createMemoryStorage();
      const factory = new AuthClientFactory();
      const signOutSpy = vi.fn(async () => ({ error: null }));
      const svc = new CentralAuthService({
        factory,
        identityResolver: AUTHORIZED_RESOLVER,
        configInput: VALID_SUPABASE_INPUT,
        storage,
        createClientFn: () =>
          makeMockSdkClient({
            auth: {
              getUser:
                mode === 'error'
                  ? vi.fn(async () => ({ data: { user: null }, error: { message: 'invalid jwt' } }))
                  : vi.fn(async () => {
                      throw new Error('network failed to fetch');
                    }),
              signOut: signOutSpy,
            },
          }),
        baseFetch: vi.fn(),
      });

      const res = await svc.signInWithPassword({
        email: 'alumno.r1@example.edu',
        password: 'ValidStrongPassword#2026',
      });
      expect(res.ok).toBe(false);
      expect(signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
      expect(factory.getEpochState(1)).toBe('RETIRED');
      expect(svc.getSnapshot().localCleanupStatus).toBe('CONFIRMED');
      expect(svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
      expect(svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
    }
  });

  it('[B4R1-UT-10] getUser() con timeout ejecuta limpieza restrictiva, cierra localmente y retira la época', async () => {
    const { storage } = createMemoryStorage();
    const factory = new AuthClientFactory();
    const signOutSpy = vi.fn(async () => ({ error: null }));
    const svc = new CentralAuthService({
      factory,
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      operationTimeoutMs: 25,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            getUser: vi.fn(() => new Promise(() => undefined)),
            signOut: signOutSpy,
          },
        }),
      baseFetch: vi.fn(),
    });

    const res = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('AUTH_TIMEOUT');
    expect(svc.getState()).toBe('CONNECTION_ERROR');
    expect(signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
    expect(factory.getEpochState(1)).toBe('RETIRED');
    expect(svc.getSnapshot().localCleanupStatus).toBe('CONFIRMED');
  });

  it('[B4R1-UT-11] Usuario ausente (en signIn con sesión o en getUser) ejecuta limpieza restrictiva y retira época', async () => {
    // Caso A: signIn retorna sesión sin user
    const f1 = new AuthClientFactory();
    const signOut1 = vi.fn(async () => ({ error: null }));
    const svc1 = new CentralAuthService({
      factory: f1,
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            signInWithPassword: vi.fn(async () => ({
              data: { user: null, session: { access_token: 'orphan_tok', expires_at: futureExpiresAtSec() } },
              error: null,
            })),
            signOut: signOut1,
          },
        }),
      baseFetch: vi.fn(),
    });
    const r1 = await svc1.signInWithPassword({ email: 'a@example.edu', password: 'ValidStrongPassword#2026' });
    expect(r1.ok).toBe(false);
    expect(signOut1).toHaveBeenCalledWith({ scope: 'local' });
    expect(f1.getEpochState(1)).toBe('RETIRED');

    // Caso B: getUser retorna user: null
    const f2 = new AuthClientFactory();
    const signOut2 = vi.fn(async () => ({ error: null }));
    const svc2 = new CentralAuthService({
      factory: f2,
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
            signOut: signOut2,
          },
        }),
      baseFetch: vi.fn(),
    });
    const r2 = await svc2.signInWithPassword({ email: 'a@example.edu', password: 'ValidStrongPassword#2026' });
    expect(r2.ok).toBe(false);
    expect(signOut2).toHaveBeenCalledWith({ scope: 'local' });
    expect(f2.getEpochState(1)).toBe('RETIRED');
  });

  it('[B4R1-UT-12] Identidad inconsistente entre signIn y getUser ejecuta limpieza restrictiva y retira época', async () => {
    const factory = new AuthClientFactory();
    const signOutSpy = vi.fn(async () => ({ error: null }));
    const svc = new CentralAuthService({
      factory,
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            getUser: vi.fn(async () => ({
              data: {
                user: { id: 'uid-different-user', email: 'other@example.edu', email_confirmed_at: '2026-12-01Z' },
              },
              error: null,
            })),
            signOut: signOutSpy,
          },
        }),
      baseFetch: vi.fn(),
    });

    const res = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('AUTH_INVALID_CREDENTIALS');
    expect(signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
    expect(factory.getEpochState(1)).toBe('RETIRED');
    expect(svc.getState()).toBe('UNAUTHENTICATED');
  });

  it('[B4R1-UT-13] Correo no verificado cuando existe sesión cierra localmente, retira época y bloquea acceso', async () => {
    const factory = new AuthClientFactory();
    const signOutSpy = vi.fn(async () => ({ error: null }));
    const svc = new CentralAuthService({
      factory,
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            getUser: vi.fn(async () => ({
              data: { user: { id: 'uid-r1-01', email: 'alumno.r1@example.edu', email_confirmed_at: null } },
              error: null,
            })),
            signOut: signOutSpy,
          },
        }),
      baseFetch: vi.fn(),
    });

    const res = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(res.ok).toBe(false);
    expect(svc.getState()).toBe('PENDING_EMAIL_VERIFICATION');
    expect(signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
    expect(factory.getEpochState(1)).toBe('RETIRED');
    expect(svc.getSnapshot().localCleanupStatus).toBe('CONFIRMED');
  });

  it('[B4R1-UT-14] Resolutor académico con excepción ejecuta limpieza restrictiva y retira época', async () => {
    const factory = new AuthClientFactory();
    const signOutSpy = vi.fn(async () => ({ error: null }));
    const svc = new CentralAuthService({
      factory,
      identityResolver: {
        resolveIdentityAndAuthorization: async () => {
          throw new Error('db-resolver-exploded');
        },
      },
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: () => makeMockSdkClient({ auth: { signOut: signOutSpy } }),
      baseFetch: vi.fn(),
    });

    const res = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(res.ok).toBe(false);
    expect(svc.getState()).toBe('CONNECTION_ERROR');
    expect(signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
    expect(factory.getEpochState(1)).toBe('RETIRED');
  });

  it('[B4R1-UT-15] Resolutor académico con timeout ejecuta limpieza restrictiva y retira época', async () => {
    const factory = new AuthClientFactory();
    const signOutSpy = vi.fn(async () => ({ error: null }));
    const svc = new CentralAuthService({
      factory,
      identityResolver: {
        resolveIdentityAndAuthorization: () => new Promise(() => undefined),
      },
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      operationTimeoutMs: 25,
      createClientFn: () => makeMockSdkClient({ auth: { signOut: signOutSpy } }),
      baseFetch: vi.fn(),
    });

    const res = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('AUTH_TIMEOUT');
    expect(svc.getState()).toBe('CONNECTION_ERROR');
    expect(signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
    expect(factory.getEpochState(1)).toBe('RETIRED');
  });

  it('[B4R1-UT-16] Respuesta inválida del resolutor académico ejecuta limpieza restrictiva y rechaza fail-closed', async () => {
    const invalidResponses: unknown[] = [
      null,
      { status: 'UNKNOWN_STATUS' },
      { status: 'AUTHORIZED', role: 'SUPERADMIN_FAKE', academicLink: null },
      { status: 'AUTHORIZED', role: 'ALUMNO', academicLink: { kind: 'STUDENT', academicProfileId: '', displayName: '' } },
    ];
    for (const invalid of invalidResponses) {
      const factory = new AuthClientFactory();
      const signOutSpy = vi.fn(async () => ({ error: null }));
      const svc = new CentralAuthService({
        factory,
        identityResolver: {
          resolveIdentityAndAuthorization: async () => invalid as AuthorizationDecision,
        },
        configInput: VALID_SUPABASE_INPUT,
        storage: createMemoryStorage().storage,
        createClientFn: () => makeMockSdkClient({ auth: { signOut: signOutSpy } }),
        baseFetch: vi.fn(),
      });

      const res = await svc.signInWithPassword({
        email: 'alumno.r1@example.edu',
        password: 'ValidStrongPassword#2026',
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('AUTH_PROVIDER_AMBIGUOUS_RESPONSE');
      expect(signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
      expect(factory.getEpochState(1)).toBe('RETIRED');
      expect(svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    }
  });

  it('[B4R1-UT-17] PENDING_PROFILE_LINK cierra localmente, retira época e impide reutilizar sesión residual', async () => {
    const factory = new AuthClientFactory();
    const signOutSpy = vi.fn(async () => ({ error: null }));
    const svc = new CentralAuthService({
      factory,
      identityResolver: makeResolver({ status: 'PENDING_PROFILE_LINK', reasonCode: 'PROFILE_NOT_LINKED' }),
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: () => makeMockSdkClient({ auth: { signOut: signOutSpy } }),
      baseFetch: vi.fn(),
    });

    const res = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(res.ok).toBe(false);
    expect(svc.getState()).toBe('PENDING_PROFILE_LINK');
    expect(signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
    expect(factory.getEpochState(1)).toBe('RETIRED');

    // Intentar reactivar sesión residual vía evento SDK -> rechazado
    const replay = svc.handleSdkAuthEvent('SIGNED_IN', {
      authUserId: 'uid-r1-01',
      epochId: 1,
      sessionInstanceId: res.operation.sessionInstanceId,
    });
    expect(replay.accepted).toBe(false);
    expect(svc.getState()).toBe('PENDING_PROFILE_LINK');
  });

  it('[B4R1-UT-18] DISABLED cierra localmente, retira época y mantiene estado restrictivo', async () => {
    const factory = new AuthClientFactory();
    const signOutSpy = vi.fn(async () => ({ error: null }));
    const svc = new CentralAuthService({
      factory,
      identityResolver: makeResolver({ status: 'DISABLED', reasonCode: 'ACCOUNT_DISABLED' }),
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: () => makeMockSdkClient({ auth: { signOut: signOutSpy } }),
      baseFetch: vi.fn(),
    });

    const res = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(res.ok).toBe(false);
    expect(svc.getState()).toBe('DISABLED');
    expect(signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
    expect(factory.getEpochState(1)).toBe('RETIRED');
  });

  it('[B4R1-UT-19] UNAUTHORIZED_ROLE cierra localmente, retira época y niega acceso', async () => {
    const factory = new AuthClientFactory();
    const signOutSpy = vi.fn(async () => ({ error: null }));
    const svc = new CentralAuthService({
      factory,
      identityResolver: makeResolver({ status: 'UNAUTHORIZED_ROLE', reasonCode: 'ROLE_NOT_AUTHORIZED' }),
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: () => makeMockSdkClient({ auth: { signOut: signOutSpy } }),
      baseFetch: vi.fn(),
    });

    const res = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('AUTH_ROLE_NOT_AUTHORIZED');
    expect(signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
    expect(factory.getEpochState(1)).toBe('RETIRED');
  });

  it('[B4R1-UT-20] CONNECTION_ERROR del resolutor ejecuta limpieza restrictiva (corrige fuga B.4) y retira época', async () => {
    const factory = new AuthClientFactory();
    const signOutSpy = vi.fn(async () => ({ error: null }));
    const svc = new CentralAuthService({
      factory,
      identityResolver: makeResolver({
        status: 'CONNECTION_ERROR',
        reasonCode: 'AUTHORIZATION_CHECK_NETWORK_ERROR',
      }),
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: () => makeMockSdkClient({ auth: { signOut: signOutSpy } }),
      baseFetch: vi.fn(),
    });

    const res = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(res.ok).toBe(false);
    expect(svc.getState()).toBe('CONNECTION_ERROR');
    expect(signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
    expect(factory.getEpochState(1)).toBe('RETIRED');
    expect(svc.getSnapshot().localCleanupStatus).toBe('CONFIRMED');
  });

  it('[B4R1-UT-21] Fallo de almacenamiento durante la operación clasifica limpieza como FAILED, sella y retira época', async () => {
    const map = new Map<string, string>();
    let failWrites = false;
    const flakyStorage: StorageLike = {
      getItem: (k) => (map.has(k) ? map.get(k)! : null),
      setItem: (k, v) => {
        if (failWrites) throw new Error('QuotaExceededError');
        map.set(k, v);
      },
      removeItem: (k) => {
        map.delete(k);
      },
    };
    const factory = new AuthClientFactory();
    let capturedAdapter: StorageLike | null = null;
    let capturedKey = '';

    const svc = new CentralAuthService({
      factory,
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage: flakyStorage,
      createClientFn: (_u, _k, opts) => {
        capturedAdapter = (opts?.auth?.storage as unknown as StorageLike) ?? null;
        capturedKey = opts?.auth?.storageKey ?? '';
        return makeMockSdkClient({
          auth: {
            signInWithPassword: vi.fn(async () => {
              failWrites = true;
              capturedAdapter?.setItem(capturedKey, 'trigger-write-failure');
              return {
                data: {
                  user: { id: 'uid-r1-01', email: 'alumno.r1@example.edu', email_confirmed_at: '2026-12-01Z' },
                  session: { access_token: 'tok_storage_fail', expires_at: futureExpiresAtSec() },
                },
                error: null,
              };
            }),
          },
        });
      },
      baseFetch: vi.fn(),
    });

    const res = await svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('AUTH_STORAGE_UNHEALTHY');
    expect(svc.getState()).toBe('CONNECTION_ERROR');
    expect(svc.getSnapshot().localCleanupStatus).toBe('FAILED');
    expect(svc.getSnapshot().localCleanupUnconfirmed).toBe(true);
    expect(factory.getEpochState(1)).toBe('RETIRED');
  });

  it('[B4R1-UT-22] Cancelación posterior a la emisión de sesión (durante getUser) sella/retira época y marca limpieza incierta', async () => {
    const factory = new AuthClientFactory();
    let releaseGetUser!: (v: unknown) => void;
    const deferredGetUser = new Promise((r) => {
      releaseGetUser = r;
    });
    let getUserEntered!: () => void;
    const onGetUserEntered = new Promise<void>((r) => {
      getUserEntered = r;
    });

    const svc = new CentralAuthService({
      factory,
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            getUser: vi.fn(() => {
              getUserEntered();
              return deferredGetUser;
            }),
          },
        }),
      baseFetch: vi.fn(),
    });

    const op = svc.signInWithPassword({
      email: 'alumno.r1@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    await onGetUserEntered;

    // La sesión ya fue emitida por signInWithPassword; ahora cancelamos manualmente
    expect(svc.cancelActiveOperation()).toBe(true);
    expect(svc.getSnapshot().localCleanupStatus).toBe('UNKNOWN');
    expect(svc.getSnapshot().localCleanupUnconfirmed).toBe(true);
    expect(factory.isEpochOperational(1)).toBe(false);

    releaseGetUser({
      data: { user: { id: 'uid-r1-01', email: 'alumno.r1@example.edu', email_confirmed_at: '2026-12-01Z' } },
      error: null,
    });
    const res = await op;
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('AUTH_STALE_RESPONSE');
    await svc.waitForPendingRetirement();
    expect(factory.getEpochState(1)).toBe('RETIRED');
  });
});

describe('B.4-R1 — B4-A03: Matriz explícita de precondiciones de operaciones frente a los 12 estados', () => {
  it('[B4R1-UT-23] Conserva exactamente los 12 estados aprobados y alinea OPERATION_ALLOWED_STATES sin ampliar transiciones', () => {
    expect(ALL_AUTH_LIFECYCLE_STATES).toHaveLength(12);
    expect((ALL_AUTH_LIFECYCLE_STATES as readonly string[]).includes('REFRESHING')).toBe(false);

    // Todo estado permitido para signInWithPassword debe permitir transición a SIGNING_IN en la máquina de estados
    for (const st of OPERATION_ALLOWED_STATES.signInWithPassword) {
      expect(ALLOWED_STATE_TRANSITIONS[st].has('SIGNING_IN')).toBe(true);
    }
    // Todo estado permitido para signUp debe permitir transición a PENDING_EMAIL_VERIFICATION y PENDING_PROFILE_LINK
    for (const st of OPERATION_ALLOWED_STATES.signUp) {
      expect(ALLOWED_STATE_TRANSITIONS[st].has('PENDING_EMAIL_VERIFICATION')).toBe(true);
      expect(ALLOWED_STATE_TRANSITIONS[st].has('PENDING_PROFILE_LINK')).toBe(true);
    }
  });

  async function buildServiceInState(
    targetState: AuthLifecycleState,
    sdkSignInSpy: ReturnType<typeof vi.fn>,
    sdkSignUpSpy: ReturnType<typeof vi.fn>,
    createClientSpy: ReturnType<typeof vi.fn<(u: string, k: string, o?: unknown) => void>>
  ): Promise<CentralAuthService> {
    const storage = createMemoryStorage().storage;
    if (targetState === 'CONFIG_ERROR') {
      return new CentralAuthService({
        factory: new AuthClientFactory(),
        configInput: { ...VALID_SUPABASE_INPUT, rawMode: 'BROKEN_MODE' },
        frontendOrigin: VALID_FRONTEND_ORIGIN,
        storage,
        createClientFn: createClientSpy as unknown as CreateClientFn,
      });
    }

    const svc = new CentralAuthService({
      factory: new AuthClientFactory(),
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      frontendOrigin: VALID_FRONTEND_ORIGIN,
      storage,
      createClientFn: ((u: string, k: string, o?: unknown) => {
        createClientSpy(u, k, o);
        return makeMockSdkClient({
          auth: {
            signInWithPassword: sdkSignInSpy,
            signUp: sdkSignUpSpy,
          },
        });
      }) as unknown as CreateClientFn,
      baseFetch: vi.fn(),
    });

    if (targetState === 'UNAUTHENTICATED') {
      return svc;
    }
    if (targetState === 'AUTHENTICATED') {
      sdkSignInSpy.mockImplementationOnce(async () => ({
        data: {
          user: { id: 'uid-r1-01', email: 'alumno.r1@example.edu', email_confirmed_at: '2026-12-01Z' },
          session: { access_token: 'tok_init', expires_at: futureExpiresAtSec() },
        },
        error: null,
      }));
      const r = await svc.signInWithPassword({
        email: 'alumno.r1@example.edu',
        password: 'ValidStrongPassword#2026',
      });
      expect(r.ok).toBe(true);
    } else if (targetState === 'DISABLED') {
      svc.handleCriticalSecurityEvent('ACCOUNT_DISABLED');
    } else if (targetState === 'SESSION_EXPIRED') {
      svc.handleCriticalSecurityEvent('SESSION_EXPIRED');
    } else if (targetState === 'PASSWORD_RECOVERY_REQUIRED') {
      svc.handleCriticalSecurityEvent('PASSWORD_RECOVERY_REQUIRED');
    } else if (targetState === 'SIGNING_OUT') {
      svc.handleCriticalSecurityEvent('FORCE_SIGN_OUT');
    } else if (targetState === 'CONNECTION_ERROR') {
      svc.handleCriticalSecurityEvent('FACTORY_LOCKED');
    } else if (targetState === 'SIGNING_IN') {
      sdkSignInSpy.mockImplementationOnce(() => new Promise(() => undefined));
      void svc.signInWithPassword({
        email: 'alumno.r1@example.edu',
        password: 'ValidStrongPassword#2026',
      });
      await Promise.resolve();
      await Promise.resolve();
    } else if (targetState === 'PENDING_EMAIL_VERIFICATION') {
      sdkSignUpSpy.mockImplementationOnce(async () => ({
        data: {
          user: { id: 'uid-pend', email: 'p@example.edu', identities: [{ id: 'i1' }] },
          session: null,
        },
        error: null,
      }));
      await svc.signUp({ email: 'p@example.edu', password: 'ValidStrongPassword#2026' });
    } else if (targetState === 'PENDING_PROFILE_LINK') {
      sdkSignUpSpy.mockImplementationOnce(async () => ({
        data: {
          user: { id: 'uid-link', email: 'l@example.edu', email_confirmed_at: '2026-12-01Z', identities: [{ id: 'i1' }] },
          session: { access_token: 'tok_link' },
        },
        error: null,
      }));
      await svc.signUp({ email: 'l@example.edu', password: 'ValidStrongPassword#2026' });
    } else if (targetState === 'HYDRATING') {
      // Estado HYDRATING evaluado directamente mediante isOperationAllowedInState y transición controlada
      const svcHyd = new CentralAuthService({
        factory: new AuthClientFactory(),
        configInput: VALID_SUPABASE_INPUT,
        frontendOrigin: VALID_FRONTEND_ORIGIN,
        storage,
        createClientFn: createClientSpy as unknown as CreateClientFn,
      });
      // Forzar transición interna legítima UNAUTHENTICATED -> HYDRATING solo para probar matriz de precondiciones
      (svcHyd as unknown as { applyTransition: (p: { nextState: AuthLifecycleState }) => boolean }).applyTransition({
        nextState: 'HYDRATING',
      });
      sdkSignInSpy.mockClear();
      sdkSignUpSpy.mockClear();
      createClientSpy.mockClear();
      return svcHyd;
    }

    sdkSignInSpy.mockClear();
    sdkSignUpSpy.mockClear();
    createClientSpy.mockClear();
    return svc;
  }

  const DISALLOWED_SIGNIN_STATES: AuthLifecycleState[] = ALL_AUTH_LIFECYCLE_STATES.filter(
    (s) => !isOperationAllowedInState('signInWithPassword', s)
  );
  const DISALLOWED_SIGNUP_STATES: AuthLifecycleState[] = ALL_AUTH_LIFECYCLE_STATES.filter(
    (s) => !isOperationAllowedInState('signUp', s)
  );

  it.each(DISALLOWED_SIGNIN_STATES)(
    '[B4R1-UT-24a] signInWithPassword() rechazado en estado %s con 0 llamadas al SDK y 0 mutaciones',
    async (state) => {
      const signInSpy = vi.fn();
      const signUpSpy = vi.fn();
      const createClientSpy = vi.fn<(u: string, k: string, o?: unknown) => void>();
      const svc = await buildServiceInState(state, signInSpy, signUpSpy, createClientSpy);
      expect(svc.getState()).toBe(state);
      const before = svc.getSnapshot();

      const res = await svc.signInWithPassword({
        email: 'alumno.r1@example.edu',
        password: 'ValidStrongPassword#2026',
      });
      expect(res.ok).toBe(false);
      expect(signInSpy).not.toHaveBeenCalled();
      expect(createClientSpy).not.toHaveBeenCalled();
      expect(svc.getState()).toBe(state);
      expect(svc.getSnapshot().permissions).toEqual(before.permissions);
    }
  );

  it.each(DISALLOWED_SIGNUP_STATES)(
    '[B4R1-UT-24b] signUp() rechazado en estado %s con 0 llamadas al SDK y 0 mutaciones',
    async (state) => {
      const signInSpy = vi.fn();
      const signUpSpy = vi.fn();
      const createClientSpy = vi.fn<(u: string, k: string, o?: unknown) => void>();
      const svc = await buildServiceInState(state, signInSpy, signUpSpy, createClientSpy);
      expect(svc.getState()).toBe(state);
      const before = svc.getSnapshot();

      const res = await svc.signUp({
        email: 'nuevo.r1@example.edu',
        password: 'ValidStrongPassword#2026',
      });
      expect(res.ok).toBe(false);
      expect(signUpSpy).not.toHaveBeenCalled();
      expect(createClientSpy).not.toHaveBeenCalled();
      expect(svc.getState()).toBe(state);
      expect(svc.getSnapshot().permissions).toEqual(before.permissions);
    }
  );

  it('[B4R1-UT-25] updateTokenRefreshStatus, updateRoleValidationStatus y attachSdkAuthListener respetan sus precondiciones sin efectos secundarios', async () => {
    const nonAuthStates = ALL_AUTH_LIFECYCLE_STATES.filter((s) => s !== 'AUTHENTICATED');
    for (const st of nonAuthStates) {
      expect(isOperationAllowedInState('updateTokenRefreshStatus', st)).toBe(false);
      expect(isOperationAllowedInState('updateRoleValidationStatus', st)).toBe(false);
    }
    expect(isOperationAllowedInState('attachSdkAuthListener', 'CONFIG_ERROR')).toBe(false);

    const svc = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
    });
    // En UNAUTHENTICATED, updateTokenRefreshStatus y updateRoleValidationStatus son no-op
    svc.updateTokenRefreshStatus('RETRYABLE_ERROR');
    svc.updateRoleValidationStatus('STALE_EXPIRED_WINDOW');
    expect(svc.getSnapshot().tokenRefreshStatus).toBe('IDLE');
    expect(svc.getSnapshot().roleValidationStatus).toBe('FRESH');

    const svcErr = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: { ...VALID_SUPABASE_INPUT, rawMode: 'INVALID' },
      storage: createMemoryStorage().storage,
    });
    expect(svcErr.attachSdkAuthListener()).toBe(false);
  });
});
