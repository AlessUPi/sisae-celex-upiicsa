// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// FACHADA DE CONFIGURACIÓN DE MODALIDAD DE AUTENTICACIÓN (FASE 17.4.2.2-B.3)
// ============================================================================
// Delega estrictamente en AuthConfigResolver (fail-closed, sin fallback a demo).
// ============================================================================

import type { AuthExecutionMode } from '../types';
import type { AuthConfigInput, AuthConfigurationResult } from './auth/authContracts';
import {
  AUTHORIZED_SUPABASE_ORIGINS,
  readRuntimeAuthConfigInput,
  resolveAuthConfiguration,
} from './auth/authConfigResolver';

let testConfigInputOverride: AuthConfigInput | null = null;
let legacyTestModeOverride: AuthExecutionMode | null = null;

export function getActiveAuthConfigInput(): AuthConfigInput {
  if (testConfigInputOverride !== null) {
    return testConfigInputOverride;
  }

  if (legacyTestModeOverride !== null) {
    if (legacyTestModeOverride === 'DEMO_ISOLATED') {
      return {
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
    }

    return {
      rawMode: 'SUPABASE_AUTH',
      rawSupabaseUrl: AUTHORIZED_SUPABASE_ORIGINS[0],
      rawSupabaseKey: 'sb_publishable_test_override_sandbox_only',
      isBuildCommand: false,
      prod: false,
      dev: true,
      viteMode: 'test',
      nodeEnv: 'test',
      hostname: '127.0.0.1',
    };
  }

  return readRuntimeAuthConfigInput();
}

export function getResolvedAuthConfiguration(): AuthConfigurationResult {
  return resolveAuthConfiguration(getActiveAuthConfigInput());
}

/**
 * Devuelve la modalidad de ejecución solo si la configuración es válida.
 * Ante CONFIG_ERROR retorna null (fail-closed, sin degradar a DEMO_ISOLATED).
 */
export function getConfiguredAuthMode(): AuthExecutionMode | null {
  const result = getResolvedAuthConfiguration();
  return result.ok ? result.config.mode : null;
}

export function isDemoIsolatedMode(): boolean {
  const result = getResolvedAuthConfiguration();
  return result.ok && result.config.mode === 'DEMO_ISOLATED';
}

export function isSupabaseAuthMode(): boolean {
  const result = getResolvedAuthConfiguration();
  return result.ok && result.config.mode === 'SUPABASE_AUTH';
}

export function isAuthConfigError(): boolean {
  return !getResolvedAuthConfiguration().ok;
}

export function isRemoteProtectedPersistenceEnabled(): boolean {
  return isSupabaseAuthMode();
}

/**
 * Permite inyectar una configuración completa y determinista en pruebas unitarias
 * aisladas, sin leer archivos .env reales ni conectar a Supabase.
 */
export function setAuthConfigInputOverrideForTests(input: AuthConfigInput | null): void {
  testConfigInputOverride = input;
  if (input !== null) {
    legacyTestModeOverride = null;
  }
}

/**
 * Compatibilidad con pruebas heredadas que fijan directamente el modo.
 */
export function setAuthModeOverrideForTests(mode: AuthExecutionMode | null): void {
  legacyTestModeOverride = mode;
  if (mode !== null) {
    testConfigInputOverride = null;
  }
}
