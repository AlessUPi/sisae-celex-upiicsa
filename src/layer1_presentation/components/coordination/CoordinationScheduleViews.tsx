// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: E.6 PLANEACIÓN DE HORARIOS Y E.7 DETECCIÓN DE EMPALMES (COORDINACIÓN)
// ============================================================================

import React, { useState } from 'react';
import { AlertTriangle, Calendar, Clock, X } from 'lucide-react';
import {
  MODALITIES,
  VALID_WEEKDAYS,
} from '../../../layer2_business/coordinationRules';
import { academicCatalogReader } from '../../../layer2_business/catalogReadContracts';
import {
  coordinationService,
  type CoordinationGroup,
} from '../../../layer2_business/coordinationService';
import { normalizeWeekdayName } from '../../../layer2_business/teacherPortalRules';
import {
  EmptyState,
  InlineNotice,
  SectionHeader,
  StatusBadge,
} from '../teacher/teacherUi';
import type { CoordinationPortalTab } from './coordinationTabs';

const ScheduleEditDrawer: React.FC<{
  group: CoordinationGroup;
  onClose: () => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ group, onClose, onSuccess, onError }) => {
  const [dias, setDias] = useState<string[]>([...group.dias]);
  const [horaInicio, setHoraInicio] = useState(group.horaInicio || '08:00');
  const [horaFin, setHoraFin] = useState(group.horaFin || '10:00');
  const [salon, setSalon] = useState(group.salon || '');

  const toggleDay = (d: string) => {
    setDias((prev) =>
      prev.includes(d) ? prev.filter((item) => item !== d) : [...prev, d]
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = coordinationService.updateGroupSchedule(group.groupId, {
      dias,
      horaInicio,
      horaFin,
      salon,
    });
    if (!res.ok) {
      onError(res.error);
      return;
    }
    const rem = res.data.remainingConflicts.length;
    onSuccess(
      rem === 0
        ? `Programación de ${group.codigo} actualizada sin empalmes restantes.`
        : `Programación de ${group.codigo} actualizada (${rem} conflicto(s) aún vigente(s) para revisión).`
    );
    onClose();
  };

  return (
    <form
      onSubmit={handleSubmit}
      style={{
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-color-focus)',
        borderRadius: '8px',
        padding: '1.15rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.85rem',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
          Ajustar horario y salón — {group.codigo} ({group.nombre})
        </h3>
        <button
          type="button"
          onClick={onClose}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
          aria-label="Cerrar editor de horario"
        >
          <X size={18} />
        </button>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          gap: '0.75rem',
        }}
      >
        <div>
          <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
            Hora inicio (HH:MM) *
          </label>
          <input
            type="time"
            required
            value={horaInicio}
            onChange={(e) => setHoraInicio(e.target.value)}
            style={{
              width: '100%',
              padding: '0.48rem 0.65rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-alt)',
              color: 'var(--text-main)',
              fontSize: '0.84rem',
            }}
          />
        </div>

        <div>
          <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
            Hora término (HH:MM) *
          </label>
          <input
            type="time"
            required
            value={horaFin}
            onChange={(e) => setHoraFin(e.target.value)}
            style={{
              width: '100%',
              padding: '0.48rem 0.65rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-alt)',
              color: 'var(--text-main)',
              fontSize: '0.84rem',
            }}
          />
        </div>

        <div>
          <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
            Salón o espacio *
          </label>
          <input
            type="text"
            required
            value={salon}
            onChange={(e) => setSalon(e.target.value)}
            style={{
              width: '100%',
              padding: '0.48rem 0.65rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-alt)',
              color: 'var(--text-main)',
              fontSize: '0.84rem',
            }}
          />
        </div>
      </div>

      <div>
        <div style={{ fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.35rem' }}>
          Días de sesión *
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem' }}>
          {VALID_WEEKDAYS.map((day) => (
            <label
              key={day}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.35rem',
                fontSize: '0.82rem',
                padding: '0.3rem 0.6rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-alt)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={dias.includes(day)}
                onChange={() => toggleDay(day)}
              />
              {day}
            </label>
          ))}
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.55rem' }}>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
          Cancelar
        </button>
        <button type="submit" className="btn btn-primary btn-sm">
          Aplicar horario y salón
        </button>
      </div>
    </form>
  );
};

export const CoordinationScheduleView: React.FC<{
  version: number;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ version, onSuccess, onError }) => {
  void version;
  const [teacherId, setTeacherId] = useState('TODOS');
  const [idioma, setIdioma] = useState('TODOS');
  const [modalidad, setModalidad] = useState('TODAS');
  const [salonFilter, setSalonFilter] = useState('');
  const [editingGroup, setEditingGroup] = useState<CoordinationGroup | null>(null);

  const schedRes = coordinationService.getSchedule({
    teacherId,
    idioma,
    modalidad,
    salon: salonFilter,
  });
  const teachersRes = coordinationService.listTeachers();

  if (!schedRes.ok) {
    return <InlineNotice type="error" text={schedRes.error} />;
  }

  const { groups, conflicts } = schedRes.data;
  const conflictIds = new Set(
    conflicts.flatMap((c) => [c.groupA.groupId, c.groupB.groupId])
  );
  const teachers = teachersRes.ok ? teachersRes.data.map((d) => d.teacher) : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Planeación semanal de horarios y salones"
        subtitle="Distribución de lunes a sábado con modificación controlada y propagación automática hacia Docente y Alumno"
        action={<Calendar size={20} color="var(--portal-icon-color)" />}
      />

      {/* Filtros */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
          gap: '0.65rem',
        }}
      >
        <select
          aria-label="Filtrar horario por docente"
          value={teacherId}
          onChange={(e) => setTeacherId(e.target.value)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.84rem',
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
          aria-label="Filtrar horario por idioma"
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

        <select
          aria-label="Filtrar horario por modalidad"
          value={modalidad}
          onChange={(e) => setModalidad(e.target.value)}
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
          {MODALITIES.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>

        <input
          type="text"
          aria-label="Filtrar por salón"
          placeholder="Filtrar salón o aula..."
          value={salonFilter}
          onChange={(e) => setSalonFilter(e.target.value)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.84rem',
          }}
        />
      </div>

      {editingGroup && (
        <ScheduleEditDrawer
          key={editingGroup.groupId}
          group={editingGroup}
          onClose={() => setEditingGroup(null)}
          onSuccess={onSuccess}
          onError={onError}
        />
      )}

      {groups.length === 0 ? (
        <EmptyState
          title="No hay grupos programados con estos filtros"
          description="Ajusta los filtros de docente, idioma, modalidad o salón para revisar la planeación semanal."
        />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '0.85rem',
          }}
        >
          {VALID_WEEKDAYS.map((day) => {
            const normDay = normalizeWeekdayName(day);
            const dayGroups = groups
              .filter((g) => g.dias.some((d) => normalizeWeekdayName(d) === normDay))
              .sort((a, b) => a.horaInicio.localeCompare(b.horaInicio));

            return (
              <div
                key={day}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  padding: '0.85rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.55rem',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    borderBottom: '2px solid var(--border-color)',
                    paddingBottom: '0.4rem',
                  }}
                >
                  <strong style={{ color: 'var(--header-title-color)', fontSize: '0.92rem' }}>{day}</strong>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    {dayGroups.length} grupo(s)
                  </span>
                </div>

                {dayGroups.length === 0 ? (
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', padding: '0.35rem 0' }}>
                    Sin sesiones programadas
                  </div>
                ) : (
                  dayGroups.map((g) => {
                    const hasConflict = conflictIds.has(g.groupId);
                    return (
                      <button
                        key={`${day}-${g.groupId}`}
                        type="button"
                        onClick={() => setEditingGroup(g)}
                        style={{
                          textAlign: 'left',
                          padding: '0.6rem 0.7rem',
                          borderRadius: '6px',
                          border: `1px solid ${hasConflict ? 'var(--color-danger)' : 'var(--border-color)'}`,
                          backgroundColor: 'var(--bg-alt)',
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '3px',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.35rem' }}>
                          <strong style={{ fontSize: '0.82rem', color: 'var(--text-main)' }}>
                            {g.codigo}
                          </strong>
                          {hasConflict && <StatusBadge label="Empalme" tone="danger" />}
                        </div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--header-sub-guinda)', fontWeight: 700 }}>
                          <Clock size={11} style={{ marginRight: '3px', verticalAlign: 'middle' }} />
                          {g.horaInicio} – {g.horaFin}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{g.nombre}</div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>{g.teacherName}</div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>{g.salon}</div>
                      </button>
                    );
                  })
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const CoordinationConflictsView: React.FC<{
  version: number;
  onNavigate: (tab: CoordinationPortalTab) => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ version, onNavigate, onSuccess, onError }) => {
  void version;
  const [editingGroup, setEditingGroup] = useState<CoordinationGroup | null>(null);

  const conflictsRes = coordinationService.getConflicts();
  const groupsRes = coordinationService.listGroups();

  if (!conflictsRes.ok || !groupsRes.ok) {
    return (
      <InlineNotice
        type="error"
        text={!conflictsRes.ok ? conflictsRes.error : groupsRes.ok ? '' : groupsRes.error}
      />
    );
  }

  const conflicts = conflictsRes.data;
  const groupsById = new Map(groupsRes.data.map((g) => [g.groupId, g]));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Detección y resolución de empalmes"
        subtitle="Análisis no destructivo de traslapes simultáneos por docente y por salón (bloques consecutivos sin traslape son válidos)"
        action={
          <StatusBadge
            label={`${conflicts.length} conflicto(s)`}
            tone={conflicts.length > 0 ? 'danger' : 'success'}
          />
        }
      />

      <InlineNotice
        type="info"
        text="El detector nunca altera ni elimina automáticamente los horarios existentes. Cada conflicto se resuelve mediante un cambio autorizado de horario, salón o reasignación docente."
      />

      {editingGroup && (
        <ScheduleEditDrawer
          key={editingGroup.groupId}
          group={editingGroup}
          onClose={() => setEditingGroup(null)}
          onSuccess={onSuccess}
          onError={onError}
        />
      )}

      {conflicts.length === 0 ? (
        <EmptyState
          title="Sin empalmes detectados"
          description="Toda la programación activa actual se encuentra libre de conflictos de docente o salón."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          {conflicts.map((c) => {
            const gA = groupsById.get(c.groupA.groupId);
            const gB = groupsById.get(c.groupB.groupId);
            return (
              <div
                key={c.key}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--color-danger)',
                  borderRadius: '8px',
                  padding: '1.05rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.65rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <AlertTriangle size={18} color="var(--color-danger)" />
                    <StatusBadge
                      label={c.tipo === 'DOCENTE' ? 'DOCENTE' : 'SALÓN'}
                      tone="danger"
                    />
                    <strong style={{ color: 'var(--header-title-color)', fontSize: '0.94rem' }}>
                      {c.dia} · {c.tipo === 'DOCENTE' ? c.teacherName || c.teacherId : c.salon}
                    </strong>
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: '0.65rem',
                  }}
                >
                  <div
                    style={{
                      padding: '0.65rem 0.8rem',
                      borderRadius: '6px',
                      backgroundColor: 'var(--bg-alt)',
                      border: '1px solid var(--border-color)',
                      fontSize: '0.82rem',
                    }}
                  >
                    <strong>Grupo A:</strong> {c.groupA.codigo} — {c.groupA.nombre}
                    <div style={{ color: 'var(--header-sub-guinda)', fontWeight: 700, marginTop: '2px' }}>
                      {c.groupA.horario}
                    </div>
                  </div>
                  <div
                    style={{
                      padding: '0.65rem 0.8rem',
                      borderRadius: '6px',
                      backgroundColor: 'var(--bg-alt)',
                      border: '1px solid var(--border-color)',
                      fontSize: '0.82rem',
                    }}
                  >
                    <strong>Grupo B:</strong> {c.groupB.codigo} — {c.groupB.nombre}
                    <div style={{ color: 'var(--header-sub-guinda)', fontWeight: 700, marginTop: '2px' }}>
                      {c.groupB.horario}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  {gA && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setEditingGroup(gA)}
                    >
                      Cambiar horario/salón ({c.groupA.codigo})
                    </button>
                  )}
                  {gB && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setEditingGroup(gB)}
                    >
                      Cambiar horario/salón ({c.groupB.codigo})
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onNavigate('asignaciones')}
                  >
                    Reasignar docente
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
