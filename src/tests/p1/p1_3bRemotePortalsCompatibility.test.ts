// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// PRUEBAS AUTOMATIZADAS — INC-P1.3B-003 Y COMPATIBILIDAD DE PORTALES REMOTOS
// (DOCENTE, ADMINISTRATIVO Y ALUMNO EN SUPABASE_AUTH)
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AuthSession } from '../../types';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import {
  setAuthConfigInputOverrideForTests,
  setAuthModeOverrideForTests,
} from '../../layer2_business/authModeConfig';
import { TeacherPortalView } from '../../layer1_presentation/components/teacher/TeacherPortalView';
import { RemoteTeacherPendingViews } from '../../layer1_presentation/components/teacher/RemoteTeacherPendingViews';
import { AdministrativePortalView } from '../../layer1_presentation/components/administrative/AdministrativePortalView';
import { StudentProfileView } from '../../layer1_presentation/components/StudentProfileView';
import { UnifiedPortalsView } from '../../layer1_presentation/pages/UnifiedPortalsView';
import { StudentDashboard } from '../../layer1_presentation/pages/StudentDashboard';

const REMOTE_CONFIG: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'https://ggfososkxgadtzomitxb.supabase.co',
  rawSupabaseKey: 'sb_publishable_p1_3b_remote_portals_test_001',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'development',
  nodeEnv: 'development',
  hostname: '127.0.0.1',
};

function makeRemoteTeacherSession(overrides?: Partial<NonNullable<AuthSession['user']>>): AuthSession {
  return {
    isAuthenticated: true,
    authMode: 'SUPABASE_AUTH',
    accountStatus: 'LINKED_ACTIVE',
    user: {
      authUserId: '55555555-5555-4555-8555-555555555555',
      id: 'prof-remoto-01',
      teacherId: 'prof-remoto-01',
      identificador: 'prof-remoto-01',
      nombre: 'Mtro. Docente Prueba Remoto',
      correo: 'docente.prueba@example.com',
      correoAuth: 'docente.prueba@example.com',
      telefono: '5556242055',
      rol: 'DOCENTE',
      ...overrides,
    },
  };
}

function makeRemoteAdminStaffSession(): AuthSession {
  return {
    isAuthenticated: true,
    authMode: 'SUPABASE_AUTH',
    accountStatus: 'LINKED_ACTIVE',
    user: {
      authUserId: '66666666-6666-4666-8666-666666666666',
      id: '66666666-6666-4666-8666-666666666666',
      identificador: 'ventanilla.prueba@example.com',
      nombre: 'Analista Ventanilla Remoto',
      correo: 'ventanilla.prueba@example.com',
      correoAuth: 'ventanilla.prueba@example.com',
      telefono: '5556242066',
      cargo: 'Analista de Control Escolar',
      area: 'Ventanilla CELEX UPIICSA',
      extension: '70120',
      horarioAtencion: 'L-V 09:00-15:00',
      rol: 'ADMINISTRATIVO',
    },
  };
}

function makeRemoteStudentSession(): AuthSession {
  return {
    isAuthenticated: true,
    authMode: 'SUPABASE_AUTH',
    accountStatus: 'LINKED_ACTIVE',
    user: {
      authUserId: '77777777-7777-4777-8777-777777777777',
      id: 'alu-remoto-01',
      identificador: '2026600123',
      boleta: '2026600123',
      rfc: 'ALUM010101ABC',
      nombre: 'Estudiante Prueba Remoto',
      correo: 'alumno.prueba@example.com',
      correoAuth: 'alumno.prueba@example.com',
      telefono: '5556242077',
      tipoAspirante: 'INTERNO_IPN',
      carrera: 'Ingeniería en Informática',
      rol: 'ALUMNO',
    },
  };
}

describe('INC-P1.3B-003 — Compatibilidad de portales DOCENTE, ADMINISTRATIVO y ALUMNO en SUPABASE_AUTH', () => {
  beforeEach(() => {
    setAuthModeOverrideForTests(null);
    setAuthConfigInputOverrideForTests(REMOTE_CONFIG);
  });

  afterEach(() => {
    setAuthConfigInputOverrideForTests(null);
    setAuthModeOverrideForTests(null);
  });

  it('[DOCENTE-01] TeacherPortalView en SUPABASE_AUTH habilita Inicio con perfil verificado y elimina el bloqueo de modo demostrativo', () => {
    const html = renderToStaticMarkup(
      React.createElement(TeacherPortalView, {
        session: makeRemoteTeacherSession(),
        activeTab: 'inicio',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );

    expect(html).toContain('remote-teacher-home');
    expect(html).toContain('Mtro. Docente Prueba Remoto');
    expect(html).toContain('docente.prueba@example.com');
    expect(html).toContain('prof-remoto-01');
    expect(html).not.toContain('Acceso restringido al personal docente');
    expect(html).not.toContain('modo demostrativo');
    expect(html).not.toContain('Robert Vance');
    expect(html).not.toContain('Hans Weber');
  });

  it('[DOCENTE-02] TeacherPortalView en SUPABASE_AUTH renderiza Mi perfil con identidad verificada y estados vacíos honestos en módulos académicos pendientes', () => {
    const profileHtml = renderToStaticMarkup(
      React.createElement(TeacherPortalView, {
        session: makeRemoteTeacherSession(),
        activeTab: 'perfil',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(profileHtml).toContain('remote-teacher-profile');
    expect(profileHtml).toContain('Mtro. Docente Prueba Remoto');
    expect(profileHtml).toContain('docente.prueba@example.com');
    expect(profileHtml).toContain('5556242055');
    expect(profileHtml).toContain('prof-remoto-01');
    expect(profileHtml).toContain('55555555-5555-4555-8555-555555555555');

    // Fase P1.4A: Mis grupos y Mis horarios están integrados con Supabase (RLS por profesor_id)
    const groupsHtml = renderToStaticMarkup(
      React.createElement(TeacherPortalView, {
        session: makeRemoteTeacherSession(),
        activeTab: 'grupos',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(groupsHtml).toContain('remote-teacher-groups');
    expect(groupsHtml).not.toContain('Acceso restringido al personal docente');
    expect(groupsHtml).not.toContain('Robert Vance');

    const scheduleHtml = renderToStaticMarkup(
      React.createElement(TeacherPortalView, {
        session: makeRemoteTeacherSession(),
        activeTab: 'horarios',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(scheduleHtml).toContain('remote-teacher-schedule');
    expect(scheduleHtml).not.toContain('Acceso restringido al personal docente');
    expect(scheduleHtml).not.toContain('Robert Vance');

    // Fase P1.4B: Alumnos inscritos por grupo está integrado vía get_teacher_course_students
    const teacherStudentsHtml = renderToStaticMarkup(
      React.createElement(TeacherPortalView, {
        session: makeRemoteTeacherSession(),
        activeTab: 'alumnos',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(teacherStudentsHtml).toContain('remote-teacher-students');
    expect(teacherStudentsHtml).not.toContain('Acceso restringido al personal docente');

    // Fase P1.4C: Asistencias y evaluaciones MT/FN conectadas a RPCs remotas
    const teacherAttHtml = renderToStaticMarkup(
      React.createElement(TeacherPortalView, {
        session: makeRemoteTeacherSession(),
        activeTab: 'asistencias',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(teacherAttHtml).toContain('remote-teacher-attendance');

    const teacherEvalHtml = renderToStaticMarkup(
      React.createElement(TeacherPortalView, {
        session: makeRemoteTeacherSession(),
        activeTab: 'evaluaciones',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(teacherEvalHtml).toContain('remote-teacher-evaluations');

    const pendingTabs = [
      'historial',
      'notificaciones',
      'ayuda',
    ] as const;

    for (const tab of pendingTabs) {
      const tabHtml = renderToStaticMarkup(
        React.createElement(TeacherPortalView, {
          session: makeRemoteTeacherSession(),
          activeTab: tab,
          onNavigate: () => {},
          onRefreshData: () => {},
        })
      );
      expect(tabHtml).toContain(`remote-teacher-pending-${tab}`);
      expect(tabHtml).not.toContain('Acceso restringido al personal docente');
      expect(tabHtml).not.toContain('Robert Vance');
    }
  });

  it('[DOCENTE-03] TeacherPortalView y RemoteTeacherPendingViews mantienen denegación fail-closed ante sesiones inválidas, otros roles o sin teacherId vinculado', () => {
    const unauthHtml = renderToStaticMarkup(
      React.createElement(TeacherPortalView, {
        session: { isAuthenticated: false, authMode: 'SUPABASE_AUTH', user: null },
        activeTab: 'inicio',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(unauthHtml).toContain('Acceso restringido al personal docente');
    expect(unauthHtml).toContain('Supabase Auth');
    expect(unauthHtml).not.toContain('Robert Vance');

    const wrongRoleHtml = renderToStaticMarkup(
      React.createElement(TeacherPortalView, {
        session: makeRemoteStudentSession(),
        activeTab: 'inicio',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(wrongRoleHtml).toContain('Acceso restringido al personal docente');

    const unlinkedTeacherHtml = renderToStaticMarkup(
      React.createElement(RemoteTeacherPendingViews, {
        session: makeRemoteTeacherSession({ id: '', teacherId: undefined }),
        activeTab: 'inicio',
        onNavigate: () => {},
      })
    );
    expect(unlinkedTeacherHtml).toContain('remote-teacher-unauthorized');
  });

  it('[DOCENTE-04] UnifiedPortalsView renderiza el Portal docente completo con sesión SUPABASE_AUTH y preserva el contenedor responsivo móvil', () => {
    const html = renderToStaticMarkup(
      React.createElement(UnifiedPortalsView, {
        session: makeRemoteTeacherSession(),
        activities: [],
        teachers: [],
        students: [],
        enrollments: [],
        announcements: [],
        requests: [],
        onRefreshData: () => {},
        onOpenPreRegister: () => {},
        onOpenSaes: () => {},
        onLogout: () => {},
        initialDocenteTab: 'inicio',
      })
    );

    expect(html).toContain('portal-student-mobile-full');
    expect(html).toContain('Portal docente');
    expect(html).toContain('Mtro. Docente Prueba Remoto');
    expect(html).toContain('remote-teacher-home');
    expect(html).not.toContain('Acceso restringido al personal docente');
  });

  it('[PREV-ADMINISTRATIVO-01] AdministrativePortalView en SUPABASE_AUTH habilita Inicio, Mi perfil y vistas pendientes honestas para ADMINISTRATIVO sin bloquear por authorizeLocalOperation', () => {
    const homeHtml = renderToStaticMarkup(
      React.createElement(AdministrativePortalView, {
        session: makeRemoteAdminStaffSession(),
        activeTab: 'inicio',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(homeHtml).toContain('remote-administrative-home');
    expect(homeHtml).toContain('Analista Ventanilla Remoto');
    expect(homeHtml).toContain('ventanilla.prueba@example.com');
    expect(homeHtml).not.toContain('Acceso restringido al personal administrativo');

    const profileHtml = renderToStaticMarkup(
      React.createElement(AdministrativePortalView, {
        session: makeRemoteAdminStaffSession(),
        activeTab: 'perfil',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(profileHtml).toContain('remote-administrative-profile');
    expect(profileHtml).toContain('Analista de Control Escolar');
    expect(profileHtml).toContain('70120');

    const solicitudesHtml = renderToStaticMarkup(
      React.createElement(AdministrativePortalView, {
        session: makeRemoteAdminStaffSession(),
        activeTab: 'solicitudes',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(solicitudesHtml).toContain('remote-administrative-solicitudes');

    const pendingHtml = renderToStaticMarkup(
      React.createElement(AdministrativePortalView, {
        session: makeRemoteAdminStaffSession(),
        activeTab: 'reportes',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(pendingHtml).toContain('remote-administrative-pending-reportes');

    // Rechazo fail-closed para rol DOCENTE intentando entrar a AdministrativePortalView
    const deniedHtml = renderToStaticMarkup(
      React.createElement(AdministrativePortalView, {
        session: makeRemoteTeacherSession(),
        activeTab: 'inicio',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(deniedHtml).toContain('Acceso restringido al personal administrativo');
  });

  it('[PREV-ALUMNO-01] Portal del alumno en SUPABASE_AUTH muestra identidad remota verificada y elimina por completo datos demostrativos hardcodeados', () => {
    const homeHtml = renderToStaticMarkup(
      React.createElement(UnifiedPortalsView, {
        session: makeRemoteStudentSession(),
        activities: [],
        teachers: [],
        students: [],
        enrollments: [],
        announcements: [],
        requests: [],
        onRefreshData: () => {},
        onOpenPreRegister: () => {},
        onOpenSaes: () => {},
        onLogout: () => {},
        initialStudentTab: 'inicio',
      })
    );
    expect(homeHtml).toContain('remote-student-home');
    expect(homeHtml).toContain('Estudiante Prueba Remoto');
    expect(homeHtml).toContain('2026600123');
    // Cero datos demostrativos fijos
    expect(homeHtml).not.toContain('ING-B3-01');
    expect(homeHtml).not.toContain('SISAE-CELEX-2026-0842');
    expect(homeHtml).not.toContain('Mtro. Roberto Gómez');
    expect(homeHtml).not.toContain('9.2');

    const profileHtml = renderToStaticMarkup(
      React.createElement(StudentProfileView, {
        session: makeRemoteStudentSession(),
      })
    );
    expect(profileHtml).toContain('remote-student-profile');
    expect(profileHtml).toContain('Estudiante Prueba Remoto');
    expect(profileHtml).toContain('alumno.prueba@example.com');
    expect(profileHtml).not.toContain('No fue posible acceder al perfil');

    const pendingNotifHtml = renderToStaticMarkup(
      React.createElement(UnifiedPortalsView, {
        session: makeRemoteStudentSession(),
        activities: [],
        teachers: [],
        students: [],
        enrollments: [],
        announcements: [],
        requests: [],
        onRefreshData: () => {},
        onOpenPreRegister: () => {},
        onOpenSaes: () => {},
        onLogout: () => {},
        initialStudentTab: 'notificaciones',
      })
    );
    expect(pendingNotifHtml).toContain('remote-student-pending-notificaciones');
    expect(pendingNotifHtml).not.toContain('IPN-UPIICSA-CELEX-2025-0419');
    expect(pendingNotifHtml).not.toContain('Constancias');

    const legacyDashHtml = renderToStaticMarkup(
      React.createElement(StudentDashboard, {
        session: makeRemoteStudentSession(),
        activities: [],
        enrollments: [],
        onViewActivityDetails: () => {},
        onRefreshData: () => {},
        onOpenPreRegister: () => {},
        initialTab: 'PERFIL',
      })
    );
    expect(legacyDashHtml).toContain('remote-student-profile');
  });

  it('[ISOLATION-01] Conserva el aislamiento de DEMO_ISOLATED y garantiza que las vistas remotas nunca importan repositorios locales ni secretos', () => {
    setAuthConfigInputOverrideForTests(null);
    setAuthModeOverrideForTests('DEMO_ISOLATED');

    // En DEMO_ISOLATED, sin sesión docente demo válida, TeacherPortalView conserva su guarda original
    const demoDeniedHtml = renderToStaticMarkup(
      React.createElement(TeacherPortalView, {
        session: { isAuthenticated: false, authMode: 'DEMO_ISOLATED', user: null },
        activeTab: 'inicio',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(demoDeniedHtml).toContain('Acceso restringido al personal docente');
    expect(demoDeniedHtml).toContain('modo demostrativo');

    const remoteViewFiles = [
      'src/layer1_presentation/components/teacher/RemoteTeacherPendingViews.tsx',
      'src/layer1_presentation/components/administrative/RemoteAdministrativePendingViews.tsx',
      'src/layer1_presentation/components/RemoteStudentPendingViews.tsx',
    ];
    for (const rel of remoteViewFiles) {
      const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(codeOnly).not.toMatch(/from\s+['"][^'"]*dbRepository['"]/);
      expect(codeOnly).not.toMatch(/from\s+['"][^'"]*teacherPortalService['"]/);
      expect(codeOnly).not.toMatch(/from\s+['"][^'"]*adminPortalService['"]/);
      expect(codeOnly).not.toMatch(/from\s+['"][^'"]*authService['"]/);
      expect(codeOnly).not.toContain('password_hash');
      expect(codeOnly).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
    }
  });
});
