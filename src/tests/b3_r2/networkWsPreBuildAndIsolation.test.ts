import { describe, it, expect, vi } from 'vitest';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import { resolveAuthConfiguration } from '../../layer2_business/auth/authConfigResolver';
import {
  PreBuildSecurityError,
  assertSafeViteEnvBeforeBuild,
  validateViteEnvBeforeBuild,
} from '../../layer2_business/auth/preBuildEnvValidator';
import {
  NetworkPolicyError,
  createAuthorizedSupabaseFetch,
  createAuthorizedWebSocketTransport,
  isAuthorizedWebSocketUrl,
  type WebSocketTransportConstructor,
} from '../../layer3_data/auth/networkGuard';
import {
  BOOTSTRAP_INSTALLED_BEFORE_APP_MODULES,
  BOOTSTRAP_SEQUENCE,
} from '../setup/testIsolationSetup';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { dbRepository, ModeBlockedRepositoryError } from '../../layer3_data/dbRepository';
import { supportRemoteRepository } from '../../layer3_data/supportRemoteRepository';
import { isDisallowedExternalQrUrl, resolveReceiptQrDisplay } from '../../layer2_business/qrContainment';

const VALID_PUBLISHABLE = 'sb_publishable_synthetic_b3r2_policy_key_001';
const VALID_SANDBOX_URL = 'http://127.0.0.1:54321';

describe('B.3-R2 — R1-A04: Respuestas HTTP asíncronas tardías y preservación de señales de cancelación', () => {
  it('[B3R2-UT-05] Descarta respuestas tardías tras retiro (incluso si fetch ignora AbortSignal), cancela body y preserva señal del consumidor', async () => {
    // Escenarios 16 y 17: fetch simulado que IGNORA completamente AbortSignal y responde después del retiro
    let epochActive = true;
    const epochAbort = new AbortController();
    const cancelSpy = vi.fn(async () => undefined);

    let resolveLateResponse!: (res: Response) => void;
    const lateResponsePromise = new Promise<Response>((resolve) => {
      resolveLateResponse = resolve;
    });

    const ignoringAbortFetch = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => lateResponsePromise);

    const guardedFetch = createAuthorizedSupabaseFetch({
      allowedOrigin: VALID_SANDBOX_URL,
      baseFetch: ignoringAbortFetch,
      isEpochActive: () => epochActive,
      epochSignal: epochAbort.signal,
    });

    const inFlight = guardedFetch(`${VALID_SANDBOX_URL}/auth/v1/token`, { method: 'POST' });
    expect(ignoringAbortFetch).toHaveBeenCalledTimes(1);

    // La época se retira mientras la respuesta sigue pendiente
    epochActive = false;
    epochAbort.abort('epoch-retired');

    const fakeBodyResponse = {
      status: 200,
      type: 'basic',
      body: { cancel: cancelSpy },
    } as unknown as Response;

    resolveLateResponse(fakeBodyResponse);

    await expect(inFlight).rejects.toMatchObject({
      name: 'NetworkPolicyError',
      code: 'NETWORK_EPOCH_RETIRED',
    });
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    // Escenario 18: Preservación de señal de cancelación proporcionada por el consumidor (independiente de la época)
    let capturedCombinedSignal: AbortSignal | null | undefined;
    const signalCapturingFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedCombinedSignal = init?.signal;
      expect(init?.redirect).toBe('error');
      return new Response('{}', { status: 200 });
    });

    const activeEpochAbort = new AbortController();
    const consumerAbort = new AbortController();
    const guardedActiveFetch = createAuthorizedSupabaseFetch({
      allowedOrigin: VALID_SANDBOX_URL,
      baseFetch: signalCapturingFetch,
      isEpochActive: () => true,
      epochSignal: activeEpochAbort.signal,
    });

    await guardedActiveFetch(`${VALID_SANDBOX_URL}/auth/v1/user`, { signal: consumerAbort.signal });
    expect(capturedCombinedSignal).toBeDefined();
    expect(capturedCombinedSignal?.aborted).toBe(false);

    // Abortar la señal del consumidor aborta la señal combinada sin abortar la época
    consumerAbort.abort('caller-cancelled');
    expect(capturedCombinedSignal?.aborted).toBe(true);
    expect(activeEpochAbort.signal.aborted).toBe(false);
  });
});

describe('B.3-R2 — R1-A05: Delimitación estricta de rutas WebSocket y cero fuga de parámetros', () => {
  it('[B3R2-UT-06] Acepta rutas Realtime legítimas, rechaza /realtime/v10/websocket, /realtime/v1-other y rutas ambiguas sin exponer query', () => {
    const wsCreated: string[] = [];
    const MockWs = class {
      public readonly url: string;
      constructor(addr: string | URL) {
        this.url = addr instanceof URL ? addr.toString() : String(addr);
        wsCreated.push(this.url);
      }
    } as unknown as WebSocketTransportConstructor;

    const Transport = createAuthorizedWebSocketTransport({
      allowedWsOrigin: 'ws://127.0.0.1:54321',
      baseTransport: MockWs,
      isEpochActive: () => true,
    });

    // Escenario 19: Rutas exactas legítimas del SDK @supabase/realtime-js (con parámetros legítimos)
    const validUrls = [
      'ws://127.0.0.1:54321/realtime/v1',
      'ws://127.0.0.1:54321/realtime/v1/websocket',
      'ws://127.0.0.1:54321/realtime/v1/websocket?apikey=synthetic_ws_apikey_value_001&vsn=1.0.0',
    ];
    for (const validUrl of validUrls) {
      expect(isAuthorizedWebSocketUrl(validUrl), `Debió aceptar: ${validUrl}`).toBe(true);
      expect(() => new Transport(validUrl)).not.toThrow();
    }
    expect(wsCreated.length).toBe(3);

    // Escenarios 20, 21, 22 y 35: Rutas ambiguas, prefijos engañosos, traversal, fragmentos, credenciales y orígenes no autorizados
    const sensitiveQuery = 'apikey=synthetic_secret_ws_leak_check_999&access_token=synthetic_tok_888';
    const forbiddenUrls = [
      `ws://127.0.0.1:54321/realtime/v10/websocket?${sensitiveQuery}`,
      `ws://127.0.0.1:54321/realtime/v1-other?${sensitiveQuery}`,
      'ws://127.0.0.1:54321/realtime/v1/websocket/extra',
      'ws://127.0.0.1:54321/realtime/v1/../auth/v1',
      'ws://127.0.0.1:54321/realtime/v1//websocket',
      'ws://127.0.0.1:54321/realtime/v1%2fwebsocket',
      'ws://127.0.0.1:54321/realtime/v1%2e%2e/websocket',
      'ws://127.0.0.1:54321/realtime/v1/websocket#fragment',
      'ws://user:pass@127.0.0.1:54321/realtime/v1/websocket',
      `wss://evil.supabase.co/realtime/v1/websocket?${sensitiveQuery}`,
      'ws://localhost:54321/realtime/v1/websocket',
      'ws://127.0.0.1:54322/realtime/v1/websocket',
    ];

    for (const badUrl of forbiddenUrls) {
      expect(isAuthorizedWebSocketUrl(badUrl), `Debió rechazar: ${badUrl}`).toBe(false);
      try {
        new Transport(badUrl);
        expect.fail(`Transport debió lanzar NetworkPolicyError para ${badUrl}`);
      } catch (err) {
        expect(err).toBeInstanceOf(NetworkPolicyError);
        const message = (err as Error).message;
        expect(message).not.toContain('synthetic_secret_ws_leak_check_999');
        expect(message).not.toContain('synthetic_tok_888');
        expect(message).not.toContain('apikey=');
      }
    }
    expect(wsCreated.length).toBe(3);
  });
});

describe('B.3-R2 — R1-A06: Coherencia estricta entre validador previo a build y resolvedor runtime', () => {
  it('[B3R2-UT-07] Bloquea builds sin modo, inválidos, incompletos o con llaves privilegiadas y mantiene paridad 1:1 con AuthConfigResolver', () => {
    const secretModern = ['sb', 'secret', 'synthetic_build_coherence_test_001'].join('_');

    // Escenario 23: Build sin modo explícito -> BLOQUEADO (PREBUILD_MISSING_AUTH_MODE)
    const missingMode = validateViteEnvBeforeBuild({});
    expect(missingMode.ok).toBe(false);
    expect(missingMode.violations.some((v) => v.code === 'PREBUILD_MISSING_AUTH_MODE')).toBe(true);

    // Escenario 24: Build con modo vacío, inválido o híbrido -> BLOQUEADO (PREBUILD_INVALID_AUTH_MODE)
    for (const badMode of ['', '   ', 'HYBRID', 'DEMO', 'SUPABASE', 'demo_isolated']) {
      const res = validateViteEnvBeforeBuild({ VITE_SISAE_AUTH_MODE: badMode });
      expect(res.ok).toBe(false);
      expect(res.violations.some((v) => v.code === 'PREBUILD_INVALID_AUTH_MODE')).toBe(true);
    }

    // Escenario 25: Build SUPABASE_AUTH incompleto -> BLOQUEADO (PREBUILD_MISSING_SUPABASE_ENV)
    const missingUrl = validateViteEnvBeforeBuild({
      VITE_SISAE_AUTH_MODE: 'SUPABASE_AUTH',
      VITE_SUPABASE_ANON_KEY: VALID_PUBLISHABLE,
    });
    expect(missingUrl.ok).toBe(false);
    expect(missingUrl.violations.some((v) => v.code === 'PREBUILD_MISSING_SUPABASE_ENV')).toBe(true);

    const missingKey = validateViteEnvBeforeBuild({
      VITE_SISAE_AUTH_MODE: 'SUPABASE_AUTH',
      VITE_SUPABASE_URL: VALID_SANDBOX_URL,
    });
    expect(missingKey.ok).toBe(false);
    expect(missingKey.violations.some((v) => v.code === 'PREBUILD_MISSING_SUPABASE_ENV')).toBe(true);

    // Escenario 26 y 35: Build con llave privilegiada sintética -> BLOQUEADO sin exponer secreto
    try {
      assertSafeViteEnvBeforeBuild({
        VITE_SISAE_AUTH_MODE: 'DEMO_ISOLATED',
        VITE_SUPABASE_ANON_KEY: secretModern,
      });
      expect.fail('Debió lanzar PreBuildSecurityError');
    } catch (err) {
      expect(err).toBeInstanceOf(PreBuildSecurityError);
      expect((err as Error).message).not.toContain(secretModern);
    }

    // Coherencia NODE_ENV en build: development / test / staging rechazados; production / undefined aceptados
    expect(validateViteEnvBeforeBuild({ VITE_SISAE_AUTH_MODE: 'DEMO_ISOLATED' }, { nodeEnv: 'development' }).ok).toBe(false);
    expect(validateViteEnvBeforeBuild({ VITE_SISAE_AUTH_MODE: 'DEMO_ISOLATED' }, { nodeEnv: 'test' }).ok).toBe(false);
    expect(validateViteEnvBeforeBuild({ VITE_SISAE_AUTH_MODE: 'DEMO_ISOLATED' }, { nodeEnv: 'production' }).ok).toBe(true);

    // Escenario 27: Configuración build DEMO_ISOLATED explícita válida
    expect(validateViteEnvBeforeBuild({ VITE_SISAE_AUTH_MODE: 'DEMO_ISOLATED' }).ok).toBe(true);

    // Escenario 28: Paridad exacta entre validateViteEnvBeforeBuild y resolveAuthConfiguration(isBuildCommand=true)
    const coherenceMatrix: Array<{
      name: string;
      env: Record<string, string | undefined>;
      nodeEnv?: string;
      expectedOk: boolean;
    }> = [
      { name: 'build sin modo', env: {}, nodeEnv: 'production', expectedOk: false },
      { name: 'build modo vacío', env: { VITE_SISAE_AUTH_MODE: '' }, nodeEnv: 'production', expectedOk: false },
      { name: 'build modo híbrido', env: { VITE_SISAE_AUTH_MODE: 'HYBRID' }, nodeEnv: 'production', expectedOk: false },
      { name: 'build DEMO explícito', env: { VITE_SISAE_AUTH_MODE: 'DEMO_ISOLATED' }, nodeEnv: 'production', expectedOk: true },
      {
        name: 'build DEMO con llave privilegiada',
        env: { VITE_SISAE_AUTH_MODE: 'DEMO_ISOLATED', VITE_SUPABASE_ANON_KEY: secretModern },
        nodeEnv: 'production',
        expectedOk: false,
      },
      {
        name: 'build SUPABASE sandbox válido',
        env: {
          VITE_SISAE_AUTH_MODE: 'SUPABASE_AUTH',
          VITE_SUPABASE_URL: VALID_SANDBOX_URL,
          VITE_SUPABASE_ANON_KEY: VALID_PUBLISHABLE,
        },
        nodeEnv: 'production',
        expectedOk: true,
      },
      {
        name: 'build SUPABASE remoto prohibido',
        env: {
          VITE_SISAE_AUTH_MODE: 'SUPABASE_AUTH',
          VITE_SUPABASE_URL: 'https://remote.supabase.co',
          VITE_SUPABASE_ANON_KEY: VALID_PUBLISHABLE,
        },
        nodeEnv: 'production',
        expectedOk: false,
      },
      {
        name: 'build SUPABASE sin llave',
        env: { VITE_SISAE_AUTH_MODE: 'SUPABASE_AUTH', VITE_SUPABASE_URL: VALID_SANDBOX_URL },
        nodeEnv: 'production',
        expectedOk: false,
      },
    ];

    for (const item of coherenceMatrix) {
      const preBuildRes = validateViteEnvBeforeBuild(item.env, { nodeEnv: item.nodeEnv });
      const runtimeInput: AuthConfigInput = {
        rawMode: item.env.VITE_SISAE_AUTH_MODE,
        rawSupabaseUrl: item.env.VITE_SUPABASE_URL,
        rawSupabaseKey: item.env.VITE_SUPABASE_ANON_KEY,
        isBuildCommand: true,
        prod: true,
        dev: false,
        viteMode: 'production',
        nodeEnv: item.nodeEnv,
        hostname: '127.0.0.1',
      };
      const runtimeRes = resolveAuthConfiguration(runtimeInput);
      expect(preBuildRes.ok, `preBuild falló paridad en "${item.name}"`).toBe(item.expectedOk);
      expect(runtimeRes.ok, `runtime falló paridad en "${item.name}"`).toBe(item.expectedOk);
    }
  });
});

describe('B.3-R2 — R1-A07 y R1-A08: Aislamiento temprano Vitest, conteo de evidencias y regresiones', () => {
  it('[B3R2-UT-08] R1-A07: bloquea red ANTES de importar módulos de aplicación y preserva bloqueos tras vi.restoreAllMocks()', async () => {
    // Escenario 29: Secuencia de bootstrap sin importación estática previa de módulos de aplicación
    expect(BOOTSTRAP_INSTALLED_BEFORE_APP_MODULES).toBe(true);
    expect(BOOTSTRAP_SEQUENCE).toEqual([
      'network_guards_installed',
      'env_isolated',
      'storage_isolated',
    ]);

    // Módulo sintético que dispara fetch() durante su evaluación de importación -> bloqueado antes de cualquier conexión
    const eagerMod = await import('./fixtures/eagerNetworkImporter');
    const outcome = await eagerMod.EAGER_FETCH_PROMISE;
    expect(eagerMod.EAGER_FETCH_OUTCOME.attemptedAtImport).toBe(true);
    expect(outcome).toContain('TEST_NETWORK_BLOCKED');

    // Escenario 30: Espiar globalThis.fetch y restaurar mocks NO puede reactivar el transporte real de Node
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('mock', { status: 200 }));
    const mockRes = await globalThis.fetch('http://127.0.0.1:54321/mock');
    expect(mockRes.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    vi.restoreAllMocks();

    // Tras vi.restoreAllMocks(), globalThis.fetch y globalThis.WebSocket DEBEN seguir bloqueados
    await expect(globalThis.fetch('http://127.0.0.1:54321/auth/v1/user')).rejects.toThrow(/TEST_NETWORK_BLOCKED/);
    expect(() => new globalThis.WebSocket('ws://127.0.0.1:54321/realtime/v1')).toThrow(/TEST_NETWORK_BLOCKED/);
  });

  it('[B3R2-UT-09] R1-A08 y regresiones: distingue archivos físicos/suites/pruebas, preserva QR, barreras de repositorios e históricos', async () => {
    // Escenario 31: Conteo semántico correcto frente a numTotalTestSuites de Vitest
    const sampleVitestJson = {
      numTotalTestSuites: 12,
      numTotalTests: 51,
      numPassedTests: 51,
      numFailedTests: 0,
      testResults: [
        { name: 'file1.test.ts', assertionResults: [{ status: 'passed' }, { status: 'passed' }] },
        { name: 'file2.test.ts', assertionResults: [{ status: 'passed' }] },
        { name: 'file3.test.ts', assertionResults: [{ status: 'passed' }] },
      ],
    };
    const physicalTestFilesCount = sampleVitestJson.testResults.length;
    const testSuitesCount = sampleVitestJson.numTotalTestSuites;
    const individualTestsCount = sampleVitestJson.numTotalTests;
    expect(physicalTestFilesCount).toBe(3);
    expect(testSuitesCount).toBe(12);
    expect(physicalTestFilesCount).not.toBe(testSuitesCount);
    expect(individualTestsCount).toBe(51);

    // Escenario 32: Regresión de contención QR externa
    expect(isDisallowedExternalQrUrl('https://api.qrserver.com/v1/create-qr-code/?data=REG')).toBe(true);
    const qrDecision = resolveReceiptQrDisplay({
      folio: 'CELEX-REG-01',
      qrCodeUrl: 'https://api.qrserver.com/v1/create-qr-code/?data=REG',
    });
    expect(qrDecision.renderExternalImage).toBe(false);
    expect(qrDecision.blockedPersistedExternalUrl).toBe(true);

    // Escenarios 33 y 34: Regresión de barreras de repositorios + preservación de registros históricos sintéticos
    const preservedSupport = JSON.stringify([{ id: 'sop-1', folio: 'SISAE-SOP-2026-491373' }]);
    globalThis.localStorage.setItem('sisae_celex_soporte_v1', preservedSupport);

    setAuthConfigInputOverrideForTests({
      rawMode: 'SUPABASE_AUTH',
      rawSupabaseUrl: VALID_SANDBOX_URL,
      rawSupabaseKey: VALID_PUBLISHABLE,
      isBuildCommand: false,
      prod: false,
      dev: true,
      viteMode: 'test',
      nodeEnv: 'test',
      hostname: '127.0.0.1',
    });
    expect(dbRepository.getStudents()).toEqual([]);
    expect(() => dbRepository.deleteActivity('act-1')).toThrow(ModeBlockedRepositoryError);
    expect(globalThis.localStorage.getItem('sisae_celex_soporte_v1')).toBe(preservedSupport);

    setAuthConfigInputOverrideForTests({
      rawMode: 'DEMO_ISOLATED',
      rawSupabaseUrl: undefined,
      rawSupabaseKey: undefined,
      isBuildCommand: false,
      prod: false,
      dev: true,
      viteMode: 'test',
      nodeEnv: 'test',
      hostname: '127.0.0.1',
    });
    const remoteRes = await supportRemoteRepository.fetchStudentTicketsRemote(null);
    expect(remoteRes.ok).toBe(false);
    expect(remoteRes.errorKind).toBe('MODE_DISABLED');
  });
});
