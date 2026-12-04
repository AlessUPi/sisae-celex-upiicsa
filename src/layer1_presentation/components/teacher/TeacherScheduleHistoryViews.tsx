// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: D.9 HORARIOS Y D.10 HISTORIAL ACADÉMICO DE GRUPOS
// ============================================================================

import React, { useMemo, useState } from 'react';
import { AlertTriangle, Clock } from 'lucide-react';
import { formatExactScore } from '../../../layer2_business/gradeService';
import { normalizeWeekdayName } from '../../../layer2_business/teacherPortalRules';
import type {
  ScheduleOverlapWarning,
  TeacherGroup,
  TeacherHistoryGroupSummary,
} from '../../../layer2_business/teacherPortalService';
import { EmptyState, SectionHeader, StatusBadge } from './teacherUi';

const WEEK_DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

export const TeacherScheduleView: React.FC<{
  groups: TeacherGroup[];
  overlaps: ScheduleOverlapWarning[];
}> = ({ groups, overlaps }) => {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <SectionHeader
        title="Mis horarios semanales"
        subtitle="Distribución de grupos activos por día, hora y salón en CELEX UPIICSA"
      />

      {overlaps.length > 0 && (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--color-warning)',
            borderLeft: '4px solid var(--color-warning)',
            borderRadius: '8px',
            padding: '0.9rem 1rem',
            fontSize: '0.83rem',
            color: 'var(--text-main)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, color: 'var(--color-warning)', marginBottom: '0.35rem' }}>
            <AlertTriangle size={16} />
            <span>Empalme de horario detectado en la programación vigente</span>
          </div>
          {overlaps.map((ov, i) => (
            <div key={i} style={{ color: 'var(--text-secondary)', marginTop: '2px' }}>
              • <strong>{ov.dia}:</strong> {ov.groupA} ({ov.horarioA}) coincide con {ov.groupB} ({ov.horarioB}).
            </div>
          ))}
        </div>
      )}

      {groups.length === 0 ? (
        <EmptyState
          title="Sin horarios activos asignados"
          description="No existen grupos activos asignados a tu cuenta docente."
        />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))',
            gap: '0.85rem',
          }}
        >
          {WEEK_DAYS.map((day) => {
            const normDay = normalizeWeekdayName(day);
            const sessions = groups
              .filter((g) => g.dias.some((d) => normalizeWeekdayName(d) === normDay))
              .sort((a, b) => a.horaInicio.localeCompare(b.horaInicio));

            return (
              <div
                key={day}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '0.95rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.6rem',
                }}
              >
                <div
                  style={{
                    fontWeight: 800,
                    fontSize: '0.9rem',
                    color: 'var(--header-title-color)',
                    borderBottom: '1px solid var(--border-color)',
                    paddingBottom: '0.45rem',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <span>{day}</span>
                  <StatusBadge label={`${sessions.length}`} tone={sessions.length > 0 ? 'info' : 'neutral'} />
                </div>

                {sessions.length === 0 ? (
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', padding: '0.5rem 0' }}>
                    Sin clases asignadas
                  </div>
                ) : (
                  sessions.map((s) => (
                    <div
                      key={`${day}-${s.groupId}`}
                      style={{
                        backgroundColor: 'var(--bg-alt)',
                        border: '1px solid var(--border-color)',
                        borderRadius: '6px',
                        padding: '0.65rem',
                        fontSize: '0.8rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '3px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 700, color: 'var(--header-sub-guinda)' }}>
                        <Clock size={12} /> {s.horaInicio} - {s.horaFin}
                      </div>
                      <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>
                        {s.codigo} · {s.idioma}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{s.nombre}</div>
                      <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                        {s.salon} · {s.enrollments.length} alumno(s)
                      </div>
                    </div>
                  ))
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const TeacherHistoryView: React.FC<{
  summaries: TeacherHistoryGroupSummary[];
}> = ({ summaries }) => {
  const [filter, setFilter] = useState<'TODOS' | 'VIGENTE' | 'CONCLUIDO'>('TODOS');

  const filtered = useMemo(() => {
    if (filter === 'TODOS') return summaries;
    return summaries.filter((s) => s.statusLabel === filter);
  }, [summaries, filter]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <SectionHeader
        title="Historial académico de grupos"
        subtitle="Indicadores calculados exclusivamente a partir de evaluaciones publicadas reales"
        action={
          <select
            aria-label="Filtrar historial por estado"
            value={filter}
            onChange={(e) => setFilter(e.target.value as 'TODOS' | 'VIGENTE' | 'CONCLUIDO')}
            style={{
              padding: '0.45rem 0.65rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              fontSize: '0.84rem',
            }}
          >
            <option value="TODOS">Todos los grupos</option>
            <option value="VIGENTE">Vigentes</option>
            <option value="CONCLUIDO">Concluidos</option>
          </select>
        }
      />

      {filtered.length === 0 ? (
        <EmptyState
          title="Sin grupos para mostrar"
          description="No existen grupos en el filtro seleccionado."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {filtered.map((item) => (
            <div
              key={item.group.groupId}
              style={{
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '1.15rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.85rem',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div>
                  <div style={{ fontWeight: 800, fontSize: '1.02rem', color: 'var(--header-title-color)' }}>
                    {item.group.codigo} — {item.group.nombre}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                    {item.group.idioma} · {item.group.nivel} · {item.group.horarioTexto}
                  </div>
                </div>
                <StatusBadge
                  label={item.statusLabel === 'CONCLUIDO' ? 'Concluido' : 'Vigente'}
                  tone={item.statusLabel === 'CONCLUIDO' ? 'success' : 'info'}
                />
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                  gap: '0.6rem',
                  backgroundColor: 'var(--bg-alt)',
                  padding: '0.75rem',
                  borderRadius: '6px',
                  fontSize: '0.82rem',
                }}
              >
                <div>Inscritos: <strong>{item.totalStudents}</strong></div>
                <div>Acreditados: <strong style={{ color: 'var(--color-success)' }}>{item.accreditedCount}</strong></div>
                <div>No acreditados: <strong style={{ color: 'var(--ipn-guinda)' }}>{item.notAccreditedCount}</strong></div>
                <div>Pendientes de cierre: <strong>{item.pendingCount}</strong></div>
                <div>
                  Promedio publicado:{' '}
                  <strong>
                    {item.publishedAverage !== null ? formatExactScore(item.publishedAverage) : 'Sin resultados publicados'}
                  </strong>
                </div>
              </div>

              {item.studentResults.length === 0 ? (
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Sin resultados publicados (el grupo no registra alumnos inscritos).
                </div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', minWidth: '520px' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-secondary)', textAlign: 'left' }}>
                        <th style={{ padding: '0.45rem 0.6rem' }}>Alumno</th>
                        <th style={{ padding: '0.45rem 0.6rem' }}>Boleta</th>
                        <th style={{ padding: '0.45rem 0.6rem', textAlign: 'center' }}>MT</th>
                        <th style={{ padding: '0.45rem 0.6rem', textAlign: 'center' }}>FN</th>
                        <th style={{ padding: '0.45rem 0.6rem', textAlign: 'right' }}>Resultado final</th>
                      </tr>
                    </thead>
                    <tbody>
                      {item.studentResults.map((sr) => (
                        <tr key={sr.enrollment.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                          <td style={{ padding: '0.45rem 0.6rem', fontWeight: 600 }}>{sr.enrollment.alumnoNombre}</td>
                          <td style={{ padding: '0.45rem 0.6rem', color: 'var(--text-secondary)' }}>{sr.enrollment.alumnoBoleta}</td>
                          <td style={{ padding: '0.45rem 0.6rem', textAlign: 'center' }}>
                            {sr.mtPublished ? 'Publicada' : 'Pendiente'}
                          </td>
                          <td style={{ padding: '0.45rem 0.6rem', textAlign: 'center' }}>
                            {sr.fnPublished ? 'Publicada' : 'Pendiente'}
                          </td>
                          <td style={{ padding: '0.45rem 0.6rem', textAlign: 'right' }}>
                            {sr.finalScore !== null ? (
                              <StatusBadge
                                label={`${sr.finalScoreText}/100 · ${sr.accredited ? 'Acreditado' : 'No acreditado'}`}
                                tone={sr.accredited ? 'success' : 'danger'}
                              />
                            ) : (
                              <span style={{ color: 'var(--text-muted)' }}>Sin resultado final</span>
                            )}
                          </td>
                        </tr>
                      ))}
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
