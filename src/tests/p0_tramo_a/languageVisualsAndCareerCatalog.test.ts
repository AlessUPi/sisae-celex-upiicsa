// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS P0 TRAMO A.5 — RECURSOS VISUALES DE IDIOMAS Y CATÁLOGO DE CARRERAS
// ============================================================================

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { academicCatalogReader } from '../../layer2_business/catalogReadContracts';
import {
  canRoleManageInstitutionalCatalogs,
  careerCatalogService,
  EXTERNAL_ASPIRANT_CAREER_LABEL,
} from '../../layer2_business/careerCatalogService';
import { coordinationService } from '../../layer2_business/coordinationService';
import { evaluateRouteAccess } from '../../layer2_business/routeAuthorizationRules';
import { CAREERS_STORAGE_KEY } from '../../layer3_data/careerCatalogRepository';
import { dbRepository } from '../../layer3_data/dbRepository';
import { languageCatalogRepository } from '../../layer3_data/languageCatalogRepository';
import {
  GENERIC_LANGUAGE_VISUAL_URI,
  resolveLanguageVisual,
} from '../../utils/languageVisuals';
import { ActivityCard } from '../../layer1_presentation/components/ActivityCard';
import { ActivityDetailModal } from '../../layer1_presentation/components/ActivityDetailModal';
import { HeroBanner } from '../../layer1_presentation/components/HeroBanner';
import { CoordinationInstitutionalCatalogsView } from '../../layer1_presentation/components/coordination/CoordinationInstitutionalCatalogsView';
import type { CelexCourse } from '../../types';

class IsolatedMemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

const DEMO_INPUT = {
  rawMode: 'DEMO_ISOLATED',
  rawSupabaseUrl: undefined,
  rawSupabaseKey: undefined,
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: '127.0.0.1',
} as const;

describe('P0 Tramo A.5 — Banderas locales de idiomas y Catálogo institucional de carreras', () => {
  const adminSecret = 'AdminA5#2026A!';
  const coordSecret = 'CoordA5#2026B!';
  const ventSecret = 'VentA5#2026C!';

  beforeEach(() => {
    setAuthConfigInputOverrideForTests(DEMO_INPUT);
    Object.defineProperty(globalThis, 'localStorage', {
      value: new IsolatedMemoryStorage(),
      configurable: true,
      writable: true,
    });
    dbRepository.initDatabase(true);
    languageCatalogRepository.ensureInitialized();
    authService.logout('MANUAL');

    expect(
      authService.bootstrapInitialAccount({
        rol: 'ADMIN',
        nombre: 'Ing. Roberto Salazar Vega',
        correo: 'admin.celex@ipn.mx',
        password: adminSecret,
      }).success
    ).toBe(true);
    expect(
      authService.configureLocalCredential('udi.celex.upiicsa@ipn.mx', coordSecret, coordSecret).success
    ).toBe(true);
    expect(
      authService.configureLocalCredential('ventanilla.celex@ipn.mx', ventSecret, ventSecret).success
    ).toBe(true);
  });

  afterEach(() => {
    authService.logout('MANUAL');
    setAuthConfigInputOverrideForTests(null);
    vi.restoreAllMocks();
  });

  it('[P0A5-01] Resuelve banderas locales SVG (UK, FR, DE, IT, CN), respaldo genérico y corrige tarjetas/hero/ficha para CHI-B1-01 sin src vacío', () => {
    expect(resolveLanguageVisual({ nombre: 'Inglés', codigo: 'EN' }).id).toBe('gb');
    expect(resolveLanguageVisual({ nombre: 'Francés', codigo: 'FR' }).id).toBe('fr');
    expect(resolveLanguageVisual({ nombre: 'Alemán', codigo: 'DE' }).id).toBe('de');
    expect(resolveLanguageVisual({ nombre: 'Italiano', codigo: 'IT' }).id).toBe('it');
    expect(resolveLanguageVisual({ nombre: 'Chino mandarín', codigo: 'CHI' }).id).toBe('cn');
    expect(resolveLanguageVisual({ nombre: 'Idioma Inexistente', codigo: 'ZZ' }).imageUri).toBe(
      GENERIC_LANGUAGE_VISUAL_URI
    );

    // Dar de alta Chino mandarín y un grupo CHI-B1-01 desde Coordinación
    expect(
      authService.login('udi.celex.upiicsa@ipn.mx', coordSecret, { portalContext: 'coordinacion' }).success
    ).toBe(true);
    const createdLang = coordinationService.createLanguage({
      nombre: 'Chino mandarín',
      codigo: 'CHI',
      descripcion: 'Nivel introductorio de chino mandarín',
      flagAssetId: 'cn',
    });
    expect(createdLang.ok).toBe(true);

    const chiVisual = academicCatalogReader.resolveCourseVisual('Chino mandarín');
    expect(chiVisual.id).toBe('cn');
    expect(chiVisual.imageUri.startsWith('data:image/svg+xml')).toBe(true);

    // Incluso si un curso CHI-B1-01 ya guardado tenía imagenUrl === '' (causa raíz previa), ActivityCard y ActivityDetailModal renderizan la bandera local sin src vacío
    const legacyChiCourse: CelexCourse = {
      id: 'celex-chi-b1-01',
      nombre: 'Chino mandarín Básico 1',
      idioma: 'Chino mandarín',
      categoria: 'Chino mandarín',
      nivel: 'Básico',
      subnivel: 'CHI-B1-01',
      codigoGrupo: 'CHI-B1-01',
      modalidad: 'Regular',
      profesorId: '',
      profesorNombre: 'Prof. Mei Lin',
      cupoMaximo: 25,
      cupoOcupado: 4,
      salonOEspacio: 'Edificio CELEX - Aula 301',
      dias: ['Lunes', 'Miércoles'],
      horaInicio: '11:00',
      horaFin: '13:00',
      turno: 'Matutino',
      creditosElectiva: 3,
      costoInterno: 850,
      costoExterno: 1450,
      descripcion: 'Curso de Chino mandarín Básico 1.',
      requisitos: 'Sin requisitos previos.',
      imagenUrl: '',
      activa: true,
      semestrePeriodo: '2026-2',
    };

    const cardHtml = renderToStaticMarkup(
      React.createElement(ActivityCard, {
        activity: legacyChiCourse,
        onViewDetails: () => {},
      })
    );
    expect(cardHtml).toContain('data:image/svg+xml');
    expect(cardHtml).not.toContain('src=""');
    expect(cardHtml).not.toContain('unsplash.com');
    expect(cardHtml).toContain('Chino mandarín');
    expect(cardHtml).toContain('CHI-B1-01');

    const modalHtml = renderToStaticMarkup(
      React.createElement(ActivityDetailModal, {
        activity: legacyChiCourse,
        isEnrolled: false,
        onClose: () => {},
        onStartPreRegister: () => {},
      })
    );
    expect(modalHtml).toContain('data:image/svg+xml');
    expect(modalHtml).not.toContain('src=""');

    // HeroBanner público incluye Chino mandarín cuando está activo y lo oculta al desactivarse
    const heroActiveHtml = renderToStaticMarkup(
      React.createElement(HeroBanner, {
        onExploreClick: () => {},
        onOpenPreRegister: () => {},
      })
    );
    expect(heroActiveHtml).toContain('Chino mandarín');
    expect(heroActiveHtml).toContain('CHI');

    if (createdLang.ok) {
      expect(coordinationService.setLanguageActive(createdLang.data.id, false).ok).toBe(true);
      const heroInactiveHtml = renderToStaticMarkup(
        React.createElement(HeroBanner, {
          onExploreClick: () => {},
          onOpenPreRegister: () => {},
        })
      );
      expect(heroInactiveHtml).not.toContain('Chino mandarín');
    }
  });

  it('[P0A5-02] Permite configurar y editar bandera en nuevos idiomas sin modificar código fuente', () => {
    expect(
      authService.login('udi.celex.upiicsa@ipn.mx', coordSecret, { portalContext: 'coordinacion' }).success
    ).toBe(true);

    const created = coordinationService.createLanguage({
      nombre: 'Coreano',
      codigo: 'KOR',
      flagAssetId: 'kr',
    });
    expect(created.ok).toBe(true);
    expect(academicCatalogReader.resolveCourseVisual('Coreano').id).toBe('kr');

    // Cambiar recurso visual al genérico y verificar persistencia
    if (created.ok) {
      const updated = coordinationService.updateLanguage(created.data.id, {
        flagAssetId: 'generic',
      });
      expect(updated.ok).toBe(true);
      expect(academicCatalogReader.resolveCourseVisual('Coreano').id).toBe('generic');
      expect(academicCatalogReader.resolveCourseVisual('Coreano').imageUri).toBe(
        GENERIC_LANGUAGE_VISUAL_URI
      );
    }
  });

  it('[P0A5-03] Catálogo institucional de carreras (ADMIN): conserva 6 programas base, valida duplicidad por unidad, edita, inactiva y persiste tras F5', () => {
    // 6 carreras base existentes sin inventar programas oficiales
    expect(careerCatalogService.getActiveInternalCareers().length).toBe(6);

    expect(
      authService.login('admin.celex@ipn.mx', adminSecret, { portalContext: 'administrativo' }).success
    ).toBe(true);

    // Alta de nueva carrera
    const created = careerCatalogService.createCareer({
      clave: 'ICD',
      nombre: 'Ingeniería en Ciencia de Datos',
      tipoPrograma: 'Ingeniería',
      unidadAcademica: 'UPIICSA',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Bloquea clave duplicada en la misma unidad académica
    expect(
      careerCatalogService.createCareer({
        clave: 'icd',
        nombre: 'Otro Programa Distinto',
        tipoPrograma: 'Ingeniería',
        unidadAcademica: 'UPIICSA',
      }).ok
    ).toBe(false);

    // Bloquea nombre duplicado (insensible a acentos/mayúsculas) en la misma unidad académica
    expect(
      careerCatalogService.createCareer({
        clave: 'ICD2',
        nombre: 'ingenieria en ciencia de datos',
        tipoPrograma: 'Ingeniería',
        unidadAcademica: 'upiicsa',
      }).ok
    ).toBe(false);

    // Edición preserva identificador interno inmutable
    const edited = careerCatalogService.updateCareer(created.data.id, {
      clave: 'ICD',
      nombre: 'Ingeniería en Ciencia de Datos (Plan 2026)',
      tipoPrograma: 'Ingeniería',
      unidadAcademica: 'UPIICSA',
    });
    expect(edited.ok).toBe(true);
    if (edited.ok) {
      expect(edited.data.id).toBe(created.data.id);
    }

    // Persistencia en localStorage (sobrevive F5)
    const rawStorage = localStorage.getItem(CAREERS_STORAGE_KEY) || '';
    expect(rawStorage).toContain('Ingeniería en Ciencia de Datos (Plan 2026)');

    // Bitácora registra alta y edición
    const eventsRes = careerCatalogService.listCareerCatalogEvents(20);
    expect(eventsRes.ok).toBe(true);
    if (eventsRes.ok) {
      const actions = eventsRes.data.map((e) => e.accion);
      expect(actions).toContain('CATALOG_CAREER_CREATED');
      expect(actions).toContain('CATALOG_CAREER_UPDATED');
    }

    // Render UI de Catálogos institucionales para ADMIN
    const catalogHtml = renderToStaticMarkup(
      React.createElement(CoordinationInstitutionalCatalogsView, {
        session: authService.getSession(),
        version: 1,
        onSuccess: () => {},
        onError: () => {},
      })
    );
    expect(catalogHtml).toContain('Catálogos institucionales');
    expect(catalogHtml).toContain('Carreras y programas académicos');
    expect(catalogHtml).toContain('Ingeniería en Ciencia de Datos (Plan 2026)');
  });

  it('[P0A5-04] Integra carreras activas en registro Alumno IPN, conserva carrera histórica al inactivar y restringe gestión a ADMIN', () => {
    expect(
      authService.login('admin.celex@ipn.mx', adminSecret, { portalContext: 'administrativo' }).success
    ).toBe(true);

    const created = careerCatalogService.createCareer({
      clave: 'IFIN',
      nombre: 'Licenciatura en Ingeniería Financiera',
      tipoPrograma: 'Licenciatura',
      unidadAcademica: 'UPIICSA',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Aparece automáticamente entre las carreras activas para registro de Alumno IPN
    expect(
      careerCatalogService
        .getActiveInternalCareers()
        .some((c) => c.nombre === 'Licenciatura en Ingeniería Financiera')
    ).toBe(true);

    // Registrar un Alumno IPN con la nueva carrera
    authService.logout('MANUAL');
    const regRes = authService.registerStudent({
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026778899',
      rfc: 'FINA020405XY7',
      nombreCompleto: 'Alumno Carrera Nueva',
      correo: 'alumno.fin@ipn.mx',
      telefono: '5512349876',
      carrera: 'Licenciatura en Ingeniería Financiera',
      semestre: 3,
      turno: 'Matutino',
      password: 'AlumnoFin#2026!',
      confirmPassword: 'AlumnoFin#2026!',
    });
    expect(regRes.success).toBe(true);
    expect(regRes.student?.carrera).toBe('Licenciatura en Ingeniería Financiera');
    const registeredStudentId = regRes.student!.id;

    // Inactivar carrera como ADMIN
    authService.logout('MANUAL');
    expect(
      authService.login('admin.celex@ipn.mx', adminSecret, { portalContext: 'administrativo' }).success
    ).toBe(true);
    expect(careerCatalogService.setCareerActive(created.data.id, false).ok).toBe(true);

    // Ya no está disponible para nuevos registros
    expect(
      careerCatalogService
        .getActiveInternalCareers()
        .some((c) => c.nombre === 'Licenciatura en Ingeniería Financiera')
    ).toBe(false);

    // Alumno existente conserva intacta su carrera histórica
    const persistedStudent = dbRepository.getStudentById(registeredStudentId);
    expect(persistedStudent?.carrera).toBe('Licenciatura en Ingeniería Financiera');

    // Al editar alumno existente, el selector conserva su carrera histórica sin perderla
    expect(
      careerCatalogService.getSelectableCareersForEdit(persistedStudent?.carrera, false)
    ).toContain('Licenciatura en Ingeniería Financiera');

    // Aspirante externo conserva su etiqueta independiente
    expect(EXTERNAL_ASPIRANT_CAREER_LABEL).toBe('Público Externo / Otra Institución');

    // Restricción estricta de permisos: solo ADMIN puede gestionar Catálogos institucionales
    expect(canRoleManageInstitutionalCatalogs('ADMIN')).toBe(true);
    expect(canRoleManageInstitutionalCatalogs('COORDINADOR')).toBe(false);
    expect(canRoleManageInstitutionalCatalogs('ADMINISTRATIVO')).toBe(false);
    expect(canRoleManageInstitutionalCatalogs('DOCENTE')).toBe(false);
    expect(canRoleManageInstitutionalCatalogs('ALUMNO')).toBe(false);

    expect(evaluateRouteAccess(authService.getSession(), 'portales', 'coord/catalogos').allowed).toBe(true);

    authService.logout('MANUAL');
    expect(
      authService.login('udi.celex.upiicsa@ipn.mx', coordSecret, { portalContext: 'coordinacion' }).success
    ).toBe(true);
    expect(evaluateRouteAccess(authService.getSession(), 'portales', 'coord/catalogos').allowed).toBe(false);
    expect(careerCatalogService.listCareers().ok).toBe(false);
    expect(
      careerCatalogService.createCareer({
        clave: 'NOPE',
        nombre: 'Carrera No Autorizada',
        tipoPrograma: 'Licenciatura',
        unidadAcademica: 'UPIICSA',
      }).ok
    ).toBe(false);

    authService.logout('MANUAL');
    expect(
      authService.login('ventanilla.celex@ipn.mx', ventSecret, { portalContext: 'administrativo' }).success
    ).toBe(true);
    expect(evaluateRouteAccess(authService.getSession(), 'portales', 'coord/catalogos').allowed).toBe(false);
    expect(careerCatalogService.listCareers().ok).toBe(false);
  });
});
