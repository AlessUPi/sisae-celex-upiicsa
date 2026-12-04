// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: MÓDULO 5 — VALIDACIÓN DE COMPROBANTES DEMOSTRATIVA (FASE F.4.4)
// ============================================================================

import React, { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import {
  PAYMENT_VALIDATION_DISCLAIMER,
  type PaymentValidationStatus,
} from '../../../layer2_business/adminDocumentAndPaymentRules';
import { adminPortalService } from '../../../layer2_business/adminPortalService';
import { formatMexicoCityDateTime } from '../../../utils/mexicoDateTime';
import { EmptyState, SectionHeader, StatusBadge } from '../teacher/teacherUi';
import {
  PaymentValidationBadge,
  RequestStatusBadge,
  ResponsiveTableWrapper,
} from './administrativeUi';

interface AdministrativePaymentsViewProps {
  version: number;
  onInspectRequest: (requestId: string) => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

export const AdministrativePaymentsView: React.FC<AdministrativePaymentsViewProps> = ({
  version,
  onInspectRequest,
  onSuccess,
  onError,
}) => {
  const [statusFilter, setStatusFilter] = useState<PaymentValidationStatus | 'TODOS'>('TODOS');
  const [busyId, setBusyId] = useState<string | null>(null);
  const inFlightRef = useRef<string | null>(null);

  void version;
  const queryRes = adminPortalService.queryRequests({ sortOrder: 'NEWEST' });

  if (!queryRes.success || !queryRes.data) {
    return (
      <EmptyState
        title="No fue posible consultar la bandeja de comprobantes"
        description={queryRes.message}
      />
    );
  }

  const rows = queryRes.data.rows.filter((row) =>
    statusFilter === 'TODOS' ? true : row.paymentInfo.validationStatus === statusFilter
  );

  const handleRecordPaymentReview = (requestId: string) => {
    if (busyId || inFlightRef.current) return;
    inFlightRef.current = requestId;
    setBusyId(requestId);
    try {
      const res = adminPortalService.recordPaymentReviewDemo(
        requestId,
        'Revisión administrativa demostrativa de comprobante registrada (sin conciliación bancaria).'
      );
      if (res.success) {
        onSuccess(res.message);
      } else {
        onError(res.message);
      }
    } finally {
      inFlightRef.current = null;
      setBusyId(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem', minWidth: 0 }}>
      <SectionHeader
        title="Validación de comprobantes"
        subtitle="Bandeja administrativa de comprobantes recibidos en solicitudes de prerregistro."
      />

      {/* Leyenda contextual obligatoria (F.4.4) */}
      <div
        role="note"
        style={{
          backgroundColor: 'var(--color-warning-bg)',
          border: '1px solid var(--color-warning)',
          borderRadius: '8px',
          padding: '0.85rem 1rem',
          fontSize: '0.84rem',
          color: 'var(--text-main)',
          display: 'flex',
          alignItems: 'flex-start',
          gap: '0.55rem',
          fontWeight: 600,
        }}
      >
        <AlertTriangle size={18} color="var(--color-warning)" style={{ flexShrink: 0, marginTop: '2px' }} />
        <span>{PAYMENT_VALIDATION_DISCLAIMER}</span>
      </div>

      <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <label style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
          Estado de comprobante:
        </label>
        <select
          aria-label="Filtrar por estado de comprobante"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as PaymentValidationStatus | 'TODOS')}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          <option value="TODOS">Todos los comprobantes</option>
          <option value="COMPROBANTE_RECIBIDO">Comprobante recibido (pendiente)</option>
          <option value="REVISION_DEMO_REGISTRADA">Revisión administrativa demostrativa</option>
          <option value="CORRECCION_REQUERIDA">Corrección requerida</option>
          <option value="COMPROBANTE_NO_ADJUNTADO">Comprobante no adjuntado</option>
        </select>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="Sin comprobantes para el filtro seleccionado"
          description="No se encontraron registros que coincidan con el criterio actual."
        />
      ) : (
        <ResponsiveTableWrapper>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '920px', fontSize: '0.82rem' }}>
            <thead>
              <tr
                style={{
                  borderBottom: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  textAlign: 'left',
                  color: 'var(--text-secondary)',
                }}
              >
                <th style={{ padding: '0.65rem 0.75rem' }}>Folio / Aspirante</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Curso</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Importe esperado</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Metadatos comprobante</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Revisión / Conciliación</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Observaciones</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Recepción</th>
                <th style={{ padding: '0.65rem 0.75rem', textAlign: 'right' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ request, paymentInfo, observationState, allowedActions }) => (
                <tr
                  key={request.id}
                  style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-main)' }}
                >
                  <td style={{ padding: '0.65rem 0.75rem' }}>
                    <div style={{ fontWeight: 700 }}>{request.folio}</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                      {request.aspiranteNombre}
                    </div>
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>
                    <div>{request.cursoNombre}</div>
                    <div style={{ marginTop: '3px' }}>
                      <RequestStatusBadge estado={request.estado} />
                    </div>
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
                    {paymentInfo.expectedAmount !== null
                      ? `$${paymentInfo.expectedAmount.toFixed(2)} MXN`
                      : 'No disponible'}
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem', maxWidth: '210px' }}>
                    <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                      {paymentInfo.documentMetadata.fileName || 'No adjuntado'}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>
                      Ref: {paymentInfo.reference || 'No registrada'}
                    </div>
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                      <PaymentValidationBadge status={paymentInfo.validationStatus} />
                      <StatusBadge label="Pago bancario: No conciliado" tone="neutral" />
                    </div>
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem', maxWidth: '200px', color: 'var(--text-secondary)', fontSize: '0.76rem', overflowWrap: 'anywhere' }}>
                    {observationState.status === 'PENDIENTE_ATENCION' && observationState.activePendingText ? (
                      <div>
                        <strong style={{ color: 'var(--color-warning)' }}>Pendiente:</strong>{' '}
                        {observationState.activePendingText}
                      </div>
                    ) : observationState.antecedentText ? (
                      <div>
                        <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>
                          Antecedente ({observationState.status === 'ATENDIDA_REENVIADA' ? 'atendida' : 'resuelta'}):
                        </span>{' '}
                        {observationState.antecedentText}
                      </div>
                    ) : (
                      paymentInfo.reviewNote || '—'
                    )}
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem', whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                    {paymentInfo.receivedDate ? formatMexicoCityDateTime(paymentInfo.receivedDate) : '—'}
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <div style={{ display: 'inline-flex', gap: '0.4rem', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center' }}>
                      {paymentInfo.alreadyReviewedForCurrentVersion ? (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.25rem',
                            fontSize: '0.74rem',
                            fontWeight: 600,
                            color: 'var(--color-success)',
                            padding: '0.25rem 0.5rem',
                            borderRadius: '6px',
                            backgroundColor: 'var(--color-success-bg)',
                          }}
                        >
                          <CheckCircle2 size={13} />
                          Revisión registrada
                        </span>
                      ) : (
                        allowedActions.canRecordDemoPaymentReview &&
                        paymentInfo.attached && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={busyId !== null}
                            onClick={() => handleRecordPaymentReview(request.id)}
                          >
                            {busyId === request.id ? 'Guardando...' : 'Revisar (demo)'}
                          </button>
                        )
                      )}
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => onInspectRequest(request.id)}
                      >
                        Detalle
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ResponsiveTableWrapper>
      )}
    </div>
  );
};
