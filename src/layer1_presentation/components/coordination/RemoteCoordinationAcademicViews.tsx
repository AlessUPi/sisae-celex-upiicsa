// ============================================================================
// SISAE – MÓDULO CELEX UPIICSA IPN
// CAPA 1: VISTAS REMOTAS DE GRUPOS, DOCENTES, ASIGNACIONES Y HORARIOS (P1.4A)
// ============================================================================
// - Exclusivo para COORDINADOR y ADMIN verificados mediante Supabase Auth.
// - Consume únicamente `remoteAcademicService` (`cursos_idiomas_celex`,
//   `profesores_celex`, `idiomas_celex`, `bitacora_auditoria_udi`).
// - Jamás expone `cupo_ocupado` editable ni recurre a `DEMO_ISOLATED`.
// - Diferencia carga, vacío, error de conexión y acceso denegado.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  AuthSession,
  CourseLevel,
  CourseModality,
  LanguageCategory,
  TurnoType,
} from '../../../types';
import {
  CURRENT_ACADEMIC_PERIOD,
  LEVELS,
  MODALITIES,
  TURNOS,
  VALID_WEEKDAYS,
} from '../../../layer2_business/coordinationRules';
import {
  canRoleManageRemoteGroups,
  filterRemoteCoordinationGroups,
  isTeacherCompatibleWithLanguage,
  remoteAcademicService,
  type RemoteAcademicService,
  type RemoteCoordinationAcademicSnapshot,
  type RemoteCoordinationGroup,
  type RemoteGroupFormInput,
} from '../../../layer2_business/remoteAcademicService';
import type { RemoteAcademicErrorCode } from '../../../layer3_data/remoteAcademicRepository';
import { formatDateTimeMexicoCity, getMexicoCityDateKey } from '../../../utils/dateFormatter';
import { resolveLanguageVisual } from '../../../utils/languageVisuals';
import {
  ConfirmModal,
  EmptyState,
  InlineNotice,
  SectionHeader,
  StatCard,
  StatusBadge,
} from '../teacher/teacherUi';
import type { CoordinationPortalTab } from './coordinationTabs';

export interface RemoteCoordinationAcademicViewProps {
  session: AuthSession;
  mode: 'grupos' | 'docentes' | 'asignaciones' | 'horarios' | 'empalmes';
  service?: RemoteAcademicService;
  onNavigate?: (tab: CoordinationPortalTab) => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

const EMPTY_FORM: RemoteGroupFormInput = {
  nombre: '',
  idioma: '',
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
  costoInterno: 850,
  costoExterno: 1450,
  creditosElectiva: 3,
  descripcion: '',
  requisitos: '',
  fechaExamenDiagnostico: '',
};

function toDateInput(raw?: string): string {
  if (!raw) return '';
  return getMexicoCityDateKey(raw) || raw.slice(0, 10);
}

const STATUS_BADGE_META: Record<
  RemoteCoordinationGroup['statusLabel'],
  { label: string; tone: 'success' | 'warning' | 'neutral' }
> = {
  ACTIVO: { label: 'Activo', tone: 'success' },
  SIN_DOCENTE: { label: 'Sin docente', tone: 'warning' },
  INACTIVO: { label: 'Inactivo', tone: 'neutral' },
};

export const RemoteCoordinationAcademicViews: React.FC<RemoteCoordinationAcademicViewProps> = ({
  session,
  mode,
  service = remoteAcademicService,
  onNavigate,
  onSuccess,
  onError,
}) => {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<{ code: RemoteAcademicErrorCode; message: string } | null>(null);
  const [snapshot, setSnapshot] = useState<RemoteCoordinationAcademicSnapshot | null>(null);

  // Filtros de grupos / docentes / horarios
  const [search, setSearch] = useState('');
  const [filterIdioma, setFilterIdioma] = useState('TODOS');
  const [filterNivel, setFilterNivel] = useState('TODOS');
  const [filterModalidad, setFilterModalidad] = useState('TODAS');
  const [filterEstado, setFilterEstado] = useState<'TODOS' | 'ACTIVO' | 'SIN_DOCENTE' | 'INACTIVO'>('TODOS');
  const [teacherStatusFilter, setTeacherStatusFilter] = useState<'TODOS' | 'ACTIVO' | 'INACTIVO'>('TODOS');

  // Formulario alta / edición de grupo
  const [formMode, setFormMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingGroup, setEditingGroup] = useState<RemoteCoordinationGroup | null>(null);
  const [form, setForm] = useState<RemoteGroupFormInput>(EMPTY_FORM);
  const [formLocalError, setFormLocalError] = useState<string | null>(null);

  // Confirmación activar/inactivar grupo
  const [confirmToggle, setConfirmToggle] = useState<{
    group: RemoteCoordinationGroup;
    nextActive: boolean;
  } | null>(null);

  // Selección en vista de asignaciones
  const [pendingAssignByGroup, setPendingAssignByGroup] = useState<Record<string, string>>({});

  const isAuthorized =
    session.isAuthenticated &&
    session.authMode === 'SUPABASE_AUTH' &&
    session.user !== null &&
    canRoleManageRemoteGroups(session.user.rol);

  const loadSnapshot = useCallback(async () => {
    if (!isAuthorized) return;
    setLoading(true);
    setLoadError(null);
    const res = await service.loadCoordinationSnapshot(session);
    if (!res.ok) {
      setLoadError({ code: res.code, message: res.error });
      setLoading(false);
      return;
    }
    setSnapshot(res.data);
    setPendingAssignByGroup(
      Object.fromEntries(res.data.groups.map((g) => [g.course.id, g.course.profesorId || '']))
    );
    setLoading(false);
  }, [isAuthorized, service, session]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const filteredGroups = useMemo(() => {
    if (!snapshot) return [];
    return filterRemoteCoordinationGroups(snapshot.groups, {
      search,
      idioma: filterIdioma,
      nivel: filterNivel,
      modalidad: filterModalidad,
      estado: filterEstado,
    });
  }, [snapshot, search, filterIdioma, filterNivel, filterModalidad, filterEstado]);

  const filteredTeachers = useMemo(() => {
    if (!snapshot) return [];
    const q = search.trim().toLowerCase();
    return snapshot.teachers.filter(({ teacher }) => {
      if (teacherStatusFilter === 'ACTIVO' && !teacher.activo) return false;
      if (teacherStatusFilter === 'INACTIVO' && teacher.activo) return false;
      if (filterIdioma !== 'TODOS' && !isTeacherCompatibleWithLanguage(teacher, filterIdioma)) {
        return false;
      }
      if (q) {
        const hay = `${teacher.nombreCompleto} ${teacher.especialidad} ${teacher.idiomas.join(' ')} ${teacher.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [snapshot, search, teacherStatusFilter, filterIdioma]);

  if (!isAuthorized) {
    return (
      <div
        role="alert"
        data-testid={`remote-academic-denied-${mode}`}
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '8px',
          padding: '2rem',
          textAlign: 'center',
        }}
      >
        <ShieldAlert size={32} color="var(--color-danger)" />
        <h3 style={{ margin: '0.6rem 0 0.4rem', color: 'var(--header-title-color)' }}>
          Acceso restringido — Gestión académica remota
        </h3>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
          Esta sección está reservada a los roles <strong>COORDINADOR</strong> y <strong>ADMIN</strong>{' '}
          verificados mediante Supabase Auth.
        </p>
      </div>
    );
  }

  const activeLanguages = snapshot?.activeLanguages ?? [];
  const allLanguages = snapshot?.languages ?? [];
  const activeTeachers = (snapshot?.teachers ?? []).filter((t) => t.teacher.activo).map((t) => t.teacher);

  const formLanguageOptions = Array.from(
    new Set([
      ...activeLanguages.map((l) => l.nombre),
      ...(formMode === 'edit' && editingGroup ? [editingGroup.course.idioma] : []),
    ])
  );

  const compatibleTeachersForForm = activeTeachers.filter((t) =>
    !form.idioma ? true : isTeacherCompatibleWithLanguage(t, form.idioma)
  );

  const closeForm = () => {
    setFormMode('closed');
    setEditingGroup(null);
    setForm(EMPTY_FORM);
    setFormLocalError(null);
  };

  const openCreate = () => {
    setFormMode('create');
    setEditingGroup(null);
    setForm({
      ...EMPTY_FORM,
      idioma: (activeLanguages[0]?.nombre || '') as LanguageCategory,
    });
    setFormLocalError(null);
  };

  const openEdit = (g: RemoteCoordinationGroup) => {
    setFormMode('edit');
    setEditingGroup(g);
    setForm({
      nombre: g.course.nombre,
      idioma: g.course.idioma as LanguageCategory,
      nivel: g.course.nivel,
      codigoGrupo: g.course.subnivel,
      modalidad: g.course.modalidad,
      turno: g.course.turno === 'No aplica' ? 'Matutino' : g.course.turno,
      semestrePeriodo: g.course.semestrePeriodo || CURRENT_ACADEMIC_PERIOD,
      cupoMaximo: g.course.cupoMaximo,
      salonOEspacio: g.course.salonOEspacio,
      dias: [...g.course.dias],
      horaInicio: g.course.horaInicio,
      horaFin: g.course.horaFin,
      fechaInicio: toDateInput(g.course.fechaInicio),
      fechaFin: toDateInput(g.course.fechaFin),
      profesorId: g.course.profesorId || '',
      costoInterno: g.course.costoInterno,
      costoExterno: g.course.costoExterno,
      creditosElectiva: g.course.creditosElectiva,
      descripcion: g.course.descripcion || '',
      requisitos: g.course.requisitos || '',
      fechaExamenDiagnostico: toDateInput(g.course.fechaExamenDiagnostico),
    });
    setFormLocalError(null);
  };

  const toggleDay = (day: string) => {
    setForm((prev) => ({
      ...prev,
      dias: prev.dias.includes(day) ? prev.dias.filter((d) => d !== day) : [...prev.dias, day],
    }));
  };

  const handleGroupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot || submitting) return;
    setFormLocalError(null);
    setSubmitting(true);

    const res =
      formMode === 'create'
        ? await service.createGroup(session, form, snapshot)
        : editingGroup
        ? await service.updateGroup(session, editingGroup.course, form, snapshot)
        : null;

    setSubmitting(false);
    if (!res) return;
    if (!res.ok) {
      setFormLocalError(res.error);
      onError(res.error);
      return;
    }
    closeForm();
    onSuccess(res.message ?? 'Grupo guardado en Supabase.');
    await loadSnapshot();
  };

  const handleConfirmToggle = async () => {
    if (!confirmToggle || !snapshot || submitting) return;
    const { group, nextActive } = confirmToggle;
    setConfirmToggle(null);
    setSubmitting(true);
    const res = await service.setGroupActive(session, group, nextActive, snapshot);
    setSubmitting(false);
    if (!res.ok) {
      onError(res.error);
      return;
    }
    onSuccess(res.message ?? 'Estado del grupo actualizado en Supabase.');
    await loadSnapshot();
  };

  const handleAssignTeacher = async (group: RemoteCoordinationGroup) => {
    if (!snapshot || submitting) return;
    const selectedId = (pendingAssignByGroup[group.course.id] ?? '').trim() || null;
    setSubmitting(true);
    const res = await service.assignTeacher(session, group, selectedId, snapshot);
    setSubmitting(false);
    if (!res.ok) {
      onError(res.error);
      return;
    }
    onSuccess(res.message ?? 'Asignación docente actualizada en Supabase.');
    await loadSnapshot();
  };

  const renderErrorBanner = () =>
    loadError ? (
      <div
        role="alert"
        data-testid={`remote-academic-error-${mode}`}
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
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadSnapshot()}>
          Reintentar
        </button>
      </div>
    ) : null;

  const renderLoadingBox = (label: string) => (
    <div
      role="status"
      data-testid={`remote-academic-loading-${mode}`}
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
      {label}
    </div>
  );

  // =========================================================================
  // MODO 1: GESTIÓN DE GRUPOS Y CURSOS
  // =========================================================================
  if (mode === 'grupos') {
    const totalGroups = snapshot?.groups.length ?? 0;
    const activeGroupsCount = snapshot?.groups.filter((g) => g.course.activa).length ?? 0;
    const unassignedCount = snapshot?.groups.filter((g) => g.statusLabel === 'SIN_DOCENTE').length ?? 0;
    const totalOccupied = snapshot?.groups.reduce((acc, g) => acc + g.course.cupoOcupado, 0) ?? 0;
    const totalCapacity = snapshot?.groups.filter((g) => g.course.activa).reduce((acc, g) => acc + g.course.cupoMaximo, 0) ?? 0;

    return (
      <div
        data-testid="remote-coordination-groups"
        style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}
      >
        <SectionHeader
          title="Grupos y cursos CELEX"
          subtitle="Gestión remota en Supabase (public.cursos_idiomas_celex) con validación de códigos únicos, idioma activo, docente compatible y empalmes"
          action={
            <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void loadSnapshot()}
                disabled={loading || submitting}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
              >
                <RefreshCw size={14} />
                <span>Actualizar</span>
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={formMode === 'create' ? closeForm : openCreate}
                disabled={loading || submitting || activeLanguages.length === 0}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
              >
                {formMode === 'create' ? <X size={15} /> : <Plus size={15} />}
                <span>{formMode === 'create' ? 'Cerrar formulario' : 'Crear grupo'}</span>
              </button>
            </div>
          }
        />

        {renderErrorBanner()}

        {/* Indicadores remotos */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))', gap: '0.75rem' }}>
          <StatCard label="Grupos registrados" value={loading ? '…' : totalGroups} hint="public.cursos_idiomas_celex" tone="guinda" />
          <StatCard label="Grupos activos" value={loading ? '…' : activeGroupsCount} hint="Publicados si su idioma está activo" tone="success" />
          <StatCard label="Sin docente titular" value={loading ? '…' : unassignedCount} hint="Requieren asignación" tone="oro" />
          <StatCard label="Ocupación real" value={loading ? '…' : `${totalOccupied}/${totalCapacity}`} hint="Solo modificable por inscripción" tone="info" />
        </div>

        {/* Formulario alta / edición de grupo */}
        {formMode !== 'closed' && (
          <form
            onSubmit={(e) => void handleGroupSubmit(e)}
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
              <h4 style={{ margin: 0, fontSize: '0.98rem', color: 'var(--header-title-color)' }}>
                {formMode === 'create'
                  ? 'Registrar nuevo grupo académico en Supabase'
                  : `Editar grupo — ${editingGroup?.course.subnivel} (${editingGroup?.course.id})`}
              </h4>
              <button type="button" className="btn btn-secondary btn-sm" onClick={closeForm} aria-label="Cerrar formulario de grupo">
                <X size={15} />
              </button>
            </div>

            {formLocalError && <InlineNotice type="error" text={formLocalError} />}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))', gap: '0.75rem' }}>
              <div>
                <label className="form-label" htmlFor="rg-nombre">Nombre del grupo / curso *</label>
                <input
                  id="rg-nombre"
                  type="text"
                  className="input-field"
                  required
                  placeholder="Ej. Chino Mandarín Básico 1 - Matutino"
                  value={form.nombre}
                  onChange={(e) => setForm((p) => ({ ...p, nombre: e.target.value }))}
                  disabled={submitting}
                />
              </div>

              <div>
                <label className="form-label" htmlFor="rg-idioma">Idioma (catálogo remoto activo) *</label>
                <select
                  id="rg-idioma"
                  className="input-field"
                  required
                  value={form.idioma}
                  onChange={(e) => {
                    const nextIdioma = e.target.value as LanguageCategory;
                    setForm((p) => {
                      const curTeacher = activeTeachers.find((t) => t.id === p.profesorId);
                      const stillCompatible = curTeacher && isTeacherCompatibleWithLanguage(curTeacher, nextIdioma);
                      return {
                        ...p,
                        idioma: nextIdioma,
                        profesorId: stillCompatible ? p.profesorId : '',
                      };
                    });
                  }}
                  disabled={submitting}
                >
                  {formLanguageOptions.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="form-label" htmlFor="rg-codigo">Código de grupo *</label>
                <input
                  id="rg-codigo"
                  type="text"
                  className="input-field"
                  required
                  maxLength={20}
                  placeholder="Ej. CHI-B1-01"
                  value={form.codigoGrupo}
                  onChange={(e) => setForm((p) => ({ ...p, codigoGrupo: e.target.value.toUpperCase() }))}
                  disabled={submitting}
                />
              </div>

              <div>
                <label className="form-label" htmlFor="rg-periodo">Periodo académico *</label>
                <input
                  id="rg-periodo"
                  type="text"
                  className="input-field"
                  required
                  maxLength={20}
                  placeholder="2026-2"
                  value={form.semestrePeriodo}
                  onChange={(e) => setForm((p) => ({ ...p, semestrePeriodo: e.target.value.toUpperCase() }))}
                  disabled={submitting}
                />
              </div>

              <div>
                <label className="form-label" htmlFor="rg-nivel">Nivel *</label>
                <select
                  id="rg-nivel"
                  className="input-field"
                  value={form.nivel}
                  onChange={(e) => setForm((p) => ({ ...p, nivel: e.target.value as CourseLevel }))}
                  disabled={submitting}
                >
                  {LEVELS.map((lv) => (
                    <option key={lv} value={lv}>
                      {lv}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="form-label" htmlFor="rg-modalidad">Modalidad *</label>
                <select
                  id="rg-modalidad"
                  className="input-field"
                  value={form.modalidad}
                  onChange={(e) => setForm((p) => ({ ...p, modalidad: e.target.value as CourseModality }))}
                  disabled={submitting}
                >
                  {MODALITIES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="form-label" htmlFor="rg-turno">Turno *</label>
                <select
                  id="rg-turno"
                  className="input-field"
                  value={form.turno}
                  onChange={(e) => setForm((p) => ({ ...p, turno: e.target.value as TurnoType }))}
                  disabled={submitting}
                >
                  {TURNOS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="form-label" htmlFor="rg-profesor">Docente titular (opcional, compatible con idioma)</label>
                <select
                  id="rg-profesor"
                  className="input-field"
                  value={form.profesorId}
                  onChange={(e) => setForm((p) => ({ ...p, profesorId: e.target.value }))}
                  disabled={submitting}
                >
                  <option value="">Sin titular asignado</option>
                  {compatibleTeachersForForm.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.nombreCompleto} ({t.idiomas.join(', ')})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="form-label" htmlFor="rg-salon">Aula / Salón *</label>
                <input
                  id="rg-salon"
                  type="text"
                  className="input-field"
                  required
                  placeholder="Ej. Edificio Cultural B-204"
                  value={form.salonOEspacio}
                  onChange={(e) => setForm((p) => ({ ...p, salonOEspacio: e.target.value }))}
                  disabled={submitting}
                />
              </div>

              <div>
                <label className="form-label" htmlFor="rg-hora-ini">Hora inicio (HH:MM) *</label>
                <input
                  id="rg-hora-ini"
                  type="time"
                  className="input-field"
                  required
                  value={form.horaInicio}
                  onChange={(e) => setForm((p) => ({ ...p, horaInicio: e.target.value }))}
                  disabled={submitting}
                />
              </div>

              <div>
                <label className="form-label" htmlFor="rg-hora-fin">Hora término (HH:MM) *</label>
                <input
                  id="rg-hora-fin"
                  type="time"
                  className="input-field"
                  required
                  value={form.horaFin}
                  onChange={(e) => setForm((p) => ({ ...p, horaFin: e.target.value }))}
                  disabled={submitting}
                />
              </div>

              <div>
                <label className="form-label" htmlFor="rg-cupo">
                  Cupo máximo *{formMode === 'edit' && editingGroup ? ` (ocupado actual: ${editingGroup.course.cupoOcupado})` : ''}
                </label>
                <input
                  id="rg-cupo"
                  type="number"
                  className="input-field"
                  min={formMode === 'edit' && editingGroup ? Math.max(1, editingGroup.course.cupoOcupado) : 1}
                  max={60}
                  required
                  value={form.cupoMaximo}
                  onChange={(e) => setForm((p) => ({ ...p, cupoMaximo: Number(e.target.value) }))}
                  disabled={submitting}
                />
              </div>

              <div>
                <label className="form-label" htmlFor="rg-costo-int">Cuota comunidad IPN (MXN) *</label>
                <input
                  id="rg-costo-int"
                  type="number"
                  className="input-field"
                  min={0}
                  step={10}
                  required
                  value={form.costoInterno}
                  onChange={(e) => setForm((p) => ({ ...p, costoInterno: Number(e.target.value) }))}
                  disabled={submitting}
                />
              </div>

              <div>
                <label className="form-label" htmlFor="rg-costo-ext">Cuota público externo (MXN) *</label>
                <input
                  id="rg-costo-ext"
                  type="number"
                  className="input-field"
                  min={0}
                  step={10}
                  required
                  value={form.costoExterno}
                  onChange={(e) => setForm((p) => ({ ...p, costoExterno: Number(e.target.value) }))}
                  disabled={submitting}
                />
              </div>

              <div>
                <label className="form-label" htmlFor="rg-fecha-ini">Fecha inicio *</label>
                <input
                  id="rg-fecha-ini"
                  type="date"
                  className="input-field"
                  required
                  value={form.fechaInicio || ''}
                  onChange={(e) => setForm((p) => ({ ...p, fechaInicio: e.target.value }))}
                  disabled={submitting}
                />
              </div>

              <div>
                <label className="form-label" htmlFor="rg-fecha-fin">Fecha fin *</label>
                <input
                  id="rg-fecha-fin"
                  type="date"
                  className="input-field"
                  required
                  value={form.fechaFin || ''}
                  onChange={(e) => setForm((p) => ({ ...p, fechaFin: e.target.value }))}
                  disabled={submitting}
                />
              </div>
            </div>

            {/* Días de clase */}
            <div>
              <span className="form-label" style={{ display: 'block', marginBottom: '0.35rem' }}>
                Días de clase *
              </span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                {VALID_WEEKDAYS.map((day) => {
                  const selected = form.dias.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      className={`btn btn-sm ${selected ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => toggleDay(day)}
                      disabled={submitting}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: '0.75rem' }}>
              <div>
                <label className="form-label" htmlFor="rg-desc">Descripción académica</label>
                <textarea
                  id="rg-desc"
                  className="input-field"
                  rows={2}
                  value={form.descripcion}
                  onChange={(e) => setForm((p) => ({ ...p, descripcion: e.target.value }))}
                  disabled={submitting}
                />
              </div>
              <div>
                <label className="form-label" htmlFor="rg-req">Requisitos</label>
                <textarea
                  id="rg-req"
                  className="input-field"
                  rows={2}
                  value={form.requisitos}
                  onChange={(e) => setForm((p) => ({ ...p, requisitos: e.target.value }))}
                  disabled={submitting}
                />
              </div>
            </div>

            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
              Integridad de servidor: <code>cupo_ocupado</code> no es editable manualmente (inicia en 0 y solo se ajusta mediante inscripciones autorizadas).
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={closeForm} disabled={submitting}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
                {submitting ? 'Guardando en Supabase...' : formMode === 'create' ? 'Crear grupo' : 'Guardar cambios'}
              </button>
            </div>
          </form>
        )}

        {/* Filtros */}
        <div
          style={{
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            padding: '0.85rem 1rem',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(165px, 100%), 1fr))',
            gap: '0.6rem',
          }}
        >
          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', pointerEvents: 'none' }} />
            <input
              type="text"
              className="input-field"
              placeholder="Buscar código, grupo, docente, aula..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ paddingLeft: '2rem', width: '100%' }}
            />
          </div>
          <select className="input-field" value={filterIdioma} onChange={(e) => setFilterIdioma(e.target.value)} aria-label="Filtrar por idioma">
            <option value="TODOS">Todos los idiomas</option>
            {allLanguages.map((l) => (
              <option key={l.id} value={l.nombre}>{l.nombre}</option>
            ))}
          </select>
          <select className="input-field" value={filterNivel} onChange={(e) => setFilterNivel(e.target.value)} aria-label="Filtrar por nivel">
            <option value="TODOS">Todos los niveles</option>
            {LEVELS.map((lv) => (
              <option key={lv} value={lv}>{lv}</option>
            ))}
          </select>
          <select className="input-field" value={filterModalidad} onChange={(e) => setFilterModalidad(e.target.value)} aria-label="Filtrar por modalidad">
            <option value="TODAS">Todas las modalidades</option>
            {MODALITIES.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          <select
            className="input-field"
            value={filterEstado}
            onChange={(e) => setFilterEstado(e.target.value as typeof filterEstado)}
            aria-label="Filtrar por estado"
          >
            <option value="TODOS">Todos los estados</option>
            <option value="ACTIVO">Activos</option>
            <option value="SIN_DOCENTE">Sin docente</option>
            <option value="INACTIVO">Inactivos</option>
          </select>
        </div>

        {/* Tabla de grupos */}
        {loading ? (
          renderLoadingBox('Cargando grupos y cursos desde Supabase...')
        ) : !loadError && totalGroups === 0 ? (
          <EmptyState
            title="Sin grupos registrados en Supabase"
            description="No hay grupos en public.cursos_idiomas_celex todavía. Crea el primero desde el botón superior."
          />
        ) : !loadError && filteredGroups.length === 0 ? (
          <EmptyState
            title="No se encontraron grupos con los filtros actuales"
            description="Ajusta la búsqueda o los filtros de idioma, nivel, modalidad y estado."
          />
        ) : !loadError ? (
          <div style={{ width: '100%', overflowX: 'auto', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '860px', fontSize: '0.83rem' }}>
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)', borderBottom: '1px solid var(--border-color)', textAlign: 'left' }}>
                  <th style={{ padding: '0.7rem 0.75rem' }}>Grupo / Idioma</th>
                  <th style={{ padding: '0.7rem 0.75rem' }}>Docente titular</th>
                  <th style={{ padding: '0.7rem 0.75rem' }}>Horario y aula</th>
                  <th style={{ padding: '0.7rem 0.75rem' }}>Ocupación / Cuotas</th>
                  <th style={{ padding: '0.7rem 0.75rem' }}>Estado</th>
                  <th style={{ padding: '0.7rem 0.75rem', textAlign: 'right' }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filteredGroups.map((g) => {
                  const visual = resolveLanguageVisual({
                    nombre: g.course.idioma,
                    codigo: g.languageRecord?.codigo,
                    flagAssetId: g.languageRecord?.flagAssetId,
                  });
                  const badge = STATUS_BADGE_META[g.statusLabel];
                  return (
                    <tr key={g.course.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, color: 'var(--text-main)' }}>
                          <img
                            src={visual.imageUri}
                            alt={`Bandera de ${g.course.idioma}`}
                            style={{ width: '24px', height: '16px', objectFit: 'cover', borderRadius: '3px', border: '1px solid var(--border-color)', flexShrink: 0 }}
                          />
                          <span>{g.course.nombre}</span>
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                          <code>{g.course.subnivel}</code> · {g.course.idioma} · {g.course.nivel} · {g.course.modalidad} · Periodo {g.course.semestrePeriodo}
                        </div>
                        {g.languageRecord && !g.languageRecord.activo && (
                          <div style={{ fontSize: '0.72rem', color: 'var(--color-warning)', fontWeight: 700, marginTop: '0.15rem' }}>
                            Idioma inactivo en catálogo (excluido de oferta pública)
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                        <div style={{ fontWeight: 600, color: g.course.profesorId ? 'var(--text-main)' : 'var(--color-warning)' }}>
                          {g.course.profesorId ? g.course.profesorNombre : 'Sin docente asignado'}
                        </div>
                        {g.teacher && !g.teacher.activo && (
                          <div style={{ fontSize: '0.72rem', color: 'var(--color-danger)' }}>Perfil docente inactivo</div>
                        )}
                      </td>
                      <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                        <div><strong>{g.course.dias.join(', ')}</strong> · {g.course.horaInicio}–{g.course.horaFin}</div>
                        <div>{g.course.salonOEspacio} ({g.course.turno})</div>
                        {(g.course.fechaInicio || g.course.fechaFin) && (
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                            {g.course.fechaInicio || '—'} a {g.course.fechaFin || '—'}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top', fontSize: '0.78rem' }}>
                        <div>
                          Ocupados: <strong>{g.course.cupoOcupado}</strong> / {g.course.cupoMaximo} (disp: <strong>{g.availableSlots}</strong>)
                        </div>
                        <div style={{ color: 'var(--text-secondary)' }}>
                          IPN ${g.course.costoInterno} · Ext ${g.course.costoExterno}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                          Insc: {g.enrollmentsTotal} · Sol: {g.requestsTotal}
                        </div>
                      </td>
                      <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                        <StatusBadge label={badge.label} tone={badge.tone} />
                      </td>
                      <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: '0.35rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(g)} disabled={submitting} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                            <Pencil size={13} />
                            Editar
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setConfirmToggle({ group: g, nextActive: !g.course.activa })}
                            disabled={submitting}
                          >
                            {g.course.activa ? 'Inactivar' : 'Activar'}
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

        {/* Bitácora remota de grupos */}
        {!loading && !loadError && snapshot && (
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
            <h4 style={{ margin: 0, fontSize: '0.94rem', color: 'var(--header-title-color)' }}>
              Bitácora remota de grupos y asignaciones ({snapshot.auditEvents.length})
            </h4>
            {snapshot.auditEvents.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                Aún no se registran eventos de grupos en <code>bitacora_auditoria_udi</code>.
              </p>
            ) : (
              <div className="audit-log-scroll" data-testid="remote-groups-audit-table">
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
                    {snapshot.auditEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td className="audit-col-date">{ev.timestamp ? formatDateTimeMexicoCity(ev.timestamp) : '—'}</td>
                        <td className="audit-col-action">
                          <StatusBadge label={ev.accion} tone={ev.nivelSeguridad === 'SUCCESS' ? 'success' : ev.nivelSeguridad === 'WARNING' ? 'warning' : 'info'} />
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

        {confirmToggle && (
          <ConfirmModal
            isOpen={true}
            title={confirmToggle.nextActive ? `Activar grupo ${confirmToggle.group.course.subnivel}` : `Inactivar grupo ${confirmToggle.group.course.subnivel}`}
            message={
              confirmToggle.nextActive
                ? `¿Confirmas reactivar "${confirmToggle.group.course.nombre}"? Volverá a mostrarse en la oferta académica si su idioma está activo y no tiene conflictos de horario.`
                : `¿Confirmas inactivar "${confirmToggle.group.course.nombre}"? Dejará de ofrecerse para nuevas solicitudes conservando ${confirmToggle.group.enrollmentsTotal} inscripción(es) y ${confirmToggle.group.requestsTotal} solicitud(es) históricas.`
            }
            confirmLabel={confirmToggle.nextActive ? 'Activar grupo' : 'Inactivar grupo'}
            onCancel={() => setConfirmToggle(null)}
            onConfirm={() => void handleConfirmToggle()}
          />
        )}
      </div>
    );
  }

  // =========================================================================
  // MODO 2: PLANTA DOCENTE (SOLO LECTURA VERIFICADA + ENLACE A GESTIÓN USUARIOS)
  // =========================================================================
  if (mode === 'docentes') {
    const totalTeachers = snapshot?.teachers.length ?? 0;
    const activeTeachersCount = snapshot?.teachers.filter((t) => t.teacher.activo).length ?? 0;

    return (
      <div data-testid="remote-coordination-teachers" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
        <SectionHeader
          title="Planta docente CELEX"
          subtitle="Directorio remoto en Supabase (public.profesores_celex) con carga horaria y grupos asignados"
          action={
            <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadSnapshot()} disabled={loading}>
                <RefreshCw size={14} /> Actualizar
              </button>
              {session.user?.rol === 'ADMIN' && onNavigate && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('usuarios')}>
                  <Users size={14} /> Gestionar cuentas docentes
                </button>
              )}
            </div>
          }
        />

        {renderErrorBanner()}

        <div style={{ padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid var(--border-color)', backgroundColor: 'var(--bg-main)', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
          <strong>Gobierno centralizado de identidades:</strong> el alta, activación y edición de cuentas de acceso docente se administra exclusivamente desde <em>Gestión de usuarios y roles</em> (P1.3B). Aquí se consulta la planta académica y su carga real en grupos.
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', gap: '0.75rem' }}>
          <StatCard label="Docentes registrados" value={loading ? '…' : totalTeachers} hint="public.profesores_celex" tone="guinda" />
          <StatCard label="Docentes activos" value={loading ? '…' : activeTeachersCount} hint="Disponibles para asignación" tone="success" />
          <StatCard label="Docentes inactivos" value={loading ? '…' : totalTeachers - activeTeachersCount} hint="Histórico conservado" tone="oro" />
        </div>

        <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.85rem 1rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', gap: '0.6rem' }}>
          <input type="text" className="input-field" placeholder="Buscar docente, especialidad o idioma..." value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className="input-field" value={filterIdioma} onChange={(e) => setFilterIdioma(e.target.value)} aria-label="Filtrar docente por idioma">
            <option value="TODOS">Todos los idiomas</option>
            {allLanguages.map((l) => (
              <option key={l.id} value={l.nombre}>{l.nombre}</option>
            ))}
          </select>
          <select className="input-field" value={teacherStatusFilter} onChange={(e) => setTeacherStatusFilter(e.target.value as typeof teacherStatusFilter)} aria-label="Filtrar docente por estado">
            <option value="TODOS">Todos los estados</option>
            <option value="ACTIVO">Solo activos</option>
            <option value="INACTIVO">Solo inactivos</option>
          </select>
        </div>

        {loading ? (
          renderLoadingBox('Cargando planta docente desde Supabase...')
        ) : !loadError && filteredTeachers.length === 0 ? (
          <EmptyState title="Sin docentes coincidentes" description="No se encontraron docentes con los filtros actuales en public.profesores_celex." />
        ) : !loadError ? (
          <div style={{ width: '100%', overflowX: 'auto', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '760px', fontSize: '0.83rem' }}>
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)', borderBottom: '1px solid var(--border-color)', textAlign: 'left' }}>
                  <th style={{ padding: '0.7rem 0.75rem' }}>Docente</th>
                  <th style={{ padding: '0.7rem 0.75rem' }}>Idiomas habilitados</th>
                  <th style={{ padding: '0.7rem 0.75rem' }}>Grupos asignados</th>
                  <th style={{ padding: '0.7rem 0.75rem' }}>Carga semanal</th>
                  <th style={{ padding: '0.7rem 0.75rem' }}>Estado</th>
                </tr>
              </thead>
              <tbody>
                {filteredTeachers.map(({ teacher, assignedGroups, activeGroupsCount, weeklyHours }) => (
                  <tr key={teacher.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                      <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>{teacher.nombreCompleto}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{teacher.especialidad || 'Sin especialidad registrada'}</div>
                      <div style={{ fontSize: '0.71rem', fontFamily: 'monospace', color: 'var(--text-muted)' }}>{teacher.id}</div>
                    </td>
                    <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                      {teacher.idiomas.length > 0 ? teacher.idiomas.join(', ') : 'Sin idiomas configurados'}
                    </td>
                    <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top', fontSize: '0.78rem' }}>
                      <div>Activos: <strong>{activeGroupsCount}</strong> · Totales: <strong>{assignedGroups.length}</strong></div>
                      {assignedGroups.slice(0, 3).map((g) => (
                        <div key={g.course.id} style={{ color: 'var(--text-secondary)' }}>
                          <code>{g.course.subnivel}</code> ({g.course.dias.join('/')} {g.course.horaInicio}–{g.course.horaFin})
                        </div>
                      ))}
                    </td>
                    <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top', fontWeight: 700 }}>{weeklyHours} h/sem</td>
                    <td style={{ padding: '0.7rem 0.75rem', verticalAlign: 'top' }}>
                      <StatusBadge label={teacher.activo ? 'Activo' : 'Inactivo'} tone={teacher.activo ? 'success' : 'neutral'} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    );
  }

  // =========================================================================
  // MODO 3: ASIGNACIÓN DOCENTE A GRUPOS
  // =========================================================================
  if (mode === 'asignaciones') {
    const groups = snapshot?.groups ?? [];
    return (
      <div data-testid="remote-coordination-assignments" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
        <SectionHeader
          title="Asignación docente a grupos"
          subtitle="Asigna o reasigna titulares activos verificando compatibilidad de idioma y ausencia de empalmes en Supabase"
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadSnapshot()} disabled={loading || submitting}>
              <RefreshCw size={14} /> Actualizar
            </button>
          }
        />

        {renderErrorBanner()}

        {loading ? (
          renderLoadingBox('Cargando asignaciones docentes desde Supabase...')
        ) : !loadError && groups.length === 0 ? (
          <EmptyState title="Sin grupos disponibles para asignar" description="Crea grupos primero desde la sección Grupos y cursos." />
        ) : !loadError ? (
          <div style={{ width: '100%', overflowX: 'auto', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '820px', fontSize: '0.83rem' }}>
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)', borderBottom: '1px solid var(--border-color)', textAlign: 'left' }}>
                  <th style={{ padding: '0.7rem 0.75rem' }}>Grupo</th>
                  <th style={{ padding: '0.7rem 0.75rem' }}>Horario</th>
                  <th style={{ padding: '0.7rem 0.75rem' }}>Titular actual</th>
                  <th style={{ padding: '0.7rem 0.75rem' }}>Docente compatible</th>
                  <th style={{ padding: '0.7rem 0.75rem', textAlign: 'right' }}>Acción</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => {
                  const compatible = activeTeachers.filter((t) => isTeacherCompatibleWithLanguage(t, g.course.idioma));
                  const selectedId = pendingAssignByGroup[g.course.id] ?? '';
                  const unchanged = (selectedId || null) === (g.course.profesorId || null);
                  return (
                    <tr key={g.course.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.7rem 0.75rem' }}>
                        <div style={{ fontWeight: 700 }}>{g.course.nombre}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                          <code>{g.course.subnivel}</code> · {g.course.idioma} · {g.course.activa ? 'Activo' : 'Inactivo'}
                        </div>
                      </td>
                      <td style={{ padding: '0.7rem 0.75rem', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                        <div>{g.course.dias.join(', ')} {g.course.horaInicio}–{g.course.horaFin}</div>
                        <div>{g.course.salonOEspacio}</div>
                      </td>
                      <td style={{ padding: '0.7rem 0.75rem', fontWeight: 600 }}>
                        {g.course.profesorId ? g.course.profesorNombre : <StatusBadge label="Sin docente" tone="warning" />}
                      </td>
                      <td style={{ padding: '0.7rem 0.75rem' }}>
                        <select
                          className="input-field"
                          aria-label={`Docente para ${g.course.subnivel}`}
                          value={selectedId}
                          onChange={(e) =>
                            setPendingAssignByGroup((prev) => ({ ...prev, [g.course.id]: e.target.value }))
                          }
                          disabled={submitting}
                        >
                          <option value="">Sin titular asignado</option>
                          {compatible.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.nombreCompleto}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ padding: '0.7rem 0.75rem', textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={submitting || unchanged}
                          onClick={() => void handleAssignTeacher(g)}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                        >
                          <UserCheck size={14} />
                          Guardar
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    );
  }

  // =========================================================================
  // MODO 4 & 5: HORARIOS Y DETECCIÓN DE EMPALMES
  // =========================================================================
  const activeGroups = (snapshot?.groups ?? []).filter((g) => g.course.activa);
  const conflicts = snapshot?.conflicts ?? [];

  if (mode === 'empalmes') {
    return (
      <div data-testid="remote-coordination-conflicts" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
        <SectionHeader
          title="Detección de empalmes"
          subtitle="Validación en tiempo real de traslapes de docente y salón sobre los grupos activos en Supabase"
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadSnapshot()} disabled={loading}>
              <RefreshCw size={14} /> Reanalizar
            </button>
          }
        />

        {renderErrorBanner()}

        {loading ? (
          renderLoadingBox('Analizando horarios activos en Supabase...')
        ) : !loadError && conflicts.length === 0 ? (
          <div style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderLeft: '4px solid var(--color-success)', borderRadius: '8px', padding: '1.25rem' }}>
            <strong style={{ color: 'var(--header-title-color)' }}>Sin empalmes detectados</strong>
            <p style={{ margin: '0.35rem 0 0', fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
              Los {activeGroups.length} grupo(s) activo(s) en Supabase no presentan traslapes de docente ni de salón.
            </p>
          </div>
        ) : !loadError ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {conflicts.map((c) => (
              <div key={c.key} style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderLeft: '4px solid var(--color-danger)', borderRadius: '8px', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, color: 'var(--color-danger)' }}>
                  <AlertTriangle size={16} />
                  <span>Empalme de {c.tipo} · {c.dia}</span>
                </div>
                <div style={{ fontSize: '0.84rem', color: 'var(--text-main)' }}>
                  {c.tipo === 'DOCENTE' ? `Docente: ${c.teacherName}` : `Salón: ${c.salon}`}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                  Grupo A: <strong>{c.groupA.codigo}</strong> ({c.groupA.horario}) · Grupo B: <strong>{c.groupB.codigo}</strong> ({c.groupB.horario})
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div data-testid="remote-coordination-schedule" style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem', minWidth: 0 }}>
      <SectionHeader
        title="Planeación de horarios"
        subtitle="Programación semanal real de grupos activos en Supabase (public.cursos_idiomas_celex)"
        action={
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadSnapshot()} disabled={loading}>
            <RefreshCw size={14} /> Actualizar
          </button>
        }
      />

      {renderErrorBanner()}

      {loading ? (
        renderLoadingBox('Cargando horarios desde Supabase...')
      ) : !loadError && activeGroups.length === 0 ? (
        <EmptyState title="Sin grupos activos programados" description="No existen grupos activos con horario en public.cursos_idiomas_celex." />
      ) : !loadError ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: '0.85rem' }}>
          {VALID_WEEKDAYS.map((day) => {
            const dayGroups = activeGroups
              .filter((g) => g.course.dias.includes(day))
              .sort((a, b) => a.course.horaInicio.localeCompare(b.course.horaInicio));
            return (
              <div key={day} style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '0.9rem', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.45rem' }}>
                  <span style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.35rem', color: 'var(--header-title-color)' }}>
                    <Calendar size={15} />
                    {day}
                  </span>
                  <StatusBadge label={`${dayGroups.length}`} tone={dayGroups.length > 0 ? 'info' : 'neutral'} />
                </div>
                {dayGroups.length === 0 ? (
                  <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Sin clases programadas</span>
                ) : (
                  dayGroups.map((g) => (
                    <div key={`${day}-${g.course.id}`} style={{ backgroundColor: 'var(--bg-alt)', border: '1px solid var(--border-color)', borderRadius: '6px', padding: '0.6rem', fontSize: '0.78rem' }}>
                      <div style={{ fontWeight: 700, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                        <BookOpen size={13} />
                        <span>{g.course.subnivel} · {g.course.idioma}</span>
                      </div>
                      <div style={{ color: 'var(--text-secondary)' }}>
                        {g.course.horaInicio}–{g.course.horaFin} · {g.course.salonOEspacio}
                      </div>
                      <div style={{ color: 'var(--text-muted)', fontSize: '0.73rem' }}>
                        {g.course.profesorId ? g.course.profesorNombre : 'Sin docente'}
                      </div>
                    </div>
                  ))
                )}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};
