// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// NÚCLEO PURO Y COMPARTIDO DE POLÍTICAS DE CONFIGURACIÓN (FASE 17.4.2.2-B.3-R2)
// ============================================================================
// Consolidación arquitectónica R1-A06:
// Fuente única de verdad para las reglas compartidas entre:
//   - Validación previa a compilación (preBuildEnvValidator.ts / vite.config.ts)
//   - Validación en tiempo de ejecución (authConfigResolver.ts)
//
// Características:
// - Sin dependencias de Node ni del DOM (compatible con tsconfig.node.json y tsconfig.app.json).
// - Sin efectos secundarios ni lectura de archivos .env reales.
// - Nunca incluye valores sensibles en mensajes de error.
// ============================================================================

import type { AuthEnvScope, AuthMode, SupabaseKeyCategory } from './authContracts.ts';

export const AUTHORIZED_SUPABASE_ORIGINS: readonly string[] = Object.freeze([
  'http://127.0.0.1:54321',
]);

export const AUTHORIZED_SUPABASE_WS_ORIGINS: readonly string[] = Object.freeze([
  'ws://127.0.0.1:54321',
]);

/**
 * Orígenes locales autorizados del frontend SISAE según vite.config.ts
 * (`server.port = 5173`, `preview.port = 4173`, ambos restringidos a `127.0.0.1`).
 * Estrictamente separados del origen API de Supabase (`54321`) — B4-A06.
 */
export const AUTHORIZED_FRONTEND_APP_ORIGINS: readonly string[] = Object.freeze([
  'http://127.0.0.1:5173',
  'http://127.0.0.1:4173',
]);

export const CANONICAL_FRONTEND_CALLBACK_PATH = '/auth/callback';

export const ALLOWED_NODE_ENV_VALUES: ReadonlySet<string> = new Set([
  'development',
  'production',
  'test',
]);

export const FORBIDDEN_VITE_ENV_NAME =
  /^VITE_.*(SERVICE_ROLE|SECRET_KEY|SUPABASE_SECRET|PGPASSWORD|DB_PASSWORD|PRIVATE_KEY)/i;

const BASE64URL_SEGMENT = /^[A-Za-z0-9_-]+$/;
const PUBLISHABLE_BODY = /^[A-Za-z0-9_.-]{8,}$/;

export function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f || /\s/.test(value[i])) {
      return true;
    }
  }
  return false;
}

export function isExplicitValidAuthMode(rawMode: unknown): rawMode is AuthMode {
  return rawMode === 'DEMO_ISOLATED' || rawMode === 'SUPABASE_AUTH';
}

function decodeBase64UrlToUtf8(segment: string): string | null {
  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLen);

    if (typeof atob === 'function') {
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Clasifica estructuralmente una llave Supabase recibida (RB11-04 / RB3-02).
 * NOTA DE LIMITACIÓN EXPLÍCITA:
 * Inspeccionar la estructura o payload de un JWT en cliente NO demuestra autenticidad
 * criptográfica; la validación efectiva ocurre siempre en el servidor. La llave
 * anon/publishable es pública y no constituye autorización suficiente por sí sola.
 */
export function classifySupabaseKeyStructure(rawKey: string | undefined): SupabaseKeyCategory {
  if (typeof rawKey !== 'string' || rawKey.length === 0 || hasControlOrWhitespace(rawKey)) {
    return 'UNKNOWN_OR_MALFORMED';
  }

  if (rawKey.startsWith('sb_secret_')) {
    return 'FORBIDDEN_SECRET_MODERN';
  }

  if (rawKey.startsWith('sb_temp_')) {
    return 'UNKNOWN_OR_MALFORMED';
  }

  if (rawKey.startsWith('sb_publishable_')) {
    const body = rawKey.slice('sb_publishable_'.length);
    return PUBLISHABLE_BODY.test(body) ? 'PUBLISHABLE_MODERN' : 'UNKNOWN_OR_MALFORMED';
  }

  if (rawKey.startsWith('sb_')) {
    return 'UNKNOWN_OR_MALFORMED';
  }

  const parts = rawKey.split('.');
  if (parts.length !== 3 || parts.some((p) => p.length === 0 || !BASE64URL_SEGMENT.test(p))) {
    return 'UNKNOWN_OR_MALFORMED';
  }

  const headerText = decodeBase64UrlToUtf8(parts[0]);
  const payloadText = decodeBase64UrlToUtf8(parts[1]);
  if (!headerText || !payloadText) {
    return 'UNKNOWN_OR_MALFORMED';
  }

  try {
    const header = JSON.parse(headerText) as Record<string, unknown>;
    const payload = JSON.parse(payloadText) as Record<string, unknown>;
    if (!header || typeof header !== 'object' || typeof header.alg !== 'string') {
      return 'UNKNOWN_OR_MALFORMED';
    }
    if (!payload || typeof payload !== 'object') {
      return 'UNKNOWN_OR_MALFORMED';
    }

    const role = typeof payload.role === 'string' ? payload.role.trim().toLowerCase() : '';
    if (role === 'service_role' || role === 'supabase_admin' || role === 'postgres') {
      return 'FORBIDDEN_SERVICE_ROLE_JWT';
    }
    if (role === 'anon') {
      return 'ANON_JWT_LEGACY';
    }
    return 'UNKNOWN_OR_MALFORMED';
  } catch {
    return 'UNKNOWN_OR_MALFORMED';
  }
}

export function isPrivilegedKeyCategory(category: SupabaseKeyCategory): boolean {
  return category === 'FORBIDDEN_SERVICE_ROLE_JWT' || category === 'FORBIDDEN_SECRET_MODERN';
}

export type EndpointValidationResult =
  | { readonly ok: true; readonly canonicalOrigin: string; readonly envScope: AuthEnvScope }
  | {
      readonly ok: false;
      readonly code: 'CONFIG_INVALID_URL' | 'CONFIG_UNAUTHORIZED_TARGET';
      readonly userMessage: string;
    };

/**
 * Valida sintaxis, estructura estricta (sin credenciales, rutas extra, query ni fragmento)
 * y pertenencia exacta a la allowlist de orígenes Supabase autorizados.
 */
export function validateSupabaseEndpointUrl(
  rawUrl: string | undefined,
  authorizedOrigins: readonly string[] = AUTHORIZED_SUPABASE_ORIGINS
): EndpointValidationResult {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) {
    return {
      ok: false,
      code: 'CONFIG_INVALID_URL',
      userMessage: 'La URL de configuración de autenticación no es válida.',
    };
  }

  if (hasControlOrWhitespace(rawUrl) || rawUrl.includes('\\')) {
    return {
      ok: false,
      code: 'CONFIG_INVALID_URL',
      userMessage: 'La URL de autenticación contiene caracteres no permitidos.',
    };
  }

  if (rawUrl.includes('?') || rawUrl.includes('#') || rawUrl.includes('@')) {
    return {
      ok: false,
      code: 'CONFIG_INVALID_URL',
      userMessage: 'La URL de autenticación no debe contener credenciales, query strings ni fragmentos.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      ok: false,
      code: 'CONFIG_INVALID_URL',
      userMessage: 'La URL de autenticación está malformada.',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      code: 'CONFIG_INVALID_URL',
      userMessage: 'Protocolo no permitido en la URL de autenticación.',
    };
  }

  if (parsed.username !== '' || parsed.password !== '') {
    return {
      ok: false,
      code: 'CONFIG_INVALID_URL',
      userMessage: 'No se permiten credenciales embebidas en la URL de autenticación.',
    };
  }

  if (parsed.search !== '' || parsed.hash !== '') {
    return {
      ok: false,
      code: 'CONFIG_INVALID_URL',
      userMessage: 'La URL de autenticación no admite parámetros ni fragmentos.',
    };
  }

  if (parsed.pathname !== '/' && parsed.pathname !== '') {
    return {
      ok: false,
      code: 'CONFIG_INVALID_URL',
      userMessage: 'La URL de autenticación no debe incluir rutas adicionales.',
    };
  }

  const canonicalOrigin = parsed.origin.toLowerCase();
  const normalizedRaw = rawUrl.endsWith('/') ? rawUrl.slice(0, -1).toLowerCase() : rawUrl.toLowerCase();

  if (normalizedRaw !== canonicalOrigin) {
    return {
      ok: false,
      code: 'CONFIG_INVALID_URL',
      userMessage: 'La URL de autenticación no coincide con su origen canónico exacto.',
    };
  }

  const normalizedAllowlist = authorizedOrigins.map((o) => o.toLowerCase());
  if (!normalizedAllowlist.includes(canonicalOrigin)) {
    return {
      ok: false,
      code: 'CONFIG_UNAUTHORIZED_TARGET',
      userMessage: 'El destino de autenticación configurado no se encuentra en la lista blanca autorizada.',
    };
  }

  const isLocalSandbox =
    parsed.protocol === 'http:' &&
    parsed.hostname === '127.0.0.1' &&
    parsed.port === '54321';

  const envScope: AuthEnvScope = isLocalSandbox ? 'sandbox_local' : 'remote_authorized';

  return {
    ok: true,
    canonicalOrigin,
    envScope,
  };
}

export interface NodeEnvCoherenceResult {
  readonly ok: boolean;
  readonly message?: string;
}

/**
 * Regla compartida de coherencia de NODE_ENV en contexto de compilación (vite build).
 * En compilación, NODE_ENV si se define debe ser exactamente 'production'.
 */
export function validateNodeEnvForBuildContext(nodeEnv: string | undefined): NodeEnvCoherenceResult {
  if (nodeEnv === undefined) {
    return { ok: true };
  }
  if (!ALLOWED_NODE_ENV_VALUES.has(nodeEnv)) {
    return {
      ok: false,
      message: 'NODE_ENV inválido o incompatible con la política SISAE durante compilación.',
    };
  }
  if (nodeEnv !== 'production') {
    return {
      ok: false,
      message: 'Un bundle compilado (vite build) requiere coherencia de entorno de producción (NODE_ENV ausente o production).',
    };
  }
  return { ok: true };
}

/**
 * Regla compartida de coherencia de NODE_ENV en tiempo de ejecución (runtime).
 */
export function validateNodeEnvForRuntimeContext(params: {
  readonly nodeEnv: string | undefined;
  readonly isBuildCommand: boolean;
  readonly prod: boolean;
  readonly dev: boolean;
  readonly viteMode: string | undefined;
  readonly rawMode: string | undefined;
}): NodeEnvCoherenceResult {
  const { nodeEnv, isBuildCommand, prod, dev, viteMode, rawMode } = params;
  if (nodeEnv === undefined) {
    return { ok: true };
  }

  if (!ALLOWED_NODE_ENV_VALUES.has(nodeEnv)) {
    return {
      ok: false,
      message: 'Error de configuración de entorno: NODE_ENV inválido o incompatible con la política SISAE.',
    };
  }

  if (nodeEnv === 'production' && (!prod || dev)) {
    return {
      ok: false,
      message: 'Error de configuración: NODE_ENV=production contradice los indicadores de entorno.',
    };
  }

  if (nodeEnv === 'development' && (prod || !dev)) {
    return {
      ok: false,
      message: 'Error de configuración: NODE_ENV=development contradice los indicadores de entorno.',
    };
  }

  if (isBuildCommand && rawMode !== undefined) {
    const buildCheck = validateNodeEnvForBuildContext(nodeEnv);
    if (!buildCheck.ok) {
      return {
        ok: false,
        message: 'Error de configuración: un bundle compilado requiere coherencia de entorno de producción.',
      };
    }
  }

  if (nodeEnv === 'test' && (viteMode !== 'test' || prod || !dev)) {
    return {
      ok: false,
      message: 'Error de configuración: NODE_ENV=test requiere entorno de pruebas coherente.',
    };
  }

  return { ok: true };
}

export type FrontendCallbackValidationResult =
  | { readonly ok: true; readonly canonicalOrigin: string; readonly callbackUrl: string }
  | { readonly ok: false; readonly reason: string };

/**
 * Valida estrictamente el origen de la aplicación frontend y construye la URL
 * canónica `/auth/callback` (B4-A06).
 * - Rechaza orígenes ausentes, el origen API de Supabase (`:54321`), orígenes remotos,
 *   credenciales embebidas, query strings, fragmentos, rutas extra o caracteres de control.
 */
export function validateFrontendCallbackOrigin(
  rawOrigin: string | undefined,
  authorizedFrontendOrigins: readonly string[] = AUTHORIZED_FRONTEND_APP_ORIGINS
): FrontendCallbackValidationResult {
  if (typeof rawOrigin !== 'string' || rawOrigin.length === 0) {
    return { ok: false, reason: 'FRONTEND_ORIGIN_MISSING' };
  }
  if (
    hasControlOrWhitespace(rawOrigin) ||
    rawOrigin.includes('\\') ||
    rawOrigin.includes('?') ||
    rawOrigin.includes('#') ||
    rawOrigin.includes('@')
  ) {
    return { ok: false, reason: 'FRONTEND_ORIGIN_FORBIDDEN_CHARACTERS' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    return { ok: false, reason: 'FRONTEND_ORIGIN_MALFORMED' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'FRONTEND_ORIGIN_INVALID_PROTOCOL' };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, reason: 'FRONTEND_ORIGIN_EMBEDDED_CREDENTIALS' };
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    return { ok: false, reason: 'FRONTEND_ORIGIN_QUERY_OR_FRAGMENT' };
  }
  if (parsed.pathname !== '/' && parsed.pathname !== '') {
    return { ok: false, reason: 'FRONTEND_ORIGIN_EXTRA_PATH' };
  }

  const canonicalOrigin = parsed.origin.toLowerCase();
  const normalizedRaw = rawOrigin.endsWith('/') ? rawOrigin.slice(0, -1).toLowerCase() : rawOrigin.toLowerCase();
  if (normalizedRaw !== canonicalOrigin) {
    return { ok: false, reason: 'FRONTEND_ORIGIN_NON_CANONICAL' };
  }

  // Prohibir explícitamente reutilizar cualquier origen API de Supabase como callback frontend
  if (AUTHORIZED_SUPABASE_ORIGINS.map((o) => o.toLowerCase()).includes(canonicalOrigin)) {
    return { ok: false, reason: 'FRONTEND_ORIGIN_IS_SUPABASE_API' };
  }

  const allowlist = authorizedFrontendOrigins.map((o) => o.toLowerCase());
  if (!allowlist.includes(canonicalOrigin)) {
    return { ok: false, reason: 'FRONTEND_ORIGIN_UNAUTHORIZED' };
  }

  return {
    ok: true,
    canonicalOrigin,
    callbackUrl: `${canonicalOrigin}${CANONICAL_FRONTEND_CALLBACK_PATH}`,
  };
}
