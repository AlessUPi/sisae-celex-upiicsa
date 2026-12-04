// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// PRUEBAS P0 TRAMO A.2 — EDICIÓN CONTROLADA DE USUARIOS Y AJUSTES VISUALES
// ============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import {
  authService,
  LOCAL_CREDENTIALS_STORAGE_KEY,
} from '../../layer2_business/authService';
import { readLocalManagedAccounts } from '../../layer2_business/localManagedAccountsStore';
import { userManagementService } from '../../layer2_business/userManagementService';
import { dbRepository } from '../../layer3_data/dbRepository';
import { languageCatalogRepository } from '../../layer3_data/languageCatalogRepository';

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

describe('P0 Tramo A.2 — Edición de usuarios existentes y ajustes visuales', () => {
  const adminSecret = 'AdminEdit#2026A!';
  const coordSecret = 'CoordEdit#2026B!';
  const ventSecret = 'VentEdit#2026C!';
  const docSecret = 'DocEdit#2026D!';
  const aluSecret = 'AluEdit#2026E!';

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
    expect(
      authService.configureLocalCredential('rvanceg@ipn.mx', docSecret, docSecret).success
    ).toBe(true);
    expect(
      authService.configureLocalCredential('2023600123', aluSecret, aluSecret).success
    ).toBe(true);
  });

  afterEach(() => {
    authService.logout('MANUAL');
    setAuthConfigInputOverrideForTests(null);
    vi.restoreAllMocks();
  });

  it('[P0A2-01] Edita cuentas BASELINE_DEMO y BOOTSTRAP_LOCAL sin duplicados y preserva credencial tras cambio de correo', () => {
    expect(authService.login('admin.celex@ipn.mx', adminSecret).success).toBe(true);
    const adminId = authService.getSession().user!.id;

    const countBefore = readLocalManagedAccounts().length;

    // 1. Editar cuenta BASELINE_DEMO (COORDINADOR) cambiando correo, nombre, teléfono y datos institucionales
    const coordEdit = userManagementService.updateUserAccount('coord-udi-celex-01', {
      nombre: 'M. en C. Mario Bizarro Moreno',
      correo: 'coordinacion.nueva@ipn.mx',
      telefono: '5556249988',
      cargo: 'Coordinador Titular CELEX',
      area: 'Dirección CELEX UPIICSA',
    });
    expect(coordEdit.ok).toBe(true);
    expect(readLocalManagedAccounts().length).toBe(countBefore); // Cero duplicados
    if (coordEdit.ok) {
      expect(coordEdit.data.accountKey).toBe('coord-udi-celex-01');
      expect(coordEdit.data.rol).toBe('COORDINADOR');
      expect(coordEdit.data.activo).toBe(true);
      expect(coordEdit.data.origen).toBe('BASELINE_DEMO'); // Preservado internamente
      expect(coordEdit.data.hasConfiguredPassword).toBe(true);
      expect(coordEdit.data.correo).toBe('coordinacion.nueva@ipn.mx');
      expect(coordEdit.data.telefono).toBe('5556249988');
    }

    // 2. Editar cuenta BOOTSTRAP_LOCAL (el propio ADMIN autenticado) cambiando correo y nombre
    const adminEdit = userManagementService.updateUserAccount(adminId, {
      nombre: 'Ing. Roberto Salazar V. (Actualizado)',
      correo: 'sysadmin.nuevo@ipn.mx',
      telefono: '5556241122',
      cargo: 'Administrador General SISAE',
      area: 'Seguridad e Identidad CELEX',
    });
    expect(adminEdit.ok).toBe(true);
    expect(readLocalManagedAccounts().length).toBe(countBefore); // Cero duplicados
    expect(authService.getSession().user?.nombre).toBe('Ing. Roberto Salazar V. (Actualizado)');
    expect(authService.getSession().user?.correo).toBe('sysadmin.nuevo@ipn.mx');
    expect(authService.getSession().user?.rol).toBe('ADMIN');

    // Verificar que el acceso con el nuevo correo conserva la misma contraseña y el correo viejo ya no entra
    authService.logout('MANUAL');
    expect(authService.login('udi.celex.upiicsa@ipn.mx', coordSecret).success).toBe(false);
    const coordNewLogin = authService.login('coordinacion.nueva@ipn.mx', coordSecret);
    expect(coordNewLogin.success).toBe(true);
    expect(coordNewLogin.session?.user?.id).toBe('coord-udi-celex-01');
    expect(coordNewLogin.session?.user?.rol).toBe('COORDINADOR');
    authService.logout('MANUAL');

    expect(authService.login('admin.celex@ipn.mx', adminSecret).success).toBe(false);
    const adminNewLogin = authService.login('sysadmin.nuevo@ipn.mx', adminSecret);
    expect(adminNewLogin.success).toBe(true);
    expect(adminNewLogin.session?.user?.id).toBe(adminId);
    expect(adminNewLogin.session?.user?.rol).toBe('ADMIN');
  });

  it('[P0A2-02] Edita DIRECTORIO_DOCENTE y ALUMNO preservando ID, rol, credencial, historial y relaciones académicas', () => {
    expect(authService.login('admin.celex@ipn.mx', adminSecret).success).toBe(true);

    // 1. Docente del catálogo base (DIRECTORIO_DOCENTE)
    const teacherBefore = dbRepository.getTeachers().find((t) => t.correo === 'rvanceg@ipn.mx')!;
    const teacherCountBefore = dbRepository.getTeachers().length;

    // Bloquea retirar idioma de un grupo activo asignado al docente
    const activeTeacherCourse = dbRepository
      .getActivities()
      .find((c) => c.activa && c.profesorId === teacherBefore.id);
    if (activeTeacherCourse) {
      const invalidLangRemoval = userManagementService.updateUserAccount(teacherBefore.id, {
        nombre: teacherBefore.nombreCompleto,
        correo: teacherBefore.correo,
        telefono: teacherBefore.telefono,
        especialidad: teacherBefore.especialidad,
        idiomas: ['Japonés'],
      });
      expect(invalidLangRemoval.ok).toBe(false);
    }

    const teacherEdit = userManagementService.updateUserAccount(teacherBefore.id, {
      nombre: 'Dr. Richard Vance G. (Editado)',
      correo: 'richard.vance.nuevo@ipn.mx',
      telefono: '5511998877',
      especialidad: 'Lingüística Aplicada y Certificación TOEFL',
      certificaciones: teacherBefore.certificaciones,
      idiomas: [...teacherBefore.idiomas],
    });
    expect(teacherEdit.ok).toBe(true);
    expect(dbRepository.getTeachers().length).toBe(teacherCountBefore); // Cero duplicados
    if (teacherEdit.ok) {
      expect(teacherEdit.data.accountKey).toBe(teacherBefore.id);
      expect(teacherEdit.data.origen).toBe('DIRECTORIO_DOCENTE');
      expect(teacherEdit.data.hasConfiguredPassword).toBe(true);
    }

    // Relación académica sincronizada en cursos vigentes del docente
    const syncedCourses = dbRepository
      .getActivities()
      .filter((c) => c.profesorId === teacherBefore.id);
    for (const c of syncedCourses) {
      expect(c.profesorNombre).toBe('Dr. Richard Vance G. (Editado)');
    }

    // 2. Alumno existente
    const studentBefore = dbRepository.getStudentByBoleta('2023600123')!;
    const studentCountBefore = dbRepository.getStudents().length;
    const enrollmentsBefore = dbRepository
      .getEnrollments()
      .filter((e) => e.alumnoId === studentBefore.id || e.alumnoBoleta === studentBefore.boleta).length;

    const studentEdit = userManagementService.updateUserAccount(studentBefore.id, {
      nombre: 'Daniel Alejandro Morales Editado',
      correo: 'daniel.nuevo@alumno.ipn.mx',
      telefono: '5544332211',
      rfc: 'MORD030415XY9',
      carrera: 'Ingeniería en Inteligencia Artificial',
      unidadAcademica: 'UPIICSA',
      semestre: 6,
      turno: 'Vespertino',
    });
    expect(studentEdit.ok).toBe(true);
    expect(dbRepository.getStudents().length).toBe(studentCountBefore); // Cero duplicados

    const studentAfter = dbRepository.getStudentById(studentBefore.id)!;
    expect(studentAfter.boleta).toBe(studentBefore.boleta);
    expect(studentAfter.tipoAspirante).toBe(studentBefore.tipoAspirante);
    expect(studentAfter.creditosAcumulados).toBe(studentBefore.creditosAcumulados);
    expect(studentAfter.fechaRegistro).toBe(studentBefore.fechaRegistro);
    expect(studentAfter.rfc).toBe('MORD030415XY9');

    const enrollmentsAfter = dbRepository
      .getEnrollments()
      .filter((e) => e.alumnoId === studentBefore.id || e.alumnoBoleta === studentBefore.boleta).length;
    expect(enrollmentsAfter).toBe(enrollmentsBefore);

    // Verificar login con nuevos correos + mismas contraseñas existentes
    authService.logout('MANUAL');
    expect(authService.login('rvanceg@ipn.mx', docSecret).success).toBe(false);
    const docLogin = authService.login('richard.vance.nuevo@ipn.mx', docSecret);
    expect(docLogin.success).toBe(true);
    expect(docLogin.session?.user?.id).toBe(teacherBefore.id);
    authService.logout('MANUAL');

    const aluLoginByNewEmail = authService.login('daniel.nuevo@alumno.ipn.mx', aluSecret);
    expect(aluLoginByNewEmail.success).toBe(true);
    expect(aluLoginByNewEmail.session?.user?.id).toBe(studentBefore.id);
    authService.logout('MANUAL');

    const aluLoginByNewRfc = authService.login('MORD030415XY9', aluSecret);
    expect(aluLoginByNewRfc.success).toBe(true);
    expect(aluLoginByNewRfc.session?.user?.id).toBe(studentBefore.id);
  });

  it('[P0A2-03] Valida campos obligatorios, formatos, duplicidad de correo/RFC y ausencia de cambios', () => {
    expect(authService.login('admin.celex@ipn.mx', adminSecret).success).toBe(true);
    const student = dbRepository.getStudentByBoleta('2023600123')!;
    const otherStudent = dbRepository.getStudents().find((s) => s.id !== student.id && s.rfc)!;

    // Nombre corto
    expect(
      userManagementService.updateUserAccount('coord-udi-celex-01', {
        nombre: 'AB',
        correo: 'udi.celex.upiicsa@ipn.mx',
      }).ok
    ).toBe(false);

    // Correo inválido
    expect(
      userManagementService.updateUserAccount('coord-udi-celex-01', {
        nombre: 'Ing. Mario Bizarro Moreno',
        correo: 'correo-invalido',
      }).ok
    ).toBe(false);

    // Teléfono inválido (< 10 dígitos)
    expect(
      userManagementService.updateUserAccount(student.id, {
        nombre: student.nombreCompleto,
        correo: student.correo,
        telefono: '12345',
        rfc: student.rfc || 'MORD030415XX8',
      }).ok
    ).toBe(false);

    // RFC inválido
    expect(
      userManagementService.updateUserAccount(student.id, {
        nombre: student.nombreCompleto,
        correo: student.correo,
        telefono: student.telefono,
        rfc: 'RFC_MALO',
      }).ok
    ).toBe(false);

    // Correo duplicado contra otro usuario (docente / administrativo)
    expect(
      userManagementService.updateUserAccount('coord-udi-celex-01', {
        nombre: 'Ing. Mario Bizarro Moreno',
        correo: 'ventanilla.celex@ipn.mx',
      }).ok
    ).toBe(false);
    expect(
      userManagementService.updateUserAccount('coord-udi-celex-01', {
        nombre: 'Ing. Mario Bizarro Moreno',
        correo: 'rvanceg@ipn.mx',
      }).ok
    ).toBe(false);

    // RFC duplicado contra otro alumno
    expect(
      userManagementService.updateUserAccount(student.id, {
        nombre: student.nombreCompleto,
        correo: student.correo,
        telefono: student.telefono,
        rfc: otherStudent.rfc!,
      }).ok
    ).toBe(false);

    // Sin cambios detectados
    expect(
      userManagementService.updateUserAccount('coord-udi-celex-01', {
        nombre: 'Ing. Mario Bizarro Moreno',
        correo: 'udi.celex.upiicsa@ipn.mx',
        telefono: '5556242000',
        cargo: 'Coordinador General CELEX',
        area: 'Unidad de Desarrollo Institucional (UDI) · UPIICSA',
      }).ok
    ).toBe(false);
  });

  it('[P0A2-04] Impide edición desde otros roles y registra eventos limpios en bitácora sin contraseñas', () => {
    // Sin sesión
    expect(
      userManagementService.updateUserAccount('coord-udi-celex-01', {
        nombre: 'Intento Anónimo',
        correo: 'anon@ipn.mx',
      }).ok
    ).toBe(false);

    // COORDINADOR bloqueado
    expect(authService.login('udi.celex.upiicsa@ipn.mx', coordSecret).success).toBe(true);
    expect(
      userManagementService.updateUserAccount('admin-ventanilla-01', {
        nombre: 'Intento Coord',
        correo: 'hack.coord@ipn.mx',
      }).ok
    ).toBe(false);
    authService.logout('MANUAL');

    // ADMINISTRATIVO bloqueado
    expect(authService.login('ventanilla.celex@ipn.mx', ventSecret).success).toBe(true);
    expect(
      userManagementService.updateUserAccount('coord-udi-celex-01', {
        nombre: 'Intento Administ',
        correo: 'hack.vent@ipn.mx',
      }).ok
    ).toBe(false);
    authService.logout('MANUAL');

    // DOCENTE bloqueado
    expect(authService.login('rvanceg@ipn.mx', docSecret).success).toBe(true);
    expect(
      userManagementService.updateUserAccount('coord-udi-celex-01', {
        nombre: 'Intento Docente',
        correo: 'hack.doc@ipn.mx',
      }).ok
    ).toBe(false);
    authService.logout('MANUAL');

    // ALUMNO bloqueado
    expect(authService.login('2023600123', aluSecret).success).toBe(true);
    expect(
      userManagementService.updateUserAccount('coord-udi-celex-01', {
        nombre: 'Intento Alumno',
        correo: 'hack.alu@ipn.mx',
      }).ok
    ).toBe(false);
    authService.logout('MANUAL');

    // ADMIN sí edita y queda registro en bitácora sin secretos
    expect(authService.login('admin.celex@ipn.mx', adminSecret).success).toBe(true);
    const okEdit = userManagementService.updateUserAccount('admin-ventanilla-01', {
      nombre: 'Lic. Patricia Morales E.',
      correo: 'ventanilla.actualizada@ipn.mx',
      telefono: '5556242099',
    });
    expect(okEdit.ok).toBe(true);

    const eventsRes = userManagementService.listUserManagementEvents(30);
    expect(eventsRes.ok).toBe(true);
    if (eventsRes.ok) {
      const actions = eventsRes.data.map((e) => e.accion);
      expect(actions).toContain('USER_ACCOUNT_UPDATED');
      expect(actions).toContain('USER_PRIVILEGE_ACTION_DENIED');
    }

    const serializedAudit = JSON.stringify(dbRepository.getAuditLogs());
    const rawCreds = localStorage.getItem(LOCAL_CREDENTIALS_STORAGE_KEY) || '';
    for (const secret of [adminSecret, coordSecret, ventSecret, docSecret, aluSecret]) {
      expect(serializedAudit).not.toContain(secret);
      expect(rawCreds).not.toContain(secret);
    }
  });

  it('[P0A2-05] Auditoría visual: botón Editar, confirmación, KPIs uniformes y retiro de etiquetas técnicas en tabla', () => {
    const root = resolve(process.cwd(), 'src');
    const viewSrc = readFileSync(
      resolve(root, 'layer1_presentation/components/coordination/CoordinationUserManagementView.tsx'),
      'utf8'
    );
    const cssSrc = readFileSync(resolve(root, 'index.css'), 'utf8');

    // Botón Editar, modal y confirmación presentes
    expect(viewSrc).toContain('Editar usuario');
    expect(viewSrc).toContain('Confirmar edición');
    expect(viewSrc).toContain('userManagementService.updateUserAccount');

    // Etiquetas técnicas retiradas de la presentación de la tabla (conservadas internamente en capa 2)
    expect(viewSrc).not.toContain('{acc.origen}');
    expect(viewSrc).not.toContain('BASELINE_DEMO');
    expect(viewSrc).not.toContain('BOOTSTRAP_LOCAL');
    expect(viewSrc).not.toContain('DIRECTORIO_DOCENTE');

    // Distribución uniforme de los 6 indicadores (CSS responsivo claro/oscuro)
    expect(viewSrc).toContain('className="user-mgmt-kpi-grid"');
    expect(cssSrc).toContain('.user-mgmt-kpi-grid');
    expect(cssSrc).toContain('repeat(6, minmax(0, 1fr))');
  });
});
