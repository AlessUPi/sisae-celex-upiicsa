// ============================================================================
// SISTEMA DE ADMINISTRACIÓN ESCOLAR (SISAE) – MÓDULO CELEX UPIICSA IPN
// CAPA 1: E.4 GESTIÓN DE GRUPOS Y CURSOS (PORTAL DE COORDINACIÓN)
// ============================================================================

import React, { useState } from 'react';
import { BookOpen, Plus, Search, X } from 'lucide-react';
import {
  CURRENT_ACADEMIC_PERIOD,
  LEVELS,
  MODALITIES,
  TURNOS,
  VALID_WEEKDAYS,
  type GroupFormInput,
} from '../../../layer2_business/coordinationRules';
import { academicCatalogReader } from '../../../layer2_business/catalogReadContracts';
import { getMexicoCityDateKey } from '../../../utils/dateFormatter';
import {
  coordinationService,
  type CoordinationGroup,
  type CoordinationGroupStatusLabel,
} from '../../../layer2_business/coordinationService';
import type { CourseLevel, CourseModality, LanguageCategory, TurnoType } from '../../../types';
import {
  ConfirmModal,
  EmptyState,
  InlineNotice,
  SectionHeader,
  StatusBadge,
} from '../teacher/teacherUi';

const EMPTY_GROUP_FORM: GroupFormInput & { profesorId: string } = {
  nombre: '',
  idioma: 'Inglés',
  nivel: 'Básico',
  codigoGrupo: '',
  modalidad: 'Regular',
  turno: 'Matutino',
  semestrePeriodo: CURRENT_ACADEMIC_PERIOD,
  cupoMaximo: 25,
  salonOEspacio: '',
  dias: ['Lunes', 'Miércoles'],
  horaInicio: '09:00',
  horaFin: '11:00',
  fechaInicio: '',
  fechaFin: '',
  profesorId: '',
};

function toDateInputValue(raw?: string): string {
  if (!raw) return '';
  return getMexicoCityDateKey(raw) || raw;
}

export const CoordinationGroupsView: React.FC<{
  version: number;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ version, onSuccess, onError }) => {
  void version;
  const [search, setSearch] = useState('');
  const [filterIdioma, setFilterIdioma] = useState('TODOS');
  const [filterNivel, setFilterNivel] = useState('TODOS');
  const [filterModalidad, setFilterModalidad] = useState('TODAS');
  const [filterEstado, setFilterEstado] = useState<'TODOS' | CoordinationGroupStatusLabel>('TODOS');

  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [formMode, setFormMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingGroup, setEditingGroup] = useState<CoordinationGroup | null>(null);
  const [form, setForm] = useState<GroupFormInput & { profesorId: string }>(EMPTY_GROUP_FORM);
  const [confirmToggle, setConfirmToggle] = useState<{
    group: CoordinationGroup;
    nextActive: boolean;
  } | null>(null);

  const allCatalogLanguages = academicCatalogReader.getLanguages().map((l) => l.nombre);
  const activeCatalogLanguages = academicCatalogReader.getActiveLanguages().map((l) => l.nombre);
  const formLanguageOptions = Array.from(
    new Set([
      ...activeCatalogLanguages,
      ...(formMode === 'edit' && editingGroup ? [editingGroup.idioma as LanguageCategory] : []),
    ])
  );

  const groupsRes = coordinationService.listGroups({
    search,
    idioma: filterIdioma,
    nivel: filterNivel,
    modalidad: filterModalidad,
    estado: filterEstado,
  });
  const teachersRes = coordinationService.listTeachers({ estado: 'ACTIVO' });

  if (!groupsRes.ok) {
    return <InlineNotice type="error" text={groupsRes.error} />;
  }

  const groups = groupsRes.data;
  const activeTeachers = teachersRes.ok ? teachersRes.data.map((d) => d.teacher) : [];
  const selectedGroup = groups.find((g) => g.groupId === selectedGroupId) || groups[0];
  const detailRes = selectedGroup
    ? coordinationService.getGroupDetail(selectedGroup.groupId)
    : null;

  const openCreate = () => {
    setFormMode('create');
    setEditingGroup(null);
    setForm({
      ...EMPTY_GROUP_FORM,
      idioma: (activeCatalogLanguages[0] || 'Inglés') as LanguageCategory,
    });
  };

  const openEdit = (g: CoordinationGroup) => {
    setFormMode('edit');
    setEditingGroup(g);
    setForm({
      nombre: g.nombre,
      idioma: g.idioma as LanguageCategory,
      nivel: (LEVELS.includes(g.nivel as CourseLevel)
        ? g.nivel
        : 'Básico') as CourseLevel,
      codigoGrupo: g.codigo,
      modalidad: (MODALITIES.includes(g.modalidad as CourseModality)
        ? g.modalidad
        : 'Regular') as CourseModality,
      turno: (TURNOS.includes(g.turno as TurnoType) ? g.turno : 'Matutino') as TurnoType,
      semestrePeriodo: g.periodo || CURRENT_ACADEMIC_PERIOD,
      cupoMaximo: g.cupoMaximo ?? 25,
      salonOEspacio: g.salon,
      dias: [...g.dias],
      horaInicio: g.horaInicio,
      horaFin: g.horaFin,
      fechaInicio: toDateInputValue(g.course?.fechaInicio),
      fechaFin: toDateInputValue(g.course?.fechaFin),
      profesorId: g.teacherId,
    });
  };

  const toggleDay = (day: string) => {
    setForm((prev) => ({
      ...prev,
      dias: prev.dias.includes(day)
        ? prev.dias.filter((d) => d !== day)
        : [...prev.dias, day],
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (formMode === 'create') {
      const res = coordinationService.createGroup({ ...form, requireDates: true });
      if (!res.ok) {
        onError(res.error);
        return;
      }
      setSelectedGroupId(res.data.groupId);
      setFormMode('closed');
      onSuccess(`Grupo ${res.data.codigo} (${res.data.nombre}) creado correctamente.`);
    } else if (formMode === 'edit' && editingGroup) {
      const res = coordinationService.updateGroup(editingGroup.groupId, {
        ...form,
        requireDates: true,
      });
      if (!res.ok) {
        onError(res.error);
        return;
      }
      setSelectedGroupId(res.data.groupId);
      setFormMode('closed');
      onSuccess(`Grupo ${res.data.codigo} actualizado.`);
    }
  };

  const handleConfirmToggle = () => {
    if (!confirmToggle) return;
    const { group, nextActive } = confirmToggle;
    setConfirmToggle(null);
    const res = coordinationService.setGroupActive(group.groupId, nextActive);
    if (!res.ok) {
      onError(res.error);
      return;
    }
    onSuccess(`Grupo ${group.codigo} marcado como ${nextActive ? 'VIGENTE' : 'INACTIVO'}.`);
  };

  const lockIdentityFields =
    formMode === 'edit' && editingGroup !== null && editingGroup.enrollments.length > 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Gestión de grupos y cursos"
        subtitle="Catálogo vigente, programación demostrativa, control estricto de cupos y preservación de grupos históricos o fuera de catálogo"
        action={
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={openCreate}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
          >
            <Plus size={15} />
            Crear grupo
          </button>
        }
      />

      {/* Filtros */}
      <div
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '1rem',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))',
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
            aria-label="Buscar grupo"
            placeholder="Código, curso o docente..."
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
          aria-label="Filtrar grupo por idioma"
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

        <select
          aria-label="Filtrar grupo por nivel"
          value={filterNivel}
          onChange={(e) => setFilterNivel(e.target.value)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.84rem',
          }}
        >
          <option value="TODOS">Todos los niveles</option>
          {LEVELS.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar grupo por modalidad"
          value={filterModalidad}
          onChange={(e) => setFilterModalidad(e.target.value)}
          style={{
            padding: '0.48rem 0.65rem',
            borderRadius: '6px',
            border: '1px solid var(--border-color)',
            backgroundColor: 'var(--bg-alt)',
            color: 'var(--text-main)',
            fontSize: '0.84rem',
          }}
        >
          <option value="TODAS">Todas las modalidades</option>
          {MODALITIES.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar grupo por estado"
          value={filterEstado}
          onChange={(e) =>
            setFilterEstado(e.target.value as 'TODOS' | CoordinationGroupStatusLabel)
          }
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
          <option value="VIGENTE">Vigentes</option>
          <option value="INACTIVO">Inactivos</option>
          <option value="HISTORICO">Históricos</option>
          <option value="FUERA_DE_CATALOGO">Fuera de catálogo</option>
        </select>
      </div>

      {/* Formulario Crear / Editar Grupo */}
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
                ? 'Crear nuevo grupo CELEX'
                : `Editar grupo ${editingGroup?.codigo}`}
            </h3>
            <button
              type="button"
              onClick={() => setFormMode('closed')}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}
              aria-label="Cerrar formulario grupo"
            >
              <X size={18} />
            </button>
          </div>

          {lockIdentityFields && (
            <InlineNotice
              type="info"
              text="El grupo ya cuenta con inscripciones registradas: idioma, código de grupo y periodo quedan protegidos contra cambios."
            />
          )}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
              gap: '0.75rem',
            }}
          >
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                Nombre del curso/grupo *
              </label>
              <input
                type="text"
                required
                value={form.nombre}
                onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                placeholder="Inglés Intermedio 2 (Regular)"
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
                Código de grupo *
              </label>
              <input
                type="text"
                required
                disabled={lockIdentityFields}
                value={form.codigoGrupo}
                onChange={(e) => setForm({ ...form, codigoGrupo: e.target.value.toUpperCase() })}
                placeholder="INT-02"
                style={{
                  width: '100%',
                  padding: '0.48rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--text-main)',
                  fontSize: '0.84rem',
                  opacity: lockIdentityFields ? 0.65 : 1,
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                Idioma *
              </label>
              <select
                disabled={lockIdentityFields}
                value={form.idioma}
                onChange={(e) => setForm({ ...form, idioma: e.target.value as LanguageCategory })}
                style={{
                  width: '100%',
                  padding: '0.48rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--text-main)',
                  fontSize: '0.84rem',
                  opacity: lockIdentityFields ? 0.65 : 1,
                }}
              >
                {formLanguageOptions.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                Nivel *
              </label>
              <select
                value={form.nivel}
                onChange={(e) => setForm({ ...form, nivel: e.target.value as CourseLevel })}
                style={{
                  width: '100%',
                  padding: '0.48rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--text-main)',
                  fontSize: '0.84rem',
                }}
              >
                {LEVELS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                Modalidad *
              </label>
              <select
                value={form.modalidad}
                onChange={(e) => setForm({ ...form, modalidad: e.target.value as CourseModality })}
                style={{
                  width: '100%',
                  padding: '0.48rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--text-main)',
                  fontSize: '0.84rem',
                }}
              >
                {MODALITIES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                Turno *
              </label>
              <select
                value={form.turno}
                onChange={(e) => setForm({ ...form, turno: e.target.value as TurnoType })}
                style={{
                  width: '100%',
                  padding: '0.48rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--text-main)',
                  fontSize: '0.84rem',
                }}
              >
                {TURNOS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                Periodo (AAAA-1 / AAAA-2) *
              </label>
              <input
                type="text"
                required
                disabled={lockIdentityFields}
                value={form.semestrePeriodo}
                onChange={(e) => setForm({ ...form, semestrePeriodo: e.target.value })}
                style={{
                  width: '100%',
                  padding: '0.48rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-alt)',
                  color: 'var(--text-main)',
                  fontSize: '0.84rem',
                  opacity: lockIdentityFields ? 0.65 : 1,
                }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                Cupo máximo (1–60) *
              </label>
              <input
                type="number"
                required
                min={1}
                max={60}
                value={form.cupoMaximo}
                onChange={(e) => setForm({ ...form, cupoMaximo: Number(e.target.value) })}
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
                Salón o espacio *
              </label>
              <input
                type="text"
                required
                value={form.salonOEspacio}
                onChange={(e) => setForm({ ...form, salonOEspacio: e.target.value })}
                placeholder="Edificio CELEX - Aula 204"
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
                Hora inicio (HH:MM) *
              </label>
              <input
                type="time"
                required
                value={form.horaInicio}
                onChange={(e) => setForm({ ...form, horaInicio: e.target.value })}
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
                Hora término (HH:MM) *
              </label>
              <input
                type="time"
                required
                value={form.horaFin}
                onChange={(e) => setForm({ ...form, horaFin: e.target.value })}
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
              <label
                htmlFor="coord-group-fecha-inicio"
                style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}
              >
                Fecha de inicio *
              </label>
              <input
                id="coord-group-fecha-inicio"
                type="date"
                required
                value={form.fechaInicio || ''}
                onChange={(e) => setForm({ ...form, fechaInicio: e.target.value })}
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
              <label
                htmlFor="coord-group-fecha-fin"
                style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}
              >
                Fecha de finalización *
              </label>
              <input
                id="coord-group-fecha-fin"
                type="date"
                required
                value={form.fechaFin || ''}
                onChange={(e) => setForm({ ...form, fechaFin: e.target.value })}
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
              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.25rem' }}>
                  Docente inicial (opcional)
                </label>
                <select
                  value={form.profesorId}
                  onChange={(e) => setForm({ ...form, profesorId: e.target.value })}
                  style={{
                    width: '100%',
                    padding: '0.48rem 0.65rem',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-alt)',
                    color: 'var(--text-main)',
                    fontSize: '0.84rem',
                  }}
                >
                  <option value="">Sin docente asignado (pendiente)</option>
                  {activeTeachers
                    .filter((t) => t.idiomas.includes(form.idioma))
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.nombreCompleto} ({t.id})
                      </option>
                    ))}
                </select>
              </div>
            )}
          </div>

          <div>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.35rem' }}>
              Días de sesión *
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem' }}>
              {VALID_WEEKDAYS.map((day) => (
                <label
                  key={day}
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
                    checked={form.dias.includes(day)}
                    onChange={() => toggleDay(day)}
                  />
                  {day}
                </label>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.55rem' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFormMode('closed')}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary btn-sm">
              {formMode === 'create' ? 'Crear grupo' : 'Guardar cambios'}
            </button>
          </div>
        </form>
      )}

      {groups.length === 0 ? (
        <EmptyState
          title="No hay grupos que coincidan con el filtro"
          description="Ajusta la búsqueda o crea un nuevo grupo demostrativo."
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
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                  <th style={{ padding: '0.55rem' }}>Código</th>
                  <th style={{ padding: '0.55rem' }}>Curso y periodo</th>
                  <th style={{ padding: '0.55rem' }}>Docente</th>
                  <th style={{ padding: '0.55rem' }}>Horario y salón</th>
                  <th style={{ padding: '0.55rem' }}>Ocupación</th>
                  <th style={{ padding: '0.55rem' }}>Estado</th>
                  <th style={{ padding: '0.55rem' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <tr
                    key={g.groupId}
                    style={{
                      borderBottom: '1px solid var(--border-color)',
                      backgroundColor:
                        selectedGroup?.groupId === g.groupId ? 'var(--bg-alt)' : 'transparent',
                    }}
                  >
                    <td style={{ padding: '0.55rem', fontWeight: 700 }}>{g.codigo}</td>
                    <td style={{ padding: '0.55rem' }}>
                      <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>{g.nombre}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                        {g.idioma} · {g.nivel} · {g.modalidad} · {g.periodo || 'Sin periodo'}
                      </div>
                    </td>
                    <td style={{ padding: '0.55rem' }}>
                      {g.teacherName}
                      {g.teacherId && !g.teacherActive && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--color-warning)' }}>
                          (Docente inactivo)
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '0.55rem' }}>
                      <div>{g.horarioTexto}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{g.salon}</div>
                    </td>
                    <td style={{ padding: '0.55rem', fontWeight: 700 }}>
                      {g.cupoMaximo !== null ? `${g.effectiveOccupancy}/${g.cupoMaximo}` : `${g.effectiveOccupancy} (N/D)`}
                    </td>
                    <td style={{ padding: '0.55rem' }}>
                      <StatusBadge
                        label={g.statusLabel === 'FUERA_DE_CATALOGO' ? 'Fuera de catálogo' : g.statusLabel}
                        tone={
                          g.statusLabel === 'VIGENTE'
                            ? 'success'
                            : g.statusLabel === 'FUERA_DE_CATALOGO'
                            ? 'warning'
                            : 'neutral'
                        }
                      />
                    </td>
                    <td style={{ padding: '0.55rem' }}>
                      <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setSelectedGroupId(g.groupId)}
                        >
                          Detalle
                        </button>
                        {!g.catalogMissing && (
                          <>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => openEdit(g)}
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() =>
                                setConfirmToggle({ group: g, nextActive: !g.activa })
                              }
                            >
                              {g.activa ? 'Inactivar' : 'Activar'}
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Detalle y alumnos del grupo */}
      {detailRes && detailRes.ok && (
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '1.15rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginBottom: '0.65rem' }}>
            <BookOpen size={18} color="var(--portal-icon-color)" />
            <h3 style={{ margin: 0, fontSize: '1rem', color: 'var(--header-title-color)' }}>
              Detalle de grupo: {detailRes.data.group.codigo} — {detailRes.data.group.nombre}
            </h3>
          </div>
          {detailRes.data.group.catalogMissing && (
            <div style={{ marginBottom: '0.75rem' }}>
              <InlineNotice
                type="info"
                text="Grupo histórico/fuera de catálogo detectado por inscripción activa. Se conserva íntegro; puedes ajustarle horario, salón o docente en sus secciones respectivas."
              />
            </div>
          )}
          <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
            Inscripciones no canceladas: <strong>{detailRes.data.enrolledStudents.length}</strong> · Canceladas conservadas: <strong>{detailRes.data.group.canceladas}</strong>
          </div>
          {detailRes.data.enrolledStudents.length === 0 ? (
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              Este grupo no tiene alumnos inscritos registrados individualmente en el árbol local.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border-color)', textAlign: 'left', color: 'var(--text-secondary)' }}>
                    <th style={{ padding: '0.4rem' }}>Folio</th>
                    <th style={{ padding: '0.4rem' }}>Boleta / ID</th>
                    <th style={{ padding: '0.4rem' }}>Alumno</th>
                    <th style={{ padding: '0.4rem' }}>Estado</th>
                    <th style={{ padding: '0.4rem' }}>Asistencia</th>
                  </tr>
                </thead>
                <tbody>
                  {detailRes.data.enrolledStudents.map((s) => (
                    <tr key={s.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.4rem', fontWeight: 700 }}>{s.folio}</td>
                      <td style={{ padding: '0.4rem' }}>{s.alumnoBoleta}</td>
                      <td style={{ padding: '0.4rem' }}>{s.alumnoNombre}</td>
                      <td style={{ padding: '0.4rem' }}>
                        <StatusBadge
                          label={s.estado}
                          tone={s.estado === 'ACREDITADO' ? 'success' : 'info'}
                        />
                      </td>
                      <td style={{ padding: '0.4rem' }}>
                        {s.asistenciaSource === 'SIN_REGISTRO' ? (
                          <StatusBadge label={s.asistenciaDisplay} tone="neutral" />
                        ) : (
                          s.asistenciaDisplay
                        )}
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
        isOpen={confirmToggle !== null}
        title={confirmToggle?.nextActive ? 'Reactivar grupo' : 'Inactivar grupo'}
        message={
          confirmToggle
            ? confirmToggle.nextActive
              ? `¿Confirmas reactivar el grupo ${confirmToggle.group.codigo}?`
              : `¿Confirmas inactivar el grupo ${confirmToggle.group.codigo}? Sus registros históricos se conservarán sin eliminación.`
            : ''
        }
        confirmLabel={confirmToggle?.nextActive ? 'Activar' : 'Inactivar'}
        onConfirm={handleConfirmToggle}
        onCancel={() => setConfirmToggle(null)}
      />
    </div>
  );
};
