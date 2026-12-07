// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// RESOLVEDOR DETERMINISTA Y FAIL-CLOSED DE CONFIGURACIÓN (FASE 17.4.2.2-B.3.2 / B.3-R2)
// ============================================================================
// Implementa B.2.1 Sec. 8.1 (RB2-01), RB11-01..05, RB12-01..03 y R1-A06.
// - Reutiliza el núcleo puro compartido authPolicyCore.ts (0 duplicación con pre-build).
// - Modos exclusivos: DEMO_ISOLATED | SUPABASE_AUTH (sin híbridos ni fallback).
// - Default implícito DEMO_ISOLATED únicamente bajo las 5 condiciones simultáneas.
// - Allowlist exacta B.3–B.11: http://127.0.0.1:54321 (0 endpoints remotos).
// - Rechaza llaves privilegiadas identificables sin exponer valores sensibles.
// ============================================================================

import type {
  AuthConfigErrorCode,
  AuthConfigInput,
  AuthConfiguration,
  AuthConfigurationResult,
  AuthEnvScope,
  AuthError,
  AuthMode,
  SupabaseKeyCategory,
} from './authContracts';
import {
  AUTHORIZED_SUPABASE_ORIGINS,
  AUTHORIZED_SUPABASE_WS_ORIGINS,
  classifySupabaseKeyStructure,
  isExplicitValidAuthMode,
  isPrivilegedKeyCategory,
  validateNodeEnvForRuntimeContext,
  validateSupabaseEndpointUrl,
  type EndpointValidationResult,
} from './authPolicyCore';
import {
  ALL_AUTHORIZED_SUPABASE_ORIGINS,
  ALL_AUTHORIZED_SUPABASE_WS_ORIGINS,
  AUTHORIZED_PRODUCTION_FRONTEND_ORIGINS,
  AUTHORIZED_REMOTE_SUPABASE_ORIGINS,
  AUTHORIZED_REMOTE_SUPABASE_WS_ORIGINS,
  deriveAuthorizedWsOriginFromHttpOrigin,
  isProductionFrontendHostname,
} from './remoteAuthorizedOrigins';
import { sha256Hex128 } from './sha256';

export {
  ALL_AUTHORIZED_SUPABASE_ORIGINS,
  ALL_AUTHORIZED_SUPABASE_WS_ORIGINS,
  AUTHORIZED_PRODUCTION_FRONTEND_ORIGINS,
  AUTHORIZED_REMOTE_SUPABASE_ORIGINS,
  AUTHORIZED_REMOTE_SUPABASE_WS_ORIGINS,
  AUTHORIZED_SUPABASE_ORIGINS,
  AUTHORIZED_SUPABASE_WS_ORIGINS,
  deriveAuthorizedWsOriginFromHttpOrigin,
  isProductionFrontendHostname,
  validateSupabaseEndpointUrl,
  type EndpointValidationResult,
};

export const DEMO_ISOLATED_NAMESPACE = 'sisae:DEMO_ISOLATED:demo:local_isolated:v1';

const LOCAL_DEV_HOSTNAMES = new Set(['127.0.0.1', 'localhost']);

function makeConfigError(code: AuthConfigErrorCode, userMessage: string): AuthConfigurationResult {
  const error: AuthError = {
    code,
    userMessage,
    retryable: false,
  };
  return { ok: false, error };
}

/**
 * Clasifica estructuralmente la llave Supabase recibida (RB11-04 / RB3-02).
 * Delega directamente en authPolicyCore.classifySupabaseKeyStructure().
 */
export function classifySupabaseKey(rawKey: string | undefined): SupabaseKeyCategory {
  return classifySupabaseKeyStructure(rawKey);
}

/**
 * Deriva el namespace uniforme de almacenamiento y canales (RB11-02, RB11-03, RB12-03).
 * Ninguna llave ni secreto participa en el cálculo.
 */
export function deriveAuthNamespace(
  mode: AuthMode,
  envScope: AuthEnvScope,
  canonicalOrigin: string | null
): string {
  if (mode === 'DEMO_ISOLATED') {
    return DEMO_ISOLATED_NAMESPACE;
  }
  const canonicalInput = `sisae|v1|${mode}|${envScope}|${canonicalOrigin ?? ''}`;
  const projectHash128 = sha256Hex128(canonicalInput);
  return `sisae:${mode}:${envScope}:${projectHash128}:v1`;
}

/**
 * Resuelve y valida de forma pura y determinista la configuración de autenticación
 * aplicando la tabla de 13 escenarios de B.2.1 Sec. 8.1 (RB2-01) y reglas R1-A06.
 */
export function resolveAuthConfiguration(input: AuthConfigInput): AuthConfigurationResult {
  // 1. Validación obligatoria de la constante de compilación y flags de Vite
  if (typeof input.isBuildCommand !== 'boolean') {
    return makeConfigError(
      'CONFIG_CONTRADICTORY_BUILD_FLAGS',
      'Error de configuración de compilación: indicador de entorno de build ausente o inválido.'
    );
  }

  if (typeof input.prod !== 'boolean' || typeof input.dev !== 'boolean' || input.prod === input.dev) {
    return makeConfigError(
      'CONFIG_CONTRADICTORY_BUILD_FLAGS',
      'Error de configuración de entorno: indicadores de compilación contradictorios.'
    );
  }

  // 1b. Política de coherencia de NODE_ENV (regla compartida de authPolicyCore.ts)
  const nodeEnvCheck = validateNodeEnvForRuntimeContext({
    nodeEnv: input.nodeEnv,
    isBuildCommand: input.isBuildCommand,
    prod: input.prod,
    dev: input.dev,
    viteMode: input.viteMode,
    rawMode: input.rawMode,
  });
  if (!nodeEnvCheck.ok) {
    return makeConfigError(
      'CONFIG_CONTRADICTORY_BUILD_FLAGS',
      nodeEnvCheck.message ?? 'Error de configuración de entorno: NODE_ENV incompatible con la política SISAE.'
    );
  }

  // 1c. Rechazo absoluto de llaves privilegiadas identificables en CUALQUIER modo (incluso DEMO_ISOLATED)
  if (typeof input.rawSupabaseKey === 'string' && input.rawSupabaseKey.length > 0) {
    const preCheckKeyCategory = classifySupabaseKey(input.rawSupabaseKey);
    if (isPrivilegedKeyCategory(preCheckKeyCategory)) {
      return makeConfigError(
        'CONFIG_FORBIDDEN_PRIVILEGED_KEY',
        'Se detectó una credencial privilegiada no permitida en la configuración del cliente.'
      );
    }
  }

  // 2. Resolución estricta de VITE_SISAE_AUTH_MODE
  let resolvedMode: AuthMode;
  let implicitDemoDefaultUsed = false;

  if (input.rawMode === undefined) {
    // Regla única de default implícito DEMO_ISOLATED (5 condiciones simultáneas - RB2-01):
    // 1. __SISAE_IS_BUILD_COMMAND__ === false (nunca un bundle compilado)
    // 2. DEV === true && PROD === false
    // 3. MODE === 'development'
    // 4. hostname estrictamente local ('127.0.0.1' o 'localhost')
    // 5. NODE_ENV no contradictorio (ni 'production' ni 'test')
    const normalizedHostname = typeof input.hostname === 'string' ? input.hostname.toLowerCase() : '';
    const isLocalOrigin = LOCAL_DEV_HOSTNAMES.has(normalizedHostname);
    const nodeEnvContradiction = input.nodeEnv === 'production' || input.nodeEnv === 'test';

    const canUseImplicitDemoDefault =
      input.isBuildCommand === false &&
      input.dev === true &&
      input.prod === false &&
      input.viteMode === 'development' &&
      isLocalOrigin &&
      !nodeEnvContradiction;

    if (!canUseImplicitDemoDefault) {
      return makeConfigError(
        'CONFIG_MISSING_MODE_IN_BUILD',
        'Configuración incompleta: debe declararse explícitamente la modalidad de autenticación autorizada.'
      );
    }

    resolvedMode = 'DEMO_ISOLATED';
    implicitDemoDefaultUsed = true;
  } else if (isExplicitValidAuthMode(input.rawMode)) {
    resolvedMode = input.rawMode;
  } else {
    return makeConfigError(
      'CONFIG_EMPTY_OR_UNKNOWN_MODE',
      'La modalidad de autenticación configurada es inválida o no está soportada.'
    );
  }

  // 3. Rama DEMO_ISOLATED (prohibida en despliegues productivos oficiales; 0 conexiones en local)
  if (resolvedMode === 'DEMO_ISOLATED') {
    if (isProductionFrontendHostname(input.hostname)) {
      return makeConfigError(
        'CONFIG_CONTRADICTORY_BUILD_FLAGS',
        'Configuración bloqueada: la modalidad DEMO_ISOLATED y las credenciales locales están prohibidas en el entorno productivo.'
      );
    }
    const namespace = deriveAuthNamespace('DEMO_ISOLATED', 'demo', null);
    const config: AuthConfiguration = {
      mode: 'DEMO_ISOLATED',
      envScope: 'demo',
      namespace,
      supabaseOrigin: null,
      supabaseKeyCategory: null,
      storageKey: `${namespace}:sb_auth`,
      callbackPath: '/auth/callback',
      inactivityWarningMs: 480_000,
      inactivityTimeoutMs: 600_000,
      roleRevalidationIntervalMs: 300_000,
      implicitDemoDefaultUsed,
    };
    return { ok: true, config };
  }

  // 4. Rama SUPABASE_AUTH (validación estricta compartida con preBuildEnvValidator)
  if (!input.rawSupabaseUrl || !input.rawSupabaseKey) {
    return makeConfigError(
      'CONFIG_MISSING_SUPABASE_ENV',
      'Configuración incompleta para la modalidad de autenticación seleccionada.'
    );
  }

  const endpointCheck = validateSupabaseEndpointUrl(
    input.rawSupabaseUrl,
    input.authorizedOrigins ?? ALL_AUTHORIZED_SUPABASE_ORIGINS
  );
  if (!endpointCheck.ok) {
    return makeConfigError(endpointCheck.code, endpointCheck.userMessage);
  }

  const keyCategory = classifySupabaseKey(input.rawSupabaseKey);
  if (isPrivilegedKeyCategory(keyCategory)) {
    return makeConfigError(
      'CONFIG_FORBIDDEN_PRIVILEGED_KEY',
      'Se detectó una credencial privilegiada no permitida en la configuración del cliente.'
    );
  }

  if (keyCategory === 'UNKNOWN_OR_MALFORMED') {
    return makeConfigError(
      'CONFIG_INVALID_SUPABASE_KEY',
      'La llave pública configurada para autenticación tiene un formato inválido.'
    );
  }

  const namespace = deriveAuthNamespace(
    'SUPABASE_AUTH',
    endpointCheck.envScope,
    endpointCheck.canonicalOrigin
  );

  const config: AuthConfiguration = {
    mode: 'SUPABASE_AUTH',
    envScope: endpointCheck.envScope,
    namespace,
    supabaseOrigin: endpointCheck.canonicalOrigin,
    supabaseKeyCategory: keyCategory,
    storageKey: `${namespace}:sb_auth`,
    callbackPath: '/auth/callback',
    inactivityWarningMs: 480_000,
    inactivityTimeoutMs: 600_000,
    roleRevalidationIntervalMs: 300_000,
    implicitDemoDefaultUsed: false,
  };

  return { ok: true, config };
}

/**
 * Lee las entradas reales de entorno del runtime (Vite + navegador) de forma segura
 * sin imprimir ni persistir valores sensibles.
 */
export function readRuntimeAuthConfigInput(): AuthConfigInput {
  let rawMode: string | undefined;
  let rawSupabaseUrl: string | undefined;
  let rawSupabaseKey: string | undefined;
  let prod: unknown;
  let dev: unknown;
  let viteMode: string | undefined;

  try {
    const metaEnv = import.meta.env;
    if (metaEnv && typeof metaEnv === 'object') {
      rawMode = typeof metaEnv.VITE_SISAE_AUTH_MODE === 'string' ? metaEnv.VITE_SISAE_AUTH_MODE : undefined;
      rawSupabaseUrl = typeof metaEnv.VITE_SUPABASE_URL === 'string' ? metaEnv.VITE_SUPABASE_URL : undefined;
      rawSupabaseKey = typeof metaEnv.VITE_SUPABASE_ANON_KEY === 'string' ? metaEnv.VITE_SUPABASE_ANON_KEY : undefined;
      prod = metaEnv.PROD;
      dev = metaEnv.DEV;
      viteMode = typeof metaEnv.MODE === 'string' ? metaEnv.MODE : undefined;
    }
  } catch {
    // Entornos sin import.meta.env
  }

  let isBuildCommand: unknown;
  try {
    isBuildCommand = typeof __SISAE_IS_BUILD_COMMAND__ !== 'undefined' ? __SISAE_IS_BUILD_COMMAND__ : undefined;
  } catch {
    isBuildCommand = undefined;
  }

  let nodeEnv: string | undefined;
  try {
    const globalProc = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process;
    nodeEnv = globalProc?.env?.NODE_ENV;
  } catch {
    nodeEnv = undefined;
  }

  let hostname: string | undefined;
  try {
    if (typeof window !== 'undefined' && window.location && typeof window.location.hostname === 'string') {
      hostname = window.location.hostname;
    }
  } catch {
    hostname = undefined;
  }

  return {
    rawMode,
    rawSupabaseUrl,
    rawSupabaseKey,
    isBuildCommand,
    prod,
    dev,
    viteMode,
    nodeEnv,
    hostname,
  };
}
