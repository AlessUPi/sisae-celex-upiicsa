// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 3: REPOSITORIO LOCAL DEL PORTAL DOCENTE (MODO DEMO_ISOLATED)
// ============================================================================

import type { AttendanceRecord, TeacherNotification } from '../types';
import { getConfiguredAuthMode, isDemoIsolatedMode } from '../layer2_business/authModeConfig';
import { ModeBlockedRepositoryError } from './dbRepository';

const ATTENDANCE_STORAGE_KEY = 'sisae_celex_asistencias_v1';
const TEACHER_NOTIFICATIONS_STORAGE_KEY = 'sisae_celex_docente_notificaciones_v1';

export interface TeacherNotificationStore {
  notifications: TeacherNotification[];
  notifiedEnrollmentIds: string[];
}

type TeacherNotificationStoreMap = Record<string, TeacherNotificationStore>;

export interface AttendanceFilter {
  groupId?: string;
  enrollmentId?: string;
  fecha?: string;
}

/**
 * Repositorio local exclusivo de modo DEMO_ISOLATED para asistencias y notificaciones docentes.
 */
class TeacherPortalRepository {
  private assertDemoWriteAllowed(operation: string): void {
    if (!isDemoIsolatedMode()) {
      throw new ModeBlockedRepositoryError(operation, getConfiguredAuthMode());
    }
  }

  private readAllAttendance(): AttendanceRecord[] {
    if (!isDemoIsolatedMode() || typeof localStorage === 'undefined') {
      return [];
    }
    try {
      const raw = localStorage.getItem(ATTENDANCE_STORAGE_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as AttendanceRecord[]) : [];
    } catch {
      return [];
    }
  }

  private writeAllAttendance(records: AttendanceRecord[]): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(ATTENDANCE_STORAGE_KEY, JSON.stringify(records));
    } catch {
      // Ignorar restricciones de almacenamiento en sandbox
    }
  }

  /**
   * Consulta registros de asistencia filtrados opcionalmente por grupo, inscripción o fecha.
   */
  public getAttendance(filter: AttendanceFilter = {}): AttendanceRecord[] {
    if (!isDemoIsolatedMode()) {
      return [];
    }
    return this.readAllAttendance()
      .filter((r) => {
        if (filter.groupId && r.groupId !== filter.groupId) return false;
        if (filter.enrollmentId && r.enrollmentId !== filter.enrollmentId) return false;
        if (filter.fecha && r.fecha !== filter.fecha) return false;
        return true;
      })
      .map((r) => ({ ...r }));
  }

  /**
   * Inserta o actualiza por clave única `id` (`${groupId}|${enrollmentId}|${fecha}`) para evitar duplicados.
   */
  public upsertAttendance(records: AttendanceRecord[]): { created: number; updated: number } {
    this.assertDemoWriteAllowed('teacherPortalRepository.upsertAttendance');
    const existing = this.readAllAttendance();
    const indexById = new Map<string, number>();
    existing.forEach((rec, idx) => indexById.set(rec.id, idx));

    let created = 0;
    let updated = 0;
    for (const rec of records) {
      const existingIdx = indexById.get(rec.id);
      if (existingIdx !== undefined) {
        existing[existingIdx] = { ...rec };
        updated++;
      } else {
        indexById.set(rec.id, existing.length);
        existing.push({ ...rec });
        created++;
      }
    }

    this.writeAllAttendance(existing);
    return { created, updated };
  }

  private readAllNotificationStores(): TeacherNotificationStoreMap {
    if (!isDemoIsolatedMode() || typeof localStorage === 'undefined') {
      return {};
    }
    try {
      const raw = localStorage.getItem(TEACHER_NOTIFICATIONS_STORAGE_KEY);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as TeacherNotificationStoreMap)
        : {};
    } catch {
      return {};
    }
  }

  /**
   * Retorna el almacén de notificaciones de un docente específico.
   */
  public getTeacherStore(teacherId: string): TeacherNotificationStore {
    if (!isDemoIsolatedMode() || !teacherId) {
      return { notifications: [], notifiedEnrollmentIds: [] };
    }
    const map = this.readAllNotificationStores();
    const entry = map[teacherId];
    if (!entry) {
      return { notifications: [], notifiedEnrollmentIds: [] };
    }
    return {
      notifications: Array.isArray(entry.notifications) ? entry.notifications.map((n) => ({ ...n })) : [],
      notifiedEnrollmentIds: Array.isArray(entry.notifiedEnrollmentIds) ? [...entry.notifiedEnrollmentIds] : [],
    };
  }

  /**
   * Persiste las notificaciones y el historial de inscripciones notificadas de un docente.
   */
  public saveTeacherStore(teacherId: string, store: TeacherNotificationStore): void {
    this.assertDemoWriteAllowed('teacherPortalRepository.saveTeacherStore');
    if (!teacherId || typeof localStorage === 'undefined') return;
    const map = this.readAllNotificationStores();
    map[teacherId] = {
      notifications: store.notifications.map((n) => ({ ...n })),
      notifiedEnrollmentIds: [...new Set(store.notifiedEnrollmentIds)],
    };
    try {
      localStorage.setItem(TEACHER_NOTIFICATIONS_STORAGE_KEY, JSON.stringify(map));
    } catch {
      // Ignorar restricciones de almacenamiento en sandbox
    }
  }
}

export const teacherPortalRepository = new TeacherPortalRepository();
