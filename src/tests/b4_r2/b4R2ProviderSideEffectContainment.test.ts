import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthConfigInput, StorageLike } from '../../layer2_business/auth/authContracts';
import type { IdentityAuthorizationResolver } from '../../layer2_business/auth/authStateContracts';
import { CentralAuthService } from '../../layer2_business/auth/centralAuthService';
import { AuthClientFactory, type CreateClientFn } from '../../layer3_data/auth/authClientFactory';

const VALID_SUPABASE_INPUT: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'http://127.0.0.1:54321',
  rawSupabaseKey: 'sb_publishable_synthetic_b4r2_key_001',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

const VALID_FRONTEND_ORIGIN = 'http://127.0.0.1:5173';

function futureExpiresAtSec(offsetSec = 3600): number {
  return Math.floor(Date.now() / 1000) + offsetSec;
}

const AUTHORIZED_RESOLVER: IdentityAuthorizationResolver = {
  resolveIdentityAndAuthorization: async () => ({
    status: 'AUTHORIZED',
    role: 'ALUMNO',
    academicLink: {
      kind: 'STUDENT',
      academicProfileId: 'alu-r2-01',
      studentId: 'stu-r2-01',
      academicIdentifier: '2026609001',
      displayName: 'Alumno Regresión R2',
    },
    validatedAtMs: Date.now(),
  }),
};

function makeInstrumentedStorage() {
  const map = new Map<string, string>();
  const writes: string[] = [];
  const removals: string[] = [];
  const storage: StorageLike = {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      writes.push(k);
      map.set(k, v);
    },
    removeItem: (k) => {
      removals.push(k);
      map.delete(k);
    },
  };
  return { map, writes, removals, storage };
}

interface InstrumentedFixtureOptions {
  readonly signInImpl?: (adapter: StorageLike, key: string) => Promise<unknown>;
  readonly signUpImpl?: (adapter: StorageLike, key: string) => Promise<unknown>;
  readonly getUserImpl?: () => Promise<unknown>;
  readonly signOutImpl?: (adapter: StorageLike, key: string) => Promise<unknown>;
  readonly stopAutoRefreshImpl?: () => Promise<void>;
  readonly disposeImpl?: () => Promise<void>;
  readonly omitTeardownApis?: boolean;
  readonly identityResolver?: IdentityAuthorizationResolver;
  readonly frontendOrigin?: string;
}

function createFixture(opts: InstrumentedFixtureOptions = {}) {
  const inst = makeInstrumentedStorage();
  const factory = new AuthClientFactory();
  const adaptersByEpoch = new Map<number, StorageLike>();
  let capturedKey = '';
  let epochSeq = 0;

  const signInSpy = vi.fn();
  const signUpSpy = vi.fn();
  const signOutSpy = vi.fn();
  const stopAutoRefreshSpy = vi.fn(opts.stopAutoRefreshImpl ?? (async () => undefined));
  const disposeSpy = vi.fn(opts.disposeImpl ?? (async () => undefined));
  const listenersByEpoch = new Map<number, (event: string, session: unknown) => void>();

  const createClientSpy = vi.fn<CreateClientFn>((_u, _k, clientOpts) => {
    epochSeq += 1;
    const thisEpoch = epochSeq;
    const adapter = clientOpts?.auth?.storage as unknown as StorageLike;
    capturedKey = clientOpts?.auth?.storageKey ?? '';
    adaptersByEpoch.set(thisEpoch, adapter);

    const baseAuth: Record<string, unknown> = {
      signInWithPassword: vi.fn((creds: unknown) => {
        signInSpy(creds);
        if (opts.signInImpl) return opts.signInImpl(adapter, capturedKey);
        return Promise.resolve({
          data: {
            user: { id: 'uid-r2-01', email: 'alumno.r2@example.edu', email_confirmed_at: '2026-12-01Z' },
            session: { access_token: 'tok_r2_valid', expires_at: futureExpiresAtSec() },
          },
          error: null,
        });
      }),
      signUp: vi.fn((params: unknown) => {
        signUpSpy(params);
        if (opts.signUpImpl) return opts.signUpImpl(adapter, capturedKey);
        return Promise.resolve({
          data: {
            user: { id: 'uid-r2-new', email: 'nuevo.r2@example.edu', identities: [{ id: 'id-r2' }] },
            session: null,
          },
          error: null,
        });
      }),
      getUser: vi.fn(
        opts.getUserImpl ??
          (async () => ({
            data: {
              user: { id: 'uid-r2-01', email: 'alumno.r2@example.edu', email_confirmed_at: '2026-12-01Z' },
            },
            error: null,
          }))
      ),
      signOut: vi.fn((arg: unknown) => {
        signOutSpy(arg);
        if (opts.signOutImpl) return opts.signOutImpl(adapter, capturedKey);
        adapter.removeItem(capturedKey);
        return Promise.resolve({ error: null });
      }),
      onAuthStateChange: vi.fn((cb: (event: string, session: unknown) => void) => {
        listenersByEpoch.set(thisEpoch, cb);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
    };

    if (!opts.omitTeardownApis) {
      baseAuth.stopAutoRefresh = stopAutoRefreshSpy;
      baseAuth.dispose = disposeSpy;
    }

    return {
      auth: baseAuth,
      getChannels: vi.fn(() => []),
      removeAllChannels: vi.fn(async () => []),
      realtime: {
        getChannels: vi.fn(() => []),
        isConnected: vi.fn(() => false),
        disconnect: vi.fn(async () => 'ok' as const),
      },
    } as unknown as SupabaseClient;
  });

  const svc = new CentralAuthService({
    factory,
    identityResolver: opts.identityResolver,
    configInput: VALID_SUPABASE_INPUT,
    frontendOrigin: opts.frontendOrigin ?? VALID_FRONTEND_ORIGIN,
    storage: inst.storage,
    createClientFn: createClientSpy,
    baseFetch: vi.fn(),
  });

  return {
    svc,
    factory,
    inst,
    adaptersByEpoch,
    getCapturedKey: () => capturedKey,
    signInSpy,
    signUpSpy,
    signOutSpy,
    stopAutoRefreshSpy,
    disposeSpy,
    createClientSpy,
    listenersByEpoch,
  };
}

describe('B.4-R2 — Contención de efectos secundarios inciertos del proveedor (OBS-B4R1-01)', () => {
  it('[B4R2-UT-01] Inicio de sesión con excepción posterior a escritura de almacenamiento limpia, sella y retira la época 1', async () => {
    const fx = createFixture({
      identityResolver: AUTHORIZED_RESOLVER,
      signInImpl: async (adapter, key) => {
        adapter.setItem(key, JSON.stringify({ residual: 'written-before-throw' }));
        throw new Error('network failed to fetch after storage write');
      },
    });

    const res = await fx.svc.signInWithPassword({
      email: 'alumno.r2@example.edu',
      password: 'ValidStrongPassword#2026',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('AUTH_CONNECTION_ERROR');
    expect(fx.svc.getState()).toBe('CONNECTION_ERROR');
    expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(fx.svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
    expect(fx.signInSpy).toHaveBeenCalledTimes(1);
    expect(fx.signOutSpy).toHaveBeenCalledTimes(1);
    expect(fx.signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
    expect(fx.inst.map.has(fx.getCapturedKey())).toBe(false);
    expect(fx.factory.getEpochState(1)).toBe('RETIRED');
    expect(fx.factory.isEpochOperational(1)).toBe(false);
    expect(fx.svc.getLastRetirementResult()?.finalState).toBe('RETIRED');
    expect(fx.factory.getRetirementBarrierState().blocked).toBe(false);
  });

  it('[B4R2-UT-02] Inicio de sesión con respuesta de error posterior a escritura limpia, sella y retira la época 1', async () => {
    const fx = createFixture({
      identityResolver: AUTHORIZED_RESOLVER,
      signInImpl: async (adapter, key) => {
        adapter.setItem(key, JSON.stringify({ residual: 'written-before-error' }));
        return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
      },
    });

    const res = await fx.svc.signInWithPassword({
      email: 'alumno.r2@example.edu',
      password: 'ValidStrongPassword#2026',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('AUTH_INVALID_CREDENTIALS');
    expect(fx.svc.getState()).toBe('UNAUTHENTICATED');
    expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(fx.svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
    expect(fx.signOutSpy).toHaveBeenCalledTimes(1);
    expect(fx.signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
    expect(fx.inst.map.has(fx.getCapturedKey())).toBe(false);
    expect(fx.factory.getEpochState(1)).toBe('RETIRED');
    expect(fx.factory.getRetirementBarrierState().blocked).toBe(false);
  });

  it('[B4R2-UT-03] Inicio de sesión con sesión anómala o token inválido posterior a escritura limpia, sella y retira la época 1', async () => {
    const fx = createFixture({
      identityResolver: AUTHORIZED_RESOLVER,
      signInImpl: async (adapter, key) => {
        adapter.setItem(key, JSON.stringify({ residual: 'written-before-blank-token' }));
        return { data: { user: { id: 'uid-r2-01' }, session: { access_token: '   ' } }, error: null };
      },
    });

    const res = await fx.svc.signInWithPassword({
      email: 'alumno.r2@example.edu',
      password: 'ValidStrongPassword#2026',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('AUTH_PROVIDER_AMBIGUOUS_RESPONSE');
    expect(fx.svc.getState()).toBe('UNAUTHENTICATED');
    expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(fx.signOutSpy).toHaveBeenCalledTimes(1);
    expect(fx.inst.map.has(fx.getCapturedKey())).toBe(false);
    expect(fx.factory.getEpochState(1)).toBe('RETIRED');
  });

  it.each([
    { label: 'undefined', payload: undefined },
    { label: 'null', payload: null },
    { label: 'cadena primitiva', payload: 'corrupted-response' },
    { label: 'objeto vacío {} sin data ni error', payload: {} },
    { label: 'objeto con data primitivo', payload: { data: 'invalid-data', error: null } },
  ])(
    '[B4R2-UT-04] Inicio de sesión con respuesta estructuralmente inválida ($label) tras escritura limpia y retira época 1',
    async ({ payload }) => {
      const fx = createFixture({
        identityResolver: AUTHORIZED_RESOLVER,
        signInImpl: async (adapter, key) => {
          adapter.setItem(key, JSON.stringify({ residual: 'written-before-malformed' }));
          return payload;
        },
      });

      const res = await fx.svc.signInWithPassword({
        email: 'alumno.r2@example.edu',
        password: 'ValidStrongPassword#2026',
      });

      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('AUTH_PROVIDER_AMBIGUOUS_RESPONSE');
      expect(fx.svc.getState()).toBe('UNAUTHENTICATED');
      expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
      expect(fx.signOutSpy).toHaveBeenCalledTimes(1);
      expect(fx.inst.map.has(fx.getCapturedKey())).toBe(false);
      expect(fx.factory.getEpochState(1)).toBe('RETIRED');
    }
  );

  it('[B4R2-UT-05] Registro con excepción posterior a escritura de almacenamiento limpia, sella y retira la época 1', async () => {
    const fx = createFixture({
      signUpImpl: async (adapter, key) => {
        adapter.setItem(key, JSON.stringify({ residual: 'signup-before-throw' }));
        throw new Error('network failed to fetch on signUp');
      },
    });

    const res = await fx.svc.signUp({
      email: 'nuevo.r2@example.edu',
      password: 'ValidStrongPassword#2026',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('AUTH_CONNECTION_ERROR');
    expect(fx.svc.getState()).toBe('CONNECTION_ERROR');
    expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(fx.signUpSpy).toHaveBeenCalledTimes(1);
    expect(fx.signOutSpy).toHaveBeenCalledTimes(1);
    expect(fx.inst.map.has(fx.getCapturedKey())).toBe(false);
    expect(fx.factory.getEpochState(1)).toBe('RETIRED');
  });

  it('[B4R2-UT-06] Registro con respuesta de error posterior a escritura limpia, sella y retira la época 1', async () => {
    const fx = createFixture({
      signUpImpl: async (adapter, key) => {
        adapter.setItem(key, JSON.stringify({ residual: 'signup-before-error' }));
        return { data: { user: null, session: null }, error: { message: 'User already registered' } };
      },
    });

    const res = await fx.svc.signUp({
      email: 'nuevo.r2@example.edu',
      password: 'ValidStrongPassword#2026',
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('AUTH_REGISTRATION_REJECTED');
    expect(fx.svc.getState()).toBe('UNAUTHENTICATED');
    expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(fx.signOutSpy).toHaveBeenCalledTimes(1);
    expect(fx.inst.map.has(fx.getCapturedKey())).toBe(false);
    expect(fx.factory.getEpochState(1)).toBe('RETIRED');
  });

  it('[B4R2-UT-07] Registro con sesión anómala, respuesta estructuralmente inválida o identities vacías tras escritura limpia y retira época 1', async () => {
    const anomalousPayloads: unknown[] = [
      {
        data: {
          user: { id: 'uid-su', email: 'su@example.edu', identities: [{ id: '1' }] },
          session: { access_token: '' },
        },
        error: null,
      },
      {
        data: { user: { id: 'uid-obf', identities: [] }, session: null },
        error: null,
      },
      null,
    ];

    for (const payload of anomalousPayloads) {
      const fx = createFixture({
        signUpImpl: async (adapter, key) => {
          adapter.setItem(key, JSON.stringify({ residual: 'signup-anomalous' }));
          return payload;
        },
      });
      const res = await fx.svc.signUp({
        email: 'su@example.edu',
        password: 'ValidStrongPassword#2026',
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('AUTH_PROVIDER_AMBIGUOUS_RESPONSE');
      expect(fx.svc.getState()).toBe('UNAUTHENTICATED');
      expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
      expect(fx.signOutSpy).toHaveBeenCalledTimes(1);
      expect(fx.inst.map.has(fx.getCapturedKey())).toBe(false);
      expect(fx.factory.getEpochState(1)).toBe('RETIRED');
    }
  });

  it('[B4R2-UT-08] Registro legítimo pendiente de verificación de correo (session: null) preserva PENDING_EMAIL_VERIFICATION sin limpieza innecesaria', async () => {
    const fx = createFixture({
      signUpImpl: async () => ({
        data: {
          user: { id: 'uid-legit-signup', email: 'legit@example.edu', identities: [{ id: 'id-legit' }] },
          session: null,
        },
        error: null,
      }),
    });

    const res = await fx.svc.signUp({
      email: 'legit@example.edu',
      password: 'ValidStrongPassword#2026',
    });

    expect(res.ok).toBe(true);
    expect(res.state).toBe('PENDING_EMAIL_VERIFICATION');
    expect(res.snapshot.permissions.academicReadAllowed).toBe(false);
    expect(res.snapshot.permissions.mutationsAllowed).toBe(false);
    expect(res.snapshot.localCleanupStatus).toBe('NOT_ATTEMPTED');
    expect(res.snapshot.localCleanupUnconfirmed).toBe(false);
    expect(fx.signUpSpy).toHaveBeenCalledTimes(1);
    expect(fx.signOutSpy).not.toHaveBeenCalled();
    expect(fx.factory.getEpochState(1)).toBe('ACTIVE');
  });

  it('[B4R2-UT-09] Rechaza escrituras, eliminaciones y eventos SDK tardíos después de la limpieza y sellado de época 1', async () => {
    const fx = createFixture({
      identityResolver: AUTHORIZED_RESOLVER,
      signInImpl: async (adapter, key) => {
        adapter.setItem(key, JSON.stringify({ residual: 'before-error' }));
        return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
      },
    });

    await fx.svc.signInWithPassword({
      email: 'alumno.r2@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(fx.factory.getEpochState(1)).toBe('RETIRED');

    // Escritura tardía sobre adaptador sellado de época 1 -> bloqueada
    const epoch1Adapter = fx.adaptersByEpoch.get(1)!;
    const key = fx.getCapturedKey();
    epoch1Adapter.setItem(key, JSON.stringify({ late: 'should-not-persist' }));
    expect(fx.inst.map.has(key)).toBe(false);

    // Eliminación tardía sobre adaptador sellado de época 1 -> bloqueada
    fx.inst.map.set(key, 'untouched-sentinel');
    epoch1Adapter.removeItem(key);
    expect(fx.inst.map.get(key)).toBe('untouched-sentinel');

    // Eventos SDK tardíos de época 1 -> rechazados
    const lateSignIn = fx.svc.handleSdkAuthEvent('SIGNED_IN', {
      authUserId: 'uid-r2-01',
      epochId: 1,
      sessionInstanceId: 'sess-e1-1',
    });
    const lateRefresh = fx.svc.handleSdkAuthEvent('TOKEN_REFRESHED', {
      authUserId: 'uid-r2-01',
      epochId: 1,
      sessionInstanceId: 'sess-e1-1',
      expiresAtMs: Date.now() + 3_600_000,
      source: 'EXPLICIT_VERIFIED',
    });
    expect(lateSignIn.accepted).toBe(false);
    expect(lateSignIn.reason).toBe('STALE_OR_RETIRED_EPOCH_EVENT');
    expect(lateRefresh.accepted).toBe(false);
    expect(lateRefresh.reason).toBe('STALE_OR_RETIRED_EPOCH_EVENT');
    expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
  });

  it('[B4R2-UT-10] Retiro incompleto tras error del proveedor arma persistentLock y bloquea operaciones posteriores con 0 llamadas al SDK', async () => {
    const fx = createFixture({
      identityResolver: AUTHORIZED_RESOLVER,
      omitTeardownApis: true,
      signInImpl: async (adapter, key) => {
        adapter.setItem(key, JSON.stringify({ residual: 'before-error-no-teardown' }));
        return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
      },
    });

    const first = await fx.svc.signInWithPassword({
      email: 'alumno.r2@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.error.code).toBe('AUTH_RETIREMENT_INCOMPLETE');
    expect(fx.svc.getLastRetirementResult()?.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(fx.factory.getRetirementBarrierState().blocked).toBe(true);
    expect(fx.factory.getRetirementBarrierState().reason).toBe('INCOMPLETE_RETIREMENT');

    fx.signInSpy.mockClear();
    fx.createClientSpy.mockClear();
    const second = await fx.svc.signInWithPassword({
      email: 'alumno.r2@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.code).toBe('AUTH_FACTORY_LOCKED');
    expect(fx.signInSpy).not.toHaveBeenCalled();
    expect(fx.createClientSpy).not.toHaveBeenCalled();
  });

  it('[B4R2-UT-11] Segundo intento durante un retiro pendiente tras error del proveedor es rechazado con 0 llamadas al SDK', async () => {
    let releaseDispose!: () => void;
    const slowDispose = new Promise<void>((r) => {
      releaseDispose = r;
    });
    let disposeEntered!: () => void;
    const onDisposeEntered = new Promise<void>((r) => {
      disposeEntered = r;
    });

    const fx = createFixture({
      identityResolver: AUTHORIZED_RESOLVER,
      signInImpl: async (adapter, key) => {
        adapter.setItem(key, JSON.stringify({ residual: 'pending-retire' }));
        return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
      },
      disposeImpl: () => {
        disposeEntered();
        return slowDispose;
      },
    });

    const firstOp = fx.svc.signInWithPassword({
      email: 'alumno.r2@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    await onDisposeEntered;

    fx.signInSpy.mockClear();
    fx.createClientSpy.mockClear();
    const concurrentAttempt = await fx.svc.signInWithPassword({
      email: 'alumno.r2@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(concurrentAttempt.ok).toBe(false);
    if (!concurrentAttempt.ok) expect(concurrentAttempt.error.code).toBe('AUTH_RETIREMENT_IN_PROGRESS');
    expect(fx.signInSpy).not.toHaveBeenCalled();
    expect(fx.createClientSpy).not.toHaveBeenCalled();

    const concurrentSignUp = await fx.svc.signUp({
      email: 'nuevo.r2@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(concurrentSignUp.ok).toBe(false);
    if (!concurrentSignUp.ok) expect(concurrentSignUp.error.code).toBe('AUTH_RETIREMENT_IN_PROGRESS');
    expect(fx.signUpSpy).not.toHaveBeenCalled();

    releaseDispose();
    await firstOp;
    expect(fx.factory.getEpochState(1)).toBe('RETIRED');
  });

  it('[B4R2-UT-12] Nuevo intento explícito después de retiro confirmado tras error de credenciales crea época 2 limpia y tiene éxito', async () => {
    let attempt = 0;
    const fx = createFixture({
      identityResolver: AUTHORIZED_RESOLVER,
      signInImpl: async (adapter, key) => {
        attempt += 1;
        if (attempt === 1) {
          adapter.setItem(key, JSON.stringify({ residual: 'bad-creds-attempt-1' }));
          return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
        }
        return {
          data: {
            user: { id: 'uid-r2-01', email: 'alumno.r2@example.edu', email_confirmed_at: '2026-12-01Z' },
            session: { access_token: 'tok_epoch2_clean', expires_at: futureExpiresAtSec() },
          },
          error: null,
        };
      },
    });

    const first = await fx.svc.signInWithPassword({
      email: 'alumno.r2@example.edu',
      password: 'WrongPassword#2026',
    });
    expect(first.ok).toBe(false);
    if (!first.ok) expect(first.error.code).toBe('AUTH_INVALID_CREDENTIALS');
    expect(fx.factory.getEpochState(1)).toBe('RETIRED');
    expect(fx.inst.map.has(fx.getCapturedKey())).toBe(false);
    expect(fx.factory.getRetirementBarrierState().blocked).toBe(false);

    const second = await fx.svc.signInWithPassword({
      email: 'alumno.r2@example.edu',
      password: 'CorrectPassword#2026',
    });
    expect(second.ok).toBe(true);
    expect(second.state).toBe('AUTHENTICATED');
    expect(second.snapshot.activeEpochId).toBe(2);
    expect(second.snapshot.permissions.academicReadAllowed).toBe(true);
    expect(second.snapshot.permissions.mutationsAllowed).toBe(true);
    expect(fx.createClientSpy).toHaveBeenCalledTimes(2);
    expect(fx.factory.getEpochState(1)).toBe('RETIRED');
    expect(fx.factory.getEpochState(2)).toBe('ACTIVE');
  });

  it('[B4R2-UT-13] Fallos previos a invocar el SDK (Caso A) no crean clientes, no llaman al SDK ni generan efectos secundarios innecesarios', async () => {
    const fx = createFixture({
      identityResolver: AUTHORIZED_RESOLVER,
      frontendOrigin: 'http://127.0.0.1:54321', // origen inválido para signUp
    });

    const badEmail = await fx.svc.signInWithPassword({ email: 'not-an-email', password: 'ValidStrongPassword#2026' });
    expect(badEmail.ok).toBe(false);
    if (!badEmail.ok) expect(badEmail.error.code).toBe('AUTH_INVALID_INPUT');

    const genericPwd = await fx.svc.signInWithPassword({ email: 'a@example.edu', password: 'password' });
    expect(genericPwd.ok).toBe(false);
    if (!genericPwd.ok) expect(genericPwd.error.code).toBe('AUTH_GENERIC_PASSWORD_FORBIDDEN');

    const badCb = await fx.svc.signUp({ email: 'a@example.edu', password: 'ValidStrongPassword#2026' });
    expect(badCb.ok).toBe(false);
    if (!badCb.ok) expect(badCb.error.code).toBe('AUTH_INVALID_CALLBACK_ORIGIN');

    expect(fx.createClientSpy).not.toHaveBeenCalled();
    expect(fx.signInSpy).not.toHaveBeenCalled();
    expect(fx.signUpSpy).not.toHaveBeenCalled();
    expect(fx.signOutSpy).not.toHaveBeenCalled();
    expect(fx.svc.getLastRetirementResult()).toBeNull();
    expect(fx.svc.getState()).toBe('UNAUTHENTICATED');
  });

  it('[B4R2-UT-14] Preserva el resolutor restrictivo por defecto de B.5 bloqueando acceso académico y retirando la época', async () => {
    // Sin identityResolver -> FAIL_CLOSED_B5_PENDING_RESOLVER
    const fx = createFixture();
    const res = await fx.svc.signInWithPassword({
      email: 'alumno.r2@example.edu',
      password: 'ValidStrongPassword#2026',
    });

    expect(res.ok).toBe(false);
    expect(fx.svc.getState()).toBe('PENDING_PROFILE_LINK');
    expect(fx.svc.getSnapshot().authorizedRole).toBeNull();
    expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(fx.svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
    expect(fx.signOutSpy).toHaveBeenCalledTimes(1);
    expect(fx.factory.getEpochState(1)).toBe('RETIRED');
  });

  it('[B4R2-UT-15] Ausencia de restauración de permisos mediante respuestas tardías o eventos diferidos tras error/limpieza', async () => {
    let releaseDeferred!: (v: unknown) => void;
    const deferred = new Promise((r) => {
      releaseDeferred = r;
    });

    const fx = createFixture({
      identityResolver: AUTHORIZED_RESOLVER,
      signInImpl: (adapter, key) => {
        adapter.setItem(key, JSON.stringify({ residual: 'in-flight-write' }));
        return deferred;
      },
    });

    const op = fx.svc.signInWithPassword({
      email: 'alumno.r2@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(fx.svc.cancelActiveOperation()).toBe(true);
    await fx.svc.waitForPendingRetirement();

    // Llega respuesta tardía válida tras cancelación y retiro de época 1
    releaseDeferred({
      data: {
        user: { id: 'uid-r2-01', email: 'alumno.r2@example.edu', email_confirmed_at: '2026-12-01Z' },
        session: { access_token: 'late_tok_must_not_restore', expires_at: futureExpiresAtSec() },
      },
      error: null,
    });
    const res = await op;
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('AUTH_STALE_RESPONSE');
    expect(fx.svc.getState()).toBe('UNAUTHENTICATED');
    expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(fx.svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
    expect(fx.factory.getEpochState(1)).toBe('RETIRED');
  });

  it('[B4R2-UT-16] Limpieza idempotente ante cancelación o evento concurrente durante el propio procedimiento de limpieza', async () => {
    let releaseSignOut!: (v: unknown) => void;
    const slowSignOut = new Promise((r) => {
      releaseSignOut = r;
    });
    let signOutEntered!: () => void;
    const onSignOutEntered = new Promise<void>((r) => {
      signOutEntered = r;
    });

    const fx = createFixture({
      identityResolver: AUTHORIZED_RESOLVER,
      signInImpl: async (adapter, key) => {
        adapter.setItem(key, JSON.stringify({ residual: 'concurrent-cleanup' }));
        throw new Error('provider threw after write');
      },
      signOutImpl: (adapter, key) => {
        adapter.removeItem(key);
        signOutEntered();
        return slowSignOut;
      },
    });

    const op = fx.svc.signInWithPassword({
      email: 'alumno.r2@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    await onSignOutEntered;

    // Disparar cancelaciones repetidas y evento crítico mientras signOut local sigue en progreso
    expect(fx.svc.cancelActiveOperation()).toBe(true);
    expect(fx.svc.cancelActiveOperation()).toBe(false);
    fx.svc.handleCriticalSecurityEvent('SESSION_EXPIRED');

    releaseSignOut({ error: null });
    const res = await op;
    await fx.svc.waitForPendingRetirement();

    expect(res.ok).toBe(false);
    // signOut y teardown de época ejecutados exactamente UNA sola vez (idempotencia estricta)
    expect(fx.signOutSpy).toHaveBeenCalledTimes(1);
    expect(fx.stopAutoRefreshSpy).toHaveBeenCalledTimes(1);
    expect(fx.disposeSpy).toHaveBeenCalledTimes(1);
    expect(fx.factory.getEpochState(1)).toBe('RETIRED');
    expect(fx.svc.getState()).toBe('SESSION_EXPIRED');
    expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(fx.svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
  });
});
