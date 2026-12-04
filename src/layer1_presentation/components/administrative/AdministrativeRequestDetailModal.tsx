// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: MODAL ACCESIBLE DE DETALLE Y TRANSICIONES DE SOLICITUD (F.4.2 / F.4.5)
// ============================================================================

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileText, Info, Receipt, ShieldAlert, X } from 'lucide-react';
import {
  DOCUMENT_INSPECTION_DISCLAIMER,
  PAYMENT_VALIDATION_DISCLAIMER,
} from '../../../layer2_business/adminDocumentAndPaymentRules';
import { adminPortalService } from '../../../layer2_business/adminPortalService';
import { formatMexicoCityDateTime } from '../../../utils/mexicoDateTime';
import { EmptyState, StatusBadge } from '../teacher/teacherUi';
import {
  AcademicSituationBadge,
  DocumentAvailabilityBadge,
  PaymentValidationBadge,
  RequestStatusBadge,
} from './administrativeUi';

interface AdministrativeRequestDetailModalProps {
  requestId: string;
  version: number;
  onClose: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

type PendingActionMode = null | 'CORRECTION' | 'REJECT' | 'CANCEL' | 'APPROVE';

export const AdministrativeRequestDetailModal: React.FC<
  AdministrativeRequestDetailModalProps
> = ({ requestId, version, onClose, onSuccess, onError }) => {
  const [actionMode, setActionMode] = useState<PendingActionMode>(null);
  const [reasonText, setReasonText] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const inFlightRef = useRef(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isBusy, onClose]);

  void version;
  const detailRes = adminPortalService.getRequestDetail(requestId);

  const runAction = (fn: () => { success: boolean; message: string }, closeAfter = false) => {
    if (isBusy || inFlightRef.current) return;
    inFlightRef.current = true;
    setIsBusy(true);
    try {
      const res = fn();
      if (res.success) {
        setActionMode(null);
        setReasonText('');
        setReviewNote('');
        onSuccess(res.message);
        if (closeAfter) onClose();
      } else {
        onError(res.message);
      }
    } finally {
      inFlightRef.current = false;
      setIsBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-request-detail-title"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.65)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0.75rem',
        boxSizing: 'border-box',
        zIndex: 1000,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 'min(760px, calc(100vw - 1.5rem))',
          minWidth: 0,
          maxHeight: '90vh',
          overflowY: 'auto',
          boxSizing: 'border-box',
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '10px',
          padding: 'clamp(0.85rem, 2.5vw, 1.25rem)',
          display: 'flex',
          flexDirection: 'column',
          gap: '1rem',
          boxShadow: 'var(--shadow-xl)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '0.75rem',
            borderBottom: '1px solid var(--border-color)',
            paddingBottom: '0.75rem',
            minWidth: 0,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h3
              id="admin-request-detail-title"
              style={{ margin: 0, fontSize: '1.08rem', fontWeight: 800, color: 'var(--header-title-color)' }}
            >
              Detalle administrativo de solicitud
            </h3>
            {detailRes.success && detailRes.data && (
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '3px', overflowWrap: 'anywhere' }}>
                Folio: <strong>{detailRes.data.folio}</strong> · ID interno: <code>{detailRes.data.id}</code>
                {' · '}Registrada: {formatMexicoCityDateTime(detailRes.data.fechaRegistro)}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Cerrar detalle de solicitud"
            style={{
              background: 'none',
              border: '1px solid var(--border-color)',
              borderRadius: '6px',
              padding: '0.3rem',
              cursor: 'pointer',
              color: 'var(--text-secondary)',
            }}
          >
            <X size={18} />
          </button>
        </div>

        {!detailRes.success || !detailRes.data ? (
          <EmptyState
            title="No fue posible cargar la solicitud"
            description={detailRes.message}
          />
        ) : (
          <>
            {/* Datos principales (sin datos personales innecesarios ni credenciales) */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))',
                gap: '0.75rem',
                backgroundColor: 'var(--bg-alt)',
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '0.9rem',
                fontSize: '0.83rem',
                minWidth: 0,
              }}
            >
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.74rem' }}>Aspirante</div>
                <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>{detailRes.data.aspiranteNombre}</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                  ID académico: {detailRes.data.identificador}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.74rem' }}>Tipo / Programa</div>
                <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>
                  {detailRes.data.tipoAspirante === 'INTERNO_IPN' ? 'Comunidad IPN' : 'Externo'}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{detailRes.data.carrera}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.74rem' }}>Curso / Periodo</div>
                <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>{detailRes.data.cursoNombre}</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                  {detailRes.data.idioma} · {detailRes.data.modalidad}
                  {detailRes.data.periodo ? ` · Periodo ${detailRes.data.periodo}` : ''}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.74rem' }}>
                  {detailRes.data.academicAssignment.source === 'ENROLLMENT_LINKED'
                    ? 'Asignación académica (inscripción vinculada)'
                    : 'Horario solicitado y Estado'}
                </div>
                {detailRes.data.academicAssignment.source === 'ENROLLMENT_LINKED' ? (
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-main)', marginBottom: '6px', lineHeight: 1.4 }}>
                    Grupo: <strong>{detailRes.data.academicAssignment.grupo || 'No disponible'}</strong> · Aula:{' '}
                    {detailRes.data.academicAssignment.salon || 'No disponible'}
                    <br />
                    Docente: {detailRes.data.academicAssignment.profesor || 'No disponible'} ·{' '}
                    {detailRes.data.academicAssignment.horario || 'No disponible'}
                  </div>
                ) : (
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-main)', marginBottom: '4px' }}>
                    {detailRes.data.horario}
                  </div>
                )}
                <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  <RequestStatusBadge estado={detailRes.data.estado} />
                  <AcademicSituationBadge consistency={detailRes.data.enrollmentConsistency} />
                </div>
              </div>
            </div>

            {/* Aviso de aprobación bajo reglas anteriores con requisitos pendientes (Sección 12 F.2-R2) */}
            {detailRes.data.approvalPrerequisites.isLegacyIncompleteApproval && (
              <div
                role="alert"
                style={{
                  backgroundColor: 'var(--color-warning-bg)',
                  border: '1px solid var(--color-warning)',
                  borderRadius: '8px',
                  padding: '0.8rem 0.95rem',
                  fontSize: '0.81rem',
                  color: 'var(--text-main)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.35rem',
                  overflowWrap: 'anywhere',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                  <AlertTriangle size={16} color="var(--color-warning)" style={{ flexShrink: 0 }} />
                  <strong>Aprobación previa con requisitos pendientes de regularización</strong>
                </div>
                <div style={{ lineHeight: 1.45 }}>
                  Esta solicitud fue aprobada bajo reglas anteriores y conserva su estado{' '}
                  <strong>APROBADA</strong> sin alteraciones automáticas. No podrá avanzar a
                  confirmación de inscripción hasta completar una regularización explícita y auditable:
                </div>
                <ul style={{ margin: '0.15rem 0 0 1.2rem', padding: 0, lineHeight: 1.45 }}>
                  {detailRes.data.approvalPrerequisites.legacyRegularizationRequirements.map((reqText) => (
                    <li key={reqText}>{reqText}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Consistencia Solicitud <-> Inscripción (OBS-20 / F.2-R1) */}
            {(detailRes.data.enrollmentConsistency.hasPreexistingEnrollment ||
              detailRes.data.enrollmentConsistency.hasIntegrityWarning) && (
              <div
                role="status"
                style={{
                  backgroundColor: detailRes.data.enrollmentConsistency.hasIntegrityWarning
                    ? 'var(--color-warning-bg)'
                    : 'var(--color-info-bg)',
                  border: `1px solid ${
                    detailRes.data.enrollmentConsistency.hasIntegrityWarning
                      ? 'var(--color-warning)'
                      : 'var(--color-info)'
                  }`,
                  borderRadius: '8px',
                  padding: '0.8rem 0.95rem',
                  fontSize: '0.81rem',
                  color: 'var(--text-main)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.35rem',
                  overflowWrap: 'anywhere',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <ShieldAlert
                    size={16}
                    color={
                      detailRes.data.enrollmentConsistency.hasIntegrityWarning
                        ? 'var(--color-warning)'
                        : 'var(--color-info)'
                    }
                    style={{ flexShrink: 0 }}
                  />
                  <strong>{detailRes.data.enrollmentConsistency.label}</strong>
                </div>
                {detailRes.data.enrollmentConsistency.integrityWarningMessage && (
                  <div style={{ lineHeight: 1.45 }}>
                    {detailRes.data.enrollmentConsistency.integrityWarningMessage}
                  </div>
                )}
                {detailRes.data.enrollmentConsistency.linkedEnrollment && (
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                    Inscripción detectada:{' '}
                    <code>{detailRes.data.enrollmentConsistency.linkedEnrollment.id}</code> · Grupo:{' '}
                    <strong>{detailRes.data.enrollmentConsistency.linkedEnrollment.grupo}</strong> ·
                    Estado:{' '}
                    <strong>{detailRes.data.enrollmentConsistency.linkedEnrollment.estado}</strong> ·
                    Fecha: {detailRes.data.enrollmentConsistency.linkedEnrollment.fechaInscripcion}
                  </div>
                )}
              </div>
            )}

            {/* Ciclo de vida real de observaciones administrativas (Sección 5 F.2-R1) */}
            {detailRes.data.observationState.status === 'PENDIENTE_ATENCION' &&
              detailRes.data.observationState.activePendingText && (
                <div
                  style={{
                    backgroundColor: 'var(--color-warning-bg)',
                    border: '1px solid var(--color-warning)',
                    borderRadius: '8px',
                    padding: '0.75rem 0.9rem',
                    fontSize: '0.82rem',
                    color: 'var(--text-main)',
                    overflowWrap: 'anywhere',
                    lineHeight: 1.45,
                  }}
                >
                  <strong>{detailRes.data.observationState.label}:</strong>{' '}
                  {detailRes.data.observationState.activePendingText}
                </div>
              )}

            {detailRes.data.observationState.status !== 'PENDIENTE_ATENCION' &&
              detailRes.data.observationState.antecedentText && (
                <div
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '0.75rem 0.9rem',
                    fontSize: '0.81rem',
                    color: 'var(--text-secondary)',
                    overflowWrap: 'anywhere',
                    lineHeight: 1.45,
                  }}
                >
                  <strong style={{ color: 'var(--text-main)' }}>
                    {detailRes.data.observationState.label}:
                  </strong>{' '}
                  {detailRes.data.observationState.antecedentText}
                </div>
              )}

            {/* Información documental disponible (F.4.3) */}
            <div
              style={{
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '0.9rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
                fontSize: '0.82rem',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                <span style={{ fontWeight: 700, color: 'var(--header-title-color)', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                  <FileText size={16} color="var(--portal-icon-color)" />
                  Documentación adjunta (identificación)
                </span>
                <DocumentAvailabilityBadge status={detailRes.data.documentInfo.availabilityStatus} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(155px, 100%), 1fr))', gap: '0.45rem', minWidth: 0 }}>
                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Archivo:</span>{' '}
                  <strong>{detailRes.data.documentInfo.fileName || 'No adjuntado'}</strong>
                </div>
                <div style={{ minWidth: 0 }}>
                  <span style={{ color: 'var(--text-muted)' }}>Tipo:</span>{' '}
                  <strong>{detailRes.data.documentInfo.fileType || 'No disponible'}</strong>
                </div>
                <div style={{ minWidth: 0 }}>
                  <span style={{ color: 'var(--text-muted)' }}>Tamaño:</span>{' '}
                  <strong>{detailRes.data.documentInfo.sizeLabel || 'No disponible'}</strong>
                </div>
                <div style={{ minWidth: 0 }}>
                  <span style={{ color: 'var(--text-muted)' }}>Huella SHA-256:</span>{' '}
                  <code style={{ fontSize: '0.74rem', wordBreak: 'break-all' }}>
                    {detailRes.data.documentInfo.sha256 || 'Sin huella registrada'}
                  </code>
                </div>
              </div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'flex-start', gap: '0.4rem' }}>
                <Info size={14} style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>
                  {detailRes.data.documentInfo.limitationNote} {DOCUMENT_INSPECTION_DISCLAIMER}
                </span>
              </div>
              {detailRes.data.documentInfo.alreadyReviewedForCurrentVersion ? (
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    color: 'var(--color-success)',
                    backgroundColor: 'var(--color-success-bg)',
                    padding: '0.4rem 0.65rem',
                    borderRadius: '6px',
                    width: 'fit-content',
                    maxWidth: '100%',
                    flexWrap: 'wrap',
                  }}
                >
                  <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
                  <span>
                    Revisión documental demostrativa ya registrada para la versión actual
                    {detailRes.data.documentInfo.reviewedAt
                      ? ` (${formatMexicoCityDateTime(detailRes.data.documentInfo.reviewedAt)})`
                      : ''}
                    . Solo se reactivará si el aspirante sustituye este documento.
                  </span>
                </div>
              ) : (
                detailRes.data.allowedActions.canRecordDemoDocumentReview &&
                detailRes.data.documentInfo.attached && (
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.25rem' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={isBusy}
                      onClick={() =>
                        runAction(() =>
                          adminPortalService.recordDocumentReviewDemo(
                            detailRes.data!.id,
                            reviewNote || 'Metadatos documentales revisados en prototipo local.'
                          )
                        )
                      }
                    >
                      {isBusy ? 'Registrando...' : 'Registrar revisión documental demostrativa'}
                    </button>
                  </div>
                )
              )}
            </div>

            {/* Información de comprobante de pago (F.4.4) */}
            <div
              style={{
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '0.9rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
                fontSize: '0.82rem',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                <span style={{ fontWeight: 700, color: 'var(--header-title-color)', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Receipt size={16} color="var(--portal-icon-color)" />
                  Comprobante de pago
                </span>
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <PaymentValidationBadge status={detailRes.data.paymentInfo.validationStatus} />
                  <StatusBadge label="No conciliado bancariamente" tone="neutral" />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(155px, 100%), 1fr))', gap: '0.45rem', minWidth: 0 }}>
                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Referencia capturada:</span>{' '}
                  <strong>{detailRes.data.paymentInfo.reference || 'No registrada'}</strong>
                </div>
                <div style={{ minWidth: 0 }}>
                  <span style={{ color: 'var(--text-muted)' }}>Importe esperado:</span>{' '}
                  <strong>
                    {detailRes.data.paymentInfo.expectedAmount !== null
                      ? `$${detailRes.data.paymentInfo.expectedAmount.toFixed(2)} MXN`
                      : 'No disponible'}
                  </strong>
                </div>
                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Archivo:</span>{' '}
                  <strong>{detailRes.data.paymentInfo.documentMetadata.fileName || 'No adjuntado'}</strong>
                </div>
                <div style={{ minWidth: 0 }}>
                  <span style={{ color: 'var(--text-muted)' }}>Huella SHA-256:</span>{' '}
                  <code style={{ fontSize: '0.74rem', wordBreak: 'break-all' }}>
                    {detailRes.data.paymentInfo.documentMetadata.sha256 || 'Sin huella registrada'}
                  </code>
                </div>
              </div>
              <div
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '6px',
                  padding: '0.55rem 0.7rem',
                  fontSize: '0.76rem',
                  color: 'var(--text-secondary)',
                }}
              >
                {PAYMENT_VALIDATION_DISCLAIMER}
              </div>
              {detailRes.data.paymentInfo.alreadyReviewedForCurrentVersion ? (
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.4rem',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    color: 'var(--color-success)',
                    backgroundColor: 'var(--color-success-bg)',
                    padding: '0.4rem 0.65rem',
                    borderRadius: '6px',
                    width: 'fit-content',
                    maxWidth: '100%',
                    flexWrap: 'wrap',
                  }}
                >
                  <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
                  <span>
                    Revisión demostrativa del comprobante ya registrada para la versión actual
                    {detailRes.data.paymentInfo.reviewedAt
                      ? ` (${formatMexicoCityDateTime(detailRes.data.paymentInfo.reviewedAt)})`
                      : ''}
                    . Solo se reactivará si el aspirante sustituye este comprobante.
                  </span>
                </div>
              ) : (
                detailRes.data.allowedActions.canRecordDemoPaymentReview &&
                detailRes.data.paymentInfo.attached && (
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.25rem' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={isBusy}
                      onClick={() =>
                        runAction(() =>
                          adminPortalService.recordPaymentReviewDemo(
                            detailRes.data!.id,
                            reviewNote || 'Metadatos de comprobante revisados en prototipo local.'
                          )
                        )
                      }
                    >
                      {isBusy ? 'Registrando...' : 'Registrar revisión demostrativa de comprobante'}
                    </button>
                  </div>
                )
              )}
            </div>

            {/* Historial real de cambios */}
            <div
              style={{
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '0.9rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
                fontSize: '0.8rem',
              }}
            >
              <strong style={{ color: 'var(--header-title-color)' }}>Historial de cambios</strong>
              {detailRes.data.history.length === 0 ? (
                <span style={{ color: 'var(--text-muted)' }}>
                  Sin eventos de transición registrados aún para esta solicitud.
                </span>
              ) : (
                detailRes.data.history.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '0.4rem',
                      paddingBottom: '0.45rem',
                      borderBottom: '1px solid var(--border-color)',
                    }}
                  >
                    <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                      <strong>{item.accion}</strong> · {item.actorLabel}
                      {item.estadoAnterior && item.estadoPosterior && (
                        <span style={{ color: 'var(--text-secondary)' }}>
                          {' '}
                          ({item.estadoAnterior} → {item.estadoPosterior})
                        </span>
                      )}
                      {item.motivo && (
                        <div style={{ color: 'var(--text-secondary)', marginTop: '2px', overflowWrap: 'anywhere' }}>
                          Motivo: {item.motivo}
                        </div>
                      )}
                    </div>
                    <span style={{ color: 'var(--text-muted)', fontSize: '0.73rem', overflowWrap: 'anywhere' }}>
                      {formatMexicoCityDateTime(item.fecha, { recordId: item.id })}
                    </span>
                  </div>
                ))
              )}
            </div>

            {/* Formulario contextual para acciones que requieren motivo o confirmación */}
            {actionMode && (
              <div
                style={{
                  border: '1px solid var(--ipn-guinda)',
                  backgroundColor: 'var(--bg-alt)',
                  borderRadius: '8px',
                  padding: '0.9rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.65rem',
                }}
              >
                {actionMode === 'APPROVE' ? (
                  <>
                    <div style={{ fontSize: '0.84rem', color: 'var(--text-main)', display: 'flex', gap: '0.45rem', alignItems: 'flex-start' }}>
                      <CheckCircle2 size={18} color="var(--color-success)" style={{ flexShrink: 0, marginTop: '2px' }} />
                      <div>
                        <strong>Confirmar aprobación administrativa:</strong> La solicitud pasará a estado{' '}
                        <strong>APROBADA</strong>. Esta acción <strong>NO crea una inscripción</strong> ni{' '}
                        <strong>consume cupo</strong> (la confirmación de inscripción es una operación independiente).
                      </div>
                    </div>
                    <input
                      type="text"
                      value={reviewNote}
                      onChange={(e) => setReviewNote(e.target.value)}
                      placeholder="Nota opcional de revisión demostrativa..."
                      style={{
                        width: '100%',
                        padding: '0.5rem 0.65rem',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-card)',
                        color: 'var(--text-main)',
                        fontSize: '0.84rem',
                      }}
                    />
                  </>
                ) : (
                  <>
                    <div style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--header-title-color)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                      <AlertTriangle size={16} color="var(--color-warning)" />
                      {actionMode === 'CORRECTION'
                        ? 'Motivo obligatorio de solicitud de corrección'
                        : actionMode === 'REJECT'
                        ? 'Motivo obligatorio de rechazo administrativo'
                        : 'Motivo obligatorio de cancelación de solicitud'}
                    </div>
                    <textarea
                      value={reasonText}
                      onChange={(e) => setReasonText(e.target.value)}
                      placeholder="Describe claramente el motivo (mínimo 5 caracteres)..."
                      rows={3}
                      style={{
                        width: '100%',
                        padding: '0.55rem 0.65rem',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-card)',
                        color: 'var(--text-main)',
                        fontSize: '0.84rem',
                      }}
                    />
                  </>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={isBusy}
                    onClick={() => {
                      setActionMode(null);
                      setReasonText('');
                    }}
                  >
                    Volver
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={isBusy}
                    onClick={() => {
                      if (actionMode === 'APPROVE') {
                        runAction(() =>
                          adminPortalService.approveRequest(detailRes.data!.id, {
                            notaValidacionDocumental: reviewNote || undefined,
                          })
                        );
                      } else if (actionMode === 'CORRECTION') {
                        runAction(() =>
                          adminPortalService.requestCorrection(detailRes.data!.id, reasonText)
                        );
                      } else if (actionMode === 'REJECT') {
                        runAction(() =>
                          adminPortalService.rejectRequest(detailRes.data!.id, reasonText)
                        );
                      } else if (actionMode === 'CANCEL') {
                        runAction(() =>
                          adminPortalService.cancelRequest(detailRes.data!.id, reasonText)
                        );
                      }
                    }}
                  >
                    {isBusy ? 'Procesando...' : 'Confirmar operación'}
                  </button>
                </div>
              </div>
            )}

            {/* Requisitos faltantes para aprobar (OBS-21 / OBS-22) o bloqueo de cancelación (Sección 10) */}
            {detailRes.data.allowedActions.approvalBlockReasons.length > 0 && (
              <div
                role="status"
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '0.75rem 0.9rem',
                  fontSize: '0.8rem',
                  color: 'var(--text-secondary)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.3rem',
                  overflowWrap: 'anywhere',
                }}
              >
                <strong style={{ color: 'var(--text-main)' }}>
                  Requisitos pendientes para habilitar la aprobación administrativa:
                </strong>
                <ul style={{ margin: '0.1rem 0 0 1.15rem', padding: 0, lineHeight: 1.45 }}>
                  {detailRes.data.allowedActions.approvalBlockReasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}

            {detailRes.data.allowedActions.cancelBlockReason && (
              <div
                role="note"
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '0.65rem 0.9rem',
                  fontSize: '0.78rem',
                  color: 'var(--text-secondary)',
                  overflowWrap: 'anywhere',
                }}
              >
                <strong style={{ color: 'var(--text-main)' }}>Cancelación protegida:</strong>{' '}
                {detailRes.data.allowedActions.cancelBlockReason}
              </div>
            )}

            {/* Acciones permitidas derivadas estrictamente de F.2 / F.2-R2 */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.5rem',
                borderTop: '1px solid var(--border-color)',
                paddingTop: '0.85rem',
              }}
            >
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                {detailRes.data.allowedActions.canStartReview && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={isBusy}
                    onClick={() => runAction(() => adminPortalService.startReview(detailRes.data!.id))}
                  >
                    Iniciar revisión
                  </button>
                )}
                {detailRes.data.estado === 'EN_REVISION' && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={isBusy || !detailRes.data.allowedActions.canApprove}
                    title={
                      !detailRes.data.allowedActions.canApprove
                        ? detailRes.data.allowedActions.approvalBlockReasons.join(' ')
                        : 'Aprobar solicitud administrativamente'
                    }
                    onClick={() => {
                      if (detailRes.data?.allowedActions.canApprove) {
                        setActionMode('APPROVE');
                      }
                    }}
                  >
                    Aprobar administrativamente
                  </button>
                )}
                {detailRes.data.allowedActions.canRequestCorrection && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={isBusy}
                    onClick={() => setActionMode('CORRECTION')}
                  >
                    Solicitar corrección
                  </button>
                )}
                {detailRes.data.allowedActions.canReject && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={isBusy}
                    onClick={() => setActionMode('REJECT')}
                  >
                    Rechazar
                  </button>
                )}
                {detailRes.data.allowedActions.canCancel && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={isBusy}
                    onClick={() => setActionMode('CANCEL')}
                  >
                    Cancelar solicitud
                  </button>
                )}
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={isBusy}
                onClick={onClose}
              >
                Cerrar
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
