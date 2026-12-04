// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: D.3 MIS GRUPOS Y D.4 ALUMNOS INSCRITOS DEL PORTAL DOCENTE
// ============================================================================

import React, { useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Search, Users, X } from 'lucide-react';
import {
  teacherPortalService,
  type TeacherGroup,
  type TeacherGroupStudentRow,
} from '../../../layer2_business/teacherPortalService';
import { formatExactScore } from '../../../layer2_business/gradeService';
import { teacherPortalRepository } from '../../../layer3_data/teacherPortalRepository';
import {
  EmptyState,
  SectionHeader,
  StatusBadge,
  type TeacherPortalTab,
} from './teacherUi';

export const TeacherGroupsView: React.FC<{
  groups: TeacherGroup[];
  selectedGroupId: string;
  onSelectGroup: (groupId: string) => void;
  onNavigateWithGroup: (tab: TeacherPortalTab, groupId: string) => void;
}> = ({ groups, selectedGroupId, onSelectGroup, onNavigateWithGroup }) => {
  const [search, setSearch] = useState('');
  const [languageFilter, setLanguageFilter] = useState('TODOS');
  const [modalityFilter, setModalityFilter] = useState('TODAS');
  const [statusFilter, setStatusFilter] = useState<'TODOS' | 'ACTIVOS' | 'CONCLUIDOS'>('TODOS');

  const languages = useMemo(
    () => [...new Set(groups.map((g) => g.idioma))],
    [groups]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groups.filter((g) => {
      if (languageFilter !== 'TODOS' && g.idioma !== languageFilter) return false;
      if (modalityFilter !== 'TODAS' && g.modalidad !== modalityFilter) return false;
      if (statusFilter === 'ACTIVOS' && !g.activa) return false;
      if (statusFilter === 'CONCLUIDOS' && g.activa) return false;
      if (q) {
        return (
          g.codigo.toLowerCase().includes(q) ||
          g.nombre.toLowerCase().includes(q) ||
          g.salon.toLowerCase().includes(q) ||
          g.idioma.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [groups, search, languageFilter, modalityFilter, statusFilter]);

  const activeDetail =
    filtered.find((g) => g.groupId === selectedGroupId) || filtered[0] || null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <SectionHeader
        title="Mis grupos asignados"
        subtitle="Filtrado estricto mediante identificador interno docente · Incluye grupos activos y fuera de catálogo"
      />

      {/* Filtros */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '0.9rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
          gap: '0.65rem',
        }}
      >
        <div style={{ position: 'relative' }}>
          <Search
            size={15}
            color="var(--text-muted)"
            style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar grupo, nivel o salón..."
            aria-label="Buscar grupos"
            style={{
              width: '100%',
              padding: '0.48rem 0.65rem 0.48rem 2rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-alt)',
              color: 'var(--text-main)',
              fontSize: '0.84rem',
            }}
          />
        </div>
        <select
          aria-label="Filtrar por idioma"
          value={languageFilter}
          onChange={(e) => setLanguageFilter(e.target.value)}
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
          {languages.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
        <select
          aria-label="Filtrar por modalidad"
          value={modalityFilter}
          onChange={(e) => setModalityFilter(e.target.value)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.84rem',
          }}
        >
          <option value="TODAS">Todas las modalidades</option>
          <option value="Regular">Regular</option>
          <option value="Intensivo">Intensivo</option>
          <option value="Sabatino">Sabatino</option>
        </select>
        <select
          aria-label="Filtrar por estado"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'TODOS' | 'ACTIVOS' | 'CONCLUIDOS')}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.84rem',
          }}
        >
          <option value="TODOS">Todos los estados</option>
          <option value="ACTIVOS">Activos</option>
          <option value="CONCLUIDOS">Concluidos / Inactivos</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No se encontraron grupos con los filtros aplicados"
          description="Ajusta la búsqueda o filtros para consultar tus grupos asignados."
        />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            gap: '0.9rem',
          }}
        >
          {filtered.map((g) => {
            const isSelected = activeDetail?.groupId === g.groupId;
            return (
              <div
                key={g.groupId}
                onClick={() => onSelectGroup(g.groupId)}
                style={{
                  cursor: 'pointer',
                  backgroundColor: 'var(--bg-card)',
                  border: isSelected
                    ? '2px solid var(--nav-active-color)'
                    : '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '1rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.55rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <StatusBadge label={`${g.idioma} · ${g.codigo}`} tone="info" />
                  <StatusBadge
                    label={g.activa ? 'Activo' : 'Inactivo'}
                    tone={g.activa ? 'success' : 'neutral'}
                  />
                </div>
                <div style={{ fontWeight: 700, fontSize: '0.98rem', color: 'var(--text-main)' }}>
                  {g.nombre}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  {g.nivel} · {g.modalidad}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  {g.horarioTexto}
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Salón: {g.salon}
                </div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    borderTop: '1px solid var(--border-color)',
                    paddingTop: '0.55rem',
                    marginTop: 'auto',
                    fontSize: '0.8rem',
                    color: 'var(--text-main)',
                  }}
                >
                  <span>
                    Inscritos: <strong>{g.enrollments.length}</strong>
                    {g.cupoMaximo !== null ? ` / Cupo ${g.cupoMaximo}` : ''}
                  </span>
                  {g.catalogMissing && (
                    <StatusBadge label="Fuera de catálogo" tone="warning" />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Detalle del grupo seleccionado */}
      {activeDetail && (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1.25rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.85rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.6rem' }}>
            <div>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--header-sub-oro)' }}>
                DETALLE DEL GRUPO SELECCIONADO
              </div>
              <h3 style={{ margin: '2px 0 0 0', fontSize: '1.15rem', color: 'var(--header-title-color)' }}>
                {activeDetail.codigo} — {activeDetail.nombre}
              </h3>
            </div>
            {activeDetail.catalogMissing && (
              <StatusBadge label="Curso fuera del catálogo vigente" tone="warning" />
            )}
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: '0.75rem',
              backgroundColor: 'var(--bg-alt)',
              padding: '0.85rem',
              borderRadius: '6px',
              fontSize: '0.83rem',
            }}
          >
            <div>
              <strong>Idioma y nivel:</strong> {activeDetail.idioma} · {activeDetail.nivel}
            </div>
            <div>
              <strong>Modalidad:</strong> {activeDetail.modalidad}
            </div>
            <div>
              <strong>Horario:</strong> {activeDetail.horarioTexto}
            </div>
            <div>
              <strong>Salón:</strong> {activeDetail.salon}
            </div>
            <div>
              <strong>Inscritos activos:</strong> {activeDetail.enrollments.length}
              {activeDetail.cupoMaximo !== null ? ` de ${activeDetail.cupoMaximo}` : ' (sin límite de catálogo)'}
            </div>
            <div>
              <strong>Bajas / canceladas:</strong> {activeDetail.canceladas}
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onNavigateWithGroup('alumnos', activeDetail.groupId)}
            >
              <Users size={14} /> Ver alumnos inscritos ({activeDetail.enrollments.length})
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigateWithGroup('asistencias', activeDetail.groupId)}
            >
              <Calendar size={14} /> Control de asistencia
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigateWithGroup('evaluaciones', activeDetail.groupId)}
            >
              <CheckCircle2 size={14} /> Evaluaciones MT / FN
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export const TeacherStudentsView: React.FC<{
  groups: TeacherGroup[];
  selectedGroupId: string;
  onSelectGroup: (groupId: string) => void;
}> = ({ groups, selectedGroupId, onSelectGroup }) => {
  const [search, setSearch] = useState('');
  const [detailRow, setDetailRow] = useState<TeacherGroupStudentRow | null>(null);

  const activeGroup = groups.find((g) => g.groupId === selectedGroupId) || groups[0] || null;
  const studentsRes = activeGroup
    ? teacherPortalService.getGroupStudents(activeGroup.groupId)
    : null;
  const rows = studentsRes && studentsRes.ok ? studentsRes.data : [];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.enrollment.alumnoNombre.toLowerCase().includes(q) ||
        r.enrollment.alumnoBoleta.toLowerCase().includes(q) ||
        r.enrollment.folio.toLowerCase().includes(q)
    );
  }, [rows, search]);

  const studentAttendanceHistory = useMemo(() => {
    if (!detailRow || !activeGroup) return [];
    return teacherPortalRepository
      .getAttendance({ groupId: activeGroup.groupId, enrollmentId: detailRow.enrollment.id })
      .sort((a, b) => b.fecha.localeCompare(a.fecha));
  }, [detailRow, activeGroup]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <SectionHeader
        title="Alumnos inscritos"
        subtitle="Consulta restringida exclusivamente a alumnos de tus grupos asignados"
      />

      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '0.9rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '0.65rem',
        }}
      >
        <select
          aria-label="Seleccionar grupo"
          value={activeGroup?.groupId || ''}
          onChange={(e) => onSelectGroup(e.target.value)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.85rem',
          }}
        >
          {groups.map((g) => (
            <option key={g.groupId} value={g.groupId}>
              {g.codigo} — {g.nombre} ({g.enrollments.length} alumnos)
            </option>
          ))}
        </select>

        <div style={{ position: 'relative' }}>
          <Search
            size={15}
            color="var(--text-muted)"
            style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre, boleta o folio..."
            aria-label="Buscar alumnos"
            style={{
              width: '100%',
              padding: '0.48rem 0.65rem 0.48rem 2rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-alt)',
              color: 'var(--text-main)',
              fontSize: '0.85rem',
            }}
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="Sin alumnos inscritos en esta vista"
          description={
            rows.length === 0
              ? 'Este grupo aún no tiene inscripciones registradas en el entorno demostrativo.'
              : 'No hay alumnos que coincidan con el término de búsqueda.'
          }
        />
      ) : (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            overflowX: 'auto',
          }}
        >
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem', minWidth: '680px' }}>
            <thead>
              <tr
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  borderBottom: '1px solid var(--border-color)',
                  textAlign: 'left',
                  color: 'var(--text-secondary)',
                }}
              >
                <th style={{ padding: '0.7rem 0.85rem' }}>Alumno</th>
                <th style={{ padding: '0.7rem 0.85rem' }}>Identificador</th>
                <th style={{ padding: '0.7rem 0.85rem' }}>Programa / Carrera</th>
                <th style={{ padding: '0.7rem 0.85rem' }}>Estado</th>
                <th style={{ padding: '0.7rem 0.85rem', textAlign: 'center' }}>Asistencia</th>
                <th style={{ padding: '0.7rem 0.85rem', textAlign: 'center' }}>Evaluación</th>
                <th style={{ padding: '0.7rem 0.85rem', textAlign: 'right' }}>Detalle</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                // F.3-OBS-03: Fuente única de verdad compartida (`resolveEnrollmentAttendance`)
                // entre Portal Docente, Portal Coordinador y Portal Administrativo.
                const pct = r.resolvedAttendance.displayLabel;
                return (
                  <tr
                    key={r.enrollment.id}
                    style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-main)' }}
                  >
                    <td style={{ padding: '0.68rem 0.85rem', fontWeight: 700 }}>
                      {r.enrollment.alumnoNombre}
                      <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', fontWeight: 400 }}>
                        {r.enrollment.folio}
                      </div>
                    </td>
                    <td style={{ padding: '0.68rem 0.85rem' }}>{r.enrollment.alumnoBoleta}</td>
                    <td style={{ padding: '0.68rem 0.85rem', color: 'var(--text-secondary)' }}>
                      {r.enrollment.alumnoCarrera}
                    </td>
                    <td style={{ padding: '0.68rem 0.85rem' }}>
                      <StatusBadge
                        label={r.enrollment.estado}
                        tone={r.enrollment.estado === 'ACREDITADO' ? 'success' : 'info'}
                      />
                    </td>
                    <td style={{ padding: '0.68rem 0.85rem', textAlign: 'center', fontWeight: 600 }}>
                      {pct}
                    </td>
                    <td style={{ padding: '0.68rem 0.85rem', textAlign: 'center' }}>
                      {r.legacyOnly ? (
                        <StatusBadge label="Histórico" tone="neutral" />
                      ) : (
                        <div style={{ display: 'inline-flex', gap: '4px', flexWrap: 'wrap', justifyContent: 'center' }}>
                          <StatusBadge
                            label={r.mtPublished ? `MT: ${formatExactScore(r.mtTotal)}` : 'MT: Pend.'}
                            tone={r.mtPublished ? 'success' : 'neutral'}
                          />
                          <StatusBadge
                            label={r.fnPublished ? `FN: ${formatExactScore(r.fnTotal)}` : 'FN: Pend.'}
                            tone={r.fnPublished ? 'success' : 'neutral'}
                          />
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '0.68rem 0.85rem', textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setDetailRow(r)}
                      >
                        Seguimiento
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {detailRow && (
        <div className="modal-overlay" onClick={() => setDetailRow(null)}>
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: '560px',
              width: '94%',
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              padding: '1.5rem',
              color: 'var(--text-main)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
              <div>
                <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--header-sub-oro)' }}>
                  SEGUIMIENTO INDIVIDUAL
                </div>
                <h3 style={{ margin: 0, fontSize: '1.1rem', color: 'var(--header-title-color)' }}>
                  {detailRow.enrollment.alumnoNombre}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailRow(null)}
                aria-label="Cerrar seguimiento"
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
              >
                <X size={18} />
              </button>
            </div>

            <div
              style={{
                backgroundColor: 'var(--bg-alt)',
                borderRadius: '6px',
                padding: '0.8rem',
                fontSize: '0.83rem',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                gap: '0.5rem',
                marginBottom: '1rem',
              }}
            >
              <div><strong>Boleta / ID:</strong> {detailRow.enrollment.alumnoBoleta}</div>
              <div><strong>Folio:</strong> {detailRow.enrollment.folio}</div>
              <div><strong>Estado:</strong> {detailRow.enrollment.estado}</div>
              <div><strong>Fecha inscripción:</strong> {detailRow.enrollment.fechaInscripcion}</div>
              <div><strong>MT:</strong> {detailRow.mtPublished ? formatExactScore(detailRow.mtTotal) : 'Pendiente / Borrador'}</div>
              <div><strong>FN:</strong> {detailRow.fnPublished ? formatExactScore(detailRow.fnTotal) : 'Pendiente / Borrador'}</div>
            </div>

            <div style={{ fontWeight: 700, fontSize: '0.88rem', marginBottom: '0.5rem' }}>
              Historial de asistencia ({detailRow.attendanceStats.sesiones} sesiones registradas)
            </div>
            {studentAttendanceHistory.length === 0 ? (
              <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', margin: 0 }}>
                Sin sesiones registradas en control de asistencia para esta inscripción.
              </p>
            ) : (
              <div style={{ maxHeight: '190px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                {studentAttendanceHistory.map((rec) => (
                  <div
                    key={rec.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: '0.45rem 0.65rem',
                      borderRadius: '6px',
                      backgroundColor: 'var(--bg-alt)',
                      fontSize: '0.82rem',
                    }}
                  >
                    <span>{rec.fecha}</span>
                    <StatusBadge
                      label={rec.estado}
                      tone={rec.estado === 'ASISTENCIA' ? 'success' : rec.estado === 'RETARDO' ? 'warning' : 'danger'}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
