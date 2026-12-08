// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 1: CARTELERA INTERNA SEGMENTADA POR ROL (FASE P1.5A — 5 ROLES)
// ============================================================================
// - Consulta exclusivamente `get_my_segmented_announcements()` con la época
//   autenticada activa (`SUPABASE_AUTH`).
// - Limpia de inmediato todo estado interno al cerrar sesión o cambiar de usuario.
// - No comparte caché con la cartelera pública ni usa `localStorage`.
// - Revalidación controlada en cambio de visibilidad / foco (throttled) para
//   reflejar publicaciones entre dispositivos sin requerir Supabase Realtime.
// ============================================================================

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Megaphone, Pin, RefreshCw } from 'lucide-react';
import type { AuthSession } from '../../types';
import {
  getAudienceLabel,
  remoteAnnouncementService,
  type RemoteAnnouncementRecord,
  type RemoteAnnouncementService,
} from '../../layer2_business/remoteAnnouncementService';
import { StatusBadge } from './teacher/teacherUi';

export interface RemoteInternalAnnouncementsBannerProps {
  session: AuthSession;
  service?: RemoteAnnouncementService;
  /** Exclusivo para pruebas visuales aisladas (undefined en producción). */
  initialItemsOverride?: RemoteAnnouncementRecord[];
}

const FOCUS_REVALIDATE_MIN_INTERVAL_MS = 60_000;

export const RemoteInternalAnnouncementsBanner: React.FC<
  RemoteInternalAnnouncementsBannerProps
> = ({ session, service = remoteAnnouncementService, initialItemsOverride }) => {
  const authUserId = session.user?.authUserId ?? session.user?.id ?? null;
  const userRole = session.user?.rol ?? null;
  const isRemoteAuth =
    session.isAuthenticated &&
    session.authMode === 'SUPABASE_AUTH' &&
    Boolean(authUserId) &&
    Boolean(userRole);

  const [items, setItems] = useState<RemoteAnnouncementRecord[]>(initialItemsOverride ?? []);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const requestSeqRef = useRef(0);
  const lastFetchedAtRef = useRef(0);

  const loadSegmented = useCallback(async () => {
    if (!isRemoteAuth || initialItemsOverride) return;
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);
    const res = await service.listMySegmentedAnnouncements(session);
    if (seq !== requestSeqRef.current) return;
    if (!res.ok) {
      if (res.code === 'CANCELLED' || res.code === 'NO_ACTIVE_REMOTE_SESSION') {
        setLoading(false);
        return;
      }
      setError(res.error);
      setLoading(false);
      return;
    }
    lastFetchedAtRef.current = Date.now();
    setItems(res.data);
    setLoading(false);
  }, [isRemoteAuth, initialItemsOverride, service, session]);

  useEffect(() => {
    if (initialItemsOverride) {
      setItems(initialItemsOverride);
      return;
    }
    if (!isRemoteAuth) {
      // Limpieza inmediata al cerrar sesión o no estar autenticado
      requestSeqRef.current += 1;
      setItems([]);
      setError(null);
      setExpandedId(null);
      setLoading(false);
      return;
    }

    // Limpiar avisos del usuario anterior inmediatamente antes de cargar los del nuevo titular
    setItems([]);
    setExpandedId(null);
    void loadSegmented();

    const unsub = service.subscribeAnnouncementChanges(() => {
      void loadSegmented();
    });

    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (Date.now() - lastFetchedAtRef.current >= FOCUS_REVALIDATE_MIN_INTERVAL_MS) {
        void loadSegmented();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleVisibilityOrFocus);
      document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    }

    return () => {
      requestSeqRef.current += 1;
      unsub();
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleVisibilityOrFocus);
        document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      }
    };
  }, [isRemoteAuth, authUserId, userRole, initialItemsOverride, loadSegmented, service]);

  if (!isRemoteAuth) return null;
  if (!loading && !error && items.length === 0) return null;

  return (
    <section
      aria-label="Comunicados institucionales para tu rol"
      data-testid="remote-internal-announcements-banner"
      style={{
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border-color)',
        borderLeft: '4px solid var(--ipn-guinda)',
        borderRadius: '8px',
        padding: '0.95rem 1.1rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.75rem',
        minWidth: 0,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.5rem',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
          <Megaphone size={16} color="var(--header-sub-guinda)" />
          <strong style={{ fontSize: '0.9rem', color: 'var(--header-title-color)' }}>
            Comunicados para {userRole}
          </strong>
          <StatusBadge label={`${items.length} vigente${items.length === 1 ? '' : 's'}`} tone="info" />
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => void loadSegmented()}
          disabled={loading}
          style={{ fontSize: '0.76rem' }}
        >
          <RefreshCw size={13} /> {loading ? 'Actualizando…' : 'Actualizar'}
        </button>
      </div>

      {error ? (
        <div
          role="alert"
          style={{
            fontSize: '0.82rem',
            color: 'var(--color-danger)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.6rem',
            flexWrap: 'wrap',
          }}
        >
          <span>{error}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadSegmented()}>
            Reintentar
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
          {items.map((item) => {
            const isOpen = expandedId === item.id;
            return (
              <article
                key={item.id}
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '6px',
                  padding: '0.75rem 0.9rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.4rem',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                    gap: '0.5rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                    {item.fijado && <Pin size={13} color="var(--header-sub-oro)" aria-label="Fijado" />}
                    <StatusBadge
                      label={item.categoria}
                      tone={item.categoria === 'URGENTE' ? 'danger' : 'info'}
                    />
                    {!item.esPublico && <StatusBadge label="Interno" tone="warning" />}
                    <span style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-main)' }}>
                      {item.titulo}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setExpandedId(isOpen ? null : item.id)}
                    style={{ fontSize: '0.75rem' }}
                  >
                    {isOpen ? (
                      <>
                        Ocultar <ChevronUp size={13} />
                      </>
                    ) : (
                      <>
                        Leer detalle <ChevronDown size={13} />
                      </>
                    )}
                  </button>
                </div>

                <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  {item.resumen}
                </p>

                {isOpen && (
                  <div
                    style={{
                      marginTop: '0.25rem',
                      paddingTop: '0.55rem',
                      borderTop: '1px solid var(--border-color)',
                      fontSize: '0.83rem',
                      color: 'var(--text-main)',
                      whiteSpace: 'pre-wrap',
                      lineHeight: 1.6,
                    }}
                  >
                    {item.contenido}
                  </div>
                )}

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.4rem',
                    fontSize: '0.74rem',
                    color: 'var(--text-muted)',
                  }}
                >
                  <span>
                    Por {item.autorNombre} · {item.fechaPublicacion}
                    {item.vigenteHasta ? ` · Vigente hasta ${item.vigenteHasta}` : ''}
                  </span>
                  <div style={{ display: 'flex', gap: '0.25rem', flexWrap: 'wrap' }}>
                    {item.audienciaRoles.map((tok) => (
                      <span key={tok} className="academic-code-pill">
                        {getAudienceLabel(tok)}
                      </span>
                    ))}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
