import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthConfigInput, StorageLike } from '../../layer2_business/auth/authContracts';
import type { IdentityAuthorizationResolver } from '../../layer2_business/auth/authStateContracts';
import {
  AUTHORIZED_FRONTEND_APP_ORIGINS,
  AUTHORIZED_SUPABASE_ORIGINS,
  validateFrontendCallbackOrigin,
} from '../../layer2_business/auth/authPolicyCore';
import {
  computeEffectivePermissions,
  createInitialAuthSnapshot,
  transitionAuthSnapshot,
} from '../../layer2_business/auth/authStateMachine';
import {
  CANONICAL_AUTH_CALLBACK_PATH,
  CentralAuthService,
} from '../../layer2_business/auth/centralAuthService';
import { AuthClientFactory, type CreateClientFn } from '../../layer3_data/auth/authClientFactory';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { loginWithIndividualTestCredential } from '../helpers/testAuthHelper';
import { dbRepository, ModeBlockedRepositoryError } from '../../layer3_data/dbRepository';
import { isDisallowedExternalQrUrl } from '../../layer2_business/qrContainment';

const VALID_SUPABASE_INPUT: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'http://127.0.0.1:54321',
  rawSupabaseKey: 'sb_publishable_synthetic_b4r1_events_key',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
};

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

const AUTHORIZED_RESOLVER: IdentityAuthorizationResolver = {
  resolveIdentityAndAuthorization: async () => ({
    status: 'AUTHORIZED',
    role: 'ALUMNO',
    academicLink: {
      kind: 'STUDENT',
      academicProfileId: 'alu-r1-ev',
      studentId: 'stu-r1-ev',
      academicIdentifier: '2026604444',
      displayName: 'Alumno Eventos R1',
    },
    validatedAtMs: Date.now(),
  }),
};

function makeAuthenticatedFixture(params: {
  initialNowMs?: number;
  expiresInSec?: number;
  signOutImpl?: () => Promise<unknown>;
  onAuthStateChangeCapture?: (cb: (event: string, session: unknown) => void) => void;
  accessToken?: string;
} = {}) {
  let currentNowMs = params.initialNowMs ?? 1_765_000_000_000;
  const expiresAtSec = Math.floor(currentNowMs / 1000) + (params.expiresInSec ?? 3600);
  const accessToken = params.accessToken ?? 'synthetic_jwt_token_must_never_leak_r1';
  const factory = new AuthClientFactory();
  const { storage, map } = createMemoryStorage();
  const getUserSpy = vi.fn(async () => ({
    data: {
      user: {
        id: 'uid-same-user-r1',
        email: 'alumno.ev@example.edu',
        email_confirmed_at: '2026-12-01T12:00:00Z',
      },
    },
    error: null,
  }));
  const signOutSpy = vi.fn(params.signOutImpl ?? (async () => ({ error: null })));

  const client = {
    auth: {
      signInWithPassword: vi.fn(async () => ({
        data: {
          user: {
            id: 'uid-same-user-r1',
            email: 'alumno.ev@example.edu',
            email_confirmed_at: '2026-12-01T12:00:00Z',
          },
          session: {
            access_token: accessToken,
            expires_at: expiresAtSec,
          },
        },
        error: null,
      })),
      getUser: getUserSpy,
      signUp: vi.fn(async () => ({
        data: {
          user: { id: 'uid-new-ev', email: 'new@example.edu', identities: [{ id: 'id-1' }] },
          session: null,
        },
        error: null,
      })),
      signOut: signOutSpy,
      stopAutoRefresh: vi.fn(async () => undefined),
      dispose: vi.fn(async () => undefined),
      onAuthStateChange: vi.fn((cb: (event: string, session: unknown) => void) => {
        params.onAuthStateChangeCapture?.(cb);
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
    },
    getChannels: vi.fn(() => []),
    removeAllChannels: vi.fn(async () => []),
    realtime: {
      getChannels: vi.fn(() => []),
      isConnected: vi.fn(() => false),
      disconnect: vi.fn(async () => 'ok' as const),
    },
  } as unknown as SupabaseClient;

  const svc = new CentralAuthService({
    factory,
    identityResolver: AUTHORIZED_RESOLVER,
    configInput: VALID_SUPABASE_INPUT,
    frontendOrigin: 'http://127.0.0.1:5173',
    storage,
    now: () => currentNowMs,
    createClientFn: () => client,
    baseFetch: vi.fn(),
  });

  return {
    svc,
    factory,
    storage,
    map,
    client,
    getUserSpy,
    signOutSpy,
    accessToken,
    expiresAtSec,
    getNow: () => currentNowMs,
    setNow: (ms: number) => {
      currentNowMs = ms;
    },
    advanceMs: (delta: number) => {
      currentNowMs += delta;
    },
  };
}

describe('B.4-R1 — B4-A04: Contrato estricto de identificación de eventos del SDK y callback síncrono', () => {
  it('[B4R1-UT-26] Dos sesiones distintas del mismo authUserId son diferenciadas y nunca confundidas', async () => {
    let capturedCb: ((event: string, session: unknown) => void) | null = null;
    const fx = makeAuthenticatedFixture({
      onAuthStateChangeCapture: (cb) => {
        capturedCb = cb;
      },
    });

    const login = await fx.svc.signInWithPassword({
      email: 'alumno.ev@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(login.ok).toBe(true);
    expect(fx.svc.hasActiveSessionFingerprint()).toBe(true);
    expect(fx.svc.attachSdkAuthListener()).toBe(true);

    // Poner refresh en RETRYABLE_ERROR para verificar que otra sesión del MISMO usuario no puede limpiarlo
    fx.svc.updateTokenRefreshStatus('RETRYABLE_ERROR');
    expect(fx.svc.getSnapshot().permissions.mutationsAllowed).toBe(false);

    // Caso A: Mismo authUserId con distinto sessionInstanceId explícito -> rechazado
    const otherInstance = fx.svc.handleSdkAuthEvent('TOKEN_REFRESHED', {
      authUserId: 'uid-same-user-r1',
      epochId: login.snapshot.activeEpochId,
      sessionInstanceId: 'sess-e1-other-session-same-user',
      expiresAtMs: fx.getNow() + 7_200_000,
      source: 'EXPLICIT_VERIFIED',
    });
    expect(otherInstance.accepted).toBe(false);
    expect(otherInstance.reason).toBe('SESSION_INSTANCE_MISMATCH_EVEN_FOR_SAME_USER');
    expect(fx.svc.getSnapshot().tokenRefreshStatus).toBe('RETRYABLE_ERROR');

    // Caso B: Listener del SDK entrega otro access_token del MISMO authUserId (otra sesión paralela)
    capturedCb!('TOKEN_REFRESHED', {
      user: { id: 'uid-same-user-r1' },
      access_token: 'different_session_same_user_token',
      expires_at: Math.floor(fx.getNow() / 1000) + 7200,
    });
    expect(fx.svc.getSnapshot().tokenRefreshStatus).toBe('RETRYABLE_ERROR');
    expect(fx.svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
  });

  it('[B4R1-UT-27] Evento proveniente de una época anterior/retirada es rechazado y no reactiva la época', async () => {
    const fx = makeAuthenticatedFixture();
    await fx.svc.signInWithPassword({
      email: 'alumno.ev@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    await fx.factory.retireEpoch(1);
    expect(fx.factory.getEpochState(1)).toBe('RETIRED');

    const res = fx.svc.handleSdkAuthEvent('TOKEN_REFRESHED', {
      authUserId: 'uid-same-user-r1',
      epochId: 1,
      sessionInstanceId: fx.svc.getSnapshot().sessionInstanceId,
      expiresAtMs: fx.getNow() + 7_200_000,
      source: 'EXPLICIT_VERIFIED',
    });
    expect(res.accepted).toBe(false);
    expect(res.reason).toBe('STALE_OR_RETIRED_EPOCH_EVENT');
    expect(fx.factory.isEpochOperational(1)).toBe(false);
  });

  it('[B4R1-UT-28] Eventos ambiguos sin sessionInstanceId verificable ni epochId nunca conceden permisos ni marcan TOKEN_REFRESHED como IDLE', async () => {
    let capturedCb: ((event: string, session: unknown) => void) | null = null;
    const fx = makeAuthenticatedFixture({
      onAuthStateChangeCapture: (cb) => {
        capturedCb = cb;
      },
    });

    const login = await fx.svc.signInWithPassword({
      email: 'alumno.ev@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(login.ok).toBe(true);
    expect(fx.svc.attachSdkAuthListener()).toBe(true);

    fx.svc.updateTokenRefreshStatus('RETRYABLE_ERROR');
    expect(fx.svc.getSnapshot().permissions.mutationsAllowed).toBe(false);

    // 1. Evento directo sin epochId -> rechazado
    const noEpoch = fx.svc.handleSdkAuthEvent('TOKEN_REFRESHED', {
      authUserId: 'uid-same-user-r1',
      expiresAtMs: fx.getNow() + 7_200_000,
    });
    expect(noEpoch.accepted).toBe(false);
    expect(noEpoch.reason).toBe('MISSING_EPOCH_ID_AMBIGUOUS_EVENT');

    // 2. Evento directo sin sessionInstanceId -> jamás autoasignado al vigente
    const noSess = fx.svc.handleSdkAuthEvent('TOKEN_REFRESHED', {
      authUserId: 'uid-same-user-r1',
      epochId: 1,
      expiresAtMs: fx.getNow() + 7_200_000,
    });
    expect(noSess.accepted).toBe(false);
    expect(noSess.reason).toBe('AMBIGUOUS_SDK_EVENT_UNVERIFIED_SESSION_INSTANCE');

    // 3. Callback del SDK listener emite TOKEN_REFRESHED (sin sessionInstanceId) -> rechazado
    capturedCb!('TOKEN_REFRESHED', {
      user: { id: 'uid-same-user-r1' },
      access_token: fx.accessToken,
      expires_at: Math.floor(fx.getNow() / 1000) + 7200,
    });
    expect(fx.svc.getSnapshot().tokenRefreshStatus).toBe('RETRYABLE_ERROR');
    expect(fx.svc.getSnapshot().permissions.mutationsAllowed).toBe(false);

    // 4. Evento USER_UPDATED no sustituye la identidad verificada
    capturedCb!('USER_UPDATED', {
      user: { id: 'uid-hijack-attempt' },
      access_token: 'hijack_tok',
    });
    expect(fx.svc.getSnapshot().providerIdentity?.authUserId).toBe('uid-same-user-r1');
  });

  it('[B4R1-UT-29] TOKEN_REFRESHED tardío (tras cierre o con expiración vencida) es rechazado', async () => {
    const fx = makeAuthenticatedFixture();
    const login = await fx.svc.signInWithPassword({
      email: 'alumno.ev@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    const sessId = login.snapshot.sessionInstanceId!;

    // Expiración vencida -> rechazado
    const expiredRefresh = fx.svc.applyVerifiedTokenRefresh({
      epochId: 1,
      sessionInstanceId: sessId,
      authUserId: 'uid-same-user-r1',
      newExpiresAtSec: Math.floor(fx.getNow() / 1000) - 10,
    });
    expect(expiredRefresh.accepted).toBe(false);
    expect(expiredRefresh.reason).toBe('TOKEN_REFRESH_INVALID_OR_EXPIRED_EXPIRATION');

    // Tras SIGNED_OUT -> TOKEN_REFRESHED tardío con sessId previo rechazado
    fx.svc.handleSdkAuthEvent('SIGNED_OUT', {
      epochId: 1,
      sessionInstanceId: sessId,
      authUserId: 'uid-same-user-r1',
    });
    const lateAfterSignOut = fx.svc.applyVerifiedTokenRefresh({
      epochId: 1,
      sessionInstanceId: sessId,
      authUserId: 'uid-same-user-r1',
      newExpiresAtSec: Math.floor(fx.getNow() / 1000) + 7200,
    });
    expect(lateAfterSignOut.accepted).toBe(false);
    expect(lateAfterSignOut.reason).toBe('INVALIDATED_SESSION_INSTANCE_REJECTED');
    expect(fx.svc.getState()).toBe('UNAUTHENTICATED');
  });

  it('[B4R1-UT-30] SIGNED_IN tardío jamás restaura AUTHENTICATED ni concede permisos', async () => {
    const fx = makeAuthenticatedFixture();
    await fx.svc.signInWithPassword({
      email: 'alumno.ev@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    fx.svc.handleCriticalSecurityEvent('SESSION_EXPIRED');
    expect(fx.svc.getState()).toBe('SESSION_EXPIRED');

    const lateSignedIn = fx.svc.handleSdkAuthEvent('SIGNED_IN', {
      authUserId: 'uid-same-user-r1',
      epochId: 1,
      sessionInstanceId: 'sess-e1-999',
      source: 'EXPLICIT_VERIFIED',
    });
    expect(lateSignedIn.accepted).toBe(false);
    expect(fx.svc.getState()).toBe('SESSION_EXPIRED');
    expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
  });

  it('[B4R1-UT-31] SIGNED_OUT durante una operación activa invalida la operación, sella la época y descarta la respuesta tardía', async () => {
    const factory = new AuthClientFactory();
    let releaseDeferred!: (v: unknown) => void;
    const deferred = new Promise((r) => {
      releaseDeferred = r;
    });
    const svc = new CentralAuthService({
      factory,
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: () =>
        ({
          auth: {
            signInWithPassword: vi.fn(() => deferred),
            getUser: vi.fn(),
            signOut: vi.fn(async () => ({ error: null })),
            stopAutoRefresh: vi.fn(async () => undefined),
            dispose: vi.fn(async () => undefined),
          },
          getChannels: () => [],
          realtime: { isConnected: () => false, disconnect: async () => 'ok' },
        }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });

    const op = svc.signInWithPassword({
      email: 'alumno.ev@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    const outEvent = svc.handleSdkAuthEvent('SIGNED_OUT', { epochId: 1 });
    expect(outEvent.accepted).toBe(true);
    expect(svc.getState()).toBe('UNAUTHENTICATED');
    expect(factory.isEpochOperational(1)).toBe(false);

    releaseDeferred({
      data: {
        user: { id: 'uid-same-user-r1', email: 'alumno.ev@example.edu', email_confirmed_at: '2026-12-01Z' },
        session: { access_token: 'late_after_signout', expires_at: Math.floor(Date.now() / 1000) + 3600 },
      },
      error: null,
    });
    const res = await op;
    expect(res.ok).toBe(false);
    await svc.waitForPendingRetirement();
    expect(svc.getState()).toBe('UNAUTHENTICATED');
    expect(svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
  });

  it('[B4R1-UT-32] Evento crítico PASSWORD_RECOVERY durante operación ordinaria prevalece y no puede ser revertido', async () => {
    let releaseDeferred!: (v: unknown) => void;
    const deferred = new Promise((r) => {
      releaseDeferred = r;
    });
    const svc = new CentralAuthService({
      factory: new AuthClientFactory(),
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: () =>
        ({
          auth: {
            signInWithPassword: vi.fn(() => deferred),
            getUser: vi.fn(),
            signOut: vi.fn(async () => ({ error: null })),
            stopAutoRefresh: vi.fn(async () => undefined),
            dispose: vi.fn(async () => undefined),
          },
          getChannels: () => [],
          realtime: { isConnected: () => false, disconnect: async () => 'ok' },
        }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });

    const op = svc.signInWithPassword({
      email: 'alumno.ev@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    const crit = svc.handleSdkAuthEvent('PASSWORD_RECOVERY', { epochId: 1 });
    expect(crit.accepted).toBe(true);
    expect(svc.getState()).toBe('PASSWORD_RECOVERY_REQUIRED');

    releaseDeferred({
      data: {
        user: { id: 'uid-same-user-r1', email: 'alumno.ev@example.edu', email_confirmed_at: '2026-12-01Z' },
        session: { access_token: 'late_tok', expires_at: Math.floor(Date.now() / 1000) + 3600 },
      },
      error: null,
    });
    const res = await op;
    expect(res.ok).toBe(false);
    await svc.waitForPendingRetirement();
    expect(svc.getState()).toBe('PASSWORD_RECOVERY_REQUIRED');
    expect(svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
  });

  it('[B4R1-UT-33] Evento recibido después del sellado de época es rechazado inmediatamente', async () => {
    const fx = makeAuthenticatedFixture();
    const login = await fx.svc.signInWithPassword({
      email: 'alumno.ev@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(fx.factory.sealEpoch(1)).toBe(true);

    const afterSeal = fx.svc.handleSdkAuthEvent('TOKEN_REFRESHED', {
      authUserId: 'uid-same-user-r1',
      epochId: 1,
      sessionInstanceId: login.snapshot.sessionInstanceId,
      expiresAtMs: fx.getNow() + 7_200_000,
      source: 'EXPLICIT_VERIFIED',
    });
    expect(afterSeal.accepted).toBe(false);
    expect(afterSeal.reason).toBe('STALE_OR_RETIRED_EPOCH_EVENT');
  });

  it('[B4R1-UT-34] Eventos duplicados/fuera de orden y callback onAuthStateChange estrictamente síncrono (cero llamadas asíncronas SDK / cero deadlock)', async () => {
    let capturedCb: ((event: string, session: unknown) => void) | null = null;
    const fx = makeAuthenticatedFixture({
      onAuthStateChangeCapture: (cb) => {
        capturedCb = cb;
      },
    });
    const login = await fx.svc.signInWithPassword({
      email: 'alumno.ev@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(login.ok).toBe(true);
    expect(fx.svc.attachSdkAuthListener()).toBe(true);

    fx.getUserSpy.mockClear();
    fx.signOutSpy.mockClear();

    // Disparar ráfaga de eventos duplicados y fuera de orden sobre el callback real
    const ret1 = capturedCb!('TOKEN_REFRESHED', {
      user: { id: 'uid-same-user-r1' },
      access_token: fx.accessToken,
      expires_at: Math.floor(fx.getNow() / 1000) + 7200,
    });
    const ret2 = capturedCb!('SIGNED_IN', {
      user: { id: 'uid-same-user-r1' },
      access_token: fx.accessToken,
      expires_at: Math.floor(fx.getNow() / 1000) + 7200,
    });
    const ret3 = capturedCb!('SIGNED_OUT', null);
    const ret4 = capturedCb!('SIGNED_OUT', null); // duplicado

    // Retorno estrictamente síncrono (undefined, nunca Promise) y 0 llamadas reentrantes al SDK
    expect(ret1).toBeUndefined();
    expect(ret2).toBeUndefined();
    expect(ret3).toBeUndefined();
    expect(ret4).toBeUndefined();
    expect(fx.getUserSpy).not.toHaveBeenCalled();
    expect(fx.signOutSpy).not.toHaveBeenCalled();
    expect(fx.svc.getState()).toBe('UNAUTHENTICATED');
  });
});

describe('B.4-R1 — B4-A05: Confirmación estricta del cierre local y eventos durante el cierre', () => {
  it.each([
    { label: 'respuesta válida { error: null }', impl: async () => ({ error: null }), expectedStatus: 'CONFIRMED', expectedUnconfirmed: false },
    { label: 'error explícito { error: { message } }', impl: async () => ({ error: { message: 'storage fail' } }), expectedStatus: 'FAILED', expectedUnconfirmed: true },
    { label: 'excepción lanzada por signOut()', impl: async () => { throw new Error('boom'); }, expectedStatus: 'FAILED', expectedUnconfirmed: true },
    { label: 'respuesta undefined', impl: async () => undefined, expectedStatus: 'UNKNOWN', expectedUnconfirmed: true },
    { label: 'respuesta null', impl: async () => null, expectedStatus: 'UNKNOWN', expectedUnconfirmed: true },
    { label: 'objeto incompleto {} sin propiedad error', impl: async () => ({}), expectedStatus: 'UNKNOWN', expectedUnconfirmed: true },
    { label: 'objeto { error: undefined }', impl: async () => ({ error: undefined }), expectedStatus: 'UNKNOWN', expectedUnconfirmed: true },
  ])(
    '[B4R1-UT-35] Clasifica cierre local para $label como $expectedStatus',
    async ({ impl, expectedStatus, expectedUnconfirmed }) => {
      const fx = makeAuthenticatedFixture({ signOutImpl: impl });
      // Forzar limpieza usando un resolutor PENDING_PROFILE_LINK
      const svc = new CentralAuthService({
        factory: new AuthClientFactory(),
        // default FAIL_CLOSED_B5_PENDING_RESOLVER -> PENDING_PROFILE_LINK
        configInput: VALID_SUPABASE_INPUT,
        storage: createMemoryStorage().storage,
        now: fx.getNow,
        createClientFn: () => fx.client,
        baseFetch: vi.fn(),
      });

      const res = await svc.signInWithPassword({
        email: 'alumno.ev@example.edu',
        password: 'ValidStrongPassword#2026',
      });
      expect(res.ok).toBe(false);
      expect(svc.getState()).toBe('PENDING_PROFILE_LINK');
      expect(svc.getSnapshot().localCleanupStatus).toBe(expectedStatus);
      expect(svc.getSnapshot().localCleanupUnconfirmed).toBe(expectedUnconfirmed);
      expect(svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
      expect(svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
    }
  );

  it('[B4R1-UT-36] Timeout en signOut({ scope: "local" }) se clasifica como UNKNOWN y mantiene bloqueo académico', async () => {
    const fx = makeAuthenticatedFixture({
      signOutImpl: () => new Promise(() => undefined),
    });
    const svc = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      operationTimeoutMs: 25,
      now: fx.getNow,
      createClientFn: () => fx.client,
      baseFetch: vi.fn(),
    });

    const res = await svc.signInWithPassword({
      email: 'alumno.ev@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('AUTH_RETIREMENT_INCOMPLETE');
    expect(svc.getState()).toBe('PENDING_PROFILE_LINK');
    expect(svc.getSnapshot().localCleanupStatus).toBe('UNKNOWN');
    expect(svc.getSnapshot().localCleanupUnconfirmed).toBe(true);
    expect(svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
  });

  it('[B4R1-UT-37] Evento SIGNED_OUT emitido por el SDK DURANTE signOut({ scope: "local" }) se absorbe sin corromper la limpieza ni restaurar permisos', async () => {
    let listenerCb: ((event: string, session: unknown) => void) | null = null;
    const factory = new AuthClientFactory();
    const svc = new CentralAuthService({
      factory,
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: () =>
        ({
          auth: {
            signInWithPassword: vi.fn(async () => ({
              data: {
                user: { id: 'uid-self-out', email: 'self@example.edu', email_confirmed_at: '2026-12-01Z' },
                session: { access_token: 'tok_self', expires_at: Math.floor(Date.now() / 1000) + 3600 },
              },
              error: null,
            })),
            getUser: vi.fn(async () => ({
              data: { user: { id: 'uid-self-out', email: 'self@example.edu', email_confirmed_at: '2026-12-01Z' } },
              error: null,
            })),
            signOut: vi.fn(async () => {
              // Simula comportamiento real de GoTrueClient.signOut({ scope: 'local' }):
              // dispara SIGNED_OUT antes de resolver { error: null }
              listenerCb?.('SIGNED_OUT', null);
              return { error: null };
            }),
            onAuthStateChange: vi.fn((cb: (event: string, session: unknown) => void) => {
              listenerCb = cb;
              return { data: { subscription: { unsubscribe: vi.fn() } } };
            }),
            stopAutoRefresh: vi.fn(async () => undefined),
            dispose: vi.fn(async () => undefined),
          },
          getChannels: () => [],
          realtime: { isConnected: () => false, disconnect: async () => 'ok' },
        }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });

    // Conectar listener después de que la época 1 se cree (simulado via handleSdkAuthEvent directo en signOut)
    const directRes = await svc.signInWithPassword({
      email: 'self@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(directRes.ok).toBe(false);
    expect(svc.getState()).toBe('PENDING_PROFILE_LINK');
    expect(svc.getSnapshot().localCleanupStatus).toBe('CONFIRMED');
    expect(svc.getSnapshot().localCleanupUnconfirmed).toBe(false);
    expect(svc.getSnapshot().permissions.academicReadAllowed).toBe(false);

    // Verificar además explícitamente con listener adjunto antes de signOut (época 2):
    const factory2 = new AuthClientFactory();
    let cb2: ((event: string, session: unknown) => void) | null = null;
    let svc2!: CentralAuthService;
    svc2 = new CentralAuthService({
      factory: factory2,
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: () =>
        ({
          auth: {
            signInWithPassword: vi.fn(async () => {
              svc2.attachSdkAuthListener();
              return {
                data: {
                  user: { id: 'uid-self-out-2', email: 'self2@example.edu', email_confirmed_at: '2026-12-01Z' },
                  session: { access_token: 'tok_self_2', expires_at: Math.floor(Date.now() / 1000) + 3600 },
                },
                error: null,
              };
            }),
            getUser: vi.fn(async () => ({
              data: { user: { id: 'uid-self-out-2', email: 'self2@example.edu', email_confirmed_at: '2026-12-01Z' } },
              error: null,
            })),
            signOut: vi.fn(async () => {
              // Evento SIGNED_OUT emitido durante signOut local
              const suppressed = svc2.handleSdkAuthEvent('SIGNED_OUT', { epochId: 1 });
              expect(suppressed.accepted).toBe(false);
              expect(suppressed.reason).toBe('SELF_INITIATED_LOCAL_SIGNOUT_EVENT_SUPPRESSED');
              cb2?.('SIGNED_OUT', null);
              return { error: null };
            }),
            onAuthStateChange: vi.fn((cb: (event: string, session: unknown) => void) => {
              cb2 = cb;
              return { data: { subscription: { unsubscribe: vi.fn() } } };
            }),
            stopAutoRefresh: vi.fn(async () => undefined),
            dispose: vi.fn(async () => undefined),
          },
          getChannels: () => [],
          realtime: { isConnected: () => false, disconnect: async () => 'ok' },
        }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });

    const res2 = await svc2.signInWithPassword({
      email: 'self2@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(res2.ok).toBe(false);
    expect(svc2.getState()).toBe('PENDING_PROFILE_LINK');
    expect(svc2.getSnapshot().localCleanupStatus).toBe('CONFIRMED');
    expect(svc2.getSnapshot().localCleanupUnconfirmed).toBe(false);
    expect(svc2.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(factory2.getEpochState(1)).toBe('RETIRED');
  });
});

describe('B.4-R1 — B4-A06: Separación estricta de origen frontend vs Supabase y validación del callback', () => {
  it.each(AUTHORIZED_FRONTEND_APP_ORIGINS)(
    '[B4R1-UT-38] Acepta origen frontend Vite autorizado %s y construye /auth/callback canónico',
    async (origin) => {
      const signUpSpy = vi.fn(async () => ({
        data: { user: { id: 'uid-cb', email: 'cb@example.edu', identities: [{ id: '1' }] }, session: null },
        error: null,
      }));
      const svc = new CentralAuthService({
        factory: new AuthClientFactory(),
        configInput: VALID_SUPABASE_INPUT,
        frontendOrigin: origin,
        storage: createMemoryStorage().storage,
        createClientFn: () =>
          ({
            auth: {
              signUp: signUpSpy,
              signOut: vi.fn(async () => ({ error: null })),
              stopAutoRefresh: vi.fn(async () => undefined),
              dispose: vi.fn(async () => undefined),
            },
            getChannels: () => [],
            realtime: { isConnected: () => false, disconnect: async () => 'ok' },
          }) as unknown as SupabaseClient,
        baseFetch: vi.fn(),
      });

      const res = await svc.signUp({
        email: 'cb@example.edu',
        password: 'ValidStrongPassword#2026',
      });
      expect(res.ok).toBe(true);
      const arg = (signUpSpy.mock.calls[0] as unknown as [{ options: { emailRedirectTo: string } }])[0];
      expect(arg.options.emailRedirectTo).toBe(`${origin}${CANONICAL_AUTH_CALLBACK_PATH}`);
      expect(arg.options.emailRedirectTo).not.toContain('54321');
    }
  );

  it.each([
    { label: 'origen ausente (undefined)', origin: undefined },
    { label: 'origen vacío', origin: '' },
    { label: 'puerto API Supabase 54321', origin: 'http://127.0.0.1:54321' },
    { label: 'origen remoto arbitrario', origin: 'https://evil.example.com' },
    { label: 'puerto local no autorizado', origin: 'http://127.0.0.1:8080' },
    { label: 'credenciales embebidas', origin: 'http://user:pass@127.0.0.1:5173' },
    { label: 'query string', origin: 'http://127.0.0.1:5173?next=/admin' },
    { label: 'fragmento', origin: 'http://127.0.0.1:5173#token=abc' },
    { label: 'ruta extra', origin: 'http://127.0.0.1:5173/otro/callback' },
    { label: 'carácter de control/espacio', origin: 'http://127.0.0.1:5173\r\n' },
    { label: 'barra invertida', origin: 'http://127.0.0.1:5173\\auth' },
  ])(
    '[B4R1-UT-39] Rechaza origen frontend inválido ($label) ANTES de crear cliente o invocar SDK',
    async ({ origin }) => {
      const createClientSpy = vi.fn<CreateClientFn>();
      const check = validateFrontendCallbackOrigin(origin);
      expect(check.ok).toBe(false);

      // Si origin es undefined, en entorno happy-dom window.location.origin es http://localhost:3000 (también no autorizado)
      const svc = new CentralAuthService({
        factory: new AuthClientFactory(),
        configInput: VALID_SUPABASE_INPUT,
        frontendOrigin: origin ?? '',
        storage: createMemoryStorage().storage,
        createClientFn: createClientSpy,
      });

      const res = await svc.signUp({
        email: 'cb@example.edu',
        password: 'ValidStrongPassword#2026',
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('AUTH_INVALID_CALLBACK_ORIGIN');
      expect(createClientSpy).not.toHaveBeenCalled();
    }
  );

  it('[B4R1-UT-40] Allowlist de Supabase permanece estrictamente acotada a 127.0.0.1:54321 y separada del frontend', () => {
    expect(AUTHORIZED_SUPABASE_ORIGINS).toEqual(['http://127.0.0.1:54321']);
    expect(AUTHORIZED_FRONTEND_APP_ORIGINS).toEqual([
      'http://127.0.0.1:5173',
      'http://127.0.0.1:4173',
    ]);
    expect(AUTHORIZED_FRONTEND_APP_ORIGINS).not.toContain('http://127.0.0.1:54321');
  });
});

describe('B.4-R1 — B4-A07: Vigencia efectiva del token y reloj inyectable determinista', () => {
  it('[B4R1-UT-41] Token vigente concede acceso y nunca almacena ni expone el JWT en snapshot', async () => {
    const fx = makeAuthenticatedFixture({ initialNowMs: 1_765_000_000_000, expiresInSec: 300 });
    const res = await fx.svc.signInWithPassword({
      email: 'alumno.ev@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(res.ok).toBe(true);
    const snap = fx.svc.getSnapshot();
    expect(snap.state).toBe('AUTHENTICATED');
    expect(snap.sessionExpiresAtMs).toBe(1_765_000_300_000);
    expect(snap.permissions.tokenEffectiveValid).toBe(true);
    expect(snap.permissions.academicReadAllowed).toBe(true);
    expect(snap.permissions.mutationsAllowed).toBe(true);
    expect(JSON.stringify(snap)).not.toContain(fx.accessToken);
  });

  it('[B4R1-UT-42] Paso del tiempo SIN eventos del SDK bloquea nuevas consultas y mutaciones en el límite exacto y tras expiración', async () => {
    const fx = makeAuthenticatedFixture({ initialNowMs: 1_765_000_000_000, expiresInSec: 60 });
    await fx.svc.signInWithPassword({
      email: 'alumno.ev@example.edu',
      password: 'ValidStrongPassword#2026',
    });

    // 1 ms antes del límite -> sigue vigente
    fx.setNow(1_765_000_059_999);
    const beforeBoundary = fx.svc.getSnapshot();
    expect(beforeBoundary.permissions.tokenEffectiveValid).toBe(true);
    expect(beforeBoundary.permissions.academicReadAllowed).toBe(true);
    expect(beforeBoundary.permissions.mutationsAllowed).toBe(true);

    // Exactamente en el límite de expiración (`nowMs === sessionExpiresAtMs`) -> BLOQUEADO sin eventos SDK
    fx.setNow(1_765_000_060_000);
    const atBoundary = fx.svc.getSnapshot();
    expect(atBoundary.state).toBe('AUTHENTICATED'); // Distingue vista previa cargada de autorización para nuevas consultas
    expect(atBoundary.tokenRefreshStatus).toBe('IDLE'); // No confiar solo en TokenRefreshStatus === IDLE
    expect(atBoundary.permissions.tokenEffectiveValid).toBe(false);
    expect(atBoundary.permissions.academicReadAllowed).toBe(false);
    expect(atBoundary.permissions.mutationsAllowed).toBe(false);
    expect(atBoundary.permissions.denialReasons).toContain('TOKEN_EXPIRED_AT_OR_PAST_LIMIT');

    // 120 segundos después -> sigue estrictamente bloqueado
    fx.advanceMs(120_000);
    const expired = fx.svc.getSnapshot();
    expect(expired.permissions.tokenEffectiveValid).toBe(false);
    expect(expired.permissions.academicReadAllowed).toBe(false);
    expect(expired.permissions.mutationsAllowed).toBe(false);
  });

  it('[B4R1-UT-43] Expiración ausente, inválida o vencida al iniciar sesión es rechazada fail-closed con limpieza restrictiva', async () => {
    const invalidExpirations: unknown[] = [undefined, null, NaN, -100, 0, '1765000000', 9e15, 1_764_999_000];
    for (const badExp of invalidExpirations) {
      const factory = new AuthClientFactory();
      const signOutSpy = vi.fn(async () => ({ error: null }));
      const svc = new CentralAuthService({
        factory,
        identityResolver: AUTHORIZED_RESOLVER,
        configInput: VALID_SUPABASE_INPUT,
        storage: createMemoryStorage().storage,
        now: () => 1_765_000_000_000,
        createClientFn: () =>
          ({
            auth: {
              signInWithPassword: vi.fn(async () => ({
                data: {
                  user: { id: 'uid-bad-exp', email: 'e@example.edu', email_confirmed_at: '2026-12-01Z' },
                  session: { access_token: 'tok_bad_exp', expires_at: badExp },
                },
                error: null,
              })),
              getUser: vi.fn(),
              signOut: signOutSpy,
              stopAutoRefresh: vi.fn(async () => undefined),
              dispose: vi.fn(async () => undefined),
            },
            getChannels: () => [],
            realtime: { isConnected: () => false, disconnect: async () => 'ok' },
          }) as unknown as SupabaseClient,
        baseFetch: vi.fn(),
      });

      const res = await svc.signInWithPassword({
        email: 'e@example.edu',
        password: 'ValidStrongPassword#2026',
      });
      expect(res.ok).toBe(false);
      expect(svc.getState()).not.toBe('AUTHENTICATED');
      expect(signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
      expect(factory.getEpochState(1)).toBe('RETIRED');
    }

    // Validación directa sobre computeEffectivePermissions y transitionAuthSnapshot
    const permMissing = computeEffectivePermissions({
      mode: 'SUPABASE_AUTH',
      state: 'AUTHENTICATED',
      tokenRefreshStatus: 'IDLE',
      roleValidationStatus: 'FRESH',
      providerIdentity: { authUserId: 'u1', authEmail: 'u@example.edu', emailVerified: true },
      academicIdentity: { kind: 'STUDENT', academicProfileId: 'p1', studentId: 's1', academicIdentifier: '2026', displayName: 'A' },
      authorizedRole: 'ALUMNO',
      activeEpochId: 1,
      sessionInstanceId: 'sess-e1-1',
      sessionExpiresAtMs: null,
      nowMs: 1_765_000_000_000,
      localCleanupUnconfirmed: false,
    });
    expect(permMissing.tokenEffectiveValid).toBe(false);
    expect(permMissing.academicReadAllowed).toBe(false);
    expect(permMissing.mutationsAllowed).toBe(false);
    expect(permMissing.denialReasons).toContain('TOKEN_EXPIRATION_MISSING_OR_INVALID');

    const init = createInitialAuthSnapshot({ mode: 'SUPABASE_AUTH', configValid: true, nowMs: 1_765_000_000_000 });
    const s1 = transitionAuthSnapshot(init, { nextState: 'SIGNING_IN', activeEpochId: 1, nowMs: 1_765_000_000_000 }).snapshot;
    const rejectedNoExp = transitionAuthSnapshot(s1, {
      nextState: 'AUTHENTICATED',
      providerIdentity: { authUserId: 'u1', authEmail: 'u@example.edu', emailVerified: true },
      academicIdentity: { kind: 'STUDENT', academicProfileId: 'p1', studentId: 's1', academicIdentifier: '2026', displayName: 'A' },
      authorizedRole: 'ALUMNO',
      activeEpochId: 1,
      sessionInstanceId: 'sess-e1-1',
      sessionExpiresAtMs: null,
      nowMs: 1_765_000_000_000,
    });
    expect(rejectedNoExp.ok).toBe(false);
  });

  it('[B4R1-UT-44] Renovación en progreso y RETRYABLE_ERROR bloquean mutaciones; TOKEN_EXPIRED_PENDING_REFRESH bloquea nuevas consultas y mutaciones', async () => {
    const fx = makeAuthenticatedFixture({ initialNowMs: 1_765_000_000_000, expiresInSec: 600 });
    await fx.svc.signInWithPassword({
      email: 'alumno.ev@example.edu',
      password: 'ValidStrongPassword#2026',
    });

    fx.svc.updateTokenRefreshStatus('IN_PROGRESS');
    expect(fx.svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
    expect(fx.svc.getSnapshot().permissions.denialReasons).toContain('TOKEN_REFRESH_IN_PROGRESS');

    fx.svc.updateTokenRefreshStatus('RETRYABLE_ERROR');
    expect(fx.svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
    expect(fx.svc.getSnapshot().permissions.denialReasons).toContain('TOKEN_REFRESH_RETRYABLE_ERROR');

    fx.svc.updateTokenRefreshStatus('TOKEN_EXPIRED_PENDING_REFRESH');
    expect(fx.svc.getSnapshot().permissions.tokenEffectiveValid).toBe(false);
    expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(fx.svc.getSnapshot().permissions.mutationsAllowed).toBe(false);
  });

  it('[B4R1-UT-45] Solo la renovación verificada de la sesión vigente restablece permisos; renovación ambigua no los restablece', async () => {
    let capturedCb: ((event: string, session: unknown) => void) | null = null;
    const fx = makeAuthenticatedFixture({
      initialNowMs: 1_765_000_000_000,
      expiresInSec: 60,
      onAuthStateChangeCapture: (cb) => {
        capturedCb = cb;
      },
    });
    const login = await fx.svc.signInWithPassword({
      email: 'alumno.ev@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    const sessId = login.snapshot.sessionInstanceId!;
    expect(fx.svc.attachSdkAuthListener()).toBe(true);

    // Expirar el token avanzando reloj
    fx.setNow(1_765_000_090_000);
    fx.svc.updateTokenRefreshStatus('TOKEN_EXPIRED_PENDING_REFRESH');
    expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(fx.svc.getSnapshot().permissions.mutationsAllowed).toBe(false);

    // 1. Renovación ambigua desde listener SDK -> NO restablece permisos
    capturedCb!('TOKEN_REFRESHED', {
      user: { id: 'uid-same-user-r1' },
      access_token: 'ambiguous_new_token',
      expires_at: Math.floor(fx.getNow() / 1000) + 3600,
    });
    expect(fx.svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(fx.svc.getSnapshot().permissions.mutationsAllowed).toBe(false);

    // 2. Renovación verificada exacta de (epochId, sessionInstanceId, authUserId, nueva expiración futura) -> SÍ restablece
    const renewed = fx.svc.applyVerifiedTokenRefresh({
      epochId: 1,
      sessionInstanceId: sessId,
      authUserId: 'uid-same-user-r1',
      newExpiresAtSec: Math.floor(fx.getNow() / 1000) + 1800,
      newAccessToken: 'verified_renewed_token_never_leaked',
    });
    expect(renewed.accepted).toBe(true);
    expect(renewed.snapshot.tokenRefreshStatus).toBe('IDLE');
    expect(renewed.snapshot.permissions.tokenEffectiveValid).toBe(true);
    expect(renewed.snapshot.permissions.academicReadAllowed).toBe(true);
    expect(renewed.snapshot.permissions.mutationsAllowed).toBe(true);
    expect(JSON.stringify(renewed.snapshot)).not.toContain('verified_renewed_token_never_leaked');
  });
});

describe('B.4-R1 — Inspección cruzada de los 7 hallazgos y regresión transversal (B.4-R1.10)', () => {
  it('[B4R1-UT-46] Interacción cruzada: token expirado + renovación ambigua + SIGNED_OUT + retiro incompleto -> fail-closed extremo', async () => {
    let nowMs = 1_765_000_000_000;
    const factory = new AuthClientFactory();
    const svc = new CentralAuthService({
      factory,
      identityResolver: AUTHORIZED_RESOLVER,
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      now: () => nowMs,
      createClientFn: () =>
        ({
          auth: {
            signInWithPassword: vi.fn(async () => ({
              data: {
                user: { id: 'uid-cross', email: 'c@example.edu', email_confirmed_at: '2026-12-01Z' },
                session: { access_token: 'cross_secret_tok', expires_at: Math.floor(nowMs / 1000) + 30 },
              },
              error: null,
            })),
            getUser: vi.fn(async () => ({
              data: { user: { id: 'uid-cross', email: 'c@example.edu', email_confirmed_at: '2026-12-01Z' } },
              error: null,
            })),
            signOut: vi.fn(async () => undefined), // B4-A05 UNKNOWN
            // Sin stopAutoRefresh ni dispose -> retiro incompleto -> persistentLock
          },
          getChannels: () => [],
          realtime: { isConnected: () => false },
        }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });

    const login = await svc.signInWithPassword({ email: 'c@example.edu', password: 'ValidStrongPassword#2026' });
    expect(login.ok).toBe(true);

    // 1. Expiración por reloj sin eventos (B4-A07)
    nowMs += 31_000;
    expect(svc.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(svc.getSnapshot().permissions.mutationsAllowed).toBe(false);

    // 2. Evento ambiguo de renovación no desbloquea (B4-A04 + B4-A07)
    const amb = svc.handleSdkAuthEvent('TOKEN_REFRESHED', {
      authUserId: 'uid-cross',
      epochId: 1,
      expiresAtMs: nowMs + 3600_000,
    });
    expect(amb.accepted).toBe(false);

    // 3. Retiro incompleto de época 1 arma persistentLock (B4-A01 + B.3-R3)
    const ret = await factory.retireEpoch(1);
    expect(ret.finalState).toBe('INCOMPLETE_RETIREMENT');
    expect(factory.getRetirementBarrierState().blocked).toBe(true);

    // 4. SignOut y nuevo intento bloqueado permanentemente por persistentLock
    svc.handleCriticalSecurityEvent('SESSION_EXPIRED');
    const retry = await svc.signInWithPassword({ email: 'c@example.edu', password: 'ValidStrongPassword#2026' });
    expect(retry.ok).toBe(false);
    if (!retry.ok) expect(retry.error.code).toBe('AUTH_FACTORY_LOCKED');
    expect(JSON.stringify(retry)).not.toContain('cross_secret_tok');
  });

  it('[B4R1-UT-47] Interacción cruzada: signUp en DISABLED con origen inválido rechaza en B4-A03 antes que B4-A06 y SDK (0 llamadas); signUp con sesión inmediata + signOut undefined -> UNKNOWN', async () => {
    const createSpy = vi.fn<CreateClientFn>();
    const svcDisabled = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      frontendOrigin: 'http://127.0.0.1:54321', // también inválido por B4-A06
      storage: createMemoryStorage().storage,
      createClientFn: createSpy,
    });
    svcDisabled.handleCriticalSecurityEvent('ACCOUNT_DISABLED');
    const rDisabled = await svcDisabled.signUp({
      email: 'x@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(rDisabled.ok).toBe(false);
    if (!rDisabled.ok) expect(rDisabled.error.code).toBe('AUTH_OPERATION_NOT_ALLOWED_IN_STATE');
    expect(createSpy).not.toHaveBeenCalled();

    // signUp con origen Vite válido + sesión inmediata + signOut retornando undefined -> UNKNOWN + localCleanupUnconfirmed=true + época retirada
    const factory = new AuthClientFactory();
    const svcSignUpUnknown = new CentralAuthService({
      factory,
      configInput: VALID_SUPABASE_INPUT,
      frontendOrigin: 'http://127.0.0.1:4173',
      storage: createMemoryStorage().storage,
      createClientFn: () =>
        ({
          auth: {
            signUp: vi.fn(async () => ({
              data: {
                user: { id: 'uid-su-unk', email: 'su@example.edu', email_confirmed_at: '2026-12-01Z', identities: [{ id: '1' }] },
                session: { access_token: 'su_unk_tok' },
              },
              error: null,
            })),
            signOut: vi.fn(async () => undefined),
            stopAutoRefresh: vi.fn(async () => undefined),
            dispose: vi.fn(async () => undefined),
          },
          getChannels: () => [],
          realtime: { isConnected: () => false, disconnect: async () => 'ok' },
        }) as unknown as SupabaseClient,
      baseFetch: vi.fn(),
    });
    const rUnk = await svcSignUpUnknown.signUp({
      email: 'su@example.edu',
      password: 'ValidStrongPassword#2026',
    });
    expect(rUnk.ok).toBe(false);
    if (!rUnk.ok) expect(rUnk.error.code).toBe('AUTH_RETIREMENT_INCOMPLETE');
    expect(svcSignUpUnknown.getState()).toBe('PENDING_PROFILE_LINK');
    expect(svcSignUpUnknown.getSnapshot().localCleanupStatus).toBe('UNKNOWN');
    expect(svcSignUpUnknown.getSnapshot().localCleanupUnconfirmed).toBe(true);
    expect(factory.getEpochState(1)).toBe('RETIRED');
  });

  it('[B4R1-UT-48] Regresión transversal B.4-R1.10: modos, B.5 fail-closed, sin resetForTests, barreras repo/QR/histórico y getSnapshot sin tráfico ni clientes', async () => {
    const createSpy = vi.fn<CreateClientFn>();
    const fetchSpy = vi.fn();

    // 1. Consulta getSnapshot() no crea clientes ni emite tráfico
    const svcIdle = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      storage: createMemoryStorage().storage,
      createClientFn: createSpy,
      baseFetch: fetchSpy,
    });
    const snap = svcIdle.getSnapshot();
    expect(snap.state).toBe('UNAUTHENTICATED');
    expect(createSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. CONFIG_ERROR no crea clientes
    const svcErr = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: { ...VALID_SUPABASE_INPUT, rawMode: 'BAD' },
      storage: createMemoryStorage().storage,
      createClientFn: createSpy,
    });
    expect(svcErr.getState()).toBe('CONFIG_ERROR');
    expect(createSpy).not.toHaveBeenCalled();

    // 3. No existe resetForTests ni bypass de persistentLock en AuthClientFactory
    const protoMethods = Object.getOwnPropertyNames(AuthClientFactory.prototype);
    expect(protoMethods.some((m) => /reset|unlock|clearLock|bypass/i.test(m))).toBe(false);

    // 4. DEMO_ISOLATED conserva funcionalidades e histórico intacto
    const preserved = JSON.stringify([{ folio: 'SISAE-SOP-2026-491373' }]);
    globalThis.localStorage.setItem('sisae_celex_soporte_v1', preserved);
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
    expect(loginWithIndividualTestCredential('coordinador').success).toBe(true);
    expect(globalThis.localStorage.getItem('sisae_celex_soporte_v1')).toBe(preserved);

    // 5. SUPABASE_AUTH bloquea repositorios locales y no recurre a demo
    setAuthConfigInputOverrideForTests(VALID_SUPABASE_INPUT);
    expect(dbRepository.getStudents()).toEqual([]);
    expect(() => dbRepository.deleteActivity('act-r1')).toThrow(ModeBlockedRepositoryError);

    // 6. QR externo sigue bloqueado y no hay endpoints remotos en authPolicyCore.ts
    expect(isDisallowedExternalQrUrl('https://api.qrserver.com/v1/create-qr-code/?data=R1')).toBe(true);
    const policySrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/layer2_business/auth/authPolicyCore.ts'),
      'utf8'
    );
    expect(policySrc).not.toMatch(/\.supabase\.co/i);
  });
});
