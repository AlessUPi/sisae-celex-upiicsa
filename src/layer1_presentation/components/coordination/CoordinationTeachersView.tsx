// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: E.3 GESTIÓN DE DOCENTES (PORTAL DE COORDINACIÓN)
// ============================================================================

import React, { useState } from 'react';
import { Plus, Search, UserCog, X } from 'lucide-react';
import { type TeacherFormInput } from '../../../layer2_business/coordinationRules';
import { authService, validateNewLocalPassword } from '../../../layer2_business/authService';
import { academicCatalogReader } from '../../../layer2_business/catalogReadContracts';
import {
  coordinationService,
  type TeacherDetailSummary,
} from '../../../layer2_business/coordinationService';
import type { LanguageCategory, Teacher } from '../../../types';
import {
  ConfirmModal,
  EmptyState,
  InlineNotice,
  SectionHeader,
  StatusBadge,
} from '../teacher/teacherUi';

const EMPTY_FORM: TeacherFormInput = {
  nombreCompleto: '',
  especialidad: '',
  idiomas: ['Inglés'],
  certificaciones: '',
  correo: '',
  telefono: '',
  semblanza: '',
};

export const CoordinationTeachersView: React.FC<{
  version: number;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ version, onSuccess, onError }) => {
  void version;
  const [search, setSearch] = useState('');
  const [filterIdioma, setFilterIdioma] = useState('TODOS');
  const [filterEsp, setFilterEsp] = useState('');
  const [filterEstado, setFilterEstado] = useState<'TODOS' | 'ACTIVO' | 'INACTIVO'>('TODOS');

  const [selectedId, setSelectedId] = useState<string>('');
  const [formMode, setFormMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingTeacherId, setEditingTeacherId] = useState<string>('');
  const [form, setForm] = useState<TeacherFormInput>(EMPTY_FORM);
  const [initialPassword, setInitialPassword] = useState('');
  const [initialConfirmPassword, setInitialConfirmPassword] = useState('');
  const [confirmState, setConfirmState] = useState<{
    teacher: Teacher;
    nextActive: boolean;
  } | null>(null);

  const allCatalogLanguages = academicCatalogReader.getLanguages().map((l) => l.nombre);
  const activeCatalogLanguages = academicCatalogReader.getActiveLanguages().map((l) => l.nombre);
  const editableFormLanguages = Array.from(
    new Set([...activeCatalogLanguages, ...(formMode === 'edit' ? form.idiomas : [])])
  );

  const listRes = coordinationService.listTeachers({
    search,
    idioma: filterIdioma,
    especialidad: filterEsp,
    estado: filterEstado,
  });

  if (!listRes.ok) {
    return <InlineNotice type="error" text={listRes.error} />;
  }

  const rows = listRes.data;
  const detailTarget: TeacherDetailSummary | undefined =
    rows.find((r) => r.teacher.id === selectedId) || rows[0];

  const openCreate = () => {
    setFormMode('create');
    setEditingTeacherId('');
    setForm(EMPTY_FORM);
    setInitialPassword('');
    setInitialConfirmPassword('');
  };

  const openEdit = (t: Teacher) => {
    setFormMode('edit');
    setEditingTeacherId(t.id);
    setForm({
      nombreCompleto: t.nombreCompleto,
      especialidad: t.especialidad,
      idiomas: [...t.idiomas],
      certificaciones: t.certificaciones,
      correo: t.correo,
      telefono: t.telefono,
      semblanza: t.semblanza,
    });
  };

  const toggleLanguage = (lang: LanguageCategory) => {
    setForm((prev) => {
      const exists = prev.idiomas.includes(lang);
      return {
        ...prev,
        idiomas: exists
          ? prev.idiomas.filter((l) => l !== lang)
          : [...prev.idiomas, lang],
      };
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (formMode === 'create') {
      const wantsPassword = initialPassword.length > 0 || initialConfirmPassword.length > 0;
      if (wantsPassword) {
        const pwCheck = validateNewLocalPassword(initialPassword, initialConfirmPassword);
        if (!pwCheck.valid) {
          onError(pwCheck.error!);
          return;
        }
      }

      const res = coordinationService.createTeacher(form);
      if (!res.ok) {
        onError(res.error);
        return;
      }

      if (wantsPassword) {
        const credRes = authService.configureLocalCredential(
          res.data.correo,
          initialPassword,
          initialConfirmPassword
        );
        setInitialPassword('');
        setInitialConfirmPassword('');
        if (!credRes.success) {
          setSelectedId(res.data.id);
          setFormMode('closed');
          onError(
            `Docente ${res.data.nombreCompleto} creado, pero no se asignó la contraseña inicial: ${credRes.message}`
          );
          return;
        }
      }

      setInitialPassword('');
      setInitialConfirmPassword('');
      setSelectedId(res.data.id);
      setFormMode('closed');
      onSuccess(
        wantsPassword
          ? `Docente ${res.data.nombreCompleto} (${res.data.id}) dado de alta con credencial local individual.`
          : `Docente ${res.data.nombreCompleto} (${res.data.id}) dado de alta correctamente.`
      );
    } else if (formMode === 'edit' && editingTeacherId) {
      const res = coordinationService.updateTeacher(editingTeacherId, form);
      if (!res.ok) {
        onError(res.error);
        return;
      }
      setSelectedId(res.data.id);
      setFormMode('closed');
      onSuccess(`Expediente docente ${res.data.id} actualizado.`);
    }
  };

  const handleConfirmToggle = () => {
    if (!confirmState) return;
    const { teacher, nextActive } = confirmState;
    setConfirmState(null);
    const res = coordinationService.setTeacherActive(teacher.id, nextActive);
    if (!res.ok) {
      onError(res.error);
      return;
    }
    onSuccess(
      nextActive
        ? `Docente ${teacher.nombreCompleto} reactivado.`
        : `Docente ${teacher.nombreCompleto} inactivado conservando su historial.`
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Gestión de docentes"
        subtitle="Directorio académico, carga horaria, altas demostrativas e inactivación controlada sin pérdida histórica"
        action={
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={openCreate}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
          >
            <Plus size={15} />
            Registrar docente
          </button>
        }
      />

      <InlineNotice
        type="info"
        text="Nota de seguridad: el registro académico de docentes en DEMO_ISOLATED no crea cuentas ni credenciales reales de autenticación."
      />

      {/* Filtros */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: '0.65rem',
        }}
      >
        <div style={{ position: 'relative' }}>
          <Search
            size={14}
            color="var(--text-muted)"
            style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            type="text"
            aria-label="Buscar docente por nombre o ID"
            placeholder="Buscar nombre o ID (prof-01)..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{
              width: '100%',
              padding: '0.48rem 0.65rem 0.48rem 2rem',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-alt)',
              color: 'var(--text-main)',
              fontSize: '0.84rem',
            }}
          />
        </div>

        <select
          aria-label="Filtrar por idioma docente"
          value={filterIdioma}
          onChange={(e) => setFilterIdioma(e.target.value)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.84rem',
          }}
        >
          <option value="TODOS">Todos los idiomas</option>
          {allCatalogLanguages.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>

        <input
          type="text"
          aria-label="Filtrar por especialidad"
          placeholder="Especialidad (ej. TOEFL, DELF)..."
          value={filterEsp}
          onChange={(e) => setFilterEsp(e.target.value)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.84rem',
          }}
        />

        <select
          aria-label="Filtrar por estado docente"
          value={filterEstado}
          onChange={(e) => setFilterEstado(e.target.value as 'TODOS' | 'ACTIVO' | 'INACTIVO')}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.84rem',
          }}
        >
          <option value="TODOS">Todos los estados</option>
          <option value="ACTIVO">Solo activos</option>
          <option value="INACTIVO">Solo inactivos</option>
        </select>
      </div>

      {/* Formulario Alta / Edición */}
      {formMode !== 'closed' && (
        <form
          onSubmit={handleSubmit}
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color-focus)',
            borderRadius: '8px',
            padding: '1.15rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.85rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--header-title-color)' }}>
              {formMode === 'create'
                ? 'Registrar nuevo docente académico'
                : `Editar expediente docente (${editingTeacherId})`}
            </h3>
            <button
              type="button"
              onClick={() => setFormMode('closed')}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
              aria-label="Cerrar formulario docente"
            >
              <X size={18} />
            </button>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '0.75rem',
            }}
          >
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                Nombre completo *
              </label>
              <input
                type="text"
                required
                value={form.nombreCompleto}
                onChange={(e) => setForm({ ...form, nombreCompleto: e.target.value })}
                placeholder="Ej. Mtra. Lucía Navarro Pérez"
                style={{
                  width: '100%',
                  padding: '0.48rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--text-main)',
                  fontSize: '0.84rem',
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                Correo electrónico *
              </label>
              <input
                type="email"
                required
                value={form.correo}
                onChange={(e) => setForm({ ...form, correo: e.target.value })}
                placeholder="docente.demo@ipn.mx"
                style={{
                  width: '100%',
                  padding: '0.48rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--text-main)',
                  fontSize: '0.84rem',
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                Teléfono (10 dígitos) *
              </label>
              <input
                type="text"
                required
                value={form.telefono}
                onChange={(e) => setForm({ ...form, telefono: e.target.value })}
                placeholder="5512345678"
                style={{
                  width: '100%',
                  padding: '0.48rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--text-main)',
                  fontSize: '0.84rem',
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                Especialidad académica *
              </label>
              <input
                type="text"
                required
                value={form.especialidad}
                onChange={(e) => setForm({ ...form, especialidad: e.target.value })}
                placeholder="Inglés Académico y Certificaciones"
                style={{
                  width: '100%',
                  padding: '0.48rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--text-main)',
                  fontSize: '0.84rem',
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                Certificaciones
              </label>
              <input
                type="text"
                value={form.certificaciones}
                onChange={(e) => setForm({ ...form, certificaciones: e.target.value })}
                placeholder="CELTA, TKT, CENNI C1"
                style={{
                  width: '100%',
                  padding: '0.48rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--text-main)',
                  fontSize: '0.84rem',
                }}
              />
            </div>
          </div>

          <div>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.35rem' }}>
              Idiomas que imparte *
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem' }}>
              {editableFormLanguages.map((lang) => (
                <label
                  key={lang}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.35rem',
                    fontSize: '0.82rem',
                    padding: '0.3rem 0.6rem',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-alt)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={form.idiomas.includes(lang)}
                    onChange={() => toggleLanguage(lang)}
                  />
                  {lang}
                </label>
              ))}
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
              Semblanza académica
            </label>
            <textarea
              rows={2}
              value={form.semblanza}
              onChange={(e) => setForm({ ...form, semblanza: e.target.value })}
              placeholder="Trayectoria docente y enfoque pedagógico..."
              style={{
                width: '100%',
                padding: '0.48rem 0.65rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-alt)',
                color: 'var(--text-main)',
                fontSize: '0.84rem',
              }}
            />
          </div>

          {formMode === 'create' && (
            <div
              style={{
                padding: '0.8rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-alt)',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: '0.75rem',
              }}
            >
              <div style={{ gridColumn: '1 / -1', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                <strong>Credencial local inicial de acceso docente (opcional):</strong> si la capturas,
                el docente podrá iniciar sesión inmediatamente en el Portal Docente con su correo.
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                  Contraseña individual (mín. 8 caracteres)
                </label>
                <input
                  type="password"
                  minLength={8}
                  autoComplete="new-password"
                  value={initialPassword}
                  onChange={(e) => setInitialPassword(e.target.value)}
                  placeholder="Opcional: contraseña privada"
                  style={{
                    width: '100%',
                    padding: '0.48rem 0.65rem',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-main)',
                    fontSize: '0.84rem',
                  }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                  Confirmar contraseña
                </label>
                <input
                  type="password"
                  minLength={8}
                  autoComplete="new-password"
                  value={initialConfirmPassword}
                  onChange={(e) => setInitialConfirmPassword(e.target.value)}
                  placeholder="Repite la contraseña"
                  style={{
                    width: '100%',
                    padding: '0.48rem 0.65rem',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-main)',
                    fontSize: '0.84rem',
                  }}
                />
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.55rem' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setInitialPassword('');
                setInitialConfirmPassword('');
                setFormMode('closed');
              }}
            >
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary btn-sm">
              {formMode === 'create' ? 'Guardar docente' : 'Actualizar expediente'}
            </button>
          </div>
        </form>
      )}

      {rows.length === 0 ? (
        <EmptyState
          title="No se encontraron docentes con los filtros seleccionados"
          description="Ajusta los criterios de búsqueda o limpia los filtros para visualizar la plantilla docente."
        />
      ) : (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1rem',
          }}
        >
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                  <th style={{ padding: '0.55rem' }}>ID</th>
                  <th style={{ padding: '0.55rem' }}>Docente</th>
                  <th style={{ padding: '0.55rem' }}>Idiomas</th>
                  <th style={{ padding: '0.55rem' }}>Carga vigente</th>
                  <th style={{ padding: '0.55rem' }}>Estado</th>
                  <th style={{ padding: '0.55rem' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.teacher.id}
                    style={{
                      borderBottom: '1px solid var(--border-color)',
                      backgroundColor:
                        detailTarget?.teacher.id === r.teacher.id ? 'var(--bg-alt)' : 'transparent',
                    }}
                  >
                    <td style={{ padding: '0.55rem', fontWeight: 700 }}>{r.teacher.id}</td>
                    <td style={{ padding: '0.55rem' }}>
                      <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>{r.teacher.nombreCompleto}</div>
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>{r.teacher.especialidad}</div>
                    </td>
                    <td style={{ padding: '0.55rem' }}>{r.teacher.idiomas.join(', ')}</td>
                    <td style={{ padding: '0.55rem' }}>
                      {r.activeGroupsCount} grupo(s) · {r.weeklyHours} h/sem · {r.studentsCount} alumno(s)
                    </td>
                    <td style={{ padding: '0.55rem' }}>
                      <StatusBadge
                        label={r.teacher.activo ? 'Activo' : 'Inactivo'}
                        tone={r.teacher.activo ? 'success' : 'neutral'}
                      />
                    </td>
                    <td style={{ padding: '0.55rem' }}>
                      <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setSelectedId(r.teacher.id)}
                        >
                          Detalle
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openEdit(r.teacher)}
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() =>
                            setConfirmState({
                              teacher: r.teacher,
                              nextActive: !r.teacher.activo,
                            })
                          }
                        >
                          {r.teacher.activo ? 'Inactivar' : 'Activar'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Detalle académico del docente seleccionado */}
      {detailTarget && (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1.15rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <UserCog size={18} color="var(--portal-icon-color)" />
              <h3 style={{ margin: 0, fontSize: '1rem', color: 'var(--header-title-color)' }}>
                Expediente académico: {detailTarget.teacher.nombreCompleto} ({detailTarget.teacher.id})
              </h3>
            </div>
            <StatusBadge
              label={`${detailTarget.historicalEnrollments} acreditado(s) históricos`}
              tone="info"
            />
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '0.65rem',
              marginBottom: '0.85rem',
              fontSize: '0.84rem',
            }}
          >
            <div><strong>Correo:</strong> {detailTarget.teacher.correo}</div>
            <div><strong>Teléfono:</strong> {detailTarget.teacher.telefono}</div>
            <div><strong>Certificaciones:</strong> {detailTarget.teacher.certificaciones || 'Sin registro'}</div>
            <div><strong>Carga horaria vigente:</strong> {detailTarget.weeklyHours} h/semana</div>
          </div>

          {detailTarget.teacher.semblanza && (
            <p style={{ fontSize: '0.83rem', color: 'var(--text-secondary)', margin: '0 0 0.85rem 0' }}>
              {detailTarget.teacher.semblanza}
            </p>
          )}

          <h4 style={{ margin: '0 0 0.45rem 0', fontSize: '0.88rem', color: 'var(--header-title-color)' }}>
            Grupos vinculados ({detailTarget.groups.length})
          </h4>
          {detailTarget.groups.length === 0 ? (
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              Este docente no tiene grupos asignados actualmente.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                    <th style={{ padding: '0.4rem' }}>Código</th>
                    <th style={{ padding: '0.4rem' }}>Grupo</th>
                    <th style={{ padding: '0.4rem' }}>Horario</th>
                    <th style={{ padding: '0.4rem' }}>Salón</th>
                    <th style={{ padding: '0.4rem' }}>Alumnos</th>
                    <th style={{ padding: '0.4rem' }}>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {detailTarget.groups.map((g) => (
                    <tr key={g.groupId} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.4rem', fontWeight: 700 }}>{g.codigo}</td>
                      <td style={{ padding: '0.4rem' }}>{g.nombre}</td>
                      <td style={{ padding: '0.4rem' }}>{g.horarioTexto}</td>
                      <td style={{ padding: '0.4rem' }}>{g.salon}</td>
                      <td style={{ padding: '0.4rem' }}>{g.activeEnrollments.length}</td>
                      <td style={{ padding: '0.4rem' }}>
                        <StatusBadge
                          label={g.statusLabel}
                          tone={g.statusLabel === 'VIGENTE' ? 'success' : g.statusLabel === 'FUERA_DE_CATALOGO' ? 'warning' : 'neutral'}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <ConfirmModal
        isOpen={confirmState !== null}
        title={confirmState?.nextActive ? 'Activar docente' : 'Inactivar docente'}
        message={
          confirmState
            ? confirmState.nextActive
              ? `¿Confirmas reactivar a ${confirmState.teacher.nombreCompleto} (${confirmState.teacher.id}) para recibir nuevas asignaciones?`
              : `¿Confirmas inactivar a ${confirmState.teacher.nombreCompleto} (${confirmState.teacher.id})? Sus registros históricos se conservarán intactos.`
            : ''
        }
        confirmLabel={confirmState?.nextActive ? 'Activar' : 'Inactivar'}
        onConfirm={handleConfirmToggle}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
};
