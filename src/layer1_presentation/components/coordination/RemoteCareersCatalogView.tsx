// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 1: CATÁLOGO REMOTO DE CARRERAS (FASE P1.3C — SUPABASE_AUTH)
// ============================================================================
// - Gestión EXCLUSIVA para el rol ADMIN verificado por Supabase Auth.
// - Consume exclusivamente `remoteCatalogService` (`public.carreras_celex` y
//   `public.bitacora_auditoria_udi`). Jamás recurre a `DEMO_ISOLATED`.
// - Las carreras activas se reflejan dinámicamente en el autorregistro IPN y
//   gestión de usuarios; inactivar preserva expedientes históricos intactos.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, Pencil, Plus, RefreshCw, Search, ShieldAlert, X } from 'lucide-react';
import {
  ACADEMIC_PROGRAM_TYPES,
  type CareerCatalogRowSummary,
  type CareerFormInput,
} from '../../../layer2_business/careerCatalogService';
import {
  canRoleManageRemoteCareers,
  filterRemoteCareerRows,
  remoteCatalogService,
  type RemoteCatalogService,
} from '../../../layer2_business/remoteCatalogService';
import type { RemoteCatalogErrorCode } from '../../../layer3_data/remoteCatalogRepository';
import type {
  AcademicProgramType,
  AuditSecurityLog,
  AuthSession,
} from '../../../types';
import { formatDateTimeMexicoCity } from '../../../utils/dateFormatter';
import {
  ConfirmModal,
  EmptyState,
  InlineNotice,
  SectionHeader,
  StatCard,
  StatusBadge,
} from '../teacher/teacherUi';

const INITIAL_FORM: CareerFormInput = {
  clave: '',
  nombre: '',
  tipoPrograma: 'Licenciatura',
  unidadAcademica: 'UPIICSA',
};

export interface RemoteCareersCatalogViewProps {
  session: AuthSession;
  service?: RemoteCatalogService;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

export const RemoteCareersCatalogView: React.FC<RemoteCareersCatalogViewProps> = ({
  session,
  service = remoteCatalogService,
  onSuccess,
  onError,
}) => {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<{ code: RemoteCatalogErrorCode; message: string } | null>(null);
  const [allRows, setAllRows] = useState<CareerCatalogRowSummary[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditSecurityLog[]>([]);

  const [search, setSearch] = useState('');
  const [estadoFilter, setEstadoFilter] = useState<'TODOS' | 'ACTIVO' | 'INACTIVO'>('TODOS');
  const [tipoFilter, setTipoFilter] = useState<AcademicProgramType | 'TODOS'>('TODOS');
  const [unidadFilter, setUnidadFilter] = useState('TODAS');

  const [formMode, setFormMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingRow, setEditingRow] = useState<CareerCatalogRowSummary | null>(null);
  const [form, setForm] = useState<CareerFormInput>(INITIAL_FORM);
  const [formLocalError, setFormLocalError] = useState<string | null>(null);
  const [confirmSavePending, setConfirmSavePending] = useState(false);

  const [confirmToggle, setConfirmToggle] = useState<{
    row: CareerCatalogRowSummary;
    nextActive: boolean;
  } | null>(null);

  const isAuthorizedRemoteAdmin =
    session.isAuthenticated &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.user !== null &&
    canRoleManageRemoteCareers(session.user.rol);

  const loadCatalog = useCallback(async () => {
    if (!isAuthorizedRemoteAdmin) return;
    setLoading(true);
    setLoadError(null);
    const res = await service.loadCareersCatalog(session);
    if (!res.ok) {
      setLoadError({ code: res.code, message: res.error });
      setLoading(false);
      return;
    }
    setAllRows(res.data.rows);
    setAuditEvents(res.data.auditEvents);
    setLoading(false);
  }, [isAuthorizedRemoteAdmin, service, session]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const rows = useMemo(
    () =>
      filterRemoteCareerRows(allRows, {
        search,
        estado: estadoFilter,
        tipoPrograma: tipoFilter,
        unidadAcademica: unidadFilter,
      }),
    [allRows, search, estadoFilter, tipoFilter, unidadFilter]
  );

  const distinctUnits = useMemo(
    () =>
      Array.from(new Set(allRows.map((r) => r.career.unidadAcademica).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, 'es-MX')
      ),
    [allRows]
  );

  // Guarda fail-closed: exclusivamente ADMIN en SUPABASE_AUTH
  if (!isAuthorizedRemoteAdmin) {
    return (
      <div
        role="alert"
        data-testid="remote-careers-denied"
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
          Acceso restringido — Catálogos institucionales
        </h3>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.88rem', maxWidth: '520px' }}>
          La administración remota de carreras y programas académicos está reservada exclusivamente al rol{' '}
          <strong>ADMIN</strong> verificado mediante Supabase Auth.
        </p>
      </div>
    );
  }

  const allCareers = allRows.map((r) => r.career);
  const activeCount = allRows.filter((r) => r.career.activo).length;
  const inactiveCount = allRows.length - activeCount;

  const openCreate = () => {
    setFormMode('create');
    setEditingRow(null);
    setForm(INITIAL_FORM);
    setFormLocalError(null);
    setConfirmSavePending(false);
  };

  const openEdit = (row: CareerCatalogRowSummary) => {
    setFormMode('edit');
    setEditingRow(row);
    setForm({
      clave: row.career.clave,
      nombre: row.career.nombre,
      tipoPrograma: row.career.tipoPrograma,
      unidadAcademica: row.career.unidadAcademica,
    });
    setFormLocalError(null);
    setConfirmSavePending(false);
  };

  const closeForm = () => {
    setFormMode('closed');
    setEditingRow(null);
    setForm(INITIAL_FORM);
    setFormLocalError(null);
    setConfirmSavePending(false);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormLocalError(null);

    if (formMode === 'create') {
      setSubmitting(true);
      const res = await service.createCareer(session, form, allCareers);
      setSubmitting(false);
      if (!res.ok) {
        setFormLocalError(res.error);
        onError(res.error);
        return;
      }
      closeForm();
      onSuccess(res.message ?? `Carrera "${res.data.nombre}" registrada en Supabase.`);
      await loadCatalog();
      return;
    }

    if (formMode === 'edit' && editingRow) {
      setConfirmSavePending(true);
    }
  };

  const handleConfirmEdit = async () => {
    if (!editingRow || submitting) return;
    setConfirmSavePending(false);
    setSubmitting(true);
    const res = await service.updateCareer(
      session,
      editingRow.career,
      form,
      allCareers,
      editingRow.studentsCount
    );
    setSubmitting(false);
    if (!res.ok) {
      setFormLocalError(res.error);
      onError(res.error);
      return;
    }
    closeForm();
    onSuccess(res.message ?? `Carrera "${res.data.nombre}" actualizada en Supabase.`);
    await loadCatalog();
  };

  const handleConfirmToggle = async () => {
    if (!confirmToggle || submitting) return;
    const { row, nextActive } = confirmToggle;
    setConfirmToggle(null);
    setSubmitting(true);
    const res = await service.setCareerActive(session, row.career, nextActive);
    setSubmitting(false);
    if (!res.ok) {
      onError(res.error);
      return;
    }
    onSuccess(res.message ?? `Estado de carrera "${res.data.nombre}" actualizado en Supabase.`);
    await loadCatalog();
  };

  return (
    <div
      data-testid="remote-careers-catalog"
      style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}
    >
      <SectionHeader
        title="Catálogos institucionales"
        subtitle="Carreras y programas académicos en Supabase (public.carreras_celex) disponibles para autorregistro IPN y gestión de usuarios"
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
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
            >
              {formMode === 'create' ? <X size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
              <span>{formMode === 'create' ? 'Cerrar formulario' : 'Registrar carrera'}</span>
            </button>
          </div>
        }
      />

      {loadError && (
        <div
          role="alert"
          data-testid={loadError.code === 'ACCESS_DENIED' ? 'remote-careers-server-denied' : 'remote-careers-load-error'}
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

      {/* Nota informativa */}
      <div
        style={{
          padding: '0.75rem 1rem',
          borderRadius: '8px',
          border: '1px solid var(--border-color)',
          backgroundColor: 'var(--bg-main)',
          fontSize: '0.83rem',
          color: 'var(--text-secondary)',
          display: 'flex',
          alignItems: 'center',
          gap: '0.55rem',
        }}
      >
        <Building2 size={17} color="var(--portal-icon-color)" style={{ flexShrink: 0 }} />
        <div>
          <strong>Carreras y programas académicos (Supabase RLS):</strong> las carreras activas se muestran
          dinámicamente en el autorregistro de <em>Alumno IPN</em> y en Gestión de usuarios. Inactivar una carrera
          impide nuevas asignaciones sin alterar los expedientes históricos ni el flujo de aspirantes externos.
        </div>
      </div>

      {/* KPIs remotos */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))',
          gap: '0.75rem',
        }}
      >
        <StatCard
          label="Programas registrados"
          value={loading ? '…' : allRows.length}
          hint="Registros en public.carreras_celex"
          tone="guinda"
        />
        <StatCard
          label="Carreras activas"
          value={loading ? '…' : activeCount}
          hint="Disponibles en autorregistro IPN"
          tone="success"
        />
        <StatCard
          label="Carreras inactivas"
          value={loading ? '…' : inactiveCount}
          hint="Historial preservado"
          tone="oro"
        />
      </div>

      {/* Formulario Alta / Edición */}
      {formMode !== 'closed' && (
        <form
          onSubmit={(e) => void handleFormSubmit(e)}
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color-focus)',
            borderRadius: '8px',
            padding: '1.1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.85rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h4 style={{ margin: 0, fontSize: '0.96rem', color: 'var(--header-title-color)' }}>
              {formMode === 'create'
                ? 'Registrar nueva carrera o programa académico'
                : `Editar carrera (${editingRow?.career.id})`}
            </h4>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={closeForm}
              aria-label="Cerrar formulario de carrera"
            >
              <X size={15} />
            </button>
          </div>

          {formLocalError && <InlineNotice type="error" text={formLocalError} />}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))',
              gap: '0.75rem',
            }}
          >
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="remote-career-clave">Clave de carrera *</label>
              <input
                id="remote-career-clave"
                type="text"
                className="form-control"
                required
                maxLength={20}
                placeholder="Ej. LCI, IINF, IIA"
                value={form.clave}
                onChange={(e) => setForm((prev) => ({ ...prev, clave: e.target.value.toUpperCase() }))}
                disabled={submitting}
              />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="remote-career-nombre">Nombre completo *</label>
              <input
                id="remote-career-nombre"
                type="text"
                className="form-control"
                required
                maxLength={160}
                placeholder="Ej. Ingeniería en Ciencia de Datos"
                value={form.nombre}
                onChange={(e) => setForm((prev) => ({ ...prev, nombre: e.target.value }))}
                disabled={submitting || (formMode === 'edit' && (editingRow?.studentsCount ?? 0) > 0)}
              />
              {formMode === 'edit' && (editingRow?.studentsCount ?? 0) > 0 && (
                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
                  Nombre protegido mientras existan {editingRow?.studentsCount} expediente(s) asociado(s) por referencia textual. Puedes editar clave, tipo de programa, unidad académica o estado.
                </div>
              )}
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="remote-career-tipo">Tipo de programa académico *</label>
              <select
                id="remote-career-tipo"
                className="form-control"
                value={form.tipoPrograma}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, tipoPrograma: e.target.value as AcademicProgramType }))
                }
                disabled={submitting}
              >
                {ACADEMIC_PROGRAM_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="remote-career-unidad">Unidad académica *</label>
              <input
                id="remote-career-unidad"
                type="text"
                className="form-control"
                required
                maxLength={80}
                placeholder="Ej. UPIICSA"
                value={form.unidadAcademica}
                onChange={(e) => setForm((prev) => ({ ...prev, unidadAcademica: e.target.value }))}
                disabled={submitting}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={closeForm} disabled={submitting}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
              {submitting
                ? 'Guardando en Supabase...'
                : formMode === 'create'
                ? 'Guardar carrera'
                : 'Guardar cambios'}
            </button>
          </div>
        </form>
      )}

      {/* Filtros de búsqueda */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '0.9rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))',
          gap: '0.65rem',
        }}
      >
        <div style={{ position: 'relative' }}>
          <Search
            size={15}
            color="var(--text-muted)"
            style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
          />
          <input
            type="text"
            className="form-control"
            placeholder="Buscar por clave, nombre o unidad..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ paddingLeft: '2rem' }}
          />
        </div>

        <select
          className="form-control"
          aria-label="Filtrar por tipo de programa"
          value={tipoFilter}
          onChange={(e) => setTipoFilter(e.target.value as AcademicProgramType | 'TODOS')}
        >
          <option value="TODOS">Todos los programas</option>
          {ACADEMIC_PROGRAM_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <select
          className="form-control"
          aria-label="Filtrar por unidad académica"
          value={unidadFilter}
          onChange={(e) => setUnidadFilter(e.target.value)}
        >
          <option value="TODAS">Todas las unidades</option>
          {distinctUnits.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>

        <select
          className="form-control"
          aria-label="Filtrar por estado"
          value={estadoFilter}
          onChange={(e) => setEstadoFilter(e.target.value as 'TODOS' | 'ACTIVO' | 'INACTIVO')}
        >
          <option value="TODOS">Todos los estados</option>
          <option value="ACTIVO">Solo activas</option>
          <option value="INACTIVO">Solo inactivas</option>
        </select>
      </div>

      {/* Tabla de carreras */}
      {loading ? (
        <div
          role="status"
          data-testid="remote-careers-loading"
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
          Cargando catálogo de carreras desde Supabase...
        </div>
      ) : !loadError && allRows.length === 0 ? (
        <EmptyState
          title="Catálogo remoto de carreras vacío"
          description="No existen carreras registradas actualmente en public.carreras_celex. Registra la primera desde el botón superior."
        />
      ) : !loadError && rows.length === 0 ? (
        <EmptyState
          title="Sin carreras coincidentes"
          description="Ajusta los filtros de búsqueda o registra una nueva carrera en el catálogo."
        />
      ) : !loadError ? (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            overflowX: 'auto',
          }}
        >
          <table className="table" style={{ width: '100%', margin: 0, fontSize: '0.84rem', minWidth: '720px' }}>
            <thead>
              <tr>
                <th>Clave</th>
                <th>Nombre completo</th>
                <th>Tipo de programa</th>
                <th>Unidad académica</th>
                <th>Alumnos asociados</th>
                <th>Estado</th>
                <th style={{ textAlign: 'right' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const { career, studentsCount } = row;
                return (
                  <tr key={career.id}>
                    <td style={{ fontFamily: 'monospace', fontWeight: 700 }}>{career.clave}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{career.nombre}</div>
                      <div style={{ fontSize: '0.71rem', fontFamily: 'monospace', color: 'var(--text-muted)' }}>
                        {career.id}
                      </div>
                    </td>
                    <td>{career.tipoPrograma}</td>
                    <td>{career.unidadAcademica}</td>
                    <td>{studentsCount}</td>
                    <td>
                      <StatusBadge
                        label={career.activo ? 'ACTIVA' : 'INACTIVA'}
                        tone={career.activo ? 'success' : 'danger'}
                      />
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: '0.4rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openEdit(row)}
                          disabled={submitting}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.76rem' }}
                        >
                          <Pencil size={13} />
                          Editar
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setConfirmToggle({ row, nextActive: !career.activo })}
                          disabled={submitting}
                          style={{ fontSize: '0.76rem' }}
                        >
                          {career.activo ? 'Inactivar' : 'Activar'}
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

      {/* Bitácora remota del catálogo de carreras */}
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
            Bitácora remota del catálogo de carreras ({auditEvents.length})
          </h4>
          {auditEvents.length === 0 ? (
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              Aún no se registran movimientos sobre el catálogo de carreras en <code>bitacora_auditoria_udi</code>.
            </p>
          ) : (
            <div className="audit-log-scroll" data-testid="remote-careers-audit-table">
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

      {/* Confirmación de edición */}
      {confirmSavePending && editingRow && (
        <ConfirmModal
          isOpen={true}
          title="Confirmar modificación de carrera"
          message={`¿Confirmas actualizar la carrera "${editingRow.career.nombre}" (${editingRow.career.clave}) en Supabase? Su identificador interno y los expedientes históricos de alumnos se conservarán intactos.`}
          confirmLabel="Confirmar y guardar"
          onCancel={() => setConfirmSavePending(false)}
          onConfirm={() => void handleConfirmEdit()}
        />
      )}

      {/* Confirmación de activación / inactivación */}
      {confirmToggle && (
        <ConfirmModal
          isOpen={true}
          title={confirmToggle.nextActive ? 'Activar carrera' : 'Inactivar carrera'}
          message={
            confirmToggle.nextActive
              ? `¿Confirmas reactivar "${confirmToggle.row.career.nombre}" (${confirmToggle.row.career.clave}) en Supabase para nuevos registros de Alumno IPN?`
              : `¿Confirmas inactivar "${confirmToggle.row.career.nombre}" (${confirmToggle.row.career.clave})? Dejará de mostrarse para nuevas asignaciones, pero los ${confirmToggle.row.studentsCount} expediente(s) existente(s) conservarán su carrera histórica intacta.`
          }
          confirmLabel={confirmToggle.nextActive ? 'Activar carrera' : 'Inactivar carrera'}
          onCancel={() => setConfirmToggle(null)}
          onConfirm={() => void handleConfirmToggle()}
        />
      )}
    </div>
  );
};
