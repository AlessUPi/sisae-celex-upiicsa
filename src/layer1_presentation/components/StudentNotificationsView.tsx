import React, { useState, useEffect, useCallback } from 'react';
import {
  Bell,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  FileText,
  CreditCard,
  FolderCheck,
  GraduationCap,
  Megaphone,
  ShieldCheck,
  Filter,
  ArrowRight,
  Inbox
} from 'lucide-react';
import {
  notificationService,
  NOTIFICATION_CATEGORIES,
  resolveStudentNotificationTarget,
  type NotificationSummary
} from '../../layer2_business/notificationService';
import { formatMexicoCityDateTime } from '../../utils/mexicoDateTime';
import type {
  AuthSession,
  NotificationCategory,
  NotificationFilterStatus,
  StudentNotification,
  StudentPortalFunctionalTab
} from '../../types';

interface StudentNotificationsViewProps {
  session: AuthSession;
  onNavigateStudentTab: (tab: StudentPortalFunctionalTab) => void;
}

const formatNotificationDate = (isoDate: string): string => {
  return formatMexicoCityDateTime(isoDate);
};

const getCategoryVisual = (category: NotificationCategory) => {
  switch (category) {
    case 'Prerregistro e inscripciones':
      return { icon: FileText, color: 'var(--portal-icon-color)', bg: 'var(--portal-icon-bg)' };
    case 'Pagos y comprobantes':
      return { icon: CreditCard, color: 'var(--color-warning)', bg: 'var(--color-warning-bg)' };
    case 'Documentación':
      return { icon: FolderCheck, color: 'var(--color-success)', bg: 'var(--color-success-bg)' };
    case 'Servicios académicos':
      return { icon: GraduationCap, color: 'var(--color-info)', bg: 'var(--color-info-bg)' };
    case 'Comunicados institucionales':
      return { icon: Megaphone, color: 'var(--header-sub-oro)', bg: 'rgba(212, 170, 101, 0.14)' };
    case 'Seguridad y cuenta':
      return { icon: ShieldCheck, color: 'var(--text-secondary)', bg: 'var(--bg-alt)' };
    default:
      return { icon: Bell, color: 'var(--portal-icon-color)', bg: 'var(--portal-icon-bg)' };
  }
};

export const StudentNotificationsView: React.FC<StudentNotificationsViewProps> = ({
  session,
  onNavigateStudentTab
}) => {
  const [statusFilter, setStatusFilter] = useState<NotificationFilterStatus>('TODAS');
  const [categoryFilter, setCategoryFilter] = useState<NotificationCategory | 'TODAS'>('TODAS');
  const [notifications, setNotifications] = useState<StudentNotification[]>([]);
  const [summary, setSummary] = useState<NotificationSummary>({ total: 0, unread: 0, attention: 0 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const loadNotifications = useCallback(() => {
    const result = notificationService.getNotificationsForCurrentUser(statusFilter, categoryFilter);
    setNotifications(result.notifications);
    setSummary(result.summary);
  }, [statusFilter, categoryFilter]);

  useEffect(() => {
    loadNotifications();
    const unsub = notificationService.subscribe(loadNotifications);
    return () => unsub();
  }, [loadNotifications, session.user?.id, session.user?.identificador]);

  const showToast = (msg: string) => {
    setFeedbackMsg(msg);
    setTimeout(() => setFeedbackMsg(null), 3000);
  };

  const handleToggleNotification = (item: StudentNotification) => {
    const isOpening = selectedId !== item.id;
    setSelectedId(isOpening ? item.id : null);

    if (isOpening && !item.isRead) {
      notificationService.markAsRead(item.id);
    }
  };

  const handleMarkSingleAsRead = (e: React.MouseEvent, notificationId: string) => {
    e.stopPropagation();
    const res = notificationService.markAsRead(notificationId);
    if (res.success) {
      showToast('Notificación marcada como leída.');
    }
  };

  const handleMarkAllAsRead = () => {
    const res = notificationService.markAllAsRead();
    if (res.success && res.markedCount > 0) {
      showToast(`Se marcaron ${res.markedCount} notificaciones como leídas.`);
    }
  };

  const handleResetFilters = () => {
    setStatusFilter('TODAS');
    setCategoryFilter('TODAS');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Encabezado del módulo */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
            Notificaciones
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', margin: '4px 0 0 0' }}>
            Consulta los avisos relacionados con tus trámites, pagos y servicios escolares en CELEX UPIICSA.
          </p>
        </div>

        {feedbackMsg && (
          <div
            role="status"
            aria-live="polite"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              padding: '0.45rem 0.85rem',
              borderRadius: '6px',
              backgroundColor: 'var(--color-success-bg)',
              color: 'var(--color-success)',
              border: '1px solid var(--color-success)',
              fontSize: '0.8rem',
              fontWeight: 600
            }}
          >
            <CheckCircle2 size={15} />
            <span>{feedbackMsg}</span>
          </div>
        )}
      </div>

      {/* Indicadores Dinámicos (Total, Sin leer, Requieren atención) */}
      <div className="student-compact-stats-grid">
        <div
          style={{
            backgroundColor: 'var(--bg-alt)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '0.95rem 1.15rem'
          }}
        >
          <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
            Total
          </div>
          <div style={{ fontSize: '1.65rem', fontWeight: 800, color: 'var(--text-main)', marginTop: '0.2rem' }}>
            {summary.total}
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--bg-alt)',
            border: summary.unread > 0 ? '1px solid var(--header-sub-oro)' : '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '0.95rem 1.15rem'
          }}
        >
          <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
            Sin leer
          </div>
          <div style={{ fontSize: '1.65rem', fontWeight: 800, color: 'var(--header-sub-oro)', marginTop: '0.2rem' }}>
            {summary.unread}
          </div>
        </div>

        <div
          style={{
            backgroundColor: 'var(--bg-alt)',
            border: summary.attention > 0 ? '1px solid var(--color-warning)' : '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '0.95rem 1.15rem'
          }}
        >
          <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
            Requieren atención
          </div>
          <div
            style={{
              fontSize: '1.65rem',
              fontWeight: 800,
              color: summary.attention > 0 ? 'var(--color-warning)' : 'var(--text-main)',
              marginTop: '0.2rem'
            }}
          >
            {summary.attention}
          </div>
        </div>
      </div>

      {/* Barra de Filtros y Acción Global */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          padding: '0.75rem 1rem',
          backgroundColor: 'var(--bg-alt)',
          borderRadius: '8px',
          border: '1px solid var(--border-color)'
        }}
      >
        {/* Filtros por Estado */}
        <div role="tablist" aria-label="Filtrar notificaciones por estado" style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
          {(
            [
              { id: 'TODAS', label: `Todas (${summary.total})` },
              { id: 'SIN_LEER', label: `Sin leer (${summary.unread})` },
              { id: 'LEIDAS', label: `Leídas (${Math.max(0, summary.total - summary.unread)})` }
            ] as const
          ).map((tab) => {
            const isActive = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                onClick={() => setStatusFilter(tab.id)}
                style={{
                  padding: '0.42rem 0.8rem',
                  borderRadius: '6px',
                  border: isActive ? '1px solid var(--ipn-guinda)' : '1px solid transparent',
                  backgroundColor: isActive ? 'var(--ipn-guinda)' : 'transparent',
                  color: isActive ? '#ffffff' : 'var(--text-secondary)',
                  fontSize: '0.82rem',
                  fontWeight: isActive ? 700 : 600,
                  cursor: 'pointer'
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Filtro por Categoría y Botón Marcar Todas */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <Filter size={14} color="var(--text-secondary)" aria-hidden="true" />
            <select
              aria-label="Filtrar notificaciones por categoría"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as NotificationCategory | 'TODAS')}
              style={{
                padding: '0.42rem 0.65rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-main)',
                fontSize: '0.82rem',
                fontWeight: 500,
                cursor: 'pointer'
              }}
            >
              <option value="TODAS">Todas las categorías</option>
              {NOTIFICATION_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={handleMarkAllAsRead}
            disabled={summary.unread === 0}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '0.42rem 0.85rem',
              borderRadius: '999px',
              border: '1px solid var(--border-color)',
              backgroundColor: summary.unread === 0 ? 'transparent' : 'var(--bg-card)',
              color: summary.unread === 0 ? 'var(--text-muted)' : 'var(--text-main)',
              fontSize: '0.8rem',
              fontWeight: 600,
              cursor: summary.unread === 0 ? 'not-allowed' : 'pointer',
              opacity: summary.unread === 0 ? 0.6 : 1
            }}
          >
            <CheckCheck size={15} color={summary.unread === 0 ? 'var(--text-muted)' : 'var(--header-sub-oro)'} />
            <span>Marcar todas como leídas</span>
          </button>
        </div>
      </div>

      {/* Listado Cronológico o Estado Vacío */}
      {notifications.length === 0 ? (
        <div
          style={{
            padding: '2.5rem 1.5rem',
            textAlign: 'center',
            backgroundColor: 'var(--bg-alt)',
            borderRadius: '8px',
            border: '1px dashed var(--border-color)'
          }}
        >
          <Inbox size={36} color="var(--text-muted)" style={{ margin: '0 auto 0.75rem', display: 'block' }} />
          <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)', margin: '0 0 0.35rem 0' }}>
            {summary.total === 0
              ? 'No tienes notificaciones registradas'
              : 'No hay notificaciones para los filtros seleccionados'}
          </h3>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '0 0 1rem 0' }}>
            {summary.total === 0
              ? 'Cuando realices prerregistros, envíes comprobantes o se publiquen avisos escolares, aparecerán aquí.'
              : 'Prueba cambiando el estado o seleccionando otra categoría para ver tus avisos.'}
          </p>
          {summary.total > 0 && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="btn btn-secondary btn-sm"
            >
              Restablecer filtros
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }} role="list" aria-label="Listado de notificaciones">
          {notifications.map((item) => {
            const visual = getCategoryVisual(item.category);
            const IconComponent = visual.icon;
            const isExpanded = selectedId === item.id;
            const isHighAttention = notificationService.isNotificationActionable(item);
            const academicClarification = notificationService.getAcademicClarification(item);

            return (
              <div
                key={item.id}
                role="listitem"
                style={{
                  backgroundColor: !item.isRead ? 'var(--bg-card)' : 'var(--bg-alt)',
                  border: isExpanded
                    ? '1px solid var(--ipn-guinda)'
                    : !item.isRead
                    ? '1px solid var(--header-sub-oro)'
                    : '1px solid var(--border-color)',
                  borderLeft: !item.isRead ? '4px solid var(--ipn-guinda)' : '1px solid var(--border-color)',
                  borderRadius: '8px',
                  overflow: 'hidden',
                  transition: 'border-color 0.15s ease'
                }}
              >
                {/* Cabecera interactiva de la notificación */}
                <button
                  type="button"
                  onClick={() => handleToggleNotification(item)}
                  aria-expanded={isExpanded}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    background: 'none',
                    border: 'none',
                    padding: '0.95rem 1.1rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: '0.85rem',
                    color: 'var(--text-main)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.85rem', minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        width: '36px',
                        height: '36px',
                        borderRadius: '8px',
                        backgroundColor: visual.bg,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        marginTop: '2px'
                      }}
                    >
                      <IconComponent size={18} color={visual.color} aria-hidden="true" />
                    </div>

                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <span
                          style={{
                            fontSize: '0.93rem',
                            fontWeight: !item.isRead ? 700 : 600,
                            color: 'var(--text-main)'
                          }}
                        >
                          {item.title}
                        </span>

                        {!item.isRead && (
                          <span
                            title="Notificación sin leer"
                            aria-label="Sin leer"
                            style={{
                              width: '8px',
                              height: '8px',
                              borderRadius: '50%',
                              backgroundColor: 'var(--header-sub-oro)',
                              display: 'inline-block',
                              flexShrink: 0
                            }}
                          />
                        )}

                        {isHighAttention && (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              padding: '2px 7px',
                              borderRadius: '10px',
                              backgroundColor: 'var(--color-warning-bg)',
                              color: 'var(--color-warning)'
                            }}
                          >
                            <AlertTriangle size={11} aria-hidden="true" />
                            <span>Atención requerida</span>
                          </span>
                        )}
                      </div>

                      <p
                        style={{
                          margin: '0.25rem 0 0.4rem 0',
                          fontSize: '0.84rem',
                          color: 'var(--text-secondary)',
                          lineHeight: 1.45
                        }}
                      >
                        {item.description}
                      </p>

                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: '0.5rem',
                          fontSize: '0.76rem',
                          color: 'var(--text-muted)'
                        }}
                      >
                        <span style={{ fontWeight: 600, color: 'var(--header-sub-oro)' }}>{item.category}</span>
                        <span>·</span>
                        <span>{formatNotificationDate(item.createdAt)}</span>
                        {item.relatedReference && (
                          <>
                            <span>·</span>
                            <span style={{ fontFamily: 'monospace', fontWeight: 600, overflowWrap: 'anywhere' }}>
                              Ref: {item.relatedReference}
                            </span>
                          </>
                        )}
                        {academicClarification && (
                          <>
                            <span>·</span>
                            <span
                              style={{
                                fontSize: '0.72rem',
                                fontWeight: 700,
                                padding: '0.12rem 0.5rem',
                                borderRadius: '999px',
                                backgroundColor:
                                  academicClarification.kind === 'ENROLLMENT_CONFIRMED'
                                    ? 'var(--color-success-bg)'
                                    : 'var(--bg-alt)',
                                color:
                                  academicClarification.kind === 'ENROLLMENT_CONFIRMED'
                                    ? 'var(--color-success)'
                                    : 'var(--text-secondary)',
                                border: '1px solid var(--border-color)'
                              }}
                            >
                              {academicClarification.badgeLabel}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0, marginTop: '4px' }}>
                    {isExpanded ? (
                      <ChevronDown size={18} color="var(--text-secondary)" aria-hidden="true" />
                    ) : (
                      <ChevronRight size={18} color="var(--text-secondary)" aria-hidden="true" />
                    )}
                  </div>
                </button>

                {/* Detalle Expandible de la Notificación */}
                {isExpanded && (
                  <div className="notification-detail-body">
                    <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-main)', lineHeight: 1.55, overflowWrap: 'anywhere' }}>
                      {item.detail}
                    </p>

                    {academicClarification && (
                      <div
                        role="note"
                        style={{
                          backgroundColor: 'var(--bg-alt)',
                          border: '1px solid var(--border-color)',
                          borderLeft: '3px solid var(--color-info)',
                          borderRadius: '6px',
                          padding: '0.65rem 0.8rem',
                          fontSize: '0.8rem',
                          color: 'var(--text-secondary)',
                          lineHeight: 1.45,
                          overflowWrap: 'anywhere'
                        }}
                      >
                        <strong style={{ color: 'var(--text-main)' }}>
                          {academicClarification.badgeLabel}:{' '}
                        </strong>
                        {academicClarification.message}
                      </div>
                    )}

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.65rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                        <span>Prioridad: <strong>{item.priority}</strong></span>
                        <span>·</span>
                        <span>Estado: <strong>{item.isRead ? 'Leída' : 'Sin leer'}</strong></span>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        {!item.isRead && (
                          <button
                            type="button"
                            onClick={(e) => handleMarkSingleAsRead(e, item.id)}
                            className="btn btn-secondary btn-sm"
                            style={{ fontSize: '0.78rem' }}
                          >
                            Marcar como leída
                          </button>
                        )}

                        {(() => {
                          const resolvedTab = resolveStudentNotificationTarget(item);
                          if (!resolvedTab) return null;
                          return (
                            <button
                              type="button"
                              onClick={() => onNavigateStudentTab(resolvedTab)}
                              className="btn btn-primary btn-sm"
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.35rem',
                                fontSize: '0.78rem'
                              }}
                            >
                              <span>{item.targetLabel || 'Ver trámite relacionado'}</span>
                              <ArrowRight size={14} aria-hidden="true" />
                            </button>
                          );
                        })()}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Nota informativa de entorno de demostración académica */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          fontSize: '0.76rem',
          color: 'var(--text-muted)',
          paddingTop: '0.25rem'
        }}
      >
        <Bell size={13} aria-hidden="true" />
        <span>
          Entorno de demostración académica con datos ficticios aislados por cuenta ({session.user?.identificador || 'invitado'}). El estado de lectura se conserva localmente en este navegador.
        </span>
      </div>
    </div>
  );
};
