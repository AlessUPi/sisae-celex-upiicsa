// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: E-R2-MVP — CATÁLOGO DINÁMICO DE IDIOMAS (PORTAL DE COORDINACIÓN)
// ============================================================================
// - Consume exclusivamente Capa 2 (`coordinationService`), sin acceso directo
//   a `localStorage` ni a repositorios de Capa 3.
// - Permite consultar, buscar, registrar, editar (nombre/descripción) y
//   activar/desactivar idiomas sin eliminación física y preservando referencias.
// ============================================================================

import React, { useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { AcademicLanguage } from '../../../types';
import {
  buildLanguageDeactivationWarning,
  coordinationService,
  type LanguageCatalogRowSummary,
} from '../../../layer2_business/coordinationService';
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

export const CoordinationLanguagesView: React.FC<{
  version: number;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ version, onSuccess, onError }) => {
  void version;
  const [search, setSearch] = useState('');
  const [estadoFilter, setEstadoFilter] = useState<'TODOS' | 'ACTIVO' | 'INACTIVO'>('TODOS');
  const [formMode, setFormMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingLang, setEditingLang] = useState<AcademicLanguage | null>(null);
  const [nombre, setNombre] = useState('');
  const [codigo, setCodigo] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [flagAssetId, setFlagAssetId] = useState('');
  const [confirmToggle, setConfirmToggle] = useState<{
    row: LanguageCatalogRowSummary;
    nextActive: boolean;
  } | null>(null);

  const allRes = coordinationService.listLanguages();
  const filteredRes = coordinationService.listLanguages({
    search,
    estado: estadoFilter,
  });

  if (!allRes.ok || !filteredRes.ok) {
    return (
      <InlineNotice
        type="error"
        text={!allRes.ok ? allRes.error : !filteredRes.ok ? filteredRes.error : 'Error de carga.'}
      />
    );
  }

  const allRows = allRes.data;
  const rows = filteredRes.data;
  const activeCount = allRows.filter((r) => r.language.activo).length;
  const inactiveCount = allRows.length - activeCount;

  const openCreate = () => {
    setFormMode('create');
    setEditingLang(null);
    setNombre('');
    setCodigo('');
    setDescripcion('');
    setFlagAssetId('');
  };

  const openEdit = (lang: AcademicLanguage) => {
    setFormMode('edit');
    setEditingLang(lang);
    setNombre(lang.nombre);
    setCodigo(lang.codigo);
    setDescripcion(lang.descripcion || '');
    setFlagAssetId(lang.flagAssetId || '');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (formMode === 'create') {
      const res = coordinationService.createLanguage({
        nombre,
        codigo,
        descripcion,
        flagAssetId: flagAssetId || undefined,
      });
      if (!res.ok) {
        onError(res.error);
        return;
      }
      setFormMode('closed');
      onSuccess(
        `Idioma "${res.data.nombre}" (${res.data.codigo}) registrado en el catálogo dinámico CELEX.`
      );
    } else if (formMode === 'edit' && editingLang) {
      const res = coordinationService.updateLanguage(editingLang.id, {
        nombre,
        descripcion,
        flagAssetId,
      });
      if (!res.ok) {
        onError(res.error);
        return;
      }
      setFormMode('closed');
      setEditingLang(null);
      onSuccess(`Idioma "${res.data.nombre}" (${res.data.codigo}) actualizado correctamente.`);
    }
  };

  const handleConfirmToggle = () => {
    if (!confirmToggle) return;
    const res = coordinationService.setLanguageActive(
      confirmToggle.row.language.id,
      confirmToggle.nextActive
    );
    setConfirmToggle(null);
    if (!res.ok) {
      onError(res.error);
      return;
    }
    onSuccess(
      `Idioma "${res.data.nombre}" (${res.data.codigo}) marcado como ${
        res.data.activo ? 'activo' : 'inactivo'
      }.`
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Catálogo de idiomas"
        subtitle="Gestión dinámica de lenguas ofertadas por CELEX UPIICSA sin eliminación física y preservando registros históricos."
        action={
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={openCreate}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
          >
            <Plus size={15} aria-hidden="true" />
            <span>Registrar idioma</span>
          </button>
        }
      />

      {/* Indicadores dinámicos */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))',
          gap: '0.75rem',
        }}
      >
        <StatCard
          label="Idiomas registrados"
          value={allRows.length}
          hint="Catálogo persistente CELEX"
          tone="guinda"
        />
        <StatCard
          label="Idiomas activos"
          value={activeCount}
          hint="Disponibles para docentes, grupos y oferta"
          tone="success"
        />
        <StatCard
          label="Idiomas inactivos"
          value={inactiveCount}
          hint="Bloqueados para nuevas operaciones (histórico conservado)"
          tone="oro"
        />
      </div>

      {/* Formulario de alta / edición */}
      {formMode !== 'closed' && (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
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
                ? 'Registrar nuevo idioma en catálogo'
                : `Editar idioma — ${editingLang?.nombre} (${editingLang?.codigo})`}
            </h3>
            <button
              type="button"
              aria-label="Cerrar formulario de idioma"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setFormMode('closed');
                setEditingLang(null);
              }}
            >
              <X size={15} />
            </button>
          </div>

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
                gap: '0.75rem',
              }}
            >
              <div>
                <label
                  htmlFor="coord-lang-nombre"
                  style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}
                >
                  Nombre del idioma *
                </label>
                <input
                  id="coord-lang-nombre"
                  type="text"
                  className="input-field"
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="Ej. Coreano"
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="coord-lang-codigo"
                  style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}
                >
                  Código único (2–10 caracteres) *
                </label>
                <input
                  id="coord-lang-codigo"
                  type="text"
                  className="input-field"
                  value={codigo}
                  onChange={(e) => setCodigo(e.target.value.toUpperCase())}
                  placeholder="Ej. CHI"
                  disabled={formMode === 'edit'}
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
                  htmlFor="coord-lang-flag"
                  style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}
                >
                  Bandera o recurso visual representativo (opcional)
                </label>
                <select
                  id="coord-lang-flag"
                  className="input-field"
                  value={flagAssetId}
                  onChange={(e) => setFlagAssetId(e.target.value)}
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
                  src={
                    resolveLanguageVisual({
                      nombre,
                      codigo,
                      flagAssetId: flagAssetId || undefined,
                    }).imageUri
                  }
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
                  Vista previa local:{' '}
                  <strong>
                    {
                      resolveLanguageVisual({
                        nombre,
                        codigo,
                        flagAssetId: flagAssetId || undefined,
                      }).label
                    }
                  </strong>
                </span>
              </div>
            </div>

            <div>
              <label
                htmlFor="coord-lang-desc"
                style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}
              >
                Descripción (opcional)
              </label>
              <textarea
                id="coord-lang-desc"
                className="input-field"
                rows={2}
                value={descripcion}
                onChange={(e) => setDescripcion(e.target.value)}
                placeholder="Descripción académica o notas del idioma..."
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setFormMode('closed');
                  setEditingLang(null);
                }}
              >
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary btn-sm">
                {formMode === 'create' ? 'Guardar idioma' : 'Actualizar idioma'}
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
            htmlFor="coord-lang-search"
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
              id="coord-lang-search"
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
            htmlFor="coord-lang-status"
            style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.25rem' }}
          >
            Estado
          </label>
          <select
            id="coord-lang-status"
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
      {rows.length === 0 ? (
        <EmptyState
          title="No se encontraron idiomas con los filtros actuales"
          description="Ajusta la búsqueda o registra un nuevo idioma desde el botón superior."
        />
      ) : (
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
                <th style={{ padding: '0.7rem 0.75rem' }}>Referencias</th>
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
                    {formatDateTimeMexicoCity(language.fechaActualizacion)}
                  </td>
                  <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openEdit(language)}
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{
                          color: language.activo ? 'var(--color-warning)' : 'var(--color-success)',
                        }}
                        onClick={() =>
                          setConfirmToggle({ row, nextActive: !language.activo })
                        }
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
      )}

      {confirmToggle && (() => {
        if (confirmToggle.nextActive) {
          const lang = confirmToggle.row.language;
          return (
            <ConfirmModal
              isOpen={true}
              title={`Activar idioma: ${lang.nombre}`}
              message={`El idioma ${lang.nombre} (${lang.codigo}) volverá a estar disponible para asignar docentes, crear grupos y habilitar nuevas solicitudes de prerregistro.`}
              cancelLabel="Cancelar"
              confirmLabel="Activar idioma"
              onCancel={() => setConfirmToggle(null)}
              onConfirm={handleConfirmToggle}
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
            onConfirm={handleConfirmToggle}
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
