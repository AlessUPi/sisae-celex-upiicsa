// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: PRESENTACIÓN – AYUDA Y SOPORTE (PORTAL DEL ALUMNO – FASE 17)
// ============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import {
  HelpCircle,
  BookOpen,
  Headphones,
  ClipboardList,
  Search,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  ArrowRight,
  Send,
  Eye,
  X,
  CheckCircle2,
  AlertCircle,
  Clock,
  Info,
  ShieldCheck,
  Building2
} from 'lucide-react';
import type {
  AuthSession,
  SupportCategory,
  SupportTicketStatus,
  SupportTicket
} from '../../types';
import { dbRepository } from '../../layer3_data/dbRepository';
import {
  supportService,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_STATUS_LABELS
} from '../../layer2_business/supportService';
import { formatDateTimeMexicoCity } from '../../utils/dateFormatter';

type SupportSection = 'faq' | 'guias' | 'solicitar' | 'reportes';

interface StudentSupportViewProps {
  session: AuthSession;
  onNavigateStudentTab?: (tab: string) => void;
}

const SUPPORT_CATEGORIES: SupportCategory[] = [
  'PROBLEMAS_ACCESO',
  'INSCRIPCIONES_PRERREGISTRO',
  'PAGOS_DOCUMENTOS',
  'CURSOS_HORARIOS',
  'CALIFICACIONES_HISTORIAL',
  'PROBLEMAS_TECNICOS',
  'OTROS'
];

function getStatusBadgeStyle(status: SupportTicketStatus): {
  bg: string;
  color: string;
  icon: typeof Clock;
} {
  switch (status) {
    case 'REGISTRADA':
      return {
        bg: 'rgba(59, 130, 246, 0.14)',
        color: '#2563eb',
        icon: Clock
      };
    case 'EN_ATENCION':
      return {
        bg: 'rgba(245, 158, 11, 0.15)',
        color: '#b45309',
        icon: Info
      };
    case 'REQUIERE_INFORMACION':
      return {
        bg: 'rgba(239, 68, 68, 0.14)',
        color: '#dc2626',
        icon: AlertCircle
      };
    case 'RESUELTA':
      return {
        bg: 'rgba(16, 185, 129, 0.14)',
        color: '#059669',
        icon: CheckCircle2
      };
    case 'CERRADA':
    default:
      return {
        bg: 'var(--bg-alt)',
        color: 'var(--text-secondary)',
        icon: CheckCircle2
      };
  }
}

export const StudentSupportView: React.FC<StudentSupportViewProps> = ({
  session,
  onNavigateStudentTab
}) => {
  const [activeSection, setActiveSection] = useState<SupportSection>('faq');
  const [faqQuery, setFaqQuery] = useState('');
  const [faqCategory, setFaqCategory] = useState<SupportCategory | 'ALL'>('ALL');
  const [expandedFaqIds, setExpandedFaqIds] = useState<Record<string, boolean>>({});

  // Datos de soporte y registros propios vinculables
  const [tickets, setTickets] = useState<SupportTicket[]>(() =>
    supportService.getTicketsForAuthenticatedStudent()
  );
  const [linkableRecords, setLinkableRecords] = useState(() =>
    supportService.getOwnLinkableRecords()
  );

  // Formulario de nueva solicitud
  const [formCategory, setFormCategory] = useState<SupportCategory | ''>('');
  const [formSubject, setFormSubject] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formRelatedRequestId, setFormRelatedRequestId] = useState('');
  const [formRelatedEnrollmentId, setFormRelatedEnrollmentId] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccessFolio, setFormSuccessFolio] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [preservedDraftNotice, setPreservedDraftNotice] = useState(false);

  // Filtros en Mis reportes
  const [reportSearch, setReportSearch] = useState('');
  const [reportStatusFilter, setReportStatusFilter] = useState<SupportTicketStatus | 'ALL'>('ALL');

  // Modal de detalle y respuesta
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [selectedTicketError, setSelectedTicketError] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyError, setReplyError] = useState<string | null>(null);
  const [replySuccess, setReplySuccess] = useState<string | null>(null);

  const sessionUserId = session.user?.id || '';

  useEffect(() => {
    const refresh = () => {
      setTickets(supportService.getTicketsForAuthenticatedStudent());
      setLinkableRecords(supportService.getOwnLinkableRecords());
    };
    refresh();
    const unsub = dbRepository.subscribe(refresh);
    return unsub;
  }, [sessionUserId]);

  // Cerrar modal con Escape
  useEffect(() => {
    if (!selectedTicketId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedTicketId(null);
        setSelectedTicketError(null);
        setReplyText('');
        setReplyError(null);
        setReplySuccess(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedTicketId]);

  const filteredFaqs = useMemo(
    () => supportService.getFaqs(faqQuery, faqCategory),
    [faqQuery, faqCategory]
  );

  const userGuides = useMemo(() => supportService.getUserGuides(), []);
  const institutionalContact = useMemo(() => supportService.getInstitutionalContact(), []);
  const indicators = useMemo(() => supportService.computeIndicators(tickets), [tickets]);

  const filteredTickets = useMemo(() => {
    const q = reportSearch.trim().toLowerCase();
    return tickets.filter((t) => {
      if (reportStatusFilter !== 'ALL' && t.status !== reportStatusFilter) return false;
      if (!q) return true;
      return (
        t.folio.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        SUPPORT_CATEGORY_LABELS[t.category].toLowerCase().includes(q)
      );
    });
  }, [tickets, reportSearch, reportStatusFilter]);

  const selectedTicketDetail = selectedTicketId
    ? supportService.getStudentTicketDetail(selectedTicketId)
    : null;

  if (!session.isAuthenticated || !session.user || session.user.rol !== 'ALUMNO') {
    return (
      <div className="portal-section-card" role="alert">
        <p style={{ margin: 0, color: 'var(--color-danger)', fontWeight: 600 }}>
          Acceso restringido: este módulo está disponible únicamente para cuentas con rol ALUMNO.
        </p>
      </div>
    );
  }

  const hasUnsentSupportDraft =
    formCategory !== '' ||
    formSubject.trim() !== '' ||
    formDescription.trim() !== '' ||
    formRelatedRequestId !== '' ||
    formRelatedEnrollmentId !== '';

  const handleFaqSearchChange = (value: string) => {
    setFaqQuery(value);
    if (activeSection !== 'faq') {
      if (activeSection === 'solicitar' && hasUnsentSupportDraft) {
        setPreservedDraftNotice(true);
      }
      setActiveSection('faq');
    }
  };

  const handleClearFaqInput = () => {
    setFaqQuery('');
  };

  const handleToggleFaq = (id: string) => {
    setExpandedFaqIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleResetFaqSearch = () => {
    setFaqQuery('');
    setFaqCategory('ALL');
    setExpandedFaqIds({});
  };

  const handleSubmitTicket = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    setFormError(null);
    setFormSuccessFolio(null);

    if (!formCategory) {
      setFormError('Selecciona una categoría para tu solicitud de soporte.');
      return;
    }

    setIsSubmitting(true);

    try {
      const result = supportService.createSupportTicket({
        category: formCategory,
        subject: formSubject,
        description: formDescription,
        relatedRequestId: formRelatedRequestId || undefined,
        relatedEnrollmentId: formRelatedEnrollmentId || undefined
      });

      if (!result.success || !result.ticket) {
        setFormError(result.error || 'No fue posible registrar la solicitud de soporte.');
        return;
      }

      setFormSuccessFolio(result.ticket.folio);
      setFormCategory('');
      setFormSubject('');
      setFormDescription('');
      setFormRelatedRequestId('');
      setFormRelatedEnrollmentId('');
      setTickets(supportService.getTicketsForAuthenticatedStudent());
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenDetail = (ticketId: string) => {
    const check = supportService.getStudentTicketDetail(ticketId);
    if (!check.authorized) {
      setSelectedTicketError(check.error || 'No tienes autorización para consultar este reporte.');
      setSelectedTicketId(null);
      return;
    }
    setSelectedTicketError(null);
    setReplyText('');
    setReplyError(null);
    setReplySuccess(null);
    setSelectedTicketId(ticketId);
  };

  const handleCloseDetail = () => {
    setSelectedTicketId(null);
    setSelectedTicketError(null);
    setReplyText('');
    setReplyError(null);
    setReplySuccess(null);
  };

  const handleSendReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicketId) return;
    setReplyError(null);
    setReplySuccess(null);

    const res = supportService.replyToSupportTicket(selectedTicketId, replyText);
    if (!res.success) {
      setReplyError(res.error || 'No fue posible enviar la respuesta.');
      return;
    }

    setReplyText('');
    setReplySuccess('Información adicional enviada correctamente. Tu reporte pasó a "En atención".');
    setTickets(supportService.getTicketsForAuthenticatedStudent());
  };

  const navCards: Array<{
    id: SupportSection;
    title: string;
    subtitle: string;
    icon: typeof HelpCircle;
    badge?: number;
  }> = [
    {
      id: 'faq',
      title: 'Preguntas frecuentes',
      subtitle: 'Resuelve tus dudas',
      icon: HelpCircle
    },
    {
      id: 'guias',
      title: 'Guías de usuario',
      subtitle: 'Conoce el portal',
      icon: BookOpen
    },
    {
      id: 'solicitar',
      title: 'Solicitar soporte',
      subtitle: 'Reporta un problema',
      icon: Headphones
    },
    {
      id: 'reportes',
      title: 'Mis reportes',
      subtitle: 'Consulta el seguimiento',
      icon: ClipboardList,
      badge: tickets.length > 0 ? tickets.length : undefined
    }
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Encabezado del módulo */}
      <div className="portal-section-card">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', marginBottom: '1rem' }}>
          <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800, color: 'var(--text-main)' }}>
            Ayuda y soporte
          </h2>
          <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
            Encuentra respuestas, consulta nuestras guías de uso y da seguimiento a tus solicitudes de soporte en CELEX UPIICSA.
          </p>
        </div>

        {/* Buscador superior institucional */}
        <div className="support-hero-banner">
          <h3 style={{ margin: '0 0 0.25rem 0', fontSize: '1.1rem', fontWeight: 800, color: '#ffffff' }}>
            ¿En qué podemos ayudarte?
          </h3>
          <p style={{ margin: '0 0 0.9rem 0', fontSize: '0.84rem', color: 'rgba(255,255,255,0.88)' }}>
            Busca información sobre cuenta, inscripciones, pagos, horarios, evaluaciones o soporte técnico.
          </p>
          <div style={{ position: 'relative' }}>
            <Search
              size={16}
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: '0.85rem',
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'rgba(255,255,255,0.9)',
                pointerEvents: 'none'
              }}
            />
            <input
              type="search"
              value={faqQuery}
              onChange={(e) => handleFaqSearchChange(e.target.value)}
              placeholder="Buscar una pregunta frecuente..."
              aria-label="Buscar una pregunta frecuente"
              className="support-faq-search-input"
            />
            {faqQuery.length > 0 && (
              <button
                type="button"
                onClick={handleClearFaqInput}
                aria-label="Limpiar búsqueda de preguntas frecuentes"
                className="support-faq-clear-btn"
              >
                <X size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Navegación interna de 4 tarjetas */}
        <div className="support-nav-grid">
          {navCards.map((card) => {
            const Icon = card.icon;
            const isActive = activeSection === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => setActiveSection(card.id)}
                aria-pressed={isActive}
                style={{
                  minWidth: 0,
                  textAlign: 'left',
                  padding: '0.85rem 0.9rem',
                  borderRadius: '10px',
                  border: isActive
                    ? '1.5px solid var(--header-sub-oro, #c59b27)'
                    : '1px solid var(--border-color)',
                  backgroundColor: isActive ? 'var(--portal-icon-bg)' : 'var(--bg-alt)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.35rem',
                  transition: 'border-color 0.15s ease, background-color 0.15s ease'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                  <Icon
                    size={20}
                    aria-hidden="true"
                    style={{ color: isActive ? 'var(--nav-active-color)' : 'var(--text-secondary)' }}
                  />
                  {typeof card.badge === 'number' && (
                    <span
                      style={{
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        padding: '0.12rem 0.5rem',
                        borderRadius: '999px',
                        backgroundColor: 'var(--ipn-guinda)',
                        color: '#ffffff'
                      }}
                    >
                      {card.badge}
                    </span>
                  )}
                </div>
                <span style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--text-main)' }}>
                  {card.title}
                </span>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  {card.subtitle}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* SECCIÓN 1: PREGUNTAS FRECUENTES */}
      {activeSection === 'faq' && (
        <div className="portal-section-card">
          {preservedDraftNotice && hasUnsentSupportDraft && (
            <div
              role="status"
              style={{
                marginBottom: '0.9rem',
                padding: '0.75rem 0.9rem',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-alt)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '0.6rem',
                fontSize: '0.82rem',
                color: 'var(--text-main)'
              }}
            >
              <span>Conservamos los datos que escribiste en tu solicitud de soporte sin enviar.</span>
              <button
                type="button"
                onClick={() => {
                  setPreservedDraftNotice(false);
                  setActiveSection('solicitar');
                }}
                className="btn btn-secondary btn-sm"
              >
                <span>Volver a Solicitar soporte</span>
              </button>
            </div>
          )}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.75rem',
              marginBottom: '1rem'
            }}
          >
            <div>
              <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: 'var(--text-main)' }}>
                Preguntas frecuentes
              </h3>
              <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                Mostrando {filteredFaqs.length} resultado{filteredFaqs.length === 1 ? '' : 's'} de acuerdo con las funcionalidades del portal.
              </p>
            </div>

            {(faqQuery.trim() !== '' || faqCategory !== 'ALL') && (
              <button type="button" onClick={handleResetFaqSearch} className="btn btn-secondary btn-sm">
                <RotateCcw size={14} aria-hidden="true" />
                <span>Restablecer búsqueda</span>
              </button>
            )}
          </div>

          {/* Filtros por categoría */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', marginBottom: '1rem' }}>
            <button
              type="button"
              onClick={() => setFaqCategory('ALL')}
              className={`btn btn-sm ${faqCategory === 'ALL' ? 'btn-primary' : 'btn-secondary'}`}
            >
              Todas
            </button>
            {SUPPORT_CATEGORIES.filter((cat) => cat !== 'OTROS').map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setFaqCategory(cat)}
                className={`btn btn-sm ${faqCategory === cat ? 'btn-primary' : 'btn-secondary'}`}
              >
                {SUPPORT_CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>

          {filteredFaqs.length === 0 ? (
            <div
              style={{
                padding: '1.75rem 1.25rem',
                borderRadius: '10px',
                border: '1px dashed var(--border-color)',
                backgroundColor: 'var(--bg-alt)',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '0.65rem'
              }}
            >
              <Search size={28} aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
              <div>
                <h4 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  No se encontraron coincidencias
                </h4>
                <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                  Intenta utilizar otras palabras o selecciona una categoría diferente
                </p>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', justifyContent: 'center' }}>
                <button type="button" onClick={handleResetFaqSearch} className="btn btn-secondary btn-sm">
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>Restablecer búsqueda</span>
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
              {filteredFaqs.map((faq) => {
                const isOpen = Boolean(expandedFaqIds[faq.id]);
                return (
                  <div
                    key={faq.id}
                    style={{
                      border: '1px solid var(--border-color)',
                      borderRadius: '10px',
                      backgroundColor: 'var(--bg-alt)',
                      overflow: 'hidden'
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleFaq(faq.id)}
                      aria-expanded={isOpen}
                      style={{
                        width: '100%',
                        padding: '0.9rem 1rem',
                        border: 'none',
                        background: 'transparent',
                        textAlign: 'left',
                        cursor: 'pointer',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.75rem'
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                        <span style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--nav-active-color)' }}>
                          {SUPPORT_CATEGORY_LABELS[faq.category]}
                        </span>
                        <span style={{ fontSize: '0.94rem', fontWeight: 700, color: 'var(--text-main)' }}>
                          {faq.question}
                        </span>
                      </div>
                      {isOpen ? (
                        <ChevronUp size={18} aria-hidden="true" style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
                      ) : (
                        <ChevronDown size={18} aria-hidden="true" style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
                      )}
                    </button>

                    {isOpen && (
                      <div
                        style={{
                          padding: '0 1rem 0.95rem 1rem',
                          borderTop: '1px solid var(--border-color)',
                          paddingTop: '0.75rem',
                          fontSize: '0.86rem',
                          color: 'var(--text-secondary)',
                          lineHeight: 1.55
                        }}
                      >
                        <p style={{ margin: 0 }}>{faq.answer}</p>
                        {faq.relatedTab && onNavigateStudentTab && (
                          <div style={{ marginTop: '0.65rem' }}>
                            <button
                              type="button"
                              onClick={() => onNavigateStudentTab(faq.relatedTab!)}
                              className="btn btn-secondary btn-sm"
                            >
                              <span>{faq.relatedTabLabel || 'Ir al módulo'}</span>
                              <ArrowRight size={14} aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECCIÓN 2: GUÍAS DE USUARIO */}
      {activeSection === 'guias' && (
        <div className="portal-section-card">
          <div style={{ marginBottom: '1rem' }}>
            <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: 'var(--text-main)' }}>
              Guías de usuario
            </h3>
            <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              Instrucciones paso a paso para utilizar las funciones disponibles dentro del portal del alumno.
            </p>
          </div>

          <div className="support-guides-grid">
            {userGuides.map((guide) => (
              <article
                key={guide.id}
                className="requests-card"
                style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '0.75rem' }}
              >
                <div>
                  <h4 style={{ margin: '0 0 0.25rem 0', fontSize: '0.98rem', fontWeight: 800, color: 'var(--text-main)' }}>
                    {guide.title}
                  </h4>
                  <p style={{ margin: '0 0 0.7rem 0', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    {guide.summary}
                  </p>
                  <ol
                    style={{
                      margin: 0,
                      paddingLeft: '1.2rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.35rem',
                      fontSize: '0.83rem',
                      color: 'var(--text-main)'
                    }}
                  >
                    {guide.steps.map((step) => (
                      <li key={step.order}>{step.text}</li>
                    ))}
                  </ol>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => {
                      if (guide.targetTab === 'ayuda') {
                        setActiveSection('solicitar');
                      } else {
                        onNavigateStudentTab?.(guide.targetTab);
                      }
                    }}
                    className="btn btn-secondary btn-sm"
                  >
                    <span>{guide.targetTabLabel}</span>
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {/* SECCIÓN 3: SOLICITAR SOPORTE */}
      {activeSection === 'solicitar' && (
        <div className="portal-section-card">
          <div style={{ marginBottom: '1rem' }}>
            <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: 'var(--text-main)' }}>
              Solicitar soporte
            </h3>
            <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              Registra tu solicitud o incidencia dentro del prototipo para obtener un folio único de seguimiento.
            </p>
          </div>

          {/* Identidad bloqueada desde la sesión autenticada */}
          <div
            style={{
              padding: '0.85rem 1rem',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-alt)',
              border: '1px solid var(--border-color)',
              marginBottom: '1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.35rem'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.8rem', fontWeight: 700, color: 'var(--nav-active-color)' }}>
              <ShieldCheck size={15} aria-hidden="true" />
              <span>Datos del solicitante autenticado</span>
            </div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-main)', display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>
              <span><strong>Alumno:</strong> {session.user.nombre}</span>
              {session.user.identificador && <span><strong>Identificador:</strong> {session.user.identificador}</span>}
              {session.user.correo && <span><strong>Correo:</strong> {session.user.correo}</span>}
            </div>
          </div>

          {formSuccessFolio && (
            <div
              role="status"
              style={{
                padding: '0.9rem 1rem',
                borderRadius: '8px',
                backgroundColor: 'rgba(16, 185, 129, 0.12)',
                border: '1px solid rgba(16, 185, 129, 0.35)',
                color: 'var(--text-main)',
                marginBottom: '1rem',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '0.75rem'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                <CheckCircle2 size={18} aria-hidden="true" style={{ color: '#059669' }} />
                <span style={{ fontSize: '0.88rem' }}>
                  Solicitud registrada con folio <strong style={{ fontFamily: 'monospace' }}>{formSuccessFolio}</strong> en estado <strong>Registrada</strong>.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveSection('reportes')}
                className="btn btn-primary btn-sm"
              >
                <span>Ver en Mis reportes</span>
              </button>
            </div>
          )}

          {formError && (
            <div
              role="alert"
              style={{
                padding: '0.8rem 1rem',
                borderRadius: '8px',
                backgroundColor: 'rgba(239, 68, 68, 0.12)',
                border: '1px solid rgba(239, 68, 68, 0.35)',
                color: '#dc2626',
                marginBottom: '1rem',
                fontSize: '0.86rem',
                fontWeight: 600
              }}
            >
              {formError}
            </div>
          )}

          <form onSubmit={handleSubmitTicket} style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem' }}>
            <div>
              <label
                htmlFor="soporte-categoria"
                style={{ display: 'block', fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.35rem' }}
              >
                Categoría *
              </label>
              <select
                id="soporte-categoria"
                value={formCategory}
                onChange={(e) => setFormCategory(e.target.value as SupportCategory | '')}
                className="form-control"
                required
              >
                <option value="">Selecciona una categoría</option>
                {SUPPORT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {SUPPORT_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                <label
                  htmlFor="soporte-asunto"
                  style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-main)' }}
                >
                  Asunto * (5 a 120 caracteres)
                </label>
                <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  {formSubject.trim().length}/120
                </span>
              </div>
              <input
                id="soporte-asunto"
                type="text"
                value={formSubject}
                onChange={(e) => setFormSubject(e.target.value)}
                maxLength={120}
                placeholder="Ej. Duda sobre validación de comprobante o acceso a curso"
                className="form-control"
                required
              />
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                <label
                  htmlFor="soporte-descripcion"
                  style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-main)' }}
                >
                  Descripción detallada * (20 a 2000 caracteres)
                </label>
                <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  {formDescription.trim().length}/2000
                </span>
              </div>
              <textarea
                id="soporte-descripcion"
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                maxLength={2000}
                rows={4}
                placeholder="Describe el problema o consulta con el mayor detalle posible..."
                className="form-control"
                required
              />
            </div>

            {/* Vínculo opcional exclusivamente a registros propios */}
            <div className="support-linkable-grid">
              <div>
                <label
                  htmlFor="soporte-solicitud-rel"
                  style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
                >
                  Vincular solicitud propia (opcional)
                </label>
                <select
                  id="soporte-solicitud-rel"
                  value={formRelatedRequestId}
                  onChange={(e) => setFormRelatedRequestId(e.target.value)}
                  className="form-control"
                >
                  <option value="">Ninguna</option>
                  {linkableRecords.requests.map((req) => (
                    <option key={req.id} value={req.id}>
                      {req.folio} — {req.idioma} ({req.nivel})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="soporte-inscripcion-rel"
                  style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}
                >
                  Vincular inscripción propia (opcional)
                </label>
                <select
                  id="soporte-inscripcion-rel"
                  value={formRelatedEnrollmentId}
                  onChange={(e) => setFormRelatedEnrollmentId(e.target.value)}
                  className="form-control"
                >
                  <option value="">Ninguna</option>
                  {linkableRecords.enrollments.map((enr) => (
                    <option key={enr.id} value={enr.id}>
                      {enr.actividadNombre} ({enr.grupo})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div
              role="note"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.55rem',
                padding: '0.75rem 0.9rem',
                borderRadius: '8px',
                border: '1px solid var(--color-warning, #d97706)',
                backgroundColor: 'var(--color-warning-bg, rgba(245, 158, 11, 0.12))',
                color: 'var(--text-main)',
                fontSize: '0.82rem',
                lineHeight: 1.45
              }}
            >
              <AlertCircle size={16} aria-hidden="true" style={{ color: 'var(--color-warning, #d97706)', flexShrink: 0, marginTop: '0.1rem' }} />
              <span>
                Protege tu información personal. No incluyas contraseñas, datos bancarios, códigos de acceso ni información personal innecesaria en tu solicitud de soporte.
              </span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" disabled={isSubmitting} className="btn btn-primary">
                <Send size={15} aria-hidden="true" />
                <span>{isSubmitting ? 'Registrando...' : 'Enviar solicitud de soporte'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SECCIÓN 4: MIS REPORTES */}
      {activeSection === 'reportes' && (
        <div className="portal-section-card">
          <div style={{ marginBottom: '1rem' }}>
            <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: 'var(--text-main)' }}>
              Mis reportes
            </h3>
            <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              Consulta el estado actual, historial de cambios y mensajes de tus solicitudes de soporte.
            </p>
          </div>

          {/* 4 Indicadores dinámicos */}
          <div className="requests-stats-grid" style={{ marginBottom: '1rem' }}>
            <div className="requests-stat-card" style={{ justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                  Total de reportes
                </span>
                <ClipboardList size={16} style={{ color: 'var(--portal-icon-color)', flexShrink: 0 }} aria-hidden="true" />
              </div>
              <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--text-main)' }}>
                {indicators.total}
              </div>
              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Solicitudes registradas</span>
            </div>

            <div className="requests-stat-card" style={{ justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                  Pendientes
                </span>
                <Clock size={16} style={{ color: 'var(--color-warning, #d97706)', flexShrink: 0 }} aria-hidden="true" />
              </div>
              <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-warning, #d97706)' }}>
                {indicators.pending}
              </div>
              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Registradas o requieren info</span>
            </div>

            <div className="requests-stat-card" style={{ justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                  En atención
                </span>
                <Info size={16} style={{ color: 'var(--color-info, #2563eb)', flexShrink: 0 }} aria-hidden="true" />
              </div>
              <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-info, #2563eb)' }}>
                {indicators.inAttention}
              </div>
              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>En revisión actual</span>
            </div>

            <div className="requests-stat-card" style={{ justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                  Resueltos
                </span>
                <CheckCircle2 size={16} style={{ color: 'var(--color-success, #059669)', flexShrink: 0 }} aria-hidden="true" />
              </div>
              <div style={{ fontSize: 'clamp(1.35rem, 3.5vw, 1.75rem)', fontWeight: 800, color: 'var(--color-success, #059669)' }}>
                {indicators.resolved}
              </div>
              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Resueltos o cerrados</span>
            </div>
          </div>

          {selectedTicketError && (
            <div
              role="alert"
              style={{
                padding: '0.8rem 1rem',
                borderRadius: '8px',
                backgroundColor: 'rgba(239, 68, 68, 0.12)',
                border: '1px solid rgba(239, 68, 68, 0.35)',
                color: '#dc2626',
                marginBottom: '1rem',
                fontSize: '0.85rem'
              }}
            >
              {selectedTicketError}
            </div>
          )}

          {tickets.length === 0 ? (
            <div
              style={{
                padding: '2rem 1.25rem',
                borderRadius: '10px',
                border: '1px dashed var(--border-color)',
                backgroundColor: 'var(--bg-alt)',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '0.65rem'
              }}
            >
              <ClipboardList size={30} aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
              <div>
                <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Aún no has registrado reportes de soporte
                </h4>
                <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                  Cuando envíes una solicitud de soporte aparecerá aquí con su folio y estado actualizado.
                </p>
              </div>
              <button type="button" onClick={() => setActiveSection('solicitar')} className="btn btn-primary btn-sm">
                <Headphones size={14} aria-hidden="true" />
                <span>Solicitar soporte</span>
              </button>
            </div>
          ) : (
            <>
              <div className="requests-filters-grid" style={{ marginBottom: '1rem' }}>
                <div className="requests-search-row">
                  <Search size={15} aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
                  <input
                    type="search"
                    value={reportSearch}
                    onChange={(e) => setReportSearch(e.target.value)}
                    placeholder="Buscar por folio, asunto o categoría..."
                    aria-label="Buscar reportes de soporte"
                  />
                </div>
                <select
                  value={reportStatusFilter}
                  onChange={(e) => setReportStatusFilter(e.target.value as SupportTicketStatus | 'ALL')}
                  className="form-control"
                  aria-label="Filtrar reportes por estado"
                >
                  <option value="ALL">Todos los estados</option>
                  {(Object.keys(SUPPORT_STATUS_LABELS) as SupportTicketStatus[]).map((st) => (
                    <option key={st} value={st}>
                      {SUPPORT_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
              </div>

              {filteredTickets.length === 0 ? (
                <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', margin: 0 }}>
                  No hay reportes que coincidan con el filtro aplicado.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                  {filteredTickets.map((ticket) => {
                    const badge = getStatusBadgeStyle(ticket.status);
                    const BadgeIcon = badge.icon;
                    return (
                      <article key={ticket.id} className="requests-card">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
                            <span
                              style={{
                                fontFamily: 'monospace',
                                fontSize: '0.78rem',
                                fontWeight: 700,
                                padding: '0.2rem 0.55rem',
                                borderRadius: '6px',
                                backgroundColor: 'var(--bg-alt)',
                                border: '1px solid var(--border-color)',
                                color: 'var(--text-main)'
                              }}
                            >
                              {ticket.folio}
                            </span>
                            <span
                              style={{
                                fontSize: '0.75rem',
                                fontWeight: 700,
                                padding: '0.2rem 0.55rem',
                                borderRadius: '6px',
                                backgroundColor: 'var(--portal-icon-bg)',
                                color: 'var(--nav-active-color)'
                              }}
                            >
                              {SUPPORT_CATEGORY_LABELS[ticket.category]}
                            </span>
                          </div>

                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.35rem',
                              padding: '0.22rem 0.65rem',
                              borderRadius: '999px',
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              backgroundColor: badge.bg,
                              color: badge.color
                            }}
                          >
                            <BadgeIcon size={13} aria-hidden="true" />
                            <span>{SUPPORT_STATUS_LABELS[ticket.status]}</span>
                          </span>
                        </div>

                        <div>
                          <h4 style={{ margin: '0.35rem 0 0.2rem 0', fontSize: '0.98rem', fontWeight: 800, color: 'var(--text-main)' }}>
                            {ticket.subject}
                          </h4>
                          <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                            Registrado: {formatDateTimeMexicoCity(ticket.createdAt)} · Actualizado: {formatDateTimeMexicoCity(ticket.updatedAt)}
                          </p>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            onClick={() => handleOpenDetail(ticket.id)}
                            className="btn btn-primary btn-sm"
                          >
                            <Eye size={14} aria-hidden="true" />
                            <span>Consultar detalle</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* INFORMACIÓN DE CONTACTO INSTITUCIONAL (CONFIGURABLE / SIN DATOS INVENTADOS) */}
      <div className="portal-section-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.45rem' }}>
          <Building2 size={18} aria-hidden="true" style={{ color: 'var(--nav-active-color)' }} />
          <h3 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 800, color: 'var(--text-main)' }}>
            Canales institucionales de atención
          </h3>
        </div>
        <p style={{ margin: '0 0 0.5rem 0', fontSize: '0.82rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
          {institutionalContact.dependencia}
        </p>
        {(institutionalContact.correoOficial ||
          institutionalContact.telefonoOficial ||
          institutionalContact.horarioAtencion ||
          institutionalContact.ubicacionVentanilla) ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.5rem', fontSize: '0.82rem', color: 'var(--text-main)' }}>
            {institutionalContact.correoOficial && <div><strong>Correo:</strong> {institutionalContact.correoOficial}</div>}
            {institutionalContact.telefonoOficial && <div><strong>Teléfono:</strong> {institutionalContact.telefonoOficial}</div>}
            {institutionalContact.horarioAtencion && <div><strong>Horario:</strong> {institutionalContact.horarioAtencion}</div>}
            {institutionalContact.ubicacionVentanilla && <div><strong>Ubicación:</strong> {institutionalContact.ubicacionVentanilla}</div>}
          </div>
        ) : (
          <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
            {institutionalContact.avisoDisponibilidad}
          </p>
        )}
      </div>

      {/* MODAL DE DETALLE DE REPORTE */}
      {selectedTicketId && selectedTicketDetail?.authorized && selectedTicketDetail.ticket && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="support-detail-title"
          onClick={handleCloseDetail}
        >
          <div
            className="modal-content"
            style={{ maxWidth: '640px', width: '94%' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <span style={{ fontFamily: 'monospace', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  {selectedTicketDetail.ticket.folio}
                </span>
                <h3 id="support-detail-title" style={{ margin: '0.15rem 0 0 0', fontSize: '1.05rem', fontWeight: 800 }}>
                  {selectedTicketDetail.ticket.subject}
                </h3>
              </div>
              <button
                type="button"
                onClick={handleCloseDetail}
                aria-label="Cerrar detalle del reporte"
                style={{
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'var(--text-secondary)',
                  padding: '0.25rem'
                }}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div className="requests-detail-grid">
                <div>
                  <span style={{ display: 'block', fontSize: '0.74rem', color: 'var(--text-muted)' }}>Estado</span>
                  <strong>{SUPPORT_STATUS_LABELS[selectedTicketDetail.ticket.status]}</strong>
                </div>
                <div>
                  <span style={{ display: 'block', fontSize: '0.74rem', color: 'var(--text-muted)' }}>Categoría</span>
                  <strong>{SUPPORT_CATEGORY_LABELS[selectedTicketDetail.ticket.category]}</strong>
                </div>
                <div>
                  <span style={{ display: 'block', fontSize: '0.74rem', color: 'var(--text-muted)' }}>Creación</span>
                  <strong>{formatDateTimeMexicoCity(selectedTicketDetail.ticket.createdAt)}</strong>
                </div>
                <div>
                  <span style={{ display: 'block', fontSize: '0.74rem', color: 'var(--text-muted)' }}>Última actualización</span>
                  <strong>{formatDateTimeMexicoCity(selectedTicketDetail.ticket.updatedAt)}</strong>
                </div>
              </div>

              {(selectedTicketDetail.ticket.relatedRequestFolio || selectedTicketDetail.ticket.relatedCourseName) && (
                <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                  {selectedTicketDetail.ticket.relatedRequestFolio && (
                    <div><strong>Solicitud vinculada:</strong> {selectedTicketDetail.ticket.relatedRequestFolio}</div>
                  )}
                  {selectedTicketDetail.ticket.relatedCourseName && (
                    <div><strong>Curso vinculado:</strong> {selectedTicketDetail.ticket.relatedCourseName}</div>
                  )}
                </div>
              )}

              <div>
                <h4 style={{ margin: '0 0 0.45rem 0', fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Conversación y seguimiento
                </h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                  {selectedTicketDetail.ticket.messages.map((msg) => (
                    <div
                      key={msg.id}
                      style={{
                        padding: '0.75rem 0.9rem',
                        borderRadius: '8px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: msg.authorRole === 'ALUMNO' ? 'var(--bg-alt)' : 'var(--portal-icon-bg)'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.25rem' }}>
                        <strong>{msg.authorLabel} ({msg.authorRole})</strong>
                        <span>{formatDateTimeMexicoCity(msg.createdAt)}</span>
                      </div>
                      <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-main)', whiteSpace: 'pre-wrap' }}>
                        {msg.content}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h4 style={{ margin: '0 0 0.45rem 0', fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-main)' }}>
                  Historial de estados
                </h4>
                <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                  {selectedTicketDetail.ticket.statusHistory.map((h) => (
                    <li key={h.id}>
                      <strong>{SUPPORT_STATUS_LABELS[h.toStatus]}</strong> — {formatDateTimeMexicoCity(h.changedAt)}
                      {h.note ? ` (${h.note})` : ''}
                    </li>
                  ))}
                </ul>
              </div>

              {/* Respuesta del alumno: habilitada ÚNICAMENTE en estado REQUIERE_INFORMACION */}
              {selectedTicketDetail.ticket.status === 'REQUIERE_INFORMACION' && (
                <form
                  onSubmit={handleSendReply}
                  style={{
                    padding: '0.85rem',
                    borderRadius: '8px',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    backgroundColor: 'var(--bg-alt)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.6rem'
                  }}
                >
                  <label
                    htmlFor="soporte-respuesta-alumno"
                    style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-main)' }}
                  >
                    Enviar información adicional solicitada (5 a 2000 caracteres)
                  </label>
                  <textarea
                    id="soporte-respuesta-alumno"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    rows={3}
                    maxLength={2000}
                    placeholder="Escribe la información adicional solicitada..."
                    className="form-control"
                    required
                  />
                  {replyError && (
                    <span style={{ fontSize: '0.82rem', color: '#dc2626', fontWeight: 600 }}>{replyError}</span>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button type="submit" className="btn btn-primary btn-sm">
                      <Send size={14} aria-hidden="true" />
                      <span>Enviar respuesta</span>
                    </button>
                  </div>
                </form>
              )}

              {replySuccess && (
                <div style={{ fontSize: '0.84rem', color: '#059669', fontWeight: 600 }}>
                  {replySuccess}
                </div>
              )}
            </div>

            <div className="modal-footer">
              <button type="button" onClick={handleCloseDetail} className="btn btn-secondary btn-sm">
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
