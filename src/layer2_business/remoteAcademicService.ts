// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 2: SERVICIO REMOTO DE GRUPOS, DOCENTES Y OFERTA ACADÉMICA (FASE P1.4A)
// ============================================================================
// - Integra `public.cursos_idiomas_celex`, `public.profesores_celex` y
//   `public.idiomas_celex` exclusivamente en `SUPABASE_AUTH`.
// - Reutiliza reglas puras existentes (`coordinationRules.ts`) para validar
//   códigos duplicados, horarios, fechas, capacidad, compatibilidad de idioma
//   y conflictos de docente/salón (respaldados en servidor por Migración 09).
// - Jamás expone `service_role` ni recurre a `DEMO_ISOLATED`.
// ============================================================================

import type {
  AcademicLanguage,
  Announcement,
  AuditSecurityLog,
  AuthSession,
  CourseLevel,
  CourseModality,
  LanguageCategory,
  TurnoType,
  UserRole,
} from '../types';
import {
  detectScheduleConflicts,
  normalizeLanguageNameKey,
  normalizeSearchText,
  toMinutes,
  validateGroupInput,
  type GroupFormInput,
  type ScheduleConflict,
  type ScheduleSlot,
} from './coordinationRules';
import {
  remoteAcademicRepository,
  type PublicQueryOptions,
  type RemoteAcademicErrorCode,
  type RemoteAcademicRepository,
  type RemoteAcademicTeacher,
  type RemoteCourseRecord,
  type RemotePublicOfferPayload,
} from '../layer3_data/remoteAcademicRepository';

export type RemoteAcademicServiceResult<T> =
  | { readonly ok: true; readonly data: T; readonly message?: string }
  | { readonly ok: false; readonly code: RemoteAcademicErrorCode; readonly error: string };

export interface RemoteGroupFormInput extends GroupFormInput {
  readonly profesorId: string;
  readonly costoInterno: number;
  readonly costoExterno: number;
  readonly creditosElectiva: number;
  readonly descripcion: string;
  readonly requisitos: string;
  readonly fechaExamenDiagnostico?: string;
}

export interface RemoteCoordinationGroup {
  readonly course: RemoteCourseRecord;
  readonly teacher: RemoteAcademicTeacher | null;
  readonly languageRecord: AcademicLanguage | null;
  readonly enrollmentsTotal: number;
  readonly enrollmentsActive: number;
  readonly requestsTotal: number;
  readonly requestsActive: number;
  readonly availableSlots: number;
  readonly weeklyHours: number;
  readonly statusLabel: 'ACTIVO' | 'SIN_DOCENTE' | 'INACTIVO';
}

export interface RemoteTeacherSummary {
  readonly teacher: RemoteAcademicTeacher;
  readonly assignedGroups: RemoteCoordinationGroup[];
  readonly activeGroupsCount: number;
  readonly weeklyHours: number;
  readonly totalOccupiedSeats: number;
}

export interface RemoteCoordinationAcademicSnapshot {
  readonly groups: RemoteCoordinationGroup[];
  readonly teachers: RemoteTeacherSummary[];
  readonly languages: AcademicLanguage[];
  readonly activeLanguages: AcademicLanguage[];
  readonly conflicts: ScheduleConflict[];
  readonly auditEvents: AuditSecurityLog[];
}

export interface RemoteTeacherPortalSnapshot {
  readonly teacherId: string;
  readonly groups: RemoteCourseRecord[];
  readonly activeGroups: RemoteCourseRecord[];
  readonly weeklyHours: number;
  readonly languages: AcademicLanguage[];
  readonly conflicts: ScheduleConflict[];
}

export function canRoleManageRemoteGroups(role: UserRole | undefined | null): boolean {
  return role === 'COORDINADOR' || role === 'ADMIN';
}

export function computeGroupWeeklyHours(group: {
  readonly dias: readonly string[];
  readonly horaInicio: string;
  readonly horaFin: string;
}): number {
  const start = toMinutes(group.horaInicio);
  const end = toMinutes(group.horaFin);
  if (start < 0 || end <= start) return 0;
  const sessionHours = (end - start) / 60;
  const uniqueDays = new Set(group.dias.map((d) => d.trim()).filter(Boolean)).size;
  return Math.round(sessionHours * uniqueDays * 10) / 10;
}

function toScheduleSlots(courses: readonly RemoteCourseRecord[]): ScheduleSlot[] {
  return courses.map((c) => ({
    groupId: c.id,
    codigo: c.codigoGrupo || c.subnivel,
    nombre: c.nombre,
    idioma: c.idioma,
    teacherId: c.profesorId,
    teacherName: c.profesorNombre || 'Por asignar',
    salon: c.salonOEspacio,
    dias: c.dias,
    horaInicio: c.horaInicio,
    horaFin: c.horaFin,
    periodo: c.semestrePeriodo || '2026-2',
    activa: c.activa,
  }));
}

function buildRemoteCourseId(codigoGrupo: string, periodo: string, existingIds: ReadonlySet<string>): string {
  const slugCode = codigoGrupo.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 18) || 'grp';
  const slugPer = periodo.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 8) || '20262';
  const base = `cur-${slugCode}-${slugPer}`;
  if (!existingIds.has(base)) return base.slice(0, 50);
  return `${base}-${Date.now().toString(36).slice(-5)}`.slice(0, 50);
}

export function filterRemoteCoordinationGroups(
  groups: readonly RemoteCoordinationGroup[],
  filters?: {
    search?: string;
    idioma?: string;
    nivel?: string;
    modalidad?: string;
    estado?: 'TODOS' | 'ACTIVO' | 'SIN_DOCENTE' | 'INACTIVO';
  }
): RemoteCoordinationGroup[] {
  const q = normalizeSearchText(filters?.search || '');
  return groups.filter((g) => {
    if (filters?.idioma && filters.idioma !== 'TODOS') {
      if (normalizeLanguageNameKey(g.course.idioma) !== normalizeLanguageNameKey(filters.idioma)) {
        return false;
      }
    }
    if (filters?.nivel && filters.nivel !== 'TODOS' && g.course.nivel !== filters.nivel) {
      return false;
    }
    if (filters?.modalidad && filters.modalidad !== 'TODAS' && g.course.modalidad !== filters.modalidad) {
      return false;
    }
    if (filters?.estado && filters.estado !== 'TODOS' && g.statusLabel !== filters.estado) {
      return false;
    }
    if (q) {
      const hay = normalizeSearchText(
        `${g.course.nombre} ${g.course.subnivel} ${g.course.idioma} ${g.course.profesorNombre} ${g.course.salonOEspacio} ${g.course.semestrePeriodo} ${g.course.id}`
      );
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function isTeacherCompatibleWithLanguage(
  teacher: Pick<RemoteAcademicTeacher, 'idiomas'>,
  languageName: string
): boolean {
  const targetKey = normalizeLanguageNameKey(languageName);
  if (!targetKey) return false;
  return teacher.idiomas.some((item) => normalizeLanguageNameKey(item) === targetKey);
}

export class RemoteAcademicService {
  private readonly repo: RemoteAcademicRepository;
  private readonly listeners = new Set<() => void>();

  constructor(repo: RemoteAcademicRepository = remoteAcademicRepository) {
    this.repo = repo;
  }

  public subscribeAcademicChanges(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyChanged(): void {
    for (const fn of [...this.listeners]) {
      try {
        fn();
      } catch {
        // aislar errores de suscriptores
      }
    }
  }

  private assertRemoteRole(
    session: AuthSession,
    allowedRoles: readonly UserRole[],
    deniedMessage: string
  ): RemoteAcademicServiceResult<true> {
    if (!session.isAuthenticated || session.authMode !== 'SUPABASE_AUTH' || !session.user) {
      return {
        ok: false,
        code: 'NO_ACTIVE_REMOTE_SESSION',
        error: 'Se requiere una sesión remota verificada mediante Supabase Auth.',
      };
    }
    if (!allowedRoles.includes(session.user.rol)) {
      return {
        ok: false,
        code: 'ACCESS_DENIED',
        error: deniedMessage,
      };
    }
    return { ok: true, data: true };
  }

  // -------------------------------------------------------------------------
  // 1. OFERTA PÚBLICA Y DEL ALUMNO
  // -------------------------------------------------------------------------
  public async listPublicOffer(
    options?: PublicQueryOptions
  ): Promise<RemoteAcademicServiceResult<RemotePublicOfferPayload>> {
    const res = await this.repo.listPublicOffer(options);
    if (!res.ok) return res;
    return { ok: true, data: res.data };
  }

  public async listPublicAnnouncements(
    options?: PublicQueryOptions
  ): Promise<RemoteAcademicServiceResult<Announcement[]>> {
    const res = await this.repo.listPublicAnnouncements(options);
    if (!res.ok) return res;
    return { ok: true, data: res.data };
  }

  // -------------------------------------------------------------------------
  // 2. COORDINACIÓN / ADMIN: SNAPSHOT COMPLETO
  // -------------------------------------------------------------------------
  public async loadCoordinationSnapshot(
    session: AuthSession
  ): Promise<RemoteAcademicServiceResult<RemoteCoordinationAcademicSnapshot>> {
    const auth = this.assertRemoteRole(
      session,
      ['COORDINADOR', 'ADMIN'],
      'Acceso denegado: la gestión de grupos y docentes está reservada a COORDINADOR y ADMIN.'
    );
    if (!auth.ok) return auth;

    const rawRes = await this.repo.listCoordinationData();
    if (!rawRes.ok) return rawRes;

    const { courses, teachers, languages, enrollmentsByCourse, requestsByCourse, auditEvents } =
      rawRes.data;

    const teacherMap = new Map(teachers.map((t) => [t.id, t]));
    const langById = new Map(languages.map((l) => [l.id, l]));
    const langByKey = new Map(languages.map((l) => [normalizeLanguageNameKey(l.nombre), l]));

    const groups: RemoteCoordinationGroup[] = courses.map((course) => {
      const teacher = course.profesorId ? teacherMap.get(course.profesorId) ?? null : null;
      const languageRecord =
        langById.get(course.idiomaId) ?? langByKey.get(normalizeLanguageNameKey(course.idioma)) ?? null;
      const enr = enrollmentsByCourse[course.id] ?? { total: 0, active: 0 };
      const req = requestsByCourse[course.id] ?? { total: 0, active: 0 };
      const availableSlots = Math.max(0, course.cupoMaximo - course.cupoOcupado);
      const weeklyHours = computeGroupWeeklyHours({
        dias: course.dias,
        horaInicio: course.horaInicio,
        horaFin: course.horaFin,
      });
      const statusLabel: RemoteCoordinationGroup['statusLabel'] = !course.activa
        ? 'INACTIVO'
        : !course.profesorId
        ? 'SIN_DOCENTE'
        : 'ACTIVO';

      return {
        course,
        teacher,
        languageRecord,
        enrollmentsTotal: enr.total,
        enrollmentsActive: enr.active,
        requestsTotal: req.total,
        requestsActive: req.active,
        availableSlots,
        weeklyHours,
        statusLabel,
      };
    });

    const teacherSummaries: RemoteTeacherSummary[] = teachers.map((teacher) => {
      const assignedGroups = groups.filter((g) => g.course.profesorId === teacher.id);
      const activeAssigned = assignedGroups.filter((g) => g.course.activa);
      const weeklyHours =
        Math.round(activeAssigned.reduce((acc, g) => acc + g.weeklyHours, 0) * 10) / 10;
      const totalOccupiedSeats = activeAssigned.reduce((acc, g) => acc + g.course.cupoOcupado, 0);
      return {
        teacher,
        assignedGroups,
        activeGroupsCount: activeAssigned.length,
        weeklyHours,
        totalOccupiedSeats,
      };
    });

    const conflicts = detectScheduleConflicts(toScheduleSlots(courses));
    const activeLanguages = languages.filter((l) => l.activo);

    return {
      ok: true,
      data: {
        groups,
        teachers: teacherSummaries,
        languages,
        activeLanguages,
        conflicts,
        auditEvents,
      },
    };
  }

  private validateCandidateBusinessRules(params: {
    readonly mode: 'create' | 'edit';
    readonly input: RemoteGroupFormInput;
    readonly current?: RemoteCourseRecord;
    readonly snapshot: RemoteCoordinationAcademicSnapshot;
  }): RemoteAcademicServiceResult<{
    readonly validated: ReturnType<typeof validateGroupInput> & { ok: true };
    readonly language: AcademicLanguage;
    readonly teacher: RemoteAcademicTeacher | null;
    readonly costoInterno: number;
    readonly costoExterno: number;
    readonly creditosElectiva: number;
  }> {
    const { mode, input, current, snapshot } = params;
    const allowedLangNames =
      mode === 'create'
        ? snapshot.activeLanguages.map((l) => l.nombre)
        : Array.from(
            new Set([
              ...snapshot.activeLanguages.map((l) => l.nombre),
              ...(current ? [current.idioma] : []),
            ])
          );

    const validated = validateGroupInput(input, {
      minCupo: mode === 'edit' && current ? current.cupoOcupado : 1,
      allowedLanguages: allowedLangNames,
    });
    if (!validated.ok) {
      return { ok: false, code: 'VALIDATION_ERROR', error: validated.error };
    }

    const costoInterno = Number(input.costoInterno);
    const costoExterno = Number(input.costoExterno);
    const creditosElectiva = Number(input.creditosElectiva);
    if (!Number.isFinite(costoInterno) || costoInterno < 0 || !Number.isFinite(costoExterno) || costoExterno < 0) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Las cuotas interna y externa deben ser valores numéricos mayores o iguales a 0.',
      };
    }
    if (!Number.isInteger(creditosElectiva) || creditosElectiva < 0 || creditosElectiva > 20) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'Los créditos de electiva deben ser un número entero entre 0 y 20.',
      };
    }

    const language = snapshot.languages.find(
      (l) => normalizeLanguageNameKey(l.nombre) === normalizeLanguageNameKey(validated.data.idioma)
    );
    if (!language) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: `El idioma "${validated.data.idioma}" no existe en el catálogo remoto.`,
      };
    }
    if (
      (mode === 'create' || (current && current.activa && current.idiomaId !== language.id)) &&
      !language.activo
    ) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: `El idioma "${language.nombre}" se encuentra inactivo y no puede asignarse a grupos activos.`,
      };
    }

    // Código duplicado dentro del mismo idioma y periodo (alineado con índice único en BD)
    const dupCode = snapshot.groups.some(
      (g) =>
        g.course.id !== current?.id &&
        g.course.idiomaId === language.id &&
        g.course.subnivel.trim().toUpperCase() === validated.data.codigoGrupo.toUpperCase() &&
        (g.course.semestrePeriodo || '2026-2').trim().toUpperCase() ===
          validated.data.semestrePeriodo.trim().toUpperCase()
    );
    if (dupCode) {
      return {
        ok: false,
        code: 'DUPLICATE_CODE',
        error: `Ya existe otro grupo de ${language.nombre} con el código "${validated.data.codigoGrupo}" en el periodo ${validated.data.semestrePeriodo}.`,
      };
    }

    // Docente asignado (opcional; si se elige debe ser activo y compatible con el idioma)
    const cleanTeacherId = (input.profesorId || '').trim();
    let teacher: RemoteAcademicTeacher | null = null;
    if (cleanTeacherId) {
      const found = snapshot.teachers.find((t) => t.teacher.id === cleanTeacherId)?.teacher ?? null;
      if (!found) {
        return {
          ok: false,
          code: 'VALIDATION_ERROR',
          error: 'El docente seleccionado no existe en el directorio remoto.',
        };
      }
      const needsStrictTeacherCheck =
        mode === 'create' ||
        current?.profesorId !== cleanTeacherId ||
        current?.idiomaId !== language.id;
      if (needsStrictTeacherCheck && !found.activo) {
        return {
          ok: false,
          code: 'VALIDATION_ERROR',
          error: `No es posible asignar a "${found.nombreCompleto}" porque su perfil docente está inactivo.`,
        };
      }
      if (needsStrictTeacherCheck && !isTeacherCompatibleWithLanguage(found, language.nombre)) {
        return {
          ok: false,
          code: 'VALIDATION_ERROR',
          error: `El docente "${found.nombreCompleto}" no tiene habilitado el idioma "${language.nombre}".`,
        };
      }
      teacher = found;
    }

    // Conflictos de horario (docente y salón) contra grupos activos del mismo periodo
    const candidateActive = mode === 'create' ? true : current?.activa === true;
    if (candidateActive) {
      const candidateId = current?.id ?? '__candidate__';
      const candidateCourse: RemoteCourseRecord = {
        id: candidateId,
        idiomaId: language.id,
        nombre: validated.data.nombre,
        idioma: language.nombre,
        categoria: language.nombre,
        nivel: validated.data.nivel as CourseLevel,
        subnivel: validated.data.codigoGrupo,
        codigoGrupo: validated.data.codigoGrupo,
        modalidad: validated.data.modalidad as CourseModality,
        profesorId: teacher?.id ?? '',
        profesorNombre: teacher?.nombreCompleto ?? 'Por asignar',
        cupoMaximo: validated.data.cupoMaximo,
        cupoOcupado: current?.cupoOcupado ?? 0,
        salonOEspacio: validated.data.salonOEspacio,
        dias: validated.data.dias,
        horaInicio: validated.data.horaInicio,
        horaFin: validated.data.horaFin,
        turno: validated.data.turno as TurnoType,
        creditosElectiva,
        costoInterno,
        costoExterno,
        descripcion: input.descripcion,
        requisitos: input.requisitos,
        imagenUrl: '',
        activa: true,
        semestrePeriodo: validated.data.semestrePeriodo,
      };
      const otherCourses = snapshot.groups
        .map((g) => g.course)
        .filter((c) => c.id !== candidateId);
      const conflicts = detectScheduleConflicts(toScheduleSlots([...otherCourses, candidateCourse])).filter(
        (c) => c.groupA.groupId === candidateId || c.groupB.groupId === candidateId
      );
      if (conflicts.length > 0) {
        const first = conflicts[0];
        const otherRef = first.groupA.groupId === candidateId ? first.groupB : first.groupA;
        return {
          ok: false,
          code: 'SCHEDULE_CONFLICT',
          error:
            first.tipo === 'DOCENTE'
              ? `Conflicto de horario docente el día ${first.dia}: ${first.teacherName} ya imparte ${otherRef.codigo} (${otherRef.horario}).`
              : `Conflicto de salón el día ${first.dia}: "${first.salon}" ya está ocupado por ${otherRef.codigo} (${otherRef.horario}).`,
        };
      }
    }

    return {
      ok: true,
      data: {
        validated,
        language,
        teacher,
        costoInterno,
        costoExterno,
        creditosElectiva,
      },
    };
  }

  public async createGroup(
    session: AuthSession,
    input: RemoteGroupFormInput,
    snapshot: RemoteCoordinationAcademicSnapshot
  ): Promise<RemoteAcademicServiceResult<RemoteCourseRecord>> {
    const auth = this.assertRemoteRole(
      session,
      ['COORDINADOR', 'ADMIN'],
      'Acceso denegado: únicamente COORDINADOR y ADMIN pueden crear grupos.'
    );
    if (!auth.ok) return auth;

    const check = this.validateCandidateBusinessRules({ mode: 'create', input, snapshot });
    if (!check.ok) return check;

    const { validated, language, teacher, costoInterno, costoExterno, creditosElectiva } = check.data;
    const existingIds = new Set(snapshot.groups.map((g) => g.course.id));
    const id = buildRemoteCourseId(validated.data.codigoGrupo, validated.data.semestrePeriodo, existingIds);

    const created = await this.repo.createCourse({
      id,
      nombre: validated.data.nombre,
      idiomaId: language.id,
      idioma: language.nombre,
      nivel: validated.data.nivel as CourseLevel,
      subnivel: validated.data.codigoGrupo,
      modalidad: validated.data.modalidad as CourseModality,
      profesorId: teacher ? teacher.id : null,
      profesorNombre: teacher ? teacher.nombreCompleto : null,
      cupoMaximo: validated.data.cupoMaximo,
      salon: validated.data.salonOEspacio,
      dias: validated.data.dias,
      horaInicio: validated.data.horaInicio,
      horaFin: validated.data.horaFin,
      turno: validated.data.turno as TurnoType,
      creditosElectiva,
      costoInterno,
      costoExterno,
      descripcion: (input.descripcion || '').trim(),
      requisitos: (input.requisitos || '').trim(),
      semestrePeriodo: validated.data.semestrePeriodo,
      fechaInicio: validated.data.fechaInicio || null,
      fechaFin: validated.data.fechaFin || null,
      fechaExamenDiagnostico: (input.fechaExamenDiagnostico || '').trim() || null,
    });
    if (!created.ok) return created;

    this.notifyChanged();
    return {
      ok: true,
      data: created.data,
      message: `Grupo "${created.data.nombre}" (${created.data.subnivel}) creado y persistido en Supabase.`,
    };
  }

  public async updateGroup(
    session: AuthSession,
    current: RemoteCourseRecord,
    input: RemoteGroupFormInput,
    snapshot: RemoteCoordinationAcademicSnapshot
  ): Promise<RemoteAcademicServiceResult<RemoteCourseRecord>> {
    const auth = this.assertRemoteRole(
      session,
      ['COORDINADOR', 'ADMIN'],
      'Acceso denegado: únicamente COORDINADOR y ADMIN pueden editar grupos.'
    );
    if (!auth.ok) return auth;

    const check = this.validateCandidateBusinessRules({ mode: 'edit', input, current, snapshot });
    if (!check.ok) return check;

    const { validated, language, teacher, costoInterno, costoExterno, creditosElectiva } = check.data;

    const updated = await this.repo.updateCourse(current.id, {
      nombre: validated.data.nombre,
      idiomaId: language.id,
      idioma: language.nombre,
      nivel: validated.data.nivel as CourseLevel,
      subnivel: validated.data.codigoGrupo,
      modalidad: validated.data.modalidad as CourseModality,
      profesorId: teacher ? teacher.id : null,
      profesorNombre: teacher ? teacher.nombreCompleto : null,
      cupoMaximo: validated.data.cupoMaximo,
      salon: validated.data.salonOEspacio,
      dias: validated.data.dias,
      horaInicio: validated.data.horaInicio,
      horaFin: validated.data.horaFin,
      turno: validated.data.turno as TurnoType,
      creditosElectiva,
      costoInterno,
      costoExterno,
      descripcion: (input.descripcion || '').trim(),
      requisitos: (input.requisitos || '').trim(),
      semestrePeriodo: validated.data.semestrePeriodo,
      fechaInicio: validated.data.fechaInicio || null,
      fechaFin: validated.data.fechaFin || null,
      fechaExamenDiagnostico: (input.fechaExamenDiagnostico || '').trim() || null,
    });
    if (!updated.ok) return updated;

    this.notifyChanged();
    return {
      ok: true,
      data: updated.data,
      message: `Grupo "${updated.data.nombre}" (${updated.data.subnivel}) actualizado en Supabase.`,
    };
  }

  public async assignTeacher(
    session: AuthSession,
    group: RemoteCoordinationGroup,
    teacherId: string | null,
    snapshot: RemoteCoordinationAcademicSnapshot
  ): Promise<RemoteAcademicServiceResult<RemoteCourseRecord>> {
    const auth = this.assertRemoteRole(
      session,
      ['COORDINADOR', 'ADMIN'],
      'Acceso denegado: únicamente COORDINADOR y ADMIN pueden asignar docentes a grupos.'
    );
    if (!auth.ok) return auth;

    const cleanId = (teacherId || '').trim() || null;
    if (cleanId === (group.course.profesorId || null)) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: 'El grupo ya tiene asignado ese mismo titular.',
      };
    }

    let teacher: RemoteAcademicTeacher | null = null;
    if (cleanId) {
      teacher = snapshot.teachers.find((t) => t.teacher.id === cleanId)?.teacher ?? null;
      if (!teacher) {
        return {
          ok: false,
          code: 'VALIDATION_ERROR',
          error: 'El docente seleccionado no existe en el directorio remoto.',
        };
      }
      if (!teacher.activo) {
        return {
          ok: false,
          code: 'VALIDATION_ERROR',
          error: `No es posible asignar a "${teacher.nombreCompleto}" porque se encuentra inactivo.`,
        };
      }
      if (!isTeacherCompatibleWithLanguage(teacher, group.course.idioma)) {
        return {
          ok: false,
          code: 'VALIDATION_ERROR',
          error: `El docente "${teacher.nombreCompleto}" no imparte el idioma "${group.course.idioma}".`,
        };
      }

      if (group.course.activa) {
        const candidate: RemoteCourseRecord = {
          ...group.course,
          profesorId: teacher.id,
          profesorNombre: teacher.nombreCompleto,
        };
        const others = snapshot.groups
          .map((g) => g.course)
          .filter((c) => c.id !== group.course.id);
        const conflicts = detectScheduleConflicts(toScheduleSlots([...others, candidate])).filter(
          (c) =>
            c.tipo === 'DOCENTE' &&
            (c.groupA.groupId === group.course.id || c.groupB.groupId === group.course.id)
        );
        if (conflicts.length > 0) {
          const first = conflicts[0];
          const otherRef = first.groupA.groupId === group.course.id ? first.groupB : first.groupA;
          return {
            ok: false,
            code: 'SCHEDULE_CONFLICT',
            error: `Conflicto de horario el día ${first.dia}: ${teacher.nombreCompleto} ya tiene asignado el grupo ${otherRef.codigo} (${otherRef.horario}).`,
          };
        }
      }
    }

    const updated = await this.repo.assignTeacher(
      group.course.id,
      teacher ? teacher.id : null,
      teacher ? teacher.nombreCompleto : null
    );
    if (!updated.ok) return updated;

    this.notifyChanged();
    return {
      ok: true,
      data: updated.data,
      message: teacher
        ? `Docente ${teacher.nombreCompleto} asignado al grupo ${updated.data.subnivel} en Supabase.`
        : `Titular retirado del grupo ${updated.data.subnivel} (quedó sin docente asignado).`,
    };
  }

  public async setGroupActive(
    session: AuthSession,
    group: RemoteCoordinationGroup,
    activa: boolean,
    snapshot: RemoteCoordinationAcademicSnapshot
  ): Promise<RemoteAcademicServiceResult<RemoteCourseRecord>> {
    const auth = this.assertRemoteRole(
      session,
      ['COORDINADOR', 'ADMIN'],
      'Acceso denegado: únicamente COORDINADOR y ADMIN pueden activar o inactivar grupos.'
    );
    if (!auth.ok) return auth;

    if (group.course.activa === activa) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        error: `El grupo ${group.course.subnivel} ya se encontraba ${activa ? 'activo' : 'inactivo'}.`,
      };
    }

    if (activa) {
      if (group.languageRecord && !group.languageRecord.activo) {
        return {
          ok: false,
          code: 'VALIDATION_ERROR',
          error: `No es posible reactivar el grupo ${group.course.subnivel} porque el idioma "${group.course.idioma}" está inactivo.`,
        };
      }
      const candidate: RemoteCourseRecord = { ...group.course, activa: true };
      const others = snapshot.groups
        .map((g) => g.course)
        .filter((c) => c.id !== group.course.id);
      const conflicts = detectScheduleConflicts(toScheduleSlots([...others, candidate])).filter(
        (c) => c.groupA.groupId === group.course.id || c.groupB.groupId === group.course.id
      );
      if (conflicts.length > 0) {
        const first = conflicts[0];
        const otherRef = first.groupA.groupId === group.course.id ? first.groupB : first.groupA;
        return {
          ok: false,
          code: 'SCHEDULE_CONFLICT',
          error: `No es posible reactivar el grupo por conflicto de ${first.tipo.toLowerCase()} el día ${first.dia} con ${otherRef.codigo} (${otherRef.horario}).`,
        };
      }
    }

    const updated = await this.repo.setCourseActive(group.course.id, activa);
    if (!updated.ok) return updated;

    this.notifyChanged();
    return {
      ok: true,
      data: updated.data,
      message: activa
        ? `Grupo ${updated.data.subnivel} reactivado en Supabase y disponible en la oferta académica.`
        : `Grupo ${updated.data.subnivel} inactivado en Supabase conservando solicitudes e inscripciones históricas.`,
    };
  }

  // -------------------------------------------------------------------------
  // 3. PORTAL DOCENTE: MIS GRUPOS Y MIS HORARIOS (EXCLUSIVO DOCENTE TITULAR)
  // -------------------------------------------------------------------------
  public async loadTeacherPortalGroups(
    session: AuthSession
  ): Promise<RemoteAcademicServiceResult<RemoteTeacherPortalSnapshot>> {
    const auth = this.assertRemoteRole(
      session,
      ['DOCENTE'],
      'Acceso restringido: esta consulta corresponde únicamente al personal docente autenticado.'
    );
    if (!auth.ok) return auth;

    const teacherId = (session.user?.teacherId || session.user?.id || '').trim();
    const res = await this.repo.listTeacherAssignedCourses(teacherId);
    if (!res.ok) return res;

    // Defensa en profundidad adicional a RLS: filtrar estrictamente por profesorId === teacherId
    const groups = res.data.courses.filter((c) => c.profesorId === teacherId);
    const activeGroups = groups.filter((c) => c.activa);
    const weeklyHours =
      Math.round(
        activeGroups.reduce(
          (acc, g) =>
            acc +
            computeGroupWeeklyHours({
              dias: g.dias,
              horaInicio: g.horaInicio,
              horaFin: g.horaFin,
            }),
          0
        ) * 10
      ) / 10;
    const conflicts = detectScheduleConflicts(toScheduleSlots(activeGroups));

    return {
      ok: true,
      data: {
        teacherId,
        groups,
        activeGroups,
        weeklyHours,
        languages: res.data.languages,
        conflicts,
      },
    };
  }
}

export const remoteAcademicService = new RemoteAcademicService();

export type { LanguageCategory };
