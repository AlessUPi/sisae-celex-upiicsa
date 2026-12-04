// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 3: REPOSITORIO PERSISTENTE DEL CATÁLOGO DE CARRERAS (P0 — TRAMO A.5)
// ============================================================================
// - Persistencia local aislada exclusiva en DEMO_ISOLATED.
// - Inicialización idempotente conservando exclusivamente las 6 carreras IPN
//   ya existentes en el prototipo (sin inventar programas oficiales).
// - Nunca elimina registros físicamente ni modifica dbSeed.ts.
// ============================================================================

import type { AcademicCareer } from '../types';
import { getConfiguredAuthMode, isDemoIsolatedMode } from '../layer2_business/authModeConfig';
import { ModeBlockedRepositoryError } from './repositoryErrors';

export const CAREERS_STORAGE_KEY = 'sisae_celex_catalog_careers_v1';

const BASE_CAREER_TIMESTAMP = '2026-01-15T06:00:00.000Z';

export const DEFAULT_SEED_CAREERS: readonly AcademicCareer[] = [
  {
    id: 'car-lci',
    clave: 'LCI',
    nombre: 'Licenciatura en Ciencias de la Informática',
    tipoPrograma: 'Licenciatura',
    unidadAcademica: 'UPIICSA',
    activo: true,
    fechaCreacion: BASE_CAREER_TIMESTAMP,
    fechaActualizacion: BASE_CAREER_TIMESTAMP,
  },
  {
    id: 'car-iinf',
    clave: 'IINF',
    nombre: 'Ingeniería en Informática',
    tipoPrograma: 'Ingeniería',
    unidadAcademica: 'UPIICSA',
    activo: true,
    fechaCreacion: BASE_CAREER_TIMESTAMP,
    fechaActualizacion: BASE_CAREER_TIMESTAMP,
  },
  {
    id: 'car-iia',
    clave: 'IIA',
    nombre: 'Ingeniería en Inteligencia Artificial',
    tipoPrograma: 'Ingeniería',
    unidadAcademica: 'UPIICSA',
    activo: true,
    fechaCreacion: BASE_CAREER_TIMESTAMP,
    fechaActualizacion: BASE_CAREER_TIMESTAMP,
  },
  {
    id: 'car-it',
    clave: 'IT',
    nombre: 'Ingeniería en Transporte',
    tipoPrograma: 'Ingeniería',
    unidadAcademica: 'UPIICSA',
    activo: true,
    fechaCreacion: BASE_CAREER_TIMESTAMP,
    fechaActualizacion: BASE_CAREER_TIMESTAMP,
  },
  {
    id: 'car-iind',
    clave: 'IIND',
    nombre: 'Ingeniería Industrial',
    tipoPrograma: 'Ingeniería',
    unidadAcademica: 'UPIICSA',
    activo: true,
    fechaCreacion: BASE_CAREER_TIMESTAMP,
    fechaActualizacion: BASE_CAREER_TIMESTAMP,
  },
  {
    id: 'car-lai',
    clave: 'LAI',
    nombre: 'Licenciatura en Administración Industrial',
    tipoPrograma: 'Licenciatura',
    unidadAcademica: 'UPIICSA',
    activo: true,
    fechaCreacion: BASE_CAREER_TIMESTAMP,
    fechaActualizacion: BASE_CAREER_TIMESTAMP,
  },
];

function cloneDefaultCareers(): AcademicCareer[] {
  return DEFAULT_SEED_CAREERS.map((c) => ({ ...c }));
}

export function normalizeCareerTextKey(value: string | undefined | null): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

class CareerCatalogRepository {
  private listeners: Array<() => void> = [];
  private storageListener: ((event: StorageEvent) => void) | null = null;

  private assertDemoWriteAllowed(operation: string): void {
    if (!isDemoIsolatedMode()) {
      throw new ModeBlockedRepositoryError(operation, getConfiguredAuthMode());
    }
  }

  private attachStorageListenerIfNeeded(): void {
    if (this.storageListener !== null) return;
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;

    this.storageListener = (event: StorageEvent) => {
      if (event.key === null || event.key === CAREERS_STORAGE_KEY) {
        this.notifyListeners();
      }
    };
    window.addEventListener('storage', this.storageListener);
  }

  private detachStorageListenerIfUnused(): void {
    if (this.listeners.length > 0 || this.storageListener === null) return;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('storage', this.storageListener);
    }
    this.storageListener = null;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.push(listener);
    this.attachStorageListenerIfNeeded();
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
      this.detachStorageListenerIfUnused();
    };
  }

  private notifyListeners(): void {
    [...this.listeners].forEach((l) => l());
  }

  public ensureInitialized(): AcademicCareer[] {
    if (!isDemoIsolatedMode() || typeof localStorage === 'undefined') {
      return cloneDefaultCareers();
    }
    try {
      const raw = localStorage.getItem(CAREERS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed as AcademicCareer[];
        }
      }
    } catch {
      // Re-sembrar clave corrupta
    }

    const seeded = cloneDefaultCareers();
    try {
      localStorage.setItem(CAREERS_STORAGE_KEY, JSON.stringify(seeded));
    } catch {
      // Fallback en memoria
    }
    return seeded;
  }

  public getAll(): AcademicCareer[] {
    if (!isDemoIsolatedMode() || typeof localStorage === 'undefined') {
      return cloneDefaultCareers();
    }
    try {
      const raw = localStorage.getItem(CAREERS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed as AcademicCareer[];
        }
      }
    } catch {
      // Fallback limpio de solo lectura
    }
    return cloneDefaultCareers();
  }

  public getActive(): AcademicCareer[] {
    return this.getAll().filter((c) => c.activo);
  }

  public getById(id: string): AcademicCareer | undefined {
    const clean = (id || '').trim();
    return this.getAll().find((c) => c.id === clean);
  }

  public getByName(nombre: string): AcademicCareer | undefined {
    const key = normalizeCareerTextKey(nombre);
    if (!key) return undefined;
    return this.getAll().find((c) => normalizeCareerTextKey(c.nombre) === key);
  }

  public create(career: AcademicCareer): AcademicCareer {
    this.assertDemoWriteAllowed('careerCatalog.create');
    const all = this.ensureInitialized();
    if (all.some((c) => c.id === career.id)) {
      throw new Error(`Colisión de identificador interno de carrera: ${career.id}`);
    }
    const next = [...all, career];
    localStorage.setItem(CAREERS_STORAGE_KEY, JSON.stringify(next));
    this.notifyListeners();
    return career;
  }

  public update(career: AcademicCareer): AcademicCareer {
    this.assertDemoWriteAllowed('careerCatalog.update');
    const all = this.ensureInitialized();
    const idx = all.findIndex((c) => c.id === career.id);
    if (idx < 0) {
      throw new Error(`No se encontró la carrera con ID ${career.id} para actualizar.`);
    }
    const next = [...all];
    next[idx] = career;
    localStorage.setItem(CAREERS_STORAGE_KEY, JSON.stringify(next));
    this.notifyListeners();
    return career;
  }
}

export const careerCatalogRepository = new CareerCatalogRepository();
