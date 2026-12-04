import crypto from 'node:crypto';
import { describe, it, expect } from 'vitest';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import {
  classifySupabaseKey,
  deriveAuthNamespace,
  resolveAuthConfiguration,
} from '../../layer2_business/auth/authConfigResolver';
import {
  PreBuildSecurityError,
  assertSafeViteEnvBeforeBuild,
  validateViteEnvBeforeBuild,
} from '../../layer2_business/auth/preBuildEnvValidator';
import { sha256Hex, sha256Hex128 } from '../../layer2_business/auth/sha256';

function buildSyntheticJwt(payload: Record<string, unknown>, header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' }): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${encode(header)}.${encode(payload)}.synthetic_sig_b3r1`;
}

const VALID_SANDBOX_URL = 'http://127.0.0.1:54321';
const VALID_PUBLISHABLE = 'sb_publishable_synthetic_b3r1_valid_key_001';

function makeInput(overrides: Partial<AuthConfigInput> = {}): AuthConfigInput {
  return {
    rawMode: 'DEMO_ISOLATED',
    rawSupabaseUrl: undefined,
    rawSupabaseKey: undefined,
    isBuildCommand: false,
    prod: false,
    dev: true,
    viteMode: 'development',
    nodeEnv: 'development',
    hostname: '127.0.0.1',
    ...overrides,
  };
}

describe('B.3-R1 — RB3-01, RB3-02 y RB3-03: Configuración estricta, pre-build, llaves y SHA-256', () => {
  it('[B3R1-UT-01] RB3-01: valida coherencia NODE_ENV en modos explícitos (inválido, contradictorio o build con NODE_ENV!=production)', () => {
    // 1. Modo explícito DEMO_ISOLATED en build con NODE_ENV=development (técnicamente posible en Vite, prohibido por política SISAE)
    const buildWithDevNodeEnv = resolveAuthConfiguration(
      makeInput({
        rawMode: 'DEMO_ISOLATED',
        isBuildCommand: true,
        prod: false,
        dev: true,
        viteMode: 'development',
        nodeEnv: 'development',
      })
    );
    expect(buildWithDevNodeEnv.ok).toBe(false);
    if (!buildWithDevNodeEnv.ok) {
      expect(buildWithDevNodeEnv.error.code).toBe('CONFIG_CONTRADICTORY_BUILD_FLAGS');
    }

    // 2. Modo explícito SUPABASE_AUTH con NODE_ENV vacío o desconocido
    for (const badNodeEnv of ['', 'staging', 'qa', 'PRODUCTION']) {
      const res = resolveAuthConfiguration(
        makeInput({
          rawMode: 'SUPABASE_AUTH',
          rawSupabaseUrl: VALID_SANDBOX_URL,
          rawSupabaseKey: VALID_PUBLISHABLE,
          nodeEnv: badNodeEnv,
        })
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('CONFIG_CONTRADICTORY_BUILD_FLAGS');
    }

    // 3. NODE_ENV='production' contradiciendo DEV=true en modo explícito
    const prodContradiction = resolveAuthConfiguration(
      makeInput({
        rawMode: 'DEMO_ISOLATED',
        isBuildCommand: false,
        prod: false,
        dev: true,
        nodeEnv: 'production',
      })
    );
    expect(prodContradiction.ok).toBe(false);
    if (!prodContradiction.ok) expect(prodContradiction.error.code).toBe('CONFIG_CONTRADICTORY_BUILD_FLAGS');

    // 4. NODE_ENV='test' con viteMode !== 'test' en modo explícito
    const testContradiction = resolveAuthConfiguration(
      makeInput({
        rawMode: 'DEMO_ISOLATED',
        isBuildCommand: false,
        prod: false,
        dev: true,
        viteMode: 'development',
        nodeEnv: 'test',
      })
    );
    expect(testContradiction.ok).toBe(false);

    // 5. Configuración local válida explícita con NODE_ENV ausente (navegador sin process.env)
    const browserExplicit = resolveAuthConfiguration(
      makeInput({
        rawMode: 'SUPABASE_AUTH',
        rawSupabaseUrl: VALID_SANDBOX_URL,
        rawSupabaseKey: VALID_PUBLISHABLE,
        isBuildCommand: false,
        prod: false,
        dev: true,
        viteMode: 'development',
        nodeEnv: undefined,
      })
    );
    expect(browserExplicit.ok).toBe(true);
  });

  it('[B3R1-UT-02] RB3-01: DEMO_ISOLATED rechaza llaves privilegiadas sintéticas sin imprimir su valor', () => {
    const serviceRoleJwt = buildSyntheticJwt({ role: 'service_role' });
    const secretModern = ['sb', 'secret', 'synthetic_demo_leaked_key_777'].join('_');

    for (const badKey of [serviceRoleJwt, secretModern]) {
      const res = resolveAuthConfiguration(
        makeInput({
          rawMode: 'DEMO_ISOLATED',
          rawSupabaseKey: badKey,
        })
      );
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('CONFIG_FORBIDDEN_PRIVILEGED_KEY');
        expect(JSON.stringify(res.error)).not.toContain(badKey);
      }
    }
  });

  it('[B3R1-UT-03] RB3-01: comprobación previa a compilación rechaza llaves privilegiadas y configuraciones peligrosas sin exponer secretos', () => {
    const serviceRoleJwt = buildSyntheticJwt({ role: 'service_role' });
    const secretModern = ['sb', 'secret', 'synthetic_prebuild_forbidden_888'].join('_');

    // 1. Build en DEMO_ISOLATED pero con llave privilegiada en cualquier VITE_* -> BLOQUEADO antes de bundle
    const demoWithSecret = validateViteEnvBeforeBuild({
      VITE_SISAE_AUTH_MODE: 'DEMO_ISOLATED',
      VITE_ANY_CUSTOM_KEY: secretModern,
    });
    expect(demoWithSecret.ok).toBe(false);
    expect(demoWithSecret.violations.some((v) => v.code === 'PREBUILD_FORBIDDEN_PRIVILEGED_KEY')).toBe(true);
    expect(JSON.stringify(demoWithSecret)).not.toContain(secretModern);

    // 2. Build con JWT service_role en VITE_SUPABASE_ANON_KEY y sin modo -> lanza PreBuildSecurityError sin eco del token
    expect(() =>
      assertSafeViteEnvBeforeBuild({
        VITE_SUPABASE_ANON_KEY: serviceRoleJwt,
      })
    ).toThrow(PreBuildSecurityError);

    try {
      assertSafeViteEnvBeforeBuild({
        VITE_SUPABASE_SERVICE_ROLE_KEY: serviceRoleJwt,
      });
    } catch (err) {
      expect(err).toBeInstanceOf(PreBuildSecurityError);
      expect((err as Error).message).not.toContain(serviceRoleJwt);
    }

    // 3. Build SUPABASE_AUTH con URL remota -> bloqueado antes de bundle
    const remoteBuild = validateViteEnvBeforeBuild({
      VITE_SISAE_AUTH_MODE: 'SUPABASE_AUTH',
      VITE_SUPABASE_URL: 'https://proyecto-remoto.supabase.co',
      VITE_SUPABASE_ANON_KEY: VALID_PUBLISHABLE,
    });
    expect(remoteBuild.ok).toBe(false);
    expect(remoteBuild.violations.some((v) => v.code === 'PREBUILD_UNAUTHORIZED_SUPABASE_TARGET')).toBe(true);

    // 4. Configuraciones limpias permitidas
    expect(validateViteEnvBeforeBuild({ VITE_SISAE_AUTH_MODE: 'DEMO_ISOLATED' }).ok).toBe(true);
    expect(
      validateViteEnvBeforeBuild({
        VITE_SISAE_AUTH_MODE: 'SUPABASE_AUTH',
        VITE_SUPABASE_URL: VALID_SANDBOX_URL,
        VITE_SUPABASE_ANON_KEY: VALID_PUBLISHABLE,
      }).ok
    ).toBe(true);
  });

  it('[B3R1-UT-04] RB3-02: regresión exhaustiva del clasificador estructural de llaves Supabase (10 casos sintéticos)', () => {
    expect(classifySupabaseKey(VALID_PUBLISHABLE)).toBe('PUBLISHABLE_MODERN');
    expect(classifySupabaseKey(['sb', 'secret', 'synthetic_forbidden_001'].join('_'))).toBe('FORBIDDEN_SECRET_MODERN');
    expect(classifySupabaseKey(buildSyntheticJwt({ role: 'anon' }))).toBe('ANON_JWT_LEGACY');
    expect(classifySupabaseKey(buildSyntheticJwt({ role: 'service_role' }))).toBe('FORBIDDEN_SERVICE_ROLE_JWT');
    expect(classifySupabaseKey(buildSyntheticJwt({ role: 'supabase_admin' }))).toBe('FORBIDDEN_SERVICE_ROLE_JWT');
    expect(classifySupabaseKey('eyJhbGciOiJIUzI1NiJ9.not-json.sig')).toBe('UNKNOWN_OR_MALFORMED');
    expect(classifySupabaseKey(`${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from('{invalid').toString('base64url')}.sig`)).toBe('UNKNOWN_OR_MALFORMED');
    expect(classifySupabaseKey(buildSyntheticJwt({ sub: 'no-role-claim' }))).toBe('UNKNOWN_OR_MALFORMED');
    expect(classifySupabaseKey('opaque_unknown_format_123456')).toBe('UNKNOWN_OR_MALFORMED');
    expect(classifySupabaseKey(` ${VALID_PUBLISHABLE}`)).toBe('UNKNOWN_OR_MALFORMED');
    expect(classifySupabaseKey(`${VALID_PUBLISHABLE}\n`)).toBe('UNKNOWN_OR_MALFORMED');
  });

  it('[B3R1-UT-05] RB3-03: validación independiente de sha256.ts contra vectores FIPS 180-4 y node:crypto', () => {
    // Vectores oficiales conocidos
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

    const independentVectors = [
      '',
      'abc',
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', // > 55 bytes (56 bytes)
      'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu', // > 1 bloque (112 bytes)
      'Educación CELEX UPIICSA – IPN ñáéíóúüÜ',
      'Unicode suplementario: 🎓🔐🌍🚀',
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(63),
      'a'.repeat(64),
      'a'.repeat(65),
      'sisae-celex-vector-determinista-'.repeat(320), // 10,240 bytes
    ];

    for (const input of independentVectors) {
      const expectedFull = crypto.createHash('sha256').update(input, 'utf8').digest('hex');
      const actualFull = sha256Hex(input);
      const actual128 = sha256Hex128(input);

      expect(actualFull).toBe(expectedFull);
      expect(actualFull).toMatch(/^[0-9a-f]{64}$/);
      expect(actual128).toBe(expectedFull.slice(0, 32));
      expect(actual128).toMatch(/^[0-9a-f]{32}$/);
    }

    // Verificar determinismo y compatibilidad exacta con el formato de namespace aprobado
    const canonical = 'sisae|v1|SUPABASE_AUTH|sandbox_local|http://127.0.0.1:54321';
    const expectedHash128 = crypto.createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 32);
    expect(deriveAuthNamespace('SUPABASE_AUTH', 'sandbox_local', 'http://127.0.0.1:54321')).toBe(
      `sisae:SUPABASE_AUTH:sandbox_local:${expectedHash128}:v1`
    );
  });
});
