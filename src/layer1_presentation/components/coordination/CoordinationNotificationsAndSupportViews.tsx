// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: E.12 NOTIFICACIONES Y AYUDA DE COORDINACIÓN (SIN TICKETS ESTUDIANTILES)
// ============================================================================

import React, { useState } from 'react';
import { Bell, CheckCheck, ChevronDown, HelpCircle, Search } from 'lucide-react';
import { coordinationService } from '../../../layer2_business/coordinationService';
import type { CoordinationNotification, UserRole } from '../../../types';
import {
  EmptyState,
  InlineNotice,
  SectionHeader,
  StatusBadge,
} from '../teacher/teacherUi';

export const CoordinationNotificationsView: React.FC<{
  notifications: CoordinationNotification[];
  unreadCount: number;
  userRole?: UserRole;
  onRefresh: () => void;
}> = ({ notifications, unreadCount, userRole = 'COORDINADOR', onRefresh }) => {
  const isAdmin = userRole === 'ADMIN';
  const handleMarkOne = (id: string) => {
    const res = coordinationService.markNotificationRead(id);
    if (res.ok) onRefresh();
  };

  const handleMarkAll = () => {
    const res = coordinationService.markAllNotificationsRead();
    if (res.ok) onRefresh();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title={isAdmin ? 'Notificaciones del sistema' : 'Notificaciones de coordinación'}
        subtitle={
          isAdmin
            ? 'Avisos operativos y académicos derivados de eventos reales en SISAE CELEX'
            : 'Avisos derivados de eventos reales en el prototipo (asignaciones, horarios, conflictos detectados y publicaciones MT/FN)'
        }
        action={
          unreadCount > 0 ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleMarkAll}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <CheckCheck size={15} /> Marcar todas como leídas ({unreadCount})
            </button>
          ) : (
            <StatusBadge label="Al día" tone="success" />
          )
        }
      />

      {notifications.length === 0 ? (
        <EmptyState
          title={isAdmin ? 'Sin notificaciones del sistema' : 'Sin notificaciones de coordinación'}
          description="Las notificaciones se generarán automáticamente al asignar docentes, ajustar horarios, detectar empalmes o publicarse evaluaciones."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
          {notifications.map((n) => (
            <div
              key={n.id}
              style={{
                backgroundColor: 'var(--bg-card)',
                border: `1px solid ${n.isRead ? 'var(--border-color)' : 'var(--border-color-focus)'}`,
                borderRadius: '8px',
                padding: '0.85rem 1rem',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.75rem',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ minWidth: 0, flex: '1 1 240px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap', marginBottom: '2px' }}>
                  <Bell size={14} color={n.isRead ? 'var(--text-muted)' : 'var(--portal-icon-color)'} />
                  <StatusBadge
                    label={n.tipo}
                    tone={
                      n.tipo === 'CONFLICTO'
                        ? 'danger'
                        : n.isRead
                        ? 'neutral'
                        : 'info'
                    }
                  />
                  <strong style={{ fontSize: '0.88rem', color: 'var(--text-main)' }}>{n.titulo}</strong>
                </div>
                <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>{n.detalle}</div>
                <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                  {new Date(n.createdAt).toLocaleString('es-MX')}
                </div>
              </div>
              {!n.isRead && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => handleMarkOne(n.id)}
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

export const CoordinationSupportView: React.FC<{
  userRole?: UserRole;
}> = ({ userRole = 'COORDINADOR' }) => {
  const isAdmin = userRole === 'ADMIN';
  const [search, setSearch] = useState('');
  const [openFaqId, setOpenFaqId] = useState<string>('coord-faq-01');

  const faqsRes = coordinationService.getFaqs();
  const contactRes = coordinationService.getInstitutionalContact();

  if (!faqsRes.ok || !contactRes.ok) {
    return (
      <InlineNotice
        type="error"
        text={!faqsRes.ok ? faqsRes.error : contactRes.ok ? '' : contactRes.error}
      />
    );
  }

  const faqs = faqsRes.data.filter((f) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      f.question.toLowerCase().includes(q) ||
      f.answer.toLowerCase().includes(q) ||
      f.category.toLowerCase().includes(q)
    );
  });
  const contact = contactRes.data;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title={isAdmin ? 'Ayuda y soporte de administración' : 'Ayuda y soporte de coordinación'}
        subtitle={
          isAdmin
            ? 'Lineamientos operativos CELEX, administración del sistema y canales institucionales oficiales'
            : 'Lineamientos operativos CELEX, responsabilidades del coordinador y canales institucionales oficiales'
        }
        action={<HelpCircle size={20} color="var(--portal-icon-color)" />}
      />

      <InlineNotice
        type="info"
        text={
          isAdmin
            ? 'Alcance del prototipo: en esta fase Administración del sistema no administra una bandeja de tickets estudiantiles.'
            : 'Alcance del prototipo: en esta fase el Portal de Coordinación no administra una bandeja de tickets estudiantiles.'
        }
      />

      {/* Contacto institucional reutilizado de supportService */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1.1rem',
        }}
      >
        <h3 style={{ margin: '0 0 0.65rem 0', fontSize: '0.96rem', color: 'var(--header-title-color)' }}>
          Canal institucional oficial ({contact.dependencia})
        </h3>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '0.65rem',
            fontSize: '0.83rem',
          }}
        >
          <div>
            <strong>Correo oficial:</strong>{' '}
            <span style={{ color: contact.correoOficial ? 'var(--text-main)' : 'var(--text-secondary)' }}>
              {contact.correoOficialDisplay}
            </span>
          </div>
          <div>
            <strong>Teléfono:</strong>{' '}
            <span style={{ color: contact.telefonoOficial ? 'var(--text-main)' : 'var(--text-secondary)' }}>
              {contact.telefonoOficialDisplay}
            </span>
          </div>
          <div>
            <strong>Horario:</strong>{' '}
            <span style={{ color: contact.horarioAtencion ? 'var(--text-main)' : 'var(--text-secondary)' }}>
              {contact.horarioAtencionDisplay}
            </span>
          </div>
          <div>
            <strong>Ubicación:</strong>{' '}
            <span style={{ color: contact.ubicacionVentanilla ? 'var(--text-main)' : 'var(--text-secondary)' }}>
              {contact.ubicacionVentanillaDisplay}
            </span>
          </div>
        </div>
        {contact.avisoDisponibilidad && (
          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.55rem' }}>
            {contact.avisoDisponibilidad}
          </div>
        )}
      </div>

      {/* Buscador FAQs */}
      <div style={{ position: 'relative' }}>
        <Search
          size={15}
          color="var(--text-muted)"
          style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }}
        />
        <input
          type="text"
          aria-label={
            isAdmin
              ? 'Buscar en preguntas frecuentes de administración'
              : 'Buscar en preguntas frecuentes de coordinación'
          }
          placeholder="Buscar orientación (docentes, cupos, empalmes, MT/FN, CSV)..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{
            width: '100%',
            padding: '0.55rem 0.75rem 0.55rem 2.2rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-main)',
            fontSize: '0.85rem',
          }}
        />
      </div>

      {faqs.length === 0 ? (
        <EmptyState
          title="Sin coincidencias en preguntas frecuentes"
          description="Prueba buscando términos como empalmes, docentes, cupos, MT/FN o CSV."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
          {faqs.map((faq) => {
            const isOpen = openFaqId === faq.id;
            return (
              <div
                key={faq.id}
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  overflow: 'hidden',
                }}
              >
                <button
                  type="button"
                  onClick={() => setOpenFaqId(isOpen ? '' : faq.id)}
                  style={{
                    width: '100%',
                    padding: '0.85rem 1rem',
                    background: 'none',
                    border: 'none',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.75rem',
                    textAlign: 'left',
                    cursor: 'pointer',
                    color: 'var(--text-main)',
                  }}
                >
                  <div>
                    <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--header-sub-oro)', textTransform: 'uppercase' }}>
                      {faq.category}
                    </span>
                    <div style={{ fontWeight: 700, fontSize: '0.88rem', marginTop: '2px' }}>{faq.question}</div>
                  </div>
                  <ChevronDown
                    size={18}
                    color="var(--text-muted)"
                    style={{ transform: isOpen ? 'rotate(180deg)' : 'none', flexShrink: 0 }}
                  />
                </button>
                {isOpen && (
                  <div
                    style={{
                      padding: '0 1rem 0.9rem 1rem',
                      fontSize: '0.84rem',
                      color: 'var(--text-secondary)',
                      borderTop: '1px solid var(--border-color)',
                      paddingTop: '0.7rem',
                    }}
                  >
                    {faq.answer}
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
