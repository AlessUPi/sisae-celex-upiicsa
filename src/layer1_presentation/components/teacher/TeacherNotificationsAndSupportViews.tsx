// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: D.11 NOTIFICACIONES Y D.12 AYUDA Y SOPORTE DOCENTE
// ============================================================================

import React, { useMemo, useState } from 'react';
import { Bell, Check, ChevronDown, Search } from 'lucide-react';
import {
  teacherPortalService,
} from '../../../layer2_business/teacherPortalService';
import type { TeacherNotification } from '../../../types';
import { EmptyState, SectionHeader, StatusBadge } from './teacherUi';

export const TeacherNotificationsView: React.FC<{
  notifications: TeacherNotification[];
  unreadCount: number;
  onRefresh: () => void;
}> = ({ notifications, unreadCount, onRefresh }) => {
  const [filter, setFilter] = useState<'TODAS' | 'NO_LEIDAS' | 'LEIDAS'>('TODAS');

  const filtered = useMemo(() => {
    if (filter === 'NO_LEIDAS') return notifications.filter((n) => !n.isRead);
    if (filter === 'LEIDAS') return notifications.filter((n) => n.isRead);
    return notifications;
  }, [notifications, filter]);

  const handleMarkRead = (id: string) => {
    teacherPortalService.markNotificationRead(id);
    onRefresh();
  };

  const handleMarkAllRead = () => {
    teacherPortalService.markAllNotificationsRead();
    onRefresh();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <SectionHeader
        title="Notificaciones académicas"
        subtitle="Avisos derivados de eventos reales registrados en el prototipo (asignaciones, asistencias y publicaciones)"
        action={
          unreadCount > 0 ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleMarkAllRead}>
              <Check size={14} /> Marcar todas como leídas ({unreadCount})
            </button>
          ) : undefined
        }
      />

      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
        {(['TODAS', 'NO_LEIDAS', 'LEIDAS'] as const).map((f) => (
          <button
            key={f}
            type="button"
            className={filter === f ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
            onClick={() => setFilter(f)}
          >
            {f === 'TODAS' ? `Todas (${notifications.length})` : f === 'NO_LEIDAS' ? `No leídas (${unreadCount})` : 'Leídas'}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="Sin notificaciones en esta vista"
          description="Las notificaciones aparecerán aquí conforme existan asignaciones de alumnos o acciones reales de asistencia y evaluación."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
          {filtered.map((n) => (
            <div
              key={n.id}
              style={{
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-color)',
                borderLeft: n.isRead ? '1px solid var(--border-color)' : '4px solid var(--ipn-guinda)',
                borderRadius: '8px',
                padding: '0.95rem 1.05rem',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                flexWrap: 'wrap',
                gap: '0.75rem',
              }}
            >
              <div style={{ display: 'flex', gap: '0.7rem', alignItems: 'flex-start', flex: '1 1 260px' }}>
                <div
                  style={{
                    padding: '6px',
                    borderRadius: '6px',
                    backgroundColor: 'var(--portal-icon-bg)',
                    color: 'var(--nav-active-color)',
                  }}
                >
                  <Bell size={16} />
                </div>
                <div>
                  <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--text-main)' }}>
                      {n.titulo}
                    </span>
                    <StatusBadge label={n.tipo} tone={n.isRead ? 'neutral' : 'info'} />
                    {!n.isRead && <StatusBadge label="No leída" tone="warning" />}
                  </div>
                  <p style={{ margin: '4px 0', fontSize: '0.83rem', color: 'var(--text-secondary)' }}>
                    {n.detalle}
                  </p>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                    {new Date(n.createdAt).toLocaleString('es-MX')}
                  </div>
                </div>
              </div>
              {!n.isRead && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => handleMarkRead(n.id)}
                >
                  Marcar como leída
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const TeacherSupportView: React.FC = () => {
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>('tfaq-01');
  const faqs = useMemo(() => teacherPortalService.getFaqs(), []);
  const contact = useMemo(() => teacherPortalService.getInstitutionalContact(), []);

  const filteredFaqs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return faqs;
    return faqs.filter(
      (f) =>
        f.question.toLowerCase().includes(q) ||
        f.answer.toLowerCase().includes(q) ||
        f.category.toLowerCase().includes(q)
    );
  }, [faqs, query]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <SectionHeader
        title="Ayuda y soporte docente"
        subtitle="Preguntas frecuentes sobre criterios MT/FN, control de asistencia y canales institucionales CELEX UPIICSA"
      />

      {/* Canales institucionales reutilizados */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1.1rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: '0.8rem',
          fontSize: '0.84rem',
        }}
      >
        <div>
          <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--text-muted)' }}>DEPENDENCIA</div>
          <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>{contact.dependencia}</div>
          <div style={{ color: 'var(--text-secondary)' }}>{contact.ubicacionVentanilla || contact.avisoDisponibilidad}</div>
        </div>
        <div>
          <div style={{ fontSize: '0.73rem', fontWeight: 700, color: 'var(--text-muted)' }}>ATENCIÓN DOCENTE</div>
          <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>{contact.correoOficial || contact.avisoDisponibilidad}</div>
          <div style={{ color: 'var(--text-secondary)' }}>
            {[contact.telefonoOficial, contact.horarioAtencion].filter(Boolean).join(' · ') || contact.avisoDisponibilidad}
          </div>
        </div>
        <div
          style={{
            gridColumn: '1 / -1',
            backgroundColor: 'var(--bg-alt)',
            borderRadius: '6px',
            padding: '0.65rem 0.85rem',
            fontSize: '0.8rem',
            color: 'var(--text-secondary)',
          }}
        >
          Nota operativa: Los tickets individuales de soporte estudiantil se atienden exclusivamente en el Portal del Alumno y la bandeja administrativa; desde este portal docente puedes consultar esta guía y canalizar ajustes de grupos ante Coordinación.
        </div>
      </div>

      {/* Buscador de FAQ */}
      <div style={{ position: 'relative' }}>
        <Search
          size={15}
          color="var(--text-muted)"
          style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }}
        />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar en preguntas frecuentes docentes (MT, FN, asistencia, perfil)..."
          aria-label="Buscar preguntas frecuentes docentes"
          style={{
            width: '100%',
            padding: '0.55rem 0.75rem 0.55rem 2.2rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-main)',
            fontSize: '0.86rem',
          }}
        />
      </div>

      {filteredFaqs.length === 0 ? (
        <EmptyState
          title="Sin coincidencias en preguntas frecuentes"
          description="Prueba con términos como MT, FN, asistencia, publicación o perfil."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
          {filteredFaqs.map((item) => {
            const isOpen = openId === item.id;
            return (
              <div
                key={item.id}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  overflow: 'hidden',
                }}
              >
                <button
                  type="button"
                  onClick={() => setOpenId(isOpen ? null : item.id)}
                  aria-expanded={isOpen}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    background: 'none',
                    border: 'none',
                    padding: '0.9rem 1rem',
                    cursor: 'pointer',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.75rem',
                    color: 'var(--text-main)',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--header-sub-oro)', textTransform: 'uppercase' }}>
                      {item.category}
                    </div>
                    <div style={{ fontWeight: 700, fontSize: '0.9rem', marginTop: '2px' }}>{item.question}</div>
                  </div>
                  <ChevronDown
                    size={18}
                    color="var(--text-muted)"
                    style={{ transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s ease', flexShrink: 0 }}
                  />
                </button>
                {isOpen && (
                  <div
                    style={{
                      padding: '0 1rem 0.95rem 1rem',
                      fontSize: '0.84rem',
                      color: 'var(--text-secondary)',
                      lineHeight: 1.55,
                      borderTop: '1px solid var(--border-color)',
                      paddingTop: '0.75rem',
                    }}
                  >
                    {item.answer}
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
