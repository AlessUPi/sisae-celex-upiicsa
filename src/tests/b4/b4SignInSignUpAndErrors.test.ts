import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthConfigInput, StorageLike } from '../../layer2_business/auth/authContracts';
import type {
  AuthorizationDecision,
  IdentityAuthorizationResolver,
} from '../../layer2_business/auth/authStateContracts';
import {
  CANONICAL_AUTH_CALLBACK_PATH,
  CentralAuthService,
} from '../../layer2_business/auth/centralAuthService';
import { AuthClientFactory } from '../../layer3_data/auth/authClientFactory';

const VALID_SUPABASE_INPUT: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'http://127.0.0.1:54321',
  rawSupabaseKey: 'sb_publishable_synthetic_b4_signin_key_001',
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

function makeMockSdkClient(overrides: Record<string, unknown> = {}): SupabaseClient {
  const defaultAuth = {
    signInWithPassword: vi.fn(async () => ({
      data: {
        user: {
          id: 'uid-syn-1',
          email: 'alumno@example.edu',
          email_confirmed_at: '2026-12-01T12:00:00Z',
          user_metadata: { role: 'ADMIN', is_admin: true },
        },
        session: {
          access_token: 'synthetic_access_token_must_never_appear_in_public_state',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        },
      },
      error: null,
    })),
    getUser: vi.fn(async () => ({
      data: {
        user: {
          id: 'uid-syn-1',
          email: 'alumno@example.edu',
          email_confirmed_at: '2026-12-01T12:00:00Z',
          user_metadata: { role: 'ADMIN', is_admin: true },
        },
      },
      error: null,
    })),
    signUp: vi.fn(async () => ({
      data: {
        user: { id: 'uid-new-1', email: 'nuevo@example.edu', identities: [{ id: 'id-1' }] },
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

function makeResolver(decision: AuthorizationDecision): IdentityAuthorizationResolver {
  return {
    resolveIdentityAndAuthorization: vi.fn(async () => decision),
  };
}

describe('B.4.5 y B.4.6 — Flujos de inicio de sesión y registro simulados (integración simulada)', () => {
  it('[B4-UT-07] Inicio de sesión (Escenarios 24-29): autorizado, credenciales inválidas, correo no verificado, sin vínculo, deshabilitado y rol no autorizado', async () => {
    const storage = createMemoryStorage();

    // Escenario 24: Credenciales válidas + resolutor B.5 simulado autorizado -> AUTHENTICATED
    const authResolver = makeResolver({
      status: 'AUTHORIZED',
      role: 'ALUMNO',
      academicLink: {
        kind: 'STUDENT',
        academicProfileId: 'alu-p-1',
        studentId: 'alu-1',
        academicIdentifier: '2026601234',
        displayName: 'Alumno Verificado',
      },
      validatedAtMs: Date.now(),
    });
    const svcOk = new CentralAuthService({
      factory: new AuthClientFactory(),
      identityResolver: authResolver,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => makeMockSdkClient(),
      baseFetch: vi.fn(),
    });
    const resOk = await svcOk.signInWithPassword({
      email: 'alumno@example.edu',
      password: 'StrongRealPassword#2026',
    });
    expect(resOk.ok).toBe(true);
    expect(resOk.state).toBe('AUTHENTICATED');
    expect(resOk.snapshot.authorizedRole).toBe('ALUMNO');
    expect(resOk.snapshot.academicIdentity?.kind).toBe('STUDENT');
    expect(resOk.snapshot.permissions.academicReadAllowed).toBe(true);
    expect(resOk.snapshot.permissions.mutationsAllowed).toBe(true);

    // Escenario 25: Credenciales inválidas -> mensaje genérico no enumerativo
    const svcBadCreds = new CentralAuthService({
      factory: new AuthClientFactory(),
      identityResolver: authResolver,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            signInWithPassword: vi.fn(async () => ({
              data: { user: null, session: null },
              error: { message: 'Invalid login credentials - user does not exist in db' },
            })),
          },
        }),
      baseFetch: vi.fn(),
    });
    const resBad = await svcBadCreds.signInWithPassword({
      email: 'inexistente@example.edu',
      password: 'StrongRealPassword#2026',
    });
    expect(resBad.ok).toBe(false);
    if (!resBad.ok) {
      expect(resBad.error.code).toBe('AUTH_INVALID_CREDENTIALS');
      expect(resBad.error.userMessage).not.toContain('does not exist');
    }

    // Escenario 26: Correo no verificado -> PENDING_EMAIL_VERIFICATION + signOut local
    const unverifiedSignOut = vi.fn(async () => ({ error: null }));
    const svcUnverified = new CentralAuthService({
      factory: new AuthClientFactory(),
      identityResolver: authResolver,
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            getUser: vi.fn(async () => ({
              data: { user: { id: 'uid-syn-1', email: 'alumno@example.edu', email_confirmed_at: null } },
              error: null,
            })),
            signOut: unverifiedSignOut,
          },
        }),
      baseFetch: vi.fn(),
    });
    const resUnverified = await svcUnverified.signInWithPassword({
      email: 'alumno@example.edu',
      password: 'StrongRealPassword#2026',
    });
    expect(resUnverified.ok).toBe(false);
    expect(svcUnverified.getState()).toBe('PENDING_EMAIL_VERIFICATION');
    expect(unverifiedSignOut).toHaveBeenCalledWith({ scope: 'local' });

    // Escenario 27: Identidad sin vinculación académica -> PENDING_PROFILE_LINK + cierre local (DR-02)
    const unlinkedSignOut = vi.fn(async () => ({ error: null }));
    const svcUnlinked = new CentralAuthService({
      factory: new AuthClientFactory(),
      identityResolver: makeResolver({ status: 'PENDING_PROFILE_LINK', reasonCode: 'PROFILE_NOT_LINKED' }),
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => makeMockSdkClient({ auth: { signOut: unlinkedSignOut } }),
      baseFetch: vi.fn(),
    });
    const resUnlinked = await svcUnlinked.signInWithPassword({
      email: 'alumno@example.edu',
      password: 'StrongRealPassword#2026',
    });
    expect(resUnlinked.ok).toBe(false);
    expect(svcUnlinked.getState()).toBe('PENDING_PROFILE_LINK');
    expect(svcUnlinked.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(unlinkedSignOut).toHaveBeenCalledWith({ scope: 'local' });

    // Escenario 28: Usuario deshabilitado -> DISABLED
    const svcDisabled = new CentralAuthService({
      factory: new AuthClientFactory(),
      identityResolver: makeResolver({ status: 'DISABLED', reasonCode: 'ACCOUNT_DISABLED' }),
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => makeMockSdkClient(),
      baseFetch: vi.fn(),
    });
    const resDisabled = await svcDisabled.signInWithPassword({
      email: 'alumno@example.edu',
      password: 'StrongRealPassword#2026',
    });
    expect(resDisabled.ok).toBe(false);
    expect(svcDisabled.getState()).toBe('DISABLED');
    expect(svcDisabled.getSnapshot().permissions.academicReadAllowed).toBe(false);

    // Escenario 29: Rol no autorizado -> bloqueado sin acceso
    const svcUnauthRole = new CentralAuthService({
      factory: new AuthClientFactory(),
      identityResolver: makeResolver({ status: 'UNAUTHORIZED_ROLE', reasonCode: 'ROLE_NOT_AUTHORIZED' }),
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => makeMockSdkClient(),
      baseFetch: vi.fn(),
    });
    const resUnauthRole = await svcUnauthRole.signInWithPassword({
      email: 'alumno@example.edu',
      password: 'StrongRealPassword#2026',
    });
    expect(resUnauthRole.ok).toBe(false);
    if (!resUnauthRole.ok) expect(resUnauthRole.error.code).toBe('AUTH_ROLE_NOT_AUTHORIZED');
    expect(svcUnauthRole.getSnapshot().permissions.academicReadAllowed).toBe(false);
  });

  it('[B4-UT-08] Inicio de sesión resiliencia y seguridad (Escenarios 30-35): conexión, timeout, getUser rechazado, metadatos sin privilegio, contraseña genérica y sesión inválida', async () => {
    const storage = createMemoryStorage();

    // Escenario 30: Error de conexión
    const svcConn = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: { signInWithPassword: vi.fn(async () => { throw new Error('network failed to fetch'); }) },
        }),
      baseFetch: vi.fn(),
    });
    const resConn = await svcConn.signInWithPassword({
      email: 'alumno@example.edu',
      password: 'StrongRealPassword#2026',
    });
    expect(resConn.ok).toBe(false);
    if (!resConn.ok) expect(resConn.error.code).toBe('AUTH_CONNECTION_ERROR');
    expect(svcConn.getState()).toBe('CONNECTION_ERROR');

    // Escenario 31: Timeout acotado
    const svcTimeout = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      storage,
      operationTimeoutMs: 25,
      createClientFn: () =>
        makeMockSdkClient({
          auth: { signInWithPassword: vi.fn(() => new Promise(() => undefined)) },
        }),
      baseFetch: vi.fn(),
    });
    const resTimeout = await svcTimeout.signInWithPassword({
      email: 'alumno@example.edu',
      password: 'StrongRealPassword#2026',
    });
    expect(resTimeout.ok).toBe(false);
    if (!resTimeout.ok) expect(resTimeout.error.code).toBe('AUTH_TIMEOUT');
    expect(svcTimeout.getState()).toBe('CONNECTION_ERROR');

    // Escenario 32: getUser() rechazado impide promover a AUTHENTICATED
    const svcGetUserFail = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: { message: 'invalid jwt' } })) },
        }),
      baseFetch: vi.fn(),
    });
    const resGetUser = await svcGetUserFail.signInWithPassword({
      email: 'alumno@example.edu',
      password: 'StrongRealPassword#2026',
    });
    expect(resGetUser.ok).toBe(false);
    expect(svcGetUserFail.getState()).toBe('UNAUTHENTICATED');

    // Escenario 33: user_metadata con role:'ADMIN' NO concede privilegios (resolutor asigna ALUMNO o bloquea)
    const svcMetaIgnored = new CentralAuthService({
      factory: new AuthClientFactory(),
      // Sin resolutor B.5 -> FAIL_CLOSED_B5_PENDING_RESOLVER ignora user_metadata:{role:'ADMIN'}
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => makeMockSdkClient(),
      baseFetch: vi.fn(),
    });
    const resMeta = await svcMetaIgnored.signInWithPassword({
      email: 'alumno@example.edu',
      password: 'StrongRealPassword#2026',
    });
    expect(resMeta.ok).toBe(false);
    expect(svcMetaIgnored.getSnapshot().authorizedRole).toBeNull();
    expect(svcMetaIgnored.getSnapshot().permissions.academicReadAllowed).toBe(false);

    // Escenario 34: Contraseña genérica rechazada en modo real con 0 llamadas a SDK
    const signInSpy = vi.fn();
    const svcGeneric = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () => makeMockSdkClient({ auth: { signInWithPassword: signInSpy } }),
      baseFetch: vi.fn(),
    });
    const resGeneric = await svcGeneric.signInWithPassword({
      email: 'alumno@example.edu',
      password: 'admin123',
    });
    expect(resGeneric.ok).toBe(false);
    if (!resGeneric.ok) expect(resGeneric.error.code).toBe('AUTH_GENERIC_PASSWORD_FORBIDDEN');
    expect(signInSpy).not.toHaveBeenCalled();

    // Escenario 35: Resultado del SDK sin sesión válida rechazado como respuesta ambigua
    const svcNoSess = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            signInWithPassword: vi.fn(async () => ({
              data: { user: { id: 'uid-syn-1' }, session: null },
              error: null,
            })),
          },
        }),
      baseFetch: vi.fn(),
    });
    const resNoSess = await svcNoSess.signInWithPassword({
      email: 'alumno@example.edu',
      password: 'StrongRealPassword#2026',
    });
    expect(resNoSess.ok).toBe(false);
    if (!resNoSess.ok) expect(resNoSess.error.code).toBe('AUTH_PROVIDER_AMBIGUOUS_RESPONSE');
  });

  it('[B4-UT-09] Registro y verificación (Escenarios 36-42): verificación pendiente, sin acceso, rechazado, ambiguo, sin autoasignación de roles, DR-02 y fallo de cierre local RC-B21-03', async () => {
    const storage = createMemoryStorage();

    // Escenarios 36, 37 y 40: Registro con verificación pendiente, callback canónico /auth/callback, sin acceso y sin autoasignación de rol
    const signUpSpy = vi.fn(async () => ({
      data: {
        user: { id: 'uid-reg-1', email: 'aspirante@example.edu', identities: [{ id: 'ident-1' }] },
        session: null,
      },
      error: null,
    }));
    const svcReg = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      frontendOrigin: 'http://127.0.0.1:5173',
      storage,
      createClientFn: () => makeMockSdkClient({ auth: { signUp: signUpSpy } }),
      baseFetch: vi.fn(),
    });
    const resReg = await svcReg.signUp({
      email: 'aspirante@example.edu',
      password: 'StrongSignupPassword#2026',
      requestedRole: 'ADMIN',
    });
    expect(resReg.ok).toBe(true);
    expect(resReg.state).toBe('PENDING_EMAIL_VERIFICATION');
    expect(resReg.snapshot.permissions.academicReadAllowed).toBe(false);
    expect(resReg.snapshot.permissions.mutationsAllowed).toBe(false);
    expect(resReg.snapshot.authorizedRole).toBeNull();

    // Comprobar que el SDK recibió callback canónico frontend `/auth/callback` (B4-A06) y NINGÚN campo `data` o rol
    const signUpArg = (signUpSpy.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    const opts = signUpArg.options as Record<string, unknown>;
    expect(opts.emailRedirectTo).toBe(`http://127.0.0.1:5173${CANONICAL_AUTH_CALLBACK_PATH}`);
    expect(opts.data).toBeUndefined();

    // Escenario 38: Registro rechazado por proveedor
    const svcRej = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      frontendOrigin: 'http://127.0.0.1:5173',
      storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            signUp: vi.fn(async () => ({
              data: { user: null, session: null },
              error: { message: 'User already registered' },
            })),
          },
        }),
      baseFetch: vi.fn(),
    });
    const resRej = await svcRej.signUp({
      email: 'aspirante@example.edu',
      password: 'StrongSignupPassword#2026',
    });
    expect(resRej.ok).toBe(false);
    if (!resRej.ok) expect(resRej.error.code).toBe('AUTH_REGISTRATION_REJECTED');

    // Escenario 39: Respuesta ambigua (arreglo identities vacío ofuscado)
    const svcAmbig = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      frontendOrigin: 'http://127.0.0.1:5173',
      storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            signUp: vi.fn(async () => ({
              data: { user: { id: 'uid-ambig', identities: [] }, session: null },
              error: null,
            })),
          },
        }),
      baseFetch: vi.fn(),
    });
    const resAmbig = await svcAmbig.signUp({
      email: 'aspirante@example.edu',
      password: 'StrongSignupPassword#2026',
    });
    expect(resAmbig.ok).toBe(false);
    if (!resAmbig.ok) expect(resAmbig.error.code).toBe('AUTH_PROVIDER_AMBIGUOUS_RESPONSE');

    // Escenario 41: Sesión inmediata sin vinculación académica -> cierre local (DR-02) y PENDING_PROFILE_LINK
    const localOutOk = vi.fn(async () => ({ error: null }));
    const svcLink = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      frontendOrigin: 'http://127.0.0.1:5173',
      storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            signUp: vi.fn(async () => ({
              data: {
                user: { id: 'uid-link-1', email: 'aspirante@example.edu', email_confirmed_at: '2026-12-02Z', identities: [{ id: 'i1' }] },
                session: { access_token: 'synthetic_signup_tok' },
              },
              error: null,
            })),
            signOut: localOutOk,
          },
        }),
      baseFetch: vi.fn(),
    });
    const resLink = await svcLink.signUp({
      email: 'aspirante@example.edu',
      password: 'StrongSignupPassword#2026',
    });
    expect(resLink.ok).toBe(true);
    expect(resLink.state).toBe('PENDING_PROFILE_LINK');
    expect(resLink.snapshot.localCleanupUnconfirmed).toBe(false);
    expect(resLink.snapshot.permissions.academicReadAllowed).toBe(false);
    expect(localOutOk).toHaveBeenCalledWith({ scope: 'local' });

    // Escenario 42 (RC-B21-03): Fallo de cierre local conserva estado restrictivo y marca localCleanupUnconfirmed=true
    const svcCleanupFail = new CentralAuthService({
      factory: new AuthClientFactory(),
      configInput: VALID_SUPABASE_INPUT,
      frontendOrigin: 'http://127.0.0.1:5173',
      storage,
      createClientFn: () =>
        makeMockSdkClient({
          auth: {
            signUp: vi.fn(async () => ({
              data: {
                user: { id: 'uid-link-2', email: 'aspirante2@example.edu', identities: [{ id: 'i2' }] },
                session: { access_token: 'synthetic_signup_tok_2' },
              },
              error: null,
            })),
            signOut: vi.fn(async () => ({ error: { message: 'storage clear failed' } })),
          },
        }),
      baseFetch: vi.fn(),
    });
    const resCleanupFail = await svcCleanupFail.signUp({
      email: 'aspirante2@example.edu',
      password: 'StrongSignupPassword#2026',
    });
    expect(resCleanupFail.ok).toBe(false);
    if (!resCleanupFail.ok) expect(resCleanupFail.error.code).toBe('AUTH_RETIREMENT_INCOMPLETE');
    expect(svcCleanupFail.getState()).toBe('PENDING_PROFILE_LINK');
    expect(svcCleanupFail.getSnapshot().localCleanupUnconfirmed).toBe(true);
    expect(svcCleanupFail.getSnapshot().permissions.academicReadAllowed).toBe(false);
    expect(svcCleanupFail.getSnapshot().permissions.mutationsAllowed).toBe(false);
  });
});
