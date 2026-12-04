// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: CONTRATOS DE LECTURA DE CATÁLOGOS ACADÉMICOS (F.2.9 / E-R2-MVP)
// ============================================================================
// Punto único de lectura de catálogos académicos:
// - Idiomas: respaldados dinámicamente por `languageCatalogRepository` (E-R2-MVP).
// - Niveles, modalidades, turnos y periodo: conservan contratos estables actuales.
// ============================================================================

import type { CourseLevel, CourseModality, LanguageCategory, TurnoType } from '../types';
import { languageCatalogRepository } from '../layer3_data/languageCatalogRepository';
import { resolveLanguageVisual, type LanguageVisualOption } from '../utils/languageVisuals';
import {
  CURRENT_ACADEMIC_PERIOD,
  LEVELS,
  MODALITIES,
  TURNOS,
} from './coordinationRules';

export interface CatalogLanguageRef {
  readonly id: string;
  readonly codigo: string;
  readonly nombre: LanguageCategory;
  readonly descripcion?: string;
  readonly flagAssetId?: string;
  readonly activo: boolean;
  readonly fechaCreacion?: string;
  readonly fechaActualizacion?: string;
}

export interface CatalogLevelRef {
  readonly id: string;
  readonly nombre: CourseLevel;
  readonly orden: number;
  readonly activo: boolean;
}

export interface AcademicCatalogReader {
  getLanguages(): readonly CatalogLanguageRef[];
  getActiveLanguages(): readonly CatalogLanguageRef[];
  getLanguageByName(nombre: string): CatalogLanguageRef | undefined;
  isLanguageActive(nombre: string): boolean;
  resolveCourseVisual(idioma: string): LanguageVisualOption;
  getLevels(): readonly CatalogLevelRef[];
  getModalities(): readonly CourseModality[];
  getTurnos(): readonly TurnoType[];
  getCurrentPeriod(): string;
}

export const dynamicAcademicCatalogReader: AcademicCatalogReader = {
  getLanguages: () =>
    languageCatalogRepository.getAll().map((lang) => ({
      id: lang.id,
      codigo: lang.codigo,
      nombre: lang.nombre,
      descripcion: lang.descripcion,
      flagAssetId: lang.flagAssetId,
      activo: lang.activo,
      fechaCreacion: lang.fechaCreacion,
      fechaActualizacion: lang.fechaActualizacion,
    })),
  getActiveLanguages: () =>
    languageCatalogRepository.getActive().map((lang) => ({
      id: lang.id,
      codigo: lang.codigo,
      nombre: lang.nombre,
      descripcion: lang.descripcion,
      flagAssetId: lang.flagAssetId,
      activo: lang.activo,
      fechaCreacion: lang.fechaCreacion,
      fechaActualizacion: lang.fechaActualizacion,
    })),
  getLanguageByName: (nombre: string) => {
    const found = languageCatalogRepository.getByName(nombre);
    if (!found) return undefined;
    return {
      id: found.id,
      codigo: found.codigo,
      nombre: found.nombre,
      descripcion: found.descripcion,
      flagAssetId: found.flagAssetId,
      activo: found.activo,
      fechaCreacion: found.fechaCreacion,
      fechaActualizacion: found.fechaActualizacion,
    };
  },
  isLanguageActive: (nombre: string) => {
    const found = languageCatalogRepository.getByName(nombre);
    return Boolean(found && found.activo);
  },
  resolveCourseVisual: (idioma: string) => {
    const found = languageCatalogRepository.getByName(idioma);
    return resolveLanguageVisual({
      nombre: found?.nombre || idioma,
      codigo: found?.codigo,
      flagAssetId: found?.flagAssetId,
    });
  },
  getLevels: () =>
    LEVELS.map((nombre, index) => ({
      id: `lvl-${index + 1}`,
      nombre,
      orden: index + 1,
      activo: true,
    })),
  getModalities: () => MODALITIES,
  getTurnos: () => TURNOS,
  getCurrentPeriod: () => CURRENT_ACADEMIC_PERIOD,
};

// Alias de compatibilidad para consumidores existentes que inyectan `AcademicCatalogReader`
export const academicCatalogReader: AcademicCatalogReader = dynamicAcademicCatalogReader;
export const staticAcademicCatalogReader: AcademicCatalogReader = dynamicAcademicCatalogReader;
