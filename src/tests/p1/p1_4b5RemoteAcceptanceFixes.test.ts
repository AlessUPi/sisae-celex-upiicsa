// ============================================================================
// PRUEBAS DE REGRESIÓN — FASE P1.4B.5 (ENTORNO NODE DETERMINISTA)
// INC-P1.4B-005 (Lista nominal docente), INC-P1.4B-001 (Cierre automático),
// INC-P1.4B-004 (Prevención anticipada duplicados), OBS-P1.4B-002 y OBS-P1.4B-003
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AcademicLanguage, AuthSession, CelexCourse } from '../../types';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import {
  setAuthConfigInputOverrideForTests,
  setAuthModeOverrideForTests,
} from '../../layer2_business/authModeConfig';
import {
  RemotePreregistrationRepository,
  type RemotePreregistrationRecord,
} from '../../layer3_data/remotePreregistrationRepository';
import { RemotePreregistrationService } from '../../layer2_business/remotePreregistrationService';
import { RemotePreRegistrationModal } from '../../layer1_presentation/components/RemotePreRegistrationModal';
import { ActivityCard } from '../../layer1_presentation/components/ActivityCard';
import { ActivityDetailModal } from '../../layer1_presentation/components/ActivityDetailModal';
import {
  formatAspiranteTypeLabel,
  formatDocumentReviewStatusLabel,
  formatEnrollmentStatusLabel,
  formatPaymentReviewStatusLabel,
  formatPreregistrationStatusLabel,
} from '../../utils/preregistrationLabels';

const REMOTE_CONFIG: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'https://ggfososkxgadtzomitxb.supabase.co',
  rawSupabaseKey: 'sb_publishable_p1_4b5_remote_test_001',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'development',
};

// ---------------------------------------------------------------------------
// Harness determinista de hooks React en Node (sin jsdom ni cambios a deps)
// ---------------------------------------------------------------------------
interface ElementNode {
  type: unknown;
  props: Record<string, unknown>;
}

function isElementNode(node: unknown): node is ElementNode {
  return (
    typeof node === 'object' &&
    node !== null &&
    'type' in node &&
    'props' in node &&
    typeof (node as ElementNode).props === 'object' &&
    (node as ElementNode).props !== null
  );
}

function extractText(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join(' ');
  if (isElementNode(node)) {
    const pieces: string[] = [];
    if (typeof node.props.label === 'string') pieces.push(node.props.label);
    if ('children' in node.props) pieces.push(extractText(node.props.children));
    return pieces.join(' ');
  }
  return '';
}

function findElements(
  node: unknown,
  predicate: (el: ElementNode) => boolean,
  acc: ElementNode[] = []
): ElementNode[] {
  if (node === null || node === undefined || typeof node === 'boolean') return acc;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, acc);
    return acc;
  }
  if (isElementNode(node)) {
    if (predicate(node)) acc.push(node);
    if ('children' in node.props) {
      findElements(node.props.children, predicate, acc);
    }
  }
  return acc;
}

function depsChanged(prev: unknown[] | undefined, next: unknown[] | undefined): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  for (let i = 0; i < next.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

function createReactHookHarness() {
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const memos: Array<{ deps?: unknown[]; value: unknown }> = [];
  const effects: Array<{ deps?: unknown[]; cleanup?: (() => void) | void; pendingRun?: () => (() => void) | void }> = [];

  let stateIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
  let effectIdx = 0;
  let dirty = false;
  let renderFn: (() => unknown) | null = null;
  let lastTree: unknown = null;
  let isFlushing = false;

  const flush = (): unknown => {
    if (!renderFn) return null;
    if (isFlushing) return lastTree;
    isFlushing = true;
    try {
      let guard = 0;
      do {
        dirty = false;
        stateIdx = 0;
        refIdx = 0;
        memoIdx = 0;
        effectIdx = 0;
        lastTree = renderFn();
        for (const eff of effects) {
          if (eff.pendingRun) {
            const run = eff.pendingRun;
            eff.pendingRun = undefined;
            if (typeof eff.cleanup === 'function') {
              eff.cleanup();
              eff.cleanup = undefined;
            }
            eff.cleanup = run();
          }
        }
        guard += 1;
        if (guard > 30) throw new Error('Ciclo excesivo de re-renders en harness React.');
      } while (dirty);
      return lastTree;
    } finally {
      isFlushing = false;
    }
  };

  const reactMock = {
    useState: <T,>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] => {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setter = (next: T | ((prev: T) => T)) => {
        const prevVal = states[idx] as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prevVal) : next;
        if (!Object.is(prevVal, resolved)) {
          states[idx] = resolved;
          dirty = true;
          if (!isFlushing) flush();
        }
      };
      return [states[idx] as T, setter];
    },
    useRef: <T,>(initial: T) => {
      const idx = refIdx++;
      if (!(idx in refs)) refs[idx] = { current: initial };
      return refs[idx] as { current: T };
    },
    useMemo: <T,>(factory: () => T, deps?: unknown[]): T => {
      const idx = memoIdx++;
      const prev = memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = factory();
        memos[idx] = { deps: deps ? [...deps] : undefined, value };
        return value;
      }
      return prev.value as T;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: unknown[]): T => {
      return reactMock.useMemo(() => fn, deps);
    },
    useEffect: (effect: () => (() => void) | void, deps?: unknown[]) => {
      const idx = effectIdx++;
      const prev = effects[idx];
      if (!prev) {
        effects[idx] = { deps: deps ? [...deps] : undefined, pendingRun: effect };
      } else if (deps === undefined || depsChanged(prev.deps, deps)) {
        prev.deps = deps ? [...deps] : undefined;
        prev.pendingRun = effect;
      }
    },
  };

  return {
    reactMock,
    mount: (fn: () => unknown) => {
      renderFn = fn;
      return flush();
    },
    getTree: () => lastTree,
    unmount: () => {
      for (const eff of effects) {
        if (typeof eff.cleanup === 'function') {
          eff.cleanup();
          eff.cleanup = undefined;
        }
      }
      renderFn = null;
    },
  };
}

function makeSession(rol: 'ALUMNO' | 'DOCENTE' | 'ADMINISTRATIVO' | 'COORDINADOR' | 'ADMIN'): AuthSession {
  return {
    isAuthenticated: true,
    authMode: 'SUPABASE_AUTH',
    user: {
      id: rol === 'ALUMNO' ? 'alu-celex-test' : rol === 'DOCENTE' ? 'prof-chi-rvg' : `staff-${rol.toLowerCase()}`,
      authUserId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      identificador: rol === 'ALUMNO' ? '2022222222' : 'STAFF001',
      nombre: rol === 'DOCENTE' ? 'Robert Vance Gallagher' : 'Alumno de Prueba CELEX',
      correo: rol === 'DOCENTE' ? 'docente.chino@example.com' : 'alumno.prueba@ipn.mx',
      correoAuth: rol === 'DOCENTE' ? 'docente.chino@example.com' : 'alumno.prueba@ipn.mx',
      telefono: '5512345678',
      tipoAspirante: 'INTERNO_IPN',
      rol,
      teacherId: rol === 'DOCENTE' ? 'prof-chi-rvg' : undefined,
    },
  };
}

function makeCourse(overrides: Partial<CelexCourse> = {}): CelexCourse {
  return {
    id: 'celex-chi-b1-01',
    codigoGrupo: 'CHI-B1-01',
    nombre: 'Chino mandarín Básico 1',
    idioma: 'Chino mandarín',
    categoria: 'Chino mandarín',
    nivel: 'Básico',
    subnivel: 'CHI-B1-01',
    modalidad: 'Regular',
    semestrePeriodo: '2027-1',
    dias: ['Lunes', 'Miércoles'],
    horaInicio: '10:00',
    horaFin: '12:00',
    turno: 'Matutino',
    creditosElectiva: 2,
    fechaInicio: '2027-02-01',
    fechaFin: '2027-06-15',
    salonOEspacio: 'Culturales C06',
    cupoMaximo: 30,
    cupoOcupado: 1,
    reservasActivas: 0,
    costoInterno: 850,
    costoExterno: 1450,
    profesorId: 'prof-chi-rvg',
    profesorNombre: 'Robert Vance Gallagher',
    descripcion: 'Curso inicial oficial de Chino mandarín.',
    requisitos: 'Sin conocimientos previos.',
    imagenUrl: '',
    activa: true,
    ...overrides,
  };
}

const ACTIVE_LANGUAGES: AcademicLanguage[] = [
  {
    id: 'lang-chi',
    nombre: 'Chino mandarín',
    codigo: 'CHI',
    descripcion: 'Chino mandarín oficial CELEX',
    flagAssetId: 'CN',
    activo: true,
    fechaCreacion: '2026-12-06',
    fechaActualizacion: '2026-12-06',
  },
  {
    id: 'lang-ing',
    nombre: 'Inglés',
    codigo: 'ING',
    descripcion: 'Inglés oficial CELEX',
    flagAssetId: 'GB',
    activo: true,
    fechaCreacion: '2026-12-06',
    fechaActualizacion: '2026-12-06',
  },
];

function makeSampleRequest(overrides: Partial<RemotePreregistrationRecord> = {}): RemotePreregistrationRecord {
  return {
    id: 'req-p14b5-01',
    folio: 'SISAE-CELEX-2026-8AYJ4Z',
    alumnoId: 'alu-celex-test',
    aspiranteNombre: 'Alumno de Prueba CELEX',
    tipoAspirante: 'INTERNO_IPN',
    identificador: '2022222222',
    rfc: 'AAPC000101HDF',
    curp: 'AAPC000101HDFR0001',
    correo: 'alumno.prueba@ipn.mx',
    telefono: '5512345678',
    carrera: 'Ingeniería en Informática',
    cursoId: 'celex-chi-b1-01',
    cursoNombre: 'Chino mandarín Básico 1',
    idioma: 'Chino mandarín',
    nivel: 'Básico',
    modalidad: 'Regular',
    horarioDeseado: 'Lunes, Miércoles 10:00 - 12:00',
    numeroReferenciaPago: 'BBVA-2026-184920',
    montoPago: 850,
    comprobantePagoPath: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/draft1/comprobante_v1_abc123.pdf',
    identificacionPath: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/draft1/identificacion_v1_abc123.pdf',
    fechaRegistro: '2026-12-06',
    fechaReenvio: null,
    estado: 'EN_REVISION',
    observacionesAdmin: null,
    grupoAsignado: 'CHI-B1-01',
    salonAsignado: 'Culturales C06',
    profesorAsignado: 'Robert Vance Gallagher',
    horarioAsignado: 'Lunes, Miércoles 10:00 - 12:00',
    documentoEstado: 'RECIBIDO',
    documentoRevisadoEn: null,
    documentoRevisadoPor: null,
    documentoObservacion: null,
    documentoVersion: 'doc_v1',
    documentoSha256Cliente: null,
    pagoEstado: 'RECIBIDO',
    pagoRevisadoEn: null,
    pagoRevisadoPor: null,
    pagoObservacion: null,
    pagoVersion: 'pay_v1',
    pagoSha256Cliente: null,
    inscripcionId: null,
    confirmacionOperationId: null,
    historialCorrecciones: [],
    eventosHistorial: [],
    isLegacyNonOperable: false,
    ...overrides,
  };
}

describe('Fase P1.4B.5 — Regresión de incidencias de aceptación remota', () => {
  beforeEach(() => {
    setAuthConfigInputOverrideForTests(REMOTE_CONFIG);
  });

  afterEach(() => {
    setAuthConfigInputOverrideForTests(null);
    setAuthModeOverrideForTests(null);
    vi.doUnmock('react');
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('[P1.4B.5-01][INC-P1.4B-005] Mapeo completo de get_teacher_course_students (10B + Mig 03), autorización docente y cero datos sensibles', async () => {
    const fakeClient = {
      rpc: async (fn: string, params: Record<string, unknown>) => {
        if (fn === 'get_teacher_course_students' && params.p_curso_id === 'celex-chi-b1-01') {
          return {
            data: [
              {
                enrollment_id: 'enr-10c1b595eb9c4395ac9b',
                folio: 'SISAE-CELEX-2026-8AYJ4Z',
                student_id: 'alu-celex-test',
                boleta: '2022222222',
                nombre_completo: 'Alumno de Prueba CELEX',
                tipo_aspirante: 'INTERNO_IPN',
                carrera: 'Ingeniería en Informática',
                semestre: 5,
                turno: 'Matutino',
                curso_id: 'celex-chi-b1-01',
                grupo: 'CHI-B1-01',
                estado: 'INSCRITO',
                fecha_inscripcion: '2026-12-06',
                porcentaje_asistencia: 0,
              },
              {
                enrollment_id: 'enr-ext-002',
                folio: 'SISAE-CELEX-2026-EXT002',
                student_id: 'alu-ext-002',
                boleta: 'EXT990101ABC',
                nombre_completo: 'Aspirante Externo Verificado',
                tipo_aspirante: 'EXTERNO',
                carrera: 'Público Externo / Otra Institución',
                semestre: null,
                turno: 'No aplica',
                curso_id: 'celex-chi-b1-01',
                grupo: 'CHI-B1-01',
                estado: 'INSCRITO',
                fecha_inscripcion: '2026-12-06',
                porcentaje_asistencia: 100,
              },
            ],
            error: null,
          };
        }
        if (fn === 'get_teacher_course_students' && params.p_curso_id === 'celex-mig03-compat') {
          return {
            data: [
              {
                enrollment_id: 'enr-mig03-1',
                student_id: 'alu-mig03-1',
                boleta: '2023600001',
                nombre_completo: 'Alumno Compatibilidad M03',
                carrera: 'Ingeniería Industrial',
                semestre: 4,
                turno: 'Vespertino',
                grupo: 'ING-B1-01',
                estado: 'INSCRITO',
                porcentaje_asistencia: 90,
              },
            ],
            error: null,
          };
        }
        return { data: [], error: null };
      },
    } as unknown as SupabaseClient;

    const repo = new RemotePreregistrationRepository({ clientOverride: fakeClient });
    const service = new RemotePreregistrationService(repo);

    // Autorización estricta: solo DOCENTE puede consultar lista nominal docente
    for (const deniedRole of ['ALUMNO', 'ADMINISTRATIVO', 'COORDINADOR', 'ADMIN'] as const) {
      const denied = await service.loadTeacherCourseRoster(makeSession(deniedRole), 'celex-chi-b1-01');
      expect(denied.ok).toBe(false);
    }

    // DOCENTE titular obtiene TODOS los campos completos sin valores vacíos ni inventados
    const okRes = await service.loadTeacherCourseRoster(makeSession('DOCENTE'), 'celex-chi-b1-01');
    expect(okRes.ok).toBe(true);
    if (!okRes.ok) return;

    expect(okRes.data).toHaveLength(2);
    const ipnRow = okRes.data[0];
    expect(ipnRow.enrollmentId).toBe('enr-10c1b595eb9c4395ac9b');
    expect(ipnRow.folio).toBe('SISAE-CELEX-2026-8AYJ4Z');
    expect(ipnRow.alumnoId).toBe('alu-celex-test');
    expect(ipnRow.alumnoNombre).toBe('Alumno de Prueba CELEX');
    expect(ipnRow.alumnoBoleta).toBe('2022222222');
    expect(ipnRow.alumnoTipo).toBe('INTERNO_IPN');
    expect(ipnRow.alumnoCarrera).toBe('Ingeniería en Informática');
    expect(ipnRow.semestre).toBe(5);
    expect(ipnRow.turno).toBe('Matutino');
    expect(ipnRow.grupo).toBe('CHI-B1-01');
    expect(ipnRow.estado).toBe('INSCRITO');
    expect(ipnRow.fechaInscripcion).toBe('2026-12-06');

    const extRow = okRes.data[1];
    expect(extRow.alumnoTipo).toBe('EXTERNO');
    expect(extRow.alumnoNombre).toBe('Aspirante Externo Verificado');

    // Compatibilidad hacia atrás con Mig 03: NO inventa 'INTERNO_IPN' cuando tipo_aspirante no viene
    const compatRes = await service.loadTeacherCourseRoster(makeSession('DOCENTE'), 'celex-mig03-compat');
    expect(compatRes.ok).toBe(true);
    if (compatRes.ok) {
      expect(compatRes.data[0].alumnoNombre).toBe('Alumno Compatibilidad M03');
      expect(compatRes.data[0].alumnoBoleta).toBe('2023600001');
      expect(compatRes.data[0].alumnoCarrera).toBe('Ingeniería Industrial');
      expect(compatRes.data[0].alumnoTipo).toBeNull();
    }

    // Invariantes de Migración 10B, Rollback 100B y Verificación 10B
    const rootDir = process.cwd();
    const sqlFiles = [
      'supabase/migrations/20261206_phaseP1_4b_10b_teacher_roster_rpc.sql',
      'supabase/p1_1_manual/100b_p1_4b_10b_rollback_nondestructive.sql',
      'supabase/p1_1_manual/10b_p1_4b_verify_mig10b_readonly.sql',
    ];
    for (const rel of sqlFiles) {
      const buf = fs.readFileSync(path.resolve(rootDir, rel));
      expect(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf).toBe(false);
      expect(buf.toString('utf8')).not.toContain('\uFFFD');
    }
    const mig10b = fs.readFileSync(path.resolve(rootDir, sqlFiles[0]), 'utf8').replace(/--.*$/gm, '');
    expect(mig10b).toContain('CREATE FUNCTION public.get_teacher_course_students');
    expect(mig10b).toContain('c.profesor_id = public.current_authenticated_teacher_id()');
    expect(mig10b).toContain('fecha_inscripcion VARCHAR(30)');
    expect(mig10b).toContain('tipo_aspirante VARCHAR(30)');
    expect(mig10b).not.toMatch(/alumno_rfc|alumno_curp|password_hash|comprobante_pago_url|referencia_bancaria_validada|monto_pagado/i);
    expect(mig10b).not.toMatch(/ALTER\s+TABLE\s+(storage|auth)\./i);
  });

  it('[P1.4B.5-02][INC-P1.4B-001] Cierre automático tras éxito, limpieza de formulario, prevención de doble envío y conservación ante error recuperable', async () => {
    vi.resetModules();
    const harness = createReactHookHarness();
    const actualReact = await vi.importActual<typeof import('react')>('react');
    vi.doMock('react', () => ({
      ...actualReact,
      default: { ...actualReact, ...harness.reactMock },
      ...harness.reactMock,
    }));

    const { RemotePreRegistrationModal: ModalComp } = await import(
      '../../layer1_presentation/components/RemotePreRegistrationModal'
    );

    const resolverRef: { fn: ((val: unknown) => void) | null } = { fn: null };
    const submitMock = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolverRef.fn = resolve;
        })
    );
    const fakeService = {
      submitStudentPreregistration: submitMock,
    } as unknown as RemotePreregistrationService;

    const onClose = vi.fn();
    const onSuccess = vi.fn();
    const course = makeCourse();
    const courses = [course];
    const studentSession = makeSession('ALUMNO');

    harness.mount(() =>
      ModalComp({
        isOpen: true,
        onClose,
        session: studentSession,
        courses,
        activeLanguages: ACTIVE_LANGUAGES,
        preSelectedCourse: course,
        service: fakeService,
        onSuccess,
      })
    );

    const refInput = findElements(harness.getTree(), (el) => el.props.id === 'remote-prereg-ref')[0];
    const idInput = findElements(harness.getTree(), (el) => el.props.id === 'remote-prereg-id-file')[0];
    const payInput = findElements(harness.getTree(), (el) => el.props.id === 'remote-prereg-pay-file')[0];
    expect(refInput).toBeTruthy();
    expect(idInput).toBeTruthy();
    expect(payInput).toBeTruthy();

    const pdfId = new File(['%PDF-1.4 id'], 'credencial.pdf', { type: 'application/pdf' });
    const pdfPay = new File(['%PDF-1.4 pay'], 'comprobante.pdf', { type: 'application/pdf' });

    (refInput.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'BBVA-2026-991122' },
    });
    (idInput.props.onChange as (e: { target: { files: File[] } }) => void)({
      target: { files: [pdfId] },
    });
    (payInput.props.onChange as (e: { target: { files: File[] } }) => void)({
      target: { files: [pdfPay] },
    });

    const formEl = findElements(harness.getTree(), (el) => el.type === 'form')[0];
    const onSubmit = formEl.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>;

    // Disparar dos envíos simultáneos mientras la operación está en curso -> solo 1 llamada real
    const p1 = onSubmit({ preventDefault: () => {} });
    const p2 = onSubmit({ preventDefault: () => {} });
    expect(submitMock).toHaveBeenCalledTimes(1);

    // 1) Error recuperable: mantiene abierto el modal y conserva la referencia capturada
    resolverRef.fn?.({ ok: false, code: 'CONNECTION_ERROR', error: 'Error temporal de red, intenta de nuevo.' });
    await Promise.all([p1, p2]);

    expect(onClose).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    const errEl = findElements(harness.getTree(), (el) => el.props['data-testid'] === 'remote-prereg-error')[0];
    expect(extractText(errEl)).toContain('Error temporal de red');
    const refAfterErr = findElements(harness.getTree(), (el) => el.props.id === 'remote-prereg-ref')[0];
    expect(refAfterErr.props.value).toBe('BBVA-2026-991122');

    // 2) Reintento exitoso: limpia el estado temporal, notifica folio fuera del modal y cierra automáticamente
    submitMock.mockResolvedValueOnce({
      ok: true,
      data: {
        id: 'req-ok-01',
        folio: 'SISAE-CELEX-2026-AUTO01',
        estado: 'EN_REVISION',
        montoPago: 850,
        fechaRegistro: '2026-12-06',
        documentoEstado: 'RECIBIDO',
        pagoEstado: 'RECIBIDO',
      },
    });
    const formRetry = findElements(harness.getTree(), (el) => el.type === 'form')[0];
    await (formRetry.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({
      preventDefault: () => {},
    });

    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'req-ok-01',
        folio: 'SISAE-CELEX-2026-AUTO01',
        cursoId: 'celex-chi-b1-01',
      })
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    const refAfterOk = findElements(harness.getTree(), (el) => el.props.id === 'remote-prereg-ref')[0];
    expect(refAfterOk.props.value).toBe('');
    harness.unmount();
  });

  it('[P1.4B.5-03][INC-P1.4B-004] Prevención anticipada de duplicados en ActivityCard, ActivityDetailModal y RemotePreRegistrationModal sin inputs de carga', () => {
    const chiCourse = makeCourse();
    const ingCourse = makeCourse({
      id: 'celex-ing-b1-01',
      codigoGrupo: 'ING-B1-01',
      subnivel: 'ING-B1-01',
      idioma: 'Inglés',
      categoria: 'Inglés',
      nombre: 'Inglés Básico 1',
      cupoOcupado: 5,
    });

    // 1) ActivityCard con solicitud activa muestra indicador y NO botón Prerregistro
    const cardHtml = renderToStaticMarkup(
      React.createElement(ActivityCard, {
        activity: chiCourse,
        onViewDetails: () => {},
        onEnrollDirectly: () => {},
        isEnrolled: false,
        hasActiveRequest: true,
        onViewActiveRequest: () => {},
        languagesCatalog: ACTIVE_LANGUAGES,
        isRemoteMode: true,
      })
    );
    expect(cardHtml).toContain('Solicitud activa');
    expect(cardHtml).not.toContain('>Prerregistro<');

    // 2) ActivityDetailModal con solicitud activa muestra acceso a Mis solicitudes y NO "Comenzar Pre-Registro"
    const detailHtml = renderToStaticMarkup(
      React.createElement(ActivityDetailModal, {
        activity: chiCourse,
        session: makeSession('ALUMNO'),
        isEnrolled: false,
        hasActiveRequest: true,
        onViewActiveRequest: () => {},
        onClose: () => {},
        onStartPreRegister: () => {},
        languagesCatalog: ACTIVE_LANGUAGES,
        isRemoteMode: true,
      })
    );
    expect(detailHtml).toContain('Solicitud activa en trámite');
    expect(detailHtml).toContain('Ir a Mis solicitudes');
    expect(detailHtml).not.toContain('Comenzar Pre-Registro');

    // 3) RemotePreRegistrationModal con preSelectedCourse duplicado bloquea sin inputs file
    const blockedModalHtml = renderToStaticMarkup(
      React.createElement(RemotePreRegistrationModal, {
        isOpen: true,
        onClose: () => {},
        session: makeSession('ALUMNO'),
        courses: [chiCourse, ingCourse],
        activeLanguages: ACTIVE_LANGUAGES,
        preSelectedCourse: chiCourse,
        activeRequestCourseIds: ['celex-chi-b1-01'],
        onGoToRequests: () => {},
      })
    );
    expect(blockedModalHtml).toContain('remote-prereg-duplicate-blocked');
    expect(blockedModalHtml).toContain('Ir a Mis solicitudes');
    expect(blockedModalHtml).not.toContain('type="file"');

    // 4) Selector excluye grupos con solicitud activa y ofrece solo los elegibles
    const filteredSelectorHtml = renderToStaticMarkup(
      React.createElement(RemotePreRegistrationModal, {
        isOpen: true,
        onClose: () => {},
        session: makeSession('ALUMNO'),
        courses: [chiCourse, ingCourse],
        activeLanguages: ACTIVE_LANGUAGES,
        activeRequestCourseIds: ['celex-chi-b1-01'],
        onGoToRequests: () => {},
      })
    );
    expect(filteredSelectorHtml).not.toContain('CHI-B1-01');
    expect(filteredSelectorHtml).toContain('ING-B1-01');

    // 5) Cuando el estado anterior pasa a CANCELADA/RECHAZADA (sale de activeRequestCourseIds), vuelve a ser elegible
    const reEligibleHtml = renderToStaticMarkup(
      React.createElement(RemotePreRegistrationModal, {
        isOpen: true,
        onClose: () => {},
        session: makeSession('ALUMNO'),
        courses: [chiCourse],
        activeLanguages: ACTIVE_LANGUAGES,
        activeRequestCourseIds: [],
      })
    );
    expect(reEligibleHtml).toContain('CHI-B1-01');
    expect(reEligibleHtml).toContain('type="file"');
  });

  it('[P1.4B.5-04][OBS-P1.4B-002 / OBS-P1.4B-003] Etiquetas legibles centralizadas de estado y sustitución de etiquetas ID por Identificación', async () => {
    expect(formatPreregistrationStatusLabel('EN_REVISION')).toBe('En revisión');
    expect(formatPreregistrationStatusLabel('REQUIERE_CORRECCION')).toBe('Requiere corrección');
    expect(formatPreregistrationStatusLabel('APROBADA')).toBe('Aprobada');
    expect(formatPreregistrationStatusLabel('INSCRITA')).toBe('Inscrita');
    expect(formatDocumentReviewStatusLabel('NO_ADJUNTADO')).toBe('No adjuntado');
    expect(formatDocumentReviewStatusLabel('VALIDADO')).toBe('Validado');
    expect(formatPaymentReviewStatusLabel('NO_ADJUNTADO')).toBe('No adjuntado');
    expect(formatPaymentReviewStatusLabel('ACREDITADO')).toBe('Acreditado');
    expect(formatEnrollmentStatusLabel('INSCRITO')).toBe('Inscrito');
    expect(formatAspiranteTypeLabel('INTERNO_IPN')).toBe('IPN');
    expect(formatAspiranteTypeLabel('EXTERNO')).toBe('Externo');

    vi.resetModules();
    const harness = createReactHookHarness();
    const actualReact = await vi.importActual<typeof import('react')>('react');
    vi.doMock('react', () => ({
      ...actualReact,
      default: { ...actualReact, ...harness.reactMock },
      ...harness.reactMock,
    }));

    const { RemoteAdministrativeWorkflowViews: AdminViews } = await import(
      '../../layer1_presentation/components/administrative/RemoteAdministrativeWorkflowViews'
    );

    const req = makeSampleRequest({
      estado: 'EN_REVISION',
      documentoEstado: 'RECIBIDO',
      pagoEstado: 'ACREDITADO',
    });
    const fakeService = {
      loadVentanillaSnapshot: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          requests: [req],
          enrollments: [],
          diagnostics: [],
          counts: {
            totalRequests: 1,
            pendingReview: 1,
            correctionRequired: 0,
            approvedWaitingConfirm: 0,
            enrolledRequests: 0,
            legacyNonOperable: 0,
            activeEnrollments: 0,
          },
        },
      }),
      subscribeChanges: () => () => {},
    } as unknown as RemotePreregistrationService;
    const staffSession = makeSession('ADMINISTRATIVO');

    harness.mount(() =>
      AdminViews({
        session: staffSession,
        mode: 'solicitudes',
        service: fakeService,
      })
    );
    // Permitir que resuelva la promesa de loadAdministrativeSnapshot
    await Promise.resolve();
    await Promise.resolve();

    const treeText = extractText(harness.getTree());
    expect(treeText).toContain('En revisión');
    expect(treeText).toContain('Identificación: Recibido');
    expect(treeText).toContain('Pago: Acreditado');
    expect(treeText).toContain('Validar identificación');
    expect(treeText).toContain('Observar identificación');
    expect(treeText).not.toContain('Validar ID');
    expect(treeText).not.toContain('Observar ID');
    expect(treeText).not.toContain('ID: RECIBIDO');

    const optionValues = findElements(harness.getTree(), (el) => el.type === 'option').map((el) => el.props.value);
    expect(optionValues).toContain('EN_REVISION');
    expect(optionValues).toContain('REQUIERE_CORRECCION');
    harness.unmount();
  });
});
