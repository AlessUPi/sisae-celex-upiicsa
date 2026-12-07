// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 2: SERVICIO REMOTO DE CATÁLOGOS INSTITUCIONALES (FASE P1.3C)
// ============================================================================
// - Integra `public.idiomas_celex` y `public.carreras_celex` exclusivamente en
//   modo `SUPABASE_AUTH` (sin fallback hacia `DEMO_ISOLATED`).
// - Permisos de interfaz + defensa en profundidad:
//     * Idiomas: gestión exclusiva para `COORDINADOR` y `ADMIN`.
//     * Carreras: gestión exclusiva para `ADMIN`.
//   La autorización definitiva se aplica siempre en PostgreSQL (RLS + RPCs).
// - Reutiliza reglas puras de validación y mensajes de impacto de Capa 2.
// ============================================================================

import type {
  AcademicCareer,
  AcademicLanguage,
  AcademicProgramType,
  AuditSecurityLog,
  AuthSession,
  UserRole,
} from '../types';
import {
  ACADEMIC_PROGRAM_TYPES,
  type CareerCatalogRowSummary,
  type CareerFormInput,
} from './careerCatalogService';
import {
  normalizeLanguageNameKey,
  normalizeSearchText,
  validateLanguageCreateInput,
  validateLanguageUpdateInput,
  type LanguageFormInput,
} from './coordinationRules';
import type { LanguageCatalogRowSummary } from './coordinationService';
import { normalizeCareerTextKey } from '../layer3_data/careerCatalogRepository';
import {
  remoteCatalogRepository,
  type PublicCatalogQueryOptions,
  type RemoteCatalogErrorCode,
  type RemoteCatalogRepository,
} from '../layer3_data/remoteCatalogRepository';

export type RemoteCatalogServiceResult<T> =
  | { readonly ok: true; readonly data: T; readonly message?: string }
  | { readonly ok: false; readonly code: RemoteCatalogErrorCode; readonly error: string };

export interface RemoteLanguagesSnapshot {
  readonly rows: LanguageCatalogRowSummary[];
  readonly auditEvents: AuditSecurityLog[];
}

export interface RemoteCareersSnapshot {
  readonly rows: CareerCatalogRowSummary[];
  readonly auditEvents: AuditSecurityLog[];
}

export function canRoleManageRemoteLanguages(role: UserRole | undefined | null): boolean {
  return role === 'COORDINADOR' || role === 'ADMIN';
}

export function canRoleManageRemoteCareers(role: UserRole | undefined | null): boolean {
  return role === 'ADMIN';
}

export function validateRemoteCareerForm(
  input: CareerFormInput,
  existing: readonly AcademicCareer[],
  excludeId?: string
): { readonly ok: true; readonly data: CareerFormInput } | { readonly ok: false; readonly error: string } {
  const clave = (input.clave || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{2,20}$/.test(clave)) {
    return {
      ok: false,
      error: 'La clave de carrera es obligatoria (2 a 20 caracteres alfanuméricos, ej. LCI, IINF).',
    };
  }

  const nombre = (input.nombre || '').replace(/\s+/g, ' ').trim();
  if (nombre.length < 3 || nombre.length > 160) {
    return {
      ok: false,
      error: 'El nombre completo de la carrera es obligatorio (entre 3 y 160 caracteres).',
    };
  }

  if (!ACADEMIC_PROGRAM_TYPES.includes(input.tipoPrograma)) {
    return {
      ok: false,
      error: 'Selecciona un tipo de programa académico válido.',
    };
  }

  const unidadAcademica = (input.unidadAcademica || '').replace(/\s+/g, ' ').trim();
  if (unidadAcademica.length < 2 || unidadAcademica.length > 80) {
    return {
      ok: false,
      error: 'La unidad académica es obligatoria (entre 2 y 80 caracteres, ej. UPIICSA).',
    };
  }

  // Coherente con los índices únicos globales de PostgreSQL (uq_carreras_celex_clave_upper y uq_carreras_celex_nombre_norm)
  const dupClave = existing.some(
    (c) => c.id !== excludeId && c.clave.trim().toUpperCase() === clave
  );
  if (dupClave) {
    return {
      ok: false,
      error: `Ya existe una carrera registrada con la clave "${clave}".`,
    };
  }

  const nameKey = normalizeCareerTextKey(nombre);
  const dupNombre = existing.some(
    (c) => c.id !== excludeId && normalizeCareerTextKey(c.nombre) === nameKey
  );
  if (dupNombre) {
    return {
      ok: false,
      error: `Ya existe una carrera registrada con el nombre "${nombre}".`,
    };
  }

  return {
    ok: true,
    data: {
      clave,
      nombre,
      tipoPrograma: input.tipoPrograma,
      unidadAcademica,
    },
  };
}

export function filterRemoteLanguageRows(
  rows: readonly LanguageCatalogRowSummary[],
  filters?: { search?: string; estado?: 'TODOS' | 'ACTIVO' | 'INACTIVO' }
): LanguageCatalogRowSummary[] {
  const q = normalizeSearchText(filters?.search || '');
  const estado = filters?.estado || 'TODOS';
  return rows.filter(({ language }) => {
    if (estado === 'ACTIVO' && !language.activo) return false;
    if (estado === 'INACTIVO' && language.activo) return false;
    if (q) {
      const hay = [language.nombre, language.codigo, language.descripcion || '', language.id].map(
        normalizeSearchText
      );
      if (!hay.some((h) => h.includes(q))) return false;
    }
    return true;
  });
}

export function filterRemoteCareerRows(
  rows: readonly CareerCatalogRowSummary[],
  filters?: {
    search?: string;
    estado?: 'TODOS' | 'ACTIVO' | 'INACTIVO';
    tipoPrograma?: AcademicProgramType | 'TODOS';
    unidadAcademica?: string;
  }
): CareerCatalogRowSummary[] {
  const searchNorm = normalizeCareerTextKey(filters?.search);
  const unidadNorm =
    filters?.unidadAcademica && filters.unidadAcademica !== 'TODAS'
      ? normalizeCareerTextKey(filters.unidadAcademica)
      : '';
  const tipoFilter =
    filters?.tipoPrograma && filters.tipoPrograma !== 'TODOS' ? filters.tipoPrograma : null;
  const estadoFilter = filters?.estado && filters.estado !== 'TODOS' ? filters.estado : null;

  return rows.filter(({ career }) => {
    if (estadoFilter === 'ACTIVO' && !career.activo) return false;
    if (estadoFilter === 'INACTIVO' && career.activo) return false;
    if (tipoFilter && career.tipoPrograma !== tipoFilter) return false;
    if (unidadNorm && normalizeCareerTextKey(career.unidadAcademica) !== unidadNorm) return false;
    if (searchNorm) {
      const hay = normalizeCareerTextKey(
        `${career.clave} ${career.nombre} ${career.tipoPrograma} ${career.unidadAcademica} ${career.id}`
      );
      if (!hay.includes(searchNorm)) return false;
    }
    return true;
  });
}

function buildRemoteCatalogId(prefix: 'lang' | 'car', codeOrKey: string, existingIds: ReadonlySet<string>): string {
  const slug = codeOrKey.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24) || 'item';
  const base = `${prefix}-${slug}`;
  if (!existingIds.has(base)) {
    return base;
  }
  const suffix = Date.now().toString(36).slice(-6);
  return `${base}-${suffix}`.slice(0, 50);
}

export class RemoteCatalogService {
  private readonly repo: RemoteCatalogRepository;
  private readonly listeners = new Set<() => void>();

  constructor(repo: RemoteCatalogRepository = remoteCatalogRepository) {
    this.repo = repo;
  }

  public subscribeCatalogChanges(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyCatalogChanged(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // aislar errores de suscriptores
      }
    }
  }

  private assertRemoteSessionRole(
    session: AuthSession,
    allowedRoles: readonly UserRole[],
    deniedMessage: string
  ): RemoteCatalogServiceResult<true> {
    if (!session.isAuthenticated || session.authMode !== 'SUPABASE_AUTH' || !session.user) {
      return {
        ok: false,
        code: 'NO_ACTIVE_REMOTE_SESSION',
        error: 'Se requiere una sesión autenticada mediante Supabase Auth.',
      };
    }
    if (!allowedRoles.includes(session.user.rol)) {
      return {
        ok: false,
        code: 'ACCESS_DENIED',
        error: deniedMessage,
      };
    }
    return { ok: true, data: true };
  }

  // -------------------------------------------------------------------------
  // CONSUMIDORES PÚBLICOS / TRANSVERSALES (SOLO ACTIVOS DESDE SUPABASE)
  // -------------------------------------------------------------------------
  public async listPublicActiveCareers(
    options?: PublicCatalogQueryOptions
  ): Promise<RemoteCatalogServiceResult<AcademicCareer[]>> {
    const res = await this.repo.listPublicActiveCareers(options);
    if (!res.ok) return res;
    return { ok: true, data: res.data };
  }

  public async listPublicActiveLanguages(
    options?: PublicCatalogQueryOptions
  ): Promise<RemoteCatalogServiceResult<AcademicLanguage[]>> {
    const res = await this.repo.listPublicActiveLanguages(options);
    if (!res.ok) return res;
    return { ok: true, data: res.data };
  }

  // -------------------------------------------------------------------------
  // CATÁLOGO REMOTO DE IDIOMAS (COORDINADOR / ADMIN)
  // -------------------------------------------------------------------------
  public async loadLanguagesCatalog(
    session: AuthSession
  ): Promise<RemoteCatalogServiceResult<RemoteLanguagesSnapshot>> {
    const auth = this.assertRemoteSessionRole(
      session,
      ['COORDINADOR', 'ADMIN'],
      'Acceso denegado: la gestión del catálogo de idiomas está reservada a COORDINADOR y ADMIN.'
    );
    if (!auth.ok) return auth;

    const [rowsRes, auditRes] = await Promise.all([
      this.repo.listLanguagesWithCounts(),
      this.repo.listLanguageAuditEvents(25),
    ]);
    if (!rowsRes.ok) return rowsRes;

    const rows: LanguageCatalogRowSummary[] = rowsRes.data.map((entry) => ({
      language: entry.language,
      ...entry.counts,
    }));
    const auditEvents = auditRes.ok ? auditRes.data : [];

    return { ok: true, data: { rows, auditEvents } };
  }

  public async createLanguage(
    session: AuthSession,
    input: LanguageFormInput,
    currentLanguages: readonly AcademicLanguage[]
  ): Promise<RemoteCatalogServiceResult<AcademicLanguage>> {
    const auth = this.assertRemoteSessionRole(
      session,
      ['COORDINADOR', 'ADMIN'],
      'Acceso denegado: únicamente COORDINADOR y ADMIN pueden registrar idiomas.'
    );
    if (!auth.ok) return auth;

    const valid = validateLanguageCreateInput(input, currentLanguages);
    if (!valid.ok) {
      return { ok: false, code: 'VALIDATION_ERROR', error: valid.error };
    }

    const existingIds = new Set(currentLanguages.map((l) => l.id));
    const id = buildRemoteCatalogId('lang', valid.data.codigo, existingIds);

    const created = await this.repo.createLanguage({
      id,
      nombre: valid.data.nombre,
      codigo: valid.data.codigo,
      descripcion: valid.data.descripcion ?? '',
      flagAssetId: valid.data.flagAssetId,
    });
    if (!created.ok) return created;

    this.notifyCatalogChanged();
    return {
      ok: true,
      data: created.data,
      message: `Idioma "${created.data.nombre}" (${created.data.codigo}) registrado en Supabase.`,
    };
  }

  public async updateLanguage(
    session: AuthSession,
    current: AcademicLanguage,
    patch: { readonly nombre?: string; readonly descripcion?: string; readonly flagAssetId?: string },
    allLanguages: readonly AcademicLanguage[]
  ): Promise<RemoteCatalogServiceResult<AcademicLanguage>> {
    const auth = this.assertRemoteSessionRole(
      session,
      ['COORDINADOR', 'ADMIN'],
      'Acceso denegado: únicamente COORDINADOR y ADMIN pueden editar idiomas.'
    );
    if (!auth.ok) return auth;

    const valid = validateLanguageUpdateInput(current, patch, allLanguages);
    if (!valid.ok) {
      return { ok: false, code: 'VALIDATION_ERROR', error: valid.error };
    }

    const oldNameClean = current.nombre.trim();
    const nextNameClean = valid.data.nombre.trim();
    const nameChanged =
      normalizeLanguageNameKey(nextNameClean) !== normalizeLanguageNameKey(oldNameClean) ||
      nextNameClean !== oldNameClean;

    const currentDesc = (current.descripcion || '').trim();
    const nextDesc = (valid.data.descripcion || '').trim();
    const currentFlag = (current.flagAssetId || '').trim();
    const nextFlag = (valid.data.flagAssetId || '').trim();
    const metadataChanged = currentDesc !== nextDesc || currentFlag !== nextFlag;

    if (!nameChanged && !metadataChanged) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'No se detectaron cambios respecto a los datos actuales del idioma.',
      };
    }

    let syncedCourses = 0;
    let updatedLang: AcademicLanguage = { ...current };

    if (nameChanged) {
      // Renombrado SIEMPRE canalizado por RPC atómica (bloqueo acíclico cursos -> idiomas, sin 40P01)
      const renamed = await this.repo.renameLanguageAtomic(current.id, nextNameClean);
      if (!renamed.ok) return renamed;
      syncedCourses = renamed.data.syncedCourses;
      updatedLang = {
        ...updatedLang,
        nombre: renamed.data.nombre,
      };
    }

    if (metadataChanged) {
      const metaRes = await this.repo.updateLanguageMetadata(current.id, {
        descripcion: nextDesc,
        flagAssetId: nextFlag || undefined,
      });
      if (!metaRes.ok) return metaRes;
      updatedLang = metaRes.data;
    } else if (nameChanged) {
      updatedLang = {
        ...updatedLang,
        fechaActualizacion: new Date().toISOString(),
      };
    }

    this.notifyCatalogChanged();
    const syncNote =
      nameChanged && syncedCourses > 0
        ? ` (${syncedCourses} curso(s) vinculado(s) sincronizado(s) atómicamente).`
        : '.';
    return {
      ok: true,
      data: updatedLang,
      message: `Idioma "${updatedLang.nombre}" (${updatedLang.codigo}) actualizado en Supabase${syncNote}`,
    };
  }

  public async setLanguageActive(
    session: AuthSession,
    current: AcademicLanguage,
    activo: boolean
  ): Promise<RemoteCatalogServiceResult<AcademicLanguage>> {
    const auth = this.assertRemoteSessionRole(
      session,
      ['COORDINADOR', 'ADMIN'],
      'Acceso denegado: únicamente COORDINADOR y ADMIN pueden cambiar la vigencia de idiomas.'
    );
    if (!auth.ok) return auth;

    if (current.activo === activo) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: `El idioma ${current.nombre} ya se encuentra ${activo ? 'activo' : 'inactivo'}.`,
      };
    }

    const updated = await this.repo.setLanguageActive(current.id, activo);
    if (!updated.ok) return updated;

    this.notifyCatalogChanged();
    return {
      ok: true,
      data: updated.data,
      message: activo
        ? `Idioma "${updated.data.nombre}" (${updated.data.codigo}) reactivado en Supabase.`
        : `Idioma "${updated.data.nombre}" (${updated.data.codigo}) inactivado en Supabase conservando cursos, docentes e historial.`,
    };
  }

  // -------------------------------------------------------------------------
  // CATÁLOGO REMOTO DE CARRERAS (EXCLUSIVO ADMIN)
  // -------------------------------------------------------------------------
  public async loadCareersCatalog(
    session: AuthSession
  ): Promise<RemoteCatalogServiceResult<RemoteCareersSnapshot>> {
    const auth = this.assertRemoteSessionRole(
      session,
      ['ADMIN'],
      'Acceso restringido: únicamente el rol ADMIN puede administrar el catálogo de carreras.'
    );
    if (!auth.ok) return auth;

    const [rowsRes, auditRes] = await Promise.all([
      this.repo.listCareersWithCounts(),
      this.repo.listCareerAuditEvents(25),
    ]);
    if (!rowsRes.ok) return rowsRes;

    const rows: CareerCatalogRowSummary[] = rowsRes.data.map((entry) => ({
      career: entry.career,
      studentsCount: entry.studentsCount,
    }));
    const auditEvents = auditRes.ok ? auditRes.data : [];

    return { ok: true, data: { rows, auditEvents } };
  }

  public async createCareer(
    session: AuthSession,
    input: CareerFormInput,
    currentCareers: readonly AcademicCareer[]
  ): Promise<RemoteCatalogServiceResult<AcademicCareer>> {
    const auth = this.assertRemoteSessionRole(
      session,
      ['ADMIN'],
      'Acceso restringido: únicamente el rol ADMIN puede registrar carreras.'
    );
    if (!auth.ok) return auth;

    const valid = validateRemoteCareerForm(input, currentCareers);
    if (!valid.ok) {
      return { ok: false, code: 'VALIDATION_ERROR', error: valid.error };
    }

    const existingIds = new Set(currentCareers.map((c) => c.id));
    const id = buildRemoteCatalogId('car', valid.data.clave, existingIds);

    const created = await this.repo.createCareer({
      id,
      clave: valid.data.clave,
      nombre: valid.data.nombre,
      tipoPrograma: valid.data.tipoPrograma,
      unidadAcademica: valid.data.unidadAcademica,
    });
    if (!created.ok) return created;

    this.notifyCatalogChanged();
    return {
      ok: true,
      data: created.data,
      message: `Carrera "${created.data.nombre}" (${created.data.clave}) registrada en Supabase.`,
    };
  }

  public async updateCareer(
    session: AuthSession,
    current: AcademicCareer,
    input: CareerFormInput,
    allCareers: readonly AcademicCareer[],
    associatedRecordsCount: number = 0
  ): Promise<RemoteCatalogServiceResult<AcademicCareer>> {
    const auth = this.assertRemoteSessionRole(
      session,
      ['ADMIN'],
      'Acceso restringido: únicamente el rol ADMIN puede editar carreras.'
    );
    if (!auth.ok) return auth;

    const valid = validateRemoteCareerForm(input, allCareers, current.id);
    if (!valid.ok) {
      return { ok: false, code: 'VALIDATION_ERROR', error: valid.error };
    }

    const nameChanged = current.nombre.trim() !== valid.data.nombre.trim();
    if (nameChanged && associatedRecordsCount > 0) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: `No es posible renombrar "${current.nombre}" porque cuenta con ${associatedRecordsCount} expediente(s) asociado(s) por referencia textual. Puedes editar su clave, tipo de programa, unidad académica o estado sin afectar el historial.`,
      };
    }

    const changed =
      current.clave !== valid.data.clave ||
      current.nombre !== valid.data.nombre ||
      current.tipoPrograma !== valid.data.tipoPrograma ||
      current.unidadAcademica !== valid.data.unidadAcademica;

    if (!changed) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'No se detectaron cambios respecto a los datos actuales de la carrera.',
      };
    }

    const updated = await this.repo.updateCareer(current.id, valid.data);
    if (!updated.ok) return updated;

    this.notifyCatalogChanged();
    return {
      ok: true,
      data: updated.data,
      message: `Carrera "${updated.data.nombre}" (${updated.data.clave}) actualizada en Supabase sin alterar expedientes históricos.`,
    };
  }

  public async setCareerActive(
    session: AuthSession,
    current: AcademicCareer,
    activo: boolean
  ): Promise<RemoteCatalogServiceResult<AcademicCareer>> {
    const auth = this.assertRemoteSessionRole(
      session,
      ['ADMIN'],
      'Acceso restringido: únicamente el rol ADMIN puede activar o inactivar carreras.'
    );
    if (!auth.ok) return auth;

    if (current.activo === activo) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: `La carrera "${current.nombre}" ya se encontraba ${activo ? 'activa' : 'inactiva'}.`,
      };
    }

    const updated = await this.repo.setCareerActive(current.id, activo);
    if (!updated.ok) return updated;

    this.notifyCatalogChanged();
    return {
      ok: true,
      data: updated.data,
      message: activo
        ? `Carrera "${updated.data.nombre}" reactivada en Supabase para nuevos registros de Alumno IPN.`
        : `Carrera "${updated.data.nombre}" inactivada en Supabase conservando los expedientes históricos existentes.`,
    };
  }
}

export const remoteCatalogService = new RemoteCatalogService();
