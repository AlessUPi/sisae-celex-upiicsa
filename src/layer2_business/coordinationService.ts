// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: SERVICIO DEL PORTAL DE COORDINACIÓN (FASE E — MODO DEMO_ISOLATED)
// ============================================================================

import type {
  AcademicLanguage,
  AuditSecurityLog,
  CelexCourse,
  CoordinationNotification,
  CoordinatorProfileOverrides,
  CourseLevel,
  CourseModality,
  Enrollment,
  EnrollmentStatus,
  LanguageCategory,
  Teacher,
  TurnoType,
  UserRole,
} from '../types';
import { coordinationRepository } from '../layer3_data/coordinationRepository';
import { dbRepository } from '../layer3_data/dbRepository';
import { languageCatalogRepository } from '../layer3_data/languageCatalogRepository';
import { notificationRepository } from '../layer3_data/notificationRepository';
import { ensureTeacherDemoFixtures } from '../layer3_data/teacherDemoFixtures';
import { teacherPortalRepository } from '../layer3_data/teacherPortalRepository';
import { isDemoIsolatedMode } from './authModeConfig';
import { authService } from './authService';
import { findManagedAccountById } from './localManagedAccountsStore';
import { academicCatalogReader } from './catalogReadContracts';
import { resolveLanguageVisual } from '../utils/languageVisuals';
import { toCanonicalIsoTimestamp } from '../utils/mexicoDateTime';
import {
  buildHorarioTexto,
  classifyEvaluationStatus,
  computeAttendanceCoverage,
  computeEffectiveOccupancy,
  CURRENT_ACADEMIC_PERIOD,
  detectScheduleConflicts,
  findNewConflictsForGroup,
  formatAttendancePercentage,
  formatInstitutionalChannelValue,
  HISTORICAL_EVALUATION_NOTICE,
  isEligibleForAttendanceCapture,
  normalizeLanguageNameKey,
  normalizeRoom,
  normalizeSearchText,
  resolveEnrollmentAttendance,
  toCsv,
  toMinutes,
  validateDaysList,
  validateGroupInput,
  validateLanguageCreateInput,
  validateLanguageUpdateInput,
  validateTeacherInput,
  validateTimeInterval,
  type AttendanceDisplaySource,
  type EvaluationStatus,
  type GroupFormInput,
  type LanguageFormInput,
  type ResolvedEnrollmentAttendance,
  type ScheduleConflict,
  type ScheduleSlot,
  type TeacherFormInput,
} from './coordinationRules';
import {
  CELEX_DEFAULT_EVALUATION_SCHEMA,
  formatExactScore,
  type EvaluationSchemaConfig,
} from './gradeService';
import {
  minutesToHHMM,
  parseHorarioTexto,
  WEEKDAY_NAMES,
} from './scheduleService';
import { supportService, type InstitutionalContactConfig } from './supportService';
import {
  computeAttendanceStats,
  resolveEnrollmentEvaluationFlags,
  type AttendanceStats,
} from './teacherPortalRules';

export type CoordinationResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; conflicts?: ScheduleConflict[] };

export type CoordinationGroupStatusLabel =
  | 'VIGENTE'
  | 'INACTIVO'
  | 'HISTORICO'
  | 'FUERA_DE_CATALOGO';

export interface CoordinationGroup {
  groupId: string;
  course?: CelexCourse;
  catalogMissing: boolean;
  codigo: string;
  nombre: string;
  idioma: string;
  nivel: string;
  subnivel: string;
  modalidad: string;
  turno: string;
  periodo: string | null;
  dias: string[];
  horaInicio: string;
  horaFin: string;
  horarioTexto: string;
  salon: string;
  teacherId: string;
  teacherName: string;
  teacherActive: boolean;
  cupoMaximo: number | null;
  cupoOcupado: number;
  effectiveOccupancy: number;
  activa: boolean;
  statusLabel: CoordinationGroupStatusLabel;
  enrollments: Enrollment[];
  activeEnrollments: Enrollment[];
  canceladas: number;
}

export interface CoordinationAlert {
  id: string;
  severity: 'warning' | 'danger' | 'info';
  title: string;
  detail: string;
  targetTab: 'docentes' | 'grupos' | 'asignaciones' | 'empalmes' | 'asistencias' | 'evaluaciones';
}

export interface AttendanceIndicatorsSummary {
  asistenciaRegistradaPct: number | null;
  totalRegistrosValidos: number;
  gruposConAsistencia: number;
  gruposElegibles: number;
  coberturaCapturaPct: number | null;
}

export interface InstitutionalContactDisplay extends InstitutionalContactConfig {
  correoOficialDisplay: string;
  telefonoOficialDisplay: string;
  horarioAtencionDisplay: string;
  ubicacionVentanillaDisplay: string;
}

export interface CoordinationDashboardData {
  docentesActivos: number;
  docentesInactivos: number;
  gruposVigentes: number;
  gruposTotales: number;
  alumnosInscritos: number;
  inscripcionesActivas: number;
  gruposSinDocente: number;
  empalmesDocente: number;
  empalmesSalon: number;
  evaluacionesPendientes: number;
  evaluacionesPublicadas: number;
  borradores: number;
  gruposConAsistencia: number;
  gruposActivosConAlumnos: number;
  gruposElegiblesAsistencia: number;
  asistenciaRegistrosValidos: number;
  asistenciaRegistradaPct: number | null;
  coberturaCapturaPct: number | null;
  asistenciaGlobalPct: number | null;
  alerts: CoordinationAlert[];
  recentActivity: AuditSecurityLog[];
}

export interface CoordinatorProfileData extends CoordinatorProfileOverrides {
  id: string;
  nombre: string;
  correo: string;
  rol: UserRole;
  cargo: string;
  area: string;
}

export interface TeacherDetailSummary {
  teacher: Teacher;
  groups: CoordinationGroup[];
  activeGroupsCount: number;
  weeklyHours: number;
  studentsCount: number;
  historicalEnrollments: number;
}

export interface CoordinationEnrolledStudentRow {
  enrollmentId: string;
  folio: string;
  alumnoNombre: string;
  alumnoBoleta: string;
  grupoCodigo: string;
  groupId: string;
  idioma: string;
  nivel: string;
  teacherId: string;
  teacherName: string;
  periodo: string | null;
  estado: EnrollmentStatus;
  porcentajeAsistencia: number | null;
  asistenciaDisplay: string;
  asistenciaSource: AttendanceDisplaySource;
  sesionesRegistradas: number;
}

export interface GroupAttendanceSupervision {
  group: CoordinationGroup;
  sessions: number;
  asistencias: number;
  retardos: number;
  faltas: number;
  groupPct: number | null;
  students: Array<{
    enrollmentId: string;
    alumnoNombre: string;
    alumnoBoleta: string;
    stats: AttendanceStats;
    attendance: ResolvedEnrollmentAttendance;
  }>;
}

export interface AttendanceSupervisionData {
  summary: AttendanceIndicatorsSummary;
  groups: GroupAttendanceSupervision[];
  groupsWithoutSessions: CoordinationGroup[];
}

export interface StudentEvaluationSupervisionRow {
  enrollmentId: string;
  folio: string;
  alumnoNombre: string;
  alumnoBoleta: string;
  estadoInscripcion: EnrollmentStatus;
  mtTotal: number | null;
  fnTotal: number | null;
  finalScore: number | null;
  finalScoreText: string;
  accredited: boolean | null;
  mtPublished: boolean;
  fnPublished: boolean;
  status: EvaluationStatus;
  isHistorical: boolean;
  schemaLabel: string;
  historicalNote?: string;
}

export interface GroupEvaluationSupervision {
  group: CoordinationGroup;
  students: StudentEvaluationSupervisionRow[];
}

export interface EvaluationSupervisionData {
  schemaId: string;
  schemaVersion: string;
  passingScore: number;
  schema: EvaluationSchemaConfig;
  hasHistoricalRecords: boolean;
  historicalNotice: string;
  totals: Record<EvaluationStatus, number>;
  groups: GroupEvaluationSupervision[];
}

export interface CoordinationReportsData {
  byLanguage: Array<{ idioma: string; grupos: number; inscripcionesActivas: number }>;
  teacherLoad: Array<{
    teacherId: string;
    nombre: string;
    activo: boolean;
    grupos: number;
    horasSemana: number;
    alumnos: number;
  }>;
  occupancy: Array<{
    groupId: string;
    codigo: string;
    nombre: string;
    idioma: string;
    cupoMaximo: number | null;
    ocupacion: number;
    pct: number | null;
  }>;
  attendanceSummary: AttendanceIndicatorsSummary;
  attendance: Array<{
    groupId: string;
    codigo: string;
    nombre: string;
    idioma: string;
    sesiones: number;
    pct: number | null;
    asistenciaDisplay: string;
  }>;
  evaluations: Array<{
    groupId: string;
    codigo: string;
    nombre: string;
    idioma: string;
    pendientes: number;
    publicadas: number;
    borradores: number;
  }>;
  accreditation: {
    acreditados: number;
    noAcreditados: number;
    enCurso: number;
    promedio: number | null;
  };
  conflicts: ScheduleConflict[];
}

export type CoordinationReportId =
  | 'idiomas'
  | 'carga'
  | 'ocupacion'
  | 'asistencia'
  | 'evaluaciones'
  | 'accreditacion'
  | 'empalmes';

export interface CoordinationFaqItem {
  id: string;
  category: string;
  question: string;
  answer: string;
}

function parseDmyToIso(dmy: string | undefined): string {
  if (!dmy) return new Date().toISOString();
  const m = dmy.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return new Date().toISOString();
  return `${m[3]}-${m[2]}-${m[1]}T12:00:00.000Z`;
}

function computeGroupWeeklyHours(group: Pick<CoordinationGroup, 'dias' | 'horaInicio' | 'horaFin'>): number {
  const start = toMinutes(group.horaInicio);
  const end = toMinutes(group.horaFin);
  if (start < 0 || end <= start || group.dias.length === 0) return 0;
  return Math.round(((group.dias.length * (end - start)) / 60) * 10) / 10;
}

function nextTeacherId(teachers: readonly Teacher[]): string {
  let maxNum = 5;
  const used = new Set(teachers.map((t) => t.id));
  for (const t of teachers) {
    const match = t.id.match(/^prof-(\d+)$/i);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  let next = maxNum + 1;
  let candidate = `prof-${String(next).padStart(2, '0')}`;
  while (used.has(candidate)) {
    next += 1;
    candidate = `prof-${String(next).padStart(2, '0')}`;
  }
  return candidate;
}

function nextCourseId(activities: readonly CelexCourse[]): string {
  const used = new Set(activities.map((a) => a.id));
  const base = `celex-coord-${Date.now().toString(36)}`;
  if (!used.has(base)) return base;
  let idx = 1;
  while (used.has(`${base}-${idx}`)) {
    idx += 1;
  }
  return `${base}-${idx}`;
}

class CoordinationService {
  private requireCoordinator():
    | {
        ok: true;
        coordinatorId: string;
        nombre: string;
        correo: string;
        rol: UserRole;
      }
    | { ok: false; error: string } {
    if (!isDemoIsolatedMode()) {
      return {
        ok: false,
        error: 'El portal de coordinación opera únicamente en modo DEMO_ISOLATED en esta fase.',
      };
    }

    const session = authService.getSession();
    if (
      !session.isAuthenticated ||
      !session.user ||
      (session.user.rol !== 'COORDINADOR' && session.user.rol !== 'ADMIN')
    ) {
      return {
        ok: false,
        error: 'Acceso restringido al personal de coordinación autenticado.',
      };
    }

    return {
      ok: true,
      coordinatorId: session.user.id,
      nombre: session.user.nombre,
      correo: session.user.correo || session.user.identificador,
      rol: session.user.rol,
    };
  }

  private addAudit(nombre: string, accion: string, detalles: string): void {
    dbRepository.addAuditLog({
      usuario: `${nombre} (Coordinación CELEX)`,
      rol: 'COORDINADOR',
      accion,
      ipOrigen: '127.0.0.1 (DEMO_ISOLATED)',
      detalles,
      modulo: 'CELEX',
      nivelSeguridad: 'INFO',
    });
  }

  private addCoordNotification(
    coordinatorId: string,
    payload: Omit<CoordinationNotification, 'id' | 'coordinatorId' | 'createdAt' | 'isRead'>
  ): void {
    coordinationRepository.addNotificationIfAbsent(coordinatorId, {
      id: `cnotif-evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      coordinatorId,
      createdAt: new Date().toISOString(),
      isRead: false,
      ...payload,
    });
  }

  private pushTeacherNotification(
    teacherId: string,
    id: string,
    tipo: 'ASIGNACION' | 'REASIGNACION' | 'HORARIO',
    titulo: string,
    detalle: string,
    relatedGroupId: string
  ): void {
    if (!teacherId) return;
    const store = teacherPortalRepository.getTeacherStore(teacherId);
    if (store.notifications.some((n) => n.id === id)) return;
    store.notifications.unshift({
      id,
      teacherId,
      tipo,
      titulo,
      detalle,
      createdAt: new Date().toISOString(),
      isRead: false,
      relatedGroupId,
    });
    teacherPortalRepository.saveTeacherStore(teacherId, store);
  }

  private pushStudentNotification(
    boleta: string,
    id: string,
    title: string,
    description: string,
    detail: string,
    relatedReference: string
  ): void {
    if (!boleta) return;
    const current = notificationRepository.getByRecipient(boleta);
    current.unshift({
      id,
      recipientId: boleta,
      title,
      description,
      detail,
      category: 'Servicios académicos',
      createdAt: new Date().toISOString(),
      priority: 'MEDIA',
      requiresAttention: false,
      isRead: false,
      relatedReference,
    });
    notificationRepository.saveForRecipient(boleta, current);
  }

  private buildGroups(): CoordinationGroup[] {
    const activities = dbRepository.getActivities();
    const teachers = dbRepository.getTeachers();
    const allEnrollments = dbRepository.getEnrollments();
    const teachersById = new Map(teachers.map((t) => [t.id, t]));
    const groups: CoordinationGroup[] = [];

    for (const course of activities) {
      const matching = allEnrollments.filter((e) => e.actividadId === course.id);
      const enrollments = matching.filter((e) => e.estado !== 'CANCELADO');
      const activeEnrollments = enrollments.filter(
        (e) => e.estado === 'INSCRITO' || e.estado === 'EN_CURSO'
      );
      const canceladas = matching.length - enrollments.length;
      const teacherId = course.profesorId || '';
      const teacher = teacherId ? teachersById.get(teacherId) : undefined;
      const teacherName = teacher
        ? teacher.nombreCompleto
        : course.profesorNombre || 'Sin docente asignado';
      const teacherActive = teacher ? teacher.activo : false;
      const effectiveOccupancy = computeEffectiveOccupancy(
        course.cupoOcupado,
        activeEnrollments.length
      );
      const statusLabel: CoordinationGroupStatusLabel = !course.activa
        ? 'INACTIVO'
        : course.semestrePeriodo < CURRENT_ACADEMIC_PERIOD
        ? 'HISTORICO'
        : 'VIGENTE';

      groups.push({
        groupId: course.id,
        course,
        catalogMissing: false,
        codigo: course.codigoGrupo || course.subnivel || course.id,
        nombre: course.nombre,
        idioma: course.idioma,
        nivel: course.nivel,
        subnivel: course.subnivel,
        modalidad: course.modalidad,
        turno: course.turno,
        periodo: course.semestrePeriodo,
        dias: [...course.dias],
        horaInicio: course.horaInicio,
        horaFin: course.horaFin,
        horarioTexto: buildHorarioTexto(course.dias, course.horaInicio, course.horaFin),
        salon: course.salonOEspacio,
        teacherId,
        teacherName,
        teacherActive,
        cupoMaximo: course.cupoMaximo,
        cupoOcupado: course.cupoOcupado,
        effectiveOccupancy,
        activa: course.activa,
        statusLabel,
        enrollments,
        activeEnrollments,
        canceladas,
      });
    }

    const catalogIds = new Set(activities.map((a) => a.id));
    const orphanMap = new Map<string, Enrollment[]>();
    for (const enr of allEnrollments) {
      if (catalogIds.has(enr.actividadId)) continue;
      const key = `orphan:${enr.actividadId}:${enr.grupo || 'GENERAL'}`;
      const list = orphanMap.get(key) || [];
      list.push(enr);
      orphanMap.set(key, list);
    }

    for (const [groupId, list] of orphanMap.entries()) {
      const first = list[0];
      const enrollments = list.filter((e) => e.estado !== 'CANCELADO');
      const activeEnrollments = enrollments.filter(
        (e) => e.estado === 'INSCRITO' || e.estado === 'EN_CURSO'
      );
      const canceladas = list.length - enrollments.length;
      const refEnr = activeEnrollments[0] || enrollments[0] || first;
      const parsed = parseHorarioTexto(refEnr.horarioTexto);
      const dias = parsed ? parsed.days.map((d) => WEEKDAY_NAMES[d]) : [];
      const horaInicio = parsed ? minutesToHHMM(parsed.startMinutes) : '00:00';
      const horaFin = parsed ? minutesToHHMM(parsed.endMinutes) : '00:00';
      const teacherId = refEnr.profesorId || '';
      const teacher = teacherId ? teachersById.get(teacherId) : undefined;
      const teacherName = teacher
        ? teacher.nombreCompleto
        : refEnr.profesorNombre || 'Sin docente asignado';
      const teacherActive = teacher ? teacher.activo : false;
      const activa = activeEnrollments.length > 0;
      const periodo = first.historicalSnapshot?.periodo ?? null;

      groups.push({
        groupId,
        course: undefined,
        catalogMissing: true,
        codigo: first.grupo || first.actividadId,
        nombre: first.actividadNombre,
        idioma: first.idioma,
        nivel: first.nivel,
        subnivel: first.historicalSnapshot?.subnivel || first.grupo || first.actividadId,
        modalidad: first.historicalSnapshot?.modalidad || 'Sabatino',
        turno: 'Sabatino',
        periodo,
        dias,
        horaInicio,
        horaFin,
        horarioTexto: refEnr.horarioTexto || 'Horario no disponible',
        salon: refEnr.salon || 'Pendiente de asignación',
        teacherId,
        teacherName,
        teacherActive,
        cupoMaximo: null,
        cupoOcupado: activeEnrollments.length,
        effectiveOccupancy: activeEnrollments.length,
        activa,
        statusLabel: 'FUERA_DE_CATALOGO',
        enrollments,
        activeEnrollments,
        canceladas,
      });
    }

    return groups;
  }

  private slotsFrom(groups: readonly CoordinationGroup[]): ScheduleSlot[] {
    return groups.map((g) => ({
      groupId: g.groupId,
      codigo: g.codigo,
      nombre: g.nombre,
      idioma: g.idioma,
      teacherId: g.teacherId,
      teacherName: g.teacherName,
      salon: g.salon,
      dias: [...g.dias],
      horaInicio: g.horaInicio,
      horaFin: g.horaFin,
      periodo: g.periodo,
      activa: g.activa,
    }));
  }

  private hasUnassignedOrInactiveTeacher(
    g: CoordinationGroup,
    teachersById: Map<string, Teacher>
  ): boolean {
    if (!g.teacherId) return true;
    const t = teachersById.get(g.teacherId);
    return !t || !t.activo;
  }

  public ensureFixtures(): CoordinationResult<{ inserted: string[] }> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;
    return { ok: true, data: ensureTeacherDemoFixtures() };
  }

  public getDashboard(): CoordinationResult<CoordinationDashboardData> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const teachers = dbRepository.getTeachers();
    const teachersById = new Map(teachers.map((t) => [t.id, t]));
    const groups = this.buildGroups();

    const docentesActivos = teachers.filter((t) => t.activo).length;
    const docentesInactivos = teachers.length - docentesActivos;
    const activeGroups = groups.filter((g) => g.activa);
    const gruposVigentes = activeGroups.length;
    const gruposTotales = groups.length;

    const distinctStudents = new Set<string>();
    let inscripcionesActivas = 0;
    let evaluacionesPendientes = 0;
    let evaluacionesPublicadas = 0;
    let borradores = 0;

    for (const g of groups) {
      for (const enr of g.activeEnrollments) {
        distinctStudents.add(enr.alumnoId || enr.alumnoBoleta);
        inscripcionesActivas += 1;
      }

      for (const enr of g.enrollments) {
        const flags = resolveEnrollmentEvaluationFlags(enr);
        if (flags.mtPublished) evaluacionesPublicadas += 1;
        else if (g.activa) evaluacionesPendientes += 1;

        if (flags.fnPublished) evaluacionesPublicadas += 1;
        else if (g.activa) evaluacionesPendientes += 1;

        if (flags.hasAnyDraftScore) {
          borradores += 1;
        }
      }
    }

    const unassignedGroups = activeGroups.filter((g) =>
      this.hasUnassignedOrInactiveTeacher(g, teachersById)
    );
    const conflicts = detectScheduleConflicts(this.slotsFrom(groups));
    const empalmesDocente = conflicts.filter((c) => c.tipo === 'DOCENTE').length;
    const empalmesSalon = conflicts.filter((c) => c.tipo === 'SALON').length;

    const eligibleGroups = groups.filter((g) =>
      isEligibleForAttendanceCapture({
        activa: g.activa,
        activeEnrollmentsCount: g.activeEnrollments.length,
      })
    );
    let gruposConAsistencia = 0;
    const allActiveAttendance: ReturnType<typeof teacherPortalRepository.getAttendance> = [];
    const groupsMissingAttendance: CoordinationGroup[] = [];

    for (const g of eligibleGroups) {
      const records = teacherPortalRepository.getAttendance({ groupId: g.groupId });
      if (records.length > 0) {
        gruposConAsistencia += 1;
        allActiveAttendance.push(...records);
      } else {
        groupsMissingAttendance.push(g);
      }
    }

    const asistenciaRegistradaPct =
      allActiveAttendance.length > 0
        ? Math.round((computeAttendanceStats(allActiveAttendance).porcentaje ?? 0) * 10) / 10
        : null;
    const coverage = computeAttendanceCoverage(gruposConAsistencia, eligibleGroups.length);

    const alerts: CoordinationAlert[] = [];

    for (const g of unassignedGroups) {
      alerts.push({
        id: `alert-noteacher-${g.groupId}`,
        severity: 'warning',
        title: `Grupo sin docente activo asignado: ${g.codigo}`,
        detail: `${g.nombre} (${g.horarioTexto}) requiere asignación o reasignación docente.`,
        targetTab: 'asignaciones',
      });
    }

    for (const c of conflicts) {
      alerts.push({
        id: `alert-conf-${c.key}`,
        severity: 'danger',
        title:
          c.tipo === 'DOCENTE'
            ? `Empalme docente en ${c.dia}: ${c.teacherName || c.teacherId}`
            : `Empalme de salón en ${c.dia}: ${c.salon}`,
        detail: `${c.groupA.codigo} (${c.groupA.horario}) vs ${c.groupB.codigo} (${c.groupB.horario}).`,
        targetTab: 'empalmes',
      });
    }

    for (const g of activeGroups) {
      if (g.cupoMaximo !== null && g.cupoMaximo > 0 && g.effectiveOccupancy / g.cupoMaximo >= 0.9) {
        const pct = Math.round((g.effectiveOccupancy / g.cupoMaximo) * 100);
        alerts.push({
          id: `alert-occ-${g.groupId}`,
          severity: 'info',
          title: `Ocupación alta en ${g.codigo} (${pct}%)`,
          detail: `${g.effectiveOccupancy} de ${g.cupoMaximo} lugares ocupados.`,
          targetTab: 'grupos',
        });
      }
    }

    for (const g of groupsMissingAttendance) {
      alerts.push({
        id: `alert-att-${g.groupId}`,
        severity: 'info',
        title: `Sin sesiones de asistencia registradas: ${g.codigo}`,
        detail: `${g.activeEnrollments.length} alumno(s) activo(s) sin lista registrada en el periodo.`,
        targetTab: 'asistencias',
      });
    }

    for (const t of teachers) {
      if (t.activo) continue;
      const held = activeGroups.filter((g) => g.teacherId === t.id);
      if (held.length > 0) {
        alerts.push({
          id: `alert-inactive-t-${t.id}`,
          severity: 'warning',
          title: `Docente inactivo con grupos vigentes: ${t.nombreCompleto}`,
          detail: `Conserva ${held.length} grupo(s) vigente(s) por reasignar.`,
          targetTab: 'docentes',
        });
      }
    }

    const recentActivity = dbRepository
      .getAuditLogs()
      .filter(
        (log) =>
          (log.rol === 'COORDINADOR' || log.rol === 'DOCENTE') &&
          !log.accion.startsWith('LOGIN')
      )
      .slice(0, 8);

    return {
      ok: true,
      data: {
        docentesActivos,
        docentesInactivos,
        gruposVigentes,
        gruposTotales,
        alumnosInscritos: distinctStudents.size,
        inscripcionesActivas,
        gruposSinDocente: unassignedGroups.length,
        empalmesDocente,
        empalmesSalon,
        evaluacionesPendientes,
        evaluacionesPublicadas,
        borradores,
        gruposConAsistencia,
        gruposActivosConAlumnos: coverage.eligibleGroups,
        gruposElegiblesAsistencia: coverage.eligibleGroups,
        asistenciaRegistrosValidos: allActiveAttendance.length,
        asistenciaRegistradaPct,
        coberturaCapturaPct: coverage.coveragePct,
        asistenciaGlobalPct: asistenciaRegistradaPct,
        alerts,
        recentActivity,
      },
    };
  }

  private resolveInstitutionalProfileMeta(auth: {
    coordinatorId: string;
    rol: UserRole;
  }): { cargo: string; area: string; telefonoCuenta: string } {
    const managed = findManagedAccountById(auth.coordinatorId);
    const managedCargo = managed?.cargo?.trim() || '';
    const managedArea = managed?.area?.trim() || '';
    const telefonoCuenta = managed?.telefono?.trim() || '';

    if (auth.rol === 'ADMIN') {
      return {
        cargo: managedCargo || 'No registrado',
        area: managedArea || 'No registrado',
        telefonoCuenta,
      };
    }

    return {
      cargo: managedCargo || 'Coordinador General CELEX',
      area: managedArea || 'Unidad de Informática (UDI) – CELEX UPIICSA',
      telefonoCuenta,
    };
  }

  public getProfile(): CoordinationResult<CoordinatorProfileData> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const overrides = coordinationRepository.getProfileOverrides(auth.coordinatorId);
    const meta = this.resolveInstitutionalProfileMeta(auth);
    return {
      ok: true,
      data: {
        id: auth.coordinatorId,
        nombre: auth.nombre,
        correo: auth.correo,
        rol: auth.rol,
        cargo: meta.cargo,
        area: meta.area,
        ...overrides,
        telefono: overrides.telefono || meta.telefonoCuenta,
      },
    };
  }

  public updateProfile(input: {
    telefono: string;
    extension: string;
    horarioAtencion: string;
  }): CoordinationResult<CoordinatorProfileData> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const rawPhone = (input.telefono || '').trim();
    const digitsPhone = rawPhone.replace(/\D/g, '');
    if (rawPhone !== '' && digitsPhone.length !== 10) {
      return {
        ok: false,
        error: 'El teléfono de contacto debe quedar vacío o contener exactamente 10 dígitos.',
      };
    }

    const rawExt = (input.extension || '').trim();
    if (rawExt !== '' && !/^\d{1,6}$/.test(rawExt)) {
      return {
        ok: false,
        error: 'La extensión debe quedar vacía o contener entre 1 y 6 dígitos.',
      };
    }

    const cleanSchedule = (input.horarioAtencion || '').trim();
    if (cleanSchedule.length > 120) {
      return {
        ok: false,
        error: 'El horario de atención no puede exceder los 120 caracteres.',
      };
    }

    const saved = coordinationRepository.saveProfileOverrides(auth.coordinatorId, {
      telefono: digitsPhone,
      extension: rawExt,
      horarioAtencion: cleanSchedule,
      actualizadoEn: new Date().toISOString(),
    });
    const meta = this.resolveInstitutionalProfileMeta(auth);

    this.addAudit(
      auth.nombre,
      auth.rol === 'ADMIN' ? 'ADMIN_PERFIL_ACTUALIZADO' : 'COORD_PERFIL_ACTUALIZADO',
      auth.rol === 'ADMIN'
        ? 'Actualización de campos autorizados de contacto en el perfil de administrador.'
        : 'Actualización de campos autorizados de contacto en el perfil de coordinación.'
    );

    return {
      ok: true,
      data: {
        id: auth.coordinatorId,
        nombre: auth.nombre,
        correo: auth.correo,
        rol: auth.rol,
        cargo: meta.cargo,
        area: meta.area,
        ...saved,
      },
    };
  }

  public listTeachers(filters?: {
    search?: string;
    idioma?: string;
    especialidad?: string;
    estado?: 'TODOS' | 'ACTIVO' | 'INACTIVO';
  }): CoordinationResult<TeacherDetailSummary[]> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const teachers = dbRepository.getTeachers();
    const groups = this.buildGroups();
    const allEnrollments = dbRepository.getEnrollments();

    const searchNorm = normalizeSearchText(filters?.search || '');
    const espNorm = normalizeSearchText(filters?.especialidad || '');
    const idiomaFilter = filters?.idioma && filters.idioma !== 'TODOS' ? filters.idioma : '';
    const estadoFilter = filters?.estado || 'TODOS';

    const result: TeacherDetailSummary[] = [];

    for (const teacher of teachers) {
      if (estadoFilter === 'ACTIVO' && !teacher.activo) continue;
      if (estadoFilter === 'INACTIVO' && teacher.activo) continue;
      if (idiomaFilter && !teacher.idiomas.includes(idiomaFilter as LanguageCategory)) continue;
      if (espNorm && !normalizeSearchText(teacher.especialidad).includes(espNorm)) continue;
      if (searchNorm) {
        const nameMatch = normalizeSearchText(teacher.nombreCompleto).includes(searchNorm);
        const idMatch = normalizeSearchText(teacher.id).includes(searchNorm);
        if (!nameMatch && !idMatch) continue;
      }

      const teacherGroups = groups.filter((g) => g.teacherId === teacher.id);
      const activeGroups = teacherGroups.filter((g) => g.activa);
      const weeklyHours =
        Math.round(
          activeGroups.reduce((acc, g) => acc + computeGroupWeeklyHours(g), 0) * 10
        ) / 10;
      const studentsCount = activeGroups.reduce(
        (acc, g) => acc + g.activeEnrollments.length,
        0
      );
      const historicalEnrollments = allEnrollments.filter(
        (e) => e.profesorId === teacher.id && e.estado === 'ACREDITADO'
      ).length;

      result.push({
        teacher,
        groups: teacherGroups,
        activeGroupsCount: activeGroups.length,
        weeklyHours,
        studentsCount,
        historicalEnrollments,
      });
    }

    return { ok: true, data: result };
  }

  public getTeacherDetail(id: string): CoordinationResult<TeacherDetailSummary> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const teacher = dbRepository.getTeacherById(id);
    if (!teacher) {
      return { ok: false, error: 'Docente no encontrado en el directorio académico.' };
    }

    const groups = this.buildGroups().filter((g) => g.teacherId === teacher.id);
    const activeGroups = groups.filter((g) => g.activa);
    const weeklyHours =
      Math.round(
        activeGroups.reduce((acc, g) => acc + computeGroupWeeklyHours(g), 0) * 10
      ) / 10;
    const studentsCount = activeGroups.reduce(
      (acc, g) => acc + g.activeEnrollments.length,
      0
    );
    const historicalEnrollments = dbRepository
      .getEnrollments()
      .filter((e) => e.profesorId === teacher.id && e.estado === 'ACREDITADO').length;

    return {
      ok: true,
      data: {
        teacher,
        groups,
        activeGroupsCount: activeGroups.length,
        weeklyHours,
        studentsCount,
        historicalEnrollments,
      },
    };
  }

  public createTeacher(input: TeacherFormInput): CoordinationResult<Teacher> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const activeLanguageNames = academicCatalogReader.getActiveLanguages().map((l) => l.nombre);
    const valid = validateTeacherInput(input, { allowedLanguages: activeLanguageNames });
    if (!valid.ok) return valid;

    const teachers = dbRepository.getTeachers();
    if (
      teachers.some(
        (t) => t.correo.trim().toLowerCase() === valid.data.correo.toLowerCase()
      )
    ) {
      return {
        ok: false,
        error: `Ya existe un docente registrado con el correo ${valid.data.correo}.`,
      };
    }

    const newTeacher: Teacher = {
      id: nextTeacherId(teachers),
      nombreCompleto: valid.data.nombreCompleto,
      especialidad: valid.data.especialidad,
      idiomas: valid.data.idiomas,
      certificaciones: valid.data.certificaciones,
      correo: valid.data.correo,
      telefono: valid.data.telefono,
      semblanza: valid.data.semblanza,
      activo: true,
    };

    const saved = dbRepository.saveTeacher(newTeacher);
    this.addAudit(
      auth.nombre,
      'COORD_ALTA_DOCENTE',
      `Alta académica de docente ${saved.nombreCompleto} (${saved.id}) para ${saved.idiomas.join(', ')}.`
    );
    this.addCoordNotification(auth.coordinatorId, {
      tipo: 'EVENTO',
      titulo: `Docente registrado: ${saved.nombreCompleto}`,
      detalle: `Registro académico ${saved.id} (${saved.idiomas.join(', ')}) creado en estado activo.`,
      relatedTeacherId: saved.id,
    });

    return { ok: true, data: saved };
  }

  public updateTeacher(
    id: string,
    input: TeacherFormInput
  ): CoordinationResult<Teacher> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const existing = dbRepository.getTeacherById(id);
    if (!existing) {
      return { ok: false, error: 'El docente especificado no existe.' };
    }

    const activeLanguageNames = academicCatalogReader.getActiveLanguages().map((l) => l.nombre);
    // Permite conservar idiomas ya asignados al docente si fueron desactivados posteriormente,
    // pero rechaza asignar idiomas inactivos nuevos o inexistentes.
    const allowedForTeacher = Array.from(new Set([...activeLanguageNames, ...existing.idiomas]));
    const valid = validateTeacherInput(input, { allowedLanguages: allowedForTeacher });
    if (!valid.ok) return valid;

    const duplicateEmail = dbRepository
      .getTeachers()
      .some(
        (t) =>
          t.id !== id &&
          t.correo.trim().toLowerCase() === valid.data.correo.toLowerCase()
      );
    if (duplicateEmail) {
      return {
        ok: false,
        error: `Otro docente ya utiliza el correo ${valid.data.correo}.`,
      };
    }

    const activeGroups = this.buildGroups().filter(
      (g) => g.activa && g.teacherId === id
    );
    for (const g of activeGroups) {
      if (!valid.data.idiomas.includes(g.idioma as LanguageCategory)) {
        return {
          ok: false,
          error: `No puedes retirar el idioma ${g.idioma} mientras el docente tenga el grupo vigente ${g.codigo}.`,
        };
      }
    }

    const updated: Teacher = {
      ...existing,
      id: existing.id,
      activo: existing.activo,
      nombreCompleto: valid.data.nombreCompleto,
      especialidad: valid.data.especialidad,
      idiomas: valid.data.idiomas,
      certificaciones: valid.data.certificaciones,
      correo: valid.data.correo,
      telefono: valid.data.telefono,
      semblanza: valid.data.semblanza,
    };

    const saved = dbRepository.saveTeacher(updated);

    // Sincronizar nombre visible en cursos e inscripciones activas asignadas
    for (const course of dbRepository.getActivities()) {
      if (course.profesorId === saved.id && course.profesorNombre !== saved.nombreCompleto) {
        dbRepository.saveActivity({ ...course, profesorNombre: saved.nombreCompleto });
      }
    }
    for (const enr of dbRepository.getEnrollments()) {
      if (
        enr.profesorId === saved.id &&
        (enr.estado === 'INSCRITO' || enr.estado === 'EN_CURSO') &&
        enr.profesorNombre !== saved.nombreCompleto
      ) {
        dbRepository.saveEnrollment({ ...enr, profesorNombre: saved.nombreCompleto });
      }
    }

    this.addAudit(
      auth.nombre,
      'COORD_EDICION_DOCENTE',
      `Actualización de expediente académico del docente ${saved.nombreCompleto} (${saved.id}).`
    );

    return { ok: true, data: saved };
  }

  public setTeacherActive(id: string, active: boolean): CoordinationResult<Teacher> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const existing = dbRepository.getTeacherById(id);
    if (!existing) {
      return { ok: false, error: 'El docente especificado no existe.' };
    }

    if (existing.activo === active) {
      return { ok: true, data: existing };
    }

    if (!active) {
      const heldActive = this.buildGroups().filter(
        (g) => g.activa && g.teacherId === id
      );
      if (heldActive.length > 0) {
        return {
          ok: false,
          error: `Reasigna primero sus ${heldActive.length} grupo(s) vigente(s) antes de inactivar a ${existing.nombreCompleto}.`,
        };
      }
    }

    const saved = dbRepository.saveTeacher({ ...existing, activo: active });
    this.addAudit(
      auth.nombre,
      'COORD_ESTADO_DOCENTE',
      `Cambio de estado del docente ${saved.nombreCompleto} (${saved.id}) a ${active ? 'ACTIVO' : 'INACTIVO'}.`
    );
    this.addCoordNotification(auth.coordinatorId, {
      tipo: 'EVENTO',
      titulo: active
        ? `Docente reactivado: ${saved.nombreCompleto}`
        : `Docente inactivado: ${saved.nombreCompleto}`,
      detalle: active
        ? `El expediente ${saved.id} volvió a estado activo.`
        : `El expediente ${saved.id} fue marcado como inactivo conservando su historial académico.`,
      relatedTeacherId: saved.id,
    });

    return { ok: true, data: saved };
  }

  public listGroups(filters?: {
    search?: string;
    idioma?: string;
    nivel?: string;
    modalidad?: string;
    periodo?: string;
    estado?: 'TODOS' | CoordinationGroupStatusLabel;
  }): CoordinationResult<CoordinationGroup[]> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const searchNorm = normalizeSearchText(filters?.search || '');
    const idiomaFilter = filters?.idioma && filters.idioma !== 'TODOS' ? filters.idioma : '';
    const nivelFilter = filters?.nivel && filters.nivel !== 'TODOS' ? filters.nivel : '';
    const modFilter =
      filters?.modalidad && filters.modalidad !== 'TODAS' ? filters.modalidad : '';
    const periodoFilter =
      filters?.periodo && filters.periodo !== 'TODOS' ? filters.periodo : '';
    const estadoFilter = filters?.estado && filters.estado !== 'TODOS' ? filters.estado : '';

    const filtered = this.buildGroups().filter((g) => {
      if (idiomaFilter && g.idioma !== idiomaFilter) return false;
      if (nivelFilter && g.nivel !== nivelFilter) return false;
      if (modFilter && g.modalidad !== modFilter) return false;
      if (periodoFilter && g.periodo !== periodoFilter) return false;
      if (estadoFilter && g.statusLabel !== estadoFilter) return false;
      if (searchNorm) {
        const hay =
          normalizeSearchText(g.nombre).includes(searchNorm) ||
          normalizeSearchText(g.codigo).includes(searchNorm) ||
          normalizeSearchText(g.groupId).includes(searchNorm) ||
          normalizeSearchText(g.teacherName).includes(searchNorm);
        if (!hay) return false;
      }
      return true;
    });

    return { ok: true, data: filtered };
  }

  public getGroupDetail(groupId: string): CoordinationResult<{
    group: CoordinationGroup;
    enrolledStudents: Array<{
      id: string;
      folio: string;
      alumnoNombre: string;
      alumnoBoleta: string;
      estado: EnrollmentStatus;
      porcentajeAsistencia: number | null;
      asistenciaDisplay: string;
      asistenciaSource: AttendanceDisplaySource;
      sesionesRegistradas: number;
    }>;
  }> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const group = this.buildGroups().find((g) => g.groupId === groupId);
    if (!group) {
      return { ok: false, error: 'Grupo no encontrado.' };
    }

    const groupAttendance = teacherPortalRepository.getAttendance({ groupId: group.groupId });

    return {
      ok: true,
      data: {
        group,
        enrolledStudents: group.enrollments.map((e) => {
          const att = resolveEnrollmentAttendance(
            e,
            groupAttendance.filter((r) => r.enrollmentId === e.id)
          );
          return {
            id: e.id,
            folio: e.folio,
            alumnoNombre: e.alumnoNombre,
            alumnoBoleta: e.alumnoBoleta,
            estado: e.estado,
            porcentajeAsistencia: att.porcentaje,
            asistenciaDisplay: att.displayLabel,
            asistenciaSource: att.source,
            sesionesRegistradas: att.sesionesRegistradas,
          };
        }),
      },
    };
  }

  public createGroup(
    input: GroupFormInput & { profesorId?: string }
  ): CoordinationResult<CoordinationGroup> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const activeLanguageNames = academicCatalogReader.getActiveLanguages().map((l) => l.nombre);
    const valid = validateGroupInput(input, {
      allowedLanguages: activeLanguageNames,
      requireDates: Boolean(input.requireDates),
    });
    if (!valid.ok) return valid;

    const activities = dbRepository.getActivities();
    const dupCode = activities.some(
      (a) =>
        a.idioma === valid.data.idioma &&
        a.semestrePeriodo === valid.data.semestrePeriodo &&
        (a.codigoGrupo || a.subnivel || '').toUpperCase() === valid.data.codigoGrupo
    );
    if (dupCode) {
      return {
        ok: false,
        error: `Ya existe un grupo con código ${valid.data.codigoGrupo} en ${valid.data.idioma} para el periodo ${valid.data.semestrePeriodo}.`,
      };
    }

    let teacher: Teacher | undefined;
    const requestedTeacherId = (input.profesorId || '').trim();
    if (requestedTeacherId) {
      teacher = dbRepository.getTeacherById(requestedTeacherId);
      if (!teacher) {
        return { ok: false, error: 'El docente seleccionado no existe.' };
      }
      if (!teacher.activo) {
        return {
          ok: false,
          error: `El docente ${teacher.nombreCompleto} se encuentra inactivo.`,
        };
      }
      if (!teacher.idiomas.includes(valid.data.idioma)) {
        return {
          ok: false,
          error: `Incompatibilidad académica: el docente no imparte ${valid.data.idioma}.`,
        };
      }
    }

    const sameLanguage = activities.find((a) => a.idioma === valid.data.idioma);
    const referenceCourse = sameLanguage || activities[0];
    const newId = nextCourseId(activities);

    const newCourse: CelexCourse = {
      id: newId,
      nombre: valid.data.nombre,
      idioma: valid.data.idioma,
      categoria: valid.data.idioma,
      nivel: valid.data.nivel,
      subnivel: valid.data.codigoGrupo,
      codigoGrupo: valid.data.codigoGrupo,
      reservasActivas: 0,
      modalidad: valid.data.modalidad,
      profesorId: teacher ? teacher.id : '',
      profesorNombre: teacher ? teacher.nombreCompleto : 'Pendiente de asignación',
      cupoMaximo: valid.data.cupoMaximo,
      cupoOcupado: 0,
      salonOEspacio: valid.data.salonOEspacio,
      dias: valid.data.dias,
      horaInicio: valid.data.horaInicio,
      horaFin: valid.data.horaFin,
      turno: valid.data.turno,
      creditosElectiva: 3,
      costoInterno: 850,
      costoExterno: 1450,
      descripcion: 'Grupo programado por Coordinación CELEX (demostrativo).',
      requisitos: referenceCourse?.requisitos || '',
      imagenUrl:
        academicCatalogReader.resolveCourseVisual(valid.data.idioma).imageUri ||
        sameLanguage?.imagenUrl ||
        resolveLanguageVisual({ nombre: valid.data.idioma }).imageUri,
      activa: true,
      semestrePeriodo: valid.data.semestrePeriodo,
      ...(valid.data.fechaInicio ? { fechaInicio: valid.data.fechaInicio } : {}),
      ...(valid.data.fechaFin ? { fechaFin: valid.data.fechaFin } : {}),
    };

    const currentGroups = this.buildGroups();
    const beforeSlots = this.slotsFrom(currentGroups);
    const beforeConflicts = detectScheduleConflicts(beforeSlots);
    const candidateSlot: ScheduleSlot = {
      groupId: newCourse.id,
      codigo: valid.data.codigoGrupo,
      nombre: newCourse.nombre,
      idioma: newCourse.idioma,
      teacherId: newCourse.profesorId,
      teacherName: newCourse.profesorNombre || 'Sin docente asignado',
      salon: newCourse.salonOEspacio,
      dias: [...newCourse.dias],
      horaInicio: newCourse.horaInicio,
      horaFin: newCourse.horaFin,
      periodo: newCourse.semestrePeriodo,
      activa: true,
    };
    const afterConflicts = detectScheduleConflicts([...beforeSlots, candidateSlot]);
    const newConflicts = findNewConflictsForGroup(
      beforeConflicts,
      afterConflicts,
      newCourse.id
    );
    if (newConflicts.length > 0) {
      return {
        ok: false,
        error: `No es posible crear el grupo porque genera ${newConflicts.length} empalme(s) de horario o salón.`,
        conflicts: newConflicts,
      };
    }

    dbRepository.saveActivity(newCourse);
    this.addAudit(
      auth.nombre,
      'COORD_ALTA_GRUPO',
      `Creación del grupo ${valid.data.codigoGrupo} — ${newCourse.nombre} (${newCourse.semestrePeriodo}).`
    );
    this.addCoordNotification(auth.coordinatorId, {
      tipo: 'EVENTO',
      titulo: `Nuevo grupo creado: ${valid.data.codigoGrupo}`,
      detalle: `${newCourse.nombre} (${valid.data.dias.join(', ')} ${valid.data.horaInicio}–${valid.data.horaFin}) en ${valid.data.salonOEspacio}.`,
      relatedGroupId: newCourse.id,
      relatedTeacherId: teacher?.id,
    });

    if (teacher) {
      this.pushTeacherNotification(
        teacher.id,
        `tnotif-coord-${newCourse.id}-${teacher.id}-${Date.now()}`,
        'ASIGNACION',
        `Nuevo grupo asignado: ${valid.data.codigoGrupo}`,
        `Coordinación te asignó ${newCourse.nombre} (${buildHorarioTexto(
          newCourse.dias,
          newCourse.horaInicio,
          newCourse.horaFin
        )}, ${newCourse.salonOEspacio}).`,
        newCourse.id
      );
    }

    const created = this.buildGroups().find((g) => g.groupId === newCourse.id)!;
    return { ok: true, data: created };
  }

  public updateGroup(
    groupId: string,
    input: GroupFormInput
  ): CoordinationResult<CoordinationGroup> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const existingCourse = dbRepository.getActivityById(groupId);
    const group = this.buildGroups().find((g) => g.groupId === groupId);
    if (!group) {
      return { ok: false, error: 'Grupo no encontrado.' };
    }
    if (!existingCourse || group.catalogMissing) {
      return {
        ok: false,
        error: 'Grupo fuera de catálogo: solo admite cambios de horario, salón o docente.',
      };
    }

    const activeLanguageNames = academicCatalogReader.getActiveLanguages().map((l) => l.nombre);
    // Si el idioma del grupo se mantiene igual al existente, se permite conservarlo aunque esté inactivo;
    // si cambia de idioma, el nuevo idioma debe estar activo en el catálogo dinámico.
    const allowedForGroup =
      normalizeLanguageNameKey(input.idioma) === normalizeLanguageNameKey(existingCourse.idioma)
        ? Array.from(new Set([...activeLanguageNames, existingCourse.idioma]))
        : activeLanguageNames;

    const valid = validateGroupInput(input, {
      minCupo: group.effectiveOccupancy,
      allowedLanguages: allowedForGroup,
      requireDates: Boolean(input.requireDates),
    });
    if (!valid.ok) return valid;

    if (group.enrollments.length > 0) {
      const existingCode = (
        existingCourse.codigoGrupo ||
        existingCourse.subnivel ||
        existingCourse.id
      ).toUpperCase();
      if (
        valid.data.idioma !== existingCourse.idioma ||
        valid.data.codigoGrupo !== existingCode ||
        valid.data.semestrePeriodo !== existingCourse.semestrePeriodo
      ) {
        return {
          ok: false,
          error:
            'No es posible cambiar idioma, código de grupo o periodo cuando existen inscripciones asociadas.',
        };
      }
    }

    const dupCode = dbRepository.getActivities().some(
      (a) =>
        a.id !== groupId &&
        a.idioma === valid.data.idioma &&
        a.semestrePeriodo === valid.data.semestrePeriodo &&
        (a.codigoGrupo || a.subnivel || '').toUpperCase() === valid.data.codigoGrupo
    );
    if (dupCode) {
      return {
        ok: false,
        error: `Ya existe otro grupo con código ${valid.data.codigoGrupo} en ${valid.data.idioma} (${valid.data.semestrePeriodo}).`,
      };
    }

    const currentGroups = this.buildGroups();
    const beforeSlots = this.slotsFrom(currentGroups);
    const beforeConflicts = detectScheduleConflicts(beforeSlots);
    const updatedSlots = beforeSlots.map((slot) =>
      slot.groupId === groupId
        ? {
            ...slot,
            codigo: valid.data.codigoGrupo,
            nombre: valid.data.nombre,
            idioma: valid.data.idioma,
            salon: valid.data.salonOEspacio,
            dias: valid.data.dias,
            horaInicio: valid.data.horaInicio,
            horaFin: valid.data.horaFin,
            periodo: valid.data.semestrePeriodo,
          }
        : slot
    );
    const afterConflicts = detectScheduleConflicts(updatedSlots);
    const newConflicts = findNewConflictsForGroup(beforeConflicts, afterConflicts, groupId);
    if (newConflicts.length > 0) {
      return {
        ok: false,
        error: `La actualización genera ${newConflicts.length} empalme(s) nuevo(s) de horario o salón.`,
        conflicts: newConflicts,
      };
    }

    const scheduleChanged =
      existingCourse.horaInicio !== valid.data.horaInicio ||
      existingCourse.horaFin !== valid.data.horaFin ||
      existingCourse.salonOEspacio !== valid.data.salonOEspacio ||
      existingCourse.dias.join('|') !== valid.data.dias.join('|');

    const nextCourse: CelexCourse = {
      ...existingCourse,
      nombre: valid.data.nombre,
      idioma: valid.data.idioma,
      categoria: valid.data.idioma,
      nivel: valid.data.nivel,
      subnivel: valid.data.codigoGrupo,
      codigoGrupo: valid.data.codigoGrupo,
      modalidad: valid.data.modalidad,
      turno: valid.data.turno,
      semestrePeriodo: valid.data.semestrePeriodo,
      cupoMaximo: valid.data.cupoMaximo,
      salonOEspacio: valid.data.salonOEspacio,
      dias: valid.data.dias,
      horaInicio: valid.data.horaInicio,
      horaFin: valid.data.horaFin,
      ...(valid.data.fechaInicio !== undefined ? { fechaInicio: valid.data.fechaInicio } : {}),
      ...(valid.data.fechaFin !== undefined ? { fechaFin: valid.data.fechaFin } : {}),
    };

    dbRepository.saveActivity(nextCourse);

    const nextHorarioTexto = buildHorarioTexto(
      nextCourse.dias,
      nextCourse.horaInicio,
      nextCourse.horaFin
    );
    const nowTs = Date.now();
    for (const enr of group.activeEnrollments) {
      dbRepository.saveEnrollment({
        ...enr,
        actividadNombre: nextCourse.nombre,
        horarioTexto: nextHorarioTexto,
        salon: nextCourse.salonOEspacio,
      });
      if (scheduleChanged && enr.alumnoBoleta) {
        this.pushStudentNotification(
          enr.alumnoBoleta,
          `notif-coord-hor-${enr.id}-${nowTs}`,
          `Cambio de horario o salón — ${valid.data.codigoGrupo}`,
          `Tu grupo ${nextCourse.nombre} actualizó su programación a ${nextHorarioTexto} en ${nextCourse.salonOEspacio}.`,
          `Consulta la sección Mis horarios y Mis cursos para revisar tu programación vigente.`,
          enr.folio
        );
      }
    }

    if (scheduleChanged && existingCourse.profesorId) {
      this.pushTeacherNotification(
        existingCourse.profesorId,
        `tnotif-coord-hor-${groupId}-${nowTs}`,
        'HORARIO',
        `Cambio de horario/salón en ${valid.data.codigoGrupo}`,
        `Nueva programación: ${nextHorarioTexto} · ${nextCourse.salonOEspacio}.`,
        groupId
      );
    }

    this.addAudit(
      auth.nombre,
      'COORD_EDICION_GRUPO',
      `Actualización del grupo ${valid.data.codigoGrupo} (${groupId}).`
    );

    const refreshed = this.buildGroups().find((g) => g.groupId === groupId)!;
    return { ok: true, data: refreshed };
  }

  public setGroupActive(
    groupId: string,
    active: boolean
  ): CoordinationResult<CoordinationGroup> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const existing = dbRepository.getActivityById(groupId);
    const group = this.buildGroups().find((g) => g.groupId === groupId);
    if (!existing || !group || group.catalogMissing) {
      return {
        ok: false,
        error: 'Solo los grupos presentes en el catálogo pueden cambiar su vigencia.',
      };
    }

    if (existing.activa === active) {
      return { ok: true, data: group };
    }

    if (!active && group.activeEnrollments.length > 0) {
      return {
        ok: false,
        error: `No puedes desactivar el grupo ${group.codigo} porque tiene ${group.activeEnrollments.length} inscripción(es) vigente(s).`,
      };
    }

    dbRepository.saveActivity({ ...existing, activa: active });
    this.addAudit(
      auth.nombre,
      'COORD_ESTADO_GRUPO',
      `Grupo ${group.codigo} marcado como ${active ? 'VIGENTE' : 'INACTIVO'}.`
    );

    const refreshed = this.buildGroups().find((g) => g.groupId === groupId)!;
    return { ok: true, data: refreshed };
  }

  public assignTeacher(
    groupId: string,
    teacherId: string
  ): CoordinationResult<CoordinationGroup> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const groups = this.buildGroups();
    const group = groups.find((g) => g.groupId === groupId);
    if (!group) {
      return { ok: false, error: 'El grupo seleccionado no existe.' };
    }

    const teacher = dbRepository.getTeacherById(teacherId);
    if (!teacher) {
      return { ok: false, error: 'El docente seleccionado no existe.' };
    }
    if (!teacher.activo) {
      return {
        ok: false,
        error: `No es posible asignar a ${teacher.nombreCompleto} porque su expediente está inactivo.`,
      };
    }
    if (!teacher.idiomas.includes(group.idioma as LanguageCategory)) {
      return {
        ok: false,
        error: `Incompatibilidad académica: el docente no imparte ${group.idioma}.`,
      };
    }
    if (group.teacherId === teacher.id) {
      return { ok: false, error: 'El docente ya está asignado a este grupo.' };
    }

    const beforeSlots = this.slotsFrom(groups);
    const beforeConflicts = detectScheduleConflicts(beforeSlots);
    const simulatedSlots = beforeSlots.map((slot) =>
      slot.groupId === groupId
        ? { ...slot, teacherId: teacher.id, teacherName: teacher.nombreCompleto }
        : slot
    );
    const afterConflicts = detectScheduleConflicts(simulatedSlots);
    const newConflicts = findNewConflictsForGroup(
      beforeConflicts,
      afterConflicts,
      groupId
    );
    if (newConflicts.length > 0) {
      return {
        ok: false,
        error: `La asignación con ${teacher.nombreCompleto} genera ${newConflicts.length} empalme(s) de horario docente.`,
        conflicts: newConflicts,
      };
    }

    const previousTeacherId = group.teacherId;
    const previousTeacherName = group.teacherName;

    if (!group.catalogMissing && group.course) {
      dbRepository.saveActivity({
        ...group.course,
        profesorId: teacher.id,
        profesorNombre: teacher.nombreCompleto,
      });
    }

    const nowTs = Date.now();
    for (const enr of group.activeEnrollments) {
      dbRepository.saveEnrollment({
        ...enr,
        profesorId: teacher.id,
        profesorNombre: teacher.nombreCompleto,
      });
      if (enr.alumnoBoleta) {
        this.pushStudentNotification(
          enr.alumnoBoleta,
          `notif-coord-doc-${enr.id}-${nowTs}`,
          `Actualización de docente — ${group.codigo}`,
          `Coordinación asignó a ${teacher.nombreCompleto} como docente titular de ${group.nombre}.`,
          `Puedes consultar el cambio en la sección Mis cursos y Mis horarios.`,
          enr.folio
        );
      }
    }

    const isReassignment = Boolean(previousTeacherId);
    this.pushTeacherNotification(
      teacher.id,
      `tnotif-coord-${groupId}-${teacher.id}-${nowTs}`,
      isReassignment ? 'REASIGNACION' : 'ASIGNACION',
      isReassignment
        ? `Grupo reasignado: ${group.codigo}`
        : `Grupo asignado: ${group.codigo}`,
      `${group.nombre} (${group.horarioTexto} · ${group.salon}) con ${group.activeEnrollments.length} alumno(s) activo(s).`,
      groupId
    );

    if (previousTeacherId && previousTeacherId !== teacher.id) {
      this.pushTeacherNotification(
        previousTeacherId,
        `tnotif-coord-reasig-${groupId}-${previousTeacherId}-${nowTs}`,
        'REASIGNACION',
        `Grupo reasignado: ${group.codigo}`,
        `El grupo ${group.nombre} fue reasignado por Coordinación a ${teacher.nombreCompleto}. Los registros históricos se conservan íntegros.`,
        groupId
      );
    }

    this.addCoordNotification(auth.coordinatorId, {
      tipo: isReassignment ? 'REASIGNACION' : 'ASIGNACION',
      titulo: isReassignment
        ? `Reasignación docente en ${group.codigo}`
        : `Asignación docente en ${group.codigo}`,
      detalle: isReassignment
        ? `${group.nombre}: ${previousTeacherName} → ${teacher.nombreCompleto}.`
        : `${group.nombre} asignado a ${teacher.nombreCompleto}.`,
      relatedGroupId: groupId,
      relatedTeacherId: teacher.id,
    });

    this.addAudit(
      auth.nombre,
      isReassignment ? 'COORD_REASIGNACION_DOCENTE' : 'COORD_ASIGNACION_DOCENTE',
      `${group.codigo} (${groupId}) asignado a ${teacher.nombreCompleto} (${teacher.id}).`
    );

    const refreshed = this.buildGroups().find((g) => g.groupId === groupId)!;
    return { ok: true, data: refreshed };
  }

  public updateGroupSchedule(
    groupId: string,
    input: {
      dias: string[];
      horaInicio: string;
      horaFin: string;
      salon: string;
    }
  ): CoordinationResult<{
    group: CoordinationGroup;
    remainingConflicts: ScheduleConflict[];
  }> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const groups = this.buildGroups();
    const group = groups.find((g) => g.groupId === groupId);
    if (!group) {
      return { ok: false, error: 'El grupo seleccionado no existe.' };
    }

    const daysCheck = validateDaysList(input.dias);
    if (!daysCheck.ok) return daysCheck;

    const cleanIni = (input.horaInicio || '').trim();
    const cleanFin = (input.horaFin || '').trim();
    const intervalCheck = validateTimeInterval(cleanIni, cleanFin);
    if (!intervalCheck.ok) return intervalCheck;

    const cleanSalon = (input.salon || '').trim();
    if (cleanSalon.length < 3 || cleanSalon.length > 120) {
      return {
        ok: false,
        error: 'El salón o espacio debe tener entre 3 y 120 caracteres.',
      };
    }

    const beforeSlots = this.slotsFrom(groups);
    const beforeConflicts = detectScheduleConflicts(beforeSlots);
    const simulatedSlots = beforeSlots.map((slot) =>
      slot.groupId === groupId
        ? {
            ...slot,
            dias: daysCheck.days,
            horaInicio: cleanIni,
            horaFin: cleanFin,
            salon: cleanSalon,
          }
        : slot
    );
    const afterConflicts = detectScheduleConflicts(simulatedSlots);
    const newConflicts = findNewConflictsForGroup(
      beforeConflicts,
      afterConflicts,
      groupId
    );
    if (newConflicts.length > 0) {
      return {
        ok: false,
        error: `La nueva programación genera ${newConflicts.length} empalme(s) nuevo(s) de docente o salón.`,
        conflicts: newConflicts,
      };
    }

    if (!group.catalogMissing && group.course) {
      dbRepository.saveActivity({
        ...group.course,
        dias: daysCheck.days,
        horaInicio: cleanIni,
        horaFin: cleanFin,
        salonOEspacio: cleanSalon,
      });
    }

    const nextHorarioTexto = buildHorarioTexto(daysCheck.days, cleanIni, cleanFin);
    const nowTs = Date.now();
    for (const enr of group.activeEnrollments) {
      dbRepository.saveEnrollment({
        ...enr,
        horarioTexto: nextHorarioTexto,
        salon: cleanSalon,
      });
      if (enr.alumnoBoleta) {
        this.pushStudentNotification(
          enr.alumnoBoleta,
          `notif-coord-hor-${enr.id}-${nowTs}`,
          `Cambio de horario o salón — ${group.codigo}`,
          `Tu grupo ${group.nombre} ahora sesiona ${nextHorarioTexto} en ${cleanSalon}.`,
          `Revisa la actualización en la sección Mis horarios y Mis cursos.`,
          enr.folio
        );
      }
    }

    if (group.teacherId) {
      this.pushTeacherNotification(
        group.teacherId,
        `tnotif-coord-hor-${groupId}-${nowTs}`,
        'HORARIO',
        `Cambio de horario/salón en ${group.codigo}`,
        `Coordinación actualizó ${group.nombre}: ${nextHorarioTexto} · ${cleanSalon}.`,
        groupId
      );
    }

    this.addCoordNotification(auth.coordinatorId, {
      tipo: 'HORARIO',
      titulo: `Horario actualizado: ${group.codigo}`,
      detalle: `${nextHorarioTexto} en ${cleanSalon}.`,
      relatedGroupId: groupId,
      relatedTeacherId: group.teacherId || undefined,
    });

    this.addAudit(
      auth.nombre,
      'COORD_CAMBIO_HORARIO',
      `Actualización de horario/salón de ${group.codigo} (${groupId}): ${nextHorarioTexto} · ${cleanSalon}.`
    );

    const refreshedGroups = this.buildGroups();
    const refreshed = refreshedGroups.find((g) => g.groupId === groupId)!;
    const remainingConflicts = detectScheduleConflicts(
      this.slotsFrom(refreshedGroups)
    ).filter((c) => c.groupA.groupId === groupId || c.groupB.groupId === groupId);

    return { ok: true, data: { group: refreshed, remainingConflicts } };
  }

  public getSchedule(filters?: {
    teacherId?: string;
    idioma?: string;
    modalidad?: string;
    salon?: string;
  }): CoordinationResult<{
    groups: CoordinationGroup[];
    conflicts: ScheduleConflict[];
  }> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const allGroups = this.buildGroups().filter((g) => g.activa);
    const conflicts = detectScheduleConflicts(this.slotsFrom(allGroups));

    const teacherFilter =
      filters?.teacherId && filters.teacherId !== 'TODOS' ? filters.teacherId : '';
    const idiomaFilter = filters?.idioma && filters.idioma !== 'TODOS' ? filters.idioma : '';
    const modFilter =
      filters?.modalidad && filters.modalidad !== 'TODAS' ? filters.modalidad : '';
    const roomFilter = normalizeRoom(filters?.salon || '');

    const filtered = allGroups.filter((g) => {
      if (teacherFilter && g.teacherId !== teacherFilter) return false;
      if (idiomaFilter && g.idioma !== idiomaFilter) return false;
      if (modFilter && g.modalidad !== modFilter) return false;
      if (roomFilter && !normalizeRoom(g.salon).includes(roomFilter)) return false;
      return true;
    });

    return { ok: true, data: { groups: filtered, conflicts } };
  }

  public getConflicts(): CoordinationResult<ScheduleConflict[]> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const groups = this.buildGroups();
    return { ok: true, data: detectScheduleConflicts(this.slotsFrom(groups)) };
  }

  public getEnrolledStudents(filters?: {
    groupId?: string;
    idioma?: string;
    nivel?: string;
    teacherId?: string;
    periodo?: string;
    estado?: 'TODOS' | EnrollmentStatus;
  }): CoordinationResult<CoordinationEnrolledStudentRow[]> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const groups = this.buildGroups();
    const teachersById = new Map(dbRepository.getTeachers().map((t) => [t.id, t]));
    const rows: CoordinationEnrolledStudentRow[] = [];

    for (const g of groups) {
      if (filters?.groupId && filters.groupId !== 'TODOS' && g.groupId !== filters.groupId) {
        continue;
      }
      if (filters?.idioma && filters.idioma !== 'TODOS' && g.idioma !== filters.idioma) {
        continue;
      }
      if (
        filters?.nivel &&
        filters.nivel !== 'TODOS' &&
        !normalizeSearchText(g.nivel).includes(normalizeSearchText(filters.nivel))
      ) {
        continue;
      }
      if (
        filters?.periodo &&
        filters.periodo !== 'TODOS' &&
        g.periodo !== filters.periodo
      ) {
        continue;
      }

      const candidateEnrollments =
        filters?.estado === 'CANCELADO'
          ? dbRepository
              .getEnrollments()
              .filter(
                (e) =>
                  e.estado === 'CANCELADO' &&
                  (g.catalogMissing
                    ? `orphan:${e.actividadId}:${e.grupo || 'GENERAL'}` === g.groupId
                    : e.actividadId === g.groupId)
              )
          : g.enrollments;

      const groupAttendance = teacherPortalRepository.getAttendance({ groupId: g.groupId });

      for (const enr of candidateEnrollments) {
        if (filters?.estado && filters.estado !== 'TODOS' && enr.estado !== filters.estado) {
          continue;
        }
        const enrTeacherId = enr.profesorId || g.teacherId;
        if (
          filters?.teacherId &&
          filters.teacherId !== 'TODOS' &&
          enrTeacherId !== filters.teacherId
        ) {
          continue;
        }
        const tObj = enrTeacherId ? teachersById.get(enrTeacherId) : undefined;
        const att = resolveEnrollmentAttendance(
          enr,
          groupAttendance.filter((r) => r.enrollmentId === enr.id)
        );
        rows.push({
          enrollmentId: enr.id,
          folio: enr.folio,
          alumnoNombre: enr.alumnoNombre,
          alumnoBoleta: enr.alumnoBoleta,
          grupoCodigo: g.codigo,
          groupId: g.groupId,
          idioma: g.idioma,
          nivel: g.nivel,
          teacherId: enrTeacherId,
          teacherName: tObj ? tObj.nombreCompleto : enr.profesorNombre || g.teacherName,
          periodo: g.periodo,
          estado: enr.estado,
          porcentajeAsistencia: att.porcentaje,
          asistenciaDisplay: att.displayLabel,
          asistenciaSource: att.source,
          sesionesRegistradas: att.sesionesRegistradas,
        });
      }
    }

    return { ok: true, data: rows };
  }

  public getAttendanceSupervision(filters?: {
    groupId?: string;
    idioma?: string;
    teacherId?: string;
  }): CoordinationResult<AttendanceSupervisionData> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const groups = this.buildGroups().filter((g) => {
      if (filters?.groupId && filters.groupId !== 'TODOS' && g.groupId !== filters.groupId) {
        return false;
      }
      if (filters?.idioma && filters.idioma !== 'TODOS' && g.idioma !== filters.idioma) {
        return false;
      }
      if (
        filters?.teacherId &&
        filters.teacherId !== 'TODOS' &&
        g.teacherId !== filters.teacherId
      ) {
        return false;
      }
      return true;
    });

    const supervised: GroupAttendanceSupervision[] = [];
    const groupsWithoutSessions: CoordinationGroup[] = [];
    let eligibleCount = 0;
    let eligibleWithSessions = 0;
    const allEligibleRecords: ReturnType<typeof teacherPortalRepository.getAttendance> = [];

    for (const g of groups) {
      const groupRecords = teacherPortalRepository.getAttendance({ groupId: g.groupId });
      const distinctDates = new Set(groupRecords.map((r) => r.fecha));
      const groupStats = computeAttendanceStats(groupRecords);
      const isEligible = isEligibleForAttendanceCapture({
        activa: g.activa,
        activeEnrollmentsCount: g.activeEnrollments.length,
      });

      if (isEligible) {
        eligibleCount += 1;
        if (distinctDates.size > 0) {
          eligibleWithSessions += 1;
          allEligibleRecords.push(...groupRecords);
        } else {
          groupsWithoutSessions.push(g);
        }
      }

      const students = g.enrollments.map((enr) => {
        const recs = groupRecords.filter((r) => r.enrollmentId === enr.id);
        return {
          enrollmentId: enr.id,
          alumnoNombre: enr.alumnoNombre,
          alumnoBoleta: enr.alumnoBoleta,
          stats: computeAttendanceStats(recs),
          attendance: resolveEnrollmentAttendance(enr, recs),
        };
      });

      supervised.push({
        group: g,
        sessions: distinctDates.size,
        asistencias: groupStats.asistencias,
        retardos: groupStats.retardos,
        faltas: groupStats.faltas,
        groupPct:
          groupStats.porcentaje !== null
            ? Math.round(groupStats.porcentaje * 10) / 10
            : null,
        students,
      });
    }

    const coverage = computeAttendanceCoverage(eligibleWithSessions, eligibleCount);
    const asistenciaRegistradaPct =
      allEligibleRecords.length > 0
        ? Math.round((computeAttendanceStats(allEligibleRecords).porcentaje ?? 0) * 10) / 10
        : null;

    return {
      ok: true,
      data: {
        summary: {
          asistenciaRegistradaPct,
          totalRegistrosValidos: allEligibleRecords.length,
          gruposConAsistencia: coverage.groupsWithSessions,
          gruposElegibles: coverage.eligibleGroups,
          coberturaCapturaPct: coverage.coveragePct,
        },
        groups: supervised,
        groupsWithoutSessions,
      },
    };
  }

  public getEvaluationSupervision(filters?: {
    groupId?: string;
    idioma?: string;
    teacherId?: string;
    status?: 'TODOS' | EvaluationStatus;
  }): CoordinationResult<EvaluationSupervisionData> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const schema = CELEX_DEFAULT_EVALUATION_SCHEMA;
    const totals: Record<EvaluationStatus, number> = {
      PENDIENTE: 0,
      BORRADOR: 0,
      PARCIAL: 0,
      COMPLETA: 0,
      HISTORICA: 0,
    };

    const groups = this.buildGroups().filter((g) => {
      if (filters?.groupId && filters.groupId !== 'TODOS' && g.groupId !== filters.groupId) {
        return false;
      }
      if (filters?.idioma && filters.idioma !== 'TODOS' && g.idioma !== filters.idioma) {
        return false;
      }
      if (
        filters?.teacherId &&
        filters.teacherId !== 'TODOS' &&
        g.teacherId !== filters.teacherId
      ) {
        return false;
      }
      return true;
    });

    const supervisedGroups: GroupEvaluationSupervision[] = [];
    let hasHistoricalRecords = false;
    for (const g of groups) {
      const studentRows: StudentEvaluationSupervisionRow[] = [];
      for (const enr of g.enrollments) {
        const flags = resolveEnrollmentEvaluationFlags(enr, schema);
        const status = classifyEvaluationStatus(flags);
        if (flags.legacyOnly) {
          hasHistoricalRecords = true;
        }
        totals[status] += 1;
        if (filters?.status && filters.status !== 'TODOS' && status !== filters.status) {
          continue;
        }
        const schemaLabel = flags.legacyOnly
          ? 'Histórica (criterio anterior)'
          : enr.evaluacion?.schemaId
          ? `${enr.evaluacion.schemaId}${enr.evaluacion.schemaVersion ? ` v${enr.evaluacion.schemaVersion}` : ''}`
          : `${schema.id} v${schema.version}`;

        studentRows.push({
          enrollmentId: enr.id,
          folio: enr.folio,
          alumnoNombre: enr.alumnoNombre,
          alumnoBoleta: enr.alumnoBoleta,
          estadoInscripcion: enr.estado,
          mtTotal: flags.mtTotal,
          fnTotal: flags.fnTotal,
          finalScore: flags.finalScore,
          finalScoreText:
            flags.finalScore !== null ? formatExactScore(flags.finalScore) : '—',
          accredited: flags.accredited,
          mtPublished: flags.mtPublished,
          fnPublished: flags.fnPublished,
          status,
          isHistorical: flags.legacyOnly,
          schemaLabel,
          historicalNote: flags.legacyOnly ? HISTORICAL_EVALUATION_NOTICE : undefined,
        });
      }
      if (studentRows.length > 0 || !filters?.status || filters.status === 'TODOS') {
        supervisedGroups.push({ group: g, students: studentRows });
      }
    }

    return {
      ok: true,
      data: {
        schemaId: schema.id,
        schemaVersion: schema.version,
        passingScore: schema.passingScore,
        schema,
        hasHistoricalRecords,
        historicalNotice: HISTORICAL_EVALUATION_NOTICE,
        totals,
        groups: supervisedGroups,
      },
    };
  }

  public getReports(filters?: {
    periodo?: string;
    idioma?: string;
  }): CoordinationResult<CoordinationReportsData> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const periodoFilter =
      filters?.periodo && filters.periodo !== 'TODOS' ? filters.periodo : '';
    const idiomaFilter = filters?.idioma && filters.idioma !== 'TODOS' ? filters.idioma : '';

    const allGroups = this.buildGroups();
    const groups = allGroups.filter((g) => {
      if (periodoFilter && g.periodo !== periodoFilter) return false;
      if (idiomaFilter && g.idioma !== idiomaFilter) return false;
      return true;
    });

    const teachers = dbRepository.getTeachers();
    const conflicts = detectScheduleConflicts(this.slotsFrom(groups));

    const catalogLanguageNames = academicCatalogReader.getLanguages().map((l) => l.nombre);
    const langTargetList = idiomaFilter
      ? catalogLanguageNames.filter((l) => l === idiomaFilter)
      : catalogLanguageNames;
    const byLanguage = langTargetList
      .map((idioma) => {
        const matching = groups.filter((g) => g.idioma === idioma);
        return {
          idioma,
          grupos: matching.length,
          inscripcionesActivas: matching.reduce(
            (acc, g) => acc + g.activeEnrollments.length,
            0
          ),
        };
      })
      .filter((row) => row.grupos > 0 || row.inscripcionesActivas > 0);

    const teacherLoad = teachers
      .filter((t) => !idiomaFilter || t.idiomas.includes(idiomaFilter as LanguageCategory))
      .map((t) => {
        const tGroups = groups.filter((g) => g.activa && g.teacherId === t.id);
        const horasSemana =
          Math.round(
            tGroups.reduce((acc, g) => acc + computeGroupWeeklyHours(g), 0) * 10
          ) / 10;
        const alumnos = tGroups.reduce(
          (acc, g) => acc + g.activeEnrollments.length,
          0
        );
        return {
          teacherId: t.id,
          nombre: t.nombreCompleto,
          activo: t.activo,
          grupos: tGroups.length,
          horasSemana,
          alumnos,
        };
      });

    const occupancy = groups.map((g) => ({
      groupId: g.groupId,
      codigo: g.codigo,
      nombre: g.nombre,
      idioma: g.idioma,
      cupoMaximo: g.cupoMaximo,
      ocupacion: g.effectiveOccupancy,
      pct:
        g.cupoMaximo !== null && g.cupoMaximo > 0
          ? Math.round((g.effectiveOccupancy / g.cupoMaximo) * 1000) / 10
          : null,
    }));

    let reportEligibleCount = 0;
    let reportEligibleWithSessions = 0;
    const reportEligibleRecords: ReturnType<typeof teacherPortalRepository.getAttendance> = [];

    const attendance = groups.map((g) => {
      const recs = teacherPortalRepository.getAttendance({ groupId: g.groupId });
      const sesiones = new Set(recs.map((r) => r.fecha)).size;
      const pct =
        recs.length > 0
          ? Math.round((computeAttendanceStats(recs).porcentaje ?? 0) * 10) / 10
          : null;
      const isEligible = isEligibleForAttendanceCapture({
        activa: g.activa,
        activeEnrollmentsCount: g.activeEnrollments.length,
      });
      if (isEligible) {
        reportEligibleCount += 1;
        if (sesiones > 0) {
          reportEligibleWithSessions += 1;
          reportEligibleRecords.push(...recs);
        }
      }
      return {
        groupId: g.groupId,
        codigo: g.codigo,
        nombre: g.nombre,
        idioma: g.idioma,
        sesiones,
        pct,
        asistenciaDisplay: pct !== null ? formatAttendancePercentage(pct) : 'Sin registro',
      };
    });

    const reportCoverage = computeAttendanceCoverage(
      reportEligibleWithSessions,
      reportEligibleCount
    );
    const reportAsistenciaRegistradaPct =
      reportEligibleRecords.length > 0
        ? Math.round((computeAttendanceStats(reportEligibleRecords).porcentaje ?? 0) * 10) / 10
        : null;

    const evaluations = groups.map((g) => {
      let pendientes = 0;
      let publicadas = 0;
      let borradores = 0;
      for (const enr of g.enrollments) {
        const flags = resolveEnrollmentEvaluationFlags(enr);
        if (flags.mtPublished) publicadas += 1;
        else if (g.activa) pendientes += 1;
        if (flags.fnPublished) publicadas += 1;
        else if (g.activa) pendientes += 1;
        if (flags.hasAnyDraftScore) borradores += 1;
      }
      return {
        groupId: g.groupId,
        codigo: g.codigo,
        nombre: g.nombre,
        idioma: g.idioma,
        pendientes,
        publicadas,
        borradores,
      };
    });

    let acreditados = 0;
    let noAcreditados = 0;
    let enCurso = 0;
    const scoreValues: number[] = [];

    for (const g of groups) {
      for (const enr of g.enrollments) {
        const flags = resolveEnrollmentEvaluationFlags(enr);
        const status = classifyEvaluationStatus(flags);
        if (
          (status === 'COMPLETA' || status === 'HISTORICA') &&
          flags.finalScore !== null
        ) {
          scoreValues.push(flags.finalScore);
          if (flags.accredited) acreditados += 1;
          else noAcreditados += 1;
        } else {
          enCurso += 1;
        }
      }
    }

    const promedio =
      scoreValues.length > 0
        ? Math.round(
            (scoreValues.reduce((a, b) => a + b, 0) / scoreValues.length) * 100
          ) / 100
        : null;

    return {
      ok: true,
      data: {
        byLanguage,
        teacherLoad,
        occupancy,
        attendanceSummary: {
          asistenciaRegistradaPct: reportAsistenciaRegistradaPct,
          totalRegistrosValidos: reportEligibleRecords.length,
          gruposConAsistencia: reportCoverage.groupsWithSessions,
          gruposElegibles: reportCoverage.eligibleGroups,
          coberturaCapturaPct: reportCoverage.coveragePct,
        },
        attendance,
        evaluations,
        accreditation: {
          acreditados,
          noAcreditados,
          enCurso,
          promedio,
        },
        conflicts,
      },
    };
  }

  public exportReportCsv(
    reportId: CoordinationReportId,
    filters?: { periodo?: string; idioma?: string }
  ): CoordinationResult<string> {
    const reportsRes = this.getReports(filters);
    if (!reportsRes.ok) return reportsRes;
    const data = reportsRes.data;

    switch (reportId) {
      case 'idiomas':
        return {
          ok: true,
          data: toCsv(
            ['Idioma', 'Grupos', 'Inscripciones activas'],
            data.byLanguage.map((r) => [r.idioma, r.grupos, r.inscripcionesActivas])
          ),
        };
      case 'carga':
        return {
          ok: true,
          data: toCsv(
            ['ID Docente', 'Docente', 'Estado', 'Grupos vigentes', 'Horas semanales', 'Alumnos activos'],
            data.teacherLoad.map((r) => [
              r.teacherId,
              r.nombre,
              r.activo ? 'Activo' : 'Inactivo',
              r.grupos,
              r.horasSemana,
              r.alumnos,
            ])
          ),
        };
      case 'ocupacion':
        return {
          ok: true,
          data: toCsv(
            ['Código', 'Grupo', 'Idioma', 'Ocupación', 'Cupo máximo', 'Porcentaje (%)'],
            data.occupancy.map((r) => [
              r.codigo,
              r.nombre,
              r.idioma,
              r.ocupacion,
              r.cupoMaximo,
              r.pct,
            ])
          ),
        };
      case 'asistencia':
        return {
          ok: true,
          data: toCsv(
            ['ID Grupo', 'Código', 'Idioma', 'Grupo', 'Sesiones registradas', 'Asistencia registrada'],
            data.attendance.map((r) => [
              r.groupId,
              r.codigo,
              r.idioma,
              r.nombre,
              r.sesiones,
              r.asistenciaDisplay,
            ])
          ),
        };
      case 'evaluaciones':
        return {
          ok: true,
          data: toCsv(
            ['Código', 'Grupo', 'Bloques pendientes', 'Bloques publicados', 'Borradores'],
            data.evaluations.map((r) => [
              r.codigo,
              r.nombre,
              r.pendientes,
              r.publicadas,
              r.borradores,
            ])
          ),
        };
      case 'accreditacion':
        return {
          ok: true,
          data: toCsv(
            ['Acreditados', 'No acreditados', 'En curso / pendientes', 'Promedio académico'],
            [
              [
                data.accreditation.acreditados,
                data.accreditation.noAcreditados,
                data.accreditation.enCurso,
                data.accreditation.promedio,
              ],
            ]
          ),
        };
      case 'empalmes':
        return {
          ok: true,
          data: toCsv(
            ['Tipo', 'Día', 'Grupo A', 'Horario A', 'Grupo B', 'Horario B', 'Detalle'],
            data.conflicts.map((c) => [
              c.tipo,
              c.dia,
              `${c.groupA.codigo} - ${c.groupA.nombre}`,
              c.groupA.horario,
              `${c.groupB.codigo} - ${c.groupB.nombre}`,
              c.groupB.horario,
              c.teacherName || c.salon || '',
            ])
          ),
        };
    }
  }

  public getNotifications(): CoordinationResult<{
    notifications: CoordinationNotification[];
    unreadCount: number;
  }> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const groups = this.buildGroups();
    for (const g of groups) {
      for (const enr of g.enrollments) {
        const ev = enr.evaluacion;
        if (!ev) continue;
        if (ev.mtPublishedAt) {
          coordinationRepository.addNotificationIfAbsent(auth.coordinatorId, {
            id: `cnotif-pub-${enr.id}-MT`,
            coordinatorId: auth.coordinatorId,
            tipo: 'PUBLICACION',
            titulo: `Evaluación MT publicada (${g.codigo})`,
            detalle: `${enr.alumnoNombre} (${enr.folio}) — ${ev.docenteNombre || g.teacherName}.`,
            createdAt: ev.mtPublishedAt,
            isRead: false,
            relatedGroupId: g.groupId,
            relatedTeacherId: g.teacherId || undefined,
          });
        }
        if (ev.fnPublishedAt) {
          coordinationRepository.addNotificationIfAbsent(auth.coordinatorId, {
            id: `cnotif-pub-${enr.id}-FN`,
            coordinatorId: auth.coordinatorId,
            tipo: 'PUBLICACION',
            titulo: `Evaluación FN publicada (${g.codigo})`,
            detalle: `${enr.alumnoNombre} (${enr.folio}) — ${ev.docenteNombre || g.teacherName}.`,
            createdAt: ev.fnPublishedAt,
            isRead: false,
            relatedGroupId: g.groupId,
            relatedTeacherId: g.teacherId || undefined,
          });
        }
      }
    }

    const conflicts = detectScheduleConflicts(this.slotsFrom(groups));
    for (const c of conflicts) {
      coordinationRepository.addNotificationIfAbsent(auth.coordinatorId, {
        id: `cnotif-conf-${c.key}`,
        coordinatorId: auth.coordinatorId,
        tipo: 'CONFLICTO',
        titulo:
          c.tipo === 'DOCENTE'
            ? `Empalme docente detectado (${c.dia})`
            : `Empalme de salón detectado (${c.dia})`,
        detalle: `${c.groupA.codigo} (${c.groupA.horario}) vs ${c.groupB.codigo} (${c.groupB.horario})${
          c.teacherName ? ` · ${c.teacherName}` : c.salon ? ` · ${c.salon}` : ''
        }.`,
        createdAt: parseDmyToIso('10/02/2026'),
        isRead: false,
        relatedGroupId: c.groupA.groupId,
        relatedTeacherId: c.teacherId,
      });
    }

    const notifications = coordinationRepository.getNotifications(auth.coordinatorId);
    const unreadCount = notifications.filter((n) => !n.isRead).length;
    return { ok: true, data: { notifications, unreadCount } };
  }

  public markNotificationRead(id: string): CoordinationResult<CoordinationNotification[]> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const current = coordinationRepository.getNotifications(auth.coordinatorId);
    const updated = current.map((n) => (n.id === id ? { ...n, isRead: true } : n));
    const saved = coordinationRepository.saveNotifications(auth.coordinatorId, updated);
    return { ok: true, data: saved };
  }

  public markAllNotificationsRead(): CoordinationResult<number> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const current = coordinationRepository.getNotifications(auth.coordinatorId);
    let marked = 0;
    const updated = current.map((n) => {
      if (!n.isRead) {
        marked += 1;
        return { ...n, isRead: true };
      }
      return n;
    });
    coordinationRepository.saveNotifications(auth.coordinatorId, updated);
    return { ok: true, data: marked };
  }

  public getFaqs(): CoordinationResult<CoordinationFaqItem[]> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    return {
      ok: true,
      data: [
        {
          id: 'coord-faq-01',
          category: 'Docentes y grupos',
          question: '¿El alta de un docente en Coordinación crea una cuenta real de autenticación?',
          answer:
            'No. En modo DEMO_ISOLATED el registro administrativo/académico únicamente crea el expediente docente para asignación de grupos y carga horaria. No genera cuentas reales de autenticación ni altera políticas de acceso.',
        },
        {
          id: 'coord-faq-02',
          category: 'Docentes y grupos',
          question: '¿Cómo se inactiva a un docente sin perder su historial?',
          answer:
            'Primero reasigna todos sus grupos vigentes desde Asignación docente. Una vez sin grupos activos, puedes inactivarlo; sus registros históricos (inscripciones acreditadas, evaluaciones y asistencias previas) permanecen intactos.',
        },
        {
          id: 'coord-faq-03',
          category: 'Cupos y grupos',
          question: '¿Por qué no puedo reducir el cupo o eliminar un grupo?',
          answer:
            'Para preservar la integridad escolar, el sistema impide reducir el cupo máximo por debajo de las inscripciones vigentes y no elimina grupos con historial asociado. Los grupos fuera de catálogo también se conservan visibles.',
        },
        {
          id: 'coord-faq-04',
          category: 'Horarios y empalmes',
          question: '¿El detector modifica automáticamente los horarios con empalme?',
          answer:
            'No. Los empalmes detectados (docente simultáneo o salón simultáneo en días y periodos traslapados) se muestran para revisión y solo se resuelven mediante cambios autorizados de horario, salón o docente.',
        },
        {
          id: 'coord-faq-05',
          category: 'Horarios y empalmes',
          question: '¿Los bloques consecutivos generan conflicto de horario?',
          answer:
            'No. Si un grupo termina exactamente a la misma hora en que inicia otro (por ejemplo 08:00–10:00 y 10:00–12:00), no existe superposición y se consideran válidos.',
        },
        {
          id: 'coord-faq-06',
          category: 'Supervisión académica',
          question: '¿Coordinación puede modificar evaluaciones publicadas o listas de asistencia?',
          answer:
            'No en esta fase. La captura y publicación de MT/FN y el pase de lista son responsabilidad exclusiva del docente titular bajo el esquema CELEX_EVAL_2026_V1 (ponderación 50% MT / 50% FN, mínimo aprobatorio 80).',
        },
        {
          id: 'coord-faq-07',
          category: 'Reportes',
          question: '¿Qué incluye la exportación CSV local?',
          answer:
            'Genera archivos CSV UTF-8 con BOM compatibles con hojas de cálculo directamente desde los datos locales vigentes, sin conexión externa y con protección contra inyección de fórmulas.',
        },
        {
          id: 'coord-faq-08',
          category: 'Alcance del módulo',
          question: '¿Dónde se validan comprobantes bancarios o tickets estudiantiles?',
          answer:
            'La validación documental/pagos corresponde al Portal Administrativo de Ventanilla y la gestión de tickets queda fuera del alcance de esta fase del Portal de Coordinación.',
        },
      ],
    };
  }

  public getInstitutionalContact(): CoordinationResult<InstitutionalContactDisplay> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const raw = supportService.getInstitutionalContact();
    return {
      ok: true,
      data: {
        ...raw,
        correoOficialDisplay: formatInstitutionalChannelValue(raw.correoOficial),
        telefonoOficialDisplay: formatInstitutionalChannelValue(raw.telefonoOficial),
        horarioAtencionDisplay: formatInstitutionalChannelValue(raw.horarioAtencion),
        ubicacionVentanillaDisplay: formatInstitutionalChannelValue(raw.ubicacionVentanilla),
      },
    };
  }

  // =========================================================================
  // E-R2-MVP: CATÁLOGO DINÁMICO DE IDIOMAS (SOLO COORDINACIÓN)
  // =========================================================================

  public listLanguages(filters?: {
    search?: string;
    estado?: 'TODOS' | 'ACTIVO' | 'INACTIVO';
  }): CoordinationResult<
    Array<{
      language: AcademicLanguage;
      groupsCount: number;
      activeGroupsCount: number;
      teachersCount: number;
      enrollmentsCount: number;
      activeEnrollmentsCount: number;
      requestsCount: number;
      activeRequestsCount: number;
    }>
  > {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const allLanguages = languageCatalogRepository.getAll();
    const activities = dbRepository.getActivities();
    const teachers = dbRepository.getTeachers();
    const enrollments = dbRepository.getEnrollments();
    const requests = dbRepository.getRequests();
    const activeEnrollmentStatuses = new Set<EnrollmentStatus>(['INSCRITO', 'EN_CURSO']);
    const activeRequestStatuses = new Set([
      'REGISTRADA',
      'EN_REVISION',
      'REQUIERE_CORRECCION',
      'APROBADA',
    ]);

    const q = normalizeSearchText(filters?.search || '');
    const estado = filters?.estado || 'TODOS';

    const rows = allLanguages
      .filter((lang) => {
        if (estado === 'ACTIVO' && !lang.activo) return false;
        if (estado === 'INACTIVO' && lang.activo) return false;
        if (q) {
          const hay = [lang.nombre, lang.codigo, lang.descripcion || '', lang.id].map(
            normalizeSearchText
          );
          if (!hay.some((h) => h.includes(q))) return false;
        }
        return true;
      })
      .map((lang) => {
        const key = normalizeLanguageNameKey(lang.nombre);
        const matchingGroups = activities.filter(
          (a) => normalizeLanguageNameKey(a.idioma) === key
        );
        const activeGroupsCount = matchingGroups.filter((a) => a.activa).length;
        const teachersCount = teachers.filter((t) =>
          t.idiomas.some((i) => normalizeLanguageNameKey(i) === key)
        ).length;
        const matchingEnrollments = enrollments.filter(
          (e) => normalizeLanguageNameKey(e.idioma) === key
        );
        const activeEnrollmentsCount = matchingEnrollments.filter((e) =>
          activeEnrollmentStatuses.has(e.estado)
        ).length;
        const matchingRequests = requests.filter(
          (r) => normalizeLanguageNameKey(r.idioma) === key
        );
        const activeRequestsCount = matchingRequests.filter((r) =>
          activeRequestStatuses.has(r.estado)
        ).length;
        return {
          language: lang,
          groupsCount: matchingGroups.length,
          activeGroupsCount,
          teachersCount,
          enrollmentsCount: matchingEnrollments.length,
          activeEnrollmentsCount,
          requestsCount: matchingRequests.length,
          activeRequestsCount,
        };
      });

    return { ok: true, data: rows };
  }

  public createLanguage(input: LanguageFormInput): CoordinationResult<AcademicLanguage> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const existing = languageCatalogRepository.getAll();
    const valid = validateLanguageCreateInput(input, existing);
    if (!valid.ok) return valid;

    const nowIso = toCanonicalIsoTimestamp();
    const baseId = `lang-${valid.data.codigo.toLowerCase()}`;
    const id = existing.some((l) => l.id === baseId)
      ? `${baseId}-${Date.now().toString(36)}`
      : baseId;

    const newLanguage: AcademicLanguage = {
      id,
      nombre: valid.data.nombre,
      codigo: valid.data.codigo,
      descripcion: valid.data.descripcion,
      ...(valid.data.flagAssetId ? { flagAssetId: valid.data.flagAssetId } : {}),
      activo: true,
      fechaCreacion: nowIso,
      fechaActualizacion: nowIso,
    };

    const saved = languageCatalogRepository.create(newLanguage);
    this.addAudit(
      auth.nombre,
      'COORD_ALTA_IDIOMA',
      `Alta de idioma "${saved.nombre}" (código ${saved.codigo}, id ${saved.id}) en catálogo dinámico CELEX.`
    );
    this.addCoordNotification(auth.coordinatorId, {
      tipo: 'EVENTO',
      titulo: `Idioma registrado: ${saved.nombre}`,
      detalle: `Se incorporó el idioma ${saved.nombre} (${saved.codigo}) en estado activo al catálogo CELEX.`,
    });

    return { ok: true, data: saved };
  }

  public updateLanguage(
    languageId: string,
    patch: { nombre?: string; codigo?: string; descripcion?: string; flagAssetId?: string }
  ): CoordinationResult<AcademicLanguage> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const existing = languageCatalogRepository.getAll();
    const current = existing.find((l) => l.id === languageId);
    if (!current) {
      return { ok: false, error: 'Idioma no encontrado en el catálogo.' };
    }

    const valid = validateLanguageUpdateInput(current, patch, existing);
    if (!valid.ok) return valid;

    const oldKey = normalizeLanguageNameKey(current.nombre);
    const nameChanged = normalizeLanguageNameKey(valid.data.nombre) !== oldKey;
    if (nameChanged) {
      const hasHistoricalRefs =
        dbRepository.getEnrollments().some((e) => normalizeLanguageNameKey(e.idioma) === oldKey) ||
        dbRepository.getRequests().some((r) => normalizeLanguageNameKey(r.idioma) === oldKey) ||
        dbRepository.getActivities().some((a) => normalizeLanguageNameKey(a.idioma) === oldKey) ||
        dbRepository
          .getTeachers()
          .some((t) => t.idiomas.some((i) => normalizeLanguageNameKey(i) === oldKey));
      if (hasHistoricalRefs) {
        return {
          ok: false,
          error: `No es posible renombrar "${current.nombre}" porque existen cursos, docentes, solicitudes o inscripciones históricas referenciándolo. Solo puedes actualizar su descripción o estado.`,
        };
      }
    }

    const updated: AcademicLanguage = {
      ...current,
      id: current.id,
      codigo: current.codigo,
      nombre: valid.data.nombre,
      descripcion: valid.data.descripcion,
      flagAssetId: valid.data.flagAssetId,
      fechaActualizacion: toCanonicalIsoTimestamp(),
    };

    const saved = languageCatalogRepository.update(updated);
    this.addAudit(
      auth.nombre,
      'COORD_ACTUALIZAR_IDIOMA',
      `Actualización de idioma "${saved.nombre}" (código ${saved.codigo}, id ${saved.id}).`
    );

    return { ok: true, data: saved };
  }

  public setLanguageActive(
    languageId: string,
    activo: boolean
  ): CoordinationResult<AcademicLanguage> {
    const auth = this.requireCoordinator();
    if (!auth.ok) return auth;

    const current = languageCatalogRepository.getById(languageId);
    if (!current) {
      return { ok: false, error: 'Idioma no encontrado en el catálogo.' };
    }

    if (current.activo === activo) {
      return {
        ok: false,
        error: `El idioma ${current.nombre} ya se encuentra ${activo ? 'activo' : 'inactivo'}.`,
      };
    }

    const updated: AcademicLanguage = {
      ...current,
      activo,
      fechaActualizacion: toCanonicalIsoTimestamp(),
    };

    const saved = languageCatalogRepository.update(updated);
    this.addAudit(
      auth.nombre,
      activo ? 'COORD_ACTIVAR_IDIOMA' : 'COORD_DESACTIVAR_IDIOMA',
      `Idioma "${saved.nombre}" (${saved.codigo}) marcado como ${activo ? 'ACTIVO' : 'INACTIVO'}. Grupos, docentes e inscripciones existentes conservados.`
    );
    this.addCoordNotification(auth.coordinatorId, {
      tipo: 'EVENTO',
      titulo: `Idioma ${activo ? 'activado' : 'desactivado'}: ${saved.nombre}`,
      detalle: activo
        ? `El idioma ${saved.nombre} (${saved.codigo}) vuelve a estar disponible para nuevos grupos, docentes y oferta académica.`
        : `El idioma ${saved.nombre} (${saved.codigo}) fue desactivado para nuevas operaciones. Se conservan los grupos, docentes e inscripciones existentes.`,
    });

    return { ok: true, data: saved };
  }
}

export const coordinationService = new CoordinationService();

export interface LanguageCatalogRowSummary {
  language: AcademicLanguage;
  groupsCount: number;
  activeGroupsCount: number;
  teachersCount: number;
  enrollmentsCount: number;
  activeEnrollmentsCount: number;
  requestsCount: number;
  activeRequestsCount: number;
}

export interface LanguageDeactivationWarningContent {
  title: string;
  hasAssociatedRecords: boolean;
  summaryIntro: string;
  counts: {
    groupsCount: number;
    activeGroupsCount: number;
    teachersCount: number;
    enrollmentsCount: number;
    activeEnrollmentsCount: number;
    requestsCount: number;
    activeRequestsCount: number;
  };
  effects: readonly string[];
  question: string;
  cancelLabel: string;
  confirmLabel: string;
}

export function buildLanguageDeactivationWarning(
  summary: LanguageCatalogRowSummary
): LanguageDeactivationWarningContent {
  const hasAssociatedRecords =
    summary.groupsCount > 0 ||
    summary.enrollmentsCount > 0 ||
    summary.requestsCount > 0 ||
    summary.teachersCount > 0;

  return {
    title: `Desactivar idioma: ${summary.language.nombre}`,
    hasAssociatedRecords,
    summaryIntro: hasAssociatedRecords
      ? 'Este idioma cuenta con registros académicos asociados.'
      : 'Este idioma actualmente no cuenta con grupos, inscripciones ni solicitudes asociadas.',
    counts: {
      groupsCount: summary.groupsCount,
      activeGroupsCount: summary.activeGroupsCount,
      teachersCount: summary.teachersCount,
      enrollmentsCount: summary.enrollmentsCount,
      activeEnrollmentsCount: summary.activeEnrollmentsCount,
      requestsCount: summary.requestsCount,
      activeRequestsCount: summary.activeRequestsCount,
    },
    effects: [
      'Dejará de estar disponible para nuevas solicitudes de prerregistro.',
      'Los alumnos inscritos conservarán su inscripción.',
      'Los docentes podrán continuar con sus actividades académicas.',
      'Los grupos y registros históricos permanecerán disponibles.',
      'Podrá reactivarse posteriormente.',
    ],
    question: '¿Deseas continuar con la desactivación?',
    cancelLabel: 'Cancelar',
    confirmLabel: 'Desactivar idioma',
  };
}

export type CoordinationFormTypes = {
  level: CourseLevel;
  modality: CourseModality;
  turno: TurnoType;
};
