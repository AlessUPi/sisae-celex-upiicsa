// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// PRUEBAS AUTOMATIZADAS — INC-P1.3B-005 / MIGRACIÓN 07
// (SEMESTRE, TURNO Y EGRESADO EN AUTORREGISTRO, MI PERFIL Y GESTIÓN DE USUARIOS)
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import {
  setAuthConfigInputOverrideForTests,
  setAuthModeOverrideForTests,
} from '../../layer2_business/authModeConfig';
import {
  formatStudentSemesterDisplay,
  formatStudentTurnoDisplay,
  getAvailableSemestersForCareer,
  GRADUATE_SEMESTER_OPTION_VALUE,
  SCHOOL_TURNOS_IPN,
  TURNO_NO_APLICA,
  validateStudentAcademicRegistration,
} from '../../layer2_business/studentAcademicProfileRules';
import { authService } from '../../layer2_business/authService';
import { dbRepository } from '../../layer3_data/dbRepository';
import { AuthModal } from '../../layer1_presentation/components/AuthModal';
import { RemoteStudentPendingViews } from '../../layer1_presentation/components/RemoteStudentPendingViews';
import {
  handleAdminUserManagementRequest,
  SlidingWindowRateLimiter,
  type AdminUserDbPort,
  type AuthAdminPort,
  type DbRoleRow,
  type DbStudentRow,
} from '../../../supabase/functions/admin-user-management/core';

const REMOTE_CONFIG: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'https://ggfososkxgadtzomitxb.supabase.co',
  rawSupabaseKey: 'sb_publishable_p1_3b005_synthetic_key_001',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'development',
  nodeEnv: 'development',
  hostname: '127.0.0.1',
};

function makeMinimalEdgeHarness() {
  const ADMIN_UID = '11111111-1111-4111-8111-111111111111';
  const authUsers = new Map<string, { id: string; email: string; banned_until: string | null }>([
    [ADMIN_UID, { id: ADMIN_UID, email: 'admin.celex@ipn.mx', banned_until: null }],
  ]);
  const roles = new Map<string, DbRoleRow>([
    [
      ADMIN_UID,
      {
        auth_user_id: ADMIN_UID,
        role: 'ADMIN',
        student_id: null,
        teacher_id: null,
        is_active: true,
        session_invalidated_at: null,
        created_at: '2026-12-05T12:00:00.000Z',
        updated_at: '2026-12-05T12:00:00.000Z',
      },
    ],
  ]);
  const students = new Map<string, DbStudentRow & { estado_administrativo: string }>();
  let seq = 1;

  const authAdmin: AuthAdminPort = {
    getUserByToken: async (tok) => (tok === 'tok-admin' ? authUsers.get(ADMIN_UID) ?? null : null),
    listAllAuthUsers: async () => Array.from(authUsers.values()),
    getAuthUserById: async (uid) => authUsers.get(uid) ?? null,
    findAuthUserByEmail: async (email) =>
      Array.from(authUsers.values()).find((u) => u.email.toLowerCase() === email.toLowerCase()) ?? null,
    createUser: async ({ email }) => {
      seq += 1;
      const id = `99999999-9999-4999-8999-${String(seq).padStart(12, '0')}`;
      authUsers.set(id, { id, email, banned_until: null });
      return { id, email, created_at: '2026-12-06T12:00:00.000Z' };
    },
    updateUserById: async () => {},
    revokeUserRefreshTokensOfficial: async () => ({ revoked: true, method: 'ADMIN_SIGNOUT_GLOBAL' }),
    deleteUser: async (uid) => {
      authUsers.delete(uid);
    },
    triggerPasswordRecovery: async () => {},
  };

  const db: AdminUserDbPort = {
    getRoleByAuthUserId: async (uid) => roles.get(uid) ?? null,
    listAllDirectoryData: async () => ({
      roles: Array.from(roles.values()),
      staffProfiles: [],
      teachers: [],
      students: Array.from(students.values()),
      activeLanguages: ['Inglés'],
      activeCareers: ['Ingeniería en Informática', 'Ingeniería Industrial'],
    }),
    listUserAuditEvents: async () => [],
    listPendingReconciliations: async () => [],
    findEmailOrIdentifierConflicts: async () => ({ linkedConflict: false }),
    claimIdempotencyKey: async () => ({ outcome: 'CLAIMED' }),
    completeIdempotencyKey: async () => {},
    enqueueAuthReconciliation: async () => '88888888-8888-4888-8888-000000000001',
    resolveAuthReconciliation: async () => true,
    createUserProfileAtomic: async (params) => {
      const studentId = `alu-${seq}`;
      const isExternal = params.tipoAspirante === 'EXTERNO';
      const initialAdminStatus = !isExternal && params.esEgresado ? 'EGRESADO' : 'ACTIVO';
      students.set(studentId, {
        id: studentId,
        boleta: params.boleta ?? params.rfc ?? studentId,
        rfc: params.rfc ?? '',
        tipo_aspirante: params.tipoAspirante ?? 'INTERNO_IPN',
        nombre_completo: params.nombre,
        correo: params.correo,
        telefono: params.telefono ?? null,
        carrera: params.carrera ?? 'Público Externo / Otra Institución',
        semestre: params.semestre ?? null,
        turno: params.turno ?? 'No aplica',
        fecha_registro: '2026-12-06',
        estado_administrativo: initialAdminStatus,
      });
      roles.set(params.targetAuthUserId, {
        auth_user_id: params.targetAuthUserId,
        role: 'ALUMNO',
        student_id: studentId,
        teacher_id: null,
        is_active: true,
        session_invalidated_at: null,
        created_at: '2026-12-06T12:00:00.000Z',
        updated_at: '2026-12-06T12:00:00.000Z',
      });
      return {
        auth_user_id: params.targetAuthUserId,
        role: 'ALUMNO',
        student_id: studentId,
        teacher_id: null,
        linked_existing: false,
      };
    },
    updateUserProfileAtomic: async (params) => {
      const r = roles.get(params.targetAuthUserId);
      const stu = r?.student_id ? students.get(r.student_id) : undefined;
      if (stu) {
        // Preserva estado_administrativo existente sin modificarlo automáticamente
        students.set(stu.id, {
          ...stu,
          nombre_completo: params.nombre,
          correo: params.correo,
          carrera: params.carrera ?? stu.carrera,
          semestre: params.semestre !== undefined ? params.semestre : stu.semestre,
          turno: params.turno ?? stu.turno,
        });
      }
      return { auth_user_id: params.targetAuthUserId, role: 'ALUMNO', role_changed: false };
    },
    setUserActiveAtomic: async (params) => {
      const r = roles.get(params.targetAuthUserId)!;
      roles.set(params.targetAuthUserId, { ...r, is_active: params.isActive });
      return {
        auth_user_id: params.targetAuthUserId,
        role: r.role,
        previous_active: r.is_active,
        is_active: params.isActive,
      };
    },
    markPasswordResetAtomic: async () => new Date().toISOString(),
    recordAuditEvent: async () => {},
  };

  return {
    students,
    roles,
    invoke: (action: string, payload: Record<string, unknown>) =>
      handleAdminUserManagementRequest(
        {
          method: 'POST',
          origin: 'https://sisae-celex.vercel.app',
          authorization: 'Bearer tok-admin',
          body: { action, payload },
        },
        { authAdmin, db, rateLimiter: new SlidingWindowRateLimiter() }
      ),
  };
}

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

describe('INC-P1.3B-005 / Migración 07 — Semestre, Turno y Egresado IPN', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', new IsolatedMemoryStorage());
    setAuthConfigInputOverrideForTests(null);
    setAuthModeOverrideForTests('DEMO_ISOLATED');
  });

  afterEach(() => {
    authService.logout('MANUAL');
    vi.unstubAllGlobals();
    setAuthConfigInputOverrideForTests(null);
    setAuthModeOverrideForTests(null);
  });

  it('[005-01] Reglas puras: exige semestre y turno (Matutino/Vespertino) a IPN cursando sin defaults; acepta Egresado IPN y Externo con NULL / No aplica', () => {
    // No asume duración fija de 8 para las 6 carreras actuales mientras no exista columna configurable
    expect(getAvailableSemestersForCareer({ nombre: 'Ingeniería en Informática' })).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
    // Respeta maxSemestres configurable si viene en el objeto carrera
    expect(getAvailableSemestersForCareer({ nombre: 'Maestría Test', maxSemestres: 4 })).toEqual([1, 2, 3, 4]);
    expect(SCHOOL_TURNOS_IPN).toEqual(['Matutino', 'Vespertino']);

    // Rechazos IPN cursando sin semestre o sin turno o con turno 'No aplica'
    expect(
      validateStudentAcademicRegistration({ tipoAspirante: 'INTERNO_IPN', semestre: null, turno: 'Matutino' }).ok
    ).toBe(false);
    expect(
      validateStudentAcademicRegistration({ tipoAspirante: 'INTERNO_IPN', semestre: 4, turno: '' }).ok
    ).toBe(false);
    expect(
      validateStudentAcademicRegistration({ tipoAspirante: 'INTERNO_IPN', semestre: 4, turno: TURNO_NO_APLICA }).ok
    ).toBe(false);
    expect(
      validateStudentAcademicRegistration({ tipoAspirante: 'INTERNO_IPN', semestre: 13, turno: 'Matutino' }).ok
    ).toBe(false);

    // Alumno IPN válido
    const ipnOk = validateStudentAcademicRegistration({
      tipoAspirante: 'INTERNO_IPN',
      semestre: 6,
      turno: 'Vespertino',
    });
    expect(ipnOk.ok).toBe(true);
    if (ipnOk.ok) {
      expect(ipnOk.data).toEqual({
        semestre: 6,
        turno: 'Vespertino',
        esEgresado: false,
        initialAdminStatus: 'ACTIVO',
      });
    }

    // Egresado IPN: semestre NULL, turno 'No aplica', estado 'EGRESADO'
    const egrOk = validateStudentAcademicRegistration({
      tipoAspirante: 'INTERNO_IPN',
      semestre: null,
      esEgresado: true,
      turno: TURNO_NO_APLICA,
    });
    expect(egrOk.ok).toBe(true);
    if (egrOk.ok) {
      expect(egrOk.data).toEqual({
        semestre: null,
        turno: 'No aplica',
        esEgresado: true,
        initialAdminStatus: 'EGRESADO',
      });
    }
    // Egresado con semestre numérico o turno escolar -> rechazado
    expect(
      validateStudentAcademicRegistration({
        tipoAspirante: 'INTERNO_IPN',
        semestre: 8,
        esEgresado: true,
        turno: 'No aplica',
      }).ok
    ).toBe(false);
    expect(
      validateStudentAcademicRegistration({
        tipoAspirante: 'INTERNO_IPN',
        semestre: null,
        esEgresado: true,
        turno: 'Matutino',
      }).ok
    ).toBe(false);

    // Externo: semestre NULL, turno 'No aplica', estado 'ACTIVO'
    const extOk = validateStudentAcademicRegistration({
      tipoAspirante: 'EXTERNO',
      semestre: null,
      turno: '',
    });
    expect(extOk.ok).toBe(true);
    if (extOk.ok) {
      expect(extOk.data).toEqual({
        semestre: null,
        turno: 'No aplica',
        esEgresado: false,
        initialAdminStatus: 'ACTIVO',
      });
    }
    expect(
      validateStudentAcademicRegistration({ tipoAspirante: 'EXTERNO', semestre: 1, turno: 'No aplica' }).ok
    ).toBe(false);
    expect(
      validateStudentAcademicRegistration({ tipoAspirante: 'EXTERNO', semestre: null, turno: 'Matutino' }).ok
    ).toBe(false);

    expect(
      formatStudentSemesterDisplay({ tipoAspirante: 'INTERNO_IPN', semestre: null, estadoAdministrativo: 'EGRESADO' })
    ).toBe('Egresado');
    expect(formatStudentSemesterDisplay({ tipoAspirante: 'EXTERNO', semestre: null })).toBe('No aplica (Externo)');
    expect(formatStudentTurnoDisplay({ tipoAspirante: 'EXTERNO', turno: 'No aplica' })).toBe('No aplica');
    expect(GRADUATE_SEMESTER_OPTION_VALUE).toBe('EGRESADO');
  });

  it('[005-02] Edge Function (core.ts) valida creación y edición de IPN, Egresado y Externo, rechaza valores inválidos (HTTP 400) y preserva estado_administrativo existente', async () => {
    const h = makeMinimalEdgeHarness();

    // Rechazo servidor: IPN sin semestre ni turno -> HTTP 400 (cero defaults silenciosos)
    const missingSem = await h.invoke('CREATE_USER', {
      rol: 'ALUMNO',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026609001',
      rfc: 'IPNX010101AA1',
      nombre: 'Alumno Sin Semestre',
      correo: 'sin.semestre@example.com',
      carrera: 'Ingeniería en Informática',
      password: 'StrongPassword#2026',
      confirmPassword: 'StrongPassword#2026',
    });
    expect(missingSem.status).toBe(400);
    expect(missingSem.body.code).toBe('INVALID_SEMESTER');

    // Rechazo servidor: Externo con turno Matutino -> HTTP 400
    const badExt = await h.invoke('CREATE_USER', {
      rol: 'ALUMNO',
      tipoAspirante: 'EXTERNO',
      rfc: 'EXTX010101AA2',
      nombre: 'Externo Invalido',
      correo: 'ext.invalido@example.com',
      semestre: null,
      turno: 'Matutino',
      password: 'StrongPassword#2026',
      confirmPassword: 'StrongPassword#2026',
    });
    expect(badExt.status).toBe(400);
    expect(badExt.body.code).toBe('INVALID_EXTERNAL_TURNO');

    // Alta válida: Alumno IPN (semestre 5, Vespertino)
    const ipnRes = await h.invoke('CREATE_USER', {
      rol: 'ALUMNO',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026609002',
      rfc: 'IPNX010101AA3',
      nombre: 'Alumno IPN Cinco',
      correo: 'ipn.cinco@example.com',
      carrera: 'Ingeniería en Informática',
      semestre: 5,
      turno: 'Vespertino',
      password: 'StrongPassword#2026',
      confirmPassword: 'StrongPassword#2026',
    });
    expect(ipnRes.status).toBe(201);
    const ipnUid = (ipnRes.body.data as { authUserId: string; studentId: string }).authUserId;
    const ipnStuId = (ipnRes.body.data as { studentId: string }).studentId;
    expect(h.students.get(ipnStuId)?.semestre).toBe(5);
    expect(h.students.get(ipnStuId)?.turno).toBe('Vespertino');
    expect(h.students.get(ipnStuId)?.estado_administrativo).toBe('ACTIVO');

    // Alta válida: Egresado IPN (semestre NULL, turno No aplica, estado EGRESADO, cuenta Auth activa)
    const egrRes = await h.invoke('CREATE_USER', {
      rol: 'ALUMNO',
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2021609003',
      rfc: 'EGRX010101AA4',
      nombre: 'Egresado IPN Uno',
      correo: 'egresado.uno@example.com',
      carrera: 'Ingeniería Industrial',
      semestre: null,
      turno: 'No aplica',
      esEgresado: true,
      password: 'StrongPassword#2026',
      confirmPassword: 'StrongPassword#2026',
    });
    expect(egrRes.status).toBe(201);
    const egrStuId = (egrRes.body.data as { studentId: string }).studentId;
    const egrUid = (egrRes.body.data as { authUserId: string }).authUserId;
    expect(h.students.get(egrStuId)?.semestre).toBeNull();
    expect(h.students.get(egrStuId)?.turno).toBe('No aplica');
    expect(h.students.get(egrStuId)?.estado_administrativo).toBe('EGRESADO');
    expect(h.roles.get(egrUid)?.is_active).toBe(true);

    // Alta válida: Externo (semestre NULL, turno No aplica, estado ACTIVO)
    const extRes = await h.invoke('CREATE_USER', {
      rol: 'ALUMNO',
      tipoAspirante: 'EXTERNO',
      rfc: 'EXTX010101AA5',
      nombre: 'Aspirante Externo Uno',
      correo: 'externo.uno@example.com',
      semestre: null,
      turno: 'No aplica',
      password: 'StrongPassword#2026',
      confirmPassword: 'StrongPassword#2026',
    });
    expect(extRes.status).toBe(201);
    const extStuId = (extRes.body.data as { studentId: string }).studentId;
    expect(h.students.get(extStuId)?.semestre).toBeNull();
    expect(h.students.get(extStuId)?.turno).toBe('No aplica');
    expect(h.students.get(extStuId)?.estado_administrativo).toBe('ACTIVO');

    // Conservación de estado_administrativo existente al editar semestre/turno
    const stuBefore = h.students.get(ipnStuId)!;
    h.students.set(ipnStuId, { ...stuBefore, estado_administrativo: 'BAJA_TEMPORAL' });
    const editRes = await h.invoke('UPDATE_USER', {
      targetAuthUserId: ipnUid,
      nombre: 'Alumno IPN Editado',
      correo: 'ipn.cinco@example.com',
      semestre: 7,
      turno: 'Matutino',
      esEgresado: false,
    });
    expect(editRes.status).toBe(200);
    expect(h.students.get(ipnStuId)?.semestre).toBe(7);
    expect(h.students.get(ipnStuId)?.turno).toBe('Matutino');
    expect(h.students.get(ipnStuId)?.estado_administrativo).toBe('BAJA_TEMPORAL');

    // Separación de activación Auth vs estado_administrativo del expediente
    const deactRes = await h.invoke('SET_USER_ACTIVE', { targetAuthUserId: egrUid, isActive: false });
    expect(deactRes.status).toBe(200);
    expect(h.roles.get(egrUid)?.is_active).toBe(false);
    expect(h.students.get(egrStuId)?.estado_administrativo).toBe('EGRESADO');
  });

  it('[005-03] DEMO_ISOLATED: authService.registerStudent persiste IPN cursando, Egresado IPN y Externo sin defaults silenciosos', () => {
    dbRepository.getStudents();
    // IPN sin semestre -> rechazado
    const failIpn = authService.registerStudent({
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2026607701',
      rfc: 'DEMO010101AA1',
      nombreCompleto: 'Alumno Demo Sin Sem',
      correo: 'demo.sinsem@ipn.mx',
      telefono: '5512345678',
      carrera: 'Ingeniería en Informática',
      semestre: null,
      turno: 'Matutino',
      password: 'UniqueDemoPass#901',
      confirmPassword: 'UniqueDemoPass#901',
    });
    expect(failIpn.success).toBe(false);

    // Egresado IPN en DEMO_ISOLATED
    const okEgr = authService.registerStudent({
      tipoAspirante: 'INTERNO_IPN',
      boleta: '2020607702',
      rfc: 'DEMO010101AA2',
      nombreCompleto: 'Egresado Demo IPN',
      correo: 'egresado.demo@ipn.mx',
      telefono: '5512345679',
      carrera: 'Ingeniería Industrial',
      semestre: null,
      turno: 'No aplica',
      esEgresado: true,
      password: 'UniqueDemoPass#902',
      confirmPassword: 'UniqueDemoPass#902',
    });
    expect(okEgr.success).toBe(true);
    expect(okEgr.student?.semestre).toBeUndefined();
    expect(okEgr.student?.turno).toBe('No aplica');
    expect(okEgr.student?.estadoAdministrativo).toBe('EGRESADO');

    // Externo en DEMO_ISOLATED
    const okExt = authService.registerStudent({
      tipoAspirante: 'EXTERNO',
      rfc: 'EXTD010101AA3',
      nombreCompleto: 'Externo Demo CELEX',
      correo: 'externo.demo@gmail.com',
      telefono: '5512345680',
      carrera: 'Público Externo / Otra Institución',
      semestre: null,
      turno: 'No aplica',
      password: 'UniqueDemoPass#903',
      confirmPassword: 'UniqueDemoPass#903',
    });
    expect(okExt.success).toBe(true);
    expect(okExt.student?.semestre).toBeUndefined();
    expect(okExt.student?.turno).toBe('No aplica');
    expect(okExt.student?.estadoAdministrativo).toBe('ACTIVO');
  });

  it('[005-04] UI móvil/escritorio y estructura SQL de Migración 07 (cero sobrecargas antiguas, preservación 06B)', () => {
    setAuthModeOverrideForTests(null);
    setAuthConfigInputOverrideForTests(REMOTE_CONFIG);

    // AuthModal preserva layout móvil responsivo y clases de diálogo
    const modalHtml = renderToStaticMarkup(
      React.createElement(AuthModal, {
        isOpen: true,
        initialPortalContext: 'alumno',
        onClose: () => {},
        onSuccess: () => {},
      })
    );
    expect(modalHtml).toContain('responsive-modal-dialog');
    expect(modalHtml).toContain('auth-modal-dialog');

    // Mi perfil remoto muestra campos separados de Semestre/Situación y Turno
    const remoteProfileHtml = renderToStaticMarkup(
      React.createElement(RemoteStudentPendingViews, {
        session: {
          isAuthenticated: true,
          authMode: 'SUPABASE_AUTH',
          user: {
            authUserId: '77777777-7777-4777-8777-777777777777',
            id: 'alu-ext-1',
            identificador: 'EXTA010101BB1',
            rfc: 'EXTA010101BB1',
            nombre: 'Externo Remoto',
            correo: 'externo.remoto@example.com',
            tipoAspirante: 'EXTERNO',
            rol: 'ALUMNO',
          },
        },
        activeTab: 'perfil',
        onNavigate: () => {},
      })
    );
    expect(remoteProfileHtml).toContain('remote-student-profile-semester');
    expect(remoteProfileHtml).toContain('No aplica (Externo)');
    expect(remoteProfileHtml).toContain('remote-student-profile-turno');

    // Verificar estructuralmente Migración 07 (DROP sobrecargas previas + chequeo COUNT(*)=1)
    const mig07 = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20261206_phaseP1_3b_07_student_semester_turno_and_graduate.sql'),
      'utf8'
    );
    expect(mig07).toContain('DROP FUNCTION IF EXISTS public.complete_own_student_registration(');
    expect(mig07).toContain('DROP FUNCTION IF EXISTS public.admin_create_user_profile_atomic(');
    expect(mig07).toContain('DROP FUNCTION IF EXISTS public.admin_update_user_profile_atomic(');
    expect(mig07).toContain("IF v_cnt <> 1 THEN");
  });
});
