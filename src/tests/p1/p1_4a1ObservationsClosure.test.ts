// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// PRUEBAS AUTOMATIZADAS — FASE P1.4A.1: CIERRE DE OBSERVACIONES
// (OBS-P1.4A-01, OBS-P1.4A-02, OBS-P1.4A-03 Y OBS-P1.4A-04)
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AcademicLanguage, CelexCourse } from '../../types';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import {
  setAuthConfigInputOverrideForTests,
  setAuthModeOverrideForTests,
} from '../../layer2_business/authModeConfig';
import { RemoteAcademicRepository } from '../../layer3_data/remoteAcademicRepository';
import { HeroBanner } from '../../layer1_presentation/components/HeroBanner';
import { HomePage } from '../../layer1_presentation/pages/HomePage';
import { ActivityCard } from '../../layer1_presentation/components/ActivityCard';
import { ActivityDetailModal } from '../../layer1_presentation/components/ActivityDetailModal';
import { WeeklyScheduleView } from '../../layer1_presentation/components/WeeklyScheduleView';
import { AnnouncementsSection } from '../../layer1_presentation/components/AnnouncementsSection';

const REMOTE_CONFIG: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'https://ggfososkxgadtzomitxb.supabase.co',
  rawSupabaseKey: 'sb_publishable_p1_4a1_closure_test_001',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'development',
  nodeEnv: 'development',
  hostname: '127.0.0.1',
};

const SAMPLE_LANGUAGES: AcademicLanguage[] = [
  {
    id: 'lang-en',
    nombre: 'Inglés',
    codigo: 'EN',
    descripcion: 'Inglés CELEX',
    flagAssetId: 'gb',
    activo: true,
    fechaCreacion: '2026-01-01T00:00:00Z',
    fechaActualizacion: '2026-01-01T00:00:00Z',
  },
  {
    id: 'lang-chi',
    nombre: 'Chino mandarín',
    codigo: 'CHI',
    descripcion: 'Chino mandarín HSK',
    flagAssetId: 'cn',
    activo: true,
    fechaCreacion: '2026-12-06T00:00:00Z',
    fechaActualizacion: '2026-12-06T00:00:00Z',
  },
  {
    id: 'lang-kor',
    nombre: 'Coreano',
    codigo: 'KOR',
    descripcion: 'Idioma nuevo dinámico',
    flagAssetId: 'kr',
    activo: true,
    fechaCreacion: '2026-12-06T00:00:00Z',
    fechaActualizacion: '2026-12-06T00:00:00Z',
  },
  {
    id: 'lang-rus-off',
    nombre: 'Ruso',
    codigo: 'RUS',
    descripcion: 'Inactivo',
    flagAssetId: 'ru',
    activo: false,
    fechaCreacion: '2026-01-01T00:00:00Z',
    fechaActualizacion: '2026-01-01T00:00:00Z',
  },
];

const MULTI_PERIOD_COURSES: CelexCourse[] = [
  {
    id: 'celex-ing-01',
    nombre: 'Inglés Básico 1 (Regular)',
    idioma: 'Inglés',
    categoria: 'Inglés',
    nivel: 'Básico',
    subnivel: 'B1',
    codigoGrupo: 'B1',
    modalidad: 'Regular',
    profesorId: 'prof-02',
    profesorNombre: 'Lic. Brenda Morales Estrada',
    cupoMaximo: 25,
    cupoOcupado: 21,
    salonOEspacio: 'Edificio CELEX - Aula 101',
    dias: ['Lunes', 'Martes', 'Miércoles', 'Jueves'],
    horaInicio: '07:00',
    horaFin: '09:00',
    turno: 'Matutino',
    creditosElectiva: 3,
    costoInterno: 850,
    costoExterno: 1450,
    descripcion: 'Curso base 2026-2.',
    requisitos: 'Comprobante de pago',
    imagenUrl: '',
    activa: true,
    semestrePeriodo: '2026-2',
  },
  {
    id: 'cur-chi-b1-01-20271',
    nombre: 'Chino mandarín Básico 1',
    idioma: 'Chino mandarín',
    categoria: 'Chino mandarín',
    nivel: 'Básico',
    subnivel: 'CHI-B1-01',
    codigoGrupo: 'CHI-B1-01',
    modalidad: 'Regular',
    profesorId: 'prof-01',
    profesorNombre: 'Robert Vance Gallagher',
    cupoMaximo: 30,
    cupoOcupado: 0,
    salonOEspacio: 'Culturales C06',
    dias: ['Lunes', 'Miércoles'],
    horaInicio: '10:00',
    horaFin: '12:00',
    turno: 'Matutino',
    creditosElectiva: 3,
    costoInterno: 850,
    costoExterno: 1450,
    descripcion: 'Chino mandarín inicial HSK 1.',
    requisitos: 'Ninguno',
    imagenUrl: '',
    activa: true,
    semestrePeriodo: '2027-1',
  },
];

describe('Fase P1.4A.1 — Cierre de observaciones OBS-P1.4A-01 a OBS-P1.4A-04', () => {
  beforeEach(() => {
    setAuthModeOverrideForTests(null);
    setAuthConfigInputOverrideForTests(REMOTE_CONFIG);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setAuthConfigInputOverrideForTests(null);
    setAuthModeOverrideForTests(null);
  });

  it('[OBS-P1.4A-01] Oferta de idiomas en HeroBanner consume catálogo remoto dinámico, incluye Chino mandarín y nuevos idiomas, excluye inactivos y no hace fallback local', () => {
    const html = renderToStaticMarkup(
      React.createElement(HeroBanner, {
        onExploreClick: () => {},
        onOpenPreRegister: () => {},
        remoteActiveLanguages: SAMPLE_LANGUAGES,
        isRemoteMode: true,
        languagesLoading: false,
        languagesError: null,
      })
    );

    expect(html).toContain('hero-languages-grid');
    expect(html).toContain('hero-language-item-CHI');
    expect(html).toContain('Chino mandarín');
    expect(html).toContain('Bandera de Chino mandarín');
    expect(html).toContain('hero-language-item-KOR');
    expect(html).toContain('Coreano');
    // Idioma inactivo excluido
    expect(html).not.toContain('hero-language-item-RUS');
    expect(html).not.toContain('Ruso');
    // No recurre al catálogo demostrativo local (Japonés/Portugués no están en SAMPLE_LANGUAGES)
    expect(html).not.toContain('Japonés');
    expect(html).not.toContain('Portugués');

    // Estado de carga diferenciado
    const loadingHtml = renderToStaticMarkup(
      React.createElement(HeroBanner, {
        onExploreClick: () => {},
        onOpenPreRegister: () => {},
        remoteActiveLanguages: [],
        isRemoteMode: true,
        languagesLoading: true,
        languagesError: null,
      })
    );
    expect(loadingHtml).toContain('hero-languages-loading');
    expect(loadingHtml).not.toContain('Japonés');

    // Estado de error diferenciado sin fallback a datos demostrativos
    const errorHtml = renderToStaticMarkup(
      React.createElement(HeroBanner, {
        onExploreClick: () => {},
        onOpenPreRegister: () => {},
        remoteActiveLanguages: [],
        isRemoteMode: true,
        languagesLoading: false,
        languagesError: 'Fallo de red simulado',
        onRetryLanguages: () => {},
      })
    );
    expect(errorHtml).toContain('hero-languages-error');
    expect(errorHtml).toContain('Fallo de red simulado');
    expect(errorHtml).toContain('Reintentar');
    expect(errorHtml).not.toContain('Inglés');
  });

  it('[OBS-P1.4A-02] Periodos académicos dinámicos: encabezado neutral con múltiples periodos, filtro dinámico y periodo visible por grupo', () => {
    const activeLangs = SAMPLE_LANGUAGES.filter((l) => l.activo);

    // Múltiples periodos (2026-2 y 2027-1): encabezado neutral + resumen + filtro dinámico + ambos grupos visibles
    const multiHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activities: MULTI_PERIOD_COURSES,
        announcements: [],
        totalRequests: 0,
        onViewActivityDetails: () => {},
        onEnrollDirectly: () => {},
        onOpenPreRegister: () => {},
        enrolledActivityIds: [],
        remoteActiveLanguages: activeLangs,
        isRemoteMode: true,
        remoteOfferLoading: false,
        remoteOfferError: null,
      })
    );
    expect(multiHtml).toContain('home-offer-period-badge');
    expect(multiHtml).toContain('Oferta Académica CELEX');
    expect(multiHtml).not.toContain('Oferta Académica Semestre 2026-2');
    expect(multiHtml).toContain('Periodos disponibles: 2026-2, 2027-1');
    expect(multiHtml).toContain('home-period-filter');
    expect(multiHtml).toContain('Periodo 2026-2');
    expect(multiHtml).toContain('Periodo 2027-1');
    expect(multiHtml).toContain('CHI-B1-01');
    expect(multiHtml).toContain('Inglés Básico 1 (Regular)');
    expect(multiHtml).toContain('hero-language-item-CHI');

    // Un solo periodo (2027-1): muestra ese periodo y omite selector redundante
    const singleHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activities: [MULTI_PERIOD_COURSES[1]],
        announcements: [],
        totalRequests: 0,
        onViewActivityDetails: () => {},
        onEnrollDirectly: () => {},
        onOpenPreRegister: () => {},
        enrolledActivityIds: [],
        remoteActiveLanguages: activeLangs,
        isRemoteMode: true,
      })
    );
    expect(singleHtml).toContain('Oferta Académica · Periodo 2027-1');
    expect(singleHtml).not.toContain('home-period-filter');

    // ActivityCard y ActivityDetailModal muestran el periodo real de cada grupo (2027-1)
    const cardHtml = renderToStaticMarkup(
      React.createElement(ActivityCard, {
        activity: MULTI_PERIOD_COURSES[1],
        onViewDetails: () => {},
        languagesCatalog: activeLangs,
        isRemoteMode: true,
      })
    );
    expect(cardHtml).toContain('card-period-label');
    expect(cardHtml).toContain('Periodo 2027-1');

    const modalHtml = renderToStaticMarkup(
      React.createElement(ActivityDetailModal, {
        activity: MULTI_PERIOD_COURSES[1],
        isEnrolled: false,
        onClose: () => {},
        onStartPreRegister: () => {},
        languagesCatalog: activeLangs,
        isRemoteMode: true,
      })
    );
    expect(modalHtml).toContain('modal-period-badge');
    expect(modalHtml).toContain('Periodo 2027-1');
    expect(modalHtml).toContain('CELEX UPIICSA 2027-1');
    expect(modalHtml).not.toContain('CELEX UPIICSA 2026-2');

    // WeeklyScheduleView muestra filtro dinámico de periodos cuando hay varios
    const schedHtml = renderToStaticMarkup(
      React.createElement(WeeklyScheduleView, {
        activities: MULTI_PERIOD_COURSES,
        remoteActiveLanguages: activeLangs,
        isRemoteMode: true,
      })
    );
    expect(schedHtml).toContain('schedule-period-filter');
    expect(schedHtml).toContain('Periodo 2027-1');
  });

  it('[OBS-P1.4A-03] Cartelera de convocatorias diferencia ausencia de registros, carga y error sin generar avisos ficticios', async () => {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(AnnouncementsSection, {
        announcements: [],
        loading: false,
        error: null,
        isRemoteMode: true,
      })
    );
    expect(emptyHtml).toContain('announcements-empty');
    expect(emptyHtml).toContain('Por el momento no hay convocatorias o comunicados disponibles');
    // Conserva los 5 botones de filtro existentes
    for (const label of ['TODOS', 'URGENTE', 'CONVOCATORIA', 'EVENTO', 'GENERAL']) {
      expect(emptyHtml).toContain(label);
    }

    const loadingHtml = renderToStaticMarkup(
      React.createElement(AnnouncementsSection, {
        announcements: [],
        loading: true,
        error: null,
        isRemoteMode: true,
      })
    );
    expect(loadingHtml).toContain('announcements-loading');
    expect(loadingHtml).not.toContain('announcements-empty');

    const errorHtml = renderToStaticMarkup(
      React.createElement(AnnouncementsSection, {
        announcements: [],
        loading: false,
        error: 'Tiempo de espera agotado',
        onRetry: () => {},
        isRemoteMode: true,
      })
    );
    expect(errorHtml).toContain('announcements-error');
    expect(errorHtml).toContain('Tiempo de espera agotado');
    expect(errorHtml).toContain('Reintentar conexión');

    // Consulta pública remota a public.anuncios_celex devuelve [] limpiamente cuando no hay anuncios
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      expect(url).toContain('/rest/v1/anuncios_celex');
      expect(url).toContain('activo=eq.true');
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const repo = new RemoteAcademicRepository({
      publicFetchOverride: mockFetch as unknown as typeof fetch,
    });
    const annRes = await repo.listPublicAnnouncements();
    expect(annRes.ok).toBe(true);
    if (annRes.ok) {
      expect(annRes.data).toEqual([]);
    }
  });

  it('[OBS-P1.4A-04] Bitácoras remotas de grupos, idiomas, carreras y usuarios aplican espaciado estructurado, ajuste de textos y scroll móvil', () => {
    const rootDir = process.cwd();
    const css = fs.readFileSync(path.resolve(rootDir, 'src/index.css'), 'utf8');
    expect(css).toContain('.audit-log-scroll');
    expect(css).toContain('.audit-log-table');
    expect(css).toContain('.audit-col-date');
    expect(css).toContain('.audit-col-action');
    expect(css).toContain('.audit-col-actor');
    expect(css).toContain('.audit-col-detail');
    expect(css).toContain('overflow-wrap: anywhere');

    const auditViews = [
      'src/layer1_presentation/components/coordination/RemoteCoordinationAcademicViews.tsx',
      'src/layer1_presentation/components/coordination/RemoteLanguagesCatalogView.tsx',
      'src/layer1_presentation/components/coordination/RemoteCareersCatalogView.tsx',
      'src/layer1_presentation/components/coordination/RemoteUserManagementView.tsx',
    ];
    for (const rel of auditViews) {
      const src = fs.readFileSync(path.resolve(rootDir, rel), 'utf8');
      expect(src).toContain('audit-log-scroll');
      expect(src).toContain('audit-log-table');
      expect(src).toContain('audit-col-date');
      expect(src).toContain('audit-col-action');
      expect(src).toContain('audit-col-actor');
      expect(src).toContain('audit-col-detail');
      expect(src).toContain('audit-actor-primary');
      expect(src).toContain('audit-actor-role');
    }
  });
});
