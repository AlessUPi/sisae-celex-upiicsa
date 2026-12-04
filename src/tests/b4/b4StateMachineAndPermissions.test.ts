import { describe, it, expect } from 'vitest';
import type {
  AcademicIdentityLink,
  AuthLifecycleState,
  ProviderIdentity,
} from '../../layer2_business/auth/authStateContracts';
import {
  ALL_AUTH_LIFECYCLE_STATES,
  computeEffectivePermissions,
  createInitialAuthSnapshot,
  isValidStateTransition,
  transitionAuthSnapshot,
} from '../../layer2_business/auth/authStateMachine';

const VERIFIED_PROVIDER: ProviderIdentity = {
  authUserId: 'auth-uid-synthetic-001',
  authEmail: 'alumno.prueba@example.edu',
  emailVerified: true,
};

const STUDENT_LINK: AcademicIdentityLink = {
  kind: 'STUDENT',
  academicProfileId: 'alu-profile-001',
  studentId: 'alu-001',
  academicIdentifier: '2026609999',
  displayName: 'Alumno Sintético',
};

describe('B.4.3 — Máquina de 12 estados, estados secundarios y decisión fail-closed RC-B21-01/02 (pruebas unitarias)', () => {
  it('[B4-UT-05] Escenarios 13-16: estado inicial seguro, 12 estados sin REFRESHING, transiciones válidas/inválidas y cero acceso en estados intermedios', () => {
    // Verificar catálogo exacto de 12 estados principales (sin REFRESHING)
    expect(ALL_AUTH_LIFECYCLE_STATES.length).toBe(12);
    expect((ALL_AUTH_LIFECYCLE_STATES as readonly string[]).includes('REFRESHING')).toBe(false);

    // Escenario 13: Estado inicial seguro (CONFIG_ERROR si inválida, UNAUTHENTICATED si válida)
    const initErr = createInitialAuthSnapshot({ mode: null, configValid: false });
    expect(initErr.state).toBe('CONFIG_ERROR');
    expect(initErr.permissions.academicReadAllowed).toBe(false);
    expect(initErr.permissions.mutationsAllowed).toBe(false);

    const initValid = createInitialAuthSnapshot({ mode: 'SUPABASE_AUTH', configValid: true });
    expect(initValid.state).toBe('UNAUTHENTICATED');
    expect(initValid.tokenRefreshStatus).toBe('IDLE');
    expect(initValid.roleValidationStatus).toBe('FRESH');
    expect(initValid.permissions.academicReadAllowed).toBe(false);
    expect(initValid.permissions.mutationsAllowed).toBe(false);

    const validFutureExpiryMs = Date.now() + 3_600_000;

    // Escenario 14: Transiciones válidas controladas (UNAUTHENTICATED -> SIGNING_IN -> AUTHENTICATED -> SIGNING_OUT -> UNAUTHENTICATED)
    const s1 = transitionAuthSnapshot(initValid, { nextState: 'SIGNING_IN', activeEpochId: 1 });
    expect(s1.ok).toBe(true);
    const s2 = transitionAuthSnapshot(s1.snapshot, {
      nextState: 'AUTHENTICATED',
      providerIdentity: VERIFIED_PROVIDER,
      academicIdentity: STUDENT_LINK,
      authorizedRole: 'ALUMNO',
      activeEpochId: 1,
      sessionInstanceId: 'sess-e1-1',
      sessionExpiresAtMs: validFutureExpiryMs,
    });
    expect(s2.ok).toBe(true);
    expect(s2.snapshot.permissions.academicReadAllowed).toBe(true);
    expect(s2.snapshot.permissions.mutationsAllowed).toBe(true);

    const s3 = transitionAuthSnapshot(s2.snapshot, { nextState: 'SIGNING_OUT' });
    expect(s3.ok).toBe(true);
    expect(s3.snapshot.permissions.academicReadAllowed).toBe(false);
    const s4 = transitionAuthSnapshot(s3.snapshot, { nextState: 'UNAUTHENTICATED' });
    expect(s4.ok).toBe(true);

    // Escenario 15: Rechazo explícito de transiciones inválidas
    expect(isValidStateTransition('CONFIG_ERROR', 'AUTHENTICATED')).toBe(false);
    expect(isValidStateTransition('CONFIG_ERROR', 'UNAUTHENTICATED')).toBe(false);
    expect(isValidStateTransition('SIGNING_OUT', 'AUTHENTICATED')).toBe(false);
    expect(isValidStateTransition('PENDING_EMAIL_VERIFICATION', 'AUTHENTICATED')).toBe(false);
    expect(isValidStateTransition('PENDING_PROFILE_LINK', 'AUTHENTICATED')).toBe(false);
    expect(isValidStateTransition('DISABLED', 'AUTHENTICATED')).toBe(false);
    expect(isValidStateTransition('PASSWORD_RECOVERY_REQUIRED', 'AUTHENTICATED')).toBe(false);

    const rejected = transitionAuthSnapshot(s3.snapshot, {
      nextState: 'AUTHENTICATED',
      providerIdentity: VERIFIED_PROVIDER,
      academicIdentity: STUDENT_LINK,
      authorizedRole: 'ALUMNO',
      activeEpochId: 1,
      sessionInstanceId: 'sess-e1-1',
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.error.code).toBe('AUTH_INVALID_STATE_TRANSITION');

    // Escenario 16: Ningún estado intermedio o no-AUTHENTICATED concede acceso académico ni mutaciones
    const nonAuthStates: AuthLifecycleState[] = ALL_AUTH_LIFECYCLE_STATES.filter(
      (st) => st !== 'AUTHENTICATED'
    );
    for (const st of nonAuthStates) {
      const perm = computeEffectivePermissions({
        mode: 'SUPABASE_AUTH',
        state: st,
        tokenRefreshStatus: 'IDLE',
        roleValidationStatus: 'FRESH',
        providerIdentity: VERIFIED_PROVIDER,
        academicIdentity: STUDENT_LINK,
        authorizedRole: 'ALUMNO',
        activeEpochId: 1,
        sessionInstanceId: 'sess-e1-1',
        localCleanupUnconfirmed: false,
      });
      expect(perm.academicReadAllowed, `Estado ${st} no debe dar lectura`).toBe(false);
      expect(perm.mutationsAllowed, `Estado ${st} no debe dar mutaciones`).toBe(false);
    }
  });

  it('[B4-UT-06] Escenarios 17-23: invariantes AUTHENTICATED, RC-B21-01 (mutationsAllowed fail-closed) y RC-B21-02 (prioridad de evento crítico)', () => {
    const signingIn = transitionAuthSnapshot(
      createInitialAuthSnapshot({ mode: 'SUPABASE_AUTH', configValid: true }),
      { nextState: 'SIGNING_IN', activeEpochId: 1 }
    ).snapshot;

    // Escenario 17: AUTHENTICATED sin identidad académica vinculada -> RECHAZADO
    const noAcademicLink = transitionAuthSnapshot(signingIn, {
      nextState: 'AUTHENTICATED',
      providerIdentity: VERIFIED_PROVIDER,
      academicIdentity: null,
      authorizedRole: 'ALUMNO',
      activeEpochId: 1,
      sessionInstanceId: 'sess-e1-1',
    });
    expect(noAcademicLink.ok).toBe(false);

    // Escenario 18: AUTHENTICATED sin autorización/rol -> RECHAZADO
    const noRole = transitionAuthSnapshot(signingIn, {
      nextState: 'AUTHENTICATED',
      providerIdentity: VERIFIED_PROVIDER,
      academicIdentity: STUDENT_LINK,
      authorizedRole: null,
      activeEpochId: 1,
      sessionInstanceId: 'sess-e1-1',
    });
    expect(noRole.ok).toBe(false);

    // Promover a AUTHENTICATED completo para evaluar RC-B21-01
    const authenticated = transitionAuthSnapshot(signingIn, {
      nextState: 'AUTHENTICATED',
      providerIdentity: VERIFIED_PROVIDER,
      academicIdentity: STUDENT_LINK,
      authorizedRole: 'ALUMNO',
      activeEpochId: 1,
      sessionInstanceId: 'sess-e1-1',
      sessionExpiresAtMs: Date.now() + 3_600_000,
    }).snapshot;
    expect(authenticated.permissions.mutationsAllowed).toBe(true);

    // Escenario 19: RETRYABLE_ERROR bloquea mutaciones
    const retryable = transitionAuthSnapshot(authenticated, {
      nextState: 'AUTHENTICATED',
      tokenRefreshStatus: 'RETRYABLE_ERROR',
    }).snapshot;
    expect(retryable.permissions.mutationsAllowed).toBe(false);
    expect(retryable.permissions.denialReasons).toContain('TOKEN_REFRESH_RETRYABLE_ERROR');

    // Escenario 20: Token vencido (TOKEN_EXPIRED_PENDING_REFRESH) bloquea mutaciones
    const tokenExpired = transitionAuthSnapshot(authenticated, {
      nextState: 'AUTHENTICATED',
      tokenRefreshStatus: 'TOKEN_EXPIRED_PENDING_REFRESH',
    }).snapshot;
    expect(tokenExpired.permissions.mutationsAllowed).toBe(false);
    expect(tokenExpired.permissions.denialReasons).toContain('TOKEN_REFRESH_TOKEN_EXPIRED_PENDING_REFRESH');

    // Escenario 21: Rol obsoleto (STALE_NETWORK_ERROR y STALE_EXPIRED_WINDOW) bloquea mutaciones
    const staleRoleNet = transitionAuthSnapshot(authenticated, {
      nextState: 'AUTHENTICATED',
      roleValidationStatus: 'STALE_NETWORK_ERROR',
    }).snapshot;
    expect(staleRoleNet.permissions.mutationsAllowed).toBe(false);

    const staleRoleExpired = transitionAuthSnapshot(authenticated, {
      nextState: 'AUTHENTICATED',
      roleValidationStatus: 'STALE_EXPIRED_WINDOW',
    }).snapshot;
    expect(staleRoleExpired.permissions.academicReadAllowed).toBe(false);
    expect(staleRoleExpired.permissions.mutationsAllowed).toBe(false);

    // Escenario 22: Recuperación de contraseña pendiente bloquea acceso y mutaciones
    const recovery = transitionAuthSnapshot(authenticated, {
      nextState: 'PASSWORD_RECOVERY_REQUIRED',
      isCriticalSecurityEvent: true,
    }).snapshot;
    expect(recovery.state).toBe('PASSWORD_RECOVERY_REQUIRED');
    expect(recovery.permissions.academicReadAllowed).toBe(false);
    expect(recovery.permissions.mutationsAllowed).toBe(false);

    // Escenario 23: Evento crítico prevalece sobre estado ordinario y no puede ser revertido a AUTHENTICATED
    const disabledByCritical = transitionAuthSnapshot(signingIn, {
      nextState: 'DISABLED',
      isCriticalSecurityEvent: true,
    });
    expect(disabledByCritical.ok).toBe(true);
    expect(disabledByCritical.snapshot.state).toBe('DISABLED');

    const staleRevert = transitionAuthSnapshot(disabledByCritical.snapshot, {
      nextState: 'AUTHENTICATED',
      providerIdentity: VERIFIED_PROVIDER,
      academicIdentity: STUDENT_LINK,
      authorizedRole: 'ALUMNO',
      activeEpochId: 1,
      sessionInstanceId: 'sess-e1-1',
    });
    expect(staleRevert.ok).toBe(false);
    expect(disabledByCritical.snapshot.state).toBe('DISABLED');
  });
});
