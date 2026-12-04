import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthConfigInput, StorageLike } from '../../layer2_business/auth/authContracts';
import { AuthClientFactory, type CreateClientFn } from '../../layer3_data/auth/authClientFactory';
import {
  NetworkPolicyError,
  createAuthorizedSupabaseFetch,
  isAuthorizedWebSocketUrl,
} from '../../layer3_data/auth/networkGuard';
import { getLazySupabaseClient } from '../../layer3_data/supabaseClient';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';

const VALID_SUPABASE_INPUT: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'http://127.0.0.1:54321',
  rawSupabaseKey: 'sb_publishable_synthetic_b3r3_barrier_key_001',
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

function makeHealthyMockClient(overrides: Record<string, unknown> = {}): SupabaseClient {
  return {
    auth: {
      stopAutoRefresh: vi.fn(async () => undefined),
      dispose: vi.fn(async () => undefined),
    },
    getChannels: vi.fn(() => [{}]),
    removeAllChannels: vi.fn(async () => ['ok']),
    realtime: {
      getChannels: vi.fn(() => [{}]),
      isConnected: vi.fn(() => true),
      disconnect: vi.fn(async () => 'ok' as const),
    },
    ...overrides,
  } as unknown as SupabaseClient;
}

describe('B.3-R3 — R3-A01: Barrera persistente fail-closed ante retiro incompleto', () => {
  it('[B3R3-UT-01] Escenarios 1, 2, 3, 4 y 19: retiro incompleto bloquea getOrCreateClient, createClientForEpoch, replaceActiveEpoch, getActiveEpochHandle y múltiples intentos posteriores', async () => {
    const { storage } = createMemoryStorage();
    const failingClient = makeHealthyMockClient({
      auth: {
        stopAutoRefresh: vi.fn(async () => undefined),
        dispose: vi.fn(async () => {
          throw new Error('dispose-failure');
        }),
      },
      removeAllChannels: vi.fn(async () => ['error']),
    });
    const createSpy = vi.fn<CreateClientFn>(() => failingClient);

    const factory = new AuthClientFactory();
    const h1 = factory.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: createSpy,
      baseFetch: vi.fn(),
    });
    expect(h1).not.toBeNull();
    expect(createSpy).toHaveBeenCalledTimes(1);

    const ret1 = await factory.retireEpoch(1);
    expect(ret1.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(ret1.storageSealed).toBe(true);
    expect(h1!.storageAdapter.isSealed()).toBe(true);

    // Escenario 19: ninguna vía pública expone el cliente retirado/comprometido
    expect(factory.getActiveEpochHandle()).toBeNull();
    expect(factory.isEpochOperational(1)).toBe(false);
    expect(factory.isCurrentEpoch(1)).toBe(false);

    // Escenario 1: getOrCreateClient() BLOQUEADO tras retiro incompleto
    expect(
      factory.getOrCreateClient({
        configInput: VALID_SUPABASE_INPUT,
        storage,
        createClientFn: createSpy,
        baseFetch: vi.fn(),
      })
    ).toBeNull();

    // Escenario 2: createClientForEpoch() BLOQUEADO con error tipado/sanitizado
    expect(() =>
      factory.createClientForEpoch(2, {
        configInput: VALID_SUPABASE_INPUT,
        storage,
        createClientFn: createSpy,
        baseFetch: vi.fn(),
      })
    ).toThrow(/EPOCH_FACTORY_LOCKED_INCOMPLETE_RETIREMENT/);

    // Escenario 3: replaceActiveEpoch() BLOQUEADO
    await expect(
      factory.replaceActiveEpoch(3, {
        configInput: VALID_SUPABASE_INPUT,
        storage,
        createClientFn: createSpy,
        baseFetch: vi.fn(),
      })
    ).rejects.toThrow(/EPOCH_FACTORY_LOCKED_INCOMPLETE_RETIREMENT/);

    // Escenario 4: múltiples intentos posteriores con distintos epochIds -> TODOS bloqueados
    for (const nextId of [4, 5, 99]) {
      expect(
        factory.getOrCreateClient({
          configInput: VALID_SUPABASE_INPUT,
          storage,
          createClientFn: createSpy,
        })
      ).toBeNull();
      expect(() =>
        factory.createClientForEpoch(nextId, {
          configInput: VALID_SUPABASE_INPUT,
          storage,
          createClientFn: createSpy,
        })
      ).toThrow(/EPOCH_FACTORY_LOCKED_INCOMPLETE_RETIREMENT/);
    }

    // factoryFn nunca fue invocado de nuevo después de la época 1
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(factory.getActiveEpochHandle()).toBeNull();
  });

  it('[B3R3-UT-02] Escenarios 5, 6 y vía indirecta getLazySupabaseClient(): callbacks tardíos no eliminan la barrera y creación durante retiro pendiente es bloqueada', async () => {
    const { storage } = createMemoryStorage();
    let releaseLateDisconnect!: (v: 'ok') => void;
    const hangingDisconnect = new Promise<'ok'>((resolve) => {
      releaseLateDisconnect = resolve;
    });

    const lateClient = makeHealthyMockClient({
      realtime: {
        getChannels: () => [{}],
        isConnected: () => true,
        disconnect: () => hangingDisconnect,
      },
    });

    const createSpy = vi.fn<CreateClientFn>(() => lateClient);
    const factory = new AuthClientFactory();

    const h1 = factory.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: createSpy,
      baseFetch: vi.fn(),
    });

    // Iniciar retiro que quedará pendiente mientras disconnect cuelga
    const retiringPromise = factory.retireEpoch(1, { teardownTimeoutMs: 30 });
    expect(factory.getEpochState(1)).toBe('RETIRING');

    // Escenario 6: Creación bloqueada durante retiro pendiente por TODAS las vías
    expect(
      factory.getOrCreateClient({ configInput: VALID_SUPABASE_INPUT, storage, createClientFn: createSpy })
    ).toBeNull();
    expect(() =>
      factory.createClientForEpoch(2, { configInput: VALID_SUPABASE_INPUT, storage, createClientFn: createSpy })
    ).toThrow(/EPOCH_RETIREMENT_IN_PROGRESS/);

    const retTimeout = await retiringPromise;
    expect(retTimeout.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(retTimeout.realtimeDisconnected).toBe('UNKNOWN');

    // Escenario 5: Callback tardío (resolución tardía de disconnect + evento tardío de storage) NO elimina la barrera
    releaseLateDisconnect('ok');
    await Promise.resolve();
    h1!.storageAdapter.setItem(`${h1!.namespace}:sb_auth`, 'late-write');

    expect(
      factory.getOrCreateClient({ configInput: VALID_SUPABASE_INPUT, storage, createClientFn: createSpy })
    ).toBeNull();
    expect(() =>
      factory.createClientForEpoch(3, { configInput: VALID_SUPABASE_INPUT, storage, createClientFn: createSpy })
    ).toThrow(/EPOCH_FACTORY_LOCKED_INCOMPLETE_RETIREMENT/);
    expect(createSpy).toHaveBeenCalledTimes(1);

    // Verificar vía indirecta pública getLazySupabaseClient() usando instancia aislada (OBS-R3-01)
    setAuthConfigInputOverrideForTests(VALID_SUPABASE_INPUT);
    const indirectFactory = new AuthClientFactory();
    const singletonCreateSpy = vi.fn<CreateClientFn>(() =>
      makeHealthyMockClient({
        auth: {
          stopAutoRefresh: async () => undefined,
          dispose: async () => {
            throw new Error('singleton-dispose-fail');
          },
        },
      })
    );
    const singletonClient = getLazySupabaseClient({
      factory: indirectFactory,
      storage,
      createClientFn: singletonCreateSpy,
      baseFetch: vi.fn(),
    });
    expect(singletonClient).not.toBeNull();
    const singletonRet = await indirectFactory.retireEpoch(1);
    expect(singletonRet.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(
      getLazySupabaseClient({
        factory: indirectFactory,
        storage,
        createClientFn: singletonCreateSpy,
        baseFetch: vi.fn(),
      })
    ).toBeNull();
    expect(singletonCreateSpy).toHaveBeenCalledTimes(1);
  });
});

describe('B.3-R3 — R3-A02: Diferenciación estricta entre sellado (SEALED) y retiro completo (RETIRED)', () => {
  it('[B3R3-UT-03] Escenarios 7, 8, 9, 10 y 15: sealEpoch sella inmediatamente sin declarar RETIRED, bloquea nuevas creaciones hasta retireEpoch y tras retiro confirmado permite nueva época', async () => {
    const { storage } = createMemoryStorage();
    const stopSpy = vi.fn(async () => undefined);
    const disposeSpy = vi.fn(async () => undefined);
    const removeSpy = vi.fn(async () => ['ok']);
    const disconnectSpy = vi.fn(async () => 'ok' as const);
    const appUnsubSpy = vi.fn();

    const client1 = makeHealthyMockClient({
      auth: { stopAutoRefresh: stopSpy, dispose: disposeSpy },
      removeAllChannels: removeSpy,
      realtime: { getChannels: () => [{}], isConnected: () => true, disconnect: disconnectSpy },
    });
    const client2 = makeHealthyMockClient();

    let count = 0;
    const createSpy = vi.fn<CreateClientFn>(() => {
      count += 1;
      return count === 1 ? client1 : client2;
    });

    const factory = new AuthClientFactory();
    const h1 = factory.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: createSpy,
      baseFetch: vi.fn(),
    });
    factory.registerEpochSubscription(1, appUnsubSpy);

    // Escenario 7 y 8: sealEpoch() sella almacenamiento y aborta inmediatamente, pero deja estado en SEALED (NO RETIRED)
    expect(factory.sealEpoch(1)).toBe(true);
    expect(h1!.storageAdapter.isSealed()).toBe(true);
    expect(h1!.abortSignal.aborted).toBe(true);
    expect(h1!.isOperational()).toBe(false);
    expect(factory.getActiveEpochHandle()).toBeNull();
    expect(factory.getEpochState(1)).toBe('SEALED');
    expect(stopSpy).not.toHaveBeenCalled();

    // Escenario 9: sealEpoch() seguido de getOrCreateClient() o createClientForEpoch() -> BLOQUEADO mientras no se confirme retiro
    expect(
      factory.getOrCreateClient({ configInput: VALID_SUPABASE_INPUT, storage, createClientFn: createSpy })
    ).toBeNull();
    expect(() =>
      factory.createClientForEpoch(2, { configInput: VALID_SUPABASE_INPUT, storage, createClientFn: createSpy })
    ).toThrow(/EPOCH_SEALED_PENDING_RETIREMENT/);
    expect(createSpy).toHaveBeenCalledTimes(1);

    // Escenario 10: Retiro posterior de la época sellada conserva referencia y ejecuta TODA la limpieza del SDK
    const ret1 = await factory.retireEpoch(1);
    expect(ret1.finalState).toBe('RETIRED');
    expect(ret1.storageSealed).toBe(true);
    expect(ret1.autoRefreshStopped).toBe('CONFIRMED');
    expect(ret1.authDisposed).toBe('CONFIRMED');
    expect(ret1.appSubscriptionsCleared).toBe('CONFIRMED');
    expect(ret1.realtimeChannelsRemoved).toBe('CONFIRMED');
    expect(ret1.realtimeDisconnected).toBe('CONFIRMED');
    expect(factory.getEpochState(1)).toBe('RETIRED');
    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(appUnsubSpy).toHaveBeenCalledTimes(1);

    // Escenario 15: Tras retiro completo confirmado, crear una nueva época saludable SÍ está permitido
    const h2 = factory.createClientForEpoch(2, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: createSpy,
      baseFetch: vi.fn(),
    });
    expect(h2).not.toBeNull();
    expect(h2!.epochId).toBe(2);
    expect(h2!.isOperational()).toBe(true);
    expect(factory.getActiveEpochHandle()).toBe(h2);
  });

  it('[B3R3-UT-04] Escenarios 11, 12, 13, 14 y 17: UNSUPPORTED, UNKNOWN/timeout y FAILED producen INCOMPLETE_RETIREMENT y arman barrera; NOT_REQUIRED exige evidencia suficiente', async () => {
    const { storage } = createMemoryStorage();

    // Escenario 11: Limpieza obligatoria UNSUPPORTED -> INCOMPLETE_RETIREMENT + barrera persistente + sellado irreversible
    const fUnsupported = new AuthClientFactory();
    const hUnsup = fUnsupported.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => ({ auth: {} }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });
    const resUnsup = await fUnsupported.retireEpoch(1);
    expect(resUnsup.autoRefreshStopped).toBe('UNSUPPORTED');
    expect(resUnsup.authDisposed).toBe('UNSUPPORTED');
    expect(resUnsup.realtimeChannelsRemoved).toBe('UNSUPPORTED');
    expect(resUnsup.realtimeDisconnected).toBe('UNSUPPORTED');
    expect(resUnsup.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(resUnsup.storageSealed).toBe(true);
    expect(hUnsup!.storageAdapter.isSealed()).toBe(true);
    expect(fUnsupported.getOrCreateClient({ configInput: VALID_SUPABASE_INPUT, storage })).toBeNull();
    expect(() =>
      fUnsupported.createClientForEpoch(2, { configInput: VALID_SUPABASE_INPUT, storage })
    ).toThrow(/EPOCH_FACTORY_LOCKED_INCOMPLETE_RETIREMENT/);

    // Escenario 12: Limpieza obligatoria UNKNOWN o timeout -> INCOMPLETE_RETIREMENT + barrera persistente
    const fUnknown = new AuthClientFactory();
    fUnknown.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        makeHealthyMockClient({
          removeAllChannels: async () => ['ok', 'timed out'],
        }),
      baseFetch: vi.fn(),
    });
    const resUnknown = await fUnknown.retireEpoch(1);
    expect(resUnknown.realtimeChannelsRemoved).toBe('UNKNOWN');
    expect(resUnknown.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(resUnknown.storageSealed).toBe(true);
    expect(fUnknown.getOrCreateClient({ configInput: VALID_SUPABASE_INPUT, storage })).toBeNull();

    // Escenario 13 y 17: Limpieza obligatoria FAILED -> INCOMPLETE_RETIREMENT + sellado irreversible + barrera
    const fFailed = new AuthClientFactory();
    const hFail = fFailed.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        makeHealthyMockClient({
          auth: {
            stopAutoRefresh: async () => {
              throw new Error('stop-err');
            },
            dispose: async () => undefined,
          },
        }),
      baseFetch: vi.fn(),
    });
    const resFail = await fFailed.retireEpoch(1);
    expect(resFail.autoRefreshStopped).toBe('FAILED');
    expect(resFail.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(resFail.storageSealed).toBe(true);
    expect(hFail!.storageAdapter.isSealed()).toBe(true);
    expect(fFailed.getOrCreateClient({ configInput: VALID_SUPABASE_INPUT, storage })).toBeNull();

    // Escenario 14: NOT_REQUIRED con evidencia directa del SDK (getChannels()=>[], isConnected()=>false, 0 app subs) -> RETIRED y permite nueva época
    const fNotReq = new AuthClientFactory();
    const cleanZeroRtClient = makeHealthyMockClient({
      getChannels: () => [],
      realtime: { getChannels: () => [], isConnected: () => false },
    });
    fNotReq.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => cleanZeroRtClient,
      baseFetch: vi.fn(),
    });
    const resNotReq = await fNotReq.retireEpoch(1);
    expect(resNotReq.appSubscriptionsCleared).toBe('NOT_REQUIRED');
    expect(resNotReq.realtimeChannelsRemoved).toBe('NOT_REQUIRED');
    expect(resNotReq.realtimeDisconnected).toBe('NOT_REQUIRED');
    expect(resNotReq.autoRefreshStopped).toBe('CONFIRMED');
    expect(resNotReq.authDisposed).toBe('CONFIRMED');
    expect(resNotReq.finalState).toBe('RETIRED');

    // Al estar completamente retirada, sí permite nueva época
    const nextHealthy = fNotReq.createClientForEpoch(2, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => cleanZeroRtClient,
      baseFetch: vi.fn(),
    });
    expect(nextHealthy?.epochId).toBe(2);
  });

  it('[B3R3-UT-05] Escenarios 16, 18 y 20: retiro concurrente idempotente, cliente parcialmente construido con retiro incompleto arma barrera y regresión HTTP/WS/storage', async () => {
    const { store, storage } = createMemoryStorage();
    store.set('sisae_celex_soporte_v1', '[{"folio":"SISAE-SOP-2026-491373"}]');

    // Escenario 16: Retiro concurrente idempotente sin duplicación de limpieza SDK
    let releaseStop!: () => void;
    const deferredStop = new Promise<void>((r) => {
      releaseStop = r;
    });
    const stopSpy = vi.fn(() => deferredStop);
    const disposeSpy = vi.fn(async () => undefined);
    const fConc = new AuthClientFactory();
    fConc.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        makeHealthyMockClient({
          auth: { stopAutoRefresh: stopSpy, dispose: disposeSpy },
        }),
      baseFetch: vi.fn(),
    });
    const p1 = fConc.retireEpoch(1);
    const p2 = fConc.retireEpoch(1);
    releaseStop();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual(r2);
    expect(r1.finalState).toBe('RETIRED');
    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(disposeSpy).toHaveBeenCalledTimes(1);

    // Escenario 18: Cliente parcialmente construido cuyo retiro posterior resulta incompleto -> nuevas creaciones bloqueadas
    let triggerReadError = false;
    const flakyStorage: StorageLike = {
      getItem: (k) => {
        if (triggerReadError && k.endsWith(':sb_auth')) {
          throw Object.assign(new Error('storage-init-fail'), { name: 'SecurityError' });
        }
        return storage.getItem(k);
      },
      setItem: (k, v) => storage.setItem(k, v),
      removeItem: (k) => storage.removeItem(k),
    };
    const fPartial = new AuthClientFactory();
    const partialClientWithFailingDispose = makeHealthyMockClient({
      auth: {
        stopAutoRefresh: async () => undefined,
        dispose: async () => {
          throw new Error('partial-dispose-fail');
        },
      },
    });
    const partialCreateSpy = vi.fn<CreateClientFn>((_u, _k, opts) => {
      triggerReadError = true;
      opts?.auth?.storage?.getItem(opts.auth.storageKey!);
      return partialClientWithFailingDispose;
    });

    expect(() =>
      fPartial.createClientForEpoch(1, {
        configInput: VALID_SUPABASE_INPUT,
        storage: flakyStorage,
        createClientFn: partialCreateSpy,
        baseFetch: vi.fn(),
      })
    ).toThrow();

    const partialRet = await fPartial.retireEpoch(1);
    expect(partialRet.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(partialRet.storageSealed).toBe(true);
    expect(
      fPartial.getOrCreateClient({ configInput: VALID_SUPABASE_INPUT, storage, createClientFn: partialCreateSpy })
    ).toBeNull();
    expect(() =>
      fPartial.createClientForEpoch(2, { configInput: VALID_SUPABASE_INPUT, storage, createClientFn: partialCreateSpy })
    ).toThrow(/EPOCH_FACTORY_LOCKED_INCOMPLETE_RETIREMENT/);
    expect(partialCreateSpy).toHaveBeenCalledTimes(1);

    // Escenario 20: Regresión rápida de protecciones HTTP, WebSocket y preservación de histórico
    expect(isAuthorizedWebSocketUrl('ws://127.0.0.1:54321/realtime/v1/websocket')).toBe(true);
    expect(isAuthorizedWebSocketUrl('ws://127.0.0.1:54321/realtime/v10/websocket')).toBe(false);
    const guardedFetch = createAuthorizedSupabaseFetch({
      allowedOrigin: 'http://127.0.0.1:54321',
      baseFetch: vi.fn(async () => new Response('{}', { status: 200 })),
      isEpochActive: () => false,
    });
    await expect(guardedFetch('http://127.0.0.1:54321/auth/v1/user')).rejects.toBeInstanceOf(NetworkPolicyError);
    expect(store.get('sisae_celex_soporte_v1')).toBe('[{"folio":"SISAE-SOP-2026-491373"}]');
  });
});
