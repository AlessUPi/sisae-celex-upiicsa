// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: COMPONENTES UI REUTILIZABLES DEL PORTAL ADMINISTRATIVO (FASES F.3/F.4)
// ============================================================================

import React from 'react';
import { Clock, ShieldAlert } from 'lucide-react';
import type { PreRegistrationStatus, StudentAdministrativeStatus } from '../../../types';
import type {
  DocumentAvailabilityStatus,
  PaymentValidationStatus,
  RequestEnrollmentConsistency,
} from '../../../layer2_business/adminDocumentAndPaymentRules';
import { StatusBadge, type BadgeTone } from '../teacher/teacherUi';
import type { AdministrativeModuleMeta } from './administrativeTabs';

const REQUEST_STATUS_MAP: Record<PreRegistrationStatus, { label: string; tone: BadgeTone }> = {
  REGISTRADA: { label: 'Registrada', tone: 'neutral' },
  EN_REVISION: { label: 'En revisión', tone: 'info' },
  REQUIERE_CORRECCION: { label: 'Requiere corrección', tone: 'warning' },
  APROBADA: { label: 'Aprobada', tone: 'success' },
  INSCRITA: { label: 'Inscrita', tone: 'success' },
  RECHAZADA: { label: 'Rechazada', tone: 'danger' },
  CANCELADA: { label: 'Cancelada', tone: 'danger' },
};

export const RequestStatusBadge: React.FC<{ estado: PreRegistrationStatus }> = ({ estado }) => {
  const cfg = REQUEST_STATUS_MAP[estado] || { label: estado, tone: 'neutral' as BadgeTone };
  return <StatusBadge label={cfg.label} tone={cfg.tone} />;
};

const STUDENT_ADMIN_STATUS_MAP: Record<
  StudentAdministrativeStatus,
  { label: string; tone: BadgeTone }
> = {
  ACTIVO: { label: 'Activo', tone: 'success' },
  EGRESADO: { label: 'Egresado', tone: 'info' },
  BAJA_TEMPORAL: { label: 'Baja temporal', tone: 'warning' },
  BAJA_DEFINITIVA: { label: 'Baja definitiva', tone: 'danger' },
  SUSPENDIDO: { label: 'Suspendido', tone: 'danger' },
};

export const StudentAdminStatusBadge: React.FC<{ estado: StudentAdministrativeStatus }> = ({
  estado,
}) => {
  const cfg = STUDENT_ADMIN_STATUS_MAP[estado] || { label: estado, tone: 'neutral' as BadgeTone };
  return <StatusBadge label={cfg.label} tone={cfg.tone} />;
};

/**
 * Etiqueta de situación académica real separada del estado administrativo (Sección 8 F.2-R2).
 * Reutiliza estrictamente `resolveRequestEnrollmentConsistency` sin duplicar reglas.
 */
export const AcademicSituationBadge: React.FC<{
  consistency: RequestEnrollmentConsistency;
}> = ({ consistency }) => {
  switch (consistency.scenario) {
    case 'APROBADA_PENDIENTE_INSCRIPCION':
      return <StatusBadge label="Pendiente de inscripción" tone="info" />;
    case 'CON_INSCRIPCION_CONFIRMADA':
      return <StatusBadge label="Inscripción confirmada" tone="success" />;
    case 'CON_INSCRIPCION_HISTORICA_CONCLUIDA':
      return <StatusBadge label="Inscripción histórica concluida" tone="neutral" />;
    case 'CON_INSCRIPCION_CANCELADA':
      return <StatusBadge label="Inscripción cancelada" tone="neutral" />;
    case 'RELACION_INCONSISTENTE_O_AMBIGUA':
      return <StatusBadge label="Revisar integridad" tone="warning" />;
    default:
      return null;
  }
};

const DOC_STATUS_MAP: Record<DocumentAvailabilityStatus, { label: string; tone: BadgeTone }> = {
  NO_ADJUNTADO: { label: 'No adjuntado', tone: 'danger' },
  METADATOS_DISPONIBLES_SIN_BINARIO: { label: 'Solo metadatos', tone: 'info' },
  ARCHIVO_TEMPORAL_DISPONIBLE: { label: 'Temporal disponible', tone: 'info' },
  REVISION_DEMO_REGISTRADA: { label: 'Revisión demo registrada', tone: 'success' },
  CORRECCION_REQUERIDA: { label: 'Corrección requerida', tone: 'warning' },
};

export const DocumentAvailabilityBadge: React.FC<{ status: DocumentAvailabilityStatus }> = ({
  status,
}) => {
  const cfg = DOC_STATUS_MAP[status] || { label: status, tone: 'neutral' as BadgeTone };
  return <StatusBadge label={cfg.label} tone={cfg.tone} />;
};

const PAY_STATUS_MAP: Record<PaymentValidationStatus, { label: string; tone: BadgeTone }> = {
  COMPROBANTE_NO_ADJUNTADO: { label: 'Sin comprobante', tone: 'danger' },
  COMPROBANTE_RECIBIDO: { label: 'Recibido (pendiente)', tone: 'info' },
  REVISION_DEMO_REGISTRADA: { label: 'Revisión demo registrada', tone: 'success' },
  CORRECCION_REQUERIDA: { label: 'Corrección requerida', tone: 'warning' },
};

export const PaymentValidationBadge: React.FC<{ status: PaymentValidationStatus }> = ({
  status,
}) => {
  const cfg = PAY_STATUS_MAP[status] || { label: status, tone: 'neutral' as BadgeTone };
  return <StatusBadge label={cfg.label} tone={cfg.tone} />;
};

export const ResponsiveTableWrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div
    style={{
      width: '100%',
      maxWidth: '100%',
      overflowX: 'auto',
      WebkitOverflowScrolling: 'touch',
      backgroundColor: 'var(--bg-card)',
      border: '1px solid var(--border-color)',
      borderRadius: '8px',
    }}
  >
    {children}
  </div>
);

export const PendingModuleNotice: React.FC<{
  module: AdministrativeModuleMeta;
  onBackHome: () => void;
}> = ({ module, onBackHome }) => (
  <div
    style={{
      backgroundColor: 'var(--bg-card)',
      border: '1px solid var(--border-color)',
      borderRadius: '8px',
      padding: '2rem 1.5rem',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      textAlign: 'center',
      gap: '0.85rem',
    }}
  >
    {module.institutionalDependency ? (
      <ShieldAlert size={34} color="var(--color-warning)" />
    ) : (
      <Clock size={34} color="var(--portal-icon-color)" />
    )}
    <StatusBadge
      label={
        module.institutionalDependency
          ? 'Dependencia institucional requerida'
          : `Módulo programado — ${module.plannedPhase}`
      }
      tone={module.institutionalDependency ? 'warning' : 'info'}
    />
    <h3 style={{ margin: 0, color: 'var(--header-title-color)', fontSize: '1.15rem' }}>
      {module.order}. {module.label}
    </h3>
    <p
      style={{
        margin: 0,
        color: 'var(--text-secondary)',
        fontSize: '0.88rem',
        maxWidth: '560px',
        lineHeight: 1.55,
      }}
    >
      {module.description}
    </p>
    {module.institutionalDependency ? (
      <p
        style={{
          margin: 0,
          color: 'var(--color-warning)',
          fontSize: '0.82rem',
          fontWeight: 600,
          maxWidth: '540px',
        }}
      >
        Este módulo no emite constancias oficiales ni genera folios certificados en el prototipo
        DEMO_ISOLATED hasta contar con formatos, sellos y firmas institucionales autorizados.
      </p>
    ) : (
      <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.8rem', maxWidth: '520px' }}>
        Módulo identificado en el inventario del Portal Administrativo. Su implementación operativa
        corresponde a una subfase posterior autorizada.
      </p>
    )}
    <button
      type="button"
      onClick={onBackHome}
      className="btn btn-secondary btn-sm"
      style={{ marginTop: '0.35rem' }}
    >
      Volver al Inicio administrativo
    </button>
  </div>
);
