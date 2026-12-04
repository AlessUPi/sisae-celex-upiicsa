// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: MÓDULO 4 — VALIDACIÓN DOCUMENTAL DEMOSTRATIVA (FASE F.4.3)
// ============================================================================

import React, { useRef, useState } from 'react';
import { CheckCircle2, Info } from 'lucide-react';
import {
  DOCUMENT_INSPECTION_DISCLAIMER,
  type DocumentAvailabilityStatus,
} from '../../../layer2_business/adminDocumentAndPaymentRules';
import { adminPortalService } from '../../../layer2_business/adminPortalService';
import { formatMexicoCityDateTime } from '../../../utils/mexicoDateTime';
import { EmptyState, SectionHeader } from '../teacher/teacherUi';
import {
  DocumentAvailabilityBadge,
  RequestStatusBadge,
  ResponsiveTableWrapper,
} from './administrativeUi';

interface AdministrativeDocumentsViewProps {
  version: number;
  onInspectRequest: (requestId: string) => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

export const AdministrativeDocumentsView: React.FC<AdministrativeDocumentsViewProps> = ({
  version,
  onInspectRequest,
  onSuccess,
  onError,
}) => {
  const [availabilityFilter, setAvailabilityFilter] = useState<DocumentAvailabilityStatus | 'TODOS'>('TODOS');
  const [busyId, setBusyId] = useState<string | null>(null);
  const inFlightRef = useRef<string | null>(null);

  void version;
  const queryRes = adminPortalService.queryRequests({ sortOrder: 'NEWEST' });

  if (!queryRes.success || !queryRes.data) {
    return (
      <EmptyState
        title="No fue posible consultar los documentos"
        description={queryRes.message}
      />
    );
  }

  const rows = queryRes.data.rows.filter((row) =>
    availabilityFilter === 'TODOS'
      ? true
      : row.documentInfo.availabilityStatus === availabilityFilter
  );

  const handleDemoReview = (requestId: string) => {
    if (busyId || inFlightRef.current) return;
    inFlightRef.current = requestId;
    setBusyId(requestId);
    try {
      const res = adminPortalService.recordDocumentReviewDemo(
        requestId,
        'Metadatos documentales revisados desde módulo de Validación documental.'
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
        title="Validación documental"
        subtitle="Revisión de metadatos de identificación y disponibilidad real de archivos en el prototipo local."
      />

      <div
        style={{
          backgroundColor: 'var(--color-info-bg)',
          border: '1px solid var(--color-info)',
          borderRadius: '8px',
          padding: '0.8rem 1rem',
          fontSize: '0.82rem',
          color: 'var(--text-main)',
          display: 'flex',
          alignItems: 'flex-start',
          gap: '0.55rem',
        }}
      >
        <Info size={17} color="var(--color-info)" style={{ flexShrink: 0, marginTop: '2px' }} />
        <span>
          <strong>Alcance documental real:</strong> {DOCUMENT_INSPECTION_DISCLAIMER} Las referencias{' '}
          <code>archivo-local://</code> representan metadatos registrados localmente y no son URLs
          descargables desde servidor.
        </span>
      </div>

      <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <label style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
          Disponibilidad documental:
        </label>
        <select
          aria-label="Filtrar por disponibilidad documental"
          value={availabilityFilter}
          onChange={(e) =>
            setAvailabilityFilter(e.target.value as DocumentAvailabilityStatus | 'TODOS')
          }
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          <option value="TODOS">Todos los estados documentales</option>
          <option value="NO_ADJUNTADO">Documento no adjuntado</option>
          <option value="METADATOS_DISPONIBLES_SIN_BINARIO">Metadatos disponibles (sin binario)</option>
          <option value="REVISION_DEMO_REGISTRADA">Revisión demostrativa registrada</option>
          <option value="CORRECCION_REQUERIDA">Corrección requerida</option>
        </select>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="Sin registros documentales para el filtro seleccionado"
          description="Ajusta el filtro de disponibilidad o verifica las solicitudes existentes."
        />
      ) : (
        <ResponsiveTableWrapper>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '860px', fontSize: '0.82rem' }}>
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
                <th style={{ padding: '0.65rem 0.75rem' }}>Archivo y tipo</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Tamaño / Fecha</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Huella SHA-256</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Disponibilidad</th>
                <th style={{ padding: '0.65rem 0.75rem' }}>Estado solicitud</th>
                <th style={{ padding: '0.65rem 0.75rem', textAlign: 'right' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ request, documentInfo, allowedActions }) => (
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
                  <td style={{ padding: '0.65rem 0.75rem', maxWidth: '220px' }}>
                    <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                      {documentInfo.fileName || 'No adjuntado'}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      {documentInfo.fileType ? `Formato: ${documentInfo.fileType}` : 'Sin archivo binario'}
                    </div>
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem', color: 'var(--text-secondary)' }}>
                    <div>{documentInfo.sizeLabel || 'No disponible'}</div>
                    <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                      {formatMexicoCityDateTime(request.fechaReenvio || request.fechaRegistro)}
                    </div>
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>
                    {documentInfo.sha256 ? (
                      <code style={{ fontSize: '0.72rem', wordBreak: 'break-all' }}>
                        {documentInfo.sha256.slice(0, 16)}…
                      </code>
                    ) : (
                      <span style={{ color: 'var(--text-muted)', fontSize: '0.76rem' }}>Sin huella</span>
                    )}
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>
                    <DocumentAvailabilityBadge status={documentInfo.availabilityStatus} />
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '3px', maxWidth: '210px' }}>
                      {documentInfo.binaryAvailable ? 'Temporal en pestaña actual' : 'Binario no disponible'}
                    </div>
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem' }}>
                    <RequestStatusBadge estado={request.estado} />
                  </td>
                  <td style={{ padding: '0.65rem 0.75rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <div style={{ display: 'inline-flex', gap: '0.4rem', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center' }}>
                      {documentInfo.alreadyReviewedForCurrentVersion ? (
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
                        allowedActions.canRecordDemoDocumentReview &&
                        documentInfo.attached && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={busyId !== null}
                            onClick={() => handleDemoReview(request.id)}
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
