import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AuthConfigInput,
  EpochStorageBlockEvent,
  StorageLike,
} from '../../layer2_business/auth/authContracts';
import { deriveAuthNamespace } from '../../layer2_business/auth/authConfigResolver';
import { createEpochStorageAdapter } from '../../layer3_data/auth/epochStorageAdapter';
import { AuthClientFactory, type CreateClientFn } from '../../layer3_data/auth/authClientFactory';
import {
  NetworkPolicyError,
  createAuthorizedSupabaseFetch,
  isAuthorizedWebSocketUrl,
} from '../../layer3_data/auth/networkGuard';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';

function createMemoryStorage(): { store: Map<string, string>; storage: StorageLike } {
  const store = new Map<string, string>();
  const storage: StorageLike = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  return { store, storage };
}

const VALID_SUPABASE_INPUT: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'http://127.0.0.1:54321',
  rawSupabaseKey: 'sb_publishable_synthetic_sandbox_test_key_002',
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
  rawMode: 'INVALID_MODE',
  rawSupabaseUrl: undefined,
  rawSupabaseKey: undefined,
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

describe('B.3.5 — EpochStorageAdapter (RB2-07, TC-B-32 [parcial], TC-B-48 [unidad])', () => {
  const ns = deriveAuthNamespace('SUPABASE_AUTH', 'sandbox_local', 'http://127.0.0.1:54321');
  const authKey = `${ns}:sb_auth`;

  it('[B3-UT-11] Sellado permanente bloquea escrituras tardías de época 1 sin alterar la sesión de época 2', () => {
    const { store, storage } = createMemoryStorage();
    const blockedEvents: EpochStorageBlockEvent[] = [];

    const epoch1 = createEpochStorageAdapter({
      epochId: 1,
      namespace: ns,
      storage,
      onBlockedOperation: (ev) => blockedEvents.push(ev),
    });

    const epoch2 = createEpochStorageAdapter({
      epochId: 2,
      namespace: ns,
      storage,
      onBlockedOperation: (ev) => blockedEvents.push(ev),
    });

    epoch1.setItem(authKey, '{"session":"epoch-1-active"}');
    expect(store.get(authKey)).toBe('{"session":"epoch-1-active"}');

    // Al iniciar logout en época 1: se sella permanentemente
    epoch1.sealPermanently();
    expect(epoch1.isSealed()).toBe(true);
    expect(epoch1.getItem(authKey)).toBeNull();

    // Se inicia una sesión nueva en época 2
    epoch2.setItem(authKey, '{"session":"epoch-2-fresh"}');
    expect(store.get(authKey)).toBe('{"session":"epoch-2-fresh"}');

    // Aterriza una escritura tardía del refresh viejo de época 1 -> bloqueada
    epoch1.setItem(authKey, '{"session":"epoch-1-stale-late-write"}');
    expect(store.get(authKey)).toBe('{"session":"epoch-2-fresh"}');
    expect(epoch2.getItem(authKey)).toBe('{"session":"epoch-2-fresh"}');
    expect(blockedEvents.some((e) => e.epochId === 1 && e.reason === 'LATE_WRITE_BLOCKED')).toBe(true);
  });

  it('[B3-UT-12] Sellado permanente bloquea eliminaciones tardías de época 1 protegiendo época 2', () => {
    const { store, storage } = createMemoryStorage();
    const blockedEvents: EpochStorageBlockEvent[] = [];

    const epoch1 = createEpochStorageAdapter({
      epochId: 1,
      namespace: ns,
      storage,
      onBlockedOperation: (ev) => blockedEvents.push(ev),
    });
    const epoch2 = createEpochStorageAdapter({ epochId: 2, namespace: ns, storage });

    epoch1.sealPermanently();
    epoch2.setItem(authKey, '{"session":"epoch-2-protected"}');

    // Eliminación tardía desde época 1 sellada -> bloqueada
    epoch1.removeItem(authKey);
    expect(store.get(authKey)).toBe('{"session":"epoch-2-protected"}');
    expect(blockedEvents.some((e) => e.epochId === 1 && e.reason === 'LATE_REMOVE_BLOCKED')).toBe(true);
  });

  it('[B3-UT-13] Rechaza operaciones fuera de su namespace (protege sisae_celex_soporte_v1 y sisae_theme)', () => {
    const { store, storage } = createMemoryStorage();
    store.set('sisae_celex_soporte_v1', '[{"folio":"SISAE-SOP-2026-491373"}]');
    store.set('sisae_theme', 'dark');

    const blockedEvents: EpochStorageBlockEvent[] = [];
    const adapter = createEpochStorageAdapter({
      epochId: 1,
      namespace: ns,
      storage,
      onBlockedOperation: (ev) => blockedEvents.push(ev),
    });

    expect(adapter.getItem('sisae_celex_soporte_v1')).toBeNull();
    adapter.setItem('sisae_celex_soporte_v1', '[]');
    adapter.removeItem('sisae_celex_soporte_v1');
    adapter.removeItem('sisae_theme');

    expect(store.get('sisae_celex_soporte_v1')).toBe('[{"folio":"SISAE-SOP-2026-491373"}]');
    expect(store.get('sisae_theme')).toBe('dark');
    expect(blockedEvents.every((e) => e.reason === 'OUT_OF_NAMESPACE_KEY')).toBe(true);
    expect(blockedEvents.length).toBe(4);
  });

  it('[B3-UT-14 / TC-B-32 unidad] Maneja errores de almacenamiento (SecurityError / QuotaExceededError) sin excepción no controlada', () => {
    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    const blockedEvents: EpochStorageBlockEvent[] = [];
    const adapter = createEpochStorageAdapter({
      epochId: 1,
      namespace: ns,
      storage: throwingStorage,
      onBlockedOperation: (ev) => blockedEvents.push(ev),
    });

    expect(() => adapter.getItem(authKey)).not.toThrow();
    expect(() => adapter.setItem(authKey, 'x')).not.toThrow();
    expect(() => adapter.removeItem(authKey)).not.toThrow();
    expect(adapter.getItem(authKey)).toBeNull();
    expect(blockedEvents.filter((e) => e.reason === 'STORAGE_ERROR').length).toBe(4);
  });
});

describe('B.3.4 y B.3.6 — AuthClientFactory y customFetch (TC-B-05, TC-B-06, TC-B-51 unidad)', () => {
  beforeEach(() => {
    setAuthConfigInputOverrideForTests(null);
  });

  it('[B3-UT-15 / TC-B-06 unidad] Cero creación de clientes en DEMO_ISOLATED y CONFIG_ERROR; cero red al importar módulos', async () => {
    const fetchSpy = vi.fn();
    const createClientSpy = vi.fn<CreateClientFn>();

    // Importación dinámica sin efectos secundarios
    const mod = await import('../../layer3_data/supabaseClient');
    setAuthConfigInputOverrideForTests(DEMO_INPUT);
    expect(mod.getLazySupabaseClient({ createClientFn: createClientSpy, baseFetch: fetchSpy })).toBeNull();

    const factory = new AuthClientFactory();
    expect(factory.createClientForEpoch(1, { configInput: DEMO_INPUT, createClientFn: createClientSpy })).toBeNull();
    expect(factory.createClientForEpoch(1, { configInput: CONFIG_ERROR_INPUT, createClientFn: createClientSpy })).toBeNull();

    expect(createClientSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('[B3-UT-16] Creación lazy en SUPABASE_AUTH con APIs públicas (PKCE, detectSessionInUrl=false, EpochStorageAdapter, customFetch)', async () => {
    const { storage } = createMemoryStorage();
    const fakeClient = {
      auth: {
        stopAutoRefresh: vi.fn(async () => undefined),
        dispose: vi.fn(async () => undefined),
      },
      getChannels: vi.fn(() => []),
      realtime: { isConnected: vi.fn(() => false) },
      from: vi.fn(),
      rpc: vi.fn(),
    } as unknown as SupabaseClient;
    const createClientSpy = vi.fn<CreateClientFn>(() => fakeClient);
    const factory = new AuthClientFactory();

    const handle1 = factory.createClientForEpoch(1, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: createClientSpy,
      baseFetch: vi.fn(),
    });

    expect(handle1).not.toBeNull();
    expect(createClientSpy).toHaveBeenCalledTimes(1);

    const [calledUrl, calledKey, calledOptions] = createClientSpy.mock.calls[0];
    expect(calledUrl).toBe('http://127.0.0.1:54321');
    expect(calledKey).toBe(VALID_SUPABASE_INPUT.rawSupabaseKey);
    expect(calledOptions?.auth?.flowType).toBe('pkce');
    expect(calledOptions?.auth?.detectSessionInUrl).toBe(false);
    expect(calledOptions?.auth?.persistSession).toBe(true);
    expect(calledOptions?.auth?.autoRefreshToken).toBe(true);
    expect(calledOptions?.auth?.storageKey).toBe(`${handle1!.namespace}:sb_auth`);
    expect(calledOptions?.auth?.storage).toBe(handle1!.storageAdapter);
    expect(typeof calledOptions?.global?.fetch).toBe('function');

    // R1-A01: Sustitución segura mediante replaceActiveEpoch() (retira y sella época 1 antes de activar época 2)
    const { handle: handle2 } = await factory.replaceActiveEpoch(2, {
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: createClientSpy,
      baseFetch: vi.fn(),
    });
    expect(handle2).not.toBeNull();
    expect(handle1!.storageAdapter.isSealed()).toBe(true);
    expect(handle2!.storageAdapter.isSealed()).toBe(false);

    // Prohibido reutilizar época sellada o no monotónica
    expect(() =>
      factory.createClientForEpoch(1, { configInput: VALID_SUPABASE_INPUT, storage, createClientFn: createClientSpy })
    ).toThrow();
  });

  it('[B3-UT-17 / TC-B-51 unidad] customFetch permite solo 127.0.0.1:54321, fuerza redirect:error y bloquea destinos/redirecciones no autorizados', async () => {
    const baseFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe('error');
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const guardedFetch = createAuthorizedSupabaseFetch({
      allowedOrigin: 'http://127.0.0.1:54321',
      baseFetch,
    });

    // Destino autorizado -> permitido con redirect: 'error'
    const okRes = await guardedFetch('http://127.0.0.1:54321/auth/v1/user', { method: 'GET' });
    expect(okRes.status).toBe(200);
    expect(baseFetch).toHaveBeenCalledTimes(1);

    // Destinos prohibidos -> rechazados antes de invocar baseFetch
    for (const forbidden of [
      'https://otro-proyecto.supabase.co/rest/v1/alumnos_celex',
      'https://api.qrserver.com/v1/create-qr-code/?data=x',
      'http://localhost:54321/auth/v1/user',
      'http://127.0.0.1:54322/auth/v1/user',
      'http://user:pass@127.0.0.1:54321/auth/v1/user',
    ]) {
      await expect(guardedFetch(forbidden)).rejects.toBeInstanceOf(NetworkPolicyError);
    }
    expect(baseFetch).toHaveBeenCalledTimes(1);

    // Redirección 302 simulada -> bloqueada
    const redirectFetch = createAuthorizedSupabaseFetch({
      allowedOrigin: 'http://127.0.0.1:54321',
      baseFetch: vi.fn(async () => new Response(null, { status: 302, headers: { Location: 'https://evil.example/' } })),
    });
    await expect(redirectFetch('http://127.0.0.1:54321/auth/v1/token')).rejects.toMatchObject({
      code: 'NETWORK_UNAUTHORIZED_REDIRECT',
    });

    // Validación WebSocket local vs remoto
    expect(isAuthorizedWebSocketUrl('ws://127.0.0.1:54321/realtime/v1')).toBe(true);
    expect(isAuthorizedWebSocketUrl('wss://otro-proyecto.supabase.co/realtime/v1')).toBe(false);
    expect(isAuthorizedWebSocketUrl('ws://localhost:54321/realtime/v1')).toBe(false);
  });
});
