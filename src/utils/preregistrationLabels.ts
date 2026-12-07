// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// UTILIDAD CENTRALIZADA DE ETIQUETAS DE PRESENTACIÓN (OBS-P1.4B-002 / OBS-P1.4B-003)
// ============================================================================
// Mapea valores técnicos internos de PostgreSQL a etiquetas comprensibles en UI
// sin alterar jamás los valores persistidos ni las reglas de negocio.
// ============================================================================

const PREREGISTRATION_STATUS_LABELS: Record<string, string> = {
  REGISTRADA: 'Registrada',
  EN_REVISION: 'En revisión',
  REQUIERE_CORRECCION: 'Requiere corrección',
  APROBADA: 'Aprobada',
  INSCRITA: 'Inscrita',
  RECHAZADA: 'Rechazada',
  CANCELADA: 'Cancelada',
};

const DOCUMENT_REVIEW_STATUS_LABELS: Record<string, string> = {
  NO_ADJUNTADO: 'No adjuntado',
  RECIBIDO: 'Recibido',
  VALIDADO: 'Validado',
  OBSERVADO: 'Observado',
  RECHAZADO: 'Rechazado',
};

const PAYMENT_REVIEW_STATUS_LABELS: Record<string, string> = {
  NO_ADJUNTADO: 'No adjuntado',
  RECIBIDO: 'Recibido',
  ACREDITADO: 'Acreditado',
  OBSERVADO: 'Observado',
  RECHAZADO: 'Rechazado',
};

const ENROLLMENT_STATUS_LABELS: Record<string, string> = {
  INSCRITO: 'Inscrito',
  EN_CURSO: 'En curso',
  ACREDITADO: 'Acreditado',
  NO_ACREDITADO: 'No acreditado',
  CANCELADO: 'Cancelado',
};

function humanizeFallback(raw: string): string {
  const clean = raw.trim();
  if (!clean) return '—';
  const lower = clean.toLowerCase().replace(/_/g, ' ');
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function formatPreregistrationStatusLabel(status: string | null | undefined): string {
  const key = (status ?? '').trim().toUpperCase();
  return PREREGISTRATION_STATUS_LABELS[key] ?? humanizeFallback(status ?? '');
}

export function formatDocumentReviewStatusLabel(status: string | null | undefined): string {
  const key = (status ?? '').trim().toUpperCase();
  return DOCUMENT_REVIEW_STATUS_LABELS[key] ?? humanizeFallback(status ?? '');
}

export function formatPaymentReviewStatusLabel(status: string | null | undefined): string {
  const key = (status ?? '').trim().toUpperCase();
  return PAYMENT_REVIEW_STATUS_LABELS[key] ?? humanizeFallback(status ?? '');
}

export function formatEnrollmentStatusLabel(status: string | null | undefined): string {
  const key = (status ?? '').trim().toUpperCase();
  return ENROLLMENT_STATUS_LABELS[key] ?? humanizeFallback(status ?? '');
}

export function formatAspiranteTypeLabel(tipo: string | null | undefined): string {
  const key = (tipo ?? '').trim().toUpperCase();
  if (key === 'EXTERNO') return 'Externo';
  if (key === 'INTERNO_IPN') return 'IPN';
  return '—';
}

const HISTORY_ACTION_LABELS: Record<string, string> = {
  SOLICITUD_REGISTRADA: 'Solicitud registrada',
  CORRECCION_REENVIADA: 'Corrección reenviada por alumno',
  SOLICITUD_CANCELADA_POR_ALUMNO: 'Solicitud cancelada por alumno',
  REVISION_DOCUMENTO_VALIDADO: 'Identificación validada',
  REVISION_DOCUMENTO_OBSERVADO: 'Identificación observada',
  REVISION_DOCUMENTO_RECHAZADO: 'Identificación rechazada',
  REVISION_PAGO_ACREDITADO: 'Comprobante de pago acreditado',
  REVISION_PAGO_OBSERVADO: 'Comprobante de pago observado',
  REVISION_PAGO_RECHAZADO: 'Comprobante de pago rechazado',
  SOLICITUD_REGISTRADA_NUEVA: 'Solicitud registrada',
  SOLICITUD_EN_REVISION: 'Solicitud en revisión',
  SOLICITUD_REQUIERE_CORRECCION: 'Corrección solicitada por Ventanilla',
  SOLICITUD_APROBADA: 'Solicitud aprobada (cupo reservado)',
  SOLICITUD_RECHAZADA: 'Solicitud rechazada',
  SOLICITUD_CANCELADA: 'Solicitud cancelada por Ventanilla',
  SOLICITUD_INSCRITA: 'Inscripción confirmada',
  INSCRIPCION_CONFIRMADA: 'Inscripción confirmada',
  PREREGISTRATION_SUBMITTED: 'Solicitud registrada',
  PREREGISTRATION_VOUCHER_RESUBMITTED: 'Corrección reenviada por alumno',
  PREREGISTRATION_CANCELLED_BY_STUDENT: 'Solicitud cancelada por alumno',
  PREREGISTRATION_DOCUMENT_REVIEWED: 'Revisión de identificación',
  PREREGISTRATION_PAYMENT_REVIEWED: 'Revisión de comprobante de pago',
  PREREGISTRATION_STATUS_UPDATED: 'Actualización de estado de solicitud',
  PREREGISTRATION_APPROVED: 'Solicitud aprobada (cupo reservado)',
  PREREGISTRATION_REJECTED: 'Solicitud rechazada',
  PREREGISTRATION_CANCELLED: 'Solicitud cancelada',
  PREREGISTRATION_CORRECTION_REQUESTED: 'Corrección solicitada por Ventanilla',
  ENROLLMENT_CONFIRMED: 'Inscripción confirmada',
  ENROLLMENT_CANCELLED: 'Inscripción cancelada',
};

const ACTOR_ROLE_LABELS: Record<string, string> = {
  ALUMNO: 'Alumno',
  ADMINISTRATIVO: 'Administrativo (Ventanilla)',
  COORDINADOR: 'Coordinador',
  ADMIN: 'Administrador',
  DOCENTE: 'Docente',
};

const CORRECTED_FIELD_LABELS: Record<string, string> = {
  referencia: 'Referencia de pago',
  numeroreferenciapago: 'Referencia de pago',
  comprobante: 'Comprobante de pago',
  comprobantepago: 'Comprobante de pago',
  identificacion: 'Identificación',
  documento: 'Identificación',
};

export function formatHistoryActionLabel(action: string | null | undefined): string {
  const key = (action ?? '').trim().toUpperCase();
  if (!key) return 'Movimiento registrado';
  return HISTORY_ACTION_LABELS[key] ?? humanizeFallback(action ?? '');
}

export function formatHistoryStatusLabel(status: string | null | undefined): string {
  const key = (status ?? '').trim().toUpperCase();
  if (!key) return '—';
  return (
    PREREGISTRATION_STATUS_LABELS[key] ??
    DOCUMENT_REVIEW_STATUS_LABELS[key] ??
    PAYMENT_REVIEW_STATUS_LABELS[key] ??
    ENROLLMENT_STATUS_LABELS[key] ??
    humanizeFallback(status ?? '')
  );
}

export function formatActorRoleLabel(role: string | null | undefined): string {
  const key = (role ?? '').trim().toUpperCase();
  if (!key) return 'Sin rol registrado';
  return ACTOR_ROLE_LABELS[key] ?? humanizeFallback(role ?? '');
}

export function formatCorrectedFieldLabel(field: string | null | undefined): string {
  const key = (field ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!key) return 'Documento';
  return CORRECTED_FIELD_LABELS[key] ?? humanizeFallback(field ?? '');
}

export function formatHistoryDateTime(raw: string | null | undefined): string {
  const clean = (raw ?? '').trim();
  if (!clean) return 'Sin fecha registrada';
  // Si solo existe fecha YYYY-MM-DD (sin hora), no inventar una hora
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return clean;
  }
  const date = new Date(clean);
  if (Number.isNaN(date.getTime())) {
    return clean;
  }
  try {
    return new Intl.DateTimeFormat('es-MX', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toISOString().replace('T', ' ').slice(0, 19);
  }
}
