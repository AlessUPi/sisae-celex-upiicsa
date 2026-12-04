// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: LÓGICA DE NEGOCIO - GESTIÓN DE OFERTA ACADÉMICA (ACTIVITY SERVICE)
// ============================================================================

import { dbRepository } from '../layer3_data/dbRepository';
import { layerLogger } from './layerLogger';
import { authorizeLocalOperation, type AuthorizationOptions } from './adminAuthorizationPolicy';
import { computeCourseOccupancySnapshot } from './adminPortalService';
import { academicCatalogReader } from './catalogReadContracts';
import type { AuditSecurityLog, CelexCourse } from '../types';

class ActivityService {
  public getAllActivities(): CelexCourse[] {
    const start = performance.now();
    const courses = dbRepository.getActivities();
    const teachers = dbRepository.getTeachers();

    const enriched = courses.map(course => {
      const teacher = teachers.find(t => t.id === course.profesorId);
      return {
        ...course,
        profesorNombre: teacher ? teacher.nombreCompleto : course.profesorNombre || 'Profesor por asignar'
      };
    });

    const duration = Math.round(performance.now() - start);
    layerLogger.addLog(
      'CAPA_2_NEGOCIO',
      'GET_ALL_COURSES',
      `Recuperados ${enriched.length} cursos de lenguas extranjeras de CELEX`,
      { total: enriched.length },
      'SUCCESS',
      duration
    );

    return enriched;
  }

  public getActiveActivities(): CelexCourse[] {
    return this.getAllActivities().filter(
      (a) => a.activa && academicCatalogReader.isLanguageActive(a.idioma)
    );
  }

  public getActivityById(id: string): CelexCourse | undefined {
    return this.getAllActivities().find(a => a.id === id);
  }

  public filterActivities(filters: {
    language?: string;
    level?: string;
    modality?: string;
    turno?: string;
    searchQuery?: string;
    onlyWithSlots?: boolean;
  }): CelexCourse[] {
    let list = this.getActiveActivities();

    if (filters.language && filters.language !== 'TODAS') {
      list = list.filter(a => a.idioma === filters.language || a.categoria === filters.language);
    }

    if (filters.level && filters.level !== 'TODOS') {
      list = list.filter(a => a.nivel === filters.level);
    }

    if (filters.modality && filters.modality !== 'TODAS') {
      list = list.filter(a => a.modalidad === filters.modality);
    }

    if (filters.turno && filters.turno !== 'TODOS') {
      list = list.filter(a => a.turno === filters.turno || a.turno === 'Mixto');
    }

    if (filters.onlyWithSlots) {
      list = list.filter(a => a.cupoOcupado < a.cupoMaximo);
    }

    if (filters.searchQuery && filters.searchQuery.trim() !== '') {
      const q = filters.searchQuery.toLowerCase().trim();
      list = list.filter(a =>
        a.nombre.toLowerCase().includes(q) ||
        a.idioma.toLowerCase().includes(q) ||
        a.nivel.toLowerCase().includes(q) ||
        (a.profesorNombre && a.profesorNombre.toLowerCase().includes(q)) ||
        a.salonOEspacio.toLowerCase().includes(q) ||
        a.descripcion.toLowerCase().includes(q)
      );
    }

    return list;
  }

  public createOrUpdateActivity(
    data: Partial<CelexCourse>,
    options?: AuthorizationOptions
  ): { success: boolean; code?: string; message: string; activity?: CelexCourse } {
    const auth = authorizeLocalOperation('COURSES_WRITE', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    if (!data.nombre || data.nombre.trim() === '') {
      return { success: false, message: 'El nombre del curso de idioma es obligatorio.' };
    }
    if (!data.idioma) {
      return { success: false, message: 'Debes seleccionar el idioma del curso.' };
    }
    if (!data.cupoMaximo || Number(data.cupoMaximo) <= 0) {
      return { success: false, message: 'El cupo máximo debe ser mayor a 0.' };
    }

    const existing = data.id ? dbRepository.getActivityById(data.id) : undefined;
    const isEdit = Boolean(existing);

    if (existing) {
      const occupancy = computeCourseOccupancySnapshot(existing, dbRepository.getEnrollments());
      if (Number(data.cupoMaximo) < occupancy.effectiveOccupancy) {
        return {
          success: false,
          code: 'INVALID_CAPACITY',
          message: `No es posible reducir el cupo máximo por debajo de la ocupación vigente (${occupancy.effectiveOccupancy}).`,
        };
      }
    }

    const requestedTeacherId = (data.profesorId ?? existing?.profesorId ?? '').trim();
    const resolvedTeacher = requestedTeacherId
      ? dbRepository.getTeacherById(requestedTeacherId)
      : undefined;
    if (requestedTeacherId && (!resolvedTeacher || resolvedTeacher.activo === false)) {
      return {
        success: false,
        code: 'INVALID_TEACHER_ASSIGNMENT',
        message: 'El docente especificado no existe o se encuentra inactivo.',
      };
    }

    const courseToSave: CelexCourse = {
      id: data.id || `celex-${Date.now()}`,
      nombre: data.nombre.trim(),
      idioma: data.idioma || 'Inglés',
      categoria: data.idioma || 'Inglés',
      nivel: data.nivel || 'Básico',
      subnivel: data.subnivel || 'B1',
      codigoGrupo: data.codigoGrupo || existing?.codigoGrupo,
      modalidad: data.modalidad || 'Regular',
      profesorId: resolvedTeacher ? resolvedTeacher.id : '',
      profesorNombre: resolvedTeacher ? resolvedTeacher.nombreCompleto : data.profesorNombre,
      cupoMaximo: Number(data.cupoMaximo),
      cupoOcupado: existing ? existing.cupoOcupado : Math.max(0, Number(data.cupoOcupado) || 0),
      salonOEspacio: data.salonOEspacio || 'Aula CELEX UPIICSA',
      dias: data.dias && data.dias.length > 0 ? data.dias : ['Lunes', 'Miércoles'],
      horaInicio: data.horaInicio || '07:00',
      horaFin: data.horaFin || '09:00',
      turno: data.turno || 'Matutino',
      creditosElectiva: Number(data.creditosElectiva) || 3,
      costoInterno: Number(data.costoInterno) || 850,
      costoExterno: Number(data.costoExterno) || 1450,
      descripcion: data.descripcion || '',
      requisitos: data.requisitos || 'Pre-registro validado en línea y comprobante de pago.',
      imagenUrl: data.imagenUrl || 'https://images.unsplash.com/photo-1546410531-bb4caa6b424d?w=600&auto=format&fit=crop&q=80',
      activa: data.activa !== undefined ? data.activa : true,
      semestrePeriodo: data.semestrePeriodo || '2026-2',
      fechaInicio: data.fechaInicio || '10/02/2026',
      fechaFin: data.fechaFin || '18/06/2026',
      fechaExamenDiagnostico: data.fechaExamenDiagnostico || '28/01/2026'
    };

    const activities = dbRepository.getActivities();
    const idx = activities.findIndex((a) => a.id === courseToSave.id);
    const nextActivities = [...activities];
    if (idx >= 0) {
      nextActivities[idx] = courseToSave;
    } else {
      nextActivities.unshift(courseToSave);
    }

    const auditEntry: AuditSecurityLog = {
      id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString().replace('T', ' ').substring(0, 19),
      usuario: `${auth.actor.nombre} (${auth.actor.id})`,
      rol: auth.actor.rol,
      accion: isEdit ? 'ACTUALIZAR_CURSO_CELEX' : 'CREAR_CURSO_CELEX',
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: `${isEdit ? 'Actualizado' : 'Creado'} curso: ${courseToSave.nombre} (${courseToSave.idioma} - ${courseToSave.subnivel}).`,
      modulo: 'CELEX',
      nivelSeguridad: 'SUCCESS',
      actorId: auth.actor.id,
      entidad: 'CelexCourse',
      entidadId: courseToSave.id,
      estadoAnterior: existing ? (existing.activa ? 'ACTIVO' : 'INACTIVO') : undefined,
      estadoPosterior: courseToSave.activa ? 'ACTIVO' : 'INACTIVO',
      resultado: 'PERMITIDO',
      origenEntorno: 'DEMO_ISOLATED_LOCAL',
    };

    try {
      dbRepository.commitCoherentBatch({
        activities: nextActivities,
        auditLogs: [auditEntry, ...dbRepository.getAuditLogs()],
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error de persistencia local al guardar el curso.',
      };
    }

    return {
      success: true,
      message: isEdit ? 'Curso actualizado exitosamente.' : 'Curso de idioma creado en el catálogo.',
      activity: courseToSave
    };
  }

  /**
   * Bloquea el borrado físico peligroso (F.2.6):
   * - Rechaza si existen inscripciones o solicitudes activas.
   * - Si no hay dependencias activas, desactiva lógicamente (activa = false)
   *   preservando todas las referencias históricas sin invocar deleteActivity físico.
   */
  public deleteActivity(
    id: string,
    motivo?: string,
    options?: AuthorizationOptions
  ): { success: boolean; code?: string; message: string } {
    const auth = authorizeLocalOperation('COURSES_DEACTIVATE', options);
    if (!auth.ok) {
      return { success: false, code: auth.code, message: auth.error };
    }

    const activities = dbRepository.getActivities();
    const index = activities.findIndex((a) => a.id === id);
    if (index < 0) {
      return { success: false, code: 'COURSE_NOT_FOUND', message: 'Curso no encontrado.' };
    }
    const act = activities[index];

    const enrollments = dbRepository.getEnrollments().filter((e) => e.actividadId === id);
    const activeEnrollments = enrollments.filter(
      (e) => e.estado === 'INSCRITO' || e.estado === 'EN_CURSO'
    );
    const activeRequests = dbRepository
      .getRequests()
      .filter(
        (r) =>
          r.cursoId === id &&
          (r.estado === 'REGISTRADA' ||
            r.estado === 'EN_REVISION' ||
            r.estado === 'REQUIERE_CORRECCION' ||
            r.estado === 'APROBADA')
      );

    if (activeEnrollments.length > 0 || activeRequests.length > 0) {
      return {
        success: false,
        code: 'PHYSICAL_DELETE_BLOCKED_ACTIVE_DEPENDENCIES',
        message:
          'Borrado físico bloqueado: el curso cuenta con inscripciones o solicitudes activas que deben resolverse antes de desactivarlo.',
      };
    }

    const hasHistoricalRefs =
      enrollments.length > 0 ||
      dbRepository.getRequests().some((r) => r.cursoId === id);

    if (hasHistoricalRefs) {
      return {
        success: false,
        code: 'PHYSICAL_DELETE_BLOCKED_HISTORICAL_REFERENCES',
        message:
          'Borrado físico bloqueado: el curso posee referencias históricas (inscripciones o solicitudes previas). Utiliza la desactivación lógica desde Coordinación.',
      };
    }

    const cleanReason = (motivo || '').trim() || 'Desactivación lógica autorizada de curso sin referencias activas.';
    const nextActivities = [...activities];
    nextActivities[index] = { ...act, activa: false };

    const auditEntry: AuditSecurityLog = {
      id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString().replace('T', ' ').substring(0, 19),
      usuario: `${auth.actor.nombre} (${auth.actor.id})`,
      rol: auth.actor.rol,
      accion: 'DESACTIVAR_CURSO_CELEX',
      ipOrigen: 'LOCAL_DEMO_SIN_IP',
      detalles: `Desactivado lógicamente curso ${act.nombre} (${act.id}) conservando el registro en catálogo.`,
      modulo: 'CELEX',
      nivelSeguridad: 'WARNING',
      actorId: auth.actor.id,
      entidad: 'CelexCourse',
      entidadId: act.id,
      estadoAnterior: act.activa ? 'ACTIVO' : 'INACTIVO',
      estadoPosterior: 'INACTIVO',
      motivo: cleanReason,
      resultado: 'PERMITIDO',
      origenEntorno: 'DEMO_ISOLATED_LOCAL',
    };

    try {
      dbRepository.commitCoherentBatch({
        activities: nextActivities,
        auditLogs: [auditEntry, ...dbRepository.getAuditLogs()],
      });
    } catch {
      return {
        success: false,
        code: 'PERSISTENCE_ERROR',
        message: 'Error de persistencia local al desactivar el curso.',
      };
    }

    return {
      success: true,
      message: 'Curso desactivado lógicamente (borrado físico bloqueado para proteger trazabilidad).',
    };
  }

  public getSystemMetrics() {
    const courses = this.getAllActivities();
    const students = dbRepository.getStudents();
    const teachers = dbRepository.getTeachers();
    const enrollments = dbRepository.getEnrollments();
    const requests = dbRepository.getRequests();

    const totalCupo = courses.reduce((acc, c) => acc + c.cupoMaximo, 0);
    const cupoOcupado = courses.reduce((acc, c) => acc + c.cupoOcupado, 0);
    const porcentajeOcupacion = totalCupo > 0 ? Math.round((cupoOcupado / totalCupo) * 100) : 0;

    const pendingRequests = requests.filter(r => r.estado === 'EN_REVISION' || r.estado === 'REGISTRADA').length;
    const correctionRequests = requests.filter(r => r.estado === 'REQUIERE_CORRECCION').length;
    const approvedRequests = requests.filter(r => r.estado === 'APROBADA').length;

    return {
      totalCourses: courses.length,
      totalStudents: students.length,
      totalTeachers: teachers.length,
      totalEnrollments: enrollments.length,
      totalRequests: requests.length,
      pendingRequests,
      correctionRequests,
      approvedRequests,
      totalCupo,
      cupoOcupado,
      porcentajeOcupacion
    };
  }
}

export const activityService = new ActivityService();
