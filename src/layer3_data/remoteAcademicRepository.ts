// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 3: REPOSITORIO REMOTO DE GRUPOS, DOCENTES Y OFERTA ACADÉMICA (FASE P1.4A)
// ============================================================================
// - Exclusivo para modo `SUPABASE_AUTH` (sin fallback hacia `DEMO_ISOLATED`).
// - Usa exclusivamente:
//   1. Cliente autenticado de la época activa (`authClientFactory`) bajo RLS.
//   2. Lectura pública de solo lectura vía `createAuthorizedSupabaseFetch` +
//      llave pública `anon` (jamás `service_role`) para oferta académica pública.
// - Jamás envía `cupo_ocupado` en `INSERT` o `UPDATE` (protegido en BD).
// - Jamás ejecuta `DELETE` físico sobre cursos ni docentes.
// - Jamás selecciona `profesores_celex.correo` ni `telefono` en consultas públicas.
// ============================================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AcademicLanguage,
  Announcement,
  AnnouncementPriority,
  AuditSecurityLog,
  CelexCourse,
  CourseLevel,
  CourseModality,
  EnrollmentStatus,
  TurnoType,
  UserRole,
} from '../types';
import {
  getActiveAuthConfigInput,
  getResolvedAuthConfiguration,
  isSupabaseAuthMode,
} from '../layer2_business/authModeConfig';
import { authClientFactory, type AuthClientFactory } from './auth/authClientFactory';
import { createAuthorizedSupabaseFetch, type FetchLike } from './auth/networkGuard';

export type RemoteAcademicErrorCode =
  | 'MODE_NOT_SUPABASE_AUTH'
  | 'NO_ACTIVE_REMOTE_SESSION'
  | 'ACCESS_DENIED'
  | 'DUPLICATE_CODE'
  | 'SCHEDULE_CONFLICT'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CANCELLED'
  | 'CONNECTION_ERROR';

export interface PublicQueryOptions {
  readonly signal?: AbortSignal;
}

function isIntentionalAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError') {
    return true;
  }
  return false;
}

export type RemoteAcademicRepoResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly code: RemoteAcademicErrorCode; readonly error: string };

export interface RemoteAcademicTeacher {
  readonly id: string;
  readonly nombreCompleto: string;
  readonly especialidad: string;
  readonly idiomas: string[];
  readonly certificaciones: string;
  readonly semblanza: string;
  readonly activo: boolean;
  readonly avatarUrl?: string;
}

export interface RemoteCourseRecord extends CelexCourse {
  readonly idiomaId: string;
}

export interface RemotePublicOfferPayload {
  readonly courses: RemoteCourseRecord[];
  readonly activeLanguages: AcademicLanguage[];
}

export interface RemoteCoordinationRawPayload {
  readonly courses: RemoteCourseRecord[];
  readonly teachers: RemoteAcademicTeacher[];
  readonly languages: AcademicLanguage[];
  readonly enrollmentsByCourse: Record<string, { total: number; active: number }>;
  readonly requestsByCourse: Record<string, { total: number; active: number }>;
  readonly auditEvents: AuditSecurityLog[];
}

export interface RemoteAcademicRepositoryOptions {
  readonly factory?: AuthClientFactory;
  readonly clientOverride?: SupabaseClient | null;
  readonly publicFetchOverride?: FetchLike;
}

export const REMOTE_GROUP_AUDIT_ACTIONS: readonly string[] = [
  'CATALOG_GROUP_CREATED',
  'CATALOG_GROUP_UPDATED',
  'CATALOG_GROUP_ACTIVATED',
  'CATALOG_GROUP_INACTIVATED',
  'CATALOG_GROUP_TEACHER_ASSIGNED',
] as const;

const COURSE_SELECT_COLUMNS =
  'id, nombre, idioma_id, idioma, nivel, subnivel, modalidad, profesor_id, profesor_nombre, cupo_maximo, cupo_ocupado, salon, dias_json, hora_inicio, hora_fin, turno, creditos_electiva, costo_interno, costo_externo, descripcion, requisitos, imagen_url, activa, semestre_periodo, fecha_inicio, fecha_fin, fecha_examen_diagnostico';

const TEACHER_SAFE_SELECT_COLUMNS =
  'id, nombre_completo, especialidad, idiomas_json, certificaciones, semblanza, activo, avatar_url';

const LANGUAGE_SELECT_COLUMNS =
  'id, nombre, codigo, descripcion, flag_asset_id, activo, fecha_creacion, fecha_actualizacion';

const ANNOUNCEMENT_SELECT_COLUMNS =
  'id, titulo, resumen, contenido, categoria, fecha_publicacion, activo';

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

function normalizeTimeHHMM(raw: unknown): string {
  const s = String(raw ?? '').trim();
  const match = s.match(/^(\d{2}:\d{2})/);
  return match ? match[1] : s || '09:00';
}

function parseStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item ?? '').trim()).filter(Boolean);
      }
    } catch {
      return raw
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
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

function mapTeacherRow(row: Record<string, unknown>): RemoteAcademicTeacher {
  return {
    id: String(row.id ?? ''),
    nombreCompleto: String(row.nombre_completo ?? ''),
    especialidad: typeof row.especialidad === 'string' ? row.especialidad : '',
    idiomas: parseStringArray(row.idiomas_json),
    certificaciones: typeof row.certificaciones === 'string' ? row.certificaciones : '',
    semblanza: typeof row.semblanza === 'string' ? row.semblanza : '',
    activo: row.activo !== false,
    ...(typeof row.avatar_url === 'string' && row.avatar_url.trim()
      ? { avatarUrl: row.avatar_url.trim() }
      : {}),
  };
}

function mapCourseRow(row: Record<string, unknown>): RemoteCourseRecord {
  const rawNivel = String(row.nivel ?? 'Básico');
  const nivel: CourseLevel =
    rawNivel === 'Intermedio' || rawNivel === 'Avanzado' || rawNivel === 'Certificación'
      ? rawNivel
      : 'Básico';

  const rawMod = String(row.modalidad ?? 'Regular');
  const modalidad: CourseModality =
    rawMod === 'Intensivo' || rawMod === 'Sabatino' ? rawMod : 'Regular';

  const rawTurno = String(row.turno ?? 'Matutino');
  const turno: TurnoType =
    rawTurno === 'Vespertino' ||
    rawTurno === 'Sabatino' ||
    rawTurno === 'Mixto' ||
    rawTurno === 'No aplica'
      ? rawTurno
      : 'Matutino';

  const subnivel = String(row.subnivel ?? '').trim() || String(row.id ?? '');
  const cupoMaximo = Math.max(1, Number(row.cupo_maximo ?? 25) || 25);
  const cupoOcupado = Math.max(0, Number(row.cupo_ocupado ?? 0) || 0);

  return {
    id: String(row.id ?? ''),
    idiomaId: String(row.idioma_id ?? ''),
    nombre: String(row.nombre ?? ''),
    idioma: String(row.idioma ?? ''),
    categoria: String(row.idioma ?? ''),
    nivel,
    subnivel,
    codigoGrupo: subnivel,
    modalidad,
    profesorId: typeof row.profesor_id === 'string' ? row.profesor_id : '',
    profesorNombre:
      typeof row.profesor_nombre === 'string' && row.profesor_nombre.trim()
        ? row.profesor_nombre.trim()
        : 'Por asignar',
    cupoMaximo,
    cupoOcupado,
    // En P1.4A no se consulta solicitudes_preregistro en la oferta pública;
    // no fabricar 0 reservas como dato confirmado (se integrará en P1.4B).
    salonOEspacio: typeof row.salon === 'string' ? row.salon : '',
    dias: parseStringArray(row.dias_json),
    horaInicio: normalizeTimeHHMM(row.hora_inicio),
    horaFin: normalizeTimeHHMM(row.hora_fin),
    turno,
    creditosElectiva: Math.max(0, Number(row.creditos_electiva ?? 3) || 0),
    costoInterno: Math.max(0, Number(row.costo_interno ?? 0) || 0),
    costoExterno: Math.max(0, Number(row.costo_externo ?? 0) || 0),
    descripcion: typeof row.descripcion === 'string' ? row.descripcion : '',
    requisitos: typeof row.requisitos === 'string' ? row.requisitos : '',
    imagenUrl: typeof row.imagen_url === 'string' ? row.imagen_url : '',
    activa: row.activa === true,
    semestrePeriodo:
      typeof row.semestre_periodo === 'string' && row.semestre_periodo.trim()
        ? row.semestre_periodo.trim()
        : '2026-2',
    ...(typeof row.fecha_inicio === 'string' && row.fecha_inicio.trim()
      ? { fechaInicio: row.fecha_inicio.trim() }
      : {}),
    ...(typeof row.fecha_fin === 'string' && row.fecha_fin.trim()
      ? { fechaFin: row.fecha_fin.trim() }
      : {}),
    ...(typeof row.fecha_examen_diagnostico === 'string' && row.fecha_examen_diagnostico.trim()
      ? { fechaExamenDiagnostico: row.fecha_examen_diagnostico.trim() }
      : {}),
  };
}

function mapAnnouncementRow(row: Record<string, unknown>): Announcement {
  const rawCat = String(row.categoria ?? 'GENERAL').trim().toUpperCase();
  const prioridad: AnnouncementPriority =
    rawCat === 'URGENTE' || rawCat === 'CONVOCATORIA' || rawCat === 'EVENTO' || rawCat === 'GENERAL'
      ? rawCat
      : 'GENERAL';
  return {
    id: String(row.id ?? ''),
    titulo: String(row.titulo ?? ''),
    resumen: String(row.resumen ?? ''),
    contenido: String(row.contenido ?? ''),
    prioridad,
    autor: 'Coordinación CELEX UPIICSA',
    fechaPublicacion: String(row.fecha_publicacion ?? ''),
    activa: row.activo === true,
    fijado: false,
  };
}

function mapAuditRow(row: Record<string, unknown>): AuditSecurityLog {
  const rawRol = String(row.rol ?? 'COORDINADOR');
  const rol: UserRole | 'ANONIMO' =
    rawRol === 'ALUMNO' ||
    rawRol === 'DOCENTE' ||
    rawRol === 'ADMINISTRATIVO' ||
    rawRol === 'COORDINADOR' ||
    rawRol === 'ADMIN'
      ? rawRol
      : 'COORDINADOR';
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

export function classifyAcademicPostgrestError(
  err: unknown
): { readonly code: RemoteAcademicErrorCode; readonly error: string } {
  const rec = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
  const pgCode = typeof rec.code === 'string' ? rec.code : '';
  const status = typeof rec.status === 'number' ? rec.status : 0;
  const msg = typeof rec.message === 'string' ? rec.message : '';
  const lower = msg.toLowerCase();

  if (
    pgCode === '42501' ||
    pgCode === 'PGRST301' ||
    status === 401 ||
    status === 403 ||
    lower.includes('row-level security') ||
    lower.includes('permission denied') ||
    lower.includes('acceso denegado') ||
    lower.includes('operación denegada')
  ) {
    return {
      code: 'ACCESS_DENIED',
      error:
        msg ||
        'Acceso denegado por servidor: no cuentas con permisos autorizados para esta operación sobre grupos o docentes.',
    };
  }

  if (pgCode === '23P01' || lower.includes('conflicto de horario') || lower.includes('conflicto de salón')) {
    return {
      code: 'SCHEDULE_CONFLICT',
      error: msg || 'Conflicto de horario detectado en servidor (docente o salón ya ocupado).',
    };
  }

  if (pgCode === '23505' || status === 409 || lower.includes('duplicate key') || lower.includes('ya existe otro grupo')) {
    return {
      code: 'DUPLICATE_CODE',
      error: msg || 'Ya existe un grupo registrado con ese código en el mismo periodo.',
    };
  }

  if (pgCode === '22023' || pgCode === '23514' || pgCode === '22001' || status === 400) {
    return {
      code: 'VALIDATION_ERROR',
      error: msg || 'Los datos del grupo no cumplen las reglas de integridad del servidor.',
    };
  }

  if (pgCode === 'PGRST116') {
    return {
      code: 'NOT_FOUND',
      error: 'No se encontró el grupo solicitado o no cuentas con permisos para modificarlo.',
    };
  }

  return {
    code: 'CONNECTION_ERROR',
    error: 'No fue posible comunicarse con Supabase para consultar o guardar los datos académicos.',
  };
}

export class RemoteAcademicRepository {
  private readonly factory: AuthClientFactory;
  private readonly clientOverride?: SupabaseClient | null;
  private readonly publicFetchOverride?: FetchLike;

  constructor(options: RemoteAcademicRepositoryOptions = {}) {
    this.factory = options.factory ?? authClientFactory;
    this.clientOverride = options.clientOverride;
    this.publicFetchOverride = options.publicFetchOverride;
  }

  private getOperationalAuthClient(): SupabaseClient | null {
    if (this.clientOverride) return this.clientOverride;
    const handle = this.factory.getActiveEpochHandle();
    if (!handle || !handle.isOperational()) return null;
    return handle.client;
  }

  private assertRemoteMode(): RemoteAcademicRepoResult<true> {
    if (!isSupabaseAuthMode()) {
      return {
        ok: false,
        code: 'MODE_NOT_SUPABASE_AUTH',
        error: 'El módulo académico remoto solo opera en modo SUPABASE_AUTH.',
      };
    }
    return { ok: true, data: true };
  }

  private requireAuthClient(): RemoteAcademicRepoResult<SupabaseClient> {
    const modeCheck = this.assertRemoteMode();
    if (!modeCheck.ok) return modeCheck;

    const client = this.getOperationalAuthClient();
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
    options?: PublicQueryOptions
  ): Promise<RemoteAcademicRepoResult<Record<string, unknown>[]>> {
    const modeCheck = this.assertRemoteMode();
    if (!modeCheck.ok) return modeCheck;

    if (options?.signal?.aborted) {
      return {
        ok: false,
        code: 'CANCELLED',
        error: 'Consulta pública cancelada por una actualización más reciente.',
      };
    }

    const resolved = getResolvedAuthConfiguration();
    const rawInput = getActiveAuthConfigInput();
    if (!resolved.ok || resolved.config.mode !== 'SUPABASE_AUTH' || !resolved.config.supabaseOrigin) {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Configuración de Supabase no válida para lectura de oferta académica.',
      };
    }

    const anonKey = (rawInput.rawSupabaseKey || '').trim();
    if (!anonKey) {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Llave pública de Supabase no disponible para consulta de oferta.',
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
        return { ok: false, ...classifyAcademicPostgrestError(errBody) };
      }

      const parsed = (await response.json()) as unknown;
      if (!Array.isArray(parsed)) {
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'Respuesta inesperada al consultar la oferta académica en Supabase.',
        };
      }
      return { ok: true, data: parsed as Record<string, unknown>[] };
    } catch (err) {
      if (isIntentionalAbortError(err, options?.signal)) {
        return {
          ok: false,
          code: 'CANCELLED',
          error: 'Consulta pública cancelada por una actualización más reciente.',
        };
      }
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al consultar la oferta académica en Supabase.',
      };
    }
  }

  // -------------------------------------------------------------------------
  // 1. OFERTA ACADÉMICA PÚBLICA Y DEL ALUMNO (SOLO CURSOS E IDIOMAS ACTIVOS)
  // Desacoplada del cliente de época autenticada (INC-PROD-001): utiliza
  // exclusivamente publicPostgrestGet con llave pública y allowlist, sin JWT
  // de usuario ni dependencia del AbortController de sesión. `clientOverride`
  // se conserva únicamente para pruebas unitarias controladas sin fallback.
  // -------------------------------------------------------------------------
  public async listPublicOffer(
    options?: PublicQueryOptions
  ): Promise<RemoteAcademicRepoResult<RemotePublicOfferPayload>> {
    const modeCheck = this.assertRemoteMode();
    if (!modeCheck.ok) return modeCheck;

    const injectedClient = this.clientOverride;
    if (injectedClient) {
      try {
        const resPromise =
          typeof injectedClient.rpc === 'function'
            ? Promise.resolve(injectedClient.rpc('get_public_course_reservation_counts')).catch(() => ({
                data: null,
                error: { code: 'RPC_UNAVAILABLE' },
              }))
            : Promise.resolve({ data: null, error: { code: 'RPC_UNAVAILABLE' } });

        const [coursesRes, langsRes, reservationsRes] = await Promise.all([
          injectedClient
            .from('cursos_idiomas_celex')
            .select(COURSE_SELECT_COLUMNS)
            .eq('activa', true)
            .order('idioma', { ascending: true }),
          injectedClient
            .from('idiomas_celex')
            .select(LANGUAGE_SELECT_COLUMNS)
            .eq('activo', true)
            .order('nombre', { ascending: true }),
          resPromise,
        ]);

        if (coursesRes.error) {
          return { ok: false, ...classifyAcademicPostgrestError(coursesRes.error) };
        }
        if (langsRes.error) {
          return { ok: false, ...classifyAcademicPostgrestError(langsRes.error) };
        }

        const hasReservationCounts = !reservationsRes.error && Array.isArray(reservationsRes.data);
        const reservationMap = new Map<string, number>();
        if (hasReservationCounts) {
          for (const row of reservationsRes.data as Array<{ curso_id?: string | null; reservas_aprobadas?: number | null }>) {
            const cid = String(row.curso_id ?? '');
            if (cid) reservationMap.set(cid, Math.max(0, Number(row.reservas_aprobadas ?? 0) || 0));
          }
        }

        const activeLanguages = ((langsRes.data ?? []) as Record<string, unknown>[]).map(mapLanguageRow);
        const activeLangIds = new Set(activeLanguages.map((l) => l.id));
        const courses = ((coursesRes.data ?? []) as Record<string, unknown>[])
          .map((row) => {
            const mapped = mapCourseRow(row);
            return hasReservationCounts
              ? { ...mapped, reservasActivas: reservationMap.get(mapped.id) ?? 0 }
              : mapped;
          })
          .filter((c) => c.activa && (activeLangIds.size === 0 ? false : activeLangIds.has(c.idiomaId)));

        return { ok: true, data: { courses, activeLanguages } };
      } catch (err) {
        if (isIntentionalAbortError(err, options?.signal)) {
          return {
            ok: false,
            code: 'CANCELLED',
            error: 'Consulta pública cancelada por una actualización más reciente.',
          };
        }
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'Error de conexión al consultar la oferta académica desde Supabase.',
        };
      }
    }

    const encodedCourseCols = encodeURIComponent(COURSE_SELECT_COLUMNS.replace(/\s+/g, ''));
    const encodedLangCols = encodeURIComponent(LANGUAGE_SELECT_COLUMNS.replace(/\s+/g, ''));
    const [coursesRes, langsRes, reservationsRes] = await Promise.all([
      this.publicPostgrestGet(
        `/rest/v1/cursos_idiomas_celex?select=${encodedCourseCols}&activa=eq.true&order=idioma.asc`,
        options
      ),
      this.publicPostgrestGet(
        `/rest/v1/idiomas_celex?select=${encodedLangCols}&activo=eq.true&order=nombre.asc`,
        options
      ),
      this.publicPostgrestGet('/rest/v1/rpc/get_public_course_reservation_counts', options),
    ]);

    if (!coursesRes.ok) return coursesRes;
    if (!langsRes.ok) return langsRes;

    const hasReservationCounts =
      reservationsRes.ok &&
      Array.isArray(reservationsRes.data) &&
      reservationsRes.data.every((r) => 'curso_id' in r && 'reservas_aprobadas' in r);
    const reservationMap = new Map<string, number>();
    if (hasReservationCounts) {
      for (const row of reservationsRes.data) {
        const cid = String(row.curso_id ?? '');
        if (cid) reservationMap.set(cid, Math.max(0, Number(row.reservas_aprobadas ?? 0) || 0));
      }
    }

    const activeLanguages = langsRes.data.map(mapLanguageRow);
    const activeLangIds = new Set(activeLanguages.map((l) => l.id));
    const courses = coursesRes.data
      .map((row) => {
        const mapped = mapCourseRow(row);
        return hasReservationCounts
          ? { ...mapped, reservasActivas: reservationMap.get(mapped.id) ?? 0 }
          : mapped;
      })
      .filter((c) => c.activa && activeLangIds.has(c.idiomaId));

    return { ok: true, data: { courses, activeLanguages } };
  }

  // -------------------------------------------------------------------------
  // 2. GESTIÓN DE GRUPOS Y DOCENTES (COORDINADOR / ADMIN)
  // -------------------------------------------------------------------------
  public async listCoordinationData(): Promise<RemoteAcademicRepoResult<RemoteCoordinationRawPayload>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;
    const client = clientRes.data;

    try {
      const [coursesRes, teachersRes, langsRes, enrollRes, reqRes, auditRes] = await Promise.all([
        client
          .from('cursos_idiomas_celex')
          .select(COURSE_SELECT_COLUMNS)
          .order('semestre_periodo', { ascending: false })
          .order('subnivel', { ascending: true }),
        client
          .from('profesores_celex')
          .select(TEACHER_SAFE_SELECT_COLUMNS)
          .order('nombre_completo', { ascending: true }),
        client
          .from('idiomas_celex')
          .select(LANGUAGE_SELECT_COLUMNS)
          .order('nombre', { ascending: true }),
        client.from('inscripciones_acreditadas').select('curso_id, estado'),
        client.from('solicitudes_preregistro').select('curso_id, estado, inscripcion_id'),
        typeof client.rpc === 'function'
          ? Promise.resolve(
              client.rpc('get_scoped_academic_audit_history', {
                p_scope: 'GROUPS',
                p_limit: 30,
              })
            ).then(async (rpcRes) => {
              if (!rpcRes.error && Array.isArray(rpcRes.data)) return rpcRes;
              return client
                .from('bitacora_auditoria_udi')
                .select('id, timestamp, usuario, rol, accion, ip_origen, detalles, modulo, nivel_seguridad')
                .in('accion', [...REMOTE_GROUP_AUDIT_ACTIONS])
                .order('timestamp', { ascending: false })
                .limit(30);
            })
          : client
              .from('bitacora_auditoria_udi')
              .select('id, timestamp, usuario, rol, accion, ip_origen, detalles, modulo, nivel_seguridad')
              .in('accion', [...REMOTE_GROUP_AUDIT_ACTIONS])
              .order('timestamp', { ascending: false })
              .limit(30),
      ]);

      if (coursesRes.error) return { ok: false, ...classifyAcademicPostgrestError(coursesRes.error) };
      if (teachersRes.error) return { ok: false, ...classifyAcademicPostgrestError(teachersRes.error) };
      if (langsRes.error) return { ok: false, ...classifyAcademicPostgrestError(langsRes.error) };

      const courses = ((coursesRes.data ?? []) as Record<string, unknown>[]).map(mapCourseRow);
      const teachers = ((teachersRes.data ?? []) as Record<string, unknown>[]).map(mapTeacherRow);
      const languages = ((langsRes.data ?? []) as Record<string, unknown>[]).map(mapLanguageRow);

      const enrollmentsByCourse: Record<string, { total: number; active: number }> = {};
      if (!enrollRes.error) {
        for (const row of (enrollRes.data ?? []) as Array<{ curso_id?: string | null; estado?: string | null }>) {
          const cid = String(row.curso_id ?? '');
          if (!cid) continue;
          const entry = enrollmentsByCourse[cid] ?? { total: 0, active: 0 };
          entry.total += 1;
          if (ACTIVE_ENROLLMENT_STATUSES.has(String(row.estado ?? ''))) entry.active += 1;
          enrollmentsByCourse[cid] = entry;
        }
      }

      const requestsByCourse: Record<string, { total: number; active: number }> = {};
      const reservedByCourse: Record<string, number> = {};
      if (!reqRes.error) {
        for (const row of (reqRes.data ?? []) as Array<{
          curso_id?: string | null;
          estado?: string | null;
          inscripcion_id?: string | null;
        }>) {
          const cid = String(row.curso_id ?? '');
          if (!cid) continue;
          const entry = requestsByCourse[cid] ?? { total: 0, active: 0 };
          entry.total += 1;
          if (ACTIVE_REQUEST_STATUSES.has(String(row.estado ?? ''))) entry.active += 1;
          requestsByCourse[cid] = entry;
          if (String(row.estado ?? '') === 'APROBADA' && !row.inscripcion_id) {
            reservedByCourse[cid] = (reservedByCourse[cid] ?? 0) + 1;
          }
        }
      }

      const coursesWithReservations = !reqRes.error
        ? courses.map((c) => ({ ...c, reservasActivas: reservedByCourse[c.id] ?? 0 }))
        : courses;

      const auditEvents = !auditRes.error
        ? ((auditRes.data ?? []) as Record<string, unknown>[]).map(mapAuditRow)
        : [];

      return {
        ok: true,
        data: {
          courses: coursesWithReservations,
          teachers,
          languages,
          enrollmentsByCourse,
          requestsByCourse,
          auditEvents,
        },
      };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al cargar grupos y docentes desde Supabase.',
      };
    }
  }

  public async createCourse(payload: {
    readonly id: string;
    readonly nombre: string;
    readonly idiomaId: string;
    readonly idioma: string;
    readonly nivel: CourseLevel;
    readonly subnivel: string;
    readonly modalidad: CourseModality;
    readonly profesorId: string | null;
    readonly profesorNombre: string | null;
    readonly cupoMaximo: number;
    readonly salon: string;
    readonly dias: string[];
    readonly horaInicio: string;
    readonly horaFin: string;
    readonly turno: TurnoType;
    readonly creditosElectiva: number;
    readonly costoInterno: number;
    readonly costoExterno: number;
    readonly descripcion: string;
    readonly requisitos: string;
    readonly semestrePeriodo: string;
    readonly fechaInicio: string | null;
    readonly fechaFin: string | null;
    readonly fechaExamenDiagnostico: string | null;
  }): Promise<RemoteAcademicRepoResult<RemoteCourseRecord>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      // NUNCA enviar cupo_ocupado (revocado para authenticated; servidor inicializa en 0)
      const { data, error } = await clientRes.data
        .from('cursos_idiomas_celex')
        .insert({
          id: payload.id,
          nombre: payload.nombre,
          idioma_id: payload.idiomaId,
          idioma: payload.idioma,
          nivel: payload.nivel,
          subnivel: payload.subnivel,
          modalidad: payload.modalidad,
          profesor_id: payload.profesorId,
          profesor_nombre: payload.profesorNombre,
          cupo_maximo: payload.cupoMaximo,
          salon: payload.salon,
          dias_json: payload.dias,
          hora_inicio: payload.horaInicio,
          hora_fin: payload.horaFin,
          turno: payload.turno,
          creditos_electiva: payload.creditosElectiva,
          costo_interno: payload.costoInterno,
          costo_externo: payload.costoExterno,
          descripcion: payload.descripcion || null,
          requisitos: payload.requisitos || null,
          activa: true,
          semestre_periodo: payload.semestrePeriodo,
          fecha_inicio: payload.fechaInicio,
          fecha_fin: payload.fechaFin,
          fecha_examen_diagnostico: payload.fechaExamenDiagnostico,
        })
        .select(COURSE_SELECT_COLUMNS)
        .single();

      if (error) return { ok: false, ...classifyAcademicPostgrestError(error) };
      if (!data) {
        return { ok: false, code: 'ACCESS_DENIED', error: 'El servidor no confirmó el alta del grupo.' };
      }
      return { ok: true, data: mapCourseRow(data as Record<string, unknown>) };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al crear el grupo en Supabase.',
      };
    }
  }

  public async updateCourse(
    courseId: string,
    patch: {
      readonly nombre: string;
      readonly idiomaId: string;
      readonly idioma: string;
      readonly nivel: CourseLevel;
      readonly subnivel: string;
      readonly modalidad: CourseModality;
      readonly profesorId: string | null;
      readonly profesorNombre: string | null;
      readonly cupoMaximo: number;
      readonly salon: string;
      readonly dias: string[];
      readonly horaInicio: string;
      readonly horaFin: string;
      readonly turno: TurnoType;
      readonly creditosElectiva: number;
      readonly costoInterno: number;
      readonly costoExterno: number;
      readonly descripcion: string;
      readonly requisitos: string;
      readonly semestrePeriodo: string;
      readonly fechaInicio: string | null;
      readonly fechaFin: string | null;
      readonly fechaExamenDiagnostico: string | null;
    }
  ): Promise<RemoteAcademicRepoResult<RemoteCourseRecord>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      // NUNCA incluye cupo_ocupado
      const { data, error } = await clientRes.data
        .from('cursos_idiomas_celex')
        .update({
          nombre: patch.nombre,
          idioma_id: patch.idiomaId,
          idioma: patch.idioma,
          nivel: patch.nivel,
          subnivel: patch.subnivel,
          modalidad: patch.modalidad,
          profesor_id: patch.profesorId,
          profesor_nombre: patch.profesorNombre,
          cupo_maximo: patch.cupoMaximo,
          salon: patch.salon,
          dias_json: patch.dias,
          hora_inicio: patch.horaInicio,
          hora_fin: patch.horaFin,
          turno: patch.turno,
          creditos_electiva: patch.creditosElectiva,
          costo_interno: patch.costoInterno,
          costo_externo: patch.costoExterno,
          descripcion: patch.descripcion || null,
          requisitos: patch.requisitos || null,
          semestre_periodo: patch.semestrePeriodo,
          fecha_inicio: patch.fechaInicio,
          fecha_fin: patch.fechaFin,
          fecha_examen_diagnostico: patch.fechaExamenDiagnostico,
        })
        .eq('id', courseId)
        .select(COURSE_SELECT_COLUMNS)
        .single();

      if (error) return { ok: false, ...classifyAcademicPostgrestError(error) };
      if (!data) {
        return { ok: false, code: 'NOT_FOUND', error: 'No se encontró el grupo o no cuentas con permisos.' };
      }
      return { ok: true, data: mapCourseRow(data as Record<string, unknown>) };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al actualizar el grupo en Supabase.',
      };
    }
  }

  public async assignTeacher(
    courseId: string,
    profesorId: string | null,
    profesorNombre: string | null
  ): Promise<RemoteAcademicRepoResult<RemoteCourseRecord>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data
        .from('cursos_idiomas_celex')
        .update({
          profesor_id: profesorId,
          profesor_nombre: profesorNombre,
        })
        .eq('id', courseId)
        .select(COURSE_SELECT_COLUMNS)
        .single();

      if (error) return { ok: false, ...classifyAcademicPostgrestError(error) };
      if (!data) {
        return { ok: false, code: 'NOT_FOUND', error: 'No se encontró el grupo o no cuentas con permisos.' };
      }
      return { ok: true, data: mapCourseRow(data as Record<string, unknown>) };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al asignar docente en Supabase.',
      };
    }
  }

  public async setCourseActive(
    courseId: string,
    activa: boolean
  ): Promise<RemoteAcademicRepoResult<RemoteCourseRecord>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;

    try {
      const { data, error } = await clientRes.data
        .from('cursos_idiomas_celex')
        .update({ activa })
        .eq('id', courseId)
        .select(COURSE_SELECT_COLUMNS)
        .single();

      if (error) return { ok: false, ...classifyAcademicPostgrestError(error) };
      if (!data) {
        return { ok: false, code: 'NOT_FOUND', error: 'No se encontró el grupo o no cuentas con permisos.' };
      }
      return { ok: true, data: mapCourseRow(data as Record<string, unknown>) };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al actualizar la vigencia del grupo en Supabase.',
      };
    }
  }

  // -------------------------------------------------------------------------
  // 3. PORTAL DOCENTE: SOLO GRUPOS ASIGNADOS AL DOCENTE AUTENTICADO (RLS)
  // -------------------------------------------------------------------------
  public async listTeacherAssignedCourses(
    teacherId: string
  ): Promise<RemoteAcademicRepoResult<{ readonly courses: RemoteCourseRecord[]; readonly languages: AcademicLanguage[] }>> {
    const clientRes = this.requireAuthClient();
    if (!clientRes.ok) return clientRes;
    const cleanTeacherId = teacherId.trim();
    if (!cleanTeacherId) {
      return {
        ok: false,
        code: 'ACCESS_DENIED',
        error: 'Tu cuenta docente no tiene un identificador de profesor vinculado.',
      };
    }

    try {
      const [coursesRes, langsRes] = await Promise.all([
        clientRes.data
          .from('cursos_idiomas_celex')
          .select(COURSE_SELECT_COLUMNS)
          .eq('profesor_id', cleanTeacherId)
          .order('activa', { ascending: false })
          .order('subnivel', { ascending: true }),
        clientRes.data
          .from('idiomas_celex')
          .select(LANGUAGE_SELECT_COLUMNS)
          .order('nombre', { ascending: true }),
      ]);

      if (coursesRes.error) return { ok: false, ...classifyAcademicPostgrestError(coursesRes.error) };
      const courses = ((coursesRes.data ?? []) as Record<string, unknown>[]).map(mapCourseRow);
      const languages = !langsRes.error
        ? ((langsRes.data ?? []) as Record<string, unknown>[]).map(mapLanguageRow)
        : [];

      return { ok: true, data: { courses, languages } };
    } catch {
      return {
        ok: false,
        code: 'CONNECTION_ERROR',
        error: 'Error de conexión al consultar tus grupos asignados en Supabase.',
      };
    }
  }

  // -------------------------------------------------------------------------
  // 4. CARTELERA PÚBLICA DE CONVOCATORIAS (SOLO LECTURA DE public.anuncios_celex)
  // Desacoplada del cliente de época autenticada (INC-PROD-001).
  // -------------------------------------------------------------------------
  public async listPublicAnnouncements(
    options?: PublicQueryOptions
  ): Promise<RemoteAcademicRepoResult<Announcement[]>> {
    if (!isSupabaseAuthMode()) {
      return {
        ok: false,
        code: 'MODE_NOT_SUPABASE_AUTH',
        error: 'La consulta remota de convocatorias solo opera en modo SUPABASE_AUTH.',
      };
    }

    const injectedClient = this.clientOverride;
    if (injectedClient) {
      try {
        const res = await injectedClient
          .from('anuncios_celex')
          .select(ANNOUNCEMENT_SELECT_COLUMNS)
          .eq('activo', true)
          .order('fecha_publicacion', { ascending: false });

        if (res.error) return { ok: false, ...classifyAcademicPostgrestError(res.error) };
        const items = ((res.data ?? []) as Record<string, unknown>[]).map(mapAnnouncementRow);
        return { ok: true, data: items };
      } catch (err) {
        if (isIntentionalAbortError(err, options?.signal)) {
          return {
            ok: false,
            code: 'CANCELLED',
            error: 'Consulta pública de convocatorias cancelada por una actualización más reciente.',
          };
        }
        return {
          ok: false,
          code: 'CONNECTION_ERROR',
          error: 'No fue posible consultar las convocatorias oficiales desde Supabase.',
        };
      }
    }

    const encodedCols = encodeURIComponent(ANNOUNCEMENT_SELECT_COLUMNS.replace(/\s+/g, ''));
    const res = await this.publicPostgrestGet(
      `/rest/v1/anuncios_celex?select=${encodedCols}&activo=eq.true&order=fecha_publicacion.desc`,
      options
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.map(mapAnnouncementRow) };
  }
}

export const remoteAcademicRepository = new RemoteAcademicRepository();
