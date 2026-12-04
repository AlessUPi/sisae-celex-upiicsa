// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: D.5 CONTROL DE ASISTENCIA DEL PORTAL DOCENTE
// ============================================================================

import React, { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { findLatestValidClassDate } from '../../../layer2_business/teacherPortalRules';
import {
  teacherPortalService,
  type TeacherGroup,
} from '../../../layer2_business/teacherPortalService';
import type { AttendanceStatus } from '../../../types';
import { EmptyState, SectionHeader, StatusBadge } from './teacherUi';

export const TeacherAttendanceView: React.FC<{
  groups: TeacherGroup[];
  selectedGroupId: string;
  onSelectGroup: (groupId: string) => void;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}> = ({ groups, selectedGroupId, onSelectGroup, onSaved, onError }) => {
  const activeGroup = groups.find((g) => g.groupId === selectedGroupId) || groups[0] || null;
  const [fecha, setFecha] = useState<string>(() =>
    findLatestValidClassDate(new Date(), activeGroup?.dias || [])
  );
  const [statuses, setStatuses] = useState<Record<string, AttendanceStatus | undefined>>({});

  useEffect(() => {
    if (!activeGroup) return;
    setFecha(findLatestValidClassDate(new Date(), activeGroup.dias));
  }, [activeGroup?.groupId]);

  const attRes = activeGroup ? teacherPortalService.getAttendance(activeGroup.groupId, fecha) : null;
  const histRes = activeGroup ? teacherPortalService.getAttendanceHistory(activeGroup.groupId) : null;
  const statsByEnrollment = attRes && attRes.ok ? attRes.data.statsByEnrollment : {};
  const historySessions = histRes && histRes.ok ? histRes.data : [];

  useEffect(() => {
    if (!activeGroup || !attRes || !attRes.ok) {
      setStatuses({});
      return;
    }
    const existing = attRes.data.recordsByEnrollment;
    const next: Record<string, AttendanceStatus | undefined> = {};
    for (const enr of activeGroup.enrollments) {
      next[enr.id] = existing[enr.id];
    }
    setStatuses(next);
  }, [activeGroup?.groupId, fecha]);

  const handleMarkAllPresent = () => {
    if (!activeGroup) return;
    const next: Record<string, AttendanceStatus> = {};
    for (const enr of activeGroup.enrollments) {
      next[enr.id] = 'ASISTENCIA';
    }
    setStatuses(next);
  };

  const handleSave = () => {
    if (!activeGroup) return;
    const missing = activeGroup.enrollments.find((enr) => !statuses[enr.id]);
    if (missing) {
      onError(`Selecciona el estado de asistencia para ${missing.alumnoNombre} antes de guardar.`);
      return;
    }

    const entries = activeGroup.enrollments.map((enr) => ({
      enrollmentId: enr.id,
      estado: statuses[enr.id] as AttendanceStatus,
    }));

    const res = teacherPortalService.saveAttendance(activeGroup.groupId, fecha, entries);
    if (!res.ok) {
      onError(res.error);
      return;
    }
    const summaryText =
      res.data.updated > 0 && res.data.created === 0
        ? `Registro de asistencia actualizado (${fecha}): ${res.data.updated} alumno(s) sin duplicados.`
        : `Asistencia guardada (${fecha}): ${res.data.created} nuevo(s), ${res.data.updated} actualizado(s).`;
    onSaved(summaryText);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <SectionHeader
        title="Control de asistencia"
        subtitle="Registro por grupo y fecha válida de clase · Prevención automática de duplicados"
      />

      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '0.95rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '0.75rem',
          alignItems: 'end',
        }}
      >
        <div>
          <label
            htmlFor="att-group-select"
            style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}
          >
            Grupo asignado
          </label>
          <select
            id="att-group-select"
            value={activeGroup?.groupId || ''}
            onChange={(e) => onSelectGroup(e.target.value)}
            style={{
              width: '100%',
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
                {g.codigo} — {g.nombre}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="att-date-input"
            style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}
          >
            Fecha de sesión ({activeGroup?.dias.join(', ') || 'Todas las fechas'})
          </label>
          <input
            id="att-date-input"
            type="date"
            value={fecha}
            onChange={(e) => setFecha(e.target.value)}
            style={{
              width: '100%',
              padding: '0.44rem 0.65rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-alt)',
              color: 'var(--text-main)',
              fontSize: '0.85rem',
            }}
          />
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleMarkAllPresent}
            disabled={!activeGroup || activeGroup.enrollments.length === 0}
          >
            <Check size={14} /> Marcar todos asistencia
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleSave}
            disabled={!activeGroup || activeGroup.enrollments.length === 0}
          >
            Guardar asistencia
          </button>
        </div>
      </div>

      {!activeGroup || activeGroup.enrollments.length === 0 ? (
        <EmptyState
          title="Sin alumnos inscritos en este grupo"
          description="Selecciona otro grupo con alumnos inscritos para registrar asistencia."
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
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem', minWidth: '640px' }}>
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
                <th style={{ padding: '0.7rem 0.85rem' }}>Boleta / ID</th>
                <th style={{ padding: '0.7rem 0.85rem', textAlign: 'center' }}>Asistencia</th>
                <th style={{ padding: '0.7rem 0.85rem', textAlign: 'center' }}>Retardo</th>
                <th style={{ padding: '0.7rem 0.85rem', textAlign: 'center' }}>Falta</th>
                <th style={{ padding: '0.7rem 0.85rem', textAlign: 'right' }}>% acumulado</th>
              </tr>
            </thead>
            <tbody>
              {activeGroup.enrollments.map((enr) => {
                const st = statsByEnrollment[enr.id];
                const pctText =
                  st && st.porcentaje !== null
                    ? `${Math.round(st.porcentaje * 10) / 10}% (${st.sesiones})`
                    : 'Sin sesiones';

                return (
                  <tr key={enr.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <td style={{ padding: '0.68rem 0.85rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      {enr.alumnoNombre}
                    </td>
                    <td style={{ padding: '0.68rem 0.85rem', color: 'var(--text-secondary)' }}>
                      {enr.alumnoBoleta}
                    </td>
                    {(['ASISTENCIA', 'RETARDO', 'FALTA'] as AttendanceStatus[]).map((opt) => (
                      <td key={opt} style={{ padding: '0.68rem 0.85rem', textAlign: 'center' }}>
                        <label style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <input
                            type="radio"
                            name={`att-${enr.id}`}
                            checked={statuses[enr.id] === opt}
                            onChange={() =>
                              setStatuses((prev) => ({ ...prev, [enr.id]: opt }))
                            }
                          />
                          <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                            {opt === 'ASISTENCIA' ? 'A' : opt === 'RETARDO' ? 'R' : 'F'}
                          </span>
                        </label>
                      </td>
                    ))}
                    <td style={{ padding: '0.68rem 0.85rem', textAlign: 'right', fontWeight: 600 }}>
                      {pctText}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Historial de sesiones registradas */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1.15rem',
        }}
      >
        <h3 style={{ margin: '0 0 0.75rem 0', fontSize: '1rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
          Sesiones registradas del grupo
        </h3>
        {historySessions.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            No hay sesiones guardadas para este grupo todavía.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
            {historySessions.map((sess) => (
              <div
                key={sess.fecha}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '0.5rem',
                  padding: '0.6rem 0.8rem',
                  borderRadius: '6px',
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  fontSize: '0.83rem',
                }}
              >
                <div>
                  <strong>{sess.fecha}</strong> · Asistencias: {sess.stats.asistencias} · Retardos: {sess.stats.retardos} · Faltas: {sess.stats.faltas}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <StatusBadge
                    label={
                      sess.stats.porcentaje !== null
                        ? `${Math.round(sess.stats.porcentaje * 10) / 10}% asistencia`
                        : '—'
                    }
                    tone="info"
                  />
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
      </div>
    </div>
  );
};
