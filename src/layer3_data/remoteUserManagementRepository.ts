// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 3: REPOSITORIO REMOTO DE GESTIÓN DE USUARIOS (EDGE FUNCTION VERIFICADA)
// (FASE P1.3B — EXCLUSIVO SUPABASE_AUTH)
// ============================================================================
// - Invoca exclusivamente la Edge Function `admin-user-management` a través del
//   cliente Supabase de la época activa (`authClientFactory`), protegido por
//   `networkGuard.ts` y el Bearer token de la sesión autenticada vigente.
// - Jamás contiene llaves privilegiadas (`service_role` / `sb_secret_*`).
// - Jamás recurre a `dbRepository` ni a `localManagedAccountsStore` como fallback.
// - Jamás registra contraseñas ni tokens en errores o consola.
// ============================================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { isSupabaseAuthMode } from '../layer2_business/authModeConfig';
import { authClientFactory, type AuthClientFactory } from './auth/authClientFactory';

export const ADMIN_USER_MANAGEMENT_FUNCTION = 'admin-user-management';

export type RemoteAdminUserAction =
  | 'LIST_USERS'
  | 'CREATE_USER'
  | 'UPDATE_USER'
  | 'SET_USER_ACTIVE'
  | 'RESET_USER_PASSWORD'
  | 'LIST_AUDIT_EVENTS'
  | 'RECONCILE_PENDING_AUTH';

export interface RemoteUnlinkedProfileCandidate {
  readonly profileType: 'DOCENTE' | 'ALUMNO';
  readonly profileId: string;
  readonly nombreCompleto: string;
  readonly correo: string;
  readonly identificador: string;
}

export type RemoteEdgeInvokeResult<T> =
  | {
      readonly ok: true;
      readonly data: T;
      readonly message?: string;
      readonly idempotentReplay?: boolean;
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly error: string;
      readonly candidate?: RemoteUnlinkedProfileCandidate;
    };

export interface RemoteUserManagementRepositoryOptions {
  readonly factory?: AuthClientFactory;
  readonly invokeClientOverride?: Pick<SupabaseClient, 'functions'> | null;
}

async function extractErrorPayloadFromInvokeError(
  err: unknown
): Promise<{ code?: string; error?: string; candidate?: RemoteUnlinkedProfileCandidate } | null> {
  if (!err || typeof err !== 'object') return null;
  const maybeContext = (err as { context?: unknown }).context;
  if (maybeContext && typeof maybeContext === 'object' && 'json' in maybeContext) {
    try {
      const parsed = (await (maybeContext as Response).clone().json()) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        return {
          code: typeof parsed.code === 'string' ? parsed.code : undefined,
          error: typeof parsed.error === 'string' ? parsed.error : undefined,
          candidate:
            parsed.candidate && typeof parsed.candidate === 'object'
              ? (parsed.candidate as RemoteUnlinkedProfileCandidate)
              : undefined,
        };
      }
    } catch {
      // El cuerpo de error no era JSON válido
    }
  }
  return null;
}

export class RemoteUserManagementRepository {
  private readonly factory: AuthClientFactory;
  private readonly invokeClientOverride?: Pick<SupabaseClient, 'functions'> | null;

  constructor(options: RemoteUserManagementRepositoryOptions = {}) {
    this.factory = options.factory ?? authClientFactory;
    this.invokeClientOverride = options.invokeClientOverride;
  }

  private getOperationalFunctionsClient(): Pick<SupabaseClient, 'functions'> | null {
    if (this.invokeClientOverride) {
      return this.invokeClientOverride;
    }
    const handle = this.factory.getActiveEpochHandle();
    if (!handle || !handle.isOperational()) {
      return null;
    }
    return handle.client;
  }

  public async invokeAction<T>(
    action: RemoteAdminUserAction,
    payload: Record<string, unknown> = {},
    options?: { readonly idempotencyKey?: string }
  ): Promise<RemoteEdgeInvokeResult<T>> {
    if (!isSupabaseAuthMode()) {
      return {
        ok: false,
        code: 'MODE_NOT_SUPABASE_AUTH',
        error: 'La gestión remota de usuarios solo está habilitada en modo SUPABASE_AUTH.',
      };
    }

    const client = this.getOperationalFunctionsClient();
    if (!client) {
      return {
        ok: false,
        code: 'NO_ACTIVE_REMOTE_SESSION',
        error: 'No hay una sesión remota operativa en Supabase Auth. Inicia sesión nuevamente.',
      };
    }

    try {
      const headers: Record<string, string> = {};
      if (options?.idempotencyKey) {
        headers['x-idempotency-key'] = options.idempotencyKey;
      }

      const { data, error } = await client.functions.invoke(ADMIN_USER_MANAGEMENT_FUNCTION, {
        body: { action, payload },
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      });

      if (error) {
        const parsedErr = await extractErrorPayloadFromInvokeError(error);
        if (parsedErr?.error) {
          return {
            ok: false,
            code: parsedErr.code ?? 'REMOTE_REQUEST_REJECTED',
            error: parsedErr.error,
            candidate: parsedErr.candidate,
          };
        }
        return {
          ok: false,
          code: 'EDGE_FUNCTION_UNAVAILABLE',
          error:
            'No fue posible comunicarse con el servicio centralizado de Gestión de usuarios (admin-user-management). Verifica que la Edge Function esté desplegada y la conexión sea estable.',
        };
      }

      if (!data || typeof data !== 'object') {
        return {
          ok: false,
          code: 'INVALID_SERVER_RESPONSE',
          error: 'Respuesta inválida recibida desde el servicio de Gestión de usuarios.',
        };
      }

      const envelope = data as Record<string, unknown>;
      if (envelope.ok !== true) {
        return {
          ok: false,
          code: typeof envelope.code === 'string' ? envelope.code : 'REMOTE_OPERATION_FAILED',
          error:
            typeof envelope.error === 'string'
              ? envelope.error
              : 'La operación administrativa fue rechazada por el servidor.',
          candidate:
            envelope.candidate && typeof envelope.candidate === 'object'
              ? (envelope.candidate as RemoteUnlinkedProfileCandidate)
              : undefined,
        };
      }

      return {
        ok: true,
        data: envelope.data as T,
        message: typeof envelope.message === 'string' ? envelope.message : undefined,
        idempotentReplay: envelope.idempotentReplay === true,
      };
    } catch {
      return {
        ok: false,
        code: 'NETWORK_OR_EPOCH_ERROR',
        error: 'Error de red o sesión revocada al contactar el servicio remoto de usuarios.',
      };
    }
  }
}

export const remoteUserManagementRepository = new RemoteUserManagementRepository();
