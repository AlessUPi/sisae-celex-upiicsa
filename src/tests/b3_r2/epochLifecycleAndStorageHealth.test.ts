import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthConfigInput, StorageLike } from '../../layer2_business/auth/authContracts';
import { deriveAuthNamespace } from '../../layer2_business/auth/authConfigResolver';
import {
  EpochStorageFailureError,
  createEpochStorageAdapter,
} from '../../layer3_data/auth/epochStorageAdapter';
import { AuthClientFactory, type CreateClientFn } from '../../layer3_data/auth/authClientFactory';

const VALID_SUPABASE_INPUT: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'http://127.0.0.1:54321',
  rawSupabaseKey: 'sb_publishable_synthetic_b3r2_epoch_key_001',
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

describe('B.3-R2 — R1-A01: Sustitución segura de épocas, unicidad y concurrencia', () => {
  it('[B3R2-UT-01] Rechaza sustitución directa de época activa, exige retiro completo antes de activar nueva época y bloquea reutilización', async () => {
    const { storage } = createMemoryStorage();
    const callOrder: string[] = [];

    const client1 = {
      auth: {
        stopAutoRefresh: vi.fn(async () => {
          callOrder.push('epoch1:stopAutoRefresh');
        }),
        dispose: vi.fn(async () => {
          callOrder.push('epoch1:dispose');
        }),
      },
      removeAllChannels: vi.fn(async () => {
        callOrder.push('epoch1:removeAllChannels');
        return ['ok'];
      }),
      realtime: {
        getChannels: () => [{}],
        isConnected: () => true,
        disconnect: vi.fn(async () => {
          callOrder.push('epoch1:disconnect');
          return 'ok' as const;
        }),
      },
    } as unknown as SupabaseClient;

    const client2 = {
      auth: { stopAutoRefresh: vi.fn(async () => undefined), dispose: vi.fn(async () => undefined) },
      getChannels: vi.fn(() => []),
      realtime: { isConnected: vi.fn(() => false) },
    } as unknown as SupabaseClient;

    let createCount = 0;
    const createClientSpy = vi.fn<CreateClientFn>(() => {
      createCount += 1;
      callOrder.push(`createClient:${createCount}`);
      return createCount === 1 ? client1 : client2;
    });

    const factory = new AuthClientFactory();
    const handle1 = factory.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: createClientSpy,
      baseFetch: vi.fn(),
    });
    expect(handle1).not.toBeNull();
    expect(factory.getActiveEpochHandle()).toBe(handle1);

    // Escenario 1: Intento directo de crear época 2 mientras época 1 está activa -> RECHAZADO sin alterar época 1
    expect(() =>
      factory.createClientForEpoch(2, {
        configInput: VALID_SUPABASE_INPUT,
        storage,
        createClientFn: createClientSpy,
        baseFetch: vi.fn(),
      })
    ).toThrow(/EPOCH_ALREADY_ACTIVE/);

    expect(createClientSpy).toHaveBeenCalledTimes(1);
    expect(handle1!.getState()).toBe('ACTIVE');
    expect(handle1!.storageAdapter.isSealed()).toBe(false);
    expect(factory.getActiveEpochHandle()).toBe(handle1);

    // Escenario 2: Sustitución explícita replaceActiveEpoch() ejecuta retireEpoch(1) completo ANTES de crear época 2
    const replaced = await factory.replaceActiveEpoch(2, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: createClientSpy,
      baseFetch: vi.fn(),
    });

    expect(replaced.previousRetirement?.finalState).toBe('RETIRED');
    expect(replaced.previousRetirement?.storageSealed).toBe(true);
    expect(replaced.handle).not.toBeNull();
    expect(replaced.handle?.epochId).toBe(2);
    expect(factory.getActiveEpochHandle()).toBe(replaced.handle);
    expect(handle1!.storageAdapter.isSealed()).toBe(true);
    expect(replaced.handle!.storageAdapter.isSealed()).toBe(false);

    // Confirmar orden estricto: todos los pasos de retiro de época 1 ocurrieron ANTES de createClient:2
    const idxCreate2 = callOrder.indexOf('createClient:2');
    expect(idxCreate2).toBeGreaterThan(callOrder.indexOf('epoch1:stopAutoRefresh'));
    expect(idxCreate2).toBeGreaterThan(callOrder.indexOf('epoch1:dispose'));
    expect(idxCreate2).toBeGreaterThan(callOrder.indexOf('epoch1:removeAllChannels'));
    expect(idxCreate2).toBeGreaterThan(callOrder.indexOf('epoch1:disconnect'));

    // Escenario 5: Rechazo de reutilización de época retirada (1) o no monotónica (2)
    await factory.retireEpoch(2);
    expect(() =>
      factory.createClientForEpoch(1, { configInput: VALID_SUPABASE_INPUT, storage, createClientFn: createClientSpy })
    ).toThrow(/previamente sellada o retirada/i);
    expect(() =>
      factory.createClientForEpoch(2, { configInput: VALID_SUPABASE_INPUT, storage, createClientFn: createClientSpy })
    ).toThrow(/previamente sellada o retirada/i);
  });

  it('[B3R2-UT-02] Controla creaciones concurrentes incompatibles, retiro concurrente idempotente y bloquea sustitución tras retiro incompleto', async () => {
    const { storage } = createMemoryStorage();
    let releaseStop!: () => void;
    const deferredStop = new Promise<void>((resolve) => {
      releaseStop = resolve;
    });

    const stopSpy = vi.fn(() => deferredStop);
    const disposeSpy = vi.fn(async () => undefined);
    const removeSpy = vi.fn(async () => ['ok']);
    const disconnectSpy = vi.fn(async () => 'ok' as const);

    const client1 = {
      auth: { stopAutoRefresh: stopSpy, dispose: disposeSpy },
      removeAllChannels: removeSpy,
      realtime: { getChannels: () => [{}], isConnected: () => true, disconnect: disconnectSpy },
    } as unknown as SupabaseClient;

    const factory = new AuthClientFactory();
    const h1 = factory.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => client1,
      baseFetch: vi.fn(),
    });

    // Escenario 4: Retiro concurrente e idempotente de la misma época comparte la promesa y ejecuta SDK una sola vez
    const [retireA, retireB] = [factory.retireEpoch(1), factory.retireEpoch(1)];

    // Escenario 3: Creación concurrente incompatible mientras época 1 está RETIRING
    expect(() =>
      factory.createClientForEpoch(2, {
        configInput: VALID_SUPABASE_INPUT,
        storage,
        createClientFn: () => client1,
      })
    ).toThrow(/EPOCH_RETIREMENT_IN_PROGRESS/);

    releaseStop();
    const [resA, resB] = await Promise.all([retireA, retireB]);
    expect(resA).toEqual(resB);
    expect(resA.finalState).toBe('RETIRED');
    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(h1!.getState()).toBe('RETIRED');

    // Escenario 3b: replaceActiveEpoch concurrente e incompatible bloqueado con EPOCH_REPLACEMENT_CONCURRENT
    let releaseStop2!: () => void;
    const deferredStop2 = new Promise<void>((resolve) => {
      releaseStop2 = resolve;
    });
    const client2 = {
      auth: { stopAutoRefresh: () => deferredStop2, dispose: async () => undefined },
      removeAllChannels: async () => [],
      realtime: { getChannels: () => [], isConnected: () => false, disconnect: async () => 'ok' as const },
    } as unknown as SupabaseClient;

    const createSpy = vi.fn<CreateClientFn>(() => client2);
    factory.createClientForEpoch(2, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: createSpy,
      baseFetch: vi.fn(),
    });

    const replaceFirst = factory.replaceActiveEpoch(3, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: createSpy,
      baseFetch: vi.fn(),
    });

    await expect(
      factory.replaceActiveEpoch(4, {
        configInput: VALID_SUPABASE_INPUT,
        storage,
        createClientFn: createSpy,
        baseFetch: vi.fn(),
      })
    ).rejects.toThrow(/EPOCH_REPLACEMENT_CONCURRENT/);

    releaseStop2();
    const replaced2 = await replaceFirst;
    expect(replaced2.handle?.epochId).toBe(3);

    // Escenario 3c: Si el retiro de la época activa termina INCOMPLETE_RETIREMENT, replaceActiveEpoch NO crea nueva época
    const failingClient3 = {
      auth: {
        stopAutoRefresh: async () => undefined,
        dispose: async () => {
          throw new Error('dispose-boom');
        },
      },
      removeAllChannels: async () => ['error'],
      realtime: { getChannels: () => [{}], isConnected: () => true, disconnect: async () => 'ok' as const },
    } as unknown as SupabaseClient;

    await factory.retireEpoch(3);
    const createAfterFailSpy = vi.fn<CreateClientFn>(() => failingClient3);
    factory.createClientForEpoch(5, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: createAfterFailSpy,
      baseFetch: vi.fn(),
    });
    expect(createAfterFailSpy).toHaveBeenCalledTimes(1);

    await expect(
      factory.replaceActiveEpoch(6, {
        configInput: VALID_SUPABASE_INPUT,
        storage,
        createClientFn: createAfterFailSpy,
        baseFetch: vi.fn(),
      })
    ).rejects.toThrow(/EPOCH_REPLACEMENT_BLOCKED_INCOMPLETE_RETIREMENT/);

    // Nunca se invocó factoryFn para la época 6 y la época 5 quedó sellada
    expect(createAfterFailSpy).toHaveBeenCalledTimes(1);
    expect(factory.getActiveEpochHandle()).toBeNull();
  });
});

describe('B.3-R2 — R1-A02: Salud obligatoria del almacenamiento pre-creación y post-inicialización', () => {
  const ns = deriveAuthNamespace('SUPABASE_AUTH', 'sandbox_local', 'http://127.0.0.1:54321');

  it('[B3R2-UT-03] Bloquea creación con 0 llamadas a factoryFn si storage falla, retira clientes parcialmente construidos y preserva datos históricos', async () => {
    // Escenario 6: Almacenamiento inicialmente comprometido (null o fallo en sonda) -> 0 llamadas a factoryFn()
    const createSpy = vi.fn<CreateClientFn>();
    const factory = new AuthClientFactory();

    expect(() =>
      factory.createClientForEpoch(1, {
        configInput: VALID_SUPABASE_INPUT,
        storage: null,
        createClientFn: createSpy,
        baseFetch: vi.fn(),
      })
    ).toThrow(EpochStorageFailureError);
    expect(createSpy).not.toHaveBeenCalled();

    const writeFailStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw Object.assign(new Error('quota-exceeded'), { name: 'QuotaExceededError' });
      },
      removeItem: () => undefined,
    };

    expect(() =>
      factory.createClientForEpoch(2, {
        configInput: VALID_SUPABASE_INPUT,
        storage: writeFailStorage,
        createClientFn: createSpy,
        baseFetch: vi.fn(),
      })
    ).toThrow(EpochStorageFailureError);
    expect(createSpy).not.toHaveBeenCalled();
    expect(factory.getActiveEpochHandle()).toBeNull();

    // Escenarios 7 y 8: Fallo de almacenamiento ocurrido DURANTE la inicialización del SDK -> retiro seguro de cliente parcial
    const { store, storage } = createMemoryStorage();
    const historicalKey = 'sisae_celex_soporte_v1';
    const historicalVal = JSON.stringify([{ id: 'sop-1', folio: 'SISAE-SOP-2026-491373' }]);
    store.set(historicalKey, historicalVal);

    let failAfterProbe = false;
    const flakyInitStorage: StorageLike = {
      getItem: (k) => {
        if (failAfterProbe && k.endsWith(':sb_auth')) {
          throw Object.assign(new Error('read-denied-during-init'), { name: 'SecurityError' });
        }
        return storage.getItem(k);
      },
      setItem: (k, v) => storage.setItem(k, v),
      removeItem: (k) => storage.removeItem(k),
    };

    const stopPartialSpy = vi.fn(async () => undefined);
    const disposePartialSpy = vi.fn(async () => undefined);
    const partialClient = {
      auth: { stopAutoRefresh: stopPartialSpy, dispose: disposePartialSpy },
      removeAllChannels: vi.fn(async () => []),
      realtime: { getChannels: () => [], isConnected: () => false, disconnect: vi.fn(async () => 'ok' as const) },
    } as unknown as SupabaseClient;

    expect(() =>
      factory.createClientForEpoch(3, {
        configInput: VALID_SUPABASE_INPUT,
        storage: flakyInitStorage,
        baseFetch: vi.fn(),
        createClientFn: (_url, _key, opts) => {
          // Simula que el SDK lee storage durante su constructor y dispara fallo crítico
          failAfterProbe = true;
          opts?.auth?.storage?.getItem(`${ns}:sb_auth`);
          return partialClient;
        },
      })
    ).toThrow(EpochStorageFailureError);

    // Esperar el retiro ya iniciado automáticamente para el cliente parcial de época 3 (idempotente)
    const partialRetirement = await factory.retireEpoch(3);
    expect(partialRetirement.storageSealed).toBe(true);
    expect(factory.getActiveEpochHandle()).toBeNull();
    expect(stopPartialSpy).toHaveBeenCalledTimes(1);
    expect(disposePartialSpy).toHaveBeenCalledTimes(1);

    // Escenarios 9 y 34: Diferenciación explícita de fallo de lectura vs ausencia legítima + preservación de históricos
    const readFailAdapter = createEpochStorageAdapter({
      epochId: 4,
      namespace: ns,
      storage: {
        getItem: () => {
          throw Object.assign(new Error('SecurityError'), { name: 'SecurityError' });
        },
        setItem: () => undefined,
        removeItem: () => undefined,
      },
    });
    expect(readFailAdapter.readItemWithStatus(`${ns}:sb_auth`)).toEqual({ outcome: 'FAILED', value: null });
    expect(readFailAdapter.getHealth().status).toBe('DEGRADED_READ_FAILURE');

    const healthyAdapter = createEpochStorageAdapter({ epochId: 5, namespace: ns, storage });
    expect(healthyAdapter.verifyAvailability().isHealthy).toBe(true);
    expect(healthyAdapter.readItemWithStatus(`${ns}:sb_auth`)).toEqual({ outcome: 'NOT_FOUND', value: null });
    expect(healthyAdapter.getHealth().status).toBe('HEALTHY');

    // La sonda de disponibilidad limpió su clave temporal y no tocó el registro histórico
    expect(store.get(historicalKey)).toBe(historicalVal);
    expect(Array.from(store.keys()).some((k) => k.includes('__health_probe__'))).toBe(false);
  });
});

describe('B.3-R2 — R1-A03: Confirmación real de limpieza según contratos del SDK Supabase', () => {
  it('[B3R2-UT-04] Interpreta valores de retorno de removeAllChannels/disconnect, timeouts acotados, APIs no soportadas, excepciones y sellado irreversible', async () => {
    const { storage } = createMemoryStorage();

    // Escenario 10: removeAllChannels devuelve ['ok', 'ok'] y disconnect devuelve 'ok' -> CONFIRMED / RETIRED
    const factoryOk = new AuthClientFactory();
    factoryOk.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      baseFetch: vi.fn(),
      createClientFn: () =>
        ({
          auth: { stopAutoRefresh: async () => undefined, dispose: async () => undefined },
          removeAllChannels: async () => ['ok', 'ok'],
          realtime: { getChannels: () => [{}, {}], isConnected: () => true, disconnect: async () => 'ok' },
        }) as unknown as SupabaseClient,
    });
    const resOk = await factoryOk.retireEpoch(1);
    expect(resOk.finalState).toBe('RETIRED');
    expect(resOk.realtimeChannelsRemoved).toBe('CONFIRMED');
    expect(resOk.realtimeDisconnected).toBe('CONFIRMED');
    expect(resOk.errors).toEqual([]);

    // Escenario 11 y 15: removeAllChannels resuelve con ['ok', 'error'] (sin lanzar) -> FAILED + INCOMPLETE_RETIREMENT + sellado irreversible
    const factoryErr = new AuthClientFactory();
    const h2 = factoryErr.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      baseFetch: vi.fn(),
      createClientFn: () =>
        ({
          auth: { stopAutoRefresh: async () => undefined, dispose: async () => undefined },
          removeAllChannels: async () => ['ok', 'error'],
          realtime: { getChannels: () => [{}, {}], isConnected: () => true, disconnect: async () => 'ok' },
        }) as unknown as SupabaseClient,
    });
    const resErr = await factoryErr.retireEpoch(1);
    expect(resErr.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(resErr.realtimeChannelsRemoved).toBe('FAILED');
    expect(resErr.storageSealed).toBe(true);
    expect(h2!.storageAdapter.isSealed()).toBe(true);
    expect(resErr.errors).toContain('REALTIME_REMOVE_CHANNELS_ERROR_STATUS');

    // Escenario 12: removeAllChannels resuelve con ['ok', 'timed out'] -> UNKNOWN (NUNCA CONFIRMED) + INCOMPLETE_RETIREMENT (R3-A02)
    const factoryTimeout = new AuthClientFactory();
    factoryTimeout.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      baseFetch: vi.fn(),
      createClientFn: () =>
        ({
          auth: { stopAutoRefresh: async () => undefined, dispose: async () => undefined },
          removeAllChannels: async () => ['ok', 'timed out'],
          realtime: { getChannels: () => [{}, {}], isConnected: () => true, disconnect: async () => 'ok' },
        }) as unknown as SupabaseClient,
    });
    const resChannelTimeout = await factoryTimeout.retireEpoch(1);
    expect(resChannelTimeout.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(resChannelTimeout.realtimeChannelsRemoved).toBe('UNKNOWN');
    expect(resChannelTimeout.errors).toContain('REALTIME_REMOVE_CHANNELS_TIMED_OUT_STATUS');

    // Escenario 13: Operaciones no soportadas (INCOMPLETE_RETIREMENT bajo R3-A02) vs NOT_REQUIRED (sin canales / no conectado)
    const factoryUnsupported = new AuthClientFactory();
    factoryUnsupported.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      baseFetch: vi.fn(),
      createClientFn: () =>
        ({
          auth: {},
          realtime: { getChannels: () => [], isConnected: () => false },
        }) as unknown as SupabaseClient,
    });
    const resUnsupported = await factoryUnsupported.retireEpoch(1);
    expect(resUnsupported.autoRefreshStopped).toBe('UNSUPPORTED');
    expect(resUnsupported.authDisposed).toBe('UNSUPPORTED');
    expect(resUnsupported.realtimeChannelsRemoved).toBe('NOT_REQUIRED');
    expect(resUnsupported.realtimeDisconnected).toBe('NOT_REQUIRED');
    expect(resUnsupported.appSubscriptionsCleared).toBe('NOT_REQUIRED');
    expect(resUnsupported.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(resUnsupported.storageSealed).toBe(true);

    // Escenario 14 y límite temporal acotado: excepción en stopAutoRefresh + promesa colgada en disconnect no cuelga retiro
    let lateResolveDisconnect!: (v: 'ok') => void;
    const hangingDisconnect = new Promise<'ok'>((resolve) => {
      lateResolveDisconnect = resolve;
    });
    const factoryBounded = new AuthClientFactory();
    const h5 = factoryBounded.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      baseFetch: vi.fn(),
      createClientFn: () =>
        ({
          auth: {
            stopAutoRefresh: async () => {
              throw new Error('stop-failed');
            },
            dispose: async () => undefined,
          },
          removeAllChannels: async () => ['ok'],
          realtime: {
            getChannels: () => [{}],
            isConnected: () => true,
            disconnect: () => hangingDisconnect,
          },
        }) as unknown as SupabaseClient,
    });

    const resBounded = await factoryBounded.retireEpoch(1, { teardownTimeoutMs: 25 });
    expect(resBounded.autoRefreshStopped).toBe('FAILED');
    expect(resBounded.realtimeDisconnected).toBe('UNKNOWN');
    expect(resBounded.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(resBounded.storageSealed).toBe(true);
    expect(resBounded.errors).toContain('STOP_AUTO_REFRESH_FAILED');
    expect(resBounded.errors).toContain('REALTIME_DISCONNECT_TIMEOUT');

    // Resolver tarde la promesa colgada NO puede reactivar la época ni dessellar almacenamiento
    lateResolveDisconnect('ok');
    await Promise.resolve();
    expect(h5!.getState()).toBe('INCOMPLETE_RETIREMENT');
    expect(h5!.storageAdapter.isSealed()).toBe(true);
    expect(factoryBounded.isEpochOperational(1)).toBe(false);
  });
});
