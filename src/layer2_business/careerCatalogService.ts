// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: CATÁLOGO INSTITUCIONAL DE CARRERAS Y PROGRAMAS ACADÉMICOS (ADMIN)
// (P0 — TRAMO A.5, ENTORNO DEMO_ISOLATED)
// ============================================================================

import type {
  AcademicCareer,
  AcademicProgramType,
  AuditSecurityLog,
  UserRole,
} from '../types';
import {
  careerCatalogRepository,
  normalizeCareerTextKey,
} from '../layer3_data/careerCatalogRepository';
import { dbRepository } from '../layer3_data/dbRepository';
import { isDemoIsolatedMode } from './authModeConfig';
import { authService } from './authService';

export const EXTERNAL_ASPIRANT_CAREER_LABEL = 'Público Externo / Otra Institución' as const;

export const ACADEMIC_PROGRAM_TYPES: readonly AcademicProgramType[] = [
  'Licenciatura',
  'Ingeniería',
  'Posgrado',
  'Técnico Superior',
  'Otro programa',
] as const;

export interface CareerFormInput {
  clave: string;
  nombre: string;
  tipoPrograma: AcademicProgramType;
  unidadAcademica: string;
}

export interface CareerCatalogRowSummary {
  career: AcademicCareer;
  studentsCount: number;
}

export type CareerCatalogResult<T> =
  | { ok: true; data: T; message: string }
  | { ok: false; error: string };

const CAREER_AUDIT_ACTIONS: ReadonlySet<string> = new Set([
  'CATALOG_CAREER_CREATED',
  'CATALOG_CAREER_UPDATED',
  'CATALOG_CAREER_ACTIVATED',
  'CATALOG_CAREER_INACTIVATED',
  'CATALOG_CAREER_ACTION_DENIED',
]);

export function canRoleManageInstitutionalCatalogs(role: UserRole | undefined): boolean {
  return role === 'ADMIN';
}

class CareerCatalogService {
  private requireAdmin():
    | { ok: true; actorNombre: string; actorRol: UserRole }
    | { ok: false; error: string } {
    if (!isDemoIsolatedMode()) {
      return {
        ok: false,
        error: 'Los catálogos institucionales locales están bloqueados fuera del entorno DEMO_ISOLATED.',
      };
    }
    const session = authService.getSession();
    if (!session.isAuthenticated || !session.user) {
      return {
        ok: false,
        error: 'Se requiere iniciar sesión como ADMIN para administrar Catálogos institucionales.',
      };
    }
    if (!canRoleManageInstitutionalCatalogs(session.user.rol)) {
      this.logEvent(
        session.user.nombre,
        session.user.rol,
        'CATALOG_CAREER_ACTION_DENIED',
        `Intento no autorizado de administrar el catálogo de carreras por rol ${session.user.rol}.`,
        'WARNING'
      );
      return {
        ok: false,
        error: 'Acceso restringido: únicamente el rol ADMIN puede administrar Catálogos institucionales.',
      };
    }
    return {
      ok: true,
      actorNombre: session.user.nombre,
      actorRol: session.user.rol,
    };
  }

  private logEvent(
    actorNombre: string,
    actorRol: UserRole,
    accion: string,
    detalles: string,
    nivelSeguridad: AuditSecurityLog['nivelSeguridad'] = 'INFO'
  ): void {
    dbRepository.addAuditLog({
      usuario: actorNombre,
      rol: actorRol,
      accion,
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles,
      modulo: 'CELEX',
      nivelSeguridad,
    });
  }

  // -------------------------------------------------------------------------
  // LECTURA PÚBLICA / COMPARTIDA (Registro Alumno IPN, Prerregistro, Edición)
  // -------------------------------------------------------------------------
  public getActiveInternalCareers(): AcademicCareer[] {
    return careerCatalogRepository.getActive();
  }

  public getAllCareersForRead(): AcademicCareer[] {
    return careerCatalogRepository.getAll();
  }

  public getSelectableCareersForEdit(
    currentCareer?: string,
    includeExternalOption: boolean = false
  ): string[] {
    const activeNames = careerCatalogRepository.getActive().map((c) => c.nombre);
    const list: string[] = [...activeNames];
    if (includeExternalOption && !list.includes(EXTERNAL_ASPIRANT_CAREER_LABEL)) {
      list.push(EXTERNAL_ASPIRANT_CAREER_LABEL);
    }
    if (currentCareer && currentCareer.trim() && !list.includes(currentCareer)) {
      list.push(currentCareer);
    }
    return list;
  }

  public isKnownCareerName(careerName: string): boolean {
    if (!careerName || !careerName.trim()) return false;
    if (careerName === EXTERNAL_ASPIRANT_CAREER_LABEL) return true;
    return Boolean(careerCatalogRepository.getByName(careerName));
  }

  public subscribe(listener: () => void): () => void {
    return careerCatalogRepository.subscribe(listener);
  }

  // -------------------------------------------------------------------------
  // ADMINISTRACIÓN CONTROLADA (EXCLUSIVO ROL ADMIN)
  // -------------------------------------------------------------------------
  public listCareers(filters?: {
    search?: string;
    estado?: 'TODOS' | 'ACTIVO' | 'INACTIVO';
    tipoPrograma?: AcademicProgramType | 'TODOS';
    unidadAcademica?: string;
  }): CareerCatalogResult<CareerCatalogRowSummary[]> {
    const auth = this.requireAdmin();
    if (!auth.ok) return auth;

    const careers = careerCatalogRepository.ensureInitialized();
    const students = dbRepository.getStudents();

    const searchNorm = normalizeCareerTextKey(filters?.search);
    const unidadNorm =
      filters?.unidadAcademica && filters.unidadAcademica !== 'TODAS'
        ? normalizeCareerTextKey(filters.unidadAcademica)
        : '';
    const tipoFilter =
      filters?.tipoPrograma && filters.tipoPrograma !== 'TODOS'
        ? filters.tipoPrograma
        : null;
    const estadoFilter = filters?.estado && filters.estado !== 'TODOS' ? filters.estado : null;

    const rows: CareerCatalogRowSummary[] = careers
      .filter((c) => {
        if (estadoFilter === 'ACTIVO' && !c.activo) return false;
        if (estadoFilter === 'INACTIVO' && c.activo) return false;
        if (tipoFilter && c.tipoPrograma !== tipoFilter) return false;
        if (unidadNorm && normalizeCareerTextKey(c.unidadAcademica) !== unidadNorm) return false;
        if (searchNorm) {
          const hay = normalizeCareerTextKey(
            `${c.clave} ${c.nombre} ${c.tipoPrograma} ${c.unidadAcademica} ${c.id}`
          );
          if (!hay.includes(searchNorm)) return false;
        }
        return true;
      })
      .map((career) => {
        const key = normalizeCareerTextKey(career.nombre);
        const studentsCount = students.filter(
          (s) => normalizeCareerTextKey(s.carrera) === key
        ).length;
        return { career, studentsCount };
      });

    return {
      ok: true,
      data: rows,
      message: `${rows.length} programa(s) consultado(s).`,
    };
  }

  private validateForm(
    input: CareerFormInput,
    existing: readonly AcademicCareer[],
    excludeId?: string
  ): { ok: true; data: CareerFormInput } | { ok: false; error: string } {
    const clave = (input.clave || '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,15}$/.test(clave)) {
      return {
        ok: false,
        error: 'La clave de carrera es obligatoria (2 a 15 caracteres alfanuméricos, ej. LCI, IINF).',
      };
    }

    const nombre = (input.nombre || '').replace(/\s+/g, ' ').trim();
    if (nombre.length < 4 || nombre.length > 140) {
      return {
        ok: false,
        error: 'El nombre completo de la carrera es obligatorio (entre 4 y 140 caracteres).',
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

    const unitKey = normalizeCareerTextKey(unidadAcademica);
    const nameKey = normalizeCareerTextKey(nombre);

    const dupClave = existing.some(
      (c) =>
        c.id !== excludeId &&
        normalizeCareerTextKey(c.unidadAcademica) === unitKey &&
        c.clave.trim().toUpperCase() === clave
    );
    if (dupClave) {
      return {
        ok: false,
        error: `Ya existe una carrera con la clave "${clave}" dentro de la unidad académica ${unidadAcademica}.`,
      };
    }

    const dupNombre = existing.some(
      (c) =>
        c.id !== excludeId &&
        normalizeCareerTextKey(c.unidadAcademica) === unitKey &&
        normalizeCareerTextKey(c.nombre) === nameKey
    );
    if (dupNombre) {
      return {
        ok: false,
        error: `Ya existe una carrera con el nombre "${nombre}" dentro de la unidad académica ${unidadAcademica}.`,
      };
    }

    return {
      ok: true,
      data: { clave, nombre, tipoPrograma: input.tipoPrograma, unidadAcademica },
    };
  }

  public createCareer(input: CareerFormInput): CareerCatalogResult<AcademicCareer> {
    const auth = this.requireAdmin();
    if (!auth.ok) return auth;

    const existing = careerCatalogRepository.ensureInitialized();
    const valid = this.validateForm(input, existing);
    if (!valid.ok) return valid;

    const nowIso = new Date().toISOString();
    const baseId = `car-${valid.data.clave.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const id = existing.some((c) => c.id === baseId)
      ? `${baseId}-${Date.now().toString(36)}`
      : baseId;

    const newCareer: AcademicCareer = {
      id,
      clave: valid.data.clave,
      nombre: valid.data.nombre,
      tipoPrograma: valid.data.tipoPrograma,
      unidadAcademica: valid.data.unidadAcademica,
      activo: true,
      fechaCreacion: nowIso,
      fechaActualizacion: nowIso,
    };

    const saved = careerCatalogRepository.create(newCareer);
    this.logEvent(
      auth.actorNombre,
      auth.actorRol,
      'CATALOG_CAREER_CREATED',
      `Alta de carrera "${saved.nombre}" (clave ${saved.clave}, unidad ${saved.unidadAcademica}, id ${saved.id}).`,
      'SUCCESS'
    );

    return {
      ok: true,
      data: saved,
      message: `Carrera "${saved.nombre}" (${saved.clave}) registrada correctamente.`,
    };
  }

  public updateCareer(
    careerId: string,
    input: CareerFormInput
  ): CareerCatalogResult<AcademicCareer> {
    const auth = this.requireAdmin();
    if (!auth.ok) return auth;

    const existing = careerCatalogRepository.ensureInitialized();
    const current = existing.find((c) => c.id === careerId);
    if (!current) {
      return { ok: false, error: 'No se encontró la carrera solicitada en el catálogo.' };
    }

    const valid = this.validateForm(input, existing, current.id);
    if (!valid.ok) return valid;

    const changed: string[] = [];
    if (current.clave !== valid.data.clave) changed.push('clave');
    if (current.nombre !== valid.data.nombre) changed.push('nombre');
    if (current.tipoPrograma !== valid.data.tipoPrograma) changed.push('tipoPrograma');
    if (current.unidadAcademica !== valid.data.unidadAcademica) changed.push('unidadAcademica');

    if (changed.length === 0) {
      return { ok: false, error: 'No se detectaron cambios respecto a los datos actuales.' };
    }

    // Preservar identificador interno inmutable y estado; jamás modificar carreras históricas de alumnos existentes
    const updated: AcademicCareer = {
      ...current,
      id: current.id,
      activo: current.activo,
      fechaCreacion: current.fechaCreacion,
      clave: valid.data.clave,
      nombre: valid.data.nombre,
      tipoPrograma: valid.data.tipoPrograma,
      unidadAcademica: valid.data.unidadAcademica,
      fechaActualizacion: new Date().toISOString(),
    };

    const saved = careerCatalogRepository.update(updated);
    this.logEvent(
      auth.actorNombre,
      auth.actorRol,
      'CATALOG_CAREER_UPDATED',
      `Edición de carrera ${saved.id} (${saved.clave}): campos modificados [${changed.join(', ')}].`,
      'SUCCESS'
    );

    return {
      ok: true,
      data: saved,
      message: `Carrera "${saved.nombre}" (${saved.clave}) actualizada correctamente sin alterar registros históricos.`,
    };
  }

  public setCareerActive(
    careerId: string,
    active: boolean
  ): CareerCatalogResult<AcademicCareer> {
    const auth = this.requireAdmin();
    if (!auth.ok) return auth;

    const current = careerCatalogRepository.getById(careerId);
    if (!current) {
      return { ok: false, error: 'No se encontró la carrera solicitada en el catálogo.' };
    }

    if (current.activo === active) {
      return {
        ok: true,
        data: current,
        message: `La carrera "${current.nombre}" ya se encontraba ${active ? 'activa' : 'inactiva'}.`,
      };
    }

    const updated: AcademicCareer = {
      ...current,
      activo: active,
      fechaActualizacion: new Date().toISOString(),
    };

    const saved = careerCatalogRepository.update(updated);
    this.logEvent(
      auth.actorNombre,
      auth.actorRol,
      active ? 'CATALOG_CAREER_ACTIVATED' : 'CATALOG_CAREER_INACTIVATED',
      `Carrera "${saved.nombre}" (${saved.clave}, id ${saved.id}) marcada como ${active ? 'ACTIVA' : 'INACTIVA'} conservando los alumnos históricos.`,
      active ? 'SUCCESS' : 'WARNING'
    );

    return {
      ok: true,
      data: saved,
      message: active
        ? `Carrera "${saved.nombre}" reactivada para nuevos registros.`
        : `Carrera "${saved.nombre}" inactivada para nuevos registros conservando los expedientes existentes.`,
    };
  }

  public listCareerCatalogEvents(limit: number = 25): CareerCatalogResult<AuditSecurityLog[]> {
    const auth = this.requireAdmin();
    if (!auth.ok) return auth;

    const events = dbRepository
      .getAuditLogs()
      .filter((log) => CAREER_AUDIT_ACTIONS.has(log.accion))
      .slice(0, Math.max(1, limit));

    return {
      ok: true,
      data: events,
      message: `${events.length} evento(s) del catálogo de carreras.`,
    };
  }
}

export const careerCatalogService = new CareerCatalogService();
