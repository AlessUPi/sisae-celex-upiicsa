// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS P0 TRAMO A.4 — DIFERENCIACIÓN VISUAL ADMIN VS COORDINADOR
// ============================================================================

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import { authService } from '../../layer2_business/authService';
import { coordinationService } from '../../layer2_business/coordinationService';
import { userManagementService } from '../../layer2_business/userManagementService';
import { dbRepository } from '../../layer3_data/dbRepository';
import { languageCatalogRepository } from '../../layer3_data/languageCatalogRepository';
import {
  CoordinationHomeView,
  CoordinationProfileView,
} from '../../layer1_presentation/components/coordination/CoordinationHomeAndProfileViews';
import {
  CoordinationNotificationsView,
  CoordinationSupportView,
} from '../../layer1_presentation/components/coordination/CoordinationNotificationsAndSupportViews';
import { UnifiedPortalsView } from '../../layer1_presentation/pages/UnifiedPortalsView';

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

describe('P0 Tramo A.4 — Diferenciación visual e identidad institucional ADMIN vs COORDINADOR', () => {
  const adminSecret = 'AdminVis#2026A!';
  const coordSecret = 'CoordVis#2026B!';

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
  });

  afterEach(() => {
    authService.logout('MANUAL');
    setAuthConfigInputOverrideForTests(null);
    vi.restoreAllMocks();
  });

  it('[P0A4-01] Panel principal diferencia encabezados, descripciones y accesos rápidos (Gestión de usuarios solo para ADMIN)', () => {
    expect(
      authService.login('admin.celex@ipn.mx', adminSecret, { portalContext: 'administrativo' }).success
    ).toBe(true);
    const dashRes = coordinationService.getDashboard();
    expect(dashRes.ok).toBe(true);
    if (!dashRes.ok) return;

    // 1. Render como ADMIN
    const adminHomeHtml = renderToStaticMarkup(
      React.createElement(CoordinationHomeView, {
        dashboard: dashRes.data,
        unreadNotifications: 0,
        userRole: 'ADMIN',
        onNavigate: () => {},
      })
    );
    expect(adminHomeHtml).toContain('Panel de Administración SISAE CELEX');
    expect(adminHomeHtml).toContain('Accesos rápidos de administración');
    expect(adminHomeHtml).toContain('Gestión de usuarios');
    expect(adminHomeHtml).toContain('Docentes activos');
    expect(adminHomeHtml).not.toContain('Panel de Coordinación CELEX');
    expect(adminHomeHtml).not.toContain('Accesos rápidos de coordinación');

    // 2. Render como COORDINADOR
    const coordHomeHtml = renderToStaticMarkup(
      React.createElement(CoordinationHomeView, {
        dashboard: dashRes.data,
        unreadNotifications: 0,
        userRole: 'COORDINADOR',
        onNavigate: () => {},
      })
    );
    expect(coordHomeHtml).toContain('Panel de Coordinación CELEX');
    expect(coordHomeHtml).toContain('Accesos rápidos de coordinación');
    expect(coordHomeHtml).toContain('Docentes activos');
    expect(coordHomeHtml).not.toContain('Panel de Administración SISAE CELEX');
    expect(coordHomeHtml).not.toContain('Gestión de usuarios');
  });

  it('[P0A4-02] Mi perfil muestra datos propios de ADMIN (sin heredar defaults de coordinador) y preserva el perfil de COORDINADOR', () => {
    // 1. ADMIN sin cargo ni área configurados -> debe mostrar "No registrado", jamás datos de coordinador
    const adminLogin = authService.login('admin.celex@ipn.mx', adminSecret, {
      portalContext: 'administrativo',
    });
    expect(adminLogin.success).toBe(true);
    const adminId = adminLogin.session!.user!.id;

    const adminProfEmpty = coordinationService.getProfile();
    expect(adminProfEmpty.ok).toBe(true);
    if (!adminProfEmpty.ok) return;

    expect(adminProfEmpty.data.rol).toBe('ADMIN');
    expect(adminProfEmpty.data.cargo).toBe('No registrado');
    expect(adminProfEmpty.data.area).toBe('No registrado');
    expect(adminProfEmpty.data.cargo).not.toContain('Coordinador');
    expect(adminProfEmpty.data.area).not.toContain('UDI');

    const adminEmptyHtml = renderToStaticMarkup(
      React.createElement(CoordinationProfileView, {
        profile: adminProfEmpty.data,
        onSaved: () => {},
        onError: () => {},
      })
    );
    expect(adminEmptyHtml).toContain('Mi perfil de administrador');
    expect(adminEmptyHtml).toContain('Cargo institucional');
    expect(adminEmptyHtml).toContain('Área responsable');
    expect(adminEmptyHtml).toContain('No registrado');
    expect(adminEmptyHtml).toContain('Correo administrativo');
    expect(adminEmptyHtml).toContain('Horario de atención administrativa');
    expect(adminEmptyHtml).not.toContain('Mi perfil de coordinación');
    expect(adminEmptyHtml).not.toContain('Coordinador General CELEX');
    expect(adminEmptyHtml).not.toContain('Horario de atención en coordinación');

    // 2. ADMIN con cargo y área registrados en su cuenta -> refleja sus propios valores
    const editRes = userManagementService.updateUserAccount(adminId, {
      nombre: 'Ing. Roberto Salazar Vega',
      correo: 'admin.celex@ipn.mx',
      telefono: '5556248800',
      cargo: 'Administrador General del Sistema',
      area: 'Gobernanza y Seguridad TI · CELEX',
    });
    expect(editRes.ok).toBe(true);

    const adminProfConfigured = coordinationService.getProfile();
    expect(adminProfConfigured.ok).toBe(true);
    if (!adminProfConfigured.ok) return;
    expect(adminProfConfigured.data.cargo).toBe('Administrador General del Sistema');
    expect(adminProfConfigured.data.area).toBe('Gobernanza y Seguridad TI · CELEX');
    expect(adminProfConfigured.data.telefono).toBe('5556248800');

    const adminUpdatedContact = coordinationService.updateProfile({
      telefono: '5556248800',
      extension: '70210',
      horarioAtencion: 'Lunes a Viernes 09:00 - 17:00',
    });
    expect(adminUpdatedContact.ok).toBe(true);
    if (adminUpdatedContact.ok) {
      expect(adminUpdatedContact.data.cargo).toBe('Administrador General del Sistema');
      expect(adminUpdatedContact.data.area).toBe('Gobernanza y Seguridad TI · CELEX');
    }

    // 3. COORDINADOR conserva su propio perfil e identidad
    authService.logout('MANUAL');
    expect(
      authService.login('udi.celex.upiicsa@ipn.mx', coordSecret, { portalContext: 'coordinacion' }).success
    ).toBe(true);
    const coordProf = coordinationService.getProfile();
    expect(coordProf.ok).toBe(true);
    if (!coordProf.ok) return;

    expect(coordProf.data.rol).toBe('COORDINADOR');
    expect(coordProf.data.cargo).toBe('Coordinador General CELEX');

    const coordProfHtml = renderToStaticMarkup(
      React.createElement(CoordinationProfileView, {
        profile: coordProf.data,
        onSaved: () => {},
        onError: () => {},
      })
    );
    expect(coordProfHtml).toContain('Mi perfil de coordinación');
    expect(coordProfHtml).toContain('Coordinador General CELEX');
    expect(coordProfHtml).toContain('Horario de atención en coordinación');
    expect(coordProfHtml).not.toContain('Mi perfil de administrador');
  });

  it('[P0A4-03] Navegación visible, encabezados, notificaciones y ayuda se diferencian entre ADMIN y COORDINADOR', () => {
    // 1. UnifiedPortalsView como ADMIN
    const adminLogin = authService.login('admin.celex@ipn.mx', adminSecret, {
      portalContext: 'administrativo',
    });
    expect(adminLogin.success).toBe(true);

    const adminShellHtml = renderToStaticMarkup(
      React.createElement(UnifiedPortalsView, {
        session: adminLogin.session!,
        activities: dbRepository.getActivities(),
        teachers: dbRepository.getTeachers(),
        students: dbRepository.getStudents(),
        enrollments: dbRepository.getEnrollments(),
        announcements: [],
        requests: dbRepository.getRequests(),
        onRefreshData: () => {},
        onOpenPreRegister: () => {},
        onOpenSaes: () => {},
        onLogout: () => {},
        initialCoordTab: 'inicio',
      })
    );
    expect(adminShellHtml).toContain('Administración del sistema');
    expect(adminShellHtml).toContain('Menú de administración');
    expect(adminShellHtml).toContain('Panel de Administración SISAE CELEX');
    expect(adminShellHtml).toContain('Gestión de usuarios');
    expect(adminShellHtml).not.toContain('Portal de coordinación ·');

    // Notificaciones y Ayuda como ADMIN
    const adminNotifHtml = renderToStaticMarkup(
      React.createElement(CoordinationNotificationsView, {
        notifications: [],
        unreadCount: 0,
        userRole: 'ADMIN',
        onRefresh: () => {},
      })
    );
    expect(adminNotifHtml).toContain('Notificaciones del sistema');
    expect(adminNotifHtml).not.toContain('Notificaciones de coordinación');

    const adminSupportHtml = renderToStaticMarkup(
      React.createElement(CoordinationSupportView, { userRole: 'ADMIN' })
    );
    expect(adminSupportHtml).toContain('Ayuda y soporte de administración');
    expect(adminSupportHtml).not.toContain('Ayuda y soporte de coordinación');

    // 2. UnifiedPortalsView como COORDINADOR
    authService.logout('MANUAL');
    const coordLogin = authService.login('udi.celex.upiicsa@ipn.mx', coordSecret, {
      portalContext: 'coordinacion',
    });
    expect(coordLogin.success).toBe(true);

    const coordShellHtml = renderToStaticMarkup(
      React.createElement(UnifiedPortalsView, {
        session: coordLogin.session!,
        activities: dbRepository.getActivities(),
        teachers: dbRepository.getTeachers(),
        students: dbRepository.getStudents(),
        enrollments: dbRepository.getEnrollments(),
        announcements: [],
        requests: dbRepository.getRequests(),
        onRefreshData: () => {},
        onOpenPreRegister: () => {},
        onOpenSaes: () => {},
        onLogout: () => {},
        initialCoordTab: 'inicio',
      })
    );
    expect(coordShellHtml).toContain('Portal de coordinación');
    expect(coordShellHtml).toContain('Menú de coordinación');
    expect(coordShellHtml).toContain('Panel de Coordinación CELEX');
    expect(coordShellHtml).not.toContain('Administración del sistema');
    expect(coordShellHtml).not.toContain('Gestión de usuarios');

    // Navbar diferencia la etiqueta de navegación del rol ADMIN vs COORDINADOR
    const navbarSrc = readFileSync(
      resolve(process.cwd(), 'src/layer1_presentation/components/Navbar.tsx'),
      'utf8'
    );
    expect(navbarSrc).toContain("session.user.rol === 'ADMIN'");
    expect(navbarSrc).toContain('Administración del sistema');
  });
});
