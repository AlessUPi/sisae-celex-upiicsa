// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 1: MODAL DE HISTORIAL INDIVIDUAL DE SOLICITUD EN VENTANILLA (OBS-P1.4B-006)
// ============================================================================
// - Solo lectura remota sobre datos persistidos en Supabase
//   (`solicitudes_preregistro` + `get_scoped_academic_audit_history('VENTANILLA')`).
// - Accesible, adaptable a dispositivos móviles (sin desbordamiento horizontal)
//   y compatible con modo claro y oscuro.
// - Jamás inventa eventos, responsables ni fechas inexistentes.
// ============================================================================

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Clock,
  FileClock,
  RefreshCw,
  UserCheck,
  X,
} from 'lucide-react';
import type { AuthSession } from '../../../types';
import {
  remotePreregistrationService,
  type RemotePreregistrationService,
  type RemoteRequestHistoryView,
} from '../../../layer2_business/remotePreregistrationService';
import type { RemotePreregistrationRecord } from '../../../layer3_data/remotePreregistrationRepository';
import {
  formatActorRoleLabel,
  formatAspiranteTypeLabel,
  formatCorrectedFieldLabel,
  formatDocumentReviewStatusLabel,
  formatHistoryActionLabel,
  formatHistoryDateTime,
  formatHistoryStatusLabel,
  formatPaymentReviewStatusLabel,
  formatPreregistrationStatusLabel,
} from '../../../utils/preregistrationLabels';
import { EmptyState, StatusBadge } from '../teacher/teacherUi';

export interface RemoteRequestHistoryModalProps {
  request: RemotePreregistrationRecord | null;
  session: AuthSession;
  service?: RemotePreregistrationService;
  onClose: () => void;
}

function historyBadgeTone(estado: string | null | undefined): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  switch ((estado ?? '').trim().toUpperCase()) {
    case 'INSCRITA':
    case 'APROBADA':
    case 'VALIDADO':
    case 'ACREDITADO':
    case 'INSCRITO':
    case 'EN_CURSO':
      return 'success';
    case 'REQUIERE_CORRECCION':
    case 'OBSERVADO':
      return 'warning';
    case 'RECHAZADA':
    case 'CANCELADA':
    case 'RECHAZADO':
    case 'CANCELADO':
      return 'danger';
    case 'REGISTRADA':
    case 'EN_REVISION':
    case 'RECIBIDO':
      return 'info';
    default:
      return 'neutral';
  }
}

export const RemoteRequestHistoryModal: React.FC<RemoteRequestHistoryModalProps> = ({
  request,
  session,
  service = remotePreregistrationService,
  onClose,
}) => {
  const [historyView, setHistoryView] = useState<RemoteRequestHistoryView | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const requestId = request?.id ?? '';

  const loadHistory = useCallback(async () => {
    if (!requestId) return;
    setLoading(true);
    setError(null);
    const res = await service.loadRequestHistory(session, requestId);
    if (!res.ok) {
      setError(res.error);
      setHistoryView(null);
      setLoading(false);
      return;
    }
    setHistoryView(res.data);
    setLoading(false);
  }, [requestId, service, session]);

  useEffect(() => {
    if (!requestId) {
      setHistoryView(null);
      setError(null);
      setLoading(false);
      return;
    }
    void loadHistory();
  }, [requestId, loadHistory]);

  useEffect(() => {
    if (!requestId || typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [requestId, onClose]);

  if (!request) return null;

  const activeReq = historyView?.request ?? request;
  const entries = historyView?.entries ?? [];

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="remote-request-history-title"
      data-testid="remote-request-history-modal"
      onClick={onClose}
      style={{
        padding: '0.75rem',
        boxSizing: 'border-box',
        overflowX: 'hidden',
      }}
    >
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(96vw, 760px)',
          maxWidth: '100%',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          backgroundColor: 'var(--bg-card)',
          color: 'var(--text-main)',
          border: '1px solid var(--border-color)',
          boxSizing: 'border-box',
        }}
      >
        {/* Encabezado institucional */}
        <div
          style={{
            backgroundColor: 'var(--ipn-guinda)',
            color: '#ffffff',
            padding: '1rem 1.25rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', minWidth: 0 }}>
            <FileClock size={21} style={{ flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <h2
                id="remote-request-history-title"
                style={{
                  margin: 0,
                  fontSize: '1.05rem',
                  fontWeight: 800,
                  color: '#ffffff',
                  overflowWrap: 'anywhere',
                }}
              >
                Historial de solicitud · {activeReq.folio}
              </h2>
              <div style={{ fontSize: '0.76rem', opacity: 0.92, overflowWrap: 'anywhere' }}>
                Consulta remota de solo lectura · Trazabilidad cronológica en Ventanilla
              </div>
            </div>
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => void loadHistory()}
              disabled={loading}
              aria-label="Actualizar historial de solicitud"
              title="Actualizar desde Supabase"
              style={{
                background: 'rgba(255,255,255,0.16)',
                border: 'none',
                color: '#ffffff',
                width: '34px',
                height: '34px',
                borderRadius: '50%',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: loading ? 'wait' : 'pointer',
              }}
            >
              <RefreshCw size={15} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar historial de solicitud"
              style={{
                background: 'rgba(255,255,255,0.16)',
                border: 'none',
                color: '#ffffff',
                width: '34px',
                height: '34px',
                borderRadius: '50%',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Cuerpo desplazable verticalmente sin desbordamiento horizontal */}
        <div
          style={{
            padding: '1.15rem 1.25rem',
            overflowY: 'auto',
            overflowX: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            gap: '1rem',
            minWidth: 0,
          }}
        >
          {/* Resumen persistido de la solicitud */}
          <div
            style={{
              backgroundColor: 'var(--bg-alt)',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              padding: '0.9rem 1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.55rem',
              minWidth: 0,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.5rem' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: '0.94rem', color: 'var(--header-title-color)', overflowWrap: 'anywhere' }}>
                  {activeReq.aspiranteNombre}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}>
                  {formatAspiranteTypeLabel(activeReq.tipoAspirante)} ({activeReq.identificador}) · {activeReq.idioma} · {activeReq.cursoNombre}
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                <StatusBadge
                  label={`Estado: ${formatPreregistrationStatusLabel(activeReq.estado)}`}
                  tone={historyBadgeTone(activeReq.estado)}
                />
                <StatusBadge
                  label={`Identificación: ${formatDocumentReviewStatusLabel(activeReq.documentoEstado)}`}
                  tone={historyBadgeTone(activeReq.documentoEstado)}
                />
                <StatusBadge
                  label={`Pago: ${formatPaymentReviewStatusLabel(activeReq.pagoEstado)}`}
                  tone={historyBadgeTone(activeReq.pagoEstado)}
                />
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                gap: '0.4rem 0.75rem',
                fontSize: '0.78rem',
                color: 'var(--text-secondary)',
              }}
            >
              <div style={{ overflowWrap: 'anywhere' }}>
                <strong>Fecha de registro:</strong> {formatHistoryDateTime(activeReq.fechaRegistro)}
              </div>
              <div style={{ overflowWrap: 'anywhere' }}>
                <strong>Referencia:</strong> {activeReq.numeroReferenciaPago || '—'}
              </div>
              {activeReq.documentoVersion && (
                <div style={{ overflowWrap: 'anywhere' }}>
                  <strong>Versión identificación:</strong> {activeReq.documentoVersion}
                </div>
              )}
              {activeReq.pagoVersion && (
                <div style={{ overflowWrap: 'anywhere' }}>
                  <strong>Versión comprobante:</strong> {activeReq.pagoVersion}
                </div>
              )}
              {activeReq.inscripcionId && (
                <div style={{ overflowWrap: 'anywhere' }}>
                  <strong>Inscripción:</strong> <code>{activeReq.inscripcionId}</code>
                </div>
              )}
            </div>
          </div>

          {/* Estados: carga, error con reintento, vacío o línea de tiempo cronológica */}
          {loading ? (
            <div
              role="status"
              data-testid="remote-request-history-loading"
              style={{
                backgroundColor: 'var(--bg-alt)',
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '2rem 1rem',
                textAlign: 'center',
                color: 'var(--text-secondary)',
                fontSize: '0.86rem',
              }}
            >
              Consultando historial de la solicitud en Supabase…
            </div>
          ) : error ? (
            <div
              role="alert"
              data-testid="remote-request-history-error"
              style={{
                backgroundColor: 'var(--color-danger-bg)',
                border: '1px solid var(--color-danger)',
                borderRadius: '8px',
                padding: '1rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.75rem',
                color: 'var(--text-main)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', color: 'var(--color-danger)', fontWeight: 700, fontSize: '0.86rem' }}>
                <AlertCircle size={18} style={{ flexShrink: 0, marginTop: '1px' }} />
                <span style={{ overflowWrap: 'anywhere' }}>{error}</span>
              </div>
              <div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  data-testid="remote-request-history-retry"
                  onClick={() => void loadHistory()}
                >
                  <RefreshCw size={14} /> Reintentar
                </button>
              </div>
            </div>
          ) : entries.length === 0 ? (
            <div data-testid="remote-request-history-empty">
              <EmptyState
                title="Sin eventos registrados en el historial"
                description="Esta solicitud no cuenta con movimientos persistidos en su línea de tiempo remota."
              />
            </div>
          ) : (
            <ol
              data-testid="remote-request-history-timeline"
              aria-label="Línea de tiempo cronológica de la solicitud"
              style={{
                listStyle: 'none',
                margin: 0,
                padding: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: '0.75rem',
                minWidth: 0,
              }}
            >
              {entries.map((entry, idx) => (
                <li
                  key={entry.id}
                  data-testid={`remote-history-entry-${idx}`}
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    borderLeft: '4px solid var(--ipn-guinda)',
                    borderRadius: '8px',
                    padding: '0.85rem 1rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.45rem',
                    minWidth: 0,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.4rem 0.75rem' }}>
                    <strong style={{ fontSize: '0.88rem', color: 'var(--header-title-color)', overflowWrap: 'anywhere' }}>
                      {idx + 1}. {formatHistoryActionLabel(entry.accion)}
                    </strong>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.3rem',
                        fontSize: '0.76rem',
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <Clock size={13} />
                      <span>{formatHistoryDateTime(entry.fecha)}</span>
                    </span>
                  </div>

                  {/* Transición de estado anterior -> posterior cuando exista */}
                  {(entry.estadoAnterior || entry.estadoPosterior) && (
                    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem', fontSize: '0.78rem' }}>
                      {entry.estadoAnterior && (
                        <StatusBadge
                          label={`Anterior: ${formatHistoryStatusLabel(entry.estadoAnterior)}`}
                          tone={historyBadgeTone(entry.estadoAnterior)}
                        />
                      )}
                      {entry.estadoAnterior && entry.estadoPosterior && (
                        <ArrowRight size={13} color="var(--text-muted)" aria-hidden="true" />
                      )}
                      {entry.estadoPosterior && (
                        <StatusBadge
                          label={`Posterior: ${formatHistoryStatusLabel(entry.estadoPosterior)}`}
                          tone={historyBadgeTone(entry.estadoPosterior)}
                        />
                      )}
                    </div>
                  )}

                  {/* Observaciones / motivos persistidos */}
                  {entry.detalle && (
                    <p
                      style={{
                        margin: 0,
                        fontSize: '0.82rem',
                        color: 'var(--text-main)',
                        lineHeight: 1.5,
                        overflowWrap: 'anywhere',
                        wordBreak: 'break-word',
                      }}
                    >
                      {entry.detalle}
                    </p>
                  )}

                  {/* Campos corregidos cuando existan en reenvío */}
                  {entry.camposCorregidos && entry.camposCorregidos.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center', fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                      <strong>Elementos actualizados:</strong>
                      {entry.camposCorregidos.map((campo) => (
                        <StatusBadge
                          key={`${entry.id}-${campo}`}
                          label={formatCorrectedFieldLabel(campo)}
                          tone="info"
                        />
                      ))}
                    </div>
                  )}

                  {/* Responsable y rol registrados */}
                  {(entry.actorRol || entry.actorResponsable) && (
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: '0.45rem 0.9rem',
                        fontSize: '0.76rem',
                        color: 'var(--text-secondary)',
                        borderTop: '1px solid var(--border-color)',
                        paddingTop: '0.4rem',
                        marginTop: '0.1rem',
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {entry.actorRol && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                          <UserCheck size={13} color="var(--portal-icon-color)" />
                          <span>
                            <strong>Rol:</strong> {formatActorRoleLabel(entry.actorRol)}
                          </span>
                        </span>
                      )}
                      {entry.actorResponsable && (
                        <span>
                          <strong>Responsable:</strong> {entry.actorResponsable}
                        </span>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>

        {/* Pie del modal */}
        <div
          style={{
            padding: '0.85rem 1.25rem',
            borderTop: '1px solid var(--border-color)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.5rem',
            backgroundColor: 'var(--bg-alt)',
            flexShrink: 0,
          }}
        >
          <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
            {loading
              ? 'Consultando servidor…'
              : `${entries.length} evento(s) registrado(s) en Supabase`}
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};
