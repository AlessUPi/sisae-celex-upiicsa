// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: SERVICIO DEL PORTAL DOCENTE (FASE D — MODO DEMO_ISOLATED)
// ============================================================================

import type {
  AttendanceRecord,
  AttendanceStatus,
  CelexCourse,
  Enrollment,
  Teacher,
  TeacherNotification,
} from '../types';
import { dbRepository } from '../layer3_data/dbRepository';
import { notificationRepository } from '../layer3_data/notificationRepository';
import { ensureTeacherDemoFixtures } from '../layer3_data/teacherDemoFixtures';
import { teacherPortalRepository } from '../layer3_data/teacherPortalRepository';
import { authService } from './authService';
import { isDemoIsolatedMode } from './authModeConfig';
import {
  CELEX_DEFAULT_EVALUATION_SCHEMA,
  evaluateFnCriteria,
  evaluateMtCriteria,
  formatExactScore,
  type DepartmentalEvaluationSummary,
} from './gradeService';
import { supportService, type InstitutionalContactConfig } from './supportService';
import {
  resolveEnrollmentAttendance,
  type ResolvedEnrollmentAttendance,
} from './coordinationRules';
import {
  attendanceKey,
  buildDraftEvaluation,
  buildPublishedEvaluation,
  computeAttendanceStats,
  filterTeacherCourses,
  getNextClasses,
  isValidAttendanceDate,
  normalizeWeekdayName,
  resolveEnrollmentEvaluationFlags,
  type AttendanceStats,
  type EvaluationBlock,
  type NextClassOccurrence,
} from './teacherPortalRules';

export interface TeacherGroup {
  groupId: string;
  course?: CelexCourse;
  catalogMissing: boolean;
  codigo: string;
  nombre: string;
  idioma: string;
  nivel: string;
  modalidad: string;
  dias: string[];
  horaInicio: string;
  horaFin: string;
  horarioTexto: string;
  salon: string;
  cupoMaximo: number | null;
  activa: boolean;
  enrollments: Enrollment[];
  canceladas: number;
}

export interface TeacherDashboardData {
  teacher: Teacher;
  activeGroupsCount: number;
  totalGroupsCount: number;
  enrolledStudentsCount: number;
  pendingEvaluationsCount: number;
  publishedEvaluationsCount: number;
  draftsInProgressCount: number;
  groups: TeacherGroup[];
  nextClasses: NextClassOccurrence[];
}

export interface TeacherGroupStudentRow {
  enrollment: Enrollment;
  attendanceStats: AttendanceStats;
  resolvedAttendance: ResolvedEnrollmentAttendance;
  mtPublished: boolean;
  fnPublished: boolean;
  mtTotal: number | null;
  fnTotal: number | null;
  finalScore: number | null;
  accredited: boolean | null;
  legacyOnly: boolean;
}

export interface TeacherEvaluationRow {
  enrollment: Enrollment;
  draftMtValues: Record<string, number | null>;
  draftFnValues: Record<string, number | null>;
  mtSummary: DepartmentalEvaluationSummary;
  fnSummary: DepartmentalEvaluationSummary;
  mtPublished: boolean;
  fnPublished: boolean;
  mtPublishedAt?: string;
  fnPublishedAt?: string;
  finalScore: number | null;
  finalScoreText: string;
  accredited: boolean | null;
  legacyOnly: boolean;
}

export interface AttendanceHistorySession {
  fecha: string;
  registradoEn: string;
  stats: AttendanceStats;
}

export interface ScheduleOverlapWarning {
  dia: string;
  groupA: string;
  groupB: string;
  horarioA: string;
  horarioB: string;
}

export interface TeacherHistoryGroupSummary {
  group: TeacherGroup;
  statusLabel: 'VIGENTE' | 'CONCLUIDO';
  totalStudents: number;
  accreditedCount: number;
  notAccreditedCount: number;
  pendingCount: number;
  publishedAverage: number | null;
  studentResults: Array<{
    enrollment: Enrollment;
    finalScore: number | null;
    finalScoreText: string;
    accredited: boolean | null;
    mtPublished: boolean;
    fnPublished: boolean;
    legacyOnly: boolean;
  }>;
}

export interface TeacherFaqItem {
  id: string;
  category: string;
  question: string;
  answer: string;
}

export type TeacherResult<T> = { ok: true; data: T } | { ok: false; error: string };

function parseOrphanSchedule(horarioTexto: string): {
  dias: string[];
  horaInicio: string;
  horaFin: string;
} {
  const timeMatch = horarioTexto.match(/(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})/);
  const horaInicio = timeMatch ? timeMatch[1] : '00:00';
  const horaFin = timeMatch ? timeMatch[2] : '00:00';

  const daysFound: string[] = [];
  const lower = normalizeWeekdayName(horarioTexto);
  const candidates: Array<[string, string]> = [
    ['lunes', 'Lunes'],
    ['martes', 'Martes'],
    ['miercoles', 'Miércoles'],
    ['jueves', 'Jueves'],
    ['viernes', 'Viernes'],
    ['sabado', 'Sábado'],
  ];
  for (const [needle, label] of candidates) {
    if (lower.includes(needle)) daysFound.push(label);
  }
  return { dias: daysFound, horaInicio, horaFin };
}

function parseDmyToIso(dmy: string | undefined): string {
  if (!dmy) return new Date().toISOString();
  const m = dmy.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return new Date().toISOString();
  return `${m[3]}-${m[2]}-${m[1]}T12:00:00.000Z`;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
}

function todayLocalYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

class TeacherPortalService {
  private requireTeacher():
    | { ok: true; teacherId: string; teacher: Teacher }
    | { ok: false; error: string } {
    if (!isDemoIsolatedMode()) {
      return {
        ok: false,
        error: 'El portal docente opera únicamente en modo DEMO_ISOLATED en esta fase.',
      };
    }

    const session = authService.getSession();
    if (!session.isAuthenticated || !session.user || session.user.rol !== 'DOCENTE') {
      return {
        ok: false,
        error: 'Acceso restringido al personal docente autenticado.',
      };
    }

    const teacherId = session.user.teacherId || session.user.id;
    const teacher = teacherId ? dbRepository.getTeacherById(teacherId) : undefined;
    if (!teacher) {
      return {
        ok: false,
        error: 'No se encontró el expediente docente asociado a la sesión activa.',
      };
    }

    if (teacher.activo === false) {
      return {
        ok: false,
        error: 'El expediente docente se encuentra inactivo. Contacta a la Coordinación CELEX.',
      };
    }

    return { ok: true, teacherId: teacher.id, teacher };
  }

  private isEnrollmentOwnedByTeacher(enrollment: Enrollment, teacherId: string): boolean {
    if (enrollment.profesorId) {
      return enrollment.profesorId === teacherId;
    }
    const teacherCourseIds = new Set(
      filterTeacherCourses(dbRepository.getActivities(), teacherId).map((c) => c.id)
    );
    return teacherCourseIds.has(enrollment.actividadId);
  }

  private buildTeacherGroupsInternal(teacherId: string): TeacherGroup[] {
    const courses = filterTeacherCourses(dbRepository.getActivities(), teacherId);
    const allEnrollments = dbRepository.getEnrollments();
    const groups: TeacherGroup[] = [];

    for (const course of courses) {
      const matching = allEnrollments.filter(
        (e) =>
          e.actividadId === course.id &&
          (e.profesorId ? e.profesorId === teacherId : true)
      );
      const activeOrCompleted = matching.filter((e) => e.estado !== 'CANCELADO');
      const canceladas = matching.length - activeOrCompleted.length;

      groups.push({
        groupId: course.id,
        course,
        catalogMissing: false,
        codigo: course.codigoGrupo || course.subnivel || course.id,
        nombre: course.nombre,
        idioma: course.idioma,
        nivel: `${course.nivel} (${course.subnivel})`,
        modalidad: course.modalidad,
        dias: [...course.dias],
        horaInicio: course.horaInicio,
        horaFin: course.horaFin,
        horarioTexto: `${course.dias.join(', ')} ${course.horaInicio} - ${course.horaFin}`,
        salon: course.salonOEspacio,
        cupoMaximo: course.cupoMaximo,
        activa: course.activa,
        enrollments: activeOrCompleted,
        canceladas,
      });
    }

    // Grupos huérfanos (inscripciones con profesorId === teacherId cuyo actividadId no está en el catálogo)
    const catalogIds = new Set(dbRepository.getActivities().map((a) => a.id));
    const orphanEnrollments = allEnrollments.filter(
      (e) => e.profesorId === teacherId && !catalogIds.has(e.actividadId)
    );
    const orphanMap = new Map<string, Enrollment[]>();
    for (const e of orphanEnrollments) {
      const key = `orphan:${e.actividadId}:${e.grupo || 'GENERAL'}`;
      const list = orphanMap.get(key) || [];
      list.push(e);
      orphanMap.set(key, list);
    }

    for (const [groupId, list] of orphanMap.entries()) {
      const first = list[0];
      const activeOrCompleted = list.filter((e) => e.estado !== 'CANCELADO');
      const canceladas = list.length - activeOrCompleted.length;
      const parsedSched = parseOrphanSchedule(first.horarioTexto || '');

      groups.push({
        groupId,
        course: undefined,
        catalogMissing: true,
        codigo: first.grupo || first.actividadId,
        nombre: first.actividadNombre,
        idioma: first.idioma,
        nivel: first.nivel,
        modalidad: first.historicalSnapshot?.modalidad || 'Intensivo',
        dias: parsedSched.dias,
        horaInicio: parsedSched.horaInicio,
        horaFin: parsedSched.horaFin,
        horarioTexto: first.horarioTexto,
        salon: first.salon,
        cupoMaximo: null,
        activa: activeOrCompleted.some(
          (e) => e.estado === 'EN_CURSO' || e.estado === 'INSCRITO'
        ),
        enrollments: activeOrCompleted,
        canceladas,
      });
    }

    return groups;
  }

  private resolveRowEvaluationFlags(enrollment: Enrollment) {
    return resolveEnrollmentEvaluationFlags(enrollment);
  }

  private addTeacherNotification(
    teacherId: string,
    payload: Omit<TeacherNotification, 'id' | 'teacherId' | 'createdAt' | 'isRead'>
  ): void {
    const store = teacherPortalRepository.getTeacherStore(teacherId);
    const notif: TeacherNotification = {
      id: `tnotif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      teacherId,
      createdAt: new Date().toISOString(),
      isRead: false,
      ...payload,
    };
    store.notifications.unshift(notif);
    teacherPortalRepository.saveTeacherStore(teacherId, store);
  }

  private syncAssignmentNotifications(teacherId: string, groups: TeacherGroup[]): void {
    const store = teacherPortalRepository.getTeacherStore(teacherId);
    const known = new Set(store.notifiedEnrollmentIds);
    let dirty = false;

    for (const g of groups) {
      for (const enr of g.enrollments) {
        if (!known.has(enr.id)) {
          known.add(enr.id);
          store.notifications.unshift({
            id: `tnotif-asig-${enr.id}`,
            teacherId,
            tipo: 'ASIGNACION',
            titulo: `Alumno inscrito en ${g.codigo}`,
            detalle: `${enr.alumnoNombre} (${enr.alumnoBoleta}) asignado al grupo ${g.nombre}.`,
            createdAt: parseDmyToIso(enr.fechaInscripcion),
            isRead: false,
            relatedGroupId: g.groupId,
            relatedEnrollmentId: enr.id,
          });
          dirty = true;
        }
      }
    }

    if (dirty) {
      store.notifications.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      store.notifiedEnrollmentIds = [...known];
      teacherPortalRepository.saveTeacherStore(teacherId, store);
    }
  }

  public ensureFixtures(): TeacherResult<{ inserted: string[] }> {
    const auth = this.requireTeacher();
    if (!auth.ok) return auth;
    return { ok: true, data: ensureTeacherDemoFixtures() };
  }

  public getProfile(): TeacherResult<Teacher> {
    const auth = this.requireTeacher();
    if (!auth.ok) return auth;
    return { ok: true, data: { ...auth.teacher } };
  }

  public updateProfile(input: {
    telefono: string;
    semblanza: string;
  }): TeacherResult<Teacher> {
    const auth = this.requireTeacher();
    if (!auth.ok) return auth;

    const cleanPhone = input.telefono.replace(/\D/g, '');
    if (cleanPhone.length !== 10) {
      return {
        ok: false,
        error: 'El teléfono de contacto debe contener exactamente 10 dígitos.',
      };
    }

    const cleanBio = input.semblanza.trim();
    if (cleanBio.length > 600) {
      return {
        ok: false,
        error: 'La semblanza no puede exceder los 600 caracteres.',
      };
    }

    const updated: Teacher = {
      ...auth.teacher,
      telefono: cleanPhone,
      semblanza: cleanBio,
    };
    dbRepository.saveTeacher(updated);
    return { ok: true, data: updated };
  }

  public getGroups(): TeacherResult<TeacherGroup[]> {
    const auth = this.requireTeacher();
    if (!auth.ok) return auth;
    return { ok: true, data: this.buildTeacherGroupsInternal(auth.teacherId) };
  }

  public getGroup(groupId: string): TeacherResult<TeacherGroup> {
    const auth = this.requireTeacher();
    if (!auth.ok) return auth;
    const found = this.buildTeacherGroupsInternal(auth.teacherId).find(
      (g) => g.groupId === groupId
    );
    if (!found) {
      return {
        ok: false,
        error: 'Grupo no encontrado o sin asignación docente autorizada.',
      };
    }
    return { ok: true, data: found };
  }

  public getGroupStudents(groupId: string): TeacherResult<TeacherGroupStudentRow[]> {
    const groupRes = this.getGroup(groupId);
    if (!groupRes.ok) return groupRes;

    const groupAttendance = teacherPortalRepository.getAttendance({ groupId });
    const rows: TeacherGroupStudentRow[] = groupRes.data.enrollments.map((enr) => {
      const enrAttendance = groupAttendance.filter((a) => a.enrollmentId === enr.id);
      const stats = computeAttendanceStats(enrAttendance);
      const resolvedAttendance = resolveEnrollmentAttendance(enr, enrAttendance);
      const flags = this.resolveRowEvaluationFlags(enr);
      return {
        enrollment: enr,
        attendanceStats: stats,
        resolvedAttendance,
        mtPublished: flags.mtPublished,
        fnPublished: flags.fnPublished,
        mtTotal: flags.mtTotal,
        fnTotal: flags.fnTotal,
        finalScore: flags.finalScore,
        accredited: flags.accredited,
        legacyOnly: flags.legacyOnly,
      };
    });

    return { ok: true, data: rows };
  }

  public getDashboard(): TeacherResult<TeacherDashboardData> {
    const auth = this.requireTeacher();
    if (!auth.ok) return auth;

    const groups = this.buildTeacherGroupsInternal(auth.teacherId);
    const activeGroups = groups.filter((g) => g.activa);
    const distinctStudents = new Set<string>();
    let pendingEvaluationsCount = 0;
    let publishedEvaluationsCount = 0;
    let draftsInProgressCount = 0;

    for (const g of groups) {
      for (const enr of g.enrollments) {
        distinctStudents.add(enr.alumnoId || enr.alumnoBoleta);
        const flags = this.resolveRowEvaluationFlags(enr);

        if (flags.mtPublished) publishedEvaluationsCount++;
        else if (g.activa) pendingEvaluationsCount++;

        if (flags.fnPublished) publishedEvaluationsCount++;
        else if (g.activa) pendingEvaluationsCount++;

        const ev = enr.evaluacion;
        if (
          ev &&
          !flags.mtPublished &&
          ev.mtCriteria &&
          Object.values(ev.mtCriteria).some((v) => typeof v === 'number')
        ) {
          draftsInProgressCount++;
        }
        if (
          ev &&
          !flags.fnPublished &&
          ev.fnCriteria &&
          Object.values(ev.fnCriteria).some((v) => typeof v === 'number')
        ) {
          draftsInProgressCount++;
        }
      }
    }

    const teacherCourses = filterTeacherCourses(dbRepository.getActivities(), auth.teacherId);
    const nextClasses = getNextClasses(teacherCourses, new Date(), 6);

    return {
      ok: true,
      data: {
        teacher: auth.teacher,
        activeGroupsCount: activeGroups.length,
        totalGroupsCount: groups.length,
        enrolledStudentsCount: distinctStudents.size,
        pendingEvaluationsCount,
        publishedEvaluationsCount,
        draftsInProgressCount,
        groups,
        nextClasses,
      },
    };
  }

  public getAttendance(
    groupId: string,
    fecha: string
  ): TeacherResult<{ recordsByEnrollment: Record<string, AttendanceStatus>; statsByEnrollment: Record<string, AttendanceStats> }> {
    const groupRes = this.getGroup(groupId);
    if (!groupRes.ok) return groupRes;

    const allGroup = teacherPortalRepository.getAttendance({ groupId });
    const recordsByEnrollment: Record<string, AttendanceStatus> = {};
    for (const r of allGroup) {
      if (r.fecha === fecha) {
        recordsByEnrollment[r.enrollmentId] = r.estado;
      }
    }

    const statsByEnrollment: Record<string, AttendanceStats> = {};
    for (const enr of groupRes.data.enrollments) {
      statsByEnrollment[enr.id] = computeAttendanceStats(
        allGroup.filter((r) => r.enrollmentId === enr.id)
      );
    }

    return { ok: true, data: { recordsByEnrollment, statsByEnrollment } };
  }

  public getAttendanceHistory(groupId: string): TeacherResult<AttendanceHistorySession[]> {
    const groupRes = this.getGroup(groupId);
    if (!groupRes.ok) return groupRes;

    const allGroup = teacherPortalRepository.getAttendance({ groupId });
    const byDate = new Map<string, AttendanceRecord[]>();
    for (const r of allGroup) {
      const list = byDate.get(r.fecha) || [];
      list.push(r);
      byDate.set(r.fecha, list);
    }

    const sessions: AttendanceHistorySession[] = [...byDate.entries()]
      .sort(([dA], [dB]) => dB.localeCompare(dA))
      .map(([fecha, recs]) => ({
        fecha,
        registradoEn: recs[0]?.registradoEn || fecha,
        stats: computeAttendanceStats(recs),
      }));

    return { ok: true, data: sessions };
  }

  public saveAttendance(
    groupId: string,
    fecha: string,
    entries: Array<{ enrollmentId: string; estado: AttendanceStatus }>
  ): TeacherResult<{ created: number; updated: number }> {
    const auth = this.requireTeacher();
    if (!auth.ok) return auth;

    const groupRes = this.getGroup(groupId);
    if (!groupRes.ok) return groupRes;
    const group = groupRes.data;

    if (group.enrollments.length === 0) {
      return { ok: false, error: 'El grupo seleccionado no cuenta con alumnos inscritos.' };
    }

    const dateCheck = isValidAttendanceDate(fecha, todayLocalYmd(), group.dias);
    if (!dateCheck.valid) {
      return { ok: false, error: dateCheck.error };
    }

    const entryMap = new Map<string, AttendanceStatus>();
    for (const entry of entries) {
      const targetEnr = dbRepository.getEnrollmentById(entry.enrollmentId);
      if (targetEnr && targetEnr.estado === 'CANCELADO') {
        return {
          ok: false,
          error: `Operación bloqueada: no se puede registrar asistencia sobre la inscripción dada de baja (${targetEnr.folio}). Los registros previos permanecen conservados.`,
        };
      }
      entryMap.set(entry.enrollmentId, entry.estado);
    }

    const nowIso = new Date().toISOString();
    const recordsToUpsert: AttendanceRecord[] = [];
    for (const enr of group.enrollments) {
      const estado = entryMap.get(enr.id);
      if (!estado) {
        return {
          ok: false,
          error: `Falta asignar estado de asistencia para ${enr.alumnoNombre}.`,
        };
      }
      recordsToUpsert.push({
        id: attendanceKey(group.groupId, enr.id, fecha),
        groupId: group.groupId,
        enrollmentId: enr.id,
        alumnoId: enr.alumnoId,
        teacherId: auth.teacherId,
        fecha,
        estado,
        registradoEn: nowIso,
      });
    }

    const res = teacherPortalRepository.upsertAttendance(recordsToUpsert);

    // Actualizar porcentajeAsistencia en cada inscripción del grupo
    const updatedGroupAttendance = teacherPortalRepository.getAttendance({ groupId: group.groupId });
    for (const enr of group.enrollments) {
      const stats = computeAttendanceStats(
        updatedGroupAttendance.filter((r) => r.enrollmentId === enr.id)
      );
      if (stats.porcentaje !== null) {
        const rounded = Math.round(stats.porcentaje * 10) / 10;
        dbRepository.saveEnrollment({
          ...enr,
          porcentajeAsistencia: rounded,
          asistenciaEstado: 'CON_REGISTRO',
        });
      }
    }

    this.addTeacherNotification(auth.teacherId, {
      tipo: 'ASISTENCIA',
      titulo: `Asistencia registrada en ${group.codigo}`,
      detalle: `Sesión ${fecha}: ${res.created} nuevo(s), ${res.updated} actualizado(s).`,
      relatedGroupId: group.groupId,
    });

    return { ok: true, data: res };
  }

  public getEvaluationRows(groupId: string): TeacherResult<TeacherEvaluationRow[]> {
    const groupRes = this.getGroup(groupId);
    if (!groupRes.ok) return groupRes;
    const schema = CELEX_DEFAULT_EVALUATION_SCHEMA;

    const rows: TeacherEvaluationRow[] = groupRes.data.enrollments.map((enr) => {
      const ev = enr.evaluacion;
      const flags = this.resolveRowEvaluationFlags(enr);

      const draftMtValues: Record<string, number | null> = {};
      for (const c of schema.mtCriteria) {
        draftMtValues[c.key] = ev?.mtCriteria?.[c.key] ?? null;
      }

      const draftFnValues: Record<string, number | null> = {};
      for (const c of schema.fnCriteria) {
        draftFnValues[c.key] = ev?.fnCriteria?.[c.key] ?? null;
      }

      const mtBase = evaluateMtCriteria(draftMtValues, schema);
      const mtSummary: DepartmentalEvaluationSummary = {
        ...mtBase,
        published: flags.mtPublished,
        publishedAt: ev?.mtPublishedAt,
        total: flags.legacyOnly ? (ev?.primerOrdinario ?? mtBase.total) : mtBase.total,
      };

      const fnBase = evaluateFnCriteria(draftFnValues, schema);
      const fnSummary: DepartmentalEvaluationSummary = {
        ...fnBase,
        published: flags.fnPublished,
        publishedAt: ev?.fnPublishedAt,
        total: flags.legacyOnly ? (ev?.segundoOrdinario ?? fnBase.total) : fnBase.total,
      };

      return {
        enrollment: enr,
        draftMtValues,
        draftFnValues,
        mtSummary,
        fnSummary,
        mtPublished: flags.mtPublished,
        fnPublished: flags.fnPublished,
        mtPublishedAt: ev?.mtPublishedAt,
        fnPublishedAt: ev?.fnPublishedAt,
        finalScore: flags.finalScore,
        finalScoreText: formatExactScore(flags.finalScore, schema.passingScore),
        accredited: flags.accredited,
        legacyOnly: flags.legacyOnly,
      };
    });

    return { ok: true, data: rows };
  }

  public saveEvaluationDraft(
    enrollmentId: string,
    block: EvaluationBlock,
    values: Record<string, number | null>
  ): TeacherResult<Enrollment> {
    const auth = this.requireTeacher();
    if (!auth.ok) return auth;

    const enrollment = dbRepository.getEnrollmentById(enrollmentId);
    if (!enrollment || !this.isEnrollmentOwnedByTeacher(enrollment, auth.teacherId)) {
      return {
        ok: false,
        error: 'Inscripción no encontrada o sin asignación docente autorizada.',
      };
    }

    if (enrollment.estado === 'CANCELADO') {
      return { ok: false, error: 'No se pueden evaluar inscripciones canceladas.' };
    }

    const draftRes = buildDraftEvaluation(
      enrollment.evaluacion,
      block,
      values,
      auth.teacher.nombreCompleto
    );
    if (!draftRes.ok) {
      return draftRes;
    }

    const updated = dbRepository.saveEnrollment({
      ...enrollment,
      evaluacion: draftRes.evaluation,
    });
    return { ok: true, data: updated };
  }

  public publishEvaluation(
    enrollmentId: string,
    block: EvaluationBlock
  ): TeacherResult<Enrollment> {
    const auth = this.requireTeacher();
    if (!auth.ok) return auth;

    const enrollment = dbRepository.getEnrollmentById(enrollmentId);
    if (!enrollment || !this.isEnrollmentOwnedByTeacher(enrollment, auth.teacherId)) {
      return {
        ok: false,
        error: 'Inscripción no encontrada o sin asignación docente autorizada.',
      };
    }

    if (enrollment.estado === 'CANCELADO') {
      return { ok: false, error: 'No se pueden publicar inscripciones canceladas.' };
    }

    const nowIso = new Date().toISOString();
    const pubRes = buildPublishedEvaluation(
      enrollment.evaluacion,
      block,
      nowIso,
      auth.teacher.nombreCompleto
    );
    if (!pubRes.ok) {
      return pubRes;
    }

    const nextEnrollment: Enrollment = {
      ...enrollment,
      evaluacion: pubRes.evaluation,
    };

    if (pubRes.finalScore !== null && pubRes.accredited !== null) {
      const exactText = formatExactScore(
        pubRes.finalScore,
        CELEX_DEFAULT_EVALUATION_SCHEMA.passingScore
      );
      nextEnrollment.calificacionOConstancia = `${exactText}/100 - ${
        pubRes.accredited ? 'Acreditado' : 'No acreditado'
      }`;
      nextEnrollment.estado = pubRes.accredited ? 'ACREDITADO' : 'EN_CURSO';
    }

    const saved = dbRepository.saveEnrollment(nextEnrollment);

    // Notificación persistente para el alumno en su Portal Alumno (mismo notificationRepository)
    const recipientBoleta = saved.alumnoBoleta;
    if (recipientBoleta) {
      const currentNotifs = notificationRepository.getByRecipient(recipientBoleta);
      currentNotifs.unshift({
        id: `notif-eval-${saved.id}-${block}-${Date.now()}`,
        recipientId: recipientBoleta,
        title: `Evaluación ${block} publicada — ${saved.actividadNombre}`,
        description: `El docente ${auth.teacher.nombreCompleto} publicó tu evaluación ${block} (${formatExactScore(pubRes.blockTotal)}/100).`,
        detail:
          pubRes.finalScore !== null
            ? `Tu evaluación final ha sido calculada con ${formatExactScore(pubRes.finalScore)}/100 (${pubRes.accredited ? 'ACREDITADO' : 'NO ACREDITADO'}).`
            : `Consulta el desglose por criterio de ${block} en la sección Calificaciones de tu Portal del Alumno.`,
        category: 'Servicios académicos',
        createdAt: nowIso,
        priority: 'MEDIA',
        requiresAttention: false,
        isRead: false,
        relatedReference: saved.folio,
        targetTab: 'calificaciones',
        targetLabel: 'Ver calificaciones',
      });
      notificationRepository.saveForRecipient(recipientBoleta, currentNotifs);
    }

    this.addTeacherNotification(auth.teacherId, {
      tipo: 'PUBLICACION',
      titulo: `Evaluación ${block} publicada (${saved.grupo})`,
      detalle: `${saved.alumnoNombre}: ${formatExactScore(pubRes.blockTotal)}/100${
        pubRes.finalScore !== null
          ? ` · Final ${formatExactScore(pubRes.finalScore)}/100`
          : ''
      }.`,
      relatedGroupId: saved.actividadId,
      relatedEnrollmentId: saved.id,
    });

    dbRepository.addAuditLog({
      usuario: `${auth.teacher.nombreCompleto} (Docente CELEX)`,
      rol: 'DOCENTE',
      accion: block === 'MT' ? 'PUBLICACION_MT' : 'PUBLICACION_FN',
      ipOrigen: '127.0.0.1 (DEMO_ISOLATED)',
      detalles: `Publicación de evaluación ${block} para ${saved.alumnoNombre} (${saved.folio}) en ${saved.grupo}: ${formatExactScore(pubRes.blockTotal)}/100.`,
      modulo: 'CELEX',
      nivelSeguridad: 'INFO',
    });

    return { ok: true, data: saved };
  }

  public publishGroupBlock(
    groupId: string,
    block: EvaluationBlock
  ): TeacherResult<{ published: number; skippedIncomplete: number; alreadyPublished: number }> {
    const groupRes = this.getGroup(groupId);
    if (!groupRes.ok) return groupRes;

    let published = 0;
    let skippedIncomplete = 0;
    let alreadyPublished = 0;

    for (const enr of groupRes.data.enrollments) {
      const flags = this.resolveRowEvaluationFlags(enr);
      const isPub = block === 'MT' ? flags.mtPublished : flags.fnPublished;
      if (isPub || flags.legacyOnly) {
        alreadyPublished++;
        continue;
      }

      const res = this.publishEvaluation(enr.id, block);
      if (res.ok) {
        published++;
      } else {
        skippedIncomplete++;
      }
    }

    return { ok: true, data: { published, skippedIncomplete, alreadyPublished } };
  }

  public getSchedule(): TeacherResult<{
    groups: TeacherGroup[];
    overlaps: ScheduleOverlapWarning[];
  }> {
    const auth = this.requireTeacher();
    if (!auth.ok) return auth;

    const groups = this.buildTeacherGroupsInternal(auth.teacherId).filter((g) => g.activa);
    const overlaps: ScheduleOverlapWarning[] = [];

    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const a = groups[i];
        const b = groups[j];
        const startA = toMinutes(a.horaInicio);
        const endA = toMinutes(a.horaFin);
        const startB = toMinutes(b.horaInicio);
        const endB = toMinutes(b.horaFin);
        if (startA < 0 || endA < 0 || startB < 0 || endB < 0) continue;

        const daysB = new Set(b.dias.map(normalizeWeekdayName));
        for (const dayA of a.dias) {
          if (daysB.has(normalizeWeekdayName(dayA)) && startA < endB && startB < endA) {
            overlaps.push({
              dia: dayA,
              groupA: `${a.codigo} — ${a.nombre}`,
              groupB: `${b.codigo} — ${b.nombre}`,
              horarioA: `${a.horaInicio}–${a.horaFin}`,
              horarioB: `${b.horaInicio}–${b.horaFin}`,
            });
          }
        }
      }
    }

    return { ok: true, data: { groups, overlaps } };
  }

  public getHistory(): TeacherResult<TeacherHistoryGroupSummary[]> {
    const auth = this.requireTeacher();
    if (!auth.ok) return auth;

    const groups = this.buildTeacherGroupsInternal(auth.teacherId);
    const schema = CELEX_DEFAULT_EVALUATION_SCHEMA;

    const summaries: TeacherHistoryGroupSummary[] = groups.map((g) => {
      let accreditedCount = 0;
      let notAccreditedCount = 0;
      let pendingCount = 0;
      const publishedFinals: number[] = [];

      const studentResults = g.enrollments.map((enr) => {
        const flags = this.resolveRowEvaluationFlags(enr);
        if (flags.finalScore !== null && flags.accredited !== null) {
          publishedFinals.push(flags.finalScore);
          if (flags.accredited) accreditedCount++;
          else notAccreditedCount++;
        } else {
          pendingCount++;
        }
        return {
          enrollment: enr,
          finalScore: flags.finalScore,
          finalScoreText: formatExactScore(flags.finalScore, schema.passingScore),
          accredited: flags.accredited,
          mtPublished: flags.mtPublished,
          fnPublished: flags.fnPublished,
          legacyOnly: flags.legacyOnly,
        };
      });

      const allFinalized =
        g.enrollments.length > 0 &&
        g.enrollments.every((enr) => {
          const f = this.resolveRowEvaluationFlags(enr);
          return f.legacyOnly || (f.mtPublished && f.fnPublished);
        });

      const statusLabel: 'VIGENTE' | 'CONCLUIDO' =
        !g.activa || allFinalized ? 'CONCLUIDO' : 'VIGENTE';

      const publishedAverage =
        publishedFinals.length > 0
          ? publishedFinals.reduce((s, n) => s + n, 0) / publishedFinals.length
          : null;

      return {
        group: g,
        statusLabel,
        totalStudents: g.enrollments.length,
        accreditedCount,
        notAccreditedCount,
        pendingCount,
        publishedAverage,
        studentResults,
      };
    });

    return { ok: true, data: summaries };
  }

  public getNotifications(): TeacherResult<{
    notifications: TeacherNotification[];
    unreadCount: number;
  }> {
    const auth = this.requireTeacher();
    if (!auth.ok) return auth;

    const groups = this.buildTeacherGroupsInternal(auth.teacherId);
    this.syncAssignmentNotifications(auth.teacherId, groups);

    const store = teacherPortalRepository.getTeacherStore(auth.teacherId);
    const sorted = [...store.notifications].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    const unreadCount = sorted.filter((n) => !n.isRead).length;
    return { ok: true, data: { notifications: sorted, unreadCount } };
  }

  public markNotificationRead(id: string): TeacherResult<TeacherNotification[]> {
    const auth = this.requireTeacher();
    if (!auth.ok) return auth;

    const store = teacherPortalRepository.getTeacherStore(auth.teacherId);
    store.notifications = store.notifications.map((n) =>
      n.id === id ? { ...n, isRead: true } : n
    );
    teacherPortalRepository.saveTeacherStore(auth.teacherId, store);
    return { ok: true, data: store.notifications };
  }

  public markAllNotificationsRead(): TeacherResult<number> {
    const auth = this.requireTeacher();
    if (!auth.ok) return auth;

    const store = teacherPortalRepository.getTeacherStore(auth.teacherId);
    let changed = 0;
    store.notifications = store.notifications.map((n) => {
      if (!n.isRead) {
        changed++;
        return { ...n, isRead: true };
      }
      return n;
    });
    teacherPortalRepository.saveTeacherStore(auth.teacherId, store);
    return { ok: true, data: changed };
  }

  public getFaqs(): TeacherFaqItem[] {
    return [
      {
        id: 'tfaq-01',
        category: 'Evaluaciones MT y FN',
        question: '¿Cómo se compone el esquema oficial de evaluación MT y FN (CELEX_EVAL_2026_V1)?',
        answer:
          'La evaluación de medio curso (MT) suma 100 puntos: Uso del idioma / Use of Language (40), Recepción auditiva / Listening (20), Recepción escrita / Reading (20), Primeras actividades TI / Integrative (10) y Writing / Producción escrita (10). La evaluación final (FN) suma 100 puntos: Uso del idioma / Use of Language (40), Recepción auditiva / Listening (10), Proyecto de lectura / Reading Project (10), Evidencia final escrita / Final Writing (10), Evidencia final oral / Final Oral (10) y Etapas restantes TI / Integrative (20).',
      },
      {
        id: 'tfaq-02',
        category: 'Evaluaciones MT y FN',
        question: '¿Cómo se calcula la calificación final y cuál es la mínima aprobatoria?',
        answer:
          'La calificación final se calcula exactamente con la fórmula (MT + FN) / 2 sin redondeos artificiales previos. La calificación mínima aprobatoria es 80 puntos sobre 100 (79.95 permanece como No acreditado).',
      },
      {
        id: 'tfaq-03',
        category: 'Publicación',
        question: '¿Qué diferencia existe entre una calificación de 0 y una casilla pendiente?',
        answer:
          'Capturar 0 en un criterio es una puntuación válida que se suma al total del bloque. Dejar la casilla vacía indica evaluación pendiente: puedes guardar un borrador parcial, pero no podrás publicar el bloque hasta completar todos los criterios obligatorios.',
      },
      {
        id: 'tfaq-04',
        category: 'Publicación',
        question: '¿Puedo revertir una evaluación MT o FN después de publicarla?',
        answer:
          'No desde el Portal Docente. La publicación de MT y FN es independiente y definitiva en este portal, registrando la fecha de publicación y haciéndola visible de inmediato en el Portal del Alumno.',
      },
      {
        id: 'tfaq-05',
        category: 'Asistencia',
        question: '¿Cómo se registra la asistencia y se calculan los porcentajes?',
        answer:
          'Selecciona el grupo y una fecha válida de clase (no futura y correspondiente a los días asignados al grupo), marca Asistencia, Retardo o Falta para cada alumno y guarda. Asistencia y Retardo suman como asistencia efectiva; guardar nuevamente la misma fecha actualiza el registro existente sin duplicarlo.',
      },
      {
        id: 'tfaq-06',
        category: 'Grupos y Alumnos',
        question: '¿Por qué solo visualizo determinados grupos y alumnos?',
        answer:
          'Por control de aislamiento de identidad docente, el portal filtra los cursos y alumnos estrictamente mediante tu identificador interno estable (profesorId), ocultando grupos asignados a otros profesores.',
      },
      {
        id: 'tfaq-07',
        category: 'Perfil docente',
        question: '¿Qué datos puedo actualizar en Mi perfil?',
        answer:
          'Puedes actualizar tu teléfono de contacto (10 dígitos) y semblanza profesional en el entorno demostrativo. El nombre, correo institucional, especialidad, idiomas y certificaciones son de solo lectura y los administra Coordinación CELEX.',
      },
      {
        id: 'tfaq-08',
        category: 'Soporte técnico',
        question: '¿Dónde se atienden los tickets de soporte de los alumnos?',
        answer:
          'Los reportes y solicitudes de soporte de alumnos se gestionan en el Portal del Alumno y la bandeja administrativa correspondiente. Para incidencias docentes sobre grupos asignados o empalmes de horario, contacta a la Coordinación CELEX UPIICSA.',
      },
    ];
  }

  public getInstitutionalContact(): InstitutionalContactConfig {
    return supportService.getInstitutionalContact();
  }
}

export const teacherPortalService = new TeacherPortalService();
