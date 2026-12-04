// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: E.5 ASIGNACIÓN Y REASIGNACIÓN DE DOCENTES (PORTAL DE COORDINACIÓN)
// ============================================================================

import React, { useState } from 'react';
import { UserCheck } from 'lucide-react';
import type { ScheduleConflict } from '../../../layer2_business/coordinationRules';
import {
  coordinationService,
  type CoordinationGroup,
} from '../../../layer2_business/coordinationService';
import type { LanguageCategory } from '../../../types';
import {
  ConfirmModal,
  EmptyState,
  InlineNotice,
  SectionHeader,
  StatusBadge,
} from '../teacher/teacherUi';

export const CoordinationAssignmentsView: React.FC<{
  version: number;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ version, onSuccess, onError }) => {
  void version;
  const [selectedTeachers, setSelectedTeachers] = useState<Record<string, string>>({});
  const [conflictDetails, setConflictDetails] = useState<ScheduleConflict[]>([]);
  const [confirmAssign, setConfirmAssign] = useState<{
    group: CoordinationGroup;
    teacherId: string;
    teacherName: string;
  } | null>(null);

  const groupsRes = coordinationService.listGroups();
  const teachersRes = coordinationService.listTeachers({ estado: 'ACTIVO' });

  if (!groupsRes.ok || !teachersRes.ok) {
    return (
      <InlineNotice
        type="error"
        text={!groupsRes.ok ? groupsRes.error : teachersRes.ok ? '' : teachersRes.error}
      />
    );
  }

  const activeGroups = groupsRes.data.filter((g) => g.activa);
  const activeTeachers = teachersRes.data.map((d) => d.teacher);

  const handleRequestAssign = (group: CoordinationGroup) => {
    const chosenId = selectedTeachers[group.groupId] ?? group.teacherId;
    if (!chosenId) {
      onError('Selecciona un docente activo compatible antes de asignar.');
      return;
    }
    const tObj = activeTeachers.find((t) => t.id === chosenId);
    setConfirmAssign({
      group,
      teacherId: chosenId,
      teacherName: tObj ? tObj.nombreCompleto : chosenId,
    });
  };

  const handleConfirmAssign = () => {
    if (!confirmAssign) return;
    const { group, teacherId } = confirmAssign;
    setConfirmAssign(null);
    const res = coordinationService.assignTeacher(group.groupId, teacherId);
    if (!res.ok) {
      setConflictDetails(res.conflicts || []);
      onError(res.error);
      return;
    }
    setConflictDetails([]);
    onSuccess(
      `Docente ${res.data.teacherName} asignado al grupo ${res.data.codigo}. La asignación se reflejará en el Portal Docente y alumnos activos.`
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Asignación y reasignación de docentes"
        subtitle="Vinculación mediante identificadores estables verificando estado activo, compatibilidad de idioma y empalmes horarios"
        action={<UserCheck size={20} color="var(--portal-icon-color)" />}
      />

      <InlineNotice
        type="info"
        text="Toda reasignación preserva las asistencias, evaluaciones publicadas/borradores e inscripciones acreditadas previas."
      />

      {conflictDetails.length > 0 && (
        <div
          role="alert"
          style={{
            backgroundColor: 'var(--color-danger-bg)',
            border: '1px solid var(--color-danger)',
            borderRadius: '8px',
            padding: '0.9rem 1.1rem',
          }}
        >
          <strong style={{ color: 'var(--color-danger)', fontSize: '0.88rem' }}>
            Empalmes detectados que bloquearon la asignación:
          </strong>
          <ul style={{ margin: '0.45rem 0 0 1.2rem', fontSize: '0.82rem', color: 'var(--text-main)' }}>
            {conflictDetails.map((c) => (
              <li key={c.key}>
                {c.dia}: {c.groupA.codigo} ({c.groupA.horario}) vs {c.groupB.codigo} ({c.groupB.horario})
              </li>
            ))}
          </ul>
        </div>
      )}

      {activeGroups.length === 0 ? (
        <EmptyState
          title="No hay grupos vigentes disponibles"
          description="Crea o activa un grupo para poder asignarle un docente titular."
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
                  <th style={{ padding: '0.55rem' }}>Grupo</th>
                  <th style={{ padding: '0.55rem' }}>Idioma y horario</th>
                  <th style={{ padding: '0.55rem' }}>Docente actual</th>
                  <th style={{ padding: '0.55rem' }}>Nuevo docente compatible</th>
                  <th style={{ padding: '0.55rem' }}>Acción</th>
                </tr>
              </thead>
              <tbody>
                {activeGroups.map((g) => {
                  const compatibleTeachers = activeTeachers.filter((t) =>
                    t.idiomas.includes(g.idioma as LanguageCategory)
                  );
                  const currentChoice = selectedTeachers[g.groupId] ?? g.teacherId;

                  return (
                    <tr key={g.groupId} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.55rem' }}>
                        <div style={{ fontWeight: 700 }}>{g.codigo}</div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>{g.nombre}</div>
                        {g.catalogMissing && (
                          <StatusBadge label="Fuera de catálogo" tone="warning" />
                        )}
                      </td>
                      <td style={{ padding: '0.55rem' }}>
                        <div>{g.idioma}</div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                          {g.horarioTexto} · {g.salon}
                        </div>
                      </td>
                      <td style={{ padding: '0.55rem' }}>
                        <div style={{ fontWeight: 600 }}>{g.teacherName}</div>
                        {!g.teacherId || !g.teacherActive ? (
                          <StatusBadge
                            label={!g.teacherId ? 'Sin docente' : 'Docente inactivo'}
                            tone="warning"
                          />
                        ) : (
                          <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                            {g.teacherId}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '0.55rem' }}>
                        <select
                          aria-label={`Docente para ${g.codigo}`}
                          value={currentChoice}
                          onChange={(e) =>
                            setSelectedTeachers((prev) => ({
                              ...prev,
                              [g.groupId]: e.target.value,
                            }))
                          }
                          style={{
                            width: '100%',
                            minWidth: '170px',
                            padding: '0.45rem 0.6rem',
                            borderRadius: '6px',
                            border: '1px solid var(--border-color)',
                            backgroundColor: 'var(--bg-alt)',
                            color: 'var(--text-main)',
                            fontSize: '0.82rem',
                          }}
                        >
                          <option value="">Selecciona docente...</option>
                          {compatibleTeachers.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.nombreCompleto} ({t.id})
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ padding: '0.55rem' }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => handleRequestAssign(g)}
                        >
                          {g.teacherId ? 'Reasignar' : 'Asignar'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={confirmAssign !== null}
        title={confirmAssign?.group.teacherId ? 'Confirmar reasignación docente' : 'Confirmar asignación docente'}
        message={
          confirmAssign
            ? `¿Confirmas asignar a ${confirmAssign.teacherName} como docente titular de ${confirmAssign.group.codigo} (${confirmAssign.group.nombre})? Se notificará al docente y alumnos activos conservando los registros históricos.`
            : ''
        }
        confirmLabel="Confirmar asignación"
        onConfirm={handleConfirmAssign}
        onCancel={() => setConfirmAssign(null)}
      />
    </div>
  );
};
