// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: CATÁLOGOS INSTITUCIONALES — CARRERAS Y PROGRAMAS ACADÉMICOS (ADMIN)
// (P0 — TRAMO A.5, EXCLUSIVO ROL ADMIN EN DEMO_ISOLATED)
// ============================================================================

import React, { useState } from 'react';
import { Building2, Pencil, Plus, Search, ShieldAlert, X } from 'lucide-react';
import {
  ACADEMIC_PROGRAM_TYPES,
  canRoleManageInstitutionalCatalogs,
  careerCatalogService,
  type CareerCatalogRowSummary,
  type CareerFormInput,
} from '../../../layer2_business/careerCatalogService';
import type { AcademicCareer, AcademicProgramType, AuthSession } from '../../../types';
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

export const CoordinationInstitutionalCatalogsView: React.FC<{
  session: AuthSession;
  version: number;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ session, version, onSuccess, onError }) => {
  void version;
  const [search, setSearch] = useState('');
  const [estadoFilter, setEstadoFilter] = useState<'TODOS' | 'ACTIVO' | 'INACTIVO'>('TODOS');
  const [tipoFilter, setTipoFilter] = useState<AcademicProgramType | 'TODOS'>('TODOS');
  const [unidadFilter, setUnidadFilter] = useState('TODAS');

  const [formMode, setFormMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingCareer, setEditingCareer] = useState<AcademicCareer | null>(null);
  const [form, setForm] = useState<CareerFormInput>(INITIAL_FORM);
  const [formLocalError, setFormLocalError] = useState<string | null>(null);
  const [confirmSavePending, setConfirmSavePending] = useState(false);

  const [confirmToggle, setConfirmToggle] = useState<{
    row: CareerCatalogRowSummary;
    nextActive: boolean;
  } | null>(null);

  // Guarda fail-closed: exclusivamente ADMIN puede administrar Catálogos institucionales
  if (!session.isAuthenticated || !session.user || !canRoleManageInstitutionalCatalogs(session.user.rol)) {
    return (
      <div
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
          La administración de carreras y programas académicos está reservada exclusivamente para el rol <strong>ADMIN</strong>.
        </p>
      </div>
    );
  }

  const allRes = careerCatalogService.listCareers();
  const filteredRes = careerCatalogService.listCareers({
    search,
    estado: estadoFilter,
    tipoPrograma: tipoFilter,
    unidadAcademica: unidadFilter,
  });
  const eventsRes = careerCatalogService.listCareerCatalogEvents(15);

  if (!allRes.ok || !filteredRes.ok) {
    return (
      <InlineNotice
        type="error"
        text={!allRes.ok ? allRes.error : !filteredRes.ok ? filteredRes.error : 'Error al cargar catálogo.'}
      />
    );
  }

  const allRows = allRes.data;
  const rows = filteredRes.data;
  const auditEvents = eventsRes.ok ? eventsRes.data : [];

  const activeCount = allRows.filter((r) => r.career.activo).length;
  const inactiveCount = allRows.length - activeCount;
  const distinctUnits = Array.from(
    new Set(allRows.map((r) => r.career.unidadAcademica).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'es-MX'));

  const openCreate = () => {
    setFormMode('create');
    setEditingCareer(null);
    setForm(INITIAL_FORM);
    setFormLocalError(null);
    setConfirmSavePending(false);
  };

  const openEdit = (career: AcademicCareer) => {
    setFormMode('edit');
    setEditingCareer(career);
    setForm({
      clave: career.clave,
      nombre: career.nombre,
      tipoPrograma: career.tipoPrograma,
      unidadAcademica: career.unidadAcademica,
    });
    setFormLocalError(null);
    setConfirmSavePending(false);
  };

  const closeForm = () => {
    setFormMode('closed');
    setEditingCareer(null);
    setForm(INITIAL_FORM);
    setFormLocalError(null);
    setConfirmSavePending(false);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormLocalError(null);

    if (formMode === 'create') {
      const res = careerCatalogService.createCareer(form);
      if (!res.ok) {
        setFormLocalError(res.error);
        onError(res.error);
        return;
      }
      closeForm();
      onSuccess(res.message);
      return;
    }

    if (formMode === 'edit' && editingCareer) {
      setConfirmSavePending(true);
    }
  };

  const handleConfirmEdit = () => {
    if (!editingCareer) return;
    setConfirmSavePending(false);
    const res = careerCatalogService.updateCareer(editingCareer.id, form);
    if (!res.ok) {
      setFormLocalError(res.error);
      onError(res.error);
      return;
    }
    closeForm();
    onSuccess(res.message);
  };

  const handleConfirmToggle = () => {
    if (!confirmToggle) return;
    const { row, nextActive } = confirmToggle;
    setConfirmToggle(null);
    const res = careerCatalogService.setCareerActive(row.career.id, nextActive);
    if (!res.ok) {
      onError(res.error);
      return;
    }
    onSuccess(res.message);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Catálogos institucionales"
        subtitle="Carreras y programas académicos disponibles para registro de Alumno IPN, gestión de usuarios y expedientes (DEMO_ISOLATED)"
        action={
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={formMode === 'create' ? closeForm : openCreate}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
          >
            {formMode === 'create' ? <X size={15} /> : <Plus size={15} />}
            <span>{formMode === 'create' ? 'Cerrar formulario' : 'Registrar carrera'}</span>
          </button>
        }
      />

      {/* Subtítulo del apartado */}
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
          <strong>Carreras y programas académicos:</strong> las carreras activas aparecen automáticamente en el
          registro de <em>Alumno IPN</em>. Inactivar una carrera la oculta para nuevos registros sin alterar los
          expedientes de alumnos existentes.
        </div>
      </div>

      {/* KPIs */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))',
          gap: '0.75rem',
        }}
      >
        <StatCard label="Programas registrados" value={allRows.length} hint="Catálogo institucional" tone="guinda" />
        <StatCard label="Carreras activas" value={activeCount} hint="Disponibles en registro IPN" tone="success" />
        <StatCard label="Carreras inactivas" value={inactiveCount} hint="Historial preservado" tone="oro" />
      </div>

      {/* Formulario Alta / Edición */}
      {formMode !== 'closed' && (
        <form
          onSubmit={handleFormSubmit}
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
                : `Editar carrera (${editingCareer?.id})`}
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
              <label className="form-label" htmlFor="cat-career-clave">Clave de carrera *</label>
              <input
                id="cat-career-clave"
                type="text"
                className="form-control"
                required
                maxLength={15}
                placeholder="Ej. LCI, IINF, IIA"
                value={form.clave}
                onChange={(e) => setForm((prev) => ({ ...prev, clave: e.target.value.toUpperCase() }))}
              />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="cat-career-nombre">Nombre completo *</label>
              <input
                id="cat-career-nombre"
                type="text"
                className="form-control"
                required
                placeholder="Ej. Ingeniería en Ciencia de Datos"
                value={form.nombre}
                onChange={(e) => setForm((prev) => ({ ...prev, nombre: e.target.value }))}
              />
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="cat-career-tipo">Tipo de programa académico *</label>
              <select
                id="cat-career-tipo"
                className="form-control"
                value={form.tipoPrograma}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, tipoPrograma: e.target.value as AcademicProgramType }))
                }
              >
                {ACADEMIC_PROGRAM_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label" htmlFor="cat-career-unidad">Unidad académica *</label>
              <input
                id="cat-career-unidad"
                type="text"
                className="form-control"
                required
                placeholder="Ej. UPIICSA"
                value={form.unidadAcademica}
                onChange={(e) => setForm((prev) => ({ ...prev, unidadAcademica: e.target.value }))}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={closeForm}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary btn-sm">
              {formMode === 'create' ? 'Guardar carrera' : 'Guardar cambios'}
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
            style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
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
      {rows.length === 0 ? (
        <EmptyState
          title="Sin carreras coincidentes"
          description="Ajusta los filtros de búsqueda o registra una nueva carrera en el catálogo."
        />
      ) : (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            overflowX: 'auto',
          }}
        >
          <table className="table" style={{ width: '100%', margin: 0, fontSize: '0.84rem' }}>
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
                    <td style={{ fontWeight: 600 }}>{career.nombre}</td>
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
                          onClick={() => openEdit(career)}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.76rem' }}
                        >
                          <Pencil size={13} />
                          Editar
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setConfirmToggle({ row, nextActive: !career.activo })}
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
      )}

      {/* Bitácora del catálogo de carreras */}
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
          Bitácora de movimientos del catálogo de carreras ({auditEvents.length})
        </h4>
        {auditEvents.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            Aún no se registran movimientos sobre el catálogo de carreras en esta sesión local.
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table" style={{ width: '100%', margin: 0, fontSize: '0.79rem' }}>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Acción</th>
                  <th>Actor</th>
                  <th>Detalle</th>
                </tr>
              </thead>
              <tbody>
                {auditEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{ev.timestamp}</td>
                    <td>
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
                    <td>
                      {ev.usuario} ({ev.rol})
                    </td>
                    <td>{ev.detalles}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Confirmación de edición */}
      {confirmSavePending && editingCareer && (
        <ConfirmModal
          isOpen={true}
          title="Confirmar modificación de carrera"
          message={`¿Confirmas actualizar la carrera "${editingCareer.nombre}" (${editingCareer.clave})? Su identificador interno y los expedientes históricos de alumnos se conservarán intactos.`}
          confirmLabel="Confirmar y guardar"
          onCancel={() => setConfirmSavePending(false)}
          onConfirm={handleConfirmEdit}
        />
      )}

      {/* Confirmación de activación / inactivación */}
      {confirmToggle && (
        <ConfirmModal
          isOpen={true}
          title={confirmToggle.nextActive ? 'Activar carrera' : 'Inactivar carrera'}
          message={
            confirmToggle.nextActive
              ? `¿Confirmas reactivar "${confirmToggle.row.career.nombre}" (${confirmToggle.row.career.clave}) para nuevos registros de Alumno IPN?`
              : `¿Confirmas inactivar "${confirmToggle.row.career.nombre}" (${confirmToggle.row.career.clave})? Dejará de mostrarse para nuevos registros, pero los ${confirmToggle.row.studentsCount} expediente(s) existente(s) conservarán su carrera histórica intacta.`
          }
          confirmLabel={confirmToggle.nextActive ? 'Activar carrera' : 'Inactivar carrera'}
          onCancel={() => setConfirmToggle(null)}
          onConfirm={handleConfirmToggle}
        />
      )}
    </div>
  );
};
