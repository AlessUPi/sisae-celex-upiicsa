// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// PRUEBAS AUTOMATIZADAS — FASE P1.4A: INTEGRACIÓN REMOTA DE GRUPOS, DOCENTES
// Y OFERTA ACADÉMICA (SUPABASE_AUTH + MIGRACIÓN 09)
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AcademicLanguage, AuthSession, UserRole } from '../../types';
import type { AuthConfigInput } from '../../layer2_business/auth/authContracts';
import {
  setAuthConfigInputOverrideForTests,
  setAuthModeOverrideForTests,
} from '../../layer2_business/authModeConfig';
import {
  RemoteAcademicRepository,
  type RemoteAcademicTeacher,
  type RemoteCourseRecord,
} from '../../layer3_data/remoteAcademicRepository';
import {
  RemoteAcademicService,
  type RemoteGroupFormInput,
} from '../../layer2_business/remoteAcademicService';
import { HomePage } from '../../layer1_presentation/pages/HomePage';
import { WeeklyScheduleView } from '../../layer1_presentation/components/WeeklyScheduleView';
import { CalendarPage } from '../../layer1_presentation/pages/CalendarPage';
import { ActivityCard } from '../../layer1_presentation/components/ActivityCard';
import { ActivityDetailModal } from '../../layer1_presentation/components/ActivityDetailModal';
import { RemoteCoordinationAcademicViews } from '../../layer1_presentation/components/coordination/RemoteCoordinationAcademicViews';
import { RemoteTeacherPendingViews } from '../../layer1_presentation/components/teacher/RemoteTeacherPendingViews';
import { RemoteStudentPendingViews } from '../../layer1_presentation/components/RemoteStudentPendingViews';

const REMOTE_CONFIG: AuthConfigInput = {
  rawMode: 'SUPABASE_AUTH',
  rawSupabaseUrl: 'https://ggfososkxgadtzomitxb.supabase.co',
  rawSupabaseKey: 'sb_publishable_p1_4a_remote_academic_test_001',
  isBuildCommand: false,
  prod: false,
  dev: true,
  viteMode: 'development',
  nodeEnv: 'development',
  hostname: '127.0.0.1',
};

function makeSession(role: UserRole, overrides?: Partial<NonNullable<AuthSession['user']>>): AuthSession {
  return {
    isAuthenticated: true,
    authMode: 'SUPABASE_AUTH',
    accountStatus: 'LINKED_ACTIVE',
    user: {
      authUserId: `auth-${role.toLowerCase()}-001`,
      id: role === 'DOCENTE' ? 'prof-chi-01' : `usr-${role.toLowerCase()}-001`,
      teacherId: role === 'DOCENTE' ? 'prof-chi-01' : undefined,
      identificador: role === 'ALUMNO' ? '2026600999' : `${role.toLowerCase()}@ipn.mx`,
      nombre: `Usuario ${role} Remoto`,
      correo: `${role.toLowerCase()}@ipn.mx`,
      correoAuth: `${role.toLowerCase()}@ipn.mx`,
      rol: role,
      ...overrides,
    },
  };
}

interface InMemoryAcademicState {
  languages: AcademicLanguage[];
  teachers: RemoteAcademicTeacher[];
  courses: RemoteCourseRecord[];
  enrollmentsByCourse: Record<string, { total: number; active: number }>;
  requestsByCourse: Record<string, { total: number; active: number }>;
  createdPayloads: Array<Record<string, unknown>>;
  updatedPayloads: Array<Record<string, unknown>>;
  deleteCalls: number;
}

function createInitialState(): InMemoryAcademicState {
  const languages: AcademicLanguage[] = [
    {
      id: 'lang-ing',
      nombre: 'Inglés',
      codigo: 'ING',
      descripcion: 'Idioma inglés CELEX',
      flagAssetId: 'GB',
      activo: true,
      fechaCreacion: '2026-01-01T00:00:00Z',
      fechaActualizacion: '2026-01-01T00:00:00Z',
    },
    {
      id: 'lang-chi',
      nombre: 'Chino mandarín',
      codigo: 'CHI',
      descripcion: 'Chino mandarín HSK',
      flagAssetId: 'CN',
      activo: true,
      fechaCreacion: '2026-12-06T00:00:00Z',
      fechaActualizacion: '2026-12-06T00:00:00Z',
    },
    {
      id: 'lang-ale',
      nombre: 'Alemán',
      codigo: 'ALE',
      descripcion: 'Alemán suspendido temporalmente',
      flagAssetId: 'DE',
      activo: false,
      fechaCreacion: '2026-01-01T00:00:00Z',
      fechaActualizacion: '2026-01-01T00:00:00Z',
    },
  ];

  const teachers: RemoteAcademicTeacher[] = [
    {
      id: 'prof-ing-01',
      nombreCompleto: 'Mtro. Carlos Inglés',
      especialidad: 'Enseñanza de Inglés',
      idiomas: ['Inglés'],
      certificaciones: 'CELTA / TKT',
      semblanza: 'Docente titular de Inglés',
      activo: true,
    },
    {
      id: 'prof-chi-01',
      nombreCompleto: 'Mtra. Mei Lin Chen',
      especialidad: 'Chino Mandarín HSK',
      idiomas: ['Chino mandarín', 'Inglés'],
      certificaciones: 'HSK 6',
      semblanza: 'Docente especialista en Chino mandarín',
      activo: true,
    },
    {
      id: 'prof-inactivo-01',
      nombreCompleto: 'Prof. Inactivo Prueba',
      especialidad: 'Inglés',
      idiomas: ['Inglés', 'Chino mandarín'],
      certificaciones: 'TKT',
      semblanza: 'Baja temporal',
      activo: false,
    },
  ];

  const courses: RemoteCourseRecord[] = [
    {
      id: 'cur-ing-b1-20262',
      idiomaId: 'lang-ing',
      nombre: 'Inglés Básico 1 Matutino',
      idioma: 'Inglés',
      categoria: 'Inglés',
      nivel: 'Básico',
      subnivel: 'ING-B1-01',
      codigoGrupo: 'ING-B1-01',
      modalidad: 'Regular',
      profesorId: 'prof-ing-01',
      profesorNombre: 'Mtro. Carlos Inglés',
      cupoMaximo: 25,
      cupoOcupado: 10,
      salonOEspacio: 'Edificio CELEX Aula 101',
      dias: ['Lunes', 'Miércoles', 'Viernes'],
      horaInicio: '09:00',
      horaFin: '11:00',
      turno: 'Matutino',
      creditosElectiva: 3,
      costoInterno: 850,
      costoExterno: 1450,
      descripcion: 'Curso inicial de inglés CELEX.',
      requisitos: 'Examen de colocación',
      imagenUrl: '',
      activa: true,
      semestrePeriodo: '2026-2',
      fechaInicio: '2026-08-10',
      fechaFin: '2026-12-10',
    },
    {
      id: 'cur-chi-b1-20262',
      idiomaId: 'lang-chi',
      nombre: 'Chino mandarín Básico 1',
      idioma: 'Chino mandarín',
      categoria: 'Chino mandarín',
      nivel: 'Básico',
      subnivel: 'CHI-B1-01',
      codigoGrupo: 'CHI-B1-01',
      modalidad: 'Sabatino',
      profesorId: 'prof-chi-01',
      profesorNombre: 'Mtra. Mei Lin Chen',
      cupoMaximo: 20,
      cupoOcupado: 4,
      salonOEspacio: 'Edificio CELEX Aula 204',
      dias: ['Sábado'],
      horaInicio: '09:00',
      horaFin: '13:00',
      turno: 'Sabatino',
      creditosElectiva: 3,
      costoInterno: 900,
      costoExterno: 1550,
      descripcion: 'Chino mandarín nivel inicial HSK 1.',
      requisitos: 'Sin conocimientos previos',
      imagenUrl: '',
      activa: true,
      semestrePeriodo: '2026-2',
      fechaInicio: '2026-08-15',
      fechaFin: '2026-12-12',
    },
    {
      id: 'cur-ale-inactivo-lang',
      idiomaId: 'lang-ale',
      nombre: 'Alemán Básico 1 (Idioma inactivo)',
      idioma: 'Alemán',
      categoria: 'Alemán',
      nivel: 'Básico',
      subnivel: 'ALE-B1-01',
      codigoGrupo: 'ALE-B1-01',
      modalidad: 'Regular',
      profesorId: '',
      profesorNombre: 'Por asignar',
      cupoMaximo: 20,
      cupoOcupado: 2,
      salonOEspacio: 'Edificio CELEX Aula 301',
      dias: ['Martes', 'Jueves'],
      horaInicio: '14:00',
      horaFin: '16:00',
      turno: 'Vespertino',
      creditosElectiva: 3,
      costoInterno: 850,
      costoExterno: 1450,
      descripcion: 'Curso de idioma actualmente inactivo.',
      requisitos: '',
      imagenUrl: '',
      activa: true,
      semestrePeriodo: '2026-2',
    },
    {
      id: 'cur-ing-cerrado',
      idiomaId: 'lang-ing',
      nombre: 'Inglés Básico 2 (Inactivo)',
      idioma: 'Inglés',
      categoria: 'Inglés',
      nivel: 'Básico',
      subnivel: 'ING-B2-99',
      codigoGrupo: 'ING-B2-99',
      modalidad: 'Regular',
      profesorId: 'prof-ing-01',
      profesorNombre: 'Mtro. Carlos Inglés',
      cupoMaximo: 25,
      cupoOcupado: 15,
      salonOEspacio: 'Edificio CELEX Aula 102',
      dias: ['Martes', 'Jueves'],
      horaInicio: '11:00',
      horaFin: '13:00',
      turno: 'Matutino',
      creditosElectiva: 3,
      costoInterno: 850,
      costoExterno: 1450,
      descripcion: 'Grupo histórico inactivo.',
      requisitos: '',
      imagenUrl: '',
      activa: false,
      semestrePeriodo: '2026-2',
    },
  ];

  return {
    languages,
    teachers,
    courses,
    enrollmentsByCourse: {
      'cur-ing-b1-20262': { total: 10, active: 10 },
      'cur-chi-b1-20262': { total: 4, active: 4 },
      'cur-ing-cerrado': { total: 15, active: 0 },
    },
    requestsByCourse: {
      'cur-ing-b1-20262': { total: 3, active: 2 },
    },
    createdPayloads: [],
    updatedPayloads: [],
    deleteCalls: 0,
  };
}

function createFakeRepo(state: InMemoryAcademicState): RemoteAcademicRepository {
  const repo = new RemoteAcademicRepository();

  vi.spyOn(repo, 'listPublicOffer').mockImplementation(async () => {
    const activeLanguages = state.languages.filter((l) => l.activo);
    const activeLangIds = new Set(activeLanguages.map((l) => l.id));
    const courses = state.courses.filter((c) => c.activa && activeLangIds.has(c.idiomaId));
    return { ok: true, data: { courses, activeLanguages } };
  });

  vi.spyOn(repo, 'listCoordinationData').mockImplementation(async () => ({
    ok: true,
    data: {
      courses: [...state.courses],
      teachers: [...state.teachers],
      languages: [...state.languages],
      enrollmentsByCourse: { ...state.enrollmentsByCourse },
      requestsByCourse: { ...state.requestsByCourse },
      auditEvents: [],
    },
  }));

  vi.spyOn(repo, 'listTeacherAssignedCourses').mockImplementation(async (teacherId: string) => ({
    ok: true,
    data: {
      // Simula retorno filtrado + un registro de otro docente para verificar defensa en profundidad
      courses: state.courses.filter((c) => c.profesorId === teacherId || c.id === 'cur-ing-b1-20262'),
      languages: [...state.languages],
    },
  }));

  vi.spyOn(repo, 'createCourse').mockImplementation(async (input) => {
    state.createdPayloads.push(input as unknown as Record<string, unknown>);
    const record: RemoteCourseRecord = {
      id: input.id,
      idiomaId: input.idiomaId,
      nombre: input.nombre,
      idioma: input.idioma,
      categoria: input.idioma,
      nivel: input.nivel,
      subnivel: input.subnivel,
      codigoGrupo: input.subnivel,
      modalidad: input.modalidad,
      profesorId: input.profesorId ?? '',
      profesorNombre: input.profesorNombre ?? 'Por asignar',
      cupoMaximo: input.cupoMaximo,
      cupoOcupado: 0,
      salonOEspacio: input.salon,
      dias: [...input.dias],
      horaInicio: input.horaInicio,
      horaFin: input.horaFin,
      turno: input.turno,
      creditosElectiva: input.creditosElectiva,
      costoInterno: input.costoInterno,
      costoExterno: input.costoExterno,
      descripcion: input.descripcion,
      requisitos: input.requisitos,
      imagenUrl: '',
      activa: true,
      semestrePeriodo: input.semestrePeriodo,
      fechaInicio: input.fechaInicio ?? undefined,
      fechaFin: input.fechaFin ?? undefined,
      fechaExamenDiagnostico: input.fechaExamenDiagnostico ?? undefined,
    };
    state.courses.push(record);
    return { ok: true, data: record };
  });

  vi.spyOn(repo, 'updateCourse').mockImplementation(async (id, patch) => {
    state.updatedPayloads.push({ id, ...patch } as unknown as Record<string, unknown>);
    const idx = state.courses.findIndex((c) => c.id === id);
    if (idx < 0) {
      return { ok: false, code: 'NOT_FOUND', error: 'Grupo no encontrado.' };
    }
    const prev = state.courses[idx];
    const next: RemoteCourseRecord = {
      ...prev,
      nombre: patch.nombre,
      idiomaId: patch.idiomaId,
      idioma: patch.idioma,
      categoria: patch.idioma,
      nivel: patch.nivel,
      subnivel: patch.subnivel,
      codigoGrupo: patch.subnivel,
      modalidad: patch.modalidad,
      profesorId: patch.profesorId ?? '',
      profesorNombre: patch.profesorNombre ?? 'Por asignar',
      cupoMaximo: patch.cupoMaximo,
      salonOEspacio: patch.salon,
      dias: [...patch.dias],
      horaInicio: patch.horaInicio,
      horaFin: patch.horaFin,
      turno: patch.turno,
      creditosElectiva: patch.creditosElectiva,
      costoInterno: patch.costoInterno,
      costoExterno: patch.costoExterno,
      descripcion: patch.descripcion,
      requisitos: patch.requisitos,
      semestrePeriodo: patch.semestrePeriodo,
      fechaInicio: patch.fechaInicio ?? undefined,
      fechaFin: patch.fechaFin ?? undefined,
      fechaExamenDiagnostico: patch.fechaExamenDiagnostico ?? undefined,
    };
    state.courses[idx] = next;
    return { ok: true, data: next };
  });

  vi.spyOn(repo, 'assignTeacher').mockImplementation(async (id, profesorId, profesorNombre) => {
    state.updatedPayloads.push({ id, profesorId, profesorNombre });
    const idx = state.courses.findIndex((c) => c.id === id);
    if (idx < 0) return { ok: false, code: 'NOT_FOUND', error: 'Grupo no encontrado.' };
    const next: RemoteCourseRecord = {
      ...state.courses[idx],
      profesorId: profesorId ?? '',
      profesorNombre: profesorNombre ?? 'Por asignar',
    };
    state.courses[idx] = next;
    return { ok: true, data: next };
  });

  vi.spyOn(repo, 'setCourseActive').mockImplementation(async (id, activa) => {
    state.updatedPayloads.push({ id, activa });
    const idx = state.courses.findIndex((c) => c.id === id);
    if (idx < 0) return { ok: false, code: 'NOT_FOUND', error: 'Grupo no encontrado.' };
    const next: RemoteCourseRecord = { ...state.courses[idx], activa };
    state.courses[idx] = next;
    return { ok: true, data: next };
  });

  return repo;
}

describe('Fase P1.4A — Integración remota de grupos, docentes y oferta académica', () => {
  beforeEach(() => {
    setAuthModeOverrideForTests(null);
    setAuthConfigInputOverrideForTests(REMOTE_CONFIG);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setAuthConfigInputOverrideForTests(null);
    setAuthModeOverrideForTests(null);
  });

  it('[P1.4A-01] Crea grupos con idioma activo dinámico (incluido Chino mandarín) y rechaza idiomas inactivos', async () => {
    const state = createInitialState();
    const repo = createFakeRepo(state);
    const service = new RemoteAcademicService(repo);
    const coord = makeSession('COORDINADOR');

    const loaded = await service.loadCoordinationSnapshot(coord);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const chiInput: RemoteGroupFormInput = {
      nombre: 'Chino mandarín Básico 2 Vespertino',
      idioma: 'Chino mandarín',
      nivel: 'Básico',
      codigoGrupo: 'CHI-B2-01',
      modalidad: 'Regular',
      turno: 'Vespertino',
      semestrePeriodo: '2026-2',
      cupoMaximo: 22,
      salonOEspacio: 'Edificio CELEX Aula 205',
      dias: ['Martes', 'Jueves'],
      horaInicio: '16:00',
      horaFin: '18:00',
      fechaInicio: '2026-08-11',
      fechaFin: '2026-12-11',
      profesorId: 'prof-chi-01',
      costoInterno: 900,
      costoExterno: 1550,
      creditosElectiva: 3,
      descripcion: 'Segundo módulo de chino mandarín',
      requisitos: 'HSK 1',
    };

    const created = await service.createGroup(coord, chiInput, loaded.data);
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.data.idioma).toBe('Chino mandarín');
      expect(created.data.idiomaId).toBe('lang-chi');
      expect(created.data.subnivel).toBe('CHI-B2-01');
      expect(created.data.profesorId).toBe('prof-chi-01');
      expect(created.data.cupoOcupado).toBe(0);
    }

    // Nunca envía cupoOcupado ni cupo_ocupado en payload de creación
    expect(state.createdPayloads.length).toBe(1);
    expect('cupoOcupado' in state.createdPayloads[0]).toBe(false);
    expect('cupo_ocupado' in state.createdPayloads[0]).toBe(false);

    // Idioma inactivo rechazado
    const inactiveLangRes = await service.createGroup(
      coord,
      { ...chiInput, idioma: 'Alemán', codigoGrupo: 'ALE-B2-01', profesorId: '' },
      loaded.data
    );
    expect(inactiveLangRes.ok).toBe(false);
    if (!inactiveLangRes.ok) {
      expect(inactiveLangRes.code).toBe('VALIDATION_ERROR');
    }
  });

  it('[P1.4A-02] Rechaza códigos de grupo duplicados en el mismo periodo y permite mismo código en otro periodo', async () => {
    const state = createInitialState();
    const repo = createFakeRepo(state);
    const service = new RemoteAcademicService(repo);
    const admin = makeSession('ADMIN');

    const loaded = await service.loadCoordinationSnapshot(admin);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const dupInput: RemoteGroupFormInput = {
      nombre: 'Inglés Básico 1 Duplicado',
      idioma: 'Inglés',
      nivel: 'Básico',
      codigoGrupo: 'ING-B1-01',
      modalidad: 'Regular',
      turno: 'Vespertino',
      semestrePeriodo: '2026-2',
      cupoMaximo: 25,
      salonOEspacio: 'Aula 109',
      dias: ['Martes', 'Jueves'],
      horaInicio: '15:00',
      horaFin: '17:00',
      fechaInicio: '2026-08-11',
      fechaFin: '2026-12-11',
      profesorId: '',
      costoInterno: 850,
      costoExterno: 1450,
      creditosElectiva: 3,
      descripcion: '',
      requisitos: '',
    };

    const dup = await service.createGroup(admin, dupInput, loaded.data);
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.code).toBe('DUPLICATE_CODE');
    }

    const otherPeriod = await service.createGroup(
      admin,
      { ...dupInput, semestrePeriodo: '2027-1' },
      loaded.data
    );
    expect(otherPeriod.ok).toBe(true);
  });

  it('[P1.4A-03] Valida compatibilidad de idioma y estado activo del docente al crear o asignar titular', async () => {
    const state = createInitialState();
    const repo = createFakeRepo(state);
    const service = new RemoteAcademicService(repo);
    const coord = makeSession('COORDINADOR');

    const loaded = await service.loadCoordinationSnapshot(coord);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const chiGroup = loaded.data.groups.find((g) => g.course.id === 'cur-chi-b1-20262')!;

    // Docente de Inglés no puede ser asignado a Chino mandarín
    const incompatible = await service.assignTeacher(coord, chiGroup, 'prof-ing-01', loaded.data);
    expect(incompatible.ok).toBe(false);
    if (!incompatible.ok) {
      expect(incompatible.code).toBe('VALIDATION_ERROR');
      expect(incompatible.error).toContain('no imparte el idioma');
    }

    // Docente inactivo no puede ser asignado
    const inactiveTeacher = await service.assignTeacher(
      coord,
      chiGroup,
      'prof-inactivo-01',
      loaded.data
    );
    expect(inactiveTeacher.ok).toBe(false);
    if (!inactiveTeacher.ok) {
      expect(inactiveTeacher.code).toBe('VALIDATION_ERROR');
      expect(inactiveTeacher.error).toContain('inactivo');
    }

    // Quitar titular (null) es válido
    const unassigned = await service.assignTeacher(coord, chiGroup, null, loaded.data);
    expect(unassigned.ok).toBe(true);
    if (unassigned.ok) {
      expect(unassigned.data.profesorId).toBe('');
    }
  });

  it('[P1.4A-04] Detecta y rechaza conflictos de horario por docente y por salón', async () => {
    const state = createInitialState();
    const repo = createFakeRepo(state);
    const service = new RemoteAcademicService(repo);
    const coord = makeSession('COORDINADOR');

    const loaded = await service.loadCoordinationSnapshot(coord);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    // Empalme de docente (prof-ing-01 ya da clase Lunes 09:00-11:00)
    const teacherOverlap = await service.createGroup(
      coord,
      {
        nombre: 'Inglés Básico 2 Empalme Docente',
        idioma: 'Inglés',
        nivel: 'Básico',
        codigoGrupo: 'ING-B2-02',
        modalidad: 'Regular',
        turno: 'Matutino',
        semestrePeriodo: '2026-2',
        cupoMaximo: 25,
        salonOEspacio: 'Aula 199',
        dias: ['Lunes'],
        horaInicio: '10:00',
        horaFin: '12:00',
        fechaInicio: '2026-08-10',
        fechaFin: '2026-12-10',
        profesorId: 'prof-ing-01',
        costoInterno: 850,
        costoExterno: 1450,
        creditosElectiva: 3,
        descripcion: '',
        requisitos: '',
      },
      loaded.data
    );
    expect(teacherOverlap.ok).toBe(false);
    if (!teacherOverlap.ok) {
      expect(teacherOverlap.code).toBe('SCHEDULE_CONFLICT');
      expect(teacherOverlap.error).toContain('Conflicto de horario docente');
    }

    // Empalme de salón (Edificio CELEX Aula 101 ocupado Lunes 09:00-11:00)
    const roomOverlap = await service.createGroup(
      coord,
      {
        nombre: 'Chino mandarín Empalme Salón',
        idioma: 'Chino mandarín',
        nivel: 'Básico',
        codigoGrupo: 'CHI-B1-09',
        modalidad: 'Regular',
        turno: 'Matutino',
        semestrePeriodo: '2026-2',
        cupoMaximo: 20,
        salonOEspacio: 'Edificio CELEX Aula 101',
        dias: ['Lunes'],
        horaInicio: '09:30',
        horaFin: '11:30',
        fechaInicio: '2026-08-10',
        fechaFin: '2026-12-10',
        profesorId: 'prof-chi-01',
        costoInterno: 900,
        costoExterno: 1550,
        creditosElectiva: 3,
        descripcion: '',
        requisitos: '',
      },
      loaded.data
    );
    expect(roomOverlap.ok).toBe(false);
    if (!roomOverlap.ok) {
      expect(roomOverlap.code).toBe('SCHEDULE_CONFLICT');
      expect(roomOverlap.error).toContain('Conflicto de salón');
    }
  });

  it('[P1.4A-05] Impide reducir cupo_maximo debajo de cupo_ocupado real y nunca edita cupo_ocupado', async () => {
    const state = createInitialState();
    const repo = createFakeRepo(state);
    const service = new RemoteAcademicService(repo);
    const coord = makeSession('COORDINADOR');

    const loaded = await service.loadCoordinationSnapshot(coord);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const group = loaded.data.groups.find((g) => g.course.id === 'cur-ing-b1-20262')!;
    expect(group.course.cupoOcupado).toBe(10);

    const lowerCupo = await service.updateGroup(
      coord,
      group.course,
      {
        nombre: group.course.nombre,
        idioma: group.course.idioma,
        nivel: group.course.nivel,
        codigoGrupo: group.course.subnivel,
        modalidad: group.course.modalidad,
        turno: group.course.turno,
        semestrePeriodo: group.course.semestrePeriodo || '2026-2',
        cupoMaximo: 8,
        salonOEspacio: group.course.salonOEspacio,
        dias: group.course.dias,
        horaInicio: group.course.horaInicio,
        horaFin: group.course.horaFin,
        fechaInicio: group.course.fechaInicio || '2026-08-10',
        fechaFin: group.course.fechaFin || '2026-12-10',
        profesorId: group.course.profesorId,
        costoInterno: group.course.costoInterno,
        costoExterno: group.course.costoExterno,
        creditosElectiva: group.course.creditosElectiva,
        descripcion: group.course.descripcion,
        requisitos: group.course.requisitos,
      },
      loaded.data
    );
    expect(lowerCupo.ok).toBe(false);
    if (!lowerCupo.ok) {
      expect(lowerCupo.code).toBe('VALIDATION_ERROR');
    }

    const validEdit = await service.updateGroup(
      coord,
      group.course,
      {
        nombre: 'Inglés Básico 1 Matutino (Actualizado)',
        idioma: group.course.idioma,
        nivel: group.course.nivel,
        codigoGrupo: group.course.subnivel,
        modalidad: group.course.modalidad,
        turno: group.course.turno,
        semestrePeriodo: group.course.semestrePeriodo || '2026-2',
        cupoMaximo: 30,
        salonOEspacio: group.course.salonOEspacio,
        dias: group.course.dias,
        horaInicio: group.course.horaInicio,
        horaFin: group.course.horaFin,
        fechaInicio: group.course.fechaInicio || '2026-08-10',
        fechaFin: group.course.fechaFin || '2026-12-10',
        profesorId: group.course.profesorId,
        costoInterno: group.course.costoInterno,
        costoExterno: group.course.costoExterno,
        creditosElectiva: group.course.creditosElectiva,
        descripcion: group.course.descripcion,
        requisitos: group.course.requisitos,
      },
      loaded.data
    );
    expect(validEdit.ok).toBe(true);
    expect(state.updatedPayloads.every((p) => !('cupo_ocupado' in p) && !('cupoOcupado' in p))).toBe(true);
  });

  it('[P1.4A-06] Inactivación preserva historial sin borrado físico y bloquea reactivación con idioma inactivo', async () => {
    const state = createInitialState();
    const repo = createFakeRepo(state);
    const service = new RemoteAcademicService(repo);
    const admin = makeSession('ADMIN');

    const loaded = await service.loadCoordinationSnapshot(admin);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const ingGroup = loaded.data.groups.find((g) => g.course.id === 'cur-ing-b1-20262')!;
    const inactivated = await service.setGroupActive(admin, ingGroup, false, loaded.data);
    expect(inactivated.ok).toBe(true);
    expect(state.deleteCalls).toBe(0);
    expect(state.enrollmentsByCourse['cur-ing-b1-20262'].total).toBe(10);

    // Oferta pública ya no muestra el grupo inactivado ni el de idioma inactivo
    const offer = await service.listPublicOffer();
    expect(offer.ok).toBe(true);
    if (offer.ok) {
      expect(offer.data.courses.map((c) => c.id)).toEqual(['cur-chi-b1-20262']);
      expect(offer.data.activeLanguages.map((l) => l.nombre)).toEqual(['Inglés', 'Chino mandarín']);
    }

    // Inactivar y luego intentar reactivar grupo cuyo idioma está inactivo -> bloqueado
    const aleGroup = loaded.data.groups.find((g) => g.course.id === 'cur-ale-inactivo-lang')!;
    await service.setGroupActive(admin, aleGroup, false, loaded.data);
    const reloaded = await service.loadCoordinationSnapshot(admin);
    expect(reloaded.ok).toBe(true);
    if (!reloaded.ok) return;
    const aleInactive = reloaded.data.groups.find((g) => g.course.id === 'cur-ale-inactivo-lang')!;
    const reactivateBlocked = await service.setGroupActive(admin, aleInactive, true, reloaded.data);
    expect(reactivateBlocked.ok).toBe(false);
    if (!reactivateBlocked.ok) {
      expect(reactivateBlocked.error).toContain('está inactivo');
    }
  });

  it('[P1.4A-07] Matriz de permisos fail-closed: DOCENTE, ADMINISTRATIVO y ALUMNO no pueden gestionar grupos ni docentes', async () => {
    const state = createInitialState();
    const repo = createFakeRepo(state);
    const service = new RemoteAcademicService(repo);
    const coord = makeSession('COORDINADOR');
    const snapshotRes = await service.loadCoordinationSnapshot(coord);
    expect(snapshotRes.ok).toBe(true);
    if (!snapshotRes.ok) return;

    const forbiddenRoles: UserRole[] = ['DOCENTE', 'ADMINISTRATIVO', 'ALUMNO'];
    for (const role of forbiddenRoles) {
      const s = makeSession(role);
      const loadRes = await service.loadCoordinationSnapshot(s);
      expect(loadRes.ok).toBe(false);
      if (!loadRes.ok) expect(loadRes.code).toBe('ACCESS_DENIED');

      const assignRes = await service.assignTeacher(
        s,
        snapshotRes.data.groups[0],
        null,
        snapshotRes.data
      );
      expect(assignRes.ok).toBe(false);
      if (!assignRes.ok) expect(assignRes.code).toBe('ACCESS_DENIED');

      const toggleRes = await service.setGroupActive(
        s,
        snapshotRes.data.groups[0],
        false,
        snapshotRes.data
      );
      expect(toggleRes.ok).toBe(false);
      if (!toggleRes.ok) expect(toggleRes.code).toBe('ACCESS_DENIED');
    }
  });

  it('[P1.4A-08] Portal docente filtra estrictamente por profesor_id del docente autenticado (sin fuga de otros grupos)', async () => {
    const state = createInitialState();
    const repo = createFakeRepo(state);
    const service = new RemoteAcademicService(repo);
    const chiTeacher = makeSession('DOCENTE', { id: 'prof-chi-01', teacherId: 'prof-chi-01' });

    const res = await service.loadTeacherPortalGroups(chiTeacher);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.teacherId).toBe('prof-chi-01');
      // El mock incluyó cur-ing-b1-20262 a propósito; el servicio debe filtrarlo estrictamente
      expect(res.data.groups.map((g) => g.id)).toEqual(['cur-chi-b1-20262']);
      expect(res.data.weeklyHours).toBe(4);
    }

    // Un ALUMNO o COORDINADOR no puede invocar la consulta exclusiva del portal docente
    const studentDenied = await service.loadTeacherPortalGroups(makeSession('ALUMNO'));
    expect(studentDenied.ok).toBe(false);
    if (!studentDenied.ok) expect(studentDenied.code).toBe('ACCESS_DENIED');
  });

  it('[P1.4A-09] Repositorio público de oferta usa únicamente llave anon vía networkGuard y nunca envía cupo_ocupado en Supabase client', async () => {
    const capturedUrls: string[] = [];
    const capturedHeaders: Array<Record<string, string>> = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      capturedUrls.push(url);
      capturedHeaders.push((init?.headers as Record<string, string>) || {});

      if (url.includes('/rest/v1/idiomas_celex')) {
        return new Response(
          JSON.stringify([
            {
              id: 'lang-chi',
              nombre: 'Chino mandarín',
              codigo: 'CHI',
              descripcion: 'HSK',
              flag_asset_id: 'CN',
              activo: true,
              fecha_creacion: '2026-12-06T00:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify([
          {
            id: 'cur-chi-b1-20262',
            nombre: 'Chino mandarín Básico 1',
            idioma_id: 'lang-chi',
            idioma: 'Chino mandarín',
            nivel: 'Básico',
            subnivel: 'CHI-B1-01',
            modalidad: 'Sabatino',
            profesor_id: 'prof-chi-01',
            profesor_nombre: 'Mtra. Mei Lin Chen',
            cupo_maximo: 20,
            cupo_ocupado: 0,
            salon: 'Aula 204',
            dias_json: ['Sábado'],
            hora_inicio: '09:00:00',
            hora_fin: '13:00:00',
            turno: 'Sabatino',
            creditos_electiva: 3,
            costo_interno: 900,
            costo_externo: 1550,
            descripcion: 'Curso oficial',
            requisitos: 'Ninguno',
            imagen_url: '',
            activa: true,
            semestre_periodo: '2026-2',
            fecha_inicio: '2026-08-15',
            fecha_fin: '2026-12-12',
            fecha_examen_diagnostico: null,
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const repo = new RemoteAcademicRepository({ publicFetchOverride: mockFetch as unknown as typeof fetch });
    const offer = await repo.listPublicOffer();
    expect(offer.ok).toBe(true);
    if (offer.ok) {
      expect(offer.data.activeLanguages).toHaveLength(1);
      expect(offer.data.courses).toHaveLength(1);
      expect(offer.data.courses[0].horaInicio).toBe('09:00');
      expect(offer.data.courses[0].horaFin).toBe('13:00');
      // En P1.4A no se fabrican 0 reservas como dato real sin consultar solicitudes (P1.4B)
      expect(offer.data.courses[0].reservasActivas).toBeUndefined();
    }
    expect(capturedUrls.every((u) => u.startsWith('https://ggfososkxgadtzomitxb.supabase.co/rest/v1/'))).toBe(true);
    expect(capturedHeaders.every((h) => h.apikey === REMOTE_CONFIG.rawSupabaseKey)).toBe(true);

    // Verifica que createCourse y updateCourse contra SupabaseClient omitan cupo_ocupado y jamás usen delete()
    const insertedRows: Array<Record<string, unknown>> = [];
    const updatedRows: Array<Record<string, unknown>> = [];
    const fakeClient = {
      from: () => ({
        insert: (row: Record<string, unknown>) => {
          insertedRows.push(row);
          return {
            select: () => ({
              single: async () => ({
                data: { ...row, cupo_ocupado: 0, activa: true },
                error: null,
              }),
            }),
          };
        },
        update: (row: Record<string, unknown>) => {
          updatedRows.push(row);
          return {
            eq: () => ({
              select: () => ({
                single: async () => ({
                  data: {
                    id: 'cur-test-1',
                    nombre: 'Curso',
                    idioma_id: 'lang-chi',
                    idioma: 'Chino mandarín',
                    nivel: 'Básico',
                    subnivel: 'CHI-01',
                    modalidad: 'Regular',
                    profesor_id: null,
                    profesor_nombre: null,
                    cupo_maximo: 20,
                    cupo_ocupado: 0,
                    salon: 'Aula 1',
                    dias_json: ['Lunes'],
                    hora_inicio: '09:00',
                    hora_fin: '11:00',
                    turno: 'Matutino',
                    creditos_electiva: 3,
                    costo_interno: 850,
                    costo_externo: 1450,
                    descripcion: '',
                    requisitos: '',
                    imagen_url: '',
                    activa: true,
                    semestre_periodo: '2026-2',
                    ...row,
                  },
                  error: null,
                }),
              }),
            }),
          };
        },
      }),
    } as unknown as SupabaseClient;

    const writeRepo = new RemoteAcademicRepository({ clientOverride: fakeClient });
    const createRes = await writeRepo.createCourse({
      id: 'cur-test-1',
      nombre: 'Curso Remoto',
      idiomaId: 'lang-chi',
      idioma: 'Chino mandarín',
      nivel: 'Básico',
      subnivel: 'CHI-01',
      modalidad: 'Regular',
      profesorId: null,
      profesorNombre: null,
      cupoMaximo: 20,
      salon: 'Aula 1',
      dias: ['Lunes'],
      horaInicio: '09:00',
      horaFin: '11:00',
      turno: 'Matutino',
      creditosElectiva: 3,
      costoInterno: 850,
      costoExterno: 1450,
      descripcion: '',
      requisitos: '',
      semestrePeriodo: '2026-2',
      fechaInicio: null,
      fechaFin: null,
      fechaExamenDiagnostico: null,
    });
    expect(createRes.ok).toBe(true);
    expect('cupo_ocupado' in insertedRows[0]).toBe(false);

    const updRes = await writeRepo.setCourseActive('cur-test-1', false);
    expect(updRes.ok).toBe(true);
    expect('cupo_ocupado' in updatedRows[0]).toBe(false);
  });

  it('[P1.4A-10] Vistas públicas (HomePage, WeeklyScheduleView, CalendarPage, ActivityCard, ActivityDetailModal) reflejan oferta remota sin simular reservas ni abrir prerregistro demo', () => {
    const state = createInitialState();
    const activeLanguages = state.languages.filter((l) => l.activo);
    const activeCourses = state.courses.filter((c) => c.activa && c.idiomaId !== 'lang-ale');

    // HomePage en modo remoto con oferta real
    const homeHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activities: state.courses, // Incluye inactivos para confirmar filtrado
        announcements: [],
        totalRequests: 0,
        onViewActivityDetails: () => {},
        onEnrollDirectly: () => {},
        onOpenPreRegister: () => {},
        enrolledActivityIds: [],
        remoteActiveLanguages: activeLanguages,
        isRemoteMode: true,
        remoteOfferLoading: false,
        remoteOfferError: null,
      })
    );
    expect(homeHtml).toContain('Chino mandarín Básico 1');
    expect(homeHtml).toContain('Inglés Básico 1 Matutino');
    expect(homeHtml).not.toContain('Alemán Básico 1 (Idioma inactivo)');
    expect(homeHtml).not.toContain('Inglés Básico 2 (Inactivo)');
    expect(homeHtml).toContain('Fase P1.4B');

    // HomePage diferencia carga y error remoto sin fallback local
    const homeLoadingHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activities: [],
        announcements: [],
        totalRequests: 0,
        onViewActivityDetails: () => {},
        onEnrollDirectly: () => {},
        onOpenPreRegister: () => {},
        enrolledActivityIds: [],
        remoteActiveLanguages: [],
        isRemoteMode: true,
        remoteOfferLoading: true,
        remoteOfferError: null,
      })
    );
    expect(homeLoadingHtml).toContain('remote-offer-loading');

    const homeErrorHtml = renderToStaticMarkup(
      React.createElement(HomePage, {
        activities: [],
        announcements: [],
        totalRequests: 0,
        onViewActivityDetails: () => {},
        onEnrollDirectly: () => {},
        onOpenPreRegister: () => {},
        enrolledActivityIds: [],
        remoteActiveLanguages: [],
        isRemoteMode: true,
        remoteOfferLoading: false,
        remoteOfferError: 'Timeout de red',
      })
    );
    expect(homeErrorHtml).toContain('remote-offer-error');
    expect(homeErrorHtml).toContain('Timeout de red');

    // WeeklyScheduleView en modo remoto filtra cursos e idiomas inactivos y soporta carga/error
    const scheduleHtml = renderToStaticMarkup(
      React.createElement(WeeklyScheduleView, {
        activities: state.courses,
        remoteActiveLanguages: activeLanguages,
        isRemoteMode: true,
        remoteLoading: false,
        remoteError: null,
      })
    );
    expect(scheduleHtml).toContain('Chino mandarín Básico 1');
    expect(scheduleHtml).not.toContain('Alemán Básico 1 (Idioma inactivo)');
    expect(scheduleHtml).not.toContain('Inglés Básico 2 (Inactivo)');

    const scheduleErrHtml = renderToStaticMarkup(
      React.createElement(WeeklyScheduleView, {
        activities: [],
        remoteActiveLanguages: [],
        isRemoteMode: true,
        remoteLoading: false,
        remoteError: 'Fallo RLS',
      })
    );
    expect(scheduleErrHtml).toContain('remote-schedule-error');

    // ActivityCard en modo remoto no fabrica "0 reserva" cuando reservasActivas es undefined, y habilita el acceso a Prerregistro (P1.4B)
    const cardHtml = renderToStaticMarkup(
      React.createElement(ActivityCard, {
        activity: activeCourses[1], // cupoMaximo: 20, cupoOcupado: 4, reservasActivas: undefined
        onViewDetails: () => {},
        languagesCatalog: activeLanguages,
        isRemoteMode: true,
      })
    );
    expect(cardHtml).toContain('16');
    expect(cardHtml).toContain('remote-reservations-unavailable');
    expect(cardHtml).not.toContain('0 reserva');
    expect(cardHtml).toContain('Prerregistro');

    // ActivityDetailModal en modo remoto habilita el flujo remoto de prerregistro (P1.4B)
    const modalHtml = renderToStaticMarkup(
      React.createElement(ActivityDetailModal, {
        activity: activeCourses[1],
        isEnrolled: false,
        onClose: () => {},
        onStartPreRegister: () => {},
        languagesCatalog: activeLanguages,
        isRemoteMode: true,
      })
    );
    expect(modalHtml).toContain('Comenzar Pre-Registro para este Curso');

    // CalendarPage en modo remoto habilita el acceso al prerregistro en línea (P1.4B)
    const calHtml = renderToStaticMarkup(
      React.createElement(CalendarPage, {
        onBack: () => {},
        onOpenPreRegister: () => {},
        isRemoteMode: true,
      })
    );
    expect(calHtml).toContain('Iniciar prerregistro en línea');
  });

  it('[P1.4A-11] Vistas remotas de Coordinación, Docente y Alumno aplican control de acceso fail-closed en SSR', () => {
    const coordDeniedHtml = renderToStaticMarkup(
      React.createElement(RemoteCoordinationAcademicViews, {
        session: makeSession('ALUMNO'),
        mode: 'grupos',
        onSuccess: () => {},
        onError: () => {},
      })
    );
    expect(coordDeniedHtml).toContain('remote-academic-denied-grupos');

    const teacherGroupsHtml = renderToStaticMarkup(
      React.createElement(RemoteTeacherPendingViews, {
        session: makeSession('DOCENTE'),
        activeTab: 'grupos',
        onNavigate: () => {},
      })
    );
    expect(teacherGroupsHtml).toContain('remote-teacher-groups');

    const studentOfferHtml = renderToStaticMarkup(
      React.createElement(RemoteStudentPendingViews, {
        session: makeSession('ALUMNO'),
        activeTab: 'oferta',
        onNavigate: () => {},
      })
    );
    expect(studentOfferHtml).toContain('remote-student-offer');
    expect(studentOfferHtml).toContain('P1.4B');
  });

  it('[P1.4A-12] Invariantes estáticas de seguridad y SQL: Migración 09, Rollback 99 y Verificación 09 en UTF-8 sin BOM, sin mojibake ni COALESCE privilegiado', () => {
    const rootDir = process.cwd();

    // 1. Ningún módulo P1.4A importa repositorios demo ni service_role ni ejecuta DELETE físico
    const p14aFiles = [
      'src/layer3_data/remoteAcademicRepository.ts',
      'src/layer2_business/remoteAcademicService.ts',
      'src/layer1_presentation/components/coordination/RemoteCoordinationAcademicViews.tsx',
    ];
    for (const rel of p14aFiles) {
      const src = fs.readFileSync(path.resolve(rootDir, rel), 'utf8');
      const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(codeOnly).not.toMatch(/from\s+['"][^'"]*dbRepository['"]/);
      expect(codeOnly).not.toMatch(/from\s+['"][^'"]*coordinationService['"]/);
      expect(codeOnly).not.toMatch(/from\s+['"][^'"]*teacherPortalService['"]/);
      expect(codeOnly).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
      expect(codeOnly).not.toContain('password_hash');
      expect(codeOnly).not.toMatch(/\.from\s*\([^)]*\)\s*\.delete\s*\(/);
      // Profesores: nunca seleccionar correo ni telefono en remoteAcademicRepository
      if (rel.endsWith('remoteAcademicRepository.ts')) {
        expect(codeOnly).not.toMatch(/TEACHER_SAFE_SELECT_COLUMNS[\s\S]*?correo/);
        expect(codeOnly).not.toMatch(/TEACHER_SAFE_SELECT_COLUMNS[\s\S]*?telefono/);
      }
    }

    // 2. Migración 09, Rollback 99 y Verificación 09: UTF-8 sin BOM, sin U+FFFD/mojibake, OBS-M08-02 fail-closed
    const sqlFiles = [
      'supabase/migrations/20261206_phaseP1_4a_09_groups_schedule_integrity_and_audit.sql',
      'supabase/p1_1_manual/99_p1_4a_09_rollback_nondestructive.sql',
      'supabase/p1_1_manual/09_p1_4a_verify_mig09_readonly.sql',
    ];
    for (const rel of sqlFiles) {
      const rawBuf = fs.readFileSync(path.resolve(rootDir, rel));
      // Sin UTF-8 BOM (EF BB BF)
      expect(rawBuf[0] === 0xef && rawBuf[1] === 0xbb && rawBuf[2] === 0xbf).toBe(false);
      const text = rawBuf.toString('utf8');
      expect(text).not.toContain('\uFFFD');
      expect(text).not.toMatch(/Ã[¡©­³º±\x81\x89\x8D\x93\x9A\x91]/);
    }

    const mig09 = fs.readFileSync(
      path.resolve(
        rootDir,
        'supabase/migrations/20261206_phaseP1_4a_09_groups_schedule_integrity_and_audit.sql'
      ),
      'utf8'
    );
    expect(mig09).toContain('trg_z_01_capture_course_write_invoker');
    expect(mig09).toContain('trg_z_02_validate_course_schedule_teacher_and_code');
    expect(mig09).toContain('trg_cursos_idiomas_celex_server_audit');
    expect(mig09).toContain('_is_exclusive_course_occupancy_update');
    expect(mig09).toContain('_is_legitimate_language_rename_sync_update');
    expect(mig09).toContain('uq_cursos_idiomas_celex_idioma_codigo_periodo');
    expect(mig09).toContain('cursos_periodo_concurrency_locks');
    expect(mig09).toContain('pg_advisory_xact_lock');
    expect(mig09).toContain('SET search_path = pg_catalog, public');
    expect(mig09).toContain('SERVER_VERIFIED');
    // OBS-M08-02: prohibido usar COALESCE(current_user_role(), 'COORDINADOR'|'ADMIN')
    expect(mig09).not.toMatch(/COALESCE\s*\([^)]*current_user_role\(\)[^)]*'(COORDINADOR|ADMIN)'/i);
    // OBS-M09-03: prohibido truncamiento silencioso de código o periodo
    expect(mig09).not.toContain('pg_catalog.left(v_clean_code');
    expect(mig09).not.toContain('pg_catalog.left(v_period_key');
    // OBS-M09-04: cobertura de semestre_periodo y fecha_examen_diagnostico en auditoría
    expect(mig09).toContain("|| 'semestre_periodo'");
    expect(mig09).toContain("|| 'fecha_examen_diagnostico'");
    // Preserva compatibilidad P1.4B (cupo_ocupado-only updates) y rename_language_atomic
    expect(mig09).toContain('sisae.allow_language_rename_sync');
    expect(mig09).toContain('p_new.cupo_ocupado IS DISTINCT FROM p_old.cupo_ocupado');
  });
});
