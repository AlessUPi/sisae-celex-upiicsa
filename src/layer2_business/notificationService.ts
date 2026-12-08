// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 2: LÓGICA DE NEGOCIO - NOTIFICACIONES DEL PORTAL DEL ALUMNO
// ============================================================================

import { notificationRepository } from '../layer3_data/notificationRepository';
import { dbRepository } from '../layer3_data/dbRepository';
import { resolveRequestEnrollmentConsistency } from './adminDocumentAndPaymentRules';
import { authService } from './authService';
import { layerLogger } from './layerLogger';
import type {
  Enrollment,
  NotificationCategory,
  NotificationFilterStatus,
  PreRegistrationRequest,
  Student,
  StudentNotification,
  StudentPortalFunctionalTab
} from '../types';

const VALID_STUDENT_TABS = new Set<StudentPortalFunctionalTab>([
  'inicio',
  'perfil',
  'oferta',
  'prerregistro',
  'solicitudes',
  'comprobantes',
  'cursos',
  'horarios',
  'calificaciones',
  'historial',
  'notificaciones',
  'ayuda',
]);

function normalizeText(value: string | undefined): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Resuelve de forma determinista el destino interno del Portal del Alumno para una notificación.
 * Evita redirecciones silenciosas a 'inicio' cuando existe un destino válido (p. ej. 'solicitudes'
 * o 'comprobantes'), incluyendo compatibilidad retroactiva con notificaciones ya persistidas en F.2/F.3.
 */
export function resolveStudentNotificationTarget(
  notification: Pick<StudentNotification, 'targetTab' | 'targetLabel' | 'title' | 'category'>
): StudentPortalFunctionalTab | null {
  const declared = notification.targetTab;
  if (declared && declared !== 'inicio' && VALID_STUDENT_TABS.has(declared)) {
    return declared;
  }

  const label = normalizeText(notification.targetLabel);
  const title = normalizeText(notification.title);
  const combined = `${label} ${title}`;

  if (
    label.includes('mis solicitudes') ||
    title.includes('solicitud aprobada') ||
    title.includes('solicitud rechazada') ||
    title.includes('solicitud cancelada') ||
    title.includes('prerregistro')
  ) {
    return 'solicitudes';
  }

  if (
    label.includes('comprobante') ||
    label.includes('atender observacion') ||
    title.includes('correccion') ||
    notification.category === 'Pagos y comprobantes'
  ) {
    return 'comprobantes';
  }

  if (combined.includes('horario')) {
    return 'horarios';
  }

  if (combined.includes('calificacion')) {
    return 'calificaciones';
  }

  if (combined.includes('constancia') || combined.includes('historial') || combined.includes('acreditacion')) {
    return 'historial';
  }

  if (combined.includes('soporte') || combined.includes('ticket') || combined.includes('ayuda')) {
    return 'ayuda';
  }

  if (
    combined.includes('inscripcion acreditada') ||
    combined.includes('confirmacion de inscripcion') ||
    combined.includes('mis cursos')
  ) {
    return 'cursos';
  }

  if (combined.includes('perfil')) {
    return 'perfil';
  }

  if (notification.category === 'Prerregistro e inscripciones') {
    return 'solicitudes';
  }

  if (declared && VALID_STUDENT_TABS.has(declared)) {
    return declared;
  }

  return null;
}

export interface NotificationAcademicClarification {
  kind: 'HISTORICAL_CONCLUDED' | 'ENROLLMENT_CONFIRMED' | 'MISSING_REQUEST_REFERENCE';
  badgeLabel: string;
  message: string;
}

/**
 * Evalúa de forma no destructiva la situación académica actual asociada a una notificación
 * (Sección 6 F.2-R3). Nunca sobrescribe ni elimina la notificación histórica ni su estado de lectura.
 */
export function resolveNotificationAcademicClarification(
  notification: Pick<StudentNotification, 'relatedReference' | 'title' | 'description' | 'detail' | 'category'>,
  requests: readonly PreRegistrationRequest[],
  students: readonly Student[],
  enrollments: readonly Enrollment[]
): NotificationAcademicClarification | null {
  const ref = (notification.relatedReference || '').trim();
  if (!ref) return null;

  const combinedText = normalizeText(
    `${notification.title} ${notification.description} ${notification.detail}`
  );
  const isRequestRelated =
    notification.category === 'Prerregistro e inscripciones' ||
    combinedText.includes('solicitud') ||
    combinedText.includes('pendiente de confirmacion') ||
    combinedText.includes('pendiente de inscripcion');

  if (!isRequestRelated) return null;

  const normalizedRef = ref.toLowerCase();
  const matchedRequest = requests.find(
    (r) => (r.folio || '').trim().toLowerCase() === normalizedRef
  );

  if (!matchedRequest) {
    const matchedEnrollment = enrollments.find(
      (e) => (e.folio || '').trim().toLowerCase() === normalizedRef
    );
    if (matchedEnrollment) {
      return null;
    }
    return {
      kind: 'MISSING_REQUEST_REFERENCE',
      badgeLabel: 'Registro histórico',
      message:
        'La referencia asociada no corresponde a una solicitud activa ni a una inscripción localizable en los registros actuales, por lo que no existe una acción ejecutable vigente sobre este folio (sin asumir que el trámite haya quedado resuelto). El aviso original se conserva íntegro como antecedente histórico.'
    };
  }

  const consistency = resolveRequestEnrollmentConsistency(matchedRequest, students, enrollments);
  const mentionsPending =
    combinedText.includes('pendiente') ||
    combinedText.includes('requiere confirmacion') ||
    combinedText.includes('aprobada administrativamente');

  if (!mentionsPending) return null;

  if (consistency.scenario === 'CON_INSCRIPCION_HISTORICA_CONCLUIDA' && consistency.linkedEnrollment) {
    return {
      kind: 'HISTORICAL_CONCLUDED',
      badgeLabel: 'Inscripción histórica concluida',
      message: `Situación académica actual: el folio ${matchedRequest.folio} cuenta con una inscripción histórica concluida (${consistency.linkedEnrollment.id}, grupo ${consistency.linkedEnrollment.grupo}, estado ACREDITADO). El mensaje original se conserva íntegro como registro histórico.`
    };
  }

  if (consistency.scenario === 'CON_INSCRIPCION_CONFIRMADA' && consistency.linkedEnrollment) {
    return {
      kind: 'ENROLLMENT_CONFIRMED',
      badgeLabel: 'Inscripción confirmada',
      message: `Situación académica actual: la inscripción académica del folio ${matchedRequest.folio} ya se encuentra confirmada (${consistency.linkedEnrollment.id}, grupo ${consistency.linkedEnrollment.grupo}). El mensaje original se conserva íntegro como registro histórico.`
    };
  }

  return null;
}

/**
 * Determina de forma no destructiva si una notificación representa una acción vigente
 * para el alumno (Auditoría residual B — F.2-R3-CLOSE).
 *
 * Distingue explícitamente entre prioridad original (`priority`), estado de lectura (`isRead`),
 * situación de la entidad referenciada y necesidad real de ejecutar una acción actualmente.
 */
export function hasActiveActionableAttention(
  notification: Pick<
    StudentNotification,
    | 'isRead'
    | 'requiresAttention'
    | 'priority'
    | 'relatedReference'
    | 'title'
    | 'description'
    | 'detail'
    | 'category'
  >,
  requests: readonly PreRegistrationRequest[],
  students: readonly Student[],
  enrollments: readonly Enrollment[]
): boolean {
  if (notification.isRead) return false;
  if (!notification.requiresAttention && notification.priority !== 'ALTA') return false;

  const clarification = resolveNotificationAcademicClarification(
    notification,
    requests,
    students,
    enrollments
  );
  if (
    clarification &&
    (clarification.kind === 'MISSING_REQUEST_REFERENCE' ||
      clarification.kind === 'HISTORICAL_CONCLUDED' ||
      clarification.kind === 'ENROLLMENT_CONFIRMED')
  ) {
    return false;
  }

  const ref = (notification.relatedReference || '').trim().toLowerCase();
  if (ref) {
    const matchedRequest = requests.find(
      (r) => (r.folio || '').trim().toLowerCase() === ref
    );
    if (matchedRequest) {
      const combinedText = normalizeText(
        `${notification.title} ${notification.description} ${notification.detail}`
      );
      const isCorrectionNotice =
        notification.category === 'Pagos y comprobantes' ||
        combinedText.includes('correccion') ||
        combinedText.includes('observacion') ||
        combinedText.includes('subsanar');

      if (isCorrectionNotice && matchedRequest.estado !== 'REQUIERE_CORRECCION') {
        return false;
      }
      if (
        matchedRequest.estado === 'RECHAZADA' ||
        matchedRequest.estado === 'CANCELADA' ||
        matchedRequest.estado === 'INSCRITA'
      ) {
        return false;
      }
    }
  }

  return true;
}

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
      .map((n) => {
        const resolved = resolveStudentNotificationTarget(n);
        return resolved ? { ...n, targetTab: resolved } : n;
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const requests = dbRepository.getRequests();
    const students = dbRepository.getStudents();
    const enrollments = dbRepository.getEnrollments();

    const summary: NotificationSummary = {
      total: allForUser.length,
      unread: allForUser.filter(n => !n.isRead).length,
      attention: allForUser.filter(n =>
        hasActiveActionableAttention(n, requests, students, enrollments)
      ).length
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
   * Obtiene aclaración no destructiva de situación académica actual para una notificación,
   * sin alterar el texto original ni su estado de lectura (Sección 6 F.2-R3).
   */
  public getAcademicClarification(
    notification: StudentNotification
  ): NotificationAcademicClarification | null {
    try {
      return resolveNotificationAcademicClarification(
        notification,
        dbRepository.getRequests(),
        dbRepository.getStudents(),
        dbRepository.getEnrollments()
      );
    } catch {
      return null;
    }
  }

  /**
   * Evalúa si una notificación requiere acción vigente del alumno sin alterar su prioridad
   * original, mensaje ni estado de lectura (Auditoría residual B — F.2-R3-CLOSE).
   */
  public isNotificationActionable(notification: StudentNotification): boolean {
    try {
      return hasActiveActionableAttention(
        notification,
        dbRepository.getRequests(),
        dbRepository.getStudents(),
        dbRepository.getEnrollments()
      );
    } catch {
      return !notification.isRead && (notification.requiresAttention || notification.priority === 'ALTA');
    }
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
