import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AcademicCareer, AcademicLanguage, AuthSession, UserRole } from '../../types';
import { setAuthModeOverrideForTests } from '../../layer2_business/authModeConfig';
import {
  RemoteCatalogService,
  canRoleManageRemoteCareers,
  canRoleManageRemoteLanguages,
  filterRemoteCareerRows,
  filterRemoteLanguageRows,
  validateRemoteCareerForm,
} from '../../layer2_business/remoteCatalogService';
import {
  RemoteCatalogRepository,
  classifyPostgrestError,
} from '../../layer3_data/remoteCatalogRepository';
import { RemoteCareersCatalogView } from '../../layer1_presentation/components/coordination/RemoteCareersCatalogView';
import { RemoteLanguagesCatalogView } from '../../layer1_presentation/components/coordination/RemoteLanguagesCatalogView';
import { CoordinationPortalView } from '../../layer1_presentation/components/coordination/CoordinationPortalView';

const projectRoot = resolve(__dirname, '../../..');

function makeSession(rol: UserRole, authMode: 'SUPABASE_AUTH' | 'DEMO_ISOLATED' = 'SUPABASE_AUTH'): AuthSession {
  return {
    isAuthenticated: true,
    authMode,
    user: {
      id: `uid-${rol.toLowerCase()}`,
      identificador: `id-${rol.toLowerCase()}`,
      authUserId: `uid-${rol.toLowerCase()}`,
      rol,
      nombre: `Usuario ${rol}`,
      correo: `${rol.toLowerCase()}@ipn.mx`,
    },
  };
}

interface FakeTableRow {
  [key: string]: unknown;
}

/**
 * Simulador en memoria de Supabase PostgREST + RPC `rename_language_atomic`
 * para validar flujos completos de P1.3C sin red ni fallback a DEMO_ISOLATED.
 */
function createFakeCatalogSupabaseClient(initial?: {
  role?: UserRole;
  languages?: FakeTableRow[];
  careers?: FakeTableRow[];
  courses?: FakeTableRow[];
  students?: FakeTableRow[];
  audit?: FakeTableRow[];
}) {
  const actorRole: UserRole = initial?.role ?? 'ADMIN';
  const db = {
    idiomas_celex: [...(initial?.languages ?? [])],
    carreras_celex: [...(initial?.careers ?? [])],
    cursos_idiomas_celex: [...(initial?.courses ?? [])],
    profesores_celex: [] as FakeTableRow[],
    inscripciones_acreditadas: [] as FakeTableRow[],
    solicitudes_preregistro: [] as FakeTableRow[],
    alumnos_celex: [...(initial?.students ?? [])],
    bitacora_auditoria_udi: [...(initial?.audit ?? [])],
  };

  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const updateCalls: Array<{ table: string; patch: Record<string, unknown> }> = [];

  const client = {
    from(table: keyof typeof db) {
      let rows = [...(db[table] ?? [])];
      const filters: Array<(r: FakeTableRow) => boolean> = [];

      const builder = {
        select(_cols?: string) {
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push((r) => r[col] === val);
          return builder;
        },
        in(col: string, vals: unknown[]) {
          filters.push((r) => vals.includes(r[col]));
          return builder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          const asc = opts?.ascending !== false;
          rows = rows.sort((a, b) =>
            asc
              ? String(a[col] ?? '').localeCompare(String(b[col] ?? ''))
              : String(b[col] ?? '').localeCompare(String(a[col] ?? ''))
          );
          return builder;
        },
        limit(n: number) {
          rows = rows.slice(0, n);
          return builder;
        },
        then(resolveFn: (value: { data: FakeTableRow[]; error: null }) => void) {
          const filtered = rows.filter((r) => filters.every((f) => f(r)));
          resolveFn({ data: filtered, error: null });
        },
        insert(payload: FakeTableRow) {
          return {
            select() {
              return {
                async single() {
                  if (table === 'carreras_celex' && actorRole !== 'ADMIN') {
                    return { data: null, error: { code: '42501', message: 'row-level security violation' } };
                  }
                  if (table === 'idiomas_celex' && actorRole !== 'ADMIN' && actorRole !== 'COORDINADOR') {
                    return { data: null, error: { code: '42501', message: 'row-level security violation' } };
                  }
                  if (
                    table === 'carreras_celex' &&
                    db.carreras_celex.some(
                      (c) =>
                        String(c.clave).toUpperCase() === String(payload.clave).toUpperCase() ||
                        String(c.nombre).toLowerCase() === String(payload.nombre).toLowerCase()
                    )
                  ) {
                    return { data: null, error: { code: '23505', message: 'duplicate key value' } };
                  }
                  if (
                    table === 'idiomas_celex' &&
                    db.idiomas_celex.some(
                      (l) =>
                        String(l.codigo).toUpperCase() === String(payload.codigo).toUpperCase() ||
                        String(l.nombre).toLowerCase() === String(payload.nombre).toLowerCase()
                    )
                  ) {
                    return { data: null, error: { code: '23505', message: 'duplicate key value' } };
                  }
                  const now = new Date().toISOString();
                  const created = { ...payload, fecha_creacion: now, fecha_actualizacion: now };
                  db[table].push(created);
                  db.bitacora_auditoria_udi.unshift({
                    id: `aud-${db.bitacora_auditoria_udi.length + 1}`,
                    timestamp: now,
                    usuario: `${actorRole.toLowerCase()}@ipn.mx`,
                    rol: actorRole,
                    accion: table === 'idiomas_celex' ? 'CATALOG_LANGUAGE_CREATED' : 'CATALOG_CAREER_CREATED',
                    ip_origen: 'SERVER_VERIFIED',
                    detalles: `Alta ${String(payload.nombre)}`,
                    modulo: 'CELEX',
                    nivel_seguridad: 'SUCCESS',
                  });
                  return { data: created, error: null };
                },
              };
            },
          };
        },
        update(patch: FakeTableRow) {
          updateCalls.push({ table, patch });
          return {
            eq(col: string, val: unknown) {
              return {
                select() {
                  return {
                    async single() {
                      if (table === 'carreras_celex' && actorRole !== 'ADMIN') {
                        return { data: null, error: { code: '42501', message: 'row-level security violation' } };
                      }
                      if (table === 'idiomas_celex' && actorRole !== 'ADMIN' && actorRole !== 'COORDINADOR') {
                        return { data: null, error: { code: '42501', message: 'row-level security violation' } };
                      }
                      if (table === 'idiomas_celex' && ('nombre' in patch || 'codigo' in patch)) {
                        return { data: null, error: { code: '42501', message: 'direct rename/code update denied' } };
                      }
                      const idx = db[table].findIndex((r) => r[col] === val);
                      if (idx < 0) {
                        return { data: null, error: { code: 'PGRST116', message: 'not found' } };
                      }
                      const now = new Date().toISOString();
                      const updated = { ...db[table][idx], ...patch, fecha_actualizacion: now };
                      db[table][idx] = updated;
                      return { data: updated, error: null };
                    },
                  };
                },
              };
            },
          };
        },
      };

      return builder;
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      rpcCalls.push({ fn, args });
      if (fn === 'rename_language_atomic') {
        if (actorRole !== 'ADMIN' && actorRole !== 'COORDINADOR') {
          return { data: null, error: { code: '42501', message: 'Acceso denegado' } };
        }
        const target = db.idiomas_celex.find((l) => l.id === args.p_language_id);
        if (!target) {
          return { data: null, error: { code: '22023', message: 'El idioma no existe' } };
        }
        const newName = String(args.p_new_nombre ?? '').trim();
        target.nombre = newName;
        let synced = 0;
        for (const c of db.cursos_idiomas_celex) {
          if (c.idioma_id === target.id) {
            c.idioma = newName;
            synced += 1;
          }
        }
        return {
          data: [{ id: target.id, nombre: newName, cursos_sincronizados: synced }],
          error: null,
        };
      }
      return { data: null, error: { code: '42883', message: 'Unknown RPC' } };
    },
  } as unknown as SupabaseClient;

  return { client, db, rpcCalls, updateCalls };
}

describe('Fase P1.3C — Integración remota de catálogos institucionales (Idiomas y Carreras)', () => {
  beforeEach(() => {
    setAuthModeOverrideForTests('SUPABASE_AUTH');
  });

  afterEach(() => {
    setAuthModeOverrideForTests(null);
    vi.restoreAllMocks();
  });

  it('[P1.3C-01] Matriz de permisos por rol: ADMIN gestiona ambos, COORDINADOR solo idiomas, DOCENTE/ADMINISTRATIVO/ALUMNO denegados', async () => {
    expect(canRoleManageRemoteCareers('ADMIN')).toBe(true);
    expect(canRoleManageRemoteCareers('COORDINADOR')).toBe(false);
    expect(canRoleManageRemoteCareers('DOCENTE')).toBe(false);
    expect(canRoleManageRemoteCareers('ADMINISTRATIVO')).toBe(false);
    expect(canRoleManageRemoteCareers('ALUMNO')).toBe(false);

    expect(canRoleManageRemoteLanguages('ADMIN')).toBe(true);
    expect(canRoleManageRemoteLanguages('COORDINADOR')).toBe(true);
    expect(canRoleManageRemoteLanguages('DOCENTE')).toBe(false);
    expect(canRoleManageRemoteLanguages('ADMINISTRATIVO')).toBe(false);
    expect(canRoleManageRemoteLanguages('ALUMNO')).toBe(false);

    const fake = createFakeCatalogSupabaseClient({ role: 'COORDINADOR' });
    const repo = new RemoteCatalogRepository({ clientOverride: fake.client });
    const service = new RemoteCatalogService(repo);

    // COORDINADOR rechazado en carreras (tanto en capa 2 como en capa 3/RLS)
    const coordCareerCreate = await service.createCareer(
      makeSession('COORDINADOR'),
      { clave: 'ICD', nombre: 'Ingeniería en Ciencia de Datos', tipoPrograma: 'Ingeniería', unidadAcademica: 'UPIICSA' },
      []
    );
    expect(coordCareerCreate.ok).toBe(false);
    if (!coordCareerCreate.ok) expect(coordCareerCreate.code).toBe('ACCESS_DENIED');

    const directCoordCareerInsert = await repo.createCareer({
      id: 'car-icd',
      clave: 'ICD',
      nombre: 'Ingeniería en Ciencia de Datos',
      tipoPrograma: 'Ingeniería',
      unidadAcademica: 'UPIICSA',
    });
    expect(directCoordCareerInsert.ok).toBe(false);
    if (!directCoordCareerInsert.ok) expect(directCoordCareerInsert.code).toBe('ACCESS_DENIED');

    // COORDINADOR sí puede crear idiomas
    const coordLangCreate = await service.createLanguage(
      makeSession('COORDINADOR'),
      { nombre: 'Coreano', codigo: 'KOR', descripcion: 'Nivel inicial', flagAssetId: 'kr' },
      []
    );
    expect(coordLangCreate.ok).toBe(true);

    // DOCENTE, ADMINISTRATIVO y ALUMNO rechazados en ambos catálogos
    for (const deniedRole of ['DOCENTE', 'ADMINISTRATIVO', 'ALUMNO'] as const) {
      const langDenied = await service.loadLanguagesCatalog(makeSession(deniedRole));
      expect(langDenied.ok).toBe(false);
      if (!langDenied.ok) expect(langDenied.code).toBe('ACCESS_DENIED');

      const careerDenied = await service.loadCareersCatalog(makeSession(deniedRole));
      expect(careerDenied.ok).toBe(false);
      if (!careerDenied.ok) expect(careerDenied.code).toBe('ACCESS_DENIED');
    }
  });

  it('[P1.3C-02] Idiomas remotos: alta, rechazo de duplicados, renombrado vía rename_language_atomic sincronizando cursos e inactivación conservando historial', async () => {
    const fake = createFakeCatalogSupabaseClient({
      role: 'ADMIN',
      languages: [
        {
          id: 'lang-en',
          nombre: 'Inglés',
          codigo: 'EN',
          descripcion: 'Base',
          flag_asset_id: 'gb',
          activo: true,
          fecha_creacion: '2026-01-15T06:00:00.000Z',
          fecha_actualizacion: '2026-01-15T06:00:00.000Z',
        },
      ],
      courses: [{ id: 'cur-1', idioma_id: 'lang-en', idioma: 'Inglés', activa: true }],
    });
    const repo = new RemoteCatalogRepository({ clientOverride: fake.client });
    const service = new RemoteCatalogService(repo);
    const admin = makeSession('ADMIN');

    const loaded = await service.loadLanguagesCatalog(admin);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.data.rows).toHaveLength(1);
    expect(loaded.data.rows[0].groupsCount).toBe(1);

    // Rechazo de duplicado
    const dup = await service.createLanguage(
      admin,
      { nombre: 'Ingles', codigo: 'ENG', descripcion: 'Dup' },
      loaded.data.rows.map((r) => r.language)
    );
    expect(dup.ok).toBe(false);

    // Renombrado atómico canalizado por RPC rename_language_atomic (nunca UPDATE directo de nombre/codigo)
    const renamed = await service.updateLanguage(
      admin,
      loaded.data.rows[0].language,
      { nombre: 'Inglés Académico', descripcion: 'Actualizado', flagAssetId: 'gb' },
      loaded.data.rows.map((r) => r.language)
    );
    expect(renamed.ok).toBe(true);
    expect(fake.rpcCalls.filter((c) => c.fn === 'rename_language_atomic')).toEqual([
      { fn: 'rename_language_atomic', args: { p_language_id: 'lang-en', p_new_nombre: 'Inglés Académico' } },
    ]);
    expect(fake.db.cursos_idiomas_celex[0].idioma).toBe('Inglés Académico');
    // Confirmar que ningún UPDATE tocó nombre ni codigo
    for (const u of fake.updateCalls) {
      expect(u.patch).not.toHaveProperty('nombre');
      expect(u.patch).not.toHaveProperty('codigo');
    }

    // Inactivación conserva cursos vinculados
    const inactivated = await service.setLanguageActive(admin, loaded.data.rows[0].language, false);
    expect(inactivated.ok).toBe(true);
    expect(fake.db.cursos_idiomas_celex).toHaveLength(1);
    expect(fake.db.idiomas_celex[0].activo).toBe(false);
  });

  it('[P1.3C-03] Carreras remotas: alta, edición, duplicados rechazados, inactivación conservando alumnos y lectura pública solo activos sin fallback DEMO', async () => {
    const fake = createFakeCatalogSupabaseClient({
      role: 'ADMIN',
      careers: [
        {
          id: 'car-lci',
          clave: 'LCI',
          nombre: 'Licenciatura en Ciencias de la Informática',
          tipo_programa: 'Licenciatura',
          unidad_academica: 'UPIICSA',
          activo: true,
          fecha_creacion: '2026-01-15T06:00:00.000Z',
          fecha_actualizacion: '2026-01-15T06:00:00.000Z',
        },
      ],
      students: [{ carrera: 'Licenciatura en Ciencias de la Informática' }],
    });
    const repo = new RemoteCatalogRepository({ clientOverride: fake.client });
    const service = new RemoteCatalogService(repo);
    const admin = makeSession('ADMIN');

    const created = await service.createCareer(
      admin,
      { clave: 'ICD', nombre: 'Ingeniería en Ciencia de Datos', tipoPrograma: 'Ingeniería', unidadAcademica: 'UPIICSA' },
      []
    );
    expect(created.ok).toBe(true);

    // Validación de duplicados por clave y nombre
    const currentCareers: AcademicCareer[] = fake.db.carreras_celex.map((c) => ({
      id: String(c.id),
      clave: String(c.clave),
      nombre: String(c.nombre),
      tipoPrograma: c.tipo_programa as AcademicCareer['tipoPrograma'],
      unidadAcademica: String(c.unidad_academica),
      activo: Boolean(c.activo),
      fechaCreacion: String(c.fecha_creacion),
      fechaActualizacion: String(c.fecha_actualizacion),
    }));
    expect(
      validateRemoteCareerForm(
        { clave: 'icd', nombre: 'Otra Carrera', tipoPrograma: 'Ingeniería', unidadAcademica: 'UPIICSA' },
        currentCareers
      ).ok
    ).toBe(false);

    // Bloquear renombrado de carrera con expedientes asociados (protege referencias textuales y conteos históricos)
    const lci = currentCareers.find((c) => c.id === 'car-lci')!;
    const blockedRename = await service.updateCareer(
      admin,
      lci,
      {
        clave: lci.clave,
        nombre: 'Licenciatura en Informática Renombrada',
        tipoPrograma: lci.tipoPrograma,
        unidadAcademica: lci.unidadAcademica,
      },
      currentCareers,
      1
    );
    expect(blockedRename.ok).toBe(false);
    if (!blockedRename.ok) expect(blockedRename.code).toBe('VALIDATION_ERROR');

    // Inactivar LCI preserva el alumno histórico y la excluye de lectura pública activa
    const inact = await service.setCareerActive(admin, lci, false);
    expect(inact.ok).toBe(true);
    expect(fake.db.alumnos_celex[0].carrera).toBe('Licenciatura en Ciencias de la Informática');

    const publicActive = await service.listPublicActiveCareers();
    expect(publicActive.ok).toBe(true);
    if (publicActive.ok) {
      expect(publicActive.data.map((c) => c.clave)).toEqual(['ICD']);
    }

    // Error de conexión en lectura pública anónima NO hace fallback a DEMO_ISOLATED
    const failingAnonRepo = new RemoteCatalogRepository({
      clientOverride: null,
      publicFetchOverride: async () => {
        throw new Error('network down');
      },
    });
    const anonFail = await failingAnonRepo.listPublicActiveCareers();
    expect(anonFail.ok).toBe(false);
    if (!anonFail.ok) expect(anonFail.code).toBe('CONNECTION_ERROR');
  });

  it('[P1.3C-04] Vistas remotas, filtros, clasificación de errores PostgREST y bloqueos fail-closed de UI', () => {
    expect(classifyPostgrestError({ code: '42501', message: 'rls' }, 'CAREER').code).toBe('ACCESS_DENIED');
    expect(classifyPostgrestError({ code: '23505', message: 'dup' }, 'LANGUAGE').code).toBe('DUPLICATE_ENTRY');
    expect(classifyPostgrestError({ code: '22023', message: 'bad' }, 'LANGUAGE').code).toBe('VALIDATION_ERROR');
    expect(classifyPostgrestError(new Error('timeout'), 'READ').code).toBe('CONNECTION_ERROR');

    // COORDINADOR denegado en RemoteCareersCatalogView, permitido en RemoteLanguagesCatalogView
    const coord = makeSession('COORDINADOR');
    const deniedCareersHtml = renderToStaticMarkup(
      React.createElement(RemoteCareersCatalogView, {
        session: coord,
        onSuccess: () => {},
        onError: () => {},
      })
    );
    expect(deniedCareersHtml).toContain('remote-careers-denied');

    const allowedLangsHtml = renderToStaticMarkup(
      React.createElement(RemoteLanguagesCatalogView, {
        session: coord,
        onSuccess: () => {},
        onError: () => {},
      })
    );
    expect(allowedLangsHtml).toContain('remote-languages-catalog');

    // DOCENTE denegado en ambas vistas
    const doc = makeSession('DOCENTE');
    expect(
      renderToStaticMarkup(
        React.createElement(RemoteLanguagesCatalogView, { session: doc, onSuccess: () => {}, onError: () => {} })
      )
    ).toContain('remote-languages-denied');

    // Inicio de panel remoto refleja integración P1.3C
    const homeAdminHtml = renderToStaticMarkup(
      React.createElement(CoordinationPortalView, {
        session: makeSession('ADMIN'),
        activeTab: 'inicio',
        onNavigate: () => {},
        onRefreshData: () => {},
      })
    );
    expect(homeAdminHtml).toContain('Integrado en P1.3C (Supabase RLS)');

    // Filtros puros
    const sampleLang: AcademicLanguage = {
      id: 'lang-ko',
      nombre: 'Coreano',
      codigo: 'KOR',
      descripcion: 'TOPIK',
      activo: false,
      fechaCreacion: '',
      fechaActualizacion: '',
    };
    expect(
      filterRemoteLanguageRows(
        [
          {
            language: sampleLang,
            groupsCount: 0,
            activeGroupsCount: 0,
            teachersCount: 0,
            enrollmentsCount: 0,
            activeEnrollmentsCount: 0,
            requestsCount: 0,
            activeRequestsCount: 0,
          },
        ],
        { search: 'topik', estado: 'INACTIVO' }
      )
    ).toHaveLength(1);

    const sampleCareer: AcademicCareer = {
      id: 'car-icd',
      clave: 'ICD',
      nombre: 'Ingeniería en Ciencia de Datos',
      tipoPrograma: 'Ingeniería',
      unidadAcademica: 'UPIICSA',
      activo: true,
      fechaCreacion: '',
      fechaActualizacion: '',
    };
    expect(
      filterRemoteCareerRows([{ career: sampleCareer, studentsCount: 2 }], {
        search: 'datos',
        estado: 'ACTIVO',
        tipoPrograma: 'Ingeniería',
        unidadAcademica: 'UPIICSA',
      })
    ).toHaveLength(1);
  });

  it('[P1.3C-05] Migración 08 y Rollback 98 cumplen OBS-M08-01 (UTF-8 sin BOM), OBS-M08-02 (fail-closed sin COALESCE privilegiado) y guarda de renombrado de carreras vinculadas', () => {
    const mig08Buf = readFileSync(
      resolve(projectRoot, 'supabase/migrations/20261206_phaseP1_3c_08_catalogs_server_audit_and_immutability.sql')
    );
    const rb98Buf = readFileSync(
      resolve(projectRoot, 'supabase/p1_1_manual/98_p1_3c_08_rollback_nondestructive.sql')
    );
    const verify08Buf = readFileSync(
      resolve(projectRoot, 'supabase/p1_1_manual/08_p1_3c_verify_mig08_readonly.sql')
    );

    for (const buf of [mig08Buf, rb98Buf, verify08Buf]) {
      expect(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf).toBe(false);
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(buf);
      expect(decoded).not.toContain('\uFFFD');
      expect(decoded).not.toMatch(/Ã[¡©­³º±]|Â¿|Â¡|â€/);
    }

    const mig08 = mig08Buf.toString('utf8');
    const rb98 = rb98Buf.toString('utf8');
    const verify08 = verify08Buf.toString('utf8');

    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '');
    const c08 = strip(mig08);
    const cRb = strip(rb98);
    const cVer = strip(verify08);

    expect(c08).not.toMatch(/\b(DROP\s+TABLE|TRUNCATE|DELETE\s+FROM|GRANT\s+DELETE)\b/i);
    // OBS-M08-02: Prohibido COALESCE privilegiado por defecto
    expect(c08).not.toMatch(/COALESCE\s*\(\s*public\.current_user_role\(\)\s*,\s*'(COORDINADOR|ADMIN)'/i);
    expect(c08).toContain("IF v_role IS NULL OR v_role NOT IN ('COORDINADOR', 'ADMIN') THEN");
    expect(c08).toContain("IF v_role IS NULL OR v_role <> 'ADMIN' THEN");
    expect(c08).toContain("USING ERRCODE = '42501'");
    // Guarda de renombrado de carreras vinculadas
    expect(c08).toContain('CREATE TRIGGER trg_carreras_celex_guard_referenced_rename');
    expect(c08).toContain('REVOKE ALL ON FUNCTION public._guard_career_rename_when_referenced() FROM PUBLIC, anon, authenticated, service_role;');
    expect(c08).toContain('REVOKE UPDATE (codigo) ON public.idiomas_celex FROM PUBLIC, anon, authenticated;');
    expect(c08).toContain('CREATE TRIGGER trg_idiomas_celex_server_audit');
    expect(c08).toContain('CREATE TRIGGER trg_carreras_celex_server_audit');
    expect(c08).toContain('REVOKE ALL ON FUNCTION public._audit_idiomas_celex_changes() FROM PUBLIC, anon, authenticated, service_role;');
    expect(c08).toContain('REVOKE ALL ON FUNCTION public._audit_carreras_celex_changes() FROM PUBLIC, anon, authenticated, service_role;');

    expect(cRb).not.toMatch(/\b(DROP\s+TABLE|TRUNCATE|DELETE\s+FROM)\b/i);
    expect(cRb).toContain('DROP TRIGGER IF EXISTS trg_idiomas_celex_server_audit ON public.idiomas_celex;');
    expect(cRb).toContain('DROP TRIGGER IF EXISTS trg_carreras_celex_server_audit ON public.carreras_celex;');
    expect(cRb).toContain('DROP TRIGGER IF EXISTS trg_carreras_celex_guard_referenced_rename ON public.carreras_celex;');

    expect(cVer).not.toMatch(/\b(INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE|GRANT\s+|REVOKE\s+)\b/i);
  });
});
