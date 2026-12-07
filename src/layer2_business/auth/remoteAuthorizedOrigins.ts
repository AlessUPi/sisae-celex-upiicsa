// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// ORÍGENES REMOTOS OFICIALES AUTORIZADOS (FASE P1.2 — SIN WILDCARDS)
// ============================================================================
// Complementa el núcleo sandbox local de authPolicyCore.ts sin alterar las
// constantes base B.3–B.4 (`AUTHORIZED_SUPABASE_ORIGINS` / `AUTHORIZED_FRONTEND_APP_ORIGINS`).
// ============================================================================

import {
  AUTHORIZED_FRONTEND_APP_ORIGINS,
  AUTHORIZED_SUPABASE_ORIGINS,
  AUTHORIZED_SUPABASE_WS_ORIGINS,
} from './authPolicyCore.ts';

export const AUTHORIZED_REMOTE_SUPABASE_ORIGINS: readonly string[] = Object.freeze([
  'https://ggfososkxgadtzomitxb.supabase.co',
]);

export const AUTHORIZED_REMOTE_SUPABASE_WS_ORIGINS: readonly string[] = Object.freeze([
  'wss://ggfososkxgadtzomitxb.supabase.co',
]);

export const AUTHORIZED_PRODUCTION_FRONTEND_ORIGINS: readonly string[] = Object.freeze([
  'https://sisae-celex.vercel.app',
]);

export const ALL_AUTHORIZED_SUPABASE_ORIGINS: readonly string[] = Object.freeze([
  ...AUTHORIZED_SUPABASE_ORIGINS,
  ...AUTHORIZED_REMOTE_SUPABASE_ORIGINS,
]);

export const ALL_AUTHORIZED_SUPABASE_WS_ORIGINS: readonly string[] = Object.freeze([
  ...AUTHORIZED_SUPABASE_WS_ORIGINS,
  ...AUTHORIZED_REMOTE_SUPABASE_WS_ORIGINS,
]);

export const ALL_AUTHORIZED_FRONTEND_APP_ORIGINS: readonly string[] = Object.freeze([
  ...AUTHORIZED_FRONTEND_APP_ORIGINS,
  ...AUTHORIZED_PRODUCTION_FRONTEND_ORIGINS,
]);

export const PRODUCTION_FRONTEND_HOSTNAMES: ReadonlySet<string> = new Set(
  AUTHORIZED_PRODUCTION_FRONTEND_ORIGINS.map((origin) => new URL(origin).hostname.toLowerCase())
);

/**
 * Determina si un hostname corresponde a un despliegue productivo oficial
 * donde DEMO_ISOLATED y las credenciales locales están prohibidos (Fase P1.2).
 */
export function isProductionFrontendHostname(hostname: string | undefined): boolean {
  if (typeof hostname !== 'string' || hostname.trim().length === 0) {
    return false;
  }
  return PRODUCTION_FRONTEND_HOSTNAMES.has(hostname.trim().toLowerCase());
}

/**
 * Deriva el origen WebSocket exacto (`ws://` o `wss://`) correspondiente a un
 * origen HTTP/HTTPS de Supabase previamente validado contra la allowlist.
 */
export function deriveAuthorizedWsOriginFromHttpOrigin(
  httpOrigin: string,
  authorizedWsOrigins: readonly string[] = ALL_AUTHORIZED_SUPABASE_WS_ORIGINS
): string | null {
  try {
    const parsed = new URL(httpOrigin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    const candidate = `${wsProtocol}//${parsed.host}`.toLowerCase();
    const allowed = authorizedWsOrigins.map((o) => o.toLowerCase());
    return allowed.includes(candidate) ? candidate : null;
  } catch {
    return null;
  }
}
