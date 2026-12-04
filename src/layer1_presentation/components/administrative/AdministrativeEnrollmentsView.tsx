// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: MÓDULO 6 — GESTIÓN DE INSCRIPCIONES (FASE F.3)
// ============================================================================
// - Consume exclusivamente Capa 2 (`adminPortalService`), sin acceso directo
//   a `localStorage` ni a repositorios de Capa 3.
// - Indicadores dinámicos 100% derivados de los registros reales.
// - Regularización explícita de aprobaciones anteriores (F.3.4) sin consumo
//   de cupo ni segunda aprobación.
// - Confirmación explícita con modal accesible (foco visible, Tab/Shift+Tab,
//   cierre Esc, restauración de foco), asignación académica válida y cupos
//   antes/después (F.3.5, F.3.6, F.3.13).
// ============================================================================

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Eye,
  Filter,
  GraduationCap,
  Info,
  MapPin,
  RotateCcw,
  Search,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  adminPortalService,
  type AdminEnrollmentCandidateRow,
  type AdminEnrollmentRecordRow,
  type AdminEnrollmentsFilters,
} from '../../../layer2_business/adminPortalService';
import { adminStudentLifecycleService } from '../../../layer2_business/adminStudentLifecycleService';
import { formatMexicoCityDateTime } from '../../../utils/mexicoDateTime';
import { EmptyState, SectionHeader, StatCard, StatusBadge } from '../teacher/teacherUi';
import { RequestStatusBadge, ResponsiveTableWrapper } from './administrativeUi';
import { useAccessibleDialog } from './useAccessibleDialog';

interface AdministrativeEnrollmentsViewProps {
  version: number;
  onInspectRequest: (requestId: string) => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

type ActiveSubView = 'CANDIDATAS' | 'INSCRIPCIONES';

const ENROLLMENT_STATUS_BADGE: Record<
  string,
  { label: string; tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral' }
> = {
  INSCRITO: { label: 'Inscrito', tone: 'success' },
  EN_CURSO: { label: 'En curso', tone: 'info' },
  ACREDITADO: { label: 'Acreditado (Histórica)', tone: 'neutral' },
  CANCELADO: { label: 'Dada de baja', tone: 'danger' },
};

export const AdministrativeEnrollmentsView: React.FC<AdministrativeEnrollmentsViewProps> = ({
  version,
  onInspectRequest,
  onSuccess,
  onError,
}) => {
  const [subView, setSubView] = useState<ActiveSubView>('CANDIDATAS');
  const [search, setSearch] = useState('');
  const [idioma, setIdioma] = useState('TODOS');
  const [cursoId, setCursoId] = useState('TODOS');
  const [periodo, setPeriodo] = useState('TODOS');
  const [grupo, setGrupo] = useState('TODOS');
  const [estado, setEstado] = useState<NonNullable<AdminEnrollmentsFilters['estado']>>('TODOS');
  const [sortOrder, setSortOrder] = useState<'NEWEST' | 'OLDEST'>('NEWEST');

  // Estado del modal de regularización (F.3.4)
  const [regularizingCandidate, setRegularizingCandidate] =
    useState<AdminEnrollmentCandidateRow | null>(null);
  const [regDocChecked, setRegDocChecked] = useState(false);
  const [regPayChecked, setRegPayChecked] = useState(false);
  const [regNote, setRegNote] = useState('');
  const [regSubmitting, setRegSubmitting] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);

  // Estado del modal de confirmación de inscripción (F.3.5 + F.3.6)
  const [confirmCandidate, setConfirmCandidate] = useState<AdminEnrollmentCandidateRow | null>(
    null
  );
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [confirmOperationId, setConfirmOperationId] = useState<string>('');
  const [confirmSubmitting, setConfirmSubmitting] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  // Estado del modal de detalle de inscripción registrada
  const [selectedEnrollmentRow, setSelectedEnrollmentRow] =
    useState<AdminEnrollmentRecordRow | null>(null);

  // Estado del modal de baja académica individual (F.4.8)
  const [withdrawingEnrollmentRow, setWithdrawingEnrollmentRow] =
    useState<AdminEnrollmentRecordRow | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [withdrawConfirmed, setWithdrawConfirmed] = useState(false);
  const [withdrawSubmitting, setWithdrawSubmitting] = useState(false);

  const regDialogRef = useRef<HTMLDivElement | null>(null);
  const confirmDialogRef = useRef<HTMLDivElement | null>(null);
  const detailDialogRef = useRef<HTMLDivElement | null>(null);
  const withdrawDialogRef = useRef<HTMLDivElement | null>(null);

  useAccessibleDialog(
    Boolean(regularizingCandidate),
    () => setRegularizingCandidate(null),
    regSubmitting,
    regDialogRef
  );
  useAccessibleDialog(
    Boolean(confirmCandidate),
    () => setConfirmCandidate(null),
    confirmSubmitting,
    confirmDialogRef
  );
  useAccessibleDialog(
    Boolean(selectedEnrollmentRow),
    () => setSelectedEnrollmentRow(null),
    false,
    detailDialogRef
  );
  useAccessibleDialog(
    Boolean(withdrawingEnrollmentRow),
    () => setWithdrawingEnrollmentRow(null),
    withdrawSubmitting,
    withdrawDialogRef
  );

  const workspaceRes = useMemo(() => {
    void version;
    return adminPortalService.getEnrollmentsWorkspace({
      search,
      idioma,
      cursoId,
      periodo,
      grupo,
      estado,
      sortOrder,
    });
  }, [version, search, idioma, cursoId, periodo, grupo, estado, sortOrder]);

  // Reevaluación en vivo al abrir o cambiar de grupo en el modal de confirmación
  const liveEligibilityRes = useMemo(() => {
    void version;
    if (!confirmCandidate) return null;
    return adminPortalService.evaluateEnrollmentEligibility(
      confirmCandidate.request.id,
      selectedCourseId || confirmCandidate.request.cursoId
    );
  }, [version, confirmCandidate, selectedCourseId]);

  if (!workspaceRes.success || !workspaceRes.data) {
    return (
      <EmptyState
        title="No fue posible cargar Gestión de inscripciones"
        description={workspaceRes.message}
      />
    );
  }

  const workspace = workspaceRes.data;
  const { indicators, candidates, enrollments } = workspace;

  const hasActiveFilters =
    search.trim().length > 0 ||
    idioma !== 'TODOS' ||
    cursoId !== 'TODOS' ||
    periodo !== 'TODOS' ||
    grupo !== 'TODOS' ||
    estado !== 'TODOS' ||
    sortOrder !== 'NEWEST';

  const handleResetFilters = () => {
    setSearch('');
    setIdioma('TODOS');
    setCursoId('TODOS');
    setPeriodo('TODOS');
    setGrupo('TODOS');
    setEstado('TODOS');
    setSortOrder('NEWEST');
  };

  const openRegularizeModal = (row: AdminEnrollmentCandidateRow) => {
    const needDoc = Boolean(
      row.eligibility.documentInfo?.attached &&
        !row.eligibility.documentInfo.alreadyReviewedForCurrentVersion
    );
    const needPay = Boolean(
      row.eligibility.paymentInfo?.attached &&
        !row.eligibility.paymentInfo.alreadyReviewedForCurrentVersion
    );
    setRegularizingCandidate(row);
    setRegDocChecked(needDoc);
    setRegPayChecked(needPay);
    setRegNote('');
    setRegError(null);
    setRegSubmitting(false);
  };

  const handleSubmitRegularization = () => {
    if (!regularizingCandidate || regSubmitting) return;
    if (!regDocChecked && !regPayChecked) {
      setRegError('Selecciona al menos una revisión demostrativa para regularizar.');
      return;
    }
    setRegSubmitting(true);
    setRegError(null);
    const res = adminPortalService.regularizeApprovedRequest(regularizingCandidate.request.id, {
      reviewDocument: regDocChecked,
      reviewPayment: regPayChecked,
      nota: regNote.trim() || undefined,
    });
    setRegSubmitting(false);
    if (!res.success) {
      setRegError(res.message);
      onError(res.message);
      return;
    }
    setRegularizingCandidate(null);
    onSuccess(res.message);
  };

  const openConfirmModal = (row: AdminEnrollmentCandidateRow) => {
    const defaultCourse =
      row.eligibility.compatibleGroups[0]?.courseId || row.request.cursoId;
    setConfirmCandidate(row);
    setSelectedCourseId(defaultCourse);
    setConfirmOperationId(`op-ui-${row.request.id}-${Date.now()}`);
    setConfirmError(null);
    setConfirmSubmitting(false);
  };

  const handleSubmitConfirmation = () => {
    if (!confirmCandidate || confirmSubmitting) return;
    setConfirmSubmitting(true);
    setConfirmError(null);

    const res = adminPortalService.confirmEnrollment(confirmCandidate.request.id, {
      courseId: selectedCourseId || confirmCandidate.request.cursoId,
      operationId: confirmOperationId,
      preserveApprovedRequestStatus: true,
    });

    setConfirmSubmitting(false);
    if (!res.success) {
      setConfirmError(res.message);
      onError(res.message);
      return;
    }

    setConfirmCandidate(null);
    onSuccess(res.message);
  };

  const liveEval = liveEligibilityRes?.data || confirmCandidate?.eligibility || null;
  const selectedGroupOption =
    liveEval?.compatibleGroups.find((g) => g.courseId === selectedCourseId) ||
    liveEval?.compatibleGroups[0] ||
    null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Gestión de inscripciones"
        subtitle="Confirmación explícita de inscripciones académicas a partir de solicitudes aprobadas, regularización documental previa y control de cupos."
      />

      {/* Aviso de alcance y reglas de integridad */}
      <div
        role="note"
        style={{
          backgroundColor: 'var(--color-info-bg)',
          border: '1px solid var(--color-info)',
          borderRadius: '8px',
          padding: '0.75rem 1rem',
          fontSize: '0.82rem',
          color: 'var(--text-main)',
          lineHeight: 1.45,
          overflowWrap: 'anywhere',
        }}
      >
        <strong>Reglas de confirmación académica (F.3):</strong> Las solicitudes aprobadas se
        conservan con estado administrativo <strong>APROBADA</strong> y se vinculan a una
        inscripción académica independiente al confirmarse. La regularización de requisitos
        demostrativos <strong>no consume cupo</strong>; la confirmación académica consume
        exactamente <strong>1 cupo</strong> del grupo seleccionado. Persistencia local aislada en
        este navegador (`DEMO_ISOLATED`).
      </div>

      {/* Indicadores dinámicos (derivados estrictamente de registros reales) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))',
          gap: '0.8rem',
        }}
      >
        <button
          type="button"
          onClick={() => {
            setSubView('CANDIDATAS');
            setEstado('PENDIENTE_INSCRIPCION');
          }}
          style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
        >
          <StatCard
            label="Aprobadas pendientes"
            value={indicators.aprobadasPendientesInscripcion}
            hint="Sin inscripción · sin contar históricas"
            tone="info"
          />
        </button>

        <button
          type="button"
          onClick={() => {
            setSubView('CANDIDATAS');
            setEstado('PENDIENTE_REGULARIZACION');
          }}
          style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
        >
          <StatCard
            label="Pendientes de regularización"
            value={indicators.pendientesRegularizacion}
            hint="Aprobaciones previas con requisitos"
            tone="oro"
          />
        </button>

        <button
          type="button"
          onClick={() => {
            setSubView('CANDIDATAS');
            setEstado('ELEGIBLE_CONFIRMACION');
          }}
          style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
        >
          <StatCard
            label="Elegibles para confirmar"
            value={indicators.elegiblesConfirmacion}
            hint="Listas con grupo, docente y cupo"
            tone="success"
          />
        </button>

        <button
          type="button"
          onClick={() => {
            setSubView('INSCRIPCIONES');
            setEstado('INSCRITO');
          }}
          style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
        >
          <StatCard
            label="Inscripciones activas"
            value={indicators.inscripcionesActivasConfirmadas}
            hint="Confirmadas vigentes (Inscrito / En curso)"
            tone="guinda"
          />
        </button>

        <button
          type="button"
          onClick={() => {
            setSubView('INSCRIPCIONES');
            setEstado('ACREDITADO');
          }}
          style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
        >
          <StatCard
            label="Históricas concluidas"
            value={indicators.inscripcionesHistoricasConcluidas}
            hint="Acreditadas protegidas (p. ej. enr-04)"
            tone="info"
          />
        </button>

        {indicators.inscripcionesDadasDeBaja > 0 && (
          <button
            type="button"
            onClick={() => {
              setSubView('INSCRIPCIONES');
              setEstado('CANCELADO');
            }}
            style={{ all: 'unset', cursor: 'pointer', display: 'block' }}
          >
            <StatCard
              label="Inscripciones dadas de baja"
              value={indicators.inscripcionesDadasDeBaja}
              hint="Registros cancelados conservados"
              tone="oro"
            />
          </button>
        )}
      </div>

      {/* Selector de subvista + Barra de búsqueda y filtros */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '10px',
          padding: '1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.85rem',
          minWidth: 0,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.6rem',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'CANDIDATAS'}
              className={`btn btn-sm ${subView === 'CANDIDATAS' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => {
                setSubView('CANDIDATAS');
                if (
                  estado === 'INSCRITO' ||
                  estado === 'EN_CURSO' ||
                  estado === 'ACREDITADO' ||
                  estado === 'CANCELADO'
                ) {
                  setEstado('TODOS');
                }
              }}
            >
              <ClipboardCheck size={14} aria-hidden="true" />
              <span>Solicitudes por confirmar ({candidates.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'INSCRIPCIONES'}
              className={`btn btn-sm ${
                subView === 'INSCRIPCIONES' ? 'btn-primary' : 'btn-secondary'
              }`}
              onClick={() => {
                setSubView('INSCRIPCIONES');
                if (
                  estado === 'PENDIENTE_INSCRIPCION' ||
                  estado === 'PENDIENTE_REGULARIZACION' ||
                  estado === 'ELEGIBLE_CONFIRMACION'
                ) {
                  setEstado('TODOS');
                }
              }}
            >
              <GraduationCap size={14} aria-hidden="true" />
              <span>Inscripciones registradas ({enrollments.length})</span>
            </button>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="btn btn-secondary btn-sm"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>Restablecer filtros</span>
            </button>
          )}
        </div>

        {/* Controles de búsqueda y filtros */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))',
            gap: '0.6rem',
            minWidth: 0,
          }}
        >
          <div style={{ position: 'relative', minWidth: 0 }}>
            <Search
              size={14}
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: '0.65rem',
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
              }}
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Folio, alumno o boleta/RFC..."
              aria-label="Buscar por folio, nombre o identificador académico"
              className="form-input"
              style={{ width: '100%', paddingLeft: '2rem', fontSize: '0.84rem' }}
            />
          </div>

          <select
            value={idioma}
            onChange={(e) => setIdioma(e.target.value)}
            aria-label="Filtrar por idioma"
            className="form-input"
            style={{ fontSize: '0.84rem' }}
          >
            <option value="TODOS">Todos los idiomas</option>
            {workspace.availableLanguages.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>

          <select
            value={cursoId}
            onChange={(e) => setCursoId(e.target.value)}
            aria-label="Filtrar por curso"
            className="form-input"
            style={{ fontSize: '0.84rem' }}
          >
            <option value="TODOS">Todos los cursos</option>
            {workspace.availableCourses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </select>

          <select
            value={periodo}
            onChange={(e) => setPeriodo(e.target.value)}
            aria-label="Filtrar por periodo"
            className="form-input"
            style={{ fontSize: '0.84rem' }}
          >
            <option value="TODOS">Todos los periodos</option>
            {workspace.availablePeriods.map((p) => (
              <option key={p} value={p}>
                Periodo {p}
              </option>
            ))}
          </select>

          <select
            value={grupo}
            onChange={(e) => setGrupo(e.target.value)}
            aria-label="Filtrar por grupo"
            className="form-input"
            style={{ fontSize: '0.84rem' }}
          >
            <option value="TODOS">Todos los grupos</option>
            {workspace.availableGroups.map((g) => (
              <option key={g} value={g}>
                Grupo {g}
              </option>
            ))}
          </select>

          <select
            value={estado}
            onChange={(e) =>
              setEstado(e.target.value as NonNullable<AdminEnrollmentsFilters['estado']>)
            }
            aria-label="Filtrar por estado"
            className="form-input"
            style={{ fontSize: '0.84rem' }}
          >
            <option value="TODOS">Todos los estados</option>
            <option value="PENDIENTE_INSCRIPCION">Aprobada pendiente</option>
            <option value="PENDIENTE_REGULARIZACION">Pendiente regularización</option>
            <option value="ELEGIBLE_CONFIRMACION">Elegible para confirmar</option>
            <option value="INSCRITO">Inscrito (Activa)</option>
            <option value="EN_CURSO">En curso (Activa)</option>
            <option value="ACREDITADO">Acreditado (Histórica)</option>
            {indicators.inscripcionesDadasDeBaja > 0 && (
              <option value="CANCELADO">Dada de baja</option>
            )}
          </select>

          <select
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as 'NEWEST' | 'OLDEST')}
            aria-label="Orden cronológico"
            className="form-input"
            style={{ fontSize: '0.84rem' }}
          >
            <option value="NEWEST">Más recientes primero</option>
            <option value="OLDEST">Más antiguas primero</option>
          </select>
        </div>
      </div>

      {/* PANEL A: SOLICITUDES APROBADAS PENDIENTES DE INSCRIPCIÓN */}
      {subView === 'CANDIDATAS' && (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '10px',
            padding: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.85rem',
            minWidth: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <Filter size={16} color="var(--portal-icon-color)" aria-hidden="true" />
            <h3 style={{ margin: 0, fontSize: '1rem', color: 'var(--header-title-color)' }}>
              Solicitudes aprobadas pendientes de confirmación ({candidates.length})
            </h3>
          </div>

          {candidates.length === 0 ? (
            <EmptyState
              title="No hay solicitudes aprobadas pendientes con los filtros actuales"
              description={
                hasActiveFilters
                  ? 'Ajusta o restablece los filtros para consultar todas las solicitudes aprobadas pendientes de inscripción.'
                  : 'Todas las solicitudes aprobadas elegibles ya cuentan con inscripción confirmada o histórica vinculada.'
              }
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', minWidth: 0 }}>
              {candidates.map((row) => {
                const { request, eligibility, periodo: rowPeriodo, grupoPreferente } = row;
                const canConfirm = eligibility.eligible;
                const needsReg = eligibility.requiresRegularization;

                return (
                  <article
                    key={request.id}
                    style={{
                      backgroundColor: 'var(--bg-alt)',
                      border: canConfirm
                        ? '1px solid var(--color-success)'
                        : needsReg
                        ? '1px solid var(--color-warning)'
                        : '1px solid var(--border-color)',
                      borderRadius: '8px',
                      padding: '0.95rem 1rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.7rem',
                      minWidth: 0,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: '0.6rem',
                        minWidth: 0,
                      }}
                    >
                      <div style={{ minWidth: 0, flex: '1 1 240px' }}>
                        <div
                          style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            gap: '0.45rem',
                            marginBottom: '0.25rem',
                          }}
                        >
                          <span
                            style={{
                              fontFamily: 'monospace',
                              fontWeight: 700,
                              fontSize: '0.84rem',
                              color: 'var(--header-title-color)',
                              overflowWrap: 'anywhere',
                            }}
                          >
                            {request.folio}
                          </span>
                          <RequestStatusBadge estado={request.estado} />
                          {canConfirm ? (
                            <StatusBadge label="Elegible para confirmación" tone="success" />
                          ) : needsReg ? (
                            <StatusBadge label="Pendiente de regularización" tone="warning" />
                          ) : (
                            <StatusBadge label="Bloqueada para confirmación" tone="danger" />
                          )}
                        </div>

                        <div
                          style={{
                            fontWeight: 700,
                            fontSize: '0.95rem',
                            color: 'var(--text-main)',
                            overflowWrap: 'anywhere',
                          }}
                        >
                          {request.aspiranteNombre}{' '}
                          <span
                            style={{
                              fontWeight: 500,
                              fontSize: '0.82rem',
                              color: 'var(--text-secondary)',
                              fontFamily: 'monospace',
                            }}
                          >
                            ({request.identificador})
                          </span>
                        </div>

                        <div
                          style={{
                            fontSize: '0.82rem',
                            color: 'var(--text-secondary)',
                            marginTop: '0.2rem',
                            overflowWrap: 'anywhere',
                          }}
                        >
                          <strong>{row.course?.nombre || request.cursoNombre}</strong> ·{' '}
                          {request.idioma} · {request.nivel} · {request.modalidad} · Periodo{' '}
                          {rowPeriodo} · Grupo base: <strong>{grupoPreferente}</strong>
                        </div>

                        <div
                          style={{
                            fontSize: '0.78rem',
                            color: 'var(--text-muted)',
                            marginTop: '0.25rem',
                            display: 'flex',
                            flexWrap: 'wrap',
                            gap: '0.65rem',
                          }}
                        >
                          <span>
                            Aprobada:{' '}
                            {formatMexicoCityDateTime(request.aprobadoEn || request.fechaRegistro)}
                          </span>
                          <span>Cuota histórica: ${request.montoPago.toLocaleString('es-MX')} MXN</span>
                          {eligibility.occupancy && (
                            <span>
                              Cupo grupo: {eligibility.occupancy.effectiveOccupancy}/
                              {eligibility.occupancy.cupoMaximo} (
                              {eligibility.occupancy.availableSlots} disponibles)
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Acciones explícitas */}
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: '0.45rem',
                          alignItems: 'center',
                        }}
                      >
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onInspectRequest(request.id)}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                        >
                          <Eye size={14} aria-hidden="true" />
                          <span>Ver solicitud</span>
                        </button>

                        {needsReg && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openRegularizeModal(row)}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.35rem',
                              borderColor: 'var(--color-warning)',
                              color: 'var(--color-warning)',
                            }}
                          >
                            <ShieldCheck size={14} aria-hidden="true" />
                            <span>Regularizar requisitos</span>
                          </button>
                        )}

                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={!canConfirm}
                          title={
                            canConfirm
                              ? 'Abrir modal de confirmación académica'
                              : eligibility.blockReasons[0] || 'No elegible para confirmación'
                          }
                          onClick={() => openConfirmModal(row)}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                        >
                          <CheckCircle2 size={14} aria-hidden="true" />
                          <span>Confirmar inscripción</span>
                        </button>
                      </div>
                    </div>

                    {/* Motivos específicos de bloqueo o regularización */}
                    {!canConfirm && eligibility.blockReasons.length > 0 && (
                      <div
                        role="alert"
                        style={{
                          backgroundColor: needsReg
                            ? 'var(--color-warning-bg)'
                            : 'var(--color-danger-bg)',
                          border: needsReg
                            ? '1px solid var(--color-warning)'
                            : '1px solid var(--color-danger)',
                          borderRadius: '6px',
                          padding: '0.6rem 0.8rem',
                          fontSize: '0.8rem',
                          color: 'var(--text-main)',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        <strong
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            marginBottom: '0.25rem',
                          }}
                        >
                          <AlertTriangle size={14} aria-hidden="true" />
                          <span>
                            {needsReg
                              ? 'Requisitos pendientes de regularización antes de confirmar:'
                              : 'Motivos por los que la solicitud no es elegible:'}
                          </span>
                        </strong>
                        <ul style={{ margin: '0.25rem 0 0 1.15rem', padding: 0 }}>
                          {eligibility.blockReasons.map((reason, idx) => (
                            <li key={idx}>{reason}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Aviso de empalme informativo si es elegible */}
                    {canConfirm && eligibility.scheduleOverlapAdvisory.hasOverlap && (
                      <div
                        role="note"
                        style={{
                          backgroundColor: 'var(--color-warning-bg)',
                          border: '1px solid var(--color-warning)',
                          borderRadius: '6px',
                          padding: '0.55rem 0.75rem',
                          fontSize: '0.79rem',
                          color: 'var(--text-main)',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {eligibility.scheduleOverlapAdvisory.message}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* PANEL B: INSCRIPCIONES REGISTRADAS (ACTIVAS, HISTÓRICAS Y BAJAS) */}
      {subView === 'INSCRIPCIONES' && (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '10px',
            padding: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.85rem',
            minWidth: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <GraduationCap size={16} color="var(--portal-icon-color)" aria-hidden="true" />
            <h3 style={{ margin: 0, fontSize: '1rem', color: 'var(--header-title-color)' }}>
              Inscripciones académicas registradas ({enrollments.length})
            </h3>
          </div>

          {enrollments.length === 0 ? (
            <EmptyState
              title="No se encontraron inscripciones con los filtros aplicados"
              description="Restablece los filtros o confirma una solicitud aprobada elegible."
            />
          ) : (
            <ResponsiveTableWrapper>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
                <thead>
                  <tr
                    style={{
                      textAlign: 'left',
                      borderBottom: '2px solid var(--border-color)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <th style={{ padding: '0.6rem 0.5rem' }}>Inscripción / Folio</th>
                    <th style={{ padding: '0.6rem 0.5rem' }}>Alumno</th>
                    <th style={{ padding: '0.6rem 0.5rem' }}>Curso y grupo</th>
                    <th style={{ padding: '0.6rem 0.5rem' }}>Docente y horario</th>
                    <th style={{ padding: '0.6rem 0.5rem' }}>Estado</th>
                    <th style={{ padding: '0.6rem 0.5rem' }}>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {enrollments.map((row) => {
                    const enr = row.enrollment;
                    const badge = ENROLLMENT_STATUS_BADGE[enr.estado] || {
                      label: enr.estado,
                      tone: 'neutral' as const,
                    };
                    return (
                      <tr
                        key={enr.id}
                        style={{ borderBottom: '1px solid var(--border-color)' }}
                      >
                        <td style={{ padding: '0.65rem 0.5rem', verticalAlign: 'top' }}>
                          <div style={{ fontFamily: 'monospace', fontWeight: 700 }}>{enr.id}</div>
                          <div
                            style={{
                              fontFamily: 'monospace',
                              fontSize: '0.75rem',
                              color: 'var(--text-muted)',
                            }}
                          >
                            {enr.folio}
                          </div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                            {enr.confirmadoEn
                              ? formatMexicoCityDateTime(enr.confirmadoEn)
                              : enr.fechaInscripcion}
                          </div>
                        </td>
                        <td style={{ padding: '0.65rem 0.5rem', verticalAlign: 'top' }}>
                          <div style={{ fontWeight: 600 }}>{enr.alumnoNombre}</div>
                          <div
                            style={{
                              fontFamily: 'monospace',
                              fontSize: '0.75rem',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            {enr.alumnoBoleta}
                          </div>
                        </td>
                        <td style={{ padding: '0.65rem 0.5rem', verticalAlign: 'top' }}>
                          <div style={{ fontWeight: 600 }}>{enr.actividadNombre}</div>
                          <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                            Grupo <strong>{enr.grupo}</strong> · {enr.idioma} · Periodo{' '}
                            {row.periodo}
                          </div>
                        </td>
                        <td style={{ padding: '0.65rem 0.5rem', verticalAlign: 'top' }}>
                          <div>{enr.profesorNombre}</div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                            {enr.salon} · {enr.horarioTexto}
                          </div>
                        </td>
                        <td style={{ padding: '0.65rem 0.5rem', verticalAlign: 'top' }}>
                          <StatusBadge label={badge.label} tone={badge.tone} />
                          {row.isHistorical && enr.evaluacion?.calificacionFinal !== undefined && (
                            <div
                              style={{
                                fontSize: '0.74rem',
                                color: 'var(--text-secondary)',
                                marginTop: '0.25rem',
                              }}
                            >
                              Calificación: <strong>{enr.evaluacion.calificacionFinal}</strong>
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '0.65rem 0.5rem', verticalAlign: 'top' }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => setSelectedEnrollmentRow(row)}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.3rem',
                              }}
                            >
                              <Eye size={13} aria-hidden="true" />
                              <span>Detalle</span>
                            </button>
                            {row.originRequest && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => onInspectRequest(row.originRequest!.id)}
                              >
                                Solicitud
                              </button>
                            )}
                            {row.isActive && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                style={{ color: 'var(--color-danger)' }}
                                onClick={() => {
                                  setWithdrawReason('');
                                  setWithdrawConfirmed(false);
                                  setWithdrawingEnrollmentRow(row);
                                }}
                              >
                                Dar de baja
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ResponsiveTableWrapper>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 1: REGULARIZACIÓN EXPLÍCITA DE APROBACIÓN ANTERIOR (F.3.4)   */}
      {/* =================================================================== */}
      {regularizingCandidate && (
        <div
          className="modal-overlay"
          onClick={() => {
            if (!regSubmitting) setRegularizingCandidate(null);
          }}
        >
          <div
            ref={regDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="f3-regularize-modal-title"
            tabIndex={-1}
            className="modal-content f3-modal-dialog"
            style={{ maxWidth: '580px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                <h3
                  id="f3-regularize-modal-title"
                  style={{ margin: 0, fontSize: '1.05rem', color: 'var(--header-title-color)' }}
                >
                  Regularizar requisitos demostrativos
                </h3>
                <div
                  style={{
                    fontSize: '0.78rem',
                    color: 'var(--text-secondary)',
                    fontFamily: 'monospace',
                    overflowWrap: 'anywhere',
                  }}
                >
                  {regularizingCandidate.request.folio} ·{' '}
                  {regularizingCandidate.request.aspiranteNombre}
                </div>
              </div>
              <button
                type="button"
                aria-label="Cerrar modal de regularización"
                className="btn btn-secondary btn-sm"
                style={{ flexShrink: 0 }}
                disabled={regSubmitting}
                onClick={() => setRegularizingCandidate(null)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div
                style={{
                  backgroundColor: 'var(--color-info-bg)',
                  border: '1px solid var(--color-info)',
                  borderRadius: '8px',
                  padding: '0.7rem 0.85rem',
                  fontSize: '0.81rem',
                  color: 'var(--text-main)',
                  lineHeight: 1.45,
                  overflowWrap: 'anywhere',
                }}
              >
                Esta regularización conserva el estado <strong>APROBADA</strong>, el folio y la
                fecha original de aprobación. <strong>No crea una inscripción</strong>,{' '}
                <strong>no consume cupo</strong> ni genera una segunda aprobación o notificación
                duplicada.
              </div>

              {/* Revisión documental */}
              {(() => {
                const doc = regularizingCandidate.eligibility.documentInfo;
                const done = Boolean(doc?.alreadyReviewedForCurrentVersion);
                return (
                  <label
                    className="f3-regularize-option"
                    style={{
                      cursor: done || !doc?.attached ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      className="f3-regularize-checkbox"
                      checked={done ? true : regDocChecked}
                      disabled={done || !doc?.attached || regSubmitting}
                      onChange={(e) => setRegDocChecked(e.target.checked)}
                    />
                    <div className="f3-regularize-option-body">
                      <div style={{ fontWeight: 700, fontSize: '0.86rem', color: 'var(--text-main)', lineHeight: 1.35 }}>
                        Revisión documental demostrativa (metadatos locales)
                      </div>
                      <div
                        style={{
                          fontSize: '0.78rem',
                          color: 'var(--text-secondary)',
                          lineHeight: 1.45,
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {done
                          ? 'Ya registrada para la versión vigente del documento.'
                          : doc?.attached
                          ? `Archivo vigente: ${doc.fileName || 'Documento adjunto'}${
                              doc.sha256 ? ` · SHA-256: ${doc.sha256.slice(0, 16)}…` : ''
                            }`
                          : 'No existe identificación adjunta en la solicitud.'}
                      </div>
                    </div>
                  </label>
                );
              })()}

              {/* Revisión comprobante */}
              {(() => {
                const pay = regularizingCandidate.eligibility.paymentInfo;
                const done = Boolean(pay?.alreadyReviewedForCurrentVersion);
                return (
                  <label
                    className="f3-regularize-option"
                    style={{
                      cursor: done || !pay?.attached ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      className="f3-regularize-checkbox"
                      checked={done ? true : regPayChecked}
                      disabled={done || !pay?.attached || regSubmitting}
                      onChange={(e) => setRegPayChecked(e.target.checked)}
                    />
                    <div className="f3-regularize-option-body">
                      <div style={{ fontWeight: 700, fontSize: '0.86rem', color: 'var(--text-main)', lineHeight: 1.35 }}>
                        Revisión demostrativa de comprobante de pago (no conciliación bancaria)
                      </div>
                      <div
                        style={{
                          fontSize: '0.78rem',
                          color: 'var(--text-secondary)',
                          lineHeight: 1.45,
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {done
                          ? 'Ya registrada para la versión vigente del comprobante.'
                          : pay?.attached
                          ? `Archivo vigente: ${pay.documentMetadata.fileName || 'Comprobante'} · Ref: ${
                              pay.reference || 'N/A'
                            } · Cuota histórica: $${regularizingCandidate.request.montoPago.toLocaleString(
                              'es-MX'
                            )} MXN`
                          : 'No existe comprobante adjunto en la solicitud.'}
                      </div>
                    </div>
                  </label>
                );
              })()}

              <div>
                <label
                  htmlFor="f3-reg-note"
                  style={{
                    display: 'block',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    marginBottom: '0.3rem',
                  }}
                >
                  Motivo / nota de regularización (opcional)
                </label>
                <textarea
                  id="f3-reg-note"
                  rows={2}
                  value={regNote}
                  disabled={regSubmitting}
                  onChange={(e) => setRegNote(e.target.value)}
                  placeholder="Ej. Regularización de requisitos demostrativos sobre aprobación previa."
                  className="form-input"
                  style={{ width: '100%', fontSize: '0.84rem' }}
                />
              </div>

              {regError && (
                <div
                  role="alert"
                  style={{
                    backgroundColor: 'var(--color-danger-bg)',
                    border: '1px solid var(--color-danger)',
                    color: 'var(--color-danger)',
                    borderRadius: '6px',
                    padding: '0.55rem 0.75rem',
                    fontSize: '0.81rem',
                  }}
                >
                  {regError}
                </div>
              )}
            </div>

            <div
              className="modal-footer"
              style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.55rem', flexWrap: 'wrap' }}
            >
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={regSubmitting}
                onClick={() => setRegularizingCandidate(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={regSubmitting || (!regDocChecked && !regPayChecked)}
                onClick={handleSubmitRegularization}
              >
                {regSubmitting ? 'Registrando...' : 'Guardar regularización'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 2: CONFIRMACIÓN EXPLÍCITA DE INSCRIPCIÓN (F.3.5 + F.3.6)     */}
      {/* =================================================================== */}
      {confirmCandidate && (
        <div
          className="modal-overlay"
          onClick={() => {
            if (!confirmSubmitting) setConfirmCandidate(null);
          }}
        >
          <div
            ref={confirmDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="f3-confirm-modal-title"
            tabIndex={-1}
            className="modal-content f3-modal-dialog"
            style={{ maxWidth: '640px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                <h3
                  id="f3-confirm-modal-title"
                  style={{ margin: 0, fontSize: '1.05rem', color: 'var(--header-title-color)' }}
                >
                  Confirmar inscripción académica
                </h3>
                <div
                  style={{
                    fontSize: '0.78rem',
                    color: 'var(--text-secondary)',
                    fontFamily: 'monospace',
                    overflowWrap: 'anywhere',
                  }}
                >
                  Folio: {confirmCandidate.request.folio}
                </div>
              </div>
              <button
                type="button"
                aria-label="Cerrar modal de confirmación"
                className="btn btn-secondary btn-sm"
                style={{ flexShrink: 0 }}
                disabled={confirmSubmitting}
                onClick={() => setConfirmCandidate(null)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              {/* Selector de grupo compatible */}
              {liveEval && liveEval.compatibleGroups.length > 0 && (
                <div style={{ minWidth: 0 }}>
                  <label
                    htmlFor="f3-group-select"
                    style={{
                      display: 'block',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      marginBottom: '0.3rem',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    Grupo compatible{' '}
                    {liveEval.compatibleGroups.length === 1
                      ? '(único grupo compatible preseleccionado — requiere confirmación explícita)'
                      : `(${liveEval.compatibleGroups.length} opciones compatibles)`}
                  </label>
                  <select
                    id="f3-group-select"
                    value={selectedCourseId}
                    disabled={confirmSubmitting}
                    onChange={(e) => {
                      setSelectedCourseId(e.target.value);
                      setConfirmError(null);
                    }}
                    className="form-input"
                    style={{ width: '100%', maxWidth: '100%', minWidth: 0, fontSize: '0.84rem' }}
                  >
                    {liveEval.compatibleGroups.map((opt) => (
                      <option key={opt.courseId} value={opt.courseId}>
                        {opt.grupo} — {opt.cursoNombre} ({opt.profesorNombre}) · Cupo{' '}
                        {opt.cupoOcupadoEfectivo}/{opt.cupoMaximo} ({opt.cuposDisponibles}{' '}
                        disponibles)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Resumen obligatorio de los 12 campos de confirmación (Sección 9) */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
                  gap: '0.65rem',
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '0.85rem',
                  fontSize: '0.82rem',
                  minWidth: 0,
                  boxSizing: 'border-box',
                }}
              >
                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Alumno</div>
                  <strong>{confirmCandidate.request.aspiranteNombre}</strong>
                  <div style={{ fontFamily: 'monospace', fontSize: '0.76rem' }}>
                    {confirmCandidate.request.identificador}
                  </div>
                </div>

                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Folio</div>
                  <strong style={{ fontFamily: 'monospace' }}>
                    {confirmCandidate.request.folio}
                  </strong>
                </div>

                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Curso</div>
                  <strong>
                    {selectedGroupOption?.cursoNombre || confirmCandidate.request.cursoNombre}
                  </strong>
                </div>

                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                    Idioma y nivel
                  </div>
                  <strong>
                    {selectedGroupOption?.idioma || confirmCandidate.request.idioma} ·{' '}
                    {selectedGroupOption?.nivel || confirmCandidate.request.nivel}
                    {selectedGroupOption?.subnivel ? ` (${selectedGroupOption.subnivel})` : ''}
                  </strong>
                </div>

                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Periodo</div>
                  <strong>{selectedGroupOption?.periodo || confirmCandidate.periodo}</strong>
                  {selectedGroupOption?.fechaInicio && selectedGroupOption?.fechaFin && (
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                      {selectedGroupOption.fechaInicio} al {selectedGroupOption.fechaFin}
                    </div>
                  )}
                </div>

                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Grupo</div>
                  <strong>{selectedGroupOption?.grupo || 'Sin grupo válido'}</strong>
                </div>

                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Docente</div>
                  <strong style={{ display: 'flex', alignItems: 'flex-start', gap: '0.3rem', minWidth: 0, maxWidth: '100%' }}>
                    <UserCheck size={13} style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{selectedGroupOption?.profesorNombre || 'Sin docente'}</span>
                  </strong>
                </div>

                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Aula</div>
                  <strong style={{ display: 'flex', alignItems: 'flex-start', gap: '0.3rem', minWidth: 0, maxWidth: '100%' }}>
                    <MapPin size={13} style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{selectedGroupOption?.salon || 'Sin aula'}</span>
                  </strong>
                </div>

                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Horario</div>
                  <strong style={{ display: 'flex', alignItems: 'flex-start', gap: '0.3rem', minWidth: 0, maxWidth: '100%' }}>
                    <Clock size={13} style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{selectedGroupOption?.horarioTexto || 'Sin horario'}</span>
                  </strong>
                </div>

                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Modalidad</div>
                  <strong>{selectedGroupOption?.modalidad || confirmCandidate.request.modalidad}</strong>
                </div>
              </div>

              {/* Proyección de cupos antes y después */}
              {liveEval?.occupancy && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))',
                    gap: '0.65rem',
                    minWidth: 0,
                  }}
                >
                  <div
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '8px',
                      padding: '0.7rem 0.85rem',
                    }}
                  >
                    <div
                      style={{
                        fontSize: '0.74rem',
                        color: 'var(--text-muted)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.3rem',
                      }}
                    >
                      <Users size={13} aria-hidden="true" />
                      <span>Cupos antes de confirmar</span>
                    </div>
                    <div style={{ fontWeight: 700, fontSize: '0.95rem', marginTop: '0.2rem' }}>
                      {liveEval.occupancy.effectiveOccupancy} / {liveEval.occupancy.cupoMaximo}{' '}
                      ocupados
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--color-success)' }}>
                      {liveEval.occupancy.availableSlots} disponibles
                    </div>
                  </div>

                  <div
                    style={{
                      backgroundColor: 'var(--color-info-bg)',
                      border: '1px solid var(--color-info)',
                      borderRadius: '8px',
                      padding: '0.7rem 0.85rem',
                    }}
                  >
                    <div
                      style={{
                        fontSize: '0.74rem',
                        color: 'var(--text-secondary)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.3rem',
                      }}
                    >
                      <Calendar size={13} aria-hidden="true" />
                      <span>Cupos proyectados después (+1)</span>
                    </div>
                    <div style={{ fontWeight: 700, fontSize: '0.95rem', marginTop: '0.2rem' }}>
                      {liveEval.occupancy.projectedAfterConfirm} / {liveEval.occupancy.cupoMaximo}{' '}
                      ocupados
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                      {liveEval.occupancy.projectedAvailableAfterConfirm} disponibles
                    </div>
                  </div>
                </div>
              )}

              {/* Aviso informativo de empalme si aplica */}
              {liveEval?.scheduleOverlapAdvisory.hasOverlap && (
                <div
                  role="note"
                  style={{
                    backgroundColor: 'var(--color-warning-bg)',
                    border: '1px solid var(--color-warning)',
                    borderRadius: '6px',
                    padding: '0.6rem 0.8rem',
                    fontSize: '0.8rem',
                    color: 'var(--text-main)',
                  }}
                >
                  <Info size={14} style={{ verticalAlign: 'middle', marginRight: '0.35rem' }} />
                  {liveEval.scheduleOverlapAdvisory.message}
                </div>
              )}

              {/* Bloqueos en reevaluación */}
              {liveEval && !liveEval.eligible && (
                <div
                  role="alert"
                  style={{
                    backgroundColor: 'var(--color-danger-bg)',
                    border: '1px solid var(--color-danger)',
                    borderRadius: '6px',
                    padding: '0.65rem 0.8rem',
                    fontSize: '0.8rem',
                    color: 'var(--text-main)',
                  }}
                >
                  <strong>Bloqueo de elegibilidad detectado:</strong>
                  <ul style={{ margin: '0.25rem 0 0 1.15rem', padding: 0 }}>
                    {liveEval.blockReasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}

              {confirmError && (
                <div
                  role="alert"
                  style={{
                    backgroundColor: 'var(--color-danger-bg)',
                    border: '1px solid var(--color-danger)',
                    color: 'var(--color-danger)',
                    borderRadius: '6px',
                    padding: '0.55rem 0.75rem',
                    fontSize: '0.81rem',
                  }}
                >
                  {confirmError}
                </div>
              )}
            </div>

            <div
              className="modal-footer"
              style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.55rem', flexWrap: 'wrap' }}
            >
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={confirmSubmitting}
                onClick={() => setConfirmCandidate(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={confirmSubmitting || !liveEval?.eligible}
                onClick={handleSubmitConfirmation}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
              >
                <CheckCircle2 size={14} aria-hidden="true" />
                <span>
                  {confirmSubmitting ? 'Confirmando...' : 'Confirmar inscripción académica'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 3: DETALLE DE INSCRIPCIÓN REGISTRADA                          */}
      {/* =================================================================== */}
      {selectedEnrollmentRow && (
        <div className="modal-overlay" onClick={() => setSelectedEnrollmentRow(null)}>
          <div
            ref={detailDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="f3-enrollment-detail-title"
            tabIndex={-1}
            className="modal-content f3-modal-dialog"
            style={{ maxWidth: '580px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                <h3
                  id="f3-enrollment-detail-title"
                  style={{ margin: 0, fontSize: '1.05rem', color: 'var(--header-title-color)' }}
                >
                  Detalle de inscripción académica
                </h3>
                <div
                  style={{
                    fontSize: '0.78rem',
                    color: 'var(--text-secondary)',
                    fontFamily: 'monospace',
                    overflowWrap: 'anywhere',
                  }}
                >
                  {selectedEnrollmentRow.enrollment.id} · {selectedEnrollmentRow.enrollment.folio}
                </div>
              </div>
              <button
                type="button"
                aria-label="Cerrar detalle de inscripción"
                className="btn btn-secondary btn-sm"
                style={{ flexShrink: 0 }}
                onClick={() => setSelectedEnrollmentRow(null)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))',
                  gap: '0.65rem',
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '0.85rem',
                  fontSize: '0.82rem',
                  minWidth: 0,
                  boxSizing: 'border-box',
                }}
              >
                <div style={{ overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Alumno</div>
                  <strong>{selectedEnrollmentRow.enrollment.alumnoNombre}</strong>
                  <div style={{ fontFamily: 'monospace', fontSize: '0.76rem' }}>
                    {selectedEnrollmentRow.enrollment.alumnoBoleta}
                  </div>
                </div>
                <div style={{ overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Estado académico</div>
                  <strong>{selectedEnrollmentRow.enrollment.estado}</strong>
                </div>
                <div style={{ overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Curso y grupo</div>
                  <strong>
                    {selectedEnrollmentRow.enrollment.actividadNombre} (
                    {selectedEnrollmentRow.enrollment.grupo})
                  </strong>
                </div>
                <div style={{ overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Docente</div>
                  <strong>{selectedEnrollmentRow.enrollment.profesorNombre}</strong>
                </div>
                <div style={{ overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Aula y horario</div>
                  <strong>
                    {selectedEnrollmentRow.enrollment.salon} ·{' '}
                    {selectedEnrollmentRow.enrollment.horarioTexto}
                  </strong>
                </div>
                <div style={{ overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                    Periodo y modalidad
                  </div>
                  <strong>
                    {selectedEnrollmentRow.periodo} · {selectedEnrollmentRow.modalidad}
                  </strong>
                </div>
                <div style={{ overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                    Fecha de registro / confirmación
                  </div>
                  <strong>
                    {selectedEnrollmentRow.enrollment.confirmadoEn
                      ? formatMexicoCityDateTime(selectedEnrollmentRow.enrollment.confirmadoEn)
                      : selectedEnrollmentRow.enrollment.fechaInscripcion}
                  </strong>
                </div>
                <div style={{ overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Asistencia</div>
                  <strong>{selectedEnrollmentRow.attendanceDisplay}</strong>
                </div>
              </div>

              {selectedEnrollmentRow.isHistorical && (
                <div
                  role="note"
                  style={{
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    borderLeft: '3px solid var(--color-info)',
                    borderRadius: '6px',
                    padding: '0.65rem 0.8rem',
                    fontSize: '0.8rem',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <BookOpen size={14} style={{ verticalAlign: 'middle', marginRight: '0.35rem' }} />
                  Registro histórico protegido ({selectedEnrollmentRow.enrollment.estado}). Sus
                  calificaciones y datos académicos permanecen inalterables.
                </div>
              )}
            </div>

            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setSelectedEnrollmentRow(null)}
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 4: BAJA ACADÉMICA INDIVIDUAL DE INSCRIPCIÓN (F.4.8)           */}
      {/* =================================================================== */}
      {withdrawingEnrollmentRow && (
        <div
          className="modal-overlay"
          onClick={() => {
            if (!withdrawSubmitting) setWithdrawingEnrollmentRow(null);
          }}
        >
          <div
            ref={withdrawDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="f4-withdraw-enrollment-title"
            tabIndex={-1}
            className="modal-content f3-modal-dialog"
            style={{ maxWidth: '540px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                <h3
                  id="f4-withdraw-enrollment-title"
                  style={{ margin: 0, fontSize: '1.05rem', color: 'var(--header-title-color)' }}
                >
                  Dar de baja inscripción académica
                </h3>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontFamily: 'monospace' }}>
                  {withdrawingEnrollmentRow.enrollment.id} · {withdrawingEnrollmentRow.enrollment.alumnoNombre}
                </div>
              </div>
              <button
                type="button"
                aria-label="Cerrar modal"
                className="btn btn-secondary btn-sm"
                disabled={withdrawSubmitting}
                onClick={() => setWithdrawingEnrollmentRow(null)}
              >
                <X size={15} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div
                style={{
                  backgroundColor: 'var(--color-warning-bg)',
                  border: '1px solid var(--color-warning)',
                  borderRadius: '6px',
                  padding: '0.7rem 0.85rem',
                  fontSize: '0.8rem',
                  color: 'var(--text-main)',
                }}
              >
                Se dará de baja la inscripción en <strong>{withdrawingEnrollmentRow.enrollment.actividadNombre}</strong>{' '}
                (grupo <code>{withdrawingEnrollmentRow.enrollment.grupo}</code>), liberando exactamente{' '}
                <strong>1 cupo</strong> cuando corresponda. La solicitud administrativa original conservará su trazabilidad.
              </div>

              <div>
                <label
                  htmlFor="f4-enr-withdraw-reason"
                  style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}
                >
                  Motivo obligatorio (mínimo 5 caracteres) *
                </label>
                <textarea
                  id="f4-enr-withdraw-reason"
                  data-initial-focus="true"
                  className="input-field"
                  rows={2}
                  value={withdrawReason}
                  onChange={(e) => setWithdrawReason(e.target.value)}
                  placeholder="Describe el motivo de la baja académica..."
                />
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '0.55rem',
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={withdrawConfirmed}
                  onChange={(e) => setWithdrawConfirmed(e.target.checked)}
                  style={{ width: '16px', height: '16px', flexShrink: 0, marginTop: '2px' }}
                />
                <span>
                  Confirmo explícitamente la baja académica de esta inscripción y la liberación de 1 cupo.
                </span>
              </label>
            </div>

            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={withdrawSubmitting}
                onClick={() => setWithdrawingEnrollmentRow(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={withdrawSubmitting}
                onClick={() => {
                  setWithdrawSubmitting(true);
                  const res = adminStudentLifecycleService.withdrawEnrollment(
                    withdrawingEnrollmentRow.enrollment.id,
                    {
                      motivo: withdrawReason,
                      confirmed: withdrawConfirmed,
                    }
                  );
                  setWithdrawSubmitting(false);
                  if (!res.success) {
                    onError(res.message);
                    return;
                  }
                  setWithdrawingEnrollmentRow(null);
                  onSuccess(res.message);
                }}
              >
                Confirmar baja académica
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
