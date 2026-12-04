// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS P0 TRAMO A.1 — APROVISIONAMIENTO CONTROLADO Y GESTIÓN DE USUARIOS
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import {
  authService,
  LOCAL_CREDENTIALS_STORAGE_KEY,
  SESSION_STORAGE_KEY,
} from '../../layer2_business/authService';
import {
  LOCAL_MANAGED_ACCOUNTS_STORAGE_KEY,
} from '../../layer2_business/localManagedAccountsStore';
import {
  canActorCreateRole,
  canRoleAccessUserManagement,
  userManagementService,
} from '../../layer2_business/userManagementService';
import {
  evaluateRouteAccess,
  getDefaultPortalDestinationForRole,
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

describe('P0 Tramo A.1 — Bootstrap controlado y gestión interna de usuarios', () => {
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

  it('[P0A1-01] Bootstrap controlado inicializa ADMIN, COORDINADOR y ADMINISTRATIVO sin texto plano y bloquea re-bootstrap', () => {
    const initialStatus = authService.getBootstrapStatus();
    expect(initialStatus.hasConfiguredAdmin).toBe(false);
    expect(initialStatus.hasConfiguredCoordinator).toBe(false);
    expect(initialStatus.hasConfiguredAdministrative).toBe(false);

    // Rechaza contraseñas débiles o vacías en bootstrap
    const weakAdmin = authService.bootstrapInitialAccount({
      rol: 'ADMIN',
      nombre: 'Admin Inicial Ficticio',
      correo: 'admin.celex@ipn.mx',
      password: 'admin123',
    });
    expect(weakAdmin.success).toBe(false);

    const adminSecret = 'SysAdmin#Celex2026!';
    const coordSecret = 'Coord#Celex2026!';
    const ventSecret = 'Ventanilla#Celex2026!';

    // 1. Bootstrap del primer ADMIN
    const bootAdmin = authService.bootstrapInitialAccount({
      rol: 'ADMIN',
      nombre: 'Ing. Roberto Salazar Vega',
      correo: 'admin.celex@ipn.mx',
      password: adminSecret,
    });
    expect(bootAdmin.success).toBe(true);
    expect(bootAdmin.account?.rol).toBe('ADMIN');

    // Bloquea contraseña compartida en bootstrap de COORDINADOR
    const sharedCoord = authService.bootstrapInitialAccount({
      rol: 'COORDINADOR',
      nombre: 'Ing. Mario Bizarro Moreno',
      correo: 'udi.celex.upiicsa@ipn.mx',
      password: adminSecret,
    });
    expect(sharedCoord.success).toBe(false);

    // 2. Bootstrap del primer COORDINADOR (reutiliza cuenta base sin duplicar)
    const bootCoord = authService.bootstrapInitialAccount({
      rol: 'COORDINADOR',
      nombre: 'Ing. Mario Bizarro Moreno',
      correo: 'udi.celex.upiicsa@ipn.mx',
      password: coordSecret,
    });
    expect(bootCoord.success).toBe(true);
    expect(bootCoord.account?.id).toBe('coord-udi-celex-01');

    // 3. Bootstrap del personal ADMINISTRATIVO inicial
    const bootAdminist = authService.bootstrapInitialAccount({
      rol: 'ADMINISTRATIVO',
      nombre: 'Lic. Patricia Morales Estrada',
      correo: 'ventanilla.celex@ipn.mx',
      password: ventSecret,
    });
    expect(bootAdminist.success).toBe(true);
    expect(bootAdminist.account?.id).toBe('admin-ventanilla-01');

    const postStatus = authService.getBootstrapStatus();
    expect(postStatus.hasConfiguredAdmin).toBe(true);
    expect(postStatus.hasConfiguredCoordinator).toBe(true);
    expect(postStatus.hasConfiguredAdministrative).toBe(true);

    // Bloquea segundo bootstrap para ADMIN, COORDINADOR o ADMINISTRATIVO una vez inicializados
    expect(
      authService.bootstrapInitialAccount({
        rol: 'ADMIN',
        nombre: 'Segundo Admin No Permitido',
        correo: 'admin2.celex@ipn.mx',
        password: 'OtroAdmin#Unico99!',
      }).success
    ).toBe(false);
    expect(
      authService.bootstrapInitialAccount({
        rol: 'COORDINADOR',
        nombre: 'Otro Coord',
        correo: 'coord2@ipn.mx',
        password: 'OtroCoord#Unico99!',
      }).success
    ).toBe(false);

    // Cero contraseñas en texto plano en localStorage ni bitácora
    const rawCreds = localStorage.getItem(LOCAL_CREDENTIALS_STORAGE_KEY) || '';
    const rawUsers = localStorage.getItem(LOCAL_MANAGED_ACCOUNTS_STORAGE_KEY) || '';
    const rawAudit = JSON.stringify(dbRepository.getAuditLogs());
    for (const secret of [adminSecret, coordSecret, ventSecret]) {
      expect(rawCreds).not.toContain(secret);
      expect(rawUsers).not.toContain(secret);
      expect(rawAudit).not.toContain(secret);
    }

    // Bloquea bootstrap fuera de DEMO_ISOLATED
    setAuthConfigInputOverrideForTests({
      ...DEMO_INPUT,
      rawMode: 'SUPABASE_AUTH',
      rawSupabaseUrl: 'https://demo.supabase.co',
      rawSupabaseKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9.signature',
    });
    expect(
      authService.bootstrapInitialAccount({
        rol: 'ADMIN',
        nombre: 'Bloqueado',
        correo: 'blocked@ipn.mx',
        password: 'Blocked#Password1!',
      }).success
    ).toBe(false);
  });

  it('[P0A1-02] ADMIN autenticado gestiona altas de roles, consulta, activación/inactivación, restablecimiento y bitácora', () => {
    const adminSecret = 'AdminMaster#2026A!';
    expect(
      authService.bootstrapInitialAccount({
        rol: 'ADMIN',
        nombre: 'Administrador Principal',
        correo: 'admin.principal@ipn.mx',
        password: adminSecret,
      }).success
    ).toBe(true);

    // Login convencional detecta automáticamente rol ADMIN y habilita coord/usuarios
    const loginRes = authService.login('admin.principal@ipn.mx', adminSecret);
    expect(loginRes.success).toBe(true);
    expect(loginRes.session?.user?.rol).toBe('ADMIN');
    expect(getDefaultPortalDestinationForRole('ADMIN')).toEqual({
      tab: 'portales',
      subTab: 'coord/inicio',
    });
    expect(evaluateRouteAccess(loginRes.session!, 'portales', 'coord/usuarios').allowed).toBe(true);

    // Alta controlada de COORDINADOR, ADMINISTRATIVO, ADMIN y DOCENTE
    const newCoordPwd = 'NuevoCoord#2026B!';
    const newVentPwd = 'NuevaVent#2026C!';
    const newAdmin2Pwd = 'SegundoAdmin#2026D!';
    const newDocPwd = 'NuevoDocente#2026E!';

    const rCoord = userManagementService.createUserAccount({
      rol: 'COORDINADOR',
      nombre: 'Mtra. Sofía Herrera Cruz',
      correo: 'sofia.herrera@ipn.mx',
      password: newCoordPwd,
      confirmPassword: newCoordPwd,
    });
    expect(rCoord.ok).toBe(true);

    const rVent = userManagementService.createUserAccount({
      rol: 'ADMINISTRATIVO',
      nombre: 'Lic. Jorge Méndez Lara',
      correo: 'jorge.mendez@ipn.mx',
      password: newVentPwd,
      confirmPassword: newVentPwd,
    });
    expect(rVent.ok).toBe(true);

    const rAdmin2 = userManagementService.createUserAccount({
      rol: 'ADMIN',
      nombre: 'Ing. Clara Domínguez Ruiz',
      correo: 'clara.dominguez@ipn.mx',
      password: newAdmin2Pwd,
      confirmPassword: newAdmin2Pwd,
    });
    expect(rAdmin2.ok).toBe(true);

    const rDoc = userManagementService.createUserAccount({
      rol: 'DOCENTE',
      nombre: 'Prof. Kenji Takahashi',
      correo: 'kenji.takahashi@ipn.mx',
      password: newDocPwd,
      confirmPassword: newDocPwd,
      especialidad: 'Lengua y Cultura Japonesa',
      idiomas: ['Japonés'],
    });
    expect(rDoc.ok).toBe(true);
    // El docente también queda dado de alta en el catálogo de profesores
    expect(
      dbRepository.getTeachers().some((t) => t.correo === 'kenji.takahashi@ipn.mx')
    ).toBe(true);

    // Consulta de cuentas con filtros
    const allRes = userManagementService.listAccounts();
    expect(allRes.ok).toBe(true);
    if (allRes.ok) {
      expect(allRes.data.some((a) => a.correo === 'sofia.herrera@ipn.mx' && a.rol === 'COORDINADOR')).toBe(true);
      expect(allRes.data.some((a) => a.correo === 'jorge.mendez@ipn.mx' && a.rol === 'ADMINISTRATIVO')).toBe(true);
      expect(allRes.data.some((a) => a.correo === 'kenji.takahashi@ipn.mx' && a.rol === 'DOCENTE')).toBe(true);
    }

    // Restablecimiento controlado de credenciales locales
    const rotatedCoordPwd = 'CoordRotada#2026Z!';
    if (rCoord.ok) {
      const resetRes = userManagementService.resetAccountCredential(
        rCoord.data.accountKey,
        rotatedCoordPwd,
        rotatedCoordPwd
      );
      expect(resetRes.ok).toBe(true);

      // Inactivación controlada de la cuenta
      const inactRes = userManagementService.setAccountActive(rCoord.data.accountKey, false);
      expect(inactRes.ok).toBe(true);

      // Cuenta inactiva no puede iniciar sesión ni con la clave correcta
      authService.logout('MANUAL');
      const blockedLogin = authService.login('sofia.herrera@ipn.mx', rotatedCoordPwd);
      expect(blockedLogin.success).toBe(false);
      expect(blockedLogin.message.toLowerCase()).toContain('inactiva');

      // Reactivación por ADMIN
      expect(authService.login('admin.principal@ipn.mx', adminSecret).success).toBe(true);
      const actRes = userManagementService.setAccountActive(rCoord.data.accountKey, true);
      expect(actRes.ok).toBe(true);

      // Clave anterior ya no funciona; clave nueva sí funciona
      authService.logout('MANUAL');
      expect(authService.login('sofia.herrera@ipn.mx', newCoordPwd).success).toBe(false);
      const okLogin = authService.login('sofia.herrera@ipn.mx', rotatedCoordPwd);
      expect(okLogin.success).toBe(true);
      expect(okLogin.session?.user?.rol).toBe('COORDINADOR');
      authService.logout('MANUAL');
    }

    // Verificar acceso del docente y administrativo recién creados
    expect(authService.login('kenji.takahashi@ipn.mx', newDocPwd).session?.user?.rol).toBe('DOCENTE');
    authService.logout('MANUAL');
    expect(authService.login('jorge.mendez@ipn.mx', newVentPwd).session?.user?.rol).toBe('ADMINISTRATIVO');
    authService.logout('MANUAL');

    // Verificar bitácora de eventos de administración de usuarios (sin filtrar contraseñas)
    expect(authService.login('admin.principal@ipn.mx', adminSecret).success).toBe(true);
    const eventsRes = userManagementService.listUserManagementEvents(30);
    expect(eventsRes.ok).toBe(true);
    if (eventsRes.ok) {
      const actions = eventsRes.data.map((e) => e.accion);
      expect(actions).toContain('BOOTSTRAP_CUENTA_INICIAL');
      expect(actions).toContain('USER_ACCOUNT_CREATED');
      expect(actions).toContain('USER_CREDENTIAL_RESET');
      expect(actions).toContain('USER_ACCOUNT_INACTIVATED');
      expect(actions).toContain('USER_ACCOUNT_ACTIVATED');
      expect(actions).toContain('LOGIN_CUENTA_INACTIVA_BLOQUEADO');
    }

    const serializedAudit = JSON.stringify(dbRepository.getAuditLogs());
    const serializedSession = localStorage.getItem(SESSION_STORAGE_KEY) || '';
    for (const secret of [adminSecret, newCoordPwd, rotatedCoordPwd, newVentPwd, newAdmin2Pwd, newDocPwd]) {
      expect(serializedAudit).not.toContain(secret);
      expect(serializedSession).not.toContain(secret);
    }
  });

  it('[P0A1-03] Impide inactivar al último administrador activo en cualquier secuencia', () => {
    const admin1Secret = 'AdminPrimero#2026!';
    const boot = authService.bootstrapInitialAccount({
      rol: 'ADMIN',
      nombre: 'Administrador Único',
      correo: 'admin.unico@ipn.mx',
      password: admin1Secret,
    });
    expect(boot.success).toBe(true);
    const admin1Id = boot.account!.id;

    expect(authService.login('admin.unico@ipn.mx', admin1Secret).success).toBe(true);

    // Con 1 solo ADMIN activo, no puede ser inactivado
    const blockedSingle = userManagementService.setAccountActive(admin1Id, false);
    expect(blockedSingle.ok).toBe(false);

    // Crear un segundo ADMIN activo
    const admin2Secret = 'AdminSegundo#2026!';
    const created2 = userManagementService.createUserAccount({
      rol: 'ADMIN',
      nombre: 'Administrador Respaldo',
      correo: 'admin.respaldo@ipn.mx',
      password: admin2Secret,
      confirmPassword: admin2Secret,
    });
    expect(created2.ok).toBe(true);
    const admin2Id = created2.ok ? created2.data.accountKey : '';

    // Ahora sí se puede inactivar al segundo ADMIN
    expect(userManagementService.setAccountActive(admin2Id, false).ok).toBe(true);

    // Al volver a quedar 1 solo ADMIN activo, se vuelve a bloquear su inactivación
    const blockedAgain = userManagementService.setAccountActive(admin1Id, false);
    expect(blockedAgain.ok).toBe(false);
  });

  it('[P0A1-04] Matriz de permisos: COORDINADOR solo da de alta docentes; ADMINISTRATIVO, DOCENTE y ALUMNO bloqueados', () => {
    expect(canRoleAccessUserManagement('ADMIN')).toBe(true);
    expect(canRoleAccessUserManagement('COORDINADOR')).toBe(false);
    expect(canRoleAccessUserManagement('ADMINISTRATIVO')).toBe(false);
    expect(canRoleAccessUserManagement('DOCENTE')).toBe(false);
    expect(canRoleAccessUserManagement('ALUMNO')).toBe(false);

    expect(canActorCreateRole('COORDINADOR', 'DOCENTE')).toBe(true);
    expect(canActorCreateRole('COORDINADOR', 'ADMIN')).toBe(false);
    expect(canActorCreateRole('COORDINADOR', 'COORDINADOR')).toBe(false);
    expect(canActorCreateRole('COORDINADOR', 'ADMINISTRATIVO')).toBe(false);

    expect(canActorCreateRole('ADMINISTRATIVO', 'DOCENTE')).toBe(false);
    expect(canActorCreateRole('ADMINISTRATIVO', 'ADMIN')).toBe(false);
    expect(canActorCreateRole('ADMINISTRATIVO', 'COORDINADOR')).toBe(false);
    expect(canActorCreateRole('ADMINISTRATIVO', 'ADMINISTRATIVO')).toBe(false);

    // Configurar credenciales locales para COORDINADOR y ADMINISTRATIVO
    const coordSecret = 'CoordPermisos#2026!';
    const administSecret = 'VentPermisos#2026!';
    expect(authService.configureLocalCredential('udi.celex.upiicsa@ipn.mx', coordSecret, coordSecret).success).toBe(true);
    expect(authService.configureLocalCredential('ventanilla.celex@ipn.mx', administSecret, administSecret).success).toBe(true);

    // 1. Sesión COORDINADOR
    const coordLogin = authService.login('udi.celex.upiicsa@ipn.mx', coordSecret);
    expect(coordLogin.success).toBe(true);
    expect(evaluateRouteAccess(coordLogin.session!, 'portales', 'coord/usuarios').allowed).toBe(false);
    expect(userManagementService.listAccounts().ok).toBe(false);
    expect(
      userManagementService.createUserAccount({
        rol: 'ADMIN',
        nombre: 'Escalación Indebida',
        correo: 'fake.admin@ipn.mx',
        password: 'FakeAdmin#2026!',
        confirmPassword: 'FakeAdmin#2026!',
      }).ok
    ).toBe(false);
    expect(
      userManagementService.createUserAccount({
        rol: 'COORDINADOR',
        nombre: 'Segundo Coord Indebido',
        correo: 'fake.coord@ipn.mx',
        password: 'FakeCoord#2026!',
        confirmPassword: 'FakeCoord#2026!',
      }).ok
    ).toBe(false);
    expect(
      userManagementService.createUserAccount({
        rol: 'ADMINISTRATIVO',
        nombre: 'Ventanilla Indebida',
        correo: 'fake.vent@ipn.mx',
        password: 'FakeVent#2026!',
        confirmPassword: 'FakeVent#2026!',
      }).ok
    ).toBe(false);

    // COORDINADOR SÍ puede dar de alta un DOCENTE
    const docPwd = 'DocenteDesdeCoord#2026!';
    const docCreatedByCoord = userManagementService.createUserAccount({
      rol: 'DOCENTE',
      nombre: 'Mtra. Laura Pineda Gómez',
      correo: 'laura.pineda@ipn.mx',
      password: docPwd,
      confirmPassword: docPwd,
      idiomas: ['Francés'],
    });
    expect(docCreatedByCoord.ok).toBe(true);
    authService.logout('MANUAL');

    // El docente dado de alta por COORDINADOR puede iniciar sesión en su portal
    const docLogin = authService.login('laura.pineda@ipn.mx', docPwd);
    expect(docLogin.success).toBe(true);
    expect(docLogin.session?.user?.rol).toBe('DOCENTE');
    expect(evaluateRouteAccess(docLogin.session!, 'portales', 'coord/usuarios').allowed).toBe(false);
    authService.logout('MANUAL');

    // 2. Sesión ADMINISTRATIVO bloqueada para cualquier alta privilegiada y para Gestión de usuarios
    const admLogin = authService.login('ventanilla.celex@ipn.mx', administSecret);
    expect(admLogin.success).toBe(true);
    expect(evaluateRouteAccess(admLogin.session!, 'portales', 'coord/usuarios').allowed).toBe(false);
    expect(userManagementService.listAccounts().ok).toBe(false);
    for (const targetRole of ['ADMIN', 'COORDINADOR', 'ADMINISTRATIVO', 'DOCENTE'] as const) {
      expect(
        userManagementService.createUserAccount({
          rol: targetRole,
          nombre: `Bloqueado ${targetRole}`,
          correo: `blocked.${targetRole.toLowerCase()}@ipn.mx`,
          password: `Blocked#${targetRole}2026!`,
          confirmPassword: `Blocked#${targetRole}2026!`,
        }).ok
      ).toBe(false);
    }

    // 3. Sesión ALUMNO bloqueada
    const aluSession: AuthSession = {
      isAuthenticated: true,
      authMode: 'DEMO_ISOLATED',
      user: {
        id: 'alu-1',
        identificador: '2023600123',
        nombre: 'Alumno Demo',
        correo: 'alu@ipn.mx',
        rol: 'ALUMNO',
      },
    };
    expect(evaluateRouteAccess(aluSession, 'portales', 'coord/usuarios').allowed).toBe(false);
  });

  it('[P0A1-05] Auditoría estática: registro público solo alumnos, sin selector de rol y Gestión de usuarios exclusiva de ADMIN', () => {
    const root = resolve(process.cwd(), 'src');
    const authModalSrc = readFileSync(
      resolve(root, 'layer1_presentation/components/AuthModal.tsx'),
      'utf8'
    );
    const unifiedSrc = readFileSync(
      resolve(root, 'layer1_presentation/pages/UnifiedPortalsView.tsx'),
      'utf8'
    );
    const userMgmtViewSrc = readFileSync(
      resolve(root, 'layer1_presentation/components/coordination/CoordinationUserManagementView.tsx'),
      'utf8'
    );

    // Registro público sin roles privilegiados ni selector manual de rol en login
    expect(authModalSrc).not.toContain('bootstrapInitialAccount');
    expect(authModalSrc).not.toContain('createUserAccount');
    expect(authModalSrc).not.toContain('COORDINADOR');
    expect(authModalSrc).not.toContain('ADMINISTRATIVO');
    expect(authModalSrc).not.toContain('DOCENTE');

    // Menú Gestión de usuarios condicionado exclusivamente a ADMIN (sin crear un 5.º portal)
    expect(unifiedSrc).toContain("session.user.rol === 'ADMIN'");
    expect(unifiedSrc).toContain('Gestión de usuarios');

    // Guarda fail-closed en la vista de Gestión de usuarios
    expect(userMgmtViewSrc).toContain('canRoleAccessUserManagement');
  });
});
