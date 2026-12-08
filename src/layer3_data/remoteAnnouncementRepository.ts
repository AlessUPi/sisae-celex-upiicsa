// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 3: REPOSITORIO REMOTO DE ANUNCIOS Y COMUNICADOS (FASE P1.5A — MIG. 12)
// ============================================================================
// - Exclusivo para modo `SUPABASE_AUTH` (sin fallback hacia `DEMO_ISOLATED`).
// - Operaciones administrativas y segmentadas: cliente autenticado de la época
//   activa (`authClientFactory.getActiveEpochHandle()`), cancelables al cerrar
//   sesión, sin `getLazySupabaseClient` ni `localStorage`.
// - Lectura pública de cartelera: `publicPostgrestGet` con `anonKey` y allowlist
//   oficial, desacoplada del `AbortController` de sesión (preserva INC-PROD-001).
// - `clientOverride` y `publicFetchOverride` reservados exclusivamente a pruebas
//   unitarias controladas (sin fallback a red real cuando falla el override).
// ============================================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Announcement, AnnouncementPriority, AuditSecurityLog, UserRole } from '../types';
import {
  getActiveAuthConfigInput,
  getResolvedAuthConfiguration,
  isSupabaseAuthMode,
} from '../layer2_business/authModeConfig';
import { authClientFactory, type AuthClientFactory } from './auth/authClientFactory';
import { createAuthorizedSupabaseFetch, type FetchLike } from './auth/networkGuard';

export type AnnouncementAudienceToken =
  | 'PUBLICO'
  | 'ALUMNO'
  | 'DOCENTE'
  | 'COORDINADOR'
  | 'ADMINISTRATIVO'
  | 'ADMIN';

export type AnnouncementPersistenceStatus = 'BORRADOR' | 'PUBLICADO' | 'INACTIVO';

export type AnnouncementEffectiveStatus =
  | 'BORRADOR'
  | 'PROGRAMADO'
  | 'PUBLICADO'
  | 'VENCIDO'
  | 'INACTIVO';

export type RemoteAnnouncementErrorCode =
  | 'MODE_NOT_SUPABASE_AUTH'
  | 'NO_ACTIVE_REMOTE_SESSION'
  | 'ACCESS_DENIED'
  | 'CONCURRENCY_CONFLICT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CANCELLED'
  | 'CONNECTION_ERROR';

export type RemoteAnnouncementRepoResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly code: RemoteAnnouncementErrorCode; readonly error: string };

export interface RemoteAnnouncementRecord {
  readonly id: string;
  readonly titulo: string;
  readonly resumen: string;
  readonly contenido: string;
  readonly categoria: AnnouncementPriority;
  readonly fechaPublicacion: string;
  readonly activo: boolean;
  readonly estado: AnnouncementPersistenceStatus;
  readonly estadoEfectivo: AnnouncementEffectiveStatus;
  readonly esPublico: boolean;
  readonly audienciaRoles: AnnouncementAudienceToken[];
  readonly vigenteDesde: string | null;
  readonly vigenteHasta: string | null;
  readonly fijado: boolean;
  readonly autorNombre: string;
  readonly updatedByNombre: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly serverDateMx: string | null;
}

export interface SaveAnnouncementAtomicPayload {
  readonly id: string | null;
  readonly expectedVersion: number | null;
  readonly titulo: string;
  readonly resumen: string;
  readonly contenido: string;
  readonly categoria: AnnouncementPriority;
  readonly audienciaRoles: AnnouncementAudienceToken[];
  readonly estado: 'BORRADOR' | 'PUBLICADO';
  readonly vigenteDesde: string | null;
  readonly vigenteHasta: string | null;
  readonly fijado: boolean;
  readonly fechaPublicacion: string | null;
  readonly idempotencyKey: string | null;
}

export interface PublicAnnouncementQueryOptions {
  readonly signal?: AbortSignal;
}

export interface RemoteAnnouncementRepositoryOptions {
  readonly factory?: AuthClientFactory;
  readonly clientOverride?: SupabaseClient | null;
  readonly publicFetchOverride?: FetchLike;
}

const VALID_AUDIENCE_TOKENS: ReadonlySet<AnnouncementAudienceToken> = new Set([
  'PUBLICO',
  'ALUMNO',
  'DOCENTE',
  'COORDINADOR',
  'ADMINISTRATIVO',
  'ADMIN',
]);

const PUBLIC_M12_SELECT_COLUMNS =
  'id,titulo,resumen,contenido,categoria,fecha_publicacion,activo,vigente_desde,vigente_hasta,fijado,autor_nombre,created_at,updated_at';

const PUBLIC_LEGACY_SELECT_COLUMNS =
  'id,titulo,resumen,contenido,categoria,fecha_publicacion,activo';

function isIntentionalAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError') {
    return true;
  }
  return false;
}

function normalizePriority(raw: unknown): AnnouncementPriority {
  const clean = String(raw ?? 'GENERAL').trim().toUpperCase();
  if (clean === 'URGENTE' || clean === 'CONVOCATORIA' || clean === 'EVENTO' || clean === 'GENERAL') {
    return clean;
  }
  return 'GENERAL';
}

function normalizeAudienceArray(raw: unknown): AnnouncementAudienceToken[] {
  if (!Array.isArray(raw)) return ['PUBLICO'];
  const out: AnnouncementAudienceToken[] = [];
  for (const item of raw) {
    const token = String(item ?? '').trim().toUpperCase() as AnnouncementAudienceToken;
    if (VALID_AUDIENCE_TOKENS.has(token) && !out.includes(token)) {
      out.push(token);
    }
  }
  return out.length > 0 ? out : ['PUBLICO'];
}

function normalizeEffectiveStatus(raw: unknown, fallbackActive: boolean): AnnouncementEffectiveStatus {
  const clean = String(raw ?? '').trim().toUpperCase();
  if (
    clean === 'BORRADOR' ||
    clean === 'PROGRAMADO' ||
    clean === 'PUBLICADO' ||
    clean === 'VENCIDO' ||
    clean === 'INACTIVO'
  ) {
    return clean;
  }
  return fallbackActive ? 'PUBLICADO' : 'INACTIVO';
}

function normalizePersistenceStatus(raw: unknown, fallbackActive: boolean): AnnouncementPersistenceStatus {
  const clean = String(raw ?? '').trim().toUpperCase();
  if (clean === 'BORRADOR' || clean === 'PUBLICADO' || clean === 'INACTIVO') {
    return clean;
  }
  return fallbackActive ? 'PUBLICADO' : 'INACTIVO';
}

export function mapRemoteAnnouncementRow(row: Record<string, unknown>): RemoteAnnouncementRecord {
  const activo = row.activo !== false;
  const audience = normalizeAudienceArray(row.audiencia_roles);
  const esPublico =
    typeof row.es_publico === 'boolean' ? row.es_publico : audience.includes('PUBLICO');
  const autor =
    typeof row.autor_nombre === 'string' && row.autor_nombre.trim().length > 0
      ? row.autor_nombre.trim()
      : 'Coordinación CELEX UPIICSA';
  return {
    id: String(row.id ?? ''),
    titulo: String(row.titulo ?? ''),
    resumen: String(row.resumen ?? ''),
    contenido: String(row.contenido ?? ''),
    categoria: normalizePriority(row.categoria),
    fechaPublicacion: String(row.fecha_publicacion ?? ''),
    activo,
    estado: normalizePersistenceStatus(row.estado, activo),
    estadoEfectivo: normalizeEffectiveStatus(row.estado_efectivo ?? row.estado, activo),
    esPublico,
    audienciaRoles: audience,
    vigenteDesde: row.vigente_desde ? String(row.vigente_desde) : null,
    vigenteHasta: row.vigente_hasta ? String(row.vigente_hasta) : null,
    fijado: row.fijado === true,
    autorNombre: autor,
    updatedByNombre: row.updated_by_nombre ? String(row.updated_by_nombre) : null,
    version: Math.max(1, Number(row.version ?? 1) || 1),
    createdAt: String(row.created_at ?? row.fecha_publicacion ?? ''),
    updatedAt: String(row.updated_at ?? row.created_at ?? row.fecha_publicacion ?? ''),
    serverDateMx: row.server_date_mx ? String(row.server_date_mx) : null,
  };
}

export function toPublicAnnouncement(record: RemoteAnnouncementRecord): Announcement {
  return {
    id: record.id,
    titulo: record.titulo,
    resumen: record.resumen,
    contenido: record.contenido,
    prioridad: record.categoria,
    autor: record.autorNombre,
    fechaPublicacion: record.fechaPublicacion,
    activa: record.activo,
    fijado: record.fijado,
  };
}

export function classifyAnnouncementPostgrestError(err: unknown): {
  code: RemoteAnnouncementErrorCode;
  error: string;
} {
  const obj = (err && typeof err === 'object' ? err : {}) as {
    code?: string;
    message?: string;
    status?: number;
  };
  const pgCode = String(obj.code ?? '').trim();
  const msg = String(obj.message ?? '').trim();
  const status = typeof obj.status === 'number' ? obj.status : 0;

  if (pgCode === '40001' || /conflicto de concurrencia/i.test(msg)) {
    return {
      code: 'CONCURRENCY_CONFLICT',
      error:
        msg ||
        'El anuncio fue modificado por otro usuario. Actualiza la lista antes de guardar nuevamente.',
    };
  }
  if (pgCode === '23505' || /idempotencia/i.test(msg)) {
    return {
      code: 'IDEMPOTENCY_CONFLICT',
      error: msg || 'Conflicto de publicación duplicada detectado por el servidor.',
    };
  }
  if (pgCode === '42501' || status === 401 || status === 403 || /acceso denegado|autenticaci/i.test(msg)) {
    return {
      code: 'ACCESS_DENIED',
      error: msg || 'No cuentas con permisos para consultar o modificar anuncios.',
    };
  }
  if (pgCode === 'P0002' || status === 404 || /no encontrado/i.test(msg)) {
    return {
      code: 'NOT_FOUND',
      error: msg || 'No se encontró el anuncio solicitado.',
    };
  }
  if (pgCode === '22023' || pgCode === '23514' || status === 400) {
    return {
      code: 'VALIDATION_ERROR',
      error: msg || 'Los datos del anuncio no cumplen las reglas de validación.',
    };
  }

  return {
    code: 'CONNECTION_ERROR',
    error: 'No fue posible comunicarse con Supabase para consultar o guardar los anuncios.',
  };
}

function mapAuditRow(row: Record<string, unknown>): AuditSecurityLog {
  const level = String(row.nivel_seguridad ?? 'INFO').toUpperCase();
  const nivelSeguridad: AuditSecurityLog['nivelSeguridad'] =
    level === 'SUCCESS' || level === 'WARNING' || level === 'CRITICAL'
      ? level
      : level === 'DANGER'
      ? 'CRITICAL'
      : 'INFO';
  const rawRole = String(row.rol ?? 'COORDINADOR').toUpperCase();
  const rol: UserRole =
    rawRole === 'ALUMNO' ||
    rawRole === 'DOCENTE' ||
    rawRole === 'ADMINISTRATIVO' ||
    rawRole === 'COORDINADOR' ||
    rawRole === 'ADMIN'
      ? rawRole
      : 'COORDINADOR';
  const rawMod = String(row.modulo ?? 'CELEX').toUpperCase();
  const modulo: AuditSecurityLog['modulo'] =
    rawMod === 'SEMINARIOS' || rawMod === 'DIPLOMADOS' || rawMod === 'UDI_SEGURIDAD'
      ? rawMod
      : 'CELEX';
  return {
    id: String(row.id ?? ''),
    timestamp: String(row.timestamp ?? ''),
    usuario: String(row.usuario ?? 'Sistema'),
    rol,
    accion: String(row.accion ?? ''),
    ipOrigen: String(row.ip_origen ?? 'SERVER_RPC'),
    detalles: String(row.detalles ?? ''),
    modulo,
    nivelSeguridad,
  };
}

export class RemoteAnnouncementRepository {
  private readonly factory: AuthClientFactory;
  private readonly clientOverride?: SupabaseClient | null;
  private readonly publicFetchOverride?: FetchLike;

  constructor(options: RemoteAnnouncementRepositoryOptions = {}) {
    this.factory = options.factory ?? authClientFactory;
    this.clientOverride = options.clientOverride;
    this.publicFetchOverride = options.publicFetchOverride;
  }

  private assertRemoteMode(): RemoteAnnouncementRepoResult<true> {
    if (!isSupabaseAuthMode()) {
      return {
        ok: false,
        code: 'MODE_NOT_SUPABASE_AUTH',
        error: 'El módulo de anuncios remotos solo opera en modo SUPABASE_AUTH.',
      };
    }
    return { ok: true, data: true };
  }

  private requireAuthClient(): RemoteAnnouncementRepoResult<SupabaseClient> {
    const modeCheck = this.assertRemoteMode();
    if (!modeCheck.ok) return modeCheck;

    if (this.clientOverride) {
      return { ok: true, data: this.clientOverride };
    }
    const handle = this.factory.getActiveEpochHandle();
    if (!handle || !handle.isOperational()) {
      return {
        ok: false,
        code: 'NO_ACTIVE_REMOTE_SESSION',
        error: 'No existe una sesión remota activa en Supabase Auth. Inicia sesión nuevamente.',
      };
    }
    return { ok: true, data: handle.client };
  }

  private async publicPostgrestGet(
    pathWithQuery: string,
    options?: PublicAnnouncementQueryOptions
  ): Promise<RemoteAnnouncementRepoResult<Record<string, unknown>[]>> {
    const modeCheck = this.assertRemoteMode();
    if (!modeCheck.ok) return modeCheck;

    if (options?.signal?.aborted) {
      return {
        ok: false,
        code: 'CANCELLED',
        error: 'Consulta pública de anuncios cancelada por una actualización más reciente.',
      };
    }

    const resolved = getResolvedAuthConfiguration();
    const rawInput = getActiveAuthConfigInput();
    if (!resolved.ok || resolved.config.mode !== 'SUPABASE_AUTH' || !resolved.config.supabaseOrigin) {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Configuración remota de Supabase no válida para lectura de anuncios.',
      };
    }

    const anonKey = (rawInput.rawSupabaseKey || '').trim();
    if (!anonKey) {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Llave pública de Supabase no configurada para lectura de anuncios.',
      };
    }

    const targetUrl = `${resolved.config.supabaseOrigin}${pathWithQuery}`;
    try {
      const guardedFetch = createAuthorizedSupabaseFetch({
        allowedOrigin: resolved.config.supabaseOrigin,
        baseFetch: this.publicFetchOverride,
      });
      const headers: Record<string, string> = {
        apikey: anonKey,
        Accept: 'application/json',
      };
      // Compatibilidad INC-PROD-002: las llaves sb_publishable_* NO son JWT y deben enviarse
      // únicamente en `apikey` (PostgREST rechaza `Authorization: Bearer sb_publishable_*`).
      if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(anonKey)) {
        headers.Authorization = `Bearer ${anonKey}`;
      }
      const response = await guardedFetch(targetUrl, {
        method: 'GET',
        headers,
        ...(options?.signal ? { signal: options.signal } : {}),
      });

      if (!response.ok) {
        let errBody: Record<string, unknown> = { status: response.status };
        try {
          const parsed = (await response.json()) as Record<string, unknown>;
          errBody = { ...parsed, status: response.status };
        } catch {
          // respuesta sin JSON
        }
        return { ok: false, ...classifyAnnouncementPostgrestError(errBody) };
      }

      const data = (await response.json()) as unknown;
      if (!Array.isArray(data)) {
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'Respuesta inesperada al consultar los anuncios en Supabase.',
        };
      }
      return { ok: true, data: data as Record<string, unknown>[] };
    } catch (err) {
      if (isIntentionalAbortError(err, options?.signal)) {
        return {
          ok: false,
          code: 'CANCELLED',
          error: 'Consulta pública de anuncios cancelada por una actualización más reciente.',
        };
      }
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al consultar los anuncios oficiales en Supabase.',
      };
    }
  }

  // -------------------------------------------------------------------------
  // 1. CARTELERA PÚBLICA (ANON — DESACOPLADA DE ÉPOCA INC-PROD-001)
  // -------------------------------------------------------------------------
  public async listPublicAnnouncements(
    options?: PublicAnnouncementQueryOptions
  ): Promise<RemoteAnnouncementRepoResult<RemoteAnnouncementRecord[]>> {
    const modeCheck = this.assertRemoteMode();
    if (!modeCheck.ok) return modeCheck;

    const injected = this.clientOverride;
    if (injected) {
      try {
        const res = await injected
          .from('anuncios_celex')
          .select(PUBLIC_M12_SELECT_COLUMNS)
          .eq('activo', true)
          .order('fijado', { ascending: false })
          .order('fecha_publicacion', { ascending: false })
          .order('id', { ascending: true });
        if (res.error) return { ok: false, ...classifyAnnouncementPostgrestError(res.error) };
        return {
          ok: true,
          data: ((res.data ?? []) as Record<string, unknown>[]).map(mapRemoteAnnouncementRow),
        };
      } catch (err) {
        if (isIntentionalAbortError(err, options?.signal)) {
          return { ok: false, code: 'CANCELLED', error: 'Consulta pública cancelada.' };
        }
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'No fue posible consultar las convocatorias oficiales desde Supabase.',
        };
      }
    }

    const encodedCols = encodeURIComponent(PUBLIC_M12_SELECT_COLUMNS);
    const primaryRes = await this.publicPostgrestGet(
      `/rest/v1/anuncios_celex?select=${encodedCols}&activo=eq.true&order=fijado.desc,fecha_publicacion.desc,created_at.desc,id.asc`,
      options
    );
    if (primaryRes.ok) {
      return { ok: true, data: primaryRes.data.map(mapRemoteAnnouncementRow) };
    }

    // Retrocompatibilidad segura si el backend aún está en Migración 05 (columnas nuevas ausentes: HTTP 400)
    if (primaryRes.code === 'VALIDATION_ERROR') {
      const legacyCols = encodeURIComponent(PUBLIC_LEGACY_SELECT_COLUMNS);
      const legacyRes = await this.publicPostgrestGet(
        `/rest/v1/anuncios_celex?select=${legacyCols}&activo=eq.true&order=fecha_publicacion.desc,id.asc`,
        options
      );
      if (!legacyRes.ok) return legacyRes;
      return { ok: true, data: legacyRes.data.map(mapRemoteAnnouncementRow) };
    }

    return primaryRes;
  }

  // -------------------------------------------------------------------------
  // 2. CARTELERA INTERNA SEGMENTADA POR ROL (5 ROLES AUTENTICADOS)
  // -------------------------------------------------------------------------
  public async listMySegmentedAnnouncements(): Promise<
    RemoteAnnouncementRepoResult<RemoteAnnouncementRecord[]>
  > {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;
    const client = clientRes.data;

    try {
      const { data, error } = await client.rpc('get_my_segmented_announcements');
      if (error) {
        return { ok: false, ...classifyAnnouncementPostgrestError(error) };
      }
      const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
      return {
        ok: true,
        data: rows.map((r) =>
          mapRemoteAnnouncementRow({
            ...r,
            activo: true,
            estado: 'PUBLICADO',
            estado_efectivo: 'PUBLICADO',
          })
        ),
      };
    } catch (err) {
      if (isIntentionalAbortError(err)) {
        return { ok: false, code: 'CANCELLED', error: 'Consulta segmentada cancelada por cambio de sesión.' };
      }
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'No fue posible consultar los comunicados internos para tu rol en Supabase.',
      };
    }
  }

  // -------------------------------------------------------------------------
  // 3. CONSULTA ADMINISTRATIVA COMPLETA (COORDINADOR / ADMIN)
  // -------------------------------------------------------------------------
  public async listAdminAnnouncements(): Promise<
    RemoteAnnouncementRepoResult<RemoteAnnouncementRecord[]>
  > {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;
    const client = clientRes.data;

    try {
      const { data, error } = await client.rpc('get_announcements_admin_list');
      if (error) {
        return { ok: false, ...classifyAnnouncementPostgrestError(error) };
      }
      const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
      return { ok: true, data: rows.map(mapRemoteAnnouncementRow) };
    } catch (err) {
      if (isIntentionalAbortError(err)) {
        return { ok: false, code: 'CANCELLED', error: 'Consulta administrativa cancelada.' };
      }
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'No fue posible cargar la gestión de anuncios desde Supabase.',
      };
    }
  }

  // -------------------------------------------------------------------------
  // 4. GUARDAR ANUNCIO ATÓMICO (CREAR / EDITAR / PUBLICAR / PROGRAMAR / FIJAR)
  // -------------------------------------------------------------------------
  public async saveAnnouncementAtomic(
    payload: SaveAnnouncementAtomicPayload
  ): Promise<RemoteAnnouncementRepoResult<RemoteAnnouncementRecord>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;
    const client = clientRes.data;

    try {
      const { data, error } = await client.rpc('save_announcement_atomic', {
        p_id: payload.id,
        p_expected_version: payload.expectedVersion,
        p_titulo: payload.titulo,
        p_resumen: payload.resumen,
        p_contenido: payload.contenido,
        p_categoria: payload.categoria,
        p_audiencia_roles: payload.audienciaRoles,
        p_estado: payload.estado,
        p_vigente_desde: payload.vigenteDesde,
        p_vigente_hasta: payload.vigenteHasta,
        p_fijado: payload.fijado,
        p_fecha_publicacion: payload.fechaPublicacion,
        p_idempotency_key: payload.idempotencyKey,
      });

      if (error) {
        return { ok: false, ...classifyAnnouncementPostgrestError(error) };
      }

      const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
      if (!row?.id) {
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'No se recibió confirmación del anuncio guardado en Supabase.',
        };
      }
      return { ok: true, data: mapRemoteAnnouncementRow(row) };
    } catch (err) {
      if (isIntentionalAbortError(err)) {
        return { ok: false, code: 'CANCELLED', error: 'Operación cancelada por cambio de sesión.' };
      }
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al guardar el anuncio en Supabase.',
      };
    }
  }

  // -------------------------------------------------------------------------
  // 5. DESACTIVAR / REACTIVAR ANUNCIO (SIN ELIMINACIÓN PERMANENTE)
  // -------------------------------------------------------------------------
  public async setAnnouncementActiveAtomic(params: {
    readonly id: string;
    readonly active: boolean;
    readonly expectedVersion: number;
    readonly reason?: string | null;
  }): Promise<RemoteAnnouncementRepoResult<RemoteAnnouncementRecord>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;
    const client = clientRes.data;

    try {
      const { data, error } = await client.rpc('set_announcement_active_atomic', {
        p_id: params.id,
        p_active: params.active,
        p_expected_version: params.expectedVersion,
        p_reason: params.reason ?? null,
      });

      if (error) {
        return { ok: false, ...classifyAnnouncementPostgrestError(error) };
      }

      const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
      if (!row?.id) {
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'No se recibió confirmación del cambio de estado en Supabase.',
        };
      }
      return { ok: true, data: mapRemoteAnnouncementRow(row) };
    } catch (err) {
      if (isIntentionalAbortError(err)) {
        return { ok: false, code: 'CANCELLED', error: 'Operación cancelada por cambio de sesión.' };
      }
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al actualizar el estado del anuncio en Supabase.',
      };
    }
  }

  // -------------------------------------------------------------------------
  // 6. HISTORIAL ACOTADO DE CAMBIOS DE ANUNCIOS (COORDINADOR / ADMIN)
  // -------------------------------------------------------------------------
  public async listAnnouncementAuditHistory(
    limit = 40
  ): Promise<RemoteAnnouncementRepoResult<AuditSecurityLog[]>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;
    const client = clientRes.data;

    try {
      const { data, error } = await client.rpc('get_scoped_academic_audit_history', {
        p_scope: 'ANNOUNCEMENTS',
        p_limit: limit,
      });
      if (error) {
        return { ok: false, ...classifyAnnouncementPostgrestError(error) };
      }
      const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
      return { ok: true, data: rows.map(mapAuditRow) };
    } catch (err) {
      if (isIntentionalAbortError(err)) {
        return { ok: false, code: 'CANCELLED', error: 'Consulta de historial cancelada.' };
      }
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'No fue posible consultar el historial de cambios de anuncios.',
      };
    }
  }
}

export const remoteAnnouncementRepository = new RemoteAnnouncementRepository();
