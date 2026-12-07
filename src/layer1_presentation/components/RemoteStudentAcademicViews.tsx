// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 1: VISTAS REMOTAS DE CALIFICACIONES, ASISTENCIAS E HISTORIAL DEL ALUMNO
// (FASE P1.4C — T4)
// ============================================================================
// - Exclusivo para rol `ALUMNO` en modo `SUPABASE_AUTH` (solo lectura).
// - Consume exclusivamente `remoteAcademicTrackingService` (RPCs de Migración 11).
// - Nunca muestra borradores ni calificaciones de terceros.
// - Nunca sustituye evaluaciones pendientes por 0 ni asistencias vacías por 0%.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  GraduationCap,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type { AuthSession } from '../../types';
import {
  CELEX_DEFAULT_EVALUATION_SCHEMA,
  formatExactScore,
} from '../../layer2_business/gradeService';
import {
  formatCanonicalAttendanceStatus,
  formatRemoteAcademicEvalStatusLabel,
  remoteAcademicTrackingService,
  type RemoteStudentAcademicSummary,
  type StudentCourseAttendanceSummary,
} from '../../layer2_business/remoteAcademicTrackingService';
import { formatEnrollmentStatusLabel } from '../../utils/preregistrationLabels';
import { EmptyState, SectionHeader, StatCard, StatusBadge, type BadgeTone } from './teacher/teacherUi';

const CRITERION_DISPLAY_LABELS: Record<string, string> = {
  mt_uso_idioma: 'Use of Language / Uso del idioma',
  mt_recepcion_auditiva: 'Listening / Recepción auditiva',
  mt_recepcion_escrita: 'Reading / Recepción escrita',
  mt_ti_actividades: 'Integrative / TI',
  mt_writing: 'Writing / Producción escrita',
  fn_uso_idioma: 'Uso del idioma',
  fn_recepcion_auditiva: 'Recepción auditiva',
  fn_proyecto_lectura: 'Proyecto de lectura',
  fn_ti_escrita: 'TI escrita',
  fn_ti_oral: 'TI oral',
  fn_ti_etapas_restantes: 'TI etapas restantes',
};

function evalStatusTone(status: string): BadgeTone {
  switch (status) {
    case 'ACREDITADO':
      return 'success';
    case 'NO_ACREDITADO':
    case 'INCONSISTENTE':
      return 'danger';
    case 'PARCIAL':
      return 'info';
    case 'PENDIENTE':
      return 'warning';
    default:
      return 'neutral';
  }
}

function attendanceStatusTone(status: string): BadgeTone {
  switch (status) {
    case 'PRESENTE':
      return 'success';
    case 'RETARDO':
      return 'warning';
    case 'JUSTIFICADO':
      return 'info';
    default:
      return 'danger';
  }
}

export interface RemoteStudentAcademicViewsProps {
  session: AuthSession;
  mode: 'calificaciones' | 'historial';
  /** Solo para pruebas visuales aisladas con datos simulados sin llamadas remotas. */
  initialSummaryOverride?: RemoteStudentAcademicSummary | null;
}

export const RemoteStudentAttendanceSummaryCard: React.FC<{
  attendance?: StudentCourseAttendanceSummary;
  compact?: boolean;
}> = ({ attendance, compact = false }) => {
  if (!attendance || attendance.stats.total === 0) {
    return (
      <div
        style={{
          backgroundColor: 'var(--bg-alt)',
          border: '1px solid var(--border-color)',
          borderRadius: '6px',
          padding: compact ? '0.55rem 0.7rem' : '0.75rem 0.9rem',
          fontSize: '0.79rem',
          color: 'var(--text-secondary)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '0.5rem',
          flexWrap: 'wrap',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600 }}>
          <ClipboardCheck size={14} /> Asistencias registradas
        </span>
        <StatusBadge label="Sin registros" tone="neutral" />
      </div>
    );
  }

  const s = attendance.stats;
  return (
    <div
      style={{
        backgroundColor: 'var(--bg-alt)',
        border: '1px solid var(--border-color)',
        borderRadius: '6px',
        padding: compact ? '0.6rem 0.75rem' : '0.8rem 0.95rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.5rem',
        fontSize: '0.8rem',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
          <ClipboardCheck size={14} /> Asistencias ({s.total} sesión{s.total === 1 ? '' : 'es'})
        </span>
        <StatusBadge label={`${s.displayLabel} informativo`} tone="info" />
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
        <StatusBadge label={`Presente: ${s.presentes}`} tone="success" />
        <StatusBadge label={`Retardo: ${s.retardos}`} tone="warning" />
        <StatusBadge label={`Ausente: ${s.ausentes}`} tone="danger" />
        <StatusBadge label={`Falta justificada: ${s.justificados}`} tone="info" />
      </div>

      <details style={{ fontSize: '0.77rem', color: 'var(--text-secondary)' }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
          Ver historial de sesiones ({attendance.sessions.length})
        </summary>
        <div style={{ marginTop: '0.45rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
          {attendance.sessions.map((sess) => (
            <div
              key={sess.attendanceId}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.4rem',
                padding: '0.4rem 0.55rem',
                borderRadius: '5px',
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
              }}
            >
              <div>
                <strong>{sess.fecha}</strong>
                {sess.observaciones && (
                  <span style={{ color: 'var(--text-muted)' }}> · {sess.observaciones}</span>
                )}
              </div>
              <StatusBadge
                label={formatCanonicalAttendanceStatus(sess.estatus)}
                tone={attendanceStatusTone(sess.estatus)}
              />
            </div>
          ))}
        </div>
      </details>
    </div>
  );
};

export const RemoteStudentAcademicViews: React.FC<RemoteStudentAcademicViewsProps> = ({
  session,
  mode,
  initialSummaryOverride,
}) => {
  const schema = CELEX_DEFAULT_EVALUATION_SCHEMA;
  const isAuthorized =
    session.isAuthenticated &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.user !== null &&
    session.user.rol === 'ALUMNO';

  const [summary, setSummary] = useState<RemoteStudentAcademicSummary | null>(
    initialSummaryOverride ?? null
  );
  const [loading, setLoading] = useState<boolean>(initialSummaryOverride === undefined);
  const [error, setError] = useState<string | null>(null);
  const [periodFilter, setPeriodFilter] = useState<string>('TODOS');
  const seqRef = useRef(0);

  const loadData = useCallback(async () => {
    if (!isAuthorized || initialSummaryOverride !== undefined) return;
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    const res = await remoteAcademicTrackingService.loadStudentAcademicSummary(session);
    if (seq !== seqRef.current) return;
    if (!res.ok) {
      setError(res.error);
      setLoading(false);
      return;
    }
    setSummary(res.data);
    setLoading(false);
  }, [initialSummaryOverride, isAuthorized, session]);

  useEffect(() => {
    if (!isAuthorized || initialSummaryOverride !== undefined) return;
    void loadData();
    return remoteAcademicTrackingService.subscribeTrackingChanges(() => {
      void loadData();
    });
  }, [initialSummaryOverride, isAuthorized, loadData]);

  const attendanceByEnrollmentMap = useMemo(() => {
    const map = new Map<string, StudentCourseAttendanceSummary>();
    for (const item of summary?.attendanceByEnrollment ?? []) {
      map.set(item.inscripcionId, item);
    }
    return map;
  }, [summary]);

  const availablePeriods = useMemo(() => {
    const set = new Set<string>();
    for (const ev of summary?.evaluations ?? []) {
      if (ev.semestrePeriodo) set.add(ev.semestrePeriodo);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a, 'es-MX'));
  }, [summary]);

  if (!isAuthorized) {
    return (
      <div role="alert" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '2rem', textAlign: 'center' }}>
        <ShieldAlert size={30} color="var(--ipn-guinda)" />
        <h3 style={{ margin: '0.5rem 0 0.3rem', color: 'var(--header-title-color)' }}>
          Sesión de alumno requerida
        </h3>
        <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
          Inicia sesión con una cuenta de alumno verificada en Supabase Auth para consultar tus calificaciones y asistencias.
        </p>
      </div>
    );
  }

  if (mode === 'calificaciones') {
    const evaluations = summary?.evaluations ?? [];
    const ind = summary?.indicators;

    return (
      <div data-testid="remote-student-calificaciones" className="academic-view-root">
        <SectionHeader
          title="Calificaciones y seguimiento de asistencias"
          subtitle={`Solo se muestran bloques MT y FN oficialmente publicados por tu docente · Calificación final = (MT + FN) / 2 · Mínima aprobatoria: ${schema.passingScore}`}
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadData()} disabled={loading}>
              <RefreshCw size={14} /> Actualizar
            </button>
          }
        />

        {error && (
          <div role="alert" className="academic-surface-card" style={{ borderColor: 'var(--color-danger)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <span style={{ color: 'var(--color-danger)', fontSize: '0.84rem' }}>{error}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadData()}>
              Reintentar
            </button>
          </div>
        )}

        <div className="academic-kpi-grid">
          <StatCard
            label="Promedio general"
            value={ind && ind.averageScore !== null ? formatExactScore(ind.averageScore) : '—'}
            hint={ind && ind.averageScore !== null ? 'Evaluaciones completas' : 'Sin evaluaciones completas'}
          />
          <StatCard label="Cursos evaluados" value={ind?.evaluatedCount ?? 0} tone="info" hint="Con MT o FN publicado" />
          <StatCard label="Cursos acreditados" value={ind?.accreditedCount ?? 0} tone="success" hint="Mínima: 80 puntos" />
          <StatCard label="Pendientes" value={ind?.pendingCount ?? 0} tone="oro" hint="Sin bloques publicados" />
        </div>

        {loading ? (
          <div role="status" style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
            Cargando tus calificaciones publicadas y asistencias desde Supabase…
          </div>
        ) : evaluations.length === 0 ? (
          <EmptyState
            title="Aún no tienes inscripciones activas con seguimiento académico"
            description="Cuando tu inscripción esté confirmada y tu docente publique evaluaciones MT o FN, aparecerán aquí."
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {evaluations.map((ev) => {
              const att = attendanceByEnrollmentMap.get(ev.enrollmentId);
              return (
                <article
                  key={ev.enrollmentId}
                  data-testid={`student-eval-card-${ev.enrollmentId}`}
                  className="academic-surface-card"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.85rem',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.6rem' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 800, color: 'var(--header-title-color)' }}>
                        <BookOpen size={16} />
                        <span>{ev.cursoNombre}</span>
                      </div>
                      <div style={{ fontSize: '0.81rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                        {ev.idioma} · {ev.nivel} · Grupo <strong>{ev.grupo}</strong>
                        {ev.semestrePeriodo ? ` · Periodo ${ev.semestrePeriodo}` : ''} · Docente:{' '}
                        {ev.profesorNombre}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <StatusBadge
                        label={formatRemoteAcademicEvalStatusLabel(ev.estadoEvaluacion)}
                        tone={evalStatusTone(ev.estadoEvaluacion)}
                      />
                      <StatusBadge label={formatEnrollmentStatusLabel(ev.estado)} tone="neutral" />
                    </div>
                  </div>

                  {ev.inconsistenciaMotivo && (
                    <div role="alert" style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--color-warning)', borderRadius: '6px', padding: '0.6rem 0.8rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      {ev.inconsistenciaMotivo}
                    </div>
                  )}

                  {/* Bloques MT, FN y Calificación Final */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: '0.75rem' }}>
                    {/* Bloque MT */}
                    <div style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem' }}>
                        <strong style={{ fontSize: '0.83rem', color: 'var(--header-title-color)' }}>Midterm (MT)</strong>
                        <StatusBadge
                          label={ev.mtPublicada ? 'Publicado' : 'Pendiente'}
                          tone={ev.mtPublicada ? 'success' : 'warning'}
                        />
                      </div>
                      <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--text-main)' }}>
                        {ev.mtPublicada && ev.mtScore !== null ? `${formatExactScore(ev.mtScore)} / 100` : 'Pendiente'}
                      </div>
                      {ev.mtPublicada && ev.mtPublishedAt && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                          Publicado: {ev.mtPublishedAt.slice(0, 10)}
                        </div>
                      )}
                      {ev.mtPublicada && ev.mtCriteria && (
                        <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1rem', fontSize: '0.76rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                          {schema.mtCriteria.map((c) => (
                            <li key={c.key}>
                              {CRITERION_DISPLAY_LABELS[c.key] || c.label}:{' '}
                              <strong>
                                {ev.mtCriteria?.[c.key] !== null && ev.mtCriteria?.[c.key] !== undefined
                                  ? `${ev.mtCriteria[c.key]}/${c.maxPoints}`
                                  : '—'}
                              </strong>
                            </li>
                          ))}
                        </ul>
                      )}
                      {ev.mtPublicada && ev.mtObservaciones && (
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', borderTop: '1px solid var(--border-color)', paddingTop: '0.35rem' }}>
                          <strong>Observaciones MT:</strong> {ev.mtObservaciones}
                        </div>
                      )}
                    </div>

                    {/* Bloque FN */}
                    <div style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem' }}>
                        <strong style={{ fontSize: '0.83rem', color: 'var(--header-title-color)' }}>Final (FN)</strong>
                        <StatusBadge
                          label={ev.fnPublicada ? 'Publicado' : 'Pendiente'}
                          tone={ev.fnPublicada ? 'success' : 'warning'}
                        />
                      </div>
                      <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--text-main)' }}>
                        {ev.fnPublicada && ev.fnScore !== null ? `${formatExactScore(ev.fnScore)} / 100` : 'Pendiente'}
                      </div>
                      {ev.fnPublicada && ev.fnPublishedAt && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                          Publicado: {ev.fnPublishedAt.slice(0, 10)}
                        </div>
                      )}
                      {ev.fnPublicada && ev.fnCriteria && (
                        <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1rem', fontSize: '0.76rem', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                          {schema.fnCriteria.map((c) => (
                            <li key={c.key}>
                              {CRITERION_DISPLAY_LABELS[c.key] || c.label}:{' '}
                              <strong>
                                {ev.fnCriteria?.[c.key] !== null && ev.fnCriteria?.[c.key] !== undefined
                                  ? `${ev.fnCriteria[c.key]}/${c.maxPoints}`
                                  : '—'}
                              </strong>
                            </li>
                          ))}
                        </ul>
                      )}
                      {ev.fnPublicada && ev.fnObservaciones && (
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', borderTop: '1px solid var(--border-color)', paddingTop: '0.35rem' }}>
                          <strong>Observaciones FN:</strong> {ev.fnObservaciones}
                        </div>
                      )}
                    </div>

                    {/* Calificación final */}
                    <div style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.85rem', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '0.45rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong style={{ fontSize: '0.83rem', color: 'var(--header-title-color)' }}>Calificación final</strong>
                        <Award size={16} color="var(--portal-icon-color)" />
                      </div>
                      <div style={{ fontSize: '1.5rem', fontWeight: 800, color: ev.acreditado === true ? 'var(--color-success)' : ev.acreditado === false ? 'var(--color-danger)' : 'var(--text-main)' }}>
                        {ev.finalScore !== null ? `${formatExactScore(ev.finalScore, schema.passingScore)} / 100` : 'Pendiente'}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                        {ev.acreditado === true ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--color-success)', fontWeight: 700 }}>
                            <CheckCircle2 size={14} /> Nivel acreditado (mínima 80)
                          </span>
                        ) : ev.acreditado === false ? (
                          <span>Inferior al mínimo aprobatorio de 80 puntos.</span>
                        ) : (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <Clock size={14} /> Disponible al publicarse MT y FN.
                          </span>
                        )}
                      </div>
                      {ev.observacionesDocente && (
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-main)', borderTop: '1px solid var(--border-color)', paddingTop: '0.45rem' }}>
                          <strong>Observaciones del docente:</strong> {ev.observacionesDocente}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Asistencias propias de este curso */}
                  <RemoteStudentAttendanceSummaryCard attendance={att} />
                </article>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // MODO: HISTORIAL ACADÉMICO BÁSICO REMOTO
  const allEvals = summary?.evaluations ?? [];
  const filteredEvals = allEvals.filter(
    (e) => periodFilter === 'TODOS' || e.semestrePeriodo === periodFilter
  );

  return (
    <div data-testid="remote-student-historial" className="academic-view-root">
      <SectionHeader
        title="Historial académico"
        subtitle="Resumen verificado de tus cursos, resultados oficiales publicados y asistencias registradas en Supabase."
        action={
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadData()} disabled={loading}>
            <RefreshCw size={14} /> Actualizar
          </button>
        }
      />

      {error && (
        <div role="alert" style={{ color: 'var(--color-danger)', fontSize: '0.84rem' }}>{error}</div>
      )}

      {availablePeriods.length > 0 && (
        <div className="academic-filter-bar">
          <div className="academic-filter-field" style={{ maxWidth: '300px' }}>
            <label htmlFor="student-history-period" className="academic-filter-label" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
              <Calendar size={14} color="var(--portal-icon-color)" /> Filtrar por periodo
            </label>
            <select
              id="student-history-period"
              className="input-field academic-filter-select"
              value={periodFilter}
              onChange={(e) => setPeriodFilter(e.target.value)}
            >
              <option value="TODOS">Todos los periodos</option>
              {availablePeriods.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      {loading ? (
        <div role="status" className="academic-surface-card" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
          Cargando tu historial académico…
        </div>
      ) : filteredEvals.length === 0 ? (
        <EmptyState
          title="Sin registros en historial académico"
          description="Aquí aparecerán tus cursos confirmados y sus resultados publicados conforme avance tu trayectoria en CELEX."
        />
      ) : (
        <>
          {/* Escritorio >= 768px: tabla con scroll localizado */}
          <div className="academic-desktop-only-md">
            <div className="academic-table-scroll">
              <table className="academic-data-table" style={{ minWidth: '680px' }}>
                <thead>
                  <tr style={{ textAlign: 'left' }}>
                    <th style={{ padding: '0.65rem 0.75rem', minWidth: '220px' }}>Curso / Grupo</th>
                    <th style={{ padding: '0.65rem 0.65rem' }}>Periodo</th>
                    <th style={{ padding: '0.65rem 0.65rem', textAlign: 'center' }}>MT</th>
                    <th style={{ padding: '0.65rem 0.65rem', textAlign: 'center' }}>FN</th>
                    <th style={{ padding: '0.65rem 0.65rem', textAlign: 'center' }}>Final</th>
                    <th style={{ padding: '0.65rem 0.65rem' }}>Asistencia</th>
                    <th style={{ padding: '0.65rem 0.75rem' }}>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEvals.map((ev) => {
                    const att = attendanceByEnrollmentMap.get(ev.enrollmentId);
                    return (
                      <tr key={ev.enrollmentId}>
                        <td style={{ padding: '0.65rem 0.75rem' }}>
                          <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                            <GraduationCap size={14} color="var(--portal-icon-color)" style={{ flexShrink: 0 }} />
                            <span>{ev.cursoNombre}</span>
                          </div>
                          <div className="academic-student-meta">
                            <span>{ev.idioma} · {ev.grupo}</span>
                            <span className="academic-code-pill">{ev.folio}</span>
                          </div>
                        </td>
                        <td style={{ padding: '0.65rem 0.65rem', whiteSpace: 'nowrap' }}>{ev.semestrePeriodo || '—'}</td>
                        <td style={{ padding: '0.65rem 0.65rem', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                          {ev.mtPublicada && ev.mtScore !== null ? formatExactScore(ev.mtScore) : 'Pendiente'}
                        </td>
                        <td style={{ padding: '0.65rem 0.65rem', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                          {ev.fnPublicada && ev.fnScore !== null ? formatExactScore(ev.fnScore) : 'Pendiente'}
                        </td>
                        <td style={{ padding: '0.65rem 0.65rem', textAlign: 'center', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                          {ev.finalScore !== null ? formatExactScore(ev.finalScore, schema.passingScore) : 'Pendiente'}
                        </td>
                        <td style={{ padding: '0.65rem 0.65rem' }}>
                          {att && att.stats.total > 0 ? (
                            <span>{att.stats.displayLabel} ({att.stats.total})</span>
                          ) : (
                            <StatusBadge label="Sin registros" tone="neutral" />
                          )}
                        </td>
                        <td style={{ padding: '0.65rem 0.75rem' }}>
                          <StatusBadge
                            label={formatRemoteAcademicEvalStatusLabel(ev.estadoEvaluacion)}
                            tone={evalStatusTone(ev.estadoEvaluacion)}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Móvil < 768px: tarjetas de historial académico sin desbordamiento */}
          <div className="academic-mobile-only-md" data-testid="student-historial-mobile-cards">
            {filteredEvals.map((ev) => {
              const att = attendanceByEnrollmentMap.get(ev.enrollmentId);
              return (
                <article key={`hist-card-${ev.enrollmentId}`} className="academic-mobile-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <div style={{ minWidth: 0, flex: '1 1 180px' }}>
                      <div style={{ fontWeight: 800, color: 'var(--header-title-color)', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <GraduationCap size={15} style={{ flexShrink: 0 }} />
                        <span>{ev.cursoNombre}</span>
                      </div>
                      <div className="academic-student-meta">
                        <span>{ev.idioma} · {ev.grupo} · {ev.semestrePeriodo || '—'}</span>
                        <span className="academic-code-pill">{ev.folio}</span>
                      </div>
                    </div>
                    <StatusBadge
                      label={formatRemoteAcademicEvalStatusLabel(ev.estadoEvaluacion)}
                      tone={evalStatusTone(ev.estadoEvaluacion)}
                    />
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.45rem' }}>
                    <div style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '7px', padding: '0.45rem', textAlign: 'center' }}>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 700 }}>MT</div>
                      <div style={{ fontSize: '0.9rem', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                        {ev.mtPublicada && ev.mtScore !== null ? formatExactScore(ev.mtScore) : 'Pend.'}
                      </div>
                    </div>
                    <div style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '7px', padding: '0.45rem', textAlign: 'center' }}>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 700 }}>FN</div>
                      <div style={{ fontSize: '0.9rem', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                        {ev.fnPublicada && ev.fnScore !== null ? formatExactScore(ev.fnScore) : 'Pend.'}
                      </div>
                    </div>
                    <div style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '7px', padding: '0.45rem', textAlign: 'center' }}>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: 700 }}>Final</div>
                      <div style={{ fontSize: '0.9rem', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                        {ev.finalScore !== null ? formatExactScore(ev.finalScore, schema.passingScore) : 'Pend.'}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.78rem', color: 'var(--text-secondary)', borderTop: '1px solid var(--border-color)', paddingTop: '0.45rem' }}>
                    <span>Asistencia registrada</span>
                    {att && att.stats.total > 0 ? (
                      <strong>{att.stats.displayLabel} ({att.stats.total})</strong>
                    ) : (
                      <StatusBadge label="Sin registros" tone="neutral" />
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
