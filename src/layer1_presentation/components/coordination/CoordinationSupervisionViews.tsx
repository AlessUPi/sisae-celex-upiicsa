// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: E.8 ALUMNOS, E.9 ASISTENCIAS Y E.10 EVALUACIONES (SOLO SUPERVISIÓN)
// ============================================================================

import React, { useState } from 'react';
import { CheckCircle2, ClipboardCheck, Users } from 'lucide-react';
import {
  CURRENT_ACADEMIC_PERIOD,
  formatAttendancePercentage,
  LEVELS,
  type EvaluationStatus,
} from '../../../layer2_business/coordinationRules';
import { academicCatalogReader } from '../../../layer2_business/catalogReadContracts';
import { coordinationService } from '../../../layer2_business/coordinationService';
import type { EnrollmentStatus } from '../../../types';
import {
  EmptyState,
  InlineNotice,
  SectionHeader,
  StatusBadge,
  type BadgeTone,
} from '../teacher/teacherUi';

export const CoordinationStudentsView: React.FC<{ version: number }> = ({ version }) => {
  void version;
  const [groupId, setGroupId] = useState('TODOS');
  const [idioma, setIdioma] = useState('TODOS');
  const [nivel, setNivel] = useState('TODOS');
  const [teacherId, setTeacherId] = useState('TODOS');
  const [periodo, setPeriodo] = useState('TODOS');
  const [estado, setEstado] = useState<'TODOS' | EnrollmentStatus>('TODOS');

  const rowsRes = coordinationService.getEnrolledStudents({
    groupId,
    idioma,
    nivel,
    teacherId,
    periodo,
    estado,
  });
  const groupsRes = coordinationService.listGroups();
  const teachersRes = coordinationService.listTeachers();

  if (!rowsRes.ok) {
    return <InlineNotice type="error" text={rowsRes.error} />;
  }

  const rows = rowsRes.data;
  const groups = groupsRes.ok ? groupsRes.data : [];
  const teachers = teachersRes.ok ? teachersRes.data.map((d) => d.teacher) : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Supervisión académica de alumnos inscritos"
        subtitle="Consulta consolidada por grupo, idioma, nivel, docente, periodo y estado (sin operaciones de pagos ni validaciones de ventanilla)"
        action={<Users size={20} color="var(--portal-icon-color)" />}
      />

      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
          gap: '0.65rem',
        }}
      >
        <select
          aria-label="Filtrar alumnos por grupo"
          value={groupId}
          onChange={(e) => setGroupId(e.target.value)}
          style={{
            padding: '0.48rem 0.6rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          <option value="TODOS">Todos los grupos</option>
          {groups.map((g) => (
            <option key={g.groupId} value={g.groupId}>
              {g.codigo} — {g.nombre}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar alumnos por idioma"
          value={idioma}
          onChange={(e) => setIdioma(e.target.value)}
          style={{
            padding: '0.48rem 0.6rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          <option value="TODOS">Todos los idiomas</option>
          {academicCatalogReader.getLanguages().map((l) => (
            <option key={l.id} value={l.nombre}>
              {l.nombre}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar alumnos por nivel"
          value={nivel}
          onChange={(e) => setNivel(e.target.value)}
          style={{
            padding: '0.48rem 0.6rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          <option value="TODOS">Todos los niveles</option>
          {LEVELS.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar alumnos por docente"
          value={teacherId}
          onChange={(e) => setTeacherId(e.target.value)}
          style={{
            padding: '0.48rem 0.6rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          <option value="TODOS">Todos los docentes</option>
          {teachers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.nombreCompleto}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar alumnos por periodo"
          value={periodo}
          onChange={(e) => setPeriodo(e.target.value)}
          style={{
            padding: '0.48rem 0.6rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          <option value="TODOS">Todos los periodos</option>
          <option value={CURRENT_ACADEMIC_PERIOD}>{CURRENT_ACADEMIC_PERIOD}</option>
          <option value="2026-1">2026-1</option>
        </select>

        <select
          aria-label="Filtrar alumnos por estado de inscripción"
          value={estado}
          onChange={(e) => setEstado(e.target.value as 'TODOS' | EnrollmentStatus)}
          style={{
            padding: '0.48rem 0.6rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.82rem',
          }}
        >
          <option value="TODOS">Todos los estados</option>
          <option value="INSCRITO">INSCRITO</option>
          <option value="EN_CURSO">EN_CURSO</option>
          <option value="ACREDITADO">ACREDITADO</option>
          <option value="CANCELADO">CANCELADO</option>
        </select>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="Sin alumnos inscritos bajo los filtros aplicados"
          description="Modifica alguno de los 6 filtros para ampliar la consulta académica."
        />
      ) : (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1rem',
          }}
        >
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                  <th style={{ padding: '0.5rem' }}>Folio</th>
                  <th style={{ padding: '0.5rem' }}>Boleta / ID</th>
                  <th style={{ padding: '0.5rem' }}>Alumno</th>
                  <th style={{ padding: '0.5rem' }}>Grupo</th>
                  <th style={{ padding: '0.5rem' }}>Idioma y nivel</th>
                  <th style={{ padding: '0.5rem' }}>Docente</th>
                  <th style={{ padding: '0.5rem' }}>Periodo</th>
                  <th style={{ padding: '0.5rem' }}>Estado</th>
                  <th style={{ padding: '0.5rem' }}>Asistencia</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.enrollmentId} style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <td style={{ padding: '0.5rem', fontWeight: 700 }}>{r.folio}</td>
                    <td style={{ padding: '0.5rem' }}>{r.alumnoBoleta}</td>
                    <td style={{ padding: '0.5rem' }}>{r.alumnoNombre}</td>
                    <td style={{ padding: '0.5rem', fontWeight: 700 }}>{r.grupoCodigo}</td>
                    <td style={{ padding: '0.5rem' }}>
                      {r.idioma} · {r.nivel}
                    </td>
                    <td style={{ padding: '0.5rem' }}>{r.teacherName}</td>
                    <td style={{ padding: '0.5rem' }}>{r.periodo || 'N/D'}</td>
                    <td style={{ padding: '0.5rem' }}>
                      <StatusBadge
                        label={r.estado}
                        tone={
                          r.estado === 'ACREDITADO'
                            ? 'success'
                            : r.estado === 'CANCELADO'
                            ? 'neutral'
                            : 'info'
                        }
                      />
                    </td>
                    <td style={{ padding: '0.5rem' }}>
                      {r.asistenciaSource === 'SIN_REGISTRO' ? (
                        <StatusBadge label={r.asistenciaDisplay} tone="neutral" />
                      ) : (
                        <span style={{ fontWeight: r.asistenciaSource === 'REGISTRADA' ? 700 : 500 }}>
                          {r.asistenciaDisplay}
                        </span>
                      )}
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
};

export const CoordinationAttendanceSupervisionView: React.FC<{ version: number }> = ({
  version,
}) => {
  void version;
  const [groupId, setGroupId] = useState('TODOS');
  const [idioma, setIdioma] = useState('TODOS');
  const [expandedGroupId, setExpandedGroupId] = useState<string>('');

  const res = coordinationService.getAttendanceSupervision({ groupId, idioma });
  const allGroupsRes = coordinationService.listGroups();

  if (!res.ok) {
    return <InlineNotice type="error" text={res.error} />;
  }

  const { summary, groups, groupsWithoutSessions } = res.data;
  const groupOptions = allGroupsRes.ok ? allGroupsRes.data : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Supervisión de asistencias"
        subtitle="Seguimiento de sesiones capturadas desde el Portal Docente (vista de solo supervisión; la asistencia solo se modifica por el docente)"
        action={<ClipboardCheck size={20} color="var(--portal-icon-color)" />}
      />

      <InlineNotice
        type="info"
        text="Criterio oficial CELEX conservado: asistencia + retardo computan presencia sobre el total de sesiones registradas por alumno."
      />

      {/* Indicadores separados de presencia y cobertura (E-OBS-02) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '0.75rem',
        }}
      >
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '0.9rem 1rem',
          }}
        >
          <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-secondary)' }}>
            Asistencia registrada
          </div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: 'var(--color-info)', marginTop: '2px' }}>
            {summary.asistenciaRegistradaPct !== null
              ? formatAttendancePercentage(summary.asistenciaRegistradaPct)
              : 'Sin datos'}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
            {summary.totalRegistrosValidos} registro(s) válido(s) (asistencias + retardos / total)
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '0.9rem 1rem',
          }}
        >
          <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-secondary)' }}>
            Cobertura de captura
          </div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: 'var(--header-sub-oro)', marginTop: '2px' }}>
            {summary.coberturaCapturaPct !== null
              ? formatAttendancePercentage(summary.coberturaCapturaPct)
              : 'Sin grupos elegibles'}
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
            {summary.gruposConAsistencia}/{summary.gruposElegibles} grupos elegibles con al menos una sesión
          </div>
        </div>
      </div>

      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: '0.65rem',
        }}
      >
        <select
          aria-label="Filtrar asistencias por grupo"
          value={groupId}
          onChange={(e) => setGroupId(e.target.value)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.84rem',
          }}
        >
          <option value="TODOS">Todos los grupos</option>
          {groupOptions.map((g) => (
            <option key={g.groupId} value={g.groupId}>
              {g.codigo} — {g.nombre}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar asistencias por idioma"
          value={idioma}
          onChange={(e) => setIdioma(e.target.value)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.84rem',
          }}
        >
          <option value="TODOS">Todos los idiomas</option>
          {academicCatalogReader.getLanguages().map((l) => (
            <option key={l.id} value={l.nombre}>
              {l.nombre}
            </option>
          ))}
        </select>
      </div>

      {groupsWithoutSessions.length > 0 && (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--color-warning)',
            borderRadius: '8px',
            padding: '0.95rem 1.1rem',
          }}
        >
          <strong style={{ color: 'var(--color-warning)', fontSize: '0.9rem' }}>
            Grupos sin sesiones registradas ({groupsWithoutSessions.length})
          </strong>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', marginTop: '0.5rem' }}>
            {groupsWithoutSessions.map((g) => (
              <StatusBadge
                key={g.groupId}
                label={`${g.codigo} (${g.activeEnrollments.length} alumno(s))`}
                tone="warning"
              />
            ))}
          </div>
        </div>
      )}

      {groups.length === 0 ? (
        <EmptyState
          title="Sin grupos para supervisar"
          description="Ajusta los filtros para consultar registros de asistencia."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          {groups.map((item) => {
            const isExpanded = expandedGroupId === item.group.groupId;
            return (
              <div
                key={item.group.groupId}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '1rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <div>
                    <strong style={{ fontSize: '0.95rem', color: 'var(--header-title-color)' }}>
                      {item.group.codigo} — {item.group.nombre}
                    </strong>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      {item.group.teacherName} · {item.sessions} sesión(es) · Asistencias: {item.asistencias} · Retardos: {item.retardos} · Faltas: {item.faltas}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <StatusBadge
                      label={
                        item.groupPct !== null
                          ? `Grupal: ${formatAttendancePercentage(item.groupPct)}`
                          : 'Sin registro'
                      }
                      tone={item.groupPct !== null ? 'success' : 'neutral'}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() =>
                        setExpandedGroupId(isExpanded ? '' : item.group.groupId)
                      }
                    >
                      {isExpanded ? 'Ocultar alumnos' : `Ver alumnos (${item.students.length})`}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div style={{ marginTop: '0.85rem', overflowX: 'auto' }}>
                    {item.students.length === 0 ? (
                      <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                        Sin alumnos inscritos en este grupo.
                      </div>
                    ) : (
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                            <th style={{ padding: '0.4rem' }}>Boleta / ID</th>
                            <th style={{ padding: '0.4rem' }}>Alumno</th>
                            <th style={{ padding: '0.4rem' }}>Sesiones</th>
                            <th style={{ padding: '0.4rem' }}>Asist.</th>
                            <th style={{ padding: '0.4rem' }}>Ret.</th>
                            <th style={{ padding: '0.4rem' }}>Faltas</th>
                            <th style={{ padding: '0.4rem' }}>% Asistencia</th>
                          </tr>
                        </thead>
                        <tbody>
                          {item.students.map((st) => (
                            <tr key={st.enrollmentId} style={{ borderBottom: '1px solid var(--border-color)' }}>
                              <td style={{ padding: '0.4rem' }}>{st.alumnoBoleta}</td>
                              <td style={{ padding: '0.4rem' }}>{st.alumnoNombre}</td>
                              <td style={{ padding: '0.4rem' }}>{st.stats.sesiones}</td>
                              <td style={{ padding: '0.4rem' }}>{st.stats.asistencias}</td>
                              <td style={{ padding: '0.4rem' }}>{st.stats.retardos}</td>
                              <td style={{ padding: '0.4rem' }}>{st.stats.faltas}</td>
                              <td style={{ padding: '0.4rem', fontWeight: 700 }}>
                                {st.attendance.source === 'SIN_REGISTRO' ? (
                                  <StatusBadge label={st.attendance.displayLabel} tone="neutral" />
                                ) : (
                                  st.attendance.displayLabel
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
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

const EVAL_STATUS_TONE: Record<EvaluationStatus, BadgeTone> = {
  PENDIENTE: 'neutral',
  BORRADOR: 'warning',
  PARCIAL: 'info',
  COMPLETA: 'success',
  HISTORICA: 'neutral',
};

export const CoordinationEvaluationsSupervisionView: React.FC<{ version: number }> = ({
  version,
}) => {
  void version;
  const [groupId, setGroupId] = useState('TODOS');
  const [idioma, setIdioma] = useState('TODOS');
  const [status, setStatus] = useState<'TODOS' | EvaluationStatus>('TODOS');

  const res = coordinationService.getEvaluationSupervision({ groupId, idioma, status });
  const allGroupsRes = coordinationService.listGroups();

  if (!res.ok) {
    return <InlineNotice type="error" text={res.error} />;
  }

  const data = res.data;
  const groupOptions = allGroupsRes.ok ? allGroupsRes.data : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Supervisión de evaluaciones MT / FN"
        subtitle={`Esquema oficial ${data.schemaId} v${data.schemaVersion} · Final = (MT + FN) / 2 · Mínimo aprobatorio: ${data.passingScore}`}
        action={<CheckCircle2 size={20} color="var(--portal-icon-color)" />}
      />

      <InlineNotice
        type="info"
        text="Supervisión de solo lectura: la coordinación no modifica ni desbloquea calificaciones publicadas por los docentes."
      />

      <InlineNotice type="warning" text={data.historicalNotice} />

      {/* Leyenda oficial del esquema CELEX_EVAL_2026_V1 */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '0.95rem 1.1rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
          gap: '0.75rem',
          fontSize: '0.8rem',
        }}
      >
        <div>
          <strong style={{ color: 'var(--header-title-color)' }}>Bloque MT (50%):</strong>{' '}
          {data.schema.mtCriteria.map((c) => `${c.label} (${c.maxPoints})`).join(' · ')}
        </div>
        <div>
          <strong style={{ color: 'var(--header-title-color)' }}>Bloque FN (50%):</strong>{' '}
          {data.schema.fnCriteria.map((c) => `${c.label} (${c.maxPoints})`).join(' · ')}
        </div>
      </div>

      {/* Totales por estado */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
        {(['COMPLETA', 'PARCIAL', 'BORRADOR', 'PENDIENTE', 'HISTORICA'] as EvaluationStatus[]).map(
          (st) => (
            <StatusBadge
              key={st}
              label={`${st}: ${data.totals[st]}`}
              tone={EVAL_STATUS_TONE[st]}
            />
          )
        )}
      </div>

      {/* Filtros */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
          gap: '0.65rem',
        }}
      >
        <select
          aria-label="Filtrar evaluaciones por grupo"
          value={groupId}
          onChange={(e) => setGroupId(e.target.value)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.83rem',
          }}
        >
          <option value="TODOS">Todos los grupos</option>
          {groupOptions.map((g) => (
            <option key={g.groupId} value={g.groupId}>
              {g.codigo} — {g.nombre}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar evaluaciones por idioma"
          value={idioma}
          onChange={(e) => setIdioma(e.target.value)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.83rem',
          }}
        >
          <option value="TODOS">Todos los idiomas</option>
          {academicCatalogReader.getLanguages().map((l) => (
            <option key={l.id} value={l.nombre}>
              {l.nombre}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar evaluaciones por estado"
          value={status}
          onChange={(e) => setStatus(e.target.value as 'TODOS' | EvaluationStatus)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.83rem',
          }}
        >
          <option value="TODOS">Todos los estados</option>
          <option value="COMPLETA">COMPLETA</option>
          <option value="PARCIAL">PARCIAL</option>
          <option value="BORRADOR">BORRADOR</option>
          <option value="PENDIENTE">PENDIENTE</option>
          <option value="HISTORICA">HISTORICA</option>
        </select>
      </div>

      {data.groups.length === 0 ? (
        <EmptyState
          title="No hay evaluaciones que coincidan con el filtro"
          description="Selecciona otro grupo, idioma o estado de evaluación."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          {data.groups.map((grp) => (
            <div
              key={grp.group.groupId}
              style={{
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '1rem',
              }}
            >
              <div style={{ marginBottom: '0.65rem' }}>
                <strong style={{ color: 'var(--header-title-color)', fontSize: '0.95rem' }}>
                  {grp.group.codigo} — {grp.group.nombre}
                </strong>
                <div style={{ fontSize: '0.77rem', color: 'var(--text-secondary)' }}>
                  Docente: {grp.group.teacherName}
                </div>
              </div>

              {grp.students.length === 0 ? (
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  Sin registros de alumnos para este filtro en el grupo.
                </div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                        <th style={{ padding: '0.45rem' }}>Alumno</th>
                        <th style={{ padding: '0.45rem' }}>Boleta</th>
                        <th style={{ padding: '0.45rem' }}>MT (100)</th>
                        <th style={{ padding: '0.45rem' }}>FN (100)</th>
                        <th style={{ padding: '0.45rem' }}>Final</th>
                        <th style={{ padding: '0.45rem' }}>Esquema / Criterio</th>
                        <th style={{ padding: '0.45rem' }}>Resultado</th>
                        <th style={{ padding: '0.45rem' }}>Estado evaluación</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grp.students.map((st) => {
                        const resultLabel =
                          st.accredited === null
                            ? 'En seguimiento'
                            : st.accredited
                            ? 'Acreditado'
                            : 'No acreditado';
                        const badgeTone: BadgeTone =
                          st.status === 'COMPLETA' && st.accredited === false
                            ? 'danger'
                            : EVAL_STATUS_TONE[st.status];

                        return (
                          <tr key={st.enrollmentId} style={{ borderBottom: '1px solid var(--border-color)' }}>
                            <td style={{ padding: '0.45rem', fontWeight: 600 }}>{st.alumnoNombre}</td>
                            <td style={{ padding: '0.45rem' }}>{st.alumnoBoleta}</td>
                            <td style={{ padding: '0.45rem' }}>
                              {st.mtTotal !== null ? st.mtTotal : 'Pendiente'}
                              {st.mtPublished ? ' ✓' : ''}
                            </td>
                            <td style={{ padding: '0.45rem' }}>
                              {st.fnTotal !== null ? st.fnTotal : 'Pendiente'}
                              {st.fnPublished ? ' ✓' : ''}
                            </td>
                            <td style={{ padding: '0.45rem', fontWeight: 700 }}>{st.finalScoreText}</td>
                            <td style={{ padding: '0.45rem' }}>
                              <StatusBadge
                                label={st.isHistorical ? 'Histórica (criterio anterior)' : `Vigente (${data.schemaId})`}
                                tone={st.isHistorical ? 'warning' : 'info'}
                              />
                            </td>
                            <td style={{ padding: '0.45rem' }}>
                              <StatusBadge
                                label={resultLabel}
                                tone={
                                  st.accredited === null
                                    ? 'neutral'
                                    : st.accredited
                                    ? 'success'
                                    : 'danger'
                                }
                              />
                            </td>
                            <td style={{ padding: '0.45rem' }}>
                              <StatusBadge label={st.status} tone={badgeTone} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
