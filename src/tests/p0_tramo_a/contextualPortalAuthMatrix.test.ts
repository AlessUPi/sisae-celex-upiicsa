// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS P0 TRAMO A.3 — AUTENTICACIÓN CONTEXTUAL POR PORTAL (MATRIZ 20 CASOS)
// ============================================================================

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import {
  authService,
  LOCAL_CREDENTIALS_STORAGE_KEY,
  NAV_STORAGE_KEY,
  SESSION_STORAGE_KEY,
} from '../../layer2_business/authService';
import {
  AUTH_PORTAL_CONTEXTS,
  getAuthPortalConfig,
  inferAuthPortalContextFromRoute,
  isRoleAllowedForAuthContext,
  mapPortalCardRoleToAuthContext,
  type AuthPortalContext,
} from '../../layer2_business/portalAuthContext';
import {
  evaluateRouteAccess,
  getDefaultPortalDestinationForRole,
} from '../../layer2_business/routeAuthorizationRules';
import { userManagementService } from '../../layer2_business/userManagementService';
import { dbRepository } from '../../layer3_data/dbRepository';
import { languageCatalogRepository } from '../../layer3_data/languageCatalogRepository';
import { AuthModal } from '../../layer1_presentation/components/AuthModal';
import type { UserRole } from '../../types';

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

describe('P0 Tramo A.3 — Autenticación contextual por portal y validación de roles', () => {
  const credentialsByRole: Record<UserRole, { identifier: string; password: string }> = {
    ALUMNO: { identifier: '2023600123', password: 'AlumnoCtx#2026A!' },
    DOCENTE: { identifier: 'rvanceg@ipn.mx', password: 'DocenteCtx#2026B!' },
    COORDINADOR: { identifier: 'udi.celex.upiicsa@ipn.mx', password: 'CoordCtx#2026C!' },
    ADMINISTRATIVO: { identifier: 'ventanilla.celex@ipn.mx', password: 'VentCtx#2026D!' },
    ADMIN: { identifier: 'admin.celex@ipn.mx', password: 'AdminCtx#2026E!' },
  };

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
        correo: credentialsByRole.ADMIN.identifier,
        password: credentialsByRole.ADMIN.password,
      }).success
    ).toBe(true);

    for (const role of ['ALUMNO', 'DOCENTE', 'COORDINADOR', 'ADMINISTRATIVO'] as const) {
      const { identifier, password } = credentialsByRole[role];
      expect(authService.configureLocalCredential(identifier, password, password).success).toBe(true);
    }
  });

  afterEach(() => {
    authService.logout('MANUAL');
    setAuthConfigInputOverrideForTests(null);
    vi.restoreAllMocks();
  });

  it('[P0A3-01] Matriz completa de 20 combinaciones (5 roles × 4 portales): 5 autorizadas y 15 rechazadas sin fuga de rol ni sesión', () => {
    const roles: readonly UserRole[] = [
      'ALUMNO',
      'DOCENTE',
      'COORDINADOR',
      'ADMINISTRATIVO',
      'ADMIN',
    ];

    const expectedAllowed = new Set([
      'alumno|ALUMNO',
      'docente|DOCENTE',
      'coordinacion|COORDINADOR',
      'administrativo|ADMINISTRATIVO',
      'administrativo|ADMIN',
    ]);

    let authorizedCount = 0;
    let rejectedCount = 0;

    for (const portalContext of AUTH_PORTAL_CONTEXTS) {
      for (const role of roles) {
        authService.logout('MANUAL');
        const key = `${portalContext}|${role}`;
        const shouldAllow = expectedAllowed.has(key);
        const { identifier, password } = credentialsByRole[role];

        expect(isRoleAllowedForAuthContext(role, portalContext)).toBe(shouldAllow);

        const res = authService.login(identifier, password, { portalContext });
        if (shouldAllow) {
          authorizedCount++;
          expect(res.success).toBe(true);
          expect(res.session?.isAuthenticated).toBe(true);
          // El contexto jamás modifica el rol real de la cuenta
          expect(res.session?.user?.rol).toBe(role);
          expect(authService.getSession().user?.rol).toBe(role);

          // Redirección al panel actualmente autorizado (ADMINISTRATIVO -> admin/inicio, ADMIN -> coord/inicio)
          const dest = getDefaultPortalDestinationForRole(role);
          if (role === 'ALUMNO') expect(dest).toEqual({ tab: 'portales', subTab: 'inicio' });
          if (role === 'DOCENTE') expect(dest).toEqual({ tab: 'portales', subTab: 'docente/inicio' });
          if (role === 'COORDINADOR') expect(dest).toEqual({ tab: 'portales', subTab: 'coord/inicio' });
          if (role === 'ADMINISTRATIVO') expect(dest).toEqual({ tab: 'portales', subTab: 'admin/inicio' });
          if (role === 'ADMIN') expect(dest).toEqual({ tab: 'portales', subTab: 'coord/inicio' });
        } else {
          rejectedCount++;
          expect(res.success).toBe(false);
          expect(res.session).toBeUndefined();
          expect(authService.getSession().isAuthenticated).toBe(false);
          expect(localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();

          // Mensaje genérico: no revela el rol real ni la contraseña
          expect(res.message).not.toContain(role);
          expect(res.message).not.toContain(password);
          expect(res.message.toLowerCase()).toContain('credenciales incorrectas');
        }
      }
    }

    expect(authorizedCount + rejectedCount).toBe(20);
    expect(authorizedCount).toBe(5);
    expect(rejectedCount).toBe(15);
  });

  it('[P0A3-02] Renderizado real de AuthModal: selector de 4 portales y Registro nuevo visible exclusivamente en Portal del alumno', () => {
    // 1. Botón general (sin portal inicial) -> selector de los 4 portales
    const selectorHtml = renderToStaticMarkup(
      React.createElement(AuthModal, {
        isOpen: true,
        initialPortalContext: null,
        onClose: () => {},
        onSuccess: () => {},
      })
    );
    expect(selectorHtml).toContain('Seleccionar portal de acceso');
    expect(selectorHtml).toContain('Portal del alumno');
    expect(selectorHtml).toContain('Portal docente');
    expect(selectorHtml).toContain('Portal de coordinación');
    expect(selectorHtml).toContain('Portal administrativo');
    expect(selectorHtml).not.toContain('Registro nuevo');

    // 2. Portal del alumno -> muestra pestaña Iniciar sesión y Registro nuevo
    const alumnoHtml = renderToStaticMarkup(
      React.createElement(AuthModal, {
        isOpen: true,
        initialPortalContext: 'alumno',
        onClose: () => {},
        onSuccess: () => {},
      })
    );
    expect(alumnoHtml).toContain('Portal del alumno');
    expect(alumnoHtml).toContain('Iniciar sesión');
    expect(alumnoHtml).toContain('Registro nuevo');
    expect(alumnoHtml).toContain('Correo electrónico, Boleta IPN o RFC *');
    expect(getAuthPortalConfig('alumno').allowPublicRegistration).toBe(true);

    // 3. Portales de personal -> sin Registro nuevo, con correo institucional y contraseña
    const staffContexts: Array<{ ctx: AuthPortalContext; expectedTitle: string }> = [
      { ctx: 'docente', expectedTitle: 'Portal docente' },
      { ctx: 'coordinacion', expectedTitle: 'Portal de coordinación' },
      { ctx: 'administrativo', expectedTitle: 'Portal administrativo' },
    ];

    for (const { ctx, expectedTitle } of staffContexts) {
      expect(getAuthPortalConfig(ctx).allowPublicRegistration).toBe(false);
      const html = renderToStaticMarkup(
        React.createElement(AuthModal, {
          isOpen: true,
          initialPortalContext: ctx,
          onClose: () => {},
          onSuccess: () => {},
        })
      );
      expect(html).toContain(expectedTitle);
      expect(html).toContain('Correo electrónico institucional *');
      expect(html).toContain('type="email"');
      expect(html).toContain('Contraseña *');
      expect(html).toContain('Iniciar sesión');
      expect(html).not.toContain('Registro nuevo');
      expect(html).not.toContain('Alumno IPN');
      expect(html).not.toContain('Aspirante Externo');
    }
  });

  it('[P0A3-03] Valida contraseñas vacías/incorrectas, cuentas inactivas, persistencia, cierre de sesión, rutas y conservación de datos', () => {
    const initialStudents = dbRepository.getStudents().length;
    const initialTeachers = dbRepository.getTeachers().length;
    const initialCourses = dbRepository.getActivities().length;
    const initialEnrollments = dbRepository.getEnrollments().length;
    const initialLanguages = languageCatalogRepository.getAll().length;

    // Contraseñas vacías e incorrectas rechazadas en todos los portales
    for (const ctx of AUTH_PORTAL_CONTEXTS) {
      const sampleRole: UserRole =
        ctx === 'alumno'
          ? 'ALUMNO'
          : ctx === 'docente'
          ? 'DOCENTE'
          : ctx === 'coordinacion'
          ? 'COORDINADOR'
          : 'ADMINISTRATIVO';
      const { identifier } = credentialsByRole[sampleRole];

      expect(authService.login(identifier, '', { portalContext: ctx }).success).toBe(false);
      expect(authService.login(identifier, '   ', { portalContext: ctx }).success).toBe(false);
      expect(authService.login(identifier, 'ClaveIncorrecta#999', { portalContext: ctx }).success).toBe(false);
      expect(authService.getSession().isAuthenticated).toBe(false);
    }

    // Inactivar cuenta de Coordinador como ADMIN y verificar preservación de mensaje en su portal vs genérico en otro portal
    expect(
      authService.login(credentialsByRole.ADMIN.identifier, credentialsByRole.ADMIN.password, {
        portalContext: 'administrativo',
      }).success
    ).toBe(true);
    expect(userManagementService.setAccountActive('coord-udi-celex-01', false).ok).toBe(true);
    authService.logout('MANUAL');

    // En su portal legítimo (coordinacion): preserva mensaje de cuenta inactiva
    const inactiveOwnPortal = authService.login(
      credentialsByRole.COORDINADOR.identifier,
      credentialsByRole.COORDINADOR.password,
      { portalContext: 'coordinacion' }
    );
    expect(inactiveOwnPortal.success).toBe(false);
    expect(inactiveOwnPortal.message.toLowerCase()).toContain('inactiva');

    // En un portal ajeno (docente): NO filtra que la cuenta exista o esté inactiva
    const inactiveWrongPortal = authService.login(
      credentialsByRole.COORDINADOR.identifier,
      credentialsByRole.COORDINADOR.password,
      { portalContext: 'docente' }
    );
    expect(inactiveWrongPortal.success).toBe(false);
    expect(inactiveWrongPortal.message.toLowerCase()).not.toContain('inactiva');
    expect(inactiveWrongPortal.message.toLowerCase()).toContain('credenciales incorrectas');

    // Persistencia de sesión, rutas privadas y cierre de sesión
    const docOk = authService.login(
      credentialsByRole.DOCENTE.identifier,
      credentialsByRole.DOCENTE.password,
      { portalContext: 'docente' }
    );
    expect(docOk.success).toBe(true);
    expect(localStorage.getItem(SESSION_STORAGE_KEY)).toBeTruthy();
    expect(evaluateRouteAccess(docOk.session!, 'portales', 'docente/inicio').allowed).toBe(true);
    expect(evaluateRouteAccess(docOk.session!, 'portales', 'coord/inicio').allowed).toBe(false);
    expect(evaluateRouteAccess(docOk.session!, 'portales', 'admin/inicio').allowed).toBe(false);

    authService.logout('MANUAL');
    expect(authService.getSession().isAuthenticated).toBe(false);
    expect(localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(NAV_STORAGE_KEY)).toBeNull();
    expect(evaluateRouteAccess(authService.getSession(), 'portales', 'docente/inicio').allowed).toBe(false);

    // Conservación intacta de credenciales, usuarios y datos académicos
    expect(localStorage.getItem(LOCAL_CREDENTIALS_STORAGE_KEY)).toBeTruthy();
    expect(dbRepository.getStudents().length).toBe(initialStudents);
    expect(dbRepository.getTeachers().length).toBe(initialTeachers);
    expect(dbRepository.getActivities().length).toBe(initialCourses);
    expect(dbRepository.getEnrollments().length).toBe(initialEnrollments);
    expect(languageCatalogRepository.getAll().length).toBe(initialLanguages);
  });

  it('[P0A3-04] Verifica mapeo de portales, rutas y cableado del botón general Iniciar sesión sin eludir contexto', () => {
    expect(mapPortalCardRoleToAuthContext('ALUMNO')).toBe('alumno');
    expect(mapPortalCardRoleToAuthContext('DOCENTE')).toBe('docente');
    expect(mapPortalCardRoleToAuthContext('COORDINADOR')).toBe('coordinacion');
    expect(mapPortalCardRoleToAuthContext('ADMINISTRATIVO')).toBe('administrativo');

    expect(inferAuthPortalContextFromRoute('saes')).toBe('alumno');
    expect(inferAuthPortalContextFromRoute('portales', 'docente/inicio')).toBe('docente');
    expect(inferAuthPortalContextFromRoute('portales', 'coord/inicio')).toBe('coordinacion');
    expect(inferAuthPortalContextFromRoute('portales', 'admin/inicio')).toBe('administrativo');
    expect(inferAuthPortalContextFromRoute('portales')).toBeNull();

    const root = resolve(process.cwd(), 'src');
    const appSrc = readFileSync(resolve(root, 'App.tsx'), 'utf8');
    const portalsSrc = readFileSync(
      resolve(root, 'layer1_presentation/components/PortalsSection.tsx'),
      'utf8'
    );
    const authModalSrc = readFileSync(
      resolve(root, 'layer1_presentation/components/AuthModal.tsx'),
      'utf8'
    );

    expect(appSrc).toContain('openAuthModal(null)');
    expect(appSrc).toContain('initialPortalContext={authModalContext}');
    expect(portalsSrc).toContain('mapPortalCardRoleToAuthContext');
    expect(authModalSrc).toContain('portalContext: selectedPortal');
    expect(authModalSrc).toContain('no existe envío automático de correos de recuperación');
    expect(authModalSrc).not.toContain('quickDemoLogin');
  });
});
