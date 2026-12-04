// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: COMPONENTES UI COMPARTIDOS DEL PORTAL DOCENTE
// ============================================================================

import React from 'react';
import { AlertTriangle, BookOpen, CheckCircle2, X } from 'lucide-react';

export type TeacherPortalTab =
  | 'inicio'
  | 'perfil'
  | 'grupos'
  | 'alumnos'
  | 'asistencias'
  | 'evaluaciones'
  | 'horarios'
  | 'historial'
  | 'notificaciones'
  | 'ayuda';

export const TEACHER_MENU_ITEMS: Array<{ id: TeacherPortalTab; label: string }> = [
  { id: 'inicio', label: 'Inicio' },
  { id: 'perfil', label: 'Mi perfil' },
  { id: 'grupos', label: 'Mis grupos' },
  { id: 'alumnos', label: 'Alumnos inscritos' },
  { id: 'asistencias', label: 'Control de asistencia' },
  { id: 'evaluaciones', label: 'Evaluaciones MT/FN' },
  { id: 'horarios', label: 'Mis horarios' },
  { id: 'historial', label: 'Historial de grupos' },
  { id: 'notificaciones', label: 'Notificaciones' },
  { id: 'ayuda', label: 'Ayuda y soporte' },
];

export const SectionHeader: React.FC<{
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}> = ({ title, subtitle, action }) => (
  <div
    style={{
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      flexWrap: 'wrap',
      gap: '0.75rem',
    }}
  >
    <div>
      <h2
        style={{
          fontSize: '1.45rem',
          fontWeight: 800,
          color: 'var(--header-title-color)',
          margin: 0,
        }}
      >
        {title}
      </h2>
      {subtitle && (
        <p
          style={{
            color: 'var(--text-secondary)',
            fontSize: '0.875rem',
            margin: '4px 0 0 0',
          }}
        >
          {subtitle}
        </p>
      )}
    </div>
    {action}
  </div>
);

export const StatCard: React.FC<{
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'guinda' | 'oro' | 'success' | 'info';
}> = ({ label, value, hint, tone = 'guinda' }) => {
  const valueColor =
    tone === 'oro'
      ? 'var(--header-sub-oro)'
      : tone === 'success'
      ? 'var(--color-success)'
      : tone === 'info'
      ? 'var(--color-info)'
      : 'var(--header-sub-guinda)';

  return (
    <div
      style={{
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-color)',
        borderRadius: '8px',
        padding: '1.15rem',
      }}
    >
      <div style={{ color: 'var(--text-secondary)', fontSize: '0.82rem', fontWeight: 600 }}>
        {label}
      </div>
      <div
        style={{
          fontSize: '1.85rem',
          fontWeight: 800,
          color: valueColor,
          marginTop: '0.3rem',
          lineHeight: 1.15,
        }}
      >
        {value}
      </div>
      {hint && (
        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
          {hint}
        </div>
      )}
    </div>
  );
};

export type BadgeTone = 'neutral' | 'warning' | 'info' | 'success' | 'danger';

export const StatusBadge: React.FC<{ label: string; tone?: BadgeTone }> = ({
  label,
  tone = 'neutral',
}) => {
  const palette: Record<BadgeTone, { bg: string; color: string; border: string }> = {
    neutral: {
      bg: 'var(--bg-alt)',
      color: 'var(--text-secondary)',
      border: 'var(--border-color)',
    },
    warning: {
      bg: 'var(--color-warning-bg)',
      color: 'var(--color-warning)',
      border: 'var(--color-warning)',
    },
    info: {
      bg: 'var(--color-info-bg)',
      color: 'var(--color-info)',
      border: 'var(--color-info)',
    },
    success: {
      bg: 'var(--color-success-bg)',
      color: 'var(--color-success)',
      border: 'var(--color-success)',
    },
    danger: {
      bg: 'var(--color-danger-bg)',
      color: 'var(--color-danger)',
      border: 'var(--color-danger)',
    },
  };
  const style = palette[tone];

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.25rem',
        fontSize: '0.72rem',
        fontWeight: 700,
        padding: '2px 8px',
        borderRadius: '999px',
        backgroundColor: style.bg,
        color: style.color,
        border: `1px solid ${style.border}`,
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </span>
  );
};

export const EmptyState: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <div
    style={{
      backgroundColor: 'var(--bg-card)',
      border: '1px dashed var(--border-color)',
      borderRadius: '8px',
      padding: '2rem 1.25rem',
      textAlign: 'center',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: '0.65rem',
    }}
  >
    <div
      style={{
        padding: '10px',
        borderRadius: '50%',
        backgroundColor: 'var(--portal-icon-bg)',
        color: 'var(--nav-active-color)',
      }}
    >
      <BookOpen size={20} />
    </div>
    <div style={{ fontWeight: 700, fontSize: '0.98rem', color: 'var(--text-main)' }}>{title}</div>
    <p
      style={{
        color: 'var(--text-secondary)',
        fontSize: '0.85rem',
        margin: 0,
        maxWidth: '480px',
      }}
    >
      {description}
    </p>
    {action}
  </div>
);

export const InlineNotice: React.FC<{
  type: 'success' | 'error' | 'warning' | 'info';
  text: string;
  onDismiss?: () => void;
}> = ({ type, text, onDismiss }) => {
  const palette: Record<
    'success' | 'error' | 'warning' | 'info',
    { color: string; bg: string; role: 'status' | 'alert' }
  > = {
    success: {
      color: 'var(--color-success)',
      bg: 'var(--color-success-bg)',
      role: 'status',
    },
    info: {
      color: 'var(--color-info)',
      bg: 'var(--color-info-bg)',
      role: 'status',
    },
    warning: {
      color: 'var(--color-warning)',
      bg: 'var(--color-warning-bg)',
      role: 'alert',
    },
    error: {
      color: 'var(--color-danger)',
      bg: 'var(--color-danger-bg)',
      role: 'alert',
    },
  };
  const tone = palette[type];

  return (
    <div
      role={tone.role}
      style={{
        backgroundColor: tone.bg,
        border: `1px solid ${tone.color}`,
        borderLeft: `4px solid ${tone.color}`,
        borderRadius: '6px',
        padding: '0.75rem 1rem',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '0.75rem',
        color: 'var(--text-main)',
        fontSize: '0.85rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
        {type === 'success' ? (
          <CheckCircle2 size={16} color={tone.color} style={{ flexShrink: 0 }} />
        ) : (
          <AlertTriangle size={16} color={tone.color} style={{ flexShrink: 0 }} />
        )}
        <span style={{ overflowWrap: 'anywhere' }}>{text}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Cerrar aviso"
          style={{
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            color: 'var(--text-secondary)',
            padding: '4px',
            flexShrink: 0,
          }}
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
};

export const ConfirmModal: React.FC<{
  isOpen: boolean;
  title: string;
  message: string;
  body?: React.ReactNode;
  cancelLabel?: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  isOpen,
  title,
  message,
  body,
  cancelLabel = 'Cancelar',
  confirmLabel = 'Confirmar publicación',
  onConfirm,
  onCancel,
}) => {
  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div
        className="modal-content"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: '520px',
          width: '92%',
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '10px',
          padding: '1.5rem',
          color: 'var(--text-main)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '0.75rem',
          }}
        >
          <h3
            style={{
              margin: 0,
              fontSize: '1.1rem',
              fontWeight: 800,
              color: 'var(--header-title-color)',
            }}
          >
            {title}
          </h3>
          <button
            type="button"
            onClick={onCancel}
            aria-label={cancelLabel}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: 'var(--text-muted)',
            }}
          >
            <X size={18} />
          </button>
        </div>
        {body ? (
          <div style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.5, margin: '0 0 1.25rem 0' }}>
            {body}
          </div>
        ) : (
          <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', lineHeight: 1.5, margin: '0 0 1.25rem 0' }}>
            {message}
          </p>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', flexWrap: 'wrap' }}>
          <button type="button" onClick={onCancel} className="btn btn-secondary btn-sm">
            {cancelLabel}
          </button>
          <button type="button" onClick={onConfirm} className="btn btn-primary btn-sm">
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
