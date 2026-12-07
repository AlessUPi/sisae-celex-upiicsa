// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 3: REPOSITORIO REMOTO DE CATÁLOGOS INSTITUCIONALES (FASE P1.3C)
// ============================================================================
// - Exclusivo para modo `SUPABASE_AUTH` (sin fallback hacia `DEMO_ISOLATED`).
// - Usa exclusivamente:
//   1. Cliente Supabase autenticado de la época activa (`authClientFactory`)
//      para lectura/gestión autorizada por RLS y RPC `rename_language_atomic()`.
//   2. Lectura pública de solo lectura vía `createAuthorizedSupabaseFetch`
//      con llave pública `anon` (nunca `service_role`) para el autorregistro
//      público de alumnos IPN cuando aún no existe sesión iniciada.
// - Jamás ejecuta `DELETE` físico sobre catálogos institucionales.
// - Jamás selecciona `alumnos_celex.password_hash`.
// ============================================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AcademicCareer,
  AcademicLanguage,
  AcademicProgramType,
  AuditSecurityLog,
  EnrollmentStatus,
  UserRole,
} from '../types';
import {
  getActiveAuthConfigInput,
  getResolvedAuthConfiguration,
  isSupabaseAuthMode,
} from '../layer2_business/authModeConfig';
import { authClientFactory, type AuthClientFactory } from './auth/authClientFactory';
import { createAuthorizedSupabaseFetch, type FetchLike } from './auth/networkGuard';

export type RemoteCatalogErrorCode =
  | 'MODE_NOT_SUPABASE_AUTH'
  | 'NO_ACTIVE_REMOTE_SESSION'
  | 'ACCESS_DENIED'
  | 'DUPLICATE_ENTRY'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CANCELLED'
  | 'CONNECTION_ERROR';

export interface PublicCatalogQueryOptions {
  readonly signal?: AbortSignal;
}

function isIntentionalAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError') {
    return true;
  }
  return false;
}

export type RemoteCatalogRepoResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly code: RemoteCatalogErrorCode; readonly error: string };

export interface RemoteLanguageReferenceCounts {
  readonly groupsCount: number;
  readonly activeGroupsCount: number;
  readonly teachersCount: number;
  readonly enrollmentsCount: number;
  readonly activeEnrollmentsCount: number;
  readonly requestsCount: number;
  readonly activeRequestsCount: number;
}

export interface RemoteLanguageRowWithCounts {
  readonly language: AcademicLanguage;
  readonly counts: RemoteLanguageReferenceCounts;
}

export interface RemoteCareerRowWithCounts {
  readonly career: AcademicCareer;
  readonly studentsCount: number;
}

export interface RemoteCatalogRepositoryOptions {
  readonly factory?: AuthClientFactory;
  readonly clientOverride?: SupabaseClient | null;
  readonly publicFetchOverride?: FetchLike;
}

export const REMOTE_LANGUAGE_AUDIT_ACTIONS: readonly string[] = [
  'CATALOG_LANGUAGE_CREATED',
  'CATALOG_LANGUAGE_UPDATED',
  'CATALOG_LANGUAGE_ACTIVATED',
  'CATALOG_LANGUAGE_INACTIVATED',
  'RENOMBRADO_IDIOMA_CATALOGO',
] as const;

export const REMOTE_CAREER_AUDIT_ACTIONS: readonly string[] = [
  'CATALOG_CAREER_CREATED',
  'CATALOG_CAREER_UPDATED',
  'CATALOG_CAREER_ACTIVATED',
  'CATALOG_CAREER_INACTIVATED',
] as const;

const ACTIVE_ENROLLMENT_STATUSES: ReadonlySet<string> = new Set<EnrollmentStatus>([
  'INSCRITO',
  'EN_CURSO',
]);

const ACTIVE_REQUEST_STATUSES: ReadonlySet<string> = new Set([
  'REGISTRADA',
  'EN_REVISION',
  'REQUIERE_CORRECCION',
  'APROBADA',
]);

function normalizeTextKey(value: string | null | undefined): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function parseJsonStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
      }
    } catch {
      return [];
    }
  }
  return [];
}

function mapLanguageRow(row: Record<string, unknown>): AcademicLanguage {
  const flagRaw = typeof row.flag_asset_id === 'string' ? row.flag_asset_id.trim() : '';
  return {
    id: String(row.id ?? ''),
    nombre: String(row.nombre ?? ''),
    codigo: String(row.codigo ?? ''),
    descripcion: typeof row.descripcion === 'string' ? row.descripcion : '',
    ...(flagRaw ? { flagAssetId: flagRaw } : {}),
    activo: row.activo === true,
    fechaCreacion: String(row.fecha_creacion ?? ''),
    fechaActualizacion: String(row.fecha_actualizacion ?? ''),
  };
}

function mapCareerRow(row: Record<string, unknown>): AcademicCareer {
  const rawTipo = String(row.tipo_programa ?? 'Licenciatura');
  const tipoPrograma: AcademicProgramType =
    rawTipo === 'Ingeniería' ||
    rawTipo === 'Posgrado' ||
    rawTipo === 'Técnico Superior' ||
    rawTipo === 'Otro programa'
      ? rawTipo
      : 'Licenciatura';
  return {
    id: String(row.id ?? ''),
    clave: String(row.clave ?? ''),
    nombre: String(row.nombre ?? ''),
    tipoPrograma,
    unidadAcademica: String(row.unidad_academica ?? 'UPIICSA'),
    activo: row.activo === true,
    fechaCreacion: String(row.fecha_creacion ?? ''),
    fechaActualizacion: String(row.fecha_actualizacion ?? ''),
  };
}

function mapAuditRow(row: Record<string, unknown>): AuditSecurityLog {
  const rawRol = String(row.rol ?? 'ADMIN');
  const rol: UserRole | 'ANONIMO' =
    rawRol === 'ALUMNO' ||
    rawRol === 'DOCENTE' ||
    rawRol === 'ADMINISTRATIVO' ||
    rawRol === 'COORDINADOR' ||
    rawRol === 'ADMIN'
      ? rawRol
      : 'ADMIN';
  const rawLevel = String(row.nivel_seguridad ?? 'INFO');
  const nivelSeguridad: AuditSecurityLog['nivelSeguridad'] =
    rawLevel === 'SUCCESS' || rawLevel === 'WARNING' || rawLevel === 'CRITICAL'
      ? rawLevel
      : 'INFO';
  return {
    id: String(row.id ?? ''),
    timestamp: String(row.timestamp ?? ''),
    usuario: String(row.usuario ?? ''),
    rol,
    accion: String(row.accion ?? ''),
    ipOrigen: String(row.ip_origen ?? 'SERVER_VERIFIED'),
    detalles: String(row.detalles ?? ''),
    modulo: row.modulo === 'UDI_SEGURIDAD' ? 'UDI_SEGURIDAD' : 'CELEX',
    nivelSeguridad,
  };
}

export function classifyPostgrestError(
  err: unknown,
  context: 'LANGUAGE' | 'CAREER' | 'READ'
): { readonly code: RemoteCatalogErrorCode; readonly error: string } {
  const rec = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
  const pgCode = typeof rec.code === 'string' ? rec.code : '';
  const status = typeof rec.status === 'number' ? rec.status : 0;
  const msg = typeof rec.message === 'string' ? rec.message : '';
  const lowerMsg = msg.toLowerCase();

  if (
    pgCode === '42501' ||
    pgCode === 'PGRST301' ||
    status === 401 ||
    status === 403 ||
    lowerMsg.includes('row-level security') ||
    lowerMsg.includes('permission denied') ||
    lowerMsg.includes('acceso denegado')
  ) {
    return {
      code: 'ACCESS_DENIED',
      error:
        context === 'CAREER'
          ? 'Acceso denegado por servidor: únicamente el rol ADMIN puede modificar el catálogo de carreras.'
          : context === 'LANGUAGE'
          ? 'Acceso denegado por servidor: únicamente COORDINADOR o ADMIN pueden modificar el catálogo de idiomas.'
          : 'Acceso denegado por servidor al consultar los catálogos institucionales.',
    };
  }

  if (
    pgCode === '23505' ||
    status === 409 ||
    lowerMsg.includes('duplicate key') ||
    lowerMsg.includes('unique constraint')
  ) {
    return {
      code: 'DUPLICATE_ENTRY',
      error:
        context === 'CAREER'
          ? 'Ya existe una carrera registrada en Supabase con esa misma clave o nombre.'
          : 'Ya existe un idioma registrado en Supabase con ese mismo nombre o código.',
    };
  }

  if (
    pgCode === '22023' ||
    pgCode === '23514' ||
    pgCode === '22001' ||
    pgCode === '25001' ||
    status === 400
  ) {
    return {
      code: 'VALIDATION_ERROR',
      error: msg || 'Los datos enviados no cumplen las reglas de validación del servidor.',
    };
  }

  if (pgCode === 'PGRST116') {
    return {
      code: 'NOT_FOUND',
      error:
        context === 'CAREER'
          ? 'No se encontró la carrera solicitada o no cuentas con permisos para modificarla.'
          : 'No se encontró el idioma solicitado o no cuentas con permisos para modificarlo.',
    };
  }

  return {
    code: 'CONNECTION_ERROR',
    error:
      'No fue posible comunicarse con Supabase para consultar o actualizar el catálogo. Verifica tu conexión e intenta nuevamente.',
  };
}

export class RemoteCatalogRepository {
  private readonly factory: AuthClientFactory;
  private readonly clientOverride?: SupabaseClient | null;
  private readonly publicFetchOverride?: FetchLike;

  constructor(options: RemoteCatalogRepositoryOptions = {}) {
    this.factory = options.factory ?? authClientFactory;
    this.clientOverride = options.clientOverride;
    this.publicFetchOverride = options.publicFetchOverride;
  }

  private getOperationalAuthenticatedClient(): SupabaseClient | null {
    if (this.clientOverride) {
      return this.clientOverride;
    }
    const handle = this.factory.getActiveEpochHandle();
    if (!handle || !handle.isOperational()) {
      return null;
    }
    return handle.client;
  }

  private assertRemoteMode(): RemoteCatalogRepoResult<true> {
    if (!isSupabaseAuthMode()) {
      return {
        ok: false,
        code: 'MODE_NOT_SUPABASE_AUTH',
        error: 'Los catálogos remotos solo operan en modo SUPABASE_AUTH.',
      };
    }
    return { ok: true, data: true };
  }

  private requireAuthClient(): RemoteCatalogRepoResult<SupabaseClient> {
    const modeCheck = this.assertRemoteMode();
    if (!modeCheck.ok) return modeCheck;

    const client = this.getOperationalAuthenticatedClient();
    if (!client) {
      return {
        ok: false,
        code: 'NO_ACTIVE_REMOTE_SESSION',
        error: 'No existe una sesión remota activa en Supabase Auth. Inicia sesión nuevamente.',
      };
    }
    return { ok: true, data: client };
  }

  private async publicPostgrestGet(
    pathWithQuery: string,
    options?: PublicCatalogQueryOptions
  ): Promise<RemoteCatalogRepoResult<Record<string, unknown>[]>> {
    const modeCheck = this.assertRemoteMode();
    if (!modeCheck.ok) return modeCheck;

    if (options?.signal?.aborted) {
      return {
        ok: false,
        code: 'CANCELLED',
        error: 'Consulta pública de catálogo cancelada por una actualización más reciente.',
      };
    }

    const resolved = getResolvedAuthConfiguration();
    const rawInput = getActiveAuthConfigInput();
    if (!resolved.ok || resolved.config.mode !== 'SUPABASE_AUTH' || !resolved.config.supabaseOrigin) {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Configuración remota de Supabase no válida para lectura de catálogos.',
      };
    }

    const anonKey = (rawInput.rawSupabaseKey || '').trim();
    if (!anonKey) {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Llave pública de Supabase no configurada para consulta de catálogos.',
      };
    }

    const targetUrl = `${resolved.config.supabaseOrigin}${pathWithQuery}`;
    try {
      const guardedFetch = createAuthorizedSupabaseFetch({
        allowedOrigin: resolved.config.supabaseOrigin,
        baseFetch: this.publicFetchOverride,
      });
      const response = await guardedFetch(targetUrl, {
        method: 'GET',
        headers: {
          apikey: anonKey,
          Authorization: `Bearer ${anonKey}`,
          Accept: 'application/json',
        },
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
        const mapped = classifyPostgrestError(errBody, 'READ');
        return { ok: false, ...mapped };
      }

      const data = (await response.json()) as unknown;
      if (!Array.isArray(data)) {
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'Respuesta inesperada al consultar el catálogo en Supabase.',
        };
      }
      return { ok: true, data: data as Record<string, unknown>[] };
    } catch (err) {
      if (isIntentionalAbortError(err, options?.signal)) {
        return {
          ok: false,
          code: 'CANCELLED',
          error: 'Consulta pública de catálogo cancelada por una actualización más reciente.',
        };
      }
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de red al consultar el catálogo institucional en Supabase.',
      };
    }
  }

  // -------------------------------------------------------------------------
  // LECTURAS PÚBLICAS (SOLO ACTIVOS POR RLS — DESACOPLADAS DE ÉPOCA INC-PROD-001)
  // `clientOverride` se conserva únicamente para pruebas unitarias controladas
  // sin fallback hacia la red real si el cliente inyectado falla.
  // -------------------------------------------------------------------------
  public async listPublicActiveCareers(
    options?: PublicCatalogQueryOptions
  ): Promise<RemoteCatalogRepoResult<AcademicCareer[]>> {
    const modeCheck = this.assertRemoteMode();
    if (!modeCheck.ok) return modeCheck;

    const injectedClient = this.clientOverride;
    if (injectedClient) {
      try {
        const { data, error } = await injectedClient
          .from('carreras_celex')
          .select('id, clave, nombre, tipo_programa, unidad_academica, activo, fecha_creacion, fecha_actualizacion')
          .eq('activo', true)
          .order('nombre', { ascending: true });
        if (error) {
          return { ok: false, ...classifyPostgrestError(error, 'READ') };
        }
        return {
          ok: true,
          data: ((data ?? []) as Record<string, unknown>[]).map(mapCareerRow),
        };
      } catch (err) {
        if (isIntentionalAbortError(err, options?.signal)) {
          return {
            ok: false,
            code: 'CANCELLED',
            error: 'Consulta pública de carreras cancelada.',
          };
        }
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'Error de conexión al consultar las carreras activas en Supabase.',
        };
      }
    }

    const res = await this.publicPostgrestGet(
      '/rest/v1/carreras_celex?select=id,clave,nombre,tipo_programa,unidad_academica,activo,fecha_creacion,fecha_actualizacion&activo=eq.true&order=nombre.asc',
      options
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.map(mapCareerRow) };
  }

  public async listPublicActiveLanguages(
    options?: PublicCatalogQueryOptions
  ): Promise<RemoteCatalogRepoResult<AcademicLanguage[]>> {
    const modeCheck = this.assertRemoteMode();
    if (!modeCheck.ok) return modeCheck;

    const injectedClient = this.clientOverride;
    if (injectedClient) {
      try {
        const { data, error } = await injectedClient
          .from('idiomas_celex')
          .select('id, nombre, codigo, descripcion, flag_asset_id, activo, fecha_creacion, fecha_actualizacion')
          .eq('activo', true)
          .order('nombre', { ascending: true });
        if (error) {
          return { ok: false, ...classifyPostgrestError(error, 'READ') };
        }
        return {
          ok: true,
          data: ((data ?? []) as Record<string, unknown>[]).map(mapLanguageRow),
        };
      } catch (err) {
        if (isIntentionalAbortError(err, options?.signal)) {
          return {
            ok: false,
            code: 'CANCELLED',
            error: 'Consulta pública de idiomas cancelada.',
          };
        }
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'Error de conexión al consultar los idiomas activos en Supabase.',
        };
      }
    }

    const res = await this.publicPostgrestGet(
      '/rest/v1/idiomas_celex?select=id,nombre,codigo,descripcion,flag_asset_id,activo,fecha_creacion,fecha_actualizacion&activo=eq.true&order=nombre.asc',
      options
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.map(mapLanguageRow) };
  }

  // -------------------------------------------------------------------------
  // GESTIÓN REMOTA DE IDIOMAS (COORDINADOR / ADMIN POR RLS + RPC ATÓMICA)
  // -------------------------------------------------------------------------
  public async listLanguagesWithCounts(): Promise<RemoteCatalogRepoResult<RemoteLanguageRowWithCounts[]>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;
    const client = clientRes.data;

    try {
      const [langsRes, coursesRes, teachersRes, enrollmentsRes, requestsRes] = await Promise.all([
        client
          .from('idiomas_celex')
          .select('id, nombre, codigo, descripcion, flag_asset_id, activo, fecha_creacion, fecha_actualizacion')
          .order('nombre', { ascending: true }),
        client.from('cursos_idiomas_celex').select('id, idioma_id, idioma, activa'),
        client.from('profesores_celex').select('id, idiomas_json'),
        client.from('inscripciones_acreditadas').select('id, idioma, estado'),
        client.from('solicitudes_preregistro').select('id, idioma, estado'),
      ]);

      if (langsRes.error) {
        return { ok: false, ...classifyPostgrestError(langsRes.error, 'LANGUAGE') };
      }

      const languages = ((langsRes.data ?? []) as Record<string, unknown>[]).map(mapLanguageRow);
      const courses = !coursesRes.error
        ? ((coursesRes.data ?? []) as Array<{ idioma_id?: string | null; idioma?: string | null; activa?: boolean | null }>)
        : [];
      const teachers = !teachersRes.error
        ? ((teachersRes.data ?? []) as Array<{ idiomas_json?: unknown }>)
        : [];
      const enrollments = !enrollmentsRes.error
        ? ((enrollmentsRes.data ?? []) as Array<{ idioma?: string | null; estado?: string | null }>)
        : [];
      const requests = !requestsRes.error
        ? ((requestsRes.data ?? []) as Array<{ idioma?: string | null; estado?: string | null }>)
        : [];

      const rows: RemoteLanguageRowWithCounts[] = languages.map((lang) => {
        const key = normalizeTextKey(lang.nombre);
        const matchingCourses = courses.filter(
          (c) => (c.idioma_id && c.idioma_id === lang.id) || normalizeTextKey(c.idioma) === key
        );
        const activeGroupsCount = matchingCourses.filter((c) => c.activa === true).length;

        const teachersCount = teachers.filter((t) =>
          parseJsonStringArray(t.idiomas_json).some((item) => normalizeTextKey(item) === key)
        ).length;

        const matchingEnrollments = enrollments.filter((e) => normalizeTextKey(e.idioma) === key);
        const activeEnrollmentsCount = matchingEnrollments.filter((e) =>
          ACTIVE_ENROLLMENT_STATUSES.has(String(e.estado ?? ''))
        ).length;

        const matchingRequests = requests.filter((r) => normalizeTextKey(r.idioma) === key);
        const activeRequestsCount = matchingRequests.filter((r) =>
          ACTIVE_REQUEST_STATUSES.has(String(r.estado ?? ''))
        ).length;

        return {
          language: lang,
          counts: {
            groupsCount: matchingCourses.length,
            activeGroupsCount,
            teachersCount,
            enrollmentsCount: matchingEnrollments.length,
            activeEnrollmentsCount,
            requestsCount: matchingRequests.length,
            activeRequestsCount,
          },
        };
      });

      return { ok: true, data: rows };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al consultar el catálogo remoto de idiomas.',
      };
    }
  }

  public async createLanguage(input: {
    readonly id: string;
    readonly nombre: string;
    readonly codigo: string;
    readonly descripcion: string;
    readonly flagAssetId?: string;
  }): Promise<RemoteCatalogRepoResult<AcademicLanguage>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data
        .from('idiomas_celex')
        .insert({
          id: input.id,
          nombre: input.nombre,
          codigo: input.codigo,
          descripcion: input.descripcion || null,
          flag_asset_id: input.flagAssetId || null,
          activo: true,
        })
        .select('id, nombre, codigo, descripcion, flag_asset_id, activo, fecha_creacion, fecha_actualizacion')
        .single();

      if (error) {
        return { ok: false, ...classifyPostgrestError(error, 'LANGUAGE') };
      }
      if (!data) {
        return {
          ok: false,
          code: 'ACCESS_DENIED',
          error: 'El servidor no confirmó la creación del idioma.',
        };
      }
      return { ok: true, data: mapLanguageRow(data as Record<string, unknown>) };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al registrar el idioma en Supabase.',
      };
    }
  }

  public async renameLanguageAtomic(
    languageId: string,
    newNombre: string
  ): Promise<RemoteCatalogRepoResult<{ readonly id: string; readonly nombre: string; readonly syncedCourses: number }>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data.rpc('rename_language_atomic', {
        p_language_id: languageId,
        p_new_nombre: newNombre,
      });

      if (error) {
        return { ok: false, ...classifyPostgrestError(error, 'LANGUAGE') };
      }
      const row = Array.isArray(data) ? (data[0] as Record<string, unknown> | undefined) : (data as Record<string, unknown> | null);
      if (!row) {
        return {
          ok: false,
          code: 'NOT_FOUND',
          error: 'El servidor no confirmó el renombrado del idioma.',
        };
      }
      return {
        ok: true,
        data: {
          id: String(row.id ?? languageId),
          nombre: String(row.nombre ?? newNombre),
          syncedCourses: Number(row.cursos_sincronizados ?? 0),
        },
      };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al ejecutar el renombrado atómico del idioma en Supabase.',
      };
    }
  }

  public async updateLanguageMetadata(
    languageId: string,
    patch: { readonly descripcion?: string; readonly flagAssetId?: string }
  ): Promise<RemoteCatalogRepoResult<AcademicLanguage>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data
        .from('idiomas_celex')
        .update({
          descripcion: patch.descripcion ?? null,
          flag_asset_id: patch.flagAssetId ? patch.flagAssetId : null,
        })
        .eq('id', languageId)
        .select('id, nombre, codigo, descripcion, flag_asset_id, activo, fecha_creacion, fecha_actualizacion')
        .single();

      if (error) {
        return { ok: false, ...classifyPostgrestError(error, 'LANGUAGE') };
      }
      if (!data) {
        return {
          ok: false,
          code: 'NOT_FOUND',
          error: 'No se encontró el idioma o no cuentas con permisos para actualizarlo.',
        };
      }
      return { ok: true, data: mapLanguageRow(data as Record<string, unknown>) };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al actualizar los metadatos del idioma en Supabase.',
      };
    }
  }

  public async setLanguageActive(
    languageId: string,
    activo: boolean
  ): Promise<RemoteCatalogRepoResult<AcademicLanguage>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data
        .from('idiomas_celex')
        .update({ activo })
        .eq('id', languageId)
        .select('id, nombre, codigo, descripcion, flag_asset_id, activo, fecha_creacion, fecha_actualizacion')
        .single();

      if (error) {
        return { ok: false, ...classifyPostgrestError(error, 'LANGUAGE') };
      }
      if (!data) {
        return {
          ok: false,
          code: 'NOT_FOUND',
          error: 'No se encontró el idioma o no cuentas con permisos para cambiar su vigencia.',
        };
      }
      return { ok: true, data: mapLanguageRow(data as Record<string, unknown>) };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al actualizar el estado del idioma en Supabase.',
      };
    }
  }

  public async listLanguageAuditEvents(limit: number = 25): Promise<RemoteCatalogRepoResult<AuditSecurityLog[]>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;
    const boundedLimit = Math.max(1, Math.min(limit, 100));

    try {
      if (typeof clientRes.data.rpc === 'function') {
        const rpcRes = await clientRes.data.rpc('get_scoped_academic_audit_history', {
          p_scope: 'LANGUAGES',
          p_limit: boundedLimit,
        });
        if (!rpcRes.error && Array.isArray(rpcRes.data)) {
          return {
            ok: true,
            data: (rpcRes.data as Record<string, unknown>[]).map(mapAuditRow),
          };
        }
      }

      const { data, error } = await clientRes.data
        .from('bitacora_auditoria_udi')
        .select('id, timestamp, usuario, rol, accion, ip_origen, detalles, modulo, nivel_seguridad')
        .in('accion', [...REMOTE_LANGUAGE_AUDIT_ACTIONS])
        .order('timestamp', { ascending: false })
        .limit(boundedLimit);

      if (error) {
        return { ok: false, ...classifyPostgrestError(error, 'READ') };
      }
      return {
        ok: true,
        data: ((data ?? []) as Record<string, unknown>[]).map(mapAuditRow),
      };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'No fue posible consultar la bitácora remota del catálogo de idiomas.',
      };
    }
  }

  // -------------------------------------------------------------------------
  // GESTIÓN REMOTA DE CARRERAS (EXCLUSIVO ADMIN POR RLS)
  // -------------------------------------------------------------------------
  public async listCareersWithCounts(): Promise<RemoteCatalogRepoResult<RemoteCareerRowWithCounts[]>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;
    const client = clientRes.data;

    try {
      const [careersRes, studentsRes] = await Promise.all([
        client
          .from('carreras_celex')
          .select('id, clave, nombre, tipo_programa, unidad_academica, activo, fecha_creacion, fecha_actualizacion')
          .order('nombre', { ascending: true }),
        // Selección estrictamente sin PII ni password_hash
        client.from('alumnos_celex').select('carrera'),
      ]);

      if (careersRes.error) {
        return { ok: false, ...classifyPostgrestError(careersRes.error, 'CAREER') };
      }

      const careers = ((careersRes.data ?? []) as Record<string, unknown>[]).map(mapCareerRow);
      const students = !studentsRes.error
        ? ((studentsRes.data ?? []) as Array<{ carrera?: string | null }>)
        : [];

      const countsByKey = new Map<string, number>();
      for (const s of students) {
        const key = normalizeTextKey(s.carrera);
        if (!key) continue;
        countsByKey.set(key, (countsByKey.get(key) ?? 0) + 1);
      }

      const rows: RemoteCareerRowWithCounts[] = careers.map((career) => ({
        career,
        studentsCount: countsByKey.get(normalizeTextKey(career.nombre)) ?? 0,
      }));

      return { ok: true, data: rows };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al consultar el catálogo remoto de carreras.',
      };
    }
  }

  public async createCareer(input: {
    readonly id: string;
    readonly clave: string;
    readonly nombre: string;
    readonly tipoPrograma: AcademicProgramType;
    readonly unidadAcademica: string;
  }): Promise<RemoteCatalogRepoResult<AcademicCareer>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data
        .from('carreras_celex')
        .insert({
          id: input.id,
          clave: input.clave,
          nombre: input.nombre,
          tipo_programa: input.tipoPrograma,
          unidad_academica: input.unidadAcademica,
          activo: true,
        })
        .select('id, clave, nombre, tipo_programa, unidad_academica, activo, fecha_creacion, fecha_actualizacion')
        .single();

      if (error) {
        return { ok: false, ...classifyPostgrestError(error, 'CAREER') };
      }
      if (!data) {
        return {
          ok: false,
          code: 'ACCESS_DENIED',
          error: 'El servidor no confirmó el registro de la carrera.',
        };
      }
      return { ok: true, data: mapCareerRow(data as Record<string, unknown>) };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al registrar la carrera en Supabase.',
      };
    }
  }

  public async updateCareer(
    careerId: string,
    patch: {
      readonly clave: string;
      readonly nombre: string;
      readonly tipoPrograma: AcademicProgramType;
      readonly unidadAcademica: string;
    }
  ): Promise<RemoteCatalogRepoResult<AcademicCareer>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data
        .from('carreras_celex')
        .update({
          clave: patch.clave,
          nombre: patch.nombre,
          tipo_programa: patch.tipoPrograma,
          unidad_academica: patch.unidadAcademica,
        })
        .eq('id', careerId)
        .select('id, clave, nombre, tipo_programa, unidad_academica, activo, fecha_creacion, fecha_actualizacion')
        .single();

      if (error) {
        return { ok: false, ...classifyPostgrestError(error, 'CAREER') };
      }
      if (!data) {
        return {
          ok: false,
          code: 'NOT_FOUND',
          error: 'No se encontró la carrera o no cuentas con permisos de ADMIN para actualizarla.',
        };
      }
      return { ok: true, data: mapCareerRow(data as Record<string, unknown>) };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al actualizar la carrera en Supabase.',
      };
    }
  }

  public async setCareerActive(
    careerId: string,
    activo: boolean
  ): Promise<RemoteCatalogRepoResult<AcademicCareer>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data
        .from('carreras_celex')
        .update({ activo })
        .eq('id', careerId)
        .select('id, clave, nombre, tipo_programa, unidad_academica, activo, fecha_creacion, fecha_actualizacion')
        .single();

      if (error) {
        return { ok: false, ...classifyPostgrestError(error, 'CAREER') };
      }
      if (!data) {
        return {
          ok: false,
          code: 'NOT_FOUND',
          error: 'No se encontró la carrera o no cuentas con permisos de ADMIN para cambiar su vigencia.',
        };
      }
      return { ok: true, data: mapCareerRow(data as Record<string, unknown>) };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al cambiar la vigencia de la carrera en Supabase.',
      };
    }
  }

  public async listCareerAuditEvents(limit: number = 25): Promise<RemoteCatalogRepoResult<AuditSecurityLog[]>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data
        .from('bitacora_auditoria_udi')
        .select('id, timestamp, usuario, rol, accion, ip_origen, detalles, modulo, nivel_seguridad')
        .in('accion', [...REMOTE_CAREER_AUDIT_ACTIONS])
        .order('timestamp', { ascending: false })
        .limit(Math.max(1, Math.min(limit, 100)));

      if (error) {
        return { ok: false, ...classifyPostgrestError(error, 'READ') };
      }
      return {
        ok: true,
        data: ((data ?? []) as Record<string, unknown>[]).map(mapAuditRow),
      };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'No fue posible consultar la bitácora remota del catálogo de carreras.',
      };
    }
  }
}

export const remoteCatalogRepository = new RemoteCatalogRepository();
