// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 1: VENTANILLA ADMINISTRATIVA REMOTA (FASE P1.4B — SUPABASE_AUTH)
// ============================================================================
// - Exclusivo para el perfil operativo `ADMINISTRATIVO` verificado en Supabase Auth.
// - Separación estricta de perfiles: `ADMIN` no ejecuta acciones de Ventanilla.
// - Consume exclusivamente `remotePreregistrationService` (RPCs de Migración 10
//   y URLs firmadas cortas sobre bucket privado `celex-prereg-docs`).
// - Jamás importa `dbRepository`, `adminPortalService`, `authService` ni ejecuta
//   eliminaciones físicas ni conciliación bancaria automática.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileCheck2,
  FileClock,
  Landmark,
  RefreshCw,
  Search,
  ShieldAlert,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type { AuthSession, PreRegistrationStatus } from '../../../types';
import {
  canRoleOperateVentanilla,
  generateIdempotentKey,
  REMOTE_PAYMENT_ACCREDITATION_DISCLAIMER,
  remotePreregistrationService,
  type RemotePreregistrationService,
  type RemoteVentanillaSnapshot,
} from '../../../layer2_business/remotePreregistrationService';
import type {
  RemoteEnrollmentRecord,
  RemotePreregistrationRecord,
} from '../../../layer3_data/remotePreregistrationRepository';
import { EmptyState, InlineNotice, SectionHeader, StatCard, StatusBadge } from '../teacher/teacherUi';
import { RemoteRequestHistoryModal } from './RemoteRequestHistoryModal';
import {
  formatAspiranteTypeLabel,
  formatDocumentReviewStatusLabel,
  formatEnrollmentStatusLabel,
  formatPaymentReviewStatusLabel,
  formatPreregistrationStatusLabel,
} from '../../../utils/preregistrationLabels';

export type RemoteAdministrativeWorkflowMode =
  | 'solicitudes'
  | 'documentos'
  | 'comprobantes'
  | 'inscripciones'
  | 'alumnos'
  | 'expedientes';

export interface RemoteAdministrativeWorkflowViewsProps {
  session: AuthSession;
  mode: RemoteAdministrativeWorkflowMode;
  service?: RemotePreregistrationService;
  onRefreshData?: () => void;
}

function statusTone(estado: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  switch (estado) {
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

export const RemoteAdministrativeWorkflowViews: React.FC<RemoteAdministrativeWorkflowViewsProps> = ({
  session,
  mode,
  service = remotePreregistrationService,
  onRefreshData,
}) => {
  const isAuthorizedStaff =
    session.isAuthenticated &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.user !== null &&
    canRoleOperateVentanilla(session.user.rol);

  const [snapshot, setSnapshot] = useState<RemoteVentanillaSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Filtros
  const [search, setSearch] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<PreRegistrationStatus | 'TODOS'>('TODOS');
  const [onlyOperable, setOnlyOperable] = useState<boolean>(false);

  // Observación / motivo inline por acción
  const [actionModal, setActionModal] = useState<
    | {
        readonly kind: 'DOC_OBS' | 'DOC_REJ' | 'PAY_OBS' | 'PAY_REJ' | 'REQ_CORR' | 'REQ_REJ' | 'REQ_CANCEL';
        readonly request: RemotePreregistrationRecord;
      }
    | {
        readonly kind: 'CANCEL_ENR';
        readonly enrollment: RemoteEnrollmentRecord;
      }
    | null
  >(null);
  const [actionText, setActionText] = useState<string>('');
  const [historyRequest, setHistoryRequest] = useState<RemotePreregistrationRecord | null>(null);

  // operation_id idempotente por solicitud durante confirmación de inscripción
  const confirmOpIdsRef = useRef<Record<string, string>>({});

  const loadSnapshot = useCallback(async () => {
    if (!isAuthorizedStaff) return;
    setLoading(true);
    setLoadError(null);
    const res = await service.loadVentanillaSnapshot(session);
    if (!res.ok) {
      setLoadError(res.error);
      setLoading(false);
      return;
    }
    setSnapshot(res.data);
    setLoading(false);
  }, [isAuthorizedStaff, service, session]);

  useEffect(() => {
    if (!isAuthorizedStaff) return;
    void loadSnapshot();
    return service.subscribeChanges(() => {
      void loadSnapshot();
    });
  }, [isAuthorizedStaff, loadSnapshot, service]);

  const filteredRequests = useMemo(() => {
    const all = snapshot?.requests ?? [];
    const q = search.trim().toLowerCase();
    return all.filter((r) => {
      if (onlyOperable && r.isLegacyNonOperable) return false;
      if (mode === 'solicitudes' && statusFilter !== 'TODOS' && r.estado !== statusFilter) return false;
      if (mode === 'documentos' && (r.isLegacyNonOperable || !['REGISTRADA', 'EN_REVISION', 'REQUIERE_CORRECCION'].includes(r.estado))) {
        return false;
      }
      if (mode === 'comprobantes' && (r.isLegacyNonOperable || !['REGISTRADA', 'EN_REVISION', 'REQUIERE_CORRECCION'].includes(r.estado))) {
        return false;
      }
      if (q) {
        const hay = `${r.folio} ${r.aspiranteNombre} ${r.identificador} ${r.correo} ${r.cursoNombre} ${r.idioma} ${r.numeroReferenciaPago}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [snapshot, search, statusFilter, onlyOperable, mode]);

  if (!isAuthorizedStaff) {
    return (
      <div
        role="alert"
        data-testid="remote-administrative-workflow-denied"
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '2rem',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '0.65rem',
        }}
      >
        <ShieldAlert size={32} color="var(--ipn-guinda)" />
        <h3 style={{ margin: 0, color: 'var(--header-title-color)' }}>
          Operación reservada exclusivamente a Ventanilla (ADMINISTRATIVO)
        </h3>
        <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)', maxWidth: '540px' }}>
          La validación documental, acreditación administrativa de comprobantes y confirmación de inscripciones
          requieren una cuenta activa con rol <strong>ADMINISTRATIVO</strong> en Supabase Auth.
        </p>
      </div>
    );
  }

  const openSignedDoc = async (key: string, path: string) => {
    setBusyKey(key);
    setNotice(null);
    const res = await service.getSignedDocumentPreviewUrl(session, path);
    setBusyKey(null);
    if (!res.ok) {
      setNotice({ type: 'error', text: res.error });
      return;
    }
    if (typeof window !== 'undefined') {
      window.open(res.data.signedUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const runDirectAction = async (key: string, fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) => {
    setBusyKey(key);
    setNotice(null);
    const res = await fn();
    setBusyKey(null);
    if (!res.ok) {
      setNotice({ type: 'error', text: res.error || 'No fue posible completar la acción.' });
      return;
    }
    setNotice({ type: 'success', text: res.message || 'Operación aplicada en Supabase.' });
    onRefreshData?.();
  };

  const handleConfirmEnrollment = async (req: RemotePreregistrationRecord) => {
    const opId = confirmOpIdsRef.current[req.id] ?? generateIdempotentKey('confirm');
    confirmOpIdsRef.current[req.id] = opId;
    await runDirectAction(`confirm-${req.id}`, async () => {
      const res = await service.confirmEnrollment(session, { request: req, operationId: opId });
      if (res.ok) {
        delete confirmOpIdsRef.current[req.id];
      }
      return res;
    });
  };

  const handleSubmitActionModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal) return;
    const obs = actionText.trim();
    if (obs.length < 5) {
      setNotice({ type: 'error', text: 'Registra una observación o motivo detallado (mínimo 5 caracteres).' });
      return;
    }

    const current = actionModal;
    await runDirectAction('modal-submit', async () => {
      if (current.kind === 'CANCEL_ENR') {
        return service.cancelEnrollment(session, current.enrollment.id, obs);
      }
      if (current.kind === 'DOC_OBS') {
        return service.reviewDocument(session, { request: current.request, decision: 'OBSERVADO', observation: obs });
      }
      if (current.kind === 'DOC_REJ') {
        return service.reviewDocument(session, { request: current.request, decision: 'RECHAZADO', observation: obs });
      }
      if (current.kind === 'PAY_OBS') {
        return service.reviewPayment(session, { request: current.request, decision: 'OBSERVADO', observation: obs });
      }
      if (current.kind === 'PAY_REJ') {
        return service.reviewPayment(session, { request: current.request, decision: 'RECHAZADO', observation: obs });
      }
      if (current.kind === 'REQ_CORR') {
        return service.updateRequestStatus(session, { request: current.request, nextStatus: 'REQUIERE_CORRECCION', observation: obs });
      }
      if (current.kind === 'REQ_REJ') {
        return service.updateRequestStatus(session, { request: current.request, nextStatus: 'RECHAZADA', observation: obs });
      }
      return service.updateRequestStatus(session, { request: current.request, nextStatus: 'CANCELADA', observation: obs });
    });
    setActionModal(null);
    setActionText('');
  };

  const actionFormBanner = actionModal ? (
    <form
      onSubmit={handleSubmitActionModal}
      data-testid="remote-admin-action-reason-form"
      style={{
        backgroundColor: 'var(--bg-card)',
        border: '2px solid var(--ipn-guinda)',
        borderRadius: '10px',
        padding: '1rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.65rem',
      }}
    >
      <strong style={{ color: 'var(--header-title-color)' }}>
        {actionModal.kind === 'CANCEL_ENR'
          ? `Cancelar inscripción ${actionModal.enrollment.folio} (${actionModal.enrollment.alumnoNombre})`
          : `Registrar observación / dictamen — Folio ${actionModal.request.folio}`}
      </strong>
      <textarea
        className="input-field"
        rows={2}
        placeholder="Describe con claridad la observación o motivo (mínimo 5 caracteres)..."
        value={actionText}
        onChange={(e) => setActionText(e.target.value)}
        minLength={5}
        maxLength={500}
        required
      />
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setActionModal(null)} disabled={busyKey === 'modal-submit'}>
          Cancelar
        </button>
        <button type="submit" className="btn btn-primary btn-sm" disabled={busyKey === 'modal-submit'}>
          {busyKey === 'modal-submit' ? 'Guardando…' : 'Confirmar en servidor'}
        </button>
      </div>
    </form>
  ) : null;

  // -------------------------------------------------------------------------
  // MODO: EXPEDIENTES / ALUMNOS
  // -------------------------------------------------------------------------
  if (mode === 'alumnos' || mode === 'expedientes') {
    const q = search.trim().toLowerCase();
    const students = (snapshot?.students ?? []).filter((s) => {
      if (!q) return true;
      return `${s.nombreCompleto} ${s.boleta || ''} ${s.rfc} ${s.correo} ${s.carrera}`.toLowerCase().includes(q);
    });

    return (
      <div data-testid={`remote-administrative-${mode}`} style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem', minWidth: 0 }}>
        <SectionHeader
          title={mode === 'expedientes' ? 'Expedientes administrativos consolidados' : 'Expedientes de alumnos (remoto)'}
          subtitle="Consulta segura de alumnos_celex (sin credenciales) vinculada con sus solicitudes e inscripciones."
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadSnapshot()} disabled={loading}>
              <RefreshCw size={14} /> Actualizar
            </button>
          }
        />

        {notice && <InlineNotice type={notice.type} text={notice.text} onDismiss={() => setNotice(null)} />}
        {loadError && <div role="alert" style={{ color: 'var(--color-danger)' }}>{loadError}</div>}

        <div style={{ position: 'relative' }}>
          <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input
            type="text"
            className="input-field"
            style={{ width: '100%', paddingLeft: '2.25rem' }}
            placeholder="Buscar alumno por nombre, boleta, RFC, correo o carrera..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {loading ? (
          <div role="status" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
            Cargando expedientes desde Supabase…
          </div>
        ) : students.length === 0 ? (
          <EmptyState title="Sin alumnos coincidentes" description="No hay expedientes que coincidan con la búsqueda." />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))', gap: '0.85rem' }}>
            {students.map((st) => {
              const stReqs = (snapshot?.requests ?? []).filter((r) => r.alumnoId === st.id);
              const stEnrs = (snapshot?.enrollments ?? []).filter((e) => e.alumnoId === st.id);
              return (
                <div key={st.id} style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem' }}>
                    <strong style={{ color: 'var(--header-title-color)' }}>{st.nombreCompleto}</strong>
                    <StatusBadge label={st.estadoAdministrativo} tone={st.estadoAdministrativo === 'ACTIVO' || st.estadoAdministrativo === 'EGRESADO' ? 'success' : 'warning'} />
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                    {st.tipoAspirante === 'EXTERNO' ? `RFC: ${st.rfc}` : `Boleta: ${st.boleta || st.rfc}`} · {st.carrera}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', wordBreak: 'break-word' }}>
                    {st.correo} · Tel: {st.telefono || 'N/D'}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-main)', marginTop: '0.2rem' }}>
                    <strong>{stReqs.length}</strong> solicitud(es) · <strong>{stEnrs.length}</strong> inscripción(es)
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // MODO: INSCRIPCIONES + CONFIRMACIÓN ATÓMICA + DIAGNÓSTICO DE OCUPACIÓN
  // -------------------------------------------------------------------------
  if (mode === 'inscripciones') {
    const readyToConfirm = (snapshot?.requests ?? []).filter(
      (r) => !r.isLegacyNonOperable && r.estado === 'APROBADA' && !r.inscripcionId
    );
    const enrollments = snapshot?.enrollments ?? [];
    const diagnostics = snapshot?.diagnostics ?? [];

    return (
      <div data-testid="remote-administrative-inscripciones" style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem', minWidth: 0 }}>
        <RemoteRequestHistoryModal
          request={historyRequest}
          session={session}
          service={service}
          onClose={() => setHistoryRequest(null)}
        />
        <SectionHeader
          title="Inscripciones acreditadas y confirmación atómica"
          subtitle="Convierte solicitudes aprobadas en inscritas (reconociendo su propia reserva) y administra bajas con trazabilidad."
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadSnapshot()} disabled={loading}>
              <RefreshCw size={14} /> Actualizar
            </button>
          }
        />

        {notice && <InlineNotice type={notice.type} text={notice.text} onDismiss={() => setNotice(null)} />}
        {loadError && <div role="alert" style={{ color: 'var(--color-danger)' }}>{loadError}</div>}
        {actionFormBanner}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', gap: '0.8rem' }}>
          <StatCard label="Aprobadas listas para inscribir" value={readyToConfirm.length} tone="oro" />
          <StatCard label="Inscripciones activas" value={snapshot?.counts.activeEnrollments ?? 0} tone="success" />
          <StatCard label="Total inscripciones (histórico)" value={enrollments.length} />
        </div>

        {/* Cola de solicitudes APROBADA listas para confirmación atómica */}
        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <h3 style={{ margin: 0, fontSize: '0.96rem', color: 'var(--header-title-color)' }}>
            Solicitudes aprobadas pendientes de confirmación ({readyToConfirm.length})
          </h3>
          {readyToConfirm.length === 0 ? (
            <p style={{ margin: 0, fontSize: '0.83rem', color: 'var(--text-secondary)' }}>
              No hay solicitudes en estado Aprobada pendientes de inscripción.
            </p>
          ) : (
            readyToConfirm.map((req) => (
              <div key={req.id} style={{ border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div>
                  <div style={{ fontWeight: 800 }}>{req.folio} · {req.aspiranteNombre}</div>
                  <div style={{ fontSize: '0.81rem', color: 'var(--text-secondary)' }}>
                    {req.idioma} · {req.cursoNombre} · Ref: {req.numeroReferenciaPago} · ${req.montoPago.toFixed(2)} MXN
                  </div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    data-testid={`btn-view-history-${req.id}`}
                    onClick={() => setHistoryRequest(req)}
                  >
                    <FileClock size={14} /> Ver historial
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busyKey === `confirm-${req.id}`}
                    onClick={() => void handleConfirmEnrollment(req)}
                  >
                    <UserCheck size={14} /> {busyKey === `confirm-${req.id}` ? 'Confirmando…' : 'Confirmar inscripción atómica'}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Padrón de inscripciones persistidas */}
        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <h3 style={{ margin: 0, fontSize: '0.96rem', color: 'var(--header-title-color)' }}>
            Inscripciones registradas en Supabase ({enrollments.length})
          </h3>
          {enrollments.length === 0 ? (
            <p style={{ margin: 0, fontSize: '0.83rem', color: 'var(--text-secondary)' }}>Sin inscripciones registradas.</p>
          ) : (
            enrollments.map((enr) => (
              <div key={enr.id} style={{ border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.65rem' }}>
                <div>
                  <div style={{ fontWeight: 700 }}>{enr.folio} · {enr.alumnoNombre} ({enr.alumnoBoleta})</div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                    {enr.idioma} · Grupo <strong>{enr.grupo}</strong> · {enr.salon} · {enr.horarioTexto} · Fecha: {enr.fechaInscripcion}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <StatusBadge label={formatEnrollmentStatusLabel(enr.estado)} tone={statusTone(enr.estado)} />
                  {(enr.estado === 'INSCRITO' || enr.estado === 'EN_CURSO') && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setActionModal({ kind: 'CANCEL_ENR', enrollment: enr });
                        setActionText('');
                      }}
                    >
                      <XCircle size={13} /> Cancelar inscripción
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Diagnóstico de ocupación histórica (solo lectura — nunca reconcilia automáticamente) */}
        {diagnostics.length > 0 && (
          <div
            data-testid="remote-occupancy-diagnostic-panel"
            style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
              <h3 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--header-title-color)' }}>
                Diagnóstico de ocupación histórica vs. inscripciones efectivas
              </h3>
              <StatusBadge label="Solo lectura · Sin reconciliación automática" tone="info" />
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                    <th style={{ padding: '0.45rem' }}>Grupo</th>
                    <th style={{ padding: '0.45rem' }}>Idioma</th>
                    <th style={{ padding: '0.45rem' }}>Cupo máx.</th>
                    <th style={{ padding: '0.45rem' }}>Almacenado</th>
                    <th style={{ padding: '0.45rem' }}>Inscripciones efectivas</th>
                    <th style={{ padding: '0.45rem' }}>Reservas aprobadas</th>
                    <th style={{ padding: '0.45rem' }}>Reservas históricas</th>
                    <th style={{ padding: '0.45rem' }}>Delta histórico</th>
                  </tr>
                </thead>
                <tbody>
                  {diagnostics.map((d) => (
                    <tr key={d.cursoId} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.45rem', fontWeight: 700 }}>{d.codigoGrupo}</td>
                      <td style={{ padding: '0.45rem' }}>{d.idioma}</td>
                      <td style={{ padding: '0.45rem' }}>{d.cupoMaximo}</td>
                      <td style={{ padding: '0.45rem', fontWeight: 700 }}>{d.cupoOcupadoAlmacenado}</td>
                      <td style={{ padding: '0.45rem' }}>{d.inscripcionesEfectivas}</td>
                      <td style={{ padding: '0.45rem' }}>{d.reservasAprobadas}</td>
                      <td style={{ padding: '0.45rem', color: d.reservasHistoricasNoOperables > 0 ? 'var(--color-warning)' : 'var(--text-muted)' }}>
                        {d.reservasHistoricasNoOperables}
                      </td>
                      <td style={{ padding: '0.45rem', color: d.deltaHistorico !== 0 ? 'var(--color-warning)' : 'var(--color-success)', fontWeight: 700 }}>
                        {d.deltaHistorico}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // MODOS: SOLICITUDES | DOCUMENTOS | COMPROBANTES
  // -------------------------------------------------------------------------
  const titleByMode: Record<'solicitudes' | 'documentos' | 'comprobantes', string> = {
    solicitudes: 'Bandeja de solicitudes de prerregistro (Ventanilla)',
    documentos: 'Validación documental de identificaciones (Storage privado)',
    comprobantes: 'Acreditación administrativa de comprobantes de pago',
  };

  return (
    <div data-testid={`remote-administrative-${mode}`} style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem', minWidth: 0 }}>
      <RemoteRequestHistoryModal
        request={historyRequest}
        session={session}
        service={service}
        onClose={() => setHistoryRequest(null)}
      />
      <SectionHeader
        title={titleByMode[mode]}
        subtitle="Operación exclusiva de ADMINISTRATIVO · Documentos privados con enlaces firmados temporales (180 s)."
        action={
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadSnapshot()} disabled={loading}>
            <RefreshCw size={14} /> Actualizar
          </button>
        }
      />

      {notice && <InlineNotice type={notice.type} text={notice.text} onDismiss={() => setNotice(null)} />}
      {loadError && <div role="alert" style={{ color: 'var(--color-danger)' }}>{loadError}</div>}

      {mode === 'comprobantes' && (
        <div role="status" style={{ backgroundColor: 'rgba(197, 155, 39, 0.09)', border: '1px solid var(--ipn-oro)', borderRadius: '8px', padding: '0.8rem 1rem', fontSize: '0.81rem', display: 'flex', alignItems: 'flex-start', gap: '0.5rem' }}>
          <Landmark size={16} color="var(--header-sub-oro)" style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>{REMOTE_PAYMENT_ACCREDITATION_DISCLAIMER}</span>
        </div>
      )}

      {actionFormBanner}

      <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.85rem', display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center' }}>
        <input
          type="text"
          className="input-field"
          style={{ flex: '1 1 220px' }}
          placeholder="Buscar por folio, alumno, boleta/RFC, curso o referencia..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {mode === 'solicitudes' && (
          <select
            className="input-field"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as PreRegistrationStatus | 'TODOS')}
            aria-label="Filtrar solicitudes por estado"
          >
            <option value="TODOS">Todos los estados</option>
            <option value="REGISTRADA">{formatPreregistrationStatusLabel('REGISTRADA')}</option>
            <option value="EN_REVISION">{formatPreregistrationStatusLabel('EN_REVISION')}</option>
            <option value="REQUIERE_CORRECCION">{formatPreregistrationStatusLabel('REQUIERE_CORRECCION')}</option>
            <option value="APROBADA">{formatPreregistrationStatusLabel('APROBADA')}</option>
            <option value="INSCRITA">{formatPreregistrationStatusLabel('INSCRITA')}</option>
            <option value="RECHAZADA">{formatPreregistrationStatusLabel('RECHAZADA')}</option>
            <option value="CANCELADA">{formatPreregistrationStatusLabel('CANCELADA')}</option>
          </select>
        )}
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.81rem', cursor: 'pointer' }}>
          <input type="checkbox" checked={onlyOperable} onChange={(e) => setOnlyOperable(e.target.checked)} />
          <span>Ocultar registros históricos no operables</span>
        </label>
      </div>

      {loading ? (
        <div role="status" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
          Consultando solicitudes desde Supabase…
        </div>
      ) : filteredRequests.length === 0 ? (
        <EmptyState title="Sin solicitudes en esta bandeja" description="No se encontraron registros para los filtros seleccionados." />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          {filteredRequests.map((req) => {
            const canReviewFiles = !req.isLegacyNonOperable && (req.estado === 'REGISTRADA' || req.estado === 'EN_REVISION');
            const canApprove =
              !req.isLegacyNonOperable &&
              req.estado === 'EN_REVISION' &&
              req.documentoEstado === 'VALIDADO' &&
              req.pagoEstado === 'ACREDITADO';
            const canConfirm = !req.isLegacyNonOperable && req.estado === 'APROBADA' && !req.inscripcionId;
            return (
              <div
                key={req.id}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: `1px solid ${req.isLegacyNonOperable ? 'var(--color-warning)' : 'var(--border-color)'}`,
                  borderRadius: '10px',
                  padding: '1rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.65rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <div>
                    <div style={{ fontWeight: 800, color: 'var(--header-title-color)' }}>
                      {req.folio} · {req.aspiranteNombre}
                    </div>
                    <div style={{ fontSize: '0.81rem', color: 'var(--text-secondary)' }}>
                      {formatAspiranteTypeLabel(req.tipoAspirante)} ({req.identificador}) · {req.idioma} · {req.cursoNombre} · Ref: <strong>{req.numeroReferenciaPago}</strong> · ${req.montoPago.toFixed(2)} MXN
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                    {req.isLegacyNonOperable && (
                      <StatusBadge label="Histórico no operable" tone="warning" />
                    )}
                    <StatusBadge label={formatPreregistrationStatusLabel(req.estado)} tone={statusTone(req.estado)} />
                    <StatusBadge label={`Identificación: ${formatDocumentReviewStatusLabel(req.documentoEstado)}`} tone={statusTone(req.documentoEstado)} />
                    <StatusBadge label={`Pago: ${formatPaymentReviewStatusLabel(req.pagoEstado)}`} tone={statusTone(req.pagoEstado)} />
                  </div>
                </div>

                {req.isLegacyNonOperable ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    <div style={{ fontSize: '0.79rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '0.4rem', backgroundColor: 'var(--bg-alt)', padding: '0.6rem 0.8rem', borderRadius: '6px' }}>
                      <AlertTriangle size={15} color="var(--color-warning)" />
                      <span>
                        Registro histórico sin <code>alumno_id</code> verificado o con referencia local (<code>archivo-local://</code>). Se conserva íntegro para consulta y requiere regularización previa antes de operarse en el flujo nuevo.
                      </span>
                    </div>
                    <div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        data-testid={`btn-view-history-${req.id}`}
                        onClick={() => setHistoryRequest(req)}
                      >
                        <FileClock size={13} /> Ver historial
                      </button>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      data-testid={`btn-view-history-${req.id}`}
                      onClick={() => setHistoryRequest(req)}
                    >
                      <FileClock size={13} /> Ver historial
                    </button>
                    {req.identificacionPath && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busyKey === `open-id-${req.id}`}
                        onClick={() => void openSignedDoc(`open-id-${req.id}`, req.identificacionPath)}
                      >
                        <ExternalLink size={13} /> Ver identificación
                      </button>
                    )}
                    {req.comprobantePagoPath && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busyKey === `open-pay-${req.id}`}
                        onClick={() => void openSignedDoc(`open-pay-${req.id}`, req.comprobantePagoPath)}
                      >
                        <ExternalLink size={13} /> Ver comprobante
                      </button>
                    )}

                    {/* Acciones documentales */}
                    {canReviewFiles && (mode === 'solicitudes' || mode === 'documentos') && (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={busyKey === `doc-ok-${req.id}` || req.documentoEstado === 'VALIDADO'}
                          onClick={() =>
                            void runDirectAction(`doc-ok-${req.id}`, () =>
                              service.reviewDocument(session, { request: req, decision: 'VALIDADO' })
                            )
                          }
                        >
                          <CheckCircle2 size={13} /> Validar identificación
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setActionModal({ kind: 'DOC_OBS', request: req });
                            setActionText('');
                          }}
                        >
                          Observar identificación
                        </button>
                      </>
                    )}

                    {/* Acciones de pago */}
                    {canReviewFiles && (mode === 'solicitudes' || mode === 'comprobantes') && (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={busyKey === `pay-ok-${req.id}` || req.pagoEstado === 'ACREDITADO'}
                          onClick={() =>
                            void runDirectAction(`pay-ok-${req.id}`, () =>
                              service.reviewPayment(session, { request: req, decision: 'ACREDITADO' })
                            )
                          }
                        >
                          <ClipboardCheck size={13} /> Acreditar pago
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setActionModal({ kind: 'PAY_OBS', request: req });
                            setActionText('');
                          }}
                        >
                          Observar pago
                        </button>
                      </>
                    )}

                    {/* Transiciones de solicitud */}
                    {mode === 'solicitudes' && req.estado === 'EN_REVISION' && (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setActionModal({ kind: 'REQ_CORR', request: req });
                            setActionText('');
                          }}
                        >
                          Solicitar corrección
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={!canApprove || busyKey === `approve-${req.id}`}
                          title={
                            canApprove
                              ? 'Aprobar solicitud y reservar lugar'
                              : 'Requiere identificación validada y comprobante acreditado'
                          }
                          onClick={() =>
                            void runDirectAction(`approve-${req.id}`, () =>
                              service.updateRequestStatus(session, { request: req, nextStatus: 'APROBADA' })
                            )
                          }
                        >
                          <FileCheck2 size={13} /> Aprobar (Reservar cupo)
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setActionModal({ kind: 'REQ_REJ', request: req });
                            setActionText('');
                          }}
                        >
                          Rechazar
                        </button>
                      </>
                    )}

                    {canConfirm && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busyKey === `confirm-${req.id}`}
                        onClick={() => void handleConfirmEnrollment(req)}
                      >
                        <UserCheck size={13} /> {busyKey === `confirm-${req.id}` ? 'Confirmando…' : 'Confirmar inscripción'}
                      </button>
                    )}

                    {['REGISTRADA', 'EN_REVISION', 'REQUIERE_CORRECCION', 'APROBADA'].includes(req.estado) && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setActionModal({ kind: 'REQ_CANCEL', request: req });
                          setActionText('');
                        }}
                      >
                        Cancelar
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
