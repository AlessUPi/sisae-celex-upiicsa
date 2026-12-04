import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthConfigInput, StorageLike } from '../../layer2_business/auth/authContracts';
import {
  AuthClientFactory,
  EpochLifecycleError,
  type CreateClientFn,
} from '../../layer3_data/auth/authClientFactory';
import { CentralAuthService } from '../../layer2_business/auth/centralAuthService';

const VALID_SUPABASE_INPUT: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'http://127.0.0.1:54321',
  rawSupabaseKey: 'sb_publishable_synthetic_b4_precond_key_001',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
}

describe('B.4.1 — Precondiciones obligatorias B.3 (OBS-R3-01, OBS-R3-02, OBS-R3-03)', () => {
  it('[B4-UT-01] OBS-R3-01 (Escenarios 01-02): elimina toda API pública de reinicio/desbloqueo y garantiza aislamiento por instancia', async () => {
    const factoryA = new AuthClientFactory();
    const factoryB = new AuthClientFactory();

    // Escenario 01: No existe resetForTests ni ningún método público de reinicio/desbloqueo en instancia o prototipo
    expect('resetForTests' in factoryA).toBe(false);
    const protoMethods = Object.getOwnPropertyNames(AuthClientFactory.prototype);
    expect(protoMethods.some((name) => /reset|unlock|clearLock|bypass/i.test(name))).toBe(false);

    // Escenario 02: Bloquear factoryA no contamina factoryB (instancias totalmente independientes)
    const storage = createMemoryStorage();
    factoryA.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => ({ auth: {} }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });
    const retA = await factoryA.retireEpoch(1);
    expect(retA.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(factoryA.getRetirementBarrierState().blocked).toBe(true);

    expect(factoryB.getRetirementBarrierState().blocked).toBe(false);
    const hB = factoryB.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        ({
          auth: { stopAutoRefresh: async () => undefined, dispose: async () => undefined },
          getChannels: () => [],
          realtime: { isConnected: () => false, disconnect: async () => 'ok' },
        }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });
    expect(hB?.epochId).toBe(1);
    expect(factoryA.getOrCreateClient({ configInput: VALID_SUPABASE_INPUT, storage })).toBeNull();
  });

  it('[B4-UT-02] OBS-R3-02 (Escenarios 03-04): excepción durante createClient() sella almacenamiento, aborta y arma barrera persistente fail-closed', async () => {
    const storage = createMemoryStorage();
    const factory = new AuthClientFactory();
    let capturedAdapter: { isSealed: () => boolean } | undefined;

    const throwingFactoryFn = vi.fn<CreateClientFn>((_url, _key, opts) => {
      capturedAdapter = opts?.auth?.storage as unknown as { isSealed: () => boolean };
      throw new Error('sdk-constructor-exploded-midway');
    });

    // Escenario 03: Excepción durante la construcción del SDK
    expect(() =>
      factory.createClientForEpoch(1, {
        configInput: VALID_SUPABASE_INPUT,
        storage,
        createClientFn: throwingFactoryFn,
        baseFetch: vi.fn(),
      })
    ).toThrow('sdk-constructor-exploded-midway');

    expect(throwingFactoryFn).toHaveBeenCalledTimes(1);
    expect(capturedAdapter?.isSealed()).toBe(true);

    // Escenario 04: Barrera persistente armada por construcción incierta -> bloquea TODA creación posterior
    const barrier = factory.getRetirementBarrierState();
    expect(barrier.blocked).toBe(true);
    expect(barrier.reason).toBe('UNCERTAIN_SDK_CONSTRUCTION');
    expect(barrier.errorCodes).toContain('SDK_CONSTRUCTION_THREW_UNCERTAIN_CLEANUP');

    const healthySpy = vi.fn<CreateClientFn>();
    expect(
      factory.getOrCreateClient({ configInput: VALID_SUPABASE_INPUT, storage, createClientFn: healthySpy })
    ).toBeNull();
    expect(() =>
      factory.createClientForEpoch(2, { configInput: VALID_SUPABASE_INPUT, storage, createClientFn: healthySpy })
    ).toThrow(EpochLifecycleError);
    await expect(
      factory.replaceActiveEpoch(3, { configInput: VALID_SUPABASE_INPUT, storage, createClientFn: healthySpy })
    ).rejects.toThrow(/EPOCH_FACTORY_LOCKED_INCOMPLETE_RETIREMENT/);
    expect(healthySpy).not.toHaveBeenCalled();
  });

  it('[B4-UT-03] OBS-R3-03 (Escenarios 05-07): Realtime con conexión o reconexión pendiente ejecuta disconnect() o falla cerrado, y retiro completo confirmado habilita nueva época', async () => {
    const storage = createMemoryStorage();

    // Escenario 05: isConnected()===false y getChannels()===[] pero connectionState()==='connecting' -> SIEMPRE ejecuta disconnect()
    const disconnectConnectingSpy = vi.fn(async () => 'ok' as const);
    const fConnecting = new AuthClientFactory();
    fConnecting.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      baseFetch: vi.fn(),
      createClientFn: () =>
        ({
          auth: { stopAutoRefresh: async () => undefined, dispose: async () => undefined },
          getChannels: () => [],
          realtime: {
            isConnected: () => false,
            isConnecting: () => true,
            connectionState: () => 'connecting',
            disconnect: disconnectConnectingSpy,
          },
        }) as unknown as SupabaseClient,
    });
    const resConnecting = await fConnecting.retireEpoch(1);
    expect(disconnectConnectingSpy).toHaveBeenCalledTimes(1);
    expect(resConnecting.realtimeDisconnected).toBe('CONFIRMED');
    expect(resConnecting.finalState).toBe('RETIRED');

    // Escenario 06: isConnected()===false y getChannels()===[] con reconnectTimer activo y SIN disconnect() -> UNSUPPORTED -> INCOMPLETE_RETIREMENT + barrera
    const fReconnect = new AuthClientFactory();
    fReconnect.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      baseFetch: vi.fn(),
      createClientFn: () =>
        ({
          auth: { stopAutoRefresh: async () => undefined, dispose: async () => undefined },
          getChannels: () => [],
          realtime: {
            isConnected: () => false,
            reconnectTimer: { timer: 12345 },
          },
        }) as unknown as SupabaseClient,
    });
    const resReconnect = await fReconnect.retireEpoch(1);
    expect(resReconnect.realtimeDisconnected).toBe('UNSUPPORTED');
    expect(resReconnect.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(resReconnect.errors).toContain('REALTIME_PENDING_ACTIVITY_WITHOUT_DISCONNECT_API');
    expect(fReconnect.getRetirementBarrierState().blocked).toBe(true);

    // Escenario 07: Retiro completo confirmado (incluyendo disconnect() confirmado) permite nueva época
    const disconnectCleanSpy = vi.fn(async () => 'ok' as const);
    const fClean = new AuthClientFactory();
    const cleanClient = {
      auth: { stopAutoRefresh: async () => undefined, dispose: async () => undefined },
      getChannels: () => [],
      realtime: {
        isConnected: () => false,
        connectionState: () => 'closed',
        reconnectTimer: { timer: null },
        disconnect: disconnectCleanSpy,
      },
    } as unknown as SupabaseClient;

    fClean.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      baseFetch: vi.fn(),
      createClientFn: () => cleanClient,
    });
    const resClean = await fClean.retireEpoch(1);
    expect(disconnectCleanSpy).toHaveBeenCalledTimes(1);
    expect(resClean.realtimeDisconnected).toBe('CONFIRMED');
    expect(resClean.finalState).toBe('RETIRED');

    const nextHandle = fClean.createClientForEpoch(2, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      baseFetch: vi.fn(),
      createClientFn: () => cleanClient,
    });
    expect(nextHandle?.epochId).toBe(2);
  });

  it('[B4-UT-04] Configuración y modos (Escenarios 08-12): DEMO_ISOLATED sin clientes, CONFIG_ERROR fail-closed, SUPABASE_AUTH sin fallback, fábrica bloqueada y storage dañado bloquean acceso', async () => {
    const createSpy = vi.fn<CreateClientFn>();
    const storage = createMemoryStorage();

    // Escenario 08: DEMO_ISOLATED -> 0 creación de clientes y rechaza signInWithPassword con AUTH_MODE_INCOMPATIBLE
    const demoInput: AuthConfigInput = {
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
    const demoSvc = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: demoInput,
      storage,
      createClientFn: createSpy,
      baseFetch: vi.fn(),
    });
    expect(demoSvc.getState()).toBe('UNAUTHENTICATED');
    expect(demoSvc.getSnapshot().mode).toBe('DEMO_ISOLATED');
    const demoAttempt = await demoSvc.signInWithPassword({
      email: 'student@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(demoAttempt.ok).toBe(false);
    if (!demoAttempt.ok) expect(demoAttempt.error.code).toBe('AUTH_MODE_INCOMPATIBLE');
    expect(createSpy).not.toHaveBeenCalled();

    // Escenario 09: CONFIG_ERROR -> estado inicial CONFIG_ERROR, bloquea autenticación y 0 clientes
    const badInput: AuthConfigInput = {
      rawMode: 'INVALID_HYBRID',
      rawSupabaseUrl: undefined,
      rawSupabaseKey: undefined,
      isBuildCommand: false,
      prod: false,
      dev: true,
      viteMode: 'test',
      nodeEnv: 'test',
      hostname: '127.0.0.1',
    };
    const errSvc = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: badInput,
      storage,
      createClientFn: createSpy,
    });
    expect(errSvc.getState()).toBe('CONFIG_ERROR');
    expect(errSvc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    const errAttempt = await errSvc.signInWithPassword({
      email: 'student@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(errAttempt.ok).toBe(false);
    if (!errAttempt.ok) expect(errAttempt.error.code).toBe('AUTH_CONFIG_INVALID');
    expect(createSpy).not.toHaveBeenCalled();

    // Escenario 10: SUPABASE_AUTH con fallo de red NO hace fallback a demo ni concede acceso
    const netFailClient = {
      auth: {
        signInWithPassword: vi.fn(async () => ({
          data: { user: null, session: null },
          error: { message: 'Failed to fetch' },
        })),
        getUser: vi.fn(),
        signUp: vi.fn(),
        signOut: vi.fn(async () => ({ error: null })),
        stopAutoRefresh: async () => undefined,
        dispose: async () => undefined,
      },
      getChannels: () => [],
      realtime: { isConnected: () => false, disconnect: async () => 'ok' },
    } as unknown as SupabaseClient;
    const sbSvc = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => netFailClient,
      baseFetch: vi.fn(),
    });
    const sbFail = await sbSvc.signInWithPassword({
      email: 'student@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(sbFail.ok).toBe(false);
    expect(sbSvc.getState()).toBe('CONNECTION_ERROR');
    expect(sbSvc.getSnapshot().mode).toBe('SUPABASE_AUTH');
    expect(sbSvc.getSnapshot().permissions.academicReadAllowed).toBe(false);

    // Escenario 11: Fábrica bloqueada por retiro incompleto impide autenticación
    const lockedFactory = new AuthClientFactory();
    lockedFactory.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => ({ auth: {} }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });
    await lockedFactory.retireEpoch(1);
    const lockedSvc = new CentralAuthService({
      factory: lockedFactory,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: createSpy,
    });
    const lockedRes = await lockedSvc.signInWithPassword({
      email: 'student@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(lockedRes.ok).toBe(false);
    if (!lockedRes.ok) expect(lockedRes.error.code).toBe('AUTH_FACTORY_LOCKED');
    expect(lockedSvc.getSnapshot().permissions.academicReadAllowed).toBe(false);

    // Escenario 12: Almacenamiento no saludable (null) impide acceso y 0 llamadas a SDK
    const unhealthySvc = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      storage: null,
      createClientFn: createSpy,
    });
    const unhealthyRes = await unhealthySvc.signInWithPassword({
      email: 'student@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(unhealthyRes.ok).toBe(false);
    if (!unhealthyRes.ok) expect(unhealthyRes.error.code).toBe('AUTH_STORAGE_UNHEALTHY');
    expect(createSpy).not.toHaveBeenCalled();
  });
});
