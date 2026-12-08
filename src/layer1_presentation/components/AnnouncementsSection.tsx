import React, { useState } from 'react';
import { 
  Calendar, 
  Sparkles, 
  AlertTriangle, 
  Pin, 
  Megaphone,
  ChevronRight,
  RefreshCw
} from 'lucide-react';
import type { Announcement, AnnouncementPriority } from '../../types';

interface AnnouncementsSectionProps {
  announcements: Announcement[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  isRemoteMode?: boolean;
}

export const AnnouncementsSection: React.FC<AnnouncementsSectionProps> = ({
  announcements,
  loading = false,
  error = null,
  onRetry,
  isRemoteMode = false,
}) => {
  const [filter, setFilter] = useState<string>('TODOS');
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<Announcement | null>(null);

  const filtered = announcements.filter(a => {
    if (filter === 'TODOS') return true;
    return a.prioridad === filter;
  });

  const getBadgeStyle = (priority: AnnouncementPriority) => {
    switch (priority) {
      case 'URGENTE':
        return { className: 'badge badge-danger', icon: <AlertTriangle size={13} /> };
      case 'CONVOCATORIA':
        return { className: 'badge badge-guinda', icon: <Sparkles size={13} /> };
      case 'EVENTO':
        return { className: 'badge badge-gold', icon: <Calendar size={13} /> };
      default:
        return { className: 'badge badge-guinda', icon: <Megaphone size={13} /> };
    }
  };

  return (
    <section id="convocatorias" style={{ padding: '2.5rem 0' }}>
      <div className="container">
        {/* Encabezado y Filtros */}
        <div style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          marginBottom: '2rem'
        }}>
          <div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', color: 'var(--header-sub-guinda)', fontWeight: 700, fontSize: '0.85rem' }}>
              <Megaphone size={16} /> CONVOCATORIAS Y COMUNICADOS OFICIALES
            </div>
            <h2 style={{ fontSize: '1.85rem', fontWeight: 800, marginTop: '0.2rem', color: 'var(--header-title-color)' }}>
              Cartelera de Lenguas Extranjeras CELEX
            </h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem' }}>
              Consulta avisos de pre-registro, calendario de exámenes de diagnóstico, trámites de titulación y cuentas de pago.
            </p>
          </div>

          {/* Filtro por Categoría de Aviso */}
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
            {['TODOS', 'URGENTE', 'CONVOCATORIA', 'EVENTO', 'GENERAL'].map(p => (
              <button
                key={p}
                onClick={() => setFilter(p)}
                className={`btn btn-sm ${filter === p ? 'btn-primary' : 'btn-secondary'}`}
                style={{ borderRadius: 'var(--radius-full)', fontSize: '0.8rem' }}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        {/* Estado de carga, error de conexión, estado vacío institucional o grid de comunicados */}
        {loading ? (
          <div
            role="status"
            data-testid="announcements-loading"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: 'var(--radius-lg)',
              padding: '2.5rem 1.25rem',
              textAlign: 'center',
              color: 'var(--text-secondary)',
              fontSize: '0.92rem',
            }}
          >
            Cargando convocatorias y comunicados oficiales{isRemoteMode ? ' desde Supabase' : ''}…
          </div>
        ) : error ? (
          <div
            role="alert"
            data-testid="announcements-error"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--color-danger)',
              borderLeft: '4px solid var(--color-danger)',
              borderRadius: 'var(--radius-lg)',
              padding: '1.75rem 1.25rem',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '0.65rem',
            }}
          >
            <AlertTriangle size={28} color="var(--color-danger)" />
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-main)' }}>
              No fue posible cargar las convocatorias oficiales
            </h3>
            <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)', maxWidth: '520px' }}>
              {error}
            </p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="btn btn-secondary btn-sm"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.25rem' }}
              >
                <RefreshCw size={14} /> Reintentar conexión
              </button>
            )}
          </div>
        ) : announcements.length === 0 ? (
          <div
            data-testid="announcements-empty"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px dashed var(--border-color)',
              borderRadius: 'var(--radius-lg)',
              padding: '2.5rem 1.5rem',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '0.6rem',
            }}
          >
            <div
              style={{
                width: '48px',
                height: '48px',
                borderRadius: '50%',
                backgroundColor: 'var(--bg-alt)',
                border: '1px solid var(--border-color)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--header-sub-guinda)',
              }}
            >
              <Megaphone size={22} />
            </div>
            <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
              Por el momento no hay convocatorias o comunicados disponibles
            </h3>
            <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-secondary)', maxWidth: '520px', lineHeight: 1.55 }}>
              Cuando la Coordinación CELEX UPIICSA publique nuevos avisos, convocatorias o fechas de examen, aparecerán automáticamente en esta cartelera.
            </p>
          </div>
        ) : filtered.length === 0 ? (
          <div
            data-testid="announcements-filter-empty"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px dashed var(--border-color)',
              borderRadius: 'var(--radius-lg)',
              padding: '2rem 1.25rem',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '0.6rem',
            }}
          >
            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--text-main)' }}>
              No hay comunicados en la categoría «{filter}»
            </h3>
            <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
              Prueba seleccionando otra categoría o muestra todos los comunicados disponibles.
            </p>
            <button
              type="button"
              onClick={() => setFilter('TODOS')}
              className="btn btn-secondary btn-sm"
            >
              Ver todos los comunicados
            </button>
          </div>
        ) : (
        <div className="announcements-grid">
          {filtered.map(ann => {
            const badge = getBadgeStyle(ann.prioridad);
            return (
              <div
                key={ann.id}
                className="card"
                onClick={() => setSelectedAnnouncement(ann)}
                style={{
                  padding: '1.5rem',
                  display: 'flex',
                  flexDirection: 'column',
                  cursor: 'pointer',
                  borderTop: ann.fijado ? '4px solid var(--ipn-oro)' : ann.prioridad === 'URGENTE' ? '4px solid var(--color-danger)' : '4px solid var(--ipn-guinda)',
                  position: 'relative'
                }}
              >
                {/* Header de la tarjeta */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.85rem' }}>
                  <span className={badge.className}>
                    {badge.icon} {ann.prioridad}
                  </span>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    {ann.fijado && (
                      <span
                        data-testid={`announcement-pinned-${ann.id}`}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.2rem',
                          color: 'var(--header-sub-oro)',
                          fontWeight: 700,
                        }}
                      >
                        <Pin size={13} /> Fijado
                      </span>
                    )}
                    <span>{ann.fechaPublicacion}</span>
                  </div>
                </div>

                <h3 style={{ fontSize: '1.15rem', fontWeight: 700, marginBottom: '0.6rem', lineHeight: 1.35 }}>
                  {ann.titulo}
                </h3>

                <p style={{
                  color: 'var(--text-secondary)',
                  fontSize: '0.875rem',
                  lineHeight: 1.5,
                  marginBottom: '1rem',
                  display: '-webkit-box',
                  WebkitLineClamp: 3,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden'
                }}>
                  {ann.resumen}
                </p>

                <div style={{
                  marginTop: 'auto',
                  paddingTop: '0.75rem',
                  borderTop: '1px solid var(--border-color)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  fontSize: '0.75rem',
                  color: 'var(--text-muted)'
                }}>
                  <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '65%' }}>
                    {ann.autor}
                  </span>
                  <span style={{
                    color: 'var(--nav-active-color)',
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.2rem',
                    flexShrink: 0,
                    whiteSpace: 'nowrap'
                  }}>
                    Leer más <ChevronRight size={14} />
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        )}

        {/* Modal Detalle de Noticia */}
        {selectedAnnouncement && (
          <div className="modal-overlay" onClick={() => setSelectedAnnouncement(null)}>
            <div 
              className="modal-content" 
              style={{ maxWidth: '600px' }} 
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header">
                <div>
                  <span className={getBadgeStyle(selectedAnnouncement.prioridad).className}>
                    {selectedAnnouncement.prioridad}
                  </span>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                    Publicado el {selectedAnnouncement.fechaPublicacion} por {selectedAnnouncement.autor}
                  </div>
                </div>
                <button
                  onClick={() => setSelectedAnnouncement(null)}
                  className="btn btn-secondary btn-sm"
                  style={{ borderRadius: '50%', padding: '0.4rem' }}
                >
                  ✕
                </button>
              </div>

              <div className="modal-body">
                {selectedAnnouncement.imagenUrl && (
                  <img
                    src={selectedAnnouncement.imagenUrl}
                    alt={selectedAnnouncement.titulo}
                    style={{ width: '100%', height: '200px', objectFit: 'cover', borderRadius: 'var(--radius-md)', marginBottom: '1rem' }}
                  />
                )}
                <h2 style={{ fontSize: '1.4rem', fontWeight: 800, marginBottom: '1rem', color: 'var(--header-title-color)' }}>
                  {selectedAnnouncement.titulo}
                </h2>
                <div style={{ color: 'var(--text-main)', fontSize: '0.95rem', lineHeight: 1.6, whiteSpace: 'pre-line' }}>
                  {selectedAnnouncement.contenido}
                </div>
              </div>

              <div className="modal-footer">
                <button onClick={() => setSelectedAnnouncement(null)} className="btn btn-primary">
                  Entendido
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
