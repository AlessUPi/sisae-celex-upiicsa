import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { WebSocketLike } from '@supabase/realtime-js';
import type {
  AuthConfigInput,
  StorageLike,
} from '../../layer2_business/auth/authContracts';
import { deriveAuthNamespace } from '../../layer2_business/auth/authConfigResolver';
import {
  EpochStorageFailureError,
  createEpochStorageAdapter,
} from '../../layer3_data/auth/epochStorageAdapter';
import { AuthClientFactory, type CreateClientFn } from '../../layer3_data/auth/authClientFactory';
import {
  NetworkPolicyError,
  type WebSocketTransportConstructor,
} from '../../layer3_data/auth/networkGuard';

const VALID_SUPABASE_INPUT: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'http://127.0.0.1:54321',
  rawSupabaseKey: 'sb_publishable_synthetic_b3r1_epoch_key_002',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

const DEMO_INPUT: AuthConfigInput = {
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

const CONFIG_ERROR_INPUT: AuthConfigInput = {
  rawMode: 'UNKNOWN_MODE',
  rawSupabaseUrl: undefined,
  rawSupabaseKey: undefined,
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

function createMemoryStorage(): { store: Map<string, string>; storage: StorageLike } {
  const store = new Map<string, string>();
  return {
    store,
    storage: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };
}

describe('B.3-R1 — RB3-05: Propagación segura y contrato de salud de almacenamiento', () => {
  const ns = deriveAuthNamespace('SUPABASE_AUTH', 'sandbox_local', 'http://127.0.0.1:54321');
  const authKey = `${ns}:sb_auth`;

  it('[B3R1-UT-06] Distingue ausencia legítima (NOT_FOUND) frente a fallo de lectura/escritura/eliminación sin exponer valores', () => {
    const { storage } = createMemoryStorage();
    const healthyAdapter = createEpochStorageAdapter({ epochId: 1, namespace: ns, storage });

    // Ausencia legítima de clave -> NOT_FOUND y sigue saludable
    const missing = healthyAdapter.readItemWithStatus(authKey);
    expect(missing).toEqual({ outcome: 'NOT_FOUND', value: null });
    expect(healthyAdapter.isHealthy()).toBe(true);
    expect(healthyAdapter.getHealth().status).toBe('HEALTHY');

    // Almacenamiento con fallo de lectura -> FAILED y estado DEGRADED_READ_FAILURE
    const failReadStorage: StorageLike = {
      getItem: () => {
        throw Object.assign(new Error('sensitive_value_must_not_leak'), { name: 'SecurityError' });
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    const readFailAdapter = createEpochStorageAdapter({ epochId: 2, namespace: ns, storage: failReadStorage });
    const failedRead = readFailAdapter.readItemWithStatus(authKey);
    expect(failedRead).toEqual({ outcome: 'FAILED', value: null });
    expect(readFailAdapter.isHealthy()).toBe(false);
    expect(readFailAdapter.getHealth().status).toBe('DEGRADED_READ_FAILURE');
    expect(readFailAdapter.getHealth().lastFailure?.errorName).toBe('SecurityError');
    expect(JSON.stringify(readFailAdapter.getHealth())).not.toContain('sensitive_value_must_not_leak');

    // Fallo de escritura -> COMPROMISED_WRITE_FAILURE sin almacenar/imprimir valor
    const failWriteStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
      },
      removeItem: () => undefined,
    };
    const writeFailAdapter = createEpochStorageAdapter({ epochId: 3, namespace: ns, storage: failWriteStorage });
    writeFailAdapter.setItem(authKey, '{"access_token":"synthetic_secret_never_logged"}');
    expect(writeFailAdapter.isHealthy()).toBe(false);
    expect(writeFailAdapter.getHealth().status).toBe('COMPROMISED_WRITE_FAILURE');
    expect(JSON.stringify(writeFailAdapter.getHealth())).not.toContain('synthetic_secret_never_logged');

    // Fallo de eliminación -> COMPROMISED_REMOVE_FAILURE
    const failRemoveStorage: StorageLike = {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => {
        throw Object.assign(new Error('denied'), { name: 'SecurityError' });
      },
    };
    const removeFailAdapter = createEpochStorageAdapter({ epochId: 4, namespace: ns, storage: failRemoveStorage });
    removeFailAdapter.removeItem(authKey);
    expect(removeFailAdapter.isHealthy()).toBe(false);
    expect(removeFailAdapter.getHealth().status).toBe('COMPROMISED_REMOVE_FAILURE');
  });

  it('[B3R1-UT-07] Almacenamiento nulo, parcialmente accesible, fallo posterior a éxito, callback defectuoso y modo excepción tipada', () => {
    // 1. Inicialización con almacenamiento inaccesible (null) -> STORAGE_UNAVAILABLE desde el inicio
    const nullAdapter = createEpochStorageAdapter({ epochId: 1, namespace: ns, storage: null });
    expect(nullAdapter.isHealthy()).toBe(false);
    expect(nullAdapter.getHealth().status).toBe('STORAGE_UNAVAILABLE');

    // 2. Fallo posterior a una operación válida + callback de diagnóstico defectuoso
    let shouldFail = false;
    const partialStorage: StorageLike = {
      getItem: () => 'ok-value',
      setItem: () => {
        if (shouldFail) throw new Error('disk-full');
      },
      removeItem: () => undefined,
    };
    const adapter = createEpochStorageAdapter({
      epochId: 2,
      namespace: ns,
      storage: partialStorage,
      onBlockedOperation: () => {
        throw new Error('broken diagnostic callback');
      },
      onHealthDegraded: () => {
        throw new Error('broken health callback');
      },
    });
    adapter.setItem(authKey, 'first');
    expect(adapter.isHealthy()).toBe(true);
    shouldFail = true;
    expect(() => adapter.setItem(authKey, 'second')).not.toThrow();
    expect(adapter.isHealthy()).toBe(false);
    expect(adapter.getHealth().failureCount).toBe(1);

    // 3. Modo throwOnCriticalFailure: propaga EpochStorageFailureError tipado
    const throwingAdapter = createEpochStorageAdapter({
      epochId: 3,
      namespace: ns,
      storage: null,
      throwOnCriticalFailure: true,
    });
    expect(() => throwingAdapter.setItem(authKey, 'x')).toThrow(EpochStorageFailureError);
  });

  it('[B3R1-UT-08] AuthClientFactory impide tratar como operativa o saludable una época con fallo crítico de almacenamiento', () => {
    let failWrites = false;
    const { storage } = createMemoryStorage();
    const flakyStorage: StorageLike = {
      getItem: (k) => storage.getItem(k),
      setItem: (k, v) => {
        if (failWrites) throw new Error('QuotaExceededError');
        storage.setItem(k, v);
      },
      removeItem: (k) => storage.removeItem(k),
    };

    const fakeClient = { auth: {}, from: vi.fn(), rpc: vi.fn() } as unknown as SupabaseClient;
    const createClientSpy = vi.fn<CreateClientFn>(() => fakeClient);
    const factory = new AuthClientFactory();

    const handle = factory.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage: flakyStorage,
      createClientFn: createClientSpy,
      baseFetch: vi.fn(),
    });
    expect(handle).not.toBeNull();
    expect(handle!.isOperational()).toBe(true);
    expect(factory.getActiveEpochHandle()).toBe(handle);

    // Ocurre fallo crítico de escritura en el adaptador de época 1
    failWrites = true;
    handle!.storageAdapter.setItem(`${handle!.namespace}:sb_auth`, 'payload');

    expect(handle!.storageAdapter.isHealthy()).toBe(false);
    expect(handle!.isOperational()).toBe(false);
    expect(factory.isEpochOperational(1)).toBe(false);
    expect(factory.getActiveEpochHandle()).toBeNull();
    expect(factory.getOrCreateClient({ configInput: VALID_SUPABASE_INPUT, createClientFn: createClientSpy })).toBeNull();
  });
});

describe('B.3-R1 — RB3-04, RB3-06 y RB3-07: Ciclo de retiro de clientes y transporte WebSocket', () => {
  it('[B3R1-UT-09] RB3-04/06: retiro completo, idempotente y con APIs públicas (stopAutoRefresh, dispose, removeAllChannels, disconnect)', async () => {
    const { storage } = createMemoryStorage();
    const stopAutoRefresh = vi.fn(async () => undefined);
    const dispose = vi.fn(async () => undefined);
    const removeAllChannels = vi.fn(async () => ['ok']);
    const disconnect = vi.fn(async () => 'ok' as const);
    const appUnsub = vi.fn();

    const fakeClient = {
      auth: { stopAutoRefresh, dispose },
      removeAllChannels,
      realtime: { disconnect },
    } as unknown as SupabaseClient;

    const factory = new AuthClientFactory();
    const handle = factory.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => fakeClient,
      baseFetch: vi.fn(),
    });
    expect(handle).not.toBeNull();
    expect(handle!.getState()).toBe('ACTIVE');

    // Reutilización autorizada de la época activa saludable
    expect(factory.getOrCreateClient({ configInput: VALID_SUPABASE_INPUT })).toBe(fakeClient);
    factory.registerEpochSubscription(1, appUnsub);

    const res1 = await factory.retireEpoch(1);
    expect(res1.finalState).toBe('RETIRED');
    expect(res1.storageSealed).toBe(true);
    expect(res1.autoRefreshStopped).toBe('CONFIRMED');
    expect(res1.authDisposed).toBe('CONFIRMED');
    expect(res1.appSubscriptionsCleared).toBe('CONFIRMED');
    expect(res1.realtimeChannelsRemoved).toBe('CONFIRMED');
    expect(res1.realtimeDisconnected).toBe('CONFIRMED');
    expect(res1.requestsAborted).toBe(true);
    expect(res1.errors).toEqual([]);
    expect(handle!.abortSignal.aborted).toBe(true);
    expect(appUnsub).toHaveBeenCalledTimes(1);
    expect(factory.isCurrentEpoch(1)).toBe(false);

    // Retiro repetido es idempotente y no vuelve a invocar APIs del SDK
    const res2 = await factory.retireEpoch(1);
    expect(res2).toEqual(res1);
    expect(stopAutoRefresh).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(removeAllChannels).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);

    // Rechaza reinstanciar época retirada
    expect(() =>
      factory.createClientForEpoch(1, { configInput: VALID_SUPABASE_INPUT, storage, createClientFn: () => fakeClient })
    ).toThrow();
  });

  it('[B3R1-UT-10] RB3-04/06: retiro incompleto, timeout en disconnect y bloqueo de creación simultánea durante retiro', async () => {
    const { storage } = createMemoryStorage();
    let resolveStop!: () => void;
    const pendingStop = new Promise<void>((r) => {
      resolveStop = r;
    });

    const failingClient = {
      auth: {
        stopAutoRefresh: () => pendingStop,
        dispose: async () => {
          throw new Error('dispose-error');
        },
      },
      removeAllChannels: async () => [],
      realtime: { disconnect: async () => 'ok' as const },
    } as unknown as SupabaseClient;

    const factory = new AuthClientFactory();
    factory.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => failingClient,
      baseFetch: vi.fn(),
    });

    const retiringPromise = factory.retireEpoch(1);
    expect(factory.getEpochState(1)).toBe('RETIRING');

    // Intento de crear época 2 mientras época 1 sigue en RETIRING -> bloqueado
    expect(() =>
      factory.createClientForEpoch(2, {
        configInput: VALID_SUPABASE_INPUT,
        storage,
        createClientFn: () => failingClient,
      })
    ).toThrow(/EPOCH_RETIREMENT_IN_PROGRESS/);

    resolveStop();
    const resIncomplete = await retiringPromise;
    expect(resIncomplete.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(resIncomplete.storageSealed).toBe(true);
    expect(resIncomplete.authDisposed).toBe('FAILED');
    expect(resIncomplete.errors).toContain('AUTH_DISPOSE_FAILED');

    // Escenario timeout en disconnect -> INCOMPLETE_RETIREMENT + realtimeDisconnected=UNKNOWN (fábrica aislada por R3-A01/R3-A02)
    const timeoutClient = {
      auth: { stopAutoRefresh: async () => undefined, dispose: async () => undefined },
      removeAllChannels: async () => [],
      realtime: { disconnect: async () => 'timeout' as const },
    } as unknown as SupabaseClient;

    const timeoutFactory = new AuthClientFactory();
    timeoutFactory.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => timeoutClient,
      baseFetch: vi.fn(),
    });
    const resTimeout = await timeoutFactory.retireEpoch(1);
    expect(resTimeout.finalState).toBe('INCOMPLETE_RETIREMENT');
    // R3-A02: timeout en disconnect se clasifica como UNKNOWN (nunca CONFIRMED) y produce retiro incompleto
    expect(resTimeout.realtimeDisconnected).toBe('UNKNOWN');
    expect(resTimeout.errors).toContain('REALTIME_DISCONNECT_RETURNED_TIMEOUT');
  });

  it('[B3R1-UT-11] RB3-04/06: bloquea nuevas solicitudes fetch desde una época retirada', async () => {
    const { storage } = createMemoryStorage();
    const baseFetch = vi.fn(async () => new Response('{}', { status: 200 }));
    let capturedFetch: ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) | undefined;

    const createClientSpy = vi.fn<CreateClientFn>((_url, _key, opts) => {
      capturedFetch = opts?.global?.fetch;
      return { auth: { stopAutoRefresh: async () => undefined, dispose: async () => undefined } } as unknown as SupabaseClient;
    });

    const factory = new AuthClientFactory();
    factory.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: createClientSpy,
      baseFetch,
    });
    expect(capturedFetch).toBeDefined();

    // Activo -> permitido
    await capturedFetch!('http://127.0.0.1:54321/auth/v1/user');
    expect(baseFetch).toHaveBeenCalledTimes(1);

    // Tras retiro -> bloqueado antes de invocar baseFetch
    await factory.retireEpoch(1);
    await expect(capturedFetch!('http://127.0.0.1:54321/auth/v1/user')).rejects.toMatchObject({
      code: 'NETWORK_EPOCH_RETIRED',
    });
    expect(baseFetch).toHaveBeenCalledTimes(1);
  });

  it('[B3R1-UT-12] RB3-07: integra transporte WebSocket controlado en createClient(realtime.transport) y valida todos los vectores', async () => {
    const { storage } = createMemoryStorage();
    const wsCreatedUrls: string[] = [];

    const MockBaseWs = class {
      public readonly url: string;
      constructor(address: string | URL) {
        this.url = address instanceof URL ? address.toString() : String(address);
        wsCreatedUrls.push(this.url);
      }
    } as unknown as WebSocketTransportConstructor;

    let capturedTransport: WebSocketTransportConstructor | undefined;
    const createClientSpy = vi.fn<CreateClientFn>((_url, _key, opts) => {
      capturedTransport = opts?.realtime?.transport as WebSocketTransportConstructor | undefined;
      return { auth: { stopAutoRefresh: async () => undefined, dispose: async () => undefined } } as unknown as SupabaseClient;
    });

    const factory = new AuthClientFactory();

    // 1. DEMO_ISOLATED y CONFIG_ERROR nunca crean cliente ni transporte WS
    expect(factory.createClientForEpoch(1, { configInput: DEMO_INPUT, createClientFn: createClientSpy, baseWebSocketTransport: MockBaseWs })).toBeNull();
    expect(factory.createClientForEpoch(1, { configInput: CONFIG_ERROR_INPUT, createClientFn: createClientSpy, baseWebSocketTransport: MockBaseWs })).toBeNull();
    expect(createClientSpy).not.toHaveBeenCalled();

    // 2. SUPABASE_AUTH inyecta realtime.transport en createClient
    factory.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: createClientSpy,
      baseFetch: vi.fn(),
      baseWebSocketTransport: MockBaseWs,
    });
    expect(capturedTransport).toBeDefined();

    // 3. Conexión local autorizada -> permitida
    const Transport = capturedTransport!;
    const okSocket = new Transport('ws://127.0.0.1:54321/realtime/v1/websocket?vsn=1.0.0') as unknown as WebSocketLike;
    expect(okSocket.url).toBe('ws://127.0.0.1:54321/realtime/v1/websocket?vsn=1.0.0');
    expect(wsCreatedUrls.length).toBe(1);

    // 4. Vectores prohibidos: remoto, puerto incorrecto, protocolo incorrecto, credenciales embebidas, engañosos y ruta no-realtime
    const forbiddenWsUrls = [
      'wss://otro-proyecto.supabase.co/realtime/v1/websocket',
      'ws://127.0.0.1:54322/realtime/v1/websocket',
      'wss://127.0.0.1:54321/realtime/v1/websocket',
      'ws://localhost:54321/realtime/v1/websocket',
      'ws://user:pass@127.0.0.1:54321/realtime/v1/websocket',
      'ws://127.0.0.1:54321@evil.example/realtime/v1/websocket',
      'ws://127.0.0.1:54321.evil.example/realtime/v1/websocket',
      'ws://127.0.0.1:54321/unexpected/path',
    ];
    for (const badUrl of forbiddenWsUrls) {
      expect(() => new Transport(badUrl), `WS prohibido debió fallar: ${badUrl}`).toThrow(NetworkPolicyError);
    }
    expect(wsCreatedUrls.length).toBe(1);

    // 5. Época retirada -> rechaza incluso la URL local autorizada
    await factory.retireEpoch(1);
    expect(() => new Transport('ws://127.0.0.1:54321/realtime/v1/websocket')).toThrow(NetworkPolicyError);
    expect(wsCreatedUrls.length).toBe(1);
  });
});
