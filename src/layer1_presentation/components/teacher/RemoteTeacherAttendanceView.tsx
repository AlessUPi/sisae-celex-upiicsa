// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 1: CONTROL DE ASISTENCIA REMOTO DEL PORTAL DOCENTE (FASE P1.4C / P1.4C.1)
// ============================================================================
// - Exclusivo para `SUPABASE_AUTH` (sin fallback a `DEMO_ISOLATED`).
// - Adopta los 4 estados canónicos (`PRESENTE`, `RETARDO`, `AUSENTE`, `JUSTIFICADO`).
// - Nunca marca automáticamente como ausente a un alumno sin registro.
// - Nunca muestra confirmación de guardado antes de recibir respuesta del servidor.
// - OBS-AC-004: Tabla con scroll localizado en escritorio + tarjetas con radios
//   accesibles en móvil (< 768px), compatible con modo claro y oscuro.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Check, ClipboardCheck, History, RefreshCw } from 'lucide-react';
import type { AuthSession } from '../../../types';
import type { RemoteCourseRecord } from '../../../layer3_data/remoteAcademicRepository';
import type {
  CanonicalAttendanceStatus,
  RemoteAttendanceSaveEntryInput,
  RemoteTeacherAttendanceRow,
} from '../../../layer3_data/remoteAcademicTrackingRepository';
import {
  CANONICAL_ATTENDANCE_LABELS,
  CANONICAL_ATTENDANCE_SHORT_LABELS,
  CANONICAL_ATTENDANCE_STATUSES,
  computeCanonicalAttendanceStats,
  groupAttendanceBySession,
  remoteAcademicTrackingService,
  type AttendanceSessionSummary,
} from '../../../layer2_business/remoteAcademicTrackingService';
import {
  remotePreregistrationService,
} from '../../../layer2_business/remotePreregistrationService';
import type { RemoteTeacherCourseStudent } from '../../../layer3_data/remotePreregistrationRepository';
import { findLatestValidClassDate } from '../../../layer2_business/teacherPortalRules';
import { getMexicoCityDateKey } from '../../../utils/dateFormatter';
import { EmptyState, InlineNotice, SectionHeader, StatCard, StatusBadge } from './teacherUi';

export interface RemoteTeacherAttendanceViewProps {
  session: AuthSession;
  groups: RemoteCourseRecord[];
  selectedGroupId: string;
  onSelectGroup: (groupId: string) => void;
  /** Solo para pruebas visuales aisladas con datos simulados sin llamadas remotas. */
  initialDataOverride?: {
    readonly roster: RemoteTeacherCourseStudent[];
    readonly rows: RemoteTeacherAttendanceRow[];
    readonly initialFecha?: string;
  };
}

function toIsoDateOrNull(raw?: string): string | null {
  if (!raw || !raw.trim()) return null;
  return getMexicoCityDateKey(raw.trim());
}

export const RemoteTeacherAttendanceView: React.FC<RemoteTeacherAttendanceViewProps> = ({
  session,
  groups,
  selectedGroupId,
  onSelectGroup,
  initialDataOverride,
}) => {
  const activeGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || groups[0] || null,
    [groups, selectedGroupId]
  );

  const todayKey = useMemo(() => getMexicoCityDateKey(new Date().toISOString()) || '', []);
  const courseStartKey = useMemo(
    () => toIsoDateOrNull(activeGroup?.fechaInicio),
    [activeGroup?.fechaInicio]
  );
  const courseEndKey = useMemo(
    () => toIsoDateOrNull(activeGroup?.fechaFin),
    [activeGroup?.fechaFin]
  );
  const isFutureGroup = Boolean(courseStartKey && todayKey < courseStartKey);
  const isInactiveGroup = Boolean(activeGroup && !activeGroup.activa);
  const hasInvalidDates = Boolean(
    activeGroup && (!courseStartKey || !courseEndKey || courseEndKey < courseStartKey)
  );

  const [fecha, setFecha] = useState<string>(
    () => initialDataOverride?.initialFecha || findLatestValidClassDate(new Date(), activeGroup?.dias || [])
  );
  const [roster, setRoster] = useState<RemoteTeacherCourseStudent[]>(
    initialDataOverride?.roster ?? []
  );
  const [attendanceRows, setAttendanceRows] = useState<RemoteTeacherAttendanceRow[]>(
    initialDataOverride?.rows ?? []
  );
  const [sessions, setSessions] = useState<AttendanceSessionSummary[]>(
    () => (initialDataOverride ? groupAttendanceBySession(initialDataOverride.rows) : [])
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [statuses, setStatuses] = useState<Record<string, CanonicalAttendanceStatus | undefined>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [rowVersions, setRowVersions] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (!activeGroup || initialDataOverride) return;
    setFecha(findLatestValidClassDate(new Date(), activeGroup.dias || []));
    setNotice(null);
  }, [activeGroup?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadGroupAttendanceData = useCallback(async () => {
    if (initialDataOverride) return;
    if (!activeGroup) {
      setRoster([]);
      setAttendanceRows([]);
      setSessions([]);
      return;
    }
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setLoadError(null);

    const [rosterRes, attRes] = await Promise.all([
      remotePreregistrationService.loadTeacherCourseRoster(session, activeGroup.id),
      remoteAcademicTrackingService.loadTeacherCourseAttendance(session, activeGroup.id),
    ]);

    if (seq !== requestSeqRef.current) return;

    if (!rosterRes.ok) {
      setLoadError(rosterRes.error);
      setRoster([]);
      setAttendanceRows([]);
      setSessions([]);
      setLoading(false);
      return;
    }
    if (!attRes.ok) {
      setLoadError(attRes.error);
      setRoster(rosterRes.data);
      setAttendanceRows([]);
      setSessions([]);
      setLoading(false);
      return;
    }

    setRoster(rosterRes.data);
    setAttendanceRows(attRes.data.rows);
    setSessions(attRes.data.sessions);
    setLoading(false);
  }, [activeGroup, initialDataOverride, session]);

  useEffect(() => {
    void loadGroupAttendanceData();
  }, [loadGroupAttendanceData]);

  // Al cambiar de fecha o recargar registros del servidor, sincronizar estado y rowVersion sin auto-marcar ausentes
  useEffect(() => {
    const nextStatuses: Record<string, CanonicalAttendanceStatus | undefined> = {};
    const nextNotes: Record<string, string> = {};
    const nextVersions: Record<string, number> = {};
    for (const r of attendanceRows) {
      if (r.fecha === fecha) {
        nextStatuses[r.inscripcionId] = r.estatus;
        nextNotes[r.inscripcionId] = r.observaciones || '';
        nextVersions[r.inscripcionId] = r.rowVersion;
      }
    }
    setStatuses(nextStatuses);
    setNotes(nextNotes);
    setRowVersions(nextVersions);
  }, [attendanceRows, fecha]);

  const eligibleStudents = useMemo(
    () => roster.filter((s) => s.estado === 'INSCRITO' || s.estado === 'EN_CURSO'),
    [roster]
  );

  const statsByEnrollment = useMemo(() => {
    const map: Record<string, ReturnType<typeof computeCanonicalAttendanceStats>> = {};
    for (const st of roster) {
      const recs = attendanceRows.filter((a) => a.inscripcionId === st.enrollmentId);
      map[st.enrollmentId] = computeCanonicalAttendanceStats(recs);
    }
    return map;
  }, [roster, attendanceRows]);

  const groupOverallStats = useMemo(
    () => computeCanonicalAttendanceStats(attendanceRows),
    [attendanceRows]
  );

  const canCapture =
    Boolean(activeGroup) &&
    !isInactiveGroup &&
    !isFutureGroup &&
    !hasInvalidDates &&
    eligibleStudents.length > 0 &&
    !saving;

  const handleMarkAllPresent = () => {
    const next: Record<string, CanonicalAttendanceStatus> = {};
    for (const st of eligibleStudents) {
      next[st.enrollmentId] = 'PRESENTE';
    }
    setStatuses((prev) => ({ ...prev, ...next }));
  };

  const handleSave = async () => {
    if (!activeGroup || saving) return;
    setNotice(null);

    if (isInactiveGroup) {
      setNotice({ type: 'error', text: 'El grupo se encuentra inactivo y no admite nuevas capturas de asistencia.' });
      return;
    }
    if (isFutureGroup) {
      setNotice({
        type: 'error',
        text: `Este grupo inicia el ${activeGroup.fechaInicio}. No se permite capturar asistencia antes del inicio del curso.`,
      });
      return;
    }

    const entries: RemoteAttendanceSaveEntryInput[] = [];
    for (const st of eligibleStudents) {
      const selected = statuses[st.enrollmentId];
      if (!selected) {
        setNotice({
          type: 'error',
          text: `Selecciona un estado de asistencia para ${st.alumnoNombre} antes de guardar (no se asignan faltas automáticas).`,
        });
        return;
      }
      entries.push({
        inscripcionId: st.enrollmentId,
        estatus: selected,
        observaciones: (notes[st.enrollmentId] || '').trim() || null,
        expectedVersion: rowVersions[st.enrollmentId] ?? 0,
      });
    }

    setSaving(true);
    const res = await remoteAcademicTrackingService.saveTeacherGroupAttendance(
      session,
      activeGroup.id,
      fecha,
      entries
    );
    setSaving(false);

    if (!res.ok) {
      setNotice({ type: 'error', text: res.error });
      if (res.code === 'CONCURRENCY_CONFLICT') {
        void loadGroupAttendanceData();
      }
      return;
    }

    setNotice({ type: 'success', text: res.message || 'Asistencia confirmada por el servidor.' });
    await loadGroupAttendanceData();
  };

  if (groups.length === 0) {
    return (
      <div data-testid="remote-teacher-attendance-empty" className="academic-view-root">
        <SectionHeader
          title="Control de asistencia"
          subtitle="Registro remoto de pase de lista por sesión de clase"
        />
        <EmptyState
          title="Sin grupos asignados"
          description="Cuando Coordinación te asigne grupos vigentes en Supabase, podrás registrar asistencias aquí."
        />
      </div>
    );
  }

  return (
    <div data-testid="remote-teacher-attendance" className="academic-view-root">
      <SectionHeader
        title="Control de asistencia"
        subtitle="Captura y corrección remota con trazabilidad · Presente y Retardo contabilizan presencia; Falta justificada se conserva como categoría independiente."
        action={
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadGroupAttendanceData()}
            disabled={loading || saving}
          >
            <RefreshCw size={14} /> Actualizar
          </button>
        }
      />

      {notice && (
        <InlineNotice type={notice.type} text={notice.text} onDismiss={() => setNotice(null)} />
      )}

      {loadError && (
        <div role="alert" className="academic-surface-card" style={{ borderColor: 'var(--color-danger)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.84rem', color: 'var(--color-danger)' }}>{loadError}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadGroupAttendanceData()}>
            Reintentar
          </button>
        </div>
      )}

      {/* Indicadores diferenciados de asistencia y cobertura de sesiones */}
      <div className="academic-kpi-grid-3">
        <StatCard
          label="Asistencia informativa"
          value={groupOverallStats.displayLabel}
          hint={
            groupOverallStats.total > 0
              ? `${groupOverallStats.presentes} P · ${groupOverallStats.retardos} R · ${groupOverallStats.ausentes} A · ${groupOverallStats.justificados} J`
              : 'Sin sesiones capturadas aún'
          }
          tone="info"
        />
        <StatCard
          label="Sesiones capturadas"
          value={sessions.length}
          hint="Cobertura de pase de lista del grupo"
        />
        <StatCard
          label="Alumnos elegibles"
          value={eligibleStudents.length}
          hint={activeGroup ? `Grupo ${activeGroup.subnivel}` : undefined}
          tone="success"
        />
      </div>

      {/* Selector de grupo, fecha y acciones */}
      <div className="academic-filter-bar">
        <div className="academic-filter-grid">
          <div className="academic-filter-field">
            <label htmlFor="remote-att-group-select" className="academic-filter-label">
              Grupo asignado
            </label>
            <select
              id="remote-att-group-select"
              className="input-field academic-filter-select"
              value={activeGroup?.id || ''}
              onChange={(e) => onSelectGroup(e.target.value)}
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.subnivel} · {g.idioma} — {g.nombre} ({g.semestrePeriodo})
                </option>
              ))}
            </select>
          </div>

          <div className="academic-filter-field">
            <label htmlFor="remote-att-date-input" className="academic-filter-label">
              Fecha de sesión ({activeGroup?.dias.join(', ') || 'Sin días'})
            </label>
            <input
              id="remote-att-date-input"
              type="date"
              className="input-field"
              value={fecha}
              max={todayKey}
              onChange={(e) => setFecha(e.target.value)}
              style={{ minHeight: '40px', padding: '0.5rem 0.75rem', fontSize: '0.86rem' }}
            />
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleMarkAllPresent}
            disabled={!canCapture}
            style={{ flex: '1 1 175px', maxWidth: '240px' }}
          >
            <Check size={14} /> Marcar todos presente
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void handleSave()}
            disabled={!canCapture}
            data-testid="btn-save-remote-attendance"
            style={{ flex: '1 1 175px', maxWidth: '240px' }}
          >
            <ClipboardCheck size={14} /> {saving ? 'Guardando…' : 'Guardar asistencia'}
          </button>
        </div>
      </div>

      {/* Avisos de estado temporal / vigencia del grupo */}
      {isFutureGroup && activeGroup && (
        <div
          role="status"
          data-testid="remote-attendance-future-notice"
          style={{
            backgroundColor: 'var(--color-info-bg)',
            border: '1px solid var(--color-info)',
            borderRadius: '8px',
            padding: '0.9rem 1rem',
            fontSize: '0.84rem',
            color: 'var(--text-main)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.6rem',
          }}
        >
          <Calendar size={17} color="var(--color-info)" style={{ flexShrink: 0 }} />
          <span>
            El grupo <strong>{activeGroup.subnivel}</strong> inicia el{' '}
            <strong>{activeGroup.fechaInicio}</strong> (periodo {activeGroup.semestrePeriodo}). La
            captura de asistencias permanecerá bloqueada hasta el inicio oficial del curso.
          </span>
        </div>
      )}

      {isInactiveGroup && activeGroup && (
        <InlineNotice
          type="info"
          text={`El grupo ${activeGroup.subnivel} está marcado como inactivo. Puedes consultar el historial de sesiones registradas, pero no capturar nuevas asistencias.`}
        />
      )}

      {hasInvalidDates && activeGroup && (
        <InlineNotice
          type="error"
          text={`El grupo ${activeGroup.subnivel} no tiene fechas de inicio y conclusión válidas configuradas. Solicita su actualización a Coordinación antes de capturar asistencias.`}
        />
      )}

      {/* Pase de lista: tabla en escritorio >= 768px + tarjetas accesibles en móvil < 768px */}
      {loading ? (
        <div role="status" className="academic-surface-card" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
          Cargando lista nominal y asistencias desde Supabase…
        </div>
      ) : eligibleStudents.length === 0 ? (
        <EmptyState
          title="Sin alumnos elegibles en este grupo"
          description="Solo los alumnos con inscripción vigente (Inscrito o En curso) aparecen disponibles para pase de lista."
        />
      ) : (
        <>
          <div className="academic-desktop-only-md">
            <div className="academic-table-scroll">
              <table className="academic-data-table" style={{ minWidth: '820px' }}>
                <thead>
                  <tr style={{ textAlign: 'left' }}>
                    <th className="academic-col-sticky-left" style={{ padding: '0.65rem 0.8rem', minWidth: '215px', width: '225px' }}>
                      Alumno
                    </th>
                    <th style={{ padding: '0.65rem 0.65rem' }}>Boleta / ID</th>
                    {CANONICAL_ATTENDANCE_STATUSES.map((st) => (
                      <th key={st} style={{ padding: '0.65rem 0.45rem', textAlign: 'center', whiteSpace: 'nowrap' }}>
                        {CANONICAL_ATTENDANCE_LABELS[st]}
                      </th>
                    ))}
                    <th style={{ padding: '0.65rem 0.65rem', minWidth: '170px' }}>Observaciones</th>
                    <th style={{ padding: '0.65rem 0.75rem', textAlign: 'right', whiteSpace: 'nowrap' }}>% informativo</th>
                  </tr>
                </thead>
                <tbody>
                  {eligibleStudents.map((st) => {
                    const stat = statsByEnrollment[st.enrollmentId];
                    return (
                      <tr key={st.enrollmentId}>
                        <td className="academic-col-sticky-left" style={{ padding: '0.65rem 0.8rem', minWidth: '215px', width: '225px' }}>
                          <div className="academic-student-name">{st.alumnoNombre}</div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                            Incorporación: {st.fechaInscripcion || '—'}
                          </div>
                        </td>
                        <td style={{ padding: '0.65rem 0.65rem' }}>
                          <span className="academic-code-pill">{st.alumnoBoleta || '—'}</span>
                        </td>
                        {CANONICAL_ATTENDANCE_STATUSES.map((opt) => (
                          <td key={opt} style={{ padding: '0.65rem 0.45rem', textAlign: 'center' }}>
                            <label style={{ cursor: canCapture ? 'pointer' : 'not-allowed', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <input
                                type="radio"
                                name={`remote-att-${st.enrollmentId}`}
                                checked={statuses[st.enrollmentId] === opt}
                                disabled={!canCapture}
                                onChange={() =>
                                  setStatuses((prev) => ({ ...prev, [st.enrollmentId]: opt }))
                                }
                              />
                              <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                                {CANONICAL_ATTENDANCE_SHORT_LABELS[opt]}
                              </span>
                            </label>
                          </td>
                        ))}
                        <td style={{ padding: '0.65rem 0.65rem' }}>
                          <input
                            type="text"
                            className="input-field"
                            aria-label={`Observaciones para ${st.alumnoNombre}`}
                            placeholder="Opcional..."
                            maxLength={500}
                            disabled={!canCapture}
                            value={notes[st.enrollmentId] || ''}
                            onChange={(e) =>
                              setNotes((prev) => ({ ...prev, [st.enrollmentId]: e.target.value }))
                            }
                            style={{ width: '100%', padding: '0.35rem 0.55rem', fontSize: '0.78rem' }}
                          />
                        </td>
                        <td style={{ padding: '0.65rem 0.75rem', textAlign: 'right' }}>
                          {stat && stat.total > 0 ? (
                            <div>
                              <div style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{stat.displayLabel}</div>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                                {stat.total} reg. ({stat.justificados} just.)
                              </div>
                            </div>
                          ) : (
                            <StatusBadge label="Sin registros" tone="neutral" />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Tarjetas móviles de pase de lista (< 768px) */}
          <div className="academic-mobile-only-md" data-testid="teacher-attendance-mobile-cards">
            {eligibleStudents.map((st) => {
              const stat = statsByEnrollment[st.enrollmentId];
              return (
                <article key={`att-card-${st.enrollmentId}`} className="academic-mobile-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <div style={{ minWidth: 0, flex: '1 1 180px' }}>
                      <div className="academic-student-name">{st.alumnoNombre}</div>
                      <div className="academic-student-meta">
                        <span className="academic-code-pill">{st.alumnoBoleta || '—'}</span>
                        <span>Incorp.: {st.fechaInscripcion || '—'}</span>
                      </div>
                    </div>
                    {stat && stat.total > 0 ? (
                      <StatusBadge label={`${stat.displayLabel} (${stat.total})`} tone="info" />
                    ) : (
                      <StatusBadge label="Sin registros" tone="neutral" />
                    )}
                  </div>

                  <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
                    <legend className="academic-filter-label" style={{ marginBottom: '0.35rem' }}>
                      Estatus de la sesión ({fecha})
                    </legend>
                    <div className="academic-attendance-radio-grid">
                      {CANONICAL_ATTENDANCE_STATUSES.map((opt) => {
                        const checked = statuses[st.enrollmentId] === opt;
                        return (
                          <label
                            key={opt}
                            className={`academic-attendance-radio-pill${checked ? ' is-selected' : ''}`}
                            style={{ cursor: canCapture ? 'pointer' : 'not-allowed', opacity: canCapture ? 1 : 0.7 }}
                          >
                            <input
                              type="radio"
                              name={`remote-att-mobile-${st.enrollmentId}`}
                              checked={checked}
                              disabled={!canCapture}
                              onChange={() =>
                                setStatuses((prev) => ({ ...prev, [st.enrollmentId]: opt }))
                              }
                            />
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {CANONICAL_ATTENDANCE_LABELS[opt]}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>

                  <div className="academic-filter-field">
                    <label htmlFor={`att-mobile-note-${st.enrollmentId}`} className="academic-filter-label">
                      Observaciones (opcional)
                    </label>
                    <input
                      id={`att-mobile-note-${st.enrollmentId}`}
                      type="text"
                      className="input-field"
                      placeholder="Nota de asistencia..."
                      maxLength={500}
                      disabled={!canCapture}
                      value={notes[st.enrollmentId] || ''}
                      onChange={(e) =>
                        setNotes((prev) => ({ ...prev, [st.enrollmentId]: e.target.value }))
                      }
                      style={{ padding: '0.45rem 0.65rem', fontSize: '0.82rem' }}
                    />
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* Historial de sesiones capturadas */}
      <section className="academic-surface-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
          <History size={16} />
          <span>Sesiones registradas del grupo ({sessions.length})</span>
        </div>

        {sessions.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.83rem', color: 'var(--text-secondary)' }}>
            Sin registros de asistencia capturados todavía para este grupo.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {sessions.map((sess) => (
              <div
                key={sess.fecha}
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '6px',
                  padding: '0.65rem 0.85rem',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '0.5rem',
                  fontSize: '0.82rem',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <strong>{sess.fecha}</strong> · Presentes: {sess.stats.presentes} · Retardos:{' '}
                  {sess.stats.retardos} · Ausentes: {sess.stats.ausentes} · Faltas justificadas:{' '}
                  {sess.stats.justificados}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <StatusBadge label={sess.stats.displayLabel} tone="info" />
                  {sess.correctedCount > 0 && (
                    <StatusBadge label={`${sess.correctedCount} corregido(s)`} tone="warning" />
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setFecha(sess.fecha)}
                  >
                    Cargar fecha
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
