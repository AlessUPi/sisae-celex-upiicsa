// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: LÓGICA DE NEGOCIO - NOTIFICACIONES DEL PORTAL DEL ALUMNO
// ============================================================================

import { notificationRepository } from '../layer3_data/notificationRepository';
import { authService } from './authService';
import { layerLogger } from './layerLogger';
import type {
  NotificationCategory,
  NotificationFilterStatus,
  StudentNotification
} from '../types';

export const NOTIFICATION_CATEGORIES: NotificationCategory[] = [
  'Prerregistro e inscripciones',
  'Pagos y comprobantes',
  'Documentación',
  'Servicios académicos',
  'Comunicados institucionales',
  'Seguridad y cuenta'
];

export interface NotificationSummary {
  total: number;
  unread: number;
  attention: number;
}

class NotificationService {
  private listeners: (() => void)[] = [];

  public subscribe(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  private notifyListeners(): void {
    this.listeners.forEach(l => l());
  }

  /**
   * Obtiene el identificador único del usuario autenticado en Capa 2.
   * Garantiza el aislamiento estricto entre cuentas de alumnos.
   */
  private getCurrentRecipientId(): string | null {
    const session = authService.getSession();
    if (!session.isAuthenticated || !session.user) {
      return null;
    }
    return (session.user.identificador || session.user.id || '').trim() || null;
  }

  /**
   * Retorna todas las notificaciones del alumno autenticado ordenadas cronológicamente
   * (más recientes primero).
   */
  public getNotificationsForCurrentUser(
    statusFilter: NotificationFilterStatus = 'TODAS',
    categoryFilter: NotificationCategory | 'TODAS' = 'TODAS'
  ): {
    notifications: StudentNotification[];
    summary: NotificationSummary;
    recipientId: string | null;
  } {
    const recipientId = this.getCurrentRecipientId();
    if (!recipientId) {
      return {
        notifications: [],
        summary: { total: 0, unread: 0, attention: 0 },
        recipientId: null
      };
    }

    const allForUser = notificationRepository
      .getByRecipient(recipientId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const summary: NotificationSummary = {
      total: allForUser.length,
      unread: allForUser.filter(n => !n.isRead).length,
      attention: allForUser.filter(n => !n.isRead && (n.requiresAttention || n.priority === 'ALTA')).length
    };

    const filtered = allForUser.filter(n => {
      if (statusFilter === 'SIN_LEER' && n.isRead) return false;
      if (statusFilter === 'LEIDAS' && !n.isRead) return false;
      if (categoryFilter !== 'TODAS' && n.category !== categoryFilter) return false;
      return true;
    });

    return { notifications: filtered, summary, recipientId };
  }

  /**
   * Marca una notificación individual del usuario autenticado como leída.
   */
  public markAsRead(notificationId: string): { success: boolean; updated?: StudentNotification } {
    const recipientId = this.getCurrentRecipientId();
    if (!recipientId) {
      return { success: false };
    }

    const allForUser = notificationRepository.getByRecipient(recipientId);
    const target = allForUser.find(n => n.id === notificationId);
    if (!target) {
      return { success: false };
    }

    if (!target.isRead) {
      target.isRead = true;
      notificationRepository.saveForRecipient(recipientId, allForUser);
      layerLogger.addLog(
        'CAPA_2_NEGOCIO',
        'NOTIFICATION_MARK_READ',
        `Notificación marcada como leída (${notificationId}) para ${recipientId}`,
        { notificationId, recipientId },
        'SUCCESS',
        2
      );
      this.notifyListeners();
    }

    return { success: true, updated: target };
  }

  /**
   * Marca todas las notificaciones del usuario autenticado como leídas.
   */
  public markAllAsRead(): { success: boolean; markedCount: number } {
    const recipientId = this.getCurrentRecipientId();
    if (!recipientId) {
      return { success: false, markedCount: 0 };
    }

    const allForUser = notificationRepository.getByRecipient(recipientId);
    let markedCount = 0;
    const updatedList = allForUser.map(n => {
      if (!n.isRead) {
        markedCount++;
        return { ...n, isRead: true };
      }
      return n;
    });

    if (markedCount > 0) {
      notificationRepository.saveForRecipient(recipientId, updatedList);
      layerLogger.addLog(
        'CAPA_2_NEGOCIO',
        'NOTIFICATIONS_MARK_ALL_READ',
        `${markedCount} notificaciones marcadas como leídas para ${recipientId}`,
        { markedCount, recipientId },
        'SUCCESS',
        2
      );
      this.notifyListeners();
    }

    return { success: true, markedCount };
  }
}

export const notificationService = new NotificationService();
