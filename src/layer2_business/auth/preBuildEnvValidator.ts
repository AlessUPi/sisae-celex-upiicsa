// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// VALIDADOR PREVIO A COMPILACIÓN (FASE 17.4.2.2-B.3-R1 / B.3-R2 — RB3-01, R1-A06)
// ============================================================================
// Delega las reglas compartidas en authPolicyCore.ts para mantener una única
// implementación autoritativa de la política de seguridad entre compilación y
// tiempo de ejecución.
//
// Invariantes aplicadas en todo `vite build` (R1-A06):
// - Todo build exige `VITE_SISAE_AUTH_MODE` explícito y válido (`DEMO_ISOLATED` o `SUPABASE_AUTH`).
// - Rechaza modos ausentes, vacíos, inválidos o híbridos ANTES de emitir el bundle.
// - Valida coherencia de `NODE_ENV` en contexto de compilación (ausente o `'production'`).
// - Rechaza llaves privilegiadas identificables o nombres `VITE_*` privilegiados en cualquier modo.
// - En `SUPABASE_AUTH`, exige URL exacta en allowlist (`http://127.0.0.1:54321`) y llave pública válida.
// - Nunca imprime valores de variables de entorno ni llaves en mensajes de error.
// ============================================================================

import {
  FORBIDDEN_VITE_ENV_NAME,
  classifySupabaseKeyStructure,
  isExplicitValidAuthMode,
  isPrivilegedKeyCategory,
  validateNodeEnvForBuildContext,
  validateSupabaseEndpointUrl,
} from './authPolicyCore.ts';
import { ALL_AUTHORIZED_SUPABASE_ORIGINS } from './remoteAuthorizedOrigins.ts';
import type { SupabaseKeyCategory } from './authContracts.ts';

export type PreBuildKeyCategory = SupabaseKeyCategory;

export type PreBuildViolationCode =
  | 'PREBUILD_MISSING_AUTH_MODE'
  | 'PREBUILD_INVALID_AUTH_MODE'
  | 'PREBUILD_DEMO_FORBIDDEN_IN_PRODUCTION'
  | 'PREBUILD_CONTRADICTORY_NODE_ENV'
  | 'PREBUILD_FORBIDDEN_PRIVILEGED_KEY'
  | 'PREBUILD_FORBIDDEN_PRIVILEGED_ENV_NAME'
  | 'PREBUILD_MISSING_SUPABASE_ENV'
  | 'PREBUILD_UNAUTHORIZED_SUPABASE_TARGET'
  | 'PREBUILD_INVALID_SUPABASE_KEY';

export interface PreBuildValidationViolation {
  readonly code: PreBuildViolationCode;
  readonly envKeyName: string;
  readonly message: string;
}

export interface PreBuildValidationResult {
  readonly ok: boolean;
  readonly violations: readonly PreBuildValidationViolation[];
}

export interface PreBuildValidationOptions {
  readonly authorizedOrigins?: readonly string[];
  readonly nodeEnv?: string;
  readonly vercelEnv?: string;
  readonly isProductionDeploy?: boolean;
}

export class PreBuildSecurityError extends Error {
  public readonly violations: readonly PreBuildValidationViolation[];

  constructor(violations: readonly PreBuildValidationViolation[]) {
    const summary = violations.map((v) => `${v.code} (${v.envKeyName}): ${v.message}`).join('; ');
    super(`Compilación bloqueada por política de seguridad SISAE: ${summary}`);
    this.name = 'PreBuildSecurityError';
    this.violations = violations;
  }
}

export { classifySupabaseKeyStructure, isPrivilegedKeyCategory };

/**
 * Valida un mapa de variables de entorno `VITE_*` ANTES de compilar el bundle.
 * Nunca incluye el valor de ninguna variable en los mensajes de error.
 */
export function validateViteEnvBeforeBuild(
  env: Record<string, string | undefined>,
  options: PreBuildValidationOptions = {}
): PreBuildValidationResult {
  const violations: PreBuildValidationViolation[] = [];
  const allowedOrigins = options.authorizedOrigins ?? ALL_AUTHORIZED_SUPABASE_ORIGINS;
  const isProdDeployment =
    options.isProductionDeploy === true ||
    (typeof options.vercelEnv === 'string' && options.vercelEnv.trim().toLowerCase() === 'production');

  // 1. Coherencia de NODE_ENV en contexto de compilación (R1-A06)
  const nodeEnvCheck = validateNodeEnvForBuildContext(options.nodeEnv);
  if (!nodeEnvCheck.ok) {
    violations.push({
      code: 'PREBUILD_CONTRADICTORY_NODE_ENV',
      envKeyName: 'NODE_ENV',
      message: nodeEnvCheck.message ?? 'NODE_ENV incompatible con política de compilación SISAE.',
    });
  }

  // 2. Inspeccionar TODA variable VITE_* contra formatos y nombres privilegiados,
  // independientemente de si el modo es DEMO_ISOLATED, SUPABASE_AUTH o ausente.
  for (const [keyName, rawVal] of Object.entries(env)) {
    if (!keyName.startsWith('VITE_') || typeof rawVal !== 'string' || rawVal.length === 0) {
      continue;
    }

    if (FORBIDDEN_VITE_ENV_NAME.test(keyName)) {
      violations.push({
        code: 'PREBUILD_FORBIDDEN_PRIVILEGED_ENV_NAME',
        envKeyName: keyName,
        message: 'Nombre de variable pública VITE_* incompatible con el aislamiento de credenciales privilegiadas.',
      });
    }

    const keyCategory = classifySupabaseKeyStructure(rawVal);
    if (isPrivilegedKeyCategory(keyCategory)) {
      violations.push({
        code: 'PREBUILD_FORBIDDEN_PRIVILEGED_KEY',
        envKeyName: keyName,
        message: 'Se detectó una credencial privilegiada identificable en una variable VITE_* expuesta al bundle cliente.',
      });
    }
  }

  // 3. R1-A06: Todo build exige modo explícito válido (`DEMO_ISOLATED` o `SUPABASE_AUTH`).
  // El default implícito DEMO_ISOLATED solo existe en servidor de desarrollo local, NUNCA en build.
  const rawMode = env.VITE_SISAE_AUTH_MODE;
  if (rawMode === undefined) {
    violations.push({
      code: 'PREBUILD_MISSING_AUTH_MODE',
      envKeyName: 'VITE_SISAE_AUTH_MODE',
      message: 'Todo build requiere declarar explícitamente VITE_SISAE_AUTH_MODE (DEMO_ISOLATED o SUPABASE_AUTH).',
    });
  } else if (!isExplicitValidAuthMode(rawMode)) {
    violations.push({
      code: 'PREBUILD_INVALID_AUTH_MODE',
      envKeyName: 'VITE_SISAE_AUTH_MODE',
      message: 'Modalidad de autenticación inválida, vacía o no soportada en configuración de compilación.',
    });
  } else if (rawMode === 'DEMO_ISOLATED' && isProdDeployment) {
    violations.push({
      code: 'PREBUILD_DEMO_FORBIDDEN_IN_PRODUCTION',
      envKeyName: 'VITE_SISAE_AUTH_MODE',
      message: 'La modalidad DEMO_ISOLATED y las credenciales locales están prohibidas en despliegues de producción; configure SUPABASE_AUTH.',
    });
  }

  // 4. Si el build apunta explícitamente a SUPABASE_AUTH, aplicar exactamente las mismas reglas
  // de destino y llave pública que AuthConfigResolver (authPolicyCore.ts).
  if (rawMode === 'SUPABASE_AUTH') {
    const rawUrl = env.VITE_SUPABASE_URL;
    const rawKey = env.VITE_SUPABASE_ANON_KEY;

    if (!rawUrl || !rawKey) {
      violations.push({
        code: 'PREBUILD_MISSING_SUPABASE_ENV',
        envKeyName: !rawUrl ? 'VITE_SUPABASE_URL' : 'VITE_SUPABASE_ANON_KEY',
        message: 'Configuración SUPABASE_AUTH incompleta: faltan variables obligatorias para compilación.',
      });
    }

    if (rawUrl) {
      const endpointResult = validateSupabaseEndpointUrl(rawUrl, allowedOrigins);
      if (!endpointResult.ok) {
        violations.push({
          code: 'PREBUILD_UNAUTHORIZED_SUPABASE_TARGET',
          envKeyName: 'VITE_SUPABASE_URL',
          message: endpointResult.userMessage,
        });
      }
    }

    if (rawKey) {
      const anonCategory = classifySupabaseKeyStructure(rawKey);
      if (anonCategory === 'UNKNOWN_OR_MALFORMED') {
        violations.push({
          code: 'PREBUILD_INVALID_SUPABASE_KEY',
          envKeyName: 'VITE_SUPABASE_ANON_KEY',
          message: 'La llave pública configurada para SUPABASE_AUTH tiene un formato inválido.',
        });
      }
    }
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}

export function assertSafeViteEnvBeforeBuild(
  env: Record<string, string | undefined>,
  options: PreBuildValidationOptions = {}
): void {
  const result = validateViteEnvBeforeBuild(env, options);
  if (!result.ok) {
    throw new PreBuildSecurityError(result.violations);
  }
}
