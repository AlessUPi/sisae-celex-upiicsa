// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// PRUEBAS AUTOMATIZADAS FASE P1.4C (T1–T4):
// ASISTENCIAS Y EVALUACIONES ACADÉMICAS REMOTAS (MT / FN)
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthSession } from '../../types';
import { setAuthConfigInputOverrideForTests } from '../../layer2_business/authModeConfig';
import {
  RemoteAcademicTrackingRepository,
  type CanonicalAttendanceStatus,
} from '../../layer3_data/remoteAcademicTrackingRepository';
import {
  CANONICAL_ATTENDANCE_LABELS,
  computeCanonicalAttendanceStats,
  formatCanonicalAttendanceStatus,
  RemoteAcademicTrackingService,
} from '../../layer2_business/remoteAcademicTrackingService';
import { RemoteTeacherAttendanceView } from '../../layer1_presentation/components/teacher/RemoteTeacherAttendanceView';
import { RemoteTeacherEvaluationsView } from '../../layer1_presentation/components/teacher/RemoteTeacherEvaluationsView';
import {
  RemoteStudentAcademicViews,
  RemoteStudentAttendanceSummaryCard,
} from '../../layer1_presentation/components/RemoteStudentAcademicViews';
import { RemoteAcademicSupervisionViews } from '../../layer1_presentation/components/coordination/RemoteAcademicSupervisionViews';

const SUPABASE_TEST_INPUT: NonNullable<Parameters<typeof setAuthConfigInputOverrideForTests>[0]> = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'https://ggfososkxgadtzomitxb.supabase.co',
  rawSupabaseKey: 'sb_publishable_p14c_test_key',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'test',
  nodeEnv: 'test',
  hostname: 'localhost',
};

function makeSession(rol: NonNullable<AuthSession['user']>['rol']): AuthSession {
  return {
    isAuthenticated: true,
    authMode: 'SUPABASE_AUTH',
    user: {
      id: rol === 'ALUMNO' ? 'alu-d00142a8b878403d' : rol === 'DOCENTE' ? 'prof-3c069139d372482b' : `staff-${rol.toLowerCase()}`,
      authUserId: `uid-${rol.toLowerCase()}`,
      teacherId: rol === 'DOCENTE' ? 'prof-3c069139d372482b' : undefined,
      identificador: rol === 'ALUMNO' ? '2022222222' : `${rol.toLowerCase()}@example.com`,
      nombre: `Usuario ${rol}`,
      rol,
      correo: `${rol.toLowerCase()}@example.com`,
      correoAuth: `${rol.toLowerCase()}@example.com`,
    },
  };
}

describe('Fase P1.4C — Asistencias y evaluaciones académicas remotas (T1–T4)', () => {
  beforeEach(() => {
    setAuthConfigInputOverrideForTests(SUPABASE_TEST_INPUT);
  });

  afterEach(() => {
    setAuthConfigInputOverrideForTests(null);
    vi.restoreAllMocks();
  });

  it('[P1.4C-01] Reglas puras de asistencia: 4 estados canónicos, JUSTIFICADO separado en denominador y Sin registros cuando total=0', () => {
    expect(CANONICAL_ATTENDANCE_LABELS).toEqual({
      PRESENTE: 'Presente',
      RETARDO: 'Retardo',
      AUSENTE: 'Ausente',
      JUSTIFICADO: 'Falta justificada',
    });
    expect(formatCanonicalAttendanceStatus('JUSTIFICADO')).toBe('Falta justificada');

    const empty = computeCanonicalAttendanceStats([]);
    expect(empty.total).toBe(0);
    expect(empty.porcentaje).toBeNull();
    expect(empty.displayLabel).toBe('Sin registros');

    const mixed = computeCanonicalAttendanceStats([
      { estatus: 'PRESENTE' as CanonicalAttendanceStatus },
      { estatus: 'RETARDO' as CanonicalAttendanceStatus },
      { estatus: 'AUSENTE' as CanonicalAttendanceStatus },
      { estatus: 'JUSTIFICADO' as CanonicalAttendanceStatus },
    ]);
    // PRESENTE(1) + RETARDO(1) = 2 de 4 totales => 50% (JUSTIFICADO NO cuenta como presencia)
    expect(mixed.total).toBe(4);
    expect(mixed.presentes).toBe(1);
    expect(mixed.retardos).toBe(1);
    expect(mixed.ausentes).toBe(1);
    expect(mixed.justificados).toBe(1);
    expect(mixed.presenciasEfectivas).toBe(2);
    expect(mixed.porcentaje).toBe(50);
    expect(mixed.displayLabel).toBe('50%');

    // 0% real cuando todas son ausencias o faltas justificadas (diferenciado de Sin registros)
    const zeroReal = computeCanonicalAttendanceStats([
      { estatus: 'AUSENTE' as CanonicalAttendanceStatus },
      { estatus: 'JUSTIFICADO' as CanonicalAttendanceStatus },
    ]);
    expect(zeroReal.total).toBe(2);
    expect(zeroReal.porcentaje).toBe(0);
    expect(zeroReal.displayLabel).toBe('0%');

    // Registros históricos incompatibles (isValidForMetrics: false) se excluyen del denominador sin falsear %
    const withAnomalous = computeCanonicalAttendanceStats([
      { estatus: 'PRESENTE' as CanonicalAttendanceStatus, isValidForMetrics: true },
      { estatus: 'AUSENTE' as CanonicalAttendanceStatus, isValidForMetrics: false },
      { estatus: 'INVALIDO' as unknown as CanonicalAttendanceStatus },
    ]);
    expect(withAnomalous.total).toBe(1);
    expect(withAnomalous.anomalousCount).toBe(2);
    expect(withAnomalous.porcentaje).toBe(100);
    expect(withAnomalous.displayLabel).toBe('100%');
  });

  it('[P1.4C-02] Fail-closed por rol en RemoteAcademicTrackingService (ningún rol no autorizado invoca RPCs remotas)', async () => {
    const rpcSpy = vi.fn(async () => ({ data: [], error: null }));
    const mockClient = { rpc: rpcSpy } as unknown as SupabaseClient;
    const repo = new RemoteAcademicTrackingRepository({ clientOverride: mockClient });
    const service = new RemoteAcademicTrackingService(repo);

    // Solo DOCENTE puede capturar asistencias o guardar/publicar evaluaciones
    for (const badRole of ['ALUMNO', 'COORDINADOR', 'ADMIN', 'ADMINISTRATIVO'] as const) {
      const s = makeSession(badRole);
      const r1 = await service.saveTeacherGroupAttendance(s, 'cur-vig-01', '2026-12-07', [
        { inscripcionId: 'enr-1', estatus: 'PRESENTE', expectedVersion: 0 },
      ]);
      expect(r1.ok).toBe(false);

      const r2 = await service.saveTeacherEvaluationDraft(s, {
        enrollmentId: 'enr-1',
        block: 'MT',
        criteria: { mt_uso_idioma: 30, mt_recepcion_auditiva: 20, mt_recepcion_escrita: 20, mt_ti_actividades: 10, mt_writing: 10 },
        expectedVersion: 0,
      });
      expect(r2.ok).toBe(false);

      const r3 = await service.publishTeacherEvaluation(s, { enrollmentId: 'enr-1', block: 'MT', expectedVersion: 0 });
      expect(r3.ok).toBe(false);
    }

    // Solo ALUMNO consulta resumen propio
    for (const badRole of ['DOCENTE', 'COORDINADOR', 'ADMIN', 'ADMINISTRATIVO'] as const) {
      const r = await service.loadStudentAcademicSummary(makeSession(badRole));
      expect(r.ok).toBe(false);
    }

    // Solo COORDINADOR y ADMIN consultan supervisión académica (ADMINISTRATIVO, DOCENTE y ALUMNO bloqueados)
    for (const badRole of ['DOCENTE', 'ALUMNO', 'ADMINISTRATIVO'] as const) {
      const r = await service.loadAcademicSupervision(makeSession(badRole));
      expect(r.ok).toBe(false);
    }

    expect(rpcSpy).not.toHaveBeenCalled();
  });

  it('[P1.4C-03] Guardado y publicación MT/FN con control de versión, validación de rangos y clasificación de conflicto 40001', async () => {
    const rpcSpy = vi.fn(async (fnName: string, args?: Record<string, unknown>) => {
      if (fnName === 'teacher_save_evaluation_draft_atomic') {
        if (args?.p_expected_version === 0) {
          return {
            data: null,
            error: { code: '40001', message: 'Conflicto de versión en borrador de evaluación (esperada 0, actual 1).' },
          };
        }
        return {
          data: [
            {
              enrollment_id: 'enr-vig-a',
              block: args?.p_block,
              eval_version: 2,
              draft_total: 80,
              is_complete: true,
              mt_criteria_json: args?.p_criteria,
              fn_criteria_json: null,
              observaciones_docente: null,
              eval_updated_at: '2026-12-07T08:10:00Z',
            },
          ],
          error: null,
        };
      }
      if (fnName === 'teacher_publish_evaluation_atomic') {
        return {
          data: [
            {
              enrollment_id: 'enr-vig-a',
              block: 'MT',
              eval_version: 3,
              block_total: 80,
              mt_publicada: true,
              fn_publicada: false,
              mt_calificacion: 80,
              fn_calificacion: null,
              calificacion_final_exacta: null,
              acreditado: null,
              enrollment_estado: 'INSCRITO',
              published_at: '2026-12-07T08:12:00Z',
            },
          ],
          error: null,
        };
      }
      return { data: [], error: null };
    });

    const repo = new RemoteAcademicTrackingRepository({
      clientOverride: { rpc: rpcSpy } as unknown as SupabaseClient,
    });
    const service = new RemoteAcademicTrackingService(repo);
    const teacherSession = makeSession('DOCENTE');

    // Rechazo temprano si expectedVersion es negativo o inválido (P1.4C.1 §1)
    const badVersion = await service.saveTeacherEvaluationDraft(teacherSession, {
      enrollmentId: 'enr-vig-a',
      block: 'MT',
      criteria: { mt_uso_idioma: 30, mt_recepcion_auditiva: 20, mt_recepcion_escrita: 20, mt_ti_actividades: 10, mt_writing: 0 },
      expectedVersion: -1,
    });
    expect(badVersion.ok).toBe(false);
    expect(rpcSpy).not.toHaveBeenCalled();

    const badAttVersion = await service.saveTeacherGroupAttendance(teacherSession, 'cur-vig-01', '2026-12-07', [
      { inscripcionId: 'enr-vig-a', estatus: 'PRESENTE', expectedVersion: -1 },
    ]);
    expect(badAttVersion.ok).toBe(false);
    expect(rpcSpy).not.toHaveBeenCalled();

    // Rechazo temprano si puntaje supera tope (Use of Language > 40)
    const badRange = await service.saveTeacherEvaluationDraft(teacherSession, {
      enrollmentId: 'enr-vig-a',
      block: 'MT',
      criteria: { mt_uso_idioma: 41, mt_recepcion_auditiva: 20, mt_recepcion_escrita: 20, mt_ti_actividades: 10, mt_writing: 10 },
      expectedVersion: 0,
    });
    expect(badRange.ok).toBe(false);
    expect(rpcSpy).not.toHaveBeenCalled();

    // Conflicto de concurrencia 40001 correctamente clasificado
    const conflict = await service.saveTeacherEvaluationDraft(teacherSession, {
      enrollmentId: 'enr-vig-a',
      block: 'MT',
      criteria: { mt_uso_idioma: 30, mt_recepcion_auditiva: 20, mt_recepcion_escrita: 20, mt_ti_actividades: 10, mt_writing: 0 },
      expectedVersion: 0,
    });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.code).toBe('CONCURRENCY_CONFLICT');

    // Publicación exitosa sincronizando borrador primero (0 en Writing permitido)
    const pubOk = await service.publishTeacherEvaluation(teacherSession, {
      enrollmentId: 'enr-vig-a',
      block: 'MT',
      criteria: { mt_uso_idioma: 30, mt_recepcion_auditiva: 20, mt_recepcion_escrita: 20, mt_ti_actividades: 10, mt_writing: 0 },
      expectedVersion: 1,
    });
    expect(pubOk.ok).toBe(true);
    if (pubOk.ok) {
      expect(pubOk.data.blockTotal).toBe(80);
      expect(pubOk.data.mtPublicada).toBe(true);
      expect(pubOk.data.fnPublicada).toBe(false);
    }
  });

  it('[P1.4C-04] Renderizado honesto en Docente (CHI-B1-01 futuro), Alumno (Sin registros) y Supervisión solo lectura (sin botón SAES ni fallback DEMO)', () => {
    const teacherSession = makeSession('DOCENTE');
    const chiFutureGroup = {
      id: 'cur-chi-b1-01-20271',
      idiomaId: 'lang-chi',
      nombre: 'Chino mandarín Básico 1',
      idioma: 'Chino mandarín',
      categoria: 'Chino mandarín',
      nivel: 'Básico' as const,
      subnivel: 'CHI-B1-01',
      codigoGrupo: 'CHI-B1-01',
      modalidad: 'Regular' as const,
      profesorId: 'prof-3c069139d372482b',
      profesorNombre: 'Robert Vance Gallagher',
      cupoMaximo: 30,
      cupoOcupado: 1,
      salonOEspacio: 'Culturales C06',
      dias: ['Lunes', 'Miércoles'],
      horaInicio: '10:00',
      horaFin: '12:00',
      turno: 'Matutino' as const,
      creditosElectiva: 3,
      costoInterno: 850,
      costoExterno: 1450,
      descripcion: '',
      requisitos: '',
      imagenUrl: '',
      activa: true,
      semestrePeriodo: '2027-1',
      fechaInicio: '2027-02-08',
      fechaFin: '2027-06-18',
    };

    const htmlAtt = renderToStaticMarkup(
      React.createElement(RemoteTeacherAttendanceView, {
        session: teacherSession,
        groups: [chiFutureGroup],
        selectedGroupId: chiFutureGroup.id,
        onSelectGroup: () => {},
      })
    );
    expect(htmlAtt).toContain('remote-attendance-future-notice');
    expect(htmlAtt).toContain('2027-02-08');
    expect(htmlAtt).toContain('Sin registros');
    expect(htmlAtt).not.toContain('SAES');

    const htmlEval = renderToStaticMarkup(
      React.createElement(RemoteTeacherEvaluationsView, {
        session: teacherSession,
        groups: [chiFutureGroup],
        selectedGroupId: chiFutureGroup.id,
        onSelectGroup: () => {},
      })
    );
    expect(htmlEval).toContain('remote-evaluations-future-notice');
    expect(htmlEval).toContain('CELEX_EVAL_2026_V1');
    expect(htmlEval).not.toContain('SAES');

    const htmlStuAtt = renderToStaticMarkup(
      React.createElement(RemoteStudentAttendanceSummaryCard, { attendance: undefined })
    );
    expect(htmlStuAtt).toContain('Sin registros');
    expect(htmlStuAtt).not.toContain('0%');

    const htmlStuView = renderToStaticMarkup(
      React.createElement(RemoteStudentAcademicViews, {
        session: makeSession('ALUMNO'),
        mode: 'calificaciones',
      })
    );
    expect(htmlStuView).toContain('remote-student-calificaciones');

    // ADMINISTRATIVO rechazado en supervisión académica
    const htmlSupDenied = renderToStaticMarkup(
      React.createElement(RemoteAcademicSupervisionViews, {
        session: makeSession('ADMINISTRATIVO'),
        mode: 'evaluaciones',
      })
    );
    expect(htmlSupDenied).toContain('remote-academic-supervision-denied-evaluaciones');

    // Invariantes estáticas: cero dbRepository, cero gradesService legacy, cero localStorage en archivos P1.4C
    const root = path.resolve(process.cwd(), 'src');
    const p14cFiles = [
      'layer3_data/remoteAcademicTrackingRepository.ts',
      'layer2_business/remoteAcademicTrackingService.ts',
      'layer1_presentation/components/teacher/RemoteTeacherAttendanceView.tsx',
      'layer1_presentation/components/teacher/RemoteTeacherEvaluationsView.tsx',
      'layer1_presentation/components/RemoteStudentAcademicViews.tsx',
      'layer1_presentation/components/coordination/RemoteAcademicSupervisionViews.tsx',
    ];
    for (const rel of p14cFiles) {
      const content = fs.readFileSync(path.join(root, rel), 'utf8');
      const codeOnly = content.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(codeOnly).not.toContain('dbRepository');
      expect(codeOnly).not.toContain('gradesService');
      expect(codeOnly).not.toContain('localStorage');
      expect(codeOnly).not.toContain('service_role');
    }
  });
});
