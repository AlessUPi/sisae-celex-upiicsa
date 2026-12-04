import { describe, it, expect } from 'vitest';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import {
  AUTHORIZED_SUPABASE_ORIGINS,
  DEMO_ISOLATED_NAMESPACE,
  classifySupabaseKey,
  deriveAuthNamespace,
  resolveAuthConfiguration,
  validateSupabaseEndpointUrl,
} from '../../layer2_business/auth/authConfigResolver';

function buildSyntheticJwt(role: string): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ role, iss: 'synthetic-test' })}.synthetic_sig`;
}

const VALID_SANDBOX_URL = 'http://127.0.0.1:54321';
const VALID_PUBLISHABLE_KEY = 'sb_publishable_synthetic_sandbox_test_key_001';

function makeBaseDevInput(overrides: Partial<AuthConfigInput> = {}): AuthConfigInput {
  return {
    rawMode: undefined,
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

describe('B.3.2 — AuthConfigResolver (RB2-01, TC-B-01..05, TC-B-31, TC-B-43)', () => {
  it('[B3-UT-01 / TC-B-01] Escenario 1: servidor dev local sin modo activa default implícito DEMO_ISOLATED solo si se cumplen las 5 condiciones', () => {
    const res127 = resolveAuthConfiguration(makeBaseDevInput({ hostname: '127.0.0.1' }));
    expect(res127.ok).toBe(true);
    if (res127.ok) {
      expect(res127.config.mode).toBe('DEMO_ISOLATED');
      expect(res127.config.envScope).toBe('demo');
      expect(res127.config.namespace).toBe(DEMO_ISOLATED_NAMESPACE);
      expect(res127.config.supabaseOrigin).toBeNull();
      expect(res127.config.implicitDemoDefaultUsed).toBe(true);
    }

    const resLocalhost = resolveAuthConfiguration(makeBaseDevInput({ hostname: 'localhost' }));
    expect(resLocalhost.ok).toBe(true);
    if (resLocalhost.ok) {
      expect(resLocalhost.config.mode).toBe('DEMO_ISOLATED');
      expect(resLocalhost.config.implicitDemoDefaultUsed).toBe(true);
    }
  });

  it('[B3-UT-02 / TC-B-43] Escenarios 2, 3, 4 y 11: romper cualquiera de las 5 condiciones del default implícito produce CONFIG_ERROR', () => {
    // Escenario 2: origen no local (IP LAN o dominio)
    const nonLocalLan = resolveAuthConfiguration(makeBaseDevInput({ hostname: '192.168.1.50' }));
    expect(nonLocalLan.ok).toBe(false);
    if (!nonLocalLan.ok) expect(nonLocalLan.error.code).toBe('CONFIG_MISSING_MODE_IN_BUILD');

    const nonLocalDomain = resolveAuthConfiguration(makeBaseDevInput({ hostname: 'celex.upiicsa.ipn.mx' }));
    expect(nonLocalDomain.ok).toBe(false);

    const missingHost = resolveAuthConfiguration(makeBaseDevInput({ hostname: undefined }));
    expect(missingHost.ok).toBe(false);

    // Escenario 3: dev server con --mode production
    const devModeProd = resolveAuthConfiguration(makeBaseDevInput({ viteMode: 'production' }));
    expect(devModeProd.ok).toBe(false);
    if (!devModeProd.ok) expect(devModeProd.error.code).toBe('CONFIG_MISSING_MODE_IN_BUILD');

    // Escenario 4: dev server con NODE_ENV=production explícito (Vite fija PROD=true, DEV=false)
    const devNodeEnvProd = resolveAuthConfiguration(
      makeBaseDevInput({ prod: true, dev: false, nodeEnv: 'production' })
    );
    expect(devNodeEnvProd.ok).toBe(false);
    if (!devNodeEnvProd.ok) expect(devNodeEnvProd.error.code).toBe('CONFIG_MISSING_MODE_IN_BUILD');

    // Condición 5 aislada: NODE_ENV='production' aunque DEV=true
    const devContradictoryNodeEnv = resolveAuthConfiguration(
      makeBaseDevInput({ nodeEnv: 'production' })
    );
    expect(devContradictoryNodeEnv.ok).toBe(false);

    // Escenario 11: entorno de pruebas (MODE='test') sin modo explícito
    const testEnvNoMode = resolveAuthConfiguration(
      makeBaseDevInput({ viteMode: 'test', nodeEnv: 'test' })
    );
    expect(testEnvNoMode.ok).toBe(false);
    if (!testEnvNoMode.ok) expect(testEnvNoMode.error.code).toBe('CONFIG_MISSING_MODE_IN_BUILD');
  });

  it('[B3-UT-03 / TC-B-02 / TC-B-43] Escenarios 5, 6, 7 y 8: ningún bundle compilado (vite build) admite default implícito', () => {
    // Escenario 5: vite build convencional sin modo
    const prodBuild = resolveAuthConfiguration(
      makeBaseDevInput({ isBuildCommand: true, prod: true, dev: false, viteMode: 'production', nodeEnv: 'production' })
    );
    expect(prodBuild.ok).toBe(false);
    if (!prodBuild.ok) expect(prodBuild.error.code).toBe('CONFIG_MISSING_MODE_IN_BUILD');

    // Escenario 6: vite build --mode development sin NODE_ENV=development (Vite 8.1.5 fija PROD=true, DEV=false)
    const buildDevDefaultNodeEnv = resolveAuthConfiguration(
      makeBaseDevInput({ isBuildCommand: true, prod: true, dev: false, viteMode: 'development', nodeEnv: 'production' })
    );
    expect(buildDevDefaultNodeEnv.ok).toBe(false);
    if (!buildDevDefaultNodeEnv.ok) expect(buildDevDefaultNodeEnv.error.code).toBe('CONFIG_MISSING_MODE_IN_BUILD');

    // Escenario 7: NODE_ENV=development vite build --mode development (PROD=false, DEV=true, pero isBuildCommand=true)
    const buildDevExplicitNodeEnv = resolveAuthConfiguration(
      makeBaseDevInput({ isBuildCommand: true, prod: false, dev: true, viteMode: 'development', nodeEnv: 'development' })
    );
    expect(buildDevExplicitNodeEnv.ok).toBe(false);
    if (!buildDevExplicitNodeEnv.ok) expect(buildDevExplicitNodeEnv.error.code).toBe('CONFIG_MISSING_MODE_IN_BUILD');

    // Escenario 8: vite build --mode staging sin modo
    const buildStaging = resolveAuthConfiguration(
      makeBaseDevInput({ isBuildCommand: true, prod: true, dev: false, viteMode: 'staging', nodeEnv: 'production' })
    );
    expect(buildStaging.ok).toBe(false);
    if (!buildStaging.ok) expect(buildStaging.error.code).toBe('CONFIG_MISSING_MODE_IN_BUILD');
  });

  it('[B3-UT-04] Escenarios 9 y 10: build demo explícitamente autorizado y modo SUPABASE_AUTH válido', () => {
    // Escenario 9: build demo explícito
    const explicitDemoBuild = resolveAuthConfiguration(
      makeBaseDevInput({
        rawMode: 'DEMO_ISOLATED',
        isBuildCommand: true,
        prod: true,
        dev: false,
        viteMode: 'production',
        nodeEnv: 'production',
        hostname: 'celex.upiicsa.ipn.mx',
      })
    );
    expect(explicitDemoBuild.ok).toBe(true);
    if (explicitDemoBuild.ok) {
      expect(explicitDemoBuild.config.mode).toBe('DEMO_ISOLATED');
      expect(explicitDemoBuild.config.implicitDemoDefaultUsed).toBe(false);
      expect(explicitDemoBuild.config.supabaseOrigin).toBeNull();
    }

    // Escenario 10: SUPABASE_AUTH válido con sandbox local y llave publicable
    const validSupabase = resolveAuthConfiguration(
      makeBaseDevInput({
        rawMode: 'SUPABASE_AUTH',
        rawSupabaseUrl: VALID_SANDBOX_URL,
        rawSupabaseKey: VALID_PUBLISHABLE_KEY,
        isBuildCommand: true,
        prod: true,
        dev: false,
        viteMode: 'production',
        nodeEnv: 'production',
      })
    );
    expect(validSupabase.ok).toBe(true);
    if (validSupabase.ok) {
      expect(validSupabase.config.mode).toBe('SUPABASE_AUTH');
      expect(validSupabase.config.envScope).toBe('sandbox_local');
      expect(validSupabase.config.supabaseOrigin).toBe('http://127.0.0.1:54321');
      expect(validSupabase.config.supabaseKeyCategory).toBe('PUBLISHABLE_MODERN');
      expect(validSupabase.config.storageKey).toBe(`${validSupabase.config.namespace}:sb_auth`);
      expect(validSupabase.config.inactivityWarningMs).toBe(480_000);
      expect(validSupabase.config.inactivityTimeoutMs).toBe(600_000);
    }
  });

  it('[B3-UT-05 / TC-B-02 / TC-B-43] Escenarios 12 y 13: modo vacío, inválido, híbrido, flags contradictorios o constante build ausente', () => {
    for (const invalidMode of ['', '   ', 'DEMO', 'supabase_auth', 'HYBRID', 'PROD', 'DEMO_ISOLATED ']) {
      const res = resolveAuthConfiguration(makeBaseDevInput({ rawMode: invalidMode }));
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('CONFIG_EMPTY_OR_UNKNOWN_MODE');
    }

    const bothTrue = resolveAuthConfiguration(makeBaseDevInput({ prod: true, dev: true }));
    expect(bothTrue.ok).toBe(false);
    if (!bothTrue.ok) expect(bothTrue.error.code).toBe('CONFIG_CONTRADICTORY_BUILD_FLAGS');

    const bothFalse = resolveAuthConfiguration(makeBaseDevInput({ prod: false, dev: false }));
    expect(bothFalse.ok).toBe(false);
    if (!bothFalse.ok) expect(bothFalse.error.code).toBe('CONFIG_CONTRADICTORY_BUILD_FLAGS');

    const missingBuildConst = resolveAuthConfiguration(makeBaseDevInput({ isBuildCommand: undefined }));
    expect(missingBuildConst.ok).toBe(false);
    if (!missingBuildConst.ok) expect(missingBuildConst.error.code).toBe('CONFIG_CONTRADICTORY_BUILD_FLAGS');

    const stringBuildConst = resolveAuthConfiguration(makeBaseDevInput({ isBuildCommand: 'false' }));
    expect(stringBuildConst.ok).toBe(false);
    if (!stringBuildConst.ok) expect(stringBuildConst.error.code).toBe('CONFIG_CONTRADICTORY_BUILD_FLAGS');
  });

  it('[B3-UT-06 / TC-B-05 / TC-B-31] Allowlist exacta: acepta http://127.0.0.1:54321 y rechaza endpoints remotos *.supabase.co', () => {
    expect(AUTHORIZED_SUPABASE_ORIGINS).toEqual(['http://127.0.0.1:54321']);

    const valid = validateSupabaseEndpointUrl('http://127.0.0.1:54321');
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.canonicalOrigin).toBe('http://127.0.0.1:54321');
      expect(valid.envScope).toBe('sandbox_local');
    }

    const validTrailingSlash = validateSupabaseEndpointUrl('http://127.0.0.1:54321/');
    expect(validTrailingSlash.ok).toBe(true);

    // TC-B-31: proyecto remoto sintácticamente válido pero fuera de allowlist -> CONFIG_UNAUTHORIZED_TARGET
    const remoteRes = resolveAuthConfiguration(
      makeBaseDevInput({
        rawMode: 'SUPABASE_AUTH',
        rawSupabaseUrl: 'https://otro-valido.supabase.co',
        rawSupabaseKey: VALID_PUBLISHABLE_KEY,
      })
    );
    expect(remoteRes.ok).toBe(false);
    if (!remoteRes.ok) {
      expect(remoteRes.error.code).toBe('CONFIG_UNAUTHORIZED_TARGET');
    }
  });

  it('[B3-UT-07 / TC-B-03 / TC-B-05] Rechaza variantes engañosas de URL, credenciales embebidas, query, fragment y rutas extra', () => {
    const deceptiveUrls = [
      'http://user:pass@127.0.0.1:54321',
      'http://127.0.0.1:54321@evil.example',
      'http://127.0.0.1:54321.evil.example',
      'http://127.0.0.1:54321/rest/v1',
      'http://127.0.0.1:54321?redirect=evil',
      'http://127.0.0.1:54321#fragment',
      'https://127.0.0.1:54321',
      'http://localhost:54321',
      'http://127.0.0.1:54322',
      'http://127.0.0.1:54321\\@evil.example',
      'http://127.0.0.1:54321 ',
      'javascript:alert(1)',
      'ftp://127.0.0.1:54321',
    ];

    for (const url of deceptiveUrls) {
      const check = validateSupabaseEndpointUrl(url);
      expect(check.ok, `URL engañosa debió rechazarse: ${url}`).toBe(false);
    }
  });

  it('[B3-UT-08 / TC-B-03] SUPABASE_AUTH sin URL o sin llave devuelve CONFIG_MISSING_SUPABASE_ENV', () => {
    const noUrl = resolveAuthConfiguration(
      makeBaseDevInput({ rawMode: 'SUPABASE_AUTH', rawSupabaseUrl: undefined, rawSupabaseKey: VALID_PUBLISHABLE_KEY })
    );
    expect(noUrl.ok).toBe(false);
    if (!noUrl.ok) expect(noUrl.error.code).toBe('CONFIG_MISSING_SUPABASE_ENV');

    const noKey = resolveAuthConfiguration(
      makeBaseDevInput({ rawMode: 'SUPABASE_AUTH', rawSupabaseUrl: VALID_SANDBOX_URL, rawSupabaseKey: undefined })
    );
    expect(noKey.ok).toBe(false);
    if (!noKey.ok) expect(noKey.error.code).toBe('CONFIG_MISSING_SUPABASE_ENV');
  });

  it('[B3-UT-09 / TC-B-04] Clasifica y rechaza llaves privilegiadas identificables (service_role JWT, supabase_admin, sb_secret_*)', () => {
    const anonJwt = buildSyntheticJwt('anon');
    const serviceRoleJwt = buildSyntheticJwt('service_role');
    const adminJwt = buildSyntheticJwt('supabase_admin');
    const secretModern = ['sb', 'secret', 'synthetic_forbidden_value_99999'].join('_');

    expect(classifySupabaseKey(VALID_PUBLISHABLE_KEY)).toBe('PUBLISHABLE_MODERN');
    expect(classifySupabaseKey(anonJwt)).toBe('ANON_JWT_LEGACY');
    expect(classifySupabaseKey(serviceRoleJwt)).toBe('FORBIDDEN_SERVICE_ROLE_JWT');
    expect(classifySupabaseKey(adminJwt)).toBe('FORBIDDEN_SERVICE_ROLE_JWT');
    expect(classifySupabaseKey(secretModern)).toBe('FORBIDDEN_SECRET_MODERN');
    expect(classifySupabaseKey('sb_temp_1234567890')).toBe('UNKNOWN_OR_MALFORMED');
    expect(classifySupabaseKey('not-a-valid-key')).toBe('UNKNOWN_OR_MALFORMED');
    expect(classifySupabaseKey(buildSyntheticJwt('authenticated'))).toBe('UNKNOWN_OR_MALFORMED');

    const resServiceRole = resolveAuthConfiguration(
      makeBaseDevInput({ rawMode: 'SUPABASE_AUTH', rawSupabaseUrl: VALID_SANDBOX_URL, rawSupabaseKey: serviceRoleJwt })
    );
    expect(resServiceRole.ok).toBe(false);
    if (!resServiceRole.ok) {
      expect(resServiceRole.error.code).toBe('CONFIG_FORBIDDEN_PRIVILEGED_KEY');
      // B3-UT-11: Cero exposición de llaves o valores sensibles en el error
      expect(JSON.stringify(resServiceRole.error)).not.toContain(serviceRoleJwt);
    }

    const resSecretModern = resolveAuthConfiguration(
      makeBaseDevInput({ rawMode: 'SUPABASE_AUTH', rawSupabaseUrl: VALID_SANDBOX_URL, rawSupabaseKey: secretModern })
    );
    expect(resSecretModern.ok).toBe(false);
    if (!resSecretModern.ok) {
      expect(resSecretModern.error.code).toBe('CONFIG_FORBIDDEN_PRIVILEGED_KEY');
      expect(JSON.stringify(resSecretModern.error)).not.toContain(secretModern);
      expect(JSON.stringify(resSecretModern.error)).not.toContain('sb_secret_');
    }

    // Acepta JWT anon sintético como público
    const resAnonJwt = resolveAuthConfiguration(
      makeBaseDevInput({ rawMode: 'SUPABASE_AUTH', rawSupabaseUrl: VALID_SANDBOX_URL, rawSupabaseKey: anonJwt })
    );
    expect(resAnonJwt.ok).toBe(true);
    if (resAnonJwt.ok) {
      expect(resAnonJwt.config.supabaseKeyCategory).toBe('ANON_JWT_LEGACY');
      expect(JSON.stringify(resAnonJwt.config)).not.toContain(anonJwt);
    }
  });

  it('[B3-UT-10] Aislamiento de namespaces determinista (DEMO_ISOLATED vs sandbox_local vs dos orígenes distintos)', () => {
    const nsDemo = deriveAuthNamespace('DEMO_ISOLATED', 'demo', null);
    const nsSandbox = deriveAuthNamespace('SUPABASE_AUTH', 'sandbox_local', 'http://127.0.0.1:54321');
    const nsRemoteA = deriveAuthNamespace('SUPABASE_AUTH', 'remote_authorized', 'https://proj-a.example');
    const nsRemoteB = deriveAuthNamespace('SUPABASE_AUTH', 'remote_authorized', 'https://proj-b.example');

    expect(nsDemo).toBe('sisae:DEMO_ISOLATED:demo:local_isolated:v1');
    expect(nsSandbox).toMatch(/^sisae:SUPABASE_AUTH:sandbox_local:[0-9a-f]{32}:v1$/);
    expect(nsSandbox).not.toBe(nsDemo);
    expect(nsRemoteA).not.toBe(nsRemoteB);
    expect(nsRemoteA).not.toBe(nsSandbox);
  });
});
