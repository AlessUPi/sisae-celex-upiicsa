// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 3: REPOSITORIO LOCAL DEL PORTAL DE COORDINACIÓN (FASE E — MODO DEMO_ISOLATED)
// ============================================================================

import type { CoordinationNotification, CoordinatorProfileOverrides } from '../types';
import { getConfiguredAuthMode, isDemoIsolatedMode } from '../layer2_business/authModeConfig';
import { ModeBlockedRepositoryError } from './dbRepository';

const COORD_PROFILE_STORAGE_KEY = 'sisae_celex_coordinacion_perfil_v1';
const COORD_NOTIFICATIONS_STORAGE_KEY = 'sisae_celex_coordinacion_notificaciones_v1';
const MAX_COORD_NOTIFICATIONS = 200;

type CoordinatorProfileMap = Record<string, CoordinatorProfileOverrides>;

interface CoordinatorNotificationStore {
  notifications: CoordinationNotification[];
}

type CoordinatorNotificationStoreMap = Record<string, CoordinatorNotificationStore>;

/**
 * Repositorio local exclusivo de modo DEMO_ISOLATED para el perfil y
 * las notificaciones del Portal de Coordinación.
 */
class CoordinationRepository {
  private assertDemoWriteAllowed(operation: string): void {
    if (!isDemoIsolatedMode()) {
      throw new ModeBlockedRepositoryError(operation, getConfiguredAuthMode());
    }
  }

  private readProfileMap(): CoordinatorProfileMap {
    if (!isDemoIsolatedMode() || typeof localStorage === 'undefined') {
      return {};
    }
    try {
      const raw = localStorage.getItem(COORD_PROFILE_STORAGE_KEY);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as CoordinatorProfileMap)
        : {};
    } catch {
      return {};
    }
  }

  private writeProfileMap(map: CoordinatorProfileMap): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(COORD_PROFILE_STORAGE_KEY, JSON.stringify(map));
    } catch {
      // Ignorar restricciones de almacenamiento en sandbox
    }
  }

  private readNotificationMap(): CoordinatorNotificationStoreMap {
    if (!isDemoIsolatedMode() || typeof localStorage === 'undefined') {
      return {};
    }
    try {
      const raw = localStorage.getItem(COORD_NOTIFICATIONS_STORAGE_KEY);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as CoordinatorNotificationStoreMap)
        : {};
    } catch {
      return {};
    }
  }

  private writeNotificationMap(map: CoordinatorNotificationStoreMap): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(COORD_NOTIFICATIONS_STORAGE_KEY, JSON.stringify(map));
    } catch {
      // Ignorar restricciones de almacenamiento en sandbox
    }
  }

  /**
   * Consulta los campos editables autorizados del perfil de coordinación.
   */
  public getProfileOverrides(coordinatorId: string): CoordinatorProfileOverrides {
    if (!isDemoIsolatedMode() || !coordinatorId) {
      return { telefono: '', extension: '', horarioAtencion: '' };
    }
    const map = this.readProfileMap();
    const existing = map[coordinatorId];
    if (!existing) {
      return { telefono: '', extension: '', horarioAtencion: '' };
    }
    return {
      telefono: existing.telefono || '',
      extension: existing.extension || '',
      horarioAtencion: existing.horarioAtencion || '',
      actualizadoEn: existing.actualizadoEn,
    };
  }

  /**
   * Guarda únicamente los campos editables autorizados del perfil de coordinación.
   */
  public saveProfileOverrides(
    coordinatorId: string,
    overrides: CoordinatorProfileOverrides
  ): CoordinatorProfileOverrides {
    this.assertDemoWriteAllowed('coordinationRepository.saveProfileOverrides');
    const map = this.readProfileMap();
    const next: CoordinatorProfileOverrides = {
      telefono: overrides.telefono || '',
      extension: overrides.extension || '',
      horarioAtencion: overrides.horarioAtencion || '',
      actualizadoEn: overrides.actualizadoEn,
    };
    map[coordinatorId] = next;
    this.writeProfileMap(map);
    return next;
  }

  /**
   * Lista las notificaciones almacenadas para el coordinador ordenadas de más reciente a más antigua.
   */
  public getNotifications(coordinatorId: string): CoordinationNotification[] {
    if (!isDemoIsolatedMode() || !coordinatorId) {
      return [];
    }
    const map = this.readNotificationMap();
    const list = map[coordinatorId]?.notifications;
    if (!Array.isArray(list)) return [];
    return [...list].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  /**
   * Persiste la bandeja de notificaciones de coordinación truncada al límite máximo.
   */
  public saveNotifications(
    coordinatorId: string,
    notifications: CoordinationNotification[]
  ): CoordinationNotification[] {
    this.assertDemoWriteAllowed('coordinationRepository.saveNotifications');
    const map = this.readNotificationMap();
    const sorted = [...notifications]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, MAX_COORD_NOTIFICATIONS);
    map[coordinatorId] = { notifications: sorted };
    this.writeNotificationMap(map);
    return sorted;
  }

  /**
   * Inserta una notificación solo si no existe previamente otra con el mismo identificador.
   */
  public addNotificationIfAbsent(
    coordinatorId: string,
    notification: CoordinationNotification
  ): boolean {
    this.assertDemoWriteAllowed('coordinationRepository.addNotificationIfAbsent');
    const current = this.getNotifications(coordinatorId);
    if (current.some((n) => n.id === notification.id)) {
      return false;
    }
    this.saveNotifications(coordinatorId, [notification, ...current]);
    return true;
  }
}

export const coordinationRepository = new CoordinationRepository();
