// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 1: GESTIÓN REMOTA DE ANUNCIOS Y COMUNICADOS (FASE P1.5A — MIG. 12)
// ============================================================================
// - Exclusivo para roles `COORDINADOR` y `ADMIN` en modo `SUPABASE_AUTH`.
// - Operación íntegra contra RPCs atómicas de Migración 12 con control de
//   concurrencia (`expectedVersion`), idempotencia en creación y auditoría.
// - Renderizado estrictamente seguro en texto plano (sin `dangerouslySetInnerHTML`).
// - Adaptable a escritorio y móvil, modo claro y oscuro, sin desbordamiento global.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  History,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Power,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { AnnouncementPriority, AuthSession } from '../../../types';
import {
  ANNOUNCEMENT_AUDIENCE_OPTIONS,
  ANNOUNCEMENT_CATEGORY_OPTIONS,
  formatMexicoCityIsoDate,
  generateAnnouncementIdempotencyKey,
  getAnnouncementAllowedActions,
  getAudienceLabel,
  remoteAnnouncementService,
  type AnnouncementAudienceToken,
  type AnnouncementEffectiveStatus,
  type RemoteAnnouncementRecord,
  type RemoteAnnouncementsAdminSnapshot,
  type RemoteAnnouncementService,
} from '../../../layer2_business/remoteAnnouncementService';
import {
  ConfirmModal,
  EmptyState,
  SectionHeader,
  StatCard,
  StatusBadge,
} from '../teacher/teacherUi';

export interface RemoteAnnouncementsManagementViewProps {
  session: AuthSession;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
  service?: RemoteAnnouncementService;
  /** Exclusivo para pruebas visuales aisladas con datos ficticios (undefined en producción). */
  initialSnapshotOverride?: RemoteAnnouncementsAdminSnapshot;
}

interface AnnouncementFormState {
  id: string | null;
  expectedVersion: number | null;
  titulo: string;
  resumen: string;
  contenido: string;
  categoria: AnnouncementPriority;
  audienciaRoles: AnnouncementAudienceToken[];
  publishMode: 'BORRADOR' | 'INMEDIATO' | 'PROGRAMADO';
  vigenteDesde: string;
  vigenteHasta: string;
  fijado: boolean;
  idempotencyKey: string;
}

function makeEmptyForm(): AnnouncementFormState {
  return {
    id: null,
    expectedVersion: null,
    titulo: '',
    resumen: '',
    contenido: '',
    categoria: 'CONVOCATORIA',
    audienciaRoles: ['PUBLICO'],
    publishMode: 'BORRADOR',
    vigenteDesde: '',
    vigenteHasta: '',
    fijado: false,
    idempotencyKey: generateAnnouncementIdempotencyKey(),
  };
}

function makeFormFromRecord(rec: RemoteAnnouncementRecord): AnnouncementFormState {
  const publishMode: AnnouncementFormState['publishMode'] =
    rec.estado === 'BORRADOR'
      ? 'BORRADOR'
      : rec.estadoEfectivo === 'PROGRAMADO'
        ? 'PROGRAMADO'
        : 'INMEDIATO';
  return {
    id: rec.id,
    expectedVersion: rec.version,
    titulo: rec.titulo,
    resumen: rec.resumen,
    contenido: rec.contenido,
    categoria: rec.categoria,
    audienciaRoles: [...rec.audienciaRoles],
    publishMode,
    vigenteDesde: rec.vigenteDesde ?? '',
    vigenteHasta: rec.vigenteHasta ?? '',
    fijado: rec.fijado,
    idempotencyKey: generateAnnouncementIdempotencyKey(),
  };
}

function getEffectiveStatusBadge(status: AnnouncementEffectiveStatus): {
  label: string;
  tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral';
} {
  switch (status) {
    case 'PUBLICADO':
      return { label: 'Publicado', tone: 'success' };
    case 'PROGRAMADO':
      return { label: 'Programado', tone: 'info' };
    case 'BORRADOR':
      return { label: 'Borrador', tone: 'warning' };
    case 'VENCIDO':
      return { label: 'Vencido', tone: 'neutral' };
    case 'INACTIVO':
      return { label: 'Inactivo', tone: 'danger' };
  }
}

function getCategoryLabel(cat: AnnouncementPriority): string {
  return ANNOUNCEMENT_CATEGORY_OPTIONS.find((c) => c.value === cat)?.label ?? cat;
}

function formatValidityWindow(desde: string | null, hasta: string | null): string {
  if (!desde && !hasta) return 'Sin límite de vigencia';
  if (desde && !hasta) return `Desde ${desde}`;
  if (!desde && hasta) return `Hasta ${hasta}`;
  return `${desde} al ${hasta}`;
}

export const RemoteAnnouncementsManagementView: React.FC<
  RemoteAnnouncementsManagementViewProps
> = ({
  session,
  onSuccess,
  onError,
  service = remoteAnnouncementService,
  initialSnapshotOverride,
}) => {
  const role = session.user?.rol;
  const isAuthorized =
    session.isAuthenticated &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.user !== null &&
    (role === 'COORDINADOR' || role === 'ADMIN');

  const [snapshot, setSnapshot] = useState<RemoteAnnouncementsAdminSnapshot | null>(
    initialSnapshotOverride ?? null
  );
  const [loading, setLoading] = useState<boolean>(!initialSnapshotOverride);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  // Filtros
  const [search, setSearch] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('TODAS');
  const [statusFilter, setStatusFilter] = useState<string>('TODOS');
  const [audienceFilter, setAudienceFilter] = useState<string>('TODAS');

  // Formulario y vista previa
  const [formOpen, setFormOpen] = useState<boolean>(false);
  const [formState, setFormState] = useState<AnnouncementFormState>(makeEmptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState<boolean>(false);
  const [showHistory, setShowHistory] = useState<boolean>(false);

  // Confirmación modal para acciones relevantes (publicar / desactivar / reactivar)
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const loadSeqRef = useRef(0);

  const loadSnapshot = useCallback(async () => {
    if (!isAuthorized || initialSnapshotOverride) return;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError(null);
    const res = await service.loadAdminSnapshot(session);
    if (seq !== loadSeqRef.current) return;
    if (!res.ok) {
      if (res.code === 'CANCELLED') return;
      setLoadError(res.error);
      setLoading(false);
      return;
    }
    setSnapshot(res.data);
    setLoading(false);
  }, [isAuthorized, initialSnapshotOverride, service, session]);

  useEffect(() => {
    if (!isAuthorized || initialSnapshotOverride) return;
    void loadSnapshot();
    const unsub = service.subscribeAnnouncementChanges(() => {
      void loadSnapshot();
    });
    return () => {
      unsub();
    };
  }, [isAuthorized, initialSnapshotOverride, loadSnapshot, service]);

  const filteredItems = useMemo(() => {
    const items = snapshot?.announcements ?? [];
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter !== 'TODAS' && item.categoria !== categoryFilter) return false;
      if (statusFilter !== 'TODOS' && item.estadoEfectivo !== statusFilter) return false;
      if (
        audienceFilter !== 'TODAS' &&
        !item.audienciaRoles.includes(audienceFilter as AnnouncementAudienceToken)
      ) {
        return false;
      }
      if (!q) return true;
      return `${item.titulo} ${item.resumen} ${item.contenido} ${item.autorNombre}`
        .toLowerCase()
        .includes(q);
    });
  }, [snapshot, search, categoryFilter, statusFilter, audienceFilter]);

  const hasActiveFilters =
    search.trim().length > 0 ||
    categoryFilter !== 'TODAS' ||
    statusFilter !== 'TODOS' ||
    audienceFilter !== 'TODAS';

  if (!isAuthorized) {
    return (
      <div
        role="alert"
        data-testid="remote-announcements-denied"
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '2rem',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '0.65rem',
        }}
      >
        <ShieldAlert size={32} color="var(--ipn-guinda)" />
        <h3 style={{ margin: 0, color: 'var(--header-title-color)' }}>
          Acceso restringido a Coordinación y Administración
        </h3>
        <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)', maxWidth: '520px' }}>
          La administración de anuncios y comunicados requiere sesión activa en Supabase Auth con rol{' '}
          <strong>COORDINADOR</strong> o <strong>ADMIN</strong>.
        </p>
      </div>
    );
  }

  const openCreateForm = () => {
    setFormState(makeEmptyForm());
    setFormError(null);
    setShowPreview(false);
    setFormOpen(true);
  };

  const openEditForm = (rec: RemoteAnnouncementRecord) => {
    setFormState(makeFormFromRecord(rec));
    setFormError(null);
    setShowPreview(false);
    setFormOpen(true);
  };

  const toggleAudience = (token: AnnouncementAudienceToken) => {
    setFormState((prev) => {
      const exists = prev.audienciaRoles.includes(token);
      const next = exists
        ? prev.audienciaRoles.filter((t) => t !== token)
        : [...prev.audienciaRoles, token];
      return { ...prev, audienciaRoles: next };
    });
  };

  const executeSave = async () => {
    const todayMx = snapshot?.serverDateMx || formatMexicoCityIsoDate();
    if (formState.publishMode === 'PROGRAMADO') {
      if (!formState.vigenteDesde) {
        setFormError('Para programar un anuncio debes definir la fecha de inicio de vigencia.');
        return;
      }
      if (formState.vigenteDesde <= todayMx) {
        setFormError(
          `La fecha de inicio de un anuncio programado debe ser posterior a hoy (${todayMx}). Para publicarlo hoy, selecciona "Publicar inmediatamente".`
        );
        return;
      }
    }

    setSaving(true);
    setFormError(null);
    const estado = formState.publishMode === 'BORRADOR' ? 'BORRADOR' : 'PUBLICADO';
    const res = await service.saveAnnouncement(session, {
      id: formState.id,
      expectedVersion: formState.expectedVersion,
      titulo: formState.titulo,
      resumen: formState.resumen,
      contenido: formState.contenido,
      categoria: formState.categoria,
      audienciaRoles: formState.audienciaRoles,
      estado,
      vigenteDesde: formState.vigenteDesde || null,
      vigenteHasta: formState.vigenteHasta || null,
      fijado: estado === 'PUBLICADO' ? formState.fijado : false,
      fechaPublicacion:
        formState.publishMode === 'PROGRAMADO'
          ? formState.vigenteDesde || null
          : todayMx,
      idempotencyKey: formState.id ? null : formState.idempotencyKey,
    });
    setSaving(false);

    if (!res.ok) {
      setFormError(res.error);
      onError(res.error);
      return;
    }

    setFormOpen(false);
    setFormState(makeEmptyForm());
    onSuccess(res.message || 'Anuncio guardado correctamente.');
    await loadSnapshot();
  };

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (formState.publishMode === 'INMEDIATO' || formState.publishMode === 'PROGRAMADO') {
      const targetAudienceText = formState.audienciaRoles.map(getAudienceLabel).join(', ');
      setConfirmState({
        title:
          formState.publishMode === 'PROGRAMADO'
            ? 'Confirmar programación del anuncio'
            : 'Confirmar publicación del anuncio',
        message:
          formState.publishMode === 'PROGRAMADO'
            ? `El anuncio "${formState.titulo.trim()}" quedará programado para mostrarse a [${targetAudienceText}] a partir del ${formState.vigenteDesde || '(fecha pendiente)'}.`
            : `El anuncio "${formState.titulo.trim()}" será visible de inmediato para [${targetAudienceText}].`,
        confirmLabel:
          formState.publishMode === 'PROGRAMADO' ? 'Programar publicación' : 'Publicar ahora',
        onConfirm: async () => {
          setConfirmState(null);
          await executeSave();
        },
      });
      return;
    }
    void executeSave();
  };

  const handleTogglePin = (rec: RemoteAnnouncementRecord) => {
    const nextPinned = !rec.fijado;
    setConfirmState({
      title: nextPinned ? 'Fijar anuncio en cartelera' : 'Desfijar anuncio',
      message: nextPinned
        ? `¿Deseas fijar "${rec.titulo}" para que aparezca al inicio de la cartelera correspondiente?`
        : `¿Deseas quitar el fijado de "${rec.titulo}"?`,
      confirmLabel: nextPinned ? 'Fijar anuncio' : 'Desfijar',
      onConfirm: async () => {
        setConfirmState(null);
        setSaving(true);
        const res = await service.togglePinAnnouncement(session, rec, nextPinned);
        setSaving(false);
        if (!res.ok) {
          onError(res.error);
          return;
        }
        onSuccess(nextPinned ? 'Anuncio fijado correctamente.' : 'Anuncio desfijado correctamente.');
        await loadSnapshot();
      },
    });
  };

  const handleToggleActive = (rec: RemoteAnnouncementRecord, nextActive: boolean) => {
    const actions = getAnnouncementAllowedActions(rec);
    if (nextActive && !actions.canReactivate) return;
    if (!nextActive && !actions.canDeactivate) return;

    const unpinNotice =
      !nextActive && rec.fijado
        ? ' Al desactivarlo se retirará automáticamente el fijado (registrado en bitácora); podrás volver a fijarlo si lo reactivas.'
        : '';

    setConfirmState({
      title: nextActive ? 'Reactivar anuncio' : 'Desactivar anuncio',
      message: nextActive
        ? `¿Confirmas reactivar "${rec.titulo}"? Volverá a mostrarse en su audiencia autorizada si su vigencia está activa, conservando su contenido, audiencia e historial (versión actual v${rec.version}).`
        : `¿Confirmas desactivar lógicamente "${rec.titulo}"? Dejará de mostrarse en carteleras pero se conservará íntegro en el historial (no se elimina permanentemente).${unpinNotice}`,
      confirmLabel: nextActive ? 'Reactivar' : 'Desactivar',
      danger: !nextActive,
      onConfirm: async () => {
        setConfirmState(null);
        setSaving(true);
        const res = await service.setAnnouncementActive(session, rec, nextActive);
        setSaving(false);
        if (!res.ok) {
          onError(res.error);
          if (res.code === 'CONCURRENCY_CONFLICT') {
            await loadSnapshot();
          }
          return;
        }
        onSuccess(res.message || 'Estado actualizado correctamente.');
        await loadSnapshot();
      },
    });
  };

  const counts = snapshot?.counts ?? {
    total: 0,
    published: 0,
    scheduled: 0,
    drafts: 0,
    expired: 0,
    inactive: 0,
  };

  return (
    <div
      className="academic-view-root"
      data-testid="remote-announcements-management"
      style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}
    >
      <SectionHeader
        title="Anuncios y comunicados"
        subtitle={`Gestión remota en public.anuncios_celex (${role}) · Fecha servidor (CDMX): ${snapshot?.serverDateMx ?? formatMexicoCityIsoDate()}`}
        action={
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowHistory((v) => !v)}
            >
              <History size={14} /> {showHistory ? 'Ocultar historial' : `Historial (${snapshot?.auditEvents.length ?? 0})`}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void loadSnapshot()}
              disabled={loading || saving}
            >
              <RefreshCw size={14} /> Actualizar
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={openCreateForm}
              disabled={saving}
              data-testid="btn-new-announcement"
            >
              <Plus size={15} /> Nuevo anuncio
            </button>
          </div>
        }
      />

      {loadError && (
        <div
          role="alert"
          style={{
            backgroundColor: 'var(--color-danger-bg)',
            border: '1px solid var(--color-danger)',
            borderRadius: '8px',
            padding: '0.85rem 1rem',
            color: 'var(--text-main)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.75rem',
            flexWrap: 'wrap',
            fontSize: '0.85rem',
          }}
        >
          <span>{loadError}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadSnapshot()}>
            Reintentar
          </button>
        </div>
      )}

      {/* Indicadores por estado */}
      <div className="academic-kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(145px, 100%), 1fr))' }}>
        <StatCard label="Publicados" value={counts.published} tone="success" />
        <StatCard label="Programados" value={counts.scheduled} tone="info" />
        <StatCard label="Borradores" value={counts.drafts} tone="oro" />
        <StatCard label="Vencidos" value={counts.expired} />
        <StatCard label="Inactivos" value={counts.inactive} tone="guinda" />
      </div>

      {/* Buscador y filtros */}
      <div className="academic-filter-bar">
        <div className="academic-filter-grid">
          <div className="academic-filter-field">
            <label htmlFor="ann-filter-search" className="academic-filter-label">
              Buscar comunicado
            </label>
            <div style={{ position: 'relative' }}>
              <Search
                size={14}
                style={{
                  position: 'absolute',
                  left: '10px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                }}
              />
              <input
                id="ann-filter-search"
                type="text"
                className="input-field"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Título, resumen, contenido o autor..."
                style={{ paddingLeft: '2rem', width: '100%' }}
              />
            </div>
          </div>

          <div className="academic-filter-field">
            <label htmlFor="ann-filter-category" className="academic-filter-label">
              Categoría
            </label>
            <select
              id="ann-filter-category"
              className="academic-filter-select"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="TODAS">Todas las categorías</option>
              {ANNOUNCEMENT_CATEGORY_OPTIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div className="academic-filter-field">
            <label htmlFor="ann-filter-status" className="academic-filter-label">
              Estado efectivo
            </label>
            <select
              id="ann-filter-status"
              className="academic-filter-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="TODOS">Todos los estados</option>
              <option value="PUBLICADO">Publicado</option>
              <option value="PROGRAMADO">Programado</option>
              <option value="BORRADOR">Borrador</option>
              <option value="VENCIDO">Vencido</option>
              <option value="INACTIVO">Inactivo</option>
            </select>
          </div>

          <div className="academic-filter-field">
            <label htmlFor="ann-filter-audience" className="academic-filter-label">
              Audiencia
            </label>
            <select
              id="ann-filter-audience"
              className="academic-filter-select"
              value={audienceFilter}
              onChange={(e) => setAudienceFilter(e.target.value)}
            >
              <option value="TODAS">Todas las audiencias</option>
              {ANNOUNCEMENT_AUDIENCE_OPTIONS.map((a) => (
                <option key={a.token} value={a.token}>
                  {a.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {hasActiveFilters && (
          <div style={{ marginTop: '0.65rem', display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setSearch('');
                setCategoryFilter('TODAS');
                setStatusFilter('TODOS');
                setAudienceFilter('TODAS');
              }}
            >
              Limpiar filtros
            </button>
          </div>
        )}
      </div>

      {/* Formulario de creación / edición con vista previa */}
      {formOpen && (
        <form
          onSubmit={handleSubmitForm}
          data-testid="announcement-editor-form"
          className="academic-surface-card"
          style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.02rem', color: 'var(--header-title-color)' }}>
                {formState.id
                  ? `Editar anuncio (v${formState.expectedVersion})`
                  : 'Nuevo anuncio institucional'}
              </h3>
              <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                La autoría y el control de versiones se verifican automáticamente en el servidor. No se permite HTML arbitrario.
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShowPreview((p) => !p)}
              >
                <Eye size={14} /> {showPreview ? 'Volver al editor' : 'Vista previa'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setFormOpen(false)}
                aria-label="Cerrar formulario"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {formError && (
            <div
              role="alert"
              style={{
                backgroundColor: 'var(--color-danger-bg)',
                border: '1px solid var(--color-danger)',
                borderRadius: '6px',
                padding: '0.7rem 0.9rem',
                fontSize: '0.83rem',
                color: 'var(--text-main)',
              }}
            >
              {formError}
            </div>
          )}

          {showPreview ? (
            <div
              data-testid="announcement-preview-card"
              style={{
                backgroundColor: 'var(--bg-alt)',
                border: '1px solid var(--border-color)',
                borderLeft: formState.fijado ? '4px solid var(--ipn-guinda)' : '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '1.15rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.65rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <StatusBadge
                    label={getCategoryLabel(formState.categoria)}
                    tone={formState.categoria === 'URGENTE' ? 'danger' : 'info'}
                  />
                  {formState.fijado && formState.publishMode !== 'BORRADOR' && (
                    <StatusBadge label="Fijado" tone="warning" />
                  )}
                  <StatusBadge
                    label={
                      formState.publishMode === 'BORRADOR'
                        ? 'Borrador'
                        : formState.publishMode === 'PROGRAMADO'
                          ? 'Programado'
                          : 'Publicación inmediata'
                    }
                    tone={formState.publishMode === 'BORRADOR' ? 'warning' : 'success'}
                  />
                </div>
                <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  {formatValidityWindow(formState.vigenteDesde || null, formState.vigenteHasta || null)}
                </span>
              </div>
              <h4
                style={{
                  margin: 0,
                  fontSize: '1.08rem',
                  color: 'var(--header-title-color)',
                  overflowWrap: 'anywhere',
                  wordBreak: 'break-word',
                }}
              >
                {formState.titulo.trim() || '(Sin título)'}
              </h4>
              <p
                style={{
                  margin: 0,
                  fontSize: '0.88rem',
                  fontWeight: 600,
                  color: 'var(--text-secondary)',
                  overflowWrap: 'anywhere',
                  wordBreak: 'break-word',
                }}
              >
                {formState.resumen.trim() || '(Sin resumen)'}
              </p>
              <div
                style={{
                  fontSize: '0.86rem',
                  color: 'var(--text-main)',
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                  wordBreak: 'break-word',
                  lineHeight: 1.6,
                  borderTop: '1px solid var(--border-color)',
                  paddingTop: '0.65rem',
                }}
              >
                {formState.contenido.trim() || '(Sin contenido)'}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                <span>Audiencia:</span>
                {formState.audienciaRoles.map((tok) => (
                  <span key={tok} className="academic-code-pill">
                    {getAudienceLabel(tok)}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <div className="ann-editor-top-grid">
                <div className="academic-filter-field">
                  <label htmlFor="ann-title" className="academic-filter-label">
                    Título (3–180 caracteres) *
                  </label>
                  <input
                    id="ann-title"
                    type="text"
                    className="input-field"
                    maxLength={180}
                    required
                    value={formState.titulo}
                    onChange={(e) => setFormState((p) => ({ ...p, titulo: e.target.value }))}
                    placeholder="Ej. Convocatoria de Prerregistro CELEX 2027-1"
                  />
                </div>

                <div className="academic-filter-field">
                  <label htmlFor="ann-category" className="academic-filter-label">
                    Categoría *
                  </label>
                  <select
                    id="ann-category"
                    className="academic-filter-select"
                    value={formState.categoria}
                    onChange={(e) =>
                      setFormState((p) => ({ ...p, categoria: e.target.value as AnnouncementPriority }))
                    }
                  >
                    {ANNOUNCEMENT_CATEGORY_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="academic-filter-field">
                <label htmlFor="ann-summary" className="academic-filter-label">
                  Resumen ejecutivo (3–500 caracteres) *
                </label>
                <textarea
                  id="ann-summary"
                  className="input-field"
                  rows={2}
                  maxLength={500}
                  required
                  value={formState.resumen}
                  onChange={(e) => setFormState((p) => ({ ...p, resumen: e.target.value }))}
                  placeholder="Síntesis breve visible en la tarjeta principal de cartelera."
                />
              </div>

              <div className="academic-filter-field">
                <label htmlFor="ann-content" className="academic-filter-label">
                  Contenido completo (10–6000 caracteres, texto plano) *
                </label>
                <textarea
                  id="ann-content"
                  className="input-field"
                  rows={5}
                  maxLength={6000}
                  required
                  value={formState.contenido}
                  onChange={(e) => setFormState((p) => ({ ...p, contenido: e.target.value }))}
                  placeholder="Detalle completo del comunicado, fechas relevantes o instrucciones operativas."
                />
              </div>

              {/* Selector de audiencia */}
              <div>
                <div className="academic-filter-label" style={{ marginBottom: '0.45rem' }}>
                  Destinatarios autorizados (selecciona al menos uno) *
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                  {ANNOUNCEMENT_AUDIENCE_OPTIONS.map((opt) => {
                    const checked = formState.audienciaRoles.includes(opt.token);
                    return (
                      <label
                        key={opt.token}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.4rem',
                          padding: '0.4rem 0.7rem',
                          borderRadius: '999px',
                          border: `1px solid ${checked ? 'var(--ipn-guinda)' : 'var(--border-color)'}`,
                          backgroundColor: checked ? 'var(--portal-icon-bg)' : 'var(--bg-alt)',
                          color: 'var(--text-main)',
                          fontSize: '0.8rem',
                          fontWeight: checked ? 700 : 500,
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAudience(opt.token)}
                        />
                        <span>{opt.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Modo de publicación y vigencia */}
              <div className="academic-filter-grid">
                <div className="academic-filter-field">
                  <label htmlFor="ann-publish-mode" className="academic-filter-label">
                    Modalidad de publicación
                  </label>
                  <select
                    id="ann-publish-mode"
                    className="academic-filter-select"
                    value={formState.publishMode}
                    onChange={(e) =>
                      setFormState((p) => ({
                        ...p,
                        publishMode: e.target.value as AnnouncementFormState['publishMode'],
                      }))
                    }
                  >
                    <option value="BORRADOR">Guardar como borrador (no visible)</option>
                    <option value="INMEDIATO">Publicar inmediatamente</option>
                    <option value="PROGRAMADO">Programar publicación (fecha futura)</option>
                  </select>
                </div>

                <div className="academic-filter-field">
                  <label htmlFor="ann-valid-from" className="academic-filter-label">
                    Inicio de vigencia (CDMX)
                  </label>
                  <input
                    id="ann-valid-from"
                    type="date"
                    className="input-field"
                    value={formState.vigenteDesde}
                    onChange={(e) => setFormState((p) => ({ ...p, vigenteDesde: e.target.value }))}
                  />
                </div>

                <div className="academic-filter-field">
                  <label htmlFor="ann-valid-until" className="academic-filter-label">
                    Fin de vigencia (CDMX, opcional)
                  </label>
                  <input
                    id="ann-valid-until"
                    type="date"
                    className="input-field"
                    value={formState.vigenteHasta}
                    onChange={(e) => setFormState((p) => ({ ...p, vigenteHasta: e.target.value }))}
                  />
                </div>
              </div>

              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  fontSize: '0.84rem',
                  color: 'var(--text-main)',
                  cursor: formState.publishMode === 'BORRADOR' ? 'not-allowed' : 'pointer',
                  opacity: formState.publishMode === 'BORRADOR' ? 0.6 : 1,
                }}
              >
                <input
                  type="checkbox"
                  checked={formState.fijado && formState.publishMode !== 'BORRADOR'}
                  disabled={formState.publishMode === 'BORRADOR'}
                  onChange={(e) => setFormState((p) => ({ ...p, fijado: e.target.checked }))}
                />
                <span>Fijar este anuncio al principio de la cartelera (solo anuncios publicados o programados)</span>
              </label>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '0.55rem',
              flexWrap: 'wrap',
              borderTop: '1px solid var(--border-color)',
              paddingTop: '0.85rem',
            }}
          >
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setFormOpen(false)}
              disabled={saving}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={saving}
              data-testid="btn-submit-announcement"
            >
              {saving
                ? 'Guardando…'
                : formState.publishMode === 'BORRADOR'
                  ? 'Guardar borrador'
                  : formState.publishMode === 'PROGRAMADO'
                    ? 'Programar anuncio'
                    : formState.id
                      ? 'Guardar cambios'
                      : 'Publicar anuncio'}
            </button>
          </div>
        </form>
      )}

      {/* Listado principal (tabla en escritorio >=1024px, tarjetas en móvil/tablet <1024px) */}
      {loading ? (
        <div
          role="status"
          className="academic-surface-card"
          style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)' }}
        >
          Sincronizando anuncios y comunicados desde Supabase…
        </div>
      ) : filteredItems.length === 0 ? (
        <EmptyState
          title={hasActiveFilters ? 'Sin coincidencias en los filtros' : 'Aún no hay anuncios registrados'}
          description={
            hasActiveFilters
              ? 'Ajusta el buscador o los filtros de categoría, estado o audiencia para ver otros comunicados.'
              : 'Utiliza "Nuevo anuncio" para crear borradores, programar comunicados o publicar avisos oficiales.'
          }
        />
      ) : (
        <>
          <div className="ann-desktop-table-wrap academic-surface-card" style={{ padding: 0, overflow: 'hidden' }}>
            <table className="ann-table">
              <thead>
                <tr>
                  <th className="ann-col-main">Anuncio</th>
                  <th className="ann-col-status">Estado y categoría</th>
                  <th className="ann-col-audience">Audiencia</th>
                  <th className="ann-col-validity">Vigencia (CDMX)</th>
                  <th className="ann-col-author">Autoría / Versión</th>
                  <th className="ann-col-actions">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  const badge = getEffectiveStatusBadge(item.estadoEfectivo);
                  const actions = getAnnouncementAllowedActions(item);
                  return (
                    <tr key={item.id} data-testid={`announcement-row-${item.id}`}>
                      <td className="ann-col-main">
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.35rem' }}>
                            {item.fijado && (
                              <Pin
                                size={13}
                                color="var(--header-sub-oro)"
                                aria-label="Fijado"
                                style={{ flexShrink: 0, marginTop: '3px' }}
                              />
                            )}
                            <span className="ann-title-text">{item.titulo}</span>
                          </div>
                          <span className="ann-summary-text">{item.resumen}</span>
                        </div>
                      </td>
                      <td className="ann-col-status">
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', alignItems: 'flex-start' }}>
                          <StatusBadge label={badge.label} tone={badge.tone} />
                          <StatusBadge
                            label={getCategoryLabel(item.categoria)}
                            tone={item.categoria === 'URGENTE' ? 'danger' : 'info'}
                          />
                          {item.fijado && <StatusBadge label="Fijado" tone="warning" />}
                        </div>
                      </td>
                      <td className="ann-col-audience">
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem' }}>
                          {item.audienciaRoles.map((tok) => (
                            <span key={tok} className="academic-code-pill">
                              {getAudienceLabel(tok)}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="ann-col-validity" style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                        {formatValidityWindow(item.vigenteDesde, item.vigenteHasta)}
                      </td>
                      <td className="ann-col-author" style={{ fontSize: '0.77rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                        <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>{item.autorNombre}</div>
                        <div>v{item.version} · {item.updatedByNombre || item.autorNombre}</div>
                      </td>
                      <td className="ann-col-actions">
                        <div className="ann-actions-stack">
                          {actions.canEdit && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => openEditForm(item)}
                              disabled={saving}
                            >
                              <Pencil size={13} /> Editar
                            </button>
                          )}
                          {actions.canTogglePin && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => handleTogglePin(item)}
                              disabled={saving}
                              title={item.fijado ? 'Desfijar anuncio' : 'Fijar anuncio'}
                            >
                              {item.fijado ? <PinOff size={13} /> : <Pin size={13} />}
                              {item.fijado ? 'Desfijar' : 'Fijar'}
                            </button>
                          )}
                          {actions.canDeactivate && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => handleToggleActive(item, false)}
                              disabled={saving}
                              title="Desactivar lógicamente"
                            >
                              <Power size={13} /> Desactivar
                            </button>
                          )}
                          {actions.canReactivate && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => handleToggleActive(item, true)}
                              disabled={saving}
                              title="Reactivar anuncio"
                            >
                              <CheckCircle2 size={13} /> Reactivar
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="ann-cards-list">
            {filteredItems.map((item) => {
              const badge = getEffectiveStatusBadge(item.estadoEfectivo);
              const actions = getAnnouncementAllowedActions(item);
              const cardClass =
                item.estadoEfectivo === 'PUBLICADO'
                  ? 'academic-mobile-card is-published'
                  : item.estadoEfectivo === 'BORRADOR'
                    ? 'academic-mobile-card is-draft'
                    : 'academic-mobile-card is-pending';
              return (
                <article key={item.id} className={cardClass} data-testid={`announcement-card-${item.id}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
                      <StatusBadge label={badge.label} tone={badge.tone} />
                      <StatusBadge
                        label={getCategoryLabel(item.categoria)}
                        tone={item.categoria === 'URGENTE' ? 'danger' : 'info'}
                      />
                      {item.fijado && <StatusBadge label="Fijado" tone="warning" />}
                    </div>
                    <span className="academic-code-pill">v{item.version}</span>
                  </div>

                  <div className="ann-title-text" style={{ fontSize: '0.95rem' }}>
                    {item.titulo}
                  </div>
                  <p className="ann-summary-text" style={{ margin: 0, fontSize: '0.82rem' }}>
                    {item.resumen}
                  </p>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
                    {item.audienciaRoles.map((tok) => (
                      <span key={tok} className="academic-code-pill">
                        {getAudienceLabel(tok)}
                      </span>
                    ))}
                  </div>

                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: '0.2rem', overflowWrap: 'anywhere' }}>
                    <span><strong>Vigencia:</strong> {formatValidityWindow(item.vigenteDesde, item.vigenteHasta)}</span>
                    <span><strong>Autoría:</strong> {item.autorNombre}</span>
                  </div>

                  <div className="ann-card-actions">
                    {actions.canEdit && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openEditForm(item)}
                        disabled={saving}
                      >
                        <Pencil size={13} /> Editar
                      </button>
                    )}
                    {actions.canTogglePin && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleTogglePin(item)}
                        disabled={saving}
                      >
                        {item.fijado ? <PinOff size={13} /> : <Pin size={13} />}
                        {item.fijado ? 'Desfijar' : 'Fijar'}
                      </button>
                    )}
                    {actions.canDeactivate && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleToggleActive(item, false)}
                        disabled={saving}
                      >
                        <Power size={13} /> Desactivar
                      </button>
                    )}
                    {actions.canReactivate && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => handleToggleActive(item, true)}
                        disabled={saving}
                      >
                        <CheckCircle2 size={13} /> Reactivar
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* Historial acotado de auditoría (COORDINADOR y ADMIN vía get_scoped_academic_audit_history('ANNOUNCEMENTS')) */}
      {showHistory && (
        <div className="academic-surface-card" data-testid="announcement-audit-history">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <h3 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--header-title-color)' }}>
              Historial acotado de cambios en anuncios ({snapshot?.auditEvents.length ?? 0})
            </h3>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
              Trazabilidad SERVER_VERIFIED en bitacora_auditoria_udi
            </span>
          </div>
          {!snapshot?.auditEvents.length ? (
            <EmptyState
              title="Sin eventos registrados todavía"
              description="Los movimientos de creación, publicación, programación, fijado, desactivación y reactivación aparecerán aquí."
            />
          ) : (
            <>
              <div className="ann-audit-desktop" style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden' }}>
                <table className="ann-audit-table">
                  <thead>
                    <tr>
                      <th className="ann-audit-col-date">Fecha</th>
                      <th className="ann-audit-col-action">Acción</th>
                      <th className="ann-audit-col-actor">Responsable</th>
                      <th className="ann-audit-col-detail">Detalles</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.auditEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td className="ann-audit-col-date">{ev.timestamp}</td>
                        <td className="ann-audit-col-action">
                          <code className="ann-audit-code">{ev.accion}</code>
                        </td>
                        <td className="ann-audit-col-actor">
                          <div style={{ fontWeight: 600, color: 'var(--text-main)' }}>{ev.usuario}</div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>{ev.rol}</div>
                        </td>
                        <td className="ann-audit-col-detail">{ev.detalles}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="ann-audit-cards">
                {snapshot.auditEvents.map((ev) => (
                  <article
                    key={ev.id}
                    style={{
                      backgroundColor: 'var(--bg-alt)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '8px',
                      padding: '0.75rem 0.85rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.4rem',
                      minWidth: 0,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <code className="ann-audit-code">{ev.accion}</code>
                      <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                        {ev.timestamp}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-main)', fontWeight: 600, overflowWrap: 'anywhere' }}>
                      {ev.usuario} <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>({ev.rol})</span>
                    </div>
                    <div style={{ fontSize: '0.79rem', color: 'var(--text-secondary)', lineHeight: 1.45, overflowWrap: 'anywhere' }}>
                      {ev.detalles}
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {confirmState && (
        <ConfirmModal
          isOpen={true}
          title={confirmState.title}
          message={confirmState.message}
          confirmLabel={confirmState.confirmLabel}
          onConfirm={() => void confirmState.onConfirm()}
          onCancel={() => setConfirmState(null)}
        />
      )}
    </div>
  );
};
