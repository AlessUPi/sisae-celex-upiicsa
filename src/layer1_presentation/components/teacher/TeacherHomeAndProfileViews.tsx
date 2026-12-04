// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: D.1 INICIO Y D.2 MI PERFIL DEL PORTAL DOCENTE
// ============================================================================

import React, { useEffect, useState } from 'react';
import { Bell, Calendar, CheckCircle2, Clock, Users } from 'lucide-react';
import {
  teacherPortalService,
  type TeacherDashboardData,
} from '../../../layer2_business/teacherPortalService';
import type { Teacher } from '../../../types';
import {
  EmptyState,
  SectionHeader,
  StatCard,
  StatusBadge,
  type TeacherPortalTab,
} from './teacherUi';

export const TeacherHomeView: React.FC<{
  data: TeacherDashboardData;
  unreadNotifications: number;
  onNavigate: (tab: TeacherPortalTab, groupId?: string) => void;
}> = ({ data, unreadNotifications, onNavigate }) => {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.35rem' }}>
      <SectionHeader
        title={`Bienvenido(a), ${data.teacher.nombreCompleto}`}
        subtitle={`${data.teacher.especialidad} · Gestión académica en modo demostrativo aislado`}
        action={
          <StatusBadge label={`ID docente: ${data.teacher.id}`} tone="info" />
        }
      />

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
          gap: '0.9rem',
        }}
      >
        <StatCard
          label="Grupos asignados"
          value={data.activeGroupsCount}
          hint={`${data.totalGroupsCount} en total (incluye huérfanos o históricos)`}
          tone="guinda"
        />
        <StatCard
          label="Alumnos inscritos"
          value={data.enrolledStudentsCount}
          hint="Estudiantes únicos en tus grupos"
          tone="info"
        />
        <StatCard
          label="Evaluaciones pendientes"
          value={data.pendingEvaluationsCount}
          hint={`${data.draftsInProgressCount} borrador(es) en progreso`}
          tone="oro"
        />
        <StatCard
          label="Evaluaciones publicadas"
          value={data.publishedEvaluationsCount}
          hint="Bloques MT y FN liberados al alumno"
          tone="success"
        />
      </div>

      {/* Accesos rápidos */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1.15rem',
        }}
      >
        <div
          style={{
            fontSize: '0.85rem',
            fontWeight: 700,
            color: 'var(--text-main)',
            marginBottom: '0.75rem',
          }}
        >
          Accesos rápidos
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onNavigate('grupos')}
          >
            <Users size={14} /> Mis grupos
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('asistencias')}
          >
            <Calendar size={14} /> Pasar asistencia
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('evaluaciones')}
          >
            <CheckCircle2 size={14} /> Capturar MT / FN
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('horarios')}
          >
            <Clock size={14} /> Mi horario semanal
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onNavigate('notificaciones')}
          >
            <Bell size={14} /> Notificaciones ({unreadNotifications})
          </button>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
          gap: '1rem',
        }}
      >
        {/* Mis grupos asignados */}
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1.15rem',
          }}
        >
          <h3
            style={{
              margin: '0 0 0.75rem 0',
              fontSize: '1rem',
              fontWeight: 700,
              color: 'var(--header-title-color)',
            }}
          >
            Grupos asignados
          </h3>
          {data.groups.length === 0 ? (
            <EmptyState
              title="Sin grupos asignados"
              description="Cuando Coordinación asigne cursos a tu identificador docente aparecerán aquí."
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              {data.groups.map((g) => (
                <div
                  key={g.groupId}
                  style={{
                    padding: '0.75rem',
                    borderRadius: '6px',
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '0.5rem',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-main)' }}>
                      {g.codigo} · {g.nombre}
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                      {g.horarioTexto} · {g.salon}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                      {g.enrollments.length} alumno(s) inscrito(s)
                      {g.catalogMissing ? ' · Curso fuera del catálogo vigente' : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.4rem' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onNavigate('evaluaciones', g.groupId)}
                    >
                      Evaluar
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onNavigate('asistencias', g.groupId)}
                    >
                      Asistencia
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Próximas clases */}
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1.15rem',
          }}
        >
          <h3
            style={{
              margin: '0 0 0.75rem 0',
              fontSize: '1rem',
              fontWeight: 700,
              color: 'var(--header-title-color)',
            }}
          >
            Próximas clases
          </h3>
          {data.nextClasses.length === 0 ? (
            <EmptyState
              title="Sin clases próximas programadas"
              description="No se detectaron sesiones activas dentro de los próximos 7 días."
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
              {data.nextClasses.map((cls, idx) => (
                <div
                  key={`${cls.courseId}-${cls.fechaIso}-${idx}`}
                  style={{
                    padding: '0.7rem 0.85rem',
                    borderRadius: '6px',
                    backgroundColor: 'var(--bg-alt)',
                    border: '1px solid var(--border-color)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '0.4rem',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.86rem', color: 'var(--text-main)' }}>
                      {cls.dia} ({cls.fechaIso}) · {cls.horaInicio}–{cls.horaFin}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      {cls.codigoGrupo} · {cls.nombre}
                    </div>
                  </div>
                  <StatusBadge label={cls.salon} tone="neutral" />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const TeacherProfileView: React.FC<{
  teacher: Teacher;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}> = ({ teacher, onSaved, onError }) => {
  const [telefono, setTelefono] = useState(teacher.telefono || '');
  const [semblanza, setSemblanza] = useState(teacher.semblanza || '');

  useEffect(() => {
    setTelefono(teacher.telefono || '');
    setSemblanza(teacher.semblanza || '');
  }, [teacher]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = teacherPortalService.updateProfile({ telefono, semblanza });
    if (!res.ok) {
      onError(res.error);
      return;
    }
    onSaved('Datos de contacto y semblanza docente actualizados en modo demostrativo.');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <SectionHeader
        title="Mi perfil docente"
        subtitle="Información académica oficial administrada por Coordinación y contacto demostrativo editable"
        action={
          <StatusBadge
            label={teacher.activo ? 'Docente activo' : 'Inactivo'}
            tone={teacher.activo ? 'success' : 'warning'}
          />
        }
      />

      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1.25rem',
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '0.9rem',
          }}
        >
          <div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
              Nombre completo
            </div>
            <div style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-main)' }}>
              {teacher.nombreCompleto}
            </div>
          </div>
          <div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
              Correo institucional
            </div>
            <div style={{ fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-main)' }}>
              {teacher.correo}
            </div>
          </div>
          <div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
              Especialidad
            </div>
            <div style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
              {teacher.especialidad}
            </div>
          </div>
          <div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
              Idiomas impartidos
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginTop: '3px' }}>
              {teacher.idiomas.map((id) => (
                <StatusBadge key={id} label={id} tone="info" />
              ))}
            </div>
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
              Certificaciones acreditadas
            </div>
            <div style={{ fontSize: '0.9rem', color: 'var(--text-main)', marginTop: '2px' }}>
              {teacher.certificaciones}
            </div>
          </div>
        </div>
      </div>

      <form
        onSubmit={handleSubmit}
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1.25rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '1rem',
        }}
      >
        <div style={{ fontWeight: 700, fontSize: '0.98rem', color: 'var(--header-title-color)' }}>
          Actualización autorizada de contacto (entorno demostrativo)
        </div>

        <div style={{ maxWidth: '320px' }}>
          <label
            htmlFor="teacher-phone-input"
            style={{
              display: 'block',
              fontSize: '0.8rem',
              fontWeight: 600,
              color: 'var(--text-secondary)',
              marginBottom: '0.35rem',
            }}
          >
            Teléfono de contacto (10 dígitos)
          </label>
          <input
            id="teacher-phone-input"
            type="text"
            value={telefono}
            onChange={(e) => setTelefono(e.target.value)}
            placeholder="5512345678"
            style={{
              width: '100%',
              padding: '0.55rem 0.75rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-alt)',
              color: 'var(--text-main)',
              fontSize: '0.9rem',
            }}
          />
        </div>

        <div>
          <label
            htmlFor="teacher-bio-input"
            style={{
              display: 'block',
              fontSize: '0.8rem',
              fontWeight: 600,
              color: 'var(--text-secondary)',
              marginBottom: '0.35rem',
            }}
          >
            Semblanza profesional ({semblanza.trim().length}/600 caracteres)
          </label>
          <textarea
            id="teacher-bio-input"
            rows={4}
            maxLength={600}
            value={semblanza}
            onChange={(e) => setSemblanza(e.target.value)}
            style={{
              width: '100%',
              padding: '0.55rem 0.75rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-alt)',
              color: 'var(--text-main)',
              fontSize: '0.88rem',
              resize: 'vertical',
            }}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="submit" className="btn btn-primary btn-sm">
            Guardar cambios de perfil
          </button>
        </div>
      </form>
    </div>
  );
};
