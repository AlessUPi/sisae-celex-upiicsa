// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 1: CATÁLOGO REMOTO DE IDIOMAS (FASE P1.3C — SUPABASE_AUTH)
// ============================================================================
// - Gestión exclusiva para COORDINADOR y ADMIN verificados por Supabase Auth.
// - Consume exclusivamente `remoteCatalogService` (`public.idiomas_celex`,
//   `public.rename_language_atomic()` y `public.bitacora_auditoria_udi`).
// - Sin fallback a `DEMO_ISOLATED`, sin eliminación física, con vista previa
//   de banderas/alternativa genérica, confirmaciones, modo claro/oscuro y móvil.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, Search, ShieldAlert, X } from 'lucide-react';
import type { AcademicLanguage, AuditSecurityLog, AuthSession } from '../../../types';
import {
  buildLanguageDeactivationWarning,
  type LanguageCatalogRowSummary,
} from '../../../layer2_business/coordinationService';
import {
  canRoleManageRemoteLanguages,
  filterRemoteLanguageRows,
  remoteCatalogService,
  type RemoteCatalogService,
} from '../../../layer2_business/remoteCatalogService';
import type { RemoteCatalogErrorCode } from '../../../layer3_data/remoteCatalogRepository';
import { formatDateTimeMexicoCity } from '../../../utils/dateFormatter';
import {
  LANGUAGE_VISUAL_OPTIONS,
  resolveLanguageVisual,
} from '../../../utils/languageVisuals';
import {
  ConfirmModal,
  EmptyState,
  InlineNotice,
  SectionHeader,
  StatCard,
  StatusBadge,
} from '../teacher/teacherUi';

export interface RemoteLanguagesCatalogViewProps {
  session: AuthSession;
  service?: RemoteCatalogService;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

export const RemoteLanguagesCatalogView: React.FC<RemoteLanguagesCatalogViewProps> = ({
  session,
  service = remoteCatalogService,
  onSuccess,
  onError,
}) => {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<{ code: RemoteCatalogErrorCode; message: string } | null>(null);
  const [allRows, setAllRows] = useState<LanguageCatalogRowSummary[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditSecurityLog[]>([]);

  const [search, setSearch] = useState('');
  const [estadoFilter, setEstadoFilter] = useState<'TODOS' | 'ACTIVO' | 'INACTIVO'>('TODOS');
  const [formMode, setFormMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingRow, setEditingRow] = useState<LanguageCatalogRowSummary | null>(null);
  const [nombre, setNombre] = useState('');
  const [codigo, setCodigo] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [flagAssetId, setFlagAssetId] = useState('');
  const [formLocalError, setFormLocalError] = useState<string | null>(null);
  const [confirmRenamePending, setConfirmRenamePending] = useState(false);

  const [confirmToggle, setConfirmToggle] = useState<{
    row: LanguageCatalogRowSummary;
    nextActive: boolean;
  } | null>(null);

  const isAuthorizedRemoteManager =
    session.isAuthenticated &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.user !== null &&
    canRoleManageRemoteLanguages(session.user.rol);

  const loadCatalog = useCallback(async () => {
    if (!isAuthorizedRemoteManager) return;
    setLoading(true);
    setLoadError(null);
    const res = await service.loadLanguagesCatalog(session);
    if (!res.ok) {
      setLoadError({ code: res.code, message: res.error });
      setLoading(false);
      return;
    }
    setAllRows(res.data.rows);
    setAuditEvents(res.data.auditEvents);
    setLoading(false);
  }, [isAuthorizedRemoteManager, service, session]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const rows = useMemo(
    () => filterRemoteLanguageRows(allRows, { search, estado: estadoFilter }),
    [allRows, search, estadoFilter]
  );

  if (!isAuthorizedRemoteManager) {
    return (
      <div
        role="alert"
        data-testid="remote-languages-denied"
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '2rem',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: '0.75rem',
        }}
      >
        <ShieldAlert size={32} color="var(--color-danger)" />
        <h3 style={{ margin: 0, color: 'var(--header-title-color)' }}>
          Acceso restringido — Catálogo de idiomas
        </h3>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.88rem', maxWidth: '520px' }}>
          La administración remota del catálogo de idiomas está reservada a los roles{' '}
          <strong>COORDINADOR</strong> y <strong>ADMIN</strong> verificados mediante Supabase Auth.
        </p>
      </div>
    );
  }

  const allLanguages: AcademicLanguage[] = allRows.map((r) => r.language);
  const activeCount = allRows.filter((r) => r.language.activo).length;
  const inactiveCount = allRows.length - activeCount;

  const closeForm = () => {
    setFormMode('closed');
    setEditingRow(null);
    setNombre('');
    setCodigo('');
    setDescripcion('');
    setFlagAssetId('');
    setFormLocalError(null);
    setConfirmRenamePending(false);
  };

  const openCreate = () => {
    setFormMode('create');
    setEditingRow(null);
    setNombre('');
    setCodigo('');
    setDescripcion('');
    setFlagAssetId('');
    setFormLocalError(null);
    setConfirmRenamePending(false);
  };

  const openEdit = (row: LanguageCatalogRowSummary) => {
    setFormMode('edit');
    setEditingRow(row);
    setNombre(row.language.nombre);
    setCodigo(row.language.codigo);
    setDescripcion(row.language.descripcion || '');
    setFlagAssetId(row.language.flagAssetId || '');
    setFormLocalError(null);
    setConfirmRenamePending(false);
  };

  const executeEdit = async () => {
    if (!editingRow) return;
    setSubmitting(true);
    setFormLocalError(null);
    const res = await service.updateLanguage(
      session,
      editingRow.language,
      { nombre, descripcion, flagAssetId },
      allLanguages
    );
    setSubmitting(false);
    setConfirmRenamePending(false);
    if (!res.ok) {
      setFormLocalError(res.error);
      onError(res.error);
      return;
    }
    closeForm();
    onSuccess(res.message ?? `Idioma "${res.data.nombre}" actualizado en Supabase.`);
    await loadCatalog();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormLocalError(null);

    if (formMode === 'create') {
      setSubmitting(true);
      const res = await service.createLanguage(
        session,
        {
          nombre,
          codigo,
          descripcion,
          flagAssetId: flagAssetId || undefined,
        },
        allLanguages
      );
      setSubmitting(false);
      if (!res.ok) {
        setFormLocalError(res.error);
        onError(res.error);
        return;
      }
      closeForm();
      onSuccess(res.message ?? `Idioma "${res.data.nombre}" registrado en Supabase.`);
      await loadCatalog();
      return;
    }

    if (formMode === 'edit' && editingRow) {
      const nameChanged = nombre.trim() !== editingRow.language.nombre.trim();
      if (nameChanged) {
        setConfirmRenamePending(true);
        return;
      }
      await executeEdit();
    }
  };

  const handleConfirmToggle = async () => {
    if (!confirmToggle || submitting) return;
    const { row, nextActive } = confirmToggle;
    setConfirmToggle(null);
    setSubmitting(true);
    const res = await service.setLanguageActive(session, row.language, nextActive);
    setSubmitting(false);
    if (!res.ok) {
      onError(res.error);
      return;
    }
    onSuccess(
      res.message ??
        `Idioma "${res.data.nombre}" marcado como ${res.data.activo ? 'activo' : 'inactivo'}.`
    );
    await loadCatalog();
  };

  const previewVisual = resolveLanguageVisual({
    nombre,
    codigo,
    flagAssetId: flagAssetId || undefined,
  });

  return (
    <div
      data-testid="remote-languages-catalog"
      style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}
    >
      <SectionHeader
        title="Catálogo de idiomas"
        subtitle="Gestión remota en Supabase (public.idiomas_celex + rename_language_atomic) sin eliminación física y preservando historial."
        action={
          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void loadCatalog()}
              disabled={loading || submitting}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>Actualizar</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={formMode === 'create' ? closeForm : openCreate}
              disabled={submitting}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
            >
              {formMode === 'create' ? <X size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
              <span>{formMode === 'create' ? 'Cerrar formulario' : 'Registrar idioma'}</span>
            </button>
          </div>
        }
      />

      {loadError && (
        <div
          role="alert"
          data-testid={loadError.code === 'ACCESS_DENIED' ? 'remote-languages-server-denied' : 'remote-languages-load-error'}
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderLeft: '4px solid var(--color-danger)',
            borderRadius: '8px',
            padding: '1rem 1.15rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.75rem',
          }}
        >
          <div style={{ fontSize: '0.86rem', color: 'var(--text-main)' }}>
            <strong>
              {loadError.code === 'ACCESS_DENIED'
                ? 'Acceso denegado por servidor:'
                : 'Error de conexión con Supabase:'}
            </strong>{' '}
            {loadError.message}
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadCatalog()}
          >
            Reintentar
          </button>
        </div>
      )}

      {/* Indicadores remotos */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))',
          gap: '0.75rem',
        }}
      >
        <StatCard
          label="Idiomas registrados"
          value={loading ? '…' : allRows.length}
          hint="Registros en public.idiomas_celex"
          tone="guinda"
        />
        <StatCard
          label="Idiomas activos"
          value={loading ? '…' : activeCount}
          hint="Habilitados para oferta y prerregistros"
          tone="success"
        />
        <StatCard
          label="Idiomas inactivos"
          value={loading ? '…' : inactiveCount}
          hint="Bloqueados para nuevos prerregistros (histórico conservado)"
          tone="oro"
        />
      </div>

      {/* Formulario de alta / edición */}
      {formMode !== 'closed' && (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color-focus)',
            borderRadius: '8px',
            padding: '1rem 1.15rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.85rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
            <h3 style={{ margin: 0, fontSize: '1rem', color: 'var(--header-title-color)' }}>
              {formMode === 'create'
                ? 'Registrar nuevo idioma en Supabase'
                : `Editar idioma — ${editingRow?.language.nombre} (${editingRow?.language.codigo})`}
            </h3>
            <button
              type="button"
              aria-label="Cerrar formulario de idioma"
              className="btn btn-secondary btn-sm"
              onClick={closeForm}
            >
              <X size={15} />
            </button>
          </div>

          {formLocalError && <InlineNotice type="error" text={formLocalError} />}

          <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
                gap: '0.75rem',
              }}
            >
              <div>
                <label
                  htmlFor="remote-lang-nombre"
                  style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}
                >
                  Nombre del idioma *
                </label>
                <input
                  id="remote-lang-nombre"
                  type="text"
                  className="input-field"
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="Ej. Coreano"
                  required
                  disabled={submitting}
                />
                {formMode === 'edit' && (
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                    El renombrado se ejecuta vía RPC atómica <code>rename_language_atomic()</code> para sincronizar cursos sin interbloqueos.
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="remote-lang-codigo"
                  style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}
                >
                  Código único (2–10 caracteres) *
                </label>
                <input
                  id="remote-lang-codigo"
                  type="text"
                  className="input-field"
                  value={codigo}
                  onChange={(e) => setCodigo(e.target.value.toUpperCase())}
                  placeholder="Ej. KOR"
                  disabled={formMode === 'edit' || submitting}
                  required
                />
                {formMode === 'edit' && (
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                    El código y el ID interno son inmutables para proteger referencias históricas.
                  </div>
                )}
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
                gap: '0.75rem',
                alignItems: 'end',
              }}
            >
              <div>
                <label
                  htmlFor="remote-lang-flag"
                  style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}
                >
                  Bandera o recurso visual representativo (opcional)
                </label>
                <select
                  id="remote-lang-flag"
                  className="input-field"
                  value={flagAssetId}
                  onChange={(e) => setFlagAssetId(e.target.value)}
                  disabled={submitting}
                >
                  <option value="">Automático según idioma / Genérico CELEX</option>
                  {LANGUAGE_VISUAL_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', paddingBottom: '0.15rem' }}>
                <img
                  src={previewVisual.imageUri}
                  alt={`Vista previa visual de ${nombre || 'idioma'}`}
                  style={{
                    width: '54px',
                    height: '34px',
                    objectFit: 'cover',
                    borderRadius: '4px',
                    border: '1px solid var(--border-color)',
                    flexShrink: 0,
                  }}
                />
                <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                  Representación visual: <strong>{previewVisual.label}</strong>
                </span>
              </div>
            </div>

            <div>
              <label
                htmlFor="remote-lang-desc"
                style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}
              >
                Descripción (opcional)
              </label>
              <textarea
                id="remote-lang-desc"
                className="input-field"
                rows={2}
                value={descripcion}
                onChange={(e) => setDescripcion(e.target.value)}
                placeholder="Descripción académica o notas del idioma..."
                disabled={submitting}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={closeForm} disabled={submitting}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
                {submitting
                  ? 'Guardando en Supabase...'
                  : formMode === 'create'
                  ? 'Guardar idioma'
                  : 'Actualizar idioma'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Búsqueda y filtro por estado */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '0.85rem 1rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))',
          gap: '0.65rem',
          alignItems: 'end',
        }}
      >
        <div>
          <label
            htmlFor="remote-lang-search"
            style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.25rem' }}
          >
            Buscar idioma
          </label>
          <div style={{ position: 'relative' }}>
            <Search
              size={14}
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: '0.65rem',
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--text-muted)',
                pointerEvents: 'none',
              }}
            />
            <input
              id="remote-lang-search"
              type="text"
              className="input-field"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nombre, código o descripción..."
              style={{ paddingLeft: '2rem', width: '100%' }}
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="remote-lang-status"
            style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.25rem' }}
          >
            Estado
          </label>
          <select
            id="remote-lang-status"
            className="input-field"
            value={estadoFilter}
            onChange={(e) => setEstadoFilter(e.target.value as 'TODOS' | 'ACTIVO' | 'INACTIVO')}
            style={{ width: '100%' }}
          >
            <option value="TODOS">Todos</option>
            <option value="ACTIVO">Activos</option>
            <option value="INACTIVO">Inactivos</option>
          </select>
        </div>
      </div>

      {/* Tabla del catálogo */}
      {loading ? (
        <div
          role="status"
          data-testid="remote-languages-loading"
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '2rem',
            textAlign: 'center',
            color: 'var(--text-secondary)',
            fontSize: '0.9rem',
          }}
        >
          Cargando catálogo de idiomas desde Supabase...
        </div>
      ) : !loadError && allRows.length === 0 ? (
        <EmptyState
          title="Catálogo remoto de idiomas vacío"
          description="No existen idiomas registrados actualmente en public.idiomas_celex. Puedes registrar el primero desde el botón superior."
        />
      ) : !loadError && rows.length === 0 ? (
        <EmptyState
          title="No se encontraron idiomas con los filtros actuales"
          description="Ajusta la búsqueda o el filtro de estado."
        />
      ) : !loadError ? (
        <div
          style={{
            width: '100%',
            overflowX: 'auto',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
          }}
        >
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '720px', fontSize: '0.84rem' }}>
            <thead>
              <tr
                style={{
                  backgroundColor: 'var(--bg-alt)',
                  borderBottom: '1px solid var(--border-color)',
                  textAlign: 'left',
                }}
              >
                <th style={{ padding: '0.7rem 0.75rem' }}>Idioma</th>
                <th style={{ padding: '0.7rem 0.75rem' }}>Código</th>
                <th style={{ padding: '0.7rem 0.75rem' }}>Estado</th>
                <th style={{ padding: '0.7rem 0.75rem' }}>Referencias remotas</th>
                <th style={{ padding: '0.7rem 0.75rem' }}>Actualización</th>
                <th style={{ padding: '0.7rem 0.75rem' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const {
                  language,
                  groupsCount,
                  teachersCount,
                  enrollmentsCount,
                  requestsCount,
                } = row;
                const visual = resolveLanguageVisual({
                  nombre: language.nombre,
                  codigo: language.codigo,
                  flagAssetId: language.flagAssetId,
                });
                return (
                  <tr key={language.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                      <div style={{ fontWeight: 700, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                        <img
                          src={visual.imageUri}
                          alt={`Bandera de ${language.nombre}`}
                          style={{
                            width: '26px',
                            height: '17px',
                            objectFit: 'cover',
                            borderRadius: '3px',
                            border: '1px solid var(--border-color)',
                            flexShrink: 0,
                          }}
                        />
                        <span>{language.nombre}</span>
                      </div>
                      {language.descripcion && (
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                          {language.descripcion}
                        </div>
                      )}
                      <div style={{ fontSize: '0.71rem', fontFamily: 'monospace', color: 'var(--text-muted)' }}>
                        {language.id}
                      </div>
                    </td>
                    <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top', fontFamily: 'monospace', fontWeight: 700 }}>
                      {language.codigo}
                    </td>
                    <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                      <StatusBadge
                        label={language.activo ? 'Activo' : 'Inactivo'}
                        tone={language.activo ? 'success' : 'neutral'}
                      />
                    </td>
                    <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      <div>Grupos: <strong>{groupsCount}</strong> · Docentes: <strong>{teachersCount}</strong></div>
                      <div>Inscripciones: <strong>{enrollmentsCount}</strong> · Solicitudes: <strong>{requestsCount}</strong></div>
                    </td>
                    <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top', fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                      {language.fechaActualizacion ? formatDateTimeMexicoCity(language.fechaActualizacion) : '—'}
                    </td>
                    <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                      <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openEdit(row)}
                          disabled={submitting}
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{
                            color: language.activo ? 'var(--color-warning)' : 'var(--color-success)',
                          }}
                          onClick={() => setConfirmToggle({ row, nextActive: !language.activo })}
                          disabled={submitting}
                        >
                          {language.activo ? 'Desactivar' : 'Activar'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {/* Bitácora remota de auditoría */}
      {!loading && !loadError && (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.65rem',
          }}
        >
          <h4 style={{ margin: 0, fontSize: '0.94rem', color: 'var(--header-title-color)' }}>
            Bitácora remota del catálogo de idiomas ({auditEvents.length})
          </h4>
          {auditEvents.length === 0 ? (
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              Aún no se registran eventos de auditoría de idiomas en <code>bitacora_auditoria_udi</code>.
            </p>
          ) : (
            <div className="audit-log-scroll" data-testid="remote-languages-audit-table">
              <table className="table audit-log-table">
                <thead>
                  <tr>
                    <th className="audit-col-date">Fecha</th>
                    <th className="audit-col-action">Acción</th>
                    <th className="audit-col-actor">Actor</th>
                    <th className="audit-col-detail">Detalle</th>
                  </tr>
                </thead>
                <tbody>
                  {auditEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td className="audit-col-date">
                        {ev.timestamp ? formatDateTimeMexicoCity(ev.timestamp) : '—'}
                      </td>
                      <td className="audit-col-action">
                        <StatusBadge
                          label={ev.accion}
                          tone={
                            ev.nivelSeguridad === 'SUCCESS'
                              ? 'success'
                              : ev.nivelSeguridad === 'WARNING'
                              ? 'warning'
                              : 'info'
                          }
                        />
                      </td>
                      <td className="audit-col-actor">
                        <div className="audit-actor-cell">
                          <span className="audit-actor-primary">{ev.usuario}</span>
                          <span className="audit-actor-role">{ev.rol}</span>
                        </div>
                      </td>
                      <td className="audit-col-detail">{ev.detalles}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Confirmación explícita al renombrar idioma (RPC atómica) */}
      {confirmRenamePending && editingRow && (
        <ConfirmModal
          isOpen={true}
          title={`Confirmar renombrado atómico: ${editingRow.language.nombre}`}
          message={`Se renombrará "${editingRow.language.nombre}" a "${nombre.trim()}" mediante la función transaccional rename_language_atomic(). ${
            editingRow.groupsCount > 0
              ? `Actualmente existen ${editingRow.groupsCount} curso(s) vinculado(s) por idioma_id que se sincronizarán atómicamente.`
              : 'El código interno e historial permanecerán protegidos.'
          }`}
          cancelLabel="Cancelar"
          confirmLabel="Confirmar renombrado"
          onCancel={() => setConfirmRenamePending(false)}
          onConfirm={() => void executeEdit()}
        />
      )}

      {/* Confirmación de activación / desactivación */}
      {confirmToggle && (() => {
        if (confirmToggle.nextActive) {
          const lang = confirmToggle.row.language;
          return (
            <ConfirmModal
              isOpen={true}
              title={`Activar idioma: ${lang.nombre}`}
              message={`El idioma ${lang.nombre} (${lang.codigo}) volverá a estar disponible en Supabase para oferta académica y nuevas solicitudes de prerregistro.`}
              cancelLabel="Cancelar"
              confirmLabel="Activar idioma"
              onCancel={() => setConfirmToggle(null)}
              onConfirm={() => void handleConfirmToggle()}
            />
          );
        }

        const warning = buildLanguageDeactivationWarning(confirmToggle.row);
        return (
          <ConfirmModal
            isOpen={true}
            title={warning.title}
            message={warning.summaryIntro}
            cancelLabel={warning.cancelLabel}
            confirmLabel={warning.confirmLabel}
            onCancel={() => setConfirmToggle(null)}
            onConfirm={() => void handleConfirmToggle()}
            body={
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <p style={{ margin: 0, color: 'var(--text-main)', fontWeight: 600 }}>
                  {warning.summaryIntro}
                </p>

                {warning.hasAssociatedRecords && (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
                      gap: '0.5rem',
                      padding: '0.65rem 0.75rem',
                      borderRadius: '6px',
                      backgroundColor: 'var(--bg-alt)',
                      border: '1px solid var(--border-color)',
                      fontSize: '0.8rem',
                    }}
                  >
                    <div>
                      Grupos: <strong>{warning.counts.groupsCount}</strong>
                    </div>
                    <div>
                      Alumnos inscritos:{' '}
                      <strong>{warning.counts.activeEnrollmentsCount}</strong>
                      {warning.counts.enrollmentsCount !== warning.counts.activeEnrollmentsCount && (
                        <span style={{ color: 'var(--text-muted)' }}>
                          {' '}
                          (históricos/total: {warning.counts.enrollmentsCount})
                        </span>
                      )}
                    </div>
                    <div>
                      Solicitudes: <strong>{warning.counts.requestsCount}</strong>
                    </div>
                    <div>
                      Docentes: <strong>{warning.counts.teachersCount}</strong>
                    </div>
                  </div>
                )}

                <div>
                  <div style={{ fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.35rem' }}>
                    Al desactivarlo:
                  </div>
                  <ul style={{ margin: 0, paddingLeft: '1.2rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                    {warning.effects.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>

                <p style={{ margin: 0, fontWeight: 700, color: 'var(--text-main)' }}>
                  {warning.question}
                </p>
              </div>
            }
          />
        );
      })()}
    </div>
  );
};
