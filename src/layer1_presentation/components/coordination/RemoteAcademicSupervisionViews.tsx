// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 1: SUPERVISIÓN REMOTA DE ASISTENCIAS Y EVALUACIONES MT/FN
// (COORDINADOR Y ADMIN — ESTRICTAMENTE SOLO LECTURA · FASE P1.4C / P1.4C.1)
// ============================================================================
// - Solo lectura para `COORDINADOR` y `ADMIN` en modo `SUPABASE_AUTH`.
// - Nunca permite modificar, publicar ni reabrir evaluaciones ni asistencias.
// - OBS-AC-001: Filtros legibles con etiquetas explícitas y rejilla adaptable.
// - OBS-AC-004: Adaptación móvil con tarjetas de solo lectura sin desbordamiento.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, ClipboardCheck, History, RefreshCw, RotateCcw, ShieldAlert } from 'lucide-react';
import type { AuthSession } from '../../../types';
import { formatExactScore } from '../../../layer2_business/gradeService';
import {
  formatAttendancePercentage,
  HISTORICAL_EVALUATION_NOTICE,
} from '../../../layer2_business/coordinationRules';
import {
  computeCanonicalAttendanceStats,
  formatAcademicAuditActionLabel,
  formatCanonicalAttendanceStatus,
  formatRemoteAcademicEvalStatusLabel,
  remoteAcademicTrackingService,
  type RemoteAcademicSupervisionBundle,
} from '../../../layer2_business/remoteAcademicTrackingService';
import type { RemoteSupervisionEvalStatus } from '../../../layer3_data/remoteAcademicTrackingRepository';
import {
  EmptyState,
  InlineNotice,
  SectionHeader,
  StatCard,
  StatusBadge,
  type BadgeTone,
} from '../teacher/teacherUi';

const EVAL_STATUS_TONE: Record<RemoteSupervisionEvalStatus, BadgeTone> = {
  COMPLETA: 'success',
  PARCIAL: 'info',
  BORRADOR: 'warning',
  PENDIENTE: 'neutral',
  HISTORICA: 'neutral',
  INCONSISTENTE: 'danger',
};

function attendanceTone(estatus: string): BadgeTone {
  if (estatus === 'PRESENTE') return 'success';
  if (estatus === 'RETARDO') return 'warning';
  if (estatus === 'JUSTIFICADO') return 'info';
  return 'danger';
}

export interface RemoteAcademicSupervisionViewsProps {
  session: AuthSession;
  mode: 'asistencias' | 'evaluaciones';
  /** Solo para pruebas visuales aisladas con datos simulados sin llamadas remotas. */
  initialBundleOverride?: RemoteAcademicSupervisionBundle | null;
}

export const RemoteAcademicSupervisionViews: React.FC<RemoteAcademicSupervisionViewsProps> = ({
  session,
  mode,
  initialBundleOverride,
}) => {
  const role = session.user?.rol;
  const isAuthorized =
    session.isAuthenticated &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.user !== null &&
    (role === 'COORDINADOR' || role === 'ADMIN');

  const [bundle, setBundle] = useState<RemoteAcademicSupervisionBundle | null>(
    initialBundleOverride ?? null
  );
  const [loading, setLoading] = useState<boolean>(initialBundleOverride === undefined);
  const [error, setError] = useState<string | null>(null);

  const [idiomaFilter, setIdiomaFilter] = useState<string>('TODOS');
  const [grupoFilter, setGrupoFilter] = useState<string>('TODOS');
  const [docenteFilter, setDocenteFilter] = useState<string>('TODOS');
  const [periodoFilter, setPeriodoFilter] = useState<string>('TODOS');
  const [evalStatusFilter, setEvalStatusFilter] = useState<'TODOS' | RemoteSupervisionEvalStatus>('TODOS');
  const seqRef = useRef(0);

  const loadData = useCallback(async () => {
    if (!isAuthorized || initialBundleOverride !== undefined) return;
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    const res = await remoteAcademicTrackingService.loadAcademicSupervision(session);
    if (seq !== seqRef.current) return;
    if (!res.ok) {
      setError(res.error);
      setLoading(false);
      return;
    }
    setBundle(res.data);
    setLoading(false);
  }, [initialBundleOverride, isAuthorized, session]);

  useEffect(() => {
    if (!isAuthorized || initialBundleOverride !== undefined) return;
    void loadData();
    return remoteAcademicTrackingService.subscribeTrackingChanges(() => {
      void loadData();
    });
  }, [initialBundleOverride, isAuthorized, loadData]);

  const filterOptions = useMemo(() => {
    const idiomas = new Set<string>();
    const grupos = new Map<string, string>();
    const docentes = new Set<string>();
    const periodos = new Set<string>();

    for (const r of bundle?.evaluations.rows ?? []) {
      if (r.idioma) idiomas.add(r.idioma);
      grupos.set(r.cursoId, `${r.grupo} · ${r.idioma}`);
      if (r.profesorNombre) docentes.add(r.profesorNombre);
      if (r.semestrePeriodo) periodos.add(r.semestrePeriodo);
    }
    for (const g of bundle?.attendance.byGroup ?? []) {
      if (g.idioma) idiomas.add(g.idioma);
      grupos.set(g.cursoId, `${g.grupo} · ${g.idioma}`);
      if (g.profesorTitularNombre) docentes.add(g.profesorTitularNombre);
      if (g.semestrePeriodo) periodos.add(g.semestrePeriodo);
    }

    return {
      idiomas: Array.from(idiomas).sort((a, b) => a.localeCompare(b, 'es-MX')),
      grupos: Array.from(grupos.entries()).sort((a, b) => a[1].localeCompare(b[1], 'es-MX')),
      docentes: Array.from(docentes).sort((a, b) => a.localeCompare(b, 'es-MX')),
      periodos: Array.from(periodos).sort((a, b) => b.localeCompare(a, 'es-MX')),
    };
  }, [bundle]);

  const hasActiveFilters =
    idiomaFilter !== 'TODOS' ||
    grupoFilter !== 'TODOS' ||
    docenteFilter !== 'TODOS' ||
    periodoFilter !== 'TODOS' ||
    (mode === 'evaluaciones' && evalStatusFilter !== 'TODOS');

  const handleResetFilters = () => {
    setIdiomaFilter('TODOS');
    setGrupoFilter('TODOS');
    setDocenteFilter('TODOS');
    setPeriodoFilter('TODOS');
    setEvalStatusFilter('TODOS');
  };

  if (!isAuthorized) {
    return (
      <div
        role="alert"
        data-testid={`remote-academic-supervision-denied-${mode}`}
        className="academic-surface-card"
        style={{ padding: '2rem', textAlign: 'center' }}
      >
        <ShieldAlert size={30} color="var(--ipn-guinda)" />
        <h3 style={{ margin: '0.5rem 0 0.3rem', color: 'var(--header-title-color)' }}>
          Supervisión académica restringida
        </h3>
        <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
          Esta vista de solo lectura está reservada exclusivamente para los perfiles COORDINADOR y ADMIN.
        </p>
      </div>
    );
  }

  const academicAudit = (bundle?.academicAudit ?? []).filter((a) =>
    mode === 'asistencias'
      ? a.accion.startsWith('ATTENDANCE_')
      : a.accion.startsWith('EVALUATION_')
  );

  const selectedGroupLabel =
    grupoFilter === 'TODOS'
      ? 'Todos los grupos'
      : filterOptions.grupos.find(([id]) => id === grupoFilter)?.[1] || grupoFilter;

  if (mode === 'asistencias') {
    const filteredGroups = (bundle?.attendance.byGroup ?? []).filter((g) => {
      if (idiomaFilter !== 'TODOS' && g.idioma !== idiomaFilter) return false;
      if (grupoFilter !== 'TODOS' && g.cursoId !== grupoFilter) return false;
      if (docenteFilter !== 'TODOS' && g.profesorTitularNombre !== docenteFilter) return false;
      if (periodoFilter !== 'TODOS' && g.semestrePeriodo !== periodoFilter) return false;
      return true;
    });
    const filteredRows = filteredGroups.flatMap((g) => g.rows);
    const filteredStats = computeCanonicalAttendanceStats(filteredRows);
    const cov = bundle?.attendance.coverage;

    return (
      <div data-testid="remote-supervision-asistencias" className="academic-view-root">
        <SectionHeader
          title="Supervisión de asistencias"
          subtitle={`Consulta de solo lectura (${role}) · Presente y Retardo contabilizan presencia; Falta justificada se reporta por separado.`}
          action={
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <StatusBadge label="SOLO LECTURA" tone="info" />
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadData()} disabled={loading}>
                <RefreshCw size={14} /> Actualizar
              </button>
            </div>
          }
        />

        {error && (
          <div role="alert" style={{ color: 'var(--color-danger)', fontSize: '0.84rem' }}>{error}</div>
        )}

        <div className="academic-kpi-grid">
          <StatCard
            label="Asistencia informativa"
            value={filteredStats.displayLabel}
            hint={
              filteredStats.total > 0
                ? `${filteredStats.presentes} P · ${filteredStats.retardos} R · ${filteredStats.ausentes} A · ${filteredStats.justificados} J`
                : 'Sin registros capturados'
            }
            tone="info"
          />
          <StatCard
            label="Cobertura de captura"
            value={cov && cov.coveragePct !== null ? formatAttendancePercentage(cov.coveragePct) : 'Sin grupos elegibles'}
            hint={
              cov
                ? `${cov.groupsWithSessions}/${cov.eligibleGroups} grupo(s) elegibles con sesiones`
                : undefined
            }
            tone="oro"
          />
          <StatCard label="Registros totales" value={filteredStats.total} />
          <StatCard label="Faltas justificadas" value={filteredStats.justificados} tone="info" />
        </div>

        {/* OBS-AC-001: Filtros legibles con etiquetas visibles y rejilla adaptable */}
        <section
          aria-label="Filtros de supervisión de asistencias"
          className="academic-filter-bar"
          data-testid="supervision-attendance-filters"
        >
          <div className="academic-filter-grid">
            <div className="academic-filter-field">
              <label htmlFor="sup-att-idioma" className="academic-filter-label">Idioma</label>
              <select
                id="sup-att-idioma"
                aria-label="Filtrar asistencias por idioma"
                className="input-field academic-filter-select"
                title={idiomaFilter === 'TODOS' ? 'Todos los idiomas' : idiomaFilter}
                value={idiomaFilter}
                onChange={(e) => setIdiomaFilter(e.target.value)}
              >
                <option value="TODOS">Todos los idiomas</option>
                {filterOptions.idiomas.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            </div>

            <div className="academic-filter-field">
              <label htmlFor="sup-att-grupo" className="academic-filter-label">Grupo</label>
              <select
                id="sup-att-grupo"
                aria-label="Filtrar asistencias por grupo"
                className="input-field academic-filter-select"
                title={selectedGroupLabel}
                value={grupoFilter}
                onChange={(e) => setGrupoFilter(e.target.value)}
              >
                <option value="TODOS">Todos los grupos</option>
                {filterOptions.grupos.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </div>

            <div className="academic-filter-field">
              <label htmlFor="sup-att-docente" className="academic-filter-label">Docente</label>
              <select
                id="sup-att-docente"
                aria-label="Filtrar asistencias por docente"
                className="input-field academic-filter-select"
                title={docenteFilter === 'TODOS' ? 'Todos los docentes' : docenteFilter}
                value={docenteFilter}
                onChange={(e) => setDocenteFilter(e.target.value)}
              >
                <option value="TODOS">Todos los docentes</option>
                {filterOptions.docentes.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>

            <div className="academic-filter-field">
              <label htmlFor="sup-att-periodo" className="academic-filter-label">Periodo</label>
              <select
                id="sup-att-periodo"
                aria-label="Filtrar asistencias por periodo"
                className="input-field academic-filter-select"
                title={periodoFilter === 'TODOS' ? 'Todos los periodos' : periodoFilter}
                value={periodoFilter}
                onChange={(e) => setPeriodoFilter(e.target.value)}
              >
                <option value="TODOS">Todos los periodos</option>
                {filterOptions.periodos.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
          </div>

          {hasActiveFilters && (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleResetFilters}>
                <RotateCcw size={13} /> Limpiar filtros
              </button>
            </div>
          )}
        </section>

        {loading ? (
          <div role="status" className="academic-surface-card" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
            Cargando supervisión de asistencias desde Supabase…
          </div>
        ) : filteredGroups.length === 0 ? (
          <EmptyState
            title="Sin registros de asistencia para los filtros seleccionados"
            description="No se encontraron sesiones registradas en public.asistencias_celex bajo este criterio."
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem', minWidth: 0 }}>
            {filteredGroups.map((grp) => (
              <article key={grp.cursoId} className="academic-surface-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <div style={{ minWidth: 0, flex: '1 1 220px' }}>
                    <div style={{ fontWeight: 800, color: 'var(--header-title-color)', display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <ClipboardCheck size={16} />
                      <span>{grp.grupo} — {grp.cursoNombre}</span>
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                      {grp.idioma} · Periodo {grp.semestrePeriodo || '—'} · Docente: {grp.profesorTitularNombre} · {grp.sessionDates.length} sesión(es)
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                    <StatusBadge label={`Asistencia: ${grp.stats.displayLabel}`} tone="info" />
                    <StatusBadge label={grp.cursoActivo ? 'Activo' : 'Inactivo'} tone={grp.cursoActivo ? 'success' : 'neutral'} />
                  </div>
                </div>

                {/* Escritorio / Tablet >= 768px: tabla con scroll localizado */}
                <div className="academic-desktop-only-md">
                  <div className="academic-table-scroll" style={{ borderRadius: '8px' }}>
                    <table className="academic-data-table" style={{ minWidth: '640px' }}>
                      <thead>
                        <tr style={{ textAlign: 'left' }}>
                          <th style={{ padding: '0.55rem 0.65rem' }}>Fecha</th>
                          <th style={{ padding: '0.55rem 0.65rem', minWidth: '185px' }}>Alumno</th>
                          <th style={{ padding: '0.55rem 0.65rem' }}>Boleta</th>
                          <th style={{ padding: '0.55rem 0.65rem' }}>Estado</th>
                          <th style={{ padding: '0.55rem 0.65rem' }}>Observaciones</th>
                        </tr>
                      </thead>
                      <tbody>
                        {grp.rows.map((r) => (
                          <tr key={r.attendanceId}>
                            <td style={{ padding: '0.55rem 0.65rem', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{r.fecha}</td>
                            <td style={{ padding: '0.55rem 0.65rem', fontWeight: 600 }}>{r.alumnoNombre}</td>
                            <td style={{ padding: '0.55rem 0.65rem' }}>
                              <span className="academic-code-pill">{r.alumnoBoleta}</span>
                            </td>
                            <td style={{ padding: '0.55rem 0.65rem' }}>
                              <StatusBadge
                                label={formatCanonicalAttendanceStatus(r.estatus)}
                                tone={attendanceTone(r.estatus)}
                              />
                            </td>
                            <td style={{ padding: '0.55rem 0.65rem', color: 'var(--text-secondary)' }}>
                              {r.observaciones || '—'}
                              {r.updatedByProfesorId && (
                                <span style={{ fontSize: '0.71rem', color: 'var(--text-muted)' }}> (corregido)</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Móvil < 768px: tarjetas compactas de asistencia (sin desbordamiento) */}
                <div className="academic-mobile-only-md">
                  {grp.rows.map((r) => (
                    <div
                      key={r.attendanceId}
                      style={{
                        backgroundColor: 'var(--bg-alt)',
                        border: '1px solid var(--border-color)',
                        borderRadius: '8px',
                        padding: '0.65rem 0.75rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.35rem',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.45rem', flexWrap: 'wrap' }}>
                        <div style={{ minWidth: 0 }}>
                          <div className="academic-student-name">{r.alumnoNombre}</div>
                          <div className="academic-student-meta">
                            <span className="academic-code-pill">{r.alumnoBoleta}</span>
                            <span>{r.fecha}</span>
                          </div>
                        </div>
                        <StatusBadge
                          label={formatCanonicalAttendanceStatus(r.estatus)}
                          tone={attendanceTone(r.estatus)}
                        />
                      </div>
                      {(r.observaciones || r.updatedByProfesorId) && (
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                          {r.observaciones || 'Sin observaciones'}
                          {r.updatedByProfesorId && (
                            <span style={{ color: 'var(--text-muted)' }}> (corregido)</span>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </article>
            ))}
          </div>
        )}

        {/* Auditoría académica acotada */}
        <section className="academic-surface-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
            <History size={16} />
            <span>Auditoría acotada de asistencias ({academicAudit.length})</span>
          </div>
          {academicAudit.length === 0 ? (
            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Sin eventos de asistencia registrados en la auditoría acotada.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
              {academicAudit.slice(0, 20).map((ev) => (
                <div key={ev.id} style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '6px', padding: '0.55rem 0.75rem', fontSize: '0.78rem', overflowWrap: 'anywhere' }}>
                  <strong>{formatAcademicAuditActionLabel(ev.accion)}</strong> · {ev.usuario} ({ev.rol}) ·{' '}
                  <span style={{ color: 'var(--text-muted)' }}>{ev.timestamp.slice(0, 19).replace('T', ' ')}</span>
                  <div style={{ color: 'var(--text-secondary)', marginTop: '2px' }}>{ev.detalles}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  // MODO: SUPERVISIÓN DE EVALUACIONES MT / FN (SOLO LECTURA)
  const evalData = bundle?.evaluations;
  const filteredEvals = (evalData?.rows ?? []).filter((r) => {
    if (idiomaFilter !== 'TODOS' && r.idioma !== idiomaFilter) return false;
    if (grupoFilter !== 'TODOS' && r.cursoId !== grupoFilter) return false;
    if (docenteFilter !== 'TODOS' && r.profesorNombre !== docenteFilter) return false;
    if (periodoFilter !== 'TODOS' && r.semestrePeriodo !== periodoFilter) return false;
    if (evalStatusFilter !== 'TODOS' && r.evalStatus !== evalStatusFilter) return false;
    return true;
  });

  const selectedStatusLabel =
    evalStatusFilter === 'TODOS'
      ? 'Todos los estados'
      : formatRemoteAcademicEvalStatusLabel(evalStatusFilter);

  return (
    <div data-testid="remote-supervision-evaluaciones" className="academic-view-root">
      <SectionHeader
        title="Supervisión de evaluaciones MT / FN"
        subtitle={`Esquema oficial CELEX_EVAL_2026_V1 v1.0.0 · CF = (MT + FN) / 2 · Mínima aprobatoria: 80 · Consulta de solo lectura (${role})`}
        action={
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <StatusBadge label="SOLO LECTURA" tone="info" />
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadData()} disabled={loading}>
              <RefreshCw size={14} /> Actualizar
            </button>
          </div>
        }
      />

      <InlineNotice
        type="info"
        text="Supervisión de solo lectura: ni Coordinación ni Administración pueden modificar, publicar ni reabrir calificaciones docentes."
      />

      <InlineNotice type="info" text={HISTORICAL_EVALUATION_NOTICE} />

      {error && (
        <div role="alert" style={{ color: 'var(--color-danger)', fontSize: '0.84rem' }}>{error}</div>
      )}

      {/* Indicadores */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
        {(['COMPLETA', 'PARCIAL', 'BORRADOR', 'PENDIENTE', 'HISTORICA', 'INCONSISTENTE'] as RemoteSupervisionEvalStatus[]).map((st) => (
          <StatusBadge
            key={st}
            label={`${formatRemoteAcademicEvalStatusLabel(st)}: ${evalData?.totals[st] ?? 0}`}
            tone={EVAL_STATUS_TONE[st]}
          />
        ))}
        <StatusBadge label={`Acreditados: ${evalData?.accreditedCount ?? 0}`} tone="success" />
        <StatusBadge label={`No acreditados: ${evalData?.notAccreditedCount ?? 0}`} tone="danger" />
      </div>

      {/* OBS-AC-001: Filtros legibles con etiquetas explícitas y ancho mínimo cómodo */}
      <section
        aria-label="Filtros de supervisión de evaluaciones"
        className="academic-filter-bar"
        data-testid="supervision-evaluations-filters"
      >
        <div className="academic-filter-grid">
          <div className="academic-filter-field">
            <label htmlFor="sup-eval-idioma" className="academic-filter-label">Idioma</label>
            <select
              id="sup-eval-idioma"
              aria-label="Filtrar evaluaciones por idioma"
              className="input-field academic-filter-select"
              title={idiomaFilter === 'TODOS' ? 'Todos los idiomas' : idiomaFilter}
              value={idiomaFilter}
              onChange={(e) => setIdiomaFilter(e.target.value)}
            >
              <option value="TODOS">Todos los idiomas</option>
              {filterOptions.idiomas.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </div>

          <div className="academic-filter-field">
            <label htmlFor="sup-eval-grupo" className="academic-filter-label">Grupo</label>
            <select
              id="sup-eval-grupo"
              aria-label="Filtrar evaluaciones por grupo"
              className="input-field academic-filter-select"
              title={selectedGroupLabel}
              value={grupoFilter}
              onChange={(e) => setGrupoFilter(e.target.value)}
            >
              <option value="TODOS">Todos los grupos</option>
              {filterOptions.grupos.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>

          <div className="academic-filter-field">
            <label htmlFor="sup-eval-docente" className="academic-filter-label">Docente</label>
            <select
              id="sup-eval-docente"
              aria-label="Filtrar evaluaciones por docente"
              className="input-field academic-filter-select"
              title={docenteFilter === 'TODOS' ? 'Todos los docentes' : docenteFilter}
              value={docenteFilter}
              onChange={(e) => setDocenteFilter(e.target.value)}
            >
              <option value="TODOS">Todos los docentes</option>
              {filterOptions.docentes.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>

          <div className="academic-filter-field">
            <label htmlFor="sup-eval-periodo" className="academic-filter-label">Periodo</label>
            <select
              id="sup-eval-periodo"
              aria-label="Filtrar evaluaciones por periodo"
              className="input-field academic-filter-select"
              title={periodoFilter === 'TODOS' ? 'Todos los periodos' : periodoFilter}
              value={periodoFilter}
              onChange={(e) => setPeriodoFilter(e.target.value)}
            >
              <option value="TODOS">Todos los periodos</option>
              {filterOptions.periodos.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>

          <div className="academic-filter-field">
            <label htmlFor="sup-eval-estado" className="academic-filter-label">Estado de evaluación</label>
            <select
              id="sup-eval-estado"
              aria-label="Filtrar evaluaciones por estado"
              className="input-field academic-filter-select"
              title={selectedStatusLabel}
              value={evalStatusFilter}
              onChange={(e) => setEvalStatusFilter(e.target.value as 'TODOS' | RemoteSupervisionEvalStatus)}
            >
              <option value="TODOS">Todos los estados</option>
              <option value="COMPLETA">Evaluación completa</option>
              <option value="PARCIAL">Publicación parcial</option>
              <option value="BORRADOR">Borrador en captura</option>
              <option value="PENDIENTE">Pendiente</option>
              <option value="HISTORICA">Histórica</option>
              <option value="INCONSISTENTE">Inconsistente</option>
            </select>
          </div>
        </div>

        {hasActiveFilters && (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleResetFilters}>
              <RotateCcw size={13} /> Limpiar filtros
            </button>
          </div>
        )}
      </section>

      {loading ? (
        <div role="status" className="academic-surface-card" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
          Cargando supervisión de evaluaciones desde Supabase…
        </div>
      ) : filteredEvals.length === 0 ? (
        <EmptyState
          title="Sin evaluaciones para los filtros aplicados"
          description="Modifica los filtros para consultar otras inscripciones o grupos."
        />
      ) : (
        <>
          {/* Escritorio >= 1024px: tabla con columna Alumno fija y scroll horizontal localizado */}
          <div className="academic-desktop-only-lg">
            <div className="academic-table-scroll">
              <table className="academic-data-table" style={{ minWidth: '980px' }}>
                <thead>
                  <tr style={{ textAlign: 'left' }}>
                    <th className="academic-col-sticky-left" style={{ padding: '0.65rem 0.75rem' }}>Alumno</th>
                    <th style={{ padding: '0.65rem 0.65rem', minWidth: '150px' }}>Grupo / Idioma</th>
                    <th style={{ padding: '0.65rem 0.65rem', minWidth: '150px' }}>Docente</th>
                    <th style={{ padding: '0.65rem 0.55rem', whiteSpace: 'nowrap' }}>Periodo</th>
                    <th style={{ padding: '0.65rem 0.55rem', textAlign: 'center' }}>MT</th>
                    <th style={{ padding: '0.65rem 0.55rem', textAlign: 'center' }}>FN</th>
                    <th style={{ padding: '0.65rem 0.55rem', textAlign: 'center' }}>Final</th>
                    <th style={{ padding: '0.65rem 0.55rem', textAlign: 'center' }}>Resultado</th>
                    <th style={{ padding: '0.65rem 0.75rem' }}>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEvals.map((r) => (
                    <tr key={r.enrollmentId}>
                      <td className="academic-col-sticky-left" style={{ padding: '0.65rem 0.75rem' }}>
                        <div className="academic-student-name">{r.alumnoNombre}</div>
                        <div className="academic-student-meta">
                          <span className="academic-code-pill">{r.alumnoBoleta}</span>
                          <span className="academic-code-pill">{r.folio}</span>
                        </div>
                      </td>
                      <td style={{ padding: '0.65rem 0.65rem' }}>
                        <div style={{ fontWeight: 700 }}>{r.grupo}</div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>{r.idioma}</div>
                      </td>
                      <td style={{ padding: '0.65rem 0.65rem' }}>{r.profesorNombre}</td>
                      <td style={{ padding: '0.65rem 0.55rem', whiteSpace: 'nowrap' }}>{r.semestrePeriodo || '—'}</td>
                      <td style={{ padding: '0.65rem 0.55rem', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                        {r.mtPublicada && r.mtCalificacion !== null ? (
                          <span style={{ fontWeight: 700 }}>{formatExactScore(r.mtCalificacion)} ✓</span>
                        ) : r.hasMtDraft ? (
                          <StatusBadge label="Borrador" tone="warning" />
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>Pendiente</span>
                        )}
                      </td>
                      <td style={{ padding: '0.65rem 0.55rem', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                        {r.fnPublicada && r.fnCalificacion !== null ? (
                          <span style={{ fontWeight: 700 }}>{formatExactScore(r.fnCalificacion)} ✓</span>
                        ) : r.hasFnDraft ? (
                          <StatusBadge label="Borrador" tone="warning" />
                        ) : (
                          <span style={{ color: 'var(--text-muted)' }}>Pendiente</span>
                        )}
                      </td>
                      <td style={{ padding: '0.65rem 0.55rem', textAlign: 'center', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                        {r.mtPublicada && r.fnPublicada && r.calificacionFinalExacta !== null
                          ? formatExactScore(r.calificacionFinalExacta, 80)
                          : 'Pendiente'}
                      </td>
                      <td style={{ padding: '0.65rem 0.55rem', textAlign: 'center' }}>
                        {r.acreditado === null ? (
                          <StatusBadge label="En seguimiento" tone="neutral" />
                        ) : (
                          <StatusBadge
                            label={r.acreditado ? 'Acreditado' : 'No acreditado'}
                            tone={r.acreditado ? 'success' : 'danger'}
                          />
                        )}
                      </td>
                      <td style={{ padding: '0.65rem 0.75rem' }}>
                        <StatusBadge
                          label={formatRemoteAcademicEvalStatusLabel(r.evalStatus)}
                          tone={EVAL_STATUS_TONE[r.evalStatus]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Móvil y Tablet < 1024px: tarjetas de supervisión de solo lectura */}
          <div className="academic-mobile-only-lg" data-testid="supervision-evaluations-cards">
            {filteredEvals.map((r) => (
              <article key={r.enrollmentId} className="academic-mobile-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                    <div className="academic-student-name">{r.alumnoNombre}</div>
                    <div className="academic-student-meta">
                      <span className="academic-code-pill">{r.alumnoBoleta}</span>
                      <span className="academic-code-pill">{r.folio}</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                    <StatusBadge
                      label={formatRemoteAcademicEvalStatusLabel(r.evalStatus)}
                      tone={EVAL_STATUS_TONE[r.evalStatus]}
                    />
                    {r.acreditado !== null && (
                      <StatusBadge
                        label={r.acreditado ? 'Acreditado' : 'No acreditado'}
                        tone={r.acreditado ? 'success' : 'danger'}
                      />
                    )}
                  </div>
                </div>

                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  <strong>{r.grupo}</strong> · {r.idioma} · Periodo {r.semestrePeriodo || '—'} · Docente: {r.profesorNombre}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.45rem' }}>
                  <div style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '7px', padding: '0.5rem', textAlign: 'center' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 700 }}>MT</div>
                    <div style={{ fontSize: '0.9rem', fontWeight: 800, marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
                      {r.mtPublicada && r.mtCalificacion !== null
                        ? `${formatExactScore(r.mtCalificacion)} ✓`
                        : r.hasMtDraft
                        ? 'Borrador'
                        : 'Pend.'}
                    </div>
                  </div>
                  <div style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '7px', padding: '0.5rem', textAlign: 'center' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 700 }}>FN</div>
                    <div style={{ fontSize: '0.9rem', fontWeight: 800, marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
                      {r.fnPublicada && r.fnCalificacion !== null
                        ? `${formatExactScore(r.fnCalificacion)} ✓`
                        : r.hasFnDraft
                        ? 'Borrador'
                        : 'Pend.'}
                    </div>
                  </div>
                  <div style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '7px', padding: '0.5rem', textAlign: 'center' }}>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 700 }}>Final</div>
                    <div style={{ fontSize: '0.9rem', fontWeight: 800, marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
                      {r.mtPublicada && r.fnPublicada && r.calificacionFinalExacta !== null
                        ? formatExactScore(r.calificacionFinalExacta, 80)
                        : 'Pend.'}
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      {/* Auditoría académica acotada de evaluaciones */}
      <section className="academic-surface-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
          <CheckCircle2 size={16} />
          <span>Auditoría acotada de evaluaciones ({academicAudit.length})</span>
        </div>
        {academicAudit.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            Sin eventos de evaluaciones registrados en la auditoría acotada.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
            {academicAudit.slice(0, 20).map((ev) => (
              <div key={ev.id} style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '6px', padding: '0.55rem 0.75rem', fontSize: '0.78rem', overflowWrap: 'anywhere' }}>
                <strong>{formatAcademicAuditActionLabel(ev.accion)}</strong> · {ev.usuario} ({ev.rol}) ·{' '}
                <span style={{ color: 'var(--text-muted)' }}>{ev.timestamp.slice(0, 19).replace('T', ' ')}</span>
                <div style={{ color: 'var(--text-secondary)', marginTop: '2px' }}>{ev.detalles}</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
