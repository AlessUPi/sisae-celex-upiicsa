// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 3: ACCESO A DATOS - REPOSITORIO DE NOTIFICACIONES (DEMO ACADÉMICA)
// ============================================================================
// Persistencia local aislada por identificador de usuario (entorno de demostración).
// Desacoplado de la interfaz para permitir futura integración directa con Supabase.

import type { StudentNotification } from '../types';
import { getConfiguredAuthMode, isDemoIsolatedMode } from '../layer2_business/authModeConfig';
import { ModeBlockedRepositoryError } from './dbRepository';

const NOTIFICATIONS_STORAGE_KEY = 'sisae_celex_notifications_by_user_v1';

/**
 * Datos ficticios de demostración académica por destinatario.
 * No contiene información personal real ni simula integraciones externas operativas.
 */
const DEMO_NOTIFICATIONS_SEED: StudentNotification[] = [
  // =========================================================================
  // DESTINATARIO 1: 2023600123 (Alumno Interno IPN - Daniel Hernández)
  // =========================================================================
  {
    id: 'notif-2023600123-01',
    recipientId: '2023600123',
    title: 'Solicitud de corrección de comprobante bancario',
    description: 'Se detectó una observación en la referencia del comprobante adjunto.',
    detail: 'El área de Control Escolar CELEX revisó el comprobante del folio SISAE-CELEX-2026-0842 y solicita verificar que la imagen del voucher BBVA (Convenio CIE 1849201) muestre claramente la línea de captura y fecha de pago antes del cierre de periodo.',
    category: 'Pagos y comprobantes',
    createdAt: '2026-11-30T11:20:00-06:00',
    priority: 'ALTA',
    requiresAttention: true,
    isRead: false,
    relatedReference: 'SISAE-CELEX-2026-0842',
    targetTab: 'comprobantes',
    targetLabel: 'Revisar comprobante en Comprobantes'
  },
  {
    id: 'notif-2023600123-02',
    recipientId: '2023600123',
    title: 'Asignación de grupo y horario disponible',
    description: 'Tu grupo ING-I2-01 y salón han sido asignados para el ciclo 2026-2.',
    detail: 'Se ha confirmado tu asignación al grupo ING-I2-01 (Inglés Intermedio 2) en el Edificio CELEX, Aula B-204, en horario Lunes y Miércoles de 09:00 a 11:00 hrs con el Mtro. Robert Vance Gallagher.',
    category: 'Servicios académicos',
    createdAt: '2026-11-30T09:45:00-06:00',
    priority: 'MEDIA',
    requiresAttention: true,
    isRead: false,
    relatedReference: 'ING-I2-01',
    targetTab: 'horarios',
    targetLabel: 'Consultar grupo y horario'
  },
  {
    id: 'notif-2023600123-03',
    recipientId: '2023600123',
    title: 'Confirmación de inscripción acreditada',
    description: 'Tu inscripción al módulo Inglés Intermedio 2 quedó registrada en el sistema.',
    detail: 'El departamento escolar CELEX UPIICSA ha completado el alta oficial de tu inscripción para el periodo 2026-2. Puedes consultar el resumen de tu situación académica y calificaciones desde tu portal.',
    category: 'Prerregistro e inscripciones',
    createdAt: '2026-11-29T16:30:00-06:00',
    priority: 'MEDIA',
    requiresAttention: false,
    isRead: false,
    relatedReference: 'SISAE-CELEX-2026-0842',
    targetTab: 'calificaciones',
    targetLabel: 'Ir a Calificaciones'
  },
  {
    id: 'notif-2023600123-04',
    recipientId: '2023600123',
    title: 'Validación administrativa completada',
    description: 'Tu expediente de prerregistro fue revisado por ventanilla escolar.',
    detail: 'Personal administrativo de ventanilla CELEX validó el cumplimiento de los requisitos académicos de ingreso correspondientes al nivel solicitado para el ciclo vigente.',
    category: 'Prerregistro e inscripciones',
    createdAt: '2026-11-29T13:10:00-06:00',
    priority: 'MEDIA',
    requiresAttention: false,
    isRead: true,
    relatedReference: 'SISAE-CELEX-2026-0842',
    targetTab: 'solicitudes',
    targetLabel: 'Ver estado en Mis solicitudes'
  },
  {
    id: 'notif-2023600123-05',
    recipientId: '2023600123',
    title: 'Publicación del calendario escolar CELEX 2026-2',
    description: 'Consulta las fechas oficiales de evaluaciones ordinarias y reinscripción.',
    detail: 'La Coordinación del CELEX UPIICSA publicó el calendario oficial de actividades académicas para el semestre 2026-2, incluyendo periodos de examen medio, examen final y emisión de constancias.',
    category: 'Comunicados institucionales',
    createdAt: '2026-11-28T10:00:00-06:00',
    priority: 'BAJA',
    requiresAttention: false,
    isRead: true
  },
  {
    id: 'notif-2023600123-06',
    recipientId: '2023600123',
    title: 'Recepción de documentación digital',
    description: 'Tus archivos de identificación y comprobante escolar fueron recibidos.',
    detail: 'El sistema registró correctamente la carga digital de tu credencial vigente IPN y documentación de respaldo para su cotejo administrativo en el módulo CELEX.',
    category: 'Documentación',
    createdAt: '2026-11-27T17:15:00-06:00',
    priority: 'BAJA',
    requiresAttention: false,
    isRead: true,
    relatedReference: 'DOC-2023600123'
  },
  {
    id: 'notif-2023600123-07',
    recipientId: '2023600123',
    title: 'Confirmación de solicitud de prerregistro',
    description: 'Se generó el folio SISAE-CELEX-2026-0842 para tu trámite de idioma.',
    detail: 'Tu solicitud de prerregistro fue registrada en el entorno académico SISAE-CELEX. Conserva tu folio para dar seguimiento al proceso de validación escolar.',
    category: 'Prerregistro e inscripciones',
    createdAt: '2026-11-26T12:00:00-06:00',
    priority: 'MEDIA',
    requiresAttention: false,
    isRead: true,
    relatedReference: 'SISAE-CELEX-2026-0842',
    targetTab: 'inicio',
    targetLabel: 'Ir al resumen del portal'
  },
  {
    id: 'notif-2023600123-08',
    recipientId: '2023600123',
    title: 'Verificación de datos de contacto de la cuenta',
    description: 'Revisa que tu correo y teléfono estén actualizados para avisos escolares.',
    detail: 'Te recomendamos confirmar que tu correo electrónico y teléfono de contacto en Mi perfil se encuentren vigentes para recibir oportunamente avisos académicos simulados.',
    category: 'Seguridad y cuenta',
    createdAt: '2026-11-25T09:00:00-06:00',
    priority: 'BAJA',
    requiresAttention: false,
    isRead: true,
    targetTab: 'perfil',
    targetLabel: 'Ir a Mi perfil'
  },

  // =========================================================================
  // DESTINATARIO 2: 2022600790 (Alumno SAES - Alejandro Avila Morales)
  // =========================================================================
  {
    id: 'notif-2022600790-01',
    recipientId: '2022600790',
    title: 'Constancia de nivel Inglés B2 disponible',
    description: 'Tu constancia institucional cuenta con folio de validación registrado.',
    detail: 'Puedes consultar y descargar el documento simulado de acreditación de nivel Inglés B2 desde la sección de Constancias para trámites de titulación en UPIICSA.',
    category: 'Servicios académicos',
    createdAt: '2026-11-30T10:15:00-06:00',
    priority: 'ALTA',
    requiresAttention: true,
    isRead: false,
    relatedReference: 'IPN-UPIICSA-CELEX-2025-0419',
    targetTab: 'constancias',
    targetLabel: 'Ir a Constancias'
  },
  {
    id: 'notif-2022600790-02',
    recipientId: '2022600790',
    title: 'Confirmación de inscripción al Taller TOEFL ITP',
    description: 'Inscripción validada para preparación de certificación institucional.',
    detail: 'Tu registro al Taller de Preparación TOEFL ITP ha sido confirmado por Control Escolar CELEX. Revisa tu horario asignado en el panel principal.',
    category: 'Prerregistro e inscripciones',
    createdAt: '2026-11-29T14:20:00-06:00',
    priority: 'MEDIA',
    requiresAttention: false,
    isRead: false,
    relatedReference: 'SISAE-CELEX-2026-0715',
    targetTab: 'cursos',
    targetLabel: 'Ver en Mis cursos'
  },
  {
    id: 'notif-2022600790-03',
    recipientId: '2022600790',
    title: 'Publicación del calendario escolar CELEX 2026-2',
    description: 'Consulta las fechas de aplicación de evaluaciones ordinarias.',
    detail: 'La Coordinación CELEX UPIICSA publicó las fechas límite de captura de calificaciones ordinarias y trámites escolares para el semestre 2026-2.',
    category: 'Comunicados institucionales',
    createdAt: '2026-11-28T09:00:00-06:00',
    priority: 'BAJA',
    requiresAttention: false,
    isRead: true
  },
  {
    id: 'notif-2022600790-04',
    recipientId: '2022600790',
    title: 'Revisión de datos institucionales SAES',
    description: 'Verifica la información de tu boleta y unidad académica en Mi perfil.',
    detail: 'Confirma que tus datos de contacto estén actualizados en la sección Mi perfil del portal del alumno.',
    category: 'Seguridad y cuenta',
    createdAt: '2026-11-26T11:30:00-06:00',
    priority: 'BAJA',
    requiresAttention: false,
    isRead: true,
    targetTab: 'perfil',
    targetLabel: 'Ir a Mi perfil'
  },

  // =========================================================================
  // DESTINATARIO 3: ROAA980512RB1 (Aspirante Externo)
  // =========================================================================
  {
    id: 'notif-ROAA980512RB1-01',
    recipientId: 'ROAA980512RB1',
    title: 'Solicitud de corrección de comprobante bancario (Público Externo)',
    description: 'Verifica que el monto cubierto corresponda a la cuota de público externo.',
    detail: 'El área administrativa detectó que el comprobante del folio SISAE-CELEX-2026-0911 requiere revisión de referencia bancaria BBVA para la cuota de público externo ($1,450.00 MXN).',
    category: 'Pagos y comprobantes',
    createdAt: '2026-11-30T12:05:00-06:00',
    priority: 'ALTA',
    requiresAttention: true,
    isRead: false,
    relatedReference: 'SISAE-CELEX-2026-0911',
    targetTab: 'comprobantes',
    targetLabel: 'Revisar comprobante en Comprobantes'
  },
  {
    id: 'notif-ROAA980512RB1-02',
    recipientId: 'ROAA980512RB1',
    title: 'Recepción de documentación de aspirante externo',
    description: 'Se recibió tu identificación oficial y RFC para registro CELEX.',
    detail: 'Tu documentación de ingreso como público externo fue almacenada en el expediente académico de demostración para su validación administrativa.',
    category: 'Documentación',
    createdAt: '2026-11-29T15:40:00-06:00',
    priority: 'MEDIA',
    requiresAttention: false,
    isRead: false,
    relatedReference: 'SISAE-CELEX-2026-0911',
    targetTab: 'perfil',
    targetLabel: 'Ver Mi perfil'
  },
  {
    id: 'notif-ROAA980512RB1-03',
    recipientId: 'ROAA980512RB1',
    title: 'Confirmación de solicitud de prerregistro externo',
    description: 'Folio SISAE-CELEX-2026-0911 generado para Francés Básico 1.',
    detail: 'Tu prerregistro como aspirante externo en el CELEX UPIICSA ha sido recibido correctamente.',
    category: 'Prerregistro e inscripciones',
    createdAt: '2026-11-28T13:00:00-06:00',
    priority: 'MEDIA',
    requiresAttention: false,
    isRead: true,
    relatedReference: 'SISAE-CELEX-2026-0911',
    targetTab: 'solicitudes',
    targetLabel: 'Consultar en Mis solicitudes'
  }
];

type NotificationStoreMap = Record<string, StudentNotification[]>;

class NotificationRepository {
  private readStore(): NotificationStoreMap {
    try {
      const raw = localStorage.getItem(NOTIFICATIONS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private writeStore(store: NotificationStoreMap): void {
    try {
      localStorage.setItem(NOTIFICATIONS_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Ignorar restricciones de almacenamiento en sandbox
    }
  }

  private normalizeRecipientKey(recipientId: string): string {
    return recipientId.trim().toLowerCase();
  }

  /**
   * Obtiene las notificaciones asociadas exclusivamente al destinatario indicado.
   * Si el usuario aún no tiene registro local, inicializa únicamente sus notificaciones semilla.
   */
  public getByRecipient(recipientId: string): StudentNotification[] {
    if (!isDemoIsolatedMode()) {
      return [];
    }
    const key = this.normalizeRecipientKey(recipientId);
    if (!key) return [];

    const store = this.readStore();
    if (!Object.prototype.hasOwnProperty.call(store, key)) {
      const initialForUser = DEMO_NOTIFICATIONS_SEED
        .filter(n => this.normalizeRecipientKey(n.recipientId) === key)
        .map(n => ({ ...n }));
      store[key] = initialForUser;
      this.writeStore(store);
      return initialForUser;
    }

    return (store[key] || [])
      .filter(n => this.normalizeRecipientKey(n.recipientId) === key)
      .map(n => ({ ...n }));
  }

  /**
   * Persiste la lista actualizada de notificaciones para un destinatario específico.
   */
  public saveForRecipient(recipientId: string, notifications: StudentNotification[]): void {
    if (!isDemoIsolatedMode()) {
      throw new ModeBlockedRepositoryError('notificationRepository.saveForRecipient', getConfiguredAuthMode());
    }
    const key = this.normalizeRecipientKey(recipientId);
    if (!key) return;

    const store = this.readStore();
    store[key] = notifications
      .filter(n => this.normalizeRecipientKey(n.recipientId) === key)
      .map(n => ({ ...n }));
    this.writeStore(store);
  }

  /**
   * Prepara en memoria la actualización serializada del almacén de notificaciones para
   * incluirse dentro de `dbRepository.commitCoherentBatch` (F.3.7). Evita notificaciones
   * falsas ante fallos de persistencia y deduplica por `notification.id`.
   */
  public prepareAppendStorageEntry(
    recipientId: string,
    notification: StudentNotification
  ): { key: string; serialized: string } | null {
    if (!isDemoIsolatedMode()) {
      throw new ModeBlockedRepositoryError(
        'notificationRepository.prepareAppendStorageEntry',
        getConfiguredAuthMode()
      );
    }
    const key = this.normalizeRecipientKey(recipientId);
    if (!key) return null;

    const currentForUser = this.getByRecipient(recipientId);
    const exists = currentForUser.some((n) => n.id === notification.id);
    const nextForUser = exists ? currentForUser : [{ ...notification }, ...currentForUser];
    const store = this.readStore();
    store[key] = nextForUser;

    return {
      key: NOTIFICATIONS_STORAGE_KEY,
      serialized: JSON.stringify(store),
    };
  }
}

export const notificationRepository = new NotificationRepository();
