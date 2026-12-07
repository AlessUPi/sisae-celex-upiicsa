// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// GUARDIA DE RED HTTP Y TRANSPORTE WEBSOCKET
// (FASE 17.4.2.2-B.3 / B.3-R1 RB3-07 / B.3-R2 R1-A04 & R1-A05)
// ============================================================================
// - R1-A04: Verifica vigencia de época ANTES y DESPUÉS de recibir respuesta
//   HTTP (incluso si fetch ignora AbortSignal), cancela cuerpos descartados y
//   preserva señales de cancelación del consumidor.
//   NOTA: Esta barrera NO sustituye las verificaciones de sessionGeneration en
//   B.4 y B.7 durante el procesamiento asíncrono posterior de respuestas.
// - R1-A05: Delimitación exacta de rutas WebSocket Realtime (`/realtime/v1` y
//   `/realtime/v1/websocket`), rechazando `/realtime/v10/websocket`,
//   `/realtime/v1-other`, fragmentos, rutas codificadas o ambiguas.
// - Nunca registra URLs completas, tokens, apikey ni cabeceras en errores.
// ============================================================================

import type { WebSocketLike } from '@supabase/realtime-js';
import {
  ALL_AUTHORIZED_SUPABASE_ORIGINS,
  ALL_AUTHORIZED_SUPABASE_WS_ORIGINS,
} from '../../layer2_business/auth/authConfigResolver';

export type NetworkPolicyErrorCode =
  | 'NETWORK_INVALID_TARGET_URL'
  | 'NETWORK_UNAUTHORIZED_ORIGIN'
  | 'NETWORK_UNAUTHORIZED_REDIRECT'
  | 'NETWORK_EPOCH_RETIRED'
  | 'NETWORK_FETCH_UNAVAILABLE'
  | 'NETWORK_WEBSOCKET_UNAVAILABLE';

export class NetworkPolicyError extends Error {
  public readonly code: NetworkPolicyErrorCode;

  constructor(code: NetworkPolicyErrorCode, message: string) {
    super(message);
    this.name = 'NetworkPolicyError';
    this.code = code;
  }
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type WebSocketTransportConstructor = new (
  address: string | URL,
  protocols?: string | string[],
  options?: unknown
) => WebSocketLike;

export interface AuthorizedFetchOptions {
  readonly allowedOrigin: string;
  readonly baseFetch?: FetchLike;
  readonly isEpochActive?: () => boolean;
  readonly epochSignal?: AbortSignal;
}

export interface AuthorizedWebSocketTransportOptions {
  readonly allowedWsOrigin: string;
  readonly baseTransport?: WebSocketTransportConstructor;
  readonly isEpochActive?: () => boolean;
  readonly requireRealtimePath?: boolean;
}

/**
 * Rutas exactas construidas por `@supabase/supabase-js@2.119.2` +
 * `@supabase/realtime-js@2.119.2` (`new URL("realtime/v1", baseUrl)` y sufijo
 * Phoenix `/websocket`). No admite prefijos ambiguos como `/realtime/v10/...`
 * ni `/realtime/v1-other`.
 */
export const AUTHORIZED_REALTIME_WS_PATHS: ReadonlySet<string> = new Set([
  '/realtime/v1',
  '/realtime/v1/websocket',
]);

function hasForbiddenUrlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f || value[i] === '\\' || /\s/.test(value[i])) {
      return true;
    }
  }
  return false;
}

function extractRawUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  if (input && typeof input === 'object' && 'url' in input && typeof input.url === 'string') {
    return input.url;
  }
  throw new NetworkPolicyError(
    'NETWORK_INVALID_TARGET_URL',
    'No se pudo determinar la URL de destino para la validación de red.'
  );
}

function safelyDiscardResponseBody(response: Response | null | undefined): void {
  try {
    const body = response?.body;
    if (body && typeof body.cancel === 'function') {
      void body.cancel().catch(() => undefined);
    }
  } catch {
    // Nunca lanzar al descartar un cuerpo de respuesta rechazada
  }
}

/**
 * Valida que una URL de petición HTTP/HTTPS pertenezca exactamente al origen
 * Supabase autorizado, sin credenciales embebidas ni caracteres engañosos.
 */
export function assertAuthorizedRequestUrl(rawUrl: string, allowedOrigin: string): URL {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || hasForbiddenUrlCharacters(rawUrl)) {
    throw new NetworkPolicyError(
      'NETWORK_INVALID_TARGET_URL',
      'La URL de solicitud contiene caracteres inválidos.'
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new NetworkPolicyError(
      'NETWORK_INVALID_TARGET_URL',
      'La URL de solicitud está malformada o es relativa sin origen explícito.'
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new NetworkPolicyError(
      'NETWORK_UNAUTHORIZED_ORIGIN',
      'Protocolo de red no permitido para solicitudes de autenticación.'
    );
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new NetworkPolicyError(
      'NETWORK_INVALID_TARGET_URL',
      'No se permiten credenciales embebidas en solicitudes de red.'
    );
  }

  const normalizedAllowed = allowedOrigin.toLowerCase();
  const normalizedTarget = parsed.origin.toLowerCase();

  if (normalizedTarget !== normalizedAllowed) {
    throw new NetworkPolicyError(
      'NETWORK_UNAUTHORIZED_ORIGIN',
      'Solicitud bloqueada: el destino no coincide con el origen autorizado.'
    );
  }

  return parsed;
}

/**
 * Valida si una URL WebSocket pertenece estrictamente a la allowlist WS local
 * (`ws://127.0.0.1:54321`) y, cuando `requireRealtimePath` es true, que la ruta
 * coincida exactamente con `/realtime/v1` o `/realtime/v1/websocket` sin
 * segmentos manipulados, secuencias codificadas, credenciales ni fragmentos.
 */
export function isAuthorizedWebSocketUrl(
  rawUrl: string,
  allowedWsOrigins: readonly string[] = ALL_AUTHORIZED_SUPABASE_WS_ORIGINS,
  options: { readonly requireRealtimePath?: boolean } = {}
): boolean {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || hasForbiddenUrlCharacters(rawUrl)) {
    return false;
  }

  // Rechazar fragmentos explícitos en URLs WebSocket
  if (rawUrl.includes('#')) {
    return false;
  }

  // Bloquea credenciales embebidas o trucos con '@' antes del query
  const beforeQuery = rawUrl.split('?')[0];
  if (beforeQuery.includes('@')) {
    return false;
  }

  // Extraer la porción cruda de ruta después de `scheme://authority` para detectar
  // secuencias codificadas (%2f, %2e, %5c), segmentos `..` o barras duplicadas `//`
  const schemeEnd = beforeQuery.indexOf('://');
  if (schemeEnd < 0) {
    return false;
  }
  const afterAuthoritySlash = beforeQuery.indexOf('/', schemeEnd + 3);
  const rawPathPortion = afterAuthoritySlash >= 0 ? beforeQuery.slice(afterAuthoritySlash) : '';
  if (
    rawPathPortion.includes('..') ||
    rawPathPortion.includes('//') ||
    /%2f|%5c|%2e|%00/i.test(rawPathPortion)
  ) {
    return false;
  }

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      return false;
    }
    if (parsed.username !== '' || parsed.password !== '' || parsed.hash !== '') {
      return false;
    }

    const wsOrigin = `${parsed.protocol}//${parsed.host}`.toLowerCase();
    if (!allowedWsOrigins.map((o) => o.toLowerCase()).includes(wsOrigin)) {
      return false;
    }

    const requireRealtimePath = options.requireRealtimePath ?? true;
    if (requireRealtimePath) {
      if (!AUTHORIZED_REALTIME_WS_PATHS.has(parsed.pathname)) {
        return false;
      }
      // Garantizar que la ruta cruda coincide exactamente con la ruta normalizada
      if (rawPathPortion !== parsed.pathname) {
        return false;
      }
    }

    return true;
  } catch {
    return false;
  }
}

function combineAbortSignals(
  epochSignal?: AbortSignal,
  callerSignal?: AbortSignal | null
): AbortSignal | undefined {
  if (!epochSignal) return callerSignal ?? undefined;
  if (!callerSignal) return epochSignal;
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([epochSignal, callerSignal]);
  }
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (epochSignal.aborted || callerSignal.aborted) {
    controller.abort();
    return controller.signal;
  }
  epochSignal.addEventListener('abort', onAbort, { once: true });
  callerSignal.addEventListener('abort', onAbort, { once: true });
  return controller.signal;
}

/**
 * Crea un `customFetch` inyectable en `createClient(..., { global: { fetch } })`
 * que valida vigencia de época y destino ANTES de emitir y DESPUÉS de recibir
 * respuesta (R1-A04), fuerza `redirect: 'error'` e impide respuestas tardías.
 */
export function createAuthorizedSupabaseFetch(options: AuthorizedFetchOptions): FetchLike {
  const allowedOrigin = options.allowedOrigin.toLowerCase();
  if (!ALL_AUTHORIZED_SUPABASE_ORIGINS.map((o) => o.toLowerCase()).includes(allowedOrigin)) {
    throw new NetworkPolicyError(
      'NETWORK_UNAUTHORIZED_ORIGIN',
      'El origen suministrado al guardia de red no pertenece a la lista blanca autorizada.'
    );
  }

  const assertEpochStillActive = (phase: 'before' | 'after'): void => {
    const epochInactive = options.isEpochActive ? !options.isEpochActive() : false;
    const epochAborted = options.epochSignal?.aborted === true;
    if (epochInactive || epochAborted) {
      throw new NetworkPolicyError(
        'NETWORK_EPOCH_RETIRED',
        phase === 'before'
          ? 'Solicitud bloqueada: la época del cliente fue retirada, abortada o comprometida.'
          : 'Respuesta tardía descartada: la época del cliente fue retirada, abortada o comprometida.'
      );
    }
  };

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // 1. Verificar vigencia de época ANTES de iniciar fetch
    assertEpochStillActive('before');

    const rawUrl = extractRawUrl(input);
    assertAuthorizedRequestUrl(rawUrl, allowedOrigin);

    const resolvedFetch =
      options.baseFetch ??
      (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);

    if (!resolvedFetch) {
      throw new NetworkPolicyError(
        'NETWORK_FETCH_UNAVAILABLE',
        'No se encontró una implementación de fetch disponible en el entorno.'
      );
    }

    const callerSignal =
      init?.signal ??
      (typeof Request !== 'undefined' && input instanceof Request ? input.signal : undefined);

    const combinedSignal = combineAbortSignals(options.epochSignal, callerSignal);
    const safeInit: RequestInit = {
      ...init,
      redirect: 'error',
      ...(combinedSignal ? { signal: combinedSignal } : {}),
    };

    const response = await resolvedFetch(input, safeInit);

    // 2. Verificar vigencia de época DESPUÉS de recibir respuesta (R1-A04),
    // incluso si una implementación de fetch ignoró AbortSignal
    try {
      assertEpochStillActive('after');
    } catch (err) {
      safelyDiscardResponseBody(response);
      throw err;
    }

    if (response.status >= 300 && response.status < 400) {
      safelyDiscardResponseBody(response);
      throw new NetworkPolicyError(
        'NETWORK_UNAUTHORIZED_REDIRECT',
        'Redirección HTTP bloqueada por la política estricta de red.'
      );
    }

    if (response.type === 'opaqueredirect') {
      safelyDiscardResponseBody(response);
      throw new NetworkPolicyError(
        'NETWORK_UNAUTHORIZED_REDIRECT',
        'Redirección opaca bloqueada por la política estricta de red.'
      );
    }

    if (typeof response.url === 'string' && response.url.length > 0) {
      try {
        assertAuthorizedRequestUrl(response.url, allowedOrigin);
      } catch (err) {
        safelyDiscardResponseBody(response);
        throw err;
      }
    }

    return response;
  };
}

/**
 * Crea un constructor WebSocket controlado (RB3-07 / R1-A05) compatible con la
 * opción pública `realtime.transport` de `@supabase/supabase-js`.
 * Valida vigencia de época, origen exacto `ws://127.0.0.1:54321` y ruta exacta
 * `/realtime/v1` o `/realtime/v1/websocket` sin registrar parámetros ni tokens.
 */
export function createAuthorizedWebSocketTransport(
  options: AuthorizedWebSocketTransportOptions
): WebSocketTransportConstructor {
  const allowedWsOrigin = options.allowedWsOrigin.toLowerCase();
  if (!ALL_AUTHORIZED_SUPABASE_WS_ORIGINS.map((o) => o.toLowerCase()).includes(allowedWsOrigin)) {
    throw new NetworkPolicyError(
      'NETWORK_UNAUTHORIZED_ORIGIN',
      'El origen WebSocket configurado no pertenece a la allowlist autorizada.'
    );
  }

  const requireRealtimePath = options.requireRealtimePath ?? true;

  class GuardedWebSocket {
    constructor(address: string | URL, protocols?: string | string[], wsOptions?: unknown) {
      if (options.isEpochActive && !options.isEpochActive()) {
        throw new NetworkPolicyError(
          'NETWORK_EPOCH_RETIRED',
          'Conexión WebSocket bloqueada: la época del cliente ha sido retirada.'
        );
      }

      const rawAddress = address instanceof URL ? address.toString() : String(address);
      if (
        !isAuthorizedWebSocketUrl(rawAddress, [allowedWsOrigin], {
          requireRealtimePath,
        })
      ) {
        throw new NetworkPolicyError(
          'NETWORK_UNAUTHORIZED_ORIGIN',
          'Conexión WebSocket bloqueada: destino o ruta fuera de la allowlist local autorizada.'
        );
      }

      const BaseTransport =
        options.baseTransport ??
        (typeof globalThis.WebSocket === 'function'
          ? (globalThis.WebSocket as unknown as WebSocketTransportConstructor)
          : null);

      if (!BaseTransport) {
        throw new NetworkPolicyError(
          'NETWORK_WEBSOCKET_UNAVAILABLE',
          'No hay un transporte WebSocket disponible en el entorno actual.'
        );
      }

      return new BaseTransport(address, protocols, wsOptions) as unknown as GuardedWebSocket;
    }
  }

  return GuardedWebSocket as unknown as WebSocketTransportConstructor;
}
