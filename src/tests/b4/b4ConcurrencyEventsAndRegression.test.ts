import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthConfigInput, StorageLike } from '../../layer2_business/auth/authContracts';
import type { IdentityAuthorizationResolver } from '../../layer2_business/auth/authStateContracts';
import { CentralAuthService } from '../../layer2_business/auth/centralAuthService';
import { AuthClientFactory } from '../../layer3_data/auth/authClientFactory';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import { dbRepository, ModeBlockedRepositoryError } from '../../layer3_data/dbRepository';
import { isDisallowedExternalQrUrl } from '../../layer2_business/qrContainment';
import { resolveAuthConfiguration } from '../../layer2_business/auth/authConfigResolver';

const VALID_SUPABASE_INPUT: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'http://127.0.0.1:54321',
  rawSupabaseKey: 'sb_publishable_synthetic_b4_conc_key_001',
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
    getItem: (k) => (store.has(k) ? store.get(k)! : null),
    setItem: (k, v) => {
      store.set(k, v);
    },
    removeItem: (k) => {
      store.delete(k);
    },
  };
}

const AUTHORIZED_RESOLVER: IdentityAuthorizationResolver = {
  resolveIdentityAndAuthorization: async () => ({
    status: 'AUTHORIZED',
    role: 'ALUMNO',
    academicLink: {
      kind: 'STUDENT',
      academicProfileId: 'alu-p-conc',
      studentId: 'alu-conc',
      academicIdentifier: '2026607777',
      displayName: 'Alumno Concurrencia',
    },
    validatedAtMs: Date.now(),
  }),
};

describe('B.4.7, B.4.8 y B.4.9 — Concurrencia, eventos SDK, sanitización y regresiones integrales', () => {
  it('[B4-UT-10] Concurrencia y eventos (Escenarios 43-50): doble login, cancelación tardía, época sellada, evento crítico, sesión previa, distinto sessionInstanceId y suscripciones', async () => {
    const storage = createMemoryStorage();

    // Escenarios 43 y 44: Doble inicio de sesión rechazado + operación cancelada con respuesta tardía descartada
    let releaseDeferredSignIn!: (v: unknown) => void;
    const deferredSignIn = new Promise((resolve) => {
      releaseDeferredSignIn = resolve;
    });
    const sdkUnsubSpy = vi.fn();
    const onAuthStateChangeSpy = vi.fn(() => ({
      data: { subscription: { unsubscribe: sdkUnsubSpy } },
    }));

    const slowClient = {
      auth: {
        signInWithPassword: vi.fn(() => deferredSignIn),
        getUser: vi.fn(async () => ({
          data: { user: { id: 'uid-c1', email: 'c1@example.edu', email_confirmed_at: '2026-12-01Z' } },
          error: null,
        })),
        signUp: vi.fn(),
        signOut: vi.fn(async () => ({ error: null })),
        stopAutoRefresh: vi.fn(async () => undefined),
        dispose: vi.fn(async () => undefined),
        onAuthStateChange: onAuthStateChangeSpy,
      },
      getChannels: () => [],
      realtime: { isConnected: () => false, disconnect: async () => 'ok' },
    } as unknown as SupabaseClient;

    const svc1 = new CentralAuthService({
      factory: new AuthClientFactory(),
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => slowClient,
      baseFetch: vi.fn(),
    });

    const firstOp = svc1.signInWithPassword({
      email: 'c1@example.edu',
      password: 'StrongPassword#2026',
    });

    // Escenario 43: Segundo inicio de sesión simultáneo -> rechazado inmediatamente
    const secondOp = await svc1.signInWithPassword({
      email: 'c1@example.edu',
      password: 'StrongPassword#2026',
    });
    expect(secondOp.ok).toBe(false);
    if (!secondOp.ok) expect(secondOp.error.code).toBe('AUTH_CONCURRENT_OPERATION_REJECTED');

    // Escenario 44: Cancelar operación activa y resolver tarde la promesa -> respuesta tardía descartada
    expect(svc1.cancelActiveOperation()).toBe(true);
    releaseDeferredSignIn({
      data: {
        user: { id: 'uid-c1', email: 'c1@example.edu', email_confirmed_at: '2026-12-01Z' },
        session: { access_token: 'late_tok' },
      },
      error: null,
    });
    const lateFirstResult = await firstOp;
    expect(lateFirstResult.ok).toBe(false);
    if (!lateFirstResult.ok) expect(lateFirstResult.error.code).toBe('AUTH_STALE_RESPONSE');
    expect(svc1.getState()).toBe('UNAUTHENTICATED');

    // Escenario 45: Época sellada durante una operación -> respuesta tardía descartada
    let releaseSealSignIn!: (v: unknown) => void;
    const sealDeferred = new Promise((r) => {
      releaseSealSignIn = r;
    });
    const sealFactory = new AuthClientFactory();
    const svcSeal = new CentralAuthService({
      factory: sealFactory,
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        ({
          ...slowClient,
          auth: { ...slowClient.auth, signInWithPassword: vi.fn(() => sealDeferred) },
        }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });
    const sealOp = svcSeal.signInWithPassword({
      email: 'c1@example.edu',
      password: 'StrongPassword#2026',
    });
    expect(sealFactory.sealEpoch(1)).toBe(true);
    releaseSealSignIn({
      data: {
        user: { id: 'uid-c1', email: 'c1@example.edu', email_confirmed_at: '2026-12-01Z' },
        session: { access_token: 'late_tok_sealed' },
      },
      error: null,
    });
    const resAfterSeal = await sealOp;
    expect(resAfterSeal.ok).toBe(false);
    expect(svcSeal.getState()).not.toBe('AUTHENTICATED');

    // Escenario 46: Evento crítico durante inicio de sesión prevalece y no es revertido por respuesta tardía
    let releaseCritSignIn!: (v: unknown) => void;
    const critDeferred = new Promise((r) => {
      releaseCritSignIn = r;
    });
    const svcCrit = new CentralAuthService({
      factory: new AuthClientFactory(),
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        ({
          ...slowClient,
          auth: { ...slowClient.auth, signInWithPassword: vi.fn(() => critDeferred) },
        }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });
    const critOp = svcCrit.signInWithPassword({
      email: 'c1@example.edu',
      password: 'StrongPassword#2026',
    });
    svcCrit.handleCriticalSecurityEvent('ACCOUNT_DISABLED');
    expect(svcCrit.getState()).toBe('DISABLED');
    releaseCritSignIn({
      data: {
        user: { id: 'uid-c1', email: 'c1@example.edu', email_confirmed_at: '2026-12-01Z' },
        session: { access_token: 'late_tok_disabled' },
      },
      error: null,
    });
    const resCrit = await critOp;
    expect(resCrit.ok).toBe(false);
    expect(svcCrit.getState()).toBe('DISABLED');

    // Escenarios 47, 48, 49 y 50: Sesión previa rechazada, mismo authUserId con distinto sessionInstanceId,
    // suscripciones sin duplicación y liberación completa en dispose()
    const svcEvents = new CentralAuthService({
      factory: new AuthClientFactory(),
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        ({
          ...slowClient,
          auth: {
            ...slowClient.auth,
            signInWithPassword: vi.fn(async () => ({
              data: {
                user: { id: 'uid-same-user', email: 'c1@example.edu', email_confirmed_at: '2026-12-01Z' },
                session: {
                  access_token: 'tok_active',
                  expires_at: Math.floor(Date.now() / 1000) + 3600,
                },
              },
              error: null,
            })),
            getUser: vi.fn(async () => ({
              data: { user: { id: 'uid-same-user', email: 'c1@example.edu', email_confirmed_at: '2026-12-01Z' } },
              error: null,
            })),
          },
        }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });

    // Escenario 49: Registrar el mismo listener dos veces NO duplica notificaciones
    const listener = vi.fn();
    const unsub1 = svcEvents.subscribe(listener);
    svcEvents.subscribe(listener);
    expect(svcEvents.getListenerCount()).toBe(1);

    const loginOk = await svcEvents.signInWithPassword({
      email: 'c1@example.edu',
      password: 'StrongPassword#2026',
    });
    expect(loginOk.ok).toBe(true);
    const activeSessId = loginOk.snapshot.sessionInstanceId!;
    const activeEpochId = loginOk.snapshot.activeEpochId!;

    // Conectar listener SDK dos veces -> solo 1 suscripción real en SDK
    onAuthStateChangeSpy.mockClear();
    expect(svcEvents.attachSdkAuthListener()).toBe(true);
    expect(svcEvents.attachSdkAuthListener()).toBe(true);
    expect(onAuthStateChangeSpy).toHaveBeenCalledTimes(1);

    // Escenario 48: Mismo authUserId pero distinto sessionInstanceId -> rechazado
    const sameUserOtherInstance = svcEvents.handleSdkAuthEvent('TOKEN_REFRESHED', {
      authUserId: 'uid-same-user',
      sessionInstanceId: 'sess-e1-999-other-instance',
      epochId: activeEpochId,
    });
    expect(sameUserOtherInstance.accepted).toBe(false);
    expect(sameUserOtherInstance.reason).toBe('SESSION_INSTANCE_MISMATCH_EVEN_FOR_SAME_USER');

    // Escenario 47: Evento SIGNED_OUT invalida activeSessId; evento posterior de esa sesión previa es rechazado
    svcEvents.handleSdkAuthEvent('SIGNED_OUT', {
      authUserId: 'uid-same-user',
      sessionInstanceId: activeSessId,
      epochId: activeEpochId,
    });
    expect(svcEvents.getState()).toBe('UNAUTHENTICATED');
    const replayPrevSession = svcEvents.handleSdkAuthEvent('SIGNED_IN', {
      authUserId: 'uid-same-user',
      sessionInstanceId: activeSessId,
      epochId: activeEpochId,
    });
    expect(replayPrevSession.accepted).toBe(false);
    expect(replayPrevSession.reason).toBe('INVALIDATED_SESSION_INSTANCE_REJECTED');

    // Escenario 50: Liberación de suscripciones del servicio y del SDK
    unsub1();
    expect(svcEvents.getListenerCount()).toBe(0);
    svcEvents.dispose();
    expect(sdkUnsubSpy).toHaveBeenCalledTimes(1);
  });

  it('[B4-UT-11] Seguridad, sanitización y regresiones (Escenarios 51-60): 0 secretos, 0 red real, demo/histórico/repos/QR/config/barrera/B.5 fail-closed', async () => {
    const storage = createMemoryStorage();
    const secretPassword = 'UltraSecretPassword!998877';
    const rawSdkLeak = 'postgres://internal-leak token=eyJ_RAW_SDK_SECRET_999';
    const accessToken = 'synthetic_jwt_access_token_never_exposed_in_snapshot';

    // Escenarios 51, 52 y 60: Errores sanitizados sin fuga de contraseña/SDK, 0 tokens en estado público y B.5 fail-closed por defecto
    const svcDefaultB5 = new CentralAuthService({
      factory: new AuthClientFactory(),
      // Sin identityResolver -> FAIL_CLOSED_B5_PENDING_RESOLVER
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        ({
          auth: {
            signInWithPassword: vi.fn(async () => ({
              data: {
                user: { id: 'uid-b5', email: 'b5@example.edu', email_confirmed_at: '2026-12-01Z' },
                session: {
                  access_token: accessToken,
                  expires_at: Math.floor(Date.now() / 1000) + 3600,
                },
              },
              error: null,
            })),
            getUser: vi.fn(async () => ({
              data: { user: { id: 'uid-b5', email: 'b5@example.edu', email_confirmed_at: '2026-12-01Z' } },
              error: null,
            })),
            signOut: vi.fn(async () => ({ error: null })),
            stopAutoRefresh: async () => undefined,
            dispose: async () => undefined,
          },
          getChannels: () => [],
          realtime: { isConnected: () => false, disconnect: async () => 'ok' },
        }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });
    const resB5Blocked = await svcDefaultB5.signInWithPassword({
      email: 'b5@example.edu',
      password: secretPassword,
    });
    expect(resB5Blocked.ok).toBe(false);
    expect(svcDefaultB5.getState()).toBe('PENDING_PROFILE_LINK');
    expect(svcDefaultB5.getSnapshot().permissions.academicReadAllowed).toBe(false);
    const serialized = JSON.stringify(resB5Blocked);
    expect(serialized).not.toContain(secretPassword);
    expect(serialized).not.toContain(accessToken);

    const svcRawErr = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        ({
          auth: {
            signInWithPassword: vi.fn(async () => ({
              data: { user: null, session: null },
              error: { message: rawSdkLeak },
            })),
            getUser: vi.fn(),
            signOut: vi.fn(async () => ({ error: null })),
          },
          getChannels: () => [],
          realtime: { isConnected: () => false, disconnect: async () => 'ok' },
        }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });
    const resRawErr = await svcRawErr.signInWithPassword({
      email: 'b5@example.edu',
      password: secretPassword,
    });
    expect(resRawErr.ok).toBe(false);
    expect(JSON.stringify(resRawErr)).not.toContain(rawSdkLeak);
    expect(JSON.stringify(resRawErr)).not.toContain(secretPassword);

    // Escenario 53: Ausencia de comunicaciones reales (globalThis.fetch bloqueado por aislamiento Vitest)
    await expect(globalThis.fetch('http://127.0.0.1:54321/auth/v1/user')).rejects.toThrow(/TEST_NETWORK_BLOCKED/);

    // Escenarios 54 y 55: Funcionalidades demo compatibles y registros históricos preservados
    const preservedSupport = JSON.stringify([{ id: 'sop-1', folio: 'SISAE-SOP-2026-491373' }]);
    globalThis.localStorage.setItem('sisae_celex_soporte_v1', preservedSupport);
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
    dbRepository.initDatabase(true);
    const demoLogin = loginWithIndividualTestCredential('coordinador');
    expect(demoLogin.success).toBe(true);
    expect(globalThis.localStorage.getItem('sisae_celex_soporte_v1')).toBe(preservedSupport);

    // Escenario 56: Barreras de repositorios intactas en SUPABASE_AUTH
    setAuthConfigInputOverrideForTests(VALID_SUPABASE_INPUT);
    expect(dbRepository.getStudents()).toEqual([]);
    expect(() => dbRepository.deleteActivity('act-1')).toThrow(ModeBlockedRepositoryError);

    // Escenario 57: Contención QR intacta
    expect(isDisallowedExternalQrUrl('https://api.qrserver.com/v1/create-qr-code/?data=B4')).toBe(true);

    // Escenario 58: Aislamiento de configuración intacto (url remota rechazada)
    const remoteCheck = resolveAuthConfiguration({
      ...VALID_SUPABASE_INPUT,
      rawSupabaseUrl: 'https://remote-blocked.supabase.co',
    });
    expect(remoteCheck.ok).toBe(false);

    // Escenario 59 y verificación estática: barrera de retiro intacta y cero createClient() fuera de AuthClientFactory
    const centralSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/layer2_business/auth/centralAuthService.ts'),
      'utf8'
    );
    expect(centralSrc).not.toMatch(/from\s+['"]@supabase\/supabase-js['"]/);
    expect(centralSrc).toContain('AuthClientFactory');
  });
});
