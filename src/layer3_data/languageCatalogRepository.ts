// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 3: REPOSITORIO PERSISTENTE DEL CATÁLOGO DINÁMICO DE IDIOMAS (E-R2-MVP)
// ============================================================================
// - Almacenamiento local aislado exclusivo en DEMO_ISOLATED.
// - Inicialización idempotente con los 6 idiomas base y sus códigos reales.
// - Nunca sobrescribe idiomas existentes ni modifica `dbSeed.ts`.
// - No permite eliminación física de idiomas.
// - Sincronización reactiva entre pestañas compatibles del mismo origen y perfil
//   mediante el evento `storage` de `window` (con limpieza automática al desuscribir).
// - ADVERTENCIA DE ALCANCE: `localStorage` NO sincroniza entre navegadores,
//   perfiles independientes ni dispositivos distintos, y NO constituye una barrera
//   de seguridad autoritativa equivalente a restricciones en PostgreSQL/Supabase.
// ============================================================================

import type { AcademicLanguage } from '../types';
import { getConfiguredAuthMode, isDemoIsolatedMode } from '../layer2_business/authModeConfig';
import { ModeBlockedRepositoryError } from './repositoryErrors';

export const LANGUAGES_STORAGE_KEY = 'sisae_celex_catalog_languages_v1';

const BASE_LANGUAGE_TIMESTAMP = '2026-01-15T06:00:00.000Z';

export const DEFAULT_SEED_LANGUAGES: readonly AcademicLanguage[] = [
  {
    id: 'lang-en',
    nombre: 'Inglés',
    codigo: 'EN',
    descripcion: 'Idioma base CELEX UPIICSA (niveles Básico, Intermedio, Avanzado y Certificación TOEFL).',
    flagAssetId: 'gb',
    activo: true,
    fechaCreacion: BASE_LANGUAGE_TIMESTAMP,
    fechaActualizacion: BASE_LANGUAGE_TIMESTAMP,
  },
  {
    id: 'lang-fr',
    nombre: 'Francés',
    codigo: 'FR',
    descripcion: 'Idioma base CELEX UPIICSA con preparación orientada a certificación DELF.',
    flagAssetId: 'fr',
    activo: true,
    fechaCreacion: BASE_LANGUAGE_TIMESTAMP,
    fechaActualizacion: BASE_LANGUAGE_TIMESTAMP,
  },
  {
    id: 'lang-de',
    nombre: 'Alemán',
    codigo: 'DE',
    descripcion: 'Idioma base CELEX UPIICSA con orientación técnica y certificación Goethe.',
    flagAssetId: 'de',
    activo: true,
    fechaCreacion: BASE_LANGUAGE_TIMESTAMP,
    fechaActualizacion: BASE_LANGUAGE_TIMESTAMP,
  },
  {
    id: 'lang-it',
    nombre: 'Italiano',
    codigo: 'IT',
    descripcion: 'Idioma base CELEX UPIICSA con preparación CILS.',
    flagAssetId: 'it',
    activo: true,
    fechaCreacion: BASE_LANGUAGE_TIMESTAMP,
    fechaActualizacion: BASE_LANGUAGE_TIMESTAMP,
  },
  {
    id: 'lang-pt',
    nombre: 'Portugués',
    codigo: 'PT',
    descripcion: 'Idioma base CELEX UPIICSA en modalidades regular e intensiva.',
    flagAssetId: 'br',
    activo: true,
    fechaCreacion: BASE_LANGUAGE_TIMESTAMP,
    fechaActualizacion: BASE_LANGUAGE_TIMESTAMP,
  },
  {
    id: 'lang-ja',
    nombre: 'Japonés',
    codigo: 'JA',
    descripcion: 'Idioma base CELEX UPIICSA con formación en escritura y conversación.',
    flagAssetId: 'jp',
    activo: true,
    fechaCreacion: BASE_LANGUAGE_TIMESTAMP,
    fechaActualizacion: BASE_LANGUAGE_TIMESTAMP,
  },
];

function cloneDefaultLanguages(): AcademicLanguage[] {
  return DEFAULT_SEED_LANGUAGES.map((l) => ({ ...l }));
}

function normalizeNameKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

class LanguageCatalogRepository {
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
      if (event.key === null || event.key === LANGUAGES_STORAGE_KEY) {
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

  /**
   * Inicialización idempotente: si no existe catálogo en localStorage,
   * siembra los 6 idiomas existentes sin sobrescribir datos ya persistidos.
   */
  public ensureInitialized(): AcademicLanguage[] {
    if (!isDemoIsolatedMode() || typeof localStorage === 'undefined') {
      return cloneDefaultLanguages();
    }

    try {
      const raw = localStorage.getItem(LANGUAGES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed as AcademicLanguage[];
        }
      }
    } catch {
      // Si el JSON está corrupto, re-sembrar solo la clave del catálogo de idiomas
    }

    const seeded = cloneDefaultLanguages();
    try {
      localStorage.setItem(LANGUAGES_STORAGE_KEY, JSON.stringify(seeded));
    } catch {
      // Fallback en memoria si el entorno no permite escritura
    }
    return seeded;
  }

  public getAll(): AcademicLanguage[] {
    if (!isDemoIsolatedMode() || typeof localStorage === 'undefined') {
      return cloneDefaultLanguages();
    }
    try {
      const raw = localStorage.getItem(LANGUAGES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed as AcademicLanguage[];
        }
      }
    } catch {
      // Fallback limpio de solo lectura sin efectos secundarios en almacenamiento
    }
    return cloneDefaultLanguages();
  }

  public getActive(): AcademicLanguage[] {
    return this.getAll().filter((l) => l.activo);
  }

  public getById(id: string): AcademicLanguage | undefined {
    const clean = id.trim();
    return this.getAll().find((l) => l.id === clean);
  }

  public getByName(nombre: string): AcademicLanguage | undefined {
    const key = normalizeNameKey(nombre);
    if (!key) return undefined;
    return this.getAll().find((l) => normalizeNameKey(l.nombre) === key);
  }

  public getByCode(codigo: string): AcademicLanguage | undefined {
    const key = codigo.trim().toUpperCase();
    if (!key) return undefined;
    return this.getAll().find((l) => l.codigo.trim().toUpperCase() === key);
  }

  public create(language: AcademicLanguage): AcademicLanguage {
    this.assertDemoWriteAllowed('languageCatalog.create');
    const all = this.ensureInitialized();
    if (all.some((l) => l.id === language.id)) {
      throw new Error(`Colisión de identificador interno de idioma: ${language.id}`);
    }
    const next = [...all, language];
    localStorage.setItem(LANGUAGES_STORAGE_KEY, JSON.stringify(next));
    this.notifyListeners();
    return language;
  }

  public update(language: AcademicLanguage): AcademicLanguage {
    this.assertDemoWriteAllowed('languageCatalog.update');
    const all = this.ensureInitialized();
    const idx = all.findIndex((l) => l.id === language.id);
    if (idx < 0) {
      throw new Error(`No se encontró el idioma con ID ${language.id} para actualizar.`);
    }
    const next = [...all];
    next[idx] = language;
    localStorage.setItem(LANGUAGES_STORAGE_KEY, JSON.stringify(next));
    this.notifyListeners();
    return language;
  }
}

export const languageCatalogRepository = new LanguageCatalogRepository();
