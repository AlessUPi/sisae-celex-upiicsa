// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS P0 TRAMO A — ELIMINACIÓN DE ATAJOS, CREDENCIALES INDIVIDUALES Y RUTAS
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import {
  authService,
  DEFAULT_INACTIVITY_TIMEOUT_MS,
  DEFAULT_WARNING_THRESHOLD_MS,
  LOCAL_CREDENTIALS_STORAGE_KEY,
  NAV_STORAGE_KEY,
  SESSION_STORAGE_KEY,
  validateNewLocalPassword,
} from '../../layer2_business/authService';
import {
  canRoleAccessPortalCard,
  evaluateRouteAccess,
  getDefaultPortalDestinationForRole,
  resolvePortalRoleFromSession,
} from '../../layer2_business/routeAuthorizationRules';
import { dbRepository } from '../../layer3_data/dbRepository';
import { languageCatalogRepository } from '../../layer3_data/languageCatalogRepository';
import type { AuthSession } from '../../types';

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

describe('P0 Tramo A — Credenciales individuales, eliminación de atajos y protección de rutas', () => {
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
  });

  afterEach(() => {
    authService.logout('MANUAL');
    setAuthConfigInputOverrideForTests(null);
    vi.restoreAllMocks();
  });

  it('[P0A-01] Deshabilita quickDemoLogin para todos los roles y bloquea detectRoleFromIdentifier', () => {
    const roles = [
      'ALUMNO_INTERNO',
      'ALUMNO_EXTERNO',
      'ALUMNO_AVILA',
      'ALUMNO',
      'DOCENTE',
      'DOCENTE_VANCE',
      'DOCENTE_WEBER',
      'ADMINISTRATIVO',
      'COORDINADOR',
      'ADMIN',
    ] as const;

    for (const role of roles) {
      const res = authService.quickDemoLogin(role);
      expect(res.success).toBe(false);
      expect(authService.getSession().isAuthenticated).toBe(false);
    }

    // Enumeración previa deshabilitada
    expect(authService.detectRoleFromIdentifier('coordinador')).toBeNull();
    expect(authService.detectRoleFromIdentifier('ventanilla.celex@ipn.mx')).toBeNull();
    expect(authService.detectRoleFromIdentifier('rvanceg@ipn.mx')).toBeNull();
    expect(authService.detectRoleFromIdentifier('2023600123')).toBeNull();
  });

  it('[P0A-02] Valida contraseñas estrictamente: rechaza vacías, cortas, comunes, sin confirmación y compartidas; almacena solo hash con sal', () => {
    expect(validateNewLocalPassword('').valid).toBe(false);
    expect(validateNewLocalPassword('   ').valid).toBe(false);
    expect(validateNewLocalPassword('Ab12345').valid).toBe(false);
    expect(validateNewLocalPassword('admin123').valid).toBe(false);
    expect(validateNewLocalPassword('docente123').valid).toBe(false);
    expect(validateNewLocalPassword('ventanilla123').valid).toBe(false);
    expect(validateNewLocalPassword('12345678').valid).toBe(false);
    expect(validateNewLocalPassword('Password').valid).toBe(false);
    expect(validateNewLocalPassword('ClaveSegura!2026', 'OtraClave!2026').valid).toBe(false);
    expect(validateNewLocalPassword('ClaveSegura!2026', 'ClaveSegura!2026').valid).toBe(true);

    // Rechaza inicio de sesión con contraseña vacía o cuenta sin contraseña individual configurada
    expect(authService.login('coordinador', '').success).toBe(false);
    expect(authService.login('coordinador', '   ').success).toBe(false);
    expect(authService.login('2023600123').success).toBe(false);
    expect(authService.login('2023600123', '').success).toBe(false);
    expect(authService.login('coordinador', 'admin123').success).toBe(false);
    expect(authService.login('rvanceg@ipn.mx', 'docente123').success).toBe(false);
    expect(authService.login('ventanilla.celex@ipn.mx', 'ventanilla123').success).toBe(false);

    // Configurar contraseñas individuales por cuenta (impide contraseñas compartidas)
    const coordSecret = 'Coord#Individual91';
    const adminSecret = 'Ventanilla#Unica82';
    const docSecret = 'Docente#Vance73!';
    const aluIntSecret = 'AlumnoIPN#Daniel64';
    const aluExtSecret = 'Externo#Fernanda55';

    expect(authService.configureLocalCredential('coordinador', coordSecret, coordSecret).success).toBe(true);
    // Rechazar reutilización de la misma contraseña en otra cuenta
    expect(
      authService.configureLocalCredential('ventanilla.celex@ipn.mx', coordSecret, coordSecret).success
    ).toBe(false);

    expect(
      authService.configureLocalCredential('ventanilla.celex@ipn.mx', adminSecret, adminSecret).success
    ).toBe(true);
    expect(authService.configureLocalCredential('rvanceg@ipn.mx', docSecret, docSecret).success).toBe(true);
    expect(authService.configureLocalCredential('2023600123', aluIntSecret, aluIntSecret).success).toBe(true);
    expect(authService.configureLocalCredential('ROAA980512RB1', aluExtSecret, aluExtSecret).success).toBe(true);

    // Nunca se almacenan contraseñas en texto plano en localStorage
    const rawCredentials = localStorage.getItem(LOCAL_CREDENTIALS_STORAGE_KEY) || '';
    for (const secret of [coordSecret, adminSecret, docSecret, aluIntSecret, aluExtSecret]) {
      expect(rawCredentials).not.toContain(secret);
    }

    // Acceso verificado a los cuatro portales con credenciales individuales y rechazo ante contraseña errónea
    expect(authService.login('coordinador', 'Incorrecta#999').success).toBe(false);
    expect(authService.login('coordinador', coordSecret).session?.user?.rol).toBe('COORDINADOR');
    authService.logout('MANUAL');

    expect(authService.login('ventanilla.celex@ipn.mx', adminSecret).session?.user?.rol).toBe('ADMINISTRATIVO');
    authService.logout('MANUAL');

    expect(authService.login('rvanceg@ipn.mx', docSecret).session?.user?.rol).toBe('DOCENTE');
    authService.logout('MANUAL');

    expect(authService.login('2023600123', 'Incorrecta#999').success).toBe(false);
    expect(authService.login('2023600123', aluIntSecret).session?.user?.rol).toBe('ALUMNO');
    authService.logout('MANUAL');

    expect(authService.login('ROAA980512RB1', aluExtSecret).session?.user?.rol).toBe('ALUMNO');

    // Nunca exponer contraseñas en sesión ni bitácora
    const serializedSession = localStorage.getItem(SESSION_STORAGE_KEY) || '';
    const serializedAudit = JSON.stringify(dbRepository.getAuditLogs());
    for (const secret of [coordSecret, adminSecret, docSecret, aluIntSecret, aluExtSecret]) {
      expect(serializedSession).not.toContain(secret);
      expect(serializedAudit).not.toContain(secret);
    }
  });

  it('[P0A-03] Autorregistro de alumno interno y externo exige contraseña segura + confirmación, asigna rol ALUMNO y no guarda texto plano', () => {
    // Falla por confirmación no coincidente
    const mismatch = authService.registerStudent({
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026991111',
      rfc: 'PRUA010203AB1',
      nombreCompleto: 'Alumno Registro Uno',
      correo: 'reg.uno@alumno.ipn.mx',
      telefono: '5511223344',
      carrera: 'Ingeniería en Informática',
      semestre: 4,
      turno: 'Matutino',
      password: 'MiClaveUnica#2026',
      confirmPassword: 'OtraClave#2026',
    });
    expect(mismatch.success).toBe(false);

    // Registro válido alumno interno
    const regIntSecret = 'Interno#Seguro2026!';
    const okInt = authService.registerStudent({
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026991111',
      rfc: 'PRUA010203AB1',
      nombreCompleto: 'Alumno Registro Uno',
      correo: 'reg.uno@alumno.ipn.mx',
      telefono: '5511223344',
      carrera: 'Ingeniería en Informática',
      semestre: 4,
      turno: 'Matutino',
      password: regIntSecret,
      confirmPassword: regIntSecret,
    });
    expect(okInt.success).toBe(true);
    expect(authService.getSession().user?.rol).toBe('ALUMNO');
    expect(JSON.stringify(okInt.student)).not.toContain(regIntSecret);
    authService.logout('MANUAL');

    // Puede iniciar sesión después con su contraseña individual y falla con otra
    expect(authService.login('2026991111', 'WrongPass#2026').success).toBe(false);
    expect(authService.login('2026991111', regIntSecret).success).toBe(true);
    authService.logout('MANUAL');

    // Registro válido alumno externo
    const regExtSecret = 'Externo#Seguro2026!';
    const okExt = authService.registerStudent({
      tipoAspirante: 'EXTERNO',
      rfc: 'EXTA020304CD2',
      nombreCompleto: 'Aspirante Externa Dos',
      correo: 'ext.dos@ejemplo.mx',
      telefono: '5522334455',
      carrera: 'Público Externo / Otra Institución',
      semestre: null,
      turno: 'No aplica',
      password: regExtSecret,
      confirmPassword: regExtSecret,
    });
    expect(okExt.success).toBe(true);
    expect(authService.getSession().user?.rol).toBe('ALUMNO');
    expect(authService.getSession().user?.tipoAspirante).toBe('EXTERNO');
    expect(JSON.stringify(okExt.student)).not.toContain(regExtSecret);
  });

  it('[P0A-04] Protección centralizada de rutas rechaza privadas sin sesión y bloquea accesos cruzados entre roles', () => {
    const unauth: AuthSession = { isAuthenticated: false, user: null };
    for (const tab of ['portales', 'alumno', 'docente', 'administrativo', 'coordinador', 'admin', 'saes']) {
      const dec = evaluateRouteAccess(unauth, tab);
      expect(dec.allowed).toBe(false);
      expect(dec.reason).toBe('UNAUTHENTICATED');
      expect(dec.redirectTab).toBe('inicio');
    }
    expect(evaluateRouteAccess(unauth, 'inicio').allowed).toBe(true);
    expect(evaluateRouteAccess(unauth, 'horarios').allowed).toBe(true);
    expect(resolvePortalRoleFromSession(unauth)).toBeNull();

    const makeSession = (rol: 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR' | 'ADMIN'): AuthSession => ({
      isAuthenticated: true,
      authMode: 'DEMO_ISOLATED',
      user: {
        id: `u-${rol}`,
        identificador: `id-${rol}`,
        nombre: `Usuario ${rol}`,
        correo: `${rol.toLowerCase()}@ipn.mx`,
        rol,
      },
    });

    // ALUMNO bloqueado en portales ajenos
    const alu = makeSession('ALUMNO');
    expect(evaluateRouteAccess(alu, 'portales', 'inicio').allowed).toBe(true);
    expect(evaluateRouteAccess(alu, 'saes').allowed).toBe(true);
    expect(evaluateRouteAccess(alu, 'docente').allowed).toBe(false);
    expect(evaluateRouteAccess(alu, 'coordinador').allowed).toBe(false);
    expect(evaluateRouteAccess(alu, 'administrativo').allowed).toBe(false);
    expect(evaluateRouteAccess(alu, 'admin').allowed).toBe(false);
    expect(evaluateRouteAccess(alu, 'portales', 'coord/inicio').allowed).toBe(false);
    expect(evaluateRouteAccess(alu, 'portales', 'admin/inicio').allowed).toBe(false);
    expect(evaluateRouteAccess(alu, 'portales', 'docente/inicio').allowed).toBe(false);
    expect(getDefaultPortalDestinationForRole('ALUMNO')).toEqual({ tab: 'portales', subTab: 'inicio' });

    // DOCENTE aislado
    const doc = makeSession('DOCENTE');
    expect(evaluateRouteAccess(doc, 'portales', 'docente/inicio').allowed).toBe(true);
    expect(evaluateRouteAccess(doc, 'portales', 'admin/inicio').allowed).toBe(false);
    expect(evaluateRouteAccess(doc, 'portales', 'coord/inicio').allowed).toBe(false);
    expect(evaluateRouteAccess(doc, 'saes').allowed).toBe(false);
    expect(getDefaultPortalDestinationForRole('DOCENTE')).toEqual({ tab: 'portales', subTab: 'docente/inicio' });

    // ADMINISTRATIVO aislado
    const adm = makeSession('ADMINISTRATIVO');
    expect(evaluateRouteAccess(adm, 'portales', 'admin/inicio').allowed).toBe(true);
    expect(evaluateRouteAccess(adm, 'portales', 'coord/inicio').allowed).toBe(false);
    expect(evaluateRouteAccess(adm, 'portales', 'docente/inicio').allowed).toBe(false);
    expect(evaluateRouteAccess(adm, 'saes').allowed).toBe(false);
    expect(getDefaultPortalDestinationForRole('ADMINISTRATIVO')).toEqual({ tab: 'portales', subTab: 'admin/inicio' });

    // COORDINADOR aislado (no puede entrar a Administrativo ni Docente ni Alumno)
    const coord = makeSession('COORDINADOR');
    expect(evaluateRouteAccess(coord, 'portales', 'coord/inicio').allowed).toBe(true);
    expect(evaluateRouteAccess(coord, 'portales', 'admin/inicio').allowed).toBe(false);
    expect(evaluateRouteAccess(coord, 'administrativo').allowed).toBe(false);
    expect(evaluateRouteAccess(coord, 'docente').allowed).toBe(false);
    expect(evaluateRouteAccess(coord, 'saes').allowed).toBe(false);
    expect(getDefaultPortalDestinationForRole('COORDINADOR')).toEqual({ tab: 'portales', subTab: 'coord/inicio' });

    // Tarjetas de PortalsSection con aislamiento estricto
    expect(canRoleAccessPortalCard('COORDINADOR', 'ADMINISTRATIVO')).toBe(false);
    expect(canRoleAccessPortalCard('DOCENTE', 'ALUMNO')).toBe(false);
    expect(canRoleAccessPortalCard('ALUMNO', 'ALUMNO')).toBe(true);
    expect(canRoleAccessPortalCard('ADMINISTRATIVO', 'ADMINISTRATIVO')).toBe(true);
  });

  it('[P0A-05] Preserva inactividad 8/10 min, cierre voluntario y confirma ausencia de atajos en fuentes UI', () => {
    expect(DEFAULT_INACTIVITY_TIMEOUT_MS).toBe(10 * 60 * 1000);
    expect(DEFAULT_WARNING_THRESHOLD_MS).toBe(2 * 60 * 1000);

    const pwd = 'Sesion#Prueba2026!';
    expect(authService.configureLocalCredential('2023600123', pwd, pwd).success).toBe(true);
    expect(authService.login('2023600123', pwd).success).toBe(true);
    expect(localStorage.getItem(SESSION_STORAGE_KEY)).toBeTruthy();

    authService.logout('MANUAL');
    expect(authService.getSession().isAuthenticated).toBe(false);
    expect(localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(NAV_STORAGE_KEY)).toBeNull();

    // Auditoría estática de UI: cero botones demo ni selectores ajenos
    const root = resolve(process.cwd(), 'src');
    const authModalSrc = readFileSync(resolve(root, 'layer1_presentation/components/AuthModal.tsx'), 'utf8');
    const unifiedSrc = readFileSync(resolve(root, 'layer1_presentation/pages/UnifiedPortalsView.tsx'), 'utf8');
    const saesSrc = readFileSync(resolve(root, 'layer1_presentation/pages/SaesPortalView.tsx'), 'utf8');
    const appSrc = readFileSync(resolve(root, 'App.tsx'), 'utf8');

    expect(authModalSrc).not.toContain('quickDemoLogin');
    expect(authModalSrc).not.toContain('admin123');
    expect(authModalSrc).not.toContain('docente123');
    expect(authModalSrc).not.toContain('Alumno SAES');
    expect(authModalSrc).toContain('Confirmar Contraseña');

    expect(unifiedSrc).not.toContain('showDemoSimulator');
    expect(unifiedSrc).not.toContain('Ocultar barra de prueba');
    expect(unifiedSrc).not.toContain('Roberto Gómez Bolaños');

    expect(saesSrc).not.toContain('Estudiante en pantalla:');
    expect(saesSrc).not.toContain('2022601144');

    expect(appSrc).not.toContain('handleQuickDemoStudent');
    expect(appSrc).not.toContain('handleQuickDemoExterno');
    expect(appSrc).not.toContain('handleQuickDemoAdmin');
  });
});
