// ============================================================================
// PRUEBAS AUTOMATIZADAS — FASE P1.4B.6 (OBS-P1.4B-006)
// HISTORIAL INDIVIDUAL DE SOLICITUDES EN VENTANILLA ADMINISTRATIVA
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthSession, UserRole } from '../../types';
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
import {
  formatActorRoleLabel,
  formatCorrectedFieldLabel,
  formatHistoryActionLabel,
  formatHistoryDateTime,
  formatHistoryStatusLabel,
} from '../../utils/preregistrationLabels';

const REMOTE_CONFIG: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'https://ggfososkxgadtzomitxb.supabase.co',
  rawSupabaseKey: 'sb_publishable_p1_4b6_history_test_001',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'development',
};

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
    if (typeof node.props.title === 'string') pieces.push(node.props.title);
    if (typeof node.props.description === 'string') pieces.push(node.props.description);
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
    if ('children' in node.props) findElements(node.props.children, predicate, acc);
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

function makeSession(
  rol: UserRole,
  authMode: 'SUPABASE_AUTH' | 'DEMO_ISOLATED' = 'SUPABASE_AUTH',
  isAuthenticated: boolean = true
): AuthSession {
  if (!isAuthenticated) {
    return { isAuthenticated: false, authMode, user: null };
  }
  return {
    isAuthenticated: true,
    authMode,
    user: {
      id: rol === 'ALUMNO' ? 'alu-celex-test' : `usr-${rol.toLowerCase()}`,
      authUserId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      identificador: rol === 'ALUMNO' ? '2022222222' : 'VENT001',
      nombre: rol === 'ADMINISTRATIVO' ? 'Ventanilla CELEX' : 'Usuario Prueba',
      correo: rol === 'ADMINISTRATIVO' ? 'ventanilla@ipn.mx' : 'usuario@ipn.mx',
      correoAuth: rol === 'ADMINISTRATIVO' ? 'ventanilla@ipn.mx' : 'usuario@ipn.mx',
      telefono: '5512345678',
      tipoAspirante: 'INTERNO_IPN',
      rol,
    },
  };
}

function makeDbRowCancelledGerman(): Record<string, unknown> {
  return {
    id: 'req-emul9r',
    folio: 'SISAE-CELEX-2026-EMUL9R',
    alumno_id: 'alu-celex-test',
    aspirante_nombre: 'Alumno de Prueba CELEX',
    tipo_aspirante: 'INTERNO_IPN',
    identificador: '2022222222',
    rfc: 'AAPC000101HDF',
    correo: 'alumno.prueba@ipn.mx',
    telefono: '5512345678',
    carrera: 'Ingeniería en Informática',
    curso_id: 'celex-ale-b1-01',
    curso_nombre: 'Alemán Básico 1',
    idioma: 'Alemán',
    nivel: 'Básico',
    modalidad: 'Regular',
    horario_deseado: 'Martes, Jueves 14:00 - 16:00',
    numero_referencia_pago: 'BBVA-2026-ALE002',
    monto_pago: 850,
    comprobante_pago_url: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/draft2/comprobante_v2_xyz999.pdf',
    identificacion_url: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/draft2/identificacion_v1_xyz111.pdf',
    fecha_registro: '2026-12-06',
    fecha_reenvio: '2026-12-06T18:10:00Z',
    estado: 'CANCELADA',
    observaciones_admin: '[Cancelada por alumno] Cambio de horario personal',
    documento_estado: 'OBSERVADO',
    documento_version: 'doc_v1',
    pago_estado: 'RECIBIDO',
    pago_version: 'pay_v2',
    inscripcion_id: null,
    historial_correcciones: [
      {
        id: 'corr-1',
        fechaReenvio: '2026-12-06T18:10:00Z',
        camposCorregidos: ['comprobante', 'referencia'],
        observacionAtendida: 'Adjuntar comprobante legible',
        estadoAnterior: 'REQUIERE_CORRECCION',
        estadoPosterior: 'EN_REVISION',
      },
    ],
    // Intencionalmente desordenados para comprobar ordenamiento cronológico estricto
    eventos_historial: [
      {
        id: 'evt-5',
        fecha: '2026-12-06T18:20:00Z',
        actorRol: 'ALUMNO',
        accion: 'SOLICITUD_CANCELADA_POR_ALUMNO',
        estadoAnterior: 'EN_REVISION',
        estadoPosterior: 'CANCELADA',
        detalle: 'Cambio de horario personal',
      },
      {
        id: 'evt-1',
        fecha: '2026-12-06T17:00:00Z',
        actorRol: 'ALUMNO',
        accion: 'SOLICITUD_REGISTRADA',
        estadoAnterior: null,
        estadoPosterior: 'EN_REVISION',
        detalle: 'Solicitud registrada con identificación y comprobante en almacenamiento privado.',
      },
      {
        id: 'evt-4',
        fecha: '2026-12-06T18:10:00Z',
        actorRol: 'ALUMNO',
        accion: 'CORRECCION_REENVIADA',
        estadoAnterior: 'REQUIERE_CORRECCION',
        estadoPosterior: 'EN_REVISION',
        detalle: 'Alumno reenvió correcciones documentales.',
      },
      {
        id: 'evt-2',
        fecha: '2026-12-06T17:15:00Z',
        actorRol: 'ADMINISTRATIVO',
        accion: 'REVISION_DOCUMENTO_OBSERVADO',
        estadoAnterior: 'RECIBIDO',
        estadoPosterior: 'OBSERVADO',
        detalle: 'Imagen de credencial borrosa.',
      },
      {
        id: 'evt-3',
        fecha: '2026-12-06T17:20:00Z',
        actorRol: 'ADMINISTRATIVO',
        accion: 'SOLICITUD_REQUIERE_CORRECCION',
        estadoAnterior: 'EN_REVISION',
        estadoPosterior: 'REQUIERE_CORRECCION',
        detalle: 'Adjuntar comprobante legible y credencial clara.',
      },
    ],
  };
}

function makeDbRowEnrolledChinese(): Record<string, unknown> {
  return {
    id: 'req-8ayj4z',
    folio: 'SISAE-CELEX-2026-8AYJ4Z',
    alumno_id: 'alu-celex-test',
    aspirante_nombre: 'Alumno de Prueba CELEX',
    tipo_aspirante: 'INTERNO_IPN',
    identificador: '2022222222',
    rfc: 'AAPC000101HDF',
    correo: 'alumno.prueba@ipn.mx',
    telefono: '5512345678',
    carrera: 'Ingeniería en Informática',
    curso_id: 'celex-chi-b1-01',
    curso_nombre: 'Chino mandarín Básico 1',
    idioma: 'Chino mandarín',
    nivel: 'Básico',
    modalidad: 'Regular',
    horario_deseado: 'Lunes, Miércoles 10:00 - 12:00',
    numero_referencia_pago: 'BBVA-2026-CHI001',
    monto_pago: 850,
    comprobante_pago_url: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/draft1/comprobante_v1_chi111.pdf',
    identificacion_url: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/draft1/identificacion_v1_chi111.pdf',
    fecha_registro: '2026-12-06',
    fecha_reenvio: null,
    estado: 'INSCRITA',
    observaciones_admin: null,
    documento_estado: 'VALIDADO',
    documento_version: 'doc_v1',
    pago_estado: 'ACREDITADO',
    pago_version: 'pay_v1',
    inscripcion_id: 'enr-10c1b595eb9c4395ac9b',
    historial_correcciones: [],
    eventos_historial: [
      {
        id: 'evt-chi-1',
        fecha: '2026-12-06T16:00:00Z',
        actorRol: 'ALUMNO',
        accion: 'SOLICITUD_REGISTRADA',
        estadoAnterior: null,
        estadoPosterior: 'EN_REVISION',
        detalle: 'Solicitud registrada con identificación y comprobante en almacenamiento privado.',
      },
      {
        id: 'evt-chi-2',
        fecha: '2026-12-06T16:05:00Z',
        actorRol: 'ADMINISTRATIVO',
        accion: 'REVISION_DOCUMENTO_VALIDADO',
        estadoAnterior: 'RECIBIDO',
        estadoPosterior: 'VALIDADO',
        detalle: 'Identificación oficial validada en ventanilla.',
      },
      {
        id: 'evt-chi-3',
        fecha: '2026-12-06T16:07:00Z',
        actorRol: 'ADMINISTRATIVO',
        accion: 'REVISION_PAGO_ACREDITADO',
        estadoAnterior: 'RECIBIDO',
        estadoPosterior: 'ACREDITADO',
        detalle: 'Comprobante acreditado administrativamente en ventanilla.',
      },
      {
        id: 'evt-chi-4',
        fecha: '2026-12-06T16:10:00Z',
        actorRol: 'ADMINISTRATIVO',
        accion: 'SOLICITUD_APROBADA',
        estadoAnterior: 'EN_REVISION',
        estadoPosterior: 'APROBADA',
        detalle: 'Aprobada con reserva de lugar en CHI-B1-01.',
      },
      {
        id: 'evt-chi-5',
        fecha: '2026-12-06T16:12:00Z',
        actorRol: 'ADMINISTRATIVO',
        accion: 'INSCRIPCION_CONFIRMADA',
        estadoAnterior: 'APROBADA',
        estadoPosterior: 'INSCRITA',
        detalle: 'Inscripción acreditada enr-10c1b595eb9c4395ac9b en grupo CHI-B1-01.',
      },
    ],
  };
}

describe('Fase P1.4B.6 — Historial individual de solicitudes en Ventanilla (OBS-P1.4B-006)', () => {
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

  it('[P1.4B.6-01] Autorización estricta (solo ADMINISTRATIVO), sin acceso directo a bitacora_auditoria_udi y sin mezcla entre folios', async () => {
    const queriedTables: string[] = [];
    const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];

    const fakeClient = {
      from: (table: string) => {
        queriedTables.push(table);
        return {
          select: () => ({
            eq: (_col: string, val: string) => ({
              maybeSingle: async () => ({
                data: val === 'req-emul9r' ? makeDbRowCancelledGerman() : null,
                error: null,
              }),
            }),
          }),
        };
      },
      rpc: async (fn: string, params: Record<string, unknown>) => {
        rpcCalls.push({ fn, params });
        if (fn === 'get_scoped_academic_audit_history') {
          return {
            data: [
              {
                id: 'aud-1',
                timestamp: '2026-12-06T17:15:02Z',
                usuario: 'ventanilla@ipn.mx',
                rol: 'ADMINISTRATIVO',
                accion: 'PREREGISTRATION_DOCUMENT_REVIEWED',
                detalles: 'Revisión de identificación en folio SISAE-CELEX-2026-EMUL9R (OBSERVADO).',
                modulo: 'CELEX',
                nivel_seguridad: 'WARNING',
              },
              {
                id: 'aud-other',
                timestamp: '2026-12-06T17:16:00Z',
                usuario: 'otro.staff@ipn.mx',
                rol: 'ADMINISTRATIVO',
                accion: 'ENROLLMENT_CANCELLED',
                detalles: 'Inscripción ajena folio SISAE-CELEX-2026-OTRO99 cancelada.',
                modulo: 'CELEX',
                nivel_seguridad: 'WARNING',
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

    // Roles NO autorizados bloqueados fail-closed SIN consultar Supabase
    for (const deniedRole of ['ALUMNO', 'DOCENTE', 'COORDINADOR', 'ADMIN'] as const) {
      const res = await service.loadRequestHistory(makeSession(deniedRole), 'req-emul9r');
      expect(res.ok).toBe(false);
    }
    const unauthRes = await service.loadRequestHistory(makeSession('ADMINISTRATIVO', 'SUPABASE_AUTH', false), 'req-emul9r');
    expect(unauthRes.ok).toBe(false);
    const demoRes = await service.loadRequestHistory(makeSession('ADMINISTRATIVO', 'DEMO_ISOLATED', true), 'req-emul9r');
    expect(demoRes.ok).toBe(false);
    expect(queriedTables).toHaveLength(0);
    expect(rpcCalls).toHaveLength(0);

    // ADMINISTRATIVO autorizado consulta solo `solicitudes_preregistro` + RPC acotada `VENTANILLA`
    const okRes = await service.loadRequestHistory(makeSession('ADMINISTRATIVO'), 'req-emul9r');
    expect(okRes.ok).toBe(true);
    expect(queriedTables).toEqual(['solicitudes_preregistro']);
    expect(queriedTables).not.toContain('bitacora_auditoria_udi');
    expect(rpcCalls).toEqual([{ fn: 'get_scoped_academic_audit_history', params: { p_scope: 'VENTANILLA', p_limit: 100 } }]);

    if (!okRes.ok) return;
    // Jamás filtra eventos de OTRO folio (`SISAE-CELEX-2026-OTRO99`)
    const serialized = JSON.stringify(okRes.data.entries);
    expect(serialized).not.toContain('SISAE-CELEX-2026-OTRO99');
    expect(serialized).not.toContain('otro.staff@ipn.mx');
  });

  it('[P1.4B.6-02] Solicitud cancelada SISAE-CELEX-2026-EMUL9R: orden cronológico estricto, responsable real, corrección documental y etiquetas legibles', async () => {
    const fakeClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: makeDbRowCancelledGerman(), error: null }),
          }),
        }),
      }),
      rpc: async () => ({
        data: [
          {
            id: 'aud-obs',
            timestamp: '2026-12-06T17:15:01Z',
            usuario: 'ventanilla@ipn.mx',
            rol: 'ADMINISTRATIVO',
            accion: 'PREREGISTRATION_DOCUMENT_REVIEWED',
            detalles: 'Folio SISAE-CELEX-2026-EMUL9R: identificación observada.',
            modulo: 'CELEX',
            nivel_seguridad: 'WARNING',
          },
          {
            id: 'aud-corr',
            timestamp: '2026-12-06T17:20:02Z',
            usuario: 'ventanilla@ipn.mx',
            rol: 'ADMINISTRATIVO',
            accion: 'PREREGISTRATION_CORRECTION_REQUESTED',
            detalles: 'Folio SISAE-CELEX-2026-EMUL9R requiere corrección.',
            modulo: 'CELEX',
            nivel_seguridad: 'WARNING',
          },
        ],
        error: null,
      }),
    } as unknown as SupabaseClient;

    const repo = new RemotePreregistrationRepository({ clientOverride: fakeClient });
    const service = new RemotePreregistrationService(repo);
    const res = await service.loadRequestHistory(makeSession('ADMINISTRATIVO'), 'req-emul9r');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const { entries, request } = res.data;
    expect(request.folio).toBe('SISAE-CELEX-2026-EMUL9R');
    expect(request.estado).toBe('CANCELADA');
    expect(entries.map((e) => e.accion)).toEqual([
      'SOLICITUD_REGISTRADA',
      'REVISION_DOCUMENTO_OBSERVADO',
      'SOLICITUD_REQUIERE_CORRECCION',
      'CORRECCION_REENVIADA',
      'SOLICITUD_CANCELADA_POR_ALUMNO',
    ]);

    // Responsable enriquecido solo donde existió coincidencia real; null donde no existe (nunca inventa)
    expect(entries[1].actorResponsable).toBe('ventanilla@ipn.mx');
    expect(entries[2].actorResponsable).toBe('ventanilla@ipn.mx');
    expect(entries[0].actorResponsable).toBeNull();

    // Reenvío incluye los campos corregidos reales
    expect(entries[3].camposCorregidos).toEqual(['comprobante', 'referencia']);

    // Etiquetas comprensibles sin guiones bajos
    for (const entry of entries) {
      const actionLabel = formatHistoryActionLabel(entry.accion);
      expect(actionLabel).not.toContain('_');
      if (entry.estadoAnterior) expect(formatHistoryStatusLabel(entry.estadoAnterior)).not.toContain('_');
      if (entry.estadoPosterior) expect(formatHistoryStatusLabel(entry.estadoPosterior)).not.toContain('_');
      if (entry.actorRol) expect(formatActorRoleLabel(entry.actorRol)).not.toContain('_');
    }
    expect(formatCorrectedFieldLabel('comprobante')).toBe('Comprobante de pago');
    expect(formatCorrectedFieldLabel('referencia')).toBe('Referencia de pago');
    expect(formatHistoryDateTime('2026-12-06')).toBe('2026-12-06');
    expect(formatHistoryDateTime(null)).toBe('Sin fecha registrada');
  });

  it('[P1.4B.6-03] Solicitud inscrita SISAE-CELEX-2026-8AYJ4Z y botón «Ver historial» disponible en solicitudes terminales (CANCELADA e INSCRITA)', async () => {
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

    const cancelledReq: RemotePreregistrationRecord = {
      id: 'req-emul9r',
      folio: 'SISAE-CELEX-2026-EMUL9R',
      alumnoId: 'alu-celex-test',
      aspiranteNombre: 'Alumno de Prueba CELEX',
      tipoAspirante: 'INTERNO_IPN',
      identificador: '2022222222',
      rfc: 'AAPC000101HDF',
      correo: 'alumno.prueba@ipn.mx',
      telefono: '5512345678',
      carrera: 'Ingeniería en Informática',
      cursoId: 'celex-ale-b1-01',
      cursoNombre: 'Alemán Básico 1',
      idioma: 'Alemán',
      nivel: 'Básico',
      modalidad: 'Regular',
      horarioDeseado: 'Martes, Jueves 14:00 - 16:00',
      numeroReferenciaPago: 'BBVA-2026-ALE002',
      montoPago: 850,
      comprobantePagoPath: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/draft2/comprobante_v2_xyz999.pdf',
      identificacionPath: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/draft2/identificacion_v1_xyz111.pdf',
      fechaRegistro: '2026-12-06',
      fechaReenvio: '2026-12-06T18:10:00Z',
      estado: 'CANCELADA',
      observacionesAdmin: null,
      grupoAsignado: null,
      salonAsignado: null,
      profesorAsignado: null,
      horarioAsignado: null,
      documentoEstado: 'OBSERVADO',
      documentoRevisadoEn: null,
      documentoRevisadoPor: null,
      documentoObservacion: null,
      documentoVersion: 'doc_v1',
      documentoSha256Cliente: null,
      pagoEstado: 'RECIBIDO',
      pagoRevisadoEn: null,
      pagoRevisadoPor: null,
      pagoObservacion: null,
      pagoVersion: 'pay_v2',
      pagoSha256Cliente: null,
      inscripcionId: null,
      confirmacionOperationId: null,
      historialCorrecciones: [],
      eventosHistorial: [],
      isLegacyNonOperable: false,
    };

    const enrolledReq: RemotePreregistrationRecord = {
      ...cancelledReq,
      id: 'req-8ayj4z',
      folio: 'SISAE-CELEX-2026-8AYJ4Z',
      cursoId: 'celex-chi-b1-01',
      cursoNombre: 'Chino mandarín Básico 1',
      idioma: 'Chino mandarín',
      estado: 'INSCRITA',
      documentoEstado: 'VALIDADO',
      pagoEstado: 'ACREDITADO',
      inscripcionId: 'enr-10c1b595eb9c4395ac9b',
    };

    const fakeService = {
      loadVentanillaSnapshot: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          requests: [cancelledReq, enrolledReq],
          enrollments: [],
          diagnostics: [],
          counts: {
            totalRequests: 2,
            pendingReview: 0,
            requiresCorrection: 0,
            approvedWaitingConfirm: 0,
            enrolled: 1,
            legacyNonOperable: 0,
            activeEnrollments: 1,
          },
        },
      }),
      loadRequestHistory: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          request: enrolledReq,
          scopedAuditAvailable: true,
          entries: (makeDbRowEnrolledChinese().eventos_historial as Array<Record<string, unknown>>).map((ev) => ({
            id: String(ev.id),
            fecha: String(ev.fecha),
            accion: String(ev.accion),
            estadoAnterior: ev.estadoAnterior ? String(ev.estadoAnterior) : null,
            estadoPosterior: ev.estadoPosterior ? String(ev.estadoPosterior) : null,
            detalle: String(ev.detalle),
            actorRol: String(ev.actorRol),
            actorResponsable: ev.actorRol === 'ADMINISTRATIVO' ? 'ventanilla@ipn.mx' : null,
            source: 'EVENTO_SOLICITUD' as const,
          })),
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
    await Promise.resolve();
    await Promise.resolve();

    const btnCancelled = findElements(harness.getTree(), (el) => el.props['data-testid'] === 'btn-view-history-req-emul9r')[0];
    const btnEnrolled = findElements(harness.getTree(), (el) => el.props['data-testid'] === 'btn-view-history-req-8ayj4z')[0];
    expect(btnCancelled).toBeTruthy();
    expect(btnEnrolled).toBeTruthy();
    expect(extractText(btnCancelled)).toContain('Ver historial');
    expect(extractText(btnEnrolled)).toContain('Ver historial');

    // Al pulsar "Ver historial" en SISAE-CELEX-2026-8AYJ4Z, el modal recibe la solicitud para abrirse
    (btnEnrolled.props.onClick as () => void)();
    const modalEl = findElements(
      harness.getTree(),
      (el) => isElementNode(el) && el.props.request === enrolledReq
    )[0];
    expect(modalEl).toBeTruthy();
    harness.unmount();
  });

  it('[P1.4B.6-04] Modal RemoteRequestHistoryModal: estados carga, error con reintento, historial vacío honesto y seguridad estática', async () => {
    vi.resetModules();
    const harness = createReactHookHarness();
    const actualReact = await vi.importActual<typeof import('react')>('react');
    vi.doMock('react', () => ({
      ...actualReact,
      default: { ...actualReact, ...harness.reactMock },
      ...harness.reactMock,
    }));

    const { RemoteRequestHistoryModal: HistoryModal } = await import(
      '../../layer1_presentation/components/administrative/RemoteRequestHistoryModal'
    );

    const resolverRef: { fn: ((val: unknown) => void) | null } = { fn: null };
    const loadHistoryMock = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolverRef.fn = resolve;
        })
    );

    const baseReq: RemotePreregistrationRecord = {
      id: 'req-8ayj4z',
      folio: 'SISAE-CELEX-2026-8AYJ4Z',
      alumnoId: 'alu-celex-test',
      aspiranteNombre: 'Alumno de Prueba CELEX',
      tipoAspirante: 'INTERNO_IPN',
      identificador: '2022222222',
      rfc: 'AAPC000101HDF',
      correo: 'alumno.prueba@ipn.mx',
      telefono: '5512345678',
      carrera: 'Ingeniería en Informática',
      cursoId: 'celex-chi-b1-01',
      cursoNombre: 'Chino mandarín Básico 1',
      idioma: 'Chino mandarín',
      nivel: 'Básico',
      modalidad: 'Regular',
      horarioDeseado: 'Lunes, Miércoles 10:00 - 12:00',
      numeroReferenciaPago: 'BBVA-2026-CHI001',
      montoPago: 850,
      comprobantePagoPath: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/draft1/comprobante_v1_chi111.pdf',
      identificacionPath: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/draft1/identificacion_v1_chi111.pdf',
      fechaRegistro: '2026-12-06',
      fechaReenvio: null,
      estado: 'INSCRITA',
      observacionesAdmin: null,
      grupoAsignado: 'CHI-B1-01',
      salonAsignado: 'Culturales C06',
      profesorAsignado: 'Robert Vance Gallagher',
      horarioAsignado: 'Lunes, Miércoles 10:00 - 12:00',
      documentoEstado: 'VALIDADO',
      documentoRevisadoEn: null,
      documentoRevisadoPor: null,
      documentoObservacion: null,
      documentoVersion: 'doc_v1',
      documentoSha256Cliente: null,
      pagoEstado: 'ACREDITADO',
      pagoRevisadoEn: null,
      pagoRevisadoPor: null,
      pagoObservacion: null,
      pagoVersion: 'pay_v1',
      pagoSha256Cliente: null,
      inscripcionId: 'enr-10c1b595eb9c4395ac9b',
      confirmacionOperationId: null,
      historialCorrecciones: [],
      eventosHistorial: [],
      isLegacyNonOperable: false,
    };

    const fakeService = { loadRequestHistory: loadHistoryMock } as unknown as RemotePreregistrationService;
    const staffSession = makeSession('ADMINISTRATIVO');
    const onClose = vi.fn();

    harness.mount(() =>
      HistoryModal({
        request: baseReq,
        session: staffSession,
        service: fakeService,
        onClose,
      })
    );

    // 1) Estado de carga inicial + accesibilidad dialog
    const dialogEl = findElements(harness.getTree(), (el) => el.props['data-testid'] === 'remote-request-history-modal')[0];
    expect(dialogEl.props.role).toBe('dialog');
    expect(dialogEl.props['aria-modal']).toBe('true');
    expect(findElements(harness.getTree(), (el) => el.props['data-testid'] === 'remote-request-history-loading')).toHaveLength(1);

    // 2) Estado de error con botón Reintentar
    resolverRef.fn?.({ ok: false, code: 'CONNECTION_ERROR', error: 'Fallo temporal de red.' });
    await Promise.resolve();
    await Promise.resolve();

    const errEl = findElements(harness.getTree(), (el) => el.props['data-testid'] === 'remote-request-history-error')[0];
    expect(extractText(errEl)).toContain('Fallo temporal de red');
    const retryBtn = findElements(harness.getTree(), (el) => el.props['data-testid'] === 'remote-request-history-retry')[0];
    expect(retryBtn).toBeTruthy();

    // 3) Reintento devuelve historial vacío honesto (sin inventar eventos)
    loadHistoryMock.mockResolvedValueOnce({
      ok: true,
      data: {
        request: baseReq,
        entries: [],
        scopedAuditAvailable: true,
      },
    });
    (retryBtn.props.onClick as () => void)();
    await Promise.resolve();
    await Promise.resolve();

    expect(loadHistoryMock).toHaveBeenCalledTimes(2);
    const emptyEl = findElements(harness.getTree(), (el) => el.props['data-testid'] === 'remote-request-history-empty')[0];
    expect(extractText(emptyEl)).toContain('Sin eventos registrados en el historial');
    harness.unmount();

    // 4) Invariantes estáticas de aislamiento y seguridad en RemoteRequestHistoryModal.tsx
    const modalSrc = fs
      .readFileSync(
        path.resolve(process.cwd(), 'src/layer1_presentation/components/administrative/RemoteRequestHistoryModal.tsx'),
        'utf8'
      )
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(modalSrc).not.toMatch(/from\s+['"][^'"]*(dbRepository|adminPortalService|authService)['"]/);
    expect(modalSrc).not.toContain('bitacora_auditoria_udi');
    expect(modalSrc).not.toContain('password_hash');
    expect(modalSrc).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
  });
});
